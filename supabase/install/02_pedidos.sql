-- ==================================================================
-- Tienda Agil - Modulo de Pedidos (encargos de clientes)
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 01_install.sql). Crea las tablas orders/order_items,
-- RLS y el RPC create_order.
-- ==================================================================

CREATE TABLE IF NOT EXISTS public.orders (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  location_id uuid REFERENCES public.locations(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name text,
  order_number text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','preparing','ready','completed','canceled')),
  notes text,
  expected_date date,
  total numeric(12,2) NOT NULL DEFAULT 0,
  sale_id uuid REFERENCES public.sales(id) ON DELETE SET NULL,
  is_demo_data boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (company_id, order_number)
);

CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_variant_id uuid REFERENCES public.product_variants(id) ON DELETE SET NULL,
  product_name text NOT NULL DEFAULT '',
  variant_label text,
  qty numeric(12,3) NOT NULL CHECK (qty > 0),
  unit_price numeric(12,2) NOT NULL DEFAULT 0,
  total numeric(12,2) NOT NULL DEFAULT 0,
  is_demo_data boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS orders_company_date_idx ON public.orders(company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON public.order_items(order_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.orders TO authenticated;
GRANT ALL ON public.orders TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_items TO authenticated;
GRANT ALL ON public.order_items TO service_role;

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "orders select scoped" ON public.orders;
CREATE POLICY "orders select scoped" ON public.orders
  FOR SELECT TO authenticated
  USING (public.can_select_company(company_id, is_demo_data));

DROP POLICY IF EXISTS "orders write scoped" ON public.orders;
CREATE POLICY "orders write scoped" ON public.orders
  FOR ALL TO authenticated
  USING (public.can_write_company(company_id))
  WITH CHECK (public.can_write_company(company_id));

DROP POLICY IF EXISTS "order_items select scoped" ON public.order_items;
CREATE POLICY "order_items select scoped" ON public.order_items
  FOR SELECT TO authenticated
  USING (public.can_select_company(company_id, is_demo_data));

DROP POLICY IF EXISTS "order_items write scoped" ON public.order_items;
CREATE POLICY "order_items write scoped" ON public.order_items
  FOR ALL TO authenticated
  USING (public.can_write_company(company_id))
  WITH CHECK (public.can_write_company(company_id));

DROP TRIGGER IF EXISTS prevent_demo_orders_write ON public.orders;
CREATE TRIGGER prevent_demo_orders_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.reject_demo_write();

DROP TRIGGER IF EXISTS prevent_demo_order_items_write ON public.order_items;
CREATE TRIGGER prevent_demo_order_items_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.reject_demo_write();

DROP TRIGGER IF EXISTS touch_orders_updated_at ON public.orders;
CREATE TRIGGER touch_orders_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- create_order: valida y crea el pedido + sus lineas (no afecta stock; el stock
-- se descuenta recien cuando el pedido se completa y se convierte en venta,
-- vía create_sale desde el frontend).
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
                              status, notes, expected_date, total)
  VALUES (v_company_id, v_location_id, nullif(p_customer_id, '00000000-0000-0000-0000-000000000000'::uuid),
          nullif(btrim(coalesce(p_customer_name, '')), ''), v_order_number, 'pending',
          nullif(btrim(coalesce(p_notes, '')), ''), p_expected_date, v_total)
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
