-- ==================================================================
-- Tienda Agil - Solo quien abrio la caja (o un admin) puede cerrarla
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 28_tasa_cambio_sync.sql).
--
-- Antes cualquier usuario con acceso a Caja en esa sucursal podia cerrar el
-- turno de otro cajero. Ahora close_cash_session() exige que quien cierra
-- sea la misma persona que abrio esa caja, o un administrador (por si el
-- cajero que abrio no esta disponible al final del dia).
-- ==================================================================

CREATE OR REPLACE FUNCTION public.close_cash_session(
  p_session_id uuid,
  p_real_amount numeric
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_company_id uuid;
  v_session public.cash_sessions%rowtype;
  v_movements numeric(12,2) := 0;
  v_cash_sales numeric(12,2) := 0;
  v_expected numeric(12,2);
  v_real numeric(12,2);
  v_diff numeric(12,2);
  v_rows int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
  IF public.current_user_is_demo() THEN
    RAISE EXCEPTION 'Esta accion esta deshabilitada en el Modo de Prueba.';
  END IF;

  v_company_id := public.current_user_company_id();
  IF v_company_id IS NULL THEN RAISE EXCEPTION 'El usuario no tiene empresa asociada.'; END IF;

  -- Lock the row so concurrent closes can't double-process
  SELECT * INTO v_session FROM public.cash_sessions
    WHERE id = p_session_id AND company_id = v_company_id
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Caja no encontrada.'; END IF;
  IF v_session.status <> 'open' THEN
    RAISE EXCEPTION 'Esta caja ya está cerrada.';
  END IF;

  -- Solo quien abrió el turno (o un admin) puede cerrarlo.
  IF v_session.opened_by IS NOT NULL
     AND v_session.opened_by <> auth.uid()
     AND public.current_user_role() <> 'admin'::public.app_role THEN
    RAISE EXCEPTION 'Solo el usuario que abrió esta caja (o un administrador) puede cerrarla.';
  END IF;

  -- Sum signed cash movements for this session (egreso is stored negative)
  SELECT coalesce(sum(amount), 0) INTO v_movements
  FROM public.cash_movements
  WHERE cash_session_id = v_session.id;

  -- Sum cash sales since the session opened in the same location
  SELECT coalesce(sum(total), 0) INTO v_cash_sales
  FROM public.sales
  WHERE company_id = v_company_id
    AND location_id = v_session.location_id
    AND deleted_at IS NULL
    AND payment_method = 'Efectivo'
    AND sale_date >= v_session.opened_at;

  v_expected := round(coalesce(v_session.opening_amount, 0) + v_movements + v_cash_sales, 2);
  v_real := round(coalesce(p_real_amount, 0), 2);
  v_diff := round(v_real - v_expected, 2);

  -- Only close if still open (defensive, race-safe)
  UPDATE public.cash_sessions SET
    status = 'closed',
    closed_at = now(),
    closed_by = auth.uid(),
    expected_amount = v_expected,
    real_amount = v_real,
    difference = v_diff,
    updated_at = now()
  WHERE id = v_session.id AND status = 'open';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN RAISE EXCEPTION 'Esta caja ya está cerrada.'; END IF;

  RETURN jsonb_build_object(
    'session_id', v_session.id,
    'opening_amount', v_session.opening_amount,
    'movements', v_movements,
    'cash_sales', v_cash_sales,
    'expected_amount', v_expected,
    'real_amount', v_real,
    'difference', v_diff
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.close_cash_session(uuid, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.close_cash_session(uuid, numeric) TO authenticated;
