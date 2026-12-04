import { NextRequest, NextResponse } from "next/server";
import { obtenerContextoAfip } from "@/lib/afip/client";
import { generarExcelVentas } from "@/lib/export/excel-ventas";
import { generarPdfVentas } from "@/lib/export/pdf-ventas";
import { cargarDatosExportacion } from "@/lib/export/ventas-export-data";
import { puedeVerCostos } from "@/lib/permisos";
import type { MetodoPago } from "@/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const METODOS_VALIDOS = new Set<MetodoPago>([
  "efectivo",
  "mercadopago",
  "tarjeta",
  "cuenta_corriente",
]);

function sanitizarNombreArchivo(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

export async function GET(request: NextRequest) {
  const ctx = await obtenerContextoAfip();
  if (!ctx) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  }

  const sp = request.nextUrl.searchParams;
  const formato = sp.get("formato") === "pdf" ? "pdf" : "xlsx";
  const metodoParam = sp.get("metodo");
  const metodoFiltro =
    metodoParam && METODOS_VALIDOS.has(metodoParam as MetodoPago)
      ? (metodoParam as MetodoPago)
      : null;

  const origen = sp.get("origen") === "reportes" ? "reportes" : "ventas";
  const incluirRentabilidad = origen === "reportes" && puedeVerCostos(ctx.rol);

  const datos = await cargarDatosExportacion({
    params: {
      r: sp.get("r") ?? undefined,
      fecha: sp.get("fecha") ?? undefined,
      mes: sp.get("mes") ?? undefined,
      anio: sp.get("anio") ?? undefined,
      desde: sp.get("desde") ?? undefined,
      hasta: sp.get("hasta") ?? undefined,
    },
    metodoFiltro,
    incluirRentabilidad,
    ctx,
  });

  if (datos.error) {
    return NextResponse.json({ error: datos.error }, { status: 500 });
  }

  const negocioSlug = sanitizarNombreArchivo(ctx.negocioNombre) || "comercio";
  const baseName = `mikioskostock-${negocioSlug}-${datos.periodo.slugArchivo}`;

  if (formato === "pdf") {
    const buffer = generarPdfVentas(datos);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${baseName}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const buffer = await generarExcelVentas(datos);
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${baseName}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
