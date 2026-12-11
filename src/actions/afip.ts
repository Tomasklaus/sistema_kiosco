"use server";

import { createClient } from "@/lib/supabase/server";
import {
  AFIP_CONFIG_PUBLIC_COLUMNS,
  aConfigPublica,
  esErrorMigracionPendiente,
  obtenerAfipConfigPrivada,
  obtenerContextoAfip,
} from "@/lib/afip/client";
import {
  resolverPeriodo,
  type PeriodoParams,
  type PeriodoResuelto,
  type RangoPeriodo,
} from "@/lib/fechas";
import {
  calcularResumenHistorial,
  MAX_ROWS_HISTORIAL,
  obtenerUltimaVentaAt,
  paginarConsulta,
  resumenHistorialVacio,
} from "@/lib/ventas-consulta";
import { formatCantidadResumen } from "@/lib/utils";
import type {
  AfipConfigPublic,
  AfipStatus,
  MetodoPago,
  ResumenHistorialVentas,
  TicketFiscalData,
  VentaHistorialRow,
} from "@/types";

export type RangoVentasId = RangoPeriodo;

/**
 * Devuelve la configuración fiscal pública del comercio actual (nunca expone certificados).
 * Tolerante si aún no se aplicó la migración 0014 o falta SUPABASE_SERVICE_ROLE_KEY.
 */
export async function obtenerConfigAfipPublica(): Promise<AfipConfigPublic | null> {
  const ctx = await obtenerContextoAfip();
  if (!ctx) return null;

  try {
    const { row, migrado } = await obtenerAfipConfigPrivada(ctx.tenantId);
    if (!migrado) return null;
    return aConfigPublica(row);
  } catch {
    // Fallback con RLS de solo lectura sobre columnas públicas
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("afip_configs")
      .select(AFIP_CONFIG_PUBLIC_COLUMNS)
      .eq("tenant_id", ctx.tenantId)
      .maybeSingle();

    if (error || !data) return null;
    const raw = data as unknown as Omit<AfipConfigPublic, "has_cert" | "has_key">;
    return {
      ...raw,
      has_cert: false,
      has_key: false,
    };
  }
}

/**
 * Obtiene toda la información necesaria para mostrar o imprimir el ticket / factura
 * (formato térmico 80mm o PDF A4) de una venta del comercio actual.
 */
