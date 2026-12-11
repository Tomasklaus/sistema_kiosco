import { InventarioScreen } from "@/components/inventario/inventario-screen";
import { obtenerCaja } from "@/actions/caja";
import { listarCombos } from "@/actions/combos";
import { listarCategorias, listarProductos } from "@/actions/productos";
import { obtenerSesion } from "@/actions/sesion";
import { EMOJI_CATEGORIA, EMOJI_POR_CATEGORIA } from "@/lib/producto-ui";
import type { CategoriaConUso } from "@/types";

export default async function InventarioPage({
  searchParams,
}: {
  searchParams: Promise<{ codigo?: string; tab?: string }>;
}) {
  const [productos, combos, categoriasBase, { codigo, tab }, sesion, caja] = await Promise.all([
    listarProductos(),
    listarCombos(),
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

  // Si es cajero, ocultamos precios de costo de los productos y combos que llegan al cliente
  const productosFiltrados = esCajero
    ? productos.map((p) => ({ ...p, precio_costo: 0 }))
    : productos;

  const combosFiltrados = esCajero
    ? combos.map((c) => ({
        ...c,
        costo_referencia: 0,
        items: c.items.map((it) => ({
          ...it,
          producto: it.producto ? { ...it.producto, precio_costo: 0 } : null,
        })),
      }))
    : combos;

  return (
    <InventarioScreen
      productos={productosFiltrados}
      combos={combosFiltrados}
      categorias={categorias}
      codigoInicial={codigo}
      tabInicial={tab === "combos" ? "combos" : "productos"}
      ocultarCostos={esCajero}
      turnoAbierto={!!caja}
    />
  );
}
