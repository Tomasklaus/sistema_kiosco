"use client";

import { CalendarCheck2 } from "lucide-react";
import { ExportToolbar } from "@/components/reportes/export-toolbar";
import type { InfoCierreMensual, PeriodoResuelto } from "@/lib/fechas";

export function CierreMensualBanner({
  basePath,
  origen,
  info,
  periodoActual,
  onNavigate,
}: {
  basePath: "/ventas" | "/reportes";
  origen: "ventas" | "reportes";
  info: InfoCierreMensual;
  periodoActual?: PeriodoResuelto;
  onNavigate: (url: string) => void;
}) {
  if (info.modoDestacado === "cambio_mes") {
    const queryMesAnt = `r=mes&mes=${info.mesAnteriorKey}`;
    const yaViendoMesAnt =
      (periodoActual?.rango === "mes" &&
        periodoActual.mesSeleccionado === info.mesAnteriorKey) ||
      periodoActual?.rango === "mes_anterior";

    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs">
        <div className="flex items-start gap-2.5">
          <CalendarCheck2 className="mt-0.5 size-4 shrink-0 text-emerald-400" />
          <div>
            <p className="font-bold text-white">
              Inicio de mes · ¿Cerraste {info.mesAnteriorLabel}?
            </p>
            <p className="mt-0.5 text-emerald-100/80">
              Descargá en un clic el resumen completo y detalle de ventas de{" "}
              <b>{info.mesAnteriorLabel}</b> antes de archivar el mes.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!yaViendoMesAnt && (
            <button
              type="button"
              onClick={() => onNavigate(`${basePath}?${queryMesAnt}`)}
              className="min-h-[36px] rounded-xl border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/20"
            >
              Ver {info.mesAnteriorLabel}
            </button>
          )}
          <ExportToolbar queryString={queryMesAnt} origen={origen} compacto />
        </div>
      </div>
    );
  }

  if (info.modoDestacado === "cierre_mes") {
    const queryMesAct = `r=mes&mes=${info.mesActualKey}`;
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs">
        <div className="flex items-start gap-2.5">
          <CalendarCheck2 className="mt-0.5 size-4 shrink-0 text-amber-400" />
          <div>
            <p className="font-bold text-white">
              Cierre de {info.mesActualLabel} (
              {info.diasParaFinDeMes === 0
                ? "último día del mes"
                : `faltan ${info.diasParaFinDeMes} días`}
              )
            </p>
            <p className="mt-0.5 text-amber-100/80">
              Guardá tu reporte mensual de <b>{info.mesActualLabel}</b> en Excel o PDF para tu
              contabilidad.
            </p>
          </div>
        </div>
        <ExportToolbar queryString={queryMesAct} origen={origen} compacto />
      </div>
    );
  }

  const queryMesAnt = `r=mes&mes=${info.mesAnteriorKey}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2 text-xs">
      <div className="flex items-center gap-2 text-slate-300">
        <CalendarCheck2 className="size-4 shrink-0 text-emerald-400" />
        <span>
          Atajo cierre mensual: <b className="text-white">{info.mesAnteriorLabel}</b>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onNavigate(`${basePath}?${queryMesAnt}`)}
          className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-white/10"
        >
          Consultar mes
        </button>
        <ExportToolbar queryString={queryMesAnt} origen={origen} compacto />
      </div>
    </div>
  );
}
