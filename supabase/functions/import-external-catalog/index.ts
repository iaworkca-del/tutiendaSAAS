// deno-lint-ignore-file no-explicit-any
// Importa el catálogo público de Katálogo Digital / Menú Digital hacia el
// catálogo de Tu Tienda, y guarda el mapeo (external_product_links) para que
// los pedidos que llegan por el webhook puedan referenciar un producto real
// y así "Completar y facturar" descuente stock de verdad. No sincroniza
// stock en ambos sentidos (eso queda para más adelante): esto solo trae el
// catálogo UNA vez (o cuando el dueño vuelva a pedirlo), sin pisar productos
// que ya estaban vinculados.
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

// URL base del Worker de cada integración. Ambos viven en un único Worker
// compartido por todos sus negocios (se identifican por slug en la ruta).
const SOURCE_BASE_URL: Record<string, string> = {
  katalogo_digital: "https://katalog-digital.katalogdigital.workers.dev",
  menu_digital: "https://menu-digital.iaworkca.workers.dev",
};

// Normaliza la respuesta de cada fuente externa a la misma forma interna
// ({ categories: [{ name, products: [{ id, name, base_price, track_stock,
// stock_qty, image_url, variants?, combos? }] }] }) para que el resto de la
// función (match/crear producto, variantes, link) no necesite saber de dónde
// vino. Menú Digital solo trackea stock por PLATO completo (no por
// combinación de variantes, a diferencia de Katálogo Digital) — por eso acá
// no se le pasan "variants"/"combos": así el producto se importa simple, sin
// inventar un desglose de stock por variante que no existe en el origen.
async function fetchExternalCatalog(
  source: string,
  baseUrl: string,
  slug: string,
): Promise<{ categories: any[] } | { error: string; status: number }> {
  if (source === "menu_digital") {
    let res = await fetch(`${baseUrl}/api/${slug}/menu`);
    if (!res.ok) return { error: `No se pudo leer el catálogo externo (${res.status}).`, status: 502 };
    let data = await res.json();
    // Restaurante con 2+ localidades activas: sin "?l=" el menú pide elegir
    // una (no trae platos). Se usa la primera para no bloquear la importación;
    // si tiene platos distintos por localidad, el dueño puede volver a correr
    // "Importar productos" desde Menú Digital eligiendo otra más adelante.
    if (data?.needsLocation && Array.isArray(data?.locations) && data.locations[0]?.slug) {
      res = await fetch(`${baseUrl}/api/${slug}/menu?l=${encodeURIComponent(data.locations[0].slug)}`);
      if (!res.ok) return { error: `No se pudo leer el catálogo externo (${res.status}).`, status: 502 };
      data = await res.json();
    }
    // El endpoint devuelve la lista de categorías bajo la clave "categories"
    // (cada una ya trae su "dishes"), no "menu" — se verificó contra la
    // respuesta real de producción.
    const rawCategories = Array.isArray(data?.categories) ? data.categories : [];
    return {
      categories: rawCategories.map((cat: any) => ({
        name: cat?.name,
        products: (Array.isArray(cat?.dishes) ? cat.dishes : []).map((dish: any) => ({
          id: dish?.id,
          name: dish?.name,
          base_price: dish?.base_price,
          track_stock: dish?.track_stock,
          stock_qty: dish?.stock_qty,
          image_url: dish?.image_url,
        })),
      })),
    };
  }

  const res = await fetch(`${baseUrl}/api/${slug}/catalog`);
  if (!res.ok) return { error: `No se pudo leer el catálogo externo (${res.status}).`, status: 502 };
  const data = await res.json();
  return { categories: Array.isArray(data?.categories) ? data.categories : [] };
}

