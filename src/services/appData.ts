import {
  categories as demoCategories,
  customers as demoCustomers,
  products as demoProducts,
  sales as demoSales,
  suppliers as demoSuppliers,
} from "@/data/demo";
import { getMarketByCountryCode } from "@/data/markets";
import { supabase } from "@/integrations/supabase/client";
import type { Json, Tables } from "@/integrations/supabase/types";

type CategoryRow = Tables<"categories">;
type CompanyRow = Tables<"companies">;
type CustomerRow = Tables<"customers">;
type ProductRow = Tables<"products">;
type SaleItemRow = Tables<"sale_items">;
type SaleRow = Tables<"sales">;
type SupplierRow = Tables<"suppliers">;
import type { BusinessSettings } from "@/lib/businessSettings";
import type {
  CartItem,
  Category,
  Customer,
  DemoSession,
  DocumentType,
  Product,
  ProductVariant,
  Sale,
  Supplier,
} from "@/types";

export interface CompanyCatalog {
  categories: Category[];
  products: Product[];
  customers: Customer[];
  suppliers: Supplier[];
}

export interface DashboardData {
  totalToday: number;
  salesTodayCount: number;
  totalMonth: number;
  productsCount: number;
  customersCount: number;
  lowStockCount: number;
  lowStockProducts: { id: string; name: string; stock: number; unit: string }[];
  recentSales: { id: string; date: string; customer: string; method: string; total: number }[];
  salesLast7Days: { day: string; total: number }[];
  salesByCategory: { name: string; value: number }[];
  salesByMethod: { name: string; value: number }[];
}

/** Stock de un producto en un punto de venta concreto. */
export interface ProductLocationStock {
  locationId: string;
  stock: number;
}

export interface CreateProductInput {
  name: string;
  barcode?: string;
  categoryId?: string;
  /** Proveedor habitual del producto (a quién se le compra). */
  supplierId?: string | null;
  cost: number;
  price: number;
  stock: number;
  unit: string;
  /** Whether the entered price already includes tax (IVA). */
  priceIncludesTax?: boolean;
  /** Optional product photo (data URL or image URL). Pass null to clear. */
  imageUrl?: string | null;
  /** Precio por mayor (opcional). Pasar null para quitarlo. */
  wholesalePrice?: number | null;
  /** Cantidad mínima para que aplique wholesalePrice. Pasar null para quitarlo. */
  wholesaleMinQty?: number | null;
  /** Servicio (sin stock/sucursal/unidad/variantes). */
  isService?: boolean;
  /**
   * Puntos de venta donde está el producto + su stock en cada uno. Si se pasa,
   * `stock` (total) se calcula como la suma y se sincroniza product_locations.
   */
  locations?: ProductLocationStock[];
}

export interface CreateCustomerInput {
  name: string;
  documentNumber?: string;
  phone?: string;
  email?: string;
  address?: string;
}

export interface CreateSupplierInput {
  name: string;
  documentNumber?: string;
  phone?: string;
  email?: string;
}

export interface UpdateCompanySettingsInput {
  businessName: string;
  fiscalId?: string;
  address?: string;
  phone?: string;
  /** Pass to set/clear the store logo; omit to leave it unchanged. */
  logoUrl?: string | null;
  /** Rubro/perfil de la empresa; omitir para no cambiarlo. */
  businessType?: string;
}

// Single-row platform branding (SaaS name + logo). Seeded by the installer.
const PLATFORM_SETTINGS_ID = "00000000-0000-4000-8000-0000000000a1";

export interface PlatformBranding {
  name: string;
  logoUrl: string | null;
}

export async function fetchPlatformBranding(): Promise<PlatformBranding> {
  try {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const { data, error } = await (supabase as any)
      .from("platform_settings")
      .select("brand_name, logo_url")
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return {
      name: (data?.brand_name as string) || "Tu Tienda",
      logoUrl: (data?.logo_url as string | null) ?? null,
    };
  } catch {
    return { name: "Tu Tienda", logoUrl: null };
  }
}

export async function updatePlatformLogo(logoUrl: string | null) {
  const { error } = await (supabase as any)
    .from("platform_settings")
    .update({ logo_url: logoUrl, updated_at: new Date().toISOString() })
    .eq("id", PLATFORM_SETTINGS_ID);
  if (error) throw error;
}

export const demoCatalog: CompanyCatalog = {
  categories: demoCategories,
  products: demoProducts,
  customers: demoCustomers,
  suppliers: demoSuppliers,
};

function toNumber(value: unknown, fallback = 0) {
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function toSaleType(value: string): Sale["type"] {
  return value?.trim() || "Ticket";
}

function toPaymentMethod(value: string): Sale["method"] {
  return value?.trim() || "Efectivo";
}

// Fecha LOCAL en formato YYYY-MM-DD (no UTC). Antes se usaba toISOString() (UTC),
// por lo que las ventas de la tarde/noche en zonas con offset negativo (ej. Ecuador
// UTC-5) caían al día siguiente en reportes y dashboard. Ahora se agrupan por el día
// local del negocio.
function localDateKey(value: string | number | Date) {
  const d = value instanceof Date ? value : new Date(value);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function normalizeDate(value: string) {
  return localDateKey(value);
}

function mapCategory(row: Pick<CategoryRow, "id" | "name" | "active">): Category {
  return {
    id: row.id,
    name: row.name,
    active: row.active,
  };
}

function mapProduct(row: ProductRow, categoryById: Map<string, string>): Product {
  return {
    id: row.id,
    categoryId: row.category_id ?? undefined,
    supplierId: (row as { supplier_id?: string | null }).supplier_id ?? null,
    name: row.name,
    category: row.category_id
      ? (categoryById.get(row.category_id) ?? "Sin categoría")
      : "Sin categoría",
    barcode: row.barcode ?? "",
    cost: toNumber(row.cost),
    price: toNumber(row.price),
    stock: toNumber(row.stock),
    unit: row.unit,
    image: (row as { image_url?: string | null }).image_url ?? undefined,
    priceIncludesTax: (row as { price_includes_tax?: boolean | null }).price_includes_tax ?? true,
    hasVariants: (row as { has_variants?: boolean | null }).has_variants ?? false,
    variantAttributes:
      (row as { variant_attributes?: string[] | null }).variant_attributes ?? undefined,
    sortOrder: toNumber((row as { sort_order?: number | null }).sort_order),
    wholesalePrice:
      (row as { wholesale_price?: number | string | null }).wholesale_price == null
        ? null
        : toNumber((row as { wholesale_price?: number | string | null }).wholesale_price),
    wholesaleMinQty:
      (row as { wholesale_min_qty?: number | string | null }).wholesale_min_qty == null
        ? null
        : toNumber((row as { wholesale_min_qty?: number | string | null }).wholesale_min_qty),
    isService: Boolean((row as { is_service?: boolean | null }).is_service),
  };
}

function mapCustomer(row: CustomerRow): Customer {
  return {
    id: row.id,
    name: row.name,
    doc: row.document_number ?? "-",
    phone: row.phone ?? "-",
  };
}

function mapSupplier(row: SupplierRow): Supplier {
  return {
    id: row.id,
    name: row.name,
    ruc: row.document_number ?? "-",
    phone: row.phone ?? "-",
  };
}

function mapSale(row: SaleRow, items: SaleItemRow[], orderNumber?: string | null): Sale {
  return {
    id: row.sale_number || row.id,
    databaseId: row.id,
    date: normalizeDate(row.sale_date),
    createdAt: row.created_at ?? row.sale_date,
    type: toSaleType(row.document_type),
    method: toPaymentMethod(row.payment_method),
    customer: row.customer_name,
    customerId: row.customer_id ?? null,
    items: items.map((item) => ({
      productId: item.product_id ?? item.id,
      name: item.product_name,
      qty: toNumber(item.qty, 1),
      price: toNumber(item.unit_price),
      variantLabel: (item as { variant_label?: string | null }).variant_label ?? undefined,
    })),
    subtotal: toNumber(row.subtotal),
    igv: toNumber(row.tax),
    total: toNumber(row.total),
    exchangeRate: (row as unknown as { exchange_rate?: number | null }).exchange_rate ?? null,
    exchangeRateCurrency:
      (row as unknown as { exchange_rate_currency?: string | null }).exchange_rate_currency ?? null,
    balanceDue: toNumber((row as unknown as { balance_due?: number | null }).balance_due),
    paymentReference:
      (row as unknown as { payment_reference?: string | null }).payment_reference ?? null,
    sellerId: (row as unknown as { created_by?: string | null }).created_by ?? null,
    locationId: (row as unknown as { location_id?: string | null }).location_id ?? null,
    orderNumber: orderNumber ?? null,
    notes: (row as unknown as { notes?: string | null }).notes ?? null,
  };
}

function groupSaleItemsBySale(items: SaleItemRow[]) {
  return items.reduce((map, item) => {
    const saleItems = map.get(item.sale_id) ?? [];
    saleItems.push(item);
    map.set(item.sale_id, saleItems);
    return map;
  }, new Map<string, SaleItemRow[]>());
}

// Friendly, schema-free error messages. We never surface raw PostgREST / Postgres
// payloads to end users — they can leak table/column names. Validation errors
// thrown by our own code (lowercase first letter, no codes) pass through.
const SAFE_USER_MESSAGE_RE = /^[A-ZÁÉÍÓÚÑa-záéíóúñ]/; // starts with a letter, looks like prose

function isSafeUserMessage(message: string): boolean {
  if (!message) return false;
  if (message.length > 240) return false;
  // Hide anything that looks like a Postgres/PostgREST error.
  if (/\b(relation|column|schema|constraint|function|operator|policy|rls)\b/i.test(message)) {
    return false;
  }
  if (/(SQLSTATE|pg_|duplicate key value|violates)/i.test(message)) return false;
  return SAFE_USER_MESSAGE_RE.test(message);
}

export function getErrorMessage(error: unknown, fallback = "No se pudo completar la operación.") {
  let raw = "";
  if (error instanceof Error) raw = error.message;
  else if (typeof error === "object" && error && "message" in error) {
    raw = String((error as { message: unknown }).message ?? "");
  } else if (typeof error === "string") raw = error;

  // Log full error to console for the dev / browser debugger.
  if (typeof console !== "undefined") console.warn("[App]", error);

  // Map a few common Postgres signals to friendly Spanish.
  if (/permission denied|row-level security|policy/i.test(raw)) {
    return "No tienes permisos para realizar esta acción.";
  }
  if (/duplicate key value|unique constraint/i.test(raw)) {
    return "Ya existe un registro con esos datos.";
  }
  if (/foreign key/i.test(raw)) {
    return "No se puede completar: hay datos relacionados que dependen de este registro.";
  }
  if (/network|fetch failed|failed to fetch/i.test(raw)) {
    return "Sin conexión con el servidor. Intenta de nuevo.";
  }
  return isSafeUserMessage(raw) ? raw : fallback;
}

function requireCompanyId(session: DemoSession) {
  if (!session.companyId) throw new Error("La sesión no tiene empresa asociada.");
  return session.companyId;
}

export interface DashboardProductLite {
  id: string;
  name: string;
  stock: number;
  unit: string;
  isService: boolean;
}

// Versión liviana del catálogo, solo para el Dashboard: ahí solo se cuentan
// productos/clientes y se listan los de poco stock, nunca se muestra la foto.
// fetchCompanyCatalog trae TODO el producto incluida la foto (guardada como
// base64 en la fila, puede pesar cientos de KB por producto) — innecesario
// acá y es la principal causa de que el dashboard tarde en cargar.
export async function fetchDashboardCatalog(
  companyId?: string,
): Promise<{ products: DashboardProductLite[]; customersCount: number }> {
  const productsQuery = supabase
    .from("products")
    .select("id, name, stock, unit, is_service")
    .is("deleted_at", null)
    .eq("active", true);
  const customersQuery = supabase
    .from("customers")
    .select("id", { count: "exact", head: true })
    .is("deleted_at", null);

  const [productsResult, customersResult] = await Promise.all([
    companyId ? productsQuery.eq("company_id", companyId) : productsQuery,
    companyId ? customersQuery.eq("company_id", companyId) : customersQuery,
  ]);
  if (productsResult.error) throw productsResult.error;
  if (customersResult.error) throw customersResult.error;

  return {
    products: ((productsResult.data ?? []) as any[]).map((row) => ({
      id: row.id,
      name: row.name,
      stock: toNumber(row.stock),
      unit: row.unit,
      isService: Boolean(row.is_service),
    })),
    customersCount: customersResult.count ?? 0,
  };
}

export async function fetchCompanyCatalog(companyId?: string): Promise<CompanyCatalog> {
  const categoriesQuery = supabase
    .from("categories")
    .select("id, name, active")
    .is("deleted_at", null);
  const productsQuery = supabase
    .from("products")
    .select(
      "id, company_id, category_id, supplier_id, name, barcode, cost, price, stock, unit, image_url, price_includes_tax, has_variants, variant_attributes, active, is_demo_data, created_at, updated_at, deleted_at, sort_order, wholesale_price, wholesale_min_qty, is_service",
    )
    .is("deleted_at", null)
    .eq("active", true);
  const customersQuery = supabase
    .from("customers")
    .select(
      "id, company_id, name, document_number, phone, email, is_demo_data, created_at, updated_at, deleted_at",
    )
    .is("deleted_at", null);
  const suppliersQuery = supabase
    .from("suppliers")
    .select(
      "id, company_id, name, document_number, phone, email, is_demo_data, created_at, updated_at, deleted_at",
    )
    .is("deleted_at", null);

  const [categoriesResult, productsResult, customersResult, suppliersResult] = await Promise.all([
    (companyId ? categoriesQuery.eq("company_id", companyId) : categoriesQuery).order("name"),
    (companyId ? productsQuery.eq("company_id", companyId) : productsQuery)
      .order("sort_order")
      .order("name"),
    (companyId ? customersQuery.eq("company_id", companyId) : customersQuery).order("name"),
    (companyId ? suppliersQuery.eq("company_id", companyId) : suppliersQuery).order("name"),
  ]);

  const error =
    categoriesResult.error ||
    productsResult.error ||
    customersResult.error ||
    suppliersResult.error;
  if (error) throw error;

  const categories = (categoriesResult.data ?? []).map(mapCategory);
  const categoryById = new Map(categories.map((category) => [category.id, category.name]));

  return {
    categories,
    products: ((productsResult.data ?? []) as unknown as ProductRow[]).map((row) =>
      mapProduct(row, categoryById),
    ),
    customers: ((customersResult.data ?? []) as CustomerRow[]).map(mapCustomer),
    suppliers: ((suppliersResult.data ?? []) as SupplierRow[]).map(mapSupplier),
  };
}

export async function fetchSales(companyId?: string, locationId?: string): Promise<Sale[]> {
  // exchange_rate/exchange_rate_currency son columnas nuevas que aún no están en el
  // archivo de tipos generado por Supabase; se castea igual que otras tablas nuevas.
  let salesQuery = (supabase as any)
    .from("sales")
    .select(
      "id, company_id, location_id, customer_id, sale_number, document_type, payment_method, customer_name, sale_date, subtotal, tax, total, status, created_by, is_demo_data, created_at, updated_at, deleted_at, exchange_rate, exchange_rate_currency, balance_due, payment_reference, notes",
    )
    .is("deleted_at", null);
  if (companyId) salesQuery = salesQuery.eq("company_id", companyId);
  if (locationId) salesQuery = salesQuery.eq("location_id", locationId);
  const { data: salesRows, error: salesError } = await salesQuery.order("sale_date", {
    ascending: false,
  });

  if (salesError) throw salesError;
  if (!salesRows?.length) return [];

  const saleIds = salesRows.map((sale: { id: string }) => sale.id);
  const { data: itemRows, error: itemsError } = await supabase
    .from("sale_items")
    .select(
      "id, company_id, sale_id, product_id, product_name, variant_label, qty, unit_price, total, cost, is_demo_data, created_at",
    )
    .in("sale_id", saleIds);

  if (itemsError) throw itemsError;

  const itemsBySale = groupSaleItemsBySale((itemRows ?? []) as SaleItemRow[]);

  // N° del pedido de origen, para las ventas que salieron de "Completar y
  // facturar" un pedido (orders.sale_id -> sales.id, no al revés).
  const { data: orderRows } = await (supabase as any)
    .from("orders")
    .select("sale_id, order_number")
    .in("sale_id", saleIds);
  const orderNumberBySale = new Map<string, string>(
    (orderRows ?? []).map((row: { sale_id: string; order_number: string }) => [
      row.sale_id,
      row.order_number,
    ]),
  );

  return (salesRows as SaleRow[]).map((sale) =>
    mapSale(sale, itemsBySale.get(sale.id) ?? [], orderNumberBySale.get(sale.id)),
  );
}

/**
 * Ventas recientes (limitadas) para widgets — evita traer todas las ventas.
 * Solo cabecera; no carga sale_items.
 */
export async function fetchRecentSales(
  companyId?: string,
  locationId?: string,
  limit = 4,
): Promise<{ id: string; date: string; customer: string; method: string; total: number }[]> {
  let q = supabase
    .from("sales")
    .select("id, customer_name, payment_method, sale_date, total")
    .is("deleted_at", null);
  if (companyId) q = q.eq("company_id", companyId);
  if (locationId) q = q.eq("location_id", locationId);
  const { data, error } = await q.order("sale_date", { ascending: false }).limit(limit);
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id as string,
    date: localDateKey(new Date(row.sale_date as string)),
    customer: (row.customer_name as string) ?? "Público general",
    method: (row.payment_method as string) ?? "Efectivo",
    total: Number(row.total) || 0,
  }));
}

