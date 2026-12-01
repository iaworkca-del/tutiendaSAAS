import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Copy, Lock, Plus, Settings, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { DemoGuardedButton } from "@/components/demo/DemoGuardedButton";
import { AppShell } from "@/components/layout/AppShell";
import { PageHeader } from "@/components/layout/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getMarketByCountryCode } from "@/data/markets";
import { PAYMENT_METHOD_KIND_LABELS } from "@/data/paymentMethods";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { useDemoSession } from "@/hooks/useDemoSession";
import { useExchangeRate } from "@/hooks/useExchangeRate";
import { usePaymentMethods } from "@/hooks/usePaymentMethods";
import { EXCHANGE_RATE_SOURCE_LABELS, type ExchangeRateSource } from "@/lib/exchangeRate";
import { blockDemoAction } from "@/lib/demoMode";
import { initializeSession } from "@/lib/demoAuth";
import { saveBusinessSettings } from "@/lib/businessSettings";
import { getAllBusinessProfiles, DEFAULT_BUSINESS_TYPE } from "@/lib/businessProfiles";
import {
  deleteExternalCatalogLink,
  fetchCompanyProfile,
  fetchExternalCatalogLinks,
  importExternalCatalog,
  mapCompanyToBusinessSettings,
  setExternalCatalogLinkActive,
  setIvaEnabled,
  setPosReorderEnabled,
  updateCompanySettings,
  upsertExternalCatalogLink,
  getErrorMessage,
  type ExternalCatalogLink,
  type ExternalCatalogSource,
} from "@/services/appData";

const EXTERNAL_SOURCE_LABELS: Record<ExternalCatalogSource, string> = {
  katalogo_digital: "Katálogo Digital",
  menu_digital: "Menú Digital",
};

// Ambas fuentes soportan "Importar productos" (trae el catálogo existente,
// UNA vez, y lo deja vinculado). Para Menú Digital, después de esa primera
// importación el flujo se invierte: Tu Tienda pasa a ser la fuente de verdad
// y cada alta/edición de producto se sincroniza automáticamente hacia allá
// (sync-product-to-external) — por eso el aviso debajo del botón.
const SUPPORTS_CATALOG_IMPORT: Record<ExternalCatalogSource, boolean> = {
  katalogo_digital: true,
  menu_digital: true,
};

function generateWebhookSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const Route = createFileRoute("/configuracion")({ component: Configuracion });

