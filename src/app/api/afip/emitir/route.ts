import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createStrictAdminClient } from "@/lib/supabase/admin";
import {
  conTimeout,
  crearClienteAfip,
  extraerErrorAfip,
  obtenerAfipConfigPrivada,
  obtenerContextoAfip,
} from "@/lib/afip/client";
import {
  calcularImportesAfip,
  construirQrAfipUrl,
  fechaHoyArgentina,
  normalizarFechaCae,
  resolverReceptorYComprobante,
} from "@/lib/afip/fiscal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const emitirSchema = z.object({
  venta_id: z.string().uuid("El ID de venta no es válido"),
  receptor_doc_tipo: z
    .union([z.literal(80), z.literal(96), z.literal(99)])
    .optional(),
  receptor_doc_nro: z.union([z.string(), z.number()]).optional().nullable(),
  receptor_condicion_iva: z
    .union([z.literal(1), z.literal(4), z.literal(5), z.literal(6)])
    .optional(),
});

interface VentaFiscalRow {
  id: string;
  tenant_id: string;
  total: number;
  estado: "completada" | "anulada";
  afip_status: "none" | "pending" | "authorized" | "error";
  tipo_comprobante: number | null;
  punto_venta: number | null;
  numero_comprobante: number | null;
  cae: string | null;
  cae_vencimiento: string | null;
  qr_data: string | null;
  afip_error: string | null;
  receptor_doc_tipo: number | null;
  receptor_doc_nro: string | null;
  receptor_condicion_iva: number | null;
}

