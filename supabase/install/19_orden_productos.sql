-- ==================================================================
-- Tienda Agil - Orden manual de productos (arrastrar en la grilla del POS)
--
-- Pega y ejecuta este archivo en el SQL Editor de tu proyecto Supabase
-- (despues de 18_reporte_diario.sql; es seguro volver a correrlo si ya
-- ejecutaste una version anterior). Agrega products.sort_order, el interruptor
-- companies.pos_reorder_enabled y el RPC reorder_products para guardar el
-- nuevo orden de un solo golpe.
-- ==================================================================

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS pos_reorder_enabled boolean NOT NULL DEFAULT false;

-- p_ids: todos los productos de la empresa en el orden deseado (posición en el
-- arreglo = sort_order). Solo se permite reordenar los que ya son del usuario
-- (misma empresa), para no poder tocar productos de otra tienda.
CREATE OR REPLACE FUNCTION public.reorder_products(p_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_company_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
  IF public.current_user_is_demo() THEN
    RAISE EXCEPTION 'Esta accion esta deshabilitada en el Modo de Prueba.';
  END IF;
  v_company_id := public.current_user_company_id();
  IF v_company_id IS NULL THEN RAISE EXCEPTION 'El usuario no tiene empresa asociada.'; END IF;

  UPDATE public.products p
  SET sort_order = ord.position, updated_at = now()
  FROM (
    SELECT id, (row_number() OVER () - 1)::int AS position
    FROM unnest(p_ids) AS id
  ) ord
  WHERE p.id = ord.id AND p.company_id = v_company_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reorder_products(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_products(uuid[]) TO authenticated;
