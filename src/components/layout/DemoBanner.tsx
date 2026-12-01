import { Info } from "lucide-react";
import { useDemoSession } from "@/hooks/useDemoSession";

export function DemoBanner() {
  const { isDemo, session } = useDemoSession();

  if (!isDemo) return null;

  const subscriptionLocked = session?.subscriptionLocked;

  return (
    <div
      className={
        subscriptionLocked
          ? "mx-4 mt-3 flex items-center gap-2.5 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-foreground md:mx-6"
          : "mx-4 mt-3 flex items-center gap-2.5 rounded-2xl border border-warm/30 bg-warm/10 px-4 py-2.5 text-sm text-foreground md:mx-6"
      }
    >
      <span
        className={
          subscriptionLocked
            ? "grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-destructive/20 text-destructive"
            : "grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-warm/20 text-warm-foreground"
        }
      >
        <Info className="h-4 w-4" />
      </span>
      {subscriptionLocked ? (
        <span>
          Tu <strong className="font-semibold">suscripción está vencida/suspendida</strong> (solo
          lectura). Renueva el plan para volver a operar con normalidad.
        </span>
      ) : (
        <span>
          Estás en <strong className="font-semibold">Modo de Prueba</strong> (solo lectura). Algunas
          acciones están deshabilitadas.
        </span>
      )}
    </div>
  );
}
