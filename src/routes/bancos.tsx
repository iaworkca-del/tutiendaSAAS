import { createFileRoute } from "@tanstack/react-router";
import { Fragment, useCallback, useEffect, useState } from "react";
import { ArrowDownCircle, ArrowUpCircle, CheckCircle2, Circle, Landmark, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { useCurrentLocation } from "@/hooks/useCurrentLocation";
import { useDemoSession } from "@/hooks/useDemoSession";
import { useExchangeRate } from "@/hooks/useExchangeRate";
import { usePaymentMethods } from "@/hooks/usePaymentMethods";
import { blockDemoAction } from "@/lib/demoMode";
import { convertToSecondaryAmount, formatSecondaryAmount } from "@/lib/exchangeRate";
import {
  createBankAccount,
  createBankMovement,
  deleteBankAccount,
  deleteBankMovement,
  deletePaymentMethodAccount,
  fetchBankAccounts,
  fetchBankMovements,
  fetchPaymentMethodAccounts,
  fetchProfileNames,
  setBankMovementReconciled,
  setPaymentMethodAccount,
  updateBankAccount,
  getErrorMessage,
  type BankAccount,
  type BankAccountKind,
  type BankMovement,
  type PaymentMethodAccount,
} from "@/services/appData";

export const Route = createFileRoute("/bancos")({ component: Bancos });

const KIND_LABELS: Record<BankAccountKind, string> = {
  bank: "Cuenta bancaria",
  mobile_payment: "Pago móvil",
  other: "Otra",
};

function Bancos() {
  const { formatMoney, settings } = useBusinessSettings();
  const { isDemo, session } = useDemoSession();
  const exchangeRate = useExchangeRate();
  const showSecondary = settings.countryCode === "VE" && exchangeRate.rate != null;
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [movements, setMovements] = useState<BankMovement[]>([]);
  const [movLoading, setMovLoading] = useState(false);
  const [profileNames, setProfileNames] = useState<Record<string, string>>({});
  const nameOf = (id?: string | null) => (id ? (profileNames[id] ?? "—") : "—");

  const [accountDialog, setAccountDialog] = useState(false);
  const [editingAccount, setEditingAccount] = useState<BankAccount | null>(null);
  const [aName, setAName] = useState("");
  const [aBank, setABank] = useState("");
  const [aNumber, setANumber] = useState("");
  const [aKind, setAKind] = useState<BankAccountKind>("bank");
  const [aCurrency, setACurrency] = useState("USD");
  const [aOpening, setAOpening] = useState("0");
  const [savingAccount, setSavingAccount] = useState(false);

  const [movDialog, setMovDialog] = useState(false);
  const [mDirection, setMDirection] = useState<"in" | "out">("in");
  const [mAmount, setMAmount] = useState("");
  const [mConcept, setMConcept] = useState("");
  const [mReference, setMReference] = useState("");
  const [savingMovement, setSavingMovement] = useState(false);

  // Cuentas asignadas por forma de pago, por sucursal.
  const { locations } = useCurrentLocation();
  const { activeMethods } = usePaymentMethods(settings.countryCode);
  const activeLocations = locations.filter((l) => l.isActive !== false);
  const [pmaLocationId, setPmaLocationId] = useState<string>("");
  const [paymentMethodAccounts, setPaymentMethodAccounts] = useState<PaymentMethodAccount[]>([]);
  const [savingMethod, setSavingMethod] = useState<string | null>(null);

  useEffect(() => {
    if (!pmaLocationId && activeLocations.length) setPmaLocationId(activeLocations[0].id);
  }, [activeLocations, pmaLocationId]);

  const reloadPaymentMethodAccounts = useCallback(async () => {
    try {
      setPaymentMethodAccounts(await fetchPaymentMethodAccounts(session?.companyId));
    } catch {
      setPaymentMethodAccounts([]);
    }
  }, [session?.companyId]);

  useEffect(() => {
    void reloadPaymentMethodAccounts();
  }, [reloadPaymentMethodAccounts]);

  const NO_ACCOUNT_MAPPING = "__none__";

  const handleAssignMethodAccount = async (paymentMethod: string, accountId: string) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!session || !pmaLocationId) return;
    setSavingMethod(paymentMethod);
    try {
      if (accountId === NO_ACCOUNT_MAPPING) {
        const existing = paymentMethodAccounts.find(
          (pma) => pma.locationId === pmaLocationId && pma.paymentMethod === paymentMethod,
        );
        if (existing) await deletePaymentMethodAccount(existing.id);
      } else {
        await setPaymentMethodAccount(session, {
          locationId: pmaLocationId,
          paymentMethod,
          accountId,
        });
      }
      await reloadPaymentMethodAccounts();
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo guardar la asignación."));
    } finally {
      setSavingMethod(null);
    }
  };

  const reload = useCallback(async () => {
    setIsLoading(true);
    try {
      setAccounts(await fetchBankAccounts(session?.companyId));
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudieron cargar las cuentas."));
    } finally {
      setIsLoading(false);
    }
  }, [session?.companyId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!session?.companyId) return;
    void fetchProfileNames(session.companyId).then(setProfileNames);
  }, [session?.companyId]);

  const loadMovements = useCallback(async (accountId: string) => {
    setMovLoading(true);
    try {
      setMovements(await fetchBankMovements(accountId));
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudieron cargar los movimientos."));
    } finally {
      setMovLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId) void loadMovements(selectedId);
    else setMovements([]);
  }, [selectedId, loadMovements]);

  const selectedAccount = accounts.find((a) => a.id === selectedId) ?? null;

  const openNewAccount = () => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    setEditingAccount(null);
    setAName("");
    setABank("");
    setANumber("");
    setAKind("bank");
    setACurrency(settings.currencyCode || "USD");
    setAOpening("0");
    setAccountDialog(true);
  };

  const openEditAccount = (account: BankAccount) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    setEditingAccount(account);
    setAName(account.name);
    setABank(account.bankName ?? "");
    setANumber(account.accountNumber ?? "");
    setAKind(account.kind);
    setACurrency(account.currency);
    setAOpening(String(account.openingBalance));
    setAccountDialog(true);
  };

  const handleSaveAccount = async () => {
    if (!session) return;
    if (!aName.trim()) {
      toast.error("Ponle un nombre a la cuenta.");
      return;
    }
    const opening = Number(aOpening);
    if (!Number.isFinite(opening)) {
      toast.error("El saldo inicial debe ser un número.");
      return;
    }
    setSavingAccount(true);
    try {
      if (editingAccount) {
        await updateBankAccount(editingAccount.id, {
          name: aName,
          bankName: aBank || null,
          accountNumber: aNumber || null,
          kind: aKind,
          currency: aCurrency,
          openingBalance: opening,
        });
        toast.success("Cuenta actualizada.");
      } else {
        await createBankAccount(session, {
          name: aName,
          bankName: aBank,
          accountNumber: aNumber,
          kind: aKind,
          currency: aCurrency,
          openingBalance: opening,
        });
        toast.success("Cuenta creada.");
      }
      setAccountDialog(false);
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo guardar la cuenta."));
    } finally {
      setSavingAccount(false);
    }
  };

  const handleDeactivateAccount = async (account: BankAccount) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!window.confirm(`¿Eliminar la cuenta "${account.name}"? No se borra su historial.`)) return;
    try {
      await deleteBankAccount(account.id);
      toast.success("Cuenta eliminada.");
      if (selectedId === account.id) setSelectedId(null);
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo eliminar la cuenta."));
    }
  };

  const openNewMovement = (direction: "in" | "out") => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    setMDirection(direction);
    setMAmount("");
    setMConcept("");
    setMReference("");
    setMovDialog(true);
  };

  const handleSaveMovement = async () => {
    if (!session || !selectedAccount) return;
    const amount = Number(mAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("Ingresa un monto válido.");
      return;
    }
    setSavingMovement(true);
    try {
      await createBankMovement(session, {
        accountId: selectedAccount.id,
        direction: mDirection,
        amount,
        concept: mConcept,
        reference: mReference,
        exchangeRate: settings.countryCode === "VE" ? exchangeRate.rate : null,
        exchangeRateCurrency: settings.countryCode === "VE" ? exchangeRate.currencyLabel : null,
      });
      toast.success("Movimiento registrado.");
      setMovDialog(false);
      await reload();
      await loadMovements(selectedAccount.id);
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo registrar el movimiento."));
    } finally {
      setSavingMovement(false);
    }
  };

  const toggleReconciled = async (movement: BankMovement) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    try {
      await setBankMovementReconciled(movement.id, !movement.reconciled);
      setMovements((current) =>
        current.map((m) =>
          m.id === movement.id
            ? { ...m, reconciled: !m.reconciled, reconciledAt: !m.reconciled ? new Date().toISOString() : null }
            : m,
        ),
      );
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo actualizar la conciliación."));
    }
  };

  const handleDeleteMovement = async (movement: BankMovement) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!window.confirm("¿Eliminar este movimiento manual?")) return;
    try {
      await deleteBankMovement(movement.id);
      toast.success("Movimiento eliminado.");
      await reload();
      if (selectedAccount) await loadMovements(selectedAccount.id);
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo eliminar el movimiento."));
    }
  };

  const pendingCount = movements.filter((m) => !m.reconciled).length;

  return (
    <AppShell>
      <PageHeader
        eyebrow="Finanzas"
        icon={Landmark}
        title="Bancos"
        description="Cuentas, saldos y conciliación de movimientos."
        actions={
          <Button variant="brand" onClick={openNewAccount}>
            <Plus className="mr-1 h-4 w-4" /> Nueva cuenta
          </Button>
        }
      />

      {!isLoading && accounts.length === 0 && (
        <Card>
          <CardContent className="p-4">
            <EmptyState
              emoji="🏦"
              title="Sin cuentas registradas"
              description="Crea tu primera cuenta bancaria o de pago móvil para llevar su saldo."
            />
          </CardContent>
        </Card>
      )}

      {accounts.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {accounts.map((account) => (
            <Fragment key={account.id}>
            <Card
              className={`cursor-pointer transition ${selectedId === account.id ? "ring-2 ring-primary" : ""}`}
              onClick={() =>
                setSelectedId((current) => (current === account.id ? null : account.id))
              }
            >
              <CardContent className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{account.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {account.bankName || KIND_LABELS[account.kind]}
                      {account.accountNumber ? ` · ${account.accountNumber}` : ""}
                    </p>
                  </div>
                  <Badge variant="soft">{KIND_LABELS[account.kind]}</Badge>
                </div>
                <p className="text-2xl font-black tabular-nums">
                  {formatMoney(account.balance)}{" "}
                  <span className="text-sm font-medium text-muted-foreground">
                    {account.currency}
                  </span>
                </p>
                {showSecondary &&
                  (() => {
                    const secondary = convertToSecondaryAmount(
                      account.balance,
                      account.currency,
                      exchangeRate.rate as number,
                      exchangeRate.currencyLabel,
                    );
                    return secondary ? (
                      <p className="text-xs text-muted-foreground">
                        {formatSecondaryAmount(secondary)}
                      </p>
                    ) : null;
                  })()}
                <div className="flex justify-end gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={(event) => {
                      event.stopPropagation();
                      openEditAccount(account);
                    }}
                  >
                    Editar
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={(event) => {
                      event.stopPropagation();
                      void handleDeactivateAccount(account);
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>

            {selectedId === account.id && (
              <Card className="col-span-full">
                <CardContent className="p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold">{account.name} — movimientos</p>
                      {pendingCount > 0 && (
                        <p className="text-xs text-muted-foreground">
                          {pendingCount} movimiento{pendingCount === 1 ? "" : "s"} sin conciliar.
                        </p>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <Button variant="outline" onClick={() => openNewMovement("in")}>
                        <ArrowDownCircle className="mr-1 h-4 w-4 text-green-600" /> Depósito
                      </Button>
                      <Button variant="outline" onClick={() => openNewMovement("out")}>
                        <ArrowUpCircle className="mr-1 h-4 w-4 text-destructive" /> Retiro
                      </Button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Fecha</TableHead>
                          <TableHead>Concepto</TableHead>
                          <TableHead>Referencia</TableHead>
                          <TableHead>Registrado por</TableHead>
                          <TableHead className="text-right">Monto</TableHead>
                          <TableHead className="text-center">Conciliado</TableHead>
                          <TableHead></TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {movLoading && (
                          <TableRow>
                            <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                              Cargando movimientos...
                            </TableCell>
                          </TableRow>
                        )}
                        {!movLoading && movements.length === 0 && (
                          <TableRow>
                            <TableCell colSpan={7}>
                              <EmptyState
                                emoji="📄"
                                title="Sin movimientos"
                                description="Aún no hay movimientos registrados en esta cuenta."
                              />
                            </TableCell>
                          </TableRow>
                        )}
                        {!movLoading &&
                          movements.map((movement) => (
                            <TableRow key={movement.id}>
                              <TableCell className="text-xs text-muted-foreground">
                                {new Date(movement.createdAt).toLocaleDateString(settings.locale)}
                              </TableCell>
                              <TableCell>{movement.concept}</TableCell>
                              <TableCell className="text-muted-foreground">
                                {movement.reference || "—"}
                              </TableCell>
                              <TableCell className="text-muted-foreground">
                                {nameOf(movement.createdBy)}
                              </TableCell>
                              <TableCell
                                className={`text-right font-medium tabular-nums ${
                                  movement.direction === "in" ? "text-green-600" : "text-destructive"
                                }`}
                              >
                                {movement.direction === "in" ? "+" : "-"}
                                {formatMoney(movement.amount)}
                                {movement.exchangeRate != null &&
                                  (() => {
                                    const secondary = convertToSecondaryAmount(
                                      movement.amount,
                                      account.currency,
                                      movement.exchangeRate as number,
                                      movement.exchangeRateCurrency ?? "Bs",
                                    );
                                    return secondary ? (
                                      <span className="block text-xs font-normal text-muted-foreground">
                                        {formatSecondaryAmount(secondary)}
                                      </span>
                                    ) : null;
                                  })()}
                              </TableCell>
                              <TableCell className="text-center">
                                <button
                                  type="button"
                                  onClick={() => void toggleReconciled(movement)}
                                  className="inline-flex items-center justify-center"
                                  title={
                                    movement.reconciled
                                      ? "Marcar como pendiente"
                                      : "Marcar como conciliado"
                                  }
                                >
                                  {movement.reconciled ? (
                                    <CheckCircle2 className="h-5 w-5 text-green-600" />
                                  ) : (
                                    <Circle className="h-5 w-5 text-muted-foreground" />
                                  )}
                                </button>
                              </TableCell>
                              <TableCell>
                                {!movement.saleId && !movement.purchaseId && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                                    onClick={() => void handleDeleteMovement(movement)}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                )}
                              </TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            )}
          </Fragment>
          ))}
        </div>
      )}

      {accounts.length > 0 && activeLocations.length > 0 && (
        <Card className="mt-4">
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold">Cuentas por forma de pago</p>
                <p className="text-xs text-muted-foreground">
                  Al cobrar en el POS, o al completar y facturar un Pedido, la venta se acredita
                  sola a la cuenta que asignes aquí.
                </p>
              </div>
              {activeLocations.length > 1 && (
                <Select value={pmaLocationId} onValueChange={setPmaLocationId}>
                  <SelectTrigger className="w-48">
                    <SelectValue placeholder="Sucursal" />
                  </SelectTrigger>
                  <SelectContent>
                    {activeLocations.map((loc) => (
                      <SelectItem key={loc.id} value={loc.id}>
                        {loc.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <div className="space-y-2">
              {activeMethods.map((method) => {
                const current = paymentMethodAccounts.find(
                  (pma) => pma.locationId === pmaLocationId && pma.paymentMethod === method.label,
                );
                return (
                  <div
                    key={method.id}
                    className="flex items-center justify-between gap-2 rounded-lg border p-2.5"
                  >
                    <span className="text-sm font-medium">{method.label}</span>
                    <Select
                      value={current?.accountId ?? NO_ACCOUNT_MAPPING}
                      disabled={savingMethod === method.label}
                      onValueChange={(value) => void handleAssignMethodAccount(method.label, value)}
                    >
                      <SelectTrigger className="w-56">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NO_ACCOUNT_MAPPING}>Sin asignar (preguntar)</SelectItem>
                        {accounts.map((account) => (
                          <SelectItem key={account.id} value={account.id}>
                            {account.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Crear / editar cuenta */}
      <Dialog open={accountDialog} onOpenChange={setAccountDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingAccount ? "Editar cuenta" : "Nueva cuenta"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Nombre</Label>
              <Input
                value={aName}
                onChange={(event) => setAName(event.target.value)}
                placeholder="Ej. Banesco Principal"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label>Tipo</Label>
                <Select value={aKind} onValueChange={(v) => setAKind(v as BankAccountKind)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(KIND_LABELS).map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Moneda</Label>
                <Input value={aCurrency} onChange={(event) => setACurrency(event.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Banco (opcional)</Label>
              <Input value={aBank} onChange={(event) => setABank(event.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>N° de cuenta / teléfono (opcional)</Label>
              <Input value={aNumber} onChange={(event) => setANumber(event.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>Saldo inicial</Label>
              <Input
                type="number"
                step="0.01"
                value={aOpening}
                onChange={(event) => setAOpening(event.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="brand" disabled={savingAccount} onClick={handleSaveAccount}>
              {savingAccount ? "Guardando..." : "Guardar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Nuevo movimiento manual */}
      <Dialog open={movDialog} onOpenChange={setMovDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{mDirection === "in" ? "Registrar depósito" : "Registrar retiro"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Monto</Label>
              <Input
                type="number"
                step="0.01"
                min={0}
                value={mAmount}
                onChange={(event) => setMAmount(event.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Concepto</Label>
              <Input
                value={mConcept}
                onChange={(event) => setMConcept(event.target.value)}
                placeholder={mDirection === "in" ? "Ej. Depósito de caja" : "Ej. Pago a proveedor"}
              />
            </div>
            <div className="space-y-1">
              <Label>Referencia (opcional)</Label>
              <Input value={mReference} onChange={(event) => setMReference(event.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="brand" disabled={savingMovement} onClick={handleSaveMovement}>
              {savingMovement ? "Guardando..." : "Guardar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
