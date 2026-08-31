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
  syncProductVariants,
  getErrorMessage,
  type ProductLocationStock,
} from "@/services/appData";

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
  const [summary, setSummary] = useState({ created: 0, skipped: 0 });

  const existingBarcodes = useMemo(
    () =>
      new Set(
        products
          .map((p) => p.barcode?.trim().toLowerCase())
          .filter((b): b is string => Boolean(b)),
      ),
    [products],
  );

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
      (result?.products ?? []).map((p) => ({
        product: p,
        price: round2(p.cost * (1 + margin / 100)),
        stock: Object.entries(p.locationStock).reduce((sum, [col, qty]) => {
          const target = locationMap[col];
          return target && target !== SKIP ? sum + qty : sum;
        }, 0),
        exists: p.barcode ? existingBarcodes.has(p.barcode.trim().toLowerCase()) : false,
      })),
    [result, margin, locationMap, existingBarcodes],
  );

  const toImportCount = withComputed.filter((p) => !p.exists).length;
  const skipCount = withComputed.length - toImportCount;

  const handleImport = async () => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!session || !result) return;
    const toImport = withComputed.filter((p) => !p.exists);
    setStep("importing");
    setProgress({ done: 0, total: toImport.length });

    const categoryCache = new Map<string, string>(
      categories.map((c) => [c.name.trim().toLowerCase(), c.id]),
    );
    let created = 0;

    for (const entry of toImport) {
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

        if (p.variants.length === 0) {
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
        }
        created += 1;
      } catch (error) {
        toast.error(`"${p.name}": ${getErrorMessage(error, "no se pudo importar.")}`);
      }
      setProgress((prev) => ({ ...prev, done: prev.done + 1 }));
    }

    setSummary({ created, skipped: skipCount });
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
                Categoría, Costo unitario, Unidad, Cantidad y una columna por sucursal.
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
                  El archivo no trae precio de venta, solo costo. Precio = costo + este % (puedes
                  editar cada producto después).
                </p>
              </div>

              <div className="flex flex-wrap gap-2 text-sm">
                <Badge variant="success">{toImportCount} se crearán</Badge>
                {skipCount > 0 && (
                  <Badge variant="warm">{skipCount} ya existen (mismo SKU) — se omitirán</Badge>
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
                <Button variant="brand" disabled={toImportCount === 0} onClick={handleImport}>
                  Importar {toImportCount} producto{toImportCount === 1 ? "" : "s"}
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
              {summary.created} producto{summary.created === 1 ? "" : "s"} creado
              {summary.created === 1 ? "" : "s"}
              {summary.skipped > 0
                ? `, ${summary.skipped} omitido${summary.skipped === 1 ? "" : "s"} por SKU repetido.`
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
