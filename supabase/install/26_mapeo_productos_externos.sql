-- ==================================================================
-- Tienda Agil - Mapeo de productos con Katalogo Digital / Menu Digital
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 25_pedidos_producto_externo.sql).
--
-- Vincula cada producto del catalogo externo con su producto equivalente
-- en Tu Tienda (creado por la funcion "import-external-catalog"). Con este
-- mapeo, los pedidos que llegan por el webhook ya traen product_id, así
-- que al facturarlos con "Completar y facturar" SI descuentan stock real
-- del inventario de Tu Tienda (antes quedaban sin producto vinculado, ver
-- 25_pedidos_producto_externo.sql).
-- ==================================================================

CREATE TABLE IF NOT EXISTS public.external_product_links (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  link_id uuid NOT NULL REFERENCES public.external_catalog_links(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  external_product_id text NOT NULL,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (link_id, external_product_id)
);

CREATE INDEX IF NOT EXISTS external_product_links_company_idx
  ON public.external_product_links(company_id);

GRANT SELECT ON public.external_product_links TO authenticated;
GRANT ALL ON public.external_product_links TO service_role;

ALTER TABLE public.external_product_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "external_product_links select scoped" ON public.external_product_links;
CREATE POLICY "external_product_links select scoped" ON public.external_product_links
  FOR SELECT TO authenticated
  USING (public.can_select_company(company_id, false));
