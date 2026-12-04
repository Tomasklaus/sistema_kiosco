import { NextResponse } from "next/server";
import { obtenerCaja } from "@/actions/caja";
import { listarClientesBasico } from "@/actions/clientes";
import { listarCategorias, listarProductosPos } from "@/actions/productos";
import { obtenerSesion } from "@/actions/sesion";
import { puedeVerCostos } from "@/lib/permisos";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const sesion = await obtenerSesion();
    if (!sesion) {
      return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
    }
    if (!sesion.activo) {
      return NextResponse.json({ ok: false, error: "Usuario inactivo" }, { status: 403 });
    }

    const [productosRes, categorias, clientes, caja] = await Promise.all([
      listarProductosPos(),
      listarCategorias(),
      listarClientesBasico(),
      obtenerCaja(),
    ]);

    if (!productosRes.ok) {
      return NextResponse.json(
        { ok: false, error: "No se pudo consultar el catálogo en Supabase" },
        { status: 503 },
      );
    }

    const puedeEditar = puedeVerCostos(sesion.rol);
    const productosFiltrados = puedeEditar
      ? productosRes.data
      : productosRes.data.map((p) => ({ ...p, precio_costo: 0 }));

    return NextResponse.json({
      ok: true,
      tenantId: sesion.tenantId,
      productos: productosFiltrados,
      categorias,
      clientes,
      turnoAbierto: !!caja,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Error de red al consultar el catálogo",
      },
      { status: 503 },
    );
  }
}
