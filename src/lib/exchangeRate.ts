import { getSession } from "@/lib/demoAuth";
import { fetchExchangeRateSettings, saveExchangeRateSettings } from "@/services/appData";

// Tasa de cambio de referencia para tiendas en Venezuela: BCV (dólar oficial),
// BCV Euro, o una tasa manual que el propio dueño de la tienda decide usar
// (ej. tasa paralela). El dueño elige cuál usar desde Configuración; el POS
// muestra el equivalente junto al precio en la moneda base de la tienda.

export type ExchangeRateSource = "bcv-usd" | "bcv-eur" | "manual";

export interface ExchangeRateSettings {
  source: ExchangeRateSource;
  manualRate: number | null;
}

const SETTINGS_KEY = "tienda_agil_exchange_rate";
const SETTINGS_CHANGED_EVENT = "tienda-agil:exchange-rate-changed";
const CACHE_KEY_PREFIX = "tienda_agil_exchange_rate_cache";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 horas

const DEFAULT_SETTINGS: ExchangeRateSettings = { source: "bcv-usd", manualRate: null };

const RATE_ENDPOINTS: Record<Exclude<ExchangeRateSource, "manual">, string> = {
  "bcv-usd": "https://ve.dolarapi.com/v1/dolares/oficial",
  "bcv-eur": "https://ve.dolarapi.com/v1/euros/oficial",
};

export const EXCHANGE_RATE_SOURCE_LABELS: Record<ExchangeRateSource, string> = {
  "bcv-usd": "BCV Dólar (oficial)",
  "bcv-eur": "BCV Euro (oficial)",
  manual: "Tasa manual",
};

// La moneda que se muestra como referencia junto al precio, según la fuente.
export function secondaryCurrencyForSource(source: ExchangeRateSource) {
  return source === "bcv-eur" ? "EUR" : "USD";
}

// Convierte un monto en la moneda base de la tienda a la moneda de referencia:
// si la tienda cobra en bolívares, la referencia es la divisa (USD/EUR); si
// cobra en la divisa, la referencia son los bolívares equivalentes.
export function convertToSecondaryAmount(
  amount: number,
  primaryCurrencyCode: string,
  rate: number,
  secondaryCurrencyLabel: string,
): { amount: number; label: string } | null {
  if (!Number.isFinite(amount) || !Number.isFinite(rate) || rate <= 0) return null;
  if (primaryCurrencyCode === "VES") {
    return { amount: amount / rate, label: secondaryCurrencyLabel };
  }
  return { amount: amount * rate, label: "Bs" };
}

export function formatSecondaryAmount(value: { amount: number; label: string } | null): string | null {
  if (!value) return null;
  const symbol = value.label === "Bs" ? "" : value.label === "EUR" ? "€" : "$";
  const formatted = value.amount.toLocaleString("es-VE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return value.label === "Bs" ? `≈ Bs ${formatted}` : `≈ ${symbol}${formatted}`;
}

function storageKey() {
  const companyId = getSession()?.companyId;
  return companyId ? `${SETTINGS_KEY}:${companyId}` : SETTINGS_KEY;
}

function normalizeSettings(settings?: Partial<ExchangeRateSettings> | null): ExchangeRateSettings {
  const source: ExchangeRateSource =
    settings?.source === "bcv-eur" || settings?.source === "manual" || settings?.source === "bcv-usd"
      ? settings.source
      : DEFAULT_SETTINGS.source;
  const manualRate =
    typeof settings?.manualRate === "number" && Number.isFinite(settings.manualRate) && settings.manualRate > 0
      ? settings.manualRate
      : null;
  return { source, manualRate };
}

// useSyncExternalStore exige que getSnapshot devuelva la MISMA referencia si
// nada cambió; si no, React entra en un bucle infinito de renderizado. Por eso
// cacheamos por el string crudo de localStorage, igual que businessSettings.ts.
let cachedRawSettings: string | null | undefined;
let cachedSettings: ExchangeRateSettings = DEFAULT_SETTINGS;

export function getExchangeRateSettings(): ExchangeRateSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = localStorage.getItem(storageKey());
    if (raw === cachedRawSettings) return cachedSettings;
    cachedRawSettings = raw;
    cachedSettings = raw ? normalizeSettings(JSON.parse(raw)) : DEFAULT_SETTINGS;
    return cachedSettings;
  } catch {
    cachedRawSettings = undefined;
    cachedSettings = DEFAULT_SETTINGS;
    return cachedSettings;
  }
}

