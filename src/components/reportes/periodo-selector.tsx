"use client";

import { useState } from "react";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import {
  desplazarMes,
  etiquetaMesCorto,
  hoyPartesAR,
  type PeriodoResuelto,
  type RangoPeriodo,
} from "@/lib/fechas";
import { cn } from "@/lib/utils";

const ACCESOS_RAPIDOS: { id: RangoPeriodo; label: string; corto: string }[] = [
  { id: "hoy", label: "Hoy", corto: "Hoy" },
  { id: "ayer", label: "Ayer", corto: "Ayer" },
  { id: "semana", label: "Semana", corto: "Semana" },
  { id: "7d", label: "7 días", corto: "7d" },
  { id: "mes", label: "Este mes", corto: "Mes" },
  { id: "mes_anterior", label: "Mes ant.", corto: "Mes ant." },
  { id: "anio", label: "Año", corto: "Año" },
  { id: "todo", label: "Todo", corto: "Todo" },
];

export function PeriodoSelector({
  basePath,
  periodo,
  pending,
  onNavigate,
}: {
  basePath: "/ventas" | "/reportes";
  periodo: PeriodoResuelto;
  pending?: boolean;
  onNavigate: (url: string) => void;
}) {
  const [desdeInput, setDesdeInput] = useState(periodo.desdeFecha);
  const [hastaInput, setHastaInput] = useState(periodo.hastaFecha);
  const [mostrarRango, setMostrarRango] = useState(periodo.rango === "personalizado");
  const [prevPeriodoKey, setPrevPeriodoKey] = useState(periodo.queryString);

  if (prevPeriodoKey !== periodo.queryString) {
    setPrevPeriodoKey(periodo.queryString);
    setDesdeInput(periodo.desdeFecha);
    setHastaInput(periodo.hastaFecha);
    if (periodo.rango === "personalizado") {
      setMostrarRango(true);
    }
  }

  const anioActual = hoyPartesAR().year;
  const aniosDisponibles = Array.from({ length: 5 }, (_, i) => anioActual - i);

  const irMes = (ym: string) => {
    if (!ym) return;
    onNavigate(`${basePath}?r=mes&mes=${ym}`);
  };

  const irAnio = (anio: number) => {
    onNavigate(`${basePath}?r=anio&anio=${anio}`);
  };

  const aplicarPersonalizado = (e: React.FormEvent) => {
    e.preventDefault();
    if (!desdeInput && !hastaInput) return;
    const d = desdeInput || hastaInput;
    const h = hastaInput || desdeInput;
    onNavigate(`${basePath}?r=personalizado&desde=${d}&hasta=${h}`);
  };

  return (
    <div className={cn("panel space-y-2.5 p-3", pending && "opacity-70")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Accesos rápidos */}
        <div className="flex flex-wrap gap-1 rounded-xl bg-white/5 p-1">
          {ACCESOS_RAPIDOS.map((item) => {
            const activo = periodo.rango === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(`${basePath}?r=${item.id}`)}
                className={cn(
                  "min-h-[36px] whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition",
                  activo
                    ? "bg-emerald-500 font-semibold text-slate-950"
                    : "text-slate-400 hover:bg-white/5 hover:text-white",
                )}
              >
                <span className="sm:hidden">{item.corto}</span>
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Selectores de mes exacto, año y rango */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Navegación por mes */}
          <div className="flex items-center rounded-xl border border-white/10 bg-black/30 p-0.5">
            <button
              type="button"
              onClick={() => irMes(desplazarMes(periodo.mesSeleccionado, -1))}
              title={`Ir a ${etiquetaMesCorto(desplazarMes(periodo.mesSeleccionado, -1))}`}
              aria-label="Mes anterior"
              className="grid size-8 place-items-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              <ChevronLeft className="size-4" />
            </button>
            <input
              type="month"
              aria-label="Seleccionar mes"
              value={periodo.mesSeleccionado}
              onChange={(e) => irMes(e.target.value)}
              className="bg-transparent px-1.5 py-1 text-xs font-medium text-white outline-none [color-scheme:dark]"
            />
            <button
              type="button"
              onClick={() => irMes(desplazarMes(periodo.mesSeleccionado, 1))}
              title={`Ir a ${etiquetaMesCorto(desplazarMes(periodo.mesSeleccionado, 1))}`}
              aria-label="Mes siguiente"
              className="grid size-8 place-items-center rounded-lg text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>

          {/* Selector de año */}
          <select
            aria-label="Seleccionar año"
            value={periodo.anioSeleccionado}
            onChange={(e) => irAnio(Number(e.target.value))}
            className="min-h-[36px] rounded-xl border border-white/10 bg-black/30 px-2.5 py-1 text-xs font-medium text-white outline-none focus:border-emerald-400"
          >
            {aniosDisponibles.map((y) => (
              <option key={y} value={y} className="bg-[#0e1426] text-white">
                Año {y}
              </option>
            ))}
          </select>

          {/* Toggle rango personalizado */}
          <button
            type="button"
            onClick={() => setMostrarRango((v) => !v)}
            className={cn(
              "inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-medium transition",
              mostrarRango || periodo.rango === "personalizado"
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                : "border-white/10 bg-white/5 text-slate-300 hover:text-white",
            )}
          >
            <Calendar className="size-3.5" />
            Por fechas
          </button>
        </div>
      </div>

      {/* Rango personalizado por día/fecha */}
      {mostrarRango && (
        <form
          onSubmit={aplicarPersonalizado}
          className="flex flex-wrap items-end gap-2 border-t border-white/10 pt-2.5 text-xs"
        >
          <label className="flex flex-col gap-1 text-[11px] text-slate-400">
            Desde
            <input
              type="date"
              value={desdeInput}
              onChange={(e) => setDesdeInput(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white outline-none focus:border-emerald-400 [color-scheme:dark]"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] text-slate-400">
            Hasta
            <input
              type="date"
              value={hastaInput}
              onChange={(e) => setHastaInput(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-white outline-none focus:border-emerald-400 [color-scheme:dark]"
            />
          </label>
          <button
            type="submit"
            className="min-h-[34px] rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:brightness-110"
          >
            Aplicar rango
          </button>
        </form>
      )}

      {/* Indicador claro del período activo */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <span>
          Mostrando: <b className="text-slate-200">{periodo.label}</b> · {periodo.detalleFechas}
        </span>
        <span className="text-slate-500">Horario Argentina (UTC-3)</span>
      </div>
    </div>
  );
}
