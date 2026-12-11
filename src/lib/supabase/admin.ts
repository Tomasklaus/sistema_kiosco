import { createClient } from "@supabase/supabase-js";

/**
 * Indica si el servidor tiene configuradas la URL y la Service Role Key de Supabase.
 * Nunca debe exponerse en componentes cliente.
 */
export function isServiceRoleConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * Cliente de Supabase con permisos de servicio (Service Role).
 * Sólo debe ejecutarse en el servidor para tareas administrativas de la plataforma.
 * No hace fallback a la anon key para evitar lecturas silenciosamente recortadas por RLS.
 */
export function createAdminClient() {
  return createStrictAdminClient();
}

/**
 * Cliente estricto de Supabase con Service Role (sin fallback a anon key).
 * Obligatorio para acceder a credenciales y certificados privados de AFIP.
 */
export function createStrictAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    throw new Error("Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor");
  }

  return createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

