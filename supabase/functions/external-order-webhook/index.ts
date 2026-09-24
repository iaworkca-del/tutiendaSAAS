// deno-lint-ignore-file no-explicit-any
// Recibe pedidos generados en Katalogo Digital o Menu Digital y los crea como
// "Pedido" (tabla orders/order_items) en la empresa de Tu Tienda vinculada,
// sin afectar stock ni cuentas todavia (eso pasa cuando el pedido se completa
// desde el panel, igual que cualquier otro pedido). No requiere sesion de
// usuario: la autenticacion es el secreto guardado en external_catalog_links,
// que solo conoce el otro sistema para ese negocio puntual.
//
// Body esperado:
// {
//   "source": "katalogo_digital" | "menu_digital",
//   "businessId": "<external business id>",
//   "secret": "<webhook secret>",
//   "order": {
//     "externalId": "<id del pedido en el otro sistema>",
//     "code": "ABCDE",
//     "customerName": "...",
//     "customerPhone": "...",
//     "customerAddress": "...",
//     "orderType": "delivery" | "pickup" | "local",
//     "tableNumber": "...",
//     "zone": "...",
//     "paymentMethod": "...",
//     "notes": "...",
//     "items": [ { "name": "...", "qty": 1, "unitPrice": 10 } ],
//     "subtotal": 10,
//     "deliveryFee": 0,
//     "total": 10
//   }
// }
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const SOURCES = new Set(["katalogo_digital", "menu_digital"]);
const ORDER_PREFIX: Record<string, string> = {
  katalogo_digital: "KTL",
  menu_digital: "MNU",
};

