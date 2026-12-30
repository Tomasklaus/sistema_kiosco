import assert from "node:assert/strict";
import test from "node:test";
import {
  calcularMetricasSaas,
  esPagoSuscripcionAprobado,
  normalizarMonedaPago,
  normalizarMonedaSuscripcion,
  tieneRegistrosUsd,
} from "../src/lib/admin-metricas.ts";
import { formatUSD } from "../src/lib/utils.ts";

test("caso sin USD: solo suscripciones y pagos en ARS mantiene USD en 0 y oculta bloque USD", () => {
  const res = calcularMetricasSaas({
    suscripcionesActivas: [
      { precio: 20000, moneda: "ARS", proveedor: "mercadopago" },
      { precio: 15000, moneda: null, proveedor: "manual" },
    ],
    pagos: [
      {
        suscripcion_id: "sub-1",
        proveedor_pago_id: "mp_1001",
        monto: 20000,
        moneda: "ARS",
        estado: "aprobado",
      },
      {
        suscripcion_id: "sub-2",
        proveedor_pago_id: "mp_1002",
        monto: 40000,
        moneda: "ars",
        estado: "llave_en_mano_aprobado",
      },
    ],
  });

  assert.equal(res.abonos_estimados_mensuales_ars, 35000);
  assert.equal(res.abonos_activos_ars_count, 2);
  assert.equal(res.ingresos_cobrados_ars, 60000);
  assert.equal(res.pagos_aprobados_ars_count, 2);

  assert.equal(res.abonos_estimados_mensuales_usd, 0);
  assert.equal(res.abonos_activos_usd_count, 0);
  assert.equal(res.ingresos_cobrados_usd, 0);
  assert.equal(res.pagos_aprobados_usd_count, 0);
  assert.equal(res.pagos_aprobados_count, 2);
  assert.equal(tieneRegistrosUsd(res), false);
});

test("caso con USD (PayPal + MercadoPago mixto): separa ARS y USD sin mezclar ni convertir", () => {
  const res = calcularMetricasSaas({
    suscripcionesActivas: [
      { precio: 20000, moneda: "ARS", proveedor: "mercadopago" },
      { precio: 20, moneda: "USD", proveedor: "paypal" },
      { precio: 25, moneda: "USD", proveedor: "paypal" },
    ],
    pagos: [
      {
        suscripcion_id: "sub-mp",
        proveedor_pago_id: "mp_2001",
        monto: 20000,
        moneda: "ARS",
        estado: "approved",
      },
      {
        suscripcion_id: "sub-pp-1",
        proveedor_pago_id: "pp_sub_I-123",
        monto: 20,
        moneda: "USD",
        estado: "completed",
      },
      {
        suscripcion_id: "sub-pp-2",
        proveedor_pago_id: "pp_999",
        monto: 25,
        moneda: "usd",
        estado: "aprobado",
      },
    ],
  });

  assert.equal(res.abonos_estimados_mensuales_ars, 20000);
  assert.equal(res.abonos_activos_ars_count, 1);
  assert.equal(res.ingresos_cobrados_ars, 20000);
  assert.equal(res.pagos_aprobados_ars_count, 1);

  assert.equal(res.abonos_estimados_mensuales_usd, 45);
  assert.equal(res.abonos_activos_usd_count, 2);
  assert.equal(res.ingresos_cobrados_usd, 45);
  assert.equal(res.pagos_aprobados_usd_count, 2);

  assert.equal(res.pagos_aprobados_count, 3);
  assert.equal(tieneRegistrosUsd(res), true);
});

test("caso PayPal legacy con moneda ARS o null se contabiliza en USD y no en ARS", () => {
  assert.equal(normalizarMonedaSuscripcion("ARS", "paypal"), "USD");
  assert.equal(normalizarMonedaSuscripcion(null, "paypal"), "USD");
  assert.equal(normalizarMonedaSuscripcion("ars", "mercadopago"), "ARS");

  assert.equal(
    normalizarMonedaPago({ moneda: "ARS", proveedor_pago_id: "pp_legacy_1" }, null),
    "USD"
  );
  assert.equal(
    normalizarMonedaPago({ moneda: null, proveedor_pago_id: "PP_UPPER" }, null),
    "USD"
  );

  const subMap = new Map([["sub-legacy", { moneda: "ARS", proveedor: "paypal" }]]);
  const res = calcularMetricasSaas({
    suscripcionesActivas: [{ precio: 20, moneda: "ARS", proveedor: "paypal" }],
    pagos: [
      {
        suscripcion_id: "sub-legacy",
        proveedor_pago_id: "pp_sub_legacy",
        monto: 20,
        moneda: "ARS",
        estado: "aprobado",
      },
      {
        suscripcion_id: "sub-legacy",
        proveedor_pago_id: null,
        monto: 15,
        moneda: null,
        estado: "aprobado",
      },
    ],
    suscripcionesPorId: subMap,
  });

  assert.equal(res.abonos_estimados_mensuales_ars, 0);
  assert.equal(res.abonos_activos_ars_count, 0);
  assert.equal(res.ingresos_cobrados_ars, 0);
  assert.equal(res.pagos_aprobados_ars_count, 0);

  assert.equal(res.abonos_estimados_mensuales_usd, 20);
  assert.equal(res.abonos_activos_usd_count, 1);
  assert.equal(res.ingresos_cobrados_usd, 35);
  assert.equal(res.pagos_aprobados_usd_count, 2);
  assert.equal(tieneRegistrosUsd(res), true);
});

