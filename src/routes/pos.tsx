import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Store } from "lucide-react";
import { toast } from "sonner";
import { AppShell } from "@/components/layout/AppShell";
import { MobileSaleCart, SaleCart } from "@/components/pos/SaleCart";
import { ProductCatalog } from "@/components/pos/ProductCatalog";
import { VariantSelectorDialog } from "@/components/pos/VariantSelectorDialog";
import { SuccessOverlay } from "@/components/feedback/SuccessOverlay";
import { useBusinessSettings } from "@/hooks/useBusinessSettings";
import { useCompanyCatalog } from "@/hooks/useCompanyCatalog";
import { useCurrentLocation } from "@/hooks/useCurrentLocation";
import { ALL_LOCATIONS } from "@/lib/currentLocation";
import { useDemoSession } from "@/hooks/useDemoSession";
import { useExchangeRate } from "@/hooks/useExchangeRate";
import { usePaymentMethods } from "@/hooks/usePaymentMethods";
import { blockDemoAction } from "@/lib/demoMode";
import { getProductImage } from "@/lib/productVisuals";
import { loadPosCart, savePosCart } from "@/lib/posCart";
import { resolveUnitPrice, isWholesaleActive } from "@/lib/pricing";
import { convertToSecondaryAmount, formatSecondaryAmount } from "@/lib/exchangeRate";
import { DEFAULT_DOCUMENT_TYPES } from "@/data/markets";
import {
  createBankMovement,
  createCustomer,
  createSaleFromCart,
  fetchBankAccounts,
  fetchLocationStock,
  fetchLocationVariantStock,
  fetchPaymentMethodAccounts,
  fetchProductVariants,
  getErrorMessage,
  reorderProducts,
  type BankAccount,
  type PaymentMethodAccount,
} from "@/services/appData";
import type { CartItem, Product, ProductVariant, Sale } from "@/types";

export const Route = createFileRoute("/pos")({ component: POS });

type SaleDocumentType = Sale["type"];
type PaymentMethod = Sale["method"];