// Comparacion en tiempo constante para no filtrar el secreto por temporizacion.
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const body = await req.json().catch(() => ({}));
    const { source, businessId, secret, order } = body ?? {};

    if (typeof source !== "string" || !SOURCES.has(source)) {
      return json({ error: "Fuente inválida." }, 400);
    }
    if (typeof businessId !== "string" || !businessId.trim()) {
      return json({ error: "Falta businessId." }, 400);
    }
    if (typeof secret !== "string" || !secret) {
      return json({ error: "Falta secret." }, 400);
    }
    if (!order || typeof order !== "object") {
      return json({ error: "Falta order." }, 400);
    }
    const externalId = String(order.externalId ?? order.id ?? "").trim();
    if (!externalId) {
      return json({ error: "Falta order.externalId." }, 400);
    }
    const items = Array.isArray(order.items) ? order.items : [];
    if (!items.length) {
      return json({ error: "El pedido no trae items." }, 400);
    }

    // businessId puede llegar como el slug (lo que manda Katálogo Digital,
    // dato verificable por el dueño) o el id interno del otro sistema (valor
    // histórico de vínculos configurados antes de este cambio) — se acepta
    // cualquiera de los dos para no depender de cuál haya quedado guardado.
    // Dos consultas separadas (no .or() con el valor interpolado) para no
    // exponer el filtro a una entrada no autenticada todavía en este punto.
    const { data: linkById, error: linkError } = await admin
      .from("external_catalog_links")
      .select("id, company_id, webhook_secret, active")
      .eq("source", source)
      .eq("external_business_id", businessId)
      .maybeSingle();
    let link = linkById;
    if (!link && !linkError) {
      const { data: linkBySlug } = await admin
        .from("external_catalog_links")
        .select("id, company_id, webhook_secret, active")
        .eq("source", source)
        .eq("external_slug", businessId)
        .maybeSingle();
      link = linkBySlug;
    }

    if (linkError) return json({ error: "No se pudo verificar la integración." }, 500);
    if (!link || !link.active || !safeEqual(link.webhook_secret, secret)) {
      // Mismo mensaje si no existe el vínculo o si el secreto no coincide,
      // para no revelar cuál de los dos es el problema.
      return json({ error: "No autorizado." }, 401);
    }

    // Idempotencia: si este pedido ya se recibió antes (reintento del otro
    // sistema), devolvemos el pedido ya creado en vez de duplicarlo.
    const { data: existingReceipt } = await admin
      .from("external_order_receipts")
      .select("order_id")
      .eq("link_id", link.id)
      .eq("external_order_id", externalId)
      .maybeSingle();
    if (existingReceipt) {
      return json({ ok: true, orderId: existingReceipt.order_id, duplicate: true });
    }

    // Busca (o crea) el cliente de Tu Tienda correspondiente, para que el
    // pedido quede vinculado por id: sin esto, "Completar y facturar" a
    // crédito rechaza el pedido con "no tiene un cliente registrado" aunque
    // el nombre coincida con uno que ya existe (el pedido solo traía el
    // nombre como texto, nunca el id real).
    async function resolveCustomerId(): Promise<string | null> {
      const name = order.customerName ? String(order.customerName).trim() : "";
      const phoneDigits = order.customerPhone ? String(order.customerPhone).replace(/\D/g, "") : "";
      const docId = order.customerDocId ? String(order.customerDocId).trim() : "";
      if (!name && !phoneDigits && !docId) return null;

      if (phoneDigits) {
        const { data } = await admin
          .from("customers")
          .select("id")
          .eq("company_id", link.company_id)
          .is("deleted_at", null)
          .ilike("phone", `%${phoneDigits}%`)
          .limit(1)
          .maybeSingle();
        if (data?.id) return data.id;
      }
      if (docId) {
        const { data } = await admin
          .from("customers")
          .select("id")
          .eq("company_id", link.company_id)
          .is("deleted_at", null)
          .eq("document_number", docId)
          .limit(1)
          .maybeSingle();
        if (data?.id) return data.id;
      }
      if (name) {
        const { data } = await admin
          .from("customers")
          .select("id")
          .eq("company_id", link.company_id)
          .is("deleted_at", null)
          .ilike("name", name)
          .limit(1)
          .maybeSingle();
        if (data?.id) return data.id;
      }
      if (!name) return null;
      const { data: created, error: createErr } = await admin
        .from("customers")
        .insert({
          company_id: link.company_id,
          name,
          phone: order.customerPhone ? String(order.customerPhone).trim() : null,
          document_number: docId || null,
          address: order.customerAddress ? String(order.customerAddress).trim() : null,
        })
        .select("id")
        .single();
      if (createErr || !created) return null;
      return created.id as string;
    }
    const customerId = await resolveCustomerId();

    const orderItems = items
      .map((it: any) => ({
        name: String(it?.name ?? "").trim(),
        qty: Number(it?.qty) || 0,
        unitPrice: Number(it?.unitPrice ?? it?.unit_price) || 0,
        // Id del producto en el catálogo de origen (Katálogo/Menú Digital), si
        // lo trae — se usa para resolver el producto equivalente en Tu Tienda
        // (external_product_links) y así poder descontar stock real al facturar.
        externalProductId: it?.externalProductId ?? it?.productId ?? it?.id ?? null,
        // Atributos de la variante elegida (ej. {"Por colores":"Blanco"}), si el
        // producto tiene variantes — sin esto no se puede saber qué variante
        // descontar y "Completar y facturar" falla con "no está asignado a este
        // punto de venta" (los productos con variantes no tienen stock plano).
        attributes:
          it?.attributes && typeof it.attributes === "object" ? it.attributes : null,
      }))
      .filter((it) => it.name && it.qty > 0);
    if (!orderItems.length) {
      return json({ error: "El pedido no trae items válidos." }, 400);
    }
    const total = Number(order.total) || orderItems.reduce((s, it) => s + it.qty * it.unitPrice, 0);

    const extraNotes = [
      order.orderType ? `Tipo: ${order.orderType}` : null,
      order.tableNumber ? `Mesa: ${order.tableNumber}` : null,
      order.zone ? `Zona: ${order.zone}` : null,
      order.paymentMethod ? `Pago: ${order.paymentMethod}` : null,
      order.customerPhone ? `Tel: ${order.customerPhone}` : null,
      order.customerAddress ? `Dirección: ${order.customerAddress}` : null,
      order.notes ? String(order.notes) : null,
    ].filter(Boolean);
    const prefix = ORDER_PREFIX[source] ?? "EXT";
    const orderNumber = `${prefix}-${(order.code || externalId).toString().toUpperCase().slice(0, 20)}`;

    // Katálogo/Menú Digital no tiene el concepto de "sucursal" de Tu Tienda, así
    // que se asigna la primera sucursal activa de la empresa. Sin esto, el
    // pedido queda sin location_id y ni "Completar y facturar" (cuenta bancaria
    // sugerida por sucursal + forma de pago) ni el reporte por sucursal saben
    // dónde ubicarlo.
    const { data: locationRows } = await admin
      .from("locations")
      .select("id")
      .eq("company_id", link.company_id)
      .eq("is_active", true)
      .order("created_at")
      .limit(1);
    const locationId = locationRows?.[0]?.id ?? null;

    const { data: createdOrder, error: orderError } = await admin
      .from("orders")
      .insert({
        company_id: link.company_id,
        location_id: locationId,
        customer_id: customerId,
        customer_name: order.customerName ? String(order.customerName).trim() : null,
        order_number: orderNumber,
        status: "pending",
        notes: extraNotes.join(" · ") || null,
        total,
      })
      .select("id")
      .single();

    if (orderError || !createdOrder) {
      // Numero duplicado (reintento fuera de orden): buscamos si ya quedo un
      // recibo para no fallar la entrega del webhook.
      return json({ error: orderError?.message ?? "No se pudo crear el pedido." }, 500);
    }

    // Resuelve el producto equivalente en Tu Tienda (si ya se importó/vinculó
    // con import-external-catalog) para que la línea del pedido lo referencie
    // y, al facturar, se descuente stock real en vez de quedar sin producto.
    const externalIds = orderItems.map((it) => it.externalProductId).filter(Boolean) as string[];
    const productByExternalId = new Map<string, string>();
    if (externalIds.length) {
      const { data: productLinks } = await admin
        .from("external_product_links")
        .select("external_product_id, product_id")
        .eq("link_id", link.id)
        .in("external_product_id", externalIds);
      for (const row of productLinks ?? []) {
        if (row.product_id) productByExternalId.set(row.external_product_id, row.product_id);
      }
    }

    // Si la línea trae atributos de variante (ej. {"Por colores":"Blanco"}),
    // busca la variante exacta del producto resuelto — sin esto, un producto
    // con variantes queda sin stock plano al que descontarle y "Completar y
    // facturar" falla con "no está asignado a este punto de venta".
    const attrKey = (attrs: Record<string, string>) =>
      Object.entries(attrs)
        .map(([k, v]) => `${k.trim().toLowerCase()}=${String(v).trim().toLowerCase()}`)
        .sort()
        .join("&");
    const variantProductIds = [
      ...new Set(
        orderItems
          .filter((it) => it.attributes && Object.keys(it.attributes).length)
          .map((it) => (it.externalProductId ? productByExternalId.get(it.externalProductId) : null))
          .filter(Boolean) as string[],
      ),
    ];
    const variantByKey = new Map<string, { id: string; label: string }>();
    if (variantProductIds.length) {
      const { data: variantRows } = await admin
        .from("product_variants")
        .select("id, product_id, attributes")
        .in("product_id", variantProductIds)
        .eq("is_active", true)
        .is("deleted_at", null);
      for (const row of variantRows ?? []) {
        const attrs = (row.attributes ?? {}) as Record<string, string>;
        const label = Object.entries(attrs)
          .map(([k, v]) => `${k} ${v}`)
          .join(" / ");
        variantByKey.set(`${row.product_id}::${attrKey(attrs)}`, { id: row.id, label });
      }
    }

    const itemRows = orderItems.map((it) => {
      const productId = it.externalProductId ? (productByExternalId.get(it.externalProductId) ?? null) : null;
      let variant: { id: string; label: string } | undefined;
      if (productId && it.attributes && Object.keys(it.attributes).length) {
        variant = variantByKey.get(`${productId}::${attrKey(it.attributes)}`);
      }
      return {
        company_id: link.company_id,
        order_id: createdOrder.id,
        product_id: productId,
        product_variant_id: variant?.id ?? null,
        variant_label: variant?.label ?? null,
        product_name: it.name,
        qty: it.qty,
        unit_price: it.unitPrice,
        total: Math.round(it.qty * it.unitPrice * 100) / 100,
      };
    });
    const { error: itemsError } = await admin.from("order_items").insert(itemRows);
    if (itemsError) {
      return json({ error: itemsError.message }, 500);
    }

    await admin.from("external_order_receipts").insert({
      link_id: link.id,
      company_id: link.company_id,
      external_order_id: externalId,
      order_id: createdOrder.id,
    });

    return json({ ok: true, orderId: createdOrder.id });
  } catch (e: any) {
    return json({ error: e?.message ?? "Error inesperado." }, 500);
  }
});
