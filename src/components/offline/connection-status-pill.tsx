"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CloudUpload,
  Download,
  RefreshCw,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useOfflineSync } from "@/components/offline/offline-sync-provider";
import { usePwa } from "@/components/pwa/pwa-provider";
import { cn, formatARS } from "@/lib/utils";
import type { MetodoPago } from "@/types";

const METODO_CORTO: Record<MetodoPago, string> = {
  efectivo: "Efectivo",
  mercadopago: "MP / Transf.",
  tarjeta: "Tarjeta",
  cuenta_corriente: "A cuenta",
};

function formatHoraAR(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("es-AR", {
      timeZone: "America/Argentina/Buenos_Aires",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function ConnectionStatusPill() {
  const {
    isOnline,
    isSyncing,
    pendingSales,
    pendingCount,
    pendingTotalMonto,
    lastSyncAt,
    syncNow,
    discardPendingSale,
  } = useOfflineSync();
  const { updateAvailable, applyingUpdate, applyUpdate } = usePwa();

  const [open, setOpen] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setConfirmDiscard(null);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const hasErrors = pendingSales.some((s) => s.status === "error");

  let pillClasses =
    "border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20";
  let dotClasses = "bg-emerald-400";
  let labelCorto = "En línea";
  let Icon = Wifi;

  if (isSyncing) {
    pillClasses = "border-sky-500/40 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25";
    dotClasses = "bg-sky-400";
    labelCorto = "Sincronizando...";
    Icon = RefreshCw;
  } else if (!isOnline) {
    pillClasses = "border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25";
    dotClasses = "bg-red-400";
    labelCorto =
      pendingCount > 0 ? `Sin conexión (${pendingCount})` : "Sin conexión";
    Icon = WifiOff;
  } else if (pendingCount > 0) {
    pillClasses = hasErrors
      ? "border-red-500/45 bg-red-500/15 text-red-200 hover:bg-red-500/25"
      : "border-amber-500/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25";
    dotClasses = hasErrors ? "bg-red-400" : "bg-amber-400";
    labelCorto =
      pendingCount === 1
        ? "1 venta pendiente"
        : `${pendingCount} ventas pendientes`;
    Icon = CloudUpload;
  }

  return (
    <div ref={containerRef} className="relative flex items-center gap-1.5 sm:gap-2">
      {updateAvailable && (
        <button
          type="button"
          disabled={applyingUpdate}
          onClick={() => applyUpdate()}
          title="Hay una nueva versión de Mi Kiosko Stock lista para aplicar"
          className="inline-flex min-h-[36px] sm:min-h-[38px] items-center gap-1.5 rounded-full border border-sky-400/45 bg-sky-500/20 px-2.5 sm:px-3 py-1 text-[11px] font-bold text-sky-200 transition hover:bg-sky-500/30 disabled:opacity-60"
        >
          <Download className={cn("size-3.5 shrink-0", applyingUpdate && "animate-pulse")} />
          <span className="hidden md:inline whitespace-nowrap">
            {applyingUpdate ? "Actualizando..." : "Nueva versión · Actualizar"}
          </span>
          <span className="md:hidden whitespace-nowrap">
            {applyingUpdate ? "..." : "Actualizar"}
          </span>
        </button>
      )}

      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setConfirmDiscard(null);
        }}
        title={
          isOnline
            ? pendingCount > 0
              ? `${pendingCount} venta(s) pendiente(s) de sincronizar`
              : "Conectado a Supabase"
            : "Sin conexión a internet"
        }
        className={cn(
          "inline-flex min-h-[36px] sm:min-h-[38px] items-center gap-1.5 rounded-full border px-2.5 sm:px-3 py-1 text-[11px] font-semibold transition",
          pillClasses,
        )}
      >
        <span className={cn("size-2 rounded-full shrink-0", dotClasses)} />
        <Icon className={cn("size-3.5 shrink-0", isSyncing && "animate-spin")} />
        <span className="hidden sm:inline whitespace-nowrap">{labelCorto}</span>
        {pendingCount > 0 && (
          <span className="sm:hidden rounded-full bg-black/30 px-1.5 py-0.2 text-[10px] font-bold">
            {pendingCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-1.5rem)] rounded-2xl border border-white/10 bg-[#161f36] p-4 shadow-2xl z-50 text-left space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-white flex items-center gap-1.5">
                {isOnline ? (
                  <>
                    <span className="size-2 rounded-full bg-emerald-400" />
                    Conexión activa
                  </>
                ) : (
                  <>
                    <span className="size-2 rounded-full bg-red-400" />
                    Sin conexión a internet
                  </>
                )}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                {pendingCount === 0
                  ? "Todas las ventas están sincronizadas."
                  : `${pendingCount} ${pendingCount === 1 ? "venta pendiente" : "ventas pendientes"} · ${formatARS(pendingTotalMonto)}`}
              </p>
              {lastSyncAt && (
                <p className="mt-0.5 text-[10px] text-slate-500">
                  Última sincronización: {formatHoraAR(lastSyncAt)}
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={!isOnline || isSyncing || pendingCount === 0}
              onClick={() => void syncNow({ silent: false, retryErrors: true })}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-300 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <RefreshCw className={cn("size-3", isSyncing && "animate-spin")} />
              Sincronizar ahora
            </button>
          </div>

          {updateAvailable && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-500/35 bg-sky-500/10 p-2.5 text-[11px]">
              <div className="text-sky-100">
                <p className="font-bold">Nueva versión disponible</p>
                <p className="text-[10px] text-sky-200/80">
                  Las ventas pendientes en cola se conservan.
                </p>
              </div>
              <button
                type="button"
                disabled={applyingUpdate}
                onClick={() => applyUpdate()}
                className="shrink-0 rounded-lg bg-sky-500 px-2.5 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-sky-400 disabled:opacity-60"
              >
                {applyingUpdate ? "Aplicando..." : "Actualizar ahora"}
              </button>
            </div>
          )}

          {pendingCount > 0 && (
            <div className="scroll-thin max-h-60 space-y-2 overflow-y-auto pr-0.5 border-t border-white/10 pt-2.5">
              {pendingSales.map((sale) => (
                <div
                  key={sale.idempotency_key}
                  className={cn(
                    "rounded-xl border p-2.5 text-[11px] space-y-1",
                    sale.status === "error"
                      ? "border-red-500/35 bg-red-500/10"
                      : "border-white/10 bg-black/25",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] text-slate-400">
                      {formatHoraAR(sale.created_at)} · {METODO_CORTO[sale.metodo_pago]}
                    </span>
                    <span className="font-bold text-white">
                      {formatARS(sale.total_estimado)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                    <span>
                      {sale.items.length} {sale.items.length === 1 ? "producto" : "productos"}
                    </span>
                    <span
                      className={cn(
                        "font-semibold",
                        sale.status === "syncing"
                          ? "text-sky-300"
                          : sale.status === "error"
                            ? "text-red-300"
                            : "text-amber-300",
                      )}
                    >
                      {sale.status === "syncing"
                        ? "Sincronizando..."
                        : sale.status === "error"
                          ? "Requiere atención"
                          : "Pendiente"}
                    </span>
                  </div>

                  {sale.last_error && (
                    <div className="flex items-start justify-between gap-2 pt-1 text-[10px] text-red-300">
                      <span className="flex items-start gap-1 leading-snug">
                        <AlertTriangle className="size-3 shrink-0 mt-0.5" />
                        {sale.last_error}
                      </span>
                      {sale.status === "error" && (
                        confirmDiscard === sale.idempotency_key ? (
                          <button
                            type="button"
                            onClick={() => {
                              void discardPendingSale(sale.idempotency_key);
                              setConfirmDiscard(null);
                            }}
                            className="shrink-0 rounded bg-red-500 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-red-400"
                          >
                            Confirmar
                          </button>
                        ) : (
                          <button
                            type="button"
                            title="Descartar venta fallida de la cola local"
                            onClick={() => setConfirmDiscard(sale.idempotency_key)}
                            className="shrink-0 text-slate-400 hover:text-red-300"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
