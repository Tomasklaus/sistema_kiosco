"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { esMotivoCompraProveedor } from "@/lib/bitacora";
import { createClient } from "@/lib/supabase/server";
import { verificarAccesoOperativo } from "@/lib/suscripcion-guard";
import { nuevoIdOperacion } from "@/lib/utils";
import {
  normalizarEmoji, normalizarNombreProducto, normalizarUnidadVenta, redondearDinero, redondearStock,
  toUI, validarProducto,
} from "@/lib/producto-ui";
import type { ActionResult, EstadoPagoCompra, MetodoPagoEgreso, ProductoUI, UnidadVenta } from "@/types";

/** Campos de un producto editables en cualquier pantalla (inventario, POS, etc.). */
export type ProductoEditable = {
  nombre?: string;
  categoria_id?: string | null;
  precio_costo?: number;
  precio_venta?: number;
  stock?: number;
  stock_minimo?: number;
  codigo_barras?: string | null;
  emoji?: string | null;
  acceso_rapido?: boolean;
  /** `"unit"` = por unidad, `"kg"` = por peso (migración 0010). */
  unidad_venta?: UnidadVenta;
};

/**
 * Contexto del cambio de stock para la bitácora de caja (migración 0008).
 * `motivo`: compra_proveedor, reposicion, merma_rotura, ajuste_inventario…
 * `afecta_caja`: la operatoria también movió dinero (por defecto, sí cuando
 * el stock sube).
 */
export type ContextoStock = {
  motivo?: string;
  detalle?: string;
  afecta_caja?: boolean;
  /** Nº de comprobante / factura, para no duplicar el vínculo. */
  referencia?: string;
  /**
   * Con qué se pagó la mercadería (migración 0011): `efectivo` descuenta la
   * caja física; `mercadopago` (transferencia / MP) la deja intacta.
   */
  metodo_pago?: MetodoPagoEgreso;
  /**
   * Stock que el usuario VIO al editar. Con este dato se aplica la diferencia
   * (`stock nuevo − stock anterior`) sobre el stock real de la base, en lugar
   * de pisarlo con un valor absoluto que pudo quedar viejo (ventas en el medio).
   */
  stock_anterior?: number;
  /** Id del guardado (ver `nuevoIdOperacion`): un reintento no suma dos veces. */
  operacion_id?: string;
};

/** ¿La base todavía no tiene la RPC `ajustar_stock_producto` (migración 0015)? */
function faltaRpcStock(error: { code?: string; message: string }): boolean {
  return error.code === "PGRST202" || error.code === "42883"
    || /could not find the function|ajustar_stock_producto.*does not exist/i.test(error.message);
}

export async function listarProductos(): Promise<ProductoUI[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("productos").select("*, categorias(nombre)").eq("activo", true).order("nombre");
  return (data ?? []).map(toUI);
}

/**
 * Variante tolerante a fallos de red/base para el POS: distingue un catálogo
 * vacío legítimo de una falla de consulta para decidir si usar caché local.
 */
export async function listarProductosPos(): Promise<{ ok: boolean; data: ProductoUI[] }> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("productos")
      .select("*, categorias(nombre)")
      .eq("activo", true)
      .order("nombre");
    if (error) return { ok: false, data: [] };
    return { ok: true, data: (data ?? []).map(toUI) };
  } catch {
    return { ok: false, data: [] };
  }
}

export async function listarCategorias(): Promise<{ id: string; nombre: string }[]> {
  const supabase = await createClient();
  const { data } = await supabase.from("categorias").select("id, nombre").order("nombre");
  return data ?? [];
}

