"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createStrictAdminClient, isServiceRoleConfigured } from "@/lib/supabase/admin";
import {
  calcularMetricasSaas,
  esPagoSuscripcionAprobado,
  normalizarMonedaPago,
  normalizarMonedaSuscripcion,
} from "@/lib/admin-metricas";
import {
  calcularEstadoSuscripcion,
  type EstadoVigencia,
} from "@/lib/suscripcion";
import type { ActionResult, RolUsuario } from "@/types";
import type { EstadoSuscripcion } from "@/actions/configuracion";

const SUPERADMIN_EMAILS = [
  "tomasklaus17@gmail.com",
  ...(process.env.ADMIN_EMAILS
    ? process.env.ADMIN_EMAILS.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean)
    : []),
];

const PAGE_SIZE = 1000;

export type EstadoEfectivoTenant =
  | "activa"
  | "prueba"
  | "vencida"
  | "pausada"
  | "suspendido";

export interface AdminResumen {
  negocios: number;
  comercios_operativos: number;
  comercios_inactivos: number;
  usuarios: number;
  nuevos_7d: number;
  activos_7d: number;
  ventas_total: number;
  monto_total: number;
  ventas_mes: number;
  monto_mes: number;
  ventas_30d: number;
  monto_30d: number;
  ticket_promedio: number;
  porcentaje_activos: number;
  abonos_estimados_mensuales_ars: number;
  abonos_estimados_mensuales_usd: number;
  abonos_activos_ars_count: number;
  abonos_activos_usd_count: number;
  ingresos_cobrados_ars: number;
  ingresos_cobrados_usd: number;
  pagos_aprobados_count: number;
  pagos_aprobados_ars_count: number;
  pagos_aprobados_usd_count: number;
  desglose_pagos: Record<string, { cantidad: number; monto: number }>;
  desglose_suscripciones: {
    activa: number;
    prueba: number;
    vencida: number;
    pausada: number;
    suspendido: number;
  };
}

export interface AdminUltimoPago {
  fecha: string;
  monto: number;
  moneda: string;
  estado: string;
}

export interface AdminTenant {
  id: string;
  nombre: string;
  activo: boolean;
  created_at: string;
  updated_at: string | null;
  owner_email?: string | null;
  owner_nombre?: string | null;
  usuarios: number;
  productos: number;
  ventas: number;
  monto: number;
  ventas_mes: number;
  monto_mes: number;
  ultima_venta: string | null;
  ultima_actividad: string | null;
  estado_efectivo: EstadoEfectivoTenant;
  vigencia: EstadoVigencia;
  dias_gracia_restantes: number;
  suscripcion_id?: string | null;
  suscripcion_estado?: EstadoSuscripcion;
  suscripcion_plan?: string;
  suscripcion_proveedor?: string;
  suscripcion_precio: number;
  suscripcion_moneda: string;
  suscripcion_fecha_fin?: string | null;
  dias_restantes: number;
  ultimo_pago: AdminUltimoPago | null;
  metodos_pago_activos?: Record<string, boolean>;
  miembros?: { id: string; nombre: string | null; email: string | null; rol: string; activo: boolean }[];
}

export interface AdminUsuario {
  id: string;
  email: string | null;
  nombre: string | null;
  rol: RolUsuario;
  activo: boolean;
  tenant_id: string;
  tenant_nombre: string;
  created_at: string;
  es_superadmin: boolean;
}

export interface AdminDia {
  dia: string;
  ventas: number;
  monto: number;
  nuevos_negocios: number;
}

export interface AdminSaludSistema {
  supabaseOk: boolean;
  serviceRoleConfigurado: boolean;
  supabaseUrl: string;
  mercadoPagoConfigurado: boolean;
  paypalConfigurado: boolean;
  whatsappConfigurado: boolean;
  totalProductosPlataforma: number;
}

export interface PanelAdminData {
  resumen: AdminResumen;
  tenants: AdminTenant[];
  usuarios: AdminUsuario[];
  actividad: AdminDia[];
  salud: AdminSaludSistema;
  superadminActualEmail: string;
}

export type PanelAdminResult =
  | { ok: true; data: PanelAdminData }
  | { ok: false; motivo: "no_autorizado" | "error_config" | "error_db"; error: string };

interface TenantRow {
  id: string;
  nombre: string;
  activo: boolean;
  created_at: string;
  updated_at?: string | null;
  metodos_pago_activos?: Record<string, boolean> | null;
}

interface ProfileRow {
  id: string;
  tenant_id: string;
  nombre: string | null;
  email: string | null;
  rol: string;
  activo: boolean;
  created_at: string;
}

interface VentaRow {
  id: string;
  tenant_id: string;
  total: number | string;
  metodo_pago: string | null;
  estado: string;
  created_at: string;
}

