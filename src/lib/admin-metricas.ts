export type MonedaSaas = "ARS" | "USD";

const PAGOS_APROBADOS = new Set([
  "aprobado",
  "approved",
  "completed",
  "llave_en_mano_aprobado",
]);

export function esPagoSuscripcionAprobado(estado?: string | null): boolean {
  return PAGOS_APROBADOS.has((estado ?? "").toLowerCase().trim());
}

/**
 * Clasifica la moneda de una suscripción SaaS.
 * Prioriza el campo `moneda`, pero también detecta `proveedor = "paypal"` para
 * evitar que suscripciones legacy de PayPal con `moneda` vacía o heredada como
 * `"ARS"` se contabilicen en pesos.
 */
export function normalizarMonedaSuscripcion(
  moneda?: string | null,
  proveedor?: string | null
): MonedaSaas {
  const m = (moneda ?? "").trim().toUpperCase();
  const prov = (proveedor ?? "").trim().toLowerCase();
  if (m === "USD" || prov === "paypal") return "USD";
  return "ARS";
}

/**
 * Clasifica la moneda de un pago histórico de suscripción.
 * Preserva pagos previos en ARS (por ejemplo, de Mercado Pago) aunque el
 * comercio haya migrado posteriormente a PayPal.
 */
export function normalizarMonedaPago(
  pago: { moneda?: string | null; proveedor_pago_id?: string | null },
  sub?: { moneda?: string | null; proveedor?: string | null } | null
): MonedaSaas {
  const m = (pago.moneda ?? "").trim().toUpperCase();
  const pid = (pago.proveedor_pago_id ?? "").trim().toLowerCase();

  if (m === "USD") return "USD";
  if (pid.startsWith("pp_")) return "USD";
  if (!m && sub && normalizarMonedaSuscripcion(sub.moneda, sub.proveedor) === "USD") {
    return "USD";
  }
  return "ARS";
}

export interface MetricasSaas {
  abonos_estimados_mensuales_ars: number;
  abonos_estimados_mensuales_usd: number;
  abonos_activos_ars_count: number;
  abonos_activos_usd_count: number;
  ingresos_cobrados_ars: number;
  ingresos_cobrados_usd: number;
  pagos_aprobados_count: number;
  pagos_aprobados_ars_count: number;
  pagos_aprobados_usd_count: number;
}

export function calcularMetricasSaas(params: {
  suscripcionesActivas: Array<{
    precio: number | string | null;
    moneda: string | null;
    proveedor: string | null;
  }>;
  pagos: Array<{
    suscripcion_id: string;
    proveedor_pago_id: string | null;
    monto: number | string;
    moneda: string | null;
    estado: string;
  }>;
  suscripcionesPorId?: Map<string, { moneda: string | null; proveedor: string | null }>;
}): MetricasSaas {
  let abonosEstimadosMensualesArs = 0;
  let abonosEstimadosMensualesUsd = 0;
  let abonosActivosArsCount = 0;
  let abonosActivosUsdCount = 0;

  for (const s of params.suscripcionesActivas) {
    const precio = Number(s.precio) || 0;
    const moneda = normalizarMonedaSuscripcion(s.moneda, s.proveedor);
    if (moneda === "USD") {
      abonosEstimadosMensualesUsd += precio;
      abonosActivosUsdCount += 1;
    } else {
      abonosEstimadosMensualesArs += precio;
      abonosActivosArsCount += 1;
    }
  }

  let ingresosCobradosArs = 0;
  let ingresosCobradosUsd = 0;
  let pagosAprobadosCount = 0;
  let pagosAprobadosArsCount = 0;
  let pagosAprobadosUsdCount = 0;

  for (const p of params.pagos) {
    if (!esPagoSuscripcionAprobado(p.estado)) continue;
    const monto = Number(p.monto) || 0;
    const sub = params.suscripcionesPorId?.get(p.suscripcion_id);
    const moneda = normalizarMonedaPago(p, sub);
    pagosAprobadosCount += 1;
    if (moneda === "USD") {
      ingresosCobradosUsd += monto;
      pagosAprobadosUsdCount += 1;
    } else {
      ingresosCobradosArs += monto;
      pagosAprobadosArsCount += 1;
    }
  }

  return {
    abonos_estimados_mensuales_ars: abonosEstimadosMensualesArs,
    abonos_estimados_mensuales_usd: abonosEstimadosMensualesUsd,
    abonos_activos_ars_count: abonosActivosArsCount,
    abonos_activos_usd_count: abonosActivosUsdCount,
    ingresos_cobrados_ars: ingresosCobradosArs,
    ingresos_cobrados_usd: ingresosCobradosUsd,
    pagos_aprobados_count: pagosAprobadosCount,
    pagos_aprobados_ars_count: pagosAprobadosArsCount,
    pagos_aprobados_usd_count: pagosAprobadosUsdCount,
  };
}

export function tieneRegistrosUsd(
  m: Pick<
    MetricasSaas,
    | "abonos_estimados_mensuales_usd"
    | "abonos_activos_usd_count"
    | "ingresos_cobrados_usd"
    | "pagos_aprobados_usd_count"
  >
): boolean {
  return (
    m.abonos_activos_usd_count > 0 ||
    m.abonos_estimados_mensuales_usd > 0 ||
    m.pagos_aprobados_usd_count > 0 ||
    m.ingresos_cobrados_usd > 0
  );
}