export async function crearProducto(input: {
  codigo_barras: string; nombre: string; precio_costo: number; precio_venta: number;
  stock: number; stock_minimo: number; categoria_id: string | null; emoji?: string | null;
  acceso_rapido?: boolean; unidad_venta?: UnidadVenta;
}): Promise<ActionResult> {
  const acceso = await verificarAccesoOperativo();
  if (!acceso.ok) return { ok: false, error: acceso.error };

  const nombre = normalizarNombreProducto(input.nombre);
  const datos = {
    nombre: nombre ?? "",
    precio_costo: redondearDinero(input.precio_costo),
    precio_venta: redondearDinero(input.precio_venta),
  };
  const invalido = validarProducto(datos);
  if (invalido) return { ok: false, error: invalido };

  const codigoLimpio = input.codigo_barras.trim() || null;
  const supabase = await createClient();
  if (codigoLimpio) {
    const { data: comboConCodigo } = await supabase
      .from("combos")
      .select("id, nombre")
      .eq("codigo_barras", codigoLimpio)
      .eq("activo", true)
      .limit(1)
      .maybeSingle();
    if (comboConCodigo) {
      return {
        ok: false,
        error: `Ese código de barras ya está asignado al combo "${(comboConCodigo as { nombre: string }).nombre}"`,
      };
    }
  }

  const { error } = await supabase.from("productos").insert({
    ...input,
    ...datos,
    stock: redondearStock(input.stock),
    stock_minimo: redondearStock(input.stock_minimo),
    codigo_barras: codigoLimpio,
    emoji: normalizarEmoji(input.emoji),
    acceso_rapido: Boolean(input.acceso_rapido),
    // Por defecto "por unidad": es el comportamiento histórico del kiosco.
    unidad_venta: normalizarUnidadVenta(input.unidad_venta),
  });
  if (error) return { ok: false, error: mensajeErrorProducto(error) };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Traduce los errores de Postgres a algo que se entienda en la pantalla. */
function mensajeErrorProducto(error: { code?: string; message: string; details?: string | null }): string {
  if (error.code === "23505") return "Ya existe un producto con ese código";
  // Columna `unidad_venta` inexistente: falta aplicar la migración 0010.
  if (error.code === "42703" || error.code === "PGRST204") {
    return "Falta aplicar la migración 0010 (productos pesables) en la base de datos";
  }
  // Valor inválido del enum unidad_venta (por si llega algo raro desde el cliente).
  if (error.code === "22P02") return "El tipo de venta del producto no es válido";
  return error.message;
}


/** Edición parcial de un producto. Cualquier campo omitido queda intacto. */
export async function actualizarProducto(
  id: string,
  campos: ProductoEditable,
  contexto?: ContextoStock,
): Promise<ActionResult> {
  const acceso = await verificarAccesoOperativo();
  if (!acceso.ok) return { ok: false, error: acceso.error };

  const payload: ProductoEditable = { ...campos };

  if ("nombre" in payload) {
    const nombre = normalizarNombreProducto(payload.nombre);
    if (!nombre) return { ok: false, error: "El nombre del producto es obligatorio" };
    payload.nombre = nombre;
  }
  if ("precio_costo" in payload) {
    const costo = redondearDinero(payload.precio_costo ?? 0);
    if (costo < 0) return { ok: false, error: "El costo no puede ser negativo" };
    payload.precio_costo = costo;
  }
  if ("precio_venta" in payload) {
    const venta = redondearDinero(payload.precio_venta ?? 0);
    if (venta < 0) return { ok: false, error: "El precio de venta no puede ser negativo" };
    payload.precio_venta = venta;
  }
  if ("stock" in payload) payload.stock = redondearStock(payload.stock ?? 0);
  if ("stock_minimo" in payload) {
    const minimo = redondearStock(payload.stock_minimo ?? 0);
    if (minimo < 0) return { ok: false, error: "El stock mínimo no puede ser negativo" };
    payload.stock_minimo = minimo;
  }
  if ("codigo_barras" in payload) payload.codigo_barras = payload.codigo_barras?.trim() || null;
  if ("emoji" in payload) payload.emoji = normalizarEmoji(payload.emoji);
  if ("unidad_venta" in payload) payload.unidad_venta = normalizarUnidadVenta(payload.unidad_venta);
  if ("categoria_id" in payload) payload.categoria_id = payload.categoria_id || null;

  if (!Object.keys(payload).length) return { ok: false, error: "No hay cambios para guardar" };

  const supabase = await createClient();

  if (payload.codigo_barras) {
    const { data: comboConCodigo } = await supabase
      .from("combos")
      .select("id, nombre")
      .eq("codigo_barras", payload.codigo_barras)
      .eq("activo", true)
      .limit(1)
      .maybeSingle();
    if (comboConCodigo) {
      return {
        ok: false,
        error: `Ese código de barras ya está asignado al combo "${(comboConCodigo as { nombre: string }).nombre}"`,
      };
    }
  }

  // Cambio de stock como DIFERENCIA (migración 0015): se suma/resta sobre el
  // stock real con bloqueo de fila, en la misma transacción que el contexto de
  // la bitácora, y es idempotente por `operacion_id`.
  const stockAnterior = contexto?.stock_anterior;
  if ("stock" in payload && typeof stockAnterior === "number" && Number.isFinite(stockAnterior)) {
    const delta = redondearStock((payload.stock ?? 0) - redondearStock(stockAnterior));
    const { stock: _descartado, ...resto } = payload;
    void _descartado;

    if (Object.keys(resto).length) {
      const { error } = await supabase.from("productos")
        .update({ ...resto, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) return { ok: false, error: mensajeErrorProducto(error) };
    }

    if (delta !== 0) {
      const { error } = await supabase.rpc("ajustar_stock_producto", {
        p_producto: id,
        p_cantidad: delta,
        p_operacion: contexto?.operacion_id || nuevoIdOperacion(),
        p_motivo: contexto?.motivo ?? null,
        p_detalle: contexto?.detalle ?? null,
        p_afecta_caja: contexto?.afecta_caja ?? null,
        p_referencia: contexto?.referencia ?? null,
        p_metodo_pago: contexto?.metodo_pago ?? null,
      });
      if (error) {
        if (!faltaRpcStock(error)) return { ok: false, error: error.message };
        // Sin la migración 0015: comportamiento anterior (stock absoluto).
        return actualizarProducto(id, { stock: payload.stock }, { ...contexto, stock_anterior: undefined });
      }
    }
    revalidatePath("/", "layout");
    return { ok: true };
  }

  // El trigger de la migración 0008 registra el cambio de stock en la bitácora
  // con este motivo (si la migración no está aplicada, el valor se ignora).
  await supabase.rpc("set_bitacora_contexto", {
    p_motivo: contexto?.motivo ?? null,
    p_detalle: contexto?.detalle ?? null,
    p_afecta_caja: contexto?.afecta_caja ?? null,
    p_referencia: contexto?.referencia ?? null,
  });

  // Migración 0011: el medio de pago del egreso. Va en una llamada aparte para
  // que, si la base todavía no tiene la migración, el cambio de stock se guarde
  // igual (el medio queda como efectivo, el comportamiento histórico).
  if (contexto?.metodo_pago) {
    await supabase.rpc("set_bitacora_metodo_pago", { p_metodo_pago: contexto.metodo_pago });
  }

  const { error } = await supabase.from("productos").update({ ...payload, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return { ok: false, error: mensajeErrorProducto(error) };
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Baja lógica: conserva las ventas históricas y saca el producto de POS/catálogo. */
export async function eliminarProducto(id: string): Promise<ActionResult> {
  const acceso = await verificarAccesoOperativo();
  if (!acceso.ok) return { ok: false, error: acceso.error };

  const supabase = await createClient();
  const { error } = await supabase.from("productos")
    .update({ activo: false, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function aplicarAumentoCategoria(categoriaId: string, porcentaje: number): Promise<ActionResult<number>> {
  const acceso = await verificarAccesoOperativo();
  if (!acceso.ok) return { ok: false, error: acceso.error };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("aplicar_aumento_categoria", {
    p_categoria: categoriaId, p_porcentaje: porcentaje,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true, data: data as number };
}

export async function cargarDatosDemo(): Promise<ActionResult> {
  const acceso = await verificarAccesoOperativo();
  if (!acceso.ok) return { ok: false, error: acceso.error };

  const supabase = await createClient();
  const { error } = await supabase.rpc("cargar_datos_demo");
  if (error) return { ok: false, error: error.message };
  revalidatePath("/", "layout");
  return { ok: true };
}

export type ItemCompraMercaderia = {
  producto_id: string;
  cantidad: number;
  costo_unitario?: number;
};

export type InputCompraMercaderia = {
  items: ItemCompraMercaderia[];
  estado_pago: EstadoPagoCompra;
  proveedor?: string | null;
  total?: number | null;
  motivo?: string;
  referencia?: string | null;
  detalle?: string | null;
  operacion_id?: string;
};

export type ResultadoCompraMercaderia = {
  compra_id: string;
  movimiento_id: string | null;
  estado_pago: EstadoPagoCompra;
  total: number;
  duplicado?: boolean;
};

/**
 * Registra un ingreso de mercadería / compra a proveedor (1 o varios productos):
 * - Suma el stock de los productos ingresados.
 * - Según `estado_pago`:
 *     1) `efectivo`:      registra automáticamente el egreso en efectivo en la caja activa.
 *     2) `transferencia`: registra automáticamente el egreso en el saldo digital (MP/Transf.) de la caja activa.
 *     3) `pendiente`:     suma el stock sin descontar dinero de la caja (Cuenta corriente).
 * - Vincula la actualización de stock y el movimiento de caja por `compra_id` / `referencia`.
 * - Si se elige descontar de caja (`efectivo` o `transferencia`) y no hay una caja abierta,
 *   devuelve un mensaje claro sin modificar el stock.
 */
/** Genera un UUID v4 determinístico a partir de una semilla (para idempotencia en fallbacks). */
function uuidDeterministico(seed: string): string {
  const bytes = Buffer.from(createHash("sha256").update(seed).digest().subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = bytes.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export type ItemIngresoStock = {
  producto_id: string;
  cantidad: number;
};

export type InputIngresoStockSinDinero = {
  items: ItemIngresoStock[];
  motivo?: string;
  detalle?: string | null;
  operacion_id?: string;
};

export type ResultadoIngresoStockSinDinero = {
  operacion_id: string;
  movimiento_id: string | null;
  motivo: string;
  items_count: number;
  duplicado?: boolean;
};

/**
 * Registra un ingreso de stock SIN movimiento de dinero ni deuda con proveedor
 * (reposición desde depósito, ajuste por inventario, devolución, carga inicial):
 * - Suma únicamente `productos.stock` (NO modifica `precio_costo`).
 * - NO crea registros en `compras_proveedor` ni egresos en caja.
 * - NO exige un turno de caja abierto; si hay uno, deja una `nota_stock` ($0) en la bitácora.
 */
export async function registrarIngresoStockSinDinero(
  input: InputIngresoStockSinDinero,
): Promise<ActionResult<ResultadoIngresoStockSinDinero>> {
  const acceso = await verificarAccesoOperativo();
  if (!acceso.ok) return { ok: false, error: acceso.error };

  const consolidado = new Map<string, number>();
  for (const it of input.items ?? []) {
    const cant = redondearStock(Number(it.cantidad) || 0);
    if (!it.producto_id || cant <= 0) continue;
    consolidado.set(it.producto_id, redondearStock((consolidado.get(it.producto_id) ?? 0) + cant));
  }
  const itemsLimpios: ItemIngresoStock[] = [...consolidado.entries()].map(([producto_id, cantidad]) => ({
    producto_id,
    cantidad,
  }));

  if (!itemsLimpios.length) {
    return { ok: false, error: "Ingresá al menos un producto con cantidad mayor a cero" };
  }

  const motivo = input.motivo?.trim().toLowerCase() || "reposicion";
  if (esMotivoCompraProveedor(motivo)) {
    return { ok: false, error: "Para compras a proveedor usá registrarCompraMercaderia" };
  }

  const opId = input.operacion_id || nuevoIdOperacion();
  const detalle = input.detalle?.trim() || null;
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("registrar_ingreso_stock_sin_dinero", {
    p_items: itemsLimpios,
    p_motivo: motivo,
    p_detalle: detalle,
    p_operacion: opId,
  });

  if (!error && data) {
    revalidatePath("/", "layout");
    return { ok: true, data: data as ResultadoIngresoStockSinDinero };
  }

  // Fallback si la migración 0020 todavía no se aplicó en Supabase.
  const faltaRpc0020 =
    error &&
    (error.code === "PGRST202" ||
      error.code === "42883" ||
      /could not find the function|registrar_ingreso_stock_sin_dinero.*does not exist/i.test(error.message));

  if (!faltaRpc0020) {
    return { ok: false, error: error?.message ?? "No se pudo registrar el ingreso de stock" };
  }

  const ids = itemsLimpios.map((i) => i.producto_id);
  const { data: prodsActuales, error: prodErr } = await supabase
    .from("productos")
    .select("id, nombre, stock, unidad_venta")
    .in("id", ids);

  if (prodErr || !prodsActuales?.length) {
    return { ok: false, error: prodErr?.message ?? "No se encontraron los productos seleccionados" };
  }

  const mapaProd = new Map(
    (prodsActuales as { id: string; nombre: string; stock: number; unidad_venta: UnidadVenta }[]).map((p) => [p.id, p]),
  );

  // Validar todos los ítems antes de modificar cualquier fila.
  for (const it of itemsLimpios) {
    const p = mapaProd.get(it.producto_id);
    if (!p) {
      return { ok: false, error: "Uno de los productos seleccionados no existe" };
    }
    if (p.unidad_venta !== "kg" && it.cantidad % 1 !== 0) {
      return { ok: false, error: `"${p.nombre}" se vende por unidad y requiere cantidad entera` };
    }
  }

  const refIngreso = `ingreso:${opId}`;
  for (const it of itemsLimpios) {
    const p = mapaProd.get(it.producto_id)!;
    const { error: errRpc } = await supabase.rpc("ajustar_stock_producto", {
      p_producto: it.producto_id,
      p_cantidad: it.cantidad,
      p_operacion: uuidDeterministico(`${opId}:${it.producto_id}`),
      p_motivo: motivo,
      p_detalle: detalle,
      p_afecta_caja: false,
      p_referencia: refIngreso,
      p_metodo_pago: null,
    });

    if (errRpc) {
      if (!faltaRpcStock(errRpc)) {
        return { ok: false, error: errRpc.message };
      }
      const rUpd = await actualizarProducto(
        p.id,
        { stock: redondearStock(Number(p.stock ?? 0) + it.cantidad) },
        {
          motivo,
          detalle: detalle ?? undefined,
          afecta_caja: false,
          referencia: refIngreso,
        },
      );
      if (!rUpd.ok) return { ok: false, error: rUpd.error ?? `Error al actualizar stock de ${p.nombre}` };
    }
  }

  revalidatePath("/", "layout");
  return {
    ok: true,
    data: {
      operacion_id: opId,
      movimiento_id: null,
      motivo,
      items_count: itemsLimpios.length,
    },
  };
}

export async function registrarCompraMercaderia(
  input: InputCompraMercaderia,
): Promise<ActionResult<ResultadoCompraMercaderia>> {
  const acceso = await verificarAccesoOperativo();
  if (!acceso.ok) return { ok: false, error: acceso.error };

  const itemsLimpios = (input.items ?? [])
    .map((it) => ({
      producto_id: it.producto_id,
      cantidad: redondearStock(Number(it.cantidad) || 0),
      costo_unitario:
        it.costo_unitario !== undefined && Number(it.costo_unitario) >= 0
          ? redondearDinero(Number(it.costo_unitario))
          : undefined,
    }))
    .filter((it) => it.producto_id && it.cantidad > 0);

  if (!itemsLimpios.length) {
    return { ok: false, error: "Ingresá al menos un producto con cantidad mayor a cero" };
  }

  const opId = input.operacion_id || nuevoIdOperacion();
  const detalle = input.detalle?.trim() || null;
  const motivo = input.motivo?.trim() || "compra_proveedor";

  // Defensa en profundidad: motivos sin movimiento de dinero nunca crean compras ni egresos.
  if (!esMotivoCompraProveedor(motivo)) {
    const resSinDinero = await registrarIngresoStockSinDinero({
      items: itemsLimpios.map(({ producto_id, cantidad }) => ({ producto_id, cantidad })),
      motivo,
      detalle,
      operacion_id: opId,
    });
    if (!resSinDinero.ok || !resSinDinero.data) {
      return { ok: false, error: resSinDinero.error ?? "No se pudo registrar el ingreso de stock" };
    }
    return {
      ok: true,
      data: {
        compra_id: resSinDinero.data.operacion_id,
        movimiento_id: resSinDinero.data.movimiento_id,
        estado_pago: "pendiente",
        total: 0,
        duplicado: resSinDinero.data.duplicado,
      },
    };
  }

  const estado: EstadoPagoCompra =
    input.estado_pago === "efectivo" || input.estado_pago === "transferencia"
      ? input.estado_pago
      : "pendiente";

  const totalExplicit =
    input.total !== null && input.total !== undefined ? redondearDinero(Number(input.total)) : null;

  if ((estado === "efectivo" || estado === "transferencia") && totalExplicit !== null && totalExplicit <= 0) {
    return {
      ok: false,
      error: "Indicá un monto total de compra mayor a $0 para descontar de la caja (o elegí Pendiente / Cuenta corriente).",
    };
  }

  const proveedor = input.proveedor?.trim() || null;
  const referencia = input.referencia?.trim() || null;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("registrar_compra_mercaderia", {
    p_items: itemsLimpios,
    p_estado_pago: estado,
    p_proveedor: proveedor,
    p_total: totalExplicit,
    p_motivo: motivo,
    p_referencia: referencia,
    p_detalle: detalle,
    p_operacion: opId,
  });

  if (!error && data) {
    revalidatePath("/", "layout");
    return { ok: true, data: data as ResultadoCompraMercaderia };
  }

  // Fallback si la migración 0016 todavía no se corrió en Supabase
  const faltaRpc0016 =
    error &&
    (error.code === "PGRST202" ||
      error.code === "42883" ||
      /could not find the function|registrar_compra_mercaderia.*does not exist/i.test(error.message));

  if (!faltaRpc0016) {
    return { ok: false, error: error?.message ?? "No se pudo registrar el ingreso de mercadería" };
  }

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "No autenticado" };

  const { data: turnoAbierto } = await supabase
    .from("turnos_caja")
    .select("id")
    .eq("estado", "abierto")
    .eq("usuario_apertura", user.id)
    .maybeSingle();

  if ((estado === "efectivo" || estado === "transferencia") && !turnoAbierto) {
    return {
      ok: false,
      error: `No hay una caja abierta. Abrí un turno de caja para descontar el pago en ${
        estado === "efectivo" ? "efectivo" : "transferencia / Mercado Pago"
      } o elegí "Pendiente / Cuenta corriente".`,
    };
  }

  // Leer productos actuales para calcular costos y actualizar stock
  const ids = itemsLimpios.map((i) => i.producto_id);
  const { data: prodsActuales, error: prodErr } = await supabase
    .from("productos")
    .select("id, nombre, stock, precio_costo")
    .in("id", ids);

  if (prodErr || !prodsActuales?.length) {
    return { ok: false, error: prodErr?.message ?? "No se encontraron los productos seleccionados" };
  }

  const mapaProd = new Map(
    (prodsActuales as { id: string; nombre: string; stock: number; precio_costo: number }[]).map((p) => [p.id, p]),
  );

  let totalCalculado = 0;
  const nombresResumen: string[] = [];

  for (const it of itemsLimpios) {
    const p = mapaProd.get(it.producto_id);
    if (!p) continue;
    const costo = it.costo_unitario !== undefined && it.costo_unitario > 0 ? it.costo_unitario : Number(p.precio_costo ?? 0);
    totalCalculado += redondearDinero(it.cantidad * costo);
    nombresResumen.push(`${p.nombre} (+${it.cantidad})`);
  }

  const totalFinal = totalExplicit !== null ? totalExplicit : redondearDinero(totalCalculado);
  if ((estado === "efectivo" || estado === "transferencia") && totalFinal <= 0) {
    return {
      ok: false,
      error: "Indicá un monto total de compra mayor a $0 para descontar de la caja (o elegí Pendiente / Cuenta corriente).",
    };
  }

  const refCompra = referencia || `compra:${opId}`;

  // Actualizar stock de cada producto
  for (let idx = 0; idx < itemsLimpios.length; idx++) {
    const it = itemsLimpios[idx];
    const p = mapaProd.get(it.producto_id);
    if (!p) continue;
    const nuevoStock = redondearStock(Number(p.stock ?? 0) + it.cantidad);
    const camposUpdate: ProductoEditable = { stock: nuevoStock };
    if (it.costo_unitario !== undefined && it.costo_unitario > 0) {
      camposUpdate.precio_costo = it.costo_unitario;
    }
    const rUpd = await actualizarProducto(p.id, camposUpdate, {
      motivo,
      detalle: [proveedor ? `Proveedor: ${proveedor}` : null, detalle].filter(Boolean).join(" — ") || undefined,
      referencia: itemsLimpios.length === 1 ? refCompra : `${refCompra}:${idx + 1}`,
      afecta_caja: estado !== "pendiente",
      metodo_pago: estado === "transferencia" ? "mercadopago" : "efectivo",
      stock_anterior: Number(p.stock ?? 0),
    });
    if (!rUpd.ok) return { ok: false, error: rUpd.error ?? `Error al actualizar stock de ${p.nombre}` };
  }

  let movId: string | null = null;
  if (estado === "efectivo" || estado === "transferencia") {
    const metodoCaja: MetodoPagoEgreso = estado === "efectivo" ? "efectivo" : "mercadopago";
    const concepto = `Compra mercadería${proveedor ? ` — ${proveedor}` : ""}`;
    const detalleMov = [nombresResumen.slice(0, 4).join(", "), detalle].filter(Boolean).join(" — ");
    const { data: egresoId, error: egErr } = await supabase.rpc("registrar_egreso_stock", {
      p_monto: totalFinal,
      p_concepto: concepto,
      p_detalle: detalleMov || "Ingreso de mercadería",
      p_motivo: motivo,
      p_referencia: `${refCompra}:egreso`,
      p_forma_pago: estado,
      p_metodo_pago: metodoCaja,
    });
    if (egErr) return { ok: false, error: egErr.message };
    movId = (egresoId as string) ?? null;
  }

  revalidatePath("/", "layout");
  return {
    ok: true,
    data: {
      compra_id: opId,
      movimiento_id: movId,
      estado_pago: estado,
      total: totalFinal,
    },
  };
}
