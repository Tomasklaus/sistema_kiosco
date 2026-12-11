import { redondearDinero, redondearStock } from "@/lib/producto-ui";
import { formatCantidad } from "@/lib/utils";
import type { ComboConDetalle, ProductoUI, UnidadVenta } from "@/types";

export const EMOJI_COMBO_DEFAULT = "🎁";

/**
 * Calcula dinámicamente cuántos combos completos se pueden armar con el stock
 * real de sus productos componentes: `min(Math.floor(producto.stock / item.cantidad))`.
 *
 * Opera en milésimas enteras para evitar imprecisiones binarias de coma flotante
 * en productos pesables (p. ej. `0.6 / 0.2 = 2.9999999999999996`).
 * Si falta algún componente, está inactivo o tiene stock <= 0 / insuficiente, retorna `0`.
 */
export function calcularStockCombo(
  items: ReadonlyArray<{ producto_id: string; cantidad: number }>,
  stockMap: ReadonlyMap<string, { stock: number; activo?: boolean }>,
): number {
  if (!items.length) return 0;

  let minimo = Infinity;

  for (const item of items) {
    const prod = stockMap.get(item.producto_id);
    if (!prod || prod.activo === false) return 0;

    const cantMiles = Math.round(Number(item.cantidad) * 1000);
    const stockMiles = Math.round(Number(prod.stock) * 1000);
    if (!Number.isFinite(cantMiles) || cantMiles <= 0) return 0;
    if (!Number.isFinite(stockMiles) || stockMiles <= 0) return 0;

    const posibles = Math.floor(stockMiles / cantMiles);
    if (posibles <= 0) return 0;
    if (posibles < minimo) minimo = posibles;
  }

  return Number.isFinite(minimo) ? minimo : 0;
}

/**
 * Calcula el costo sumado y precio de venta individual sumado de referencia
 * para comparar contra el precio promocional del combo.
 */
export function calcularTotalesReferenciaCombo(
  items: ReadonlyArray<{ cantidad: number; precio_costo: number; precio_venta: number }>,
): { costo_referencia: number; precio_referencia: number } {
  let costo = 0;
  let precio = 0;

  for (const it of items) {
    const cant = redondearStock(Number(it.cantidad) || 0);
    if (cant <= 0) continue;
    costo += cant * (Number(it.precio_costo) || 0);
    precio += cant * (Number(it.precio_venta) || 0);
  }

  return {
    costo_referencia: redondearDinero(costo),
    precio_referencia: redondearDinero(precio),
  };
}

/**
 * Resume los componentes de un combo en una cadena corta y legible.
 * Ej: "1× Salchichas + 1× Pan + 1× Gaseosa" o "0,25 kg Queso + 1× Pan".
 */
export function resumenComponentesCombo(
  items: ReadonlyArray<{ nombre: string; cantidad: number; unidad_venta?: UnidadVenta }>,
): string {
  if (!items.length) return "Sin productos";
  return items
    .map((it) => {
      const prefijo =
        it.unidad_venta === "kg"
          ? `${formatCantidad(it.cantidad)} kg`
          : `${formatCantidad(it.cantidad)}×`;
      return `${prefijo} ${it.nombre}`;
    })
    .join(" + ");
}

/**
 * Convierte un `ComboConDetalle` en un ítem unificado compatible con el POS y el carrito,
 * recalculando su stock disponible al vuelo contra el mapa de productos activos
 * (incluyendo descuentos optimistas por ventas offline pendientes).
 */
export function comboToProductoUI(
  combo: ComboConDetalle,
  productosActivosMap: ReadonlyMap<string, ProductoUI>,
): ProductoUI {
  const stockMap = new Map<string, { stock: number; activo?: boolean }>();
  for (const item of combo.items) {
    const activoEnPos = productosActivosMap.get(item.producto_id);
    if (activoEnPos) {
      stockMap.set(item.producto_id, {
        stock: activoEnPos.stock,
        activo: activoEnPos.activo,
      });
    } else if (item.producto) {
      // Si el producto no está en productosActivosMap pero el combo lo trae,
      // respetamos su estado real (si está inactivo o fue dado de baja, stock = 0).
      stockMap.set(item.producto_id, {
        stock: item.producto.activo ? item.producto.stock : 0,
        activo: item.producto.activo,
      });
    }
  }

  const stockDisponible = calcularStockCombo(combo.items, stockMap);

  return {
    id: combo.id,
    tenant_id: combo.tenant_id,
    categoria_id: null,
    categoria: "Combos",
    codigo_barras: combo.codigo_barras,
    nombre: combo.nombre,
    descripcion: combo.descripcion,
    precio_costo: combo.costo_referencia,
    precio_venta: combo.precio_venta,
    stock: stockDisponible,
    stock_minimo: 0,
    unidad_venta: "unit",
    acceso_rapido: combo.acceso_rapido,
    activo: combo.activo,
    emoji: combo.emoji_resuelto || combo.emoji || EMOJI_COMBO_DEFAULT,
    es_combo: true,
    combo_items: combo.items.map((it) => ({
      producto_id: it.producto_id,
      nombre: productosActivosMap.get(it.producto_id)?.nombre ?? it.producto?.nombre ?? "Producto",
      cantidad: it.cantidad,
      unidad_venta:
        productosActivosMap.get(it.producto_id)?.unidad_venta ??
        it.producto?.unidad_venta ??
        "unit",
    })),
  };
}
