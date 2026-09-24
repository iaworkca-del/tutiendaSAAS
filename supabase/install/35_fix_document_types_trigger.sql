-- ==================================================================
-- Tienda Agil - Unificar el trigger que asigna tipos de documento
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 34_revocar_sesiones.sql).
--
-- Con el tiempo quedaron dos versiones de la logica que asigna los "tipos
-- de documento" (Recibo/Factura/Boleta...) a una empresa nueva: una vieja
-- (companies_default_document_types, con "Boleta" fijo para Venezuela) y
-- otra corregida (companies_apply_country_settings, que lee de la tabla
-- country_settings). No estaba claro cual de las dos quedo realmente activa
-- en la base de datos — esto explico por que empresas nuevas de Venezuela
-- (ej. Pau Bijoux) seguian naciendo con "Boleta" en vez de "Recibo" aunque
-- country_settings ya estuviera corregido. Este archivo deja UNA sola
-- version activa (la que lee de country_settings) y de paso corrige
-- cualquier empresa existente que haya quedado desincronizada.
-- ==================================================================

-- 1) Elimina cualquier trigger viejo que pueda estar compitiendo.
drop trigger if exists companies_default_document_types on public.companies;
drop trigger if exists companies_apply_country_settings on public.companies;

-- 2) Recrea la unica version correcta: al crear una empresa, copia tasa de
--    impuesto, nombre de impuesto, etiqueta de ID fiscal y tipos de
--    documento desde country_settings segun el pais elegido.
create or replace function public.apply_country_settings_to_company()
returns trigger language plpgsql security definer set search_path = public as $$
declare cs public.country_settings%rowtype;
begin
  select * into cs from public.country_settings where country_code = new.country_code;
  if found then
    new.tax_rate := cs.tax_rate;
    new.tax_name := cs.tax_name;
    new.fiscal_id_label := cs.fiscal_id_label;
    new.document_types := cs.document_types;
  end if;
  return new;
end; $$;

create trigger companies_apply_country_settings
  before insert on public.companies for each row
  execute function public.apply_country_settings_to_company();

-- 3) Si alguien vuelve a corregir country_settings mas adelante, que se
--    propague solo a las empresas de ese pais automaticamente.
create or replace function public.propagate_country_settings()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.companies set
    tax_rate = new.tax_rate, tax_name = new.tax_name,
    fiscal_id_label = new.fiscal_id_label, document_types = new.document_types, updated_at = now()
  where country_code = new.country_code;
  return new;
end; $$;

drop trigger if exists country_settings_propagate on public.country_settings;
create trigger country_settings_propagate
  after update on public.country_settings for each row
  execute function public.propagate_country_settings();

-- 4) Corrige puntualmente las empresas de Venezuela que ya nacieron con
--    "Boleta" mientras las dos versiones del trigger competian — a
--    proposito NO se toca tax_rate/tax_name/fiscal_id_label ni empresas de
--    otros paises, para no pisar ningun ajuste manual que el dueno haya
--    hecho a su propia configuracion.
update public.companies
set document_types = (
  select jsonb_agg(
    case when elem ->> 'name' = 'Boleta' then jsonb_set(elem, '{name}', '"Recibo"')
         else elem end
  )
  from jsonb_array_elements(document_types) elem
), updated_at = now()
where country_code = 'VE'
  and document_types @> '[{"name":"Boleta"}]'::jsonb;
