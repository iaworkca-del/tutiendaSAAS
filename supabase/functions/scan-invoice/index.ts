// deno-lint-ignore-file no-explicit-any
// Compras IA: recibe la foto de una factura/recibo, la envía a Gemini (clave
// compartida de la plataforma, guardada como secreto de esta función — NUNCA
// se expone al navegador) y devuelve los ítems detectados en JSON estricto
// para precargar el formulario de "Nueva Compra".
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

const BASE_SCHEMA = `{
  "proveedor": string | null,
  "numero_documento": string | null,
  "fecha": string | null,
  "items": [ { "nombre": string, "cantidad": number, "costo_unitario": number } ],
  "total": number | null
}`;

const PROMPTS: Record<string, string> = {
  // Documento fiscal: suele traer RIF/número de control e IVA desglosado.
  factura: `Analiza esta imagen o PDF de una FACTURA de compra a proveedor (documento fiscal). Extrae SOLO estos datos y responde en JSON estricto, sin texto adicional ni markdown:
${BASE_SCHEMA}
Reglas:
- "proveedor": nombre o razón social del proveedor que emite la factura (no el comprador).
- "numero_documento": número de factura o número de control fiscal.
- "fecha" en formato YYYY-MM-DD si es legible, si no null.
- "cantidad" y "costo_unitario" deben ser números (usa punto decimal), nunca texto ni símbolos de moneda.
- Si la factura desglosa IVA por línea, súmalo al "costo_unitario" de esa línea para que sea el costo real por unidad recibido.
- Si no puedes leer un campo con certeza, usa null (o [] para items).
- No inventes productos que no aparezcan en el documento.`,
  // Nota de entrega o recibo simple: no siempre trae datos fiscales completos.
  nota: `Analiza esta imagen o PDF de una NOTA DE ENTREGA o RECIBO de compra a proveedor (documento simple, puede no tener datos fiscales completos). Extrae SOLO estos datos y responde en JSON estricto, sin texto adicional ni markdown:
${BASE_SCHEMA}
Reglas:
- Si no hay RIF/número fiscal visible, deja "numero_documento" como el número de nota/recibo si existe, o null.
- "fecha" en formato YYYY-MM-DD si es legible, si no null.
- "cantidad" y "costo_unitario" deben ser números (usa punto decimal), nunca texto ni símbolos de moneda.
- Si no se ve un costo unitario explícito, usa null en ese campo (no lo inventes).
- No inventes productos que no aparezcan en el documento.`,
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  try {
    const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
    if (!GEMINI_API_KEY) {
      return json({ error: "Compras IA no está configurado (falta la clave de Gemini)." }, 500);
    }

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

    // Solo roles que ya pueden registrar compras consumen la cuota de IA.
    const { data: profile } = await admin
      .from("profiles")
      .select("role, is_active, is_demo")
      .eq("id", userRes.user.id)
      .maybeSingle();
    if (!profile?.is_active || profile.is_demo) {
      return json({ error: "No autorizado." }, 403);
    }
    if (!["admin", "finanzas", "operador"].includes(profile.role)) {
      return json({ error: "Tu rol no tiene acceso a Compras IA." }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const { image_base64, mime_type, document_type } = body ?? {};
    if (!image_base64 || typeof image_base64 !== "string") {
      return json({ error: "Falta el archivo." }, 400);
    }
    const mimeType = typeof mime_type === "string" && mime_type ? mime_type : "image/jpeg";
    const prompt = PROMPTS[document_type] ?? PROMPTS.factura;

    const callGemini = () =>
      fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent?key=${GEMINI_API_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: prompt },
                  { inline_data: { mime_type: mimeType, data: image_base64 } },
                ],
              },
            ],
            generationConfig: { responseMimeType: "application/json" },
          }),
        },
      );

    // Un reintento si la conexión a Gemini se corta a mitad de camino (no si
    // Gemini respondió pero con un error real — eso no lo arregla reintentar).
    let geminiRes: Response;
    try {
      geminiRes = await callGemini();
    } catch {
      geminiRes = await callGemini();
    }

    if (!geminiRes.ok) {
      const errText = await geminiRes.text().catch(() => "");
      return json({ error: `Gemini respondió con error: ${geminiRes.status} ${errText}` }, 502);
    }

    const geminiJson = await geminiRes.json();
    const text = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      return json({ error: "Gemini no devolvió resultado. Intenta con una foto más clara." }, 502);
    }

    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      return json({ error: "No se pudo interpretar la respuesta de la IA." }, 502);
    }

    const items = Array.isArray(parsed.items)
      ? parsed.items
          .filter((it: any) => it && typeof it.nombre === "string" && it.nombre.trim())
          .map((it: any) => ({
            nombre: String(it.nombre).trim(),
            cantidad: Number(it.cantidad) || 0,
            costo_unitario: Number(it.costo_unitario) || 0,
          }))
      : [];

    return json({
      proveedor: typeof parsed.proveedor === "string" ? parsed.proveedor : null,
      numero_documento: typeof parsed.numero_documento === "string" ? parsed.numero_documento : null,
      fecha: typeof parsed.fecha === "string" ? parsed.fecha : null,
      total: typeof parsed.total === "number" ? parsed.total : null,
      items,
    });
  } catch (e: any) {
    return json({ error: e?.message ?? "Error inesperado." }, 500);
  }
});
