import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Ban, Banknote, CreditCard, Eye, History, MessageCircle, Upload } from "lucide-react";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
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
import { Textarea } from "@/components/ui/textarea";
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
import { usePaymentMethods } from "@/hooks/usePaymentMethods";
import { blockDemoAction, isReadOnlySession } from "@/lib/demoMode";
import { buildWhatsAppUrl } from "@/lib/whatsapp";
import {
  createBankMovement,
  fetchBankAccounts,
  fetchPaymentMethodAccounts,
  fetchReceivables,
  fetchSalePayments,
  registerSalePayment,
  voidSale,
  type BankAccount,
  type PaymentMethodAccount,
  type SalePayment,
  getErrorMessage,
} from "@/services/appData";
import type { Sale } from "@/types";

export const Route = createFileRoute("/cuentasporcobrar/")({ component: CuentasPorCobrar });

// Días transcurridos desde la fecha de la venta (para el mensaje de recordatorio).
function daysSince(dateStr: string): number {
  const then = new Date(dateStr).getTime();
  if (Number.isNaN(then)) return 0;
  return Math.max(0, Math.floor((Date.now() - then) / (1000 * 60 * 60 * 24)));
}

function CuentasPorCobrar() {
  const { formatMoney, settings } = useBusinessSettings();
  const { isDemo, session, isReady } = useDemoSession();
  const { customers } = useCompanyCatalog();
  const { activeMethods } = usePaymentMethods(settings.countryCode);
  const exchangeRate = useExchangeRate();
  const [sales, setSales] = useState<Sale[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [paying, setPaying] = useState<Sale | null>(null);
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [notes, setNotes] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [viewing, setViewing] = useState<Sale | null>(null);
  const [history, setHistory] = useState<Sale | null>(null);
  const [payments, setPayments] = useState<SalePayment[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [paymentMethodAccounts, setPaymentMethodAccounts] = useState<PaymentMethodAccount[]>([]);
  const [bankAccountId, setBankAccountId] = useState("");
  const [abonoReference, setAbonoReference] = useState("");
  const [voidTarget, setVoidTarget] = useState<Sale | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [isVoiding, setIsVoiding] = useState(false);
  const canVoidSales = session?.role === "admin";
  const NO_ACCOUNT = "__none__";
  const abonoMethodKind = activeMethods.find((m) => m.label === paymentMethod)?.kind;
  const needsAbonoReference =
    abonoMethodKind === "card" ||
    abonoMethodKind === "instant_transfer" ||
    abonoMethodKind === "bank_transfer";

  const reload = useCallback(async () => {
    setIsLoading(true);
    try {
      setSales(await fetchReceivables(session?.companyId));
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudieron cargar las cuentas por cobrar."));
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
    void fetchBankAccounts(session.companyId).then((accounts) =>
      setBankAccounts(accounts.filter((a) => a.isActive)),
    );
    void fetchPaymentMethodAccounts(session.companyId).then(setPaymentMethodAccounts);
  }, [session?.companyId]);

  const totalOwed = useMemo(() => sales.reduce((sum, sale) => sum + (sale.balanceDue ?? 0), 0), [sales]);
  const customerCount = useMemo(
    () => new Set(sales.map((sale) => sale.customerId ?? sale.customer)).size,
    [sales],
  );

  // Consolidado: cuánto debe cada cliente en total, sumando todas sus ventas a
  // crédito abiertas (para clientes que compraron a crédito varias veces).
  const byCustomer = useMemo(() => {
    const map = new Map<string, { key: string; name: string; total: number; sales: Sale[] }>();
    for (const sale of sales) {
      const key = sale.customerId ?? sale.customer;
      const entry = map.get(key) ?? { key, name: sale.customer, total: 0, sales: [] };
      entry.total += sale.balanceDue ?? 0;
      entry.sales.push(sale);
      map.set(key, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [sales]);

  // Abre WhatsApp con un mensaje ya armado: monto de cada factura y días de
  // atraso, más el total adeudado. El dueño revisa y presiona enviar.
  const sendReminder = (entry: (typeof byCustomer)[number]) => {
    const customer = customers.find(
      (c) => c.id === entry.key || c.name === entry.name,
    );
    if (!customer?.phone) {
      toast.error("Este cliente no tiene un teléfono registrado.");
      return;
    }
    const divider = "┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄";
    const lines = entry.sales.map((sale) => {
      const days = daysSince(sale.createdAt ?? sale.date);
      return [
        `🧾 Factura *${sale.id}*`,
        `💵 Monto: *${formatMoney(sale.balanceDue ?? 0)}*`,
        `📅 Pendiente hace ${days} día${days === 1 ? "" : "s"}`,
      ].join("\n");
    });
    const message = [
      `👋 Hola *${entry.name}*, te saluda *${session?.company ?? "nuestra tienda"}*.`,
      "",
      "🔔 *Recordatorio de saldo pendiente*",
      divider,
      lines.join(`\n${divider}\n`),
      divider,
      `📌 *Total adeudado: ${formatMoney(entry.total)}*`,
      "",
      "🙏 Cualquier duda, con gusto te ayudamos. ¡Gracias por preferirnos!",
    ].join("\n");
    const url = buildWhatsAppUrl(customer.phone, settings.countryCode, message);
    if (!url) {
      toast.error("El teléfono del cliente no es válido para WhatsApp.");
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const openPay = (sale: Sale) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    setPaying(sale);
    setAmount(String(sale.balanceDue ?? 0));
    setPaymentMethod(activeMethods.find((m) => m.label !== "Crédito")?.label ?? activeMethods[0]?.label ?? "");
    setNotes("");
    setAbonoReference("");
  };

  // Cuenta bancaria sugerida según la sucursal donde se hizo la venta y la
  // forma de pago del abono (Bancos → "Cuentas por forma de pago"). El
  // cajero puede cambiarla o dejarla "Sin cuenta" si no aplica.
  useEffect(() => {
    if (!paying) return;
    const mapped = paymentMethodAccounts.find(
      (pma) => pma.locationId === paying.locationId && pma.paymentMethod === paymentMethod,
    );
    setBankAccountId(mapped?.accountId ?? NO_ACCOUNT);
  }, [paying, paymentMethod, paymentMethodAccounts]);

  const openHistory = async (sale: Sale) => {
    setHistory(sale);
    setLoadingHistory(true);
    try {
      setPayments(await fetchSalePayments(sale.databaseId ?? sale.id));
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo cargar el historial de abonos."));
    } finally {
      setLoadingHistory(false);
    }
  };

  const openVoid = (sale: Sale) => {
    if (isReadOnlySession(session)) {
      blockDemoAction();
      return;
    }
    setVoidTarget(sale);
    setVoidReason("");
  };

  const handleVoid = async () => {
    if (!voidTarget || !session) return;
    if (!voidReason.trim()) {
      toast.error("Describe el motivo de la anulación.");
      return;
    }
    setIsVoiding(true);
    try {
      await voidSale(session, voidTarget, voidReason);
      toast.success(`Venta ${voidTarget.id} anulada.`);
      setVoidTarget(null);
      setVoidReason("");
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo anular la venta."));
    } finally {
      setIsVoiding(false);
    }
  };

  const handlePay = async () => {
    if (!paying) return;
    const value = Number(amount.replace(",", "."));
    if (!Number.isFinite(value) || value <= 0) {
      toast.error("Ingresa un monto válido.");
      return;
    }
    if (value > (paying.balanceDue ?? 0) + 0.005) {
      toast.error("El abono no puede ser mayor al saldo pendiente.");
      return;
    }
    if (needsAbonoReference && abonoReference.length !== 4) {
      toast.error(`Ingresa los últimos 4 dígitos de la referencia de ${paymentMethod}.`);
      return;
    }
    setIsSaving(true);
    try {
      await registerSalePayment(paying.databaseId ?? paying.id, value, paymentMethod, notes);
      if (bankAccountId !== NO_ACCOUNT && session) {
        try {
          await createBankMovement(session, {
            accountId: bankAccountId,
            direction: "in",
            amount: value,
            concept: `Abono venta ${paying.id}`,
            reference: needsAbonoReference ? abonoReference : null,
            saleId: paying.databaseId ?? paying.id,
            exchangeRate: settings.countryCode === "VE" ? exchangeRate.rate : null,
            exchangeRateCurrency: settings.countryCode === "VE" ? exchangeRate.currencyLabel : null,
          });
        } catch (bankError) {
          toast.error(
            getErrorMessage(bankError, "El abono se registró, pero no se pudo acreditar a la cuenta."),
          );
        }
      }
      toast.success("Abono registrado.");
      setPaying(null);
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo registrar el abono."));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AppShell>
      <PageHeader
        eyebrow="Contactos"
        icon={CreditCard}
        title="Cuentas por Cobrar"
        description="Ventas a crédito con saldo pendiente."
        actions={
          <Link to="/cuentasporcobrar/importar">
            <Button variant="outline">
              <Upload className="mr-1 h-4 w-4" /> Importar
            </Button>
          </Link>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="shadow-card">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Total por cobrar</p>
            <p className="mt-1 text-2xl font-black tracking-tight text-destructive">
              {formatMoney(totalOwed)}
            </p>
          </CardContent>
        </Card>
        <Card className="shadow-card">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Clientes con deuda</p>
            <p className="mt-1 text-2xl font-black tracking-tight">{customerCount}</p>
          </CardContent>
        </Card>
        <Card className="shadow-card">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Ventas a crédito abiertas</p>
            <p className="mt-1 text-2xl font-black tracking-tight">{sales.length}</p>
          </CardContent>
        </Card>
      </div>

      {byCustomer.length > 0 && (
        <Card className="mb-4">
          <CardContent className="p-4">
            <p className="mb-2 font-semibold">Consolidado por cliente</p>
            <Accordion type="multiple" className="w-full">
              {byCustomer.map((entry) => (
                <AccordionItem key={entry.key} value={entry.key}>
                  <AccordionTrigger>
                    <div className="flex w-full flex-wrap items-center justify-between gap-2 pr-2 text-left">
                      <span className="font-semibold">{entry.name}</span>
                      <span className="flex gap-4 text-xs font-normal text-muted-foreground">
                        <span>
                          {entry.sales.length} venta{entry.sales.length === 1 ? "" : "s"} abierta
                          {entry.sales.length === 1 ? "" : "s"}
                        </span>
                        <span className="font-semibold text-destructive">
                          {formatMoney(entry.total)}
                        </span>
                      </span>
                    </div>
                  </AccordionTrigger>
                  <AccordionContent>
                    <div className="mb-2 flex justify-end">
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-emerald-600 text-emerald-700 hover:bg-emerald-50"
                        onClick={() => sendReminder(entry)}
                      >
                        <MessageCircle className="mr-1 h-3 w-3" /> Recordar por WhatsApp
                      </Button>
                    </div>
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>N°</TableHead>
                            <TableHead>Fecha</TableHead>
                            <TableHead className="text-right">Total</TableHead>
                            <TableHead className="text-right">Saldo</TableHead>
                            <TableHead className="text-right">Acciones</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {entry.sales.map((sale) => (
                            <TableRow key={sale.databaseId ?? sale.id}>
                              <TableCell className="font-mono">
                                {sale.id}
                                {sale.orderNumber && (
                                  <span className="block font-sans text-xs font-normal text-muted-foreground">
                                    Pedido {sale.orderNumber}
                                  </span>
                                )}
                              </TableCell>
                              <TableCell>{sale.date}</TableCell>
                              <TableCell className="text-right tabular-nums">
                                {formatMoney(sale.total)}
                              </TableCell>
                              <TableCell className="text-right font-semibold tabular-nums text-destructive">
                                {formatMoney(sale.balanceDue ?? 0)}
                              </TableCell>
                              <TableCell className="text-right">
                                <div className="flex justify-end gap-1">
                                  <Button size="sm" variant="ghost" onClick={() => setViewing(sale)}>
                                    <Eye className="mr-1 h-3 w-3" /> Ver
                                  </Button>
                                  <Button size="sm" variant="outline" onClick={() => void openHistory(sale)}>
                                    <History className="mr-1 h-3 w-3" /> Abonos
                                  </Button>
                                  <Button size="sm" variant="brand" onClick={() => openPay(sale)}>
                                    <Banknote className="mr-1 h-3 w-3" /> Abonar
                                  </Button>
                                  {canVoidSales && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="text-destructive hover:text-destructive"
                                      onClick={() => openVoid(sale)}
                                    >
                                      <Ban className="mr-1 h-3 w-3" /> Anular
                                    </Button>
                                  )}
                                </div>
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
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-4">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>N°</TableHead>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Saldo pendiente</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                      Cargando cuentas por cobrar...
                    </TableCell>
                  </TableRow>
                )}
                {!isLoading && sales.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6}>
                      <EmptyState
                        emoji="💳"
                        title="Sin cuentas pendientes"
                        description="Todas las ventas a crédito están pagadas por completo."
                      />
                    </TableCell>
                  </TableRow>
                )}
                {!isLoading &&
                  sales.map((sale) => (
                    <TableRow key={sale.databaseId ?? sale.id}>
                      <TableCell className="font-mono">
                        {sale.id}
                        {sale.orderNumber && (
                          <span className="block font-sans text-xs font-normal text-muted-foreground">
                            Pedido {sale.orderNumber}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>{sale.date}</TableCell>
                      <TableCell>{sale.customer}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(sale.total)}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums text-destructive">
                        {formatMoney(sale.balanceDue ?? 0)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" onClick={() => setViewing(sale)}>
                            <Eye className="mr-1 h-3 w-3" /> Ver
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => void openHistory(sale)}>
                            <History className="mr-1 h-3 w-3" /> Abonos
                          </Button>
                          <Button size="sm" variant="brand" onClick={() => openPay(sale)}>
                            <Banknote className="mr-1 h-3 w-3" /> Registrar abono
                          </Button>
                          {canVoidSales && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive hover:text-destructive"
                              onClick={() => openVoid(sale)}
                            >
                              <Ban className="mr-1 h-3 w-3" /> Anular
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={!!paying} onOpenChange={(value) => !value && setPaying(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Registrar abono — {paying?.id}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Saldo pendiente:{" "}
              <span className="font-semibold text-foreground">
                {paying ? formatMoney(paying.balanceDue ?? 0) : ""}
              </span>
            </p>
            <div className="space-y-1">
              <Label>Monto del abono</Label>
              <Input
                type="number"
                min={0}
                step="0.01"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Método de pago</Label>
              <Select value={paymentMethod} onValueChange={setPaymentMethod}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {activeMethods
                    .filter((m) => m.label !== "Crédito")
                    .map((m) => (
                      <SelectItem key={m.id} value={m.label}>
                        {m.label}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            {needsAbonoReference && (
              <div className="space-y-1">
                <Label>Referencia ({paymentMethod}) — últimos 4 dígitos</Label>
                <Input
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="Ej. 4821"
                  value={abonoReference}
                  onChange={(event) =>
                    setAbonoReference(event.target.value.replace(/\D/g, "").slice(0, 4))
                  }
                />
              </div>
            )}
            {bankAccounts.length > 0 && (
              <div className="space-y-1">
                <Label>Cuenta bancaria — a dónde entra el abono</Label>
                <Select value={bankAccountId} onValueChange={setBankAccountId}>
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
            <div className="space-y-1">
              <Label>Notas (opcional)</Label>
              <Textarea
                className="min-h-16"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="brand" disabled={isSaving || !paymentMethod} onClick={handlePay}>
              {isSaving ? "Guardando..." : "Registrar abono"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!viewing} onOpenChange={(value) => !value && setViewing(null)}>
        <DialogContent className="max-w-md p-0">
          {viewing && (
            <div id="cxc-print" className="overflow-hidden rounded-2xl">
              <div className="bg-brand-gradient px-6 py-5 text-center text-primary-foreground">
                <p className="text-lg font-black tracking-tight">Venta {viewing.id}</p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <Badge variant="soft" className="bg-white/20 text-primary-foreground">
                    {viewing.type}
                  </Badge>
                  <Badge variant="soft" className="bg-white/20 text-primary-foreground">
                    Crédito
                  </Badge>
                </div>
              </div>
              <div className="space-y-4 p-6 text-sm">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{viewing.date}</span>
                </div>
                <div className="rounded-xl bg-muted/50 p-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Cliente</span>
                    <span className="font-medium text-foreground">{viewing.customer}</span>
                  </div>
                  {viewing.orderNumber && (
                    <div className="mt-1 flex justify-between">
                      <span className="text-muted-foreground">Pedido</span>
                      <span className="font-medium text-foreground">{viewing.orderNumber}</span>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  {viewing.items.map((item, index) => (
                    <div
                      key={`${viewing.id}-${item.productId}-${index}`}
                      className="flex items-center justify-between gap-2 border-b border-dashed border-border/60 pb-2 last:border-0 last:pb-0"
                    >
                      <span className="text-foreground">
                        <span className="font-semibold text-primary">{item.qty}×</span> {item.name}
                        {item.variantLabel && (
                          <span className="block text-xs text-muted-foreground">
                            {item.variantLabel}
                          </span>
                        )}
                        <span className="block text-xs text-muted-foreground">
                          {formatMoney(item.price)} c/u
                        </span>
                      </span>
                      <span className="font-medium tabular-nums">
                        {formatMoney(item.qty * item.price)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="space-y-1 border-t pt-3 text-sm">
                  <div className="flex justify-between text-muted-foreground">
                    <span>Subtotal</span>
                    <span className="tabular-nums">{formatMoney(viewing.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>{settings.taxName}</span>
                    <span className="tabular-nums">{formatMoney(viewing.igv)}</span>
                  </div>
                  <div className="mt-2 flex items-end justify-between border-t pt-3">
                    <span className="text-sm font-semibold text-foreground">Total</span>
                    <span className="text-2xl font-black tabular-nums">
                      {formatMoney(viewing.total)}
                    </span>
                  </div>
                  <div className="flex items-end justify-between">
                    <span className="text-sm font-semibold text-destructive">Saldo pendiente</span>
                    <span className="text-lg font-bold tabular-nums text-destructive">
                      {formatMoney(viewing.balanceDue ?? 0)}
                    </span>
                  </div>
                </div>
              </div>
              <div className="flex gap-2 border-t p-4 print:hidden">
                <Button variant="outline" className="flex-1" onClick={() => setViewing(null)}>
                  Cerrar
                </Button>
                <Button
                  variant="brand"
                  className="flex-1"
                  onClick={() => {
                    setViewing(null);
                    openPay(viewing);
                  }}
                >
                  <Banknote className="mr-1 h-4 w-4" /> Registrar abono
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!history} onOpenChange={(value) => !value && setHistory(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Abonos — {history?.id}</DialogTitle>
          </DialogHeader>
          <div className="max-h-80 space-y-2 overflow-y-auto">
            {loadingHistory && <p className="text-sm text-muted-foreground">Cargando...</p>}
            {!loadingHistory && payments.length === 0 && (
              <p className="text-sm text-muted-foreground">Aún no hay abonos registrados.</p>
            )}
            {!loadingHistory &&
              payments.map((payment) => (
                <div
                  key={payment.id}
                  className="flex items-center justify-between rounded-md border p-3 text-sm"
                >
                  <div>
                    <p className="font-medium">{formatMoney(payment.amount)}</p>
                    <p className="text-xs text-muted-foreground">
                      {payment.paymentMethod} · {payment.createdAt}
                    </p>
                    {payment.notes && (
                      <p className="mt-1 text-xs text-muted-foreground">{payment.notes}</p>
                    )}
                  </div>
                  <Badge variant="soft">Abono</Badge>
                </div>
              ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!voidTarget} onOpenChange={(open) => !open && setVoidTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Anular venta {voidTarget?.id}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Se devolverá el stock vendido al inventario y la venta dejará de contar como saldo
              pendiente, en reportes y en caja. Esta acción no se puede deshacer.
            </p>
            <div className="space-y-1">
              <Label>Motivo</Label>
              <Textarea
                value={voidReason}
                onChange={(event) => setVoidReason(event.target.value)}
                placeholder="Describe por qué se anula esta venta..."
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setVoidTarget(null)} disabled={isVoiding}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={handleVoid} disabled={isVoiding || !voidReason.trim()}>
              {isVoiding ? "Anulando..." : "Anular venta"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
