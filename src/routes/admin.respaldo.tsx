import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { Database, Download } from "lucide-react";
import { toast } from "sonner";
import { AdminShell } from "@/components/layout/AdminShell";
import { PageHeader } from "@/components/layout/PageHeader";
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
import {
  triggerPlatformFullBackup,
  getErrorMessage,
  type PlatformFullBackupResult,
} from "@/services/appData";

export const Route = createFileRoute("/admin/respaldo")({ component: RespaldoCompleto });

function humanSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function RespaldoCompleto() {
  const [isGenerating, setIsGenerating] = useState(false);
  const [last, setLast] = useState<PlatformFullBackupResult | null>(null);

  const handleGenerate = async () => {
    setIsGenerating(true);
    try {
      const result = await triggerPlatformFullBackup();
      setLast(result);
      // Descarga automática: el link firmado ya trae el nombre de archivo.
      const link = document.createElement("a");
      link.href = result.signedUrl;
      link.download = result.fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      toast.success(`Respaldo generado: ${result.companiesCount} empresas.`);
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo generar el respaldo."));
    } finally {
      setIsGenerating(false);
    }
  };

  const counts = last
    ? Object.entries(last.counts).sort((a, b) => b[1] - a[1])
    : [];

  return (
    <AdminShell>
      <PageHeader
        icon={Database}
        eyebrow="Plataforma"
        title="Respaldo Completo"
        description="Descarga un respaldo de TODAS las empresas (todas las tablas) en un solo archivo JSON. También queda una copia guardada en la nube."
        actions={
          <Button variant="brand" disabled={isGenerating} onClick={handleGenerate}>
            <Database className="mr-1 h-4 w-4" />
            {isGenerating ? "Generando..." : "Generar respaldo completo"}
          </Button>
        }
      />

      {last && (
        <Card className="mb-4 shadow-card">
          <CardContent className="grid grid-cols-2 gap-4 p-4 sm:grid-cols-4">
            <div>
              <p className="text-xs text-muted-foreground">Generado</p>
              <p className="mt-1 text-sm font-semibold">
                {new Date(last.generatedAt).toLocaleString("es")}
              </p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Empresas</p>
              <p className="mt-1 text-2xl font-black tracking-tight">{last.companiesCount}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Tamaño</p>
              <p className="mt-1 text-2xl font-black tracking-tight">
                {humanSize(last.sizeBytes)}
              </p>
            </div>
            <div className="flex items-end">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const link = document.createElement("a");
                  link.href = last.signedUrl;
                  link.download = last.fileName;
                  document.body.appendChild(link);
                  link.click();
                  document.body.removeChild(link);
                }}
              >
                <Download className="mr-1 h-3 w-3" /> Volver a descargar
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card className="shadow-card">
        <CardContent className="p-4">
          <p className="mb-2 text-sm font-semibold">
            {last ? "Filas por tabla (último respaldo)" : "Genera un respaldo para ver el detalle por tabla."}
          </p>
          {last && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Tabla</TableHead>
                  <TableHead className="text-right">Filas</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {counts.map(([table, count]) => (
                  <TableRow key={table}>
                    <TableCell className="font-mono text-xs">{table}</TableCell>
                    <TableCell className="text-right tabular-nums">{count}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </AdminShell>
  );
}
