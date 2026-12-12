import ExcelJS from "exceljs";
import { NextRequest, NextResponse } from "next/server";
import { esPlatformAdmin } from "@/actions/admin";
import { obtenerSesion } from "@/actions/sesion";
import { puedeVerCostos } from "@/lib/permisos";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE_SIZE = 1000;
const MAX_PRODUCTOS = 10000;
const MAX_VENTAS = 25000;

const TZ_AR = "America/Argentina/Buenos_Aires";

const fmtFechaAr = new Intl.DateTimeFormat("es-AR", {
  timeZone: TZ_AR,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const fmtYmdAr = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ_AR,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function sanitizarNombreArchivo(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function formatearFechaAr(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return fmtFechaAr.format(d);
}

function escaparCsv(valor: unknown): string {
  const texto = valor === null || valor === undefined ? "" : String(valor);
  if (/[",\r\n;]/.test(texto)) {
    return `"${texto.replace(/"/g, '""')}"`;
  }
  return texto;
}

function construirCsv(headers: string[], filas: unknown[][]): string {
  const lineas = [headers.map(escaparCsv).join(",")];
  for (const fila of filas) {
    lineas.push(fila.map(escaparCsv).join(","));
  }
  return `\uFEFF${lineas.join("\r\n")}`;
}

type RelNombre = { nombre: string } | { nombre: string }[] | null | undefined;

function nombreRel(rel: RelNombre, fallback: string): string {
  if (!rel) return fallback;
  if (Array.isArray(rel)) return rel[0]?.nombre ?? fallback;
  return rel.nombre ?? fallback;
}

interface ProductoExportRow {
  id: string;
  codigo_barras: string | null;
  nombre: string;
  unidad_venta: string | null;
  precio_costo: number | string;
  precio_venta: number | string;
  stock: number | string;
  stock_minimo: number | string;
  activo: boolean;
  categorias?: RelNombre;
}

interface VentaExportRow {
  id: string;
  created_at: string;
  estado: string;
  metodo_pago: string;
  total: number | string;
  clientes?: RelNombre;
  venta_items?: Array<{
    nombre_producto: string;
    cantidad: number | string;
  }> | null;
}

async function fetchPaged<T>(
  limite: number,
  buildPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const acumulado: T[] = [];
  let from = 0;

  while (acumulado.length < limite) {
    const to = Math.min(from + PAGE_SIZE - 1, limite - 1);
    const { data, error } = await buildPage(from, to);
    if (error) {
      throw new Error(error.message);
    }
    const lote = data ?? [];
    acumulado.push(...lote);
    if (lote.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  return acumulado;
}

function labelMetodoPago(metodo: string): string {
  switch (metodo) {
    case "efectivo":
      return "Efectivo";
    case "mercadopago":
      return "Mercado Pago / Transf.";
    case "tarjeta":
      return "Tarjeta";
    case "cuenta_corriente":
      return "Cuenta Corriente";
    default:
      return metodo;
  }
}

function resumenItemsVenta(
  items: VentaExportRow["venta_items"],
): string {
  if (!Array.isArray(items) || items.length === 0) return "";
  return items
    .map((it) => `${Number(it.cantidad) || 0}x ${it.nombre_producto}`)
    .join(" | ");
}

/**
 * Exporta catálogo y/o ventas del comercio autenticado en formato Excel (.xlsx) o CSV.
 * No bloquea por suscripción vencida ni comercio suspendido: garantiza que el
 * comerciante siempre pueda descargar sus propios datos.
 */
export async function GET(request: NextRequest) {
  const [sesion, esAdmin] = await Promise.all([
    obtenerSesion(),
    esPlatformAdmin(),
  ]);

  if (!sesion) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  }
  if (!sesion.activo) {
    return NextResponse.json({ error: "Usuario desactivado" }, { status: 403 });
  }
  if (!esAdmin && !puedeVerCostos(sesion.rol)) {
    return NextResponse.json(
      { error: "Solo el dueño o administrador puede exportar el respaldo completo" },
      { status: 403 },
    );
  }

  const sp = request.nextUrl.searchParams;
  const formato = sp.get("formato") === "csv" ? "csv" : "xlsx";
  const tipo = sp.get("tipo") === "ventas" ? "ventas" : "catalogo";

  const supabase = await createClient();
  const negocioSlug = sanitizarNombreArchivo(sesion.negocio) || "comercio";
  const fechaYmd = fmtYmdAr.format(new Date());

  try {
    if (formato === "csv") {
      if (tipo === "ventas") {
        const ventas = await fetchPaged<VentaExportRow>(MAX_VENTAS, (from, to) =>
          supabase
            .from("ventas")
            .select(
              "id, created_at, estado, metodo_pago, total, clientes(nombre), venta_items(nombre_producto, cantidad)",
            )
            .order("created_at", { ascending: false })
            .range(from, to),
        );

        const csv = construirCsv(
          ["Fecha", "ID Venta", "Estado", "Medio de Pago", "Cliente", "Total", "Detalle"],
          ventas.map((v) => [
            formatearFechaAr(v.created_at),
            v.id,
            v.estado === "anulada" ? "Anulada" : "Completada",
            labelMetodoPago(v.metodo_pago),
            nombreRel(v.clientes, "Consumidor Final"),
            Number(v.total) || 0,
            resumenItemsVenta(v.venta_items),
          ]),
        );

        return new NextResponse(csv, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="ventas-${negocioSlug}-${fechaYmd}.csv"`,
            "Cache-Control": "no-store",
          },
        });
      }

      const productos = await fetchPaged<ProductoExportRow>(MAX_PRODUCTOS, (from, to) =>
        supabase
          .from("productos")
          .select(
            "id, codigo_barras, nombre, unidad_venta, precio_costo, precio_venta, stock, stock_minimo, activo, categorias(nombre)",
          )
          .order("nombre", { ascending: true })
          .range(from, to),
      );

      const csv = construirCsv(
        [
          "Codigo Barras",
          "Nombre",
          "Categoria",
          "Unidad",
          "Precio Costo",
          "Precio Venta",
          "Stock",
          "Stock Minimo",
          "Estado",
        ],
        productos.map((p) => [
          p.codigo_barras ?? "",
          p.nombre,
          nombreRel(p.categorias, "Sin categoría"),
          p.unidad_venta === "kg" ? "kg" : "unidad",
          Number(p.precio_costo) || 0,
          Number(p.precio_venta) || 0,
          Number(p.stock) || 0,
          Number(p.stock_minimo) || 0,
          p.activo ? "Activo" : "Inactivo",
        ]),
      );

      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="catalogo-${negocioSlug}-${fechaYmd}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    // Formato Excel (.xlsx) con ambas hojas: Catálogo + Ventas
    const [productos, ventas] = await Promise.all([
      fetchPaged<ProductoExportRow>(MAX_PRODUCTOS, (from, to) =>
        supabase
          .from("productos")
          .select(
            "id, codigo_barras, nombre, unidad_venta, precio_costo, precio_venta, stock, stock_minimo, activo, categorias(nombre)",
          )
          .order("nombre", { ascending: true })
          .range(from, to),
      ),
      fetchPaged<VentaExportRow>(MAX_VENTAS, (from, to) =>
        supabase
          .from("ventas")
          .select(
            "id, created_at, estado, metodo_pago, total, clientes(nombre), venta_items(nombre_producto, cantidad)",
          )
          .order("created_at", { ascending: false })
          .range(from, to),
      ),
    ]);

    const wb = new ExcelJS.Workbook();
    wb.creator = "MiKioskoStock";
    wb.created = new Date();

    const fillHeader: ExcelJS.Fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF0F172A" },
    };

    const wsCat = wb.addWorksheet("Catálogo");
    wsCat.columns = [
      { header: "Código de barras", key: "codigo", width: 20 },
      { header: "Nombre", key: "nombre", width: 36 },
      { header: "Categoría", key: "categoria", width: 20 },
      { header: "Unidad", key: "unidad", width: 12 },
      { header: "Precio Costo", key: "costo", width: 15 },
      { header: "Precio Venta", key: "venta", width: 15 },
      { header: "Stock", key: "stock", width: 12 },
      { header: "Stock Mínimo", key: "minimo", width: 14 },
      { header: "Estado", key: "estado", width: 12 },
    ];
    const headCat = wsCat.getRow(1);
    headCat.height = 22;
    headCat.eachCell((cell) => {
      cell.fill = fillHeader;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    });

    for (const p of productos) {
        const row = wsCat.addRow({
        codigo: p.codigo_barras ?? "",
        nombre: p.nombre,
        categoria: nombreRel(p.categorias, "Sin categoría"),
        unidad: p.unidad_venta === "kg" ? "kg" : "unidad",
        costo: Number(p.precio_costo) || 0,
        venta: Number(p.precio_venta) || 0,
        stock: Number(p.stock) || 0,
        minimo: Number(p.stock_minimo) || 0,
        estado: p.activo ? "Activo" : "Inactivo",
      });
      row.getCell("costo").numFmt = '"$ "#,##0.00';
      row.getCell("venta").numFmt = '"$ "#,##0.00';
      row.getCell("stock").numFmt = "#,##0.###";
      row.getCell("minimo").numFmt = "#,##0.###";
    }

    const wsVentas = wb.addWorksheet("Ventas");
    wsVentas.columns = [
      { header: "Fecha (AR)", key: "fecha", width: 20 },
      { header: "ID Venta", key: "id", width: 38 },
      { header: "Estado", key: "estado", width: 14 },
      { header: "Medio de Pago", key: "metodo", width: 22 },
      { header: "Cliente", key: "cliente", width: 24 },
      { header: "Total", key: "total", width: 16 },
      { header: "Ítems", key: "items", width: 50 },
    ];
    const headVentas = wsVentas.getRow(1);
    headVentas.height = 22;
    headVentas.eachCell((cell) => {
      cell.fill = fillHeader;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    });

    for (const v of ventas) {
      const row = wsVentas.addRow({
        fecha: formatearFechaAr(v.created_at),
        id: v.id,
        estado: v.estado === "anulada" ? "Anulada" : "Completada",
        metodo: labelMetodoPago(v.metodo_pago),
        cliente: nombreRel(v.clientes, "Consumidor Final"),
        total: Number(v.total) || 0,
        items: resumenItemsVenta(v.venta_items),
      });
      row.getCell("total").numFmt = '"$ "#,##0.00';
    }

    const buffer = await wb.xlsx.writeBuffer();
    return new NextResponse(new Uint8Array(buffer as ArrayBuffer), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="respaldo-${negocioSlug}-${fechaYmd}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("Error exportando respaldo:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "No se pudo generar el respaldo" },
      { status: 500 },
    );
  }
}
