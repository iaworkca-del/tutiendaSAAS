-- ==================================================================
-- Tienda Agil - Hacer cumplir los limites del plan asignado
--
-- Pega y ejecuta este archivo en el SQL Editor de tu proyecto Supabase
-- (despues de 21_metodo_pago_cuenta.sql). Hoy los limites de producto_limit
-- y monthly_sales_limit de cada plan eran solo informativos (no bloqueaban
-- nada); esto agrega un trigger en products y otro en sales que impiden
-- crear mas alla del limite del plan vigente de la empresa. El limite de
-- usuarios ya se validaba aparte (Edge Function team-create-user).
--
-- Si una empresa no tiene plan asignado (plan_id null), no se bloquea nada
-- (evita romper cuentas internas/demo sin plan). Si el plan existe, se
-- respeta el numero exacto configurado (incluido 0 = no permite ninguno).
-- No afecta productos/ventas ya creados, solo bloquea los NUEVOS que
-- superarian el limite.
-- ==================================================================

CREATE OR REPLACE FUNCTION public.check_products_limit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_limit integer;
  v_count integer;
BEGIN
  SELECT sp.product_limit INTO v_limit
  FROM public.companies c
  LEFT JOIN public.subscription_plans sp ON sp.id = c.plan_id
  WHERE c.id = NEW.company_id;

  IF v_limit IS NOT NULL THEN
    SELECT count(*) INTO v_count FROM public.products
    WHERE company_id = NEW.company_id AND deleted_at IS NULL;
    IF v_count >= v_limit THEN
      RAISE EXCEPTION 'Alcanzaste el límite de % productos de tu plan actual. Sube de plan para agregar más.', v_limit;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS products_check_limit ON public.products;
CREATE TRIGGER products_check_limit
  BEFORE INSERT ON public.products
  FOR EACH ROW EXECUTE FUNCTION public.check_products_limit();

CREATE OR REPLACE FUNCTION public.check_sales_limit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $$
DECLARE
  v_limit integer;
  v_count integer;
BEGIN
  SELECT sp.monthly_sales_limit INTO v_limit
  FROM public.companies c
  LEFT JOIN public.subscription_plans sp ON sp.id = c.plan_id
  WHERE c.id = NEW.company_id;

  IF v_limit IS NOT NULL THEN
    SELECT count(*) INTO v_count FROM public.sales
    WHERE company_id = NEW.company_id
      AND deleted_at IS NULL
      AND sale_date >= date_trunc('month', now());
    IF v_count >= v_limit THEN
      RAISE EXCEPTION 'Alcanzaste el límite de % ventas de este mes en tu plan actual. Sube de plan para seguir vendiendo.', v_limit;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sales_check_limit ON public.sales;
CREATE TRIGGER sales_check_limit
  BEFORE INSERT ON public.sales
  FOR EACH ROW EXECUTE FUNCTION public.check_sales_limit();
