"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  enqueueOfflineSale,
  listOfflineSales,
  removeOfflineSale,
  subscribeOfflineSyncBroadcast,
  updateOfflineSale,
  type OfflineSaleRecord,
} from "@/lib/offline/db";
import { enviarVentaAlServidor } from "@/lib/offline/sync-client";

export interface OfflineSyncContextValue {
  tenantId: string;
  usuarioId: string;
  isOnline: boolean;
  isSyncing: boolean;
  pendingSales: OfflineSaleRecord[];
  pendingCount: number;
  lastSyncAt: string | null;
  pendingQtyByProduct: Record<string, number>;
  pendingTotalMonto: number;
  pendingTotalEfectivo: number;
  enqueueSale: (sale: OfflineSaleRecord) => Promise<void>;
  syncNow: (options?: { silent?: boolean; retryErrors?: boolean }) => Promise<{
    synced: number;
    failed: number;
  }>;
  discardPendingSale: (idempotencyKey: string) => Promise<void>;
  reloadQueue: () => Promise<OfflineSaleRecord[]>;
}

const noopAsync = async () => {};
const noopSync = async () => ({ synced: 0, failed: 0 });
const noopReload = async (): Promise<OfflineSaleRecord[]> => [];

const OfflineSyncContext = createContext<OfflineSyncContextValue>({
  tenantId: "",
  usuarioId: "",
  isOnline: true,
  isSyncing: false,
  pendingSales: [],
  pendingCount: 0,
  lastSyncAt: null,
  pendingQtyByProduct: {},
  pendingTotalMonto: 0,
  pendingTotalEfectivo: 0,
  enqueueSale: noopAsync,
  syncNow: noopSync,
  discardPendingSale: noopAsync,
  reloadQueue: noopReload,
});

export function useOfflineSync() {
  return useContext(OfflineSyncContext);
}

const STOP_ON_CODES = new Set(["UNAUTHENTICATED", "NO_OPEN_SHIFT", "SUBSCRIPTION_INACTIVE", "MIGRATION_REQUIRED"]);

