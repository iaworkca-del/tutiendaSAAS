-- ==================================================================
-- Tienda Agil - Integraciones externas (Katalogo Digital / Menu Digital)
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 22_limite_planes.sql). Crea:
--   - external_catalog_links: vincula una empresa de Tu Tienda con un
--     negocio de Katalogo Digital o Menu Digital (opcional, uno por fuente).
--   - external_order_receipts: registro de pedidos ya recibidos por webhook,
--     para no duplicarlos si el otro sistema reintenta el envio.
-- La Edge Function "external-order-webhook" usa el service_role (no RLS)
-- para leer/escribir estas tablas; las policies de abajo son para que el
-- dueno de la empresa pueda ver/gestionar su propio vinculo desde el panel.
-- ==================================================================

CREATE TABLE IF NOT EXISTS public.external_catalog_links (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('katalogo_digital', 'menu_digital')),
  external_business_id text NOT NULL,
  external_slug text,
  webhook_secret text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, source),
  UNIQUE (source, external_business_id)
);

CREATE TABLE IF NOT EXISTS public.external_order_receipts (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  link_id uuid NOT NULL REFERENCES public.external_catalog_links(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  external_order_id text NOT NULL,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (link_id, external_order_id)
);

CREATE INDEX IF NOT EXISTS external_catalog_links_company_idx
  ON public.external_catalog_links(company_id);
CREATE INDEX IF NOT EXISTS external_order_receipts_company_idx
  ON public.external_order_receipts(company_id, created_at DESC);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.external_catalog_links TO authenticated;
GRANT ALL ON public.external_catalog_links TO service_role;
GRANT SELECT ON public.external_order_receipts TO authenticated;
GRANT ALL ON public.external_order_receipts TO service_role;

ALTER TABLE public.external_catalog_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_order_receipts ENABLE ROW LEVEL SECURITY;

-- Solo el admin de la empresa gestiona su propio vinculo (trae un secreto
-- sensible: nadie de otra empresa debe poder leerlo).
DROP POLICY IF EXISTS "external_catalog_links admin only" ON public.external_catalog_links;
CREATE POLICY "external_catalog_links admin only" ON public.external_catalog_links
  FOR ALL TO authenticated
  USING (
    public.can_write_company(company_id)
    AND EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'admin'
    )
  )
  WITH CHECK (
    public.can_write_company(company_id)
    AND EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'admin'
    )
  );

DROP POLICY IF EXISTS "external_order_receipts select scoped" ON public.external_order_receipts;
CREATE POLICY "external_order_receipts select scoped" ON public.external_order_receipts
  FOR SELECT TO authenticated
  USING (public.can_select_company(company_id, false));

DROP TRIGGER IF EXISTS prevent_demo_external_links_write ON public.external_catalog_links;
CREATE TRIGGER prevent_demo_external_links_write
  BEFORE INSERT OR UPDATE OR DELETE ON public.external_catalog_links
  FOR EACH ROW EXECUTE FUNCTION public.reject_demo_write();

DROP TRIGGER IF EXISTS touch_external_links_updated_at ON public.external_catalog_links;
CREATE TRIGGER touch_external_links_updated_at
  BEFORE UPDATE ON public.external_catalog_links
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
