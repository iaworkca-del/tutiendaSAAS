-- ==================================================================
-- Tienda Agil - Tasa de cambio historica en movimientos bancarios
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 30_caja_todas_formas_pago.sql).
--
-- Las tarjetas de cuentas en Bancos ya muestran el saldo en Bs a la tasa
-- de HOY (tasa en vivo). Pero los movimientos individuales no guardaban
-- ninguna tasa: si se mostraba un equivalente en Bs, siempre se veia con
-- la tasa de HOY, aunque el movimiento sea de hace una semana. Esto agrega
-- columnas para guardar la tasa vigente en el momento en que se registro
-- cada movimiento (venta, abono o compra), igual que ya se hace en "sales".
-- ==================================================================

ALTER TABLE public.bank_movements
  ADD COLUMN IF NOT EXISTS exchange_rate numeric(14,4),
  ADD COLUMN IF NOT EXISTS exchange_rate_currency text;
