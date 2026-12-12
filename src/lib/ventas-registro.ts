import { createClient } from "@/lib/supabase/server";
import { verificarAccesoOperativo } from "@/lib/suscripcion-guard";
import type { MetodoPago } from "@/types";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const METODOS_VALIDOS = new Set<MetodoPago>(["efectivo", "mercadopago", "tarjeta", "cuenta_corriente"]);

export interface VentaItemInput {
  producto_id?: string | null;
  combo_id?: string | null;
  cantidad: number;
}

export interface RegistrarVentaInput {
  items: VentaItemInput[];
  metodo: MetodoPago;
  montoRecibido?: number | null;
  clienteId?: string | null;
  idempotencyKey?: string | null;
  offlineCreatedAt?: string | null;
  isOfflineSync?: boolean;
}

export interface ResultadoRegistroVenta {
  ok: boolean;
  data?: string;
  error?: string;
  status: number;
  retryable: boolean;
  code?: string;
}

function esFaltaMigracion0017(error: { code?: string; message?: string }): boolean {
  const msg = error.message ?? "";
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST203" ||
    error.code === "42883" ||
    /could not find the function|registrar_venta.*does not exist/i.test(msg)
  );
}

function esErrorTransitorio(error: { code?: string; message?: string }): boolean {
  const code = error.code ?? "";
  const msg = error.message ?? "";
  if (["57P01", "57P02", "57P03", "08006", "08003", "08001", "40001", "40P01"].includes(code)) {
    return true;
  }
  return /fetch failed|econnrefused|etimedout|enotfound|network|timeout|socket|connection|temporarily unavailable|bad gateway|service unavailable/i.test(
    msg,
  );
}

function clasificarErrorRpc(error: { code?: string; message?: string }): ResultadoRegistroVenta {
  const msg = error.message ?? "No se pudo registrar la venta";

  if (esErrorTransitorio(error)) {
    return {
      ok: false,
      error: msg,
      status: 503,
      retryable: true,
      code: "TRANSIENT_ERROR",
    };
  }

  if (/no ten[eé]s un turno de caja abierto/i.test(msg)) {
    return {
      ok: false,
      error: msg,
      status: 409,
      retryable: false,
      code: "NO_OPEN_SHIFT",
    };
  }

  if (/suscripci[oó]n/i.test(msg)) {
    return {
      ok: false,
      error: msg,
      status: 403,
      retryable: false,
      code: "SUBSCRIPTION_INACTIVE",
    };
  }

  if (/no autenticado/i.test(msg)) {
    return {
      ok: false,
      error: "Sesión expirada. Volvé a iniciar sesión para sincronizar.",
      status: 401,
      retryable: false,
      code: "UNAUTHENTICATED",
    };
  }

  return {
    ok: false,
    error: msg,
    status: 400,
    retryable: false,
    code: "VALIDATION_ERROR",
  };
}

/**
 * Registra una venta contra Supabase garantizando idempotencia por `idempotencyKey`.
 * Clasifica errores entre transitorios (`retryable: true`) y de negocio/sesión.
 */