/**
 * Agregados calculados en Postgres (RPCs) — sin el tope de 1000 filas de la Data API.
 * `tz` debe ser la zona horaria del negocio (ej. 'America/Lima').
 */
export interface SalesAggregates {
  totalToday: number;
  salesTodayCount: number;
  totalMonth: number;
  salesLast7Days: { day: string; total: number }[];
  salesByCategory: { name: string; value: number }[];
  salesByMethod: { name: string; value: number }[];
}

export async function fetchSalesAggregates(
  tz: string,
  locationId?: string,
  from?: string,
  to?: string,
): Promise<SalesAggregates> {
  const locParam = (locationId ?? null) as unknown as string;
  const tzParam = tz || "UTC";
  const fromParam = (from ?? null) as unknown as string;
  const toParam = (to ?? null) as unknown as string;

  const [totalsRes, byDayRes, byCatRes, byMethodRes] = await Promise.all([
    supabase.rpc("dashboard_sales_totals", { p_location_id: locParam, p_tz: tzParam }),
    supabase.rpc("sales_by_day", { p_location_id: locParam, p_tz: tzParam, p_days: 7 }),
    supabase.rpc("sales_by_category", {
      p_location_id: locParam,
      p_tz: tzParam,
      p_from: fromParam,
      p_to: toParam,
    }),
    supabase.rpc("sales_by_payment_method", {
      p_location_id: locParam,
      p_tz: tzParam,
      p_from: fromParam,
      p_to: toParam,
    }),
  ]);

  if (totalsRes.error) throw totalsRes.error;
  if (byDayRes.error) throw byDayRes.error;
  if (byCatRes.error) throw byCatRes.error;
  if (byMethodRes.error) throw byMethodRes.error;

  const totals = (totalsRes.data?.[0] ?? {
    total_today: 0,
    count_today: 0,
    total_month: 0,
    count_month: 0,
  }) as {
    total_today: number | string;
    count_today: number | string;
    total_month: number | string;
    count_month: number | string;
  };

  return {
    totalToday: Number(totals.total_today) || 0,
    salesTodayCount: Number(totals.count_today) || 0,
    totalMonth: Number(totals.total_month) || 0,
    salesLast7Days: ((byDayRes.data ?? []) as { day: string; total: number | string }[]).map(
      (row) => ({
        day: new Date(`${row.day}T00:00:00`).toLocaleDateString("es", {
          weekday: "short",
          day: "2-digit",
        }),
        total: Number(row.total) || 0,
      }),
    ),
    salesByCategory: ((byCatRes.data ?? []) as { category: string; total: number | string }[]).map(
      (row) => ({
        name: row.category ?? "Sin categoría",
        value: Number(row.total) || 0,
      }),
    ),
    salesByMethod: ((byMethodRes.data ?? []) as { method: string; total: number | string }[]).map(
      (row) => ({
        name: row.method ?? "Otro",
        value: Number(row.total) || 0,
      }),
    ),
  };
}

export async function fetchSaleById(publicId: string, companyId?: string): Promise<Sale | null> {
  const sales = await fetchSales(companyId);
  return sales.find((sale) => sale.id === publicId || sale.databaseId === publicId) ?? null;
}

export async function createSaleFromCart({
  customerId,
  documentType,
  paymentMethod,
  items,
  companyId,
  locationId,
  exchangeRate,
  exchangeRateCurrency,
  isCredit,
  downPayment,
  paymentReference,
}: {
  customerId: string | null;
  documentType: Sale["type"];
  paymentMethod: Sale["method"];
  items: CartItem[];
  companyId?: string;
  locationId?: string | null;
  /** Tasa del día (BCV/manual) a guardar junto con la venta, si aplica (Venezuela). */
  exchangeRate?: number | null;
  exchangeRateCurrency?: string | null;
  /** Venta a crédito: exige cliente y deja un saldo pendiente (total - abono inicial). */
  isCredit?: boolean;
  downPayment?: number;
  /** Últimos 4 dígitos de referencia (tarjeta, pago móvil, transferencia). */
  paymentReference?: string | null;
}) {
  const { data, error } = await (supabase as any).rpc("create_sale", {
    p_customer_id: (customerId ?? null) as unknown as string,
    p_document_type: documentType,
    p_payment_method: paymentMethod,
    p_items: items.map((item) => ({
      product_id: item.productId,
      qty: item.qty,
      unit_price: item.price,
      variant_id: item.variantId ?? null,
    })),
    p_location_id: locationId ?? undefined,
    p_exchange_rate: exchangeRate ?? null,
    p_exchange_rate_currency: exchangeRateCurrency ?? null,
    p_is_credit: isCredit ?? false,
    p_down_payment: downPayment ?? 0,
    p_payment_reference: paymentReference ?? null,
  });

  if (error) throw error;
  if (!data) throw new Error("Supabase no devolvió la venta.");

  const payload = (typeof data === "object" && data !== null ? data : {}) as {
    sale_id?: string;
    subtotal?: number;
    tax?: number;
    total?: number;
  };
  const saleId = payload.sale_id ?? (typeof data === "string" ? data : null);
  if (!saleId) throw new Error("Supabase no devolvió el ID de la venta.");

  syncProductsToExternalCatalogs(companyId, items.map((item) => item.productId));

  const sale = await fetchSaleById(saleId, companyId);
  if (!sale) return null;
  return {
    ...sale,
    subtotal: payload.subtotal ?? sale.subtotal,
    igv: payload.tax ?? sale.igv,
    total: payload.total ?? sale.total,
  };
}

export async function createCategory(session: DemoSession, name: string) {
  const cleanName = name.trim();
  if (!cleanName) throw new Error("Ingresa el nombre de la categoría.");

  const { data, error } = await supabase
    .from("categories")
    .insert({ company_id: requireCompanyId(session), name: cleanName })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

export async function updateCategory(categoryId: string, name: string) {
  const cleanName = name.trim();
  if (!cleanName) throw new Error("Ingresa el nombre de la categoría.");
  const { error } = await supabase
    .from("categories")
    .update({ name: cleanName })
    .eq("id", categoryId);
  if (error) throw error;
}

export async function deleteCategory(categoryId: string) {
  const { error } = await supabase
    .from("categories")
    .update({ deleted_at: new Date().toISOString(), active: false })
    .eq("id", categoryId);
  if (error) throw error;
}

// ---- Etiquetas (unidades de medida) ----

export interface Unit {
  id: string;
  name: string;
  active: boolean;
}

export async function fetchUnits(companyId?: string): Promise<Unit[]> {
  const query = supabase
    .from("units")
    .select("id, name, active")
    .is("deleted_at", null)
    .order("name");
  const { data, error } = await (companyId ? query.eq("company_id", companyId) : query);
  if (error) throw error;
  return (data ?? []).map((row) => ({ id: row.id, name: row.name, active: row.active }));
}

export async function createUnit(session: DemoSession, name: string) {
  const cleanName = name.trim();
  if (!cleanName) throw new Error("Ingresa el nombre de la etiqueta.");
  const companyId = requireCompanyId(session);

  // Evita duplicados (ej. "und" vs "Unidad", o el mismo nombre con distinta
  // mayúscula): si ya existe uno igual (sin importar mayúsculas/espacios),
  // se reutiliza en vez de crear uno nuevo.
  const { data: existing } = await supabase
    .from("units")
    .select("id, name")
    .eq("company_id", companyId)
    .is("deleted_at", null);
  const match = (existing ?? []).find(
    (unit) => unit.name.trim().toLowerCase() === cleanName.toLowerCase(),
  );
  if (match) return match.id as string;

  const { data, error } = await supabase
    .from("units")
    .insert({ company_id: companyId, name: cleanName })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

export async function updateUnit(
  session: DemoSession,
  unitId: string,
  name: string,
  previousName: string,
) {
  const cleanName = name.trim();
  if (!cleanName) throw new Error("Ingresa el nombre de la etiqueta.");
  const companyId = requireCompanyId(session);
  const { error } = await supabase.from("units").update({ name: cleanName }).eq("id", unitId);
  if (error) throw error;
  // Cascada: renombra la unidad en los productos que la usaban (no hay FK por nombre).
  if (previousName && previousName !== cleanName) {
    await supabase
      .from("products")
      .update({ unit: cleanName })
      .eq("company_id", companyId)
      .eq("unit", previousName);
  }
}

export async function deleteUnit(unitId: string) {
  const { error } = await supabase
    .from("units")
    .update({ deleted_at: new Date().toISOString(), active: false })
    .eq("id", unitId);
  if (error) throw error;
}

export interface PublicReceiptItem {
  productName: string;
  variantLabel: string | null;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface PublicReceipt {
  id: string;
  saleNumber: string;
  saleDate: string;
  documentType: string;
  paymentMethod: string;
  paymentReference: string | null;
  customerName: string;
  subtotal: number;
  tax: number;
  total: number;
  balanceDue: number | null;
  exchangeRate: number | null;
  exchangeRateCurrency: string | null;
  notes: string | null;
  items: PublicReceiptItem[];
  company: {
    name: string;
    logoUrl: string | null;
    fiscalIdLabel: string | null;
    fiscalId: string | null;
    taxName: string | null;
    currencyCode: string;
    locale: string;
  };
}

// Comprobante público de una venta (sin sesión): se comparte por WhatsApp
// como un link en vez de un archivo — ver 27_recibo_publico.sql. Devuelve
// null si la venta no existe (link inválido/venta eliminada).
export async function fetchPublicReceipt(saleId: string): Promise<PublicReceipt | null> {
  const { data, error } = await (supabase as any).rpc("get_public_receipt", { p_sale_id: saleId });
  if (error) throw error;
  if (!data) return null;
  const row = data as Record<string, any>;
  return {
    id: row.id,
    saleNumber: row.sale_number,
    saleDate: row.sale_date,
    documentType: row.document_type,
    paymentMethod: row.payment_method,
    paymentReference: row.payment_reference ?? null,
    customerName: row.customer_name,
    subtotal: Number(row.subtotal) || 0,
    tax: Number(row.tax) || 0,
    total: Number(row.total) || 0,
    balanceDue: row.balance_due != null ? Number(row.balance_due) : null,
    exchangeRate: row.exchange_rate != null ? Number(row.exchange_rate) : null,
    exchangeRateCurrency: row.exchange_rate_currency ?? null,
    notes: row.notes ?? null,
    items: ((row.items ?? []) as Record<string, any>[]).map((item) => ({
      productName: item.product_name,
      variantLabel: item.variant_label ?? null,
      qty: Number(item.qty) || 0,
      unitPrice: Number(item.unit_price) || 0,
      total: Number(item.total) || 0,
    })),
    company: {
      name: row.company?.name ?? "",
      logoUrl: row.company?.logo_url ?? null,
      fiscalIdLabel: row.company?.fiscal_id_label ?? null,
      fiscalId: row.company?.fiscal_id ?? null,
      taxName: row.company?.tax_name ?? null,
      currencyCode: row.company?.currency_code ?? "USD",
      locale: row.company?.locale ?? "es",
    },
  };
}

// True when PostgREST rejects a write because a column isn't in the schema yet
// (e.g. `address` before its migration is applied). Lets writes degrade safely.
function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST204" ||
    /could not find the .* column|column .* does not exist/i.test(error.message ?? "")
  );
}

export async function createCustomer(session: DemoSession, input: CreateCustomerInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Ingresa el nombre del cliente.");

  const base = {
    company_id: requireCompanyId(session),
    name,
    document_number: input.documentNumber?.trim() || null,
    phone: input.phone?.trim() || null,
    email: input.email?.trim() || null,
  };
  const address = input.address?.trim() || null;

  let res = await supabase
    .from("customers")
    .insert({ ...base, address } as never)
    .select("id")
    .single();
  if (res.error && isMissingColumnError(res.error)) {
    res = await supabase.from("customers").insert(base).select("id").single();
  }
  if (res.error) throw res.error;
  return res.data!.id as string;
}

// Reads a customer's address on demand (used to prefill the edit form).
export async function getCustomerAddress(customerId: string): Promise<string> {
  const { data, error } = await supabase
    .from("customers")
    .select("address")
    .eq("id", customerId)
    .maybeSingle();
  if (error || !data) return "";
  return (data as { address?: string | null }).address ?? "";
}

export async function createSupplier(session: DemoSession, input: CreateSupplierInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Ingresa la razón social.");

  const { error } = await supabase.from("suppliers").insert({
    company_id: requireCompanyId(session),
    name,
    document_number: input.documentNumber?.trim() || null,
    phone: input.phone?.trim() || null,
    email: input.email?.trim() || null,
  });
  if (error) throw error;
}

export async function updateSupplier(supplierId: string, input: CreateSupplierInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Ingresa la razón social.");
  const payload: Record<string, unknown> = {
    name,
    document_number: input.documentNumber?.trim() || null,
    phone: input.phone?.trim() || null,
    updated_at: new Date().toISOString(),
  };
  // No pisar el email si el formulario no lo gestiona (input.email === undefined).
  if (input.email !== undefined) payload.email = input.email.trim() || null;
  const { error } = await supabase
    .from("suppliers")
    .update(payload as never)
    .eq("id", supplierId);
  if (error) throw error;
}

export async function deleteSupplier(supplierId: string) {
  const { error } = await supabase
    .from("suppliers")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", supplierId);
  if (error) throw error;
}

// Total stock = suma del stock asignado por punto de venta (cuando se usa multi-local).
// Un servicio no maneja stock en absoluto.
function totalStock(input: CreateProductInput) {
  if (input.isService) return 0;
  if (input.locations && input.locations.length > 0) {
    return input.locations.reduce((sum, loc) => sum + (loc.stock || 0), 0);
  }
  return input.stock;
}

// Stock de un local: Map product_id -> stock (solo productos activos en ese local).
// La presencia en el Map = el producto se vende en ese punto de venta.
export async function fetchLocationStock(locationId: string): Promise<Map<string, number>> {
  const { data, error } = await supabase
    .from("product_locations")
    .select("product_id, stock")
    .eq("location_id", locationId)
    .eq("is_active", true);
  if (error) throw error;
  return new Map((data ?? []).map((row) => [row.product_id, toNumber(row.stock)]));
}

// ---- Variantes de producto (talla, color, …) ----

export interface ProductVariantInput {
  /** Si viene con id, actualiza esa variante; si no, crea una nueva. */
  id?: string;
  attributes: Record<string, string>;
  barcode?: string | null;
  sku?: string | null;
  priceOverride?: number | null;
  costOverride?: number | null;
  /** Stock por sucursal de esta variante. */
  locations?: ProductLocationStock[];
}

function variantLabel(attributes: Record<string, string>): string {
  return Object.entries(attributes)
    .map(([key, value]) => `${key} ${value}`)
    .join(" / ");
}

// Variantes activas de un producto.
export async function fetchProductVariants(productId: string): Promise<ProductVariant[]> {
  const { data, error } = await supabase
    .from("product_variants")
    .select("id, product_id, attributes, barcode, sku, price_override, cost_override")
    .eq("product_id", productId)
    .eq("is_active", true)
    .is("deleted_at", null)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => {
    const attributes = (row.attributes ?? {}) as Record<string, string>;
    return {
      id: row.id,
      productId: row.product_id,
      attributes,
      label: variantLabel(attributes),
      barcode: row.barcode ?? undefined,
      sku: row.sku ?? undefined,
      priceOverride: row.price_override == null ? null : toNumber(row.price_override),
      costOverride: row.cost_override == null ? null : toNumber(row.cost_override),
    };
  });
}

// Stock de variantes en un local, agrupado por variante Y por producto (para que
// el POS sepa qué productos con variantes están disponibles en la sucursal y el
// stock de cada combinación).
export async function fetchLocationVariantStock(locationId: string): Promise<{
  byVariant: Map<string, number>;
  byProduct: Map<string, number>;
}> {
  const { data, error } = await supabase
    .from("product_variant_locations")
    .select("stock, product_variant_id, product_variants!inner(product_id)")
    .eq("location_id", locationId)
    .eq("is_active", true);
  if (error) throw error;
  const byVariant = new Map<string, number>();
  const byProduct = new Map<string, number>();
  for (const row of (data ?? []) as Array<{
    stock: number;
    product_variant_id: string;
    product_variants?: { product_id?: string } | null;
  }>) {
    const stock = toNumber(row.stock);
    byVariant.set(row.product_variant_id, stock);
    const productId = row.product_variants?.product_id;
    if (productId) byProduct.set(productId, (byProduct.get(productId) ?? 0) + stock);
  }
  return { byVariant, byProduct };
}

// Stock por sucursal de UNA variante (para precargar el editor).
export async function fetchVariantLocations(variantId: string): Promise<ProductLocationStock[]> {
  const { data, error } = await supabase
    .from("product_variant_locations")
    .select("location_id, stock")
    .eq("product_variant_id", variantId)
    .eq("is_active", true);
  if (error) throw error;
  return (data ?? []).map((row) => ({ locationId: row.location_id, stock: toNumber(row.stock) }));
}

