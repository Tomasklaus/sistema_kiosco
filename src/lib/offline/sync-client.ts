"use client";

import type { ComboConDetalle, MetodoPago, ProductoUI } from "@/types";

export interface VentaEnvioPayload {
  idempotency_key: string;
  items: { producto_id?: string | null; combo_id?: string | null; cantidad: number }[];
  metodo_pago: MetodoPago;
  monto_recibido: number | null;
  cliente_id: string | null;
  offline_created_at: string | null;
  is_offline_sync?: boolean;
}

export type EnvioVentaResultado =
  | { status: "ok"; ventaId: string }
  | { status: "network_error"; error: string }
  | { status: "rejected"; error: string; httpStatus: number; code?: string };

export interface CatalogoRemoto {
  tenantId: string;
  productos: ProductoUI[];
  combos: ComboConDetalle[];
  categorias: { id: string; nombre: string }[];
  clientes: { id: string; nombre: string }[];
  turnoAbierto: boolean;
}

interface VentaApiResponse {
  ok?: boolean;
  data?: string;
  error?: string;
  retryable?: boolean;
  code?: string;
}

export async function enviarVentaAlServidor(
  payload: VentaEnvioPayload,
  options?: { timeoutMs?: number },
): Promise<EnvioVentaResultado> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { status: "network_error", error: "Sin conexión a internet" };
  }

  const timeoutMs = options?.timeoutMs ?? 12000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch("/api/ventas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    let json: VentaApiResponse | null = null;

    try {
      json = (await res.json()) as VentaApiResponse;
    } catch {
      json = null;
    }

    if (res.ok && json?.ok && json.data) {
      return { status: "ok", ventaId: json.data };
    }

    if (res.status >= 500 || res.status === 0 || json?.retryable === true) {
      return {
        status: "network_error",
        error: json?.error ?? `Error de servidor (${res.status || "sin respuesta"})`,
      };
    }

    return {
      status: "rejected",
      httpStatus: res.status,
      code: json?.code,
      error: json?.error ?? "La venta fue rechazada por el servidor",
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { status: "network_error", error: "Tiempo de espera agotado al conectar con el servidor" };
    }
    return {
      status: "network_error",
      error: err instanceof Error ? err.message : "Error de red al enviar la venta",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function refrescarCatalogoOnline(options?: {
  timeoutMs?: number;
}): Promise<CatalogoRemoto | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return null;

  const timeoutMs = options?.timeoutMs ?? 10000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch("/api/catalogo", {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { ok?: boolean } & Partial<CatalogoRemoto>;
    if (!json.ok || !json.tenantId || !Array.isArray(json.productos)) return null;
    return {
      tenantId: json.tenantId,
      productos: json.productos,
      combos: Array.isArray(json.combos) ? json.combos : [],
      categorias: Array.isArray(json.categorias) ? json.categorias : [],
      clientes: Array.isArray(json.clientes) ? json.clientes : [],
      turnoAbierto: Boolean(json.turnoAbierto),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
