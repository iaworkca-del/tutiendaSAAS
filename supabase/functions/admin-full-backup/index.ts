// deno-lint-ignore-file no-explicit-any
// Respaldo completo de TODAS las empresas (panel de Super Admin). A
// diferencia de /backup (por empresa, corre con la sesión del dueño y RLS),
// esto necesita leer todas las tablas sin filtrar por company_id, así que
// corre con el service role — por eso es una función aparte y no algo que el
// front pueda hacer directo contra Supabase.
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

// Mismas tablas por-empresa que usa /backup (src/services/appData.ts,
// BACKUP_TABLES), más las tablas globales/de referencia de la plataforma.
// Si agregas una tabla nueva ahí, agrégala también aquí.
const COMPANY_SCOPED_TABLES = [
  "locations",
  "categories",
  "units",
  "customers",
  "suppliers",
  "bank_accounts",
  "external_catalog_links",
  "profiles",
  "products",
  "payment_method_accounts",
  "profile_locations",
  "external_product_links",
  "product_variants",
  "product_locations",
  "product_variant_locations",
  "sales",
  "purchases",
  "orders",
  "returns",
  "cash_sessions",
  "sale_items",
  "purchase_items",
  "order_items",
  "return_items",
  "sale_payments",
  "cash_movements",
  "stock_movements",
  "bank_movements",
  "promotions",
  "external_order_receipts",
];

const GLOBAL_TABLES = [
  "companies",
  "subscription_plans",
  "country_settings",
  "country_payment_methods",
  "platform_settings",
  "document_counters",
];

const ALL_TABLES = [...GLOBAL_TABLES, ...COMPANY_SCOPED_TABLES];
const BUCKET = "company-backups";

async function fetchAllRows(admin: ReturnType<typeof createClient>, table: string) {
  const pageSize = 1000;
  let from = 0;
  const rows: unknown[] = [];
  for (;;) {
    const { data, error } = await (admin as any)
      .from(table)
      .select("*")
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`No se pudo leer "${table}": ${error.message}`);
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }
  return rows;
}

async function fetchAllAuthUsers(admin: ReturnType<typeof createClient>) {
  const users: unknown[] = [];
  let page = 1;
  const perPage = 1000;
  for (;;) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error(`No se pudo listar usuarios de auth: ${error.message}`);
    const batch = data?.users ?? [];
    // Nunca se exportan contraseñas/hashes: solo lo que trae el objeto User público.
    users.push(
      ...batch.map((u) => ({
        id: u.id,
        email: u.email,
        created_at: u.created_at,
        last_sign_in_at: u.last_sign_in_at,
        confirmed_at: u.confirmed_at,
        user_metadata: u.user_metadata,
      })),
    );
    if (batch.length < perPage) break;
    page += 1;
  }
  return users;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  try {
    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );

    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "No autenticado." }, 401);
    const { data: userRes, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userRes?.user) return json({ error: "No autenticado." }, 401);

    const { data: caller, error: callerErr } = await admin
      .from("profiles")
      .select("is_platform_admin, is_active, is_demo")
      .eq("id", userRes.user.id)
      .maybeSingle();
    if (callerErr || !caller) return json({ error: "Perfil del llamador no encontrado." }, 403);
    if (!caller.is_active || caller.is_demo || !caller.is_platform_admin)
      return json(
        { error: "Solo el administrador de la plataforma puede generar este respaldo." },
        403,
      );

    const tableResults = await Promise.all(
      ALL_TABLES.map(async (table) => [table, await fetchAllRows(admin, table)] as const),
    );
    const tables = Object.fromEntries(tableResults);
    const counts = Object.fromEntries(tableResults.map(([table, rows]) => [table, rows.length]));

    let authUsers: unknown[] = [];
    try {
      authUsers = await fetchAllAuthUsers(admin);
    } catch (e) {
      // No bloquear todo el respaldo si falla listar usuarios; se avisa en el resumen.
      counts["auth_users_error"] = (e as Error).message as unknown as number;
    }

    const companiesCount = (tables["companies"] as unknown[] | undefined)?.length ?? 0;
    const generatedAt = new Date().toISOString();
    const payload = {
      version: 1,
      kind: "platform-full-backup",
      generatedAt,
      companiesCount,
      counts,
      auth_users: authUsers,
      ...tables,
    };

    const body = JSON.stringify(payload);
    const sizeBytes = new Blob([body]).size;
    const stamp = generatedAt.replace(/[:.]/g, "-");
    const path = `platform/respaldo-completo-${stamp}.json`;

    const { error: uploadError } = await admin.storage.from(BUCKET).upload(path, body, {
      contentType: "application/json",
      upsert: true,
    });
    if (uploadError) return json({ error: `No se pudo guardar el respaldo: ${uploadError.message}` }, 500);

    const fileName = `respaldo-completo-${stamp}.json`;
    const { data: signed, error: signError } = await admin.storage
      .from(BUCKET)
      .createSignedUrl(path, 300, { download: fileName });
    if (signError || !signed?.signedUrl)
      return json({ error: `Respaldo guardado, pero no se pudo generar el link: ${signError?.message}` }, 500);

    return json({
      path,
      fileName,
      signedUrl: signed.signedUrl,
      sizeBytes,
      companiesCount,
      counts,
      generatedAt,
    });
  } catch (e: any) {
    return json({ error: e?.message ?? "Error inesperado." }, 500);
  }
});