// Guarda las variantes de un producto en UNA sola transacción del servidor.
// La RPC `sync_product_variants` se encarga de: marcar has_variants +
// variant_attributes, crear/actualizar variantes con su stock por sucursal,
// soft-delete de las que ya no están, desactivar stocks huérfanos, recalcular
// products.stock como suma del stock activo de sus variantes y desactivar el
// stock plano (product_locations) si el producto pasa a manejar variantes.
// Si `variants` viene vacío, vuelve el producto a "sin variantes".
export async function syncProductVariants(
  session: DemoSession,
  productId: string,
  attributeNames: string[],
  variants: ProductVariantInput[],
) {
  requireCompanyId(session);
  const payload = variants.map((v) => ({
    id: v.id ?? null,
    attributes: v.attributes ?? {},
    barcode: v.barcode ?? null,
    sku: v.sku ?? null,
    price_override: v.priceOverride ?? null,
    cost_override: v.costOverride ?? null,
    locations: (v.locations ?? []).map((loc) => ({
      location_id: loc.locationId,
      stock: loc.stock || 0,
    })),
  }));
  const { error } = await supabase.rpc("sync_product_variants", {
    p_product_id: productId,
    p_attribute_names: attributeNames,
    p_variants: payload as never,
  });
  if (error) throw error;
  syncProductsToExternalCatalogs(session.companyId, [productId]);
}

export interface LowStockRow {
  productId: string;
  productName: string;
  locationId: string;
  locationName: string;
  stock: number;
}

// Productos por debajo del mínimo en cada punto de venta (vista consolidada
// "qué reponer y dónde", sin tener que cambiar de local uno por uno).
export async function fetchLowStockByLocation(
  companyId?: string,
  threshold = 10,
): Promise<LowStockRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query: any = supabase
    .from("product_locations")
    .select(
      "product_id, location_id, stock, products!inner(name, deleted_at), locations!inner(name)",
    )
    .eq("is_active", true)
    .lt("stock", threshold)
    .order("stock", { ascending: true });
  if (companyId) query = query.eq("company_id", companyId);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? [])
    .filter((row: { products?: { deleted_at?: string | null } }) => !row.products?.deleted_at)
    .map(
      (row: {
        product_id: string;
        location_id: string;
        stock: number;
        products?: { name?: string };
        locations?: { name?: string };
      }) => ({
        productId: row.product_id,
        productName: row.products?.name ?? "—",
        locationId: row.location_id,
        locationName: row.locations?.name ?? "—",
        stock: toNumber(row.stock),
      }),
    );
}

// Mueve stock de un producto entre dos puntos de venta. Transaccional vía RPC
// `transfer_stock` (SECURITY DEFINER): lock FOR UPDATE en ambas filas, escribe
// stock_movements y recalcula products.stock. Bypassea la RLS admin-only de
// products, así operadores también pueden transferir.
export async function transferStock(
  session: DemoSession,
  input: { productId: string; fromLocationId: string; toLocationId: string; qty: number },
) {
  requireCompanyId(session);
  if (!input.productId) throw new Error("Elige un producto.");
  if (!input.fromLocationId || !input.toLocationId)
    throw new Error("Elige la sucursal de origen y la de destino.");
  if (input.fromLocationId === input.toLocationId)
    throw new Error("El origen y el destino deben ser distintos.");
  if (!(input.qty > 0)) throw new Error("Ingresa una cantidad mayor a cero.");

  const { data, error } = await supabase.rpc("transfer_stock", {
    p_product_id: input.productId,
    p_from_location: input.fromLocationId,
    p_to_location: input.toLocationId,
    p_qty: input.qty,
    p_notes: undefined,
  });
  if (error) throw error;
  return data as {
    product_id: string;
    from_stock: number;
    to_stock: number;
    product_total: number;
  };
}

// Stock por punto de venta de un producto (solo locales activos para ese producto).
export async function fetchProductLocations(productId: string): Promise<ProductLocationStock[]> {
  const { data, error } = await supabase
    .from("product_locations")
    .select("location_id, stock")
    .eq("product_id", productId)
    .eq("is_active", true);
  if (error) throw error;
  return (data ?? []).map((row) => ({ locationId: row.location_id, stock: toNumber(row.stock) }));
}

export interface StockMovementRow {
  id: string;
  createdAt: string;
  productId: string;
  productName: string;
  locationId: string | null;
  locationName: string | null;
  movementType: string;
  qty: number;
  referenceType: string | null;
  notes: string | null;
  /** Motivo estructurado del ajuste (merma, vencimiento, robo, conteo, otro). Solo aplica a movementType='adjustment'. */
  reason: string | null;
}

// Movimientos de inventario reales (Kardex): ventas, compras, transferencias y
// ajustes manuales. Filtra por empresa y, si se indica, por sucursal. Devuelve
// los 200 más recientes con el nombre del producto y del local.
export async function fetchStockMovements(
  companyId?: string,
  locationId?: string,
): Promise<StockMovementRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let query: any = supabase
    .from("stock_movements")
    .select(
      "id, created_at, product_id, location_id, movement_type, qty, reference_type, notes, reason, products!inner(name), locations(name)",
    )
    .order("created_at", { ascending: false })
    .limit(200);
  if (companyId) query = query.eq("company_id", companyId);
  if (locationId) query = query.eq("location_id", locationId);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map(
    (row: {
      id: string;
      created_at: string;
      product_id: string;
      location_id: string | null;
      movement_type: string;
      qty: number;
      reference_type: string | null;
      notes: string | null;
      reason: string | null;
      products?: { name?: string };
      locations?: { name?: string } | null;
    }) => ({
      id: row.id,
      createdAt: row.created_at,
      productId: row.product_id,
      productName: row.products?.name ?? "—",
      locationId: row.location_id,
      locationName: row.locations?.name ?? null,
      movementType: row.movement_type,
      reason: row.reason ?? null,
      qty: toNumber(row.qty),
      referenceType: row.reference_type,
      notes: row.notes,
    }),
  );
}

// Ajuste manual de inventario (merma, pérdida, conteo físico): RPC `adjust_stock`
// SECURITY DEFINER, transaccional (FOR UPDATE), valida rol y recalcula total.
// Devuelve location_stock y product_total para refrescar la UI.
export type StockAdjustmentReason = "merma" | "vencimiento" | "robo" | "conteo" | "otro";

export const STOCK_ADJUSTMENT_REASON_LABELS: Record<StockAdjustmentReason, string> = {
  merma: "Merma",
  vencimiento: "Vencimiento",
  robo: "Robo",
  conteo: "Conteo físico",
  otro: "Otro",
};

export async function createStockAdjustment(
  session: DemoSession,
  input: {
    productId: string;
    locationId: string;
    qty: number;
    notes?: string;
    reason?: StockAdjustmentReason;
  },
) {
  requireCompanyId(session);
  if (!input.productId) throw new Error("Elige un producto.");
  if (!input.locationId) throw new Error("Elige una sucursal.");
  if (!input.qty) throw new Error("Ingresa una cantidad distinta de cero (usa - para descontar).");

  const { data, error } = await supabase.rpc("adjust_stock", {
    p_product_id: input.productId,
    p_location_id: input.locationId,
    p_qty: input.qty,
    p_notes: input.notes?.trim() || undefined,
    p_reason: input.reason ?? undefined,
  });
  if (error) throw error;
  syncProductsToExternalCatalogs(session.companyId, [input.productId]);
  return data as {
    product_id: string;
    location_id: string;
    location_stock: number;
    product_total: number;
  };
}

// Sincroniza en qué locales está el producto y su stock: activa/actualiza los
// elegidos y desactiva los demás (sin borrar, para no perder referencias).
async function syncProductLocations(
  companyId: string,
  productId: string,
  locations: ProductLocationStock[],
) {
  if (locations.length > 0) {
    const rows = locations.map((loc) => ({
      company_id: companyId,
      product_id: productId,
      location_id: loc.locationId,
      stock: loc.stock || 0,
      is_active: true,
    }));
    const { error } = await supabase
      .from("product_locations")
      .upsert(rows, { onConflict: "product_id,location_id" });
    if (error) throw error;
  }
  const keep = locations.map((loc) => loc.locationId);
  let deactivate = supabase
    .from("product_locations")
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq("product_id", productId)
    .eq("is_active", true);
  if (keep.length > 0) deactivate = deactivate.not("location_id", "in", `(${keep.join(",")})`);
  const { error } = await deactivate;
  if (error) throw error;

  // products.stock se guarda con lo que mandó el formulario (totalStock), no
  // con lo que quedó realmente activo aquí — si se desactivó una sucursal
  // (o el formulario no traía todas), products.stock puede quedar más alto
  // que el stock real vendible, y una venta/pedido rechaza el producto por
  // "insuficiente" aunque el catálogo lo muestre con unidades. Se recalcula
  // siempre desde la fuente real (igual que hacen create_sale/complete_order).
  const { data: activeRows, error: sumError } = await supabase
    .from("product_locations")
    .select("stock")
    .eq("product_id", productId)
    .eq("is_active", true);
  if (sumError) throw sumError;
  const realStock = (activeRows ?? []).reduce((sum, row) => sum + (toNumber(row.stock) || 0), 0);
  const { error: stockError } = await supabase
    .from("products")
    .update({ stock: realStock } as never)
    .eq("id", productId);
  if (stockError) throw stockError;
}

const PRODUCT_PHOTOS_BUCKET = "product-photos";

async function uploadPhotoToStorage(path: string, dataUrl: string): Promise<string> {
  const blob = await fetch(dataUrl).then((res) => res.blob());
  const { error } = await supabase.storage.from(PRODUCT_PHOTOS_BUCKET).upload(path, blob, {
    contentType: "image/jpeg",
    upsert: true,
  });
  if (error) throw error;
  return supabase.storage.from(PRODUCT_PHOTOS_BUCKET).getPublicUrl(path).data.publicUrl;
}

export async function uploadProductPhoto(companyId: string, dataUrl: string): Promise<string> {
  return uploadPhotoToStorage(`companies/${companyId}/products/${crypto.randomUUID()}.jpg`, dataUrl);
}

export async function uploadCompanyLogo(companyId: string, dataUrl: string): Promise<string> {
  return uploadPhotoToStorage(`companies/${companyId}/logo.jpg`, dataUrl);
}

export async function uploadPlatformLogo(dataUrl: string): Promise<string> {
  return uploadPhotoToStorage(`platform/logo.jpg`, dataUrl);
}

const COMPANY_BACKUPS_BUCKET = "company-backups";

// Sube una copia del backup a Supabase Storage (bucket privado, solo la
// propia empresa o un admin de plataforma pueden leerlo) — así no depende de
// que el dueño guarde bien el archivo descargado.
export async function uploadBackupCopy(companyId: string, fileName: string, json: string): Promise<void> {
  const blob = new Blob([json], { type: "application/json" });
  const path = `companies/${companyId}/${fileName}`;
  const { error } = await supabase.storage.from(COMPANY_BACKUPS_BUCKET).upload(path, blob, {
    contentType: "application/json",
    upsert: true,
  });
  if (error) throw error;
}

export async function createProduct(session: DemoSession, input: CreateProductInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Ingresa el nombre del producto.");
  const stock = totalStock(input);
  if (input.price < 0 || input.cost < 0 || stock < 0) {
    throw new Error("Costo, precio y stock deben ser valores positivos.");
  }

  const companyId = requireCompanyId(session);
  const { data, error } = await supabase
    .from("products")
    .insert({
      company_id: companyId,
      name,
      barcode: input.barcode?.trim() || null,
      category_id: input.categoryId || null,
      supplier_id: input.supplierId || null,
      cost: input.cost,
      price: input.price,
      stock,
      unit: input.isService ? "Servicio" : input.unit.trim() || "und",
      is_service: input.isService ?? false,
      ...(input.priceIncludesTax !== undefined
        ? { price_includes_tax: input.priceIncludesTax }
        : {}),
      ...(input.imageUrl !== undefined ? { image_url: input.imageUrl || null } : {}),
      ...(input.wholesalePrice !== undefined ? { wholesale_price: input.wholesalePrice } : {}),
      ...(input.wholesaleMinQty !== undefined ? { wholesale_min_qty: input.wholesaleMinQty } : {}),
    } as never)
    .select("id")
    .single();
  if (error) throw error;
  const productId = (data as { id: string }).id;
  if (input.locations && !input.isService) {
    await syncProductLocations(companyId, productId, input.locations);
  }
  syncProductsToExternalCatalogs(companyId, [productId]);
  return productId;
}

export async function updateProduct(
  productId: string,
  input: CreateProductInput,
  companyId?: string,
) {
  const name = input.name.trim();
  if (!name) throw new Error("Ingresa el nombre del producto.");
  const stock = totalStock(input);
  if (input.price < 0 || input.cost < 0 || stock < 0) {
    throw new Error("Costo, precio y stock deben ser valores positivos.");
  }

  const updates: Record<string, unknown> = {
    name,
    barcode: input.barcode?.trim() || null,
    category_id: input.categoryId || null,
    supplier_id: input.supplierId ?? null,
    cost: input.cost,
    price: input.price,
    stock,
    unit: input.isService ? "Servicio" : input.unit.trim() || "und",
    is_service: input.isService ?? false,
    updated_at: new Date().toISOString(),
  };
  if (input.imageUrl !== undefined) updates.image_url = input.imageUrl || null;
  if (input.priceIncludesTax !== undefined) updates.price_includes_tax = input.priceIncludesTax;
  updates.wholesale_price = input.wholesalePrice ?? null;
  updates.wholesale_min_qty = input.wholesaleMinQty ?? null;
  const { error } = await supabase
    .from("products")
    .update(updates as never)
    .eq("id", productId);
  if (error) throw error;

  if (input.locations && !input.isService) {
    let cid = companyId;
    if (!cid) {
      const { data } = await supabase
        .from("products")
        .select("company_id")
        .eq("id", productId)
        .maybeSingle();
      cid = (data as { company_id?: string } | null)?.company_id;
    }
    if (cid) await syncProductLocations(cid, productId, input.locations);
  }
  syncProductsToExternalCatalogs(companyId, [productId]);
}

// Soft-delete en cascada vía RPC: producto + variantes (libera índice único de
// barcode) + product_variant_locations + product_locations.
export async function deleteProduct(productId: string) {
  const { error } = await supabase.rpc("soft_delete_product", {
    p_product_id: productId,
  });
  if (error) throw error;
}

export interface SubscriptionPlan {
  id: string;
  name: string;
  price: number;
  productLimit: number;
  userLimit: number;
  salesLimit: number;
  isActive: boolean;
  /** Viñetas editables (características) que se muestran en la landing pública. */
  features: string[];
}

export interface PlanInput {
  name: string;
  price: number;
  productLimit: number;
  userLimit: number;
  salesLimit: number;
  features: string[];
}

export async function fetchPlans(): Promise<SubscriptionPlan[]> {
  const { data, error } = await (supabase as any)
    .from("subscription_plans")
    .select("id, name, price, product_limit, user_limit, monthly_sales_limit, is_active, features")
    .eq("is_active", true)
    .order("price", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: row.id as string,
    name: row.name as string,
    price: toNumber(row.price),
    productLimit: toNumber(row.product_limit),
    userLimit: toNumber(row.user_limit),
    salesLimit: toNumber(row.monthly_sales_limit),
    isActive: Boolean(row.is_active),
    features: Array.isArray(row.features) ? (row.features as string[]) : [],
  }));
}

function planPayload(input: PlanInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Ingresa el nombre del plan.");
  return {
    name,
    price: Math.max(0, input.price),
    product_limit: Math.max(0, Math.round(input.productLimit)),
    user_limit: Math.max(0, Math.round(input.userLimit)),
    monthly_sales_limit: Math.max(0, Math.round(input.salesLimit)),
    features: input.features.map((f) => f.trim()).filter(Boolean),
  };
}

export async function createPlan(input: PlanInput) {
  const { error } = await (supabase as any)
    .from("subscription_plans")
    .insert(planPayload(input));
  if (error) throw error;
}

export async function updatePlan(planId: string, input: PlanInput) {
  const { error } = await (supabase as any)
    .from("subscription_plans")
    .update({ ...planPayload(input), updated_at: new Date().toISOString() })
    .eq("id", planId);
  if (error) throw error;
}

export async function deletePlan(planId: string) {
  const { error } = await supabase
    .from("subscription_plans")
    .update({ is_active: false, updated_at: new Date().toISOString() })
    .eq("id", planId);
  if (error) throw error;
}

// ---- Caja (cash register) ----

export interface CashSessionMethodTotal {
  method: string;
  expected: number;
  real: number;
  difference: number;
}

export interface CashSession {
  id: string;
  status: string;
  openingAmount: number;
  openedAt: string;
  closedAt: string | null;
  realAmount: number | null;
  expectedAmount: number;
  difference: number | null;
  openedBy: string | null;
  closedBy: string | null;
  /** Desglose por forma de pago (Efectivo, tarjeta, Pago Móvil...) al cerrar. */
  byMethod: CashSessionMethodTotal[];
}

export interface CashMovement {
  id: string;
  type: string;
  concept: string;
  amount: number;
  movementAt: string;
}

const CASH_SESSION_COLS =
  "id, status, opening_amount, opened_at, closed_at, real_amount, expected_amount, difference, opened_by, closed_by, by_method";

