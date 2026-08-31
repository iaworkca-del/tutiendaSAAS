-- ==================================================================
-- Tienda Agil - Fix 2: los triggers de numeracion necesitan SECURITY
-- DEFINER para poder llamar a next_document_number (que esta revocada
-- para el rol "authenticated" a proposito, ya que no debe llamarse
-- directo desde el frontend).
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 06_correlativos_fix.sql).
-- ==================================================================

CREATE OR REPLACE FUNCTION public.assign_sale_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  NEW.sale_number := public.next_document_number(NEW.company_id, 'sales', 'V');
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.assign_purchase_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  NEW.purchase_number := public.next_document_number(NEW.company_id, 'purchases', 'C');
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.assign_order_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  NEW.order_number := public.next_document_number(NEW.company_id, 'orders', 'P');
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.assign_return_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  NEW.return_number := public.next_document_number(NEW.company_id, 'returns', 'NC');
  RETURN NEW;
END;
$$;
