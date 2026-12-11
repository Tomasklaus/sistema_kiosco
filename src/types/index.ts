// Tipos de dominio (reflejan supabase/migrations/0001_schema_inicial.sql).
// Más adelante se pueden reemplazar por `supabase gen types typescript`.
import type { PeriodoResuelto } from "@/lib/fechas";

export type MetodoPago = "efectivo" | "mercadopago" | "tarjeta" | "cuenta_corriente";
/** Un egreso nunca se paga "a cuenta corriente". */
export type MetodoPagoEgreso = Exclude<MetodoPago, "cuenta_corriente">;
/**
 * Estado / medio de pago al ingresar mercadería o compra a proveedor (migración 0016):
 * - `efectivo`:      suma stock y registra egreso en efectivo en la caja activa.
 * - `transferencia`: suma stock y registra egreso en saldo digital (MP / Transferencia) en la caja activa.
 * - `pendiente`:     suma stock sin descontar de la caja (cuenta corriente / sin pago).
 */
export type EstadoPagoCompra = "efectivo" | "transferencia" | "pendiente";
export type RolUsuario = "owner" | "admin" | "cajero";

/**
 * Cómo se vende un producto:
 * - `unit`: por unidad (alfajor, gaseosa). El stock está en unidades.
 * - `kg`:   por peso (fiambres, verduras). El precio es por kg y el stock en kg
 *           con hasta 3 decimales (gramos).
 */
export type UnidadVenta = "unit" | "kg";

export interface Categoria {
  id: string;
  tenant_id: string;
  nombre: string;
}

export interface Producto {
  id: string;
  tenant_id: string;
  categoria_id: string | null;
  codigo_barras: string | null;
  nombre: string;
  precio_costo: number;
  /** Precio por unidad, o por kg si `unidad_venta` es `"kg"`. */
  precio_venta: number;
  /** Stock en unidades, o en kg (3 decimales) si `unidad_venta` es `"kg"`. */
  stock: number;
  stock_minimo: number;
  /** Tipo de venta (migración 0010). */
  unidad_venta: UnidadVenta;
  acceso_rapido: boolean;
  activo: boolean;
  /** Emoji propio del producto. `null` = usar el de su categoría. */
  emoji: string | null;
  /** Presente cuando el ítem del POS/carrito representa un combo (migración 0018). */
  es_combo?: boolean;
  descripcion?: string | null;
  combo_items?: ComboComponenteUI[];
}

export interface ComboComponenteUI {
  producto_id: string;
  nombre: string;
  cantidad: number;
  unidad_venta: UnidadVenta;
}

export interface Combo {
  id: string;
  tenant_id: string;
  nombre: string;
  descripcion: string | null;
  precio_venta: number;
  codigo_barras: string | null;
  emoji: string | null;
  acceso_rapido: boolean;
  activo: boolean;
  created_at: string;
  updated_at?: string;
}

export interface ComboItemDetalle {
  id: string;
  combo_id: string;
  producto_id: string;
  cantidad: number;
  producto: {
    id: string;
    nombre: string;
    precio_costo: number;
    precio_venta: number;
    stock: number;
    unidad_venta: UnidadVenta;
    emoji: string;
    activo: boolean;
  } | null;
}

export interface ComboConDetalle extends Combo {
  emoji_resuelto: string;
  items: ComboItemDetalle[];
  costo_referencia: number;
  precio_referencia: number;
  stock_disponible: number;
}

export interface Cliente {
  id: string;
  tenant_id: string;
  nombre: string;
  telefono: string | null;
  limite_credito: number | null;
  saldo?: number;
}

export interface TurnoCaja {
  id: string;
  estado: "abierto" | "cerrado";
  monto_inicial: number;
  /** Saldo inicial en cuenta digital (Mercado Pago / Transferencia) al abrir el turno (migración 0016). */
  saldo_inicial_digital?: number;
  efectivo_esperado?: number | null;
  saldo_digital_esperado?: number | null;
  efectivo_contado?: number | null;
  diferencia?: number | null;
  abierto_at: string;
  cerrado_at: string | null;
}

export interface ActionResult<T = undefined> {
  ok: boolean;
  error?: string;
  data?: T;
}

/**
 * Ítem del carrito. No tiene dependencias para poder tipar el store sin
 * arrastrar el cliente de Supabase.
 */
