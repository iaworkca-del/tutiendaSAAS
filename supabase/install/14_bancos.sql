-- ==================================================================
-- Tienda Agil - Modulo de Bancos (cuentas, saldos y conciliacion)
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 13_pedidos_usuario.sql). Crea bank_accounts /
-- bank_movements con RLS. El saldo de cada cuenta se calcula como
-- opening_balance + suma(movimientos 'in') - suma(movimientos 'out'),
-- no se guarda como columna aparte (evita que se desincronice).
-- ==================================================================

CREATE TABLE IF NOT EXISTS public.bank_accounts (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name text NOT NULL,
  bank_name text,
  account_number text,
  kind text NOT NULL DEFAULT 'bank' CHECK (kind IN ('bank', 'mobile_payment', 'other')),
  currency text NOT NULL DEFAULT 'USD',
  opening_balance numeric(14,2) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  is_demo_data boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.bank_movements (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.bank_accounts(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  concept text NOT NULL DEFAULT '',
  reference text,
  sale_id uuid REFERENCES public.sales(id) ON DELETE SET NULL,
  purchase_id uuid REFERENCES public.purchases(id) ON DELETE SET NULL,
  reconciled boolean NOT NULL DEFAULT false,
  reconciled_at timestamptz,
  is_demo_data boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bank_accounts_company_idx ON public.bank_accounts(company_id);
CREATE INDEX IF NOT EXISTS bank_movements_account_idx ON public.bank_movements(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS bank_movements_company_idx ON public.bank_movements(company_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.bank_accounts TO authenticated;
GRANT ALL ON public.bank_accounts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bank_movements TO authenticated;
GRANT ALL ON public.bank_movements TO service_role;

ALTER TABLE public.bank_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_movements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "bank_accounts select scoped" ON public.bank_accounts;
CREATE POLICY "bank_accounts select scoped" ON public.bank_accounts
  FOR SELECT TO authenticated
  USING (public.can_select_company(company_id, is_demo_data));

DROP POLICY IF EXISTS "bank_accounts write scoped" ON public.bank_accounts;
CREATE POLICY "bank_accounts write scoped" ON public.bank_accounts
  FOR ALL TO authenticated
  USING (public.can_write_company(company_id))
  WITH CHECK (public.can_write_company(company_id));

DROP POLICY IF EXISTS "bank_movements select scoped" ON public.bank_movements;
CREATE POLICY "bank_movements select scoped" ON public.bank_movements
  FOR SELECT TO authenticated
  USING (public.can_select_company(company_id, is_demo_data));

-- Insertar: cualquiera con permiso de escritura en la empresa, pero el
-- created_by SIEMPRE debe ser quien esta autenticado (no se puede
-- suplantar a otro usuario al registrar el movimiento).
DROP POLICY IF EXISTS "bank_movements insert scoped" ON public.bank_movements;
CREATE POLICY "bank_movements insert scoped" ON public.bank_movements
  FOR INSERT TO authenticated
  WITH CHECK (public.can_write_company(company_id) AND created_by = auth.uid());

-- Actualizar (ej. marcar conciliado): cualquiera con permiso de escritura.
DROP POLICY IF EXISTS "bank_movements update scoped" ON public.bank_movements;
CREATE POLICY "bank_movements update scoped" ON public.bank_movements
  FOR UPDATE TO authenticated
  USING (public.can_write_company(company_id))
  WITH CHECK (public.can_write_company(company_id));

-- Borrar: solo movimientos manuales (no ligados a una venta/compra real),
-- para no perder trazabilidad de lo que ya se facturo.
DROP POLICY IF EXISTS "bank_movements delete scoped" ON public.bank_movements;
CREATE POLICY "bank_movements delete scoped" ON public.bank_movements
  FOR DELETE TO authenticated
  USING (public.can_write_company(company_id) AND sale_id IS NULL AND purchase_id IS NULL);

DROP TRIGGER IF EXISTS prevent_demo_bank_accounts_write ON public.bank_accounts;
CREATE TRIGGER prevent_demo_bank_accounts_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.bank_accounts
  FOR EACH ROW EXECUTE FUNCTION public.reject_demo_write();

DROP TRIGGER IF EXISTS prevent_demo_bank_movements_write ON public.bank_movements;
CREATE TRIGGER prevent_demo_bank_movements_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.bank_movements
  FOR EACH ROW EXECUTE FUNCTION public.reject_demo_write();

DROP TRIGGER IF EXISTS touch_bank_accounts_updated_at ON public.bank_accounts;
CREATE TRIGGER touch_bank_accounts_updated_at
  BEFORE UPDATE ON public.bank_accounts
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
