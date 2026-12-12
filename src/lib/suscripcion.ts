export type EstadoSuscripcion =
  | "prueba"
  | "activa"
  | "pausada"
  | "inactiva"
  | "pendiente"
  | "cancelada";

export type EstadoVigencia = "activo" | "por_vencer" | "gracia" | "vencido";

export type MotivoBloqueoSuscripcion =
  | "suspendido_admin"
  | "suscripcion_pausada"
  | "suscripcion_vencida"
  | null;

export const DIAS_AVISO_POR_VENCER = 3;
export const DIAS_PERIODO_GRACIA = 3;

const MS_DIA = 86_400_000;

export interface EstadoSuscripcionCalculado {
  estado: EstadoSuscripcion;
  vigencia: EstadoVigencia;
  diasRestantes: number;
  diasGraciaRestantes: number;
  fechaFin: string | null;
  operativa: boolean;
  motivoBloqueo: MotivoBloqueoSuscripcion;
}

export interface MetodosPagoNegocio {
  efectivo: boolean;
  mercadopago: boolean;
  tarjeta: boolean;
  cuenta_corriente: boolean;
}

export const METODOS_PAGO_DEFAULT: MetodosPagoNegocio = {
  efectivo: true,
  mercadopago: true,
  tarjeta: true,
  cuenta_corriente: true,
};

export function calcularEstadoSuscripcion(
  sub: {
    estado?: string | null;
    fecha_fin?: string | null;
  } | null,
  opciones?: {
    tenantActivo?: boolean;
    tenantCreatedAt?: string | null;
    ahoraMs?: number;
  },
): EstadoSuscripcionCalculado {
  const ahora = opciones?.ahoraMs ?? Date.now();
  const tenantActivo = opciones?.tenantActivo !== false;

  let fechaFin: string | null = sub?.fecha_fin ?? null;
  if (!sub && !fechaFin && opciones?.tenantCreatedAt) {
    const createdMs = new Date(opciones.tenantCreatedAt).getTime();
    if (Number.isFinite(createdMs)) {
      fechaFin = new Date(createdMs + 7 * MS_DIA).toISOString();
    }
  }

  const parsedFin = fechaFin ? new Date(fechaFin).getTime() : null;
  const finMs = parsedFin !== null && Number.isFinite(parsedFin) ? parsedFin : null;

  const diasRestantes =
    finMs !== null
      ? finMs >= ahora
        ? Math.ceil((finMs - ahora) / MS_DIA)
        : Math.floor((finMs - ahora) / MS_DIA)
      : sub?.estado === "activa"
        ? 30
        : !sub
          ? 7
          : 0;

  if (!tenantActivo) {
    return {
      estado: (sub?.estado as EstadoSuscripcion | undefined) ?? "inactiva",
      vigencia: "vencido",
      diasRestantes,
      diasGraciaRestantes: 0,
      fechaFin,
      operativa: false,
      motivoBloqueo: "suspendido_admin",
    };
  }

  if (!sub && finMs === null) {
    return {
      estado: "prueba",
      vigencia: "activo",
      diasRestantes: 7,
      diasGraciaRestantes: 0,
      fechaFin: null,
      operativa: true,
      motivoBloqueo: null,
    };
  }

  const estadoRaw: EstadoSuscripcion = !sub
    ? "prueba"
    : ((sub.estado ?? "inactiva") as EstadoSuscripcion);

  if (estadoRaw === "pausada") {
    return {
      estado: estadoRaw,
      vigencia: "vencido",
      diasRestantes,
      diasGraciaRestantes: 0,
      fechaFin,
      operativa: false,
      motivoBloqueo: "suscripcion_pausada",
    };
  }

  if (
    estadoRaw === "inactiva" ||
    estadoRaw === "cancelada" ||
    estadoRaw === "pendiente"
  ) {
    return {
      estado: estadoRaw,
      vigencia: "vencido",
      diasRestantes,
      diasGraciaRestantes: 0,
      fechaFin,
      operativa: false,
      motivoBloqueo: "suscripcion_vencida",
    };
  }

  // Estado "activa" o "prueba"
  if (finMs === null) {
    return {
      estado: estadoRaw,
      vigencia: "activo",
      diasRestantes,
      diasGraciaRestantes: 0,
      fechaFin: null,
      operativa: true,
      motivoBloqueo: null,
    };
  }

  if (finMs >= ahora) {
    const vigencia: EstadoVigencia =
      diasRestantes <= DIAS_AVISO_POR_VENCER ? "por_vencer" : "activo";
    return {
      estado: estadoRaw,
      vigencia,
      diasRestantes,
      diasGraciaRestantes: 0,
      fechaFin,
      operativa: true,
      motivoBloqueo: null,
    };
  }

  const graciaFinMs = finMs + DIAS_PERIODO_GRACIA * MS_DIA;
  if (ahora <= graciaFinMs) {
    const diasGraciaRestantes = Math.max(
      1,
      Math.ceil((graciaFinMs - ahora) / MS_DIA),
    );
    return {
      estado: estadoRaw,
      vigencia: "gracia",
      diasRestantes,
      diasGraciaRestantes,
      fechaFin,
      operativa: true,
      motivoBloqueo: null,
    };
  }

  return {
    estado: estadoRaw,
    vigencia: "vencido",
    diasRestantes,
    diasGraciaRestantes: 0,
    fechaFin,
    operativa: false,
    motivoBloqueo: "suscripcion_vencida",
  };
}

export function mensajeBloqueoSuscripcion(
  sub: EstadoSuscripcionCalculado,
): string {
  switch (sub.motivoBloqueo) {
    case "suspendido_admin":
      return "El servicio de este comercio fue suspendido por administración. Contactá a soporte para reactivarlo.";
    case "suscripcion_pausada":
      return "Tu suscripción está pausada. Regularizá o reactivá tu abono para volver a operar.";
    case "suscripcion_vencida":
    default:
      return "Tu suscripción o período de prueba venció y finalizó el período de gracia. Renová tu abono para seguir operando.";
  }
}
