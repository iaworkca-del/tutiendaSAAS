import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  demoCatalog,
  fetchCompanyCatalog,
  getErrorMessage,
  type CompanyCatalog,
} from "@/services/appData";
import { isDemoSession } from "@/lib/demoMode";
import { useDemoSession } from "./useDemoSession";

const EMPTY_CATALOG: CompanyCatalog = {
  categories: [],
  products: [],
  customers: [],
  suppliers: [],
};

// Cacheado con React Query: navegar entre pantallas (Productos, POS, Pedidos,
// Compras, Dashboard...) ya no vuelve a pedir categorías/productos/clientes/
// proveedores a Supabase cada vez — reutiliza los datos mientras estén
// "frescos" (staleTime) y solo re-consulta en segundo plano cuando corresponde.
// `reload()` invalida la caché para forzar una actualización inmediata (se usa
// tras crear/editar/eliminar algo del catálogo).
export function useCompanyCatalog() {
  const { isReady, session } = useDemoSession();
  const sessionKey = session ? `${session.userId ?? session.email}:${session.companyId ?? ""}` : "";
  const queryClient = useQueryClient();
  const queryKey = ["companyCatalog", sessionKey] as const;

  const query = useQuery({
    queryKey,
    queryFn: () => fetchCompanyCatalog(session?.companyId),
    enabled: isReady && !!sessionKey,
    staleTime: 30_000,
    retry: false,
  });

  const isError = query.isError;
  const catalog: CompanyCatalog =
    query.data ?? (isError && isDemoSession(session) ? demoCatalog : EMPTY_CATALOG);

  return {
    ...catalog,
    error: isError ? getErrorMessage(query.error) : null,
    isLoading: query.isLoading,
    source: (isError ? "demo-fallback" : "supabase") as "supabase" | "demo-fallback",
    reload: async () => {
      await queryClient.invalidateQueries({ queryKey });
    },
    session,
  };
}
