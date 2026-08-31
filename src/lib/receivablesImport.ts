// Importador de cuentas por cobrar desde otro sistema (ej. Loyverse): un
// archivo por cliente, con una fila "General" (resumen) y varias filas
// "Detalles" (una por recibo/factura pendiente de cobro). No trae productos
// ni fechas, solo el monto adeudado por cada recibo.

function normalizeHeader(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

function toNum(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const n = Number(String(value ?? "").trim().replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

export interface ReceivableItem {
  reference: string;
  amount: number;
}

export interface ParsedReceivableFile {
  ok: boolean;
  error?: string;
  clientName: string;
  items: ReceivableItem[];
  /** Total declarado en la fila "General", para contrastar contra la suma real. */
  declaredTotal: number;
  declaredCount: number;
}

export function parseReceivableFile(rows: unknown[][]): ParsedReceivableFile {
  const empty = { ok: false as const, clientName: "", items: [], declaredTotal: 0, declaredCount: 0 };
  if (!rows.length) return { ...empty, error: "El archivo está vacío." };

  const header = rows[0].map((cell) => normalizeHeader(cell));
  const idx = {
    tipo: header.indexOf("tipo"),
    asunto: header.indexOf("asunto"),
    porPagar: header.indexOf("por pagar"),
    pendientes: header.indexOf("cuentas pendientes"),
  };
  if (idx.tipo === -1 || idx.asunto === -1 || idx.porPagar === -1) {
    return {
      ...empty,
      error: 'No se reconoce el formato. Se esperaban columnas "Tipo", "Asunto" y "por pagar".',
    };
  }

  let clientName = "";
  let declaredTotal = 0;
  let declaredCount = 0;
  const items: ReceivableItem[] = [];

  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((cell) => cell === "" || cell == null)) continue;
    const tipo = normalizeHeader(row[idx.tipo]);
    const asunto = String(row[idx.asunto] ?? "").trim();
    if (tipo === "general") {
      clientName = asunto;
      declaredTotal = toNum(row[idx.porPagar]);
      declaredCount = idx.pendientes !== -1 ? toNum(row[idx.pendientes]) : 0;
    } else if (tipo === "detalles" && asunto) {
      const amount = toNum(row[idx.porPagar]);
      if (amount > 0) items.push({ reference: asunto, amount });
    }
  }

  if (!clientName) {
    return { ...empty, error: 'No se encontró la fila "General" con el nombre del cliente.' };
  }
  if (!items.length) {
    return { ...empty, clientName, error: "No se encontraron recibos pendientes en el archivo." };
  }

  return { ok: true, clientName, items, declaredTotal, declaredCount };
}
