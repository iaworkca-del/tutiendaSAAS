-- ==================================================================
-- Tienda Agil - Venezuela usa "Recibo", no "Boleta"
--
-- Pega y ejecuta este archivo en el SQL Editor de tu proyecto Supabase
-- (despues de 19_orden_productos.sql). Corrige default_document_types(VE)
-- para que las tiendas NUEVAS de Venezuela salgan con "Recibo" en vez de
-- "Boleta" (las tiendas existentes ya se corrigieron directo en la tabla).
-- ==================================================================

CREATE OR REPLACE FUNCTION public.default_document_types(p_country text)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE upper(coalesce(p_country,''))
    WHEN 'EC' THEN '[{"name":"Consumidor final","charges_iva":false},{"name":"Nota de venta","charges_iva":false},{"name":"Factura","charges_iva":true}]'::jsonb
    WHEN 'PE' THEN '[{"name":"Boleta","charges_iva":true},{"name":"Factura","charges_iva":true}]'::jsonb
    WHEN 'CO' THEN '[{"name":"Tiquete POS","charges_iva":true},{"name":"Factura electrónica","charges_iva":true}]'::jsonb
    WHEN 'MX' THEN '[{"name":"Nota de venta","charges_iva":false},{"name":"Factura","charges_iva":true}]'::jsonb
    WHEN 'CL' THEN '[{"name":"Boleta","charges_iva":true},{"name":"Factura","charges_iva":true}]'::jsonb
    WHEN 'AR' THEN '[{"name":"Ticket","charges_iva":true},{"name":"Factura","charges_iva":true}]'::jsonb
    WHEN 'BO' THEN '[{"name":"Factura","charges_iva":true}]'::jsonb
    WHEN 'CR' THEN '[{"name":"Tiquete","charges_iva":true},{"name":"Factura","charges_iva":true}]'::jsonb
    WHEN 'DO' THEN '[{"name":"Factura de consumo","charges_iva":false},{"name":"Factura crédito fiscal","charges_iva":true}]'::jsonb
    WHEN 'VE' THEN '[{"name":"Nota de venta","charges_iva":false},{"name":"Recibo","charges_iva":true},{"name":"Factura","charges_iva":true}]'::jsonb
    ELSE '[{"name":"Nota de venta","charges_iva":false},{"name":"Recibo","charges_iva":true},{"name":"Factura","charges_iva":true}]'::jsonb
  END;
$$;

-- Por si alguna tienda VE quedó sin corregir (recién registrada entre que
-- detectamos el problema y aplicamos este parche).
UPDATE public.companies
SET document_types = (
  SELECT jsonb_agg(
    CASE WHEN elem ->> 'name' = 'Boleta' THEN jsonb_set(elem, '{name}', '"Recibo"')
         ELSE elem END
  )
  FROM jsonb_array_elements(document_types) elem
),
updated_at = now()
WHERE country_code = 'VE'
  AND document_types @> '[{"name":"Boleta"}]'::jsonb;
