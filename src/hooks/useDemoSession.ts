import { useEffect, useState, useSyncExternalStore } from "react";
import { getSession, initializeSession, subscribeSession } from "@/lib/demoAuth";
import { isReadOnlySession } from "@/lib/demoMode";

let sessionHasInitialized = false;

function getServerSessionSnapshot() {
  return null;
}

export function useDemoSession() {
  const session = useSyncExternalStore(subscribeSession, getSession, getServerSessionSnapshot);
  const [isReady, setIsReady] = useState(sessionHasInitialized);

  useEffect(() => {
    if (sessionHasInitialized) {
      setIsReady(true);
      return;
    }

    let mounted = true;
    void initializeSession().finally(() => {
      sessionHasInitialized = true;
      if (mounted) setIsReady(true);
    });

    return () => {
      mounted = false;
    };
  }, []);

  return {
    session,
    isReady,
    isAuthenticated: Boolean(session),
    // "isDemo" aquí significa "cuenta de solo lectura": modo demo real O empresa
    // con la suscripción vencida/suspendida (ver isReadOnlySession). Así todas las
    // pantallas que ya bloquean acciones con `if (isDemo) blockDemoAction()`
    // también protegen a las empresas con suscripción bloqueada sin tocarlas una
    // por una. Para distinguir "demo real" de "suscripción bloqueada" (p.ej. para
    // el texto del aviso), usar `session.isDemo` / `session.subscriptionLocked`.
    isDemo: isReadOnlySession(session),
    role: session?.role ?? null,
  };
}
