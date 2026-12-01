import { createFileRoute, Link } from "@tanstack/react-router";
import { MessageCircle, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DemoGuardedButton } from "@/components/demo/DemoGuardedButton";
import { AppShell } from "@/components/layout/AppShell";
import { FallbackNotice } from "@/components/layout/FallbackNotice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { useCompanyCatalog } from "@/hooks/useCompanyCatalog";
import { useDemoSession } from "@/hooks/useDemoSession";
import { useSales } from "@/hooks/useSales";
import { convertToSecondaryAmount, formatSecondaryAmount } from "@/lib/exchangeRate";
import { shareSaleReceiptViaWhatsApp } from "@/lib/salesExport";
import { fetchProfileNames } from "@/services/appData";

export const Route = createFileRoute("/ventas/$id")({ component: VentaDetail });

function VentaDetail() {
  const { id } = Route.useParams();
  const { formatMoney, settings } = useBusinessSettings();
  const { session } = useDemoSession();
  const { customers } = useCompanyCatalog();
  const { findSale, isLoading, error, source } = useSales();
  const sale = findSale(id);
  const [profileNames, setProfileNames] = useState<Record<string, string>>({});
  const customerPhone = sale ? customers.find((c) => c.id === sale.customerId)?.phone || null : null;

  const handleShareWhatsApp = () => {
    if (!sale || !customerPhone) return;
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
  };

  useEffect(() => {
    if (!session?.companyId) return;
    void fetchProfileNames(session.companyId).then(setProfileNames);
  }, [session?.companyId]);
  const secondaryTotal =
    sale?.exchangeRate && sale.exchangeRateCurrency
      ? convertToSecondaryAmount(sale.total, settings.currencyCode, sale.exchangeRate, sale.exchangeRateCurrency)
      : null;

  return (
    <AppShell>
      <div className="mx-auto max-w-md">
        <FallbackNotice show={!!error && source === "demo-fallback"}>
          No se pudo leer Supabase todavía. Mostrando ventas de prueba.
        </FallbackNotice>
        {isLoading && (
          <Card>
            <CardContent className="p-6 text-center text-sm text-muted-foreground">
              Cargando comprobante...
            </CardContent>
          </Card>
        )}
        {!isLoading && !sale && (
          <Card>
            <CardContent className="space-y-4 p-6 text-center">
              <p className="text-sm text-muted-foreground">No se encontró esta venta.</p>
              <Link to="/ventas">
                <Button variant="outline">Volver</Button>
              </Link>
            </CardContent>
          </Card>
        )}
        {!isLoading && sale && (
          <>
            <Card
              id="receipt-print"
              className="animate-fade-up overflow-hidden rounded-2xl shadow-card"
            >
              <div className="bg-brand-gradient px-6 py-5 text-center text-primary-foreground">
                {settings.logoUrl && (
                  <img
                    src={settings.logoUrl}
                    alt={settings.businessName}
                    className="mx-auto mb-2 h-14 w-14 rounded-xl object-cover shadow-sm"
                  />
                )}
                <p className="text-lg font-black tracking-tight">{settings.businessName}</p>
                <p className="text-xs opacity-90">
                  {settings.fiscalIdLabel} {settings.sampleFiscalId}
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <Badge variant="soft" className="bg-white/20 text-primary-foreground">
                    {sale.type}
                  </Badge>
                  <Badge variant="soft" className="bg-white/20 text-primary-foreground">
                    {sale.method}
                  </Badge>
                </div>
              </div>
              <CardContent className="space-y-4 p-6 text-sm">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-mono">{sale.id}</span>
                  <span>{sale.date}</span>
                </div>
                <div className="rounded-xl bg-muted/50 p-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Cliente</span>
                    <span className="font-medium text-foreground">{sale.customer}</span>
                  </div>
                  <div className="mt-1 flex justify-between">
                    <span className="text-muted-foreground">Método</span>
                    <span className="font-medium text-foreground">{sale.method}</span>
                  </div>
                  {sale.paymentReference && (
                    <div className="mt-1 flex justify-between">
                      <span className="text-muted-foreground">Referencia</span>
                      <span className="font-medium text-foreground">{sale.paymentReference}</span>
                    </div>
                  )}
                  {sale.orderNumber && (
                    <div className="mt-1 flex justify-between">
                      <span className="text-muted-foreground">Pedido</span>
                      <span className="font-medium text-foreground">{sale.orderNumber}</span>
                    </div>
                  )}
                  {sale.notes && (
                    <div className="mt-2 border-t pt-2">
                      <span className="text-muted-foreground">Nota</span>
                      <p className="mt-0.5 whitespace-pre-wrap font-medium text-foreground">
                        {sale.notes}
                      </p>
                    </div>
                  )}
                  {sale.sellerId && (
                    <div className="mt-1 flex justify-between">
                      <span className="text-muted-foreground">Vendedor</span>
                      <span className="font-medium text-foreground">
                        {profileNames[sale.sellerId] ?? "—"}
                      </span>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  {sale.items.map((item) => (
                    <div
                      key={`${sale.id}-${item.productId}-${item.variantLabel ?? ""}-${item.name}`}
                      className="flex items-center justify-between gap-2 border-b border-dashed border-border/60 pb-2 last:border-0 last:pb-0"
                    >
                      <span className="text-foreground">
                        <span className="font-semibold text-primary">{item.qty}×</span> {item.name}
                        {item.variantLabel && (
                          <span className="block text-xs text-muted-foreground">
                            {item.variantLabel}
                          </span>
                        )}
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
                    <span className="tabular-nums">{formatMoney(sale.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>{settings.taxName}</span>
                    <span className="tabular-nums">{formatMoney(sale.igv)}</span>
                  </div>
                  <div className="mt-2 flex items-end justify-between border-t pt-3">
                    <span className="text-sm font-semibold text-foreground">
                      Total{secondaryTotal ? ` (${settings.currencyCode})` : ""}
                    </span>
                    <span className="text-gradient text-2xl font-black tabular-nums">
                      {formatMoney(sale.total)}
                    </span>
                  </div>
                  {secondaryTotal && (
                    <div className="flex items-end justify-between">
                      <span className="text-sm font-semibold text-foreground">
                        Total ({secondaryTotal.label})
                      </span>
                      <span className="text-lg font-bold tabular-nums">
                        {formatSecondaryAmount(secondaryTotal)?.replace("≈ ", "")}
                      </span>
                    </div>
                  )}
                  {secondaryTotal && (
                    <p className="text-right text-xs text-muted-foreground">
                      Tasa {sale.exchangeRateCurrency}: {sale.exchangeRate!.toFixed(2)} Bs
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
            <div className="mt-4 flex gap-2">
              <Link to="/ventas" className="flex-1">
                <Button variant="outline" className="w-full">
                  Volver
                </Button>
              </Link>
              <DemoGuardedButton
                variant="outline"
                className="flex-1"
                onAllowedClick={() => window.print()}
              >
                <Printer className="mr-1 h-4 w-4" /> Imprimir
              </DemoGuardedButton>
              <DemoGuardedButton
                variant="brand"
                className="flex-1"
                disabled={!customerPhone}
                title={customerPhone ? undefined : "El cliente no tiene teléfono registrado"}
                onAllowedClick={handleShareWhatsApp}
              >
                <MessageCircle className="mr-1 h-4 w-4" /> WhatsApp
              </DemoGuardedButton>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