function mapCashSession(row: {
  id: string;
  status: string;
  opening_amount: number;
  opened_at: string;
  closed_at: string | null;
  real_amount: number | null;
  expected_amount: number;
  difference: number | null;
  opened_by?: string | null;
  closed_by?: string | null;
  by_method?: unknown;
}): CashSession {
  const byMethod = Array.isArray(row.by_method)
    ? (row.by_method as Record<string, unknown>[]).map((item) => ({
        method: String(item.method ?? ""),
        expected: toNumber(item.expected),
        real: toNumber(item.real),
        difference: toNumber(item.difference),
      }))
    : [];
  return {
    id: row.id,
    status: row.status,
    openingAmount: toNumber(row.opening_amount),
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    realAmount: row.real_amount == null ? null : toNumber(row.real_amount),
    expectedAmount: toNumber(row.expected_amount),
    difference: row.difference == null ? null : toNumber(row.difference),
    openedBy: row.opened_by ?? null,
    closedBy: row.closed_by ?? null,
    byMethod,
  };
}

// Mapa id de usuario → nombre, para mostrar quién abrió/cerró la caja.
export async function fetchProfileNames(companyId?: string): Promise<Record<string, string>> {
  if (!companyId) return {};
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, full_name")
      .eq("company_id", companyId);
    if (error) throw error;
    const map: Record<string, string> = {};
    for (const row of data ?? []) map[row.id] = row.full_name;
    return map;
  } catch {
    return {};
  }
}

export async function fetchOpenCashSession(
  companyId?: string,
  locationId?: string,
): Promise<CashSession | null> {
  let query = (supabase as any)
    .from("cash_sessions")
    .select(CASH_SESSION_COLS)
    .eq("status", "open")
    .is("closed_at", null)
    .order("opened_at", { ascending: false })
    .limit(1);
  if (companyId) query = query.eq("company_id", companyId);
  if (locationId) query = query.eq("location_id", locationId);
  const { data, error } = await query;
  if (error) throw error;
  const row = data?.[0];
  return row ? mapCashSession(row) : null;
}

export async function fetchCashClosings(
  companyId?: string,
  locationId?: string,
): Promise<CashSession[]> {
  let query = (supabase as any)
    .from("cash_sessions")
    .select(CASH_SESSION_COLS)
    .eq("status", "closed")
    .order("closed_at", { ascending: false })
    .limit(20);
  if (companyId) query = query.eq("company_id", companyId);
  if (locationId) query = query.eq("location_id", locationId);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map(mapCashSession);
}

export async function fetchCashMovements(sessionId: string): Promise<CashMovement[]> {
  const { data, error } = await supabase
    .from("cash_movements")
    .select("id, movement_type, concept, amount, movement_at")
    .eq("cash_session_id", sessionId)
    .order("movement_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    type: row.movement_type,
    concept: row.concept,
    amount: toNumber(row.amount),
    movementAt: row.movement_at,
  }));
}

export async function openCashSession(
  _session: DemoSession,
  openingAmount: number,
  locationId?: string,
) {
  const { data, error } = await supabase.rpc("open_cash_session", {
    p_opening_amount: Math.max(0, openingAmount),
    p_location_id: locationId ?? undefined,
  });
  if (error) throw error;
  return data as string;
}

export async function createCashMovement(
  session: DemoSession,
  sessionId: string,
  type: "ingreso" | "egreso",
  concept: string,
  amount: number,
) {
  const magnitude = Math.abs(amount);
  if (!magnitude) throw new Error("Ingresa un monto válido.");
  const { error } = await supabase.from("cash_movements").insert({
    company_id: requireCompanyId(session),
    cash_session_id: sessionId,
    movement_type: type,
    concept: concept.trim() || (type === "ingreso" ? "Ingreso" : "Egreso"),
    amount: type === "egreso" ? -magnitude : magnitude,
  });
  if (error) throw error;
}

// ---- Bancos (cuentas, saldos y conciliacion) ----

export type BankAccountKind = "bank" | "mobile_payment" | "other";

export interface BankAccount {
  id: string;
  name: string;
  bankName: string | null;
  accountNumber: string | null;
  kind: BankAccountKind;
  currency: string;
  openingBalance: number;
  isActive: boolean;
  /** Calculado: opening_balance + movimientos 'in' - movimientos 'out'. */
  balance: number;
}

export interface BankMovement {
  id: string;
  accountId: string;
  direction: "in" | "out";
  amount: number;
  concept: string;
  reference: string | null;
  saleId: string | null;
  purchaseId: string | null;
  reconciled: boolean;
  reconciledAt: string | null;
  createdBy: string | null;
  createdAt: string;
  /** Tasa vigente al momento del movimiento (venta/abono/compra), no la de hoy. */
  exchangeRate: number | null;
  exchangeRateCurrency: string | null;
}

function mapBankMovement(row: Record<string, unknown>): BankMovement {
  return {
    id: row.id as string,
    accountId: row.account_id as string,
    direction: row.direction as "in" | "out",
    amount: toNumber(row.amount),
    concept: (row.concept as string) ?? "",
    reference: (row.reference as string) ?? null,
    saleId: (row.sale_id as string) ?? null,
    purchaseId: (row.purchase_id as string) ?? null,
    reconciled: Boolean(row.reconciled),
    reconciledAt: (row.reconciled_at as string) ?? null,
    createdBy: (row.created_by as string) ?? null,
    createdAt: row.created_at as string,
    exchangeRate: row.exchange_rate != null ? toNumber(row.exchange_rate) : null,
    exchangeRateCurrency: (row.exchange_rate_currency as string) ?? null,
  };
}

export async function fetchBankAccounts(companyId?: string): Promise<BankAccount[]> {
  if (!companyId) return [];
  const { data: accountRows, error: accountsError } = await (supabase as any)
    .from("bank_accounts")
    .select("id, name, bank_name, account_number, kind, currency, opening_balance, is_active")
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .order("created_at", { ascending: true });
  if (accountsError) throw accountsError;
  const accounts = (accountRows ?? []) as Record<string, unknown>[];
  if (!accounts.length) return [];

  const { data: movementRows, error: movementsError } = await (supabase as any)
    .from("bank_movements")
    .select("account_id, direction, amount")
    .in(
      "account_id",
      accounts.map((a) => a.id as string),
    );
  if (movementsError) throw movementsError;

  const net = new Map<string, number>();
  ((movementRows ?? []) as Record<string, unknown>[]).forEach((row) => {
    const current = net.get(row.account_id as string) ?? 0;
    const amount = toNumber(row.amount);
    net.set(row.account_id as string, current + (row.direction === "in" ? amount : -amount));
  });

  return accounts.map((row) => ({
    id: row.id as string,
    name: row.name as string,
    bankName: (row.bank_name as string) ?? null,
    accountNumber: (row.account_number as string) ?? null,
    kind: row.kind as BankAccountKind,
    currency: row.currency as string,
    openingBalance: toNumber(row.opening_balance),
    isActive: Boolean(row.is_active),
    balance: toNumber(row.opening_balance) + (net.get(row.id as string) ?? 0),
  }));
}

export async function createBankAccount(
  session: DemoSession,
  input: {
    name: string;
    bankName?: string;
    accountNumber?: string;
    kind: BankAccountKind;
    currency: string;
    openingBalance: number;
  },
) {
  const { error } = await (supabase as any).from("bank_accounts").insert({
    company_id: requireCompanyId(session),
    name: input.name.trim(),
    bank_name: input.bankName?.trim() || null,
    account_number: input.accountNumber?.trim() || null,
    kind: input.kind,
    currency: input.currency,
    opening_balance: input.openingBalance,
  });
  if (error) throw error;
}

export async function updateBankAccount(
  accountId: string,
  patch: Partial<{
    name: string;
    bankName: string | null;
    accountNumber: string | null;
    kind: BankAccountKind;
    currency: string;
    openingBalance: number;
    isActive: boolean;
  }>,
) {
  const payload: Record<string, unknown> = {};
  if (patch.name !== undefined) payload.name = patch.name.trim();
  if (patch.bankName !== undefined) payload.bank_name = patch.bankName?.trim() || null;
  if (patch.accountNumber !== undefined) payload.account_number = patch.accountNumber?.trim() || null;
  if (patch.kind !== undefined) payload.kind = patch.kind;
  if (patch.currency !== undefined) payload.currency = patch.currency;
  if (patch.openingBalance !== undefined) payload.opening_balance = patch.openingBalance;
  if (patch.isActive !== undefined) payload.is_active = patch.isActive;
  const { error } = await (supabase as any)
    .from("bank_accounts")
    .update(payload)
    .eq("id", accountId);
  if (error) throw error;
}

export async function deleteBankAccount(accountId: string) {
  const { error } = await (supabase as any)
    .from("bank_accounts")
    .update({ deleted_at: new Date().toISOString(), is_active: false })
    .eq("id", accountId);
  if (error) throw error;
}

export async function fetchBankMovements(accountId: string): Promise<BankMovement[]> {
  const { data, error } = await (supabase as any)
    .from("bank_movements")
    .select(
      "id, account_id, direction, amount, concept, reference, sale_id, purchase_id, reconciled, reconciled_at, created_by, created_at, exchange_rate, exchange_rate_currency",
    )
    .eq("account_id", accountId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map(mapBankMovement);
}

export async function createBankMovement(
  session: DemoSession,
  input: {
    accountId: string;
    direction: "in" | "out";
    amount: number;
    concept: string;
    reference?: string | null;
    saleId?: string | null;
    purchaseId?: string | null;
    exchangeRate?: number | null;
    exchangeRateCurrency?: string | null;
  },
) {
  if (!session.userId) throw new Error("No autenticado.");
  if (!(input.amount > 0)) throw new Error("El monto debe ser mayor a 0.");
  const { error } = await (supabase as any).from("bank_movements").insert({
    company_id: requireCompanyId(session),
    account_id: input.accountId,
    direction: input.direction,
    amount: input.amount,
    concept: input.concept.trim() || (input.direction === "in" ? "Ingreso" : "Egreso"),
    reference: input.reference?.trim() || null,
    sale_id: input.saleId ?? null,
    purchase_id: input.purchaseId ?? null,
    created_by: session.userId,
    exchange_rate: input.exchangeRate ?? null,
    exchange_rate_currency: input.exchangeRateCurrency ?? null,
  });
  if (error) throw error;
}

export interface PaymentMethodAccount {
  id: string;
  locationId: string;
  paymentMethod: string;
  accountId: string;
}

// Qué cuenta bancaria corresponde a cada forma de pago, por sucursal (ej.
// "Efectivo" -> Caja, "Pago Móvil" -> Banesco). El POS lo usa para acreditar
// la venta a la cuenta correcta automáticamente, sin preguntarlo cada vez.
export async function fetchPaymentMethodAccounts(
  companyId?: string,
): Promise<PaymentMethodAccount[]> {
  if (!companyId) return [];
  const { data, error } = await (supabase as any)
    .from("payment_method_accounts")
    .select("id, location_id, payment_method, account_id")
    .eq("company_id", companyId);
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    locationId: row.location_id as string,
    paymentMethod: row.payment_method as string,
    accountId: row.account_id as string,
  }));
}

export async function setPaymentMethodAccount(
  session: DemoSession,
  input: { locationId: string; paymentMethod: string; accountId: string },
) {
  const { error } = await (supabase as any).from("payment_method_accounts").upsert(
    {
      company_id: requireCompanyId(session),
      location_id: input.locationId,
      payment_method: input.paymentMethod,
      account_id: input.accountId,
    },
    { onConflict: "company_id,location_id,payment_method" },
  );
  if (error) throw error;
}

export async function deletePaymentMethodAccount(id: string) {
  const { error } = await (supabase as any).from("payment_method_accounts").delete().eq("id", id);
  if (error) throw error;
}

export type ExternalCatalogSource = "katalogo_digital" | "menu_digital";

export interface ExternalCatalogLink {
  id: string;
  source: ExternalCatalogSource;
  externalBusinessId: string;
  externalSlug: string | null;
  webhookSecret: string;
  active: boolean;
}

// Vínculo opcional con Katálogo Digital / Menú Digital: cuando existe y está
// activo, un pedido hecho ahí llega solo como Pedido en esta empresa (ver
// Edge Function "external-order-webhook"). Sin vínculo, nada cambia.
export async function fetchExternalCatalogLinks(companyId?: string): Promise<ExternalCatalogLink[]> {
  if (!companyId) return [];
  const { data, error } = await (supabase as any)
    .from("external_catalog_links")
    .select("id, source, external_business_id, external_slug, webhook_secret, active")
    .eq("company_id", companyId);
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    source: row.source as ExternalCatalogSource,
    externalBusinessId: row.external_business_id as string,
    externalSlug: (row.external_slug as string | null) ?? null,
    webhookSecret: row.webhook_secret as string,
    active: row.active as boolean,
  }));
}

export async function upsertExternalCatalogLink(
  session: DemoSession,
  input: {
    source: ExternalCatalogSource;
    externalBusinessId: string;
    externalSlug?: string | null;
    webhookSecret: string;
    active: boolean;
  },
): Promise<ExternalCatalogLink> {
  const { data, error } = await (supabase as any)
    .from("external_catalog_links")
    .upsert(
      {
        company_id: requireCompanyId(session),
        source: input.source,
        external_business_id: input.externalBusinessId,
        external_slug: input.externalSlug || null,
        webhook_secret: input.webhookSecret,
        active: input.active,
      },
      { onConflict: "company_id,source" },
    )
    .select("id, source, external_business_id, external_slug, webhook_secret, active")
    .single();
  if (error) throw error;
  return {
    id: data.id as string,
    source: data.source as ExternalCatalogSource,
    externalBusinessId: data.external_business_id as string,
    externalSlug: (data.external_slug as string | null) ?? null,
    webhookSecret: data.webhook_secret as string,
    active: data.active as boolean,
  };
}

export async function setExternalCatalogLinkActive(id: string, active: boolean) {
  const { error } = await (supabase as any).from("external_catalog_links").update({ active }).eq("id", id);
  if (error) throw error;
}

export async function deleteExternalCatalogLink(id: string) {
  const { error } = await (supabase as any).from("external_catalog_links").delete().eq("id", id);
  if (error) throw error;
}

export interface ImportExternalCatalogResult {
  created: number;
  matched: number;
  alreadyLinked: number;
  skipped: number;
  note?: string;
}

// Trae el catálogo de Katálogo/Menú Digital y crea/vincula sus productos con
// el catálogo de esta empresa (ver Edge Function "import-external-catalog"),
// para que los pedidos que lleguen por el webhook puedan descontar stock real.
export async function importExternalCatalog(
  source: ExternalCatalogSource,
): Promise<ImportExternalCatalogResult> {
  const { data, error } = await supabase.functions.invoke("import-external-catalog", {
    body: { source },
  });
  if (error) {
    throw new Error(
      await invokeFunctionError(
        error,
        "No se pudo importar el catálogo. Verifica que la Edge Function 'import-external-catalog' esté desplegada.",
      ),
    );
  }
  if (data?.error) throw new Error(data.error);
  return data as ImportExternalCatalogResult;
}

// Empuja el stock/datos de estos productos hacia Katálogo Digital si la
// empresa tiene la integración activa (no hace nada si no la tiene). Se llama
// "fire and forget" justo después de que una venta/compra/ajuste ya se guardó
// con éxito — nunca debe bloquear ni poder hacer fallar la operación que la
// llama, por eso no se espera ni se propaga su error hacia arriba.
export function syncProductsToExternalCatalogs(companyId: string | undefined, productIds: (string | null | undefined)[]) {
  const ids = [...new Set(productIds.filter((id): id is string => !!id))];
  if (!companyId || !ids.length) return;
  void supabase.functions
    .invoke("sync-product-to-external", { body: { companyId, productIds: ids } })
    .catch((error) => {
      console.warn("[syncProductsToExternalCatalogs] No se pudo sincronizar con Katálogo Digital.", error);
    });
}

export async function setBankMovementReconciled(movementId: string, reconciled: boolean) {
  const { error } = await (supabase as any)
    .from("bank_movements")
    .update({ reconciled, reconciled_at: reconciled ? new Date().toISOString() : null })
    .eq("id", movementId);
  if (error) throw error;
}

export async function deleteBankMovement(movementId: string) {
  const { error } = await (supabase as any).from("bank_movements").delete().eq("id", movementId);
  if (error) throw error;
}

export async function closeCashSession(
  _session: DemoSession,
  sessionId: string,
  realAmounts: { method: string; real: number }[],
) {
  // The server recomputes, PER forma de pago, expected = (opening + cash
  // movements + sales of that method since the shift opened) and only
  // closes sessions that are still open (race-safe).
  const { data, error } = await (supabase as any).rpc("close_cash_session", {
    p_session_id: sessionId,
    p_real_amounts: realAmounts.map((r) => ({ method: r.method, real: r.real })),
  });
  if (error) throw error;
  return data as {
    session_id: string;
    expected_amount: number;
    real_amount: number;
    difference: number;
    by_method: { method: string; expected: number; real: number; difference: number }[];
  };
}

export interface CompanyProfile {
  name: string;
  countryCode: string;
  fiscalId: string;
  address: string;
  phone: string;
}

export async function fetchCompanyProfile(companyId: string): Promise<CompanyProfile> {
  const { data, error } = await supabase
    .from("companies")
    .select("name, country_code, fiscal_id, address, phone")
    .eq("id", companyId)
    .single();
  if (error) throw error;
  return {
    name: data.name ?? "",
    countryCode: data.country_code ?? "",
    fiscalId: data.fiscal_id ?? "",
    address: data.address ?? "",
    phone: data.phone ?? "",
  };
}

