// Descarga del reporte de Reportes en Excel o PDF, con el logo y nombre del
// negocio en el encabezado. Las librerías (xlsx, jsPDF) se cargan de forma
// diferida — solo cuando el usuario realmente descarga algo.

export interface ReportExportSettings {
  businessName: string;
  logoUrl?: string;
}

export interface ReportExportRow {
  name: string;
  value: number;
}

export interface ReportExportProduct {
  name: string;
  qty: number;
  revenue: number;
}

export interface ReportExportSaleRow {
  id: string;
  date: string;
  customer: string;
  method: string;
  total: number;
  balanceDue: number;
}

export interface ReportExportData {
  rangeLabel: string;
  kpis: {
    salesLabel: string;
    salesValue: number;
    productsCount: number;
    customersCount: number;
    lowStockCount: number;
  };
  salesByCategory: ReportExportRow[];
  salesByMethod: ReportExportRow[];
  salesByDay: { day: string; total: number }[];
  topProducts: ReportExportProduct[];
  credit: {
    cashTotal: number;
    creditTotal: number;
    pending: number;
    creditCount: number;
    /** Utilidad neta del periodo (ingreso - costo; no hay módulo de gastos operativos). */
    netProfit: number;
    /** netProfit / ventas del periodo, en %. */
    grossMarginPct: number;
    /** % vs. el mismo número de días justo antes del rango. null = sin base de comparación. */
    salesVariationPct: number | null;
    profitVariationPct: number | null;
  };
  sales: ReportExportSaleRow[];
}

function fileStamp(rangeLabel: string): string {
  return rangeLabel.replace(/[^a-z0-9]+/gi, "_").toLowerCase();
}

function formatVariation(pct: number | null): string {
  if (pct === null) return "Sin datos del periodo anterior";
  const sign = pct >= 0 ? "+" : "";
  return `${sign}${pct.toFixed(1)}%`;
}

