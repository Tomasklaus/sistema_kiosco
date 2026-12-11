"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import {
  AlertTriangle, ArrowDownCircle, ArrowUpCircle, Banknote, Boxes, CheckCircle2, ChevronDown,
  ClipboardList, Clock, Loader2, PackageCheck, Printer, RefreshCw, Search, Smartphone, Store,
  UserRound, X,
} from "lucide-react";
import { toast } from "sonner";
import { obtenerComprobanteVenta } from "@/actions/afip";
import { anularVenta, obtenerBitacora } from "@/actions/caja";
import { TicketFiscalModal } from "@/components/facturacion/ticket-fiscal-modal";
import { formatearComprobante, infoComprobante } from "@/lib/afip/fiscal";
import {
  ETIQUETA_MOV, clasesMetodoEgreso, diaAR, esIngresoCaja, esMetodoEfectivo, etiquetaDia, etiquetaMetodoEgreso,
  etiquetaMotivo, fechaHoraAR, soloHoraAR, unidadesEntrada, unidadesSalida,
} from "@/lib/bitacora";
import { cn, formatARS, formatCantidad } from "@/lib/utils";
import type {
  BitacoraData, IngresoStockRow, ItemMovimiento, MovimientoBitacora, RangoBitacora, TicketFiscalData,
} from "@/types";

const RANGOS: { id: RangoBitacora; label: string }[] = [
  { id: "hoy", label: "Hoy" },
  { id: "ayer", label: "Ayer" },
  { id: "7d", label: "7 días" },
  { id: "mes", label: "Este mes" },
  { id: "todo", label: "Todo" },
];

type FiltroTipo = "todos" | "egresos" | "ingresos" | "stock";
type FiltroStock = "todos" | "con" | "sin";

const ETIQUETA_TIPO: Record<FiltroTipo, string> = {
  todos: "Todos",
  egresos: "Egresos",
  ingresos: "Ingresos",
  stock: "Sólo stock",
};

/** Minutos entre un egreso y un ingreso de mercadería para sugerir el vínculo. */
const VENTANA_SUGERENCIA_MIN = 120;
const esStock = (m: MovimientoBitacora) => m.tipo === "nota_stock";
const esEgreso = (m: MovimientoBitacora) => m.tipo.startsWith("egreso");
const esIngreso = (m: MovimientoBitacora) => m.tipo.startsWith("ingreso");


/** Coincidencias de un egreso con los ingresos de mercadería del mismo turno. */
function ingresosCercanos(m: MovimientoBitacora, ingresos: IngresoStockRow[]) {
  const t0 = new Date(m.created_at).getTime();
  return ingresos
    .map((i) => ({ ...i, deltaMin: Math.round((new Date(i.created_at).getTime() - t0) / 60000) }))
    .filter((i) => Math.abs(i.deltaMin) <= VENTANA_SUGERENCIA_MIN)
    .sort((a, b) => Math.abs(a.deltaMin) - Math.abs(b.deltaMin));
}

/** Texto corto de una coincidencia: "+12 u. · 40 min antes · Juan". */
function textoCercano(i: IngresoStockRow & { deltaMin: number }) {
  const u = unidadesEntrada(i.items);
  const cuando = i.deltaMin === 0 ? "mismo minuto" : i.deltaMin > 0 ? `+${i.deltaMin} min` : `${-i.deltaMin} min antes`;
  return `+${formatCantidad(u)} u. · ${cuando} · ${i.usuario}`;
}

