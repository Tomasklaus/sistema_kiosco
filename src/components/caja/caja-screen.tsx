"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle, ArrowDownCircle, ArrowUpCircle, Banknote, Boxes, CalendarCheck2, CheckCircle2,
  ClipboardList, FileText, Loader2, Lock, MinusCircle, PlusCircle, ReceiptText, RefreshCw, Smartphone,
} from "lucide-react";
import { toast } from "sonner";
import { abrirTurno, cerrarTurno, registrarEgreso, registrarEgresoConStock } from "@/actions/caja";
import { BitacoraModal } from "@/components/caja/bitacora-modal";
import { useOfflineSync } from "@/components/offline/offline-sync-provider";
import { ExportToolbar } from "@/components/reportes/export-toolbar";
import { METODOS_EGRESO, MOTIVOS_STOCK, aporteDigital, aporteEfectivo, clasesMetodoEgreso, etiquetaMetodoEgreso, normalizarMetodoEgreso, type MetodoEgreso } from "@/lib/bitacora";
import { infoCierreMensual } from "@/lib/fechas";
import { puedeVerBitacora } from "@/lib/permisos";
import { cn, formatARS, parseNumero, parseNumeroPositivo } from "@/lib/utils";
import type {
  BitacoraData, CajaData, MovimientoCajaRow, RolUsuario,
} from "@/types";

const BILLETES = [20000, 10000, 2000, 1000, 500, 200, 100];
const esIngreso = (m: MovimientoCajaRow) => m.tipo.startsWith("ingreso");
const esStock = (m: MovimientoCajaRow) => m.tipo === "nota_stock";
/** Estado en blanco del panel "Registrar Gasto" (pago en efectivo por defecto). */
const GASTO_VACIO = {
  concepto: "", monto: "", detalle: "", conStock: false, motivo: "compra_proveedor", referencia: "",
  metodo: "efectivo" as MetodoEgreso,
};


