-- ==================================================================
-- Tienda Agil - Caracteristicas (vinetas) editables por plan
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 16_planes_publicos.sql). Agrega
-- subscription_plans.features (lista de texto) para poder editar,
-- desde Super Admin > Planes, las vinetas que se muestran en la
-- landing publica debajo del resumen de limites de cada plan.
-- ==================================================================

ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS features jsonb NOT NULL DEFAULT '[]'::jsonb;
