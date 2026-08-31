-- ==================================================================
-- Tienda Agil - Reporte diario de ventas, productos y utilidad
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 17_planes_features.sql). Crea daily_profit_report,
-- una version de profit_report que ademas agrupa por dia (zona horaria del
-- negocio), para el nuevo reporte "Ventas diarias" en Reportes.
-- ==================================================================

CREATE OR REPLACE FUNCTION public.daily_profit_report(
  p_from timestamptz DEFAULT NULL,
  p_to   timestamptz DEFAULT NULL,
  p_location_id uuid DEFAULT NULL,
  p_tz text DEFAULT 'UTC'
) RETURNS TABLE (
  sale_day date,
  product_id uuid,
  product_name text,
  qty numeric,
  revenue numeric,
  cost numeric,
  profit numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    (s.sale_date AT TIME ZONE p_tz)::date AS sale_day,
    si.product_id,
    COALESCE(MAX(si.product_name), 'Producto') AS product_name,
    SUM(si.qty)::numeric AS qty,
    SUM(si.net_revenue)::numeric AS revenue,
    SUM(si.qty * COALESCE(si.cost, 0))::numeric AS cost,
    (SUM(si.net_revenue) - SUM(si.qty * COALESCE(si.cost, 0)))::numeric AS profit
  FROM public.sale_items si
  JOIN public.sales s ON s.id = si.sale_id
  WHERE s.company_id = public.current_user_company_id()
    AND s.deleted_at IS NULL
    AND (p_location_id IS NULL OR s.location_id = p_location_id)
    AND public.user_can_access_location(s.location_id)
    AND (p_from IS NULL OR s.sale_date >= p_from)
    AND (p_to   IS NULL OR s.sale_date <  p_to)
  GROUP BY sale_day, si.product_id
  ORDER BY sale_day DESC, profit DESC;
$$;

REVOKE ALL ON FUNCTION public.daily_profit_report(timestamptz, timestamptz, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.daily_profit_report(timestamptz, timestamptz, uuid, text) TO authenticated;
