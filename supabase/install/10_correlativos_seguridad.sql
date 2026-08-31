-- ==================================================================
-- Tienda Agil - Fix de seguridad: bloquear escritura directa en
-- document_counters
--
-- 06_correlativos_fix.sql le dio a "authenticated" permiso para escribir
-- DIRECTO en document_counters (para solucionar un error de permisos),
-- pero eso le permite a cualquier empleado saltar/retroceder el
-- correlativo de facturas escribiendo la tabla el mismo, sin pasar por
-- la funcion next_document_number. Esta migracion revierte eso: solo la
-- funcion (SECURITY DEFINER) puede escribir en la tabla; los usuarios
-- solo pueden leerla.
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 09_ventas_credito.sql).
-- ==================================================================

DROP POLICY IF EXISTS "document_counters write scoped" ON public.document_counters;

REVOKE INSERT, UPDATE, DELETE ON public.document_counters FROM authenticated;

-- Solo queda SELECT para authenticated (ya otorgado en 05_correlativos.sql)
-- y ALL para service_role. Las escrituras solo pasan por
-- next_document_number(), que ya es SECURITY DEFINER.
