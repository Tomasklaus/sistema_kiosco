/**
 * Utilidades de fechas y períodos para MiKioskoStock.
 * Todo el cálculo de rangos y formateo se centraliza en la zona horaria
 * de Argentina (`America/Argentina/San_Luis`, UTC-3 fijo sin cambio de verano)
 * para evitar desplazamientos por UTC en el servidor o navegador.
 */

export const TZ_NEGOCIO = "America/Argentina/San_Luis";
export const AR_OFFSET_MS = 3 * 3600_000; // UTC-3 fijo (sin horario de verano)
const DIA_MS = 86400_000;

export type RangoPeriodo =
  | "hoy"
  | "ayer"
  | "semana"
  | "7d"
  | "mes"
  | "mes_anterior"
  | "anio"
  | "personalizado"
  | "todo";

export interface PeriodoParams {
  r?: string;
  fecha?: string;
  mes?: string;
  anio?: string;
  desde?: string;
  hasta?: string;
}

export interface PeriodoResuelto {
  rango: RangoPeriodo;
  desdeIso: string | null;
  hastaIso: string | null;
  label: string;
  detalleFechas: string;
  slugArchivo: string;
  esMultidia: boolean;
  agrupacionEvolucion: "hora" | "dia" | "mes";
  mesSeleccionado: string;
  anioSeleccionado: number;
  desdeFecha: string;
  hastaFecha: string;
  queryString: string;
}

export interface InfoCierreMensual {
  mesActualKey: string;
  mesActualLabel: string;
  mesAnteriorKey: string;
  mesAnteriorLabel: string;
  diaDelMes: number;
  diasParaFinDeMes: number;
  modoDestacado: "cambio_mes" | "cierre_mes" | "normal";
}

const RANGOS_VALIDOS: ReadonlySet<string> = new Set<RangoPeriodo>([
  "hoy",
  "ayer",
  "semana",
  "7d",
  "mes",
  "mes_anterior",
  "anio",
  "personalizado",
  "todo",
]);

const MES_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const FECHA_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ANIO_RE = /^\d{4}$/;

const FMT_HORA_H23 = new Intl.DateTimeFormat("en-GB", {
  timeZone: TZ_NEGOCIO,
  hour: "2-digit",
  hourCycle: "h23",
});

