"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSupabaseAdmin, sincronizarPreapprovalEnSupabase } from "@/lib/mercadopago-sync";
import type { ActionResult } from "@/types";

/**
 * Confirma inmediatamente una suscripción (preapproval) de Mercado Pago al volver
 * desde el checkout, sin esperar a que el webhook asíncrono impacte.
 */
export async function confirmarSuscripcionMercadoPago(
  preapprovalId: string,
): Promise<ActionResult<{ estado: string }>> {
  const id = preapprovalId?.trim();
  if (!id) return { ok: false, error: "ID de suscripción de Mercado Pago no provisto" };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "No autenticado" };

  const { data: profile } = await supabase
    .from("profiles")
    .select("tenant_id")
    .eq("id", user.id)
    .single();

  if (!profile?.tenant_id) return { ok: false, error: "Negocio no encontrado" };

  const mpToken = process.env.MP_ACCESS_TOKEN;
  if (!mpToken) {
    return { ok: false, error: "Falta configurar MP_ACCESS_TOKEN en el servidor" };
  }

  const supabaseAdmin = getSupabaseAdmin();
  if (!supabaseAdmin) {
    return { ok: false, error: "Falta configurar SUPABASE_SERVICE_ROLE_KEY en el servidor" };
  }

  try {
    const res = await fetch(`https://api.mercadopago.com/preapproval/${encodeURIComponent(id)}`, {
      headers: {
        Authorization: `Bearer ${mpToken}`,
      },
      cache: "no-store",
    });

    if (!res.ok) {
      const errorBody = await res.text().catch(() => "");
      console.error("Error consultando preapproval en Mercado Pago:", res.status, errorBody);
      return { ok: false, error: "No se pudo consultar la suscripción en Mercado Pago" };
    }

    const mpData = (await res.json()) as Record<string, unknown>;
    const syncRes = await sincronizarPreapprovalEnSupabase(supabaseAdmin, {
      resourceId: id,
      mpData,
      expectedTenantId: profile.tenant_id as string,
    });

    if (!syncRes.ok) {
      return { ok: false, error: syncRes.error };
    }

    revalidatePath("/configuracion");
    revalidatePath("/suscripcion");
    revalidatePath("/", "layout");

    if (syncRes.estadoInterno === "activa") {
      return { ok: true, data: { estado: syncRes.estadoInterno } };
    }

    return {
      ok: false,
      error: `La suscripción todavía figura como "${String(mpData.status ?? syncRes.estadoInterno)}" en Mercado Pago.`,
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Error al confirmar la suscripción en Mercado Pago",
    };
  }
}
