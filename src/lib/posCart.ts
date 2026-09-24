// Persistencia del carrito del POS: sobrevive a navegar a otra pantalla,
// cerrar la pestaña o recargar la página — solo se vacía cuando el cajero
// cierra sesión o quita los productos a mano (o completa la venta). Se
// guarda en localStorage (no sessionStorage) justamente para que sobreviva
// más allá de la pestaña actual, y con una clave por empresa+usuario para
// que un dispositivo compartido entre varios cajeros no mezcle carritos.
import type { CartItem, DemoSession } from "@/types";

const STORAGE_PREFIX = "tienda_agil_pos_cart";

function storageKey(session: DemoSession | null | undefined): string | null {
  if (!session?.companyId || !session.userId) return null;
  return `${STORAGE_PREFIX}:${session.companyId}:${session.userId}`;
}

export function loadPosCart(session: DemoSession | null | undefined): CartItem[] {
  const key = storageKey(session);
  if (!key || typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePosCart(session: DemoSession | null | undefined, cart: CartItem[]): void {
  const key = storageKey(session);
  if (!key || typeof window === "undefined") return;
  try {
    if (cart.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(cart));
  } catch {
    // localStorage lleno o bloqueado (modo privado, etc.): el carrito sigue
    // funcionando en memoria para esta sesión, solo no persiste.
  }
}

export function clearPosCart(session: DemoSession | null | undefined): void {
  const key = storageKey(session);
  if (!key || typeof window === "undefined") return;
  try {
    localStorage.removeItem(key);
  } catch {
    // ignorar
  }
}
