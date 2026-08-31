-- ==================================================================
-- Tienda Agil - Asignar plan gratuito automatico al registro publico
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase, antes de activar VITE_ENABLE_PUBLIC_REGISTRATION=true.
-- Cuando alguien se registra solo (crea su propia empresa), el trigger
-- handle_new_user() ya crea la empresa + su usuario admin + una sucursal
-- "Principal" automaticamente. Esta migracion agrega: le asigna tambien
-- el plan mas barato activo (normalmente el plan gratuito "Inicial") en
-- vez de dejarla "Sin plan".
-- ==================================================================

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_company_id uuid;
  v_company_name text;
  v_country_code text;
  v_currency_code text;
  v_locale text;
  v_is_owner boolean;
  v_plan_id uuid;
begin
  v_company_name  := coalesce(new.raw_user_meta_data ->> 'company_name', 'Mi Tienda Agil');
  v_country_code  := coalesce(new.raw_user_meta_data ->> 'country_code', 'PE');
  v_currency_code := coalesce(new.raw_user_meta_data ->> 'currency_code', 'PEN');
  v_locale        := coalesce(new.raw_user_meta_data ->> 'locale', 'es-PE');
  v_company_id    := nullif(new.raw_user_meta_data ->> 'company_id', '')::uuid;

  v_is_owner := (v_company_id is null);

  if v_company_id is null then
    -- Plan gratuito por defecto para empresas nuevas via registro publico:
    -- el plan activo mas barato (normalmente "Inicial", precio 0).
    select id into v_plan_id from public.subscription_plans
      where is_active = true
      order by price asc, created_at asc
      limit 1;

    insert into public.companies (name, contact_email, country_code, currency_code, locale,
                                  fiscal_id_label, tax_name, tax_rate, plan_id, subscription_status)
    values (v_company_name, new.email, v_country_code, v_currency_code, v_locale,
      coalesce(new.raw_user_meta_data ->> 'fiscal_id_label', 'ID fiscal'),
      coalesce(new.raw_user_meta_data ->> 'tax_name', 'Impuesto demo'),
      coalesce(nullif(new.raw_user_meta_data ->> 'tax_rate', '')::numeric, 0.18),
      v_plan_id, 'active')
    returning id into v_company_id;
  end if;

  insert into public.profiles (id, company_id, email, full_name, role,
                               is_platform_admin, is_demo, demo_mode)
  values (new.id, v_company_id, new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', v_company_name),
    case when v_is_owner then 'admin'::public.app_role else 'user'::public.app_role end,
    false,
    false, 'none')
  on conflict (id) do nothing;

  return new;
end;
$function$;