export interface CartItem {
  producto: Producto;
  /** Unidades (entero) o kilos con hasta 3 decimales si el producto es pesable. */
  cantidad: number;
}

export type ProductoUI = Producto & { categoria: string | null; emoji: string };

/** Categoría tal como se muestra en inventario: emoji por defecto y cantidad de productos. */
export type CategoriaConUso = {
  id: string;
  nombre: string;
  /** Cantidad de productos activos asignados. */
  productos: number;
  /** Emoji sugerido para sus productos (por nombre conocido o genérico). */
  emoji: string;
};

export type MovimientoCajaRow = {
  id: string;
  tipo: TipoMovCaja;
  metodo_pago: MetodoPago;
  monto: number;
  descripcion: string | null;
  created_at: string;
};

/** Tipos de movimiento que maneja la bitácora (incluye las notas de stock). */
export type TipoMovCaja =
  | "ingreso_venta"
  | "ingreso_cobro_deuda"
  | "ingreso_manual"
  | "egreso_proveedor"
  | "egreso_manual"
  | "egreso_anulacion"
  | "nota_stock";

/** Un elemento movido dentro de un movimiento de caja o de stock. */
export interface ItemMovimiento {
  producto_id: string;
  nombre: string;
  /** Positivo = entró, negativo = salió. */
  cantidad: number;
  motivo: string;
}

/** Fila completa de la bitácora (vista dueño/admin). */
export interface MovimientoBitacora {
  id: string;
  turno_id: string;
  created_at: string;
  tipo: TipoMovCaja;
  metodo_pago: MetodoPago;
  monto: number;
  descripcion: string | null;
  detalle: string | null;
  forma_pago: string | null;
  referencia: string | null;
  /** El egreso vino con mercadería (ingreso de stock). */
  stock_involucrado: boolean;
  items: ItemMovimiento[] | null;
  usuario_id: string;
  usuario: string;
  venta_id: string | null;
  afip?: {
    status: AfipStatus;
    tipo_comprobante: number | null;
    punto_venta: number | null;
    numero_comprobante: number | null;
    cae: string | null;
    error: string | null;
  } | null;
}

/** Ingreso de stock registrado en un turno, para cruzar con los egresos. */
export interface IngresoStockRow {
  movimiento_id: string;
  created_at: string;
  usuario_id: string;
  usuario: string;
  descripcion: string | null;
  referencia: string | null;
  items: ItemMovimiento[];
}

/** Turno disponible para filtrar la bitácora. */
export interface TurnoBitacora {
  id: string;
  abierto_at: string;
  cerrado_at: string | null;
  estado: "abierto" | "cerrado";
  usuario: string;
  monto_inicial: number;
  saldo_inicial_digital?: number;
  diferencia: number | null;
}

export type RangoBitacora = "hoy" | "ayer" | "7d" | "mes" | "todo";

export interface BitacoraData {
  rango: RangoBitacora;
  desde: string;
  /** false = no se pudieron leer las columnas nuevas de la migración 0008. */
  migrado: boolean;
  /** Mensaje de la base cuando la lectura falló (para diagnosticar). */
  error?: string | null;
  movimientos: MovimientoBitacora[];
  /** Ingresos de stock de los turnos incluidos, agrupados por turno. */
  ingresos: IngresoStockRow[];
  turnos: TurnoBitacora[];
  operadores: { id: string; nombre: string }[];
  totales: {
    ingresos: number;
    egresos: number;
    /** Egresos que vinieron con ingreso de stock. */
    egresosConStock: number;
    cantidadMovimientos: number;
  };
}

export interface CajaData {
  turno: TurnoCaja;
  movimientos: MovimientoCajaRow[];
}

export interface MovCuentaRow {
  id: string;
  tipo: "cargo" | "pago";
  monto: number;
  notas: string | null;
  created_at: string;
}

export interface ClienteConMovs {
  id: string;
  nombre: string;
  telefono: string | null;
  movimientos_cuenta: MovCuentaRow[];
}

export interface ResumenPagoMetodo {
  total: number;
  cantidad: number;
}

export interface PuntoEvolucion {
  clave: string;
  etiqueta: string;
  total: number;
  cantidad: number;
}

