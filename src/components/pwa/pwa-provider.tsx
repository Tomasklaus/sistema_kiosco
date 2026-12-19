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
import { usePathname } from "next/navigation";
import { toast } from "sonner";

export interface PwaContextValue {
  swReady: boolean;
  updateAvailable: boolean;
  applyingUpdate: boolean;
  applyUpdate: () => void;
  clearOfflinePagesCache: () => void;
}

const noop = () => {};

const PwaContext = createContext<PwaContextValue>({
  swReady: false,
  updateAvailable: false,
  applyingUpdate: false,
  applyUpdate: noop,
  clearOfflinePagesCache: noop,
});

export function usePwa() {
  return useContext(PwaContext);
}

const DASHBOARD_ROUTES = [
  "/pos",
  "/caja",
  "/inventario",
  "/clientes",
  "/ventas",
  "/reportes",
  "/equipo",
  "/configuracion",
];

const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

function isDashboardRoute(pathname: string): boolean {
  return DASHBOARD_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));
}

function recolectarAssetsEstaticos(): string[] {
  if (typeof window === "undefined") return [];
  const origin = window.location.origin;
  const set = new Set<string>();

  const agregar = (raw: string | null | undefined) => {
    if (!raw) return;
    try {
      const u = new URL(raw, origin);
      if (u.origin === origin && u.pathname.startsWith("/_next/static/")) {
        set.add(u.toString());
      }
    } catch {
      // Ignorar URLs inválidas
    }
  };

  document.querySelectorAll("script[src]").forEach((el) => {
    agregar(el.getAttribute("src"));
  });
  document.querySelectorAll('link[rel="stylesheet"][href], link[rel="preload"][href]').forEach((el) => {
    agregar(el.getAttribute("href"));
  });

  if (typeof performance !== "undefined" && typeof performance.getEntriesByType === "function") {
    for (const entry of performance.getEntriesByType("resource")) {
      agregar(entry.name);
    }
  }

  return Array.from(set);
}

export function PwaProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [swReady, setSwReady] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [applyingUpdate, setApplyingUpdate] = useState(false);

  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);
  const reloadingRef = useRef(false);
  const toastShownForRef = useRef<ServiceWorker | null>(null);

  const applyUpdate = useCallback(() => {
    const waiting = waitingWorkerRef.current ?? registrationRef.current?.waiting ?? null;
    if (!waiting) {
      window.location.reload();
      return;
    }
    setApplyingUpdate(true);
    waiting.postMessage({ type: "SKIP_WAITING" });
  }, []);

  const clearOfflinePagesCache = useCallback(() => {
    if (typeof window === "undefined") return;
    const worker = navigator.serviceWorker?.controller ?? registrationRef.current?.active ?? null;
    if (worker) {
      worker.postMessage({ type: "CLEAR_PAGES_CACHE" });
    }
    if ("caches" in window) {
      void window.caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((k) => k.startsWith("mikioskostock-pages-"))
              .map((k) => window.caches.delete(k)),
          ),
        )
        .catch(() => {});
    }
  }, []);

  const notificarActualizacion = useCallback(
    (worker: ServiceWorker) => {
      waitingWorkerRef.current = worker;
      setUpdateAvailable(true);
      if (toastShownForRef.current === worker) return;
      toastShownForRef.current = worker;
      toast.info("Nueva versión disponible", {
        description: "Tus ventas pendientes en cola se conservan al actualizar.",
        duration: Infinity,
        action: {
          label: "Actualizar",
          onClick: () => applyUpdate(),
        },
      });
    },
    [applyUpdate],
  );

  const warmCurrentRoute = useCallback((targetPath: string) => {
    if (typeof window === "undefined" || !navigator.onLine) return;
    if (!isDashboardRoute(targetPath)) return;
    const worker = navigator.serviceWorker?.controller ?? registrationRef.current?.active ?? null;
    if (!worker) return;
    const cleanUrl = `${window.location.origin}${targetPath}`;
    worker.postMessage({
      type: "WARM_CURRENT_ROUTE",
      url: cleanUrl,
      assets: recolectarAssetsEstaticos(),
    });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;

    let active = true;

    const onControllerChange = () => {
      if (reloadingRef.current) return;
      reloadingRef.current = true;
      window.location.reload();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        void registrationRef.current?.update().catch(() => {});
      }
    };

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    document.addEventListener("visibilitychange", onVisibilityChange);

    void (async () => {
      try {
        const reg = await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
          updateViaCache: "none",
        });
        if (!active) return;
        registrationRef.current = reg;

        if (reg.waiting && navigator.serviceWorker.controller) {
          notificarActualizacion(reg.waiting);
        }

        reg.addEventListener("updatefound", () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener("statechange", () => {
            if (
              newWorker.state === "installed" &&
              navigator.serviceWorker.controller &&
              active
            ) {
              notificarActualizacion(newWorker);
            }
          });
        });

        await navigator.serviceWorker.ready;
        if (!active) return;
        setSwReady(true);
        warmCurrentRoute(window.location.pathname);
      } catch {
        // El navegador puede bloquear SW en contextos inseguros (HTTP no localhost).
      }
    })();

    const interval = window.setInterval(() => {
      if (navigator.onLine) {
        void registrationRef.current?.update().catch(() => {});
      }
    }, UPDATE_CHECK_INTERVAL_MS);

    return () => {
      active = false;
      window.clearInterval(interval);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [notificarActualizacion, warmCurrentRoute]);

  useEffect(() => {
    if (!swReady) return;
    const timer = window.setTimeout(() => {
      warmCurrentRoute(pathname);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [pathname, swReady, warmCurrentRoute]);

  const value = useMemo<PwaContextValue>(
    () => ({
      swReady,
      updateAvailable,
      applyingUpdate,
      applyUpdate,
      clearOfflinePagesCache,
    }),
    [swReady, updateAvailable, applyingUpdate, applyUpdate, clearOfflinePagesCache],
  );

  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>;
}
