import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Boxes } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { useCompanyCatalog } from "@/hooks/useCompanyCatalog";
import { useCurrentLocation } from "@/hooks/useCurrentLocation";
import { useDemoSession } from "@/hooks/useDemoSession";
import { blockDemoAction } from "@/lib/demoMode";
import {
  createStockAdjustment,
  fetchStockMovements,
  getErrorMessage,
  STOCK_ADJUSTMENT_REASON_LABELS,
  type StockAdjustmentReason,
  type StockMovementRow,
} from "@/services/appData";

export const Route = createFileRoute("/inventario/kardex")({ component: Kardex });

const tipoLabel: Record<string, string> = {
  in: "Entrada",
  purchase: "Compra",
  out: "Salida",
  sale: "Venta",
  adjustment: "Ajuste",
  transfer_in: "Transferencia (entra)",
  transfer_out: "Transferencia (sale)",
  return: "Devolución",
  void: "Anulación de venta",
};

const tipoVariant: Record<string, "success" | "warm" | "soft"> = {
  in: "success",
  purchase: "success",
  transfer_in: "success",
  return: "success",
  void: "success",
  out: "warm",
  sale: "warm",
  transfer_out: "warm",
  adjustment: "soft",
};

const labelFor = (type: string) => tipoLabel[type] ?? type;

