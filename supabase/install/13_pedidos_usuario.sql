-- ==================================================================
-- Tienda Agil - Registrar quien creo el pedido (orders.created_by)
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 12_referencia_pago.sql). Agrega orders.created_by
-- y hace que create_order la guarde (auth.uid()).
-- ==================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.create_order(
  p_customer_id uuid,
  p_customer_name text,
  p_notes text,
  p_expected_date date,
  p_location_id uuid,
  p_items jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_company_id uuid;
  v_location_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_item jsonb;
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_variant_id uuid;
  v_qty numeric(12,3);
  v_unit_price numeric(12,2);
  v_line_total numeric(12,2);
  v_total numeric(12,2) := 0;
  v_variant_label text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
  IF public.current_user_is_demo() THEN
    RAISE EXCEPTION 'Esta accion esta deshabilitada en el Modo de Prueba.';
  END IF;

  v_company_id := public.current_user_company_id();
  IF v_company_id IS NULL THEN RAISE EXCEPTION 'El usuario no tiene empresa asociada.'; END IF;
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Agrega al menos un producto al pedido.';
  END IF;

  v_location_id := p_location_id;
  IF v_location_id IS NULL THEN
    SELECT location_id INTO v_location_id FROM public.profiles WHERE id = auth.uid();
  END IF;
  IF v_location_id IS NULL THEN
    SELECT id INTO v_location_id FROM public.locations
      WHERE company_id = v_company_id AND is_active = true
      ORDER BY created_at LIMIT 1;
  END IF;
  IF v_location_id IS NOT NULL THEN
    PERFORM 1 FROM public.locations WHERE id = v_location_id AND company_id = v_company_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Sucursal invalida.'; END IF;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := coalesce((v_item ->> 'qty')::numeric, 0);
    v_unit_price := coalesce((v_item ->> 'unit_price')::numeric, 0);
    IF v_qty <= 0 THEN RAISE EXCEPTION 'La cantidad debe ser mayor a 0.'; END IF;
    IF v_unit_price < 0 THEN RAISE EXCEPTION 'El precio no puede ser negativo.'; END IF;
    v_total := v_total + round(v_qty * v_unit_price, 2);

    SELECT * INTO v_product FROM public.products
      WHERE id = (v_item ->> 'product_id')::uuid
        AND company_id = v_company_id AND deleted_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Producto no encontrado.'; END IF;
    v_variant_id := nullif(v_item ->> 'variant_id', '')::uuid;
    IF v_product.has_variants AND v_variant_id IS NULL THEN
      RAISE EXCEPTION 'El producto % requiere variante.', v_product.name;
    END IF;
  END LOOP;

  v_order_number := 'P-' || to_char(now(), 'YYYYMMDD') || '-' ||
                     upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  INSERT INTO public.orders (company_id, location_id, customer_id, customer_name, order_number,
                              status, notes, expected_date, total, created_by)
  VALUES (v_company_id, v_location_id, nullif(p_customer_id, '00000000-0000-0000-0000-000000000000'::uuid),
          nullif(btrim(coalesce(p_customer_name, '')), ''), v_order_number, 'pending',
          nullif(btrim(coalesce(p_notes, '')), ''), p_expected_date, v_total, auth.uid())
  RETURNING id INTO v_order_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_item ->> 'qty')::numeric;
    v_unit_price := (v_item ->> 'unit_price')::numeric;
    v_line_total := round(v_qty * v_unit_price, 2);

    SELECT * INTO v_product FROM public.products
      WHERE id = (v_item ->> 'product_id')::uuid
        AND company_id = v_company_id AND deleted_at IS NULL;

    v_variant_id := nullif(v_item ->> 'variant_id', '')::uuid;
    v_variant_label := NULL;
    IF v_variant_id IS NOT NULL THEN
      SELECT * INTO v_variant FROM public.product_variants WHERE id = v_variant_id;
      IF FOUND THEN
        SELECT string_agg(value, ' / ' ORDER BY key) INTO v_variant_label
          FROM jsonb_each_text(v_variant.attributes);
      END IF;
    END IF;

    INSERT INTO public.order_items (company_id, order_id, product_id, product_variant_id,
                                    product_name, variant_label, qty, unit_price, total)
    VALUES (v_company_id, v_order_id, v_product.id, v_variant_id, v_product.name, v_variant_label,
            v_qty, v_unit_price, v_line_total);
  END LOOP;

  RETURN v_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_order(uuid, text, text, date, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_order(uuid, text, text, date, uuid, jsonb) TO authenticated;