test("solo pago histórico USD o solo suscripción activa USD activan tieneRegistrosUsd", () => {
  const soloPagoUsd = calcularMetricasSaas({
    suscripcionesActivas: [{ precio: 20000, moneda: "ARS", proveedor: "mercadopago" }],
    pagos: [
      {
        suscripcion_id: "sub-hist",
        proveedor_pago_id: "pp_old",
        monto: 20,
        moneda: "USD",
        estado: "aprobado",
      },
    ],
  });
  assert.equal(soloPagoUsd.abonos_activos_usd_count, 0);
  assert.equal(soloPagoUsd.pagos_aprobados_usd_count, 1);
  assert.equal(tieneRegistrosUsd(soloPagoUsd), true);

  const soloSubUsd = calcularMetricasSaas({
    suscripcionesActivas: [{ precio: 20, moneda: "USD", proveedor: "paypal" }],
    pagos: [
      {
        suscripcion_id: "sub-ars",
        proveedor_pago_id: "mp_1",
        monto: 20000,
        moneda: "ARS",
        estado: "aprobado",
      },
    ],
  });
  assert.equal(soloSubUsd.abonos_activos_usd_count, 1);
  assert.equal(soloSubUsd.pagos_aprobados_usd_count, 0);
  assert.equal(tieneRegistrosUsd(soloSubUsd), true);
});

test("comercio migrado de MP (ARS) a PayPal (USD) preserva pago histórico en ARS", () => {
  const subMap = new Map([["sub-migrada", { moneda: "USD", proveedor: "paypal" }]]);
  const res = calcularMetricasSaas({
    suscripcionesActivas: [{ precio: 20, moneda: "USD", proveedor: "paypal" }],
    pagos: [
      {
        suscripcion_id: "sub-migrada",
        proveedor_pago_id: "mp_previo",
        monto: 20000,
        moneda: "ARS",
        estado: "aprobado",
      },
      {
        suscripcion_id: "sub-migrada",
        proveedor_pago_id: "pp_nuevo",
        monto: 20,
        moneda: "USD",
        estado: "aprobado",
      },
    ],
    suscripcionesPorId: subMap,
  });

  assert.equal(res.abonos_estimados_mensuales_ars, 0);
  assert.equal(res.abonos_estimados_mensuales_usd, 20);
  assert.equal(res.ingresos_cobrados_ars, 20000);
  assert.equal(res.pagos_aprobados_ars_count, 1);
  assert.equal(res.ingresos_cobrados_usd, 20);
  assert.equal(res.pagos_aprobados_usd_count, 1);
  assert.equal(tieneRegistrosUsd(res), true);
});

test("excluye pagos no aprobados y formatUSD formatea en es-AR", () => {
  assert.equal(esPagoSuscripcionAprobado("pending"), false);
  assert.equal(esPagoSuscripcionAprobado("rejected"), false);
  assert.equal(esPagoSuscripcionAprobado("aprobado"), true);
  assert.equal(esPagoSuscripcionAprobado("approved"), true);
  assert.equal(esPagoSuscripcionAprobado("completed"), true);
  assert.equal(esPagoSuscripcionAprobado("llave_en_mano_aprobado"), true);

  const res = calcularMetricasSaas({
    suscripcionesActivas: [],
    pagos: [
      {
        suscripcion_id: "sub-1",
        proveedor_pago_id: "pp_pend",
        monto: 20,
        moneda: "USD",
        estado: "pending",
      },
      {
        suscripcion_id: "sub-1",
        proveedor_pago_id: "mp_rej",
        monto: 20000,
        moneda: "ARS",
        estado: "rejected",
      },
    ],
  });

  assert.equal(res.pagos_aprobados_count, 0);
  assert.equal(res.ingresos_cobrados_ars, 0);
  assert.equal(res.ingresos_cobrados_usd, 0);
  assert.equal(tieneRegistrosUsd(res), false);

  assert.equal(formatUSD(20), "US$20,00");
  assert.equal(formatUSD(1250.5), "US$1.250,50");
});
