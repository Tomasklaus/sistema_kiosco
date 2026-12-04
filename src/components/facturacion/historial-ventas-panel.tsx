"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Globe,
  Loader2,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { buscarVentasGlobal, obtenerComprobanteVenta } from "@/actions/afip";
import { TicketFiscalModal } from "@/components/facturacion/ticket-fiscal-modal";
import { CierreMensualBanner } from "@/components/reportes/cierre-mensual-banner";
import { ExportToolbar } from "@/components/reportes/export-toolbar";
import { PeriodoSelector } from "@/components/reportes/periodo-selector";
import { formatearComprobante, infoComprobante } from "@/lib/afip/fiscal";
import {
  claveMesAR,
  formatFechaAR,
  formatFechaHoraAR,
  type InfoCierreMensual,
  type PeriodoResuelto,
} from "@/lib/fechas";
import { cn, formatARS } from "@/lib/utils";
import type {
  MetodoPago,
  ResumenHistorialVentas,
  TicketFiscalData,
  VentaHistorialRow,
} from "@/types";

type FiltroPago = "todos" | MetodoPago;

const METODO_LABEL: Record<MetodoPago, string> = {
  efectivo: "Efectivo",
  mercadopago: "Mercado Pago",
  tarjeta: "Tarjeta",
  cuenta_corriente: "Cta. Corriente",
};

const PAGE_SIZE_CLIENT = 50;