export async function obtenerComprobanteVenta(
  ventaId: string,
): Promise<TicketFiscalData | null> {
  const ctx = await obtenerContextoAfip();
  if (!ctx || !ventaId) return null;

  const supabase = await createClient();

  const [ventaRes, itemsResRaw, afipConfig] = await Promise.all([
    supabase
      .from("ventas")
      .select(
        "id, created_at, total, metodo_pago, monto_recibido, vuelto, estado, afip_status, tipo_comprobante, punto_venta, numero_comprobante, cae, cae_vencimiento, qr_data, afip_error, receptor_doc_tipo, receptor_doc_nro, receptor_condicion_iva, afip_emitted_at",
      )
      .eq("id", ventaId)
      .eq("tenant_id", ctx.tenantId)
      .maybeSingle(),
    supabase
      .from("venta_items")
      .select("nombre_producto, cantidad, precio_unitario, subtotal, combo_componentes")
      .eq("venta_id", ventaId)
      .order("nombre_producto"),
    obtenerConfigAfipPublica(),
  ]);

  let itemsRes = itemsResRaw;
  if (itemsRes.error && esErrorMigracionPendiente(itemsRes.error)) {
    itemsRes = (await supabase
      .from("venta_items")
      .select("nombre_producto, cantidad, precio_unitario, subtotal")
      .eq("venta_id", ventaId)
      .order("nombre_producto")) as typeof itemsResRaw;
  }

  let v = ventaRes.data as Record<string, unknown> | null;
  if (ventaRes.error && esErrorMigracionPendiente(ventaRes.error)) {
    const fallback = await supabase
      .from("ventas")
      .select("id, created_at, total, metodo_pago, monto_recibido, vuelto, estado")
      .eq("id", ventaId)
      .eq("tenant_id", ctx.tenantId)
      .maybeSingle();
    v = fallback.data as Record<string, unknown> | null;
  }

  if (!v) return null;

  const items = ((itemsRes.data ?? []) as Array<Record<string, unknown>>).map((it) => {
    const rawComp = Array.isArray(it.combo_componentes)
      ? (it.combo_componentes as Array<Record<string, unknown>>)
      : null;
    const componentes = rawComp?.length
      ? rawComp.map((c) => ({
          nombre: String(c.nombre ?? "Producto"),
          cantidad_por_combo: Number(c.cantidad_por_combo ?? 1),
          cantidad_total: Number(c.cantidad_total ?? 1),
          unidad_venta: (c.unidad_venta === "kg" ? "kg" : "unit") as "unit" | "kg",
        }))
      : undefined;
    return {
      nombre_producto: String(it.nombre_producto ?? "Producto"),
      cantidad: Number(it.cantidad ?? 1),
      precio_unitario: Number(it.precio_unitario ?? 0),
      subtotal: Number(it.subtotal ?? 0),
      ...(componentes ? { componentes } : {}),
    };
  });

  return {
    venta_id: String(v.id),
    created_at: String(v.created_at),
    total: Number(v.total ?? 0),
    metodo_pago: v.metodo_pago as MetodoPago,
    monto_recibido: v.monto_recibido !== null && v.monto_recibido !== undefined ? Number(v.monto_recibido) : null,
    vuelto: v.vuelto !== null && v.vuelto !== undefined ? Number(v.vuelto) : null,
    estado_venta: (v.estado as "completada" | "anulada") ?? "completada",
    items,
    emisor: {
      nombre_negocio: ctx.negocioNombre,
      razon_social: afipConfig?.razon_social ?? null,
      cuit: afipConfig?.cuit ?? null,
      condicion_iva: afipConfig?.condicion_iva ?? null,
      domicilio_comercial: afipConfig?.domicilio_comercial ?? null,
      ingresos_brutos: afipConfig?.ingresos_brutos ?? null,
      inicio_actividades: afipConfig?.inicio_actividades ?? null,
      environment: afipConfig?.environment ?? null,
    },
    fiscal: {
      afip_status: ((v.afip_status as AfipStatus | undefined) ?? "none") as AfipStatus,
      tipo_comprobante: v.tipo_comprobante != null ? Number(v.tipo_comprobante) : null,
      punto_venta: v.punto_venta != null ? Number(v.punto_venta) : null,
      numero_comprobante: v.numero_comprobante != null ? Number(v.numero_comprobante) : null,
      cae: (v.cae as string | null | undefined) ?? null,
      cae_vencimiento: (v.cae_vencimiento as string | null | undefined) ?? null,
      qr_data: (v.qr_data as string | null | undefined) ?? null,
      afip_error: (v.afip_error as string | null | undefined) ?? null,
      receptor_doc_tipo: v.receptor_doc_tipo != null ? Number(v.receptor_doc_tipo) : null,
      receptor_doc_nro: (v.receptor_doc_nro as string | null | undefined) ?? null,
      receptor_condicion_iva: v.receptor_condicion_iva != null ? Number(v.receptor_condicion_iva) : null,
      afip_emitted_at: (v.afip_emitted_at as string | null | undefined) ?? null,
    },
  };
}

function mapearVentasHistorial(
  filasRaw: Array<Record<string, unknown>>,
  nombres: Map<string, string>,
): VentaHistorialRow[] {
  return filasRaw.map((v) => {
    const cli = v.clientes as { nombre?: string } | null;
    const items = (v.venta_items as Array<{ nombre_producto: string; cantidad: number }> | null) ?? [];
    const resumenItems = items
      .slice(0, 3)
      .map((it) => `${it.nombre_producto} ×${formatCantidadResumen(Number(it.cantidad))}`)
      .join(", ");
    const extra = items.length > 3 ? ` (+${items.length - 3})` : "";

    return {
      id: String(v.id),
      created_at: String(v.created_at),
      total: Number(v.total ?? 0),
      metodo_pago: v.metodo_pago as MetodoPago,
      estado: (v.estado as "completada" | "anulada") ?? "completada",
      usuario: nombres.get(String(v.usuario_id)) ?? "Usuario",
      cliente: cli?.nombre ?? null,
      items_resumen: items.length ? `${resumenItems}${extra}` : "Sin detalle",
      cantidad_items: items.length,
      afip_status: ((v.afip_status as AfipStatus | undefined) ?? "none") as AfipStatus,
      tipo_comprobante: v.tipo_comprobante != null ? Number(v.tipo_comprobante) : null,
      punto_venta: v.punto_venta != null ? Number(v.punto_venta) : null,
      numero_comprobante: v.numero_comprobante != null ? Number(v.numero_comprobante) : null,
      cae: (v.cae as string | null | undefined) ?? null,
      cae_vencimiento: (v.cae_vencimiento as string | null | undefined) ?? null,
      qr_data: (v.qr_data as string | null | undefined) ?? null,
      afip_error: (v.afip_error as string | null | undefined) ?? null,
      receptor_doc_tipo: v.receptor_doc_tipo != null ? Number(v.receptor_doc_tipo) : null,
      receptor_doc_nro: (v.receptor_doc_nro as string | null | undefined) ?? null,
      receptor_condicion_iva:
        v.receptor_condicion_iva != null ? Number(v.receptor_condicion_iva) : null,
    };
  });
}

