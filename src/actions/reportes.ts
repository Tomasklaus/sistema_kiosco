"use server";

import { obtenerContextoAfip } from "@/lib/afip/client";
import {
  horaAR,
  resolverPeriodo,
  type PeriodoParams,
  type PeriodoResuelto,
  type RangoPeriodo,
} from "@/lib/fechas";
import { createClient } from "@/lib/supabase/server";
import {
  acumularMetodoPago,
  construirEvolucion,
  MAX_ROWS_REPORTE,
  obtenerUltimaVentaAt,
  paginarConsulta,
  resumenPagosVacio,
} from "@/lib/ventas-consulta";
import type { MetodoPago, ReporteData } from "@/types";

export type RangoId = RangoPeriodo;

interface VentaReporteRow {
  id: string;
  total: number;
  metodo_pago: string;
  estado: string;
  created_at: string;
}

interface VentaItemReporteRow {
  id: string;
  nombre_producto: string;
  cantidad: number;
  subtotal: number;
  precio_costo: number;
}

function reporteVacio(periodo: PeriodoResuelto, negocioNombre: string, error?: string): ReporteData {
  return {
    total: 0,
    horas: Array<number>(24).fill(0),
    pagos: { efectivo: 0, mercadopago: 0, tarjeta: 0, cuenta_corriente: 0 },
    topUnidades: [],
    topRentabilidad: [],
    periodo,
    negocioNombre,
    cantidadVentas: 0,
    ticketPromedio: 0,
    cantidadAnuladas: 0,
    totalAnuladas: 0,
    gananciaBruta: 0,
    pagosCantidad: { efectivo: 0, mercadopago: 0, tarjeta: 0, cuenta_corriente: 0 },
    evolucion: construirEvolucion([], periodo),
    ultimaVentaAt: null,
    truncado: false,
    error,
  };
}

export async function obtenerReporte(
  params: PeriodoParams | RangoPeriodo = "mes",
): Promise<ReporteData> {
  const periodo = resolverPeriodo(params, "mes");
  const ctx = await obtenerContextoAfip();
  if (!ctx) {
    return reporteVacio(periodo, "Mi Kiosko Stock", "No autenticado o usuario inactivo");
  }

  const supabase = await createClient();

  const [ventasPag, itemsPag] = await Promise.all([
    paginarConsulta<VentaReporteRow>(async (from, to) => {
      let query = supabase
        .from("ventas")
        .select("id, total, metodo_pago, estado, created_at")
        .eq("tenant_id", ctx.tenantId);

      if (periodo.desdeIso) query = query.gte("created_at", periodo.desdeIso);
      if (periodo.hastaIso) query = query.lt("created_at", periodo.hastaIso);

      const res = await query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);

      return {
        data: (res.data as VentaReporteRow[] | null) ?? null,
        error: res.error ? { code: res.error.code, message: res.error.message } : null,
      };
    }, MAX_ROWS_REPORTE),
    paginarConsulta<VentaItemReporteRow>(async (from, to) => {
      let query = supabase
        .from("venta_items")
        .select("id, nombre_producto, cantidad, subtotal, precio_costo, ventas!inner(created_at, estado, tenant_id)")
        .eq("tenant_id", ctx.tenantId)
        .eq("ventas.tenant_id", ctx.tenantId)
        .eq("ventas.estado", "completada");

      if (periodo.desdeIso) query = query.gte("ventas.created_at", periodo.desdeIso);
      if (periodo.hastaIso) query = query.lt("ventas.created_at", periodo.hastaIso);

      const res = await query.order("id", { ascending: true }).range(from, to);

      return {
        data: (res.data as VentaItemReporteRow[] | null) ?? null,
        error: res.error ? { code: res.error.code, message: res.error.message } : null,
      };
    }, MAX_ROWS_REPORTE),
  ]);

  const queryError = ventasPag.error ?? itemsPag.error;
  if (queryError) {
    return reporteVacio(periodo, ctx.negocioNombre, queryError.message);
  }

  const horas = Array<number>(24).fill(0);
  const resumenPagos = resumenPagosVacio();
  const ventasCompletadas: { created_at: string; total: number }[] = [];
  let total = 0;
  let cantidadVentas = 0;
  let cantidadAnuladas = 0;
  let totalAnuladas = 0;

  for (const v of ventasPag.rows) {
    const monto = Number(v.total) || 0;
    if (v.estado === "anulada") {
      cantidadAnuladas += 1;
      totalAnuladas += monto;
      continue;
    }
    if (v.estado !== "completada") continue;

    const h = horaAR(v.created_at);
    horas[h] += monto;
    acumularMetodoPago(resumenPagos, v.metodo_pago, monto);
    total += monto;
    cantidadVentas += 1;
    ventasCompletadas.push({ created_at: v.created_at, total: monto });
  }

  const unidades = new Map<string, number>();
  const ganancia = new Map<string, number>();
  let gananciaBruta = 0;

  for (const it of itemsPag.rows) {
    const cant = Number(it.cantidad) || 0;
    const sub = Number(it.subtotal) || 0;
    const costo = Number(it.precio_costo) || 0;
    const g = sub - costo * cant;

    unidades.set(it.nombre_producto, (unidades.get(it.nombre_producto) ?? 0) + cant);
    ganancia.set(it.nombre_producto, (ganancia.get(it.nombre_producto) ?? 0) + g);
    gananciaBruta += g;
  }

  const top = (m: Map<string, number>) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);

  const pagos: Record<MetodoPago, number> = {
    efectivo: resumenPagos.efectivo.total,
    mercadopago: resumenPagos.mercadopago.total,
    tarjeta: resumenPagos.tarjeta.total,
    cuenta_corriente: resumenPagos.cuenta_corriente.total,
  };
  const pagosCantidad: Record<MetodoPago, number> = {
    efectivo: resumenPagos.efectivo.cantidad,
    mercadopago: resumenPagos.mercadopago.cantidad,
    tarjeta: resumenPagos.tarjeta.cantidad,
    cuenta_corriente: resumenPagos.cuenta_corriente.cantidad,
  };

  const ultimaVentaAt =
    cantidadVentas === 0 ? await obtenerUltimaVentaAt(supabase, ctx.tenantId) : null;

  return {
    total,
    horas,
    pagos,
    topUnidades: top(unidades),
    topRentabilidad: top(ganancia),
    periodo,
    negocioNombre: ctx.negocioNombre,
    cantidadVentas,
    ticketPromedio: cantidadVentas > 0 ? total / cantidadVentas : 0,
    cantidadAnuladas,
    totalAnuladas,
    gananciaBruta,
    pagosCantidad,
    evolucion: construirEvolucion(ventasCompletadas, periodo),
    ultimaVentaAt,
    truncado: ventasPag.truncado || itemsPag.truncado,
  };
}
