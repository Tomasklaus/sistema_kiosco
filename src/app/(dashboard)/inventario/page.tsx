import { InventarioScreen } from "@/components/inventario/inventario-screen";
import { obtenerCaja } from "@/actions/caja";
import { listarCategorias, listarProductos } from "@/actions/productos";
import { obtenerSesion } from "@/actions/sesion";
import { EMOJI_CATEGORIA, EMOJI_POR_CATEGORIA } from "@/lib/producto-ui";
import type { CategoriaConUso } from "@/types";

export default async function InventarioPage({ searchParams }: { searchParams: Promise<{ codigo?: string }> }) {
  const [productos, categoriasBase, { codigo }, sesion, caja] = await Promise.all([
    listarProductos(),
    listarCategorias(),
    searchParams,
    obtenerSesion(),
    obtenerCaja(),
  ]);

  const conteoPorCategoria = new Map<string, number>();
  for (const p of productos) {
    if (p.categoria_id) {
      conteoPorCategoria.set(p.categoria_id, (conteoPorCategoria.get(p.categoria_id) ?? 0) + 1);
    }
  }
  const categorias: CategoriaConUso[] = categoriasBase.map((c) => ({
    ...c,
    productos: conteoPorCategoria.get(c.id) ?? 0,
    emoji: EMOJI_POR_CATEGORIA[c.nombre] ?? EMOJI_CATEGORIA,
  }));

  const esCajero = sesion?.rol === "cajero";

  // Si es cajero, ocultamos precios de costo de los productos que llegan al cliente
  const productosFiltrados = esCajero
    ? productos.map((p) => ({ ...p, precio_costo: 0 }))
    : productos;

  return (
    <InventarioScreen 
      productos={productosFiltrados} 
      categorias={categorias} 
      codigoInicial={codigo}
      ocultarCostos={esCajero}
      turnoAbierto={!!caja}
    />
  );
}
