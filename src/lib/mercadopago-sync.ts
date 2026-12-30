import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { parseExternalRefMP } from "@/lib/mercadopago-checkout";

export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key);
}

/**
 * Registra un pago en `historial_pagos_suscripcion` de forma idempotente.
 * Evita `.upsert(..., { onConflict: "proveedor_pago_id" })` porque el índice único
 * `un_pago_proveedor_suscripcion` es parcial (`WHERE proveedor_pago_id IS NOT NULL`)
 * y PostgreSQL rechaza ON CONFLICT sin predicado (error 42P10).
 */
export async function registrarPagoSuscripcionIdempotente(
  supabaseAdmin: SupabaseClient,
  params: {
    suscripcionId: string;
    proveedorPagoId: string;
    monto: number;
    moneda: string;
    estado: string;
  },
): Promise<{ inserted: boolean; error?: string }> {
  const { data: existente, error: selectErr } = await supabaseAdmin
    .from("historial_pagos_suscripcion")
    .select("id")
    .eq("proveedor_pago_id", params.proveedorPagoId)
    .maybeSingle();

  if (selectErr) {
    console.error("Error consultando historial_pagos_suscripcion:", selectErr);
    return { inserted: false, error: selectErr.message };
  }
  if (existente?.id) {
    return { inserted: false };
  }

  const { error: insertErr } = await supabaseAdmin.from("historial_pagos_suscripcion").insert({
    suscripcion_id: params.suscripcionId,
    proveedor_pago_id: params.proveedorPagoId,
    monto: params.monto,
    moneda: params.moneda,
    estado: params.estado,
    fecha_pago: new Date().toISOString(),
  });

  if (insertErr) {
    // Si otro proceso concurrente insertó el mismo proveedor_pago_id, tratamos como idempotente.
    if (insertErr.code === "23505") {
      return { inserted: false };
    }
    console.error("Error insertando historial_pagos_suscripcion:", insertErr);
    return { inserted: false, error: insertErr.message };
  }

  return { inserted: true };
}

export async function sincronizarPreapprovalEnSupabase(
  supabaseAdmin: SupabaseClient,
  params: {
    resourceId: string;
    mpData: Record<string, unknown>;
    expectedTenantId?: string;
  },
): Promise<
  | { ok: true; estadoInterno: string; suscripcionId: string | null }
  | { ok: false; error: string }
> {
  const { tenantId, usuarioId } = parseExternalRefMP(params.mpData.external_reference);
  const mpStatus = String(params.mpData.status || "").toLowerCase();

  const estadoInterno =
    mpStatus === "authorized"
      ? "activa"
      : mpStatus === "paused"
        ? "pausada"
        : mpStatus === "cancelled"
          ? "cancelada"
          : "pendiente";

  const autoRecurring = (params.mpData.auto_recurring ?? {}) as Record<string, unknown>;
  const monto = Number(autoRecurring.transaction_amount) || 20000;
  const moneda = String(autoRecurring.currency_id || "ARS");
  const nuevaFechaFin =
    estadoInterno === "activa"
      ? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
      : undefined;

  let finalTenantId = tenantId;
  const finalUserId = usuarioId;

  if (!finalTenantId && finalUserId) {
    const { data: prof, error: profErr } = await supabaseAdmin
      .from("profiles")
      .select("tenant_id")
      .eq("id", finalUserId)
      .maybeSingle();
    if (profErr) {
      console.error("Error resolviendo tenant_id desde profiles:", profErr);
    }
    finalTenantId = (prof?.tenant_id as string | undefined) ?? null;
  }

  if (params.expectedTenantId && finalTenantId && finalTenantId !== params.expectedTenantId) {
    return { ok: false, error: "La suscripción no corresponde a este comercio" };
  }

  if (!finalTenantId && params.expectedTenantId) {
    finalTenantId = params.expectedTenantId;
  }

  let suscripcionId: string | null = null;
  const ahoraIso = new Date().toISOString();

  if (finalTenantId && finalUserId) {
    const { data: upserted, error: upsertErr } = await supabaseAdmin
      .from("suscripciones")
      .upsert(
        {
          tenant_id: finalTenantId,
          usuario_id: finalUserId,
          estado: estadoInterno,
          proveedor: "mercadopago",
          proveedor_suscripcion_id: String(params.resourceId),
          plan: "Plan Pioneros Mensual (MP)",
          precio: monto,
          moneda,
          fecha_inicio: ahoraIso,
          ...(nuevaFechaFin ? { fecha_fin: nuevaFechaFin } : {}),
          updated_at: ahoraIso,
        },
        { onConflict: "tenant_id" },
      )
      .select("id")
      .maybeSingle();

    if (upsertErr) {
      console.error("Error haciendo upsert en suscripciones (MP):", upsertErr);
      return { ok: false, error: upsertErr.message };
    }
    suscripcionId = (upserted?.id as string | undefined) ?? null;
  } else if (finalUserId) {
    const { data: updated, error: updateErr } = await supabaseAdmin
      .from("suscripciones")
      .update({
        estado: estadoInterno,
        proveedor: "mercadopago",
        proveedor_suscripcion_id: String(params.resourceId),
        ...(nuevaFechaFin ? { fecha_fin: nuevaFechaFin } : {}),
        updated_at: ahoraIso,
      })
      .eq("usuario_id", finalUserId)
      .select("id")
      .maybeSingle();

    if (updateErr) {
      console.error("Error actualizando suscripciones por usuario_id (MP):", updateErr);
      return { ok: false, error: updateErr.message };
    }
    suscripcionId = (updated?.id as string | undefined) ?? null;
  } else {
    return { ok: false, error: "No se pudo identificar el comercio de la suscripción" };
  }

  if (estadoInterno === "activa" && suscripcionId) {
    await registrarPagoSuscripcionIdempotente(supabaseAdmin, {
      suscripcionId,
      proveedorPagoId: `mp_preapproval_${params.resourceId}`,
      monto,
      moneda,
      estado: "aprobado",
    });
  }

  return { ok: true, estadoInterno, suscripcionId };
}
