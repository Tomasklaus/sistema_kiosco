"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  Printer,
  ReceiptText,
  RefreshCw,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import { obtenerComprobanteVenta, type RangoVentasId } from "@/actions/afip";
import { TicketFiscalModal } from "@/components/facturacion/ticket-fiscal-modal";
import { formatearComprobante, infoComprobante } from "@/lib/afip/fiscal";
import { cn, formatARS } from "@/lib/utils";
import type { MetodoPago, TicketFiscalData, VentaHistorialRow } from "@/types";

const RANGOS: { id: RangoVentasId; label: string }[] = [
  { id: "hoy", label: "Hoy" },
  { id: "ayer", label: "Ayer" },
  { id: "7d", label: "Últimos 7 días" },
  { id: "mes", label: "Este Mes" },
];

type FiltroAfip = "todos" | "authorized" | "problemas" | "none";

const METODO_LABEL: Record<MetodoPago, string> = {
  efectivo: "Efectivo",
  mercadopago: "Mercado Pago",
  tarjeta: "Tarjeta",
  cuenta_corriente: "Cta. Corriente",
};

function formatFechaHoraAR(iso: string): string {
  return new Date(iso).toLocaleString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function HistorialVentasPanel({
  ventas: ventasIniciales,
  rango,
  afipHabilitado,
  migrado,
  error,
}: {
  ventas: VentaHistorialRow[];
  rango: RangoVentasId;
  afipHabilitado: boolean;
  migrado: boolean;
  error?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [filtroAfip, setFiltroAfip] = useState<FiltroAfip>("todos");
  const [q, setQ] = useState("");
  const [procesandoId, setProcesandoId] = useState<string | null>(null);
  const [abriendoTicketId, setAbriendoTicketId] = useState<string | null>(null);
  const [ticketModal, setTicketModal] = useState<TicketFiscalData | null>(null);

  const ventas = ventasIniciales;

  const filtradas = useMemo(() => {
    const term = q.trim().toLowerCase();
    return ventas.filter((v) => {
      if (filtroAfip === "authorized" && v.afip_status !== "authorized") return false;
      if (
        filtroAfip === "problemas" &&
        v.afip_status !== "error" &&
        v.afip_status !== "pending"
      ) {
        return false;
      }
      if (filtroAfip === "none" && v.afip_status !== "none") return false;
      if (!term) return true;

      const comp =
        v.punto_venta && v.numero_comprobante
          ? formatearComprobante(v.punto_venta, v.numero_comprobante)
          : "";
      return (
        v.items_resumen.toLowerCase().includes(term) ||
        v.usuario.toLowerCase().includes(term) ||
        (v.cliente ?? "").toLowerCase().includes(term) ||
        (v.cae ?? "").toLowerCase().includes(term) ||
        comp.includes(term)
      );
    });
  }, [ventas, filtroAfip, q]);

  const kpis = useMemo(() => {
    let totalCobrado = 0;
    let autorizadas = 0;
    let conProblemas = 0;
    for (const v of ventas) {
      if (v.estado === "completada") totalCobrado += Number(v.total);
      if (v.afip_status === "authorized") autorizadas += 1;
      if (v.afip_status === "error" || v.afip_status === "pending") conProblemas += 1;
    }
    return { totalCobrado, autorizadas, conProblemas };
  }, [ventas]);

  const verTicket = async (ventaId: string) => {
    setAbriendoTicketId(ventaId);
    try {
      const ticket = await obtenerComprobanteVenta(ventaId);
      if (!ticket) {
        toast.error("No se pudo cargar el detalle del comprobante");
        return;
      }
      setTicketModal(ticket);
    } finally {
      setAbriendoTicketId(null);
    }
  };

  const emitirOReintentar = async (ventaId: string) => {
    setProcesandoId(ventaId);
    try {
      const res = await fetch("/api/afip/emitir", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ venta_id: ventaId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast.error(json.error ?? "AFIP no autorizó el comprobante");
        router.refresh();
        return;
      }
      toast.success(`Factura autorizada · CAE ${json.cae}`);
      const ticket = await obtenerComprobanteVenta(ventaId);
      if (ticket) setTicketModal(ticket);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error de red al conectar con AFIP");
    } finally {
      setProcesandoId(null);
    }
  };

  return (
    <div
      className={cn(
        "scroll-thin flex h-full flex-col gap-4 overflow-y-auto pr-1 transition",
        pending && "opacity-70",
      )}
    >
      {/* Cabecera y rangos */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wider text-slate-500">
            Comprobantes y Facturación Electrónica (AFIP / ARCA)
          </p>
          <p className="text-sm text-slate-300">
            Consultá el estado del CAE, reintentá facturas con error e imprimí tickets 80mm / PDF.
          </p>
        </div>

        <div className="flex gap-1 rounded-xl bg-white/5 p-1">
          {RANGOS.map((r) => (
            <button
              key={r.id}
              onClick={() => start(() => router.push(`/ventas?r=${r.id}`))}
              className={cn(
                "rounded-lg px-3 py-1.5 text-xs sm:text-sm transition",
                rango === r.id
                  ? "bg-emerald-500 font-semibold text-slate-950"
                  : "text-slate-400 hover:text-white",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {!migrado && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
          <div>
            <p className="font-bold text-white">Migración fiscal pendiente en Supabase</p>
            <p className="mt-0.5 opacity-90">
              {error ??
                "Ejecutá supabase/migrations/0014_facturacion_afip.sql para habilitar las columnas de CAE y QR."}
            </p>
          </div>
        </div>
      )}

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Ventas del período
          </p>
          <p className="mt-1 text-2xl font-extrabold text-emerald-400">
            {formatARS(kpis.totalCobrado)}
          </p>
          <p className="text-[11px] text-slate-500">{ventas.length} operaciones</p>
        </div>

        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Facturas Autorizadas (CAE)
          </p>
          <p className="mt-1 text-2xl font-extrabold text-sky-300">{kpis.autorizadas}</p>
          <p className="text-[11px] text-slate-500">Con código QR oficial ARCA</p>
        </div>

        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Pendientes / Error AFIP
          </p>
          <p
            className={cn(
              "mt-1 text-2xl font-extrabold",
              kpis.conProblemas > 0 ? "text-amber-400" : "text-slate-300",
            )}
          >
            {kpis.conProblemas}
          </p>
          <p className="text-[11px] text-slate-500">
            {kpis.conProblemas > 0 ? "Listas para reintentar sin perder la venta" : "Todo al día"}
          </p>
        </div>
      </div>

      {/* Filtros */}
      <div className="panel flex flex-wrap items-center gap-2 p-3">
        <div className="flex flex-wrap gap-1">
          {([
            { id: "todos", label: "Todas" },
            { id: "authorized", label: "Autorizadas" },
            { id: "problemas", label: "Error / Pendiente" },
            { id: "none", label: "Sin factura" },
          ] as const).map((f) => (
            <button
              key={f.id}
              onClick={() => setFiltroAfip(f.id)}
              className={cn(
                "rounded-lg px-2.5 py-1.5 text-xs font-medium transition",
                filtroAfip === f.id
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30"
                  : "bg-white/5 text-slate-400 hover:text-white",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative ml-auto w-full sm:w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar producto, CAE, N° factura..."
            className="w-full rounded-xl border border-white/10 bg-black/40 py-1.5 pl-8 pr-3 text-xs text-white outline-none focus:border-emerald-400"
          />
        </div>
      </div>

      {/* Listado */}
      <div className="panel overflow-hidden">
        {!filtradas.length ? (
          <div className="py-12 text-center text-sm text-slate-500">
            No se encontraron ventas para los filtros seleccionados.
          </div>
        ) : (
          <div className="divide-y divide-white/5">
            {filtradas.map((v) => {
              const comp = infoComprobante(v.tipo_comprobante);
              const nroFmt =
                v.punto_venta && v.numero_comprobante
                  ? formatearComprobante(v.punto_venta, v.numero_comprobante)
                  : null;
              const cargandoAfip = procesandoId === v.id;
              const cargandoTicket = abriendoTicketId === v.id;
              const puedeReintentar =
                v.estado === "completada" &&
                (v.afip_status === "error" || v.afip_status === "pending");
              const puedeFacturarAhora =
                v.estado === "completada" && v.afip_status === "none" && afipHabilitado;

              return (
                <div
                  key={v.id}
                  className="flex flex-col gap-3 p-4 hover:bg-white/[0.02] lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        suppressHydrationWarning
                        className="font-mono text-xs text-slate-400"
                      >
                        {formatFechaHoraAR(v.created_at)}
                      </span>
                      <span className="rounded bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                        {METODO_LABEL[v.metodo_pago] ?? v.metodo_pago}
                      </span>
                      <span className="text-xs text-slate-400">· {v.usuario}</span>
                      {v.cliente && (
                        <span className="text-xs text-sky-300">· {v.cliente}</span>
                      )}
                      {v.estado === "anulada" && (
                        <span className="rounded bg-red-500/20 px-2 py-0.5 text-[10px] font-bold text-red-300">
                          ANULADA
                        </span>
                      )}
                    </div>

                    <p className="truncate text-sm font-medium text-white">{v.items_resumen}</p>

                    {/* Estado AFIP */}
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {v.afip_status === "authorized" && (
                        <>
                          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                            <CheckCircle2 className="size-3" />
                            {comp.nombre} {nroFmt}
                          </span>
                          <span className="font-mono text-[11px] text-slate-300">
                            CAE: <b>{v.cae}</b>
                          </span>
                        </>
                      )}

                      {v.afip_status === "error" && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full border border-red-500/30 bg-red-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-red-300"
                          title={v.afip_error ?? undefined}
                        >
                          <AlertTriangle className="size-3" />
                          Error AFIP{v.afip_error ? `: ${v.afip_error.slice(0, 75)}` : ""}
                        </span>
                      )}

                      {v.afip_status === "pending" && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                          <Clock className="size-3" />
                          Emisión pendiente en AFIP
                        </span>
                      )}

                      {v.afip_status === "none" && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] text-slate-300">
                          <FileText className="size-3" />
                          Ticket X (Comprobante interno)
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Monto y acciones */}
                  <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
                    <span className="mr-2 text-lg font-extrabold text-emerald-400">
                      {formatARS(v.total)}
                    </span>

                    {puedeReintentar && (
                      <button
                        type="button"
                        onClick={() => void emitirOReintentar(v.id)}
                        disabled={cargandoAfip}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-50"
                      >
                        {cargandoAfip ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="size-3.5" />
                        )}
                        {cargandoAfip ? "Reintentando..." : "Reintentar Factura"}
                      </button>
                    )}

                    {puedeFacturarAhora && (
                      <button
                        type="button"
                        onClick={() => void emitirOReintentar(v.id)}
                        disabled={cargandoAfip}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 disabled:opacity-50"
                      >
                        {cargandoAfip ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <ReceiptText className="size-3.5" />
                        )}
                        {cargandoAfip ? "Emitiendo..." : "Emitir Factura"}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void verTicket(v.id)}
                      disabled={cargandoTicket}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/10 disabled:opacity-50"
                    >
                      {cargandoTicket ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Printer className="size-3.5" />
                      )}
                      {v.afip_status === "authorized" ? "Ver Factura" : "Ticket X"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {ticketModal && (
        <TicketFiscalModal
          ticket={ticketModal}
          onClose={() => setTicketModal(null)}
          onRetrySuccess={(updated) => {
            setTicketModal(updated);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