export function BitacoraModal({ inicial, onClose }: { inicial: BitacoraData | null; onClose: () => void }) {
  const [data, setData] = useState<BitacoraData | null>(inicial);
  const [rango, setRango] = useState<RangoBitacora>(inicial?.rango ?? "hoy");
  const [tipo, setTipo] = useState<FiltroTipo>("todos");
  const [operador, setOperador] = useState("");
  const [stockFiltro, setStockFiltro] = useState<FiltroStock>("todos");
  const [q, setQ] = useState("");
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set());
  const [anulando, setAnulando] = useState<string | null>(null);
  const [motivoAnulacion, setMotivoAnulacion] = useState("");
  const [pending, start] = useTransition();
  const [cargando, setCargando] = useState(false);
  const [ticketModal, setTicketModal] = useState<TicketFiscalData | null>(null);
  const [abriendoTicketId, setAbriendoTicketId] = useState<string | null>(null);
  const [reintentandoVentaId, setReintentandoVentaId] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !ticketModal) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, ticketModal]);

  const recargar = (nuevoRango: RangoBitacora, nuevoOperador: string) => {
    setCargando(true);
    start(async () => {
      const r = await obtenerBitacora(nuevoRango, nuevoOperador || null);
      if (r) setData(r);
      setCargando(false);
    });
  };

  const cambiarRango = (r: RangoBitacora) => {
    setRango(r);
    recargar(r, operador);
  };

  const toggle = (id: string) =>
    setAbiertos((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const filtrados = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (data?.movimientos ?? []).filter((m) => {
      if (tipo === "egresos" && !esEgreso(m)) return false;
      if (tipo === "ingresos" && !esIngreso(m)) return false;
      if (tipo === "stock" && !esStock(m)) return false;
      if (stockFiltro === "con" && !m.stock_involucrado) return false;
      if (stockFiltro === "sin" && (m.stock_involucrado || !esEgreso(m))) return false;
      if (!term) return true;
      const enItems = (m.items ?? []).some((i) => i.nombre.toLowerCase().includes(term));
      return (
        (m.descripcion ?? "").toLowerCase().includes(term) ||
        (m.detalle ?? "").toLowerCase().includes(term) ||
        m.usuario.toLowerCase().includes(term) ||
        ETIQUETA_MOV[m.tipo].toLowerCase().includes(term) ||
        enItems
      );
    });
  }, [data, tipo, stockFiltro, q]);

  const porDia = useMemo(() => {
    const mapa = new Map<string, MovimientoBitacora[]>();
    for (const m of filtrados) {
      const d = diaAR(m.created_at);
      const lista = mapa.get(d) ?? [];
      lista.push(m);
      mapa.set(d, lista);
    }
    return [...mapa.entries()]
      .map(([dia, lista]) => [dia, lista.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))] as const)
      .sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [filtrados]);

  const totalesFiltrados = useMemo(() => filtrados.reduce(
    (acc, m) => {
      if (esIngreso(m)) {
        acc.ingresos += Number(m.monto);
        // Lo cobrado fuera de la caja (MP / tarjeta) no está entre los billetes.
        if (!esMetodoEfectivo(m.metodo_pago)) acc.ingresosDigitales += Number(m.monto);
      }
      if (esEgreso(m)) {
        acc.egresos += Number(m.monto);
        if (m.stock_involucrado) acc.conStock += Number(m.monto);
        if (!esMetodoEfectivo(m.metodo_pago)) acc.egresosDigitales += Number(m.monto);
      }
      return acc;
    },
    { ingresos: 0, egresos: 0, conStock: 0, ingresosDigitales: 0, egresosDigitales: 0 },
  ), [filtrados]);

  const turnosDelDia = useMemo(() => {
    const mapa = new Map<string, BitacoraData["turnos"][number]>();
    for (const t of data?.turnos ?? []) mapa.set(t.id, t);
    return mapa;
  }, [data]);

  const confirmarAnulacion = () => {
    if (!anulando) return;
    const venta = anulando;
    start(async () => {
      const r = await anularVenta(venta, motivoAnulacion);
      if (!r.ok) {
        setAnulando(null);
        toast.error(r.error ?? "No se pudo anular la venta");
        return;
      }
      toast.success("Venta anulada y stock reintegrado");
      setAnulando(null);
      setMotivoAnulacion("");
      recargar(rango, operador);
    });
  };

  const abrirTicket = async (ventaId: string) => {
    setAbriendoTicketId(ventaId);
    try {
      const t = await obtenerComprobanteVenta(ventaId);
      if (!t) return toast.error("No se pudo cargar el ticket");
      setTicketModal(t);
    } finally {
      setAbriendoTicketId(null);
    }
  };

  const reintentarFactura = async (ventaId: string) => {
    setReintentandoVentaId(ventaId);
    try {
      const res = await fetch("/api/afip/emitir", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ venta_id: ventaId }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast.error(json.error ?? "AFIP rechazó el reintento");
      } else {
        toast.success(`Factura autorizada · CAE ${json.cae}`);
      }
      recargar(rango, operador);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error de red al reintentar");
    } finally {
      setReintentandoVentaId(null);
    }
  };

  const select = "min-h-[44px] rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 text-sm sm:text-xs text-slate-200 outline-none focus:border-emerald-400";
  const chip = "rounded-xl bg-white/5 px-3 py-1.5";
  const chipTitulo = "text-[10px] uppercase tracking-wider text-slate-500";


  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/70 p-0 backdrop-blur-sm sm:p-4" onClick={onClose}>
      <div
        className="mx-auto flex h-dvh sm:h-full w-full max-w-6xl flex-col overflow-hidden rounded-none sm:rounded-2xl border border-white/10 bg-[#0e1426] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center gap-3 border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2 min-w-0">
            <ClipboardList className="size-5 shrink-0 text-emerald-400" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold truncate">Bitácora de movimientos</h2>
              <p className="text-[11px] text-slate-500 truncate">Quién, cuándo, qué se movió y si el egreso vino con mercadería</p>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={() => recargar(rango, operador)}
              disabled={cargando}
              className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg border border-white/10 p-2 text-slate-300 hover:bg-white/10 disabled:opacity-50"
              title="Actualizar"
              aria-label="Actualizar"
            >
              <RefreshCw className={cn("size-4", cargando && "animate-spin")} />
            </button>
            <button onClick={onClose} className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg border border-white/10 p-2 text-slate-300 hover:bg-white/10" title="Cerrar" aria-label="Cerrar">
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-2.5">
          <div className="scroll-thin flex max-w-full gap-1 overflow-x-auto rounded-xl bg-white/5 p-1">
            {RANGOS.map((r) => (
              <button
                key={r.id}
                onClick={() => cambiarRango(r.id)}
                className={cn(
                  "min-h-[38px] shrink-0 rounded-lg px-3 py-1 text-xs transition",
                  rango === r.id ? "bg-emerald-500 font-semibold text-slate-950" : "text-slate-400 hover:text-white",
                )}
              >
                {r.label}
              </button>
            ))}
          </div>

          <select value={tipo} onChange={(e) => setTipo(e.target.value as FiltroTipo)} className={select}>
            {(Object.keys(ETIQUETA_TIPO) as FiltroTipo[]).map((t) => (
              <option key={t} value={t}>{ETIQUETA_TIPO[t]}</option>
            ))}
          </select>

          <select
            value={stockFiltro}
            onChange={(e) => setStockFiltro(e.target.value as FiltroStock)}
            className={select}
            title="Egresos vinculados (o no) con un ingreso de stock"
          >
            <option value="todos">Stock: todos</option>
            <option value="con">Sólo con ingreso de stock</option>
            <option value="sin">Egresos sin ingreso de stock</option>
          </select>

          <select
            value={operador}
            onChange={(e) => { setOperador(e.target.value); recargar(rango, e.target.value); }}
            className={select}
            title="Operador"
          >
            <option value="">Todos los operadores</option>
            {(data?.operadores ?? []).map((o) => (
              <option key={o.id} value={o.id}>{o.nombre}</option>
            ))}
          </select>

          <div className="relative w-full sm:w-auto sm:ml-auto">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-500" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar producto, concepto u operador…"
              className={cn(select, "w-full pl-8 sm:w-72")}
            />
          </div>
        </div>
        {cargando && (
          <div className="flex items-center gap-2 border-b border-emerald-500/20 bg-emerald-500/10 px-4 py-1.5 text-xs font-medium text-emerald-300">
            <Loader2 className="size-3.5 animate-spin" /> Actualizando movimientos...
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 border-b border-white/10 px-4 py-2.5 sm:grid-cols-4">
          <div className={chip}>
            <p className={chipTitulo}>Ingresos en efectivo</p>
            <p className="text-sm font-bold text-emerald-300">
              {formatARS(totalesFiltrados.ingresos - totalesFiltrados.ingresosDigitales)}
            </p>
            <p className="text-[10px] text-sky-300/80" title="Cobros digitales (Transferencia / Mercado Pago / Tarjeta)">
              +{formatARS(totalesFiltrados.ingresosDigitales)} por transf. / MP
            </p>
          </div>
          <div className={chip}>
            <p className={chipTitulo}>Egresos en efectivo</p>
            <p className="text-sm font-bold text-red-300">{formatARS(totalesFiltrados.egresos - totalesFiltrados.egresosDigitales)}</p>
            <p className="text-[10px] text-sky-300/80" title="Transferencia / Mercado Pago: no descuenta la caja física">
              −{formatARS(totalesFiltrados.egresosDigitales)} por transf. / MP
            </p>
          </div>
          <div className={chip}>
            <p className={chipTitulo}>Balance por medio</p>
            <p className="text-sm font-bold text-emerald-200">
              Efvo.: {formatARS((totalesFiltrados.ingresos - totalesFiltrados.ingresosDigitales) - (totalesFiltrados.egresos - totalesFiltrados.egresosDigitales))}
            </p>
            <p className="text-[10px] text-sky-300/80">
              Transf./MP: {formatARS(totalesFiltrados.ingresosDigitales - totalesFiltrados.egresosDigitales)} · Stock: {formatARS(totalesFiltrados.conStock)}
            </p>
          </div>
          <div className={chip}>
            <p className={chipTitulo}>Movimientos</p>
            <p className="text-sm font-bold">{filtrados.length}</p>
          </div>
        </div>

        {data && !data.migrado && (
          <p className="border-b border-red-400/20 bg-red-400/10 px-4 py-2 text-[11px] text-red-200">
            No se pudieron leer los movimientos de la bitácora.
            {data.error ? <> Error de la base: <b>{data.error}</b></> : null}
          </p>
        )}


        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
          {!porDia.length && (
            <p className="py-10 text-center text-sm text-slate-500">
              {cargando
                ? "Cargando…"
                : data
                  ? "No hay movimientos con estos filtros."
                  : "No se pudo cargar la bitácora. Verificá tu sesión (la bitácora es sólo para dueño y administrador)."}
            </p>
          )}

          {porDia.map(([dia, lista]) => {
            const ingresosDia = lista.filter(esIngreso).reduce((a, m) => a + Number(m.monto), 0);
            const egresosDia = lista.filter(esEgreso).reduce((a, m) => a + Number(m.monto), 0);
            return (
              <section key={dia} className="mb-4">
                <header className="sticky top-0 z-10 mb-1.5 flex flex-wrap items-center gap-3 rounded-lg border border-white/5 bg-[#161f38] px-2.5 py-2 text-xs shadow-md shadow-black/30">
                  <span className="font-bold text-white">{etiquetaDia(lista[0].created_at)}</span>
                  <span className="hidden text-slate-500 sm:inline">{dia}</span>
                  <span className="text-emerald-300">+{formatARS(ingresosDia)}</span>
                  <span className="text-red-300">−{formatARS(egresosDia)}</span>
                  <span className="ml-auto text-slate-500">{lista.length} mov.</span>
                </header>

                <ol className="space-y-1">
                  {lista.map((m) => (
                    <FilaMovimiento
                      key={m.id}
                      m={m}
                      abierto={abiertos.has(m.id)}
                      onToggle={() => toggle(m.id)}
                      turno={turnosDelDia.get(m.turno_id)}
                      ingresos={data?.ingresos ?? []}
                      anulando={anulando}
                      motivoAnulacion={motivoAnulacion}
                      pending={pending}
                      setMotivoAnulacion={setMotivoAnulacion}
                      iniciarAnulacion={setAnulando}
                      confirmarAnulacion={confirmarAnulacion}
                      abriendoTicketId={abriendoTicketId}
                      reintentandoVentaId={reintentandoVentaId}
                      onVerTicket={abrirTicket}
                      onReintentarFactura={reintentarFactura}
                      select={select}
                    />
                  ))}
                </ol>
              </section>
            );
          })}
        </div>
      </div>

      {ticketModal && (
        <div onClick={(e) => e.stopPropagation()}>
          <TicketFiscalModal
            ticket={ticketModal}
            onClose={() => setTicketModal(null)}
            onRetrySuccess={(updated) => {
              setTicketModal(updated);
              recargar(rango, operador);
            }}
          />
        </div>
      )}
    </div>
  );
}


