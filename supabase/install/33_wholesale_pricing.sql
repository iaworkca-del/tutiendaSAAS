-- ==================================================================
-- Tienda Agil - Precio mayorista opcional por producto
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 32_product_photos_storage.sql).
--
-- Agrega dos columnas opcionales a products: un "precio mayor" y la
-- cantidad minima de unidades en el carrito a partir de la cual se
-- aplica ese precio en vez del precio normal. Si un producto no tiene
-- estos valores (null), se comporta exactamente igual que antes — es
-- 100% opcional y aplica a cualquier tipo de negocio, no solo
-- distribuidoras/mayoristas. El calculo se hace en el cliente (POS y
-- Pedidos), igual que el resto de los precios de esta app.
-- ==================================================================

alter table public.products
  add column if not exists wholesale_price numeric(12,2) null;

alter table public.products
  add column if not exists wholesale_min_qty numeric(12,3) null;

comment on column public.products.wholesale_price is
  'Precio por mayor (opcional). Si es null, el producto no tiene precio mayorista.';
comment on column public.products.wholesale_min_qty is
  'Cantidad minima en el carrito para que aplique wholesale_price (opcional).';
