"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { parseExternalRefMP } from "@/lib/mercadopago-checkout";
import { getSupabaseAdmin, sincronizarPreapprovalEnSupabase } from "@/lib/mercadopago-sync";
import type { ActionResult } from "@/types";

async function buscarPreapprovalAutorizado(
  mpToken: string,
  tenantId: string,
  userId: string,
): Promise<{ id: string; data: Record<string, unknown> } | { error: string }> {
  const searchUrl =
    "https://api.mercadopago.com/preapproval/search?status=authorized&sort=date_created:desc&limit=30";

  const res = await fetch(searchUrl, {
    headers: {
      Authorization: `Bearer ${mpToken}`,
    },
    cache: "no-store",
  });

  if (!res.ok) {
    const errorBody = await res.text().catch(() => "");
    console.error("Error buscando suscripciones en Mercado Pago:", res.status, errorBody);
    return { error: "No se pudo buscar la suscripción en Mercado Pago" };
  }

  const json = (await res.json()) as { results?: unknown };
  const results = Array.isArray(json?.results) ? (json.results as Record<string, unknown>[]) : [];

  const match = results.find((item) => {
    const ref = parseExternalRefMP(item.external_reference);
    return ref.tenantId === tenantId || ref.usuarioId === userId;
  });

  if (!match || !match.id) {
    return {
      error: "Todavía no encontramos una suscripción autorizada en Mercado Pago para este comercio.",
    };
  }

  return { id: String(match.id), data: match };
}

/**
 * Confirma inmediatamente una suscripción (preapproval) de Mercado Pago al volver
 * desde el checkout o al pulsar "Verificar suscripción", incluso si Mercado Pago
 * no incluyó `preapproval_id` en la URL de retorno.
 */
export async function confirmarSuscripcionMercadoPago(
  preapprovalId?: string | null,
): Promise<ActionResult<{ estado: string }>> {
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
    const idParam = preapprovalId?.trim() || "";
    let resourceId = idParam;
    let mpData: Record<string, unknown>;

    if (idParam) {
      const res = await fetch(`https://api.mercadopago.com/preapproval/${encodeURIComponent(idParam)}`, {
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

      mpData = (await res.json()) as Record<string, unknown>;
    } else {
      const found = await buscarPreapprovalAutorizado(
        mpToken,
        profile.tenant_id as string,
        user.id,
      );
      if ("error" in found) {
        return { ok: false, error: found.error };
      }
      resourceId = found.id;
      mpData = found.data;
    }

    const syncRes = await sincronizarPreapprovalEnSupabase(supabaseAdmin, {
      resourceId,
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