export function HistorialVentasPanel({
  ventas,
  resumen,
  periodo,
  cierreMensual,
  truncado = false,
  ultimaVentaAt = null,
  error,
}: {
  ventas: VentaHistorialRow[];
  resumen: ResumenHistorialVentas;
  periodo: PeriodoResuelto;
  negocioNombre: string;
  cierreMensual: InfoCierreMensual;
  afipHabilitado?: boolean;
  migrado?: boolean;
  truncado?: boolean;
  ultimaVentaAt?: string | null;
  error?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [filtroPago, setFiltroPago] = useState<FiltroPago>("todos");
  const [q, setQ] = useState("");
  const [forzarGlobal, setForzarGlobal] = useState(false);
  const [globalState, setGlobalState] = useState<{
    clave: string;
    cargando: boolean;
    ventas: VentaHistorialRow[];
    error?: string;
  } | null>(null);
  const [pagina, setPagina] = useState(1);
  const [procesandoId, setProcesandoId] = useState<string | null>(null);
  const [abriendoTicketId, setAbriendoTicketId] = useState<string | null>(null);
  const [ticketModal, setTicketModal] = useState<TicketFiscalData | null>(null);

  const navegar = (url: string) => {
    setPagina(1);
    start(() => router.push(url));
  };

  const filtradasLocales = useMemo(() => {
    const term = q.trim().toLowerCase();
    const termRef = term.replace(/^#/, "").replace(/-/g, "");
    return ventas.filter((v) => {
      if (filtroPago !== "todos" && v.metodo_pago !== filtroPago) return false;
      if (!term) return true;

      const comp =
        v.punto_venta && v.numero_comprobante
          ? formatearComprobante(v.punto_venta, v.numero_comprobante)
          : "";
      const idSinGuiones = v.id.replace(/-/g, "").toLowerCase();
      return (
        v.items_resumen.toLowerCase().includes(term) ||
        v.usuario.toLowerCase().includes(term) ||
        (v.cliente ?? "").toLowerCase().includes(term) ||
        (v.cae ?? "").toLowerCase().includes(term) ||
        comp.includes(term) ||
        (termRef.length > 0 && idSinGuiones.includes(termRef))
      );
    });
  }, [ventas, filtroPago, q]);

  const termLimpio = q.trim();
  const claveBusqueda = `${termLimpio}::${filtroPago}`;
  const debeBuscarGlobal =
    termLimpio.length >= 2 &&
    (forzarGlobal || (filtradasLocales.length === 0 && periodo.rango !== "todo"));

  useEffect(() => {
    if (!debeBuscarGlobal) return;
    let cancelado = false;
    const timer = setTimeout(() => {
      if (cancelado) return;
      setGlobalState({ clave: claveBusqueda, cargando: true, ventas: [] });
      void buscarVentasGlobal(termLimpio, filtroPago).then((res) => {
        if (cancelado) return;
        setGlobalState({
          clave: claveBusqueda,
          cargando: false,
          ventas: res.ventas,
          error: res.error,
        });
      });
    }, 250);

    return () => {
      cancelado = true;
      clearTimeout(timer);
    };
  }, [debeBuscarGlobal, claveBusqueda, termLimpio, filtroPago]);

  const buscandoGlobal =
    debeBuscarGlobal &&
    (globalState?.clave !== claveBusqueda || globalState.cargando);
  const usandoGlobal =
    debeBuscarGlobal &&
    globalState?.clave === claveBusqueda &&
    !globalState.cargando;

  const filtradas = usandoGlobal ? (globalState?.ventas ?? []) : filtradasLocales;

  const totalPaginas = Math.max(1, Math.ceil(filtradas.length / PAGE_SIZE_CLIENT));
  const paginaSegura = Math.min(pagina, totalPaginas);
  const inicioIdx = (paginaSegura - 1) * PAGE_SIZE_CLIENT;
  const visibles = filtradas.slice(inicioIdx, inicioIdx + PAGE_SIZE_CLIENT);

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

  const ultimaVentaMes = ultimaVentaAt ? claveMesAR(ultimaVentaAt) : null;

  return (
    <div
      className={cn(
        "scroll-thin flex h-full flex-col gap-4 overflow-y-auto pr-1 transition",
        pending && "opacity-70",
      )}
    >
      {/* Cabecera y exportación */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wider text-slate-500">
            Historial de Ventas y Ticket X
          </p>
          <p className="text-sm text-slate-300">
            Consultá ventas de cualquier día, semana, mes o año, imprimí Ticket X y descargá tu
            reporte en Excel o PDF.
          </p>
        </div>

        <ExportToolbar
          queryString={periodo.queryString}
          origen="ventas"
          metodoFiltro={filtroPago}
          disabled={Boolean(error)}
        />
      </div>

      {/* Selector de rango completo */}
      <PeriodoSelector
        basePath="/ventas"
        periodo={periodo}
        pending={pending}
        onNavigate={navegar}
      />

      {/* Atajo cierre mensual */}
      <CierreMensualBanner
        basePath="/ventas"
        origen="ventas"
        info={cierreMensual}
        periodoActual={periodo}
        onNavigate={navegar}
      />

      {/* Error visible (nunca silencioso) */}
      {error && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-red-500/40 bg-red-500/15 px-4 py-3 text-xs text-red-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-400" />
          <div>
            <p className="font-bold text-white">No se pudo cargar el historial de ventas</p>
            <p className="mt-0.5 text-red-200/90">{error}</p>
          </div>
        </div>
      )}

      {/* Aviso de límite de registros */}
      {truncado && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
          <span>
            Este rango supera las 10.000 operaciones; se muestran las 10.000 más recientes. Usá un
            rango más acotado o descargá el reporte en Excel para consultar hasta 25.000 registros.
          </span>
        </div>
      )}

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

      {/* KPIs del período */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Ventas del período ({periodo.label})
          </p>
          <p className="mt-1 text-2xl font-extrabold text-emerald-400">
            {formatARS(resumen.totalCompletadas)}
          </p>
          <p className="text-[11px] text-slate-400">
            {resumen.cantidadCompletadas} completadas · Ticket prom.{" "}
            <b className="text-slate-200">{formatARS(resumen.ticketPromedio)}</b>
          </p>
          {resumen.cantidadAnuladas > 0 && (
            <p className="mt-0.5 text-[11px] text-red-300">
              {resumen.cantidadAnuladas} anuladas ({formatARS(resumen.totalAnuladas)})
            </p>
          )}
        </div>

        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Desglose por medio de pago
          </p>
          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
            {(
              [
                ["efectivo", "Efectivo", "text-emerald-300"],
                ["mercadopago", "Mercado Pago", "text-sky-300"],
                ["tarjeta", "Tarjeta", "text-cyan-300"],
                ["cuenta_corriente", "Cta. Cte.", "text-violet-300"],
              ] as const
            ).map(([key, lbl, color]) => (
              <div key={key} className="flex items-baseline justify-between gap-1">
                <span className="text-slate-400 truncate">
                  {lbl} ({resumen.porMetodo[key].cantidad})
                </span>
                <b className={cn("shrink-0 tabular-nums", color)}>
                  {formatARS(resumen.porMetodo[key].total)}
                </b>
              </div>
            ))}
          </div>
        </div>

        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Comprobantes Ticket X
          </p>
          <p className="mt-1 text-2xl font-extrabold text-sky-300">
            {resumen.cantidadCompletadas}
          </p>
          <p className="text-[11px] text-slate-400">Listos para imprimir en 80mm / PDF A4</p>
        </div>
      </div>

      {/* Filtros por medio de pago y búsqueda */}
      <div className="panel flex flex-wrap items-center gap-2 p-3">
        <div className="flex flex-wrap gap-1">
          {(
            [
              { id: "todos", label: "Todas" },
              { id: "efectivo", label: "Efectivo" },
              { id: "mercadopago", label: "Mercado Pago" },
              { id: "tarjeta", label: "Tarjeta" },
              { id: "cuenta_corriente", label: "Cta. Corriente" },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setFiltroPago(f.id);
                setPagina(1);
              }}
              className={cn(
                "rounded-lg px-2.5 py-1.5 text-xs font-medium transition",
                filtroPago === f.id
                  ? "border border-emerald-500/30 bg-emerald-500/20 text-emerald-300"
                  : "bg-white/5 text-slate-400 hover:text-white",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <button
            type="button"
            onClick={() => {
              setForzarGlobal((v) => !v);
              setPagina(1);
            }}
            title="Buscar en todo el historial sin importar la fecha seleccionada"
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition",
              forzarGlobal || usandoGlobal
                ? "border-sky-400/40 bg-sky-400/15 text-sky-200"
                : "border-white/10 bg-white/5 text-slate-400 hover:text-white",
            )}
          >
            <Globe className="size-3.5" />
            Todo el historial
          </button>

          <div className="relative flex-1 sm:w-72 sm:flex-initial">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" />
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPagina(1);
              }}
              placeholder="Buscar #ref, producto, cliente, CAE..."
              className="w-full rounded-xl border border-white/10 bg-black/40 py-1.5 pl-8 pr-7 text-xs text-white outline-none focus:border-emerald-400"
            />
            {q && (
              <button
                type="button"
                aria-label="Limpiar búsqueda"
                onClick={() => {
                  setQ("");
                  setPagina(1);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Banner de búsqueda global */}
      {(buscandoGlobal || usandoGlobal) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-400/30 bg-sky-400/10 px-3.5 py-2 text-xs text-sky-200">
          <span className="flex items-center gap-2">
            {buscandoGlobal ? (
              <>
                <Loader2 className="size-3.5 animate-spin text-sky-300" />
                Buscando <b>{termLimpio}</b> en todo el historial...
              </>
            ) : globalState?.error ? (
              <>
                <AlertTriangle className="size-3.5 text-red-400" />
                Error en búsqueda global: {globalState.error}
              </>
            ) : (
              <>
                <Globe className="size-3.5 text-sky-300" />
                Búsqueda global: <b>{filtradas.length}</b> coincidencia(s) encontrada(s) en todo el
                historial (sin límite de fecha).
              </>
            )}
          </span>
          <button
            type="button"
            onClick={() => {
              setQ("");
              setForzarGlobal(false);
              setPagina(1);
            }}
            className="rounded-lg border border-sky-300/30 bg-sky-400/10 px-2.5 py-1 text-[11px] font-semibold text-sky-100 hover:bg-sky-400/20"
          >
            Volver al período
          </button>
        </div>
      )}

      {/* Listado */}
      <div className="panel overflow-hidden">
        {buscandoGlobal ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-400">
            <Loader2 className="size-4 animate-spin text-sky-400" />
            Buscando en todo el historial...
          </div>
        ) : !filtradas.length ? (
          <div className="space-y-3 px-4 py-12 text-center text-sm text-slate-400">
            <p>No se encontraron ventas para el período o filtros seleccionados.</p>
            {!error && ventas.length === 0 && ultimaVentaAt && (
              <div className="mx-auto flex max-w-lg flex-col items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-xs">
                <p className="flex items-center gap-1.5 text-slate-300">
                  <CalendarClock className="size-4 text-emerald-400" />
                  Tu última venta registrada fue el <b>{formatFechaAR(ultimaVentaAt)}</b>.
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {ultimaVentaMes && (
                    <button
                      type="button"
                      onClick={() => navegar(`/ventas?r=mes&mes=${ultimaVentaMes}`)}
                      className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:brightness-110"
                    >
                      Ver ese mes
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => navegar("/ventas?r=todo")}
                    className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/10"
                  >
                    Ver todo el historial
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="divide-y divide-white/5">
              {visibles.map((v) => {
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
                        <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-300">
                          #{v.id.replace(/-/g, "").slice(0, 8).toUpperCase()}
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

                      <p className="truncate text-sm font-medium text-white">
                        {v.items_resumen}
                      </p>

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
                      <span
                        className={cn(
                          "mr-2 text-lg font-extrabold",
                          v.estado === "anulada"
                            ? "text-red-400 line-through"
                            : "text-emerald-400",
                        )}
                      >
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

            {totalPaginas > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-4 py-3 text-xs text-slate-400">
                <span>
                  Mostrando {inicioIdx + 1}–{Math.min(inicioIdx + PAGE_SIZE_CLIENT, filtradas.length)} de{" "}
                  <b className="text-white">{filtradas.length}</b> ventas
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={paginaSegura <= 1}
                    onClick={() => setPagina((p) => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-white transition hover:bg-white/10 disabled:opacity-40"
                  >
                    <ChevronLeft className="size-3.5" /> Anterior
                  </button>
                  <span className="px-2 text-slate-300">
                    Página {paginaSegura} / {totalPaginas}
                  </span>
                  <button
                    type="button"
                    disabled={paginaSegura >= totalPaginas}
                    onClick={() => setPagina((p) => Math.min(totalPaginas, p + 1))}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-white transition hover:bg-white/10 disabled:opacity-40"
                  >
                    Siguiente <ChevronRight className="size-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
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