// Mismo heurístico que usa el propio frontend de Katálogo Digital para
// distinguir un grupo de elección única (Talla/Color, con stock por
// combinación) de uno de opciones múltiples (extras/adicionales, sin stock
// propio) cuando el producto es viejo y no tiene "group_type" guardado.
function isSingleVariantGroup(groupName: string, groupType: unknown): boolean {
  if (groupType === "single" || groupType === "multiple") return groupType === "single";
  const gl = groupName.toLowerCase();
  return ["tama", "size", "talla", "color"].some((k) => gl.includes(k));
}

// El catálogo de Katálogo Digital guarda las variantes en dos niveles: las
// opciones sueltas por grupo ("Talla" → "M", "L") y, aparte, el stock de cada
// combinación EXACTA de esas opciones (identificada por los ids de sus
// opciones, ordenados y unidos por coma — misma regla que usa su propio
// panel). Acá se arma el cruce completo (cartesiano) de los grupos de
// elección única para poder mapear ese stock a variantes reales de Tu Tienda,
// incluso para combinaciones a las que Katálogo Digital nunca les asignó
// stock todavía (quedan en 0, listas para completarse desde Tu Tienda).
function buildVariantCombos(
  variants: any[] | undefined,
  combos: any[] | undefined,
): Array<{ attributes: Record<string, string>; priceDelta: number; stock: number }> {
  const singleGroups = new Map<string, any[]>();
  for (const v of variants ?? []) {
    const groupName = String(v?.group_name ?? "").trim();
    const name = String(v?.name ?? "").trim();
    if (!groupName || !name || !v?.id) continue;
    if (!isSingleVariantGroup(groupName, v.group_type)) continue;
    const list = singleGroups.get(groupName) ?? [];
    list.push(v);
    singleGroups.set(groupName, list);
  }
  if (singleGroups.size === 0) return [];

  const stockByKey = new Map<string, number>();
  for (const c of combos ?? []) {
    stockByKey.set(String(c?.combo_key ?? ""), Math.max(0, Number(c?.stock_qty) || 0));
  }

  let rows: Array<{ attributes: Record<string, string>; ids: string[]; priceDelta: number }> = [
    { attributes: {}, ids: [], priceDelta: 0 },
  ];
  for (const [groupName, options] of singleGroups) {
    const next: typeof rows = [];
    for (const row of rows) {
      for (const opt of options) {
        next.push({
          attributes: { ...row.attributes, [groupName]: String(opt.name) },
          ids: [...row.ids, String(opt.id)],
          priceDelta: row.priceDelta + (Number(opt.price_delta) || 0),
        });
      }
    }
    rows = next;
  }

  return rows.map((row) => ({
    attributes: row.attributes,
    priceDelta: row.priceDelta,
    stock: stockByKey.get([...row.ids].sort().join(",")) ?? 0,
  }));
}

