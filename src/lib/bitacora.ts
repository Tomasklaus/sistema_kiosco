import { TZ_NEGOCIO } from "@/lib/fechas";
import { redondearCantidad3 } from "@/lib/utils";
import type { ItemMovimiento, TipoMovCaja } from "@/types";

/** Formatos de fecha/hora del negocio (Argentina, sin horario de verano). */
export const TZ_AR = TZ_NEGOCIO;

export const fechaHoraAR = (iso: string) =>
  new Date(iso).toLocaleString("es-AR", { timeZone: TZ_AR, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export const soloHoraAR = (iso: string) =>
  new Date(iso).toLocaleTimeString("es-AR", { timeZone: TZ_AR, hour: "2-digit", minute: "2-digit" });

/** Clave YYYY-MM-DD de un instante en la zona del negocio. */
export const diaAR = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TZ_AR, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

/** Etiqueta del día: "Hoy", "Ayer" o "Lunes 14/10/2026". */
export function etiquetaDia(iso: string): string {
  const hoy = diaAR(new Date().toISOString());
  const ayer = diaAR(new Date(Date.now() - 86400_000).toISOString());
  const d = diaAR(iso);
  if (d === hoy) return "Hoy";
  if (d === ayer) return "Ayer";
  const txt = new Intl.DateTimeFormat("es-AR", { timeZone: TZ_AR, weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(iso));
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

/** Nombre legible de cada tipo de movimiento. */
export const ETIQUETA_MOV: Record<TipoMovCaja, string> = {
  ingreso_venta: "Venta cobrada",
  ingreso_cobro_deuda: "Cobro de cuenta corriente",
  ingreso_manual: "Ingreso manual",
  egreso_proveedor: "Egreso (gasto / pago)",
  egreso_manual: "Egreso manual",
  egreso_anulacion: "Anulación de venta",
  nota_stock: "Ajuste de stock",
};

export const esIngresoCaja = (tipo: TipoMovCaja) => tipo.startsWith("ingreso");

/** Motivos de stock, con su etiqueta, si cuentan como ingreso y si mueven dinero. */
export const MOTIVOS_STOCK = [
  {
    id: "compra_proveedor",
    label: "Compra a proveedor",
    ingreso: true,
    conDinero: true,
    enIngresoModal: true,
  },
  {
    id: "reposicion",
    label: "Reposición de stock",
    labelIngreso: "Reposición de stock (ya comprado / en depósito)",
    ingreso: true,
    conDinero: false,
    enIngresoModal: true,
  },
  {
    id: "ajuste_inventario",
    label: "Ajuste por inventario",
    ingreso: false,
    conDinero: false,
    enIngresoModal: true,
  },
  {
    id: "devolucion_cliente",
    label: "Devolución de un cliente",
    ingreso: true,
    conDinero: false,
    enIngresoModal: true,
  },
  {
    id: "carga_inicial",
    label: "Carga inicial",
    ingreso: true,
    conDinero: false,
    enIngresoModal: true,
  },
  {
    id: "merma_rotura",
    label: "Merma / rotura / vencido",
    ingreso: false,
    conDinero: false,
    enIngresoModal: false,
  },
  {
    id: "consumo_interno",
    label: "Uso interno del negocio",
    ingreso: false,
    conDinero: false,
    enIngresoModal: false,
  },
  {
    id: "error_carga",
    label: "Corrección de un error de carga",
    ingreso: false,
    conDinero: false,
    enIngresoModal: false,
  },
] as const;

export type MotivoStock = (typeof MOTIVOS_STOCK)[number]["id"];

/** Motivos disponibles en el selector del modal de Ingreso de Mercadería. */
export const MOTIVOS_INGRESO_MODAL = MOTIVOS_STOCK.filter((m) => m.enIngresoModal);

/** Indica si el motivo corresponde a una compra a proveedor (con pago o cuenta corriente). */
export function esMotivoCompraProveedor(motivo: string | null | undefined): boolean {
  return (motivo ?? "").trim().toLowerCase() === "compra_proveedor";
}

/** Etiqueta mostrada en el `<select>` del modal de Ingreso de Mercadería. */
export function etiquetaMotivoIngresoModal(
  motivo: (typeof MOTIVOS_INGRESO_MODAL)[number],
): string {
  return "labelIngreso" in motivo ? motivo.labelIngreso : motivo.label;
}

export function etiquetaMotivo(motivo: string): string {
  if (motivo === "venta") return "Venta";
  if (motivo === "anulacion") return "Anulación de venta";
  return MOTIVOS_STOCK.find((m) => m.id === motivo)?.label ?? motivo;
}

/** Formas de pago que puede usar un egreso (más amplias que el enum de ventas). */
export const FORMAS_PAGO_EGRESO = [
  { id: "efectivo", label: "Efectivo (sale de la caja)" },
  { id: "transferencia", label: "Transferencia" },
  { id: "mercadopago", label: "Mercado Pago" },
  { id: "tarjeta", label: "Tarjeta" },
  { id: "cuenta_corriente", label: "Cuenta corriente (queda a deber)" },
] as const;

/**
 * Método con el que se pagó un egreso (migración 0011):
 * - `efectivo`    → la plata sale de la caja física (resta del arqueo).
 * - `mercadopago` → transferencia bancaria / Mercado Pago: gasto del negocio
 *                   que NO descuenta el efectivo de la caja.
 * `tarjeta` sólo existe en ventas; en egresos se trata como no efectivo.
 */
export type MetodoEgreso = "efectivo" | "mercadopago" | "tarjeta";

export const METODOS_EGRESO = [
  {
    id: "efectivo",
    label: "Efectivo",
    detalle: "Sale de la caja física · resta del efectivo esperado",
  },
  {
    id: "mercadopago",
    label: "Transferencia / Mercado Pago",
    detalle: "Gasto del negocio · no descuenta el efectivo de la caja",
  },
] as const satisfies readonly { id: MetodoEgreso; label: string; detalle: string }[];

/** ¿Este medio de pago sale de la caja física? */
export const esMetodoEfectivo = (metodo: string | null | undefined) =>
  normalizarMetodoEgreso(metodo) === "efectivo";

/** Normaliza lo que venga de la base o del formulario a un método de egreso. */
export function normalizarMetodoEgreso(metodo: string | null | undefined): MetodoEgreso {
  const m = (metodo ?? "").trim().toLowerCase();
  if (m === "mercadopago" || m === "transferencia" || m === "mp" || m === "digital") return "mercadopago";
  if (m === "tarjeta") return "tarjeta";
  return "efectivo";
}

/** Texto corto del badge: "Efectivo" o "Transferencia / MP". */
export function etiquetaMetodoEgreso(metodo: string | null | undefined): string {
  return normalizarMetodoEgreso(metodo) === "mercadopago" ? "Transferencia / MP" : "Efectivo";
}

/** Clases del badge según el medio: neutro/azul para efectivo, celeste para transferencia. */
export function clasesMetodoEgreso(metodo: string | null | undefined): string {
  return normalizarMetodoEgreso(metodo) === "mercadopago"
    ? "border-sky-400/30 bg-sky-400/10 text-sky-300"
    : "border-white/10 bg-white/5 text-slate-300";
}

/** Aporte de un movimiento de caja al efectivo del turno (igual que `mov_aporte_efectivo` en la base). */
export function aporteEfectivo(tipo: TipoMovCaja, metodoPago: string | null | undefined, monto: number): number {
  if (!esMetodoEfectivo(metodoPago)) return 0;
  // Las notas de stock llevan un monto simbólico ($0,01) y no mueven dinero.
  if (tipo === "nota_stock") return 0;
  return esIngresoCaja(tipo) ? Number(monto) || 0 : -(Number(monto) || 0);
}

/** Aporte de un movimiento de caja al saldo digital (Mercado Pago / Transferencia) del turno. */
export function aporteDigital(tipo: TipoMovCaja, metodoPago: string | null | undefined, monto: number): number {
  if (esMetodoEfectivo(metodoPago)) return 0;
  if (tipo === "nota_stock") return 0;
  return esIngresoCaja(tipo) ? Number(monto) || 0 : -(Number(monto) || 0);
}

/** Opciones de Estado / Medio de pago al ingresar mercadería o compras a proveedor (migración 0016). */
export const ESTADOS_PAGO_COMPRA = [
  {
    id: "efectivo" as const,
    label: "Efectivo (Caja)",
    detalle: "Suma el stock y descuenta el total del efectivo de la caja abierta",
  },
  {
    id: "transferencia" as const,
    label: "Transferencia / Mercado Pago",
    detalle: "Suma el stock y descuenta el total del saldo digital de la caja abierta",
  },
  {
    id: "pendiente" as const,
    label: "Pendiente / Cuenta corriente",
    detalle: "Suma el stock sin generar egreso ni descontar dinero de la caja",
  },
] as const;

/** Total de unidades que entraron (positivas) en una lista de ítems. */
export const unidadesEntrada = (items: ItemMovimiento[] | null | undefined) =>
  redondearCantidad3(
    (items ?? []).reduce((a, i) => a + (Number(i.cantidad) > 0 ? Number(i.cantidad) : 0), 0),
  );

/** Total de unidades que salieron (negativas) en una lista de ítems. */
export const unidadesSalida = (items: ItemMovimiento[] | null | undefined) =>
  redondearCantidad3(
    (items ?? []).reduce((a, i) => a + (Number(i.cantidad) < 0 ? -Number(i.cantidad) : 0), 0),
  );

/** `producto:<uuid>` → uuid (o null). */
export function productoDeReferencia(ref: string | null | undefined): string | null {
  if (!ref?.startsWith("producto:")) return null;
  const id = ref.slice("producto:".length).split(":")[0];
  return id || null;
}
