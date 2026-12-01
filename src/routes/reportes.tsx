import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  CreditCard,
  DollarSign,
  Download,
  FileSpreadsheet,
  FileText,
  Percent,
  TrendingUp,
  Users,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AXIS_PROPS,
  CHART_COLORS,
  CHART_INITIAL_DIMENSION,
  GRID_PROPS,
  TOOLTIP_PROPS,
} from "@/lib/chartTheme";
import { DemoGuardedButton } from "@/components/demo/DemoGuardedButton";
import { AppShell } from "@/components/layout/AppShell";
import { FallbackNotice } from "@/components/layout/FallbackNotice";
import { ALL_LOCATIONS } from "@/lib/currentLocation";
import { useCurrentLocation } from "@/hooks/useCurrentLocation";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DateRangeSelect } from "@/components/reports/DateRangeSelect";
import { cn } from "@/lib/utils";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { useDashboardData } from "@/hooks/useDashboardData";
import { useDemoSession } from "@/hooks/useDemoSession";
import { useSales } from "@/hooks/useSales";
import { filterSalesByDate } from "@/lib/salesExport";
import { exportReportToExcel, exportReportToPdf, type ReportExportData } from "@/lib/reportExport";
import {
  fetchDailyProfitReport,
  getErrorMessage,
  type DailyProfitDay,
} from "@/services/appData";
import { toast } from "sonner";

export const Route = createFileRoute("/reportes")({ component: Reportes });

