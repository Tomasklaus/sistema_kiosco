import ExcelJS from "exceljs";
import type { DatosExportacionVentas } from "@/lib/export/ventas-export-data";

const FMT_MONEDA = '"$ "#,##0.00';
const FMT_PORC = "0.0%";
const FMT_NUM = "#,##0.###";

const FILL_HEADER: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FF0F172A" },
};

const FILL_SECTION: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFE2E8F0" },
};

const FILL_TOTAL: ExcelJS.Fill = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFD1FAE5" },
};

const BORDER_THIN: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFCBD5E1" } },
  left: { style: "thin", color: { argb: "FFCBD5E1" } },
  bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
  right: { style: "thin", color: { argb: "FFCBD5E1" } },
};

function estilizarEncabezadoTabla(row: ExcelJS.Row, colCount: number): void {
  row.height = 22;
  for (let c = 1; c <= colCount; c++) {
    const cell = row.getCell(c);
    cell.fill = FILL_HEADER;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
    cell.alignment = { vertical: "middle", horizontal: c === colCount ? "right" : "left" };
    cell.border = BORDER_THIN;
  }
}

function estilizarBordesFila(row: ExcelJS.Row, colCount: number): void {
  for (let c = 1; c <= colCount; c++) {
    row.getCell(c).border = BORDER_THIN;
  }
}