const FMT_CLAVE_DIA = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ_NEGOCIO,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const FMT_FECHA_AR = new Intl.DateTimeFormat("es-AR", {
  timeZone: TZ_NEGOCIO,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const FMT_FECHA_HORA_AR = new Intl.DateTimeFormat("es-AR", {
  timeZone: TZ_NEGOCIO,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const MESES_LARGOS = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

const MESES_CORTOS = [
  "Ene",
  "Feb",
  "Mar",
  "Abr",
  "May",
  "Jun",
  "Jul",
  "Ago",
  "Sep",
  "Oct",
  "Nov",
  "Dic",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * Devuelve el instante UTC correspondiente a las 00:00:00.000 de `(y, m, d)`
 * en la zona horaria de Argentina (`UTC-3`, es decir `YYYY-MM-DDT00:00:00-03:00`).
 */
export function inicioDiaAR(y: number, m: number, d: number): Date {
  return new Date(Date.UTC(y, m - 1, d) + AR_OFFSET_MS);
}

/** Partes de fecha calendario actual en `America/Argentina/San_Luis` (`month` 1..12, `weekday` 0=Dom..6=Sab). */
export function hoyPartesAR(ahoraMs = Date.now()): {
  year: number;
  month: number;
  day: number;
  weekday: number;
} {
  const ar = new Date(ahoraMs - AR_OFFSET_MS);
  return {
    year: ar.getUTCFullYear(),
    month: ar.getUTCMonth() + 1,
    day: ar.getUTCDate(),
    weekday: ar.getUTCDay(),
  };
}

function diasEnMes(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseFechaValida(valor: string | undefined): { y: number; m: number; d: number } | null {
  if (!valor) return null;
  const m = FECHA_RE.exec(valor.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (d > diasEnMes(y, mo)) return null;
  return { y, m: mo, d };
}

function formatYmd(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function formatYm(y: number, m: number): string {
  return `${y}-${pad2(m)}`;
}

function formatFechaDmy(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
}

export function etiquetaMesLargo(ym: string): string {
  const m = MES_RE.exec(ym);
  if (!m) return ym;
  const idx = Number(m[2]) - 1;
  return `${MESES_LARGOS[idx] ?? m[2]} ${m[1]}`;
}

export function etiquetaMesCorto(ym: string): string {
  const m = MES_RE.exec(ym);
  if (!m) return ym;
  const idx = Number(m[2]) - 1;
  return `${MESES_CORTOS[idx] ?? m[2]} ${m[1]}`;
}

export function desplazarMes(ym: string, delta: number): string {
  const m = MES_RE.exec(ym);
  if (!m) return ym;
  const base = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + delta, 1));
  return formatYm(base.getUTCFullYear(), base.getUTCMonth() + 1);
}

export function formatFechaHoraAR(iso: string): string {
  return FMT_FECHA_HORA_AR.format(new Date(iso));
}

export function formatFechaAR(iso: string): string {
  return FMT_FECHA_AR.format(new Date(iso));
}

export function claveDiaAR(iso: string): string {
  return FMT_CLAVE_DIA.format(new Date(iso));
}

export function claveMesAR(iso: string): string {
  return claveDiaAR(iso).slice(0, 7);
}

export function horaAR(iso: string): number {
  const h = Number(FMT_HORA_H23.format(new Date(iso)));
  return Number.isFinite(h) ? h % 24 : 0;
}

/**
 * Resuelve cualquier combinación de parámetros de período a límites UTC exactos
 * alineados a la medianoche de Argentina (`America/Argentina/San_Luis`).
 */
export function resolverPeriodo(
  params?: PeriodoParams | RangoPeriodo,
  defaultRango: RangoPeriodo = "mes",
  ahoraMs = Date.now(),
): PeriodoResuelto {
  const p: PeriodoParams = typeof params === "string" ? { r: params } : (params ?? {});
  const hoy = hoyPartesAR(ahoraMs);
  const hoyStr = formatYmd(hoy.year, hoy.month, hoy.day);
  const mesActualStr = formatYm(hoy.year, hoy.month);

  let rango: RangoPeriodo = defaultRango;
  if (p.r && RANGOS_VALIDOS.has(p.r)) {
    rango = p.r as RangoPeriodo;
  } else if (p.desde || p.hasta || p.fecha) {
    rango = "personalizado";
  } else if (p.mes && MES_RE.test(p.mes)) {
    rango = "mes";
  } else if (p.anio && ANIO_RE.test(p.anio)) {
    rango = "anio";
  }

  const inicioHoy = inicioDiaAR(hoy.year, hoy.month, hoy.day);
  const inicioManiana = new Date(inicioHoy.getTime() + DIA_MS);

  switch (rango) {
    case "hoy": {
      return {
        rango: "hoy",
        desdeIso: inicioHoy.toISOString(),
        hastaIso: inicioManiana.toISOString(),
        label: "Hoy",
        detalleFechas: formatFechaDmy(hoyStr),
        slugArchivo: `hoy-${hoyStr}`,
        esMultidia: false,
        agrupacionEvolucion: "hora",
        mesSeleccionado: mesActualStr,
        anioSeleccionado: hoy.year,
        desdeFecha: hoyStr,
        hastaFecha: hoyStr,
        queryString: "r=hoy",
      };
    }

    case "ayer": {
      const inicioAyer = new Date(inicioHoy.getTime() - DIA_MS);
      const ayerStr = claveDiaAR(inicioAyer.toISOString());
      return {
        rango: "ayer",
        desdeIso: inicioAyer.toISOString(),
        hastaIso: inicioHoy.toISOString(),
        label: "Ayer",
        detalleFechas: formatFechaDmy(ayerStr),
        slugArchivo: `ayer-${ayerStr}`,
        esMultidia: false,
        agrupacionEvolucion: "hora",
        mesSeleccionado: ayerStr.slice(0, 7),
        anioSeleccionado: Number(ayerStr.slice(0, 4)),
        desdeFecha: ayerStr,
        hastaFecha: ayerStr,
        queryString: "r=ayer",
      };
    }

    case "semana": {
      const diasDesdeLunes = (hoy.weekday + 6) % 7; // Lunes = 0 .. Domingo = 6
      const inicioSemana = new Date(inicioHoy.getTime() - diasDesdeLunes * DIA_MS);
      const finSemanaExcl = new Date(inicioSemana.getTime() + 7 * DIA_MS);
      const finSemanaIncl = new Date(finSemanaExcl.getTime() - DIA_MS);
      const dIni = claveDiaAR(inicioSemana.toISOString());
      const dFin = claveDiaAR(finSemanaIncl.toISOString());
      return {
        rango: "semana",
        desdeIso: inicioSemana.toISOString(),
        hastaIso: finSemanaExcl.toISOString(),
        label: "Semana actual",
        detalleFechas: `${formatFechaDmy(dIni)} al ${formatFechaDmy(dFin)}`,
        slugArchivo: `semana-${dIni}-a-${dFin}`,
        esMultidia: true,
        agrupacionEvolucion: "dia",
        mesSeleccionado: mesActualStr,
        anioSeleccionado: hoy.year,
        desdeFecha: dIni,
        hastaFecha: dFin,
        queryString: "r=semana",
      };
    }

    case "7d": {
      const inicio7d = new Date(inicioHoy.getTime() - 6 * DIA_MS);
      const dIni = claveDiaAR(inicio7d.toISOString());
      return {
        rango: "7d",
        desdeIso: inicio7d.toISOString(),
        hastaIso: inicioManiana.toISOString(),
        label: "Últimos 7 días",
        detalleFechas: `${formatFechaDmy(dIni)} al ${formatFechaDmy(hoyStr)}`,
        slugArchivo: `ultimos-7-dias-${hoyStr}`,
        esMultidia: true,
        agrupacionEvolucion: "dia",
        mesSeleccionado: mesActualStr,
        anioSeleccionado: hoy.year,
        desdeFecha: dIni,
        hastaFecha: hoyStr,
        queryString: "r=7d",
      };
    }

    case "mes":
    case "mes_anterior": {
      let ym = mesActualStr;
      if (rango === "mes_anterior") {
        ym = desplazarMes(mesActualStr, -1);
      } else if (p.mes && MES_RE.test(p.mes)) {
        ym = p.mes;
      }
      const [yStr, mStr] = ym.split("-");
      const y = Number(yStr);
      const m = Number(mStr);
      const inicioMes = inicioDiaAR(y, m, 1);
      const siguienteYm = desplazarMes(ym, 1);
      const [sy, sm] = siguienteYm.split("-").map(Number);
      const finMesExcl = inicioDiaAR(sy, sm, 1);
      const ultDia = diasEnMes(y, m);
      const dIni = formatYmd(y, m, 1);
      const dFin = formatYmd(y, m, ultDia);
      const qs = rango === "mes_anterior" ? "r=mes_anterior" : `r=mes&mes=${ym}`;
      return {
        rango,
        desdeIso: inicioMes.toISOString(),
        hastaIso: finMesExcl.toISOString(),
        label: etiquetaMesLargo(ym),
        detalleFechas: `${formatFechaDmy(dIni)} al ${formatFechaDmy(dFin)}`,
        slugArchivo: `mes-${ym}`,
        esMultidia: true,
        agrupacionEvolucion: "dia",
        mesSeleccionado: ym,
        anioSeleccionado: y,
        desdeFecha: dIni,
        hastaFecha: dFin,
        queryString: qs,
      };
    }

    case "anio": {
      let anio = hoy.year;
      if (p.anio && ANIO_RE.test(p.anio)) {
        const parsed = Number(p.anio);
        if (parsed >= 2000 && parsed <= 2100) anio = parsed;
      }
      const inicioAnio = inicioDiaAR(anio, 1, 1);
      const finAnioExcl = inicioDiaAR(anio + 1, 1, 1);
      const dIni = formatYmd(anio, 1, 1);
      const dFin = formatYmd(anio, 12, 31);
      return {
        rango: "anio",
        desdeIso: inicioAnio.toISOString(),
        hastaIso: finAnioExcl.toISOString(),
        label: `Año ${anio}`,
        detalleFechas: `${formatFechaDmy(dIni)} al ${formatFechaDmy(dFin)}`,
        slugArchivo: `anio-${anio}`,
        esMultidia: true,
        agrupacionEvolucion: "mes",
        mesSeleccionado: mesActualStr,
        anioSeleccionado: anio,
        desdeFecha: dIni,
        hastaFecha: dFin,
        queryString: `r=anio&anio=${anio}`,
      };
    }

    case "personalizado": {
      const fDesde = parseFechaValida(p.desde ?? p.fecha);
      const fHasta = parseFechaValida(p.hasta ?? p.fecha);
      let dIni = fDesde ? formatYmd(fDesde.y, fDesde.m, fDesde.d) : fHasta ? formatYmd(fHasta.y, fHasta.m, fHasta.d) : hoyStr;
      let dFin = fHasta ? formatYmd(fHasta.y, fHasta.m, fHasta.d) : dIni;
      if (dIni > dFin) {
        [dIni, dFin] = [dFin, dIni];
      }
      const [yi, mi, di] = dIni.split("-").map(Number);
      const [yf, mf, df] = dFin.split("-").map(Number);
      const desdeDate = inicioDiaAR(yi, mi, di);
      const hastaDateExcl = new Date(inicioDiaAR(yf, mf, df).getTime() + DIA_MS);
      const cantDias = Math.round((hastaDateExcl.getTime() - desdeDate.getTime()) / DIA_MS);
      const mismoDia = dIni === dFin;
      return {
        rango: "personalizado",
        desdeIso: desdeDate.toISOString(),
        hastaIso: hastaDateExcl.toISOString(),
        label: mismoDia
          ? `Día ${formatFechaDmy(dIni)}`
          : `Del ${formatFechaDmy(dIni)} al ${formatFechaDmy(dFin)}`,
        detalleFechas: mismoDia
          ? formatFechaDmy(dIni)
          : `${formatFechaDmy(dIni)} al ${formatFechaDmy(dFin)} (${cantDias} días)`,
        slugArchivo: mismoDia ? `dia-${dIni}` : `rango-${dIni}-a-${dFin}`,
        esMultidia: !mismoDia,
        agrupacionEvolucion: mismoDia ? "hora" : cantDias <= 62 ? "dia" : "mes",
        mesSeleccionado: dIni.slice(0, 7),
        anioSeleccionado: yi,
        desdeFecha: dIni,
        hastaFecha: dFin,
        queryString: `r=personalizado&desde=${dIni}&hasta=${dFin}`,
      };
    }

    case "todo": {
      return {
        rango: "todo",
        desdeIso: null,
        hastaIso: null,
        label: "Todo el historial",
        detalleFechas: "Histórico completo",
        slugArchivo: "historial-completo",
        esMultidia: true,
        agrupacionEvolucion: "mes",
        mesSeleccionado: mesActualStr,
        anioSeleccionado: hoy.year,
        desdeFecha: "",
        hastaFecha: hoyStr,
        queryString: "r=todo",
      };
    }
  }
}

/**
 * Información contextual para destacar la descarga del cierre mensual cuando
 * faltan pocos días para terminar el mes o durante la primera semana del mes nuevo.
 */
export function infoCierreMensual(ahoraMs = Date.now()): InfoCierreMensual {
  const hoy = hoyPartesAR(ahoraMs);
  const mesActualKey = formatYm(hoy.year, hoy.month);
  const mesAnteriorKey = desplazarMes(mesActualKey, -1);
  const ultDia = diasEnMes(hoy.year, hoy.month);
  const diasParaFinDeMes = Math.max(0, ultDia - hoy.day);

  const modoDestacado: InfoCierreMensual["modoDestacado"] =
    hoy.day <= 7 ? "cambio_mes" : diasParaFinDeMes <= 3 ? "cierre_mes" : "normal";

  return {
    mesActualKey,
    mesActualLabel: etiquetaMesLargo(mesActualKey),
    mesAnteriorKey,
    mesAnteriorLabel: etiquetaMesLargo(mesAnteriorKey),
    diaDelMes: hoy.day,
    diasParaFinDeMes,
    modoDestacado,
  };
}
