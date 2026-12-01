import { toast } from "sonner";
import { isDemoEmail } from "@/data/demoCredentials";
import type { DemoSession } from "@/types";
import { getSession } from "./demoAuth";

export const DEMO_BLOCKED_MESSAGE = "Esta acción está deshabilitada en el Modo de Prueba.";
export const SUBSCRIPTION_BLOCKED_MESSAGE =
  "Tu suscripción está vencida/suspendida. Esta acción está deshabilitada hasta que se renueve.";

export function isDemoSession(session?: DemoSession | null) {
  return Boolean(session?.isDemo || session?.demoMode === "read_only");
}

// Incluye el modo demo Y las empresas con la suscripción vencida/suspendida:
// ambos casos dejan la cuenta en solo lectura. Se usa para gatear acciones
// (canRunSensitiveAction/blockDemoAction) en todas las pantallas sin tener
// que tocar cada una; el texto del aviso se distingue por separado.
export function isReadOnlySession(session?: DemoSession | null) {
  return isDemoSession(session) || Boolean(session?.subscriptionLocked);
}

export function isDemoUser(sessionOrEmail?: DemoSession | string | null) {
  if (!sessionOrEmail) return false;
  if (typeof sessionOrEmail === "string") return isDemoEmail(sessionOrEmail);
  return isDemoSession(sessionOrEmail);
}

export function getDemoMode() {
  const session = getSession();
  return {
    session,
    isDemo: isReadOnlySession(session),
    role: session?.role ?? null,
  };
}

export function canRunSensitiveAction(session: DemoSession | null = getSession()) {
  return !isReadOnlySession(session);
}

export function blockDemoAction() {
  const session = getSession();
  toast.error(session?.subscriptionLocked ? SUBSCRIPTION_BLOCKED_MESSAGE : DEMO_BLOCKED_MESSAGE);
  return false;
}

export function guardSensitiveAction(
  onAllowed?: () => void,
  session: DemoSession | null = getSession(),
) {
  if (!canRunSensitiveAction(session)) return blockDemoAction();
  onAllowed?.();
  return true;
}

export function simulateDemoAction(_message?: string) {
  if (!canRunSensitiveAction()) return blockDemoAction();

  toast.info(_message ?? "Acción pendiente de conexión.", {
    description: "No se guardaron cambios reales todavía.",
  });
  return true;
}
