-- ==================================================================
-- Tienda Agil - Cerrar sesion de un usuario al cambiarle la clave
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 33_wholesale_pricing.sql).
--
-- Hasta ahora, cuando un admin le cambia la clave a otro usuario desde
-- Equipo, la sesion que ese usuario tenga abierta en su navegador seguia
-- viva (el token de acceso sigue siendo valido hasta que expire solo, ~1
-- hora) — eso causaba errores confusos como "No autenticado" en llamadas
-- que dependen de datos frescos del perfil. Esta funcion borra las
-- sesiones activas de ese usuario en la tabla interna de autenticacion,
-- forzando que tenga que volver a iniciar sesion con la clave nueva.
-- ==================================================================

create or replace function public.admin_revoke_user_sessions(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  delete from auth.sessions where user_id = p_user_id;
end;
$function$;

revoke execute on function public.admin_revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.admin_revoke_user_sessions(uuid) to service_role;
