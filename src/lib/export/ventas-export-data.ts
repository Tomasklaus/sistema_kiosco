import { esErrorMigracionPendiente, type ContextoAfip } from "@/lib/afip/client";
import { formatearComprobante, infoComprobante } from "@/lib/afip/fiscal";
import {
  formatFechaHoraAR,
  resolverPeriodo,
  type PeriodoParams,
  type PeriodoResuelto,
} from "@/lib/fechas";
import { createClient } from "@/lib/supabase/server";
import { formatCantidadResumen, redondearCantidad3 } from "@/lib/utils";
import {
  acumularMetodoPago,
  construirEvolucion,
  MAX_ROWS_REPORTE,
  METODOS_PAGO_LABEL,
  METODOS_PAGO_ORDEN,
  paginarConsulta,
  resumenPagosVacio,
} from "@/lib/ventas-consulta";
import type { AfipStatus, MetodoPago, PuntoEvolucion, UnidadVenta } from "@/types";

export interface FilaMetodoPagoExport {
  id: MetodoPago;
  label: string;
  cantidad: number;
  total: number;
  porcentaje: number;
}

export interface FilaTopProductoExport {
  nombre: string;
  unidades: number;
  unidad?: UnidadVenta;
  total: number;
  ganancia?: number;
}

export interface FilaVentaExport {
  fechaHora: string;
  ref: string;
  comprobante: string;
  estado: "Completada" | "Anulada";
  metodoPago: string;
  cliente: string;
  operador: string;
  detalleItems: string;
  cantidadItems: number;
  total: number;
}

export interface DatosExportacionVentas {
  negocioNombre: string;
  periodo: PeriodoResuelto;
  generadoEnAr: string;
  metodoFiltroLabel: string | null;
  incluirRentabilidad: boolean;
  truncado: boolean;
  resumen: {
    totalCompletadas: number;
    cantidadCompletadas: number;
    ticketPromedio: number;
    cantidadAnuladas: number;
    totalAnuladas: number;
    gananciaBruta?: number;
  };
  porMetodo: FilaMetodoPagoExport[];
  evolucion: PuntoEvolucion[];
  topProductos: FilaTopProductoExport[];
  ventas: FilaVentaExport[];
  error?: string;
}

interface VentaItemRaw {
  nombre_producto: string;
  cantidad: number;
  precio_unitario?: number;
  precio_costo?: number;
  subtotal: number;
  productos?: { unidad_venta?: string | null } | null;
}

