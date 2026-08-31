import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Banknote, CreditCard, History, Upload } from "lucide-react";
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
import { useDemoSession } from "@/hooks/useDemoSession";
import { usePaymentMethods } from "@/hooks/usePaymentMethods";
import { blockDemoAction } from "@/lib/demoMode";
import {
  fetchReceivables,
  fetchSalePayments,
  registerSalePayment,
  type SalePayment,
  getErrorMessage,
} from "@/services/appData";
import type { Sale } from "@/types";

export const Route = createFileRoute("/cuentasporcobrar/")({ component: CuentasPorCobrar });

function CuentasPorCobrar() {
  const { formatMoney, settings } = useBusinessSettings();
  const { isDemo, session, isReady } = useDemoSession();
  const { activeMethods } = usePaymentMethods(settings.countryCode);
  const [sales, setSales] = useState<Sale[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [paying, setPaying] = useState<Sale | null>(null);
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("");
  const [notes, setNotes] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [history, setHistory] = useState<Sale | null>(null);
  const [payments, setPayments] = useState<SalePayment[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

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

  const totalOwed = useMemo(() => sales.reduce((sum, sale) => sum + (sale.balanceDue ?? 0), 0), [sales]);
  const customerCount = useMemo(
    () => new Set(sales.map((sale) => sale.customerId ?? sale.customer)).size,
    [sales],
  );

  const openPay = (sale: Sale) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    setPaying(sale);
    setAmount(String(sale.balanceDue ?? 0));
    setPaymentMethod(activeMethods.find((m) => m.label !== "Crédito")?.label ?? activeMethods[0]?.label ?? "");
    setNotes("");
  };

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
    setIsSaving(true);
    try {
      await registerSalePayment(paying.databaseId ?? paying.id, value, paymentMethod, notes);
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
                      <TableCell className="font-mono">{sale.id}</TableCell>
                      <TableCell>{sale.date}</TableCell>
                      <TableCell>{sale.customer}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMoney(sale.total)}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums text-destructive">
                        {formatMoney(sale.balanceDue ?? 0)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="outline" onClick={() => void openHistory(sale)}>
                            <History className="mr-1 h-3 w-3" /> Abonos
                          </Button>
                          <Button size="sm" variant="brand" onClick={() => openPay(sale)}>
                            <Banknote className="mr-1 h-3 w-3" /> Registrar abono
                          </Button>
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
    </AppShell>
  );
}