export async function updateCompanySettings(
  session: DemoSession,
  input: UpdateCompanySettingsInput,
) {
  if (!session.companyId) throw new Error("La sesión no tiene empresa asociada.");

  // The store owner only edits its own profile fields. Country, currency, tax
  // and comprobantes are managed centrally per country by the platform admin.
  const updates: Record<string, unknown> = {
    name: input.businessName.trim(),
    fiscal_id: input.fiscalId?.trim() || null,
    address: input.address?.trim() || null,
    phone: input.phone?.trim() || null,
    updated_at: new Date().toISOString(),
  };
  if (input.logoUrl !== undefined) updates.logo_url = input.logoUrl || null;
  if (input.businessType !== undefined) updates.business_type = input.businessType;
  const { data, error } = await supabase
    .from("companies")
    .update(updates as never)
    .eq("id", session.companyId)
    .select("*")
    .single();

  if (error) throw error;
  return data as CompanyRow;
}

// ---- Country tax settings (platform admin; applies to every store in a country) ----

export interface CountrySetting {
  countryCode: string;
  taxRate: number;
  taxName: string;
  fiscalIdLabel: string;
  currencyCode: string | null;
  documentTypes: DocumentType[];
}

export interface UpdateCountrySettingInput {
  taxRate: number;
  taxName: string;
  fiscalIdLabel: string;
  documentTypes: DocumentType[];
}

function parseDocTypesJson(raw: unknown): DocumentType[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === "object")
    .map((entry) => ({
      name: String(entry.name ?? "").trim(),
      chargesIva: Boolean(entry.charges_iva),
    }))
    .filter((entry) => entry.name.length > 0);
}

export async function fetchCountrySettings(): Promise<CountrySetting[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const client = supabase as any;
  const { data, error } = await client
    .from("country_settings")
    .select("country_code, tax_rate, tax_name, fiscal_id_label, currency_code, document_types")
    .order("country_code");
  if (error) throw error;
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    countryCode: String(row.country_code),
    taxRate: toNumber(row.tax_rate),
    taxName: (row.tax_name as string) ?? "IVA",
    fiscalIdLabel: (row.fiscal_id_label as string) ?? "ID fiscal",
    currencyCode: (row.currency_code as string | null) ?? null,
    documentTypes: parseDocTypesJson(row.document_types),
  }));
}

export async function updateCountrySetting(countryCode: string, input: UpdateCountrySettingInput) {
  const docs = input.documentTypes
    .map((doc) => ({ name: doc.name.trim(), charges_iva: doc.chargesIva }))
    .filter((doc) => doc.name.length > 0);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const client = supabase as any;
  const { error } = await client
    .from("country_settings")
    .update({
      tax_rate: input.taxRate,
      tax_name: input.taxName.trim() || "IVA",
      fiscal_id_label: input.fiscalIdLabel.trim() || "ID fiscal",
      document_types: docs,
      updated_at: new Date().toISOString(),
    })
    .eq("country_code", countryCode);
  if (error) throw error;
}

export async function updateCompanyLogo(session: DemoSession, logoUrl: string | null) {
  const companyId = requireCompanyId(session);
  const { data, error } = await supabase
    .from("companies")
    .update({ logo_url: logoUrl, updated_at: new Date().toISOString() } as never)
    .eq("id", companyId)
    .select("*")
    .single();
  if (error) throw error;
  return data as CompanyRow;
}

export function mapCompanyToBusinessSettings(row: CompanyRow): Partial<BusinessSettings> {
  const market = getMarketByCountryCode(row.country_code);
  return {
    businessName: row.name,
    countryCode: market.countryCode,
    countryName: market.countryName,
    currencyCode: row.currency_code,
    currencyName: resolveCurrencyName(row.currency_code, market),
    locale: row.locale,
    fiscalIdLabel: row.fiscal_id_label,
    sampleFiscalId: row.fiscal_id || market.sampleFiscalId,
    sampleAddress: row.address || market.sampleAddress,
    taxName: row.tax_name,
    taxRate: toNumber(row.tax_rate, market.taxRate),
    logoUrl: (row as { logo_url?: string | null }).logo_url ?? undefined,
    businessType: (row as { business_type?: string | null }).business_type ?? undefined,
    ivaEnabled: (row as { iva_enabled?: boolean | null }).iva_enabled ?? true,
  };
}

// Interruptor global de IVA: si esta apagado, ninguna venta cobra impuesto sin
// importar el tipo de documento (ej. negocio exonerado). Lo controla el propio
// dueno de la tienda desde Configuracion.
export async function setIvaEnabled(companyId: string, enabled: boolean) {
  const { error } = await (supabase as any)
    .from("companies")
    .update({ iva_enabled: enabled, updated_at: new Date().toISOString() })
    .eq("id", companyId);
  if (error) throw error;
}

// Interruptor en Configuración: activa/desactiva poder arrastrar productos en
// la cuadrícula del POS para reordenarlos (apagado por defecto, para no
// desorganizar la grilla sin querer).
export async function setPosReorderEnabled(companyId: string, enabled: boolean) {
  const { error } = await (supabase as any)
    .from("companies")
    .update({ pos_reorder_enabled: enabled, updated_at: new Date().toISOString() })
    .eq("id", companyId);
  if (error) throw error;
}

// Guarda el nuevo orden manual de los productos (arrastrar en la grilla del
// POS). `orderedIds` debe ser TODO el catálogo visible sin filtros, en el
// orden deseado — la posición en el arreglo se guarda como sort_order.
export async function reorderProducts(orderedIds: string[]) {
  const { error } = await (supabase as any).rpc("reorder_products", { p_ids: orderedIds });
  if (error) throw error;
}

// Métodos de pago activos/desactivados y personalizados: se guardaban solo en
// localStorage (por eso un dispositivo nuevo no los veía y había que
// reconfigurarlos). Esto los sincroniza en la empresa.
export async function fetchPaymentMethodSettings(companyId?: string): Promise<unknown | null> {
  if (!companyId) return null;
  const { data, error } = await (supabase as any)
    .from("companies")
    .select("payment_methods_settings")
    .eq("id", companyId)
    .maybeSingle();
  if (error) throw error;
  return data?.payment_methods_settings ?? null;
}

export async function savePaymentMethodSettings(companyId: string, settings: unknown) {
  const { error } = await (supabase as any)
    .from("companies")
    .update({ payment_methods_settings: settings, updated_at: new Date().toISOString() })
    .eq("id", companyId);
  if (error) throw error;
}

// Fuente de la tasa de cambio (BCV Dólar/Euro o manual) y su valor: se
// guardaba solo en localStorage, por eso otro dispositivo no veía los montos
// en Bs que configuró el dueño. Mismo patrón que los métodos de pago.
export async function fetchExchangeRateSettings(companyId?: string): Promise<unknown | null> {
  if (!companyId) return null;
  const { data, error } = await (supabase as any)
    .from("companies")
    .select("exchange_rate_settings")
    .eq("id", companyId)
    .maybeSingle();
  if (error) throw error;
  return data?.exchange_rate_settings ?? null;
}

export async function saveExchangeRateSettings(companyId: string, settings: unknown) {
  const { error } = await (supabase as any)
    .from("companies")
    .update({ exchange_rate_settings: settings, updated_at: new Date().toISOString() })
    .eq("id", companyId);
  if (error) throw error;
}

// ---- Ganancias (utilidad = precio de venta - costo) ----

export interface ProfitRow {
  productName: string;
  qty: number;
  revenue: number;
  cost: number;
  profit: number;
}

export interface ProfitReport {
  totalRevenue: number;
  totalCost: number;
  totalProfit: number;
  marginPct: number;
  rows: ProfitRow[];
}

// Ingreso NETO (sin IVA) - Costo. Calculado por la RPC profit_report en el servidor:
// usa sale_items.net_revenue (total - tax_amount), respeta RLS por company y sucursal.
// No descuenta devoluciones.
export async function fetchProfitReport(
  _companyId?: string,
  fromDate?: string,
  toDate?: string,
  locationId?: string,
): Promise<ProfitReport> {
  // Convertir yyyy-mm-dd a límites LOCALes (mismo criterio que useDashboardData), para
  // que el rango de Ganancias coincida con Dashboard/Reportes (antes "from" usaba
  // medianoche UTC y "to" medianoche local → el periodo no cuadraba entre pantallas).
  const fromTs = fromDate ? new Date(`${fromDate}T00:00:00`).toISOString() : null;
  const toTs = toDate
    ? new Date(new Date(`${toDate}T00:00:00`).getTime() + 24 * 60 * 60 * 1000).toISOString()
    : null;
  const { data, error } = await supabase.rpc("profit_report", {
    p_from: fromTs as unknown as string,
    p_to: toTs as unknown as string,
    p_location_id: (locationId ?? null) as unknown as string,
  });

  if (error) throw error;

  let totalRevenue = 0;
  let totalCost = 0;
  const rows: ProfitRow[] = (data ?? []).map((row: Record<string, unknown>) => {
    const revenue = toNumber(row.revenue, 0);
    const cost = toNumber(row.cost, 0);
    const profit = toNumber(row.profit, revenue - cost);
    totalRevenue += revenue;
    totalCost += cost;
    return {
      productName: (row.product_name as string) ?? "—",
      qty: toNumber(row.qty, 0),
      revenue,
      cost,
      profit,
    };
  });

  const totalProfit = totalRevenue - totalCost;
  return {
    totalRevenue,
    totalCost,
    totalProfit,
    marginPct: totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0,
    rows: rows.sort((a, b) => b.profit - a.profit),
  };
}

export interface DailyProfitProductRow {
  productId: string | null;
  productName: string;
  qty: number;
  revenue: number;
  cost: number;
  profit: number;
}

export interface DailyProfitDay {
  day: string;
  total: number;
  totalCost: number;
  totalProfit: number;
  products: DailyProfitProductRow[];
}

// Reporte diario: para cada día del rango, qué productos se vendieron, la
// cantidad y la utilidad (ingreso neto - costo). Usa daily_profit_report
// (misma lógica que profit_report, agrupada también por día en la zona
// horaria del negocio).
export async function fetchDailyProfitReport(
  tz: string,
  fromDate?: string,
  toDate?: string,
  locationId?: string,
): Promise<DailyProfitDay[]> {
  const fromTs = fromDate ? new Date(`${fromDate}T00:00:00`).toISOString() : null;
  const toTs = toDate
    ? new Date(new Date(`${toDate}T00:00:00`).getTime() + 24 * 60 * 60 * 1000).toISOString()
    : null;
  const { data, error } = await (supabase as any).rpc("daily_profit_report", {
    p_from: fromTs as unknown as string,
    p_to: toTs as unknown as string,
    p_location_id: (locationId ?? null) as unknown as string,
    p_tz: tz || "UTC",
  });
  if (error) throw error;

  const byDay = new Map<string, DailyProfitDay>();
  for (const row of (data ?? []) as Record<string, unknown>[]) {
    const day = row.sale_day as string;
    const entry = byDay.get(day) ?? { day, total: 0, totalCost: 0, totalProfit: 0, products: [] };
    const revenue = toNumber(row.revenue);
    const cost = toNumber(row.cost);
    const profit = toNumber(row.profit, revenue - cost);
    entry.total += revenue;
    entry.totalCost += cost;
    entry.totalProfit += profit;
    entry.products.push({
      productId: (row.product_id as string) ?? null,
      productName: (row.product_name as string) ?? "—",
      qty: toNumber(row.qty),
      revenue,
      cost,
      profit,
    });
    byDay.set(day, entry);
  }
  return Array.from(byDay.values()).sort((a, b) => b.day.localeCompare(a.day));
}

// ---- Puntos de venta (locales / tiendas / bodegas) ----

export interface Location {
  id: string;
  name: string;
  shortCode: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  managerName: string | null;
  openingHours: string | null;
  isActive: boolean;
}

export interface LocationInput {
  name: string;
  shortCode?: string;
  city?: string;
  address?: string;
  phone?: string;
  managerName?: string;
  openingHours?: string;
  isActive?: boolean;
}

// `onlyActive` para selectores de operación (POS); el gestor pide todos.
// `select("*")` para tolerar que city/phone/manager_name aún no existan en la BD.
export async function fetchLocations(companyId?: string, onlyActive = false): Promise<Location[]> {
  let query = supabase.from("locations").select("*").order("name");
  if (companyId) query = query.eq("company_id", companyId);
  if (onlyActive) query = query.eq("is_active", true);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    shortCode: (row as { short_code?: string | null }).short_code ?? null,
    address: row.address,
    city: (row as { city?: string | null }).city ?? null,
    phone: (row as { phone?: string | null }).phone ?? null,
    managerName: (row as { manager_name?: string | null }).manager_name ?? null,
    openingHours: (row as { opening_hours?: string | null }).opening_hours ?? null,
    isActive: row.is_active,
  }));
}

export async function createLocation(session: DemoSession, input: LocationInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Ingresa el nombre de la sucursal.");
  const base = {
    company_id: requireCompanyId(session),
    name,
    address: input.address?.trim() || null,
  };
  const full = {
    ...base,
    short_code: input.shortCode?.trim() || null,
    city: input.city?.trim() || null,
    phone: input.phone?.trim() || null,
    manager_name: input.managerName?.trim() || null,
    opening_hours: input.openingHours?.trim() || null,
  };
  let res = await supabase.from("locations").insert(full as never);
  if (res.error && isMissingColumnError(res.error)) {
    res = await supabase.from("locations").insert(base);
  }
  if (res.error) throw res.error;
}

export async function updateLocation(locationId: string, input: LocationInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Ingresa el nombre de la sucursal.");
  const base = {
    name,
    address: input.address?.trim() || null,
    is_active: input.isActive ?? true,
    updated_at: new Date().toISOString(),
  };
  const full = {
    ...base,
    short_code: input.shortCode?.trim() || null,
    city: input.city?.trim() || null,
    phone: input.phone?.trim() || null,
    manager_name: input.managerName?.trim() || null,
    opening_hours: input.openingHours?.trim() || null,
  };
  let res = await supabase
    .from("locations")
    .update(full as never)
    .eq("id", locationId);
  if (res.error && isMissingColumnError(res.error)) {
    res = await supabase
      .from("locations")
      .update(base as never)
      .eq("id", locationId);
  }
  if (res.error) throw res.error;
}

export async function setLocationActive(locationId: string, isActive: boolean) {
  const { error } = await supabase
    .from("locations")
    .update({ is_active: isActive, updated_at: new Date().toISOString() })
    .eq("id", locationId);
  if (error) throw error;
}

export function buildDashboardData(catalog: CompanyCatalog, sales: Sale[]): DashboardData {
  const today = localDateKey(new Date());
  const month = today.slice(0, 7);
  const lowStock = catalog.products.filter(
    (product) => !product.isService && product.stock > 0 && product.stock < 10,
  );
  const productById = new Map(catalog.products.map((product) => [product.id, product]));

  const totalToday = sales
    .filter((sale) => sale.date === today)
    .reduce((total, sale) => total + sale.total, 0);
  const totalMonth = sales
    .filter((sale) => sale.date.startsWith(month))
    .reduce((total, sale) => total + sale.total, 0);

  const dates = Array.from(new Set(sales.map((sale) => sale.date)))
    .sort()
    .slice(-7);
  const salesLast7Days = dates.map((date) => ({
    day: new Date(`${date}T00:00:00`).toLocaleDateString("es", {
      weekday: "short",
      day: "2-digit",
    }),
    total: sales
      .filter((sale) => sale.date === date)
      .reduce((total, sale) => total + sale.total, 0),
  }));

  const methodMap = new Map<string, number>();
  for (const sale of sales)
    methodMap.set(sale.method, (methodMap.get(sale.method) ?? 0) + sale.total);

  const categoryMap = new Map<string, number>();
  for (const sale of sales) {
    for (const item of sale.items) {
      const category = productById.get(item.productId)?.category ?? "Sin categoría";
      categoryMap.set(category, (categoryMap.get(category) ?? 0) + item.qty * item.price);
    }
  }

  return {
    totalToday,
    salesTodayCount: sales.filter((sale) => sale.date === today).length,
    totalMonth,
    productsCount: catalog.products.length,
    customersCount: catalog.customers.length,
    lowStockCount: lowStock.length,
    lowStockProducts: lowStock
      .slice()
      .sort((a, b) => a.stock - b.stock)
      .slice(0, 4)
      .map((product) => ({
        id: product.id,
        name: product.name,
        stock: product.stock,
        unit: product.unit,
      })),
    recentSales: sales
      .slice()
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
      .slice(0, 4)
      .map((sale) => ({
        id: sale.id,
        date: sale.date,
        customer: sale.customer,
        method: sale.method,
        total: sale.total,
      })),
    salesLast7Days,
    salesByCategory: Array.from(categoryMap, ([name, value]) => ({ name, value })),
    salesByMethod: Array.from(methodMap, ([name, value]) => ({ name, value })),
  };
}

export function buildDemoDashboardData() {
  return buildDashboardData(demoCatalog, demoSales);
}

export function emptyDashboardData(): DashboardData {
  return {
    totalToday: 0,
    salesTodayCount: 0,
    totalMonth: 0,
    productsCount: 0,
    customersCount: 0,
    lowStockCount: 0,
    lowStockProducts: [],
    recentSales: [],
    salesLast7Days: [],
    salesByCategory: [],
    salesByMethod: [],
  };
}