export async function POST(req: Request) {
  try {
    const ctx = await obtenerContextoAfip();
    if (!ctx) {
      return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    const parsed = emitirSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Solicitud de emisión inválida" },
        { status: 400 },
      );
    }

    const { venta_id } = parsed.data;
    const admin = createStrictAdminClient();

    const { data: ventaRaw, error: ventaErr } = await admin
      .from("ventas")
      .select(
        "id, tenant_id, total, estado, afip_status, tipo_comprobante, punto_venta, numero_comprobante, cae, cae_vencimiento, qr_data, afip_error, receptor_doc_tipo, receptor_doc_nro, receptor_condicion_iva",
      )
      .eq("id", venta_id)
      .eq("tenant_id", ctx.tenantId)
      .maybeSingle();

    if (ventaErr) {
      return NextResponse.json({ ok: false, error: ventaErr.message }, { status: 500 });
    }
    if (!ventaRaw) {
      return NextResponse.json({ ok: false, error: "Venta no encontrada" }, { status: 404 });
    }

    const venta = ventaRaw as unknown as VentaFiscalRow;

    if (venta.estado === "anulada") {
      return NextResponse.json(
        { ok: false, error: "No se puede facturar una venta anulada" },
        { status: 400 },
      );
    }

    // Idempotencia: si la venta ya tiene CAE autorizado, devolvemos los datos existentes
    if (venta.afip_status === "authorized" && venta.cae) {
      return NextResponse.json({
        ok: true,
        venta_id: venta.id,
        afip_status: "authorized",
        tipo_comprobante: venta.tipo_comprobante,
        punto_venta: venta.punto_venta,
        numero_comprobante: venta.numero_comprobante,
        cae: venta.cae,
        cae_vencimiento: venta.cae_vencimiento,
        qr_data: venta.qr_data,
      });
    }

    const { row: config, migrado, error: cfgErr } = await obtenerAfipConfigPrivada(ctx.tenantId);
    if (!migrado) {
      return NextResponse.json({ ok: false, error: cfgErr }, { status: 503 });
    }
    if (cfgErr) {
      return NextResponse.json({ ok: false, error: cfgErr }, { status: 500 });
    }
    if (!config || !config.enabled) {
      return NextResponse.json(
        {
          ok: false,
          error: "La facturación electrónica no está habilitada para este comercio en Configuración",
        },
        { status: 400 },
      );
    }
    if (!config.cert_content || !config.key_content) {
      return NextResponse.json(
        { ok: false, error: "Faltan cargar los certificados (.crt / .key) en Configuración" },
        { status: 400 },
      );
    }

    // En reintentos desde historial, si no vienen nuevos datos de receptor, reutilizamos los guardados
    const hayDatosReceptorNuevos =
      parsed.data.receptor_doc_tipo !== undefined ||
      parsed.data.receptor_doc_nro !== undefined ||
      parsed.data.receptor_condicion_iva !== undefined;

    let resuelto;
    try {
      resuelto = resolverReceptorYComprobante({
        condicionIvaEmisor: config.condicion_iva,
        docTipo: hayDatosReceptorNuevos ? parsed.data.receptor_doc_tipo : venta.receptor_doc_tipo,
        docNro: hayDatosReceptorNuevos ? parsed.data.receptor_doc_nro : venta.receptor_doc_nro,
        condicionIvaReceptor: hayDatosReceptorNuevos
          ? parsed.data.receptor_condicion_iva
          : venta.receptor_condicion_iva,
      });
    } catch (valErr) {
      return NextResponse.json(
        { ok: false, error: valErr instanceof Error ? valErr.message : "Datos del receptor inválidos" },
        { status: 400 },
      );
    }

    const { docTipo, docNro, condicionIvaReceptor, tipoComprobante } = resuelto;

    // Marcamos como pendiente antes de llamar a AFIP (sin revertir jamás la venta)
    await admin
      .from("ventas")
      .update({
        afip_status: "pending",
        afip_error: null,
        tipo_comprobante: tipoComprobante,
        punto_venta: config.punto_venta,
        receptor_doc_tipo: docTipo,
        receptor_doc_nro: String(docNro),
        receptor_condicion_iva: condicionIvaReceptor,
      })
      .eq("id", venta.id)
      .eq("tenant_id", ctx.tenantId);

    try {
      const afip = crearClienteAfip(config);
      const importes = calcularImportesAfip(Number(venta.total), tipoComprobante);
      const fecha = fechaHoyArgentina();

      const lastVoucherRaw = await conTimeout(
        afip.ElectronicBilling.getLastVoucher(config.punto_venta, tipoComprobante),
        25000,
        "Tiempo de espera agotado al consultar el último comprobante en AFIP",
      );
      const nextVoucher = Number(lastVoucherRaw ?? 0) + 1;

      const voucherData: Record<string, unknown> = {
        CantReg: 1,
        PtoVta: config.punto_venta,
        CbteTipo: tipoComprobante,
        Concepto: 1, // Productos
        DocTipo: docTipo,
        DocNro: docNro,
        CbteDesde: nextVoucher,
        CbteHasta: nextVoucher,
        CbteFch: fecha.afipInt,
        ImpTotal: importes.impTotal,
        ImpTotConc: 0,
        ImpNeto: importes.impNeto,
        ImpOpEx: 0,
        ImpIVA: importes.impIVA,
        ImpTrib: 0,
        MonId: "PES",
        MonCotiz: 1,
        CondicionIVAReceptorId: condicionIvaReceptor,
        ...(importes.iva ? { Iva: importes.iva } : {}),
      };

      const afipRes = (await conTimeout(
        afip.ElectronicBilling.createVoucher(voucherData),
        30000,
        "Tiempo de espera agotado esperando autorización (CAE) de AFIP",
      )) as { CAE?: string; CAEFchVto?: string } | null;

      const cae = afipRes?.CAE ? String(afipRes.CAE).trim() : "";
      if (!cae) {
        throw new Error("AFIP no devolvió un número de CAE válido");
      }

      const caeVencimiento = normalizarFechaCae(afipRes?.CAEFchVto);
      const qrData = construirQrAfipUrl({
        fecha: fecha.iso,
        cuit: config.cuit,
        ptoVta: config.punto_venta,
        tipoCmp: tipoComprobante,
        nroCmp: nextVoucher,
        importe: importes.impTotal,
        tipoDocRec: docTipo,
        nroDocRec: docNro,
        codAut: cae,
      });

      const { error: updateOkErr } = await admin
        .from("ventas")
        .update({
          afip_status: "authorized",
          tipo_comprobante: tipoComprobante,
          punto_venta: config.punto_venta,
          numero_comprobante: nextVoucher,
          cae,
          cae_vencimiento: caeVencimiento,
          qr_data: qrData,
          afip_error: null,
          afip_emitted_at: new Date().toISOString(),
        })
        .eq("id", venta.id)
        .eq("tenant_id", ctx.tenantId);

      if (updateOkErr) {
        // Incluso si falló guardar en BD tras tener CAE, intentamos informar claramente
        return NextResponse.json(
          {
            ok: false,
            error: `AFIP autorizó el CAE ${cae}, pero falló al guardar en base de datos: ${updateOkErr.message}`,
            venta_id: venta.id,
            afip_status: "error",
          },
          { status: 500 },
        );
      }

      revalidatePath("/ventas");
      revalidatePath("/caja");

      return NextResponse.json({
        ok: true,
        venta_id: venta.id,
        afip_status: "authorized",
        tipo_comprobante: tipoComprobante,
        punto_venta: config.punto_venta,
        numero_comprobante: nextVoucher,
        cae,
        cae_vencimiento: caeVencimiento,
        qr_data: qrData,
      });
    } catch (afipErr) {
      const errorMsg = extraerErrorAfip(afipErr).slice(0, 1000);

      // Guardamos el error sin revertir la venta ni tocar el stock/caja
      await admin
        .from("ventas")
        .update({
          afip_status: "error",
          afip_error: errorMsg,
        })
        .eq("id", venta.id)
        .eq("tenant_id", ctx.tenantId);

      revalidatePath("/ventas");
      revalidatePath("/caja");

      return NextResponse.json(
        {
          ok: false,
          error: errorMsg,
          venta_id: venta.id,
          afip_status: "error",
          tipo_comprobante: tipoComprobante,
          punto_venta: config.punto_venta,
          numero_comprobante: null,
          cae: null,
          cae_vencimiento: null,
          qr_data: null,
        },
        { status: 502 },
      );
    }
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Error interno al emitir factura" },
      { status: 500 },
    );
  }
}
