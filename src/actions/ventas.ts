"use server";

import { revalidatePath } from "next/cache";
import { registrarVentaConIdempotencia } from "@/lib/ventas-registro";
import type { ActionResult, MetodoPago } from "@/types";

/**
 * Registra una venta. `cantidad` es el número de unidades (entero >= 1) o los
 * kilos con hasta 3 decimales si el producto es pesable (`unidad_venta = 'kg'`).
 *
 * Acá sólo se descarta lo obviamente inválido (NaN, 0 o negativo); la
 * validación definitiva —enteros para productos por unidad, hasta gramos para
 * los pesables— y el descuento de stock los hace `registrar_venta` en la base
 * (migraciones 0010 / 0017), que es la única fuente de verdad.
 */
export async function registrarVenta(
  items: { producto_id?: string | null; combo_id?: string | null; cantidad: number }[],
  metodo: MetodoPago,
  montoRecibido?: number,
  clienteId?: string,
  options?: {
    idempotencyKey?: string;
    offlineCreatedAt?: string | null;
    isOfflineSync?: boolean;
  },
): Promise<ActionResult<string>> {
  const res = await registrarVentaConIdempotencia({
    items,
    metodo,
    montoRecibido: montoRecibido ?? null,
    clienteId: clienteId ?? null,
    idempotencyKey: options?.idempotencyKey ?? null,
    offlineCreatedAt: options?.offlineCreatedAt ?? null,
    isOfflineSync: options?.isOfflineSync ?? false,
  });

  if (!res.ok || !res.data) {
    return { ok: false, error: res.error ?? "No se pudo registrar la venta" };
  }

  revalidatePath("/", "layout");
  return { ok: true, data: res.data };
}