// ---- Clientes (update / delete) ----

export async function updateCustomer(customerId: string, input: CreateCustomerInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Ingresa el nombre del cliente.");
  const base: Record<string, unknown> = {
    name,
    document_number: input.documentNumber?.trim() || null,
    phone: input.phone?.trim() || null,
    updated_at: new Date().toISOString(),
  };
  // No pisar el email si el formulario no lo gestiona (input.email === undefined).
  if (input.email !== undefined) base.email = input.email.trim() || null;
  const address = input.address?.trim() || null;

  let res = await supabase
    .from("customers")
    .update({ ...base, address } as never)
    .eq("id", customerId);
  if (res.error && isMissingColumnError(res.error)) {
    res = await supabase
      .from("customers")
      .update(base as never)
      .eq("id", customerId);
  }
  if (res.error) throw res.error;
}

export async function deleteCustomer(customerId: string) {
  const { error } = await supabase
    .from("customers")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", customerId);
  if (error) throw error;
}

function documentNumber(prefix: string) {
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(
    now.getDate(),
  ).padStart(2, "0")}`;
  const rand = Math.floor(Math.random() * 0x10000)
    .toString(16)
    .toUpperCase()
    .padStart(4, "0");
  return `${prefix}-${stamp}-${rand}`;
}

// ---- Promociones ----

export type PromotionType = "discount" | "2x1" | "combo";

export interface Promotion {
  id: string;
  name: string;
  type: string;
  valueText: string | null;
  valueAmount: number | null;
  startsAt: string | null;
  endsAt: string | null;
  active: boolean;
}

export interface PromotionInput {
  name: string;
  type: PromotionType;
  valueText?: string | null;
  valueAmount?: number | null;
  startsAt?: string | null;
  endsAt?: string | null;
}

export async function fetchPromotions(companyId?: string): Promise<Promotion[]> {
  const query = supabase
    .from("promotions")
    .select("id, name, promotion_type, value_text, value_amount, starts_at, ends_at, active")
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  const { data, error } = await (companyId ? query.eq("company_id", companyId) : query);
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    type: row.promotion_type,
    valueText: row.value_text,
    valueAmount: row.value_amount == null ? null : toNumber(row.value_amount),
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    active: row.active,
  }));
}

export async function createPromotion(session: DemoSession, input: PromotionInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Ingresa el nombre de la promoción.");
  const { error } = await supabase.from("promotions").insert({
    company_id: requireCompanyId(session),
    name,
    promotion_type: input.type,
    value_text: input.valueText?.trim() || null,
    value_amount: input.valueAmount ?? null,
    starts_at: input.startsAt || null,
    ends_at: input.endsAt || null,
    active: true,
  });
  if (error) throw error;
}

export async function updatePromotion(promotionId: string, input: PromotionInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Ingresa el nombre de la promoción.");
  const { error } = await supabase
    .from("promotions")
    .update({
      name,
      promotion_type: input.type,
      value_text: input.valueText?.trim() || null,
      value_amount: input.valueAmount ?? null,
      starts_at: input.startsAt || null,
      ends_at: input.endsAt || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", promotionId);
  if (error) throw error;
}

export async function setPromotionActive(promotionId: string, active: boolean) {
  const { error } = await supabase
    .from("promotions")
    .update({ active, updated_at: new Date().toISOString() })
    .eq("id", promotionId);
  if (error) throw error;
}

export async function deletePromotion(promotionId: string) {
  const { error } = await supabase
    .from("promotions")
    .update({ deleted_at: new Date().toISOString(), active: false })
    .eq("id", promotionId);
  if (error) throw error;
}

// ---- Compras (purchases + stock) ----

export interface Purchase {
  id: string;
  number: string;
  date: string;
  supplier: string;
  supplierId: string | null;
  document: string | null;
  total: number;
}

export interface PurchaseItemInput {
  productId: string;
  variantId?: string | null;
  qty: number;
  unitCost: number;
}

export interface CreatePurchaseInput {
  supplierId: string | null;
  documentNumber?: string;
  date?: string;
  locationId?: string | null;
  items: PurchaseItemInput[];
}

export interface PurchaseItemDetail {
  id: string;
  productName: string;
  variantLabel: string | null;
  qty: number;
  unitCost: number;
  total: number;
}

// Detalle (que se compro) de una compra puntual — se pide al abrir su fila en
// /compras, no en la lista completa (purchase_items no guarda el nombre del
// producto, asi que hace falta el join con products/product_variants).
export async function fetchPurchaseItems(purchaseId: string): Promise<PurchaseItemDetail[]> {
  const { data, error } = await supabase
    .from("purchase_items")
    .select(
      "id, qty, unit_cost, total, products(name), product_variants(attributes)",
    )
    .eq("purchase_id", purchaseId);
  if (error) throw error;
  return ((data ?? []) as unknown as Array<{
    id: string;
    qty: number | string;
    unit_cost: number | string;
    total: number | string;
    products: { name: string } | null;
    product_variants: { attributes: Record<string, string> } | null;
  }>).map((row) => ({
    id: row.id,
    productName: row.products?.name ?? "Producto eliminado",
    variantLabel: row.product_variants?.attributes
      ? Object.entries(row.product_variants.attributes)
          .map(([key, value]) => `${key} ${value}`)
          .join(" / ")
      : null,
    qty: toNumber(row.qty),
    unitCost: toNumber(row.unit_cost),
    total: toNumber(row.total),
  }));
}

export async function fetchPurchases(companyId?: string): Promise<Purchase[]> {
  const query = supabase
    .from("purchases")
    .select("id, purchase_number, purchase_date, document_number, total, supplier_id")
    .is("deleted_at", null)
    .order("purchase_date", { ascending: false });
  const { data, error } = await (companyId ? query.eq("company_id", companyId) : query);
  if (error) throw error;
  const rows = data ?? [];

  const supplierIds = Array.from(
    new Set(rows.map((row) => row.supplier_id).filter((id): id is string => Boolean(id))),
  );
  const supplierName = new Map<string, string>();
  if (supplierIds.length) {
    const { data: suppliers } = await supabase
      .from("suppliers")
      .select("id, name")
      .in("id", supplierIds);
    (suppliers ?? []).forEach((supplier) => supplierName.set(supplier.id, supplier.name));
  }

  return rows.map((row) => ({
    id: row.id,
    number: row.purchase_number,
    date: normalizeDate(row.purchase_date),
    supplier: row.supplier_id ? (supplierName.get(row.supplier_id) ?? "—") : "—",
    supplierId: row.supplier_id ?? null,
    document: row.document_number,
    total: toNumber(row.total),
  }));
}

export async function createPurchase(session: DemoSession, input: CreatePurchaseInput) {
  requireCompanyId(session);
  const items = input.items.filter((item) => item.productId && item.qty > 0);
  if (!items.length) throw new Error("Agrega al menos un producto a la compra.");

  const { data, error } = await supabase.rpc("create_purchase", {
    p_supplier_id: (input.supplierId || null) as unknown as string,
    p_document_number: (input.documentNumber?.trim() || null) as unknown as string,
    p_date: input.date ? new Date(input.date).toISOString() : new Date().toISOString(),
    p_location_id: (input.locationId || null) as unknown as string,
    p_items: items.map((item) => ({
      product_id: item.productId,
      variant_id: item.variantId || null,
      qty: item.qty,
      unit_cost: item.unitCost,
    })),
  });
  if (error) throw error;
  syncProductsToExternalCatalogs(session.companyId, items.map((item) => item.productId));
  return data as string;
}

// ---- Pedidos (encargos de clientes) ----

export type OrderStatus = "pending" | "preparing" | "ready" | "completed" | "canceled";

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: "Pendiente",
  preparing: "Preparando",
  ready: "Listo",
  completed: "Completado",
  canceled: "Cancelado",
};

export interface OrderItem {
  id: string;
  productId: string | null;
  variantId: string | null;
  productName: string;
  variantLabel: string | null;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface Order {
  id: string;
  number: string;
  date: string;
  customerId: string | null;
  customerName: string;
  status: OrderStatus;
  notes: string | null;
  expectedDate: string | null;
  total: number;
  saleId: string | null;
  createdBy: string | null;
  /** Sucursal donde se originó el pedido, para sugerir la cuenta bancaria correcta al facturar. */
  locationId: string | null;
  items: OrderItem[];
}

export interface OrderItemInput {
  productId: string;
  variantId?: string | null;
  qty: number;
  unitPrice: number;
}

export interface CreateOrderInput {
  customerId: string | null;
  customerName?: string;
  notes?: string;
  expectedDate?: string;
  locationId?: string | null;
  items: OrderItemInput[];
}

export interface OrdersSummary {
  /** Pedidos que aún no se han completado ni facturado (pending/preparing/ready). */
  openCount: number;
  /** El pedido más reciente de la empresa (para detectar si llegó uno nuevo). */
  latest: { id: string; number: string; customerName: string; createdAt: string } | null;
  /** Cuántos pedidos se crearon después de `sinceCreatedAt` (si se pasó). */
  newSinceCount: number;
}

// Version liviana de fetchOrders (sin items) para el contador del dashboard y
// el aviso de "pedido nuevo" — se llama por polling, así que no debe traer
// todo el detalle de cada pedido. `sinceCreatedAt` permite saber cuántos
// pedidos entraron desde el último que el usuario ya atendió, para que el
// aviso no pierda de vista los que llegaron entre una revisión y otra.
export async function fetchOrdersSummary(
  companyId?: string,
  sinceCreatedAt?: string | null,
): Promise<OrdersSummary> {
  let countQuery = (supabase as any)
    .from("orders")
    .select("id", { count: "exact", head: true })
    .is("deleted_at", null)
    .in("status", ["pending", "preparing", "ready"]);
  if (companyId) countQuery = countQuery.eq("company_id", companyId);
  const { count, error: countError } = await countQuery;
  if (countError) throw countError;

  let latestQuery = (supabase as any)
    .from("orders")
    .select("id, order_number, customer_name, created_at")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(1);
  if (companyId) latestQuery = latestQuery.eq("company_id", companyId);
  const { data: latestRows, error: latestError } = await latestQuery;
  if (latestError) throw latestError;
  const row = latestRows?.[0] as
    | { id: string; order_number: string; customer_name: string | null; created_at: string }
    | undefined;

  let newSinceCount = 0;
  if (sinceCreatedAt) {
    let newQuery = (supabase as any)
      .from("orders")
      .select("id", { count: "exact", head: true })
      .is("deleted_at", null)
      .gt("created_at", sinceCreatedAt);
    if (companyId) newQuery = newQuery.eq("company_id", companyId);
    const { count: newCount, error: newError } = await newQuery;
    if (newError) throw newError;
    newSinceCount = newCount ?? 0;
  }

  return {
    openCount: count ?? 0,
    latest: row
      ? {
          id: row.id,
          number: row.order_number,
          customerName: row.customer_name?.trim() || "Sin cliente",
          createdAt: row.created_at,
        }
      : null,
    newSinceCount,
  };
}

export async function fetchOrders(companyId?: string): Promise<Order[]> {
  // "orders"/"order_items" are new tables not yet present in the generated
  // Supabase types file; cast like other freshly-added tables (e.g. platform_settings).
  const query = (supabase as any)
    .from("orders")
    .select(
      "id, order_number, created_at, customer_id, customer_name, status, notes, expected_date, total, sale_id, created_by, location_id, order_items(id, product_id, product_variant_id, product_name, variant_label, qty, unit_price, total)",
    )
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  const { data, error } = await (companyId ? query.eq("company_id", companyId) : query);
  if (error) throw error;
  const rows: Record<string, unknown>[] = data ?? [];

  const customerIds = Array.from(
    new Set(
      rows
        .map((row) => row.customer_id as string | null)
        .filter((id): id is string => Boolean(id)),
    ),
  );
  const customerName = new Map<string, string>();
  if (customerIds.length) {
    const { data: customers } = await supabase
      .from("customers")
      .select("id, name")
      .in("id", customerIds);
    (customers ?? []).forEach((customer) => customerName.set(customer.id, customer.name));
  }

  return rows.map((row) => ({
    id: row.id as string,
    number: row.order_number as string,
    date: normalizeDate(row.created_at as string),
    customerId: (row.customer_id as string) ?? null,
    customerName: row.customer_id
      ? (customerName.get(row.customer_id as string) ?? "—")
      : (row.customer_name as string) || "Sin cliente",
    status: row.status as OrderStatus,
    notes: (row.notes as string) ?? null,
    expectedDate: (row.expected_date as string) ?? null,
    total: toNumber(row.total),
    saleId: (row.sale_id as string) ?? null,
    createdBy: (row.created_by as string) ?? null,
    locationId: (row.location_id as string) ?? null,
    items: ((row.order_items ?? []) as Record<string, unknown>[]).map((item) => ({
      id: item.id as string,
      productId: (item.product_id as string) ?? null,
      variantId: (item.product_variant_id as string) ?? null,
      productName: item.product_name as string,
      variantLabel: (item.variant_label as string) ?? null,
      qty: toNumber(item.qty),
      unitPrice: toNumber(item.unit_price),
      total: toNumber(item.total),
    })),
  }));
}

// Vincula (o cambia) el cliente registrado de un pedido ya creado — útil para
// pedidos que se crearon como "Sin cliente" (solo nombre en texto) y que
// luego se quieren facturar a crédito, lo cual exige un cliente real.
export async function assignOrderCustomer(orderId: string, customerId: string) {
  const { error } = await (supabase as any)
    .from("orders")
    .update({ customer_id: customerId, updated_at: new Date().toISOString() })
    .eq("id", orderId);
  if (error) throw error;
}

export async function createOrder(session: DemoSession, input: CreateOrderInput) {
  requireCompanyId(session);
  const items = input.items.filter((item) => item.productId && item.qty > 0);
  if (!items.length) throw new Error("Agrega al menos un producto al pedido.");

  const { data, error } = await (supabase as any).rpc("create_order", {
    p_customer_id: (input.customerId || null) as unknown as string,
    p_customer_name: (input.customerName?.trim() || null) as unknown as string,
    p_notes: (input.notes?.trim() || null) as unknown as string,
    p_expected_date: (input.expectedDate || null) as unknown as string,
    p_location_id: (input.locationId || null) as unknown as string,
    p_items: items.map((item) => ({
      product_id: item.productId,
      variant_id: item.variantId || null,
      qty: item.qty,
      unit_price: item.unitPrice,
    })),
  });
  if (error) throw error;
  return data as unknown as string;
}

export async function updateOrderStatus(orderId: string, status: OrderStatus) {
  const { error } = await (supabase as any)
    .from("orders")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", orderId);
  if (error) throw error;
}

export async function deleteOrder(orderId: string) {
  const { error } = await (supabase as any)
    .from("orders")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", orderId);
  if (error) throw error;
}

// Convierte un pedido "listo" en una venta real usando el RPC complete_order,
// que factura con el precio y el nombre de cliente guardados en el pedido
// (no el precio actual del catálogo ni "Público general" por defecto).
export async function completeOrderAsSale(
  order: Order,
  options: {
    documentType: string;
    paymentMethod: string;
    companyId?: string;
    /** Tasa del día (BCV/manual) a guardar junto con la venta, si aplica (Venezuela). */
    exchangeRate?: number | null;
    exchangeRateCurrency?: string | null;
    /** Venta a crédito: exige cliente y deja un saldo pendiente (total - abono inicial). */
    isCredit?: boolean;
    downPayment?: number;
    /** Últimos 4 dígitos de referencia (tarjeta, pago móvil, transferencia). */
    paymentReference?: string | null;
  },
) {
  const { data, error } = await (supabase as any).rpc("complete_order", {
    p_order_id: order.id,
    p_document_type: options.documentType,
    p_payment_method: options.paymentMethod,
    p_exchange_rate: options.exchangeRate ?? null,
    p_exchange_rate_currency: options.exchangeRateCurrency ?? null,
    p_is_credit: options.isCredit ?? false,
    p_payment_reference: options.paymentReference ?? null,
    p_down_payment: options.downPayment ?? 0,
  });
  if (error) throw error;

  const payload = (typeof data === "object" && data !== null ? data : {}) as { sale_id?: string };
  if (!payload.sale_id) throw new Error("Supabase no devolvió el ID de la venta.");

  // complete_order no traspasa la nota del pedido a la venta; se copia aparte
  // con un UPDATE directo (en vez de tocar ese RPC) para no arriesgar el mismo
  // problema de caché de PostgREST que tuvimos con funciones nuevas.
  if (order.notes?.trim()) {
    await (supabase as any)
      .from("sales")
      .update({ notes: order.notes.trim() })
      .eq("id", payload.sale_id);
  }

  syncProductsToExternalCatalogs(options.companyId, order.items.map((item) => item.productId));

  return fetchSaleById(payload.sale_id, options.companyId);
}

// ---- Cuentas por cobrar (ventas a crédito) ----

export interface SalePayment {
  id: string;
  saleId: string;
  amount: number;
  paymentMethod: string;
  notes: string | null;
  createdAt: string;
}

// Ventas con saldo pendiente (balance_due > 0), la lista de "cuentas por cobrar".
export interface ImportReceivableInput {
  customerName: string;
  reference: string;
  amount: number;
}

// Carga cuentas por cobrar heredadas de otro sistema: crea (o reutiliza) el
// cliente por nombre y una venta a crédito por cada recibo pendiente, sin
// tocar inventario (no hay productos reales en el archivo de origen).
export async function importReceivables(
  session: DemoSession,
  items: ImportReceivableInput[],
): Promise<number> {
  const companyId = requireCompanyId(session);
  const { data: existing, error: custErr } = await supabase
    .from("customers")
    .select("id, name")
    .eq("company_id", companyId)
    .is("deleted_at", null);
  if (custErr) throw custErr;
  const customerCache = new Map<string, string>(
    (existing ?? []).map((c) => [c.name.trim().toLowerCase(), c.id]),
  );

  let created = 0;
  for (const item of items) {
    const key = item.customerName.trim().toLowerCase();
    let customerId = customerCache.get(key);
    if (!customerId) {
      customerId = await createCustomer(session, { name: item.customerName });
      customerCache.set(key, customerId);
    }

    const saleNumber = `IMP-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const { data: saleRow, error: saleErr } = await (supabase as any)
      .from("sales")
      .insert({
        company_id: companyId,
        customer_id: customerId,
        sale_number: saleNumber,
        document_type: "Recibo",
        payment_method: "Crédito",
        customer_name: item.customerName.trim(),
        subtotal: item.amount,
        tax: 0,
        total: item.amount,
        balance_due: item.amount,
        created_by: session.userId,
      })
      .select("id")
      .single();
    if (saleErr) throw saleErr;

    const { error: itemErr } = await supabase.from("sale_items").insert({
      company_id: companyId,
      sale_id: (saleRow as { id: string }).id,
      product_id: null,
      product_name: `Saldo importado — ${item.reference}`,
      qty: 1,
      unit_price: item.amount,
      total: item.amount,
      cost: 0,
    } as never);
    if (itemErr) throw itemErr;
    created += 1;
  }
  return created;
}

