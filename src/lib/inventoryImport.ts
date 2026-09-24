// Importador de inventario desde Excel/CSV exportado de otro sistema (ej.
// Loyverse): filas "Item" (producto) seguidas de sus filas "Variacion" (una
// por talla/color/diseño), con una columna de stock por cada sucursal del
// sistema de origen. Si el archivo trae una columna de precio de venta, se
// usa tal cual; si no, el precio se calcula aplicando un margen % sobre el
// costo al importar.

function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, ""); // quita acentos: "categoría" -> "categoria"
}

function toNum(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const n = Number(String(value ?? "").trim().replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

const FIXED_COLUMNS = new Set([
  "tipo",
  "nombre",
  "sku",
  "categoria",
  "costo unitario",
  "unidad",
  "cantidad",
  "valor en inventario",
  "precio",
  "precio de venta",
  "precio venta",
]);

const PRICE_HEADERS = ["precio", "precio de venta", "precio venta"];

export interface ParsedVariant {
  name: string;
  /** Stock crudo por columna de ubicación del archivo original. */
  locationStock: Record<string, number>;
}

export interface ParsedProduct {
  name: string;
  barcode: string;
  category: string;
  cost: number;
  /** Precio de venta tomado del archivo, si trae esa columna. null = calcularlo por margen. */
  price: number | null;
  unit: string;
  locationStock: Record<string, number>;
  variants: ParsedVariant[];
}

export interface ParseResult {
  ok: boolean;
  error?: string;
  products: ParsedProduct[];
  /** Nombres de columnas de ubicación detectadas (todo lo que no es una columna fija). */
  locationColumns: string[];
}

// `rows` = hoja completa como array de arrays (header en rows[0]).
export function parseInventoryRows(rows: unknown[][]): ParseResult {
  if (!rows.length) {
    return { ok: false, error: "El archivo está vacío.", products: [], locationColumns: [] };
  }
  const header = rows[0].map((cell) => String(cell ?? "").trim());
  const normalized = header.map(normalizeHeader);

  const idx = {
    tipo: normalized.indexOf("tipo"),
    nombre: normalized.indexOf("nombre"),
    sku: normalized.indexOf("sku"),
    categoria: normalized.indexOf("categoria"),
    costo: normalized.indexOf("costo unitario"),
    unidad: normalized.indexOf("unidad"),
    cantidad: normalized.indexOf("cantidad"),
    precio: PRICE_HEADERS.map((h) => normalized.indexOf(h)).find((i) => i !== -1) ?? -1,
  };

  if (idx.tipo === -1 || idx.nombre === -1) {
    return {
      ok: false,
      error:
        'No se reconoce el formato. Se esperaban columnas "Tipo" y "Nombre" (exportación de inventario tipo Loyverse).',
      products: [],
      locationColumns: [],
    };
  }

  const locationColumns = header.filter((_, i) => !FIXED_COLUMNS.has(normalized[i]));

  const products: ParsedProduct[] = [];
  let current: ParsedProduct | null = null;

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((cell) => cell === "" || cell == null)) continue;
    const tipo = normalizeHeader(row[idx.tipo]);
    const name = String(row[idx.nombre] ?? "").trim();
    if (!name) continue;

    const locationStock: Record<string, number> = {};
    header.forEach((col, i) => {
      if (!FIXED_COLUMNS.has(normalized[i])) locationStock[col] = toNum(row[i]);
    });

    if (tipo === "item") {
      current = {
        name,
        barcode: idx.sku !== -1 ? String(row[idx.sku] ?? "").trim() : "",
        category: idx.categoria !== -1 ? String(row[idx.categoria] ?? "").trim() : "",
        cost: idx.costo !== -1 ? toNum(row[idx.costo]) : 0,
        price: idx.precio !== -1 && String(row[idx.precio] ?? "").trim() !== "" ? toNum(row[idx.precio]) : null,
        unit: idx.unidad !== -1 ? String(row[idx.unidad] ?? "").trim() : "und",
        locationStock,
        variants: [],
      };
      products.push(current);
    } else if (tipo === "variacion" && current) {
      // Loyverse crea una fila placeholder "sin nombre" por cada item con
      // variantes habilitadas; no representa una variante real, se descarta.
      if (normalizeHeader(name) === "sin nombre") continue;
      current.variants.push({ name, locationStock });
    }
  }

  return { ok: true, products, locationColumns };
}

// ---- Planilla simple de productos (Compras IA: hoja "nombre/cantidad/costo") ----

export interface PlanillaItem {
  nombre: string;
  cantidad: number;
  costo: number;
}

export interface PlanillaResult {
  ok: boolean;
  error?: string;
  items: PlanillaItem[];
}

const NAME_HEADERS = ["nombre", "producto", "descripcion", "item", "articulo"];
const QTY_HEADERS = ["cantidad", "cant", "qty"];
const COST_HEADERS = ["costo", "precio", "precio costo", "precio de costo", "costo unitario"];

// Hoja libre con una fila por producto: solo necesita columnas de nombre,
// cantidad y costo (encabezados flexibles); no requiere el formato Item/Variacion.
export function parsePlanillaRows(rows: unknown[][]): PlanillaResult {
  if (!rows.length) return { ok: false, error: "El archivo está vacío.", items: [] };
  const header = rows[0].map((cell) => normalizeHeader(cell));
  const findIdx = (candidates: string[]) => header.findIndex((h) => candidates.includes(h));
  const idx = {
    nombre: findIdx(NAME_HEADERS),
    cantidad: findIdx(QTY_HEADERS),
    costo: findIdx(COST_HEADERS),
  };
  if (idx.nombre === -1) {
    return {
      ok: false,
      error: 'No se encontró una columna de nombre de producto ("Nombre", "Producto"...).',
      items: [],
    };
  }

  const items: PlanillaItem[] = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((cell) => cell === "" || cell == null)) continue;
    const nombre = String(row[idx.nombre] ?? "").trim();
    if (!nombre) continue;
    items.push({
      nombre,
      cantidad: idx.cantidad !== -1 ? toNum(row[idx.cantidad]) : 0,
      costo: idx.costo !== -1 ? toNum(row[idx.costo]) : 0,
    });
  }
  return { ok: true, items };
}
