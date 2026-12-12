"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { verificarAccesoOperativo } from "@/lib/suscripcion-guard";
import {
  calcularStockCombo,
  calcularTotalesReferenciaCombo,
  EMOJI_COMBO_DEFAULT,
} from "@/lib/combos";
import {
  EMOJI_FALLBACK,
  EMOJI_POR_CATEGORIA,
  normalizarEmoji,
  normalizarNombreProducto,
  normalizarUnidadVenta,
  redondearDinero,
  redondearStock,
} from "@/lib/producto-ui";
import type {
  ActionResult,
  ComboConDetalle,
  ComboItemDetalle,
  UnidadVenta,
} from "@/types";

export type InputComboItem = {
  producto_id: string;
  cantidad: number;
};

export type InputCombo = {
  nombre: string;
  descripcion?: string | null;
  precio_venta: number;
  codigo_barras?: string | null;
  emoji?: string | null;
  acceso_rapido?: boolean;
  activo?: boolean;
  items: InputComboItem[];
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esFaltaTablaCombos(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = (error.message ?? "").toLowerCase();
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /combos|combo_items/i.test(msg) && /does not exist|could not find|schema cache/i.test(msg)
  );
}

type ComboRowRaw = {
  id: string;
  tenant_id: string;
  nombre: string;
  descripcion: string | null;
  precio_venta: number | string;
  codigo_barras: string | null;
  emoji: string | null;
  acceso_rapido: boolean;
  activo: boolean;
  created_at: string;
  updated_at?: string;
  combo_items?: Array<{
    id: string;
    combo_id: string;
    producto_id: string;
    cantidad: number | string;
    productos?: {
      id: string;
      nombre: string;
      precio_costo: number | string;
      precio_venta: number | string;
      stock: number | string;
      unidad_venta?: string | null;
      emoji?: string | null;
      activo: boolean;
      categorias?: { nombre: string } | null;
    } | null;
  }>;
};

function mapComboRow(row: ComboRowRaw): ComboConDetalle {
  const rawItems = Array.isArray(row.combo_items) ? row.combo_items : [];
  const stockMap = new Map<string, { stock: number; activo?: boolean }>();

  const items: ComboItemDetalle[] = rawItems.map((it) => {
    const prodRaw = it.productos ?? null;
    const catNombre = prodRaw?.categorias?.nombre ?? null;
    const emojiProd =
      normalizarEmoji(prodRaw?.emoji) ??
      (catNombre ? EMOJI_POR_CATEGORIA[catNombre] : undefined) ??
      EMOJI_FALLBACK;

    const prod = prodRaw
      ? {
          id: prodRaw.id,
          nombre: prodRaw.nombre,
          precio_costo: Number(prodRaw.precio_costo ?? 0),
          precio_venta: Number(prodRaw.precio_venta ?? 0),
          stock: Number(prodRaw.stock ?? 0),
          unidad_venta: normalizarUnidadVenta(prodRaw.unidad_venta) as UnidadVenta,
          emoji: emojiProd,
          activo: Boolean(prodRaw.activo),
        }
      : null;

    if (prod) {
      stockMap.set(prod.id, { stock: prod.stock, activo: prod.activo });
    }

    return {
      id: it.id,
      combo_id: it.combo_id,
      producto_id: it.producto_id,
      cantidad: redondearStock(Number(it.cantidad ?? 0)),
      producto: prod,
    };
  });

  const { costo_referencia, precio_referencia } = calcularTotalesReferenciaCombo(
    items.map((it) => ({
      cantidad: it.cantidad,
      precio_costo: it.producto?.precio_costo ?? 0,
      precio_venta: it.producto?.precio_venta ?? 0,
    })),
  );

  const stock_disponible = calcularStockCombo(items, stockMap);

  return {
    id: row.id,
    tenant_id: row.tenant_id,
    nombre: row.nombre,
    descripcion: row.descripcion ?? null,
    precio_venta: redondearDinero(Number(row.precio_venta ?? 0)),
    codigo_barras: row.codigo_barras ?? null,
    emoji: row.emoji ?? null,
    emoji_resuelto: normalizarEmoji(row.emoji) ?? EMOJI_COMBO_DEFAULT,
    acceso_rapido: Boolean(row.acceso_rapido),
    activo: Boolean(row.activo),
    created_at: row.created_at,
    updated_at: row.updated_at,
    items,
    costo_referencia,
    precio_referencia,
    stock_disponible,
  };
}

const SELECT_COMBOS_QUERY =
  "id, tenant_id, nombre, descripcion, precio_venta, codigo_barras, emoji, acceso_rapido, activo, created_at, updated_at, combo_items(id, combo_id, producto_id, cantidad, productos(id, nombre, precio_costo, precio_venta, stock, unidad_venta, emoji, activo, categorias(nombre)))";

