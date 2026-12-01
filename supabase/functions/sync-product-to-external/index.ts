// deno-lint-ignore-file no-explicit-any
// Empuja stock (y productos nuevos) desde Tu Tienda hacia Katálogo Digital,
// para las empresas que tengan la integración activa. Tu Tienda es la única
// fuente de verdad: esta función SOLO envía, nunca recibe cambios de stock de
// vuelta. Se llama "fire and forget" desde el cliente justo después de que una
// venta/compra/ajuste ya se guardó con éxito — si esta función falla o tarda,
// la operación local en Tu Tienda ya quedó hecha, no se ve afectada.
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

// Mismo mapa que import-external-catalog: URL base del Worker de cada fuente.
const SOURCE_BASE_URL: Record<string, string> = {
  katalogo_digital: "https://katalog-digital.katalogdigital.workers.dev",
  menu_digital: "https://menu-digital.iaworkca.workers.dev",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "No autenticado." }, 401);
    const { data: userRes, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userRes?.user) return json({ error: "No autenticado." }, 401);

    const { data: profile } = await admin
      .from("profiles")
      .select("is_active, is_demo, company_id")
      .eq("id", userRes.user.id)
      .maybeSingle();
    if (!profile?.is_active || profile.is_demo) return json({ error: "No autorizado." }, 403);
    const companyId = profile.company_id as string;
    if (!companyId) return json({ ok: true, synced: 0 });

    const body = await req.json().catch(() => ({}));
    const productIds = Array.isArray(body?.productIds)
      ? [...new Set(body.productIds.filter((id: unknown) => typeof id === "string"))]
      : [];
    if (!productIds.length) return json({ ok: true, synced: 0 });

    // Sin integración activa para esta empresa: no hay nada que hacer. Puede
    // tener un link para Katálogo Digital o para Menú Digital (o ninguno).
    const { data: links } = await admin
      .from("external_catalog_links")
      .select("id, source, external_slug, external_business_id, webhook_secret, active")
      .eq("company_id", companyId)
      .eq("active", true)
      .in("source", Object.keys(SOURCE_BASE_URL));
    const link = (links ?? [])[0];
    if (!link) return json({ ok: true, synced: 0 });
    const baseUrl = SOURCE_BASE_URL[link.source];
    if (!baseUrl) return json({ ok: true, synced: 0 });
    const slug = link.external_slug || link.external_business_id;

    // Relee los productos FRESCOS desde la base (nunca confía en lo que mande
    // el cliente) para no empujar un valor viejo por una condición de carrera.
    const { data: products } = await admin
      .from("products")
      .select("id, name, price, stock, category_id, has_variants, categories(name)")
      .eq("company_id", companyId)
      .in("id", productIds);
    if (!products?.length) return json({ ok: true, synced: 0 });

    // Para productos con variantes, junta cada una con su stock TOTAL (sumado
    // entre sucursales) — Katálogo Digital guarda el stock por combinación
    // exacta de variantes, no por producto entero.
    const variantsByProduct = new Map<
      string,
      Array<{ attributes: Record<string, string>; priceDelta: number; stockQty: number }>
    >();
    const variantProductIds = products.filter((p: any) => p.has_variants).map((p: any) => p.id);
    if (variantProductIds.length) {
      const { data: variantRows } = await admin
        .from("product_variants")
        .select("id, product_id, attributes, price_override")
        .in("product_id", variantProductIds)
        .eq("is_active", true)
        .is("deleted_at", null);
      const variantIds = (variantRows ?? []).map((v: any) => v.id);
      const stockByVariant = new Map<string, number>();
      if (variantIds.length) {
        const { data: locRows } = await admin
          .from("product_variant_locations")
          .select("product_variant_id, stock")
          .in("product_variant_id", variantIds)
          .eq("is_active", true);
        for (const row of locRows ?? []) {
          const key = row.product_variant_id as string;
          stockByVariant.set(key, (stockByVariant.get(key) ?? 0) + (Number(row.stock) || 0));
        }
      }
      const priceByProduct = new Map(products.map((p: any) => [p.id, Number(p.price) || 0]));
      for (const v of variantRows ?? []) {
        const productPrice = priceByProduct.get(v.product_id) ?? 0;
        const priceDelta = v.price_override != null ? Number(v.price_override) - productPrice : 0;
        const list = variantsByProduct.get(v.product_id) ?? [];
        list.push({
          attributes: v.attributes ?? {},
          priceDelta,
          stockQty: Math.max(0, Math.round(stockByVariant.get(v.id) ?? 0)),
        });
        variantsByProduct.set(v.product_id, list);
      }
    }

    const { data: existingLinks } = await admin
      .from("external_product_links")
      .select("id, external_product_id, product_id")
      .eq("link_id", link.id)
      .in("product_id", productIds);
    const externalIdByProduct = new Map(
      (existingLinks ?? []).map((row: any) => [row.product_id as string, row.external_product_id as string]),
    );

    const payloadProducts = products.map((p: any) => ({
      externalProductId: externalIdByProduct.get(p.id) ?? null,
      name: p.name,
      categoryName: p.categories?.name ?? "General",
      price: p.price,
      stockQty: p.stock,
      trackStock: true,
      ...(variantsByProduct.has(p.id) ? { variants: variantsByProduct.get(p.id) } : {}),
    }));

    const res = await fetch(`${baseUrl}/api/${slug}/tutienda/products`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: link.webhook_secret, products: payloadProducts }),
    });
    if (!res.ok) return json({ ok: false, error: `Katálogo Digital respondió ${res.status}.` }, 502);
    const result = await res.json().catch(() => ({ results: [] }));
    const results = Array.isArray(result?.results) ? result.results : [];

    // Guarda el mapeo de los productos que se acaban de crear allá por primera
    // vez. Katálogo Digital procesa el arreglo en el mismo orden en que se lo
    // mandamos, así que resultados y productos se corresponden por posición.
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      const product = products[i];
      if (!r || !product || r.action !== "created") continue;
      await admin.from("external_product_links").upsert(
        {
          link_id: link.id,
          company_id: companyId,
          external_product_id: r.id,
          product_id: product.id,
        },
        { onConflict: "link_id,external_product_id" },
      );
    }

    return json({ ok: true, synced: products.length });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "Error inesperado." }, 500);
  }
});