export async function exportReportToExcel(
  data: ReportExportData,
  settings: ReportExportSettings,
): Promise<void> {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();

  const resumen = XLSX.utils.aoa_to_sheet([
    [settings.businessName],
    ["Reporte del negocio"],
    [`Rango: ${data.rangeLabel}`],
    [],
    ["Indicador", "Valor"],
    [data.kpis.salesLabel, data.kpis.salesValue],
    ["Productos", data.kpis.productsCount],
    ["Clientes", data.kpis.customersCount],
    ["Stock bajo", data.kpis.lowStockCount],
    [],
    ["Ventas de contado", data.credit.cashTotal],
    ["Ventas a crédito", data.credit.creditTotal],
    ["Pendiente de cobro", data.credit.pending],
    ["Cantidad de ventas a crédito", data.credit.creditCount],
    [],
    ["Utilidad neta", data.credit.netProfit],
    ["Margen bruto", `${data.credit.grossMarginPct.toFixed(1)}%`],
    ["Variación de ventas vs. periodo anterior", formatVariation(data.credit.salesVariationPct)],
    ["Variación de utilidad vs. periodo anterior", formatVariation(data.credit.profitVariationPct)],
  ]);
  resumen["!cols"] = [{ wch: 28 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, resumen, "Resumen");

  const categorias = XLSX.utils.json_to_sheet(
    data.salesByCategory.map((c) => ({ Categoría: c.name, Total: c.value })),
  );
  XLSX.utils.book_append_sheet(wb, categorias, "Categorías");

  const metodos = XLSX.utils.json_to_sheet(
    data.salesByMethod.map((m) => ({ Método: m.name, Total: m.value })),
  );
  XLSX.utils.book_append_sheet(wb, metodos, "Métodos de pago");

  const porDia = XLSX.utils.json_to_sheet(
    data.salesByDay.map((d) => ({ Día: d.day, Total: d.total })),
  );
  XLSX.utils.book_append_sheet(wb, porDia, "Ventas por día");

  const topProductos = XLSX.utils.json_to_sheet(
    data.topProducts.map((p) => ({ Producto: p.name, Cantidad: p.qty, Total: p.revenue })),
  );
  XLSX.utils.book_append_sheet(wb, topProductos, "Top productos");

  const detalle = XLSX.utils.json_to_sheet(
    data.sales.map((s) => ({
      "N°": s.id,
      Fecha: s.date,
      Cliente: s.customer,
      Método: s.method,
      Total: s.total,
      "Saldo pendiente": s.balanceDue,
    })),
  );
  detalle["!cols"] = [
    { wch: 18 },
    { wch: 12 },
    { wch: 22 },
    { wch: 16 },
    { wch: 12 },
    { wch: 14 },
  ];
  XLSX.utils.book_append_sheet(wb, detalle, "Detalle de ventas");

  XLSX.writeFile(wb, `reporte_${fileStamp(data.rangeLabel)}.xlsx`);
}

export async function exportReportToPdf(
  data: ReportExportData,
  settings: ReportExportSettings,
  money: (n: number) => string,
): Promise<void> {
  const [{ default: JsPDF }, { autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const doc = new JsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const brandColor: [number, number, number] = [34, 184, 107];

  let y = 18;
  const hasLogo = !!settings.logoUrl;
  if (hasLogo) {
    try {
      const mimeMatch = /^data:image\/(png|jpe?g|webp);base64,/i.exec(settings.logoUrl!);
      const format = mimeMatch ? mimeMatch[1].replace("jpg", "jpeg").toUpperCase() : "JPEG";
      doc.addImage(settings.logoUrl!, format, 14, 10, 20, 20);
    } catch {
      // logo con formato no soportado por jsPDF: se omite, el resto del PDF sigue igual
    }
  }
  const textX = hasLogo ? 40 : marginX;
  doc.setFontSize(16);
  doc.setTextColor(20, 20, 20);
  doc.text(settings.businessName || "Reporte", textX, 18);
  doc.setFontSize(10);
  doc.setTextColor(110, 110, 110);
  doc.text(`Reporte del negocio · ${data.rangeLabel}`, textX, 25);
  y = 38;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 15) {
      doc.addPage();
      y = 18;
    }
  };

  const sectionTitle = (title: string) => {
    ensureSpace(14);
    doc.setFontSize(12);
    doc.setTextColor(20, 20, 20);
    doc.text(title, marginX, y);
    y += 5;
  };

  const runTable = (head: string[], body: (string | number)[][]) => {
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [head],
      body,
      theme: "grid",
      styles: { fontSize: 9, cellPadding: 2.5 },
      headStyles: { fillColor: brandColor, textColor: 255 },
    });
    // jspdf-autotable guarda la posición final en doc.lastAutoTable (no está
    // tipado en sus .d.ts, pero sigue existiendo en tiempo de ejecución).
    y = ((doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable?.finalY ?? y) + 10;
  };

  sectionTitle("Resumen");
  runTable(
    ["Indicador", "Valor"],
    [
      [data.kpis.salesLabel, money(data.kpis.salesValue)],
      ["Productos", String(data.kpis.productsCount)],
      ["Clientes", String(data.kpis.customersCount)],
      ["Stock bajo", String(data.kpis.lowStockCount)],
    ],
  );

  sectionTitle("Crédito vs. contado");
  runTable(
    ["Indicador", "Valor"],
    [
      ["Ventas de contado", money(data.credit.cashTotal)],
      ["Ventas a crédito", money(data.credit.creditTotal)],
      ["Pendiente de cobro", money(data.credit.pending)],
      ["Cantidad de ventas a crédito", String(data.credit.creditCount)],
    ],
  );

  sectionTitle("Utilidad y variación");
  runTable(
    ["Indicador", "Valor"],
    [
      ["Utilidad neta", money(data.credit.netProfit)],
      ["Margen bruto", `${data.credit.grossMarginPct.toFixed(1)}%`],
      ["Variación de ventas vs. periodo anterior", formatVariation(data.credit.salesVariationPct)],
      ["Variación de utilidad vs. periodo anterior", formatVariation(data.credit.profitVariationPct)],
    ],
  );

  if (data.salesByCategory.length) {
    sectionTitle("Top categorías");
    runTable(
      ["Categoría", "Total"],
      data.salesByCategory.map((c) => [c.name, money(c.value)]),
    );
  }

  if (data.salesByMethod.length) {
    sectionTitle("Método de pago");
    runTable(
      ["Método", "Total"],
      data.salesByMethod.map((m) => [m.name, money(m.value)]),
    );
  }

  if (data.topProducts.length) {
    sectionTitle("Top productos más vendidos");
    runTable(
      ["Producto", "Cantidad", "Total"],
      data.topProducts.map((p) => [p.name, String(p.qty), money(p.revenue)]),
    );
  }

  if (data.sales.length) {
    sectionTitle("Detalle de ventas");
    runTable(
      ["N°", "Fecha", "Cliente", "Método", "Total", "Saldo"],
      data.sales.map((s) => [
        s.id,
        s.date,
        s.customer,
        s.method,
        money(s.total),
        s.balanceDue > 0 ? money(s.balanceDue) : "—",
      ]),
    );
  }

  doc.save(`reporte_${fileStamp(data.rangeLabel)}.pdf`);
}
