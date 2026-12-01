import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
  FileSpreadsheet,
  Image as ImageIcon,
  Info,
  Plus,
  Receipt,
  Sparkles,
  Trash2,
  Truck,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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
import { useExchangeRate } from "@/hooks/useExchangeRate";
import { ALL_LOCATIONS } from "@/lib/currentLocation";
import { blockDemoAction } from "@/lib/demoMode";
import { variantLabel } from "@/components/productos/VariantEditor";
import { parsePlanillaRows } from "@/lib/inventoryImport";
import {
  createBankMovement,
  createPurchase,
  fetchBankAccounts,
  fetchProductVariants,
  getErrorMessage,
  scanInvoice,
  type BankAccount,
  type ScannedInvoiceItem,
} from "@/services/appData";
import type { ProductVariant } from "@/types";

export const Route = createFileRoute("/compras/nueva")({ component: NuevaCompra });

const NO_SUPPLIER = "__none__";
const NO_ACCOUNT = "__none__";
const MAX_FILE_BYTES = 100 * 1024 * 1024;

// Una foto de cámara real puede pesar varios MB (varios miles de píxeles de
// lado) — eso hace que Compras IA tarde mucho y a veces falle por un corte de
// red a mitad de la subida. Se reduce a un tamaño ya de sobra legible para la
// IA antes de mandarla, para que sea rápido y confiable. Los PDF se mandan
// tal cual (Gemini los lee directo, no se pueden "redimensionar" igual).
async function resizeImageToBase64(
  file: File,
  maxDimension = 1600,
  quality = 0.82,
): Promise<{ base64: string; mimeType: string }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("No se pudo procesar la imagen."));
    img.src = dataUrl;
  });
  const scale = Math.min(1, maxDimension / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo procesar la imagen.");
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const outDataUrl = canvas.toDataURL("image/jpeg", quality);
  return { base64: outDataUrl.split(",")[1] ?? "", mimeType: "image/jpeg" };
}

type DocType = "factura" | "nota" | "planilla";

const DOC_TYPE_OPTIONS: {
  id: DocType;
  title: string;
  description: string;
  formats: string;
  icon: typeof Receipt;
  accept: string;
}[] = [
  {
    id: "factura",
    title: "Factura de proveedor",
    description:
      "Documento fiscal con RIF, número de control y la lista de ítems con cantidad y precio.",
    formats: "FOTO · PDF",
    icon: Receipt,
    accept: "image/*,.pdf",
  },
  {
    id: "nota",
    title: "Nota de entrega o recibo",
    description: "Sin datos fiscales completos. Solo se leen los ítems y sus cantidades.",
    formats: "FOTO · PDF",
    icon: ImageIcon,
    accept: "image/*,.pdf",
  },
  {
    id: "planilla",
    title: "Planilla de productos",
    description: "Listado en Excel con una fila por producto: nombre, cantidad y costo.",
    formats: "XLSX · XLS",
    icon: FileSpreadsheet,
    accept: ".xlsx,.xls",
  },
];

interface Row {
  productId: string;
  variantId: string | null;
  qty: number;
  cost: number;
}