export async function fetchReceivables(companyId?: string): Promise<Sale[]> {
  const sales = await fetchSales(companyId);
  return sales.filter((sale) => (sale.balanceDue ?? 0) > 0);
}

export async function fetchSalePayments(saleId: string): Promise<SalePayment[]> {
  const { data, error } = await (supabase as any)
    .from("sale_payments")
    .select("id, sale_id, amount, payment_method, notes, created_at")
    .eq("sale_id", saleId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
    id: row.id as string,
    saleId: row.sale_id as string,
    amount: toNumber(row.amount),
    paymentMethod: row.payment_method as string,
    notes: (row.notes as string) ?? null,
    createdAt: normalizeDate(row.created_at as string),
  }));
}

// Anula una venta ya registrada (contado o credito): devuelve el stock
// pendiente al inventario y la saca de Cuentas por Cobrar / reportes / caja.
//
// Implementado sobre dos mecanismos ya existentes (devolución completa +
// marcar la venta como eliminada) en vez de un RPC dedicado, porque el
// caché de PostgREST de este proyecto se quedó sin refrescar las funciones
// SQL nuevas (problema de la plataforma Supabase, reportado a soporte) y
// create_return / el UPDATE directo a "sales" ya estaban en caché de antes.
export async function voidSale(session: DemoSession, sale: Sale, reason: string) {
  const saleId = sale.databaseId ?? sale.id;
  const items = await fetchSaleItemsForReturn(saleId);
  const pending = items
    .map((item) => ({
      saleItemId: item.id,
      productId: item.productId ?? "",
      variantId: item.variantId,
      qty: item.qty - item.alreadyReturned,
      unitPrice: item.unitPrice,
    }))
    .filter((item) => item.qty > 0.0005 && item.productId);

  if (pending.length) {
    // Solo se reembolsa en efectivo si ya estaba pagada por completo: una
    // venta a crédito con saldo pendiente nunca recibió ese dinero en caja.
    await createReturn(session, {
      saleId,
      reason,
      items: pending,
      refundCash: (sale.balanceDue ?? 0) <= 0,
    });
  }

  const { error } = await (supabase as any)
    .from("sales")
    .update({ deleted_at: new Date().toISOString(), balance_due: 0 })
    .eq("id", saleId);
  if (error) throw error;
}

export async function registerSalePayment(
  saleId: string,
  amount: number,
  paymentMethod: string,
  notes?: string,
) {
  const { data, error } = await (supabase as any).rpc("register_sale_payment", {
    p_sale_id: saleId,
    p_amount: amount,
    p_payment_method: paymentMethod,
    p_notes: notes?.trim() || null,
  });
  if (error) throw error;
  return data as { sale_id: string; balance_due: number };
}

// ---- Devoluciones (returns) ----

export interface ReturnDoc {
  id: string;
  number: string;
  date: string;
  saleNumber: string;
  reason: string;
  total: number;
  status: string;
  /** Total de unidades devueltas (que vuelven al stock). */
  units: number;
  /** Resumen de lo devuelto, ej. "4 × Arroz Costeño 750g". */
  itemsLabel: string;
}

export interface CreateReturnItemInput {
  saleItemId?: string | null;
  productId: string;
  variantId?: string | null;
  qty: number;
  unitPrice?: number;
}

export interface CreateReturnInput {
  saleId: string | null;
  reason: string;
  locationId?: string | null;
  refundCash?: boolean;
  items: CreateReturnItemInput[];
}

export async function fetchReturns(companyId?: string): Promise<ReturnDoc[]> {
  const query = supabase
    .from("returns")
    .select("id, return_number, created_at, reason, total, status, sale_id")
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  const { data, error } = await (companyId ? query.eq("company_id", companyId) : query);
  if (error) throw error;
  const rows = data ?? [];

  const saleIds = Array.from(
    new Set(rows.map((row) => row.sale_id).filter((id): id is string => Boolean(id))),
  );
  const saleNumber = new Map<string, string>();
  if (saleIds.length) {
    const { data: sales } = await supabase
      .from("sales")
      .select("id, sale_number")
      .in("id", saleIds);
    (sales ?? []).forEach((sale) => saleNumber.set(sale.id, sale.sale_number));
  }

  // Productos/unidades devueltos por cada nota (las que vuelven al stock).
  const returnIds = rows.map((row) => row.id);
  const itemsByReturn = new Map<
    string,
    { productName: string; variantLabel: string | null; qty: number }[]
  >();
  if (returnIds.length) {
    const { data: ritems } = await supabase
      .from("return_items")
      .select("return_id, product_name, variant_label, qty")
      .in("return_id", returnIds);
    (ritems ?? []).forEach((it) => {
      const list = itemsByReturn.get(it.return_id) ?? [];
      list.push({
        productName: it.product_name,
        variantLabel: it.variant_label,
        qty: toNumber(it.qty),
      });
      itemsByReturn.set(it.return_id, list);
    });
  }

  return rows.map((row) => {
    const its = itemsByReturn.get(row.id) ?? [];
    const units = its.reduce((sum, i) => sum + i.qty, 0);
    const itemsLabel = its
      .map((i) => `${i.qty} × ${i.productName}${i.variantLabel ? ` (${i.variantLabel})` : ""}`)
      .join(", ");
    return {
      id: row.id,
      number: row.return_number,
      date: normalizeDate(row.created_at),
      saleNumber: row.sale_id ? (saleNumber.get(row.sale_id) ?? "—") : "—",
      reason: row.reason,
      total: toNumber(row.total),
      status: row.status,
      units,
      itemsLabel: itemsLabel || "—",
    };
  });
}

export interface SaleItemForReturn {
  id: string;
  productId: string | null;
  productName: string;
  variantId: string | null;
  variantLabel: string | null;
  qty: number;
  unitPrice: number;
  alreadyReturned: number;
}

export async function fetchSaleItemsForReturn(saleId: string): Promise<SaleItemForReturn[]> {
  const { data, error } = await supabase
    .from("sale_items")
    .select("id, product_id, product_name, product_variant_id, variant_label, qty, unit_price")
    .eq("sale_id", saleId);
  if (error) throw error;
  const items = data ?? [];
  if (!items.length) return [];
  const { data: prev } = await supabase
    .from("return_items")
    .select("sale_item_id, qty")
    .in(
      "sale_item_id",
      items.map((i) => i.id),
    );
  const returned = new Map<string, number>();
  (prev ?? []).forEach((r) => {
    if (!r.sale_item_id) return;
    returned.set(r.sale_item_id, (returned.get(r.sale_item_id) ?? 0) + toNumber(r.qty));
  });
  return items.map((i) => ({
    id: i.id,
    productId: i.product_id,
    productName: i.product_name,
    variantId: i.product_variant_id,
    variantLabel: i.variant_label,
    qty: toNumber(i.qty),
    unitPrice: toNumber(i.unit_price),
    alreadyReturned: returned.get(i.id) ?? 0,
  }));
}

export async function createReturn(_session: DemoSession, input: CreateReturnInput) {
  const reason = input.reason.trim();
  if (!reason) throw new Error("Describe el motivo de la devolución.");
  if (!input.items || input.items.length === 0) {
    throw new Error("Agrega al menos un producto a la devolución.");
  }
  const { data, error } = await supabase.rpc("create_return", {
    p_sale_id: input.saleId as string,
    p_reason: reason,
    p_location_id: input.locationId ?? undefined,
    p_refund_cash: input.refundCash ?? true,
    p_items: input.items.map((it) => ({
      sale_item_id: it.saleItemId ?? null,
      product_id: it.productId,
      variant_id: it.variantId ?? null,
      qty: it.qty,
      unit_price: it.unitPrice,
    })) as unknown as Json,
  });
  if (error) throw error;
  syncProductsToExternalCatalogs(_session.companyId, input.items.map((it) => it.productId));
  return data as string;
}

// ---- Suscripción (uso real del plan) ----

export interface PlanUsage {
  plan: SubscriptionPlan | null;
  status: string;
  expiresAt: string | null;
  productsCount: number;
  salesThisMonth: number;
  usersCount: number;
}

export async function fetchPlanUsage(companyId?: string): Promise<PlanUsage> {
  let plan: SubscriptionPlan | null = null;
  let status = "trial";
  let expiresAt: string | null = null;

  if (companyId) {
    const { data: company } = await supabase
      .from("companies")
      .select("plan_id, subscription_status, expires_at")
      .eq("id", companyId)
      .maybeSingle();
    status = company?.subscription_status ?? "trial";
    expiresAt = company?.expires_at ?? null;
    if (company?.plan_id) {
      const { data: planRow } = await supabase
        .from("subscription_plans")
        .select("id, name, price, product_limit, user_limit, monthly_sales_limit, is_active")
        .eq("id", company.plan_id)
        .maybeSingle();
      if (planRow) {
        plan = {
          id: planRow.id,
          name: planRow.name,
          price: toNumber(planRow.price),
          productLimit: toNumber(planRow.product_limit),
          userLimit: toNumber(planRow.user_limit),
          salesLimit: toNumber(planRow.monthly_sales_limit),
          isActive: planRow.is_active,
          features: [],
        };
      }
    }
  }

  const productsQuery = supabase
    .from("products")
    .select("id", { count: "exact", head: true })
    .is("deleted_at", null)
    .eq("active", true);
  const { count: productsCount } = await (companyId
    ? productsQuery.eq("company_id", companyId)
    : productsQuery);

  const month = new Date().toISOString().slice(0, 7);
  const salesQuery = supabase
    .from("sales")
    .select("id", { count: "exact", head: true })
    .is("deleted_at", null)
    .gte("sale_date", `${month}-01`);
  const { count: salesThisMonth } = await (companyId
    ? salesQuery.eq("company_id", companyId)
    : salesQuery);

  const usersQuery = supabase
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("is_active", true);
  const { count: usersCount } = await (companyId
    ? usersQuery.eq("company_id", companyId)
    : usersQuery);

  return {
    plan,
    status,
    expiresAt,
    productsCount: productsCount ?? 0,
    salesThisMonth: salesThisMonth ?? 0,
    usersCount: usersCount ?? 0,
  };
}

export async function setCompanyPlan(companyId: string, planId: string) {
  const { error } = await supabase
    .from("companies")
    .update({
      plan_id: planId,
      subscription_status: "active",
      updated_at: new Date().toISOString(),
    })
    .eq("id", companyId);
  if (error) throw error;
}

// ---- Equipo (Usuarios) ----

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  role: string;
  active: boolean;
  /** Sucursal primaria/por defecto (compat). */
  locationId: string | null;
  /** Sucursales asignadas. Vacío = todas las sucursales. */
  locationIds: string[];
  /** Accesos personalizados (rutas del panel). null = usar defaults del rol. */
  allowedSections: string[] | null;
  /** Acceso al Panel SaaS (solo aplica a administradores). */
  isPlatformAdmin: boolean;
}

export interface CreateTeamUserInput {
  fullName: string;
  email: string;
  password: string;
  role: "user" | "admin" | "finanzas" | "operador";
  /** Sucursales asignadas. Vacío = todas las sucursales. */
  locationIds?: string[];
  /** Accesos personalizados (rutas del panel izquierdo). */
  allowedSections?: string[];
  /** Otorgar acceso al Panel SaaS (solo admin). */
  saasPanel?: boolean;
}

// Surface the real error message returned by an Edge Function body. supabase-js
// wraps non-2xx responses in a generic error; the JSON body lives in `.context`.
async function invokeFunctionError(error: unknown, fallback: string): Promise<string> {
  const context = (error as { context?: { json?: () => Promise<{ error?: string }> } })?.context;
  if (context && typeof context.json === "function") {
    try {
      const body = await context.json();
      if (body?.error) return body.error;
    } catch {
      // ignore parse errors and use the fallback
    }
  }
  return fallback;
}

export interface ScannedInvoiceItem {
  nombre: string;
  cantidad: number;
  costoUnitario: number;
}

export interface ScannedInvoice {
  proveedor: string | null;
  numeroDocumento: string | null;
  fecha: string | null;
  total: number | null;
  items: ScannedInvoiceItem[];
}

// Compras IA: envía la foto de la factura/recibo a la Edge Function
// `scan-invoice`, que la procesa con Gemini (clave de la plataforma, nunca
// viaja al navegador) y devuelve los ítems detectados para precargar la compra.
export async function scanInvoice(
  imageBase64: string,
  mimeType: string,
  documentType: "factura" | "nota" = "factura",
): Promise<ScannedInvoice> {
  const { data, error } = await supabase.functions.invoke("scan-invoice", {
    body: { image_base64: imageBase64, mime_type: mimeType, document_type: documentType },
  });
  if (error) {
    const message = await invokeFunctionError(
      error,
      "No se pudo leer la factura por un corte de conexión. Intenta de nuevo.",
    );
    // Sin `context.json` = nunca llegó respuesta del servidor (corte de red a
    // mitad de subida, típico con fotos grandes) — se marca para que quien
    // llama pueda reintentar una vez; un error CON respuesta (ej. la IA
    // rechazó el documento) no se marca, porque reintentar no cambiaría nada.
    const hasResponse =
      typeof (error as { context?: { json?: unknown } })?.context?.json === "function";
    throw Object.assign(new Error(message), { transient: !hasResponse });
  }
  if (data?.error) throw new Error(data.error);
  return {
    proveedor: data?.proveedor ?? null,
    numeroDocumento: data?.numero_documento ?? null,
    fecha: data?.fecha ?? null,
    total: data?.total ?? null,
    items: Array.isArray(data?.items)
      ? data.items.map((it: { nombre: string; cantidad: number; costo_unitario: number }) => ({
          nombre: it.nombre,
          cantidad: it.cantidad,
          costoUnitario: it.costo_unitario,
        }))
      : [],
  };
}

export async function createTeamUser(session: DemoSession, input: CreateTeamUserInput) {
  const companyId = requireCompanyId(session);
  const fullName = input.fullName.trim();
  const email = input.email.trim();
  if (!fullName || !email) throw new Error("Ingresa nombre y correo.");
  if (input.password.length < 6) throw new Error("La contraseña debe tener al menos 6 caracteres.");

  const { data, error } = await supabase.functions.invoke("team-create-user", {
    body: {
      company_id: companyId,
      full_name: fullName,
      email,
      password: input.password,
      role: input.role,
      location_ids: input.locationIds ?? [],
      allowed_sections: input.allowedSections ?? [],
      saas_panel: input.role === "admin" ? !!input.saasPanel : false,
    },
  });
  if (error) {
    throw new Error(
      await invokeFunctionError(
        error,
        "No se pudo crear el usuario. Verifica que la Edge Function 'team-create-user' esté desplegada en Supabase.",
      ),
    );
  }
  return data;
}

export interface UpdateTeamUserInput {
  userId: string;
  fullName?: string;
  role?: "user" | "admin" | "finanzas" | "operador";
  isActive?: boolean;
  password?: string;
  /** undefined = no cambiar; lista (vacía = todas) = reemplaza las sucursales. */
  locationIds?: string[];
  /** undefined = no cambiar; lista = reemplaza los accesos del panel. */
  allowedSections?: string[];
  /** undefined = no cambiar; bool = otorga/quita el Panel SaaS (solo admin). */
  saasPanel?: boolean;
}