// Tu Tienda guarda la foto del producto en Supabase Storage (bucket
// "product-photos"), así que se descarga la imagen del catálogo externo y se
// vuelve a subir ahí — no se deja como link externo, para que el producto se
// vea igual si el otro sistema cambia o se cae.
async function fetchAndUploadPhoto(
  admin: ReturnType<typeof createClient>,
  companyId: string,
  url: string,
): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const contentType = res.headers.get("content-type") || "image/jpeg";
    const bytes = new Uint8Array(await res.arrayBuffer());
    const path = `companies/${companyId}/products/${crypto.randomUUID()}.jpg`;
    const { error } = await admin.storage
      .from("product-photos")
      .upload(path, bytes, { contentType, upsert: true });
    if (error) return null;
    return admin.storage.from("product-photos").getPublicUrl(path).data.publicUrl;
  } catch {
    return null;
  }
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

    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "No autenticado." }, 401);
    const { data: userRes, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userRes?.user) return json({ error: "No autenticado." }, 401);

    const { data: profile } = await admin
      .from("profiles")
      .select("role, is_active, is_demo, company_id")
      .eq("id", userRes.user.id)
      .maybeSingle();
    if (!profile?.is_active || profile.is_demo) return json({ error: "No autorizado." }, 403);
    if (profile.role !== "admin") {
      return json({ error: "Solo un administrador puede importar el catálogo." }, 403);
    }
    const companyId = profile.company_id as string;
    if (!companyId) return json({ error: "El usuario no tiene empresa asociada." }, 400);

    const body = await req.json().catch(() => ({}));
    const source = String(body?.source ?? "");
    const baseUrl = SOURCE_BASE_URL[source];
    if (!baseUrl) return json({ error: "Fuente no soportada todavía." }, 400);

    const { data: link, error: linkError } = await admin
      .from("external_catalog_links")
      .select("id, external_slug, external_business_id, active")
      .eq("company_id", companyId)
      .eq("source", source)
      .maybeSingle();
    if (linkError) return json({ error: "No se pudo leer el vínculo." }, 500);
    if (!link || !link.active) {
      return json({ error: "Primero vincula esta empresa desde Configuración → Integraciones externas." }, 400);
    }
    const slug = link.external_slug || link.external_business_id;

    const catalogResult = await fetchExternalCatalog(source, baseUrl, slug);
    if ("error" in catalogResult) return json({ error: catalogResult.error }, catalogResult.status);
    const categories = catalogResult.categories;

    // Ubicación donde se carga el stock importado: la primera sucursal activa.
    // Si hay varias, el dueño reparte el stock manualmente desde Inventario —
    // no adivinamos cómo dividirlo entre locales.
    const { data: locationRows } = await admin
      .from("locations")
      .select("id")
      .eq("company_id", companyId)
      .eq("is_active", true)
      .order("created_at")
      .limit(1);
    const locationId = locationRows?.[0]?.id as string | undefined;

    // Si el producto vinculado se eliminó de Tu Tienda, el vínculo queda huérfano
    // apuntando a un producto que ya no existe (o está borrado) — en ese caso NO
    // cuenta como "ya importado": se debe poder volver a traer con "Importar".
    const { data: existingLinks } = await admin
      .from("external_product_links")
      .select("external_product_id, product_id, products(deleted_at)")
      .eq("link_id", link.id);
    const linkedExternalIds = new Set(
      (existingLinks ?? [])
        .filter((row: any) => row.products && row.products.deleted_at === null)
        .map((row: any) => row.external_product_id),
    );

    const { data: existingProducts } = await admin
      .from("products")
      .select("id, name")
      .eq("company_id", companyId)
      .is("deleted_at", null);
    const productByName = new Map(
      (existingProducts ?? []).map((row: any) => [String(row.name).trim().toLowerCase(), row.id]),
    );

    const { data: existingCategories } = await admin
      .from("categories")
      .select("id, name")
      .eq("company_id", companyId);
    const categoryByName = new Map(
      (existingCategories ?? []).map((row: any) => [String(row.name).trim().toLowerCase(), row.id]),
    );

    let created = 0;
    let matched = 0;
    let alreadyLinked = 0;
    let skipped = 0;
    let skipReason: string | null = null;

    for (const cat of categories) {
      const catName = String(cat?.name ?? "General").trim() || "General";
      let categoryId = categoryByName.get(catName.toLowerCase());
      if (!categoryId) {
        const { data: newCat, error: catErr } = await admin
          .from("categories")
          .insert({ company_id: companyId, name: catName })
          .select("id")
          .single();
        if (catErr || !newCat) continue;
        categoryId = newCat.id as string;
        categoryByName.set(catName.toLowerCase(), categoryId);
      }

      const products = Array.isArray(cat?.products) ? cat.products : [];
      for (const prod of products) {
        const externalId = String(prod?.id ?? "").trim();
        const name = String(prod?.name ?? "").trim();
        if (!externalId || !name) {
          skipped++;
          continue;
        }
        if (linkedExternalIds.has(externalId)) {
          alreadyLinked++;
          continue;
        }

        const price = Number(prod?.base_price) || 0;
        const trackStock = Number(prod?.track_stock) === 1;
        const variantCombos = buildVariantCombos(prod?.variants, prod?.combos);
        const stockQty = variantCombos.length
          ? variantCombos.reduce((sum, combo) => sum + combo.stock, 0)
          : trackStock
            ? Math.max(0, Number(prod?.stock_qty) || 0)
            : 0;

        let productId = productByName.get(name.toLowerCase());
        if (productId) {
          matched++;
        } else {
          const rawImage = typeof prod?.image_url === "string" ? prod.image_url.trim() : "";
          const imageUrl = rawImage
            ? await fetchAndUploadPhoto(
                admin,
                companyId,
                rawImage.startsWith("http") ? rawImage : `${baseUrl}${rawImage}`,
              )
            : null;

          const { data: newProduct, error: prodErr } = await admin
            .from("products")
            .insert({
              company_id: companyId,
              name,
              category_id: categoryId,
              cost: 0,
              price,
              stock: stockQty,
              // "Unidad" (no la abreviatura "und"): el catálogo de unidades de
              // Tu Tienda usa nombres completos en español ("Unidad",
              // "Kilogramo"...). Usar "und" no coincidía con ninguno, y cada
              // vez que se editaba y guardaba uno de estos productos se creaba
              // una unidad "und" duplicada en el catálogo.
              unit: "Unidad",
              price_includes_tax: true,
              ...(imageUrl ? { image_url: imageUrl } : {}),
              ...(variantCombos.length
                ? {
                    has_variants: true,
                    variant_attributes: [
                      ...new Set(variantCombos.flatMap((combo) => Object.keys(combo.attributes))),
                    ],
                  }
                : {}),
            })
            .select("id")
            .single();
          if (prodErr || !newProduct) {
            skipped++;
            skipReason ??= prodErr?.message ?? "No se pudo crear el producto.";
            continue;
          }
          productId = newProduct.id as string;
          productByName.set(name.toLowerCase(), productId);
          created++;

          if (locationId) {
            await admin.from("product_locations").upsert(
              { company_id: companyId, product_id: productId, location_id: locationId, stock: stockQty, is_active: true },
              { onConflict: "product_id,location_id" },
            );
          }

          // Crea cada combinación como una variante real de Tu Tienda, con su
          // stock (0 si Katálogo Digital todavía no le asignó ninguno) en la
          // misma sucursal donde se cargó el resto del producto.
          for (const combo of variantCombos) {
            const { data: newVariant, error: variantErr } = await admin
              .from("product_variants")
              .insert({
                company_id: companyId,
                product_id: productId,
                attributes: combo.attributes,
                price_override: combo.priceDelta ? price + combo.priceDelta : null,
              })
              .select("id")
              .single();
            if (variantErr || !newVariant || !locationId) continue;
            await admin.from("product_variant_locations").upsert(
              {
                company_id: companyId,
                product_variant_id: newVariant.id,
                location_id: locationId,
                stock: combo.stock,
                is_active: true,
              },
              { onConflict: "product_variant_id,location_id" },
            );
          }
        }

        // Upsert (no insert): si ya existía un vínculo huérfano para este mismo
        // producto externo (su producto anterior fue eliminado), lo actualiza
        // para que apunte al producto recién creado, en vez de chocar con la
        // restricción única (link_id, external_product_id).
        await admin.from("external_product_links").upsert(
          {
            link_id: link.id,
            company_id: companyId,
            external_product_id: externalId,
            product_id: productId,
          },
          { onConflict: "link_id,external_product_id" },
        );
      }
    }

    const notes = [
      locationId
        ? null
        : "No hay una sucursal activa: los productos se crearon sin stock por punto de venta, asígnalo desde Inventario.",
      skipped && skipReason ? `${skipped} producto(s) no se pudieron crear: ${skipReason}` : null,
    ].filter(Boolean);

    return json({
      ok: true,
      created,
      matched,
      alreadyLinked,
      skipped,
      note: notes.length ? notes.join(" ") : undefined,
    });
  } catch (e: any) {
    return json({ error: e?.message ?? "Error inesperado." }, 500);
  }
});
