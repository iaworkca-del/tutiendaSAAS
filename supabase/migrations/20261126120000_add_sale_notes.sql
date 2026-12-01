-- Agrega la columna de nota/observación a las ventas y la expone en el
-- recibo público, para que la nota de un pedido se vea también al
-- facturarlo (la nota en sí se copia desde el cliente, no con un trigger).

alter table public.sales add column if not exists notes text;

create or replace function public.get_public_receipt(p_sale_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_sale public.sales%rowtype;
  v_company public.companies%rowtype;
  v_items jsonb;
begin
  select * into v_sale from public.sales where id = p_sale_id and deleted_at is null;
  if not found then return null; end if;

  select * into v_company from public.companies where id = v_sale.company_id;
  if not found then return null; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'product_name', si.product_name,
    'variant_label', si.variant_label,
    'qty', si.qty,
    'unit_price', si.unit_price,
    'total', si.total
  ) order by si.created_at), '[]'::jsonb)
  into v_items
  from public.sale_items si
  where si.sale_id = v_sale.id;

  return jsonb_build_object(
    'id', v_sale.id,
    'sale_number', v_sale.sale_number,
    'sale_date', v_sale.sale_date,
    'document_type', v_sale.document_type,
    'payment_method', v_sale.payment_method,
    'payment_reference', v_sale.payment_reference,
    'customer_name', v_sale.customer_name,
    'subtotal', v_sale.subtotal,
    'tax', v_sale.tax,
    'total', v_sale.total,
    'balance_due', v_sale.balance_due,
    'exchange_rate', v_sale.exchange_rate,
    'exchange_rate_currency', v_sale.exchange_rate_currency,
    'notes', v_sale.notes,
    'items', v_items,
    'company', jsonb_build_object(
      'name', v_company.name,
      'logo_url', v_company.logo_url,
      'fiscal_id_label', v_company.fiscal_id_label,
      'fiscal_id', v_company.fiscal_id,
      'tax_name', v_company.tax_name,
      'currency_code', v_company.currency_code,
      'locale', v_company.locale
    )
  );
end;
$$;

revoke all on function public.get_public_receipt(uuid) from public;
grant execute on function public.get_public_receipt(uuid) to anon, authenticated;
