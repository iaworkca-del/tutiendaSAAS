-- ==================================================================
-- Tienda Agil - Motivo estructurado para ajustes de inventario (merma)
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 14_bancos.sql). Agrega stock_movements.reason
-- y hace que adjust_stock la reciba y guarde, para poder reportar
-- perdidas por merma/vencimiento/robo por separado.
-- ==================================================================

ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS reason text
    CHECK (reason IS NULL OR reason IN ('merma', 'vencimiento', 'robo', 'conteo', 'otro'));

-- El create or replace no basta: la firma cambia (5 parametros), y Postgres
-- trataria esto como una funcion nueva sobrecargada en vez de reemplazar la
-- anterior. Se elimina primero para dejar una sola version.
DROP FUNCTION IF EXISTS public.adjust_stock(uuid, uuid, numeric, text);

CREATE OR REPLACE FUNCTION public.adjust_stock(
  p_product_id uuid,
  p_location_id uuid,
  p_qty numeric,
  p_notes text DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_company_id uuid;
  v_role public.app_role;
  v_product public.products%rowtype;
  v_row_id uuid;
  v_current numeric(12,3);
  v_next numeric(12,3);
  v_qty numeric(12,3) := round(p_qty::numeric, 3);
  v_total numeric(12,3);
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
  IF public.current_user_is_demo() THEN
    RAISE EXCEPTION 'Esta accion esta deshabilitada en el Modo de Prueba.';
  END IF;

  v_company_id := public.current_user_company_id();
  IF v_company_id IS NULL THEN RAISE EXCEPTION 'El usuario no tiene empresa asociada.'; END IF;

  v_role := public.current_user_role();
  IF v_role NOT IN ('admin', 'operador', 'finanzas') THEN
    RAISE EXCEPTION 'No tienes permiso para ajustar inventario.';
  END IF;

  IF v_qty = 0 THEN RAISE EXCEPTION 'Ingresa una cantidad distinta de cero (usa negativos para descontar).'; END IF;

  IF v_reason IS NOT NULL AND v_reason NOT IN ('merma', 'vencimiento', 'robo', 'conteo', 'otro') THEN
    RAISE EXCEPTION 'Motivo invalido.';
  END IF;

  SELECT * INTO v_product FROM public.products
    WHERE id = p_product_id AND company_id = v_company_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Producto no encontrado.'; END IF;
  IF v_product.has_variants THEN
    RAISE EXCEPTION 'Este producto tiene variantes. Usa el editor de variantes para ajustar stock.';
  END IF;

  PERFORM 1 FROM public.locations WHERE id = p_location_id AND company_id = v_company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Sucursal invalida.'; END IF;
  IF NOT public.user_can_access_location(p_location_id) THEN
    RAISE EXCEPTION 'No tienes acceso a esta sucursal.';
  END IF;

  SELECT id, stock INTO v_row_id, v_current
  FROM public.product_locations
  WHERE product_id = p_product_id AND location_id = p_location_id
  FOR UPDATE;

  IF v_row_id IS NULL THEN
    v_current := 0;
    v_next := v_qty;
    IF v_next < 0 THEN RAISE EXCEPTION 'El ajuste dejaria el stock en negativo.'; END IF;
    INSERT INTO public.product_locations (company_id, product_id, location_id, stock, is_active)
    VALUES (v_company_id, p_product_id, p_location_id, v_next, true);
  ELSE
    v_next := v_current + v_qty;
    IF v_next < 0 THEN RAISE EXCEPTION 'El ajuste dejaria el stock en negativo.'; END IF;
    UPDATE public.product_locations
      SET stock = v_next, is_active = true, updated_at = now()
      WHERE id = v_row_id;
  END IF;

  INSERT INTO public.stock_movements (company_id, location_id, product_id,
                                      movement_type, qty, reference_type, notes, reason)
  VALUES (v_company_id, p_location_id, p_product_id, 'adjustment', v_qty,
          'adjustment', coalesce(nullif(btrim(coalesce(p_notes, '')), ''), 'Ajuste manual'), v_reason);

  SELECT coalesce(sum(stock), 0) INTO v_total
  FROM public.product_locations
  WHERE product_id = p_product_id AND is_active = true;

  UPDATE public.products SET stock = v_total, updated_at = now()
  WHERE id = p_product_id;

  RETURN jsonb_build_object(
    'product_id', p_product_id,
    'location_id', p_location_id,
    'location_stock', v_next,
    'product_total', v_total
  );
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_stock(uuid, uuid, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_stock(uuid, uuid, numeric, text, text) TO authenticated;