function Kardex() {
  const { products, session } = useCompanyCatalog();
  const { isDemo } = useDemoSession();
  const { currentLocationId, currentLocation, isAllLocations } = useCurrentLocation();
  const companyId = session?.companyId;

  const [movs, setMovs] = useState<StockMovementRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [tipo, setTipo] = useState("all");
  const [prod, setProd] = useState("all");

  // Ajuste manual
  const [adjOpen, setAdjOpen] = useState(false);
  const [aProduct, setAProduct] = useState("");
  const [aDirection, setADirection] = useState<"in" | "out">("in");
  const [aQty, setAQty] = useState("");
  const [aReason, setAReason] = useState<StockAdjustmentReason | "">("");
  const [aNotes, setANotes] = useState("");
  const [aSaving, setASaving] = useState(false);

  const reloadMovs = useCallback(async () => {
    if (!companyId) return;
    setIsLoading(true);
    try {
      setMovs(
        await fetchStockMovements(
          companyId,
          isAllLocations ? undefined : (currentLocationId ?? undefined),
        ),
      );
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudieron cargar los movimientos."));
    } finally {
      setIsLoading(false);
    }
  }, [companyId, isAllLocations, currentLocationId]);

  useEffect(() => {
    void reloadMovs();
  }, [reloadMovs]);

  // Tipos presentes (para el filtro) según lo que realmente haya en los datos.
  const types = useMemo(() => Array.from(new Set(movs.map((m) => m.movementType))), [movs]);

  const list = useMemo(
    () =>
      movs.filter(
        (m) =>
          (tipo === "all" || m.movementType === tipo) && (prod === "all" || m.productId === prod),
      ),
    [movs, tipo, prod],
  );

  const handleAdjust = async () => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!session) return;
    if (isAllLocations || !currentLocationId) {
      toast.error("Elige una sucursal específica (arriba) para registrar un ajuste.");
      return;
    }
    if (!aReason) {
      toast.error("Elige un motivo para el ajuste.");
      return;
    }
    const magnitude = Number(aQty.replace(",", "."));
    if (!Number.isFinite(magnitude) || magnitude <= 0) {
      toast.error("Ingresa una cantidad mayor a 0.");
      return;
    }
    setASaving(true);
    try {
      await createStockAdjustment(session, {
        productId: aProduct,
        locationId: currentLocationId,
        qty: aDirection === "out" ? -magnitude : magnitude,
        notes: aNotes,
        reason: aReason,
      });
      toast.success("Ajuste registrado.");
      setAdjOpen(false);
      setAProduct("");
      setADirection("in");
      setAQty("");
      setAReason("");
      setANotes("");
      await reloadMovs();
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo registrar el ajuste."));
    } finally {
      setASaving(false);
    }
  };

  return (
    <AppShell>
      <PageHeader
        title="Kardex"
        description="Movimientos de inventario por producto."
        eyebrow="Inventario"
        icon={Boxes}
        actions={
          <Button variant="outline" onClick={() => setAdjOpen(true)}>
            Ajuste manual
          </Button>
        }
      />

      <Dialog open={adjOpen} onOpenChange={setAdjOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ajuste de inventario</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Sucursal:{" "}
              <span className="font-medium text-foreground">
                {isAllLocations ? "Todas — elige una arriba" : (currentLocation?.name ?? "—")}
              </span>
            </p>
            <div className="space-y-1">
              <Label>Producto</Label>
              <Select value={aProduct} onValueChange={setAProduct}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecciona..." />
                </SelectTrigger>
                <SelectContent>
                  {products
                    .filter((p) => !p.hasVariants)
                    .map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Los productos con variantes (talla/color) se ajustan desde su edición, no aquí.
              </p>
            </div>
            <div className="space-y-1">
              <Label>Tipo de ajuste</Label>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant={aDirection === "in" ? "brand" : "outline"}
                  onClick={() => setADirection("in")}
                >
                  + Entrada (sumar)
                </Button>
                <Button
                  type="button"
                  variant={aDirection === "out" ? "brand" : "outline"}
                  onClick={() => setADirection("out")}
                >
                  − Salida (descontar)
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <Label>Cantidad</Label>
              <Input
                type="text"
                inputMode="decimal"
                value={aQty}
                onChange={(event) => setAQty(event.target.value.replace(/[^0-9.,]/g, ""))}
                placeholder="Ej. 2 o 2.700 (kg)"
              />
              <p className="text-xs text-muted-foreground">
                No hace falta escribir el signo — elige Entrada o Salida arriba.
              </p>
            </div>
            <div className="space-y-1">
              <Label>Motivo</Label>
              <Select
                value={aReason}
                onValueChange={(value) => setAReason(value as StockAdjustmentReason)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecciona un motivo..." />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(STOCK_ADJUSTMENT_REASON_LABELS).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Notas (opcional)</Label>
              <Input
                value={aNotes}
                onChange={(event) => setANotes(event.target.value)}
                placeholder="Ej. fruta pasada, queso vencido..."
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="brand"
              disabled={aSaving || isAllLocations || !aProduct || !aQty || !aReason}
              onClick={handleAdjust}
            >
              {aSaving ? "Guardando..." : "Guardar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap gap-2">
            <Select value={prod} onValueChange={setProd}>
              <SelectTrigger className="w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los productos</SelectItem>
                {products.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={tipo} onValueChange={setTipo}>
              <SelectTrigger className="w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los tipos</SelectItem>
                {types.map((t) => (
                  <SelectItem key={t} value={t}>
                    {labelFor(t)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Producto</TableHead>
                  <TableHead>Sucursal</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead className="text-right">Cantidad</TableHead>
                  <TableHead>Motivo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                      Cargando movimientos...
                    </TableCell>
                  </TableRow>
                )}
                {!isLoading && list.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6}>
                      <EmptyState
                        emoji="📦"
                        title="Sin movimientos"
                        description="No hay movimientos para los filtros seleccionados."
                      />
                    </TableCell>
                  </TableRow>
                )}
                {!isLoading &&
                  list.map((m) => (
                    <TableRow key={m.id}>
                      <TableCell className="whitespace-nowrap">
                        {m.createdAt.slice(0, 10)}
                        <span className="ml-1 text-xs text-muted-foreground">
                          {m.createdAt.slice(11, 16)}
                        </span>
                      </TableCell>
                      <TableCell className="font-medium">{m.productName}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {m.locationName ?? "—"}
                      </TableCell>
                      <TableCell>
                        <Badge variant={tipoVariant[m.movementType] ?? "outline"}>
                          {labelFor(m.movementType)}
                        </Badge>
                      </TableCell>
                      <TableCell
                        className={`text-right font-medium tabular-nums ${
                          m.qty < 0 ? "text-destructive" : ""
                        }`}
                      >
                        {m.qty > 0 ? `+${m.qty}` : m.qty}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {m.reason ? (
                          <span className="flex flex-col gap-0.5">
                            <Badge variant="outline" className="w-fit">
                              {STOCK_ADJUSTMENT_REASON_LABELS[m.reason as StockAdjustmentReason] ??
                                m.reason}
                            </Badge>
                            {m.notes && m.notes !== "Ajuste manual" && (
                              <span className="text-xs">{m.notes}</span>
                            )}
                          </span>
                        ) : (
                          (m.notes ?? "—")
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </AppShell>
  );
}