export async function registrarVentaConIdempotencia(
  input: RegistrarVentaInput,
): Promise<ResultadoRegistroVenta> {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    return {
      ok: false,
      error: "La venta no tiene items",
      status: 400,
      retryable: false,
      code: "VALIDATION_ERROR",
    };
  }

  if (!METODOS_VALIDOS.has(input.metodo)) {
    return {
      ok: false,
      error: "Método de pago inválido",
      status: 400,
      retryable: false,
      code: "VALIDATION_ERROR",
    };
  }

  const limpios = input.items.map((i) => {
    const comboId = i.combo_id ? String(i.combo_id).trim() : null;
    const productoId = i.producto_id ? String(i.producto_id).trim() : null;
    // 3 decimales = gramos; corta la cola binaria (0.1 + 0.2 -> 0.3).
    const cantidad = Math.round(Number(i.cantidad) * 1000) / 1000;
    return comboId
      ? { combo_id: comboId, cantidad }
      : { producto_id: productoId ?? "", cantidad };
  });

  const tieneCombos = limpios.some((i) => "combo_id" in i && Boolean(i.combo_id));

  if (
    limpios.some((i) => {
      if ("combo_id" in i && i.combo_id) {
        return (
          !UUID_REGEX.test(i.combo_id) ||
          !Number.isFinite(i.cantidad) ||
          i.cantidad < 1 ||
          !Number.isInteger(i.cantidad)
        );
      }
      const pid = "producto_id" in i ? i.producto_id : undefined;
      return (
        !pid ||
        !UUID_REGEX.test(pid) ||
        !Number.isFinite(i.cantidad) ||
        i.cantidad <= 0
      );
    })
  ) {
    return {
      ok: false,
      error: "Hay productos o combos con una cantidad inválida",
      status: 400,
      retryable: false,
      code: "VALIDATION_ERROR",
    };
  }

  const idempotencyKey = input.idempotencyKey?.trim() || null;
  if (idempotencyKey && !UUID_REGEX.test(idempotencyKey)) {
    return {
      ok: false,
      error: "Identificador de idempotencia inválido",
      status: 400,
      retryable: false,
      code: "VALIDATION_ERROR",
    };
  }

  const clienteId = input.clienteId?.trim() || null;
  if (clienteId && !UUID_REGEX.test(clienteId)) {
    return {
      ok: false,
      error: "Cliente inválido",
      status: 400,
      retryable: false,
      code: "VALIDATION_ERROR",
    };
  }

  const montoRecibido =
    input.montoRecibido !== undefined && input.montoRecibido !== null
      ? Number(input.montoRecibido)
      : null;

  if (montoRecibido !== null && (!Number.isFinite(montoRecibido) || montoRecibido < 0)) {
    return {
      ok: false,
      error: "Monto recibido inválido",
      status: 400,
      retryable: false,
      code: "VALIDATION_ERROR",
    };
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr && esErrorTransitorio(authErr)) {
      return {
        ok: false,
        error: "No se pudo verificar la sesión por un error de red",
        status: 503,
        retryable: true,
        code: "TRANSIENT_ERROR",
      };
    }

    if (!user) {
      return {
        ok: false,
        error: "Sesión expirada. Volvé a iniciar sesión para sincronizar.",
        status: 401,
        retryable: false,
        code: "UNAUTHENTICATED",
      };
    }

    const acceso = await verificarAccesoOperativo();
    if (!acceso.ok) {
      return {
        ok: false,
        error: acceso.error,
        status: acceso.status,
        retryable: false,
        code: acceso.code,
      };
    }

    const { data, error } = await supabase.rpc("registrar_venta", {
      p_items: limpios,
      p_metodo: input.metodo,
      p_monto_recibido: montoRecibido,
      p_cliente_id: clienteId,
      p_idempotency_key: idempotencyKey,
      p_offline_created_at: input.offlineCreatedAt ?? null,
    });

    if (!error && data) {
      return {
        ok: true,
        data: data as string,
        status: 200,
        retryable: false,
      };
    }

    if (error && tieneCombos && /hay items con una cantidad inv[aá]lida/i.test(error.message ?? "")) {
      return {
        ok: false,
        error:
          "Falta ejecutar la migración SQL 0018 (Combos) en Supabase para registrar ventas con combos.",
        status: 409,
        retryable: false,
        code: "MIGRATION_REQUIRED",
      };
    }

    if (error && esFaltaMigracion0017(error)) {
      if (input.isOfflineSync) {
        return {
          ok: false,
          error:
            "Falta ejecutar la migración SQL 0017 en Supabase para sincronizar ventas offline con idempotencia.",
          status: 409,
          retryable: false,
          code: "MIGRATION_REQUIRED",
        };
      }

      // Compatibilidad temporal para ventas online si aún no se corrió la migración 0017.
      const fallback = await supabase.rpc("registrar_venta", {
        p_items: limpios,
        p_metodo: input.metodo,
        p_monto_recibido: montoRecibido,
        p_cliente_id: clienteId,
      });
      if (!fallback.error && fallback.data) {
        return {
          ok: true,
          data: fallback.data as string,
          status: 200,
          retryable: false,
        };
      }
      return clasificarErrorRpc(fallback.error ?? { message: "No se pudo registrar la venta" });
    }

    return clasificarErrorRpc(error ?? { message: "No se pudo registrar la venta" });
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Error de red al registrar la venta",
      status: 503,
      retryable: true,
      code: "TRANSIENT_ERROR",
    };
  }
}