export async function listarCombos(): Promise<ComboConDetalle[]> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("combos")
      .select(SELECT_COMBOS_QUERY)
      .order("activo", { ascending: false })
      .order("nombre", { ascending: true });

    if (error) {
      if (esFaltaTablaCombos(error)) return [];
      return [];
    }

    return ((data ?? []) as unknown as ComboRowRaw[]).map(mapComboRow);
  } catch {
    return [];
  }
}

export async function listarCombosPos(): Promise<{ ok: boolean; data: ComboConDetalle[] }> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("combos")
      .select(SELECT_COMBOS_QUERY)
      .eq("activo", true)
      .order("nombre", { ascending: true });

    if (error) {
      if (esFaltaTablaCombos(error)) return { ok: true, data: [] };
      return { ok: false, data: [] };
    }

    return {
      ok: true,
      data: ((data ?? []) as unknown as ComboRowRaw[]).map(mapComboRow),
    };
  } catch {
    return { ok: false, data: [] };
  }
}

async function validarYPrepararCombo(
  supabase: Awaited<ReturnType<typeof createClient>>,
  input: InputCombo,
  comboIdActual?: string,
): Promise<
  | {
      ok: true;
      datos: {
        nombre: string;
        descripcion: string | null;
        precio_venta: number;
        codigo_barras: string | null;
        emoji: string | null;
        acceso_rapido: boolean;
        activo: boolean;
      };
      items: { producto_id: string; cantidad: number }[];
    }
  | { ok: false; error: string }
> {
  const nombre = normalizarNombreProducto(input.nombre);
  if (!nombre) return { ok: false, error: "El nombre del combo es obligatorio" };

  const precioVenta = redondearDinero(Number(input.precio_venta));
  if (!Number.isFinite(precioVenta) || precioVenta < 0) {
    return { ok: false, error: "Ingresá un precio de venta válido para el combo" };
  }

  const descripcion = (input.descripcion ?? "").trim().slice(0, 300) || null;
  const codigoBarras = (input.codigo_barras ?? "").trim() || null;
  const emoji = normalizarEmoji(input.emoji);

  const consolidado = new Map<string, number>();
  for (const raw of input.items ?? []) {
    const pid = String(raw.producto_id ?? "").trim();
    const cant = redondearStock(Number(raw.cantidad));
    if (!UUID_REGEX.test(pid) || !Number.isFinite(cant) || cant <= 0) {
      return {
        ok: false,
        error: "Todos los productos del combo deben tener una cantidad válida mayor a 0",
      };
    }
    consolidado.set(pid, redondearStock((consolidado.get(pid) ?? 0) + cant));
  }

  if (consolidado.size === 0) {
    return { ok: false, error: "Agregá al menos un producto al combo" };
  }

  const productoIds = [...consolidado.keys()];
  const { data: productosDb, error: prodErr } = await supabase
    .from("productos")
    .select("id, nombre, unidad_venta, activo")
    .in("id", productoIds);

  if (prodErr) return { ok: false, error: prodErr.message };

  const mapaProd = new Map(
    ((productosDb ?? []) as Array<{ id: string; nombre: string; unidad_venta: string; activo: boolean }>).map(
      (p) => [p.id, p],
    ),
  );

  if (mapaProd.size !== productoIds.length) {
    return { ok: false, error: "Uno o más productos seleccionados no existen en tu catálogo" };
  }

  const itemsLimpios: { producto_id: string; cantidad: number }[] = [];
  for (const [pid, cant] of consolidado.entries()) {
    const prod = mapaProd.get(pid)!;
    if (normalizarUnidadVenta(prod.unidad_venta) === "unit" && cant % 1 !== 0) {
      return {
        ok: false,
        error: `El producto "${prod.nombre}" se vende por unidad y requiere cantidad entera en el combo`,
      };
    }
    itemsLimpios.push({ producto_id: pid, cantidad: cant });
  }

  if (codigoBarras) {
    const { data: prodConCodigo } = await supabase
      .from("productos")
      .select("id, nombre")
      .eq("codigo_barras", codigoBarras)
      .eq("activo", true)
      .limit(1)
      .maybeSingle();

    if (prodConCodigo) {
      return {
        ok: false,
        error: `Ese código de barras ya está asignado al producto "${(prodConCodigo as { nombre: string }).nombre}"`,
      };
    }

    let queryCombo = supabase
      .from("combos")
      .select("id, nombre")
      .eq("codigo_barras", codigoBarras);
    if (comboIdActual) {
      queryCombo = queryCombo.neq("id", comboIdActual);
    }
    const { data: comboConCodigo, error: comboCodErr } = await queryCombo.limit(1).maybeSingle();
    if (comboCodErr && esFaltaTablaCombos(comboCodErr)) {
      return {
        ok: false,
        error: "Falta ejecutar la migración SQL 0018 (Combos) en Supabase",
      };
    }
    if (comboConCodigo) {
      return {
        ok: false,
        error: `Ya existe otro combo con ese código de barras ("${(comboConCodigo as { nombre: string }).nombre}")`,
      };
    }
  }

  return {
    ok: true,
    datos: {
      nombre,
      descripcion,
      precio_venta: precioVenta,
      codigo_barras: codigoBarras,
      emoji,
      acceso_rapido: Boolean(input.acceso_rapido),
      activo: input.activo ?? true,
    },
    items: itemsLimpios,
  };
}