function rangoUuidDesdePrefijo(hex: string): { minUuid: string; maxUuid: string } {
  const fmt = (s: string) =>
    `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
  return {
    minUuid: fmt(hex.padEnd(32, "0")),
    maxUuid: fmt(hex.padEnd(32, "f")),
  };
}

/**
 * Busca ventas en TODO el historial del comercio (sin restringir al período
 * visible) por número de referencia (#XXXXXXXX o UUID), comprobante, CAE,
 * producto, cliente u operador.
 */
export async function buscarVentasGlobal(
  termino: string,
  metodoPago: MetodoPago | "todos" = "todos",
): Promise<{ ventas: VentaHistorialRow[]; error?: string }> {
  const ctx = await obtenerContextoAfip();
  if (!ctx) {
    return { ventas: [], error: "No autenticado" };
  }

  const term = termino.trim().toLowerCase();
  if (!term) return { ventas: [] };
  const termRef = term.replace(/^#/, "").replace(/-/g, "");
  const esPrefijoHex = /^[0-9a-f]{4,32}$/.test(termRef);

  const supabase = await createClient();
  const colsFull =
    "id, created_at, total, metodo_pago, estado, usuario_id, afip_status, tipo_comprobante, punto_venta, numero_comprobante, cae, cae_vencimiento, qr_data, afip_error, receptor_doc_tipo, receptor_doc_nro, receptor_condicion_iva, clientes(nombre), venta_items(nombre_producto, cantidad)";
  const colsBase =
    "id, created_at, total, metodo_pago, estado, usuario_id, clientes(nombre), venta_items(nombre_producto, cantidad)";

  const perfilesPromise = supabase
    .from("profiles")
    .select("id, nombre")
    .eq("tenant_id", ctx.tenantId);

  const ejecutarQuery = async (
    cols: string,
    rangoUuid?: { minUuid: string; maxUuid: string },
    maxRows = 3000,
  ) =>
    paginarConsulta<Record<string, unknown>>(async (from, to) => {
      let q = supabase.from("ventas").select(cols).eq("tenant_id", ctx.tenantId);
      if (metodoPago !== "todos") q = q.eq("metodo_pago", metodoPago);
      if (rangoUuid) q = q.gte("id", rangoUuid.minUuid).lte("id", rangoUuid.maxUuid);
      const res = await q
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);
      return {
        data: (res.data as Array<Record<string, unknown>> | null) ?? null,
        error: res.error ? { code: res.error.code, message: res.error.message } : null,
      };
    }, maxRows);

  const consultarConFallback = async (
    rangoUuid?: { minUuid: string; maxUuid: string },
    maxRows = 3000,
  ) => {
    const res = await ejecutarQuery(colsFull, rangoUuid, maxRows);
    if (res.error && esErrorMigracionPendiente(res.error)) {
      return ejecutarQuery(colsBase, rangoUuid, maxRows);
    }
    return res;
  };

  let filasRaw: Array<Record<string, unknown>> = [];
  let queryError: string | undefined;

  if (esPrefijoHex) {
    const direct = await consultarConFallback(rangoUuidDesdePrefijo(termRef), 200);
    if (direct.error) {
      queryError = direct.error.message;
    } else {
      filasRaw = direct.rows;
    }
  }

  // Si no era prefijo hex o no hubo coincidencia al inicio del UUID, buscamos en
  // todo el historial reciente (productos, clientes, CAE, comprobante o parte media del UUID).
  if (!queryError && filasRaw.length === 0) {
    const general = await consultarConFallback(undefined, 3000);
    if (general.error) {
      queryError = general.error.message;
    } else {
      filasRaw = general.rows;
    }
  }

  const perfilesRes = await perfilesPromise;
  if (queryError) {
    return { ventas: [], error: queryError };
  }

  const nombres = new Map(
    ((perfilesRes.data ?? []) as Array<{ id: string; nombre: string | null }>).map((p) => [
      p.id,
      p.nombre || "Usuario",
    ]),
  );

  const todas = mapearVentasHistorial(filasRaw, nombres);
  const { formatearComprobante } = await import("@/lib/afip/fiscal");

  const filtradas = todas.filter((v) => {
    const comp =
      v.punto_venta && v.numero_comprobante
        ? formatearComprobante(v.punto_venta, v.numero_comprobante).toLowerCase()
        : "";
    const idSinGuiones = v.id.replace(/-/g, "").toLowerCase();
    return (
      v.items_resumen.toLowerCase().includes(term) ||
      v.usuario.toLowerCase().includes(term) ||
      (v.cliente ?? "").toLowerCase().includes(term) ||
      (v.cae ?? "").toLowerCase().includes(term) ||
      comp.includes(term) ||
      (termRef.length > 0 && idSinGuiones.includes(termRef))
    );
  });

  return { ventas: filtradas };
}

/**
 * Lista el historial de ventas del comercio con su estado fiscal AFIP/ARCA,
 * paginado sin truncamientos silenciosos y con zona horaria Argentina.
 */
export async function listarHistorialVentas(
  params: PeriodoParams | RangoPeriodo = "mes",
): Promise<{
  ventas: VentaHistorialRow[];
  resumen: ResumenHistorialVentas;
  periodo: PeriodoResuelto;
  negocioNombre: string;
  afipHabilitado: boolean;
  migrado: boolean;
  truncado: boolean;
  ultimaVentaAt: string | null;
  error?: string;
}> {
  const periodo = resolverPeriodo(params, "mes");
  const ctx = await obtenerContextoAfip();
  if (!ctx) {
    return {
      ventas: [],
      resumen: resumenHistorialVacio(),
      periodo,
      negocioNombre: "Mi Kiosko Stock",
      afipHabilitado: false,
      migrado: true,
      truncado: false,
      ultimaVentaAt: null,
      error: "No autenticado",
    };
  }

  const supabase = await createClient();

  const consultarVentas = (columnas: string) =>
    paginarConsulta<Record<string, unknown>>(async (from, to) => {
      let query = supabase
        .from("ventas")
        .select(columnas)
        .eq("tenant_id", ctx.tenantId);

      if (periodo.desdeIso) query = query.gte("created_at", periodo.desdeIso);
      if (periodo.hastaIso) query = query.lt("created_at", periodo.hastaIso);

      const res = await query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);

      return {
        data: (res.data as Array<Record<string, unknown>> | null) ?? null,
        error: res.error ? { code: res.error.code, message: res.error.message } : null,
      };
    }, MAX_ROWS_HISTORIAL);

  const [ventasPag, perfilesRes, afipConfig] = await Promise.all([
    consultarVentas(
      "id, created_at, total, metodo_pago, estado, usuario_id, afip_status, tipo_comprobante, punto_venta, numero_comprobante, cae, cae_vencimiento, qr_data, afip_error, receptor_doc_tipo, receptor_doc_nro, receptor_condicion_iva, clientes(nombre), venta_items(nombre_producto, cantidad)",
    ),
    supabase.from("profiles").select("id, nombre").eq("tenant_id", ctx.tenantId),
    obtenerConfigAfipPublica(),
  ]);

  let filasRaw = ventasPag.rows;
  let truncado = ventasPag.truncado;
  let migrado = true;

  if (ventasPag.error) {
    if (esErrorMigracionPendiente(ventasPag.error)) {
      migrado = false;
      const fallback = await consultarVentas(
        "id, created_at, total, metodo_pago, estado, usuario_id, clientes(nombre), venta_items(nombre_producto, cantidad)",
      );
      if (fallback.error) {
        return {
          ventas: [],
          resumen: resumenHistorialVacio(),
          periodo,
          negocioNombre: ctx.negocioNombre,
          afipHabilitado: false,
          migrado: false,
          truncado: false,
          ultimaVentaAt: null,
          error: fallback.error.message,
        };
      }
      filasRaw = fallback.rows;
      truncado = fallback.truncado;
    } else {
      return {
        ventas: [],
        resumen: resumenHistorialVacio(),
        periodo,
        negocioNombre: ctx.negocioNombre,
        afipHabilitado: Boolean(afipConfig?.enabled),
        migrado: true,
        truncado: false,
        ultimaVentaAt: null,
        error: ventasPag.error.message,
      };
    }
  }

  const nombres = new Map(
    ((perfilesRes.data ?? []) as Array<{ id: string; nombre: string | null }>).map((p) => [
      p.id,
      p.nombre || "Usuario",
    ]),
  );

  const ventas = mapearVentasHistorial(filasRaw, nombres);

  const resumen = calcularResumenHistorial(ventas);
  const ultimaVentaAt =
    ventas.length === 0 ? await obtenerUltimaVentaAt(supabase, ctx.tenantId) : null;

  return {
    ventas,
    resumen,
    periodo,
    negocioNombre: ctx.negocioNombre,
    afipHabilitado: Boolean(afipConfig?.enabled),
    migrado,
    truncado,
    ultimaVentaAt,
  };
}