/** Una fila de la bitácora, con el detalle de lo movido y el vínculo con stock. */
function FilaMovimiento({
  m, abierto, onToggle, turno, ingresos, anulando, motivoAnulacion, pending,
  setMotivoAnulacion, iniciarAnulacion, confirmarAnulacion,
  abriendoTicketId, reintentandoVentaId, onVerTicket, onReintentarFactura, select,
}: {
  m: MovimientoBitacora;
  abierto: boolean;
  onToggle: () => void;
  turno?: BitacoraData["turnos"][number];
  ingresos: IngresoStockRow[];
  anulando: string | null;
  motivoAnulacion: string;
  pending: boolean;
  setMotivoAnulacion: (v: string) => void;
  iniciarAnulacion: (ventaId: string) => void;
  confirmarAnulacion: () => void;
  abriendoTicketId: string | null;
  reintentandoVentaId: string | null;
  onVerTicket: (ventaId: string) => void;
  onReintentarFactura: (ventaId: string) => void;
  select: string;
}) {
  const ingreso = esIngresoCaja(m.tipo);
  const egreso = esEgreso(m);
  const cercanos = egreso && !m.stock_involucrado ? ingresosCercanos(m, ingresos) : [];
  const conDetalle = Boolean(m.items?.length) || Boolean(m.detalle) || Boolean(m.referencia)
    || cercanos.length > 0 || egreso || esStock(m) || Boolean(m.venta_id);

  return (
    <li className="rounded-xl border border-white/5 bg-white/[0.02]">
      <button
        onClick={onToggle}
        className={cn("flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left",
          conDetalle ? "hover:bg-white/[0.04]" : "cursor-default")}
      >
        <span className={cn("grid size-6 shrink-0 place-items-center rounded-full",
          ingreso ? "bg-emerald-400/10" : esStock(m) ? "bg-sky-400/10" : "bg-red-400/10")}>
          {ingreso ? <ArrowUpCircle className="size-4 text-emerald-400" />
            : esStock(m) ? <Boxes className="size-4 text-sky-300" />
              : <ArrowDownCircle className="size-4 text-red-400" />}
        </span>
        <span suppressHydrationWarning className="hidden shrink-0 whitespace-nowrap font-mono text-[11px] text-slate-500 sm:block">
          {soloHoraAR(m.created_at)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm">{m.descripcion ?? ETIQUETA_MOV[m.tipo]}</span>
            <span className="whitespace-nowrap rounded bg-white/5 px-1.5 py-0.5 text-[10px] uppercase text-slate-400">
              {ETIQUETA_MOV[m.tipo]}
            </span>
            {m.stock_involucrado && (egreso || esStock(m)) && (
              <span className="inline-flex items-center gap-1 rounded bg-sky-400/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                <PackageCheck className="size-3" /> con ingreso de stock
              </span>
            )}
            {egreso && !m.stock_involucrado && (
              <span className="rounded bg-amber-400/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                sin stock asociado
              </span>
            )}
            {m.tipo !== "nota_stock" && (
              <span
                className={cn(
                  "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold",
                  clasesMetodoEgreso(m.metodo_pago),
                )}
                title={esMetodoEfectivo(m.metodo_pago)
                  ? "Se pagó/cobró en efectivo: mueve el saldo físico de la caja"
                  : "Transferencia / Mercado Pago: gasto del negocio que no descuenta el efectivo de la caja"}
              >
                {esMetodoEfectivo(m.metodo_pago)
                  ? <Banknote className="size-3" />
                  : <Smartphone className="size-3" />}
                {etiquetaMetodoEgreso(m.metodo_pago)}
              </span>
            )}
            {m.afip && m.afip.status === "authorized" && (
              <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                <CheckCircle2 className="size-3" />
                {infoComprobante(m.afip.tipo_comprobante).nombre}{" "}
                {formatearComprobante(m.afip.punto_venta, m.afip.numero_comprobante)} · CAE
              </span>
            )}
            {m.afip && m.afip.status === "error" && (
              <span className="inline-flex items-center gap-1 rounded border border-red-500/30 bg-red-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-red-300">
                <AlertTriangle className="size-3" /> Error AFIP
              </span>
            )}
            {m.afip && m.afip.status === "pending" && (
              <span className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                <Clock className="size-3" /> AFIP Pendiente
              </span>
            )}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
            <span suppressHydrationWarning className="whitespace-nowrap font-mono sm:hidden">{soloHoraAR(m.created_at)}</span>
            <span className="inline-flex items-center gap-1"><UserRound className="size-3" />{m.usuario}</span>
            {turno && (
              <span className="inline-flex items-center gap-1">
                <Store className="size-3" />turno {soloHoraAR(turno.abierto_at)}
                {turno.estado === "cerrado" && turno.diferencia !== null && turno.diferencia !== 0 && (
                  <b className={turno.diferencia > 0 ? "text-sky-300" : "text-red-300"}>
                    (dif. {formatARS(turno.diferencia)})
                  </b>
                )}
              </span>
            )}
            {m.items?.length ? (
              <span>{m.items.length} elemento{m.items.length > 1 ? "s" : ""} movido{m.items.length > 1 ? "s" : ""}</span>
            ) : null}
          </span>
        </span>
        {esStock(m) ? (
          <span className="shrink-0 text-[11px] text-slate-500">sin dinero</span>
        ) : (
          <span className={cn("shrink-0 whitespace-nowrap font-semibold", ingreso ? "text-emerald-400" : "text-red-400")}>
            {ingreso ? "+" : "−"}{formatARS(Number(m.monto))}
          </span>
        )}
        {conDetalle && (
          <ChevronDown className={cn("size-4 shrink-0 text-slate-500 transition", abierto && "rotate-180")} />
        )}
      </button>


      {abierto && (
        <div className="space-y-2 border-t border-white/5 px-3 py-2.5 text-xs">
          <div className="flex flex-wrap gap-x-6 gap-y-1 text-slate-400">
            <span>Fecha y hora: <b className="text-slate-200">{fechaHoraAR(m.created_at)}</b></span>
            <span>Operador: <b className="text-slate-200">{m.usuario}</b></span>
            {m.referencia && <span>Referencia: <b className="font-mono text-slate-300">{m.referencia}</b></span>}
          </div>
          {m.detalle && (
            <p className="text-slate-300"><span className="text-slate-500">Especificación: </span>{m.detalle}</p>
          )}

          <ItemsMovidos items={m.items} />

          {m.stock_involucrado && (egreso || esStock(m)) && (
            <p className="inline-flex items-center gap-1.5 rounded-lg bg-sky-400/10 px-2 py-1 text-[11px] text-sky-200">
              <PackageCheck className="size-3.5" /> Este movimiento estuvo vinculado con un ingreso de stock
            </p>
          )}

          {cercanos.length > 0 && (
            <div className="rounded-lg border border-amber-400/20 bg-amber-400/5 px-2.5 py-2">
              <p className="text-[11px] text-amber-200/90">
                El dinero salió sin mercadería registrada. Ingresos de stock cercanos en el mismo turno:
              </p>
              <div className="mt-1 space-y-0.5">
                {cercanos.slice(0, 4).map((i) => (
                  <p key={i.movimiento_id} className="text-[11px] text-slate-300">
                    {soloHoraAR(i.created_at)} · {textoCercano(i)} — {i.descripcion}
                  </p>
                ))}
              </div>
            </div>
          )}

          {m.venta_id && ingreso && (
            <div className="space-y-2 pt-1">
              {m.afip && m.afip.status !== "none" && (
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
                  {m.afip.cae && (
                    <span>
                      CAE: <b className="font-mono text-emerald-300">{m.afip.cae}</b>
                    </span>
                  )}
                  {m.afip.error && (
                    <span className="text-red-300">Error AFIP: {m.afip.error}</span>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onVerTicket(m.venta_id!)}
                  disabled={abriendoTicketId === m.venta_id}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10 disabled:opacity-50"
                >
                  {abriendoTicketId === m.venta_id ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Printer className="size-3.5" />
                  )}
                  {m.afip?.status === "authorized" ? "Ver Factura / QR" : "Ver Ticket X"}
                </button>

                {(m.afip?.status === "error" || m.afip?.status === "pending") && (
                  <button
                    type="button"
                    onClick={() => onReintentarFactura(m.venta_id!)}
                    disabled={reintentandoVentaId === m.venta_id}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
                  >
                    {reintentandoVentaId === m.venta_id ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="size-3.5" />
                    )}
                    Reintentar Factura
                  </button>
                )}

                {anulando === m.venta_id ? (
                  <div className="flex w-full sm:w-auto flex-wrap items-center gap-2">
                    <input
                      autoFocus
                      value={motivoAnulacion}
                      onChange={(e) => setMotivoAnulacion(e.target.value)}
                      placeholder="Motivo de la anulación"
                      className={cn(select, "w-full sm:w-56")}
                    />
                    <button onClick={confirmarAnulacion} disabled={pending}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-red-500 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
                      {pending && <Loader2 className="size-3.5 animate-spin" />} Confirmar anulación
                    </button>
                    <button onClick={() => iniciarAnulacion("")}
                      className="min-h-[44px] rounded-lg border border-white/10 px-3 py-2 text-xs text-slate-300">Cancelar</button>
                  </div>
                ) : (
                  <button onClick={() => iniciarAnulacion(m.venta_id!)}
                    className="min-h-[44px] rounded-lg border border-red-400/30 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/10">
                    Anular venta (devuelve stock y reintegra el dinero)
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** Lista de elementos movidos: tarjetas en móvil y tabla en escritorio. */
function ItemsMovidos({ items }: { items: ItemMovimiento[] | null | undefined }) {
  if (!items?.length) return null;
  return (
    <div>
      <p className="mb-1.5 text-[11px] uppercase tracking-wider text-slate-500">Qué se movió</p>
      <div className="space-y-1.5 md:hidden">
        {items.map((it, idx) => (
          <div key={`${it.producto_id}-${idx}`} className="flex items-center justify-between gap-2 rounded-lg border border-white/5 bg-black/25 px-2.5 py-2 text-xs">
            <div className="min-w-0">
              <p className="truncate font-medium text-slate-200">{it.nombre}</p>
              <p className="text-[10px] text-slate-400">{etiquetaMotivo(it.motivo)}</p>
            </div>
            <span className={cn("shrink-0 font-mono font-semibold",
              Number(it.cantidad) >= 0 ? "text-emerald-300" : "text-red-300")}>
              {Number(it.cantidad) > 0 ? "+" : ""}{formatCantidad(Number(it.cantidad))}
            </span>
          </div>
        ))}
      </div>
      <table className="hidden w-full max-w-md text-left text-[11px] md:table">
        <thead className="text-slate-500">
          <tr>
            <th className="py-0.5 font-medium">Elemento</th>
            <th className="py-0.5 text-right font-medium">Cant.</th>
            <th className="py-0.5 pl-3 font-medium">Motivo</th>
          </tr>
        </thead>
        <tbody>
          {items.map((it, idx) => (
            <tr key={`${it.producto_id}-${idx}`} className="border-t border-white/5">
              <td className="py-0.5 text-slate-200">{it.nombre}</td>
              <td className={cn("py-0.5 text-right font-mono font-semibold",
                Number(it.cantidad) >= 0 ? "text-emerald-300" : "text-red-300")}>
                {Number(it.cantidad) > 0 ? "+" : ""}{formatCantidad(Number(it.cantidad))}
              </td>
              <td className="py-0.5 pl-3 text-slate-400">{etiquetaMotivo(it.motivo)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1.5 text-[10px] text-slate-500">
        Entradas: +{formatCantidad(unidadesEntrada(items))} · Salidas: −{formatCantidad(unidadesSalida(items))}
      </p>
    </div>
  );
}