function Configuracion() {
  const { settings } = useBusinessSettings();
  const { isDemo, session, isReady } = useDemoSession();
  const [businessName, setBusinessName] = useState(settings.businessName);
  const [countryCode, setCountryCode] = useState(settings.countryCode);
  const [fiscalId, setFiscalId] = useState("");
  const [address, setAddress] = useState("");
  const [phone, setPhone] = useState(session?.phone ?? "");
  const [businessType, setBusinessType] = useState(settings.businessType ?? DEFAULT_BUSINESS_TYPE);
  const [customPaymentMethod, setCustomPaymentMethod] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const selectedMarket = getMarketByCountryCode(countryCode);
  const { activeMethods, addCustom, catalog, setStoreActive } = usePaymentMethods(countryCode);
  const exchangeRate = useExchangeRate();
  const [manualRateInput, setManualRateInput] = useState("");
  const activePaymentMethodIds = useMemo(
    () => new Set(activeMethods.map((method) => method.id)),
    [activeMethods],
  );

  const [externalLinks, setExternalLinks] = useState<ExternalCatalogLink[]>([]);
  const [linkFormSource, setLinkFormSource] = useState<ExternalCatalogSource | null>(null);
  const [linkBusinessId, setLinkBusinessId] = useState("");
  const [linkSlug, setLinkSlug] = useState("");
  const [savingLink, setSavingLink] = useState(false);
  const [revealSecret, setRevealSecret] = useState<string | null>(null);
  const [importingSource, setImportingSource] = useState<ExternalCatalogSource | null>(null);

  // Load the company's real profile (empty fields stay empty; market samples are
  // only used as input placeholders, never as fake values).
  useEffect(() => {
    if (!isReady || !session?.companyId) return;
    let active = true;
    void fetchCompanyProfile(session.companyId)
      .then((profile) => {
        if (!active) return;
        setBusinessName(profile.name || settings.businessName);
        if (profile.countryCode) setCountryCode(profile.countryCode);
        setFiscalId(profile.fiscalId);
        setAddress(profile.address);
        setPhone(profile.phone || session?.phone || "");
      })
      .catch(() => {
        /* keep defaults on error */
      });
    return () => {
      active = false;
    };
  }, [isReady, session?.companyId, session?.phone, settings.businessName]);

  useEffect(() => {
    if (settings.businessType) setBusinessType(settings.businessType);
  }, [settings.businessType]);

  useEffect(() => {
    if (!isReady || !session?.companyId) return;
    void fetchExternalCatalogLinks(session.companyId).then(setExternalLinks).catch(() => {});
  }, [isReady, session?.companyId]);

  useEffect(() => {
    setManualRateInput(exchangeRate.manualRate != null ? String(exchangeRate.manualRate) : "");
  }, [exchangeRate.manualRate]);

  const handleExchangeRateSourceChange = (source: ExchangeRateSource) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    exchangeRate.setSource(source);
  };

  const handleSaveManualRate = () => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    const value = Number(manualRateInput.replace(",", "."));
    if (!Number.isFinite(value) || value <= 0) {
      toast.error("Ingresa una tasa válida (mayor a 0).");
      return;
    }
    exchangeRate.setManualRate(value);
    toast.success("Tasa manual guardada.");
  };

  const handleToggleIva = async (checked: boolean) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!session?.companyId) return;
    try {
      await setIvaEnabled(session.companyId, checked);
      saveBusinessSettings({ ivaEnabled: checked });
      await initializeSession();
      toast.success(checked ? "IVA activado." : "IVA desactivado: las ventas no cobrarán impuesto.");
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo cambiar el IVA."));
    }
  };

  const handleTogglePosReorder = async (checked: boolean) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!session?.companyId) return;
    try {
      await setPosReorderEnabled(session.companyId, checked);
      saveBusinessSettings({ posReorderEnabled: checked });
      await initializeSession();
      toast.success(
        checked
          ? "Ahora puedes arrastrar productos en el POS para ordenarlos."
          : "Se desactivó arrastrar productos en el POS.",
      );
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo cambiar esta opción."));
    }
  };

  const handleSave = async () => {
    if (isDemo) {
      blockDemoAction();
      return;
    }

    if (!session) return;
    setIsSaving(true);

    try {
      const company = await updateCompanySettings(session, {
        businessName,
        fiscalId,
        address,
        phone,
        businessType,
      });
      saveBusinessSettings(mapCompanyToBusinessSettings(company));
      // Refresh the session so the "complete your data" reminder updates immediately.
      await initializeSession();
      toast.success("Datos del negocio guardados.");
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo guardar la configuración."));
    } finally {
      setIsSaving(false);
    }
  };

  const handlePaymentMethodToggle = (methodId: string, active: boolean) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }

    const updated = setStoreActive(methodId, active);
    if (!updated) toast.error("Mantén al menos un método de cobro activo.");
  };

  const handleAddCustomPaymentMethod = () => {
    if (isDemo) {
      blockDemoAction();
      return;
    }

    try {
      const method = addCustom(customPaymentMethod);
      setCustomPaymentMethod("");
      toast.success(`${method.label} agregado a métodos de cobro.`);
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo agregar el método."));
    }
  };

  const openLinkForm = (source: ExternalCatalogSource) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    const existing = externalLinks.find((link) => link.source === source);
    setLinkFormSource(source);
    setLinkBusinessId(existing?.externalBusinessId ?? "");
    setLinkSlug(existing?.externalSlug ?? "");
  };

  const handleSaveLink = async () => {
    if (!session || !linkFormSource) return;
    if (!linkBusinessId.trim()) {
      toast.error("Ingresa el ID del negocio en Katálogo/Menú Digital.");
      return;
    }
    setSavingLink(true);
    try {
      const existing = externalLinks.find((link) => link.source === linkFormSource);
      const secret = existing?.webhookSecret ?? generateWebhookSecret();
      const link = await upsertExternalCatalogLink(session, {
        source: linkFormSource,
        externalBusinessId: linkBusinessId.trim(),
        externalSlug: linkSlug.trim() || null,
        webhookSecret: secret,
        active: true,
      });
      setExternalLinks((prev) => [...prev.filter((l) => l.source !== linkFormSource), link]);
      setLinkFormSource(null);
      setRevealSecret(secret);
      toast.success("Vínculo guardado. Copia el secreto y actívalo del otro lado.");
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo guardar el vínculo."));
    } finally {
      setSavingLink(false);
    }
  };

  const handleToggleLinkActive = async (link: ExternalCatalogLink, checked: boolean) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    try {
      await setExternalCatalogLinkActive(link.id, checked);
      setExternalLinks((prev) => prev.map((l) => (l.id === link.id ? { ...l, active: checked } : l)));
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo actualizar el vínculo."));
    }
  };

  const handleDeleteLink = async (link: ExternalCatalogLink) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    try {
      await deleteExternalCatalogLink(link.id);
      setExternalLinks((prev) => prev.filter((l) => l.id !== link.id));
      toast.success("Vínculo eliminado.");
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo eliminar el vínculo."));
    }
  };

  const handleImportCatalog = async (source: ExternalCatalogSource) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    setImportingSource(source);
    try {
      const result = await importExternalCatalog(source);
      toast.success(
        `Importado: ${result.created} producto${result.created === 1 ? "" : "s"} nuevo${result.created === 1 ? "" : "s"}, ${result.matched} ya existían, ${result.alreadyLinked} ya estaban vinculados.`,
      );
      if (result.note) toast.info(result.note);
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo importar el catálogo."));
    } finally {
      setImportingSource(null);
    }
  };

  const handleCopySecret = async (secret: string) => {
    try {
      await navigator.clipboard.writeText(secret);
      toast.success("Secreto copiado.");
    } catch {
      toast.error("No se pudo copiar. Cópialo manualmente.");
    }
  };

  return (
    <AppShell>
      <PageHeader
        icon={Settings}
        eyebrow="Sistema"
        title="Configuración"
        description="Ajustes del negocio."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="text-base">Datos del negocio</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1">
              <Label>Nombre comercial</Label>
              <Input
                value={businessName}
                onChange={(event) => setBusinessName(event.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Tipo de negocio</Label>
              <Select value={businessType} onValueChange={setBusinessType}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from(new Set(getAllBusinessProfiles().map((p) => p.group))).map(
                    (group) => (
                      <SelectGroup key={group}>
                        <SelectLabel>{group}</SelectLabel>
                        {getAllBusinessProfiles()
                          .filter((p) => p.group === group)
                          .map((profile) => (
                            <SelectItem key={profile.id} value={profile.id}>
                              {profile.label}
                            </SelectItem>
                          ))}
                      </SelectGroup>
                    ),
                  )}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Elige tu rubro. Los del grupo “Con variantes” activan tallas/colores en el editor.
              </p>
            </div>
            <div className="space-y-1">
              <Label>{selectedMarket.fiscalIdLabel}</Label>
              <Input
                value={fiscalId}
                placeholder={`Ej. ${selectedMarket.sampleFiscalId}`}
                onChange={(event) => setFiscalId(event.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>Dirección</Label>
              <Input
                value={address}
                placeholder={`Ej. ${selectedMarket.sampleAddress}`}
                onChange={(event) => setAddress(event.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>País operativo</Label>
              <div className="flex h-10 items-center rounded-md border bg-muted/40 px-3 text-sm">
                {selectedMarket.countryName} · {selectedMarket.currencyName} (
                {selectedMarket.currencyCode})
              </div>
              <p className="text-xs text-muted-foreground">
                Lo define el administrador de la plataforma.
              </p>
            </div>
            <div className="space-y-1">
              <Label>Teléfono</Label>
              <Input value={phone} onChange={(event) => setPhone(event.target.value)} />
            </div>
            <DemoGuardedButton variant="brand" disabled={isSaving} onAllowedClick={handleSave}>
              {isSaving ? "Guardando..." : "Guardar cambios"}
            </DemoGuardedButton>
          </CardContent>
        </Card>
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="text-base">Configuración crítica</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between gap-3 rounded border p-3">
              <div>
                <p className="text-sm font-medium">{settings.taxName}</p>
                <p className="text-xs text-muted-foreground">
                  {settings.ivaEnabled
                    ? `Tasa configurada: ${(settings.taxRate * 100).toFixed(2)}%`
                    : "Desactivado: las ventas no cobran impuesto."}
                </p>
              </div>
              <Switch checked={settings.ivaEnabled} onCheckedChange={handleToggleIva} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded border p-3">
              <div>
                <p className="text-sm font-medium">Ordenar productos en el POS (arrastrar)</p>
                <p className="text-xs text-muted-foreground">
                  {settings.posReorderEnabled
                    ? "Activado: puedes arrastrar las tarjetas de producto en el POS para acomodarlas."
                    : "Desactivado por defecto, para no desordenar la cuadrícula sin querer."}
                </p>
              </div>
              <Switch checked={settings.posReorderEnabled} onCheckedChange={handleTogglePosReorder} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded border p-3">
              <div>
                <p className="text-sm font-medium">Serie de comprobantes</p>
                <p className="text-xs text-muted-foreground">B001 / F001</p>
              </div>
              <DemoGuardedButton size="sm" variant="outline">
                <Lock className="mr-1 h-3 w-3" /> Bloqueado
              </DemoGuardedButton>
            </div>
            <div className="flex items-center justify-between gap-3 rounded border p-3">
              <div>
                <p className="text-sm font-medium">Moneda</p>
                <p className="text-xs text-muted-foreground">
                  {selectedMarket.currencyName} ({selectedMarket.currencyCode})
                </p>
              </div>
              <DemoGuardedButton size="sm" variant="outline">
                <Lock className="mr-1 h-3 w-3" /> Bloqueado
              </DemoGuardedButton>
            </div>
          </CardContent>
        </Card>
        {countryCode === "VE" && (
          <Card className="shadow-card">
            <CardHeader>
              <CardTitle className="text-base">Tasa de cambio</CardTitle>
              <p className="text-sm text-muted-foreground">
                Elige qué tasa usar para mostrar el equivalente en el Punto de Venta.
              </p>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <Label>Fuente de la tasa</Label>
                <Select value={exchangeRate.source} onValueChange={handleExchangeRateSourceChange}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(EXCHANGE_RATE_SOURCE_LABELS) as ExchangeRateSource[]).map((key) => (
                      <SelectItem key={key} value={key}>
                        {EXCHANGE_RATE_SOURCE_LABELS[key]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {exchangeRate.source === "manual" ? (
                <div className="space-y-1">
                  <Label>Bs por 1 {exchangeRate.currencyLabel}</Label>
                  <div className="flex gap-2">
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      value={manualRateInput}
                      onChange={(event) => setManualRateInput(event.target.value)}
                      placeholder="Ej. 800.00"
                    />
                    <Button variant="brand" onClick={handleSaveManualRate}>
                      Guardar
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="rounded-md border bg-muted/30 p-3 text-sm">
                  {exchangeRate.isLoading && <p className="text-muted-foreground">Consultando tasa...</p>}
                  {exchangeRate.error && <p className="text-destructive">{exchangeRate.error}</p>}
                  {!exchangeRate.isLoading && !exchangeRate.error && exchangeRate.rate != null && (
                    <>
                      <p className="font-semibold">
                        1 {exchangeRate.currencyLabel} = {exchangeRate.rate.toFixed(2)} Bs
                      </p>
                      {exchangeRate.updatedAt && (
                        <p className="text-xs text-muted-foreground">
                          Actualizado: {new Date(exchangeRate.updatedAt).toLocaleDateString("es-VE")}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )}
        <Card className="shadow-card lg:col-span-2">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">Métodos de cobro de la tienda</CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  Elige qué métodos verá el cajero en el punto de venta.
                </p>
              </div>
              <Badge variant="soft">{activeMethods.length} activos</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-2 md:grid-cols-2">
              {catalog.map((method) => (
                <div
                  key={method.id}
                  className="flex items-start justify-between gap-3 rounded-md border p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{method.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {PAYMENT_METHOD_KIND_LABELS[method.kind]}
                    </p>
                    {method.description && (
                      <p className="mt-1 text-xs text-muted-foreground">{method.description}</p>
                    )}
                  </div>
                  <Switch
                    checked={activePaymentMethodIds.has(method.id)}
                    onCheckedChange={(checked) => handlePaymentMethodToggle(method.id, checked)}
                  />
                </div>
              ))}
            </div>

            <div className="flex flex-col gap-2 rounded-md border bg-muted/30 p-3 sm:flex-row">
              <Input
                value={customPaymentMethod}
                onChange={(event) => setCustomPaymentMethod(event.target.value)}
                placeholder="Agregar otro método de cobro"
              />
              <DemoGuardedButton
                type="button"
                className="shrink-0"
                onAllowedClick={handleAddCustomPaymentMethod}
              >
                <Plus className="mr-1 h-4 w-4" /> Agregar
              </DemoGuardedButton>
            </div>
          </CardContent>
        </Card>
        <Card className="shadow-card lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Integraciones externas</CardTitle>
            <p className="text-sm text-muted-foreground">
              Vincula esta empresa con tu Katálogo Digital o Menú Digital: cuando un cliente hace un
              pedido ahí, entra solo como Pedido acá, sin volver a digitarlo. "Importar productos"
              trae su catálogo hacia el tuyo para que, al facturar el pedido, se descuente stock real
              (no sincroniza inventario en ambos sentidos todavía).
            </p>
          </CardHeader>
          <CardContent className="space-y-3">
            {(Object.keys(EXTERNAL_SOURCE_LABELS) as ExternalCatalogSource[]).map((source) => {
              const link = externalLinks.find((l) => l.source === source);
              return (
                <div key={source} className="rounded-md border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium">{EXTERNAL_SOURCE_LABELS[source]}</p>
                      {link ? (
                        <p className="text-xs text-muted-foreground">
                          ID del negocio: <span className="font-mono">{link.externalBusinessId}</span>
                          {link.externalSlug ? ` · slug: ${link.externalSlug}` : ""}
                        </p>
                      ) : (
                        <p className="text-xs text-muted-foreground">Sin vincular.</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {link && (
                        <>
                          <Switch
                            checked={link.active}
                            onCheckedChange={(checked) => handleToggleLinkActive(link, checked)}
                          />
                          <Button
                            size="icon"
                            variant="outline"
                            title="Copiar secreto"
                            onClick={() => handleCopySecret(link.webhookSecret)}
                          >
                            <Copy className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="outline"
                            title="Eliminar vínculo"
                            onClick={() => handleDeleteLink(link)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                          {SUPPORTS_CATALOG_IMPORT[source] ? (
                            <DemoGuardedButton
                              size="sm"
                              variant="outline"
                              disabled={importingSource === source}
                              onAllowedClick={() => handleImportCatalog(source)}
                            >
                              {importingSource === source ? "Importando..." : "Importar productos"}
                            </DemoGuardedButton>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              Tus productos salen automáticamente hacia {EXTERNAL_SOURCE_LABELS[source]} al crearlos/editarlos.
                            </span>
                          )}
                        </>
                      )}
                      <DemoGuardedButton
                        size="sm"
                        variant="outline"
                        onAllowedClick={() => openLinkForm(source)}
                      >
                        {link ? "Editar" : "Vincular"}
                      </DemoGuardedButton>
                    </div>
                  </div>
                  {link && source === "menu_digital" && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Después de importar, lo que crees o edites en Tu Tienda se sincroniza
                      automáticamente hacia Menú Digital.
                    </p>
                  )}
                </div>
              );
            })}
            <p className="text-xs text-muted-foreground">
              El ID del negocio lo encuentras en el panel superadmin de Katálogo/Menú Digital. Después
              de guardar, copia el secreto generado y actívalo del otro lado con ese mismo valor.
            </p>
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!linkFormSource} onOpenChange={(open) => !open && setLinkFormSource(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Vincular con {linkFormSource ? EXTERNAL_SOURCE_LABELS[linkFormSource] : ""}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>ID del negocio</Label>
              <Input
                value={linkBusinessId}
                onChange={(event) => setLinkBusinessId(event.target.value)}
                placeholder="Ej. r1"
              />
            </div>
            <div className="space-y-1">
              <Label>Slug (opcional, para referencia)</Label>
              <Input
                value={linkSlug}
                onChange={(event) => setLinkSlug(event.target.value)}
                placeholder="Ej. katalog-digital"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkFormSource(null)}>
              Cancelar
            </Button>
            <Button variant="brand" disabled={savingLink} onClick={handleSaveLink}>
              {savingLink ? "Guardando..." : "Guardar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!revealSecret} onOpenChange={(open) => !open && setRevealSecret(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Secreto del vínculo</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Cópialo y actívalo del otro lado (Katálogo/Menú Digital) con este mismo valor. No vuelve a
            mostrarse aquí de forma destacada, pero puedes copiarlo de nuevo desde la lista.
          </p>
          <div className="flex gap-2">
            <Input readOnly value={revealSecret ?? ""} className="font-mono text-xs" />
            <Button variant="outline" onClick={() => revealSecret && handleCopySecret(revealSecret)}>
              <Copy className="mr-1 h-4 w-4" /> Copiar
            </Button>
          </div>
          <DialogFooter>
            <Button variant="brand" onClick={() => setRevealSecret(null)}>
              Listo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