function mensajeErrorCombo(error: { code?: string; message: string }): string {
  if (esFaltaTablaCombos(error)) {
    return "Falta ejecutar la migración SQL 0018 (Combos) en Supabase";
  }
  if (error.code === "23505") {
    return "Ya existe un combo con ese código de barras";
  }
  return error.message;
}

export async function crearCombo(input: InputCombo): Promise<ActionResult<{ id: string }>> {
  const acceso = await verificarAccesoOperativo();
  if (!acceso.ok) return { ok: false, error: acceso.error };

  const supabase = await createClient();
  const validado = await validarYPrepararCombo(supabase, input);
  if (!validado.ok) return { ok: false, error: validado.error };

  const { data: comboCreado, error: comboErr } = await supabase
    .from("combos")
    .insert(validado.datos)
    .select("id")
    .single();

  if (comboErr || !comboCreado) {
    return {
      ok: false,
      error: mensajeErrorCombo(comboErr ?? { message: "No se pudo crear el combo" }),
    };
  }

  const comboId = (comboCreado as { id: string }).id;
  const { error: itemsErr } = await supabase.from("combo_items").insert(
    validado.items.map((it) => ({
      combo_id: comboId,
      producto_id: it.producto_id,
      cantidad: it.cantidad,
    })),
  );

  if (itemsErr) {
    await supabase.from("combos").delete().eq("id", comboId);
    return { ok: false, error: mensajeErrorCombo(itemsErr) };
  }

  revalidatePath("/", "layout");
  return { ok: true, data: { id: comboId } };
}

export async function actualizarCombo(id: string, input: InputCombo): Promise<ActionResult> {
  const acceso = await verificarAccesoOperativo();
  if (!acceso.ok) return { ok: false, error: acceso.error };
  if (!UUID_REGEX.test(id)) return { ok: false, error: "Combo inválido" };

  const supabase = await createClient();
  const validado = await validarYPrepararCombo(supabase, input, id);
  if (!validado.ok) return { ok: false, error: validado.error };

  const { error: comboErr } = await supabase
    .from("combos")
    .update({ ...validado.datos, updated_at: new Date().toISOString() })
    .eq("id", id);

  if (comboErr) {
    return { ok: false, error: mensajeErrorCombo(comboErr) };
  }

  const { error: delErr } = await supabase.from("combo_items").delete().eq("combo_id", id);
  if (delErr) {
    return { ok: false, error: mensajeErrorCombo(delErr) };
  }

  const { error: insErr } = await supabase.from("combo_items").insert(
    validado.items.map((it) => ({
      combo_id: id,
      producto_id: it.producto_id,
      cantidad: it.cantidad,
    })),
  );
  if (insErr) {
    return { ok: false, error: mensajeErrorCombo(insErr) };
  }

  revalidatePath("/", "layout");
  return { ok: true };
}

export async function cambiarEstadoCombo(id: string, activo: boolean): Promise<ActionResult> {
  const acceso = await verificarAccesoOperativo();
  if (!acceso.ok) return { ok: false, error: acceso.error };
  if (!UUID_REGEX.test(id)) return { ok: false, error: "Combo inválido" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("combos")
    .update({ activo, updated_at: new Date().toISOString() })
    .eq("id", id);

  if (error) return { ok: false, error: mensajeErrorCombo(error) };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function toggleFavoritoCombo(
  id: string,
  acceso_rapido: boolean,
): Promise<ActionResult> {
  const acceso = await verificarAccesoOperativo();
  if (!acceso.ok) return { ok: false, error: acceso.error };
  if (!UUID_REGEX.test(id)) return { ok: false, error: "Combo inválido" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("combos")
    .update({ acceso_rapido, updated_at: new Date().toISOString() })
    .eq("id", id);

  if (error) return { ok: false, error: mensajeErrorCombo(error) };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function eliminarCombo(id: string): Promise<ActionResult> {
  const acceso = await verificarAccesoOperativo();
  if (!acceso.ok) return { ok: false, error: acceso.error };
  if (!UUID_REGEX.test(id)) return { ok: false, error: "Combo inválido" };
  const supabase = await createClient();
  const { error } = await supabase.from("combos").delete().eq("id", id);

  if (error) return { ok: false, error: mensajeErrorCombo(error) };
  revalidatePath("/", "layout");
  return { ok: true };
}
