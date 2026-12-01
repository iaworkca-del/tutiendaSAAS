-- Permite anular una venta ya registrada (de contado o a credito): devuelve
-- el stock pendiente (descontando lo ya devuelto por notas de credito),
-- excluye la venta de Cuentas por Cobrar / reportes / caja via deleted_at, y
-- deja rastro de auditoria (quien, cuando, por que).

alter table public.sales
  add column if not exists void_reason text,
  add column if not exists voided_by uuid references auth.users(id),
  add column if not exists voided_at timestamptz;

create or replace function public.void_sale(p_sale_id uuid, p_reason text)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
declare
  v_company_id uuid;
  v_sale public.sales%rowtype;
  v_item record;
  v_returned_prev numeric(12,3);
  v_restock_qty numeric(12,3);
  v_location_id uuid;
begin
  if auth.uid() is null then raise exception 'No autenticado.'; end if;
  if public.current_user_is_demo() then
    raise exception 'Esta accion esta deshabilitada en el Modo de Prueba.';
  end if;
  if public.current_user_role() <> 'admin'::public.app_role then
    raise exception 'Solo un administrador puede anular una venta.';
  end if;

  v_company_id := public.current_user_company_id();
  if v_company_id is null then raise exception 'El usuario no tiene empresa asociada.'; end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'Describe el motivo de la anulacion.';
  end if;

  select * into v_sale from public.sales
    where id = p_sale_id and company_id = v_company_id and deleted_at is null
    for update;
  if not found then raise exception 'Venta no encontrada o ya fue anulada.'; end if;

  for v_item in
    select si.id, si.product_id, si.product_variant_id, si.qty, si.location_id
    from public.sale_items si
    where si.sale_id = v_sale.id
  loop
    if v_item.product_id is null then continue; end if;
    v_location_id := coalesce(v_item.location_id, v_sale.location_id);

    select coalesce(sum(ri.qty), 0) into v_returned_prev
      from public.return_items ri where ri.sale_item_id = v_item.id;
    v_restock_qty := v_item.qty - v_returned_prev;
    if v_restock_qty <= 0 then continue; end if;

    if v_item.product_variant_id is not null then
      insert into public.product_variant_locations (company_id, product_variant_id, location_id, stock)
      values (v_company_id, v_item.product_variant_id, v_location_id, v_restock_qty)
      on conflict (product_variant_id, location_id)
        do update set stock = public.product_variant_locations.stock + excluded.stock,
                      updated_at = now();

      update public.products set stock = (
        select coalesce(sum(pvl.stock), 0)
        from public.product_variant_locations pvl
        join public.product_variants pv on pv.id = pvl.product_variant_id
        where pv.product_id = v_item.product_id
      ), updated_at = now()
      where id = v_item.product_id;

      insert into public.stock_movements (company_id, location_id, product_id, product_variant_id,
                                          movement_type, qty, reference_type, reference_id, notes)
      values (v_company_id, v_location_id, v_item.product_id, v_item.product_variant_id,
              'void', v_restock_qty, 'sale_void', v_sale.id, 'Anulacion venta ' || v_sale.sale_number);
    else
      insert into public.product_locations (company_id, product_id, location_id, stock)
      values (v_company_id, v_item.product_id, v_location_id, v_restock_qty)
      on conflict (product_id, location_id)
        do update set stock = public.product_locations.stock + excluded.stock,
                      updated_at = now();

      update public.products set stock = (
        select coalesce(sum(stock), 0) from public.product_locations where product_id = v_item.product_id
      ), updated_at = now()
      where id = v_item.product_id;

      insert into public.stock_movements (company_id, location_id, product_id,
                                          movement_type, qty, reference_type, reference_id, notes)
      values (v_company_id, v_location_id, v_item.product_id,
              'void', v_restock_qty, 'sale_void', v_sale.id, 'Anulacion venta ' || v_sale.sale_number);
    end if;
  end loop;

  update public.sales set
    deleted_at = now(),
    status = 'voided',
    void_reason = btrim(p_reason),
    voided_by = auth.uid(),
    voided_at = now(),
    updated_at = now()
  where id = v_sale.id;

  return jsonb_build_object('sale_id', v_sale.id, 'sale_number', v_sale.sale_number);
end;
$function$;

revoke all on function public.void_sale(uuid, text) from public;
grant execute on function public.void_sale(uuid, text) to authenticated;
