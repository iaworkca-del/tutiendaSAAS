-- ==================================================================
-- Tienda Agil - Fix: completar pedidos con su precio y cliente reales
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 02_pedidos.sql). Crea la funcion complete_order,
-- que factura un pedido usando el precio y el nombre de cliente que se
-- guardaron en el pedido (no el precio actual del catalogo ni "Publico
-- general" por defecto).
-- ==================================================================

CREATE OR REPLACE FUNCTION public.complete_order(
  p_order_id uuid,
  p_document_type text,
  p_payment_method text
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_company_id uuid;
  v_order public.orders%rowtype;
  v_location_id uuid;
  v_tax_rate numeric(5,4);
  v_doc_types jsonb;
  v_charges_iva boolean;
  v_sale_id uuid;
  v_customer_name text;
  v_item public.order_items%rowtype;
  v_product public.products%rowtype;
  v_variant public.product_variants%rowtype;
  v_loc_stock numeric(12,3);
  v_line_total numeric(12,2);
  v_line_tax numeric(12,2);
  v_total numeric(12,2) := 0;
  v_tax numeric(12,2) := 0;
  v_subtotal numeric(12,2);
  v_sale_number text;
  v_price_includes_tax boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
  IF public.current_user_is_demo() THEN
    RAISE EXCEPTION 'Esta accion esta deshabilitada en el Modo de Prueba.';
  END IF;

  v_company_id := public.current_user_company_id();
  IF v_company_id IS NULL THEN RAISE EXCEPTION 'El usuario no tiene empresa asociada.'; END IF;

  SELECT * INTO v_order FROM public.orders
    WHERE id = p_order_id AND company_id = v_company_id AND deleted_at IS NULL
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido no encontrado.'; END IF;
  IF v_order.status = 'completed' THEN RAISE EXCEPTION 'El pedido ya fue completado.'; END IF;
  IF v_order.status = 'canceled' THEN RAISE EXCEPTION 'El pedido esta cancelado.'; END IF;

  v_location_id := v_order.location_id;
  IF v_location_id IS NULL THEN
    SELECT location_id INTO v_location_id FROM public.profiles WHERE id = auth.uid();
  END IF;
  IF v_location_id IS NULL THEN
    SELECT id INTO v_location_id FROM public.locations WHERE company_id = v_company_id ORDER BY created_at LIMIT 1;
  END IF;
  IF v_location_id IS NULL THEN RAISE EXCEPTION 'No hay punto de venta configurado.'; END IF;

  SELECT tax_rate, document_types INTO v_tax_rate, v_doc_types FROM public.companies WHERE id = v_company_id;
  v_tax_rate := coalesce(v_tax_rate, 0.18);
  SELECT (dt ->> 'charges_iva')::boolean INTO v_charges_iva FROM jsonb_array_elements(coalesce(v_doc_types,'[]'::jsonb)) dt
    WHERE lower(dt ->> 'name') = lower(coalesce(p_document_type,'')) LIMIT 1;
  v_charges_iva := coalesce(v_charges_iva, true);

  v_customer_name := NULL;
  IF v_order.customer_id IS NOT NULL THEN
    SELECT name INTO v_customer_name FROM public.customers
      WHERE id = v_order.customer_id AND company_id = v_company_id AND deleted_at IS NULL;
  END IF;
  v_customer_name := coalesce(v_customer_name, nullif(btrim(coalesce(v_order.customer_name, '')), ''), 'Publico general');

  v_sale_number := 'V-' || to_char(now(), 'YYYYMMDD') || '-' ||
                    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  INSERT INTO public.sales (company_id, location_id, customer_id, sale_number, document_type,
                            payment_method, customer_name, subtotal, tax, total, created_by)
  VALUES (v_company_id, v_location_id, v_order.customer_id, v_sale_number,
          coalesce(p_document_type, 'Recibo'), coalesce(p_payment_method, 'Efectivo'),
          v_customer_name, 0, 0, 0, auth.uid())
  RETURNING id INTO v_sale_id;

  FOR v_item IN SELECT * FROM public.order_items WHERE order_id = v_order.id LOOP
    SELECT * INTO v_product FROM public.products
      WHERE id = v_item.product_id AND company_id = v_company_id AND deleted_at IS NULL AND active = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'Producto % ya no esta disponible.', v_item.product_name; END IF;

    v_price_includes_tax := coalesce(v_product.price_includes_tax, true);

    IF v_item.product_variant_id IS NOT NULL THEN
      SELECT * INTO v_variant FROM public.product_variants
        WHERE id = v_item.product_variant_id AND product_id = v_product.id AND company_id = v_company_id
          AND is_active = true AND deleted_at IS NULL;
      IF NOT FOUND THEN RAISE EXCEPTION 'Variante no encontrada para %.', v_product.name; END IF;

      SELECT stock INTO v_loc_stock FROM public.product_variant_locations
        WHERE product_variant_id = v_variant.id AND location_id = v_location_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'El producto % no esta asignado a este punto de venta.', v_product.name; END IF;
      IF v_loc_stock < v_item.qty THEN RAISE EXCEPTION 'Stock insuficiente para % en este local.', v_product.name; END IF;

      IF NOT v_charges_iva THEN
        v_line_total := round(v_item.unit_price * v_item.qty, 2); v_line_tax := 0;
      ELSIF v_price_includes_tax THEN
        v_line_total := round(v_item.unit_price * v_item.qty, 2);
        v_line_tax := round(v_line_total - v_line_total / (1 + v_tax_rate), 2);
      ELSE
        v_line_total := round(v_item.unit_price * v_item.qty * (1 + v_tax_rate), 2);
        v_line_tax := round(v_item.unit_price * v_item.qty * v_tax_rate, 2);
      END IF;
      v_total := v_total + v_line_total; v_tax := v_tax + v_line_tax;

      INSERT INTO public.sale_items (company_id, location_id, sale_id, product_id, product_variant_id,
                                      variant_label, product_name, qty, unit_price, total, cost, tax_amount,
                                      price_includes_tax)
      VALUES (v_company_id, v_location_id, v_sale_id, v_product.id, v_variant.id, v_item.variant_label,
              v_product.name, v_item.qty, v_item.unit_price, v_line_total,
              coalesce(v_variant.cost_override, v_product.cost), v_line_tax,
              CASE WHEN v_charges_iva THEN v_price_includes_tax ELSE true END);

      UPDATE public.product_variant_locations SET stock = stock - v_item.qty, updated_at = now()
        WHERE product_variant_id = v_variant.id AND location_id = v_location_id;

      UPDATE public.products SET stock = (
        SELECT coalesce(sum(pvl.stock), 0)
        FROM public.product_variant_locations pvl
        JOIN public.product_variants pv ON pv.id = pvl.product_variant_id
        WHERE pv.product_id = v_product.id
      ) WHERE id = v_product.id;

      INSERT INTO public.stock_movements (company_id, location_id, product_id, product_variant_id,
                                          movement_type, qty, reference_type, reference_id, notes)
      VALUES (v_company_id, v_location_id, v_product.id, v_variant.id, 'sale', -v_item.qty, 'sale', v_sale_id,
              'Venta desde pedido');
    ELSE
      SELECT stock INTO v_loc_stock FROM public.product_locations
        WHERE product_id = v_product.id AND location_id = v_location_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'El producto % no esta asignado a este punto de venta.', v_product.name; END IF;
      IF v_loc_stock < v_item.qty THEN RAISE EXCEPTION 'Stock insuficiente para % en este local.', v_product.name; END IF;

      IF NOT v_charges_iva THEN
        v_line_total := round(v_item.unit_price * v_item.qty, 2); v_line_tax := 0;
      ELSIF v_price_includes_tax THEN
        v_line_total := round(v_item.unit_price * v_item.qty, 2);
        v_line_tax := round(v_line_total - v_line_total / (1 + v_tax_rate), 2);
      ELSE
        v_line_total := round(v_item.unit_price * v_item.qty * (1 + v_tax_rate), 2);
        v_line_tax := round(v_item.unit_price * v_item.qty * v_tax_rate, 2);
      END IF;
      v_total := v_total + v_line_total; v_tax := v_tax + v_line_tax;

      INSERT INTO public.sale_items (company_id, location_id, sale_id, product_id, product_name, qty,
                                      unit_price, total, cost, tax_amount, price_includes_tax)
      VALUES (v_company_id, v_location_id, v_sale_id, v_product.id, v_product.name, v_item.qty,
              v_item.unit_price, v_line_total, v_product.cost, v_line_tax,
              CASE WHEN v_charges_iva THEN v_price_includes_tax ELSE true END);

      UPDATE public.product_locations SET stock = stock - v_item.qty, updated_at = now()
        WHERE product_id = v_product.id AND location_id = v_location_id;
      UPDATE public.products SET stock = (
        SELECT coalesce(sum(stock), 0) FROM public.product_locations WHERE product_id = v_product.id
      ) WHERE id = v_product.id;
      INSERT INTO public.stock_movements (company_id, location_id, product_id, movement_type, qty,
                                          reference_type, reference_id, notes)
      VALUES (v_company_id, v_location_id, v_product.id, 'sale', -v_item.qty, 'sale', v_sale_id,
              'Venta desde pedido');
    END IF;
  END LOOP;

  v_subtotal := v_total - v_tax;
  UPDATE public.sales SET subtotal = v_subtotal, tax = v_tax, total = v_total WHERE id = v_sale_id;

  UPDATE public.orders SET status = 'completed', sale_id = v_sale_id, updated_at = now()
    WHERE id = v_order.id;

  RETURN jsonb_build_object('sale_id', v_sale_id, 'subtotal', v_subtotal, 'tax', v_tax, 'total', v_total);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_order(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_order(uuid, text, text) TO authenticated;
