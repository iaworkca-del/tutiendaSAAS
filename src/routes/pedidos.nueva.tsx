import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ClipboardList, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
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
import { ProductCatalog } from "@/components/pos/ProductCatalog";
import { VariantSelectorDialog } from "@/components/pos/VariantSelectorDialog";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { useCompanyCatalog } from "@/hooks/useCompanyCatalog";
import { useCurrentLocation } from "@/hooks/useCurrentLocation";
import { useDemoSession } from "@/hooks/useDemoSession";
import { ALL_LOCATIONS } from "@/lib/currentLocation";
import { blockDemoAction } from "@/lib/demoMode";
import { getProductImage, getProductVisual } from "@/lib/productVisuals";
import { resolveUnitPrice, isWholesaleActive } from "@/lib/pricing";
import { createOrder, fetchProductVariants, getErrorMessage } from "@/services/appData";
import type { Product, ProductVariant } from "@/types";

export const Route = createFileRoute("/pedidos/nueva")({ component: NuevoPedido });

const NO_CUSTOMER = "__none__";
// Stock "infinito" para el selector de variantes: los pedidos son un encargo a
// futuro y no dependen del stock actual del local (se valida al completarlos).
const UNLIMITED_STOCK = 999999;

interface Row {
  productId: string;
  productName: string;
  variantId: string | null;
  variantLabel: string | null;
  image: string | null;
  qty: number;
  price: number;
  isWholesalePrice?: boolean;
  priceManuallyEdited?: boolean;
}

