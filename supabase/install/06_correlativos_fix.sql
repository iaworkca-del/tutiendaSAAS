-- ==================================================================
-- Tienda Agil - Fix: permiso de escritura en document_counters
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 05_correlativos.sql). El contador de correlativos
-- solo tenia permiso de LECTURA para los usuarios; la funcion que lo
-- incrementa es SECURITY DEFINER pero igual necesita una policy de
-- escritura explicita para no chocar con RLS. Esto arregla el error
-- "No tienes permisos para realizar esta accion" al facturar.
-- ==================================================================

GRANT INSERT, UPDATE ON public.document_counters TO authenticated;

DROP POLICY IF EXISTS "document_counters write scoped" ON public.document_counters;
CREATE POLICY "document_counters write scoped" ON public.document_counters
  FOR ALL TO authenticated
  USING (public.can_write_company(company_id))
  WITH CHECK (public.can_write_company(company_id));
