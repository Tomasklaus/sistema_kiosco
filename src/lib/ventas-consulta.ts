import {
  claveDiaAR,
  claveMesAR,
  desplazarMes,
  etiquetaMesCorto,
  horaAR,
  type PeriodoResuelto,
} from "@/lib/fechas";
import type {
  MetodoPago,
  PuntoEvolucion,
  ResumenHistorialVentas,
  ResumenPagoMetodo,
} from "@/types";
import type { SupabaseClient } from "@supabase/supabase-js";

export const PAGE_SIZE = 1000;
export const MAX_ROWS_HISTORIAL = 10000;
export const MAX_ROWS_REPORTE = 25000;

export const METODOS_PAGO_ORDEN: readonly MetodoPago[] = [
  "efectivo",
  "mercadopago",
  "tarjeta",
  "cuenta_corriente",
];

export const METODOS_PAGO_LABEL: Record<MetodoPago, string> = {
  efectivo: "Efectivo",
  mercadopago: "Mercado Pago",
  tarjeta: "Tarjeta",
  cuenta_corriente: "Cta. Corriente",
};

export interface QueryError {
  code?: string;
  message: string;
}

export async function paginarConsulta<T>(
  buildPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: QueryError | null }>,
  maxRows: number,
): Promise<{ rows: T[]; error: QueryError | null; truncado: boolean }> {
  const rows: T[] = [];
  let from = 0;
  let truncado = false;

  while (rows.length < maxRows) {
    const restante = maxRows - rows.length;
    const batch = Math.min(PAGE_SIZE, restante);
    const to = from + batch - 1;
    const { data, error } = await buildPage(from, to);

    if (error) {
      return { rows, error, truncado: false };
    }

    const chunk = data ?? [];
    rows.push(...chunk);

    if (chunk.length < batch) {
      break;
    }

    if (rows.length >= maxRows) {
      truncado = true;
      break;
    }

    from += batch;
  }

  return { rows, error: null, truncado };
}

export async function obtenerUltimaVentaAt(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("ventas")
    .select("created_at")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error || !data?.created_at) return null;
  return String(data.created_at);
}

export function resumenPagosVacio(): Record<MetodoPago, ResumenPagoMetodo> {
  return {
    efectivo: { total: 0, cantidad: 0 },
    mercadopago: { total: 0, cantidad: 0 },
    tarjeta: { total: 0, cantidad: 0 },
    cuenta_corriente: { total: 0, cantidad: 0 },
  };
}

export function acumularMetodoPago(
  map: Record<MetodoPago, ResumenPagoMetodo>,
  metodoRaw: string | null | undefined,
  monto: number,
): void {
  const key = metodoRaw as MetodoPago;
  if (!(key in map)) return;
  map[key].total += Number.isFinite(monto) ? monto : 0;
  map[key].cantidad += 1;
}

export function resumenHistorialVacio(): ResumenHistorialVentas {
  return {
    totalCompletadas: 0,
    cantidadCompletadas: 0,
    ticketPromedio: 0,
    cantidadAnuladas: 0,
    totalAnuladas: 0,
    porMetodo: resumenPagosVacio(),
  };
}

export function calcularResumenHistorial(
  ventas: ReadonlyArray<{ total: number; metodo_pago: string; estado: string }>,
): ResumenHistorialVentas {
  const porMetodo = resumenPagosVacio();
  let totalCompletadas = 0;
  let cantidadCompletadas = 0;
  let cantidadAnuladas = 0;
  let totalAnuladas = 0;

  for (const v of ventas) {
    const monto = Number(v.total) || 0;
    if (v.estado === "anulada") {
      cantidadAnuladas += 1;
      totalAnuladas += monto;
      continue;
    }
    totalCompletadas += monto;
    cantidadCompletadas += 1;
    acumularMetodoPago(porMetodo, v.metodo_pago, monto);
  }

  return {
    totalCompletadas,
    cantidadCompletadas,
    ticketPromedio: cantidadCompletadas > 0 ? totalCompletadas / cantidadCompletadas : 0,
    cantidadAnuladas,
    totalAnuladas,
    porMetodo,
  };
}

function listarDiasRango(desdeYmd: string, hastaYmd: string): string[] {
  if (!desdeYmd || !hastaYmd || desdeYmd > hastaYmd) return [];
  const [yi, mi, di] = desdeYmd.split("-").map(Number);
  const [yf, mf, df] = hastaYmd.split("-").map(Number);
  let cursor = Date.UTC(yi, mi - 1, di);
  const fin = Date.UTC(yf, mf - 1, df);
  const out: string[] = [];

  while (cursor <= fin && out.length < 70) {
    const dt = new Date(cursor);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    out.push(`${y}-${m}-${d}`);
    cursor += 86400_000;
  }
  return out;
}

export function construirEvolucion(
  ventasCompletadas: ReadonlyArray<{ created_at: string; total: number }>,
  periodo: PeriodoResuelto,
): PuntoEvolucion[] {
  if (periodo.agrupacionEvolucion === "hora") {
    const puntos: PuntoEvolucion[] = Array.from({ length: 24 }, (_, h) => ({
      clave: String(h).padStart(2, "0"),
      etiqueta: `${String(h).padStart(2, "0")}h`,
      total: 0,
      cantidad: 0,
    }));

    for (const v of ventasCompletadas) {
      const h = horaAR(v.created_at);
      if (puntos[h]) {
        puntos[h].total += Number(v.total) || 0;
        puntos[h].cantidad += 1;
      }
    }
    return puntos;
  }

  if (periodo.agrupacionEvolucion === "dia") {
    const dias = listarDiasRango(periodo.desdeFecha, periodo.hastaFecha);
    const mapa = new Map<string, { total: number; cantidad: number }>();
    for (const d of dias) {
      mapa.set(d, { total: 0, cantidad: 0 });
    }

    for (const v of ventasCompletadas) {
      const clave = claveDiaAR(v.created_at);
      const curr = mapa.get(clave) ?? { total: 0, cantidad: 0 };
      curr.total += Number(v.total) || 0;
      curr.cantidad += 1;
      mapa.set(clave, curr);
    }

    return [...mapa.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([clave, val]) => {
        const [, m, d] = clave.split("-");
        return {
          clave,
          etiqueta: `${d}/${m}`,
          total: val.total,
          cantidad: val.cantidad,
        };
      });
  }

  // Agrupación mensual ("anio", "todo", o rangos > 62 días)
  const mapa = new Map<string, { total: number; cantidad: number }>();
  if (periodo.rango === "anio") {
    const base = `${periodo.anioSeleccionado}-01`;
    for (let i = 0; i < 12; i++) {
      mapa.set(desplazarMes(base, i), { total: 0, cantidad: 0 });
    }
  }

  for (const v of ventasCompletadas) {
    const clave = claveMesAR(v.created_at);
    const curr = mapa.get(clave) ?? { total: 0, cantidad: 0 };
    curr.total += Number(v.total) || 0;
    curr.cantidad += 1;
    mapa.set(clave, curr);
  }

  return [...mapa.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([clave, val]) => ({
      clave,
      etiqueta: etiquetaMesCorto(clave),
      total: val.total,
      cantidad: val.cantidad,
    }));
}