export function OfflineSyncProvider({
  tenantId,
  usuarioId,
  children,
}: {
  tenantId: string;
  usuarioId: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [isOnline, setIsOnline] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [pendingSales, setPendingSales] = useState<OfflineSaleRecord[]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const syncingRef = useRef(false);

  const reloadQueue = useCallback(async () => {
    if (!tenantId) {
      setPendingSales([]);
      return [];
    }
    const list = await listOfflineSales(tenantId);
    setPendingSales(list);
    return list;
  }, [tenantId]);

  const enqueueSale = useCallback(
    async (sale: OfflineSaleRecord) => {
      await enqueueOfflineSale(sale);
      await reloadQueue();
    },
    [reloadQueue],
  );

  const discardPendingSale = useCallback(
    async (idempotencyKey: string) => {
      await removeOfflineSale(idempotencyKey, tenantId);
      await reloadQueue();
    },
    [reloadQueue, tenantId],
  );

  const syncNow = useCallback(
    async (options?: { silent?: boolean; retryErrors?: boolean }) => {
      const silent = options?.silent ?? false;
      const retryErrors = options?.retryErrors ?? !silent;

      if (!tenantId) return { synced: 0, failed: 0 };
      if (syncingRef.current) return { synced: 0, failed: 0 };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setIsOnline(false);
        if (!silent) {
          toast.warning("Seguís sin conexión a internet. Se sincronizará apenas vuelva la red.");
        }
        return { synced: 0, failed: 0 };
      }

      const queue = await listOfflineSales(tenantId);
      if (queue.length === 0) {
        setPendingSales([]);
        return { synced: 0, failed: 0 };
      }

      const procesables = retryErrors
        ? queue
        : queue.filter((s) => s.status !== "error");

      if (procesables.length === 0) {
        setPendingSales(queue);
        return { synced: 0, failed: 0 };
      }

      syncingRef.current = true;
      setIsSyncing(true);

      let synced = 0;
      let failed = 0;
      let ultimoError: string | null = null;

      try {
        for (const sale of procesables) {
          await updateOfflineSale(sale.idempotency_key, { status: "syncing" });
          await reloadQueue();

          const res = await enviarVentaAlServidor(
            {
              idempotency_key: sale.idempotency_key,
              items: sale.items.map((it) =>
                it.es_combo || it.combo_id
                  ? { combo_id: it.combo_id ?? it.producto_id, cantidad: it.cantidad }
                  : { producto_id: it.producto_id, cantidad: it.cantidad },
              ),
              metodo_pago: sale.metodo_pago,
              monto_recibido: sale.monto_recibido,
              cliente_id: sale.cliente_id,
              offline_created_at: sale.created_at,
              is_offline_sync: true,
            },
            { timeoutMs: 15000 },
          );

          if (res.status === "ok") {
            await removeOfflineSale(sale.idempotency_key, tenantId);
            synced += 1;
            continue;
          }

          if (res.status === "network_error") {
            failed += 1;
            ultimoError = res.error;
            await updateOfflineSale(sale.idempotency_key, {
              status: "pending",
              attempts: sale.attempts + 1,
              last_error: res.error,
              last_attempt_at: new Date().toISOString(),
            });
            // Preservar orden FIFO y no saturar cuando se perdió la conexión.
            break;
          }

          // Rechazo definitivo o de estado de turno/sesión
          failed += 1;
          ultimoError = res.error;
          await updateOfflineSale(sale.idempotency_key, {
            status: "error",
            attempts: sale.attempts + 1,
            last_error: res.error,
            last_attempt_at: new Date().toISOString(),
          });

          if (res.httpStatus === 401 || (res.code && STOP_ON_CODES.has(res.code))) {
            break;
          }
        }
      } finally {
        await reloadQueue();
        syncingRef.current = false;
        setIsSyncing(false);
      }

      if (synced > 0) {
        setLastSyncAt(new Date().toISOString());
        toast.success(
          synced === 1
            ? "1 venta pendiente sincronizada correctamente"
            : `${synced} ventas pendientes sincronizadas correctamente`,
        );
        router.refresh();
      }

      if (failed > 0 && !silent && ultimoError) {
        toast.error(`No se pudieron sincronizar todas las ventas: ${ultimoError}`);
      }

      return { synced, failed };
    },
    [reloadQueue, router, tenantId],
  );

  const syncNowRef = useRef(syncNow);
  useEffect(() => {
    syncNowRef.current = syncNow;
  }, [syncNow]);

  // Carga inicial, listeners online/offline y BroadcastChannel entre pestañas
  useEffect(() => {
    let active = true;

    void (async () => {
      if (!active) return;
      const onlineNow = typeof navigator !== "undefined" ? navigator.onLine : true;
      setIsOnline(onlineNow);
      const list = await reloadQueue();
      if (active && onlineNow && list.some((s) => s.status !== "error")) {
        await syncNowRef.current({ silent: true, retryErrors: false });
      }
    })();

    const onOnline = () => {
      setIsOnline(true);
      void syncNowRef.current({ silent: true, retryErrors: false });
    };

    const onOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    const unsubBroadcast = subscribeOfflineSyncBroadcast(() => {
      void reloadQueue();
    });

    return () => {
      active = false;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      unsubBroadcast();
    };
  }, [reloadQueue]);

  // Reintento periódico en segundo plano cada 30s mientras existan pendientes en estado pending
  useEffect(() => {
    const hasPending = pendingSales.some((s) => s.status === "pending");
    if (!isOnline || isSyncing || !hasPending) return;

    const timer = setInterval(() => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setIsOnline(false);
        return;
      }
      void syncNowRef.current({ silent: true, retryErrors: false });
    }, 30_000);

    return () => clearInterval(timer);
  }, [isOnline, isSyncing, pendingSales]);

  const pendingQtyByProduct = useMemo(() => {
    const acc: Record<string, number> = {};
    for (const sale of pendingSales) {
      for (const it of sale.items) {
        if ((it.es_combo || it.combo_id) && it.combo_items?.length) {
          for (const comp of it.combo_items) {
            const cantComp = Math.round(comp.cantidad * it.cantidad * 1000) / 1000;
            acc[comp.producto_id] =
              Math.round(((acc[comp.producto_id] ?? 0) + cantComp) * 1000) / 1000;
          }
        } else {
          acc[it.producto_id] =
            Math.round(((acc[it.producto_id] ?? 0) + it.cantidad) * 1000) / 1000;
        }
      }
    }
    return acc;
  }, [pendingSales]);

  const { pendingTotalMonto, pendingTotalEfectivo } = useMemo(() => {
    let total = 0;
    let efectivo = 0;
    for (const sale of pendingSales) {
      total += Number(sale.total_estimado) || 0;
      if (sale.metodo_pago === "efectivo") {
        efectivo += Number(sale.total_estimado) || 0;
      }
    }
    return {
      pendingTotalMonto: Math.round(total * 100) / 100,
      pendingTotalEfectivo: Math.round(efectivo * 100) / 100,
    };
  }, [pendingSales]);

  const value = useMemo<OfflineSyncContextValue>(
    () => ({
      tenantId,
      usuarioId,
      isOnline,
      isSyncing,
      pendingSales,
      pendingCount: pendingSales.length,
      lastSyncAt,
      pendingQtyByProduct,
      pendingTotalMonto,
      pendingTotalEfectivo,
      enqueueSale,
      syncNow,
      discardPendingSale,
      reloadQueue,
    }),
    [
      tenantId,
      usuarioId,
      isOnline,
      isSyncing,
      pendingSales,
      lastSyncAt,
      pendingQtyByProduct,
      pendingTotalMonto,
      pendingTotalEfectivo,
      enqueueSale,
      syncNow,
      discardPendingSale,
      reloadQueue,
    ],
  );

  return <OfflineSyncContext.Provider value={value}>{children}</OfflineSyncContext.Provider>;
}
