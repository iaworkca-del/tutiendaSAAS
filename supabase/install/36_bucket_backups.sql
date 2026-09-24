-- ==================================================================
-- Tienda Agil - Bucket de respaldos completos por empresa
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 35_fix_document_types_trigger.sql).
--
-- Crea el bucket "company-backups" (PRIVADO, a diferencia del de fotos de
-- producto) donde queda una copia del backup completo de cada empresa
-- ademas de la descarga local — asi no depende de que el dueño guarde bien
-- el archivo. Cada empresa solo puede leer/escribir sus propios backups.
-- ==================================================================

insert into storage.buckets (id, name, public)
values ('company-backups', 'company-backups', false)
on conflict (id) do update set public = excluded.public;

drop policy if exists "company-backups company read" on storage.objects;
create policy "company-backups company read"
  on storage.objects for select
  using (
    bucket_id = 'company-backups'
    and (storage.foldername(name))[1] = 'companies'
    and (storage.foldername(name))[2] = public.current_user_company_id()::text
  );

drop policy if exists "company-backups company write" on storage.objects;
create policy "company-backups company write"
  on storage.objects for insert
  with check (
    bucket_id = 'company-backups'
    and (storage.foldername(name))[1] = 'companies'
    and (storage.foldername(name))[2] = public.current_user_company_id()::text
  );

drop policy if exists "company-backups company update" on storage.objects;
create policy "company-backups company update"
  on storage.objects for update
  using (
    bucket_id = 'company-backups'
    and (storage.foldername(name))[1] = 'companies'
    and (storage.foldername(name))[2] = public.current_user_company_id()::text
  )
  with check (
    bucket_id = 'company-backups'
    and (storage.foldername(name))[1] = 'companies'
    and (storage.foldername(name))[2] = public.current_user_company_id()::text
  );

-- Un admin de plataforma puede leer cualquier backup (necesario para la
-- Fase 2: restaurar una empresa que ya no tiene a nadie con sesion activa).
drop policy if exists "company-backups platform admin read" on storage.objects;
create policy "company-backups platform admin read"
  on storage.objects for select
  using (
    bucket_id = 'company-backups'
    and public.current_user_is_platform_admin()
  );