export async function generarExcelVentas(datos: DatosExportacionVentas): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "MiKioskoStock";
  wb.created = new Date();

  // =========================================================================
  // HOJA 1: Resumen
  // =========================================================================
  const wsResumen = wb.addWorksheet("Resumen");
  wsResumen.columns = [
    { width: 34 },
    { width: 18 },
    { width: 20 },
    { width: 18 },
  ];

  const tituloRow = wsResumen.addRow([`MiKioskoStock - ${datos.negocioNombre}`]);
  tituloRow.font = { bold: true, size: 15, color: { argb: "FF0F172A" } };
  tituloRow.height = 24;

  wsResumen.addRow([`Reporte de Ventas (${datos.periodo.label})`]).font = {
    bold: true,
    size: 11,
    color: { argb: "FF059669" },
  };
  wsResumen.addRow([`Rango de fechas: ${datos.periodo.detalleFechas} (Hora Argentina)`]);
  if (datos.metodoFiltroLabel) {
    wsResumen.addRow([`Filtro aplicado: Medio de pago = ${datos.metodoFiltroLabel}`]);
  }
  wsResumen.addRow([`Generado el: ${datos.generadoEnAr}`]).font = {
    size: 9,
    color: { argb: "FF475569" },
  };
  if (datos.truncado) {
    const warnRow = wsResumen.addRow([
      "Aviso: el período supera las 25.000 operaciones; el archivo incluye las 25.000 más recientes.",
    ]);
    warnRow.font = { bold: true, color: { argb: "FFB45309" }, size: 9 };
  }
  wsResumen.addRow([]);

  // Bloque KPIs
  const secKpi = wsResumen.addRow(["RESUMEN GENERAL DEL PERÍODO", "", "", ""]);
  secKpi.font = { bold: true, size: 10, color: { argb: "FF0F172A" } };
  for (let c = 1; c <= 4; c++) secKpi.getCell(c).fill = FILL_SECTION;

  const kpis: Array<{ label: string; value: number; numFmt: string; bold?: boolean }> = [
    { label: "Total vendido (ventas completadas)", value: datos.resumen.totalCompletadas, numFmt: FMT_MONEDA, bold: true },
    { label: "Cantidad de operaciones completadas", value: datos.resumen.cantidadCompletadas, numFmt: FMT_NUM },
    { label: "Ticket promedio", value: datos.resumen.ticketPromedio, numFmt: FMT_MONEDA },
    { label: "Operaciones anuladas", value: datos.resumen.cantidadAnuladas, numFmt: FMT_NUM },
    { label: "Monto anulado", value: datos.resumen.totalAnuladas, numFmt: FMT_MONEDA },
  ];
  if (datos.incluirRentabilidad && typeof datos.resumen.gananciaBruta === "number") {
    kpis.push({
      label: "Ganancia bruta estimada",
      value: datos.resumen.gananciaBruta,
      numFmt: FMT_MONEDA,
      bold: true,
    });
  }

  for (const item of kpis) {
    const r = wsResumen.addRow([item.label, item.value]);
    r.getCell(1).font = { bold: Boolean(item.bold), size: 10 };
    r.getCell(2).numFmt = item.numFmt;
    r.getCell(2).font = { bold: Boolean(item.bold), size: 10 };
    r.getCell(2).alignment = { horizontal: "right" };
    estilizarBordesFila(r, 2);
  }

  wsResumen.addRow([]);

  // Tabla: Desglose por medio de pago
  const secPago = wsResumen.addRow(["DESGLOSE POR MEDIO DE PAGO", "", "", ""]);
  secPago.font = { bold: true, size: 10, color: { argb: "FF0F172A" } };
  for (let c = 1; c <= 4; c++) secPago.getCell(c).fill = FILL_SECTION;

  const headPago = wsResumen.addRow([
    "Medio de Pago",
    "Operaciones",
    "Total ($)",
    "Participación",
  ]);
  estilizarEncabezadoTabla(headPago, 4);
  headPago.getCell(2).alignment = { vertical: "middle", horizontal: "right" };
  headPago.getCell(3).alignment = { vertical: "middle", horizontal: "right" };
  headPago.getCell(4).alignment = { vertical: "middle", horizontal: "right" };

  for (const m of datos.porMetodo) {
    const r = wsResumen.addRow([m.label, m.cantidad, m.total, m.porcentaje]);
    r.getCell(2).numFmt = FMT_NUM;
    r.getCell(2).alignment = { horizontal: "right" };
    r.getCell(3).numFmt = FMT_MONEDA;
    r.getCell(3).alignment = { horizontal: "right" };
    r.getCell(4).numFmt = FMT_PORC;
    r.getCell(4).alignment = { horizontal: "right" };
    estilizarBordesFila(r, 4);
  }

  const totalPagoRow = wsResumen.addRow([
    "TOTAL GENERAL",
    datos.resumen.cantidadCompletadas,
    datos.resumen.totalCompletadas,
    datos.resumen.totalCompletadas > 0 ? 1 : 0,
  ]);
  for (let c = 1; c <= 4; c++) {
    totalPagoRow.getCell(c).fill = FILL_TOTAL;
    totalPagoRow.getCell(c).font = { bold: true, size: 10, color: { argb: "FF065F46" } };
    totalPagoRow.getCell(c).border = BORDER_THIN;
  }
  totalPagoRow.getCell(2).numFmt = FMT_NUM;
  totalPagoRow.getCell(2).alignment = { horizontal: "right" };
  totalPagoRow.getCell(3).numFmt = FMT_MONEDA;
  totalPagoRow.getCell(3).alignment = { horizontal: "right" };
  totalPagoRow.getCell(4).numFmt = FMT_PORC;
  totalPagoRow.getCell(4).alignment = { horizontal: "right" };

  wsResumen.addRow([]);

  // Tabla: Evolución del período
  const tituloEvo =
    datos.periodo.agrupacionEvolucion === "hora"
      ? "EVOLUCIÓN POR HORA"
      : datos.periodo.agrupacionEvolucion === "dia"
        ? "EVOLUCIÓN POR DÍA"
        : "EVOLUCIÓN POR MES";

  const secEvo = wsResumen.addRow([tituloEvo, "", "", ""]);
  secEvo.font = { bold: true, size: 10, color: { argb: "FF0F172A" } };
  for (let c = 1; c <= 3; c++) secEvo.getCell(c).fill = FILL_SECTION;

  const headEvo = wsResumen.addRow(["Período", "Operaciones", "Total ($)"]);
  estilizarEncabezadoTabla(headEvo, 3);
  headEvo.getCell(2).alignment = { vertical: "middle", horizontal: "right" };
  headEvo.getCell(3).alignment = { vertical: "middle", horizontal: "right" };

  for (const pt of datos.evolucion) {
    const r = wsResumen.addRow([pt.etiqueta, pt.cantidad, pt.total]);
    r.getCell(2).numFmt = FMT_NUM;
    r.getCell(2).alignment = { horizontal: "right" };
    r.getCell(3).numFmt = FMT_MONEDA;
    r.getCell(3).alignment = { horizontal: "right" };
    estilizarBordesFila(r, 3);
  }

  // Tabla: Top 10 productos
  if (datos.topProductos.length > 0) {
    wsResumen.addRow([]);
    const colsTop = datos.incluirRentabilidad ? 4 : 3;
    const secTop = wsResumen.addRow(["TOP 10 PRODUCTOS MÁS VENDIDOS", "", "", ""]);
    secTop.font = { bold: true, size: 10, color: { argb: "FF0F172A" } };
    for (let c = 1; c <= colsTop; c++) secTop.getCell(c).fill = FILL_SECTION;

    const headTop = wsResumen.addRow(
      datos.incluirRentabilidad
        ? ["Producto", "Unidades / Kg", "Facturado ($)", "Rentabilidad ($)"]
        : ["Producto", "Unidades / Kg", "Facturado ($)"],
    );
    estilizarEncabezadoTabla(headTop, colsTop);
    for (let c = 2; c <= colsTop; c++) {
      headTop.getCell(c).alignment = { vertical: "middle", horizontal: "right" };
    }

    for (const p of datos.topProductos) {
      const vals = datos.incluirRentabilidad
        ? [p.nombre, p.unidades, p.total, p.ganancia ?? 0]
        : [p.nombre, p.unidades, p.total];
      const r = wsResumen.addRow(vals);
      r.getCell(2).numFmt = FMT_NUM;
      r.getCell(2).alignment = { horizontal: "right" };
      r.getCell(3).numFmt = FMT_MONEDA;
      r.getCell(3).alignment = { horizontal: "right" };
      if (datos.incluirRentabilidad) {
        r.getCell(4).numFmt = FMT_MONEDA;
        r.getCell(4).alignment = { horizontal: "right" };
      }
      estilizarBordesFila(r, colsTop);
    }
  }

  // =========================================================================
  // HOJA 2: Detalle de Ventas
  // =========================================================================
  const wsDetalle = wb.addWorksheet("Detalle de Ventas");
  wsDetalle.columns = [
    { header: "Fecha y Hora (AR)", key: "fechaHora", width: 19 },
    { header: "Ref.", key: "ref", width: 12 },
    { header: "Comprobante", key: "comprobante", width: 22 },
    { header: "Estado", key: "estado", width: 13 },
    { header: "Medio de Pago", key: "metodoPago", width: 17 },
    { header: "Cliente", key: "cliente", width: 22 },
    { header: "Operador", key: "operador", width: 18 },
    { header: "Productos / Detalle", key: "detalleItems", width: 44 },
    { header: "Ítems", key: "cantidadItems", width: 9 },
    { header: "Total ($)", key: "total", width: 16 },
  ];

  wsDetalle.views = [{ state: "frozen", ySplit: 1 }];
  wsDetalle.autoFilter = "A1:J1";

  const headDetalle = wsDetalle.getRow(1);
  estilizarEncabezadoTabla(headDetalle, 10);
  headDetalle.getCell(9).alignment = { vertical: "middle", horizontal: "right" };
  headDetalle.getCell(10).alignment = { vertical: "middle", horizontal: "right" };

  for (const v of datos.ventas) {
    const row = wsDetalle.addRow(v);
    row.getCell(8).alignment = { wrapText: true, vertical: "middle" };
    row.getCell(9).numFmt = FMT_NUM;
    row.getCell(9).alignment = { horizontal: "right", vertical: "middle" };
    row.getCell(10).numFmt = FMT_MONEDA;
    row.getCell(10).alignment = { horizontal: "right", vertical: "middle" };
    estilizarBordesFila(row, 10);

    if (v.estado === "Anulada") {
      for (let c = 1; c <= 10; c++) {
        row.getCell(c).font = { italic: true, color: { argb: "FFB91C1C" }, size: 10 };
      }
    }
  }

  const filaTotal = wsDetalle.addRow({
    fechaHora: "TOTAL COBRADO (COMPLETADAS)",
    ref: "",
    comprobante: `${datos.resumen.cantidadCompletadas} ops.`,
    estado: "",
    metodoPago: "",
    cliente: "",
    operador: "",
    detalleItems: "",
    cantidadItems: "",
    total: datos.resumen.totalCompletadas,
  });

  for (let c = 1; c <= 10; c++) {
    filaTotal.getCell(c).fill = FILL_TOTAL;
    filaTotal.getCell(c).font = { bold: true, color: { argb: "FF065F46" }, size: 10 };
    filaTotal.getCell(c).border = BORDER_THIN;
  }
  filaTotal.getCell(10).numFmt = FMT_MONEDA;
  filaTotal.getCell(10).alignment = { horizontal: "right", vertical: "middle" };

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
