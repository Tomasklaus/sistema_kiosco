import { esPlatformAdmin } from "@/actions/admin";
import { obtenerSesion, type Sesion } from "@/actions/sesion";
import { mensajeBloqueoSuscripcion } from "@/lib/suscripcion";

export type ResultadoAccesoOperativo =
  | {
      ok: true;
      sesion: Sesion;
      esAdmin: boolean;
    }
  | {
      ok: false;
      error: string;
      status: number;
      code: "UNAUTHENTICATED" | "USER_INACTIVE" | "SUBSCRIPTION_INACTIVE";
    };

/**
 * Verifica en el servidor que el usuario esté autenticado, activo y pertenezca
 * a un comercio con suscripción/vigencia operativa (o sea SuperAdmin).
 */
export async function verificarAccesoOperativo(): Promise<ResultadoAccesoOperativo> {
  const [sesion, esAdmin] = await Promise.all([
    obtenerSesion(),
    esPlatformAdmin(),
  ]);

  if (!sesion) {
    return {
      ok: false,
      error: "Sesión expirada. Volvé a iniciar sesión.",
      status: 401,
      code: "UNAUTHENTICATED",
    };
  }

  if (!sesion.activo) {
    return {
      ok: false,
      error: "Tu usuario está desactivado. Contactá al dueño del comercio.",
      status: 403,
      code: "USER_INACTIVE",
    };
  }

  if (!esAdmin && !sesion.suscripcion.operativa) {
    return {
      ok: false,
      error: mensajeBloqueoSuscripcion(sesion.suscripcion),
      status: 403,
      code: "SUBSCRIPTION_INACTIVE",
    };
  }

  return { ok: true, sesion, esAdmin };
}