function NuevoPedido() {
  const navigate = useNavigate();
  const { formatMoney } = useBusinessSettings();
  const { products, customers, isLoading } = useCompanyCatalog();
  const { isDemo, session } = useDemoSession();
  const [customerId, setCustomerId] = useState<string>(NO_CUSTOMER);
  const [customerName, setCustomerName] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [notes, setNotes] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const { currentLocationId } = useCurrentLocation();

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [pendingProduct, setPendingProduct] = useState<Product | null>(null);
  const [pendingVariants, setPendingVariants] = useState<ProductVariant[]>([]);
  const [variantLoading, setVariantLoading] = useState(false);

  const filteredProducts = useMemo(
    () =>
      products.filter(
        (product) =>
          (category === "all" || product.category === category) &&
          (product.name.toLowerCase().includes(query.toLowerCase()) ||
            product.barcode.includes(query)),
      ),
    [products, query, category],
  );

  const categories = useMemo(
    () => Array.from(new Set(products.map((product) => product.category))).sort(),
    [products],
  );

  const unlimitedStockByVariant = useMemo(() => {
    const map = new Map<string, number>();
    pendingVariants.forEach((variant) => map.set(variant.id, UNLIMITED_STOCK));
    return map;
  }, [pendingVariants]);

  const total = rows.reduce((sum, row) => sum + row.qty * row.price, 0);

  const addRow = (product: Product, variant?: ProductVariant) => {
    const variantOverride = variant?.priceOverride ?? null;
    const price = resolveUnitPrice(product, 1, variantOverride);
    setRows((current) => {
      const existing = current.findIndex(
        (row) => row.productId === product.id && row.variantId === (variant?.id ?? null),
      );
      if (existing >= 0) {
        return current.map((row, i) => {
          if (i !== existing) return row;
          const newQty = row.qty + 1;
          if (row.priceManuallyEdited || row.variantId) {
            return { ...row, qty: newQty }; // no tocar precio manual ni de variante
          }
          return {
            ...row,
            qty: newQty,
            price: resolveUnitPrice(product, newQty, variantOverride),
            isWholesalePrice: isWholesaleActive(product, newQty, variantOverride),
          };
        });
      }
      return [
        ...current,
        {
          productId: product.id,
          productName: product.name,
          variantId: variant?.id ?? null,
          variantLabel: variant?.label ?? null,
          image: getProductImage(product),
          qty: 1,
          price,
          isWholesalePrice: isWholesaleActive(product, 1, variantOverride),
          priceManuallyEdited: false,
        },
      ];
    });
    toast.success(`${product.name}${variant ? ` (${variant.label})` : ""} agregado al pedido`, {
      duration: 1500,
    });
  };

  const handleAddProduct = (product: Product) => {
    if (product.hasVariants) {
      setPendingProduct(product);
      setPendingVariants([]);
      setVariantLoading(true);
      void fetchProductVariants(product.id)
        .then(setPendingVariants)
        .catch(() => toast.error("No se pudieron cargar las variantes."))
        .finally(() => setVariantLoading(false));
      return;
    }
    addRow(product);
  };

  const handleSelectVariant = (variant: ProductVariant) => {
    if (!pendingProduct) return;
    addRow(pendingProduct, variant);
    setPendingProduct(null);
  };

  const updateRow = (idx: number, patch: Partial<Row>) => {
    setRows((current) => current.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  };

  const handleSave = async () => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!session) return;
    const items = rows.map((row) => ({
      productId: row.productId,
      variantId: row.variantId,
      qty: Math.trunc(Number(row.qty)),
      unitPrice: Number(row.price),
    }));
    if (
      items.length === 0 ||
      items.some(
        (it) =>
          !it.productId ||
          !Number.isFinite(it.qty) ||
          it.qty < 1 ||
          !Number.isFinite(it.unitPrice) ||
          it.unitPrice < 0,
      )
    ) {
      toast.error("Revisa las líneas: la cantidad debe ser entero ≥ 1 y el precio un número ≥ 0.");
      return;
    }
    setIsSaving(true);
    try {
      await createOrder(session, {
        customerId: customerId === NO_CUSTOMER ? null : customerId,
        customerName: customerId === NO_CUSTOMER ? customerName : undefined,
        notes,
        expectedDate: expectedDate || undefined,
        locationId: currentLocationId === ALL_LOCATIONS ? null : currentLocationId,
        items,
      });
      toast.success("Pedido registrado.");
      navigate({ to: "/pedidos" });
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo registrar el pedido."));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AppShell>
      <PageHeader
        eyebrow="Operaciones"
        icon={ClipboardList}
        title="Nuevo Pedido"
        description="Registra el encargo de un cliente. No descuenta stock hasta completarlo."
      />
      <Card>
        <CardContent className="space-y-4 p-4">
          {!isLoading && products.length === 0 ? (
            <div className="space-y-3">
              <EmptyState
                emoji="📝"
                title="Aún no tienes productos"
                description="Crea tu primer producto en la sección Productos para poder registrar un pedido."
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
                  <Select value={customerId} onValueChange={setCustomerId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Cliente" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_CUSTOMER}>Sin cliente registrado</SelectItem>
                      {customers.map((customer) => (
                        <SelectItem key={customer.id} value={customer.id}>
                          {customer.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {customerId === NO_CUSTOMER && (
                    <Input
                      className="mt-1"
                      placeholder="Nombre del cliente (opcional)"
                      value={customerName}
                      onChange={(event) => setCustomerName(event.target.value)}
                    />
                  )}
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Fecha de entrega esperada</Label>
                  <Input
                    type="date"
                    value={expectedDate}
                    onChange={(event) => setExpectedDate(event.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Notas (opcional)</Label>
                  <Textarea
                    className="min-h-10"
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    placeholder="Ej. color y talla exactos, adelanto pagado, etc."
                  />
                </div>
              </div>

              <ProductCatalog
                products={filteredProducts}
                categories={categories}
                query={query}
                category={category}
                isLoading={isLoading}
                onQueryChange={setQuery}
                onCategoryChange={setCategory}
                onAddProduct={handleAddProduct}
              />

              {rows.length > 0 && (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Producto</TableHead>
                        <TableHead className="w-24">Cantidad</TableHead>
                        <TableHead className="w-28">Precio</TableHead>
                        <TableHead className="w-28 text-right">Subtotal</TableHead>
                        <TableHead></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.map((row, idx) => {
                        const product = products.find((p) => p.id === row.productId);
                        const visual = product
                          ? getProductVisual(product)
                          : { emoji: "📦", gradient: "from-muted to-muted" };
                        return (
                          <TableRow key={`${row.productId}-${row.variantId ?? "base"}-${idx}`}>
                            <TableCell>
                              <span className="flex items-center gap-2.5">
                                <span
                                  className={`grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-gradient-to-br ${visual.gradient} text-lg`}
                                >
                                  {row.image ? (
                                    <img
                                      src={row.image}
                                      alt={row.productName}
                                      loading="lazy"
                                      className="h-full w-full object-cover"
                                    />
                                  ) : (
                                    visual.emoji
                                  )}
                                </span>
                                <span>
                                  <span className="block font-medium">{row.productName}</span>
                                  {row.variantLabel && (
                                    <span className="block text-xs text-muted-foreground">
                                      {row.variantLabel}
                                    </span>
                                  )}
                                </span>
                              </span>
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                min={1}
                                step="1"
                                value={row.qty}
                                onChange={(e) => {
                                  const n = Math.trunc(Number(e.target.value));
                                  const qty = Number.isFinite(n) ? Math.max(0, n) : 0;
                                  if (row.priceManuallyEdited || row.variantId || !product) {
                                    updateRow(idx, { qty });
                                    return;
                                  }
                                  updateRow(idx, {
                                    qty,
                                    price: resolveUnitPrice(product, qty),
                                    isWholesalePrice: isWholesaleActive(product, qty),
                                  });
                                }}
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                step="0.1"
                                min={0}
                                value={row.price}
                                onChange={(e) => {
                                  const n = Number(e.target.value);
                                  updateRow(idx, {
                                    price: Number.isFinite(n) ? Math.max(0, n) : 0,
                                    priceManuallyEdited: true,
                                    isWholesalePrice: false,
                                  });
                                }}
                              />
                            </TableCell>
                            <TableCell className="text-right font-medium">
                              {formatMoney(row.qty * row.price)}
                              {row.isWholesalePrice && (
                                <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  Mayor
                                </span>
                              )}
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
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}

              <div className="flex items-center justify-between border-t pt-3">
                <div>
                  <p className="text-xs text-muted-foreground">Total del pedido</p>
                  <span className="text-gradient text-2xl font-black tabular-nums">
                    {formatMoney(total)}
                  </span>
                </div>
                <Button
                  variant="brand"
                  disabled={isSaving || rows.length === 0}
                  onClick={handleSave}
                >
                  {isSaving ? "Guardando..." : "Guardar pedido"}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
      <VariantSelectorDialog
        product={pendingProduct}
        variants={pendingVariants}
        loading={variantLoading}
        variantStock={unlimitedStockByVariant}
        onSelect={handleSelectVariant}
        onClose={() => setPendingProduct(null)}
      />
    </AppShell>
  );
}