function Kpi({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string | number;
  icon: LucideIcon;
}) {
  return (
    <Card className="shadow-card">
      <CardContent className="flex items-center gap-3 p-4">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary">
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="mt-0.5 text-2xl font-black tracking-tight">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}

// Variación % vs. el periodo anterior (mismo número de días, justo antes del
// rango elegido). null = no hay base de comparación (periodo anterior en 0).
function TrendKpi({
  label,
  value,
  deltaPct,
  icon: Icon,
}: {
  label: string;
  value: string | number;
  deltaPct: number | null;
  icon: LucideIcon;
}) {
  return (
    <Card className="shadow-card">
      <CardContent className="flex items-center gap-3 p-4">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary">
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="mt-0.5 text-2xl font-black tracking-tight">{value}</p>
          {deltaPct === null ? (
            <p className="mt-0.5 text-xs text-muted-foreground">Sin datos del periodo anterior</p>
          ) : (
            <p
              className={cn(
                "mt-0.5 flex items-center gap-0.5 text-xs font-semibold",
                deltaPct >= 0 ? "text-emerald-600" : "text-destructive",
              )}
            >
              {deltaPct >= 0 ? (
                <ArrowUpRight className="h-3 w-3" />
              ) : (
                <ArrowDownRight className="h-3 w-3" />
              )}
              {Math.abs(deltaPct).toFixed(1)}% vs. periodo anterior
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null;
  return ((current - previous) / previous) * 100;
}

function Reportes() {
  const { formatMoney, settings } = useBusinessSettings();
  const { currentLocationId } = useCurrentLocation();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const range = useMemo(() => ({ from: from || undefined, to: to || undefined }), [from, to]);
  const hasRange = Boolean(from || to);
  const { data, error, source } = useDashboardData(
    currentLocationId === ALL_LOCATIONS ? undefined : (currentLocationId ?? undefined),
    range,
  );
  const { sales: allSales } = useSales(
    currentLocationId === ALL_LOCATIONS ? undefined : (currentLocationId ?? undefined),
  );

  // Sin rango elegido, se usan los últimos 30 días por defecto (en vez de todo el historial).
  const isoDate = (d: Date) => d.toISOString().slice(0, 10);
  const defaultFrom = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return isoDate(d);
  }, []);
  const effectiveFrom = from || defaultFrom;
  const effectiveTo = to || isoDate(new Date());
  const filteredSales = useMemo(
    () => filterSalesByDate(allSales, effectiveFrom, effectiveTo),
    [allSales, effectiveFrom, effectiveTo],
  );

  // Periodo anterior: mismo número de días, justo antes del rango elegido
  // (o de los últimos 30 días por defecto) — base para "variación vs. periodo anterior".
  const periodDays = useMemo(() => {
    const start = new Date(`${effectiveFrom}T00:00:00`);
    const end = new Date(`${effectiveTo}T00:00:00`);
    return Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  }, [effectiveFrom, effectiveTo]);
  const previousFrom = useMemo(() => {
    const d = new Date(`${effectiveFrom}T00:00:00`);
    d.setDate(d.getDate() - periodDays);
    return isoDate(d);
  }, [effectiveFrom, periodDays]);
  const previousTo = useMemo(() => {
    const d = new Date(`${effectiveFrom}T00:00:00`);
    d.setDate(d.getDate() - 1);
    return isoDate(d);
  }, [effectiveFrom]);
  const previousSales = useMemo(
    () => filterSalesByDate(allSales, previousFrom, previousTo),
    [allSales, previousFrom, previousTo],
  );
  const previousSalesTotal = useMemo(
    () => previousSales.reduce((sum, sale) => sum + sale.total, 0),
    [previousSales],
  );

  // Reporte diario: ventas por día con sus productos, cantidad y utilidad.
  const { isReady } = useDemoSession();
  const [dailyReport, setDailyReport] = useState<DailyProfitDay[]>([]);
  const [isLoadingDaily, setIsLoadingDaily] = useState(true);
  useEffect(() => {
    if (!isReady) return;
    let active = true;
    setIsLoadingDaily(true);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    void fetchDailyProfitReport(
      tz,
      effectiveFrom,
      effectiveTo,
      currentLocationId === ALL_LOCATIONS ? undefined : (currentLocationId ?? undefined),
    )
      .then((rows) => active && setDailyReport(rows))
      .catch((error) => {
        if (active) toast.error(getErrorMessage(error, "No se pudo cargar el reporte diario."));
      })
      .finally(() => active && setIsLoadingDaily(false));
    return () => {
      active = false;
    };
  }, [isReady, effectiveFrom, effectiveTo, currentLocationId]);

  // Utilidad del periodo anterior, solo el total (para la variación) — no
  // hace falta el detalle por producto como en dailyReport.
  const [previousTotalProfit, setPreviousTotalProfit] = useState<number | null>(null);
  useEffect(() => {
    if (!isReady) return;
    let active = true;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    void fetchDailyProfitReport(
      tz,
      previousFrom,
      previousTo,
      currentLocationId === ALL_LOCATIONS ? undefined : (currentLocationId ?? undefined),
    )
      .then((rows) => {
        if (active) setPreviousTotalProfit(rows.reduce((sum, day) => sum + day.totalProfit, 0));
      })
      .catch(() => {
        if (active) setPreviousTotalProfit(null);
      });
    return () => {
      active = false;
    };
  }, [isReady, previousFrom, previousTo, currentLocationId]);

  const salesByDayRange = useMemo(() => {
    const totals = new Map<string, number>();
    for (const sale of filteredSales) totals.set(sale.date, (totals.get(sale.date) ?? 0) + sale.total);
    return Array.from(totals.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([day, total]) => ({
        day: new Date(`${day}T00:00:00`).toLocaleDateString("es", { day: "2-digit", month: "short" }),
        total,
      }));
  }, [filteredSales]);

  const topProducts = useMemo(() => {
    const totals = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const sale of filteredSales) {
      for (const item of sale.items) {
        const entry = totals.get(item.name) ?? { name: item.name, qty: 0, revenue: 0 };
        entry.qty += item.qty;
        entry.revenue += item.qty * item.price;
        totals.set(item.name, entry);
      }
    }
    return Array.from(totals.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 8);
  }, [filteredSales]);

  const creditSummary = useMemo(() => {
    const creditSales = filteredSales.filter((sale) => sale.method === "Crédito");
    const creditTotal = creditSales.reduce((sum, sale) => sum + sale.total, 0);
    const pending = creditSales.reduce((sum, sale) => sum + (sale.balanceDue ?? 0), 0);
    const filteredTotal = filteredSales.reduce((sum, sale) => sum + sale.total, 0);
    return {
      creditCount: creditSales.length,
      creditTotal,
      pending,
      cashTotal: filteredTotal - creditTotal,
    };
  }, [filteredSales]);

  const totalProfit = useMemo(
    () => dailyReport.reduce((sum, day) => sum + day.totalProfit, 0),
    [dailyReport],
  );
  const periodSalesTotal = useMemo(
    () => filteredSales.reduce((sum, sale) => sum + sale.total, 0),
    [filteredSales],
  );
  const grossMarginPct = periodSalesTotal > 0 ? (totalProfit / periodSalesTotal) * 100 : 0;
  const salesVariationPct = pctChange(periodSalesTotal, previousSalesTotal);
  const profitVariationPct =
    previousTotalProfit === null ? null : pctChange(totalProfit, previousTotalProfit);

  const lowStock = data.lowStockProducts;
  const rangeTotal = useMemo(
    () => data.salesByCategory.reduce((acc, row) => acc + (row.value || 0), 0),
    [data.salesByCategory],
  );
  const salesByCategory = data.salesByCategory.length
    ? data.salesByCategory
    : [{ name: "Sin datos", value: 0 }];
  const salesByMethod = data.salesByMethod.length
    ? data.salesByMethod
    : [{ name: "Sin datos", value: 0 }];
  const salesLast7Days = salesByDayRange.length ? salesByDayRange : [{ day: "Sin datos", total: 0 }];

  const buildReportExportData = (): ReportExportData => ({
    rangeLabel: `${effectiveFrom} a ${effectiveTo}`,
    kpis: {
      salesLabel: hasRange ? "Ventas (rango)" : "Ventas mes",
      salesValue: hasRange ? rangeTotal : data.totalMonth,
      productsCount: data.productsCount,
      customersCount: data.customersCount,
      lowStockCount: data.lowStockCount,
    },
    salesByCategory: data.salesByCategory,
    salesByMethod: data.salesByMethod,
    salesByDay: salesByDayRange,
    topProducts,
    credit: {
      cashTotal: creditSummary.cashTotal,
      creditTotal: creditSummary.creditTotal,
      pending: creditSummary.pending,
      creditCount: creditSummary.creditCount,
      netProfit: totalProfit,
      grossMarginPct,
      salesVariationPct,
      profitVariationPct,
    },
    sales: filteredSales.map((s) => ({
      id: s.id,
      date: s.date,
      customer: s.customer,
      method: s.method,
      total: s.total,
      balanceDue: s.balanceDue ?? 0,
    })),
  });

  const [isDownloading, setIsDownloading] = useState(false);
  const exportSettings = { businessName: settings.businessName, logoUrl: settings.logoUrl };

  const handleDownloadExcel = async () => {
    setIsDownloading(true);
    try {
      await exportReportToExcel(buildReportExportData(), exportSettings);
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo generar el Excel."));
    } finally {
      setIsDownloading(false);
    }
  };

  const handleDownloadPdf = async () => {
    setIsDownloading(true);
    try {
      await exportReportToPdf(buildReportExportData(), exportSettings, formatMoney);
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo generar el PDF."));
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <AppShell>
      <PageHeader
        icon={BarChart3}
        eyebrow="Análisis"
        title="Reportes"
        description="Análisis del negocio."
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <DemoGuardedButton variant="brand" disabled={isDownloading}>
                <Download className="mr-1 h-4 w-4" />
                {isDownloading ? "Generando..." : "Descargar"}
              </DemoGuardedButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={handleDownloadExcel}>
                <FileSpreadsheet className="mr-2 h-4 w-4" /> Excel (.xlsx)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleDownloadPdf}>
                <FileText className="mr-2 h-4 w-4" /> PDF
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      <FallbackNotice show={!!error && source === "demo-fallback"}>
        No se pudo leer Supabase todavía. Mostrando reportes de prueba.
      </FallbackNotice>

      <div className="mb-4">
        <DateRangeSelect
          onChange={(r) => {
            setFrom(r.from ?? "");
            setTo(r.to ?? "");
          }}
        />
      </div>

      <div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label={hasRange ? "Ventas (rango)" : "Ventas mes"}
          value={formatMoney(hasRange ? rangeTotal : data.totalMonth)}
          icon={TrendingUp}
        />
        <Kpi label="Productos" value={data.productsCount} icon={Boxes} />
        <Kpi label="Clientes" value={data.customersCount} icon={Users} />
        <Kpi label="Stock bajo" value={data.lowStockCount} icon={AlertTriangle} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="text-base">Top categorías</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer
              width="100%"
              height="100%"
              initialDimension={CHART_INITIAL_DIMENSION}
            >
              <BarChart data={salesByCategory}>
                <CartesianGrid {...GRID_PROPS} />
                <XAxis dataKey="name" {...AXIS_PROPS} />
                <YAxis {...AXIS_PROPS} />
                <Tooltip {...TOOLTIP_PROPS} />
                <Bar dataKey="value" radius={[8, 8, 0, 0]} maxBarSize={56}>
                  {salesByCategory.map((_, index) => (
                    <Cell key={index} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="text-base">Método de pago</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer
              width="100%"
              height="100%"
              initialDimension={CHART_INITIAL_DIMENSION}
            >
              <PieChart>
                <Tooltip {...TOOLTIP_PROPS} />
                <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                <Pie
                  data={salesByMethod}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={48}
                  outerRadius={80}
                  paddingAngle={2}
                >
                  {salesByMethod.map((_, index) => (
                    <Cell key={index} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="text-base">
              Ventas por día {hasRange ? "(rango elegido)" : "(últimos 30 días)"}
            </CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            <ResponsiveContainer
              width="100%"
              height="100%"
              initialDimension={CHART_INITIAL_DIMENSION}
            >
              <BarChart data={salesLast7Days}>
                <CartesianGrid {...GRID_PROPS} />
                <XAxis dataKey="day" {...AXIS_PROPS} />
                <YAxis {...AXIS_PROPS} />
                <Tooltip {...TOOLTIP_PROPS} />
                <Bar dataKey="total" fill="#22B86B" radius={[8, 8, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="text-base">Stock bajo</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-1 text-sm">
              {lowStock.map((product) => (
                <li key={product.id} className="flex justify-between border-b py-1 last:border-0">
                  <span>{product.name}</span>
                  <span className="font-medium">{product.stock}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="text-base">Top productos más vendidos</CardTitle>
          </CardHeader>
          <CardContent>
            {topProducts.length === 0 ? (
              <p className="text-sm text-muted-foreground">Sin ventas en este periodo.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {topProducts.map((product) => (
                  <li
                    key={product.name}
                    className="flex items-center justify-between gap-2 border-b py-1 last:border-0"
                  >
                    <span className="min-w-0 truncate">{product.name}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="text-xs text-muted-foreground">{product.qty} uds</span>
                      <span className="font-medium tabular-nums">{formatMoney(product.revenue)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-4 grid gap-3 grid-cols-2 lg:grid-cols-5">
        <Kpi label="Ventas de contado" value={formatMoney(creditSummary.cashTotal)} icon={TrendingUp} />
        <Kpi
          label="Ventas a crédito"
          value={formatMoney(creditSummary.creditTotal)}
          icon={CreditCard}
        />
        <Kpi label="Pendiente de cobro" value={formatMoney(creditSummary.pending)} icon={AlertTriangle} />
        <Kpi label="Ventas a crédito (cant.)" value={creditSummary.creditCount} icon={CreditCard} />
        <Kpi label="Utilidad neta" value={formatMoney(totalProfit)} icon={DollarSign} />
      </div>

      <div className="mt-3 grid gap-3 grid-cols-1 sm:grid-cols-3">
        <Kpi label="Margen bruto" value={`${grossMarginPct.toFixed(1)}%`} icon={Percent} />
        <TrendKpi
          label="Ventas vs. periodo anterior"
          value={formatMoney(periodSalesTotal)}
          deltaPct={salesVariationPct}
          icon={TrendingUp}
        />
        <TrendKpi
          label="Utilidad vs. periodo anterior"
          value={formatMoney(totalProfit)}
          deltaPct={profitVariationPct}
          icon={DollarSign}
        />
      </div>

      <Card className="mt-4 shadow-card">
        <CardHeader>
          <CardTitle className="text-base">
            Detalle de ventas {hasRange ? "(rango elegido)" : "(últimos 30 días)"}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>N°</TableHead>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Método</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Saldo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredSales.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-6 text-center text-muted-foreground">
                      Sin ventas en este periodo.
                    </TableCell>
                  </TableRow>
                )}
                {filteredSales.map((sale) => (
                  <TableRow key={sale.databaseId ?? sale.id}>
                    <TableCell className="font-mono">{sale.id}</TableCell>
                    <TableCell>{sale.date}</TableCell>
                    <TableCell>{sale.customer}</TableCell>
                    <TableCell>{sale.method}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatMoney(sale.total)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {(sale.balanceDue ?? 0) > 0 ? (
                        <Badge variant="destructive">{formatMoney(sale.balanceDue ?? 0)}</Badge>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Card className="mt-4 shadow-card">
        <CardHeader>
          <CardTitle className="text-base">
            Ventas diarias, productos y utilidad {hasRange ? "(rango elegido)" : "(últimos 30 días)"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoadingDaily && (
            <p className="py-6 text-center text-sm text-muted-foreground">Cargando...</p>
          )}
          {!isLoadingDaily && dailyReport.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Sin ventas en este periodo.
            </p>
          )}
          {!isLoadingDaily && dailyReport.length > 0 && (
            <Accordion type="multiple" className="w-full">
              {dailyReport.map((day) => (
                <AccordionItem key={day.day} value={day.day}>
                  <AccordionTrigger>
                    <div className="flex w-full flex-wrap items-center justify-between gap-2 pr-2 text-left">
                      <span className="font-semibold">
                        {new Date(`${day.day}T00:00:00`).toLocaleDateString("es", {
                          weekday: "short",
                          day: "2-digit",
                          month: "short",
                        })}
                      </span>
                      <span className="flex gap-4 text-xs font-normal text-muted-foreground">
                        <span>
                          Ventas:{" "}
                          <span className="font-semibold text-foreground">
                            {formatMoney(day.total)}
                          </span>
                        </span>
                        <span>
                          Utilidad:{" "}
                          <span className="font-semibold text-primary">
                            {formatMoney(day.totalProfit)}
                          </span>
                        </span>
                      </span>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Producto</TableHead>
                            <TableHead className="text-right">Cantidad</TableHead>
                            <TableHead className="text-right">Ingreso</TableHead>
                            <TableHead className="text-right">Utilidad</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {day.products
                            .slice()
                            .sort((a, b) => b.profit - a.profit)
                            .map((product) => (
                              <TableRow key={product.productId ?? product.productName}>
                                <TableCell className="font-medium">{product.productName}</TableCell>
                                <TableCell className="text-right tabular-nums">
                                  {product.qty}
                                </TableCell>
                                <TableCell className="text-right tabular-nums">
                                  {formatMoney(product.revenue)}
                                </TableCell>
                                <TableCell className="text-right font-semibold tabular-nums text-primary">
                                  {formatMoney(product.profit)}
                                </TableCell>
                              </TableRow>
                            ))}
                        </TableBody>
                      </Table>
                    </div>
                  </AccordionContent>
                </AccordionItem>
              ))}
            </Accordion>
          )}
        </CardContent>
      </Card>
      </div>
    </AppShell>
  );
}