export async function cargarDatosExportacion({
  params,
  metodoFiltro,
  incluirRentabilidad,
  ctx,
}: {
  params: PeriodoParams;
  metodoFiltro: MetodoPago | null;
  incluirRentabilidad: boolean;
  ctx: ContextoAfip;
}): Promise<DatosExportacionVentas> {
  const periodo = resolverPeriodo(params, "mes");
  const generadoEnAr = formatFechaHoraAR(new Date().toISOString());
  const metodoFiltroLabel = metodoFiltro ? METODOS_PAGO_LABEL[metodoFiltro] : null;
  const supabase = await createClient();

  const consultarVentas = (columnas: string) =>
    paginarConsulta<Record<string, unknown>>(async (from, to) => {
      let query = supabase
        .from("ventas")
        .select(columnas)
        .eq("tenant_id", ctx.tenantId);

      if (periodo.desdeIso) query = query.gte("created_at", periodo.desdeIso);
      if (periodo.hastaIso) query = query.lt("created_at", periodo.hastaIso);
      if (metodoFiltro) query = query.eq("metodo_pago", metodoFiltro);

      const res = await query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);

      return {
        data: (res.data as Array<Record<string, unknown>> | null) ?? null,
        error: res.error ? { code: res.error.code, message: res.error.message } : null,
      };
    }, MAX_ROWS_REPORTE);

  const [ventasPag, perfilesRes] = await Promise.all([
    consultarVentas(
      "id, created_at, total, metodo_pago, estado, usuario_id, afip_status, tipo_comprobante, punto_venta, numero_comprobante, cae, clientes(nombre), venta_items(nombre_producto, cantidad, precio_unitario, precio_costo, subtotal, productos(unidad_venta))",
    ),
    supabase.from("profiles").select("id, nombre").eq("tenant_id", ctx.tenantId),
  ]);

  let filasRaw = ventasPag.rows;
  let truncado = ventasPag.truncado;

  if (ventasPag.error) {
    if (esErrorMigracionPendiente(ventasPag.error)) {
      const fallback = await consultarVentas(
        "id, created_at, total, metodo_pago, estado, usuario_id, clientes(nombre), venta_items(nombre_producto, cantidad, precio_unitario, precio_costo, subtotal, productos(unidad_venta))",
      );
      if (fallback.error) {
        return {
          negocioNombre: ctx.negocioNombre,
          periodo,
          generadoEnAr,
          metodoFiltroLabel,
          incluirRentabilidad,
          truncado: false,
          resumen: {
            totalCompletadas: 0,
            cantidadCompletadas: 0,
            ticketPromedio: 0,
            cantidadAnuladas: 0,
            totalAnuladas: 0,
            ...(incluirRentabilidad ? { gananciaBruta: 0 } : {}),
          },
          porMetodo: [],
          evolucion: [],
          topProductos: [],
          ventas: [],
          error: fallback.error.message,
        };
      }
      filasRaw = fallback.rows;
      truncado = fallback.truncado;
    } else {
      return {
        negocioNombre: ctx.negocioNombre,
        periodo,
        generadoEnAr,
        metodoFiltroLabel,
        incluirRentabilidad,
        truncado: false,
        resumen: {
          totalCompletadas: 0,
          cantidadCompletadas: 0,
          ticketPromedio: 0,
          cantidadAnuladas: 0,
          totalAnuladas: 0,
          ...(incluirRentabilidad ? { gananciaBruta: 0 } : {}),
        },
        porMetodo: [],
        evolucion: [],
        topProductos: [],
        ventas: [],
        error: ventasPag.error.message,
      };
    }
  }

  const nombres = new Map(
    ((perfilesRes.data ?? []) as Array<{ id: string; nombre: string | null }>).map((p) => [
      p.id,
      p.nombre || "Usuario",
    ]),
  );

  const pagosMap = resumenPagosVacio();
  const ventasCompletadasParaEvolucion: { created_at: string; total: number }[] = [];
  const productosAgg = new Map<
    string,
    { unidades: number; unidad: UnidadVenta; total: number; ganancia: number }
  >();

  let totalCompletadas = 0;
  let cantidadCompletadas = 0;
  let cantidadAnuladas = 0;
  let totalAnuladas = 0;
  let gananciaBruta = 0;

  const ventas: FilaVentaExport[] = filasRaw.map((v) => {
    const id = String(v.id);
    const createdAt = String(v.created_at);
    const total = Number(v.total ?? 0);
    const estadoRaw = String(v.estado ?? "completada");
    const esAnulada = estadoRaw === "anulada";
    const metodo = String(v.metodo_pago) as MetodoPago;
    const cli = v.clientes as { nombre?: string } | null;
    const items = (v.venta_items as VentaItemRaw[] | null) ?? [];

    if (esAnulada) {
      cantidadAnuladas += 1;
      totalAnuladas += total;
    } else {
      totalCompletadas += total;
      cantidadCompletadas += 1;
      acumularMetodoPago(pagosMap, metodo, total);
      ventasCompletadasParaEvolucion.push({ created_at: createdAt, total });

      for (const it of items) {
        const cant = redondearCantidad3(Number(it.cantidad) || 0);
        const sub = Number(it.subtotal) || 0;
        const costo = Number(it.precio_costo) || 0;
        const g = sub - costo * cant;
        gananciaBruta += g;

        const esKg = it.productos?.unidad_venta === "kg" || !Number.isInteger(cant);
        const curr = productosAgg.get(it.nombre_producto) ?? {
          unidades: 0,
          unidad: esKg ? "kg" : "unit",
          total: 0,
          ganancia: 0,
        };
        curr.unidades = redondearCantidad3(curr.unidades + cant);
        if (esKg) curr.unidad = "kg";
        curr.total += sub;
        curr.ganancia += g;
        productosAgg.set(it.nombre_producto, curr);
      }
    }

    const afipStatus = ((v.afip_status as AfipStatus | undefined) ?? "none") as AfipStatus;
    const tipoComp = v.tipo_comprobante != null ? Number(v.tipo_comprobante) : null;
    const pv = v.punto_venta != null ? Number(v.punto_venta) : null;
    const nro = v.numero_comprobante != null ? Number(v.numero_comprobante) : null;
    const cae = (v.cae as string | null | undefined) ?? null;

    let comprobante = "Ticket X";
    if (afipStatus === "authorized" && cae && pv && nro) {
      comprobante = `${infoComprobante(tipoComp).nombre} ${formatearComprobante(pv, nro)}`;
    } else if (afipStatus === "error") {
      comprobante = "Ticket X (Error AFIP)";
    } else if (afipStatus === "pending") {
      comprobante = "Ticket X (Pendiente)";
    }

    const detalleItems = items.length
      ? items
          .map((it) => {
            const unidad: UnidadVenta | undefined =
              it.productos?.unidad_venta === "kg" ? "kg" : undefined;
            return `${it.nombre_producto} x${formatCantidadResumen(Number(it.cantidad), unidad)}`;
          })
          .join(", ")
      : "Sin detalle";

    return {
      fechaHora: formatFechaHoraAR(createdAt),
      ref: `#${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`,
      comprobante,
      estado: esAnulada ? "Anulada" : "Completada",
      metodoPago: METODOS_PAGO_LABEL[metodo] ?? metodo,
      cliente: cli?.nombre ?? "Consumidor Final",
      operador: nombres.get(String(v.usuario_id)) ?? "Usuario",
      detalleItems,
      cantidadItems: items.length,
      total,
    };
  });

  const porMetodo: FilaMetodoPagoExport[] = METODOS_PAGO_ORDEN.map((id) => {
    const info = pagosMap[id];
    const porcentaje = totalCompletadas > 0 ? info.total / totalCompletadas : 0;
    return {
      id,
      label: METODOS_PAGO_LABEL[id],
      cantidad: info.cantidad,
      total: info.total,
      porcentaje,
    };
  });

  const topProductos: FilaTopProductoExport[] = [...productosAgg.entries()]
    .sort((a, b) => b[1].unidades - a[1].unidades)
    .slice(0, 10)
    .map(([nombre, val]) => ({
      nombre,
      unidades: redondearCantidad3(val.unidades),
      unidad: val.unidad,
      total: val.total,
      ...(incluirRentabilidad ? { ganancia: val.ganancia } : {}),
    }));

  return {
    negocioNombre: ctx.negocioNombre,
    periodo,
    generadoEnAr,
    metodoFiltroLabel,
    incluirRentabilidad,
    truncado,
    resumen: {
      totalCompletadas,
      cantidadCompletadas,
      ticketPromedio: cantidadCompletadas > 0 ? totalCompletadas / cantidadCompletadas : 0,
      cantidadAnuladas,
      totalAnuladas,
      ...(incluirRentabilidad ? { gananciaBruta } : {}),
    },
    porMetodo,
    evolucion: construirEvolucion(ventasCompletadasParaEvolucion, periodo),
    topProductos,
    ventas,
  };
}
