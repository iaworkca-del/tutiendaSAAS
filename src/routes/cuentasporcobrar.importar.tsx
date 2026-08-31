import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { blockDemoAction } from "@/lib/demoMode";
import { parseReceivableFile, type ParsedReceivableFile } from "@/lib/receivablesImport";
import { getErrorMessage, importReceivables } from "@/services/appData";

export const Route = createFileRoute("/cuentasporcobrar/importar")({
  component: ImportarCuentasPorCobrar,
});

interface FileResult extends ParsedReceivableFile {
  fileName: string;
}

function ImportarCuentasPorCobrar() {
  const navigate = useNavigate();
  const { formatMoney } = useBusinessSettings();
  const { isDemo, session } = useDemoSession();
  const { customers } = useCompanyCatalog();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [results, setResults] = useState<FileResult[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [done, setDone] = useState<{ created: number } | null>(null);

  const existingNames = new Set(customers.map((c) => c.name.trim().toLowerCase()));

  const handleFiles = async (fileArray: File[]) => {
    setIsParsing(true);
    try {
      const XLSX = await import("xlsx");
      const parsed: FileResult[] = [];
      for (const file of fileArray) {
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, { type: "array" });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "" });
        parsed.push({ ...parseReceivableFile(rows), fileName: file.name });
      }
      setResults((current) => [...current, ...parsed]);
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudieron leer los archivos."));
    } finally {
      setIsParsing(false);
    }
  };

  const validResults = results.filter((r) => r.ok);
  const totalReceipts = validResults.reduce((sum, r) => sum + r.items.length, 0);
  const totalAmount = validResults.reduce(
    (sum, r) => sum + r.items.reduce((s, it) => s + it.amount, 0),
    0,
  );

  const handleImport = async () => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!session) return;
    const flatItems = validResults.flatMap((r) =>
      r.items.map((item) => ({ customerName: r.clientName, reference: item.reference, amount: item.amount })),
    );
    if (!flatItems.length) return;
    setIsImporting(true);
    setProgress({ done: 0, total: flatItems.length });
    try {
      // importReceivables procesa todo internamente; mostramos progreso simulado
      // por lotes pequeños para no bloquear la UI sin cambiar la firma del service.
      const created = await importReceivables(session, flatItems);
      setProgress({ done: flatItems.length, total: flatItems.length });
      setDone({ created });
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo completar la importación."));
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <AppShell>
      <PageHeader
        eyebrow="Contactos"
        icon={Upload}
        title="Importar cuentas por cobrar"
        description="Sube los archivos de saldo pendiente por cliente (uno o varios a la vez)."
      />

      {!done && (
        <Card>
          <CardContent className="space-y-4 p-6">
            <div
              className="cursor-pointer rounded-2xl border-2 border-dashed border-border p-10 text-center transition hover:border-primary/50"
              onClick={() => fileInputRef.current?.click()}
            >
              <FileSpreadsheet className="mx-auto h-10 w-10 text-muted-foreground" />
              <p className="mt-3 font-medium">Haz clic para elegir uno o varios archivos</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Un archivo por cliente, con columnas Tipo, Asunto y "por pagar" (exportación de
                cuentas por cobrar tipo Loyverse).
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                multiple
                className="hidden"
                onChange={(event) => {
                  const files = event.target.files ? Array.from(event.target.files) : [];
                  if (files.length) void handleFiles(files);
                  event.target.value = "";
                }}
              />
            </div>
            {isParsing && <p className="text-sm text-muted-foreground">Leyendo archivos...</p>}

            {results.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2 text-sm">
                  <Badge variant="success">
                    {validResults.length} cliente{validResults.length === 1 ? "" : "s"} · {totalReceipts}{" "}
                    recibo{totalReceipts === 1 ? "" : "s"} · {formatMoney(totalAmount)}
                  </Badge>
                  {results.some((r) => !r.ok) && (
                    <Badge variant="destructive">
                      {results.filter((r) => !r.ok).length} archivo(s) con error
                    </Badge>
                  )}
                </div>
                <div className="max-h-96 overflow-auto rounded-xl border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Archivo</TableHead>
                        <TableHead>Cliente</TableHead>
                        <TableHead>Recibos</TableHead>
                        <TableHead className="text-right">Total detectado</TableHead>
                        <TableHead>Estado</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {results.map((r, index) => {
                        const detectedTotal = r.items.reduce((s, it) => s + it.amount, 0);
                        const mismatch =
                          r.ok && r.declaredTotal > 0 && Math.abs(detectedTotal - r.declaredTotal) > 0.05;
                        const isNewCustomer = r.ok && !existingNames.has(r.clientName.trim().toLowerCase());
                        return (
                          <TableRow key={index}>
                            <TableCell className="text-xs text-muted-foreground">{r.fileName}</TableCell>
                            <TableCell className="font-medium">
                              {r.clientName || "—"}
                              {isNewCustomer && (
                                <Badge variant="soft" className="ml-2 text-[10px]">
                                  Cliente nuevo
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell>{r.items.length}</TableCell>
                            <TableCell className="text-right">
                              {formatMoney(detectedTotal)}
                              {mismatch && (
                                <span className="ml-1 text-[10px] text-destructive">
                                  (archivo dice {formatMoney(r.declaredTotal)})
                                </span>
                              )}
                            </TableCell>
                            <TableCell>
                              {r.ok ? (
                                <Badge variant="success">Listo</Badge>
                              ) : (
                                <span className="flex items-center gap-1 text-xs text-destructive">
                                  <AlertTriangle className="h-3.5 w-3.5" /> {r.error}
                                </span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" onClick={() => setResults([])}>
                    Limpiar
                  </Button>
                  <Button
                    variant="brand"
                    disabled={isImporting || validResults.length === 0}
                    onClick={handleImport}
                  >
                    {isImporting
                      ? `Importando ${progress.done}/${progress.total}...`
                      : `Importar ${totalReceipts} recibo${totalReceipts === 1 ? "" : "s"}`}
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {done && (
        <Card>
          <CardContent className="space-y-4 p-8 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-green-600" />
            <p className="text-lg font-semibold">¡Importación completada!</p>
            <p className="text-sm text-muted-foreground">
              {done.created} cuenta{done.created === 1 ? "" : "s"} por cobrar creada
              {done.created === 1 ? "" : "s"}.
            </p>
            <Button variant="brand" onClick={() => navigate({ to: "/cuentasporcobrar" })}>
              Ver Cuentas por Cobrar
            </Button>
          </CardContent>
        </Card>
      )}
    </AppShell>
  );
}
