import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Shield } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CountrySelect } from "@/components/settings/CountrySelect";
import { PUBLIC_REGISTRATION_ENABLED, SHOW_DEMO_ACCESS } from "@/config/access";
import { DEFAULT_MARKET_CODE, getMarketByCountryCode } from "@/data/markets";
import { login, loginAs } from "@/lib/demoAuth";
import { canAccessSaaS } from "@/lib/permissions";
import type { DemoSession } from "@/types";
import { getBusinessSettings } from "@/lib/businessSettings";
import { detectCountryCode } from "@/lib/detectCountry";

export const Route = createFileRoute("/login")({
  validateSearch: (s: Record<string, unknown>) => ({
    next: typeof s.next === "string" ? s.next : undefined,
  }),
  component: LoginPage,
});

function safeNext(next: string | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return null;
  return next;
}

const demoOptions = [
  {
    role: "admin",
    label: "Super Admin Demo",
    description: "Recorre la plataforma en modo lectura",
    icon: Shield,
  },
] as const;

type DemoRole = (typeof demoOptions)[number]["role"];

const SUPPORT_WHATSAPP_URL = `https://wa.me/584148960164?text=${encodeURIComponent(
  "Hola Tu Tienda, Necesito Soporte Tecnico!!",
)}`;

function LoginPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [demoDialogRole, setDemoDialogRole] = useState<DemoRole | null>(null);
  const [demoCountryCode, setDemoCountryCode] = useState(() => getBusinessSettings().countryCode);
  const selectedDemoMarket = getMarketByCountryCode(demoCountryCode);

  // Preselect the visitor's country (timezone + language) unless one was set.
  useEffect(() => {
    setDemoCountryCode((current) =>
      current === DEFAULT_MARKET_CODE ? detectCountryCode() : current,
    );
  }, []);
  const selectedDemoOption = demoOptions.find((option) => option.role === demoDialogRole);

  const { next } = Route.useSearch();
  const routeAfterLogin = (session: DemoSession) => {
    const target = safeNext(next);
    if (target) {
      window.location.href = target;
      return;
    }
    navigate({ to: canAccessSaaS(session) ? "/admin" : "/dashboard" });
  };

  const handle = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsSubmitting(true);

    try {
      const session = await login(email, password);
      if (!session) {
        toast.error("Correo o contraseña incorrectos. Revísalos e inténtalo de nuevo.");
        return;
      }

      toast.success(`Bienvenido, ${session.name}`);
      routeAfterLogin(session);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDemoAccess = async (role: DemoRole, countryCode: string) => {
    setIsSubmitting(true);

    try {
      const session = await loginAs(role, countryCode);
      const market = getMarketByCountryCode(countryCode);
      toast.success(`Bienvenido, ${session.name}. Modo de Prueba en ${market.countryName}.`);
      routeAfterLogin(session);
    } catch {
      toast.error("No se pudo iniciar el Modo de Prueba.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4 md:p-8">
      <div className="grid w-full max-w-6xl overflow-hidden rounded-[2rem] bg-card shadow-2xl shadow-emerald-950/10 ring-1 ring-border/70 lg:min-h-[680px] lg:grid-cols-[0.9fr_1fr]">
        <div className="hidden flex-col justify-between bg-primary p-8 text-primary-foreground lg:flex">
          <div className="flex justify-center">
            <div className="grid h-40 w-40 shrink-0 place-items-center overflow-hidden rounded-2xl">
              <img src="/logo.png" alt="Tu Tienda" className="h-full w-full object-contain" />
            </div>
          </div>

          <div>
            <div className="mb-5 inline-flex rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white">
              Plataforma POS
            </div>
            <h1 className="max-w-md text-4xl font-black leading-tight text-white">
              Gestiona tu tienda desde un solo lugar.
            </h1>
            <p className="mt-4 max-w-md text-sm leading-6 text-white/65">
              Puntos de venta, inventario, caja, ventas y reportes en una experiencia moderna y
              multiempresa.
            </p>
          </div>

          <div className="rounded-[1.5rem] bg-white/15 p-5 ring-1 ring-white/15">
            <div className="grid grid-cols-3 gap-3 text-center">
              <div>
                <p className="text-xl font-black text-white">POS</p>
                <p className="text-[11px] text-white/55">ventas</p>
              </div>
              <div>
                <p className="text-xl font-black text-white">Stock</p>
                <p className="text-[11px] text-white/55">control</p>
              </div>
              <div>
                <p className="text-xl font-black text-white">Caja</p>
                <p className="text-[11px] text-white/55">diaria</p>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-center bg-background p-5 md:p-8">
          <div className="w-full max-w-md space-y-5">
            <div className="flex justify-center lg:hidden">
              <img src="/logo.png" alt="Tu Tienda" className="h-28 w-28 object-contain" />
            </div>
            <Card className="border-0 bg-card shadow-xl shadow-emerald-950/10">
              <CardHeader className="space-y-2 p-7 pb-4">
                <CardTitle className="text-2xl font-black">Iniciar sesión</CardTitle>
                <CardDescription>
                  Ingresa con tu correo y contraseña, o crea una cuenta nueva.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-7 pt-0">
                <form className="space-y-4" onSubmit={handle}>
                  <div className="space-y-2">
                    <Label htmlFor="email">Correo</Label>
                    <Input
                      id="email"
                      type="email"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="correo@ejemplo.com"
                      autoComplete="email"
                      className="h-12 rounded-2xl bg-muted/45"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="password">Contraseña</Label>
                    <Input
                      id="password"
                      type="password"
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="••••••••"
                      autoComplete="current-password"
                      className="h-12 rounded-2xl bg-muted/45"
                    />
                  </div>
                  <Button type="submit" className="h-12 w-full rounded-2xl" disabled={isSubmitting}>
                    {isSubmitting ? "Entrando..." : "Entrar"}
                  </Button>
                  {SHOW_DEMO_ACCESS && (
                    <div className="rounded-2xl border border-border/70 bg-muted/45 p-2.5">
                      <div className="grid gap-2">
                        {demoOptions.map(({ role, label, description, icon: Icon }) => (
                          <Button
                            key={role}
                            type="button"
                            variant="outline"
                            className="h-auto justify-start gap-2 rounded-xl border-border/70 bg-card px-3 py-2 text-left shadow-sm shadow-emerald-950/5"
                            aria-label={`${label} en modo lectura`}
                            disabled={isSubmitting}
                            onClick={() => setDemoDialogRole(role)}
                          >
                            <Icon className="h-4 w-4 shrink-0" />
                            <span className="min-w-0">
                              <span className="block text-sm font-medium">{label}</span>
                              <span className="block truncate text-xs text-muted-foreground">
                                {description}
                              </span>
                            </span>
                          </Button>
                        ))}
                      </div>
                      <p className="mt-2 text-center text-xs text-muted-foreground">
                        Vista de demostración (solo lectura).
                      </p>
                    </div>
                  )}
                  {PUBLIC_REGISTRATION_ENABLED && (
                    <p className="text-center text-xs text-muted-foreground">
                      ¿No tienes cuenta?{" "}
                      <Link to="/register" className="font-medium text-primary hover:underline">
                        Regístrate
                      </Link>
                    </p>
                  )}
                </form>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
      <a
        href={SUPPORT_WHATSAPP_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Chatear por WhatsApp"
        className="fixed bottom-5 right-5 z-50 grid h-14 w-14 place-items-center rounded-full bg-[#25D366] text-white shadow-lg shadow-emerald-950/30 transition-transform hover:scale-105"
      >
        <span className="absolute inset-0 animate-ping rounded-full bg-[#25D366] opacity-60" />
        <svg viewBox="0 0 24 24" fill="currentColor" className="relative h-7 w-7">
          <path d="M17.6 6.32A8.86 8.86 0 0 0 12.05 4C7.1 4 3.1 8 3.1 12.95c0 1.63.43 3.22 1.24 4.62L3 21l3.53-1.32a8.9 8.9 0 0 0 4.5 1.22h.01c4.95 0 8.96-4 8.96-8.95a8.86 8.86 0 0 0-2.4-6.33Zm-5.55 13.77h-.01a7.4 7.4 0 0 1-3.78-1.04l-.27-.16-2.8 1.05.75-2.73-.18-.28a7.38 7.38 0 0 1-1.14-3.98c0-4.1 3.34-7.43 7.44-7.43a7.4 7.4 0 0 1 5.26 2.18 7.36 7.36 0 0 1 2.17 5.26c0 4.1-3.34 7.43-7.44 7.43Zm4.08-5.56c-.22-.11-1.32-.65-1.53-.73-.2-.08-.35-.11-.5.11-.15.22-.58.73-.71.88-.13.15-.26.16-.48.05-.22-.11-.94-.35-1.79-1.1-.66-.6-1.11-1.33-1.24-1.55-.13-.22-.01-.34.1-.45.1-.1.22-.26.33-.4.11-.13.15-.22.22-.37.07-.15.04-.28-.02-.4-.07-.11-.5-1.2-.68-1.65-.18-.43-.36-.37-.5-.38h-.43c-.15 0-.4.06-.6.28-.2.22-.79.77-.79 1.87s.81 2.16.92 2.31c.11.15 1.6 2.45 3.89 3.43.54.24.97.38 1.3.48.55.17 1.04.15 1.44.09.44-.06 1.32-.54 1.5-1.06.19-.52.19-.96.13-1.06-.05-.1-.2-.16-.42-.27Z" />
        </svg>
      </a>
      <Dialog
        open={Boolean(demoDialogRole)}
        onOpenChange={(open) => {
          if (!open) setDemoDialogRole(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Configura el Modo de Prueba</DialogTitle>
            <DialogDescription>
              Elige el país para ver la app con su moneda, impuestos y datos de ejemplo.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label>País operativo</Label>
              <CountrySelect
                value={demoCountryCode}
                onValueChange={setDemoCountryCode}
                disabled={isSubmitting}
              />
              <p className="text-sm text-muted-foreground">
                Moneda: {selectedDemoMarket.currencyName} ({selectedDemoMarket.currencyCode})
              </p>
            </div>

            {selectedDemoOption && (
              <div className="rounded-md border bg-muted/40 p-3 text-sm">
                <p className="font-medium">{selectedDemoOption.label}</p>
                <p className="mt-1 text-muted-foreground">{selectedDemoOption.description}</p>
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isSubmitting}
              onClick={() => setDemoDialogRole(null)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={isSubmitting || !demoDialogRole}
              onClick={() => {
                if (demoDialogRole) void handleDemoAccess(demoDialogRole, demoCountryCode);
              }}
            >
              {isSubmitting
                ? "Entrando..."
                : `Entrar como ${selectedDemoOption?.label ?? "Modo de Prueba"}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
