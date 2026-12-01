// Comprobante público de una venta — sin sesión, sin AppShell. Este es el
// link que se comparte por WhatsApp (ver shareSaleReceiptViaWhatsApp): la
// misma idea que la página "pedido.html" de Katálogo/Menú Digital, muestra
// el recibo en vivo en vez de tener que guardar un archivo en algún lado.
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { formatCurrencyAmount } from "@/data/markets";
import { convertToSecondaryAmount, formatSecondaryAmount } from "@/lib/exchangeRate";
import { buildSaleReceiptPdfBlob } from "@/lib/salesExport";
import { fetchPublicReceipt, getErrorMessage, type PublicReceipt } from "@/services/appData";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/recibo/$saleId")({ component: PublicReceiptPage });

function PublicReceiptPage() {
  const { saleId } = Route.useParams();
  const [receipt, setReceipt] = useState<PublicReceipt | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchPublicReceipt(saleId)
      .then((data) => active && setReceipt(data))
      .catch((err) => {
        if (!active) return;
        setError(getErrorMessage(err, "No se pudo cargar el comprobante."));
        setReceipt(null);
      });
    return () => {
      active = false;
    };
  }, [saleId]);

  const money = (n: number) =>
    receipt ? formatCurrencyAmount(n, { locale: receipt.company.locale, currencyCode: receipt.company.currencyCode }) : "";

  const handleDownloadPdf = async () => {
    if (!receipt) return;
    setIsDownloading(true);
    try {
      const blob = await buildSaleReceiptPdfBlob(
        {
          id: receipt.saleNumber,
          databaseId: receipt.id,
          date: new Date(receipt.saleDate).toLocaleDateString("es"),
          type: receipt.documentType,
          method: receipt.paymentMethod,
          customer: receipt.customerName,
          items: receipt.items.map((item) => ({
            productId: "",
            name: item.productName,
            qty: item.qty,
            price: item.unitPrice,
            variantLabel: item.variantLabel ?? undefined,
          })),
          subtotal: receipt.subtotal,
          igv: receipt.tax,
          total: receipt.total,
          exchangeRate: receipt.exchangeRate,
          exchangeRateCurrency: receipt.exchangeRateCurrency,
          balanceDue: receipt.balanceDue ?? undefined,
          paymentReference: receipt.paymentReference ?? undefined,
          notes: receipt.notes ?? undefined,
        },
        {
          businessName: receipt.company.name,
          fiscalIdLabel: receipt.company.fiscalIdLabel ?? undefined,
          sampleFiscalId: receipt.company.fiscalId ?? undefined,
          taxName: receipt.company.taxName ?? undefined,
          currencyCode: receipt.company.currencyCode,
          logoUrl: receipt.company.logoUrl ?? undefined,
        },
        money,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `recibo_${receipt.saleNumber}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsDownloading(false);
    }
  };

  const secondaryTotal =
    receipt?.exchangeRate && receipt.exchangeRateCurrency
      ? convertToSecondaryAmount(receipt.total, receipt.company.currencyCode, receipt.exchangeRate, receipt.exchangeRateCurrency)
      : null;

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <div className="w-full max-w-md">
        {receipt === undefined && (
          <Card>
            <CardContent className="p-6 text-center text-sm text-muted-foreground">
              Cargando comprobante...
            </CardContent>
          </Card>
        )}
        {receipt === null && (
          <Card>
            <CardContent className="space-y-2 p-6 text-center">
              <p className="text-sm text-muted-foreground">
                {error ?? "No se encontró este comprobante."}
              </p>
            </CardContent>
          </Card>
        )}
        {receipt && (
          <>
            <Card className="overflow-hidden rounded-2xl shadow-card">
              <div className="bg-brand-gradient px-6 py-5 text-center text-primary-foreground">
                {receipt.company.logoUrl && (
                  <img
                    src={receipt.company.logoUrl}
                    alt={receipt.company.name}
                    className="mx-auto mb-2 h-14 w-14 rounded-xl object-cover shadow-sm"
                  />
                )}
                <p className="text-lg font-black tracking-tight">{receipt.company.name}</p>
                {(receipt.company.fiscalIdLabel || receipt.company.fiscalId) && (
                  <p className="text-xs opacity-90">
                    {receipt.company.fiscalIdLabel} {receipt.company.fiscalId}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <Badge variant="soft" className="bg-white/20 text-primary-foreground">
                    {receipt.documentType}
                  </Badge>
                  <Badge variant="soft" className="bg-white/20 text-primary-foreground">
                    {receipt.paymentMethod}
                  </Badge>
                </div>
              </div>
              <CardContent className="space-y-4 p-6 text-sm">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-mono">{receipt.saleNumber}</span>
                  <span>{new Date(receipt.saleDate).toLocaleDateString("es")}</span>
                </div>
                <div className="rounded-xl bg-muted/50 p-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Cliente</span>
                    <span className="font-medium text-foreground">{receipt.customerName}</span>
                  </div>
                  {receipt.paymentReference && (
                    <div className="mt-1 flex justify-between">
                      <span className="text-muted-foreground">Referencia</span>
                      <span className="font-medium text-foreground">{receipt.paymentReference}</span>
                    </div>
                  )}
                  {receipt.notes && (
                    <div className="mt-2 border-t pt-2">
                      <span className="text-muted-foreground">Nota</span>
                      <p className="mt-0.5 whitespace-pre-wrap font-medium text-foreground">
                        {receipt.notes}
                      </p>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  {receipt.items.map((item, index) => (
                    <div
                      key={`${item.productName}-${index}`}
                      className="flex items-center justify-between gap-2 border-b border-dashed border-border/60 pb-2 last:border-0 last:pb-0"
                    >
                      <span className="text-foreground">
                        <span className="font-semibold text-primary">{item.qty}×</span> {item.productName}
                        {item.variantLabel && (
                          <span className="block text-xs text-muted-foreground">{item.variantLabel}</span>
                        )}
                      </span>
                      <span className="font-medium tabular-nums">{money(item.qty * item.unitPrice)}</span>
                    </div>
                  ))}
                </div>
                <div className="space-y-1 border-t pt-3 text-sm">
                  <div className="flex justify-between text-muted-foreground">
                    <span>Subtotal</span>
                    <span className="tabular-nums">{money(receipt.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-muted-foreground">
                    <span>{receipt.company.taxName || "Impuesto"}</span>
                    <span className="tabular-nums">{money(receipt.tax)}</span>
                  </div>
                  <div className="mt-2 flex items-end justify-between border-t pt-3">
                    <span className="text-sm font-semibold text-foreground">Total</span>
                    <span className="text-gradient text-2xl font-black tabular-nums">
                      {money(receipt.total)}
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
                </div>
              </CardContent>
            </Card>
            <Button
              variant="brand"
              className="mt-4 w-full"
              disabled={isDownloading}
              onClick={handleDownloadPdf}
            >
              <Download className="mr-1 h-4 w-4" /> {isDownloading ? "Generando..." : "Descargar PDF"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