interface ProductoRow {
  id: string;
  tenant_id: string;
  activo: boolean;
}

interface PlatformAdminRow {
  user_id: string;
}

interface SuscripcionRow {
  id: string;
  tenant_id: string | null;
  usuario_id: string;
  estado: string;
  proveedor: string | null;
  plan: string | null;
  precio: number | string | null;
  moneda: string | null;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  created_at: string | null;
  updated_at: string | null;
}

interface HistorialPagoRow {
  id: string;
  suscripcion_id: string;
  proveedor_pago_id: string | null;
  monto: number | string;
  moneda: string;
  estado: string;
  fecha_pago: string | null;
  created_at: string | null;
}

const argDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Argentina/Buenos_Aires",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function toArgentinaYMD(input: string | Date): string {
  const d = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return "";
  return argDateFormatter.format(d);
}

/**
 * Pagina en lotes de 1.000 filas para evitar el límite por defecto de PostgREST.
 * Lanza un error explícito si cualquier lote falla (nunca descarta errores).
 */
async function fetchAllRows<T>(
  tableLabel: string,
  buildPageQuery: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const all: T[] = [];
  let from = 0;

  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await buildPageQuery(from, to);
    if (error) {
      throw new Error(`Error consultando ${tableLabel}: ${error.message}`);
    }
    const batch = data ?? [];
    all.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return all;
}

/**
 * Determina si el usuario autenticado tiene rol de SuperAdmin de la plataforma.
 * Valida la sesión en el servidor antes de acceder a datos administrativos.
 */
export async function esPlatformAdmin(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return false;

    const email = user.email?.toLowerCase().trim();
    if (email && SUPERADMIN_EMAILS.includes(email)) {
      if (isServiceRoleConfigured()) {
        try {
          const adminClient = createStrictAdminClient();
          await adminClient
            .from("platform_admins")
            .upsert({ user_id: user.id }, { onConflict: "user_id" });
        } catch {
          // No bloquear el acceso si la tabla o el upsert falla puntualmente
        }
      }
      return true;
    }

    if (isServiceRoleConfigured()) {
      const adminClient = createStrictAdminClient();
      const { data, error } = await adminClient
        .from("platform_admins")
        .select("user_id")
        .eq("user_id", user.id)
        .maybeSingle();
      if (!error && data?.user_id) return true;
    }

    const { data } = await supabase.rpc("is_platform_admin");
    return data === true;
  } catch {
    return false;
  }
}

/**
 * Resuelve la suscripción (por tenant_id o fallback por usuario_id legacy) y el owner del tenant.
 */
async function resolverSuscripcionYOwner(
  adminClient: ReturnType<typeof createStrictAdminClient>,
  tenantId: string
): Promise<{ sub: SuscripcionRow | null; ownerId: string | null }> {
  const [{ data: subByTenant, error: subErr }, { data: perfiles, error: perfErr }] =
    await Promise.all([
      adminClient
        .from("suscripciones")
        .select("*")
        .eq("tenant_id", tenantId)
        .maybeSingle<SuscripcionRow>(),
      adminClient
        .from("profiles")
        .select("id, rol, created_at")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: true }),
    ]);

  if (subErr) throw new Error(`Error al leer suscripción: ${subErr.message}`);
  if (perfErr) throw new Error(`Error al leer perfiles del comercio: ${perfErr.message}`);

  const owner =
    (perfiles ?? []).find((p) => p.rol === "owner") ??
    (perfiles ?? [])[0] ??
    null;

  if (subByTenant) {
    return { sub: subByTenant, ownerId: owner?.id ?? subByTenant.usuario_id ?? null };
  }

  // Fallback para filas legacy donde tenant_id quedó en NULL pero existe por usuario_id
  const userIds = (perfiles ?? []).map((p) => p.id);
  if (userIds.length > 0) {
    const { data: legacySubs, error: legErr } = await adminClient
      .from("suscripciones")
      .select("*")
      .in("usuario_id", userIds)
      .order("created_at", { ascending: false })
      .limit(1);

    if (legErr) throw new Error(`Error al leer suscripción legacy: ${legErr.message}`);
    const legacy = (legacySubs?.[0] as SuscripcionRow | undefined) ?? null;
    if (legacy) {
      return { sub: legacy, ownerId: owner?.id ?? legacy.usuario_id };
    }
  }

  return { sub: null, ownerId: owner?.id ?? null };
}

function revalidarRutasAdmin() {
  revalidatePath("/admin");
  revalidatePath("/configuracion");
  revalidatePath("/suscripcion");
  revalidatePath("/suscripcion-vencida");
  revalidatePath("/pos");
  revalidatePath("/inventario");
  revalidatePath("/caja");
  revalidatePath("/ventas");
  revalidatePath("/reportes");
  revalidatePath("/", "layout");
}

