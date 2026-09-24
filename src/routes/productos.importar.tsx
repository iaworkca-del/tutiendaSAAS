import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { useCompanyCatalog } from "@/hooks/useCompanyCatalog";
import { useCurrentLocation } from "@/hooks/useCurrentLocation";
import { useDemoSession } from "@/hooks/useDemoSession";
import { blockDemoAction } from "@/lib/demoMode";
import { parseInventoryRows, type ParsedProduct, type ParseResult } from "@/lib/inventoryImport";
import {
  createCategory,
  createProduct,
  updateProduct,
  syncProductVariants,
  getErrorMessage,
  type ProductLocationStock,
} from "@/services/appData";
import type { Product } from "@/types";

export const Route = createFileRoute("/productos/importar")({ component: ImportarInventario });

const SKIP = "__skip__";

function round2(n: number) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

type Step = "upload" | "review" | "importing" | "done";

function ImportarInventario() {
  const navigate = useNavigate();
  const { formatMoney } = useBusinessSettings();
  const { isDemo, session } = useDemoSession();
  const { products, categories, reload } = useCompanyCatalog();
  const { locations } = useCurrentLocation();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<Step>("upload");
  const [fileName, setFileName] = useState("");
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [result, setResult] = useState<ParseResult | null>(null);
  const [locationMap, setLocationMap] = useState<Record<string, string>>({});
  const [marginPercent, setMarginPercent] = useState("30");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [summary, setSummary] = useState({ created: 0, updated: 0 });

  const productByBarcode = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      const key = p.barcode?.trim().toLowerCase();
      if (key) map.set(key, p);
    }
    return map;
  }, [products]);

  const activeLocations = useMemo(() => locations.filter((l) => l.isActive !== false), [locations]);

  const handleFile = async (file: File) => {
    setIsParsing(true);
    setParseError(null);
    try {
      const XLSX = await import("xlsx");
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: "array" });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "" });
      const parsed = parseInventoryRows(rows);
      if (!parsed.ok) {
        setParseError(parsed.error ?? "No se pudo leer el archivo.");
        return;
      }
      if (!parsed.products.length) {
        setParseError("No se encontraron productos en el archivo.");
        return;
      }
      setResult(parsed);
      setFileName(file.name);
      // Si solo hay una sucursal activa, se asigna todo automáticamente.
      const defaultTarget =
        activeLocations.length === 1 ? activeLocations[0].id : SKIP;
      setLocationMap(
        Object.fromEntries(parsed.locationColumns.map((col) => [col, defaultTarget])),
      );
      setStep("review");
    } catch (error) {
      setParseError(getErrorMessage(error, "No se pudo leer el archivo. ¿Es un .xlsx/.csv válido?"));
    } finally {
      setIsParsing(false);
    }
  };

  const buildLocations = (
    stockByColumn: Record<string, number>,
  ): ProductLocationStock[] => {
    const totals = new Map<string, number>();
    Object.entries(stockByColumn).forEach(([col, qty]) => {
      const target = locationMap[col];
      if (!target || target === SKIP || !qty) return;
      totals.set(target, (totals.get(target) ?? 0) + qty);
    });
    return Array.from(totals.entries()).map(([locationId, stock]) => ({ locationId, stock }));
  };

  const margin = Number(marginPercent) || 0;
  const withComputed = useMemo(
    () =>
      (result?.products ?? []).map((p) => {
        const existingProduct = p.barcode
          ? (productByBarcode.get(p.barcode.trim().toLowerCase()) ?? null)
          : null;
        return {
          product: p,
          // El archivo trae precio propio: se usa tal cual. Si no, se calcula
          // por margen sobre el costo (comportamiento de siempre).
          price: p.price ?? round2(p.cost * (1 + margin / 100)),
          stock: Object.entries(p.locationStock).reduce((sum, [col, qty]) => {
            const target = locationMap[col];
            return target && target !== SKIP ? sum + qty : sum;
          }, 0),
          exists: existingProduct !== null,
          existingProduct,
        };
      }),
    [result, margin, locationMap, productByBarcode],
  );

  const toCreateCount = withComputed.filter((p) => !p.exists).length;
  const toUpdateCount = withComputed.length - toCreateCount;

  const handleImport = async () => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!session || !result) return;
    setStep("importing");
    setProgress({ done: 0, total: withComputed.length });

    const categoryCache = new Map<string, string>(
      categories.map((c) => [c.name.trim().toLowerCase(), c.id]),
    );
    let created = 0;
    let updated = 0;

    for (const entry of withComputed) {
      const p: ParsedProduct = entry.product;
      try {
        let categoryId: string | undefined;
        const categoryKey = p.category.trim().toLowerCase();
        if (categoryKey) {
          categoryId = categoryCache.get(categoryKey);
          if (!categoryId) {
            categoryId = await createCategory(session, p.category.trim());
            categoryCache.set(categoryKey, categoryId);
          }
        }

        if (entry.existingProduct) {
          // Ya existe (mismo SKU): actualiza costo, unidad y cantidad —
          // nombre, precio, categoría y proveedor se dejan como están en Tu
          // Tienda para no pisar ajustes que ya hayan hecho ahí.
          const existing = entry.existingProduct;
          await updateProduct(
            existing.id,
            {
              name: existing.name,
              barcode: existing.barcode || undefined,
              categoryId: existing.categoryId,
              supplierId: existing.supplierId,
              cost: p.cost,
              price: existing.price,
              stock: 0,
              unit: p.unit || existing.unit,
              priceIncludesTax: existing.priceIncludesTax,
              locations: buildLocations(p.locationStock),
            },
            session.companyId,
          );
          updated += 1;
        } else if (p.variants.length === 0) {
          await createProduct(session, {
            name: p.name,
            barcode: p.barcode || undefined,
            categoryId,
            cost: p.cost,
            price: entry.price,
            stock: 0,
            unit: p.unit || "und",
            locations: buildLocations(p.locationStock),
          });
          created += 1;
        } else {
          const productId = await createProduct(session, {
            name: p.name,
            barcode: p.barcode || undefined,
            categoryId,
            cost: p.cost,
            price: entry.price,
            stock: 0,
            unit: p.unit || "und",
          });
          await syncProductVariants(session, productId, ["Variante"], (
            p.variants.map((v) => ({
              attributes: { Variante: v.name },
              locations: buildLocations(v.locationStock),
            }))
          ));
          created += 1;
        }
      } catch (error) {
        toast.error(`"${p.name}": ${getErrorMessage(error, "no se pudo importar.")}`);
      }
      setProgress((prev) => ({ ...prev, done: prev.done + 1 }));
    }

    setSummary({ created, updated });
    await reload();
    setStep("done");
  };

  return (
    <AppShell>
      <PageHeader
        eyebrow="Inventario"
        icon={Upload}
        title="Importar inventario"
        description="Sube un archivo de inventario (Excel/CSV) para crear tus productos de una vez."
      />

      {step === "upload" && (
        <Card>
          <CardContent className="space-y-4 p-6">
            <div
              className="cursor-pointer rounded-2xl border-2 border-dashed border-border p-10 text-center transition hover:border-primary/50"
              onClick={() => fileInputRef.current?.click()}
            >
              <FileSpreadsheet className="mx-auto h-10 w-10 text-muted-foreground" />
              <p className="mt-3 font-medium">Haz clic para elegir tu archivo</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Formato soportado: exportación de inventario con columnas Tipo, Nombre, SKU,
                Categoría, Costo unitario, Precio de venta (opcional), Unidad, Cantidad y una
                columna por sucursal. Si un producto ya existe (mismo SKU), se le actualiza el
                costo, la unidad y la cantidad.
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handleFile(file);
                  event.target.value = "";
                }}
              />
            </div>
            {isParsing && <p className="text-sm text-muted-foreground">Leyendo archivo...</p>}
            {parseError && (
              <p className="flex items-center gap-2 text-sm text-destructive">
                <AlertTriangle className="h-4 w-4" /> {parseError}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {step === "review" && result && (
        <div className="space-y-4">
          <Card>
            <CardContent className="space-y-4 p-4">
              <p className="text-sm text-muted-foreground">
                Archivo: <span className="font-medium text-foreground">{fileName}</span> ·{" "}
                {result.products.length} productos detectados
              </p>

              {result.locationColumns.length > 0 && (
                <div className="space-y-2">
                  <Label>¿A qué sucursal va el stock de cada columna del archivo?</Label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {result.locationColumns.map((col) => (
                      <div key={col} className="flex items-center gap-2">
                        <span className="w-40 shrink-0 truncate text-sm text-muted-foreground">
                          {col}
                        </span>
                        <Select
                          value={locationMap[col] ?? SKIP}
                          onValueChange={(value) =>
                            setLocationMap((current) => ({ ...current, [col]: value }))
                          }
                        >
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value={SKIP}>Ignorar esta columna</SelectItem>
                            {activeLocations.map((loc) => (
                              <SelectItem key={loc.id} value={loc.id}>
                                {loc.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="max-w-xs space-y-1">
                <Label>Margen de ganancia sobre el costo (%)</Label>
                <Input
                  type="number"
                  min="0"
                  step="1"
                  value={marginPercent}
                  onChange={(event) => setMarginPercent(event.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Solo se usa para los productos que no traigan su propio precio de venta en el
                  archivo: Precio = costo + este % (puedes editar cada producto después).
                </p>
              </div>

              <div className="flex flex-wrap gap-2 text-sm">
                <Badge variant="success">{toCreateCount} se crearán</Badge>
                {toUpdateCount > 0 && (
                  <Badge variant="warm">
                    {toUpdateCount} ya existen (mismo SKU) — se actualizará costo, unidad y cantidad
                  </Badge>
                )}
              </div>

              <div className="max-h-96 overflow-auto rounded-xl border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Producto</TableHead>
                      <TableHead>SKU</TableHead>
                      <TableHead>Categoría</TableHead>
                      <TableHead className="text-right">Costo</TableHead>
                      <TableHead className="text-right">Precio</TableHead>
                      <TableHead className="text-right">Stock</TableHead>
                      <TableHead>Variantes</TableHead>
                      <TableHead>Estado</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {withComputed.map((entry, index) => (
                      <TableRow key={index}>
                        <TableCell className="font-medium">{entry.product.name}</TableCell>
                        <TableCell className="text-muted-foreground">
                          {entry.product.barcode || "—"}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {entry.product.category || "—"}
                        </TableCell>
                        <TableCell className="text-right">{formatMoney(entry.product.cost)}</TableCell>
                        <TableCell className="text-right">{formatMoney(entry.price)}</TableCell>
                        <TableCell className="text-right">{entry.stock}</TableCell>
                        <TableCell className="text-muted-foreground">
                          {entry.product.variants.length > 0
                            ? `${entry.product.variants.length} variantes`
                            : "—"}
                        </TableCell>
                        <TableCell>
                          {entry.exists ? (
                            <Badge variant="warm">Ya existe</Badge>
                          ) : (
                            <Badge variant="success">Nuevo</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setStep("upload")}>
                  Elegir otro archivo
                </Button>
                <Button variant="brand" disabled={withComputed.length === 0} onClick={handleImport}>
                  Importar {withComputed.length} producto{withComputed.length === 1 ? "" : "s"}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {step === "importing" && (
        <Card>
          <CardContent className="space-y-3 p-8 text-center">
            <p className="font-medium">
              Importando {progress.done} / {progress.total}...
            </p>
            <div className="mx-auto h-2 w-full max-w-md overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-brand-gradient transition-all"
                style={{
                  width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%`,
                }}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {step === "done" && (
        <Card>
          <CardContent className="space-y-4 p-8 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-green-600" />
            <p className="text-lg font-semibold">¡Importación completada!</p>
            <p className="text-sm text-muted-foreground">
              {summary.created} producto{summary.created === 1 ? "" : "s"} nuevo
              {summary.created === 1 ? "" : "s"} creado{summary.created === 1 ? "" : "s"}
              {summary.updated > 0
                ? `, ${summary.updated} actualizado${summary.updated === 1 ? "" : "s"} (costo, unidad y cantidad).`
                : "."}
            </p>
            <div className="flex justify-center gap-2">
              <Button variant="outline" onClick={() => navigate({ to: "/productos" })}>
                Ver productos
              </Button>
              <Button
                variant="brand"
                onClick={() => {
                  setStep("upload");
                  setResult(null);
                  setFileName("");
                }}
              >
                Importar otro archivo
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </AppShell>
  );
}