export async function updateTeamUser(session: DemoSession, input: UpdateTeamUserInput) {
  requireCompanyId(session);
  const password = input.password && input.password.length > 0 ? input.password : undefined;
  const { data, error } = await supabase.functions.invoke("team-manage-user", {
    body: {
      action: "update",
      target_user_id: input.userId,
      full_name: input.fullName,
      role: input.role,
      is_active: input.isActive,
      password,
      location_ids: input.locationIds,
      allowed_sections: input.allowedSections,
      saas_panel: input.saasPanel,
    },
  });
  if (error) {
    throw new Error(
      await invokeFunctionError(
        error,
        "No se pudo actualizar el usuario. Verifica que la Edge Function 'team-manage-user' esté desplegada en Supabase.",
      ),
    );
  }
  return data;
}

export async function deleteTeamUser(session: DemoSession, userId: string) {
  requireCompanyId(session);
  const { data, error } = await supabase.functions.invoke("team-manage-user", {
    body: { action: "delete", target_user_id: userId },
  });
  if (error) {
    throw new Error(
      await invokeFunctionError(
        error,
        "No se pudo eliminar el usuario. Verifica que la Edge Function 'team-manage-user' esté desplegada en Supabase.",
      ),
    );
  }
  return data;
}

export async function fetchTeam(companyId?: string): Promise<TeamMember[]> {
  const query = supabase
    .from("profiles")
    .select("id, full_name, email, role, is_active, location_id, is_platform_admin, created_at")
    .order("created_at", { ascending: true });
  const { data, error } = await (companyId ? query.eq("company_id", companyId) : query);
  if (error) throw error;
  const members = (data ?? []).map((row) => ({
    id: row.id,
    name: row.full_name,
    email: row.email,
    role: row.role,
    active: row.is_active,
    locationId: (row as { location_id?: string | null }).location_id ?? null,
    locationIds: [] as string[],
    allowedSections: null as string[] | null,
    isPlatformAdmin: Boolean((row as { is_platform_admin?: boolean | null }).is_platform_admin),
  }));

  // Accesos personalizados (columna nueva). Best-effort: si aún no existe, queda
  // en null (= usar defaults del rol) para no romper.
  try {
    let secQuery = supabase.from("profiles").select("id, allowed_sections");
    if (companyId) secQuery = secQuery.eq("company_id", companyId);
    const { data: secs, error: secErr } = await secQuery;
    if (secErr) throw secErr;
    const byId = new Map<string, string[] | null>();
    for (const row of secs ?? []) {
      byId.set(
        (row as { id: string }).id,
        (row as { allowed_sections?: string[] | null }).allowed_sections ?? null,
      );
    }
    for (const member of members) {
      member.allowedSections = byId.get(member.id) ?? null;
    }
  } catch {
    /* columna aún no existe → defaults del rol */
  }

  // Sucursales asignadas (tabla nueva). Best-effort: si aún no existe, se cae al
  // campo único `location_id` para no romper.
  try {
    let plQuery = supabase.from("profile_locations").select("profile_id, location_id");
    if (companyId) plQuery = plQuery.eq("company_id", companyId);
    const { data: pl, error: plErr } = await plQuery;
    if (plErr) throw plErr;
    const byProfile = new Map<string, string[]>();
    for (const row of pl ?? []) {
      const list = byProfile.get(row.profile_id) ?? [];
      list.push(row.location_id);
      byProfile.set(row.profile_id, list);
    }
    for (const member of members) {
      member.locationIds = byProfile.get(member.id) ?? [];
    }
  } catch {
    for (const member of members) {
      member.locationIds = member.locationId ? [member.locationId] : [];
    }
  }
  return members;
}

// Sucursales asignadas a un usuario. Best-effort: [] (= todas) si la tabla no
// existe todavía o el usuario no tiene asignaciones.
export async function fetchAssignedLocationIds(userId?: string): Promise<string[]> {
  if (!userId) return [];
  try {
    const { data, error } = await supabase
      .from("profile_locations")
      .select("location_id")
      .eq("profile_id", userId);
    if (error) throw error;
    return (data ?? []).map((row) => row.location_id as string);
  } catch {
    return [];
  }
}

// Accesos personalizados del panel para un usuario. Best-effort: null (= usar
// defaults del rol) si la columna aún no existe o no tiene lista propia.
export async function fetchAllowedSections(userId?: string): Promise<string[] | null> {
  if (!userId) return null;
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("allowed_sections")
      .eq("id", userId)
      .maybeSingle();
    if (error) throw error;
    const sections = (data as { allowed_sections?: string[] | null } | null)?.allowed_sections;
    return sections && sections.length > 0 ? sections : null;
  } catch {
    return null;
  }
}

// ---- Backup (export real) ----

// Backup completo: un volcado crudo (todas las columnas, sin transformar a
// los tipos de UI) de TODA la información de la empresa, tabla por tabla, en
// el orden de dependencia correcto para poder restaurarla después (ver
// restore-company-backup). A propósito NO pasa por los RPC de negocio (que
// recalculan todo en vivo) — es una foto exacta de lo que hay en cada tabla.
const BACKUP_TABLES = [
  "locations",
  "categories",
  "units",
  "customers",
  "suppliers",
  "bank_accounts",
  "external_catalog_links",
  "profiles",
  "products",
  "payment_method_accounts",
  "profile_locations",
  "external_product_links",
  "product_variants",
  "product_locations",
  "product_variant_locations",
  "sales",
  "purchases",
  "orders",
  "returns",
  "cash_sessions",
  "sale_items",
  "purchase_items",
  "order_items",
  "return_items",
  "sale_payments",
  "cash_movements",
  "stock_movements",
  "bank_movements",
  "promotions",
  "external_order_receipts",
] as const;

export async function buildFullBackupExport(companyId: string) {
  const { data: company, error: companyError } = await supabase
    .from("companies")
    .select("*")
    .eq("id", companyId)
    .maybeSingle();
  if (companyError) throw companyError;
  if (!company) throw new Error("No se encontró la empresa.");

  const results = await Promise.all(
    BACKUP_TABLES.map(async (table) => {
      const { data, error } = await (supabase as any).from(table).select("*").eq("company_id", companyId);
      if (error) throw new Error(`No se pudo leer "${table}": ${error.message}`);
      return [table, data ?? []] as const;
    }),
  );

  const tables = Object.fromEntries(results) as Record<(typeof BACKUP_TABLES)[number], unknown[]>;
  const counts = Object.fromEntries(results.map(([table, rows]) => [table, rows.length]));

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    companyId,
    company,
    counts,
    ...tables,
  };
}

// ---- Admin (plataforma) ----

export interface AdminCompany {
  id: string;
  name: string;
  fiscalId: string | null;
  address: string | null;
  planId: string | null;
  planName: string;
  status: string;
  expiresAt: string | null;
  usersCount: number;
  isDemo: boolean;
  createdAt: string;
  countryCode: string;
  currencyCode: string;
}

export interface AdminStats {
  totalCompanies: number;
  active: number;
  trial: number;
  expired: number;
  users: number;
  mrr: number;
  byPlan: { name: string; value: number }[];
  byStatus: { name: string; value: number }[];
  growth: { m: string; v: number }[];
}

export async function fetchAdminCompanies(): Promise<AdminCompany[]> {
  const { data: companies, error } = await supabase
    .from("companies")
    .select(
      "id, name, fiscal_id, address, subscription_status, expires_at, plan_id, is_demo_data, created_at, country_code, currency_code",
    )
    .is("deleted_at", null)
    .order("created_at", { ascending: false });
  if (error) throw error;

  const { data: plans } = await supabase.from("subscription_plans").select("id, name");
  const planName = new Map((plans ?? []).map((plan) => [plan.id, plan.name]));

  const { data: profiles } = await supabase.from("profiles").select("company_id");
  const usersByCompany = new Map<string, number>();
  (profiles ?? []).forEach((profile) => {
    if (profile.company_id) {
      usersByCompany.set(profile.company_id, (usersByCompany.get(profile.company_id) ?? 0) + 1);
    }
  });

  return (companies ?? []).map((company) => ({
    id: company.id,
    name: company.name,
    fiscalId: company.fiscal_id,
    address: company.address ?? null,
    planId: company.plan_id ?? null,
    planName: company.plan_id ? (planName.get(company.plan_id) ?? "—") : "Sin plan",
    status: company.subscription_status,
    expiresAt: company.expires_at,
    usersCount: usersByCompany.get(company.id) ?? 0,
    isDemo: company.is_demo_data,
    createdAt: company.created_at,
    countryCode: company.country_code ?? "PE",
    currencyCode: company.currency_code ?? "PEN",
  }));
}

export interface CreateCompanyInput {
  name: string;
  fiscalId?: string;
  address?: string;
  planId?: string;
  status?: string;
  countryCode?: string;
  currencyCode?: string;
  ownerEmail?: string;
  ownerPassword?: string;
  ownerFullName?: string;
}

export interface AdminCompanyUpdate {
  name?: string;
  fiscalId?: string | null;
  address?: string | null;
  status?: string;
  planId?: string | null;
  expiresAt?: string | null;
  countryCode?: string;
  /** Override the country's default currency (e.g. USD for a dollarized Venezuelan store). */
  currencyCode?: string;
}

export const SECONDARY_CURRENCY_NAMES: Record<string, string> = {
  USD: "Dólar estadounidense",
};

export function resolveCurrencyName(currencyCode: string, market: { currencyCode: string; currencyName: string }) {
  if (currencyCode === market.currencyCode) return market.currencyName;
  return SECONDARY_CURRENCY_NAMES[currencyCode] ?? currencyCode;
}

// Platform super admin edits any store's company record (RLS allows platform admin).
export async function adminUpdateCompany(companyId: string, input: AdminCompanyUpdate) {
  const market = input.countryCode ? getMarketByCountryCode(input.countryCode) : null;
  const currencyOverride =
    input.currencyCode && market && input.currencyCode !== market.currencyCode
      ? { currency_code: input.currencyCode }
      : null;
  const { error } = await supabase
    .from("companies")
    .update({
      name: input.name?.trim() || undefined,
      fiscal_id: input.fiscalId === undefined ? undefined : input.fiscalId?.trim() || null,
      address: input.address === undefined ? undefined : input.address?.trim() || null,
      subscription_status: input.status,
      plan_id: input.planId === undefined ? undefined : input.planId || null,
      expires_at:
        input.expiresAt === undefined
          ? undefined
          : input.expiresAt
            ? new Date(input.expiresAt).toISOString()
            : null,
      ...(market
        ? {
            country_code: market.countryCode,
            currency_code: market.currencyCode,
            locale: market.locale,
            fiscal_id_label: market.fiscalIdLabel,
            tax_name: market.taxName,
            tax_rate: market.taxRate,
          }
        : {}),
      ...currencyOverride,
      updated_at: new Date().toISOString(),
    })
    .eq("id", companyId);
  if (error) throw error;
}

// Catálogo global de métodos de pago por país (lectura: cualquier autenticado; escritura: platform admin)
export interface CountryPaymentMethodRow {
  id: string;
  countryCode: string;
  methodCode: string;
  label: string;
  kind: string;
  description: string | null;
  recommended: boolean;
  sortOrder: number;
  isActive: boolean;
}

export async function fetchCountryPaymentMethods(
  countryCode?: string,
): Promise<CountryPaymentMethodRow[]> {
  let query = supabase
    .from("country_payment_methods")
    .select(
      "id, country_code, method_code, label, kind, description, recommended, sort_order, is_active",
    )
    .order("country_code", { ascending: true })
    .order("sort_order", { ascending: true });
  if (countryCode) query = query.eq("country_code", countryCode);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((row) => ({
    id: row.id,
    countryCode: row.country_code,
    methodCode: row.method_code,
    label: row.label,
    kind: row.kind,
    description: row.description,
    recommended: row.recommended,
    sortOrder: row.sort_order,
    isActive: row.is_active,
  }));
}

export interface CountryPaymentMethodUpsert {
  id?: string;
  countryCode: string;
  methodCode: string;
  label: string;
  kind: string;
  description?: string | null;
  recommended?: boolean;
  sortOrder?: number;
  isActive?: boolean;
}

export async function upsertCountryPaymentMethod(input: CountryPaymentMethodUpsert) {
  const payload = {
    country_code: input.countryCode.trim().toUpperCase(),
    method_code: input.methodCode.trim(),
    label: input.label.trim(),
    kind: input.kind,
    description: input.description ?? null,
    recommended: input.recommended ?? false,
    sort_order: input.sortOrder ?? 0,
    is_active: input.isActive ?? true,
  };
  if (input.id) {
    const { error } = await supabase
      .from("country_payment_methods")
      .update(payload)
      .eq("id", input.id);
    if (error) throw error;
    return input.id;
  }
  const { data, error } = await supabase
    .from("country_payment_methods")
    .insert(payload)
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

export async function deleteCountryPaymentMethod(id: string) {
  const { error } = await supabase.from("country_payment_methods").delete().eq("id", id);
  if (error) throw error;
}

// Soft-deletes a store and deactivates its users so it can no longer be accessed.
export async function adminDeleteCompany(companyId: string) {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from("companies")
    .update({ deleted_at: now, updated_at: now })
    .eq("id", companyId);
  if (error) throw error;
  await supabase.from("profiles").update({ is_active: false }).eq("company_id", companyId);
}

// Platform super admin creates a new store (and optionally its first admin login).
export async function createCompany(input: CreateCompanyInput) {
  const name = input.name.trim();
  if (!name) throw new Error("Ingresa el nombre de la tienda.");
  const ownerEmail = input.ownerEmail?.trim();
  if (ownerEmail && (!input.ownerPassword || input.ownerPassword.length < 6)) {
    throw new Error("Si creas un administrador, la contraseña debe tener al menos 6 caracteres.");
  }
  const { data, error } = await supabase.functions.invoke("admin-create-company", {
    body: {
      name,
      fiscal_id: input.fiscalId?.trim() || null,
      plan_id: input.planId || null,
      subscription_status: input.status || "active",
      owner_email: ownerEmail || undefined,
      owner_password: ownerEmail ? input.ownerPassword : undefined,
      owner_full_name: input.ownerFullName?.trim() || undefined,
    },
  });
  if (error) {
    throw new Error(
      await invokeFunctionError(
        error,
        "No se pudo crear la tienda. Verifica que la Edge Function 'admin-create-company' esté desplegada en Supabase.",
      ),
    );
  }
  // The Edge Function does not set address/country; persist them now if provided.
  const companyId = (data as { company?: { id?: string } } | null)?.company?.id;
  if (companyId && (input.address?.trim() || input.countryCode)) {
    try {
      await adminUpdateCompany(companyId, {
        address: input.address?.trim() || undefined,
        countryCode: input.countryCode,
        currencyCode: input.currencyCode,
      });
    } catch {
      /* non-fatal: store was created; country/address can be set later from the edit dialog */
    }
  }
  return data;
}

export interface PlatformFullBackupResult {
  path: string;
  fileName: string;
  signedUrl: string;
  sizeBytes: number;
  companiesCount: number;
  counts: Record<string, number>;
  generatedAt: string;
}

// Respaldo completo de TODAS las empresas (Super Admin). Corre en el servidor
// (service role) porque necesita leer todas las tablas sin el filtro de RLS
// por company_id — ver supabase/functions/admin-full-backup.
export async function triggerPlatformFullBackup(): Promise<PlatformFullBackupResult> {
  const { data, error } = await supabase.functions.invoke("admin-full-backup", { body: {} });
  if (error) {
    throw new Error(
      await invokeFunctionError(
        error,
        "No se pudo generar el respaldo. Verifica que la Edge Function 'admin-full-backup' esté desplegada en Supabase.",
      ),
    );
  }
  return data as PlatformFullBackupResult;
}

export async function fetchAdminStats(): Promise<AdminStats> {
  const [companies, plans] = await Promise.all([fetchAdminCompanies(), fetchPlans()]);
  const planPriceById = new Map(plans.map((plan) => [plan.id, plan.price]));

  const active = companies.filter((company) => company.status === "active").length;
  const trial = companies.filter((company) => company.status === "trial").length;
  const expired = companies.filter(
    (company) => company.status === "expired" || company.status === "suspended",
  ).length;
  const users = companies.reduce((sum, company) => sum + company.usersCount, 0);
  const mrr = companies.reduce(
    (sum, company) =>
      company.status === "active" && company.planId
        ? sum + (planPriceById.get(company.planId) ?? 0)
        : sum,
    0,
  );

  const planMap = new Map<string, number>();
  for (const company of companies) {
    planMap.set(company.planName, (planMap.get(company.planName) ?? 0) + 1);
  }
  const statusLabels: Record<string, string> = {
    active: "Activa",
    trial: "Prueba",
    expired: "Vencida",
    suspended: "Suspendida",
  };
  const statusMap = new Map<string, number>();
  for (const company of companies) {
    const label = statusLabels[company.status] ?? company.status;
    statusMap.set(label, (statusMap.get(label) ?? 0) + 1);
  }

  const monthsLabels = [
    "Ene",
    "Feb",
    "Mar",
    "Abr",
    "May",
    "Jun",
    "Jul",
    "Ago",
    "Sep",
    "Oct",
    "Nov",
    "Dic",
  ];
  const now = new Date();
  const growth = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1);
    const prefix = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const value = companies.filter((company) => company.createdAt.startsWith(prefix)).length;
    return { m: monthsLabels[date.getMonth()], v: value };
  });

  return {
    totalCompanies: companies.length,
    active,
    trial,
    expired,
    users,
    mrr,
    byPlan: Array.from(planMap, ([name, value]) => ({ name, value })),
    byStatus: Array.from(statusMap, ([name, value]) => ({ name, value })),
    growth,
  };
}
