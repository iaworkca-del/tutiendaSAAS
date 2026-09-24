-- ==================================================================
-- Tienda Agil - Sincronizar metodos de pago entre dispositivos
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 23_integraciones_externas.sql).
--
-- Hasta ahora, cuales metodos de pago estan activos/desactivados (y los
-- metodos personalizados que agrega el dueno) se guardaban SOLO en
-- localStorage del navegador (src/lib/paymentMethods.ts) — por eso al
-- entrar desde un celular u otro dispositivo nuevo, no aparecian
-- configurados y habia que volver a activarlos ahi. Esta columna permite
-- guardar esa configuracion en la empresa, para que se sincronice.
-- ==================================================================

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS payment_methods_settings jsonb;