function NuevaCompra() {
  const navigate = useNavigate();
  const { formatMoney, settings } = useBusinessSettings();
  const { products, suppliers, isLoading } = useCompanyCatalog();
  const { isDemo, session } = useDemoSession();
  const exchangeRate = useExchangeRate();
  const [supplierId, setSupplierId] = useState<string>(NO_SUPPLIER);
  const [document, setDocument] = useState("");
  const [date, setDate] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const { currentLocationId } = useCurrentLocation();
  const [variantsByProduct, setVariantsByProduct] = useState<Record<string, ProductVariant[]>>({});
  const selectedSupplier = suppliers.find((s) => s.id === supplierId) ?? null;
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [bankAccountId, setBankAccountId] = useState(NO_ACCOUNT);
  const [isScanning, setIsScanning] = useState(false);
  const [aiUnmatched, setAiUnmatched] = useState<ScannedInvoiceItem[]>([]);
  const [aiSupplierHint, setAiSupplierHint] = useState<string | null>(null);
  const [docType, setDocType] = useState<DocType | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Seed a first line once the catalog is available.
  useEffect(() => {
    if (!isLoading && products.length && rows.length === 0) {
      setRows([{ productId: products[0].id, variantId: null, qty: 1, cost: products[0].cost }]);
    }
  }, [isLoading, products, rows.length]);

  useEffect(() => {
    if (!session?.companyId) return;
    void fetchBankAccounts(session.companyId).then((accounts) =>
      setBankAccounts(accounts.filter((account) => account.isActive)),
    );
  }, [session?.companyId]);

  // Carga las variantes de los productos (con variantes) presentes en las líneas.
  useEffect(() => {
    rows.forEach((row) => {
      const product = products.find((p) => p.id === row.productId);
      if (product?.hasVariants && !variantsByProduct[product.id]) {
        void fetchProductVariants(product.id)
          .then((vs) => setVariantsByProduct((prev) => ({ ...prev, [product.id]: vs })))
          .catch(() => undefined);
      }
    });
  }, [rows, products, variantsByProduct]);

  const total = rows.reduce((sum, row) => sum + row.qty * row.cost, 0);

  const normalize = (s: string) =>
    s.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

  // Común a los 3 flujos: intenta emparejar cada ítem leído con un producto ya
  // existente (por nombre); lo que no se reconoce se muestra aparte para que el
  // usuario lo cree o lo elija manualmente, en vez de adivinar mal el producto.
  const applyDetectedItems = (items: { nombre: string; cantidad: number; costo: number }[]) => {
    const matchedRows: Row[] = [];
    const unmatched: ScannedInvoiceItem[] = [];
    items.forEach((item) => {
      const product = products.find(
        (p) =>
          !p.hasVariants &&
          (normalize(p.name) === normalize(item.nombre) ||
            normalize(p.name).includes(normalize(item.nombre)) ||
            normalize(item.nombre).includes(normalize(p.name))),
      );
      if (product) {
        matchedRows.push({
          productId: product.id,
          variantId: null,
          qty: Math.max(1, Math.round(item.cantidad) || 1),
          cost: item.costo || product.cost,
        });
      } else {
        unmatched.push({ nombre: item.nombre, cantidad: item.cantidad, costoUnitario: item.costo });
      }
    });
    if (matchedRows.length) setRows(matchedRows);
    setAiUnmatched(unmatched);
    if (!matchedRows.length && !unmatched.length) {
      toast.error("No se detectaron productos en el archivo.");
    } else {
      toast.success(
        `${matchedRows.length} producto${matchedRows.length === 1 ? "" : "s"} agregado${
          matchedRows.length === 1 ? "" : "s"
        }.`,
      );
    }
  };

  const handleScanFile = async (file: File) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      toast.error("El archivo supera el máximo de 100 MB.");
      return;
    }
    setIsScanning(true);
    setAiUnmatched([]);
    setAiSupplierHint(null);
    try {
      if (docType === "planilla") {
        const XLSX = await import("xlsx");
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, { type: "array" });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const sheetRows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "" });
        const parsed = parsePlanillaRows(sheetRows);
        if (!parsed.ok) {
          toast.error(parsed.error ?? "No se pudo leer la planilla.");
          return;
        }
        applyDetectedItems(
          parsed.items.map((it) => ({ nombre: it.nombre, cantidad: it.cantidad, costo: it.costo })),
        );
        return;
      }

      const isPdf =
        file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      let base64: string;
      let mimeType: string;
      if (isPdf) {
        base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const result = String(reader.result ?? "");
            resolve(result.split(",")[1] ?? "");
          };
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
        mimeType = "application/pdf";
      } else {
        // Fotos de cámara reales pesan varios MB — comprimir antes de mandar
        // evita que Compras IA tarde de más y falle por un corte de red.
        ({ base64, mimeType } = await resizeImageToBase64(file));
      }

      // Un intento extra si falla por un corte de red pasajero (no por un
      // error real de la IA/documento) — ver el flag `transient` en scanInvoice.
      let scanned;
      try {
        scanned = await scanInvoice(base64, mimeType, docType === "nota" ? "nota" : "factura");
      } catch (firstError) {
        if (!(firstError as { transient?: boolean })?.transient) throw firstError;
        scanned = await scanInvoice(base64, mimeType, docType === "nota" ? "nota" : "factura");
      }

      if (scanned.numeroDocumento) setDocument(scanned.numeroDocumento);
      if (scanned.fecha && /^\d{4}-\d{2}-\d{2}$/.test(scanned.fecha)) setDate(scanned.fecha);

      if (scanned.proveedor) {
        const match = suppliers.find((s) => normalize(s.name) === normalize(scanned.proveedor!));
        if (match) setSupplierId(match.id);
        else setAiSupplierHint(scanned.proveedor);
      }

      applyDetectedItems(
        scanned.items.map((it) => ({
          nombre: it.nombre,
          cantidad: it.cantidad,
          costo: it.costoUnitario,
        })),
      );
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo leer el archivo."));
    } finally {
      setIsScanning(false);
    }
  };

  const addRow = () => {
    if (!products.length) return;
    setRows((current) => [
      ...current,
      { productId: products[0].id, variantId: null, qty: 1, cost: products[0].cost },
    ]);
  };

  const handleSave = async () => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!session) return;
    if (supplierId === NO_SUPPLIER) {
      toast.error("Selecciona un proveedor.");
      return;
    }
    const missingVariant = rows.some((row) => {
      const product = products.find((p) => p.id === row.productId);
      return product?.hasVariants && !row.variantId;
    });
    if (missingVariant) {
      toast.error("Elige la variante (talla/color) en los productos que la usan.");
      return;
    }
    const items = rows.map((row) => ({
      productId: row.productId,
      variantId: row.variantId,
      qty: Math.trunc(Number(row.qty)),
      unitCost: Number(row.cost),
    }));
    if (
      items.length === 0 ||
      items.some(
        (it) =>
          !it.productId ||
          !Number.isFinite(it.qty) ||
          it.qty < 1 ||
          !Number.isFinite(it.unitCost) ||
          it.unitCost < 0,
      )
    ) {
      toast.error("Revisa las líneas: la cantidad debe ser entero ≥ 1 y el costo un número ≥ 0.");
      return;
    }
    setIsSaving(true);
    try {
      const purchaseId = await createPurchase(session, {
        supplierId,
        documentNumber: document,
        date: date ? new Date(date).toISOString() : undefined,
        locationId: currentLocationId === ALL_LOCATIONS ? null : currentLocationId,
        items,
      });
      if (bankAccountId !== NO_ACCOUNT && purchaseId) {
        try {
          await createBankMovement(session, {
            accountId: bankAccountId,
            direction: "out",
            amount: total,
            concept: `Compra ${document || purchaseId}`,
            purchaseId,
            exchangeRate: settings.countryCode === "VE" ? exchangeRate.rate : null,
            exchangeRateCurrency: settings.countryCode === "VE" ? exchangeRate.currencyLabel : null,
          });
        } catch (bankError) {
          toast.error(
            getErrorMessage(bankError, "La compra se registró, pero no se pudo debitar de la cuenta."),
          );
        }
      }
      toast.success("Compra registrada y stock actualizado.");
      navigate({ to: "/compras" });
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo registrar la compra."));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AppShell>
      <PageHeader
        eyebrow="Abastecimiento"
        icon={Truck}
        title="Nueva Compra"
        description="Registra una compra a proveedor. Suma el stock automáticamente."
      />

      <Card className="mb-4 border-primary/30 bg-primary/[0.03]">
        <CardContent className="space-y-5 p-5">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-primary/10 text-primary">
              <Sparkles className="h-4 w-4" />
            </span>
            <p className="font-semibold">Compras IA</p>
            <Badge variant="soft">Beta</Badge>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">
              1 · Elige el tipo de documento{" "}
              <span className="text-xs font-bold uppercase tracking-wide text-destructive">
                Obligatorio
              </span>
            </p>
            <div className="grid gap-3 sm:grid-cols-3">
              {DOC_TYPE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = docType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setDocType(opt.id);
                      setAiUnmatched([]);
                      setAiSupplierHint(null);
                    }}
                    className={cn(
                      "flex flex-col items-start gap-1.5 rounded-xl border p-3.5 text-left transition",
                      active
                        ? "border-primary bg-primary/5 ring-2 ring-primary/30"
                        : "border-border hover:border-primary/40",
                    )}
                  >
                    <Icon className="h-5 w-5 text-primary" />
                    <p className="text-sm font-semibold">{opt.title}</p>
                    <p className="text-xs text-muted-foreground">{opt.description}</p>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-primary">
                      {opt.formats}
                    </p>
                  </button>
                );
              })}
            </div>
            <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Elegir el tipo correcto mejora la
              lectura de los ítems: la IA sabe dónde buscar cantidades, costos e impuestos.
            </p>
          </div>

          {docType && (
            <div className="space-y-2">
              <p className="text-sm font-medium">2 · Sube tu archivo</p>
              <div
                onClick={() => !isScanning && fileInputRef.current?.click()}
                onDragOver={(event) => {
                  event.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setIsDragOver(false);
                  const file = event.dataTransfer.files?.[0];
                  if (file) void handleScanFile(file);
                }}
                className={cn(
                  "cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition",
                  isDragOver ? "border-primary bg-primary/5" : "border-border hover:border-primary/40",
                  isScanning && "pointer-events-none opacity-60",
                )}
              >
                <Upload className="mx-auto h-8 w-8 text-muted-foreground" />
                <p className="mt-2 text-sm font-medium">
                  {isScanning ? "Leyendo archivo..." : "Haz clic para subir o arrastra y suelta"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {docType === "planilla" ? "XLSX · XLS" : "JPG · PNG · PDF"} · máx. 100 MB
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={DOC_TYPE_OPTIONS.find((o) => o.id === docType)?.accept}
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void handleScanFile(file);
                    event.target.value = "";
                  }}
                />
              </div>
            </div>
          )}

          {aiSupplierHint && (
            <p className="rounded-lg bg-warm/10 p-3 text-xs text-foreground">
              Proveedor detectado: <span className="font-semibold">{aiSupplierHint}</span> — no
              está en tu lista de proveedores. Créalo o elige uno manualmente arriba.
            </p>
          )}

          {aiUnmatched.length > 0 && (
            <div className="space-y-1 rounded-lg bg-muted/50 p-3">
              <p className="text-xs font-semibold text-foreground">
                {aiUnmatched.length} ítem{aiUnmatched.length === 1 ? "" : "s"} del documento no
                coincide{aiUnmatched.length === 1 ? "" : "n"} con productos existentes — créalos o
                agrégalos manualmente:
              </p>
              <ul className="space-y-0.5 text-xs text-muted-foreground">
                {aiUnmatched.map((item, index) => (
                  <li key={index}>
                    {item.nombre} — cant. {item.cantidad || "?"}, costo{" "}
                    {item.costoUnitario ? formatMoney(item.costoUnitario) : "?"}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 p-4">
          {!isLoading && products.length === 0 ? (
            <div className="space-y-3">
              <EmptyState
                emoji="📦"
                title="Aún no tienes productos"
                description="Crea tu primer producto en la sección Productos para poder registrar una compra."
              />
              <div className="flex justify-center">
                <Button variant="brand" onClick={() => navigate({ to: "/productos" })}>
                  <Plus className="mr-1 h-4 w-4" /> Nuevo producto
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="space-y-1">
                  <Select value={supplierId} onValueChange={setSupplierId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Proveedor" />
                    </SelectTrigger>
                    <SelectContent>
                      {suppliers.map((supplier) => (
                        <SelectItem key={supplier.id} value={supplier.id}>
                          {supplier.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {selectedSupplier && (
                    <p className="text-xs text-muted-foreground">
                      Documento: {selectedSupplier.ruc || "—"} · Tel:{" "}
                      {selectedSupplier.phone || "—"}
                    </p>
                  )}
                </div>
                <Input
                  placeholder="N° de factura (F001-001)"
                  value={document}
                  onChange={(event) => setDocument(event.target.value)}
                />
                <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
              </div>
              {bankAccounts.length > 0 && (
                <div className="max-w-xs space-y-1">
                  <label className="text-xs text-muted-foreground">
                    Cuenta bancaria (opcional) — de dónde se paga
                  </label>
                  <Select value={bankAccountId} onValueChange={setBankAccountId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_ACCOUNT}>Sin cuenta / no debitar</SelectItem>
                      {bankAccounts.map((account) => (
                        <SelectItem key={account.id} value={account.id}>
                          {account.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Producto</TableHead>
                      <TableHead className="w-24">Cantidad</TableHead>
                      <TableHead className="w-28">Costo</TableHead>
                      <TableHead className="w-28 text-right">Subtotal</TableHead>
                      <TableHead></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((row, idx) => (
                      <TableRow key={idx}>
                        <TableCell>
                          <Select
                            value={row.productId}
                            onValueChange={(v) => {
                              const product = products.find((x) => x.id === v);
                              setRows((rs) =>
                                rs.map((x, i) =>
                                  i === idx
                                    ? {
                                        ...x,
                                        productId: v,
                                        variantId: null,
                                        cost: product?.cost ?? x.cost,
                                      }
                                    : x,
                                ),
                              );
                            }}
                          >
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {products.map((product) => (
                                <SelectItem key={product.id} value={product.id}>
                                  {product.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {(() => {
                            const product = products.find((p) => p.id === row.productId);
                            if (!product?.hasVariants) return null;
                            const vs = variantsByProduct[product.id] ?? [];
                            return (
                              <Select
                                value={row.variantId ?? ""}
                                onValueChange={(vid) =>
                                  setRows((rs) =>
                                    rs.map((x, i) => (i === idx ? { ...x, variantId: vid } : x)),
                                  )
                                }
                              >
                                <SelectTrigger className="mt-1">
                                  <SelectValue placeholder="Elige variante" />
                                </SelectTrigger>
                                <SelectContent>
                                  {vs.map((variant) => (
                                    <SelectItem key={variant.id} value={variant.id}>
                                      {variantLabel(variant.attributes)}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            );
                          })()}
                        </TableCell>
                        <TableCell>
                          <Input
                            type="number"
                            min={1}
                            step="1"
                            value={row.qty}
                            onChange={(e) => {
                              const n = Math.trunc(Number(e.target.value));
                              setRows((rs) =>
                                rs.map((x, i) =>
                                  i === idx
                                    ? { ...x, qty: Number.isFinite(n) ? Math.max(0, n) : 0 }
                                    : x,
                                ),
                              );
                            }}
                          />
                        </TableCell>
                        <TableCell>
                          <Input
                            type="number"
                            step="0.1"
                            min={0}
                            value={row.cost}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              setRows((rs) =>
                                rs.map((x, i) =>
                                  i === idx
                                    ? { ...x, cost: Number.isFinite(n) ? Math.max(0, n) : 0 }
                                    : x,
                                ),
                              );
                            }}
                          />
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          {formatMoney(row.qty * row.cost)}
                        </TableCell>
                        <TableCell>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => setRows((rs) => rs.filter((_, i) => i !== idx))}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={addRow}>
                  <Plus className="mr-1 h-4 w-4" /> Agregar producto
                </Button>
                <Button variant="outline" onClick={() => navigate({ to: "/productos" })}>
                  <Plus className="mr-1 h-4 w-4" /> Nuevo producto
                </Button>
              </div>

              <div className="flex items-center justify-between border-t pt-3">
                <div>
                  <p className="text-xs text-muted-foreground">Total de la compra</p>
                  <span className="text-gradient text-2xl font-black tabular-nums">
                    {formatMoney(total)}
                  </span>
                </div>
                <Button
                  variant="brand"
                  disabled={isSaving || rows.length === 0 || supplierId === NO_SUPPLIER}
                  onClick={handleSave}
                >
                  {isSaving ? "Guardando..." : "Guardar compra"}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </AppShell>
  );
}
