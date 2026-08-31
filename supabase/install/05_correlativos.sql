-- ==================================================================
-- Tienda Agil - Correlativos numericos de por vida (nunca se reinician)
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 04_exchange_rate.sql). Cambia el formato de los
-- numeros de venta/compra/pedido/devolucion de un sufijo aleatorio
-- (ej. V-20260826-6443EB) a un correlativo secuencial por empresa que
-- nunca se reinicia (ej. V-20260826-000001, V-20260826-000002...).
--
-- Funciona con un contador atomico por empresa+tipo de documento y un
-- trigger que asigna el numero justo antes de guardar cada fila; no
-- toca la logica existente de create_sale/create_purchase/create_order/
-- create_return (stock, impuestos, etc. siguen igual).
-- ==================================================================

CREATE TABLE IF NOT EXISTS public.document_counters (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  doc_type text NOT NULL,
  next_number bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, doc_type)
);

ALTER TABLE public.document_counters ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "document_counters select scoped" ON public.document_counters;
CREATE POLICY "document_counters select scoped" ON public.document_counters
  FOR SELECT TO authenticated
  USING (public.can_select_company(company_id, false));

-- Sin policy de escritura para authenticated: solo la puede tocar la funcion
-- next_document_number (SECURITY DEFINER) o service_role.
GRANT SELECT ON public.document_counters TO authenticated;
GRANT ALL ON public.document_counters TO service_role;

CREATE OR REPLACE FUNCTION public.next_document_number(
  p_company_id uuid,
  p_doc_type text,
  p_prefix text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_next bigint;
BEGIN
  INSERT INTO public.document_counters (company_id, doc_type, next_number)
  VALUES (p_company_id, p_doc_type, 1)
  ON CONFLICT (company_id, doc_type)
  DO UPDATE SET next_number = public.document_counters.next_number + 1
  RETURNING next_number INTO v_next;

  RETURN p_prefix || '-' || to_char(now(), 'YYYYMMDD') || '-' || lpad(v_next::text, 6, '0');
END;
$$;

REVOKE ALL ON FUNCTION public.next_document_number(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- Ventas (sales.sale_number, prefijo V)
CREATE OR REPLACE FUNCTION public.assign_sale_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  NEW.sale_number := public.next_document_number(NEW.company_id, 'sales', 'V');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS assign_sale_number_trg ON public.sales;
CREATE TRIGGER assign_sale_number_trg
  BEFORE INSERT ON public.sales
  FOR EACH ROW EXECUTE FUNCTION public.assign_sale_number();

-- Compras (purchases.purchase_number, prefijo C)
CREATE OR REPLACE FUNCTION public.assign_purchase_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  NEW.purchase_number := public.next_document_number(NEW.company_id, 'purchases', 'C');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS assign_purchase_number_trg ON public.purchases;
CREATE TRIGGER assign_purchase_number_trg
  BEFORE INSERT ON public.purchases
  FOR EACH ROW EXECUTE FUNCTION public.assign_purchase_number();

-- Pedidos (orders.order_number, prefijo P)
CREATE OR REPLACE FUNCTION public.assign_order_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  NEW.order_number := public.next_document_number(NEW.company_id, 'orders', 'P');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS assign_order_number_trg ON public.orders;
CREATE TRIGGER assign_order_number_trg
  BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.assign_order_number();

-- Devoluciones (returns.return_number, prefijo NC)
CREATE OR REPLACE FUNCTION public.assign_return_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
BEGIN
  NEW.return_number := public.next_document_number(NEW.company_id, 'returns', 'NC');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS assign_return_number_trg ON public.returns;
CREATE TRIGGER assign_return_number_trg
  BEFORE INSERT ON public.returns
  FOR EACH ROW EXECUTE FUNCTION public.assign_return_number();