function POS() {
  const navigate = useNavigate();
  const { formatMoney, settings } = useBusinessSettings();
  const { isDemo, session, role, isReady } = useDemoSession();
  const { products, customers, error, source, isLoading, reload } = useCompanyCatalog();
  const { activeMethods } = usePaymentMethods(settings.countryCode);
  const exchangeRate = useExchangeRate();
  const { currentLocationId, locations } = useCurrentLocation();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [cart, setCart] = useState<CartItem[]>([]);
  const cartHydrated = useRef(false);

  // El carrito sobrevive a navegar a otra pantalla, recargar la página o
  // cerrar la pestaña — solo se vacía al cerrar sesión, quitar los productos
  // a mano, o completar la venta (ver logout() y checkout() más abajo).
  useEffect(() => {
    if (!isReady || cartHydrated.current) return;
    cartHydrated.current = true;
    const stored = loadPosCart(session);
    if (stored.length) setCart(stored);
  }, [isReady, session]);

  useEffect(() => {
    if (!cartHydrated.current) return;
    savePosCart(session, cart);
  }, [cart, session]);
  const [customer, setCustomer] = useState("");
  const [docType, setDocType] = useState<SaleDocumentType>("");
  const [method, setMethod] = useState<PaymentMethod>("Efectivo");
  const [paymentReference, setPaymentReference] = useState("");
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [bankAccountId, setBankAccountId] = useState("");
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [success, setSuccess] = useState<{
    amount: number;
    id: string;
    secondary: { amount: number; label: string } | null;
  } | null>(null);
  // Stock del punto de venta activo: Map product_id -> stock (null = sin cargar).
  const [locationStock, setLocationStock] = useState<Map<string, number> | null>(null);
  // Stock de variantes en la sucursal: por producto (para el catálogo) y por variante.
  const [variantStockByProduct, setVariantStockByProduct] = useState<Map<string, number>>(
    new Map(),
  );
  const [variantStockByVariant, setVariantStockByVariant] = useState<Map<string, number>>(
    new Map(),
  );
  // Índice de códigos de barras de variantes → {product, variant}, para escanear variantes.
  const [variantBarcodeIndex, setVariantBarcodeIndex] = useState<
    Map<string, { product: Product; variant: ProductVariant }>
  >(new Map());
  // Selección de variante (cuando se toca un producto con variantes).
  const [pendingProduct, setPendingProduct] = useState<Product | null>(null);
  const [pendingVariants, setPendingVariants] = useState<ProductVariant[]>([]);
  const [variantLoading, setVariantLoading] = useState(false);

  // El cajero vende en su local asignado; el admin usa el local activo del
  // selector. "Todas las tiendas" no aplica al vender → exige elegir una.
  const resolvedLocationId = currentLocationId === ALL_LOCATIONS ? null : currentLocationId;
  const posLocationId =
    role === "admin" ? resolvedLocationId : (session?.locationId ?? resolvedLocationId);
  // Si la sucursal asignada/activa fue desactivada (ya no está en la lista de activas),
  // no se puede vender ahí. Durante la carga (lista vacía) no se bloquea.
  const posLocationInactive =
    !!posLocationId && locations.length > 0 && !locations.some((loc) => loc.id === posLocationId);

  const reloadLocationStock = useCallback(async () => {
    if (!posLocationId) {
      setLocationStock(null);
      return;
    }
    try {
      const [base, variant] = await Promise.all([
        fetchLocationStock(posLocationId),
        fetchLocationVariantStock(posLocationId),
      ]);
      setLocationStock(base);
      setVariantStockByProduct(variant.byProduct);
      setVariantStockByVariant(variant.byVariant);
    } catch {
      setLocationStock(null);
    }
  }, [posLocationId]);

  useEffect(() => {
    void reloadLocationStock();
  }, [reloadLocationStock]);

  // Índice de códigos de barras de variantes, para poder escanearlas en el POS.
  useEffect(() => {
    const variantProducts = products.filter((p) => p.hasVariants);
    if (!variantProducts.length) {
      setVariantBarcodeIndex(new Map());
      return;
    }
    let active = true;
    void Promise.all(
      variantProducts.map((p) =>
        fetchProductVariants(p.id)
          .then((vs) => ({ p, vs }))
          .catch(() => ({ p, vs: [] as ProductVariant[] })),
      ),
    ).then((results) => {
      if (!active) return;
      const idx = new Map<string, { product: Product; variant: ProductVariant }>();
      for (const { p, vs } of results) {
        for (const v of vs) {
          if (v.barcode) idx.set(v.barcode.trim(), { product: p, variant: v });
        }
      }
      setVariantBarcodeIndex(idx);
    });
    return () => {
      active = false;
    };
  }, [products]);

  // Comprobantes configured for this store (fallback when none yet).
  const documentTypes = session?.documentTypes?.length
    ? session.documentTypes
    : DEFAULT_DOCUMENT_TYPES;

  useEffect(() => {
    // Clear any selected customer that isn't in the current company's list.
    // Prevents a stale demo placeholder (e.g. "cl0") from the initial catalog
    // from being sent to Supabase as an invalid UUID after real data loads.
    if (customer && !customers.some((entry) => entry.id === customer)) {
      setCustomer("");
    }
  }, [customer, customers]);

  useEffect(() => {
    if (!activeMethods.length) return;
    if (!activeMethods.some((paymentMethod) => paymentMethod.label === method)) {
      setMethod(activeMethods[0].label);
    }
  }, [activeMethods, method]);

  // Default the comprobante to the first one the store has configured.
  useEffect(() => {
    if (!docType && documentTypes.length) setDocType(documentTypes[0].name);
  }, [docType, documentTypes]);

  // Cuentas bancarias activas: si la empresa no tiene ninguna, el selector no se muestra.
  useEffect(() => {
    if (!session?.companyId) return;
    void fetchBankAccounts(session.companyId).then((accounts) =>
      setBankAccounts(accounts.filter((account) => account.isActive)),
    );
  }, [session?.companyId]);

  // Qué cuenta corresponde a cada forma de pago en esta sucursal (Bancos →
  // "Cuentas por forma de pago"), para acreditar la venta sin preguntarlo.
  const [paymentMethodAccounts, setPaymentMethodAccounts] = useState<PaymentMethodAccount[]>([]);
  useEffect(() => {
    if (!session?.companyId) return;
    void fetchPaymentMethodAccounts(session.companyId).then(setPaymentMethodAccounts);
  }, [session?.companyId]);

  useEffect(() => {
    if (!posLocationId) return;
    const mapped = paymentMethodAccounts.find(
      (pma) => pma.locationId === posLocationId && pma.paymentMethod === method,
    );
    setBankAccountId(mapped?.accountId ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method, posLocationId, paymentMethodAccounts]);

  // Productos disponibles en el local activo, con el stock de ese local. Si el
  // stock del local aún no carga, muestra el catálogo completo como respaldo.
  const locatedProducts = useMemo(() => {
    if (!locationStock) return products;
    return products
      .filter(
        (product) =>
          product.isService ||
          (product.hasVariants ? variantStockByProduct.has(product.id) : locationStock.has(product.id)),
      )
      .map((product) =>
        product.isService
          ? product
          : {
              ...product,
              stock: product.hasVariants
                ? (variantStockByProduct.get(product.id) ?? 0)
                : (locationStock.get(product.id) ?? 0),
            },
      );
  }, [products, locationStock, variantStockByProduct]);

  const productById = useMemo(
    () => new Map(locatedProducts.map((product) => [product.id, product])),
    [locatedProducts],
  );

  // Diferimos búsqueda y categoría: el menú/buscador responden al instante y la
  // grilla se recalcula sin bloquear la UI (cambiar de categoría se siente fluido).
  const deferredQuery = useDeferredValue(query);
  const deferredCategory = useDeferredValue(category);
  const filteredProducts = useMemo(
    () =>
      locatedProducts.filter(
        (product) =>
          (deferredCategory === "all" || product.category === deferredCategory) &&
          (product.name.toLowerCase().includes(deferredQuery.toLowerCase()) ||
            product.barcode.includes(deferredQuery)),
      ),
    [locatedProducts, deferredQuery, deferredCategory],
  );

  const categories = useMemo(
    () => Array.from(new Set(locatedProducts.map((product) => product.category))).sort(),
    [locatedProducts],
  );

  const openVariantPicker = (product: Product) => {
    setPendingProduct(product);
    setPendingVariants([]);
    setVariantLoading(true);
    void fetchProductVariants(product.id)
      .then(setPendingVariants)
      .catch(() => toast.error("No se pudieron cargar las variantes."))
      .finally(() => setVariantLoading(false));
  };

  const addVariantToCart = (variant: ProductVariant, productArg?: Product) => {
    const product = productArg ?? pendingProduct;
    if (!product) return;
    const stock = variantStockByVariant.get(variant.id) ?? 0;
    if (stock <= 0) {
      toast.error("Esta variante no tiene stock disponible.");
      return;
    }
    const existing = cart.find(
      (item) => item.productId === product.id && item.variantId === variant.id,
    );
    if (existing && existing.qty >= stock) {
      toast.error("No hay más stock de esta variante.");
      return;
    }
    const price = resolveUnitPrice(product, 1, variant.priceOverride);
    setCart((currentCart) => {
      const item = currentCart.find(
        (entry) => entry.productId === product.id && entry.variantId === variant.id,
      );
      if (item) {
        if (item.qty >= stock) return currentCart; // tope de stock (evita sobrepasar)
        const newQty = item.qty + 1;
        return currentCart.map((entry) =>
          entry.productId === product.id && entry.variantId === variant.id
            ? {
                ...entry,
                qty: newQty,
                price: resolveUnitPrice(product, newQty, variant.priceOverride),
                isWholesalePrice: isWholesaleActive(product, newQty, variant.priceOverride),
              }
            : entry,
        );
      }
      return [
        ...currentCart,
        {
          productId: product.id,
          name: product.name,
          qty: 1,
          price,
          isWholesalePrice: isWholesaleActive(product, 1, variant.priceOverride),
          priceIncludesTax: product.priceIncludesTax,
          image: getProductImage(product) ?? undefined,
          barcode: variant.barcode ?? product.barcode,
          variantId: variant.id,
          variantLabel: variant.label,
        },
      ];
    });
    toast.success(`${product.name} (${variant.label}) agregado al carrito`, { duration: 1500 });
    setPendingProduct(null);
  };

  const addProduct = (product: Product) => {
    if (product.hasVariants) {
      openVariantPicker(product);
      return;
    }
    if (!product.isService && product.stock === 0) {
      toast.error("Este producto no tiene stock disponible.");
      return;
    }

    const existingItem = cart.find((item) => item.productId === product.id && !item.variantId);
    if (!product.isService && existingItem && existingItem.qty >= product.stock) {
      toast.error("No hay más stock disponible para este producto.");
      return;
    }

    setCart((currentCart) => {
      const item = currentCart.find((entry) => entry.productId === product.id && !entry.variantId);
      if (item) {
        if (!product.isService && item.qty >= product.stock) return currentCart; // tope de stock (evita sobrepasar)
        const newQty = item.qty + 1;
        return currentCart.map((entry) =>
          entry.productId === product.id && !entry.variantId
            ? {
                ...entry,
                qty: newQty,
                price: resolveUnitPrice(product, newQty),
                isWholesalePrice: isWholesaleActive(product, newQty),
              }
            : entry,
        );
      }
      return [
        ...currentCart,
        {
          productId: product.id,
          name: product.name,
          qty: 1,
          price: resolveUnitPrice(product, 1),
          isWholesalePrice: isWholesaleActive(product, 1),
          priceIncludesTax: product.priceIncludesTax,
          image: getProductImage(product) ?? undefined,
          barcode: product.barcode,
        },
      ];
    });

    toast.success(`${product.name} agregado al carrito`, { duration: 1500 });
  };

  // Barcode scanner support: scanners type the code and press Enter. On Enter we
  // add the matching product to the cart and clear the box, ready for the next scan.
  const handleScan = (rawCode: string) => {
    const code = rawCode.trim();
    if (!code) return;
    const exact = locatedProducts.find((product) => product.barcode && product.barcode === code);
    if (exact) {
      addProduct(exact);
      setQuery("");
      return;
    }
    // ¿Es el código de barras de una variante? La agrega directo (sin abrir el selector).
    const variantHit = variantBarcodeIndex.get(code);
    if (variantHit) {
      addVariantToCart(variantHit.variant, variantHit.product);
      setQuery("");
      return;
    }
    const product = filteredProducts.length === 1 ? filteredProducts[0] : null;
    if (product) {
      addProduct(product);
      setQuery("");
      return;
    }
    // Nothing matched the scanned code; if there are several matches (manual
    // typing), leave the search so the cashier can pick from the list.
    if (filteredProducts.length === 0) {
      toast.error("No se encontró un producto con ese código.");
      setQuery("");
    }
  };

  // Identificador único de línea del carrito: un producto sin variante usa su id;
  // con variante, producto+variante (así dos variantes del mismo producto son
  // líneas distintas).
  const lineKey = (item: CartItem) =>
    item.variantId ? `${item.productId}::${item.variantId}` : item.productId;

  const increment = (lineId: string) => {
    setCart((currentCart) =>
      currentCart.map((item) => {
        if (lineKey(item) !== lineId) return item;
        const isService = !item.variantId && productById.get(item.productId)?.isService;
        const stock = item.variantId
          ? (variantStockByVariant.get(item.variantId) ?? item.qty)
          : (productById.get(item.productId)?.stock ?? item.qty);
        if (!isService && item.qty >= stock) {
          toast.error("No hay más stock disponible.");
          return item;
        }
        const newQty = item.qty + 1;
        if (item.variantId) return { ...item, qty: newQty }; // mayoreo no aplica a variantes (alcance v1)
        const product = productById.get(item.productId);
        if (!product) return { ...item, qty: newQty };
        return {
          ...item,
          qty: newQty,
          price: resolveUnitPrice(product, newQty),
          isWholesalePrice: isWholesaleActive(product, newQty),
        };
      }),
    );
  };

  const decrement = (lineId: string) => {
    setCart((currentCart) =>
      currentCart.flatMap((item) => {
        if (lineKey(item) !== lineId) return [item];
        if (item.qty <= 1) return [];
        const newQty = item.qty - 1;
        if (item.variantId) return [{ ...item, qty: newQty }];
        const product = productById.get(item.productId);
        if (!product) return [{ ...item, qty: newQty }];
        return [
          {
            ...item,
            qty: newQty,
            price: resolveUnitPrice(product, newQty),
            isWholesalePrice: isWholesaleActive(product, newQty),
          },
        ];
      }),
    );
  };

  const remove = (lineId: string) => {
    setCart((currentCart) => currentCart.filter((item) => lineKey(item) !== lineId));
  };

  // Guarda el nuevo orden manual del catálogo (arrastrar tarjetas en el POS,
  // interruptor en Configuración). Solo se llama con la lista completa sin
  // filtros (ver ProductCatalog), así el orden guardado es siempre coherente.
  const handleReorderProducts = async (reordered: Product[]) => {
    try {
      await reorderProducts(reordered.map((p) => p.id));
      await reload();
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo guardar el nuevo orden."));
    }
  };

  // Edición directa de cantidad (para productos por peso/decimales, ej. 2.700 kg).
  const setQty = (lineId: string, qty: number) => {
    if (!Number.isFinite(qty) || qty <= 0) return;
    setCart((currentCart) =>
      currentCart.map((item) => {
        if (lineKey(item) !== lineId) return item;
        const isService = !item.variantId && productById.get(item.productId)?.isService;
        const stock = item.variantId
          ? (variantStockByVariant.get(item.variantId) ?? qty)
          : (productById.get(item.productId)?.stock ?? qty);
        if (!isService && qty > stock) {
          toast.error("No hay más stock disponible.");
          if (item.variantId) return { ...item, qty: stock };
          const cappedProduct = productById.get(item.productId);
          if (!cappedProduct) return { ...item, qty: stock };
          return {
            ...item,
            qty: stock,
            price: resolveUnitPrice(cappedProduct, stock),
            isWholesalePrice: isWholesaleActive(cappedProduct, stock),
          };
        }
        if (item.variantId) return { ...item, qty }; // mayoreo no aplica a variantes (alcance v1)
        const product = productById.get(item.productId);
        if (!product) return { ...item, qty };
        return {
          ...item,
          qty,
          price: resolveUnitPrice(product, qty),
          isWholesalePrice: isWholesaleActive(product, qty),
        };
      }),
    );
  };

  const handleCreateCustomer = async (input: {
    name: string;
    documentNumber?: string;
    phone?: string;
    address?: string;
  }) => {
    if (isDemo) {
      blockDemoAction();
      return;
    }
    if (!session) return;
    try {
      const newId = await createCustomer(session, input);
      await reload();
      if (newId) setCustomer(newId);
      toast.success(`Cliente "${input.name}" creado y seleccionado.`);
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo crear el cliente."));
    }
  };

  // IVA line-by-line: respects whether the comprobante charges IVA and whether
  // each product price already includes it. Mirrors the create_sale RPC.
  const { total, subtotal, igv } = useMemo(() => {
    const charges =
      (documentTypes.find((d) => d.name === docType)?.chargesIva ?? true) && settings.ivaEnabled;
    const rate = settings.taxRate;
    let runningTotal = 0;
    let runningTax = 0;
    for (const item of cart) {
      const line = Math.round(item.qty * item.price * 100) / 100;
      if (!charges) {
        runningTotal += line;
      } else if (item.priceIncludesTax !== false) {
        runningTotal += line;
        runningTax += Math.round((line - line / (1 + rate)) * 100) / 100;
      } else {
        const lineTax = Math.round(line * rate * 100) / 100;
        runningTotal += line + lineTax;
        runningTax += lineTax;
      }
    }
    return {
      total: runningTotal,
      igv: runningTax,
      subtotal: Math.round((runningTotal - runningTax) * 100) / 100,
    };
  }, [cart, docType, documentTypes, settings.taxRate, settings.ivaEnabled]);

  const checkout = async () => {
    if (cart.length === 0) {
      toast.error("El carrito está vacío.");
      return;
    }

    if (isDemo) {
      blockDemoAction();
      return;
    }

    const validCustomer = customers.some((entry) => entry.id === customer);
    const isCredit = method === "Crédito";
    if (isCredit && !validCustomer) {
      toast.error("Elige un cliente registrado para vender a crédito.");
      return;
    }

    const selectedMethodKind = activeMethods.find((item) => item.label === method)?.kind;
    const needsReference =
      selectedMethodKind === "card" ||
      selectedMethodKind === "instant_transfer" ||
      selectedMethodKind === "bank_transfer";
    if (needsReference && paymentReference.length !== 4) {
      toast.error(`Ingresa los últimos 4 dígitos de la referencia de ${method}.`);
      return;
    }

    setIsCheckingOut(true);

    try {
      const amount = total;
      const sale = await createSaleFromCart({
        customerId: validCustomer ? customer : null,
        documentType: docType,
        paymentMethod: method,
        items: cart,
        companyId: session?.companyId,
        locationId: posLocationId,
        exchangeRate: settings.countryCode === "VE" ? exchangeRate.rate : null,
        exchangeRateCurrency: settings.countryCode === "VE" ? exchangeRate.currencyLabel : null,
        isCredit,
        paymentReference: needsReference ? paymentReference : null,
      });
      const saleId = sale?.id ?? "reciente";
      // Venta a crédito: no ha entrado dinero todavía, no se acredita a ningún
      // banco hasta que se registre un abono (Cuentas por Cobrar).
      if (!isCredit && bankAccountId && sale?.databaseId && session) {
        try {
          await createBankMovement(session, {
            accountId: bankAccountId,
            direction: "in",
            amount,
            concept: `Venta ${saleId}`,
            reference: needsReference ? paymentReference : null,
            saleId: sale.databaseId,
            exchangeRate: settings.countryCode === "VE" ? exchangeRate.rate : null,
            exchangeRateCurrency: settings.countryCode === "VE" ? exchangeRate.currencyLabel : null,
          });
        } catch (bankError) {
          toast.error(getErrorMessage(bankError, "La venta se registró, pero no se pudo acreditar a la cuenta."));
        }
      }
      setCart([]);
      setPaymentReference("");
      setBankAccountId("");
      await reload();
      await reloadLocationStock();
      const secondary =
        settings.countryCode === "VE" && exchangeRate.rate != null
          ? convertToSecondaryAmount(amount, settings.currencyCode, exchangeRate.rate, exchangeRate.currencyLabel)
          : null;
      setSuccess({ amount, id: saleId, secondary });
      setTimeout(() => {
        navigate({ to: "/ventas/$id", params: { id: saleId } });
      }, 1700);
    } catch (error) {
      toast.error(getErrorMessage(error, "No se pudo registrar la venta."));
    } finally {
      setIsCheckingOut(false);
    }
  };

  const cartProps = {
    cart,
    customers,
    customer,
    docType,
    documentTypes,
    method,
    paymentMethods: activeMethods,
    paymentReference,
    bankAccounts,
    bankAccountId,
    subtotal,
    igv,
    total,
    isCheckingOut,
    onCustomerChange: setCustomer,
    onDocTypeChange: setDocType,
    onMethodChange: setMethod,
    onPaymentReferenceChange: setPaymentReference,
    onBankAccountChange: setBankAccountId,
    onIncrement: increment,
    onDecrement: decrement,
    onSetQty: setQty,
    onRemove: remove,
    onCheckout: checkout,
    onCreateCustomer: handleCreateCustomer,
  };

  // Sin sucursal concreta (admin con "Todas las tiendas") no se puede vender:
  // se pide elegir una en el selector de arriba.
  if (!posLocationId) {
    return (
      <AppShell>
        <div className="grid min-h-[60vh] place-items-center px-4">
          <div className="max-w-sm text-center">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary">
              <Store className="h-7 w-7" />
            </div>
            <h2 className="mt-4 text-lg font-bold">Elige una sucursal</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Selecciona la sucursal en el menú de arriba para empezar a vender.
            </p>
          </div>
        </div>
      </AppShell>
    );
  }

  if (posLocationInactive) {
    return (
      <AppShell>
        <div className="grid min-h-[60vh] place-items-center px-4">
          <div className="max-w-sm text-center">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary">
              <Store className="h-7 w-7" />
            </div>
            <h2 className="mt-4 text-lg font-bold">Sucursal no disponible</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Tu sucursal asignada está desactivada. Pide a un administrador que te asigne una
              sucursal activa para poder vender.
            </p>
          </div>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell>
      {error && source === "demo-fallback" && (
        <div className="mb-4 rounded-2xl border border-warm/30 bg-warm/10 px-3.5 py-2.5 text-sm text-foreground">
          No se pudo leer Supabase todavía. Mostrando catálogo de prueba.
        </div>
      )}
      <div className="grid gap-4 pb-24 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-6 lg:pb-0">
        <ProductCatalog
          products={filteredProducts}
          categories={categories}
          query={query}
          category={category}
          isLoading={isLoading}
          reorderEnabled={settings.posReorderEnabled}
          onQueryChange={setQuery}
          onCategoryChange={setCategory}
          onAddProduct={addProduct}
          onScan={handleScan}
          onReorder={handleReorderProducts}
        />
        <SaleCart
          className="hidden lg:sticky lg:top-0 lg:flex lg:max-h-[calc(100dvh-6.5rem)] lg:flex-col lg:self-start"
          {...cartProps}
        />
        <MobileSaleCart {...cartProps} />
      </div>
      <VariantSelectorDialog
        product={pendingProduct}
        variants={pendingVariants}
        loading={variantLoading}
        variantStock={variantStockByVariant}
        onSelect={addVariantToCart}
        onClose={() => setPendingProduct(null)}
      />
      <SuccessOverlay
        open={!!success}
        title="¡Venta registrada!"
        subtitle={
          success
            ? `Cobro de ${formatMoney(success.amount)}${
                success.secondary ? ` (${formatSecondaryAmount(success.secondary)})` : ""
              } completado`
            : undefined
        }
      />
    </AppShell>
  );
}
