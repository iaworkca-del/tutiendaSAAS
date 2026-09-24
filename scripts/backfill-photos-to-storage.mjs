// Migra las fotos que ya existen como base64 (products.image_url,
// companies.logo_url, platform_settings.logo_url) hacia Supabase Storage
// (bucket "product-photos"), y actualiza cada fila con la URL pública
// resultante. Correr UNA vez, después de:
//   1) pegar supabase/install/32_product_photos_storage.sql en el SQL Editor
//   2) desplegar el código que ya sube las fotos NUEVAS a Storage
//
// Uso (PowerShell):
//   $env:SUPABASE_URL = "https://xxxx.supabase.co"
//   $env:SUPABASE_SERVICE_ROLE_KEY = "..."
//   node scripts/backfill-photos-to-storage.mjs

import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL?.trim();
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error("Faltan las variables de entorno SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY.");
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const BUCKET = "product-photos";

function parseDataUri(dataUri) {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUri);
  if (!match) return null;
  return { contentType: match[1], bytes: Buffer.from(match[2], "base64") };
}

async function uploadAndGetUrl(path, dataUri) {
  const parsed = parseDataUri(dataUri);
  if (!parsed) return null;
  const { error } = await supabase.storage.from(BUCKET).upload(path, parsed.bytes, {
    contentType: parsed.contentType,
    upsert: true,
  });
  if (error) throw error;
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

async function migrateProducts() {
  const { data: rows, error } = await supabase
    .from("products")
    .select("id, company_id, image_url")
    .like("image_url", "data:%");
  if (error) throw error;
  console.log(`[products] ${rows.length} fila(s) con image_url en base64`);
  for (const row of rows) {
    const url = await uploadAndGetUrl(
      `companies/${row.company_id}/products/${row.id}.jpg`,
      row.image_url,
    );
    if (!url) {
      console.warn(`[products] omitido ${row.id}: data URI no parseable`);
      continue;
    }
    const { error: updErr } = await supabase.from("products").update({ image_url: url }).eq("id", row.id);
    if (updErr) throw updErr;
    console.log(`[products] ${row.id} -> ${url}`);
  }
}

async function migrateCompanyLogos() {
  const { data: rows, error } = await supabase
    .from("companies")
    .select("id, logo_url")
    .like("logo_url", "data:%");
  if (error) throw error;
  console.log(`[companies] ${rows.length} fila(s) con logo_url en base64`);
  for (const row of rows) {
    const url = await uploadAndGetUrl(`companies/${row.id}/logo.jpg`, row.logo_url);
    if (!url) {
      console.warn(`[companies] omitido ${row.id}: data URI no parseable`);
      continue;
    }
    const { error: updErr } = await supabase.from("companies").update({ logo_url: url }).eq("id", row.id);
    if (updErr) throw updErr;
    console.log(`[companies] ${row.id} -> ${url}`);
  }
}

async function migratePlatformLogo() {
  const { data: rows, error } = await supabase
    .from("platform_settings")
    .select("id, logo_url")
    .like("logo_url", "data:%");
  if (error) throw error;
  console.log(`[platform_settings] ${rows.length} fila(s) con logo_url en base64`);
  for (const row of rows) {
    const url = await uploadAndGetUrl(`platform/logo.jpg`, row.logo_url);
    if (!url) {
      console.warn(`[platform_settings] omitido ${row.id}: data URI no parseable`);
      continue;
    }
    const { error: updErr } = await supabase
      .from("platform_settings")
      .update({ logo_url: url })
      .eq("id", row.id);
    if (updErr) throw updErr;
    console.log(`[platform_settings] ${row.id} -> ${url}`);
  }
}

async function main() {
  await migrateProducts();
  await migrateCompanyLogos();
  await migratePlatformLogo();

  const [products, companies, platform] = await Promise.all([
    supabase.from("products").select("id", { count: "exact", head: true }).like("image_url", "data:%"),
    supabase.from("companies").select("id", { count: "exact", head: true }).like("logo_url", "data:%"),
    supabase
      .from("platform_settings")
      .select("id", { count: "exact", head: true })
      .like("logo_url", "data:%"),
  ]);
  console.log(
    `Filas en base64 restantes -> products: ${products.count}, companies: ${companies.count}, platform_settings: ${platform.count}`,
  );
  if (products.count || companies.count || platform.count) {
    console.error("Quedaron filas sin migrar — revisar antes de dar esto por completado.");
    process.exit(1);
  }
  console.log("Backfill completo: 0 filas en base64 restantes.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
