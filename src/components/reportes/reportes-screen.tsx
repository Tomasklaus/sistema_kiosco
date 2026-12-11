"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CalendarClock } from "lucide-react";
import { CierreMensualBanner } from "@/components/reportes/cierre-mensual-banner";
import { ExportToolbar } from "@/components/reportes/export-toolbar";
import { PeriodoSelector } from "@/components/reportes/periodo-selector";
import { claveMesAR, formatFechaAR, type InfoCierreMensual } from "@/lib/fechas";
import { cn, formatARS, formatCantidadResumen } from "@/lib/utils";
import type { ReporteData, UnidadVenta } from "@/types";

function Ranking({
  titulo,
  filas,
  money,
}: {
  titulo: string;
  filas: [string, number, UnidadVenta?][];
  money?: boolean;
}) {
  const max = Math.max(1, ...filas.map((f) => f[1]));
  return (
    <div className="panel min-w-0 p-4">
      <h3 className="mb-3 text-sm font-semibold">{titulo}</h3>
      <ol className="space-y-2.5">
        {filas.map(([n, v, unidad], i) => (
          <li key={n} className="text-xs">
            <div className="mb-1 flex justify-between gap-3">
              <span className="min-w-0 break-words">
                <span className="mr-2 text-slate-500">{i + 1}</span>
                {n}
              </span>
              <b className="shrink-0 whitespace-nowrap tabular-nums">
                {money ? formatARS(Math.round(v)) : formatCantidadResumen(v, unidad)}
              </b>
            </div>
            <div className="h-1.5 rounded-full bg-white/5">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300"
                style={{ width: `${Math.max(0, (v / max) * 100)}%` }}
              />
            </div>
          </li>
        ))}
        {!filas.length && (
          <li className="py-4 text-center text-xs text-slate-500">
            Sin ventas en este período
          </li>
        )}
      </ol>
    </div>
  );
}

