"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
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

type FiltroPago = "todos" | MetodoPago;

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
  ventas,
  rango,
}: {
  ventas: VentaHistorialRow[];
  rango: RangoVentasId;
  afipHabilitado?: boolean;
  migrado?: boolean;
  error?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [filtroPago, setFiltroPago] = useState<FiltroPago>("todos");
  const [q, setQ] = useState("");
  const [procesandoId, setProcesandoId] = useState<string | null>(null);
  const [abriendoTicketId, setAbriendoTicketId] = useState<string | null>(null);
  const [ticketModal, setTicketModal] = useState<TicketFiscalData | null>(null);

  const filtradas = useMemo(() => {
    const term = q.trim().toLowerCase();
    return ventas.filter((v) => {
      if (filtroPago !== "todos" && v.metodo_pago !== filtroPago) return false;
      if (!term) return true;

      const comp =
        v.punto_venta && v.numero_comprobante
          ? formatearComprobante(v.punto_venta, v.numero_comprobante)
          : "";
      const refCorto = v.id.replace(/-/g, "").slice(0, 8).toLowerCase();
      return (
        v.items_resumen.toLowerCase().includes(term) ||
        v.usuario.toLowerCase().includes(term) ||
        (v.cliente ?? "").toLowerCase().includes(term) ||
        (v.cae ?? "").toLowerCase().includes(term) ||
        comp.includes(term) ||
        refCorto.includes(term)
      );
    });
  }, [ventas, filtroPago, q]);

  const kpis = useMemo(() => {
    let totalCobrado = 0;
    let completadas = 0;
    for (const v of ventas) {
      if (v.estado === "completada") {
        totalCobrado += Number(v.total);
        completadas += 1;
      }
    }
    return { totalCobrado, completadas };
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

  const reintentarFactura = async (ventaId: string) => {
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
            Historial de Ventas y Ticket X
          </p>
          <p className="text-sm text-slate-300">
            Consultá tus ventas e imprimí comprobantes internos (Ticket X) en formato térmico 80mm
            o PDF A4.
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

      {/* Aviso de próxima habilitación de AFIP/ARCA */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
        <div className="flex items-start gap-2.5">
          <Sparkles className="mt-0.5 size-4 shrink-0 text-amber-400" />
          <div>
            <p className="font-bold text-white">
              Facturación electrónica AFIP / ARCA: se habilitará próximamente.
            </p>
            <p className="mt-0.5 text-amber-100/80">
              Mientras tanto, cada venta genera un Ticket X (comprobante interno) listo para
              imprimir.
            </p>
          </div>
        </div>
        <Link
          href="/configuracion?tab=facturacion"
          className="rounded-lg border border-amber-400/40 bg-amber-400/15 px-3 py-1.5 text-[11px] font-bold text-amber-200 transition hover:bg-amber-400/25"
        >
          Más información
        </Link>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Ventas del período
          </p>
          <p className="mt-1 text-2xl font-extrabold text-emerald-400">
            {formatARS(kpis.totalCobrado)}
          </p>
          <p className="text-[11px] text-slate-500">{kpis.completadas} operaciones completadas</p>
        </div>

        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Comprobantes Ticket X
          </p>
          <p className="mt-1 text-2xl font-extrabold text-sky-300">{kpis.completadas}</p>
          <p className="text-[11px] text-slate-500">Listos para imprimir en 80mm / PDF</p>
        </div>

        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Facturación AFIP / ARCA
          </p>
          <p className="mt-1 text-2xl font-extrabold text-amber-300">Próximamente</p>
          <p className="text-[11px] text-slate-500">Se habilitará en una próxima actualización</p>
        </div>
      </div>

      {/* Filtros por medio de pago y búsqueda */}
      <div className="panel flex flex-wrap items-center gap-2 p-3">
        <div className="flex flex-wrap gap-1">
          {([
            { id: "todos", label: "Todas" },
            { id: "efectivo", label: "Efectivo" },
            { id: "mercadopago", label: "Mercado Pago" },
            { id: "tarjeta", label: "Tarjeta" },
            { id: "cuenta_corriente", label: "Cta. Corriente" },
          ] as const).map((f) => (
            <button
              key={f.id}
              onClick={() => setFiltroPago(f.id)}
              className={cn(
                "rounded-lg px-2.5 py-1.5 text-xs font-medium transition",
                filtroPago === f.id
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
            placeholder="Buscar producto, operador, cliente o ref..."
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

                    {/* Estado del comprobante */}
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
                        onClick={() => void reintentarFactura(v.id)}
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
