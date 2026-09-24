-- ==================================================================
-- Tienda Agil - Fotos de productos/logos en Supabase Storage
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 31_movimientos_tasa_historica.sql).
--
-- Hasta ahora cada foto (de producto, logo de tienda, logo de plataforma)
-- se guardaba como texto base64 directamente en la fila (products.image_url,
-- companies.logo_url, platform_settings.logo_url) — esto hacia mas lentas
-- las pantallas que traen productos (POS, Productos, Reportes). Este archivo
-- crea el bucket de Storage y sus políticas; el código ya actualizado sube
-- las fotos NUEVAS ahí en vez de guardarlas en la fila. Las fotos que ya
-- existen se migran aparte con scripts/backfill-photos-to-storage.mjs.
-- ==================================================================

-- 1) Bucket público (las fotos no son sensibles: ya se muestran en el
--    catálogo público y en recibos).
insert into storage.buckets (id, name, public)
values ('product-photos', 'product-photos', true)
on conflict (id) do update set public = excluded.public;

-- 2) Lectura pública para todos.
drop policy if exists "product-photos public read" on storage.objects;
create policy "product-photos public read"
  on storage.objects for select
  using (bucket_id = 'product-photos');

-- 3) Una empresa solo puede escribir bajo su propia carpeta
--    companies/{su company_id}/...
drop policy if exists "product-photos company write" on storage.objects;
create policy "product-photos company write"
  on storage.objects for insert
  with check (
    bucket_id = 'product-photos'
    and (storage.foldername(name))[1] = 'companies'
    and (storage.foldername(name))[2] = public.current_user_company_id()::text
  );

drop policy if exists "product-photos company update" on storage.objects;
create policy "product-photos company update"
  on storage.objects for update
  using (
    bucket_id = 'product-photos'
    and (storage.foldername(name))[1] = 'companies'
    and (storage.foldername(name))[2] = public.current_user_company_id()::text
  )
  with check (
    bucket_id = 'product-photos'
    and (storage.foldername(name))[1] = 'companies'
    and (storage.foldername(name))[2] = public.current_user_company_id()::text
  );

drop policy if exists "product-photos company delete" on storage.objects;
create policy "product-photos company delete"
  on storage.objects for delete
  using (
    bucket_id = 'product-photos'
    and (storage.foldername(name))[1] = 'companies'
    and (storage.foldername(name))[2] = public.current_user_company_id()::text
  );

-- 4) El logo de la plataforma (SaaS) solo lo puede escribir un admin de
--    plataforma — mismo predicado que ya protege platform_settings hoy.
drop policy if exists "product-photos platform admin write" on storage.objects;
create policy "product-photos platform admin write"
  on storage.objects for insert
  with check (
    bucket_id = 'product-photos'
    and (storage.foldername(name))[1] = 'platform'
    and public.current_user_is_platform_admin()
  );

drop policy if exists "product-photos platform admin update" on storage.objects;
create policy "product-photos platform admin update"
  on storage.objects for update
  using (
    bucket_id = 'product-photos'
    and (storage.foldername(name))[1] = 'platform'
    and public.current_user_is_platform_admin()
  )
  with check (
    bucket_id = 'product-photos'
    and (storage.foldername(name))[1] = 'platform'
    and public.current_user_is_platform_admin()
  );
