import crypto from "crypto";
import { NextResponse } from "next/server";
import { parseExternalRefMP } from "@/lib/mercadopago-checkout";
import {
  getSupabaseAdmin,
  registrarPagoSuscripcionIdempotente,
  sincronizarPreapprovalEnSupabase,
} from "@/lib/mercadopago-sync";

/**
 * Valida la firma HMAC-SHA256 `x-signature` de Mercado Pago cuando
 * `MP_WEBHOOK_SECRET` está configurado en el servidor.
 */
function verificarFirmaMP(req: Request, dataId: string | undefined): boolean {
  const secret = process.env.MP_WEBHOOK_SECRET;
  if (!secret) return true; // Si no configuraron secret aún, no bloqueamos en modo desarrollo

  const xSignature = req.headers.get("x-signature");
  const xRequestId = req.headers.get("x-request-id");
  if (!xSignature || !dataId) return false;

  const parts = Object.fromEntries(
    xSignature.split(",").map((part) => {
      const [k, v] = part.trim().split("=");
      return [k, v];
    }),
  );
  const ts = parts.ts;
  const v1 = parts.v1;
  if (!ts || !v1) return false;

  const manifest = `id:${dataId.toLowerCase()};request-id:${xRequestId ?? ""};ts:${ts};`;
  const hmac = crypto.createHmac("sha256", secret).update(manifest).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(hmac, "hex"), Buffer.from(v1, "hex"));
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  try {
    const url = new URL(req.url);
    const body = await req.json().catch(() => ({}));

    const type: string = body.type || url.searchParams.get("type") || url.searchParams.get("topic") || "";
    const action: string = body.action || "";
    const resourceId: string | undefined =
      body?.data?.id?.toString() || url.searchParams.get("data.id") || url.searchParams.get("id") || undefined;

    if (!verificarFirmaMP(req, resourceId)) {
      return NextResponse.json({ error: "Firma de webhook inválida" }, { status: 401 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const mpToken = process.env.MP_ACCESS_TOKEN;

    if (!supabaseAdmin || !mpToken || !resourceId) {
      return NextResponse.json({
        received: true,
        skipped: !supabaseAdmin ? "missing_supabase_service_role" : !mpToken ? "missing_mp_token" : "missing_resource_id",
      });
    }

    // 1. Notificación de Suscripción (Preapproval)
    if (
      type === "subscription_preapproval" ||
      type === "preapproval" ||
      action.startsWith("subscription_preapproval")
    ) {
      const mpRes = await fetch(`https://api.mercadopago.com/preapproval/${resourceId}`, {
        headers: { Authorization: `Bearer ${mpToken}` },
      });
      if (!mpRes.ok) {
        return NextResponse.json({ error: "No se pudo consultar preapproval en MP" }, { status: 502 });
      }
      const mpData = (await mpRes.json()) as Record<string, unknown>;
      const syncRes = await sincronizarPreapprovalEnSupabase(supabaseAdmin, {
        resourceId,
        mpData,
      });
      if (!syncRes.ok) {
        console.error("Webhook MP preapproval sync error:", syncRes.error);
      }
    }

    // 2. Notificación de Pago (Cuota de suscripción, pago autorizado recurrente o "Llave en Mano")
    const esAuthorizedPayment =
      type === "subscription_authorized_payment" ||
      action.startsWith("subscription_authorized_payment");
    const esPayment = type === "payment" || action.startsWith("payment.");

    if (esPayment || esAuthorizedPayment) {
      const endpoint = esAuthorizedPayment
        ? `https://api.mercadopago.com/authorized_payments/${resourceId}`
        : `https://api.mercadopago.com/v1/payments/${resourceId}`;

      const payRes = await fetch(endpoint, {
        headers: { Authorization: `Bearer ${mpToken}` },
      });

      if (!payRes.ok) {
        console.error("Error consultando pago en MP:", endpoint, payRes.status);
      } else {
        const payData = await payRes.json();
        const { esLlaveEnMano, tenantId, usuarioId } = parseExternalRefMP(payData.external_reference);
        const rawStatus = esAuthorizedPayment
          ? payData?.payment?.status ?? payData?.status
          : payData?.status;
        const status = String(rawStatus || "").toLowerCase();
        const monto = Number(payData.transaction_amount) || 0;
        const moneda = String(payData.currency_id || "ARS");
        const preapprovalId = payData?.preapproval_id ? String(payData.preapproval_id) : null;
        const paymentId = esAuthorizedPayment && payData?.payment?.id
          ? String(payData.payment.id)
          : String(resourceId);

        if (status === "approved" && (tenantId || usuarioId || preapprovalId)) {
          let sub: { id: string; fecha_fin: string | null } | null = null;

          if (tenantId) {
            const { data, error } = await supabaseAdmin
              .from("suscripciones")
              .select("id, fecha_fin")
              .eq("tenant_id", tenantId)
              .maybeSingle();
            if (error) console.error("Error buscando suscripción por tenant_id:", error);
            sub = data as { id: string; fecha_fin: string | null } | null;
          } else if (usuarioId) {
            const { data, error } = await supabaseAdmin
              .from("suscripciones")
              .select("id, fecha_fin")
              .eq("usuario_id", usuarioId)
              .maybeSingle();
            if (error) console.error("Error buscando suscripción por usuario_id:", error);
            sub = data as { id: string; fecha_fin: string | null } | null;
          } else if (preapprovalId) {
            const { data, error } = await supabaseAdmin
              .from("suscripciones")
              .select("id, fecha_fin")
              .eq("proveedor_suscripcion_id", preapprovalId)
              .maybeSingle();
            if (error) console.error("Error buscando suscripción por preapproval_id:", error);
            sub = data as { id: string; fecha_fin: string | null } | null;
          }

          if (sub?.id) {
            // Si no es Llave en Mano, renovamos 30 días la suscripción mensual
            if (!esLlaveEnMano) {
              const baseMs = sub.fecha_fin ? Math.max(Date.now(), new Date(sub.fecha_fin).getTime()) : Date.now();
              const nuevaFin = new Date(baseMs + 30 * 24 * 60 * 60 * 1000).toISOString();
              const { error: updateErr } = await supabaseAdmin
                .from("suscripciones")
                .update({
                  estado: "activa",
                  proveedor: "mercadopago",
                  ...(preapprovalId ? { proveedor_suscripcion_id: preapprovalId } : {}),
                  fecha_fin: nuevaFin,
                  updated_at: new Date().toISOString(),
                })
                .eq("id", sub.id);
              if (updateErr) {
                console.error("Error renovando suscripción en webhook MP:", updateErr);
              }
            }

            await registrarPagoSuscripcionIdempotente(supabaseAdmin, {
              suscripcionId: sub.id,
              proveedorPagoId: `mp_${paymentId}`,
              monto,
              moneda,
              estado: esLlaveEnMano ? "llave_en_mano_aprobado" : "aprobado",
            });
          }
        }
      }
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Error en webhook de Mercado Pago:", error);
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 });
  }
}
