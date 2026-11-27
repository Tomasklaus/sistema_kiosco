import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createStrictAdminClient } from "@/lib/supabase/admin";
import {
  aConfigPublica,
  obtenerAfipConfigPrivada,
  obtenerContextoAfip,
  type AfipConfigRow,
} from "@/lib/afip/client";
import {
  esCertPemValido,
  esKeyPemValida,
  limpiarDigitos,
  normalizarPem,
  validarCuit,
} from "@/lib/afip/fiscal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const configSchema = z.object({
  cuit: z
    .string()
    .transform((v) => limpiarDigitos(v))
    .refine((v) => validarCuit(v), "El CUIT ingresado no es válido (debe tener 11 dígitos)"),
  punto_venta: z.coerce
    .number()
    .int("El punto de venta debe ser un número entero")
    .min(1, "El punto de venta debe ser mayor o igual a 1")
    .max(99999, "El punto de venta no puede superar 99999"),
  condicion_iva: z.enum(["monotributo", "responsable_inscripto"]),
  environment: z.enum(["homologacion", "produccion"]),
  enabled: z.boolean().default(false),
  razon_social: z.string().trim().max(200).optional().nullable(),
  domicilio_comercial: z.string().trim().max(300).optional().nullable(),
  ingresos_brutos: z.string().trim().max(60).optional().nullable(),
  inicio_actividades: z
    .string()
    .trim()
    .optional()
    .nullable()
    .refine(
      (v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v),
      "La fecha de inicio de actividades debe tener formato YYYY-MM-DD",
    ),
  cert_content: z.string().max(65536).optional().nullable(),
  key_content: z.string().max(65536).optional().nullable(),
});

export async function GET() {
  try {
    const ctx = await obtenerContextoAfip();
    if (!ctx) {
      return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
    }

    const { row, migrado, error } = await obtenerAfipConfigPrivada(ctx.tenantId);
    if (!migrado) {
      return NextResponse.json({ ok: false, error, migrado: false }, { status: 503 });
    }
    if (error) {
      return NextResponse.json({ ok: false, error }, { status: 500 });
    }

    return NextResponse.json({ ok: true, config: aConfigPublica(row) });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Error al leer configuración AFIP" },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await obtenerContextoAfip();
    if (!ctx) {
      return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
    }
    if (ctx.rol === "cajero") {
      return NextResponse.json(
        { ok: false, error: "Solo el dueño o administrador puede modificar la configuración fiscal" },
        { status: 403 },
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = configSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: parsed.error.issues[0]?.message ?? "Datos fiscales inválidos" },
        { status: 400 },
      );
    }

    const data = parsed.data;
    const { row: existing, migrado, error: loadError } = await obtenerAfipConfigPrivada(ctx.tenantId);
    if (!migrado) {
      return NextResponse.json({ ok: false, error: loadError }, { status: 503 });
    }
    if (loadError) {
      return NextResponse.json({ ok: false, error: loadError }, { status: 500 });
    }

    let finalCert = existing?.cert_content ?? null;
    if (typeof data.cert_content === "string" && data.cert_content.trim().length > 0) {
      if (!esCertPemValido(data.cert_content)) {
        return NextResponse.json(
          {
            ok: false,
            error: "El archivo .crt no tiene un certificado PEM válido (-----BEGIN CERTIFICATE-----)",
          },
          { status: 400 },
        );
      }
      finalCert = normalizarPem(data.cert_content);
    }

    let finalKey = existing?.key_content ?? null;
    if (typeof data.key_content === "string" && data.key_content.trim().length > 0) {
      if (!esKeyPemValida(data.key_content)) {
        return NextResponse.json(
          {
            ok: false,
            error: "El archivo .key no tiene una clave privada PEM válida (-----BEGIN ... PRIVATE KEY-----)",
          },
          { status: 400 },
        );
      }
      finalKey = normalizarPem(data.key_content);
    }

    if (data.enabled && (!finalCert || !finalKey)) {
      return NextResponse.json(
        {
          ok: false,
          error: "Cargá el certificado (.crt) y la clave privada (.key) antes de habilitar la facturación",
        },
        { status: 400 },
      );
    }

    const admin = createStrictAdminClient();
    const payload = {
      tenant_id: ctx.tenantId,
      user_id: existing?.user_id ?? ctx.userId,
      cuit: data.cuit,
      punto_venta: data.punto_venta,
      condicion_iva: data.condicion_iva,
      razon_social: data.razon_social ? data.razon_social : null,
      domicilio_comercial: data.domicilio_comercial ? data.domicilio_comercial : null,
      ingresos_brutos: data.ingresos_brutos ? data.ingresos_brutos : null,
      inicio_actividades: data.inicio_actividades ? data.inicio_actividades : null,
      cert_content: finalCert,
      key_content: finalKey,
      environment: data.environment,
      enabled: data.enabled,
    };

    const { data: saved, error: saveError } = await admin
      .from("afip_configs")
      .upsert(payload, { onConflict: "tenant_id" })
      .select("*")
      .single();

    if (saveError) {
      return NextResponse.json({ ok: false, error: saveError.message }, { status: 500 });
    }

    revalidatePath("/configuracion");
    revalidatePath("/pos");

    return NextResponse.json({
      ok: true,
      config: aConfigPublica(saved as AfipConfigRow),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "No se pudo guardar la configuración AFIP" },
      { status: 500 },
    );
  }
}
