"use client";

import { useEffect, useState } from "react";
import { CloudUpload, RefreshCw, ShoppingCart, Wifi, WifiOff } from "lucide-react";

const DB_NAME = "mikioskostock_offline_v1";
const STORE_QUEUE = "offline_sales_queue";
const LS_QUEUE_KEY = "mikioskostock_offline_sales_queue";

async function contarVentasPendientes(): Promise<number> {
  if (typeof window === "undefined") return 0;
  try {
    if ("indexedDB" in window) {
      const count = await new Promise<number>((resolve, reject) => {
        const req = window.indexedDB.open(DB_NAME);
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_QUEUE)) {
            db.close();
            resolve(0);
            return;
          }
          const tx = db.transaction(STORE_QUEUE, "readonly");
          const countReq = tx.objectStore(STORE_QUEUE).count();
          countReq.onsuccess = () => {
            db.close();
            resolve(countReq.result || 0);
          };
          countReq.onerror = () => {
            db.close();
            reject(countReq.error);
          };
        };
      });
      return count;
    }
  } catch {
    // Fallback a localStorage si IndexedDB falla
  }

  try {
    const raw = window.localStorage.getItem(LS_QUEUE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

async function verificarPosCacheado(): Promise<boolean> {
  if (typeof window === "undefined" || !("caches" in window)) return false;
  try {
    const keys = await window.caches.keys();
    for (const k of keys) {
      if (!k.startsWith("mikioskostock-pages-")) continue;
      const cache = await window.caches.open(k);
      const match = await cache.match(`${window.location.origin}/pos`);
      if (match) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export default function OfflinePage() {
  const [isOnline, setIsOnline] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [posCacheado, setPosCacheado] = useState(false);

  useEffect(() => {
    let active = true;

    void (async () => {
      const onlineNow = typeof navigator !== "undefined" ? navigator.onLine : false;
      const [pendientes, tienePos] = await Promise.all([
        contarVentasPendientes(),
        verificarPosCacheado(),
      ]);
      if (!active) return;
      setIsOnline(onlineNow);
      setPendingCount(pendientes);
      setPosCacheado(tienePos);
    })();

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      active = false;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  return (
    <div className="grid min-h-dvh w-full place-items-center bg-[#0b1020] p-4 text-white">
      <div className="panel w-full max-w-md space-y-5 border-white/10 p-6 text-center sm:p-8">
        <div className="mx-auto grid size-16 place-items-center rounded-2xl border border-amber-500/35 bg-amber-500/10">
          {isOnline ? (
            <Wifi className="size-8 text-emerald-400" />
          ) : (
            <WifiOff className="size-8 text-amber-400" />
          )}
        </div>

        <div className="space-y-2">
          <h1 className="text-xl font-bold tracking-tight">
            {isOnline ? "Conexión restablecida" : "Sin conexión a internet"}
          </h1>
          <p className="text-sm leading-relaxed text-slate-400">
            {isOnline
              ? "Ya volvés a tener red. Reintentá para cargar la vista actualizada y sincronizar tus ventas."
              : "Esta pantalla todavía no estaba guardada localmente para abrirse sin internet."}
          </p>
        </div>

        {pendingCount > 0 && (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs font-semibold text-amber-200">
            <CloudUpload className="size-4 shrink-0 text-amber-400" />
            <span>
              {pendingCount === 1
                ? "Tenés 1 venta guardada en cola pendiente de sincronizar."
                : `Tenés ${pendingCount} ventas guardadas en cola pendientes de sincronizar.`}
            </span>
          </div>
        )}

        <div className="flex flex-col gap-2.5 pt-1">
          {posCacheado && (
            <a
              href="/pos"
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:brightness-110 active:scale-[0.99]"
            >
              <ShoppingCart className="size-4" />
              Abrir POS sin conexión
            </a>
          )}

          <button
            type="button"
            onClick={() => window.location.reload()}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/10 active:scale-[0.99]"
          >
            <RefreshCw className="size-4" />
            Reintentar conexión
          </button>

          {!posCacheado && !isOnline && (
            <p className="text-[11px] text-slate-500">
              Para usar el POS sin conexión, abrí primero <b>/pos</b> una vez con internet para
              que quede guardado en este dispositivo.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
