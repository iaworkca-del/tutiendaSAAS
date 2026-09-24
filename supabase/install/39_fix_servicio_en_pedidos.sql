-- ==================================================================
-- Tienda Agil - Los servicios (sin stock) tambien deben poder facturarse
-- desde un Pedido, no solo desde el POS.
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 38_fix_precio_mayor_venta.sql).
--
-- Cuando se agrego la funcion "Servicio" (producto sin stock), create_sale()
-- se actualizo para saltarse la validacion/descuento de product_locations
-- cuando el producto es un servicio (37_servicios.sql) -- pero complete_order()
-- (el que factura un Pedido) nunca se toco, asi que un Pedido con un servicio
-- adentro rechazaba la factura con "Stock insuficiente" o "no esta asignado a
-- este punto de venta" (ej. P-20260913-000016, "Identificadores Personalizados
-- lapiz y cordones"). Este cambio reproduce la misma rama que ya tiene
-- create_sale.
-- ==================================================================

CREATE OR REPLACE FUNCTION public.complete_order(
  p_order_id uuid,
  p_document_type text,
  p_payment_method text,
  p_exchange_rate numeric DEFAULT NULL,
  p_exchange_rate_currency text DEFAULT NULL,
  p_is_credit boolean DEFAULT false,
  p_down_payment numeric DEFAULT 0,
  p_payment_reference text DEFAULT NULL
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
  v_iva_enabled boolean;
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
  v_down_payment numeric(12,2); v_balance_due numeric(12,2);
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
  IF p_is_credit AND v_order.customer_id IS NULL THEN
    RAISE EXCEPTION 'Este pedido no tiene un cliente registrado; elige uno para facturar a credito.';
  END IF;

  v_location_id := v_order.location_id;
  IF v_location_id IS NULL THEN
    SELECT location_id INTO v_location_id FROM public.profiles WHERE id = auth.uid();
  END IF;
  IF v_location_id IS NULL THEN
    SELECT id INTO v_location_id FROM public.locations WHERE company_id = v_company_id ORDER BY created_at LIMIT 1;
  END IF;
  IF v_location_id IS NULL THEN RAISE EXCEPTION 'No hay punto de venta configurado.'; END IF;

  SELECT tax_rate, document_types, coalesce(iva_enabled, true) INTO v_tax_rate, v_doc_types, v_iva_enabled FROM public.companies WHERE id = v_company_id;
  v_tax_rate := coalesce(v_tax_rate, 0.18);
  SELECT (dt ->> 'charges_iva')::boolean INTO v_charges_iva FROM jsonb_array_elements(coalesce(v_doc_types,'[]'::jsonb)) dt
    WHERE lower(dt ->> 'name') = lower(coalesce(p_document_type,'')) LIMIT 1;
  v_charges_iva := coalesce(v_charges_iva, true) AND v_iva_enabled;

  v_customer_name := NULL;
  IF v_order.customer_id IS NOT NULL THEN
    SELECT name INTO v_customer_name FROM public.customers
      WHERE id = v_order.customer_id AND company_id = v_company_id AND deleted_at IS NULL;
  END IF;
  v_customer_name := coalesce(v_customer_name, nullif(btrim(coalesce(v_order.customer_name, '')), ''), 'Publico general');

  v_sale_number := 'V-' || to_char(now(), 'YYYYMMDD') || '-' ||
                    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  INSERT INTO public.sales (company_id, location_id, customer_id, sale_number, document_type,
                            payment_method, customer_name, subtotal, tax, total, created_by,
                            exchange_rate, exchange_rate_currency, balance_due, payment_reference)
  VALUES (v_company_id, v_location_id, v_order.customer_id, v_sale_number,
          coalesce(p_document_type, 'Recibo'), coalesce(p_payment_method, 'Efectivo'),
          v_customer_name, 0, 0, 0, auth.uid(), p_exchange_rate,
          nullif(btrim(coalesce(p_exchange_rate_currency, '')), ''), 0,
          nullif(btrim(coalesce(p_payment_reference, '')), ''))
  RETURNING id INTO v_sale_id;

  FOR v_item IN SELECT * FROM public.order_items WHERE order_id = v_order.id LOOP
    -- Linea de un pedido externo (Katalogo/Menu Digital) sin producto
    -- equivalente en este catalogo: se factura tal cual, sin descontar
    -- stock (no hay producto real al que restarselo).
    IF v_item.product_id IS NULL THEN
      IF NOT v_charges_iva THEN
        v_line_total := round(v_item.unit_price * v_item.qty, 2); v_line_tax := 0;
      ELSE
        v_line_total := round(v_item.unit_price * v_item.qty, 2);
        v_line_tax := round(v_line_total - v_line_total / (1 + v_tax_rate), 2);
      END IF;
      v_total := v_total + v_line_total; v_tax := v_tax + v_line_tax;

      INSERT INTO public.sale_items (company_id, location_id, sale_id, product_id, product_name, qty,
                                      unit_price, total, cost, tax_amount, price_includes_tax)
      VALUES (v_company_id, v_location_id, v_sale_id, NULL, v_item.product_name, v_item.qty,
              v_item.unit_price, v_line_total, 0, v_line_tax, v_charges_iva);

      CONTINUE;
    END IF;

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
      -- Los servicios no manejan stock: se saltan por completo la validacion
      -- y el descuento de inventario (igual que create_sale en 37_servicios.sql).
      IF NOT v_product.is_service THEN
        SELECT stock INTO v_loc_stock FROM public.product_locations
          WHERE product_id = v_product.id AND location_id = v_location_id FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'El producto % no esta asignado a este punto de venta.', v_product.name; END IF;
        IF v_loc_stock < v_item.qty THEN RAISE EXCEPTION 'Stock insuficiente para % en este local.', v_product.name; END IF;
      END IF;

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

      IF NOT v_product.is_service THEN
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
    END IF;
  END LOOP;

  v_subtotal := v_total - v_tax;

  IF p_is_credit THEN
    v_down_payment := greatest(0, coalesce(p_down_payment, 0));
    IF v_down_payment > v_total THEN v_down_payment := v_total; END IF;
    v_balance_due := round(v_total - v_down_payment, 2);
  ELSE
    v_down_payment := 0;
    v_balance_due := 0;
  END IF;

  UPDATE public.sales SET subtotal = v_subtotal, tax = v_tax, total = v_total, balance_due = v_balance_due
    WHERE id = v_sale_id;

  IF p_is_credit AND v_down_payment > 0 THEN
    INSERT INTO public.sale_payments (company_id, sale_id, amount, payment_method, created_by)
    VALUES (v_company_id, v_sale_id, v_down_payment, coalesce(p_payment_method, 'Efectivo'), auth.uid());
  END IF;

  UPDATE public.orders SET status = 'completed', sale_id = v_sale_id, updated_at = now()
    WHERE id = v_order.id;

  RETURN jsonb_build_object('sale_id', v_sale_id, 'subtotal', v_subtotal, 'tax', v_tax, 'total', v_total, 'balance_due', v_balance_due);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_order(uuid, text, text, numeric, text, boolean, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_order(uuid, text, text, numeric, text, boolean, numeric, text) TO authenticated;
