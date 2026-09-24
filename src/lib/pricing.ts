import type { Product } from "@/types";

/**
 * Resuelve el precio unitario de una línea de carrito según la cantidad.
 *
 * Regla: si la línea tiene un precio propio de variante (`variantPriceOverride`),
 * ese precio manda siempre — el mayoreo NO aplica a variantes con precio propio
 * (alcance v1). Si no hay override de variante: si el producto tiene precio
 * mayorista y cantidad mínima configurados y `qty` los alcanza, se usa el precio
 * mayorista; si no, el precio normal del producto.
 */
export function resolveUnitPrice(
  product: Pick<Product, "price" | "wholesalePrice" | "wholesaleMinQty">,
  qty: number,
  variantPriceOverride?: number | null,
): number {
  if (variantPriceOverride != null) return variantPriceOverride;
  if (
    product.wholesalePrice != null &&
    product.wholesaleMinQty != null &&
    qty >= product.wholesaleMinQty
  ) {
    return product.wholesalePrice;
  }
  return product.price;
}

/** true si, a esta cantidad, el precio resuelto es el mayorista (para el badge "Mayor"). */
export function isWholesaleActive(
  product: Pick<Product, "wholesalePrice" | "wholesaleMinQty">,
  qty: number,
  variantPriceOverride?: number | null,
): boolean {
  if (variantPriceOverride != null) return false;
  return (
    product.wholesalePrice != null &&
    product.wholesaleMinQty != null &&
    qty >= product.wholesaleMinQty
  );
}