/**
 * Obtiene toda la información global agregada y detallada para el panel SuperAdmin.
 */
export async function obtenerPanelAdmin(): Promise<PanelAdminResult> {
  const esAdmin = await esPlatformAdmin();
  if (!esAdmin) {
    return { ok: false, motivo: "no_autorizado", error: "No autorizado" };
  }

  if (!isServiceRoleConfigured()) {
    return {
      ok: false,
      motivo: "error_config",
      error:
        "Falta configurar SUPABASE_SERVICE_ROLE_KEY en las variables de entorno del servidor para consultar los datos globales sin restricciones de RLS.",
    };
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const superadminActualEmail = user?.email ?? "tomasklaus17@gmail.com";

    const adminClient = createStrictAdminClient();

    const [
      tenantsData,
      profilesData,
      ventasData,
      productosData,
      platformAdminsData,
      suscripcionesData,
      pagosData,
    ] = await Promise.all([
      fetchAllRows<TenantRow>("tenants", (from, to) =>
        adminClient
          .from("tenants")
          .select("id, nombre, activo, created_at, updated_at, metodos_pago_activos")
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<ProfileRow>("profiles", (from, to) =>
        adminClient
          .from("profiles")
          .select("id, tenant_id, nombre, email, rol, activo, created_at")
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<VentaRow>("ventas", (from, to) =>
        adminClient
          .from("ventas")
          .select("id, tenant_id, total, metodo_pago, estado, created_at")
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<ProductoRow>("productos", (from, to) =>
        adminClient
          .from("productos")
          .select("id, tenant_id, activo")
          .order("id", { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<PlatformAdminRow>("platform_admins", (from, to) =>
        adminClient
          .from("platform_admins")
          .select("user_id")
          .order("user_id", { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<SuscripcionRow>("suscripciones", (from, to) =>
        adminClient
          .from("suscripciones")
          .select(
            "id, tenant_id, usuario_id, estado, proveedor, plan, precio, moneda, fecha_inicio, fecha_fin, created_at, updated_at"
          )
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to)
      ),
      fetchAllRows<HistorialPagoRow>("historial_pagos_suscripcion", (from, to) =>
        adminClient
          .from("historial_pagos_suscripcion")
          .select("id, suscripcion_id, proveedor_pago_id, monto, moneda, estado, fecha_pago, created_at")
          .order("created_at", { ascending: false })
          .order("id", { ascending: true })
          .range(from, to)
      ),
    ]);

    const ventasCompletadas = ventasData.filter((v) => v.estado === "completada");

    const superadminIds = new Set(platformAdminsData.map((p) => p.user_id));
    profilesData.forEach((p) => {
      if (p.email && SUPERADMIN_EMAILS.includes(p.email.toLowerCase().trim())) {
        superadminIds.add(p.id);
      }
    });

    const ahora = Date.now();
    const hace7Dias = ahora - 7 * 86_400_000;
    const hace30Dias = ahora - 30 * 86_400_000;
    const hoyArgYmd = toArgentinaYMD(new Date(ahora));
    const mesActualArg = hoyArgYmd.slice(0, 7);

    // Mapas base para cruces sin descartar registros
    const tenantNombreMap = new Map<string, string>();
    tenantsData.forEach((t) => {
      tenantNombreMap.set(t.id, t.nombre || "Sin nombre");
    });

    const userToTenantMap = new Map<string, string>();
    const perfilesPorTenant = new Map<string, ProfileRow[]>();
    profilesData.forEach((p) => {
      if (p.tenant_id) {
        userToTenantMap.set(p.id, p.tenant_id);
        const list = perfilesPorTenant.get(p.tenant_id) ?? [];
        list.push(p);
        perfilesPorTenant.set(p.tenant_id, list);
      }
    });

    const productosPorTenant = new Map<string, number>();
    productosData.forEach((p) => {
      if (p.tenant_id) {
        productosPorTenant.set(p.tenant_id, (productosPorTenant.get(p.tenant_id) ?? 0) + 1);
      }
    });

    // Ventas globales y por comercio (totales + mes calendario actual)
    const montoTotal = ventasCompletadas.reduce((acc, v) => acc + (Number(v.total) || 0), 0);
    const ventas30d = ventasCompletadas.filter(
      (v) => new Date(v.created_at).getTime() >= hace30Dias
    );
    const monto30d = ventas30d.reduce((acc, v) => acc + (Number(v.total) || 0), 0);

    let ventasMesGlobal = 0;
    let montoMesGlobal = 0;

    const desglosePagos: Record<string, { cantidad: number; monto: number }> = {};
    const ventasPorTenant = new Map<
      string,
      { count: number; monto: number; ventasMes: number; montoMes: number; ultima: string | null }
    >();
    const tenantsConVentas7d = new Set<string>();

    ventasCompletadas.forEach((v) => {
      const monto = Number(v.total) || 0;
      const metodo = v.metodo_pago || "otros";
      if (!desglosePagos[metodo]) desglosePagos[metodo] = { cantidad: 0, monto: 0 };
      desglosePagos[metodo].cantidad += 1;
      desglosePagos[metodo].monto += monto;

      const fechaYmd = toArgentinaYMD(v.created_at);
      const esMesActual = fechaYmd.slice(0, 7) === mesActualArg;
      if (esMesActual) {
        ventasMesGlobal += 1;
        montoMesGlobal += monto;
      }

      if (v.tenant_id) {
        if (new Date(v.created_at).getTime() >= hace7Dias) {
          tenantsConVentas7d.add(v.tenant_id);
        }
        const prev = ventasPorTenant.get(v.tenant_id) ?? {
          count: 0,
          monto: 0,
          ventasMes: 0,
          montoMes: 0,
          ultima: null,
        };
        prev.count += 1;
        prev.monto += monto;
        if (esMesActual) {
          prev.ventasMes += 1;
          prev.montoMes += monto;
        }
        if (!prev.ultima || new Date(v.created_at) > new Date(prev.ultima)) {
          prev.ultima = v.created_at;
        }
        ventasPorTenant.set(v.tenant_id, prev);
      }
    });

    // Suscripciones por id y por tenant (resuelve tenant_id directo o por usuario_id legacy)
    const subById = new Map<string, SuscripcionRow>();
    const suscripcionesPorTenant = new Map<string, SuscripcionRow>();
    const subIdToTenantId = new Map<string, string>();
    suscripcionesData.forEach((s) => {
      subById.set(s.id, s);
      const tId = s.tenant_id ?? (s.usuario_id ? userToTenantMap.get(s.usuario_id) : undefined);
      if (tId) {
        subIdToTenantId.set(s.id, tId);
        if (!suscripcionesPorTenant.has(tId)) {
          suscripcionesPorTenant.set(tId, s);
        }
      }
    });

    // Último pago aprobado por tenant (normalizando moneda sin convertir)
    const ultimoPagoPorTenant = new Map<string, AdminUltimoPago>();

    pagosData.forEach((p) => {
      if (!esPagoSuscripcionAprobado(p.estado)) return;

      const monto = Number(p.monto) || 0;
      const moneda = normalizarMonedaPago(p, subById.get(p.suscripcion_id));

      const tenantId = subIdToTenantId.get(p.suscripcion_id);
      const fechaPago = p.fecha_pago ?? p.created_at ?? "";
      if (tenantId && fechaPago) {
        const prev = ultimoPagoPorTenant.get(tenantId);
        if (!prev || new Date(fechaPago) > new Date(prev.fecha)) {
          ultimoPagoPorTenant.set(tenantId, {
            fecha: fechaPago,
            monto,
            moneda,
            estado: p.estado,
          });
        }
      }
    });

    const nuevosTenants7d = tenantsData.filter(
      (t) => new Date(t.created_at).getTime() >= hace7Dias
    ).length;

    const desgloseSuscripciones = {
      activa: 0,
      prueba: 0,
      vencida: 0,
      pausada: 0,
      suspendido: 0,
    };

    const suscripcionesActivas: Array<{
      precio: number | string | null;
      moneda: string | null;
      proveedor: string | null;
    }> = [];

    // Enriquecer cada comercio (LEFT-join en memoria: nunca descarta comercios sin ventas ni sin suscripción)
    const tenantsEnriquecidos: AdminTenant[] = tenantsData.map((t) => {
      const sub = suscripcionesPorTenant.get(t.id) ?? null;
      const perfiles = perfilesPorTenant.get(t.id) ?? [];
      const owner = perfiles.find((p) => p.rol === "owner") ?? perfiles[0];
      const statsVenta = ventasPorTenant.get(t.id) ?? {
        count: 0,
        monto: 0,
        ventasMes: 0,
        montoMes: 0,
        ultima: null,
      };

      const calc = calcularEstadoSuscripcion(
        sub
          ? { estado: sub.estado, fecha_fin: sub.fecha_fin }
          : null,
        {
          tenantActivo: t.activo !== false,
          tenantCreatedAt: t.created_at,
          ahoraMs: ahora,
        },
      );

      const fechaFin = calc.fechaFin;
      const diasRestantes = calc.diasRestantes;
      const estadoSub: EstadoSuscripcion = calc.estado;

      let estadoEfectivo: EstadoEfectivoTenant;
      if (!t.activo) {
        estadoEfectivo = "suspendido";
      } else if (estadoSub === "pausada") {
        estadoEfectivo = "pausada";
      } else if (!calc.operativa) {
        estadoEfectivo = "vencida";
      } else if (estadoSub === "activa") {
        estadoEfectivo = "activa";
      } else {
        estadoEfectivo = "prueba";
      }

      desgloseSuscripciones[estadoEfectivo] += 1;

      const suscripcionPrecio = Number(sub?.precio) || 0;
      const suscripcionMoneda = normalizarMonedaSuscripcion(sub?.moneda, sub?.proveedor);
      if (estadoEfectivo === "activa") {
        suscripcionesActivas.push({
          precio: suscripcionPrecio,
          moneda: sub?.moneda ?? "ARS",
          proveedor: sub?.proveedor ?? null,
        });
      }

      const candidatosActividad = [statsVenta.ultima, t.updated_at ?? null, t.created_at].filter(
        (f): f is string => Boolean(f)
      );
      const ultimaActividad =
        candidatosActividad.sort(
          (a, b) => new Date(b).getTime() - new Date(a).getTime()
        )[0] ?? null;

      return {
        id: t.id,
        nombre: t.nombre || "Sin nombre",
        activo: t.activo ?? true,
        created_at: t.created_at,
        updated_at: t.updated_at ?? null,
        owner_email: owner?.email ?? null,
        owner_nombre: owner?.nombre ?? null,
        usuarios: perfiles.length,
        productos: productosPorTenant.get(t.id) ?? 0,
        ventas: statsVenta.count,
        monto: statsVenta.monto,
        ventas_mes: statsVenta.ventasMes,
        monto_mes: statsVenta.montoMes,
        ultima_venta: statsVenta.ultima,
        ultima_actividad: ultimaActividad,
        estado_efectivo: estadoEfectivo,
        vigencia: calc.vigencia,
        dias_gracia_restantes: calc.diasGraciaRestantes,
        suscripcion_id: sub?.id ?? null,
        suscripcion_estado: estadoSub,
        suscripcion_plan:
          sub?.plan ??
          (sub ? "Plan Pioneros" : "Sin suscripción (Prueba 7d)"),
        suscripcion_proveedor: sub?.proveedor ?? (sub ? "manual" : "prueba"),
        suscripcion_precio: suscripcionPrecio,
        suscripcion_moneda: suscripcionMoneda,
        suscripcion_fecha_fin: fechaFin,
        dias_restantes: diasRestantes,
        ultimo_pago: ultimoPagoPorTenant.get(t.id) ?? null,
        metodos_pago_activos: t.metodos_pago_activos ?? undefined,
        miembros: perfiles.map((m) => ({
          id: m.id,
          nombre: m.nombre,
          email: m.email,
          rol: m.rol,
          activo: m.activo,
        })),
      };
    });

    const usuariosEnriquecidos: AdminUsuario[] = profilesData.map((p) => ({
      id: p.id,
      email: p.email,
      nombre: p.nombre,
      rol: p.rol as RolUsuario,
      activo: p.activo ?? true,
      tenant_id: p.tenant_id,
      tenant_nombre: tenantNombreMap.get(p.tenant_id) ?? "Sin negocio",
      created_at: p.created_at,
      es_superadmin: superadminIds.has(p.id),
    }));

    // Actividad diaria últimos 30 días en horario Argentina
    const actividadDiasMap = new Map<
      string,
      { ventas: number; monto: number; nuevos_negocios: number }
    >();
    for (let i = 29; i >= 0; i--) {
      const iso = toArgentinaYMD(new Date(ahora - i * 86_400_000));
      if (iso) {
        actividadDiasMap.set(iso, { ventas: 0, monto: 0, nuevos_negocios: 0 });
      }
    }

    ventasCompletadas.forEach((v) => {
      const iso = toArgentinaYMD(v.created_at);
      const item = actividadDiasMap.get(iso);
      if (item) {
        item.ventas += 1;
        item.monto += Number(v.total) || 0;
      }
    });

    tenantsData.forEach((t) => {
      const iso = toArgentinaYMD(t.created_at);
      const item = actividadDiasMap.get(iso);
      if (item) {
        item.nuevos_negocios += 1;
      }
    });

    const actividad: AdminDia[] = Array.from(actividadDiasMap.entries()).map(([dia, data]) => ({
      dia,
      ventas: data.ventas,
      monto: data.monto,
      nuevos_negocios: data.nuevos_negocios,
    }));

    const comerciosOperativos = desgloseSuscripciones.activa + desgloseSuscripciones.prueba;
    const comerciosInactivos =
      desgloseSuscripciones.vencida +
      desgloseSuscripciones.pausada +
      desgloseSuscripciones.suspendido;

    const metricasSaas = calcularMetricasSaas({
      suscripcionesActivas,
      pagos: pagosData,
      suscripcionesPorId: subById,
    });

    const resumen: AdminResumen = {
      negocios: tenantsData.length,
      comercios_operativos: comerciosOperativos,
      comercios_inactivos: comerciosInactivos,
      usuarios: profilesData.length,
      nuevos_7d: nuevosTenants7d,
      activos_7d: tenantsConVentas7d.size,
      ventas_total: ventasCompletadas.length,
      monto_total: montoTotal,
      ventas_mes: ventasMesGlobal,
      monto_mes: montoMesGlobal,
      ventas_30d: ventas30d.length,
      monto_30d: monto30d,
      ticket_promedio: ventasCompletadas.length
        ? Math.round(montoTotal / ventasCompletadas.length)
        : 0,
      porcentaje_activos: tenantsData.length
        ? Math.round((tenantsConVentas7d.size / tenantsData.length) * 100)
        : 0,
      ...metricasSaas,
      desglose_pagos: desglosePagos,
      desglose_suscripciones: desgloseSuscripciones,
    };

    const salud: AdminSaludSistema = {
      supabaseOk: true,
      serviceRoleConfigurado: true,
      supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL || "",
      mercadoPagoConfigurado: Boolean(process.env.MP_ACCESS_TOKEN),
      paypalConfigurado: Boolean(process.env.PAYPAL_CLIENT_ID),
      whatsappConfigurado: Boolean(process.env.NEXT_PUBLIC_WHATSAPP_COMERCIAL),
      totalProductosPlataforma: productosData.length,
    };

    return {
      ok: true,
      data: {
        resumen,
        tenants: tenantsEnriquecidos,
        usuarios: usuariosEnriquecidos,
        actividad,
        salud,
        superadminActualEmail,
      },
    };
  } catch (err) {
    console.error("Error al obtener panel admin:", err);
    const msg =
      err instanceof Error ? err.message : "Error inesperado al consultar datos de plataforma";
    return { ok: false, motivo: "error_db", error: msg };
  }
}

/**
 * Suma (o resta si es negativo) días a la vigencia o suscripción de un negocio.
 */
export async function adminAgregarDiasSuscripcion(
  tenantId: string,
  dias: number
): Promise<ActionResult<{ estado: string; fecha_fin: string }>> {
  const esAdmin = await esPlatformAdmin();
  if (!esAdmin) return { ok: false, error: "No autorizado" };
  if (!isServiceRoleConfigured()) {
    return { ok: false, error: "Falta SUPABASE_SERVICE_ROLE_KEY en el servidor" };
  }

  const diasInt = Math.trunc(dias);
  if (!tenantId || !Number.isFinite(dias) || diasInt === 0) {
    return { ok: false, error: "Indicá una cantidad de días válida distinta de cero" };
  }

  try {
    const adminClient = createStrictAdminClient();
    const { sub, ownerId } = await resolverSuscripcionYOwner(adminClient, tenantId);

    const ahora = Date.now();
    let baseDate = ahora;

    if (sub?.fecha_fin) {
      const parsedFin = new Date(sub.fecha_fin).getTime();
      if (Number.isFinite(parsedFin)) {
        baseDate = diasInt > 0 ? Math.max(parsedFin, ahora) : parsedFin;
      }
    }

    const nuevaFinDate = new Date(baseDate + diasInt * 86_400_000);
    const nuevaFinIso = nuevaFinDate.toISOString();
    const esFutura = nuevaFinDate.getTime() > ahora;

    let nuevoEstado: string;
    if (!esFutura) {
      nuevoEstado =
        sub?.estado === "activa" || sub?.estado === "prueba" || sub?.estado === "pausada"
          ? sub.estado
          : "inactiva";
    } else if (
      !sub ||
      sub.estado === "pausada" ||
      sub.estado === "inactiva" ||
      sub.estado === "cancelada" ||
      sub.estado === "pendiente" ||
      (sub.estado === "prueba" && diasInt >= 15)
    ) {
      nuevoEstado = "activa";
    } else {
      nuevoEstado = sub.estado;
    }

    const ahoraIso = new Date(ahora).toISOString();

    if (sub?.id) {
      const updatePayload: Record<string, unknown> = {
        fecha_fin: nuevaFinIso,
        estado: nuevoEstado,
        updated_at: ahoraIso,
      };
      if (!sub.tenant_id) {
        updatePayload.tenant_id = tenantId;
      }
      const { error } = await adminClient
        .from("suscripciones")
        .update(updatePayload)
        .eq("id", sub.id);

      if (error) return { ok: false, error: error.message };
    } else {
      if (!ownerId) {
        return {
          ok: false,
          error: "El comercio no tiene un usuario asociado para crear la suscripción",
        };
      }
      const { error } = await adminClient.from("suscripciones").insert({
        tenant_id: tenantId,
        usuario_id: ownerId,
        estado: nuevoEstado,
        proveedor: "manual",
        plan: diasInt >= 15 ? "Plan Manual Admin" : "Prueba Extendida",
        precio: 20000,
        moneda: "ARS",
        fecha_inicio: ahoraIso,
        fecha_fin: nuevaFinIso,
      });

      if (error) return { ok: false, error: error.message };
    }

    if (diasInt > 0 && esFutura) {
      await adminClient
        .from("tenants")
        .update({ activo: true, updated_at: ahoraIso })
        .eq("id", tenantId);
    }

    revalidarRutasAdmin();
    return { ok: true, data: { estado: nuevoEstado, fecha_fin: nuevaFinIso } };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error al agregar días";
    return { ok: false, error: msg };
  }
}

/**
 * Establece manualmente una fecha exacta de vencimiento (YYYY-MM-DD en horario Argentina).
 */
export async function adminEstablecerFechaFinSuscripcion(
  tenantId: string,
  fechaYmd: string,
  activar = true
): Promise<ActionResult<{ estado: string; fecha_fin: string }>> {
  const esAdmin = await esPlatformAdmin();
  if (!esAdmin) return { ok: false, error: "No autorizado" };
  if (!isServiceRoleConfigured()) {
    return { ok: false, error: "Falta SUPABASE_SERVICE_ROLE_KEY en el servidor" };
  }
  if (!tenantId || !/^\d{4}-\d{2}-\d{2}$/.test(fechaYmd)) {
    return { ok: false, error: "Indicá una fecha válida en formato AAAA-MM-DD" };
  }

  const nuevaFinDate = new Date(`${fechaYmd}T23:59:59-03:00`);
  if (Number.isNaN(nuevaFinDate.getTime())) {
    return { ok: false, error: "La fecha ingresada no es válida" };
  }

  try {
    const adminClient = createStrictAdminClient();
    const { sub, ownerId } = await resolverSuscripcionYOwner(adminClient, tenantId);

    const ahora = Date.now();
    const ahoraIso = new Date(ahora).toISOString();
    const nuevaFinIso = nuevaFinDate.toISOString();
    const esFutura = nuevaFinDate.getTime() > ahora;

    let nuevoEstado: string;
    if (sub?.estado === "pausada" && !activar) {
      nuevoEstado = "pausada";
    } else if (esFutura && activar) {
      nuevoEstado = "activa";
    } else if (sub?.estado) {
      nuevoEstado = sub.estado;
    } else {
      nuevoEstado = esFutura ? "activa" : "inactiva";
    }

    if (sub?.id) {
      const updatePayload: Record<string, unknown> = {
        fecha_fin: nuevaFinIso,
        estado: nuevoEstado,
        updated_at: ahoraIso,
      };
      if (!sub.tenant_id) {
        updatePayload.tenant_id = tenantId;
      }
      const { error } = await adminClient
        .from("suscripciones")
        .update(updatePayload)
        .eq("id", sub.id);

      if (error) return { ok: false, error: error.message };
    } else {
      if (!ownerId) {
        return {
          ok: false,
          error: "El comercio no tiene un usuario asociado para crear la suscripción",
        };
      }
      const { error } = await adminClient.from("suscripciones").insert({
        tenant_id: tenantId,
        usuario_id: ownerId,
        estado: nuevoEstado,
        proveedor: "manual",
        plan: "Plan Manual Admin",
        precio: 20000,
        moneda: "ARS",
        fecha_inicio: ahoraIso,
        fecha_fin: nuevaFinIso,
      });

      if (error) return { ok: false, error: error.message };
    }

    if (activar && esFutura) {
      await adminClient
        .from("tenants")
        .update({ activo: true, updated_at: ahoraIso })
        .eq("id", tenantId);
    }

    revalidarRutasAdmin();
    return { ok: true, data: { estado: nuevoEstado, fecha_fin: nuevaFinIso } };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error al establecer fecha de vencimiento";
    return { ok: false, error: msg };
  }
}

/**
 * Cambia el estado de la suscripción de un negocio (`activa`, `pausada`, `prueba`, `inactiva`, `cancelada`).
 */
export async function adminCambiarEstadoSuscripcion(
  tenantId: string,
  estado: "prueba" | "activa" | "pausada" | "inactiva" | "cancelada",
  plan?: string
): Promise<ActionResult<{ estado: string; plan: string; fecha_fin: string }>> {
  const esAdmin = await esPlatformAdmin();
  if (!esAdmin) return { ok: false, error: "No autorizado" };
  if (!isServiceRoleConfigured()) {
    return { ok: false, error: "Falta SUPABASE_SERVICE_ROLE_KEY en el servidor" };
  }
  if (!tenantId) return { ok: false, error: "Negocio inválido" };

  try {
    const adminClient = createStrictAdminClient();
    const { sub, ownerId } = await resolverSuscripcionYOwner(adminClient, tenantId);

    const ahora = new Date();
    const ahoraIso = ahora.toISOString();
    let fechaFin = sub?.fecha_fin ?? null;

    if (estado === "activa" && (!fechaFin || new Date(fechaFin) < ahora)) {
      fechaFin = new Date(Date.now() + 30 * 86_400_000).toISOString();
    } else if (estado === "prueba" && (!fechaFin || new Date(fechaFin) < ahora)) {
      fechaFin = new Date(Date.now() + 7 * 86_400_000).toISOString();
    } else if (!fechaFin) {
      fechaFin = ahoraIso;
    }

    const planElegido =
      plan ||
      sub?.plan ||
      (estado === "prueba" ? "Prueba Gratis (7 días)" : "Plan Pioneros Mensual");

    if (sub?.id) {
      const updatePayload: Record<string, unknown> = {
        estado,
        plan: planElegido,
        fecha_fin: fechaFin,
        updated_at: ahoraIso,
      };
      if (!sub.tenant_id) {
        updatePayload.tenant_id = tenantId;
      }
      const { error } = await adminClient
        .from("suscripciones")
        .update(updatePayload)
        .eq("id", sub.id);

      if (error) return { ok: false, error: error.message };
    } else {
      if (!ownerId) {
        return {
          ok: false,
          error: "El comercio no tiene un usuario asociado para crear la suscripción",
        };
      }
      const { error } = await adminClient.from("suscripciones").insert({
        tenant_id: tenantId,
        usuario_id: ownerId,
        estado,
        proveedor: "manual",
        plan: planElegido,
        precio: 20000,
        moneda: "ARS",
        fecha_inicio: ahoraIso,
        fecha_fin: fechaFin,
      });

      if (error) return { ok: false, error: error.message };
    }

    if (estado === "activa" || estado === "prueba") {
      await adminClient
        .from("tenants")
        .update({ activo: true, updated_at: ahoraIso })
        .eq("id", tenantId);
    }

    revalidarRutasAdmin();
    return {
      ok: true,
      data: { estado, plan: planElegido, fecha_fin: fechaFin },
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error al cambiar estado";
    return { ok: false, error: msg };
  }
}

/**
 * Pausa o activa el acceso completo a un negocio (tenant).
 */
export async function adminCambiarEstadoTenant(
  tenantId: string,
  activo: boolean
): Promise<ActionResult<{ activo: boolean }>> {
  const esAdmin = await esPlatformAdmin();
  if (!esAdmin) return { ok: false, error: "No autorizado" };
  if (!isServiceRoleConfigured()) {
    return { ok: false, error: "Falta SUPABASE_SERVICE_ROLE_KEY en el servidor" };
  }
  if (!tenantId) return { ok: false, error: "Comercio inválido" };

  try {
    const adminClient = createStrictAdminClient();
    const { error } = await adminClient
      .from("tenants")
      .update({ activo, updated_at: new Date().toISOString() })
      .eq("id", tenantId);

    if (error) return { ok: false, error: error.message };

    revalidarRutasAdmin();
    return { ok: true, data: { activo } };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error al modificar negocio";
    return { ok: false, error: msg };
  }
}

/**
 * Concede o revoca permisos de SuperAdmin de plataforma a un usuario.
 */
export async function adminToggleSuperAdmin(
  userId: string,
  targetEmail: string,
  hacerAdmin: boolean
): Promise<ActionResult<{ esSuperAdmin: boolean }>> {
  const esAdmin = await esPlatformAdmin();
  if (!esAdmin) return { ok: false, error: "No autorizado" };
  if (!isServiceRoleConfigured()) {
    return { ok: false, error: "Falta SUPABASE_SERVICE_ROLE_KEY en el servidor" };
  }

  if (SUPERADMIN_EMAILS.includes(targetEmail.toLowerCase().trim()) && !hacerAdmin) {
    return { ok: false, error: "No podés revocar los permisos del SuperAdmin principal" };
  }

  try {
    const adminClient = createStrictAdminClient();
    if (hacerAdmin) {
      const { error } = await adminClient
        .from("platform_admins")
        .upsert(
          { user_id: userId, created_at: new Date().toISOString() },
          { onConflict: "user_id" }
        );
      if (error) return { ok: false, error: error.message };
    } else {
      const { error } = await adminClient
        .from("platform_admins")
        .delete()
        .eq("user_id", userId);
      if (error) return { ok: false, error: error.message };
    }

    revalidatePath("/admin");
    return { ok: true, data: { esSuperAdmin: hacerAdmin } };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Error al modificar permisos";
    return { ok: false, error: msg };
  }
}
