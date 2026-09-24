import { useEffect, useState, useSyncExternalStore } from "react";
import { useDemoSession } from "@/hooks/useDemoSession";
import {
  fetchOfficialRate,
  getExchangeRateSettings,
  pullExchangeRateSettingsFromServer,
  secondaryCurrencyForSource,
  setExchangeRateSource,
  setManualExchangeRate,
  subscribeExchangeRateSettings,
  type ExchangeRateSource,
} from "@/lib/exchangeRate";

export function useExchangeRate() {
  const { session, isReady } = useDemoSession();
  const settings = useSyncExternalStore(
    subscribeExchangeRateSettings,
    getExchangeRateSettings,
    getExchangeRateSettings,
  );
  const [liveRate, setLiveRate] = useState<{ rate: number; updatedAt: string } | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Trae la tasa configurada en la empresa cada vez que se monta una pantalla
  // que la usa, para que siempre refleje lo elegido desde cualquier
  // dispositivo (mismo motivo que useCompanyCatalog/usePaymentMethods).
  useEffect(() => {
    if (!isReady || !session?.companyId) return;
    void pullExchangeRateSettingsFromServer(session.companyId);
  }, [isReady, session?.companyId]);

  useEffect(() => {
    if (settings.source === "manual") {
      setLiveRate(null);
      setError(null);
      return;
    }
    let active = true;
    setIsLoading(true);
    setError(null);
    fetchOfficialRate(settings.source)
      .then((data) => {
        if (active) setLiveRate(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "No se pudo obtener la tasa.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [settings.source]);

  const rate = settings.source === "manual" ? settings.manualRate : (liveRate?.rate ?? null);

  return {
    source: settings.source,
    manualRate: settings.manualRate,
    rate,
    updatedAt: settings.source === "manual" ? null : (liveRate?.updatedAt ?? null),
    currencyLabel: secondaryCurrencyForSource(settings.source),
    isLoading,
    error,
    setSource: setExchangeRateSource as (source: ExchangeRateSource) => void,
    setManualRate: setManualExchangeRate,
  };
}