function emitSettingsChange() {
  cachedRawSettings = undefined;
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SETTINGS_CHANGED_EVENT));
}

function writeSettings(settings: ExchangeRateSettings) {
  if (typeof window === "undefined") return;
  localStorage.setItem(storageKey(), JSON.stringify(settings));
  emitSettingsChange();
}

// Si cambias la fuente y el valor manual seguidos, cada uno agendaba su
// propio guardado al servidor; agrupados evita que una respuesta lenta pise
// el cambio más reciente con una versión vieja (mismo bug que tuvimos con
// los métodos de pago).
const pushTimers = new Map<string, ReturnType<typeof setTimeout>>();

function schedulePushToServer() {
  const companyId = getSession()?.companyId;
  if (!companyId) return;
  const existing = pushTimers.get(companyId);
  if (existing) clearTimeout(existing);
  pushTimers.set(
    companyId,
    setTimeout(() => {
      pushTimers.delete(companyId);
      void saveExchangeRateSettings(companyId, getExchangeRateSettings()).catch((error) => {
        console.warn("[exchangeRate] No se pudo sincronizar con el servidor.", error);
      });
    }, 600),
  );
}

// Trae la tasa configurada en la empresa y la mezcla en este dispositivo — se
// llama una vez por sesión desde useExchangeRate (ver ese hook).
export async function pullExchangeRateSettingsFromServer(companyId: string): Promise<void> {
  const remote = await fetchExchangeRateSettings(companyId);
  if (!remote || typeof remote !== "object") return;
  writeSettings(normalizeSettings(remote as Partial<ExchangeRateSettings>));
}

export function setExchangeRateSource(source: ExchangeRateSource) {
  writeSettings(normalizeSettings({ ...getExchangeRateSettings(), source }));
  schedulePushToServer();
}

export function setManualExchangeRate(rate: number) {
  writeSettings(normalizeSettings({ ...getExchangeRateSettings(), manualRate: rate }));
  schedulePushToServer();
}

export function subscribeExchangeRateSettings(listener: () => void) {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (event: StorageEvent) => {
    if (event.key && event.key.startsWith(SETTINGS_KEY)) listener();
  };
  window.addEventListener(SETTINGS_CHANGED_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SETTINGS_CHANGED_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

export interface FetchedRate {
  rate: number;
  updatedAt: string;
}

interface CachedRate extends FetchedRate {
  fetchedAt: number;
}

function readCache(source: Exclude<ExchangeRateSource, "manual">): CachedRate | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(`${CACHE_KEY_PREFIX}:${source}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedRate;
    if (!Number.isFinite(parsed.rate) || parsed.rate <= 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(source: Exclude<ExchangeRateSource, "manual">, data: CachedRate) {
  if (typeof window === "undefined") return;
  localStorage.setItem(`${CACHE_KEY_PREFIX}:${source}`, JSON.stringify(data));
}

// Varias pantallas (POS, carrito, catálogo, pedidos, bancos, configuración)
// usan useExchangeRate() a la vez en una misma página: sin esto, cada una
// dispararía su propia petición a la API externa en paralelo apenas el caché
// vence. Este mapa hace que todas compartan la MISMA solicitud en vuelo.
const inFlightRequests = new Map<string, Promise<FetchedRate>>();

// Consulta la tasa oficial BCV (USD o EUR) desde una API pública, con caché de
// unas horas para no golpear el servicio en cada carga de pantalla.
export async function fetchOfficialRate(
  source: Exclude<ExchangeRateSource, "manual">,
): Promise<FetchedRate> {
  const cached = readCache(source);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached;

  const inFlight = inFlightRequests.get(source);
  if (inFlight) return inFlight;

  const request = (async () => {
    const response = await fetch(RATE_ENDPOINTS[source]);
    if (!response.ok) throw new Error("No se pudo consultar la tasa BCV.");
    const json = (await response.json()) as { promedio?: number; fechaActualizacion?: string };
    const rate = Number(json.promedio);
    if (!Number.isFinite(rate) || rate <= 0) throw new Error("La tasa BCV recibida no es válida.");

    const data: CachedRate = {
      rate,
      updatedAt: json.fechaActualizacion ?? new Date().toISOString(),
      fetchedAt: Date.now(),
    };
    writeCache(source, data);
    return data;
  })();

  inFlightRequests.set(source, request);
  try {
    return await request;
  } finally {
    inFlightRequests.delete(source);
  }
}
