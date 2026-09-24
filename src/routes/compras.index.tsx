import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Plus, Printer, Truck } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { useDemoSession } from "@/hooks/useDemoSession";
import {
  fetchPurchases,
  fetchPurchaseItems,
  type Purchase,
  type PurchaseItemDetail,
  getErrorMessage,
} from "@/services/appData";

export const Route = createFileRoute("/compras/")({ component: Compras });

function Compras() {
  const { formatMoney } = useBusinessSettings();
  const { session, isReady } = useDemoSession();
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [viewing, setViewing] = useState<Purchase | null>(null);
  const [viewingItems, setViewingItems] = useState<PurchaseItemDetail[] | null>(null);
  const [loadingItems, setLoadingItems] = useState(false);

  const openReceipt = async (purchase: Purchase) => {
    setViewing(purchase);
    setViewingItems(null);
    setLoadingItems(true);
    try {
      setViewingItems(await fetchPurchaseItems(purchase.id));
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo cargar el detalle de la compra."));
    } finally {
      setLoadingItems(false);
    }
  };

  const reload = useCallback(async () => {
    setIsLoading(true);
    try {
      setPurchases(await fetchPurchases(session?.companyId));
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudieron cargar las compras."));
    } finally {
      setIsLoading(false);
    }
  }, [session?.companyId]);

  useEffect(() => {
    if (!isReady) return;
    void reload();
  }, [isReady, reload]);

  return (
    <AppShell>
      <PageHeader
        eyebrow="Abastecimiento"
        icon={Truck}
        title="Compras"
        description="Registro de compras a proveedores."
        actions={
          <Link to="/compras/nueva">
            <Button variant="brand">
              <Plus className="mr-1 h-4 w-4" /> Nueva Compra
            </Button>
          </Link>
        }
      />
      <Card>
        <CardContent className="p-4">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>N°</TableHead>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Proveedor</TableHead>
                  <TableHead>Documento</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                      Cargando compras...
                    </TableCell>
                  </TableRow>
                )}
                {!isLoading && purchases.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5}>
                      <EmptyState
                        emoji="📦"
                        title="Sin compras"
                        description="Aún no hay compras registradas a proveedores."
                      />
                    </TableCell>
                  </TableRow>
                )}
                {!isLoading &&
                  purchases.map((purchase) => (
                    <TableRow
                      key={purchase.id}
                      className="cursor-pointer"
                      onClick={() => openReceipt(purchase)}
                    >
                      <TableCell className="font-mono">{purchase.number}</TableCell>
                      <TableCell>{purchase.date}</TableCell>
                      <TableCell>{purchase.supplier}</TableCell>
                      <TableCell>
                        {purchase.document ? (
                          <Badge variant="soft">{purchase.document}</Badge>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatMoney(purchase.total)}
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!viewing} onOpenChange={(value) => !value && setViewing(null)}>
        <DialogContent className="max-w-md p-0">
          {viewing && (
            <div id="compra-print" className="overflow-hidden rounded-2xl">
              <div className="bg-brand-gradient px-6 py-5 text-center text-primary-foreground">
                <p className="text-lg font-black tracking-tight">Compra {viewing.number}</p>
                {viewing.document && (
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                    <Badge variant="soft" className="bg-white/20 text-primary-foreground">
                      {viewing.document}
                    </Badge>
                  </div>
                )}
              </div>
              <div className="space-y-4 p-6 text-sm">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-mono">{viewing.number}</span>
                  <span>{viewing.date}</span>
                </div>
                <div className="rounded-xl bg-muted/50 p-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Proveedor</span>
                    <span className="font-medium text-foreground">{viewing.supplier}</span>
                  </div>
                </div>
                <div className="space-y-2">
                  {loadingItems && (
                    <p className="text-sm text-muted-foreground">Cargando detalle...</p>
                  )}
                  {!loadingItems && (viewingItems?.length ?? 0) === 0 && (
                    <p className="text-sm text-muted-foreground">
                      Esta compra no tiene productos registrados.
                    </p>
                  )}
                  {!loadingItems &&
                    viewingItems?.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 border-b border-dashed border-border/60 pb-2 last:border-0 last:pb-0"
                      >
                        <span className="text-foreground">
                          <span className="font-semibold text-primary">{item.qty}×</span>{" "}
                          {item.productName}
                          {item.variantLabel && (
                            <span className="block text-xs text-muted-foreground">
                              {item.variantLabel}
                            </span>
                          )}
                          <span className="block text-xs text-muted-foreground">
                            {formatMoney(item.unitCost)} c/u
                          </span>
                        </span>
                        <span className="font-medium tabular-nums">{formatMoney(item.total)}</span>
                      </div>
                    ))}
                </div>
                <div className="flex items-end justify-between border-t pt-3">
                  <span className="text-sm font-semibold text-foreground">Total</span>
                  <span className="text-gradient text-2xl font-black tabular-nums">
                    {formatMoney(viewing.total)}
                  </span>
                </div>
              </div>
              <div className="flex gap-2 border-t p-4 print:hidden">
                <Button variant="outline" className="flex-1" onClick={() => setViewing(null)}>
                  Cerrar
                </Button>
                <Button variant="brand" className="flex-1" onClick={() => window.print()}>
                  <Printer className="mr-1 h-4 w-4" /> Imprimir
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
