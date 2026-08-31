-- ==================================================================
-- Tienda Agil - Asignar cuenta bancaria por forma de pago y sucursal
--
-- Pega y ejecuta este archivo en el SQL Editor de tu proyecto Supabase
-- (despues de 20_recibo_venezuela.sql). Crea payment_method_accounts:
-- para cada sucursal, qué cuenta bancaria corresponde a cada forma de pago
-- (ej. "Efectivo" -> Caja, "Pago Móvil" -> Banesco). El POS lo usa para
-- acreditar la venta automáticamente sin pedirlo cada vez.
-- ==================================================================

CREATE TABLE IF NOT EXISTS public.payment_method_accounts (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  location_id uuid NOT NULL REFERENCES public.locations(id) ON DELETE CASCADE,
  payment_method text NOT NULL,
  account_id uuid NOT NULL REFERENCES public.bank_accounts(id) ON DELETE CASCADE,
  is_demo_data boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, location_id, payment_method)
);

CREATE INDEX IF NOT EXISTS payment_method_accounts_company_idx
  ON public.payment_method_accounts(company_id, location_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.payment_method_accounts TO authenticated;
GRANT ALL ON public.payment_method_accounts TO service_role;

ALTER TABLE public.payment_method_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payment_method_accounts select scoped" ON public.payment_method_accounts;
CREATE POLICY "payment_method_accounts select scoped" ON public.payment_method_accounts
  FOR SELECT TO authenticated
  USING (public.can_select_company(company_id, is_demo_data));

DROP POLICY IF EXISTS "payment_method_accounts write scoped" ON public.payment_method_accounts;
CREATE POLICY "payment_method_accounts write scoped" ON public.payment_method_accounts
  FOR ALL TO authenticated
  USING (public.can_write_company(company_id))
  WITH CHECK (public.can_write_company(company_id));

DROP TRIGGER IF EXISTS prevent_demo_payment_method_accounts_write ON public.payment_method_accounts;
CREATE TRIGGER prevent_demo_payment_method_accounts_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.payment_method_accounts
  FOR EACH ROW EXECUTE FUNCTION public.reject_demo_write();

DROP TRIGGER IF EXISTS touch_payment_method_accounts_updated_at ON public.payment_method_accounts;
CREATE TRIGGER touch_payment_method_accounts_updated_at
  BEFORE UPDATE ON public.payment_method_accounts
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
