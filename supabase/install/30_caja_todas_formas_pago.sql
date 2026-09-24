-- ==================================================================
-- Tienda Agil - Caja considera TODAS las formas de pago del turno
--
-- Pega y ejecuta este archivo UNA vez en el SQL Editor de tu proyecto
-- Supabase (despues de 29_caja_cierre_apertor.sql).
--
-- Hasta ahora Caja solo contaba las ventas en Efectivo. Este cambio hace que
-- el "esperado" (y el cierre/arqueo) sumen TODAS las formas de pago usadas
-- en el turno (Efectivo, tarjeta, Pago Movil, etc.), cada una por separado:
-- el monto inicial y los ingresos/egresos manuales siguen aplicando solo a
-- Efectivo (son ajustes al cajon fisico), pero cada forma de pago se
-- confirma/ajusta con su propio monto real al cerrar. Se guarda el desglose
-- completo en la nueva columna "by_method" para poder mostrarlo despues.
-- ==================================================================

ALTER TABLE public.cash_sessions
  ADD COLUMN IF NOT EXISTS by_method jsonb;

CREATE OR REPLACE FUNCTION public.close_cash_session(
  p_session_id uuid,
  p_real_amounts jsonb DEFAULT '[]'::jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_company_id uuid;
  v_session public.cash_sessions%rowtype;
  v_movements numeric(12,2) := 0;
  v_by_method jsonb := '[]'::jsonb;
  v_expected_total numeric(12,2) := 0;
  v_real_total numeric(12,2) := 0;
  v_rec record;
  v_real numeric(12,2);
  v_expected numeric(12,2);
  v_rows int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'No autenticado.'; END IF;
  IF public.current_user_is_demo() THEN
    RAISE EXCEPTION 'Esta accion esta deshabilitada en el Modo de Prueba.';
  END IF;

  v_company_id := public.current_user_company_id();
  IF v_company_id IS NULL THEN RAISE EXCEPTION 'El usuario no tiene empresa asociada.'; END IF;

  SELECT * INTO v_session FROM public.cash_sessions
    WHERE id = p_session_id AND company_id = v_company_id
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Caja no encontrada.'; END IF;
  IF v_session.status <> 'open' THEN
    RAISE EXCEPTION 'Esta caja ya está cerrada.';
  END IF;

  IF v_session.opened_by IS NOT NULL
     AND v_session.opened_by <> auth.uid()
     AND public.current_user_role() <> 'admin'::public.app_role THEN
    RAISE EXCEPTION 'Solo el usuario que abrió esta caja (o un administrador) puede cerrarla.';
  END IF;

  SELECT coalesce(sum(amount), 0) INTO v_movements
  FROM public.cash_movements
  WHERE cash_session_id = v_session.id;

  FOR v_rec IN
    SELECT method, coalesce(sum(total), 0) AS sales_total
    FROM (
      SELECT payment_method AS method, total FROM public.sales
      WHERE company_id = v_company_id
        AND location_id = v_session.location_id
        AND deleted_at IS NULL
        AND sale_date >= v_session.opened_at
      UNION ALL
      SELECT 'Efectivo', 0  -- asegura que Efectivo siempre aparezca, aunque no haya ventas en efectivo
    ) s
    GROUP BY method
  LOOP
    v_expected := round(
      v_rec.sales_total
      + (CASE WHEN v_rec.method = 'Efectivo' THEN coalesce(v_session.opening_amount, 0) + v_movements ELSE 0 END),
      2
    );
    v_real := coalesce((
      SELECT (item ->> 'real')::numeric
      FROM jsonb_array_elements(coalesce(p_real_amounts, '[]'::jsonb)) item
      WHERE item ->> 'method' = v_rec.method
      LIMIT 1
    ), v_expected);
    v_expected_total := v_expected_total + v_expected;
    v_real_total := v_real_total + v_real;
    v_by_method := v_by_method || jsonb_build_object(
      'method', v_rec.method,
      'expected', v_expected,
      'real', v_real,
      'difference', round(v_real - v_expected, 2)
    );
  END LOOP;

  v_expected_total := round(v_expected_total, 2);
  v_real_total := round(v_real_total, 2);

  UPDATE public.cash_sessions SET
    status = 'closed',
    closed_at = now(),
    closed_by = auth.uid(),
    expected_amount = v_expected_total,
    real_amount = v_real_total,
    difference = round(v_real_total - v_expected_total, 2),
    by_method = v_by_method,
    updated_at = now()
  WHERE id = v_session.id AND status = 'open';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN RAISE EXCEPTION 'Esta caja ya está cerrada.'; END IF;

  RETURN jsonb_build_object(
    'session_id', v_session.id,
    'expected_amount', v_expected_total,
    'real_amount', v_real_total,
    'difference', round(v_real_total - v_expected_total, 2),
    'by_method', v_by_method
  );
END;
$function$;

-- La versión anterior tomaba (uuid, numeric); la nueva toma (uuid, jsonb).
-- Se borra la vieja para que no quede una firma ambigua sin uso.
DROP FUNCTION IF EXISTS public.close_cash_session(uuid, numeric);

REVOKE ALL ON FUNCTION public.close_cash_session(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.close_cash_session(uuid, jsonb) TO authenticated;
