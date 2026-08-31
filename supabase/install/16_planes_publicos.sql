-- ==================================================================
-- Tienda Agil - Planes visibles en la landing publica (sin login)
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 15_merma_motivo.sql). Permite que la pagina de
-- inicio (visitante anonimo) lea nombre/precio/limites de los planes
-- ACTIVOS, para mostrar siempre los mismos planes que administras en
-- el panel Super Admin (antes la landing tenia precios fijos en el HTML).
-- No expone nada sensible: la tabla solo tiene nombre, precio y limites.
-- ==================================================================

GRANT SELECT ON public.subscription_plans TO anon;

DROP POLICY IF EXISTS "plans select public active" ON public.subscription_plans;
CREATE POLICY "plans select public active" ON public.subscription_plans
  FOR SELECT TO anon
  USING (is_active = true);
