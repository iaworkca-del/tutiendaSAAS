-- ==================================================================
-- Tienda Agil - Ventas a credito (cuentas por cobrar)
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 08_iva_toggle.sql). Agrega:
--   - sales.balance_due (saldo pendiente; 0 = pagada por completo)
--   - tabla sale_payments (abonos contra una venta a credito)
--   - create_sale / complete_order: aceptan p_is_credit / p_down_payment
--   - RPC register_sale_payment: registra un abono y descuenta el saldo
-- ==================================================================

ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS balance_due numeric(12,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.sale_payments (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  sale_id uuid NOT NULL REFERENCES public.sales(id) ON DELETE CASCADE,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  payment_method text NOT NULL DEFAULT 'Efectivo',
  notes text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_demo_data boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sale_payments_sale_idx ON public.sale_payments(sale_id);
CREATE INDEX IF NOT EXISTS sale_payments_company_date_idx ON public.sale_payments(company_id, created_at DESC);

GRANT SELECT, INSERT ON public.sale_payments TO authenticated;
GRANT ALL ON public.sale_payments TO service_role;
ALTER TABLE public.sale_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sale_payments select scoped" ON public.sale_payments;
CREATE POLICY "sale_payments select scoped" ON public.sale_payments
  FOR SELECT TO authenticated
  USING (public.can_select_company(company_id, is_demo_data));

DROP POLICY IF EXISTS "sale_payments write scoped" ON public.sale_payments;
CREATE POLICY "sale_payments write scoped" ON public.sale_payments
  FOR ALL TO authenticated
  USING (public.can_write_company(company_id))
  WITH CHECK (public.can_write_company(company_id));

DROP TRIGGER IF EXISTS prevent_demo_sale_payments_write ON public.sale_payments;
CREATE TRIGGER prevent_demo_sale_payments_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.sale_payments
  FOR EACH ROW EXECUTE FUNCTION public.reject_demo_write();

-- ------------------------------------------------------------------
-- create_sale: agrega p_is_credit / p_down_payment
-- ------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.create_sale(uuid, text, text, jsonb, uuid, numeric, text);

CREATE OR REPLACE FUNCTION public.create_sale(
  p_customer_id uuid,
  p_document_type text,
  p_payment_method text,
  p_items jsonb,
  p_location_id uuid DEFAULT NULL::uuid,
  p_exchange_rate numeric DEFAULT NULL,
  p_exchange_rate_currency text DEFAULT NULL,
  p_is_credit boolean DEFAULT false,
  p_down_payment numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
declare
  v_company_id uuid; v_location_id uuid; v_tax_rate numeric(5,4); v_doc_types jsonb; v_charges_iva boolean;
  v_iva_enabled boolean;
  v_sale_id uuid; v_customer_name text; v_item jsonb; v_product public.products%rowtype; v_loc_stock numeric(12,3);
  v_qty numeric(12,3); v_line_total numeric(12,2); v_line_tax numeric(12,2);
  v_total numeric(12,2) := 0; v_tax numeric(12,2) := 0; v_subtotal numeric(12,2); v_sale_number text;
  v_variant_id uuid; v_variant public.product_variants%rowtype; v_unit_price numeric(12,2); v_unit_cost numeric(12,2);
  v_variant_label text; v_attr_key text; v_attr_val text; v_label_parts text[];
  v_price_includes_tax boolean;
  v_down_payment numeric(12,2); v_balance_due numeric(12,2);
begin
  if auth.uid() is null then raise exception 'No autenticado.'; end if;
  if public.current_user_is_demo() then raise exception 'Esta accion esta deshabilitada en el Modo de Prueba.'; end if;
  v_company_id := public.current_user_company_id();
  if v_company_id is null then raise exception 'El usuario no tiene empresa asociada.'; end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception 'El carrito esta vacio.'; end if;
  if p_is_credit and p_customer_id is null then
    raise exception 'Elige un cliente para vender a credito.';
  end if;
  v_location_id := p_location_id;
  if v_location_id is null then select location_id into v_location_id from public.profiles where id = auth.uid(); end if;
  if v_location_id is null then select id into v_location_id from public.locations where company_id = v_company_id order by created_at limit 1; end if;
  if v_location_id is null then raise exception 'No hay punto de venta configurado.'; end if;
  select tax_rate, document_types, coalesce(iva_enabled, true) into v_tax_rate, v_doc_types, v_iva_enabled from public.companies where id = v_company_id;
  v_tax_rate := coalesce(v_tax_rate, 0.18);
  select (dt ->> 'charges_iva')::boolean into v_charges_iva from jsonb_array_elements(coalesce(v_doc_types,'[]'::jsonb)) dt
    where lower(dt ->> 'name') = lower(coalesce(p_document_type,'')) limit 1;
  v_charges_iva := coalesce(v_charges_iva, true) and v_iva_enabled;
  select coalesce(name,'Publico general') into v_customer_name from public.customers
    where id = p_customer_id and company_id = v_company_id and deleted_at is null;
  v_customer_name := coalesce(v_customer_name,'Publico general');
  v_sale_number := 'V-' || to_char(now(),'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));
  insert into public.sales (company_id, location_id, customer_id, sale_number, document_type, payment_method, customer_name, subtotal, tax, total, created_by, exchange_rate, exchange_rate_currency, balance_due)
  values (v_company_id, v_location_id, p_customer_id, v_sale_number, coalesce(p_document_type,'Ticket'), coalesce(p_payment_method,'Efectivo'), v_customer_name, 0,0,0, auth.uid(), p_exchange_rate, nullif(btrim(coalesce(p_exchange_rate_currency,'')),''), 0)
  returning id into v_sale_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((v_item ->> 'qty')::numeric, 0);
    if v_qty <= 0 then raise exception 'Cantidad invalida.'; end if;
    select * into v_product from public.products where id = (v_item ->> 'product_id')::uuid and company_id = v_company_id and deleted_at is null and active = true;
    if not found then raise exception 'Producto no encontrado.'; end if;

    v_price_includes_tax := coalesce(v_product.price_includes_tax, true);
    v_variant_id := nullif(v_item ->> 'variant_id','')::uuid;

    if v_variant_id is not null then
      select * into v_variant from public.product_variants
        where id = v_variant_id and product_id = v_product.id and company_id = v_company_id
          and is_active = true and deleted_at is null;
      if not found then raise exception 'Variante no encontrada para el producto %.', v_product.name; end if;

      -- SECURITY: server-side price only; never trust client-supplied unit_price/price.
      v_unit_price := coalesce(v_variant.price_override, v_product.price);
      v_unit_cost  := coalesce(v_variant.cost_override, v_product.cost);

      select stock into v_loc_stock from public.product_variant_locations
        where product_variant_id = v_variant.id and location_id = v_location_id for update;
      if not found then raise exception 'El producto % no esta asignado a este punto de venta.', v_product.name; end if;
      if v_loc_stock < v_qty then raise exception 'Stock insuficiente para % en este local.', v_product.name; end if;

      if not v_charges_iva then
        v_line_total := round(v_unit_price * v_qty, 2); v_line_tax := 0;
      elsif v_price_includes_tax then
        v_line_total := round(v_unit_price * v_qty, 2); v_line_tax := round(v_line_total - v_line_total/(1+v_tax_rate), 2);
      else
        v_line_total := round(v_unit_price * v_qty * (1+v_tax_rate), 2); v_line_tax := round(v_unit_price * v_qty * v_tax_rate, 2);
      end if;
      v_total := v_total + v_line_total; v_tax := v_tax + v_line_tax;

      v_label_parts := array[]::text[];
      for v_attr_key, v_attr_val in select key, value::text from jsonb_each_text(coalesce(v_variant.attributes,'{}'::jsonb)) loop
        v_label_parts := v_label_parts || (v_attr_key || ' ' || v_attr_val);
      end loop;
      v_variant_label := array_to_string(v_label_parts, ' / ');

      insert into public.sale_items (company_id, location_id, sale_id, product_id, product_variant_id, variant_label, product_name, qty, unit_price, total, cost, tax_amount, price_includes_tax)
      values (v_company_id, v_location_id, v_sale_id, v_product.id, v_variant.id, v_variant_label, v_product.name, v_qty, v_unit_price, v_line_total, v_unit_cost, v_line_tax, case when v_charges_iva then v_price_includes_tax else true end);

      update public.product_variant_locations set stock = stock - v_qty, updated_at = now()
        where product_variant_id = v_variant.id and location_id = v_location_id;

      update public.products set stock = (
        select coalesce(sum(pvl.stock),0)
        from public.product_variant_locations pvl
        join public.product_variants pv on pv.id = pvl.product_variant_id
        where pv.product_id = v_product.id
      ) where id = v_product.id;

      insert into public.stock_movements (company_id, location_id, product_id, product_variant_id, movement_type, qty, reference_type, reference_id, notes)
      values (v_company_id, v_location_id, v_product.id, v_variant.id, 'sale', -v_qty, 'sale', v_sale_id, 'Venta POS');

    else
      -- SECURITY: server-side price only; never trust client-supplied unit_price/price.
      v_unit_price := v_product.price;
      v_unit_cost := v_product.cost;

      select stock into v_loc_stock from public.product_locations where product_id = v_product.id and location_id = v_location_id for update;
      if not found then raise exception 'El producto % no esta asignado a este punto de venta.', v_product.name; end if;
      if v_loc_stock < v_qty then raise exception 'Stock insuficiente para % en este local.', v_product.name; end if;
      if not v_charges_iva then
        v_line_total := round(v_unit_price * v_qty, 2); v_line_tax := 0;
      elsif v_price_includes_tax then
        v_line_total := round(v_unit_price * v_qty, 2); v_line_tax := round(v_line_total - v_line_total/(1+v_tax_rate), 2);
      else
        v_line_total := round(v_unit_price * v_qty * (1+v_tax_rate), 2); v_line_tax := round(v_unit_price * v_qty * v_tax_rate, 2);
      end if;
      v_total := v_total + v_line_total; v_tax := v_tax + v_line_tax;

      insert into public.sale_items (company_id, location_id, sale_id, product_id, product_name, qty, unit_price, total, cost, tax_amount, price_includes_tax)
      values (v_company_id, v_location_id, v_sale_id, v_product.id, v_product.name, v_qty, v_unit_price, v_line_total, v_unit_cost, v_line_tax, case when v_charges_iva then v_price_includes_tax else true end);

      update public.product_locations set stock = stock - v_qty, updated_at = now() where product_id = v_product.id and location_id = v_location_id;
      update public.products set stock = (select coalesce(sum(stock),0) from public.product_locations where product_id = v_product.id) where id = v_product.id;
      insert into public.stock_movements (company_id, location_id, product_id, movement_type, qty, reference_type, reference_id, notes)
      values (v_company_id, v_location_id, v_product.id, 'sale', -v_qty, 'sale', v_sale_id, 'Venta POS');
    end if;
  end loop;

  v_subtotal := v_total - v_tax;

  if p_is_credit then
    v_down_payment := greatest(0, coalesce(p_down_payment, 0));
    if v_down_payment > v_total then v_down_payment := v_total; end if;
    v_balance_due := round(v_total - v_down_payment, 2);
  else
    v_down_payment := 0;
    v_balance_due := 0;
  end if;

  update public.sales set subtotal = v_subtotal, tax = v_tax, total = v_total, balance_due = v_balance_due
    where id = v_sale_id;

  if p_is_credit and v_down_payment > 0 then
    insert into public.sale_payments (company_id, sale_id, amount, payment_method, created_by)
    values (v_company_id, v_sale_id, v_down_payment, coalesce(p_payment_method, 'Efectivo'), auth.uid());
  end if;

  return jsonb_build_object(
    'sale_id', v_sale_id,
    'subtotal', v_subtotal,
    'tax', v_tax,
    'total', v_total,
    'balance_due', v_balance_due
  );
end;
$function$;

REVOKE EXECUTE ON FUNCTION public.create_sale(uuid, text, text, jsonb, uuid, numeric, text, boolean, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_sale(uuid, text, text, jsonb, uuid, numeric, text, boolean, numeric) TO authenticated, service_role;

-- ------------------------------------------------------------------
-- complete_order: agrega p_is_credit / p_down_payment
-- ------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.complete_order(uuid, text, text, numeric, text);

CREATE OR REPLACE FUNCTION public.complete_order(
  p_order_id uuid,
  p_document_type text,
  p_payment_method text,
  p_exchange_rate numeric DEFAULT NULL,
  p_exchange_rate_currency text DEFAULT NULL,
  p_is_credit boolean DEFAULT false,
  p_down_payment numeric DEFAULT 0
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
                            exchange_rate, exchange_rate_currency, balance_due)
  VALUES (v_company_id, v_location_id, v_order.customer_id, v_sale_number,
          coalesce(p_document_type, 'Recibo'), coalesce(p_payment_method, 'Efectivo'),
          v_customer_name, 0, 0, 0, auth.uid(), p_exchange_rate,
          nullif(btrim(coalesce(p_exchange_rate_currency, '')), ''), 0)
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

REVOKE ALL ON FUNCTION public.complete_order(uuid, text, text, numeric, text, boolean, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_order(uuid, text, text, numeric, text, boolean, numeric) TO authenticated;

-- ------------------------------------------------------------------
-- register_sale_payment: registra un abono contra una venta a credito
-- ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_sale_payment(
  p_sale_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_company_id uuid;
  v_sale public.sales%rowtype;
  v_amount numeric(12,2);
  v_new_balance numeric(12,2);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
  IF public.current_user_is_demo() THEN
    RAISE EXCEPTION 'Esta accion esta deshabilitada en el Modo de Prueba.';
  END IF;

  v_company_id := public.current_user_company_id();
  IF v_company_id IS NULL THEN RAISE EXCEPTION 'El usuario no tiene empresa asociada.'; END IF;

  SELECT * INTO v_sale FROM public.sales
    WHERE id = p_sale_id AND company_id = v_company_id AND deleted_at IS NULL
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Venta no encontrada.'; END IF;

  v_amount := round(coalesce(p_amount, 0), 2);
  IF v_amount <= 0 THEN RAISE EXCEPTION 'El monto del abono debe ser mayor a 0.'; END IF;
  IF v_amount > v_sale.balance_due + 0.005 THEN
    RAISE EXCEPTION 'El abono (%) no puede ser mayor al saldo pendiente (%).', v_amount, v_sale.balance_due;
  END IF;

  INSERT INTO public.sale_payments (company_id, sale_id, amount, payment_method, notes, created_by)
  VALUES (v_company_id, p_sale_id, v_amount, coalesce(p_payment_method, 'Efectivo'), nullif(btrim(coalesce(p_notes, '')), ''), auth.uid());

  v_new_balance := round(v_sale.balance_due - v_amount, 2);
  IF v_new_balance < 0 THEN v_new_balance := 0; END IF;

  UPDATE public.sales SET balance_due = v_new_balance, updated_at = now() WHERE id = p_sale_id;

  RETURN jsonb_build_object('sale_id', p_sale_id, 'balance_due', v_new_balance);
END;
$$;

REVOKE ALL ON FUNCTION public.register_sale_payment(uuid, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_sale_payment(uuid, numeric, text, text) TO authenticated;