export function ReportesScreen({
  data,
  cierreMensual,
}: {
  data: ReporteData;
  cierreMensual: InfoCierreMensual;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const navegar = (url: string) => {
    start(() => router.push(url));
  };

  // Incluir madrugada (00..05) si hubo ventas nocturnas; sino mostrar franja comercial 06..23
  const huboMadrugada = data.horas.slice(0, 6).some((v) => v > 0);
  const hIni = huboMadrugada ? 0 : 6;
  const hFin = 23;
  const horas = data.horas.slice(hIni, hFin + 1);
  const maxHora = Math.max(1, ...horas);
  const picoHora = data.total > 0 ? hIni + horas.indexOf(Math.max(...horas)) : null;

  const p = data.pagos;
  const pc = data.pagosCantidad;
  const pct = (v: number) => (data.total ? Math.round((v / data.total) * 100) : 0);

  const pEfe = pct(p.efectivo);
  const pMp = pct(p.mercadopago);
  const pTar = pct(p.tarjeta);
  const pCta = Math.max(0, 100 - pEfe - pMp - pTar);

  const stop1 = pEfe;
  const stop2 = stop1 + pMp;
  const stop3 = stop2 + pTar;
  const donut = data.total
    ? `conic-gradient(#34d399 0 ${stop1}%, #38bdf8 ${stop1}% ${stop2}%, #22d3ee ${stop2}% ${stop3}%, #a78bfa ${stop3}% 100%)`
    : "conic-gradient(#1e293b 0 100%)";

  const maxEvo = Math.max(1, ...data.evolucion.map((e) => e.total));
  const picoEvo = data.evolucion.reduce<(typeof data.evolucion)[number] | null>(
    (best, curr) => (!best || curr.total > best.total ? curr : best),
    null,
  );

  const margenPct =
    data.total > 0 ? Math.round((data.gananciaBruta / data.total) * 100) : 0;
  const ultimaVentaMes = data.ultimaVentaAt ? claveMesAR(data.ultimaVentaAt) : null;

  return (
    <div
      className={cn(
        "scroll-thin flex h-full min-w-0 flex-col gap-4 overflow-y-auto overflow-x-hidden transition sm:pr-1",
        pending && "opacity-60",
      )}
    >
      {/* Cabecera con total y exportación */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wider text-slate-500">
            Reportes y Estadísticas · {data.periodo.label}
          </p>
          <p className="glow-total text-3xl font-extrabold sm:text-4xl">
            {formatARS(data.total)}
          </p>
        </div>

        <ExportToolbar
          queryString={data.periodo.queryString}
          origen="reportes"
          disabled={Boolean(data.error)}
        />
      </div>

      {/* Selector de rango completo */}
      <PeriodoSelector
        basePath="/reportes"
        periodo={data.periodo}
        pending={pending}
        onNavigate={navegar}
      />

      {/* Atajo cierre mensual */}
      <CierreMensualBanner
        basePath="/reportes"
        origen="reportes"
        info={cierreMensual}
        periodoActual={data.periodo}
        onNavigate={navegar}
      />

      {/* Error visible */}
      {data.error && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-red-500/40 bg-red-500/15 px-4 py-3 text-xs text-red-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-400" />
          <div>
            <p className="font-bold text-white">Error al cargar las estadísticas</p>
            <p className="mt-0.5 text-red-200/90">{data.error}</p>
          </div>
        </div>
      )}

      {/* Aviso de truncamiento */}
      {data.truncado && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
          <span>
            El período seleccionado supera las 25.000 filas; las métricas reflejan las 25.000 más
            recientes. Filtrá por mes o rango de fechas para mayor precisión.
          </span>
        </div>
      )}

      {/* Aviso si el rango está vacío pero hay ventas históricas */}
      {data.cantidadVentas === 0 && !data.error && data.ultimaVentaAt && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs">
          <span className="flex items-center gap-2 text-slate-300">
            <CalendarClock className="size-4 text-emerald-400" />
            No hay ventas en <b>{data.periodo.label}</b>. Tu última venta registrada fue el{" "}
            <b>{formatFechaAR(data.ultimaVentaAt)}</b>.
          </span>
          <div className="flex flex-wrap gap-2">
            {ultimaVentaMes && (
              <button
                type="button"
                onClick={() => navegar(`/reportes?r=mes&mes=${ultimaVentaMes}`)}
                className="rounded-lg bg-emerald-500 px-3 py-1.5 font-bold text-slate-950 transition hover:brightness-110"
              >
                Ver ese mes
              </button>
            )}
            <button
              type="button"
              onClick={() => navegar("/reportes?r=todo")}
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 font-semibold text-white transition hover:bg-white/10"
            >
              Ver todo el historial
            </button>
          </div>
        </div>
      )}

      {/* Tarjetas KPI */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Total vendido
          </p>
          <p className="mt-1 text-xl font-extrabold text-emerald-400 sm:text-2xl">
            {formatARS(data.total)}
          </p>
          <p className="text-[11px] text-slate-400">{data.periodo.detalleFechas}</p>
        </div>

        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Operaciones
          </p>
          <p className="mt-1 text-xl font-extrabold text-white sm:text-2xl">
            {data.cantidadVentas}
          </p>
          <p className="text-[11px] text-slate-400">
            {data.cantidadAnuladas > 0
              ? `${data.cantidadAnuladas} anuladas (${formatARS(data.totalAnuladas)})`
              : "Sin ventas anuladas"}
          </p>
        </div>

        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Ticket promedio
          </p>
          <p className="mt-1 text-xl font-extrabold text-sky-300 sm:text-2xl">
            {formatARS(data.ticketPromedio)}
          </p>
          <p className="text-[11px] text-slate-400">Promedio por venta cobrada</p>
        </div>

        <div className="panel p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Ganancia bruta est.
          </p>
          <p className="mt-1 text-xl font-extrabold text-amber-300 sm:text-2xl">
            {formatARS(data.gananciaBruta)}
          </p>
          <p className="text-[11px] text-slate-400">Margen aprox. {margenPct}%</p>
        </div>
      </div>

      {/* Evolución diaria / mensual en períodos multi-día */}
      {data.periodo.esMultidia && (
        <div className="panel min-w-0 p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {data.periodo.agrupacionEvolucion === "dia"
                ? "Evolución diaria de ventas"
                : "Evolución mensual de ventas"}
            </h3>
            {picoEvo && picoEvo.total > 0 && (
              <span className="text-xs text-amber-300">
                Pico: {picoEvo.etiqueta} ({formatARS(picoEvo.total)})
              </span>
            )}
          </div>

          {!data.evolucion.length ? (
            <p className="py-8 text-center text-xs text-slate-500">
              Sin ventas en este período
            </p>
          ) : (
            <div className="flex h-48 items-end gap-1 overflow-x-auto pb-1 sm:h-52">
              {data.evolucion.map((pt, idx) => {
                const mostrarLabel =
                  data.evolucion.length <= 16 ||
                  idx % Math.ceil(data.evolucion.length / 12) === 0 ||
                  idx === data.evolucion.length - 1;
                return (
                  <div
                    key={pt.clave}
                    title={`${pt.etiqueta}: ${formatARS(pt.total)} (${pt.cantidad} ops.)`}
                    className="group flex h-full min-w-[14px] flex-1 flex-col items-center justify-end gap-1"
                  >
                    <span className="hidden text-[9px] text-slate-400 opacity-0 transition group-hover:opacity-100 sm:block">
                      {formatARS(pt.total)}
                    </span>
                    <div
                      className={cn(
                        "w-full rounded-t-md transition-all duration-300",
                        pt.total === maxEvo && pt.total > 0
                          ? "bg-gradient-to-t from-amber-500 to-amber-300"
                          : pt.total > 0
                            ? "bg-gradient-to-t from-emerald-600 to-emerald-300"
                            : "bg-white/10",
                      )}
                      style={{
                        height: `${pt.total > 0 ? Math.max(6, (pt.total / maxEvo) * 85) : 3}%`,
                      }}
                    />
                    <span
                      className={cn(
                        "whitespace-nowrap text-[9px] text-slate-500",
                        !mostrarLabel && "invisible",
                      )}
                    >
                      {pt.etiqueta}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Ventas por hora y desglose por medio de pago */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="panel min-w-0 p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-1">
            <h3 className="text-sm font-semibold">
              Ventas por hora {huboMadrugada ? "(00h a 23h)" : "(06h a 23h)"}
            </h3>
            {picoHora !== null && (
              <span className="text-xs text-amber-300">
                Pico a las {String(picoHora).padStart(2, "0")}:00 hs
              </span>
            )}
          </div>
          <div className="flex h-48 items-end gap-0.5 sm:h-56 sm:gap-1.5">
            {horas.map((v, i) => (
              <div
                key={i}
                title={`${String(hIni + i).padStart(2, "0")}:00 hs · ${formatARS(v)}`}
                className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
              >
                <span className="hidden text-[10px] text-slate-500 opacity-0 transition group-hover:opacity-100 sm:block">
                  {formatARS(v)}
                </span>
                <div
                  className={cn(
                    "w-full rounded-t-md transition-all duration-500",
                    v === maxHora && v > 0
                      ? "bg-gradient-to-t from-amber-500 to-amber-300"
                      : "bg-gradient-to-t from-emerald-600 to-emerald-300",
                  )}
                  style={{ height: `${Math.max(2, (v / maxHora) * 85)}%` }}
                />
                <span
                  className={cn(
                    "text-[9px] text-slate-500 sm:text-[10px]",
                    i % 2 === 1 && "invisible sm:visible",
                  )}
                >
                  {hIni + i}h
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="panel flex min-w-0 flex-col items-center p-4 sm:p-5">
          <h3 className="mb-4 self-start text-sm font-semibold">Desglose de pagos</h3>
          <div className="relative size-40 rounded-full" style={{ background: donut }}>
            <div className="absolute inset-5 grid place-items-center rounded-full bg-[#10162a] text-center">
              <span className="text-2xl font-bold">{pEfe}%</span>
              <span className="-mt-3 text-[10px] text-slate-500">efectivo</span>
            </div>
          </div>
          <ul className="mt-4 w-full space-y-2 text-xs">
            {(
              [
                ["Efectivo", p.efectivo, pc.efectivo, pEfe, "bg-emerald-400"],
                ["Mercado Pago", p.mercadopago, pc.mercadopago, pMp, "bg-sky-400"],
                ["Tarjeta", p.tarjeta, pc.tarjeta, pTar, "bg-cyan-400"],
                [
                  "Cta. Corriente",
                  p.cuenta_corriente,
                  pc.cuenta_corriente,
                  pCta,
                  "bg-violet-400",
                ],
              ] as const
            ).map(([nombre, monto, cant, porcentaje, color]) => (
              <li key={nombre} className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <i className={cn("size-2.5 shrink-0 rounded-full", color)} />
                  <span className="truncate text-slate-200">
                    {nombre} <span className="text-slate-500">({cant})</span>
                  </span>
                </span>
                <span className="shrink-0 text-right tabular-nums">
                  <b className="text-white">{formatARS(monto)}</b>{" "}
                  <span className="text-slate-400">({porcentaje}%)</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Rankings */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Ranking titulo="Top 10 más vendidos (unidades / kg)" filas={data.topUnidades} />
        <Ranking
          titulo="Top 10 mayor rentabilidad ($)"
          filas={data.topRentabilidad}
          money
        />
      </div>
    </div>
  );
}
