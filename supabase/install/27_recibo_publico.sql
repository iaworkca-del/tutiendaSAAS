-- ==================================================================
-- Tienda Agil - Comprobante público de una venta (para compartir por WhatsApp)
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 26_mapeo_productos_externos.sql).
--
-- No hace falta ningun almacenamiento de archivos: igual que Katalogo
-- Digital / Menu Digital, el link que se comparte apunta a una pagina
-- publica de Tu Tienda que muestra el recibo EN VIVO leyendo esta funcion
-- (no un PDF guardado en algun lado). Solo expone los datos minimos de un
-- recibo — nunca el listado de ventas de la empresa — y usa el UUID de la
-- venta (imposible de adivinar) como si fuera el "codigo" del comprobante.
-- ==================================================================

CREATE OR REPLACE FUNCTION public.get_public_receipt(p_sale_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_sale public.sales%rowtype;
  v_company public.companies%rowtype;
  v_items jsonb;
BEGIN
  SELECT * INTO v_sale FROM public.sales WHERE id = p_sale_id AND deleted_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT * INTO v_company FROM public.companies WHERE id = v_sale.company_id;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'product_name', si.product_name,
    'variant_label', si.variant_label,
    'qty', si.qty,
    'unit_price', si.unit_price,
    'total', si.total
  ) ORDER BY si.created_at), '[]'::jsonb)
  INTO v_items
  FROM public.sale_items si
  WHERE si.sale_id = v_sale.id;

  RETURN jsonb_build_object(
    'id', v_sale.id,
    'sale_number', v_sale.sale_number,
    'sale_date', v_sale.sale_date,
    'document_type', v_sale.document_type,
    'payment_method', v_sale.payment_method,
    'payment_reference', v_sale.payment_reference,
    'customer_name', v_sale.customer_name,
    'subtotal', v_sale.subtotal,
    'tax', v_sale.tax,
    'total', v_sale.total,
    'balance_due', v_sale.balance_due,
    'exchange_rate', v_sale.exchange_rate,
    'exchange_rate_currency', v_sale.exchange_rate_currency,
    'notes', v_sale.notes,
    'items', v_items,
    'company', jsonb_build_object(
      'name', v_company.name,
      'logo_url', v_company.logo_url,
      'fiscal_id_label', v_company.fiscal_id_label,
      'fiscal_id', v_company.fiscal_id,
      'tax_name', v_company.tax_name,
      'currency_code', v_company.currency_code,
      'locale', v_company.locale
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_receipt(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_receipt(uuid) TO anon, authenticated;
