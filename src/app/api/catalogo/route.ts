import { NextResponse } from "next/server";
import { esPlatformAdmin } from "@/actions/admin";
import { obtenerCaja } from "@/actions/caja";
import { listarClientesBasico } from "@/actions/clientes";
import { listarCombosPos } from "@/actions/combos";
import { listarCategorias, listarProductosPos } from "@/actions/productos";
import { obtenerSesion } from "@/actions/sesion";
import { puedeVerCostos } from "@/lib/permisos";
import { mensajeBloqueoSuscripcion } from "@/lib/suscripcion";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [sesion, esAdmin] = await Promise.all([
      obtenerSesion(),
      esPlatformAdmin(),
    ]);
    if (!sesion) {
      return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
    }
    if (!sesion.activo) {
      return NextResponse.json({ ok: false, error: "Usuario inactivo" }, { status: 403 });
    }
    if (!esAdmin && !sesion.suscripcion.operativa) {
      return NextResponse.json(
        {
          ok: false,
          code: "SUBSCRIPTION_INACTIVE",
          error: mensajeBloqueoSuscripcion(sesion.suscripcion),
        },
        { status: 403 },
      );
    }

    const [productosRes, combosRes, categorias, clientes, caja] = await Promise.all([
      listarProductosPos(),
      listarCombosPos(),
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

    const combosFiltrados = puedeEditar
      ? combosRes.data
      : combosRes.data.map((c) => ({
          ...c,
          costo_referencia: 0,
          items: c.items.map((it) => ({
            ...it,
            producto: it.producto ? { ...it.producto, precio_costo: 0 } : null,
          })),
        }));

    return NextResponse.json({
      ok: true,
      tenantId: sesion.tenantId,
      productos: productosFiltrados,
      combos: combosFiltrados,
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
