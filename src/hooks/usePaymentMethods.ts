import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { PaymentMethodKind } from "@/data/paymentMethods";
import { useDemoSession } from "@/hooks/useDemoSession";
import {
  addCustomPaymentMethod,
  getActivePaymentMethods,
  getCountryPaymentMethodCatalog,
  getPaymentMethodAdminCatalog,
  getPaymentMethodsSnapshot,
  pullPaymentMethodSettingsFromServer,
  resetPaymentMethodsForCountry,
  setPaymentMethodAvailability,
  setStorePaymentMethodActive,
  subscribePaymentMethods,
} from "@/lib/paymentMethods";

export function usePaymentMethods(countryCode: string) {
  const { session, isReady } = useDemoSession();
  const snapshot = useSyncExternalStore(
    subscribePaymentMethods,
    getPaymentMethodsSnapshot,
    () => "",
  );

  // Trae la configuración guardada en la empresa cada vez que se monta una
  // página que usa este hook: así, si la cambiaste desde otro dispositivo,
  // esta pantalla siempre refleja lo último. (Antes se intentó traerlo una
  // sola vez por pestaña para evitar una carrera con guardados recientes,
  // pero si esa única traída fallaba —red lenta, etc.— quedaba trabada con
  // datos viejos el resto de la sesión sin reintentar; ese riesgo ya se cubre
  // agrupando los guardados en paymentMethods.ts, así que no hace falta.)
  useEffect(() => {
    if (!isReady || !session?.companyId) return;
    void pullPaymentMethodSettingsFromServer(session.companyId, countryCode);
  }, [isReady, session?.companyId, countryCode]);

  return useMemo(() => {
    Boolean(snapshot);

    return {
      adminCatalog: getPaymentMethodAdminCatalog(countryCode),
      catalog: getCountryPaymentMethodCatalog(countryCode),
      fullCatalog: getCountryPaymentMethodCatalog(countryCode, { includeDisabled: true }),
      activeMethods: getActivePaymentMethods(countryCode),
      addCustom: (label: string, kind?: PaymentMethodKind) =>
        addCustomPaymentMethod(countryCode, label, kind),
      resetCountry: () => resetPaymentMethodsForCountry(countryCode),
      setAvailable: (methodId: string, available: boolean) =>
        setPaymentMethodAvailability(countryCode, methodId, available),
      setStoreActive: (methodId: string, active: boolean) =>
        setStorePaymentMethodActive(countryCode, methodId, active),
    };
  }, [countryCode, snapshot]);
}
