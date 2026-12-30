"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { obtenerTokenPayPal } from "@/actions/configuracion";
import { parseExternalRefMP } from "@/lib/mercadopago-checkout";
import { getSupabaseAdmin, registrarPagoSuscripcionIdempotente } from "@/lib/mercadopago-sync";
import type { ActionResult } from "@/types";

/**
 * Confirma inmediatamente una suscripción de PayPal recién aprobada en el navegador
 * sin esperar a que el webhook asíncrono impacte.
 */
export async function confirmarSuscripcionPayPal(subscriptionId: string): Promise<ActionResult> {
  const id = subscriptionId?.trim();
  if (!id) return { ok: false, error: "ID de suscripción no provisto" };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "No autenticado" };

  const { data: profile } = await supabase
    .from("profiles")
    .select("tenant_id")
    .eq("id", user.id)
    .single();

  if (!profile?.tenant_id) return { ok: false, error: "Negocio no encontrado" };

  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) {
    return { ok: false, error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor" };
  }

  const authPP = await obtenerTokenPayPal();
  if (!authPP || !authPP.token) return { ok: false, error: "Error de conexión con PayPal" };

  try {
    const res = await fetch(`${authPP.apiBase}/v1/billing/subscriptions/${encodeURIComponent(id)}`, {
      headers: {
        Authorization: `Bearer ${authPP.token}`,
        "Content-Type": "application/json",
      },
      cache: "no-store",
    });

    if (!res.ok) {
      return { ok: false, error: "No se pudo consultar el estado de la suscripción en PayPal" };
    }

    const data = await res.json();
    const status = String(data?.status || "").toUpperCase();

    // Si PayPal devuelve custom_id con tenantId, verificamos que corresponda al comercio actual.
    const { tenantId: refTenantId } = parseExternalRefMP(data?.custom_id);
    if (refTenantId && refTenantId !== profile.tenant_id) {
      return { ok: false, error: "La suscripción no corresponde a este comercio" };
    }

    if (status === "ACTIVE" || status === "APPROVED") {
      // 30 días a partir de hoy
      const ahora = Date.now();
      const ahoraIso = new Date(ahora).toISOString();
      const nuevaFin = new Date(ahora + 30 * 24 * 60 * 60 * 1000).toISOString();

      const { data: upserted, error: upsertErr } = await supabaseAdmin
        .from("suscripciones")
        .upsert(
          {
            tenant_id: profile.tenant_id,
            usuario_id: user.id,
            estado: "activa",
            proveedor: "paypal",
            proveedor_suscripcion_id: id,
            plan: "Plan Pioneros Internacional (PayPal)",
            precio: 20.0,
            moneda: "USD",
            fecha_inicio: ahoraIso,
            fecha_fin: nuevaFin,
            updated_at: ahoraIso,
          },
          { onConflict: "tenant_id" },
        )
        .select("id")
        .maybeSingle();

      if (upsertErr) {
        console.error("Error haciendo upsert en suscripciones (PayPal):", upsertErr);
        return { ok: false, error: upsertErr.message };
      }

      if (upserted?.id) {
        await registrarPagoSuscripcionIdempotente(supabaseAdmin, {
          suscripcionId: String(upserted.id),
          proveedorPagoId: `pp_sub_${id}`,
          monto: 20.0,
          moneda: "USD",
          estado: "aprobado",
        });
      }

      revalidatePath("/configuracion");
      revalidatePath("/suscripcion");
      revalidatePath("/", "layout");
      return { ok: true };
    }

    return { ok: false, error: `Estado de la suscripción: ${status}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Error al confirmar suscripción" };
  }
}
