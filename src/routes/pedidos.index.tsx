import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Check, ClipboardList, Plus, Printer, Trash2, X } from "lucide-react";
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
import { useCompanyCatalog } from "@/hooks/useCompanyCatalog";
import { useDemoSession } from "@/hooks/useDemoSession";
import { useExchangeRate } from "@/hooks/useExchangeRate";
import { convertToSecondaryAmount, formatSecondaryAmount } from "@/lib/exchangeRate";
import { usePaymentMethods } from "@/hooks/usePaymentMethods";
import { blockDemoAction } from "@/lib/demoMode";
import { shareSaleReceiptViaWhatsApp } from "@/lib/salesExport";
import { DEFAULT_DOCUMENT_TYPES } from "@/data/markets";
import {
  ORDER_STATUS_LABELS,
  assignOrderCustomer,
  completeOrderAsSale,
  createBankMovement,
  deleteOrder,
  fetchBankAccounts,
  fetchOrders,
  fetchPaymentMethodAccounts,
  fetchProfileNames,
  updateOrderStatus,
  type BankAccount,
  type Order,
  type OrderStatus,
  type PaymentMethodAccount,
  getErrorMessage,
} from "@/services/appData";

const NO_ACCOUNT = "__none__";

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
  const { customers } = useCompanyCatalog();
  const exchangeRate = useExchangeRate();
  const [orders, setOrders] = useState<Order[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [completing, setCompleting] = useState<Order | null>(null);
  const [documentType, setDocumentType] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  // Cliente elegido para vincular al pedido cuando se creó "Sin cliente" (solo
  // nombre en texto) y se quiere facturar a crédito, que exige un cliente real.
  const [assignCustomerId, setAssignCustomerId] = useState("");
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [paymentMethodAccounts, setPaymentMethodAccounts] = useState<PaymentMethodAccount[]>([]);
  const [bankAccountId, setBankAccountId] = useState("");
  const [isCompleting, setIsCompleting] = useState(false);
  const [profileNames, setProfileNames] = useState<Record<string, string>>({});
  const [viewing, setViewing] = useState<Order | null>(null);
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

  useEffect(() => {
    if (!session?.companyId) return;
    void fetchBankAccounts(session.companyId).then((accounts) =>
      setBankAccounts(accounts.filter((a) => a.isActive)),
    );
    void fetchPaymentMethodAccounts(session.companyId).then(setPaymentMethodAccounts);
  }, [session?.companyId]);

  // Cuenta bancaria sugerida según la sucursal del pedido y la forma de pago
  // elegida (Bancos → "Cuentas por forma de pago"); el usuario puede cambiarla.
  useEffect(() => {
    if (!completing) return;
    const targetLocationId = completing.locationId ?? session?.locationId ?? null;
    let mapped = paymentMethodAccounts.find(
      (pma) => pma.locationId === targetLocationId && pma.paymentMethod === paymentMethod,
    );
    if (!mapped) {
      // El pedido no tiene sucursal (ej. llegó de Katálogo Digital antes de
      // este arreglo, o se creó "sin cliente") y el cajero tampoco tiene una
      // asignada: si solo hay una cuenta configurada para esta forma de pago
      // en toda la empresa, no hay ambigüedad — la sugerimos igual.
      const candidates = paymentMethodAccounts.filter((pma) => pma.paymentMethod === paymentMethod);
      if (candidates.length === 1) mapped = candidates[0];
    }
    setBankAccountId(mapped?.accountId ?? NO_ACCOUNT);
  }, [completing, paymentMethod, paymentMethodAccounts, session?.locationId]);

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
    setAssignCustomerId("");
    setBankAccountId("");
  };

  const handleComplete = async () => {
    if (!completing) return;
    const isCredit = paymentMethod === "Crédito";
    if (isCredit && !completing.customerId && !assignCustomerId) {
      toast.error("Este pedido no tiene un cliente registrado; elige uno para facturar a crédito.");
      return;
    }
    if (needsPaymentReference && paymentReference.length !== 4) {
      toast.error(`Ingresa los últimos 4 dígitos de la referencia de ${paymentMethod}.`);
      return;
    }
    setIsCompleting(true);
    try {
      if (isCredit && !completing.customerId && assignCustomerId) {
        await assignOrderCustomer(completing.id, assignCustomerId);
      }
      const sale = await completeOrderAsSale(completing, {
        documentType,
        paymentMethod,
        companyId: session?.companyId,
        exchangeRate: settings.countryCode === "VE" ? exchangeRate.rate : null,
        exchangeRateCurrency: settings.countryCode === "VE" ? exchangeRate.currencyLabel : null,
        isCredit,
        paymentReference: needsPaymentReference ? paymentReference : null,
      });
      // Venta a crédito: no ha entrado dinero todavía, no se acredita a
      // ningún banco hasta que se registre un abono (Cuentas por Cobrar).
      if (!isCredit && bankAccountId && bankAccountId !== NO_ACCOUNT && sale?.databaseId && session) {
        try {
          await createBankMovement(session, {
            accountId: bankAccountId,
            direction: "in",
            amount: sale.total,
            concept: `Venta ${sale.id}`,
            reference: needsPaymentReference ? paymentReference : null,
            saleId: sale.databaseId,
            exchangeRate: settings.countryCode === "VE" ? exchangeRate.rate : null,
            exchangeRateCurrency: settings.countryCode === "VE" ? exchangeRate.currencyLabel : null,
          });
        } catch (bankError) {
          toast.error(
            getErrorMessage(bankError, "El pedido se facturó, pero no se pudo acreditar a la cuenta."),
          );
        }
      }
      const customerPhone =
        customers.find((c) => c.id === (completing.customerId || assignCustomerId))?.phone || null;
      toast.success(`Pedido ${completing.number} facturado y completado.`, {
        action:
          sale && customerPhone
            ? {
                label: "Enviar por WhatsApp",
                onClick: () => {
                  const ok = shareSaleReceiptViaWhatsApp(
                    sale,
                    customerPhone,
                    settings.countryCode,
                    {
                      businessName: settings.businessName,
                      fiscalIdLabel: settings.fiscalIdLabel,
                      sampleFiscalId: settings.sampleFiscalId,
                      taxName: settings.taxName,
                      currencyCode: settings.currencyCode,
                      logoUrl: settings.logoUrl,
                    },
                    formatMoney,
                  );
                  if (!ok) toast.error("El teléfono del cliente no es válido para WhatsApp.");
                },
              }
            : undefined,
      });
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
                      <TableRow
                        key={order.id}
                        className="cursor-pointer"
                        onClick={() => setViewing(order)}
                      >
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
                        <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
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
            {paymentMethod === "Crédito" && completing && !completing.customerId && (
              <div className="space-y-1">
                <Label>Cliente (obligatorio para crédito)</Label>
                <Select value={assignCustomerId} onValueChange={setAssignCustomerId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Elige el cliente registrado" />
                  </SelectTrigger>
                  <SelectContent>
                    {customers.map((customer) => (
                      <SelectItem key={customer.id} value={customer.id}>
                        {customer.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Este pedido se guardó como "{completing.customerName}" sin cliente vinculado;
                  elige a quién se le va a cargar la deuda.
                </p>
              </div>
            )}
            {paymentMethod !== "Crédito" && bankAccounts.length > 0 && (
              <div className="space-y-1">
                <Label>Cuenta bancaria (opcional)</Label>
                <Select value={bankAccountId || NO_ACCOUNT} onValueChange={setBankAccountId}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_ACCOUNT}>Sin cuenta / no acreditar</SelectItem>
                    {bankAccounts.map((account) => (
                      <SelectItem key={account.id} value={account.id}>
                        {account.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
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
              disabled={
                isCompleting ||
                !documentType ||
                !paymentMethod ||
                (paymentMethod === "Crédito" && !completing?.customerId && !assignCustomerId)
              }
              onClick={handleComplete}
            >
              {isCompleting ? "Facturando..." : "Confirmar y facturar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!viewing} onOpenChange={(value) => !value && setViewing(null)}>
        <DialogContent className="max-w-md p-0">
          {viewing && (
            <div id="pedido-print" className="overflow-hidden rounded-2xl">
              <div className="bg-brand-gradient px-6 py-5 text-center text-primary-foreground">
                <p className="text-lg font-black tracking-tight">Pedido {viewing.number}</p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <Badge variant="soft" className="bg-white/20 text-primary-foreground">
                    {ORDER_STATUS_LABELS[viewing.status]}
                  </Badge>
                </div>
              </div>
              <div className="space-y-4 p-6 text-sm">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{viewing.date}</span>
                  {viewing.expectedDate && <span>Entrega: {viewing.expectedDate}</span>}
                </div>
                <div className="rounded-xl bg-muted/50 p-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Cliente</span>
                    <span className="font-medium text-foreground">{viewing.customerName}</span>
                  </div>
                  <div className="mt-1 flex justify-between">
                    <span className="text-muted-foreground">Registrado por</span>
                    <span className="font-medium text-foreground">{nameOf(viewing.createdBy)}</span>
                  </div>
                  {viewing.notes && (
                    <div className="mt-2 border-t pt-2">
                      <span className="text-muted-foreground">Observaciones</span>
                      <p className="mt-0.5 whitespace-pre-wrap font-medium text-foreground">
                        {viewing.notes}
                      </p>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  {viewing.items.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      Este pedido no tiene productos registrados.
                    </p>
                  )}
                  {viewing.items.map((item) => (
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
                          {formatMoney(item.unitPrice)} c/u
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
