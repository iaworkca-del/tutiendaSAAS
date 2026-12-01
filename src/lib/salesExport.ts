import type { Sale } from "@/types";
import { convertToSecondaryAmount, formatSecondaryAmount } from "@/lib/exchangeRate";
import { buildWhatsAppUrl } from "@/lib/whatsapp";

// Datos del negocio que aparecen en el encabezado del recibo / archivo.
export interface SalesExportSettings {
  businessName: string;
  fiscalIdLabel?: string;
  sampleFiscalId?: string;
  taxName?: string;
  /** Moneda base de la tienda (ej. "VES", "USD"), para mostrar el equivalente guardado en la venta. */
  currencyCode?: string;
  /** Logo de la tienda (data URL o URL), se imprime en el encabezado del recibo. */
  logoUrl?: string;
}

// Filtra ventas por rango de fechas. `from`/`to` son "YYYY-MM-DD"; como las fechas
// de venta también vienen en ese formato ISO, basta comparar como texto.
export function filterSalesByDate(sales: Sale[], from: string, to: string): Sale[] {
  return sales.filter((sale) => (!from || sale.date >= from) && (!to || sale.date <= to));
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function rangeStamp(from: string, to: string): string {
  if (from && to) return `${from}_a_${to}`;
  if (from) return `desde_${from}`;
  if (to) return `hasta_${to}`;
  return "todas";
}

// Exporta las ventas a un Excel real (.xlsx). SheetJS se carga de forma diferida
// (solo al exportar) para no pesar en el bundle inicial.
export async function exportSalesToExcel(
  sales: Sale[],
  settings: SalesExportSettings,
  range: { from: string; to: string },
): Promise<void> {
  const XLSX = await import("xlsx");
  const taxLabel = settings.taxName || "IVA";
  const rows = sales.map((sale) => ({
    "N°": sale.id,
    Fecha: sale.date,
    Tipo: sale.type,
    Cliente: sale.customer,
    Método: sale.method,
    Subtotal: round2(sale.subtotal),
    [taxLabel]: round2(sale.igv),
    Total: round2(sale.total),
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const totalGeneral = round2(sales.reduce((sum, sale) => sum + sale.total, 0));
  XLSX.utils.sheet_add_aoa(ws, [[], ["TOTAL GENERAL", "", "", "", "", "", "", totalGeneral]], {
    origin: -1,
  });
  ws["!cols"] = [
    { wch: 22 },
    { wch: 12 },
    { wch: 16 },
    { wch: 22 },
    { wch: 16 },
    { wch: 12 },
    { wch: 12 },
    { wch: 12 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Ventas");
  XLSX.writeFile(wb, `ventas_${rangeStamp(range.from, range.to)}.xlsx`);
}

function escapeHtml(value: string): string {
  return String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string,
  );
}

function receiptHtml(
  sale: Sale,
  settings: SalesExportSettings,
  money: (n: number) => string,
): string {
  const items = sale.items
    .map((item) => {
      const variant = item.variantLabel
        ? ` <span style="color:#777">(${escapeHtml(item.variantLabel)})</span>`
        : "";
      return `<tr><td>${item.qty}× ${escapeHtml(item.name)}${variant}</td><td class="r">${money(item.qty * item.price)}</td></tr>`;
    })
    .join("");
  const fiscal =
    settings.fiscalIdLabel || settings.sampleFiscalId
      ? `<p>${escapeHtml(settings.fiscalIdLabel || "")} ${escapeHtml(settings.sampleFiscalId || "")}</p>`
      : "";
  const secondary =
    sale.exchangeRate && sale.exchangeRateCurrency && settings.currencyCode
      ? convertToSecondaryAmount(
          sale.total,
          settings.currencyCode,
          sale.exchangeRate,
          sale.exchangeRateCurrency,
        )
      : null;
  const secondaryLabel = secondary?.label === "Bs" ? "Bs" : secondary?.label;
  const secondaryAmount = secondary ? formatSecondaryAmount(secondary)?.replace("≈ ", "") : "";
  const secondaryRow = secondary
    ? `<tr class="grand"><td>Total (${escapeHtml(secondaryLabel ?? "")})</td><td class="r">${escapeHtml(secondaryAmount ?? "")}</td></tr>
       <tr><td colspan="2" style="color:#999;font-weight:400;font-size:10px">Tasa ${escapeHtml(
         sale.exchangeRateCurrency ?? "",
       )}: ${sale.exchangeRate!.toFixed(2)} Bs</td></tr>`
    : "";

  const logo = settings.logoUrl
    ? `<img src="${escapeHtml(settings.logoUrl)}" alt="${escapeHtml(settings.businessName)}" style="width:44px;height:44px;object-fit:cover;border-radius:8px;margin:0 auto 6px;display:block" />`
    : "";

  return `<section class="receipt">
    <div class="head">
      ${logo}
      <h1>${escapeHtml(settings.businessName)}</h1>
      ${fiscal}
      <p class="tags">${escapeHtml(sale.type)} · ${escapeHtml(sale.method)}${
        sale.paymentReference ? ` (Ref. ${escapeHtml(sale.paymentReference)})` : ""
      }</p>
    </div>
    <div class="meta"><span>${escapeHtml(sale.id)}</span><span>${escapeHtml(sale.date)}</span></div>
    <div class="cust">Cliente: ${escapeHtml(sale.customer)}</div>
    ${sale.notes ? `<div class="cust" style="color:#555">Nota: ${escapeHtml(sale.notes)}</div>` : ""}
    <table class="items">${items}</table>
    <table class="totals">
      <tr><td>Subtotal</td><td class="r">${money(sale.subtotal)}</td></tr>
      <tr><td>${escapeHtml(settings.taxName || "IVA")}</td><td class="r">${money(sale.igv)}</td></tr>
      <tr class="grand"><td>Total${secondary ? ` (${escapeHtml(settings.currencyCode ?? "")})` : ""}</td><td class="r">${money(sale.total)}</td></tr>
      ${secondaryRow}
    </table>
  </section>`;
}

// Genera un documento imprimible con uno o varios recibos (uno por página) y abre
// el diálogo de impresión, donde el usuario puede "Guardar como PDF". Usa un iframe
// oculto para evitar bloqueadores de pop-ups.
export function printReceipts(
  sales: Sale[],
  settings: SalesExportSettings,
  money: (n: number) => string,
): void {
  if (!sales.length) return;
  const body = sales.map((sale) => receiptHtml(sale, settings, money)).join("");
  const title = sales.length === 1 ? `Recibo ${sales[0].id}` : `Recibos ${settings.businessName}`;
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  *{font-family:ui-sans-serif,system-ui,Arial,sans-serif;box-sizing:border-box;}
  body{margin:0;color:#111;}
  .receipt{width:80mm;margin:0 auto;padding:8mm 6mm;page-break-after:always;}
  .receipt:last-child{page-break-after:auto;}
  .head{text-align:center;border-bottom:1px dashed #999;padding-bottom:8px;margin-bottom:8px;}
  .head h1{font-size:16px;margin:0;font-weight:800;}
  .head p{margin:2px 0;font-size:11px;color:#555;}
  .tags{font-weight:600;color:#111;}
  .meta{display:flex;justify-content:space-between;font-size:11px;color:#555;margin-bottom:6px;}
  .cust{font-size:12px;margin-bottom:8px;}
  table{width:100%;border-collapse:collapse;font-size:12px;}
  .r{text-align:right;}
  .items td{padding:3px 0;border-bottom:1px dotted #ccc;}
  .totals{margin-top:8px;}
  .totals td{padding:2px 0;}
  .totals .grand td{font-weight:800;font-size:14px;border-top:1px solid #333;padding-top:6px;}
  @page{margin:8mm;}
</style></head><body>${body}</body></html>`;

  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  document.body.appendChild(iframe);
  const win = iframe.contentWindow;
  if (!win) {
    iframe.remove();
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  const cleanup = () => setTimeout(() => iframe.remove(), 800);
  win.onafterprint = cleanup;
  setTimeout(() => {
    win.focus();
    win.print();
    cleanup();
  }, 350);
}

// Genera el mismo recibo (una venta) como un PDF real, para poder compartirlo
// como archivo (no solo un link de WhatsApp con texto, que no admite adjuntos).
export async function buildSaleReceiptPdfBlob(
  sale: Sale,
  settings: SalesExportSettings,
  money: (n: number) => string,
): Promise<Blob> {
  const { default: JsPDF } = await import("jspdf");
  const { autoTable } = await import("jspdf-autotable");
  const doc = new JsPDF({ unit: "mm", format: [80, 200] });
  const marginX = 6;
  const pageWidth = 80;
  let y = 8;

  if (settings.logoUrl) {
    try {
      const mimeMatch = /^data:image\/(png|jpe?g|webp);base64,/i.exec(settings.logoUrl);
      const format = mimeMatch ? mimeMatch[1].replace("jpg", "jpeg").toUpperCase() : "JPEG";
      doc.addImage(settings.logoUrl, format, pageWidth / 2 - 8, y, 16, 16);
      y += 19;
    } catch {
      // logo con formato no soportado por jsPDF: se omite, el resto del recibo sigue igual
    }
  }

  doc.setFontSize(11);
  doc.setTextColor(20, 20, 20);
  doc.text(settings.businessName, pageWidth / 2, y, { align: "center" });
  y += 5;
  if (settings.fiscalIdLabel || settings.sampleFiscalId) {
    doc.setFontSize(8);
    doc.setTextColor(110, 110, 110);
    doc.text(`${settings.fiscalIdLabel ?? ""} ${settings.sampleFiscalId ?? ""}`.trim(), pageWidth / 2, y, {
      align: "center",
    });
    y += 4;
  }
  doc.setFontSize(8);
  doc.setTextColor(110, 110, 110);
  doc.text(
    `${sale.type} · ${sale.method}${sale.paymentReference ? ` (Ref. ${sale.paymentReference})` : ""}`,
    pageWidth / 2,
    y,
    { align: "center" },
  );
  y += 6;

  doc.setTextColor(20, 20, 20);
  doc.setFontSize(9);
  doc.text(sale.id, marginX, y);
  doc.text(sale.date, pageWidth - marginX, y, { align: "right" });
  y += 5;
  doc.text(`Cliente: ${sale.customer}`, marginX, y);
  y += 4;
  if (sale.notes) {
    doc.setFontSize(8);
    doc.setTextColor(85, 85, 85);
    const noteLines = doc.splitTextToSize(`Nota: ${sale.notes}`, pageWidth - marginX * 2);
    doc.text(noteLines, marginX, y);
    y += noteLines.length * 3.5 + 2;
    doc.setTextColor(20, 20, 20);
    doc.setFontSize(9);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    head: [["Producto", "Total"]],
    body: sale.items.map((item) => [
      `${item.qty}× ${item.name}${item.variantLabel ? ` (${item.variantLabel})` : ""}`,
      money(item.qty * item.price),
    ]),
    theme: "plain",
    styles: { fontSize: 8, cellPadding: 1 },
    headStyles: { fontStyle: "bold" },
    columnStyles: { 1: { halign: "right", cellWidth: 20 } },
  });
  y = ((doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable?.finalY ?? y) + 4;

  const secondary =
    sale.exchangeRate && sale.exchangeRateCurrency && settings.currencyCode
      ? convertToSecondaryAmount(sale.total, settings.currencyCode, sale.exchangeRate, sale.exchangeRateCurrency)
      : null;

  doc.setDrawColor(200);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 4;
  doc.setFontSize(8);
  doc.text("Subtotal", marginX, y);
  doc.text(money(sale.subtotal), pageWidth - marginX, y, { align: "right" });
  y += 4;
  doc.text(settings.taxName || "IVA", marginX, y);
  doc.text(money(sale.igv), pageWidth - marginX, y, { align: "right" });
  y += 5;
  doc.setFontSize(11);
  doc.setFont("helvetica", "bold");
  doc.text("Total", marginX, y);
  doc.text(money(sale.total), pageWidth - marginX, y, { align: "right" });
  doc.setFont("helvetica", "normal");
  y += 5;
  if (secondary) {
    doc.setFontSize(9);
    doc.text(`Total (${secondary.label === "Bs" ? "Bs" : secondary.label})`, marginX, y);
    doc.text(formatSecondaryAmount(secondary)?.replace("≈ ", "") ?? "", pageWidth - marginX, y, {
      align: "right",
    });
  }

  return doc.output("blob");
}

// Comparte el recibo de UNA venta por WhatsApp: va DIRECTO al chat del
// cliente (wa.me admite texto, pero nunca un archivo adjunto — esa es una
// limitación de WhatsApp, no de la app) con el detalle armado en texto y,
// al final, el link a la página pública del comprobante (misma idea que
// Katálogo/Menú Digital: la página muestra el recibo en vivo, con un botón
// para descargar el PDF ahí — no hace falta subir ni guardar ningún archivo).
export function shareSaleReceiptViaWhatsApp(
  sale: Sale,
  phone: string,
  countryCode: string,
  settings: SalesExportSettings,
  money: (n: number) => string,
): boolean {
  const divider = "┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄";
  const lines = sale.items.map(
    (item) =>
      `🔸 ${item.qty}× ${item.name}${item.variantLabel ? ` (${item.variantLabel})` : ""} — ${money(
        item.qty * item.price,
      )}`,
  );
  const receiptUrl = `${window.location.origin}/recibo/${sale.databaseId ?? sale.id}`;
  const message = [
    `👋 Hola *${sale.customer}*, aquí tienes tu recibo de *${settings.businessName}*.`,
    "",
    `🧾 *Recibo ${sale.id}* · 📅 ${sale.date}`,
    `💳 ${sale.method}${sale.paymentReference ? ` (Ref. ${sale.paymentReference})` : ""}`,
    divider,
    lines.join("\n"),
    divider,
    `💰 *Total: ${money(sale.total)}*`,
    "",
    "📎 Ver o descargar el comprobante:",
    receiptUrl,
    "",
    "🙏 ¡Gracias por tu compra!",
  ].join("\n");

  const waUrl = buildWhatsAppUrl(phone, countryCode, message);
  if (!waUrl) return false;
  window.open(waUrl, "_blank", "noopener,noreferrer");
  return true;
}
