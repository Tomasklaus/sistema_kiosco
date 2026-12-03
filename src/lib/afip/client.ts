import { cache } from "react";
import Afip from "@afipsdk/afip.js";
import { createClient } from "@/lib/supabase/server";
import { createStrictAdminClient } from "@/lib/supabase/admin";
import { normalizarPem } from "@/lib/afip/fiscal";
import type {
  AfipConfigPublic,
  AfipEnvironment,
  CondicionIvaEmisor,
  RolUsuario,
} from "@/types";

export interface AfipConfigRow {
  id: string;
  tenant_id: string;
  user_id: string;
  cuit: string;
  punto_venta: number;
  condicion_iva: CondicionIvaEmisor;
  razon_social: string | null;
  domicilio_comercial: string | null;
  ingresos_brutos: string | null;
  inicio_actividades: string | null;
  cert_content: string | null;
  key_content: string | null;
  environment: AfipEnvironment;
  enabled: boolean;
  last_test_at: string | null;
  last_test_ok: boolean | null;
  last_test_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface ContextoAfip {
  userId: string;
  tenantId: string;
  rol: RolUsuario;
  negocioNombre: string;
}

export const AFIP_CONFIG_PUBLIC_COLUMNS =
  "id, tenant_id, user_id, cuit, punto_venta, condicion_iva, razon_social, domicilio_comercial, ingresos_brutos, inicio_actividades, environment, enabled, last_test_at, last_test_ok, last_test_message, updated_at";

export function esErrorMigracionPendiente(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "PGRST204" ||
    error.code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("schema cache")
  );
}

const cargarContextoAfipCached = cache(async (): Promise<ContextoAfip | null> => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile } = await supabase
    .from("profiles")
    .select("tenant_id, rol, activo, tenants(nombre)")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile?.tenant_id || profile.activo === false) return null;
  const tenant = profile.tenants as unknown as { nombre?: string } | null;

  return {
    userId: user.id,
    tenantId: String(profile.tenant_id),
    rol: profile.rol as RolUsuario,
    negocioNombre: tenant?.nombre ?? "Mi Kiosco",
  };
});

/**
 * Obtiene el usuario autenticado, su tenant y su rol dentro del comercio.
 */
export async function obtenerContextoAfip(): Promise<ContextoAfip | null> {
  return cargarContextoAfipCached();
}

/**
 * Lee la configuración completa (incluyendo cert_content y key_content)
 * exclusivamente en el servidor mediante SUPABASE_SERVICE_ROLE_KEY.
 */
export async function obtenerAfipConfigPrivada(
  tenantId: string,
): Promise<{ row: AfipConfigRow | null; migrado: boolean; error?: string }> {
  const admin = createStrictAdminClient();
  const { data, error } = await admin
    .from("afip_configs")
    .select("*")
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (error) {
    if (esErrorMigracionPendiente(error)) {
      return {
        row: null,
        migrado: false,
        error: "Falta ejecutar la migración 0014_facturacion_afip.sql en Supabase",
      };
    }
    return { row: null, migrado: true, error: error.message };
  }

  return { row: (data as AfipConfigRow | null) ?? null, migrado: true };
}

/**
 * Proyección segura para enviar al frontend: nunca expone `cert_content` ni `key_content`.
 */
export function aConfigPublica(row: AfipConfigRow | null): AfipConfigPublic | null {
  if (!row) return null;
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    user_id: row.user_id,
    cuit: row.cuit,
    punto_venta: row.punto_venta,
    condicion_iva: row.condicion_iva,
    razon_social: row.razon_social,
    domicilio_comercial: row.domicilio_comercial,
    ingresos_brutos: row.ingresos_brutos,
    inicio_actividades: row.inicio_actividades,
    environment: row.environment,
    enabled: row.enabled,
    has_cert: Boolean(row.cert_content && row.cert_content.trim().length > 0),
    has_key: Boolean(row.key_content && row.key_content.trim().length > 0),
    last_test_at: row.last_test_at,
    last_test_ok: row.last_test_ok,
    last_test_message: row.last_test_message,
    updated_at: row.updated_at,
  };
}

/**
 * Instancia el SDK de AFIP con los certificados PEM en memoria del comercio.
 */
export function crearClienteAfip(config: AfipConfigRow): Afip {
  if (!config.cert_content || !config.key_content) {
    throw new Error("Falta cargar el certificado (.crt) o la clave privada (.key)");
  }

  const accessToken = process.env.AFIP_SDK_ACCESS_TOKEN?.trim();
  if (!accessToken) {
    throw new Error(
      "Falta configurar AFIP_SDK_ACCESS_TOKEN en las variables de entorno del servidor (.env.local)",
    );
  }

  return new Afip({
    CUIT: Number(config.cuit),
    cert: normalizarPem(config.cert_content),
    key: normalizarPem(config.key_content),
    production: config.environment === "produccion",
    access_token: accessToken,
  });
}

/**
 * Ejecuta una promesa con timeout explícito para evitar que la caja quede colgada ante caídas de AFIP.
 */
export async function conTimeout<T>(
  promise: Promise<T>,
  ms = 25000,
  mensaje = "Tiempo de espera agotado al conectar con los servidores de AFIP/ARCA",
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(mensaje)), ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Normaliza errores de `@afipsdk/afip.js` (interceptor de Axios, SOAP/WSFE, timeouts)
 * en un mensaje legible para el usuario.
 */
export function extraerErrorAfip(err: unknown): string {
  if (!err) return "Error desconocido al comunicarse con AFIP";

  if (typeof err === "object" && err !== null) {
    const obj = err as {
      status?: number;
      message?: string;
      data?: unknown;
      response?: { status?: number; data?: unknown };
    };

    const status = obj.status ?? obj.response?.status;
    const rawData = obj.data ?? obj.response?.data;

    if (rawData && typeof rawData === "object") {
      const dataObj = rawData as { message?: string; error?: string };
      const detail = dataObj.message || dataObj.error;
      if (detail) {
        if (status === 401 || status === 403) {
          return `${detail} (verificá AFIP_SDK_ACCESS_TOKEN y la validez del certificado)`;
        }
        return String(detail);
      }
    } else if (typeof rawData === "string" && rawData.trim()) {
      return rawData.trim();
    }

    if (status === 401) {
      return "No autorizado por AfipSDK (401). Verificá AFIP_SDK_ACCESS_TOKEN en el servidor.";
    }

    if (obj.message && obj.message.trim()) {
      return obj.message.trim();
    }
  }

  return typeof err === "string" ? err : "Error al comunicarse con AFIP/ARCA";
}
