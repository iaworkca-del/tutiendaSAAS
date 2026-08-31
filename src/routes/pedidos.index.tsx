import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Check, ClipboardList, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { useDemoSession } from "@/hooks/useDemoSession";
import { useExchangeRate } from "@/hooks/useExchangeRate";
import { convertToSecondaryAmount, formatSecondaryAmount } from "@/lib/exchangeRate";
import { usePaymentMethods } from "@/hooks/usePaymentMethods";
import { blockDemoAction } from "@/lib/demoMode";
import { DEFAULT_DOCUMENT_TYPES } from "@/data/markets";
import {
  ORDER_STATUS_LABELS,
  completeOrderAsSale,
  deleteOrder,
  fetchOrders,
  fetchProfileNames,
  updateOrderStatus,
  type Order,
  type OrderStatus,
  getErrorMessage,
} from "@/services/appData";

export const Route = createFileRoute("/pedidos/")({ component: Pedidos });

const STATUS_VARIANT: Record<OrderStatus, "outline" | "warm" | "success" | "destructive" | "soft"> = {
  pending: "outline",
  preparing: "warm",
  ready: "soft",
  completed: "success",
  canceled: "destructive",
};

const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = {
  pending: "preparing",
  preparing: "ready",
};

function Pedidos() {
  const { formatMoney, settings } = useBusinessSettings();
  const { isDemo, session, isReady } = useDemoSession();
  const { activeMethods } = usePaymentMethods(settings.countryCode);
  const exchangeRate = useExchangeRate();
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [completing, setCompleting] = useState<Order | null>(null);
  const [documentType, setDocumentType] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [isCompleting, setIsCompleting] = useState(false);
  const [profileNames, setProfileNames] = useState<Record<string, string>>({});
  const nameOf = (id?: string | null) => (id ? (profileNames[id] ?? "—") : "—");
  const selectedMethodKind = activeMethods.find((item) => item.label === paymentMethod)?.kind;
  const needsPaymentReference =
    selectedMethodKind === "card" ||
    selectedMethodKind === "instant_transfer" ||
    selectedMethodKind === "bank_transfer";

  const documentTypes = session?.documentTypes?.length ? session.documentTypes : DEFAULT_DOCUMENT_TYPES;

  const reload = useCallback(async () => {
    setIsLoading(true);
    try {
      setOrders(await fetchOrders(session?.companyId));
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudieron cargar los pedidos."));
    } finally {
      setIsLoading(false);
    }
  }, [session?.companyId]);

  useEffect(() => {
    if (!isReady) return;
    void reload();
  }, [isReady, reload]);

  useEffect(() => {
    if (!session?.companyId) return;
    void fetchProfileNames(session.companyId).then(setProfileNames);
  }, [session?.companyId]);

  const handleAdvance = async (order: Order) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    const next = NEXT_STATUS[order.status];
    if (!next) return;
    setBusyId(order.id);
    try {
      await updateOrderStatus(order.id, next);
      toast.success(`Pedido ${order.number} → ${ORDER_STATUS_LABELS[next]}.`);
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo actualizar el pedido."));
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (order: Order) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    setBusyId(order.id);
    try {
      await updateOrderStatus(order.id, "canceled");
      toast.success(`Pedido ${order.number} cancelado.`);
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo cancelar el pedido."));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (order: Order) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!window.confirm(`¿Eliminar el pedido ${order.number}? Esta acción no se puede deshacer.`)) {
      return;
    }
    setBusyId(order.id);
    try {
      await deleteOrder(order.id);
      toast.success(`Pedido ${order.number} eliminado.`);
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo eliminar el pedido."));
    } finally {
      setBusyId(null);
    }
  };

  const openComplete = (order: Order) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    setCompleting(order);
    setDocumentType(documentTypes[0]?.name ?? "");
    setPaymentMethod(activeMethods[0]?.label ?? "");
    setPaymentReference("");
  };

  const handleComplete = async () => {
    if (!completing) return;
    const isCredit = paymentMethod === "Crédito";
    if (isCredit && !completing.customerId) {
      toast.error("Este pedido no tiene un cliente registrado; no se puede facturar a crédito.");
      return;
    }
    if (needsPaymentReference && paymentReference.length !== 4) {
      toast.error(`Ingresa los últimos 4 dígitos de la referencia de ${paymentMethod}.`);
      return;
    }
    setIsCompleting(true);
    try {
      await completeOrderAsSale(completing, {
        documentType,
        paymentMethod,
        companyId: session?.companyId,
        exchangeRate: settings.countryCode === "VE" ? exchangeRate.rate : null,
        exchangeRateCurrency: settings.countryCode === "VE" ? exchangeRate.currencyLabel : null,
        isCredit,
        paymentReference: needsPaymentReference ? paymentReference : null,
      });
      toast.success(`Pedido ${completing.number} facturado y completado.`);
      setCompleting(null);
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo completar el pedido."));
    } finally {
      setIsCompleting(false);
    }
  };

  return (
    <AppShell>
      <PageHeader
        eyebrow="Operaciones"
        icon={ClipboardList}
        title="Pedidos"
        description="Encargos de clientes: sigue el estado y factúralos al entregarlos."
        actions={
          <Link to="/pedidos/nueva">
            <Button variant="brand">
              <Plus className="mr-1 h-4 w-4" /> Nuevo Pedido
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
                  <TableHead>Cliente</TableHead>
                  <TableHead>Entrega</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Registrado por</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && (
                  <TableRow>
                    <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                      Cargando pedidos...
                    </TableCell>
                  </TableRow>
                )}
                {!isLoading && orders.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8}>
                      <EmptyState
                        emoji="📝"
                        title="Sin pedidos"
                        description="Aún no hay encargos de clientes registrados."
                      />
                    </TableCell>
                  </TableRow>
                )}
                {!isLoading &&
                  orders.map((order) => {
                    const next = NEXT_STATUS[order.status];
                    const canCancel = order.status === "pending" || order.status === "preparing";
                    return (
                      <TableRow key={order.id}>
                        <TableCell className="font-mono">{order.number}</TableCell>
                        <TableCell>{order.date}</TableCell>
                        <TableCell>{order.customerName}</TableCell>
                        <TableCell>{order.expectedDate ?? "—"}</TableCell>
                        <TableCell>
                          <Badge variant={STATUS_VARIANT[order.status]}>
                            {ORDER_STATUS_LABELS[order.status]}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {nameOf(order.createdBy)}
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">
                          {formatMoney(order.total)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            {next && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={busyId === order.id}
                                onClick={() => handleAdvance(order)}
                              >
                                {ORDER_STATUS_LABELS[next]}
                              </Button>
                            )}
                            {order.status === "ready" && (
                              <Button
                                size="sm"
                                variant="brand"
                                disabled={busyId === order.id}
                                onClick={() => openComplete(order)}
                              >
                                <Check className="mr-1 h-3 w-3" /> Completar y facturar
                              </Button>
                            )}
                            {canCancel && (
                              <Button
                                size="icon"
                                variant="ghost"
                                className="text-destructive hover:text-destructive"
                                disabled={busyId === order.id}
                                onClick={() => handleCancel(order)}
                                title="Cancelar pedido"
                              >
                                <X className="h-4 w-4" />
                              </Button>
                            )}
                            <Button
                              size="icon"
                              variant="ghost"
                              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                              disabled={busyId === order.id}
                              onClick={() => handleDelete(order)}
                              title="Eliminar pedido"
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!completing} onOpenChange={(value) => !value && setCompleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Completar pedido {completing?.number}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Documento</Label>
              <Select value={documentType} onValueChange={setDocumentType}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {documentTypes.map((doc) => (
                    <SelectItem key={doc.name} value={doc.name}>
                      {doc.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Método de pago</Label>
              <Select value={paymentMethod} onValueChange={setPaymentMethod}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {activeMethods.map((method) => (
                    <SelectItem key={method.id} value={method.label}>
                      {method.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {needsPaymentReference && (
              <div className="space-y-1">
                <Label>Referencia ({paymentMethod}) — últimos 4 dígitos</Label>
                <Input
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="Ej. 4821"
                  value={paymentReference}
                  onChange={(event) =>
                    setPaymentReference(event.target.value.replace(/\D/g, "").slice(0, 4))
                  }
                />
              </div>
            )}
            <div className="rounded-md border bg-muted/30 p-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Total ({settings.currencyCode})</span>
                <span className="font-semibold text-foreground">
                  {completing ? formatMoney(completing.total) : ""}
                </span>
              </div>
              {completing &&
                settings.countryCode === "VE" &&
                exchangeRate.rate != null &&
                (() => {
                  const secondary = convertToSecondaryAmount(
                    completing.total,
                    settings.currencyCode,
                    exchangeRate.rate as number,
                    exchangeRate.currencyLabel,
                  );
                  if (!secondary) return null;
                  return (
                    <div className="mt-1 flex items-center justify-between">
                      <span className="text-muted-foreground">
                        Total ({secondary.label === "Bs" ? "Bs" : secondary.label})
                      </span>
                      <span className="font-semibold text-foreground">
                        {formatSecondaryAmount(secondary)?.replace("≈ ", "")}
                      </span>
                    </div>
                  );
                })()}
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="brand"
              disabled={isCompleting || !documentType || !paymentMethod}
              onClick={handleComplete}
            >
              {isCompleting ? "Facturando..." : "Confirmar y facturar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
