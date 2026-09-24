-- ==================================================================
-- Tienda Agil - Sincronizar la tasa de cambio (BCV/manual) entre dispositivos
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 27_recibo_publico.sql).
--
-- Igual que pasaba con los metodos de pago (24_metodos_pago_sync.sql): la
-- fuente de la tasa elegida en Configuracion (BCV Dolar / BCV Euro / Manual,
-- y el valor de la tasa manual) se guardaba SOLO en localStorage del
-- navegador — por eso un usuario que entraba desde otro dispositivo no veia
-- los montos en Bs configurados por el dueño (volvia siempre al valor por
-- defecto). Esta columna permite guardar esa eleccion en la empresa.
-- ==================================================================

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS exchange_rate_settings jsonb;