export interface ResumenHistorialVentas {
  totalCompletadas: number;
  cantidadCompletadas: number;
  ticketPromedio: number;
  cantidadAnuladas: number;
  totalAnuladas: number;
  porMetodo: Record<MetodoPago, ResumenPagoMetodo>;
}

export interface ReporteData {
  total: number;
  horas: number[]; // 24 posiciones, monto vendido por hora
  pagos: Record<MetodoPago, number>;
  topUnidades: [string, number, UnidadVenta?][];
  topRentabilidad: [string, number][];
  periodo: PeriodoResuelto;
  negocioNombre: string;
  cantidadVentas: number;
  ticketPromedio: number;
  cantidadAnuladas: number;
  totalAnuladas: number;
  gananciaBruta: number;
  pagosCantidad: Record<MetodoPago, number>;
  evolucion: PuntoEvolucion[];
  ultimaVentaAt: string | null;
  truncado: boolean;
  error?: string;
}

// =========================================================
// Facturación Electrónica AFIP / ARCA
// =========================================================
export type CondicionIvaEmisor = "monotributo" | "responsable_inscripto";
export type AfipEnvironment = "homologacion" | "produccion";
export type AfipStatus = "none" | "pending" | "authorized" | "error";
export type TipoComprobanteAfip = 1 | 6 | 11;
export type DocTipoAfip = 80 | 96 | 99;
export type CondicionIvaReceptorAfip = 1 | 4 | 5 | 6;

export interface AfipConfigPublic {
  id: string;
  tenant_id: string;
  user_id: string;
  cuit: string;
  punto_venta: number;
  condicion_iva: CondicionIvaEmisor;
  razon_social: string | null;
  domicilio_comercial: string | null;
  ingresos_brutos: string | null;
  inicio_actividades: string | null;
  environment: AfipEnvironment;
  enabled: boolean;
  has_cert: boolean;
  has_key: boolean;
  last_test_at: string | null;
  last_test_ok: boolean | null;
  last_test_message: string | null;
  updated_at: string;
}

export interface AfipEmitirResponse {
  ok: boolean;
  venta_id: string;
  afip_status: AfipStatus;
  tipo_comprobante: number | null;
  punto_venta: number | null;
  numero_comprobante: number | null;
  cae: string | null;
  cae_vencimiento: string | null;
  qr_data: string | null;
  error?: string;
}

export interface VentaItemTicket {
  nombre_producto: string;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  componentes?: {
    nombre: string;
    cantidad_por_combo: number;
    cantidad_total: number;
    unidad_venta?: UnidadVenta;
  }[];
}

export interface TicketFiscalData {
  venta_id: string;
  created_at: string;
  total: number;
  metodo_pago: MetodoPago;
  monto_recibido: number | null;
  vuelto: number | null;
  estado_venta: "completada" | "anulada";
  items: VentaItemTicket[];
  emisor: {
    nombre_negocio: string;
    razon_social: string | null;
    cuit: string | null;
    condicion_iva: CondicionIvaEmisor | null;
    domicilio_comercial: string | null;
    ingresos_brutos: string | null;
    inicio_actividades: string | null;
    environment: AfipEnvironment | null;
  };
  fiscal: {
    afip_status: AfipStatus;
    tipo_comprobante: number | null;
    punto_venta: number | null;
    numero_comprobante: number | null;
    cae: string | null;
    cae_vencimiento: string | null;
    qr_data: string | null;
    afip_error: string | null;
    receptor_doc_tipo: number | null;
    receptor_doc_nro: string | null;
    receptor_condicion_iva: number | null;
    afip_emitted_at: string | null;
  };
}

export interface VentaHistorialRow {
  id: string;
  created_at: string;
  total: number;
  metodo_pago: MetodoPago;
  estado: "completada" | "anulada";
  usuario: string;
  cliente: string | null;
  items_resumen: string;
  cantidad_items: number;
  afip_status: AfipStatus;
  tipo_comprobante: number | null;
  punto_venta: number | null;
  numero_comprobante: number | null;
  cae: string | null;
  cae_vencimiento: string | null;
  qr_data: string | null;
  afip_error: string | null;
  receptor_doc_tipo: number | null;
  receptor_doc_nro: string | null;
  receptor_condicion_iva: number | null;
}