export function CajaScreen({
  caja, rol = "cajero", bitacoraInicial = null,
}: {
  caja: CajaData | null;
  rol?: RolUsuario;
  bitacoraInicial?: BitacoraData | null;
}) {
  const router = useRouter();
  const [abriendoTurno, setAbriendoTurno] = useState(false);
  const [guardandoGasto, setGuardandoGasto] = useState(false);
  const [cerrandoTurno, setCerrandoTurno] = useState(false);
  const abriendoTurnoRef = useRef(false);
  const cerrandoTurnoRef = useRef(false);
  const [panel, setPanel] = useState<"none" | "arqueo" | "gasto">("none");
  const [bitacora, setBitacora] = useState(false);
  const [conteo, setConteo] = useState<Record<number, string>>({});
  const [gasto, setGasto] = useState(GASTO_VACIO);
  const [fondo, setFondo] = useState("");
  const [saldoDigitalInicial, setSaldoDigitalInicial] = useState("");
  const [turnoRecienCerrado, setTurnoRecienCerrado] = useState<{
    esperado: number;
    contado: number;
    diferencia: number;
  } | null>(null);
  const guardandoGastoRef = useRef(false);
  const [confirmarCierreConPendientes, setConfirmarCierreConPendientes] = useState(false);

  const {
    isOnline,
    isSyncing,
    pendingCount,
    pendingTotalMonto,
    pendingTotalEfectivo,
    syncNow,
  } = useOfflineSync();

  const verBitacora = puedeVerBitacora(rol);
  const cierreMes = useMemo(() => infoCierreMensual(), []);

  const movs = useMemo(() => caja?.movimientos ?? [], [caja]);
  const fondoInicial = Number(caja?.turno.monto_inicial ?? 0);
  const digitalInicial = Number(caja?.turno.saldo_inicial_digital ?? 0);

  const k = useMemo(() => {
    // Separación estricta de Efectivo físico vs. Saldo Digital (MP / Transferencia):
    // - Efectivo esperado = efectivo inicial + ventas efectivo + ingresos efectivo - egresos efectivo
    // - Saldo digital esperado = saldo inicial digital + ventas digitales + ingresos digitales - egresos digitales
    const sum = (f: (m: MovimientoCajaRow) => boolean) => movs.filter(f).reduce((a, m) => a + Number(m.monto), 0);

    const ventasEfectivo = sum((m) => m.tipo === "ingreso_venta" && normalizarMetodoEgreso(m.metodo_pago) === "efectivo");
    const otrosIngresosEfectivo = sum((m) => esIngreso(m) && m.tipo !== "ingreso_venta" && normalizarMetodoEgreso(m.metodo_pago) === "efectivo");
    const efectivo = ventasEfectivo + otrosIngresosEfectivo;
    const egresosEfectivo = sum((m) => !esIngreso(m) && !esStock(m) && normalizarMetodoEgreso(m.metodo_pago) === "efectivo");

    const ventasDigitales = sum((m) => m.tipo === "ingreso_venta" && !esStock(m) && normalizarMetodoEgreso(m.metodo_pago) !== "efectivo");
    const otrosIngresosDigitales = sum((m) => esIngreso(m) && m.tipo !== "ingreso_venta" && !esStock(m) && normalizarMetodoEgreso(m.metodo_pago) !== "efectivo");
    const digital = ventasDigitales + otrosIngresosDigitales;
    const egresosDigital = sum((m) => !esIngreso(m) && !esStock(m) && normalizarMetodoEgreso(m.metodo_pago) !== "efectivo");

    const egresos = egresosEfectivo + egresosDigital;
    const netoDigital = digital - egresosDigital;

    const esperado = fondoInicial + movs.reduce((a, m) => a + aporteEfectivo(m.tipo, m.metodo_pago, Number(m.monto)), 0);
    const digitalEsperado = digitalInicial + movs.reduce((a, m) => a + aporteDigital(m.tipo, m.metodo_pago, Number(m.monto)), 0);

    return {
      ventasEfectivo,
      otrosIngresosEfectivo,
      efectivo,
      ventasDigitales,
      otrosIngresosDigitales,
      digital,
      egresos,
      egresosEfectivo,
      egresosDigital,
      netoDigital,
      esperado,
      digitalEsperado,
    };
  }, [movs, fondoInicial, digitalInicial]);


  const contado = BILLETES.reduce((a, b) => a + b * (parseNumeroPositivo(conteo[b] ?? "")), 0);
  const diff = contado - k.esperado;
  const input = "min-h-[44px] rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-base sm:text-sm outline-none focus:border-emerald-400";

  const handleAbrirTurno = async () => {
    if (abriendoTurno || abriendoTurnoRef.current) return;
    abriendoTurnoRef.current = true;
    setAbriendoTurno(true);
    try {
      const r = await abrirTurno(
        parseNumeroPositivo(fondo),
        parseNumeroPositivo(saldoDigitalInicial),
      );
      if (!r.ok) return toast.error(r.error);
      setTurnoRecienCerrado(null);
      toast.success("Turno de caja abierto");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo abrir el turno");
    } finally {
      abriendoTurnoRef.current = false;
      setAbriendoTurno(false);
    }
  };

  if (!caja) {
    const origenExport = verBitacora ? "reportes" : "ventas";
    const mesObjetivoKey =
      cierreMes.modoDestacado === "cambio_mes"
        ? cierreMes.mesAnteriorKey
        : cierreMes.mesActualKey;
    const mesObjetivoLabel =
      cierreMes.modoDestacado === "cambio_mes"
        ? cierreMes.mesAnteriorLabel
        : cierreMes.mesActualLabel;

    return (
      <div className="grid h-full place-items-center overflow-y-auto p-3 sm:p-4">
        <div className="w-full max-w-md space-y-4">
          {turnoRecienCerrado && (
            <div className="panel space-y-3 border-emerald-500/35 bg-emerald-500/10 p-4 text-left text-xs">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-400" />
                <div>
                  <p className="font-bold text-white">Turno cerrado correctamente</p>
                  <p className="mt-0.5 text-emerald-100/80">
                    Contado: <b>{formatARS(turnoRecienCerrado.contado)}</b> · Diferencia:{" "}
                    <b>{formatARS(turnoRecienCerrado.diferencia)}</b>
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  href="/ventas?r=hoy"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 font-semibold text-white transition hover:bg-white/20"
                >
                  <ReceiptText className="size-3.5" /> Ventas de hoy
                </Link>
                {verBitacora && (
                  <Link
                    href={`/reportes?r=mes&mes=${mesObjetivoKey}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-2.5 py-1.5 font-semibold text-white transition hover:bg-white/20"
                  >
                    <FileText className="size-3.5" /> Ver reportes
                  </Link>
                )}
              </div>
            </div>
          )}

          <div className="panel w-full space-y-4 p-5 text-center sm:p-6">
            <Lock className="mx-auto size-10 text-emerald-400" />
            <div>
              <h2 className="text-xl font-bold">Caja cerrada</h2>
              <p className="mt-1 text-xs text-slate-400">
                Ingresá el efectivo físico en cajón y, opcionalmente, el saldo inicial en Mercado Pago / cuenta digital.
              </p>
            </div>

            <div className="space-y-3 text-left">
              <label className="block text-xs font-semibold text-slate-300">
                <span className="flex items-center gap-1.5 text-emerald-300">
                  <Banknote className="size-4" /> Efectivo inicial en caja ($)
                </span>
                <input
                  value={fondo}
                  onChange={(e) => setFondo(e.target.value.replace(/[^\d.,]/g, ""))}
                  inputMode="decimal"
                  placeholder="Ej: 10000"
                  className={cn(input, "mt-1 w-full text-base")}
                />
              </label>

              <label className="block text-xs font-semibold text-slate-300">
                <span className="flex items-center gap-1.5 text-sky-300">
                  <Smartphone className="size-4" /> Saldo inicial digital — Mercado Pago / Transf. (opcional)
                </span>
                <input
                  value={saldoDigitalInicial}
                  onChange={(e) => setSaldoDigitalInicial(e.target.value.replace(/[^\d.,]/g, ""))}
                  inputMode="decimal"
                  placeholder="0 (opcional, ej: 25000)"
                  className={cn(input, "mt-1 w-full text-base focus:border-sky-400")}
                />
              </label>
            </div>

            <button
              type="button"
              disabled={abriendoTurno}
              aria-busy={abriendoTurno}
              onClick={() => void handleAbrirTurno()}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 py-3 font-bold text-slate-950 transition active:scale-[0.99] disabled:opacity-50"
            >
              {abriendoTurno && <Loader2 className="size-4 animate-spin" />}
              {abriendoTurno ? "Abriendo turno..." : "Abrir turno"}
            </button>
          </div>

          <div className="panel space-y-2.5 p-4 text-left text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                <CalendarCheck2 className="size-4 text-emerald-400" />
                Reporte mensual ({mesObjetivoLabel})
              </span>
              <Link
                href={
                  verBitacora
                    ? `/reportes?r=mes&mes=${mesObjetivoKey}`
                    : `/ventas?r=mes&mes=${mesObjetivoKey}`
                }
                className="text-[11px] font-medium text-emerald-300 hover:underline"
              >
                Abrir vista →
              </Link>
            </div>
            <ExportToolbar
              queryString={`r=mes&mes=${mesObjetivoKey}`}
              origen={origenExport}
              compacto
            />
          </div>
        </div>
      </div>
    );
  }

  const registrarGasto = async () => {
    if (guardandoGasto || guardandoGastoRef.current) return;
    const monto = parseNumero(gasto.monto);
    if (!gasto.concepto || monto === null || monto <= 0) return toast.error("Completá concepto y monto");
    if (gasto.conStock && !gasto.detalle) {
      return toast.error("Indicá qué mercadería ingresó (producto y cantidad) o desmarcá el ingreso de stock");
    }
    guardandoGastoRef.current = true;
    setGuardandoGasto(true);
    try {
      // Con ingreso de stock, el detalle queda además como línea de bitácora.
      const r = gasto.conStock
        ? await registrarEgresoConStock({
            monto,
            concepto: gasto.concepto,
            detalle: gasto.detalle,
            motivo: gasto.motivo,
            referencia: gasto.referencia || null,
            metodo_pago: gasto.metodo,
          })
        : await registrarEgreso(monto, gasto.concepto, {
            detalle: gasto.detalle,
            referencia: gasto.referencia || null,
            metodo_pago: gasto.metodo,
          });
      if (!r.ok) return toast.error(r.error);
      const comoSePago = gasto.metodo === "efectivo" ? "en efectivo" : "por transferencia / Mercado Pago";
      toast.success(
        gasto.conStock
          ? `Gasto ${comoSePago} registrado y vinculado al ingreso de stock. Cargá los productos desde Inventario.`
          : `Gasto ${comoSePago} registrado`,
      );
      setGasto(GASTO_VACIO);
      setPanel("none");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo registrar el egreso");
    } finally {
      guardandoGastoRef.current = false;
      setGuardandoGasto(false);
    }
  };

  const cerrar = async () => {
    if (cerrandoTurno || cerrandoTurnoRef.current) return;
    if (pendingCount > 0 && !confirmarCierreConPendientes) {
      toast.warning(
        `Tenés ${pendingCount} venta(s) pendiente(s) de sincronizar. Sincronizalas antes de cerrar o confirmá la casilla de advertencia.`,
      );
      return;
    }
    cerrandoTurnoRef.current = true;
    setCerrandoTurno(true);
    try {
      const r = await cerrarTurno(contado);
      if (!r.ok) return toast.error(r.error);
      setTurnoRecienCerrado({
        esperado: r.data?.esperado ?? k.esperado,
        contado,
        diferencia: r.data?.diferencia ?? 0,
      });
      toast.success(`Turno cerrado. Diferencia: ${formatARS(r.data?.diferencia ?? 0)}`);
      setPanel("none");
      setConteo({});
      setConfirmarCierreConPendientes(false);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo cerrar el turno");
    } finally {
      cerrandoTurnoRef.current = false;
      setCerrandoTurno(false);
    }
  };

  const kpis = [
    {
      t: "Saldos Iniciales",
      v: fondoInicial,
      sub: `Efectivo: ${formatARS(fondoInicial)} · Digital (MP): ${formatARS(digitalInicial)}`,
      c: "from-slate-500/25 to-slate-500/5 border-slate-400/20 text-slate-200",
    },
    {
      t: "Ingresos Efectivo",
      v: k.efectivo,
      sub: `Ventas: +${formatARS(k.ventasEfectivo)} · Otros: +${formatARS(k.otrosIngresosEfectivo)} · Egresos: −${formatARS(k.egresosEfectivo)}`,
      c: "from-emerald-500/25 to-emerald-500/5 border-emerald-400/30 text-emerald-300",
    },
    {
      t: "Ingresos Digitales (MP/Transf.)",
      v: k.digital,
      sub: `Ventas: +${formatARS(k.ventasDigitales)} · Otros: +${formatARS(k.otrosIngresosDigitales)} · Egresos: −${formatARS(k.egresosDigital)}`,
      c: "from-sky-500/25 to-sky-500/5 border-sky-400/30 text-sky-300",
    },
    {
      t: "Egresos del Turno",
      v: k.egresos,
      sub: `${formatARS(k.egresosEfectivo)} efvo. · ${formatARS(k.egresosDigital)} transf./MP`,
      c: "from-red-500/25 to-red-500/5 border-red-400/30 text-red-300",
    },
  ];

  return (
    <div className="flex flex-col gap-3 sm:gap-4 lg:h-full">
      {pendingCount > 0 && (
        <div className="panel flex shrink-0 flex-wrap items-center justify-between gap-3 border-amber-500/45 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
            <div>
              <p className="font-bold text-amber-200">
                Hay {pendingCount} {pendingCount === 1 ? "venta pendiente" : "ventas pendientes"} de sincronizar ({formatARS(pendingTotalMonto)})
              </p>
              <p className="mt-0.5 text-[11px] text-amber-200/80">
                Esas ventas todavía no impactaron en el efectivo esperado ni en el saldo digital del turno
                {pendingTotalEfectivo > 0 ? ` (${formatARS(pendingTotalEfectivo)} en efectivo)` : ""}.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={!isOnline || isSyncing}
            onClick={() => void syncNow({ silent: false, retryErrors: true })}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-amber-100 transition hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={cn("size-3.5", isSyncing && "animate-spin")} />
            {isSyncing ? "Sincronizando..." : isOnline ? "Sincronizar ahora" : "Sin conexión"}
          </button>
        </div>
      )}

      <div className="grid shrink-0 grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        {kpis.map((x) => (
          <div key={x.t} className={cn("rounded-2xl border bg-gradient-to-br p-3.5 sm:p-5", x.c)}>
            <p className="text-[10px] sm:text-xs uppercase tracking-wider opacity-70 font-semibold">{x.t}</p>
            <p className="mt-1 sm:mt-2 text-lg sm:text-2xl font-bold tabular-nums leading-tight">{formatARS(x.v)}</p>
            {x.sub && (
              <p className="mt-1 text-[10px] leading-snug opacity-80 break-words">{x.sub}</p>
            )}
          </div>
        ))}
      </div>

      <div className="panel flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 border-emerald-400/30 p-4 sm:px-6 sm:py-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6 w-full lg:w-auto">
          <div>
            <p className="flex items-center gap-1.5 text-[10px] sm:text-xs uppercase tracking-wider text-emerald-300/90 font-semibold">
              <Banknote className="size-3.5" /> Efectivo esperado en caja (físico)
            </p>
            <p className="glow-total text-3xl sm:text-4xl font-extrabold">{formatARS(k.esperado)}</p>
            <p className="text-[11px] text-slate-400">
              Inicial ({formatARS(fondoInicial)}) + ventas efvo. ({formatARS(k.ventasEfectivo)})
              {k.otrosIngresosEfectivo > 0 ? ` + ingresos efvo. (${formatARS(k.otrosIngresosEfectivo)})` : ""} − egresos efvo. ({formatARS(k.egresosEfectivo)})
            </p>
          </div>
          <div className="rounded-xl border border-sky-400/25 bg-sky-400/5 px-3.5 py-2.5 text-xs">
            <p className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider font-semibold text-sky-300">
              <Smartphone className="size-3.5" /> Saldo digital esperado (MP / Transferencia)
            </p>
            <p className="mt-0.5 text-lg font-extrabold text-sky-200">{formatARS(k.digitalEsperado)}</p>
            <p className="text-[10px] text-slate-400">
              Inicial ({formatARS(digitalInicial)}) + ventas/ingresos dig. ({formatARS(k.digital)}) − egresos dig. ({formatARS(k.egresosDigital)})
            </p>
          </div>
        </div>
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-3 w-full lg:w-auto">
          {verBitacora && (
            <button onClick={() => setBitacora(true)}
              className="flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-xl border border-sky-400/30 bg-sky-400/10 px-4 py-2.5 text-xs sm:text-sm font-medium text-sky-200 hover:bg-sky-400/20 transition">
              <ClipboardList className="size-4" /> Bitácora
            </button>
          )}
          <button onClick={() => setPanel(panel === "gasto" ? "none" : "gasto")}
            className="flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs sm:text-sm font-medium hover:bg-white/10 transition">
            <MinusCircle className="size-4" /> Registrar Gasto
          </button>
          <button onClick={() => {
            setConfirmarCierreConPendientes(false);
            setPanel(panel === "arqueo" ? "none" : "arqueo");
          }}
            className="flex min-h-[44px] w-full sm:w-auto sm:flex-initial items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 px-4 py-2.5 text-xs sm:text-sm font-bold text-slate-950 hover:brightness-110 transition">
            <Lock className="size-4" /> Arqueo / Cierre
          </button>
        </div>
      </div>

      {panel === "gasto" && (
        <div className="panel space-y-3 border-red-400/30 p-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            <input placeholder="Concepto (ej: Pago proveedor Coca-Cola)" value={gasto.concepto}
              onChange={(e) => setGasto({ ...gasto, concepto: e.target.value })} className={cn(input, "sm:col-span-2 lg:col-span-1")} />
            <input placeholder="Monto ($)" value={gasto.monto} inputMode="decimal"
              onChange={(e) => setGasto({ ...gasto, monto: e.target.value.replace(/[^\d.,]/g, "") })} className={input} />
            <input placeholder="Nº comprobante (opcional)" value={gasto.referencia}
              onChange={(e) => setGasto({ ...gasto, referencia: e.target.value })} className={input} />
          </div>

          <input placeholder="Especificación: proveedor, qué se pagó, observaciones…" value={gasto.detalle}
            onChange={(e) => setGasto({ ...gasto, detalle: e.target.value })} className={cn(input, "w-full")} />

          {/* ¿De dónde salió la plata? (migración 0011) */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Método de pago</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {METODOS_EGRESO.map((m) => {
                const activo = gasto.metodo === m.id;
                return (
                  <button key={m.id} type="button" aria-pressed={activo}
                    onClick={() => setGasto({ ...gasto, metodo: m.id })}
                    title={m.detalle}
                    className={cn(
                      "min-h-[44px] rounded-lg border px-3 py-2 text-left text-xs font-semibold transition",
                      activo
                        ? m.id === "efectivo"
                          ? "border-emerald-400/50 bg-emerald-400/10 text-emerald-200"
                          : "border-sky-400/50 bg-sky-400/10 text-sky-200"
                        : "border-white/10 bg-white/5 text-slate-400 hover:bg-white/10",
                    )}>
                    {m.label}
                    <span className="mt-0.5 block text-[10px] font-normal opacity-80">{m.detalle}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex min-h-[44px] flex-1 sm:flex-initial items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-200">
              <input type="checkbox" checked={gasto.conStock}
                onChange={(e) => setGasto({ ...gasto, conStock: e.target.checked })}
                className="size-4 accent-emerald-500" />
              Este egreso estuvo vinculado a un ingreso de stock
            </label>
            {gasto.conStock && (
              <select value={gasto.motivo} onChange={(e) => setGasto({ ...gasto, motivo: e.target.value })}
                className={cn(input, "w-full sm:w-auto text-xs")}>
                {MOTIVOS_STOCK.filter((m) => m.ingreso).map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => void registrarGasto()}
              disabled={guardandoGasto}
              aria-busy={guardandoGasto}
              className="flex min-h-[44px] w-full sm:w-auto sm:ml-auto items-center justify-center gap-2 rounded-lg bg-red-500 px-5 py-2.5 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
            >
              {guardandoGasto && <Loader2 className="size-4 animate-spin" />}
              {guardandoGasto ? "Registrando egreso..." : "Registrar egreso"}
            </button>
          </div>
          {gasto.conStock && (
            <p className="text-[11px] text-slate-500">
              Queda marcado como egreso con ingreso de stock: cargá las cantidades desde Inventario para que el detalle
              aparezca completo en la Bitácora.
            </p>
          )}
          <p className="text-[11px] text-slate-500">
            {gasto.metodo === "efectivo"
              ? "Se descuenta del efectivo esperado en caja."
              : "Queda en la bitácora como gasto del negocio, pero no descuenta el efectivo de la caja."}
          </p>
        </div>
      )}

      {panel === "arqueo" && (
        <div className="panel border-emerald-400/30 p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/5 p-3 text-xs space-y-1">
              <p className="font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                <Banknote className="size-4" /> Efectivo Esperado (Caja Física)
              </p>
              <div className="flex justify-between text-slate-300"><span>Efectivo inicial:</span><b>{formatARS(fondoInicial)}</b></div>
              <div className="flex justify-between text-emerald-300"><span>+ Ventas en efectivo:</span><b>+{formatARS(k.ventasEfectivo)}</b></div>
              {k.otrosIngresosEfectivo > 0 && (
                <div className="flex justify-between text-emerald-300"><span>+ Ingresos en efectivo:</span><b>+{formatARS(k.otrosIngresosEfectivo)}</b></div>
              )}
              <div className="flex justify-between text-red-300"><span>− Egresos en efectivo:</span><b>−{formatARS(k.egresosEfectivo)}</b></div>
              <div className="flex justify-between border-t border-white/10 pt-1 text-sm font-extrabold text-white">
                <span>Efectivo esperado en cajón:</span><span>{formatARS(k.esperado)}</span>
              </div>
            </div>
            <div className="rounded-xl border border-sky-400/30 bg-sky-400/5 p-3 text-xs space-y-1">
              <p className="font-bold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                <Smartphone className="size-4" /> Saldo Digital Esperado (MP / Transferencia)
              </p>
              <div className="flex justify-between text-slate-300"><span>Saldo inicial digital:</span><b>{formatARS(digitalInicial)}</b></div>
              <div className="flex justify-between text-sky-200"><span>+ Ventas digitales:</span><b>+{formatARS(k.ventasDigitales)}</b></div>
              {k.otrosIngresosDigitales > 0 && (
                <div className="flex justify-between text-sky-200"><span>+ Ingresos digitales:</span><b>+{formatARS(k.otrosIngresosDigitales)}</b></div>
              )}
              <div className="flex justify-between text-red-300"><span>− Egresos digitales (transf. / MP):</span><b>−{formatARS(k.egresosDigital)}</b></div>
              <div className="flex justify-between border-t border-white/10 pt-1 text-sm font-extrabold text-sky-200">
                <span>Saldo digital esperado:</span><span>{formatARS(k.digitalEsperado)}</span>
              </div>
              <p className="text-[10px] text-slate-400 pt-0.5">Verificá este saldo en tu cuenta de Mercado Pago / banco.</p>
            </div>
          </div>

          <div>
            <p className="mb-2 text-sm font-semibold">Contá únicamente los billetes físicos del cajón</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
              {BILLETES.map((b) => (
                <label key={b} className="text-center text-xs font-medium text-slate-300">
                  {formatARS(b)}
                  <input value={conteo[b] ?? ""} onChange={(e) => setConteo({ ...conteo, [b]: e.target.value.replace(/\D/g, "") })}
                    placeholder="0" inputMode="numeric" className={cn(input, "mt-1 w-full text-center font-bold")} />
                </label>
              ))}
            </div>
          </div>
          {pendingCount > 0 && (
            <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3.5 text-xs text-amber-100 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
                  <div>
                    <p className="font-bold text-amber-200">
                      Advertencia: {pendingCount} {pendingCount === 1 ? "venta sin sincronizar" : "ventas sin sincronizar"} ({formatARS(pendingTotalMonto)})
                    </p>
                    <p className="mt-0.5 text-[11px] text-amber-200/80">
                      Si cerrás la caja ahora, estas ventas no quedarán incluidas en este turno y se sincronizarán en el próximo turno abierto.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!isOnline || isSyncing}
                  onClick={() => void syncNow({ silent: false, retryErrors: true })}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 py-1 text-[11px] font-bold text-amber-100 hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RefreshCw className={cn("size-3.5", isSyncing && "animate-spin")} />
                  {isSyncing ? "Sincronizando..." : "Sincronizar ahora"}
                </button>
              </div>
              <label className="flex cursor-pointer items-center gap-2 border-t border-amber-400/20 pt-2 text-[11px] font-semibold text-amber-100">
                <input
                  type="checkbox"
                  checked={confirmarCierreConPendientes}
                  onChange={(e) => setConfirmarCierreConPendientes(e.target.checked)}
                  className="size-4 accent-amber-500"
                />
                Entiendo que hay ventas sin sincronizar y quiero cerrar la caja igual
              </label>
            </div>
          )}

          <div className="sticky bottom-0 z-10 -mx-4 sm:-mx-5 -mb-4 sm:-mb-5 flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t border-white/10 bg-[#11182c]/95 px-4 sm:px-5 py-3 backdrop-blur">
            <p className="text-xs sm:text-sm">Efectivo contado: <b>{formatARS(contado)}</b> · Diferencia física:{" "}
              <b className={diff === 0 ? "text-emerald-400" : diff > 0 ? "text-sky-300" : "text-red-400"}>{formatARS(diff)}</b></p>
            <button
              type="button"
              onClick={() => void cerrar()}
              disabled={cerrandoTurno || (pendingCount > 0 && !confirmarCierreConPendientes)}
              aria-busy={cerrandoTurno}
              className="flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-bold text-slate-950 hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {cerrandoTurno && <Loader2 className="size-4 animate-spin" />}
              {cerrandoTurno ? "Cerrando turno..." : "Confirmar cierre"}
            </button>
          </div>
        </div>
      )}

      <div className="panel scroll-thin shrink-0 p-3.5 sm:p-5 lg:min-h-0 lg:flex-1 lg:shrink lg:overflow-y-auto">
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-slate-400">Bitácora de movimientos</h2>
        <ol className="relative space-y-1.5 border-l border-white/10 pl-5 sm:pl-6">
          {[...movs].reverse().map((m) => (
            <li key={m.id} className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-3 rounded-lg px-2.5 sm:px-3 py-2.5 hover:bg-white/[0.03]">
              <span className="absolute -left-[30px] sm:-left-[34px] top-3 sm:top-auto grid size-5 place-items-center rounded-full bg-[#0b1020]">
                {esIngreso(m) ? (
                  <PlusCircle className="size-5 text-emerald-400" />
                ) : esStock(m) ? (
                  <Boxes className="size-5 text-sky-300" />
                ) : (
                  <MinusCircle className="size-5 text-red-400" />
                )}
              </span>
              <div className="min-w-0 flex flex-wrap items-center gap-2 sm:gap-3">
                <span suppressHydrationWarning className="shrink-0 font-mono text-[10px] leading-tight text-slate-500">
                  {new Date(m.created_at).toLocaleDateString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", day: "2-digit", month: "2-digit" })}
                  {" "}
                  {new Date(m.created_at).toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Buenos_Aires", hour: "2-digit", minute: "2-digit" })}
                </span>
                <span className="text-sm font-medium break-words">{m.descripcion ?? m.tipo}</span>
                {esStock(m) ? (
                  <span className="rounded border border-sky-400/30 bg-sky-400/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                    Ajuste de stock
                  </span>
                ) : (
                  <span
                    className={cn(
                      "rounded border px-1.5 py-0.5 text-[10px] font-semibold",
                      clasesMetodoEgreso(m.metodo_pago),
                    )}
                    title={etiquetaMetodoEgreso(m.metodo_pago) === "Efectivo"
                      ? "Pagado/cobrado en efectivo: mueve la caja física"
                      : "Por transferencia / Mercado Pago: no descuenta el efectivo de la caja"}
                  >
                    {etiquetaMetodoEgreso(m.metodo_pago)}
                  </span>
                )}
              </div>
              {esStock(m) ? (
                <span className="text-xs font-medium text-slate-500 shrink-0">sin dinero</span>
              ) : (
                <span className={cn("flex items-center gap-1 font-semibold shrink-0 self-end sm:self-auto", esIngreso(m) ? "text-emerald-400" : "text-red-400")}>
                  {esIngreso(m) ? <ArrowUpCircle className="size-4" /> : <ArrowDownCircle className="size-4" />}
                  {esIngreso(m) ? "+" : "−"}{formatARS(Number(m.monto))}
                </span>
              )}
            </li>
          ))}
          {!movs.length && <li className="py-6 text-sm text-slate-500">Todavía no hay movimientos en este turno.</li>}
        </ol>
      </div>

      {bitacora && verBitacora && (
        <BitacoraModal inicial={bitacoraInicial} onClose={() => setBitacora(false)} />
      )}
    </div>
  );
}
