-- ==================================================================
-- Tienda Agil - Agrega la columna "address" a customers, que faltaba
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 39_fix_servicio_en_pedidos.sql).
--
-- El codigo de la app (crear/editar cliente, y el webhook de pedidos de
-- Katalogo/Menu Digital) siempre intento guardar la direccion del cliente en
-- customers.address, pero esa columna nunca se creo con una migracion. El
-- formulario normal de clientes lo "tolera" en silencio (isMissingColumnError
-- en appData.ts) y simplemente no guarda la direccion -- pero el webhook de
-- pedidos externos NO tiene esa tolerancia: cuando un pedido trae direccion,
-- el insert del cliente nuevo fallaba por completo (error PGRST204 "Could not
-- find the 'address' column") y el pedido quedaba sin cliente vinculado
-- (ej. "Mireya Idrogo" en Nizas Accesorios, pedido P-20261001-000037).
-- ==================================================================

ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS address text;
