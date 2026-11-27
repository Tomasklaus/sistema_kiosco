import { NextResponse } from "next/server";
import { createStrictAdminClient } from "@/lib/supabase/admin";
import {
  conTimeout,
  crearClienteAfip,
  extraerErrorAfip,
  obtenerAfipConfigPrivada,
  obtenerContextoAfip,
} from "@/lib/afip/client";
import { infoComprobante } from "@/lib/afip/fiscal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const ctx = await obtenerContextoAfip();
    if (!ctx) {
      return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
    }
    if (ctx.rol === "cajero") {
      return NextResponse.json(
        { ok: false, error: "Solo el dueño o administrador puede probar la conexión fiscal" },
        { status: 403 },
      );
    }

    const { row: config, migrado, error } = await obtenerAfipConfigPrivada(ctx.tenantId);
    if (!migrado) {
      return NextResponse.json({ ok: false, error }, { status: 503 });
    }
    if (error) {
      return NextResponse.json({ ok: false, error }, { status: 500 });
    }
    if (!config) {
      return NextResponse.json(
        {
          ok: false,
          error: "Primero guardá el CUIT, Punto de Venta y los certificados antes de probar la conexión",
        },
        { status: 404 },
      );
    }
    if (!config.cert_content || !config.key_content) {
      return NextResponse.json(
        { ok: false, error: "Falta cargar el certificado (.crt) o la clave privada (.key)" },
        { status: 400 },
      );
    }

    const admin = createStrictAdminClient();
    const tipoDefault = config.condicion_iva === "monotributo" ? 11 : 6;
    const compInfo = infoComprobante(tipoDefault);

    try {
      const afip = crearClienteAfip(config);

      const serverStatus = await conTimeout(
        afip.ElectronicBilling.getServerStatus(),
        20000,
        "Timeout consultando el estado de servidores de AFIP/ARCA",
      );

      const lastVoucherRaw = await conTimeout(
        afip.ElectronicBilling.getLastVoucher(config.punto_venta, tipoDefault),
        20000,
        "Timeout consultando el último comprobante autorizado en AFIP/ARCA",
      );

      const ultimoComprobante = Number(lastVoucherRaw ?? 0);
      const okMsg = `Conexión exitosa (${config.environment}). Último comprobante ${compInfo.nombre} PV ${String(config.punto_venta).padStart(5, "0")}: #${ultimoComprobante}`;

      await admin
        .from("afip_configs")
        .update({
          last_test_at: new Date().toISOString(),
          last_test_ok: true,
          last_test_message: okMsg,
        })
        .eq("id", config.id);

      return NextResponse.json({
        ok: true,
        data: {
          serverStatus,
          punto_venta: config.punto_venta,
          tipo_comprobante: tipoDefault,
          tipo_comprobante_nombre: compInfo.nombre,
          ultimo_comprobante: ultimoComprobante,
          environment: config.environment,
          message: okMsg,
        },
      });
    } catch (afipErr) {
      const msg = extraerErrorAfip(afipErr);
      await admin
        .from("afip_configs")
        .update({
          last_test_at: new Date().toISOString(),
          last_test_ok: false,
          last_test_message: msg.slice(0, 500),
        })
        .eq("id", config.id);

      return NextResponse.json({ ok: false, error: msg }, { status: 502 });
    }
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Error al probar conexión con AFIP" },
      { status: 500 },
    );
  }
}
