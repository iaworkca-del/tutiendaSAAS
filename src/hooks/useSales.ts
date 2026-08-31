import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { sales as demoSales } from "@/data/demo";
import { fetchSales, getErrorMessage } from "@/services/appData";
import { isDemoSession } from "@/lib/demoMode";
import type { Sale } from "@/types";
import { useDemoSession } from "./useDemoSession";

// Igual que useCompanyCatalog: cacheado con React Query para que ir y volver
// entre Ventas, Cuentas por Cobrar y el detalle de una venta no dispare una
// consulta nueva a Supabase cada vez.
export function useSales(locationId?: string) {
  const { isReady, session } = useDemoSession();
  const sessionKey = session ? `${session.userId ?? session.email}:${session.companyId ?? ""}` : "";
  const queryClient = useQueryClient();
  const queryKey = ["sales", sessionKey, locationId ?? ""] as const;

  const query = useQuery({
    queryKey,
    queryFn: () => fetchSales(session?.companyId, locationId),
    enabled: isReady && !!sessionKey,
    staleTime: 30_000,
    retry: false,
  });

  const isError = query.isError;
  // Solo mostrar ventas de ejemplo si la CUENTA es de demostración. Para una
  // tienda real, un error de red (señal débil/perdida) nunca debe reemplazar
  // sus ventas reales por datos falsos — mejor una lista vacía + aviso.
  const sales = query.data ?? (isError && isDemoSession(session) ? demoSales : []);

  const reload = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey });
  }, [queryClient, queryKey]);

  const findSale = useCallback(
    (id: string) => sales.find((sale) => sale.id === id || sale.databaseId === id) ?? null,
    [sales],
  );

  return useMemo(
    () => ({
      sales,
      error: isError ? getErrorMessage(query.error) : null,
      isLoading: query.isLoading,
      source: (isError ? "demo-fallback" : "supabase") as "supabase" | "demo-fallback",
      reload,
      findSale,
    }),
    [sales, isError, query.error, query.isLoading, reload, findSale],
  );
}
