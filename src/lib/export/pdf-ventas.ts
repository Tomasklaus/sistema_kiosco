import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { DatosExportacionVentas } from "@/lib/export/ventas-export-data";
import { formatARS, formatCantidadResumen } from "@/lib/utils";

const MAX_FILAS_DETALLE_PDF = 500;

/**
 * Helvetica estándar de jsPDF usa codificación WinAnsi/Latin-1.
 * Se reemplazan caracteres especiales frecuentes (signo menos Unicode, rayas,
 * multiplicación) y se quitan emojis/símbolos fuera de Latin-1 para que el PDF
 * siempre renderice limpio.
 */
function limpiarPdf(texto: string): string {
  return texto
    .replace(/\u2212/g, "-")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u00d7/g, "x")
    .replace(/\u2022|\u00b7/g, "-")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function generarPdfVentas(datos: DatosExportacionVentas): Buffer {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;

  // Cabecera superior
  doc.setFillColor(15, 23, 42); // #0F172A
  doc.rect(0, 0, pageWidth, 29, "F");
  doc.setFillColor(16, 185, 129); // #10B981
  doc.rect(0, 29, pageWidth, 1.5, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(limpiarPdf(`MiKioskoStock - ${datos.negocioNombre}`), marginX, 11.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(167, 243, 208);
  doc.text(limpiarPdf(`Reporte de Ventas · ${datos.periodo.label}`), marginX, 18);

  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  const subtitulo = [
    `Período: ${datos.periodo.detalleFechas} (Hora AR)`,
    datos.metodoFiltroLabel ? `Medio: ${datos.metodoFiltroLabel}` : null,
    `Generado: ${datos.generadoEnAr}`,
  ]
    .filter(Boolean)
    .join("  |  ");
  doc.text(limpiarPdf(subtitulo), marginX, 24.5);

  // Tarjetas KPI
  let y = 36;
  const gap = 3;
  const cardW = (contentWidth - gap * 3) / 4;
  const cardH = 18;

  const cards = [
    {
      label: "VENTAS TOTALES",
      value: formatARS(datos.resumen.totalCompletadas),
      sub: `${datos.resumen.cantidadCompletadas} completadas`,
    },
    {
      label: "OPERACIONES",
      value: String(datos.resumen.cantidadCompletadas),
      sub:
        datos.resumen.cantidadAnuladas > 0
          ? `${datos.resumen.cantidadAnuladas} anuladas`
          : "Sin anulaciones",
    },
    {
      label: "TICKET PROMEDIO",
      value: formatARS(datos.resumen.ticketPromedio),
      sub: "Por venta cobrada",
    },
    datos.incluirRentabilidad && typeof datos.resumen.gananciaBruta === "number"
      ? {
          label: "GANANCIA ESTIMADA",
          value: formatARS(datos.resumen.gananciaBruta),
          sub:
            datos.resumen.totalCompletadas > 0
              ? `Margen ${Math.round((datos.resumen.gananciaBruta / datos.resumen.totalCompletadas) * 100)}%`
              : "Sin ventas",
        }
      : {
          label: "ANULADAS",
          value: formatARS(datos.resumen.totalAnuladas),
          sub: `${datos.resumen.cantidadAnuladas} operaciones`,
        },
  ];

  cards.forEach((c, idx) => {
    const x = marginX + idx * (cardW + gap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, y, cardW, cardH, 2, 2, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(limpiarPdf(c.label), x + 2.5, y + 5);

    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(limpiarPdf(c.value), x + 2.5, y + 11.2);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text(limpiarPdf(c.sub), x + 2.5, y + 15.6);
  });

  y += cardH + 7;

  // Sección 1: Desglose por Medio de Pago
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text("1. Desglose por medio de pago", marginX, y);

  autoTable(doc, {
    startY: y + 2.5,
    margin: { left: marginX, right: marginX },
    head: [["Medio de Pago", "Operaciones", "Total", "%"]],
    body: [
      ...datos.porMetodo.map((m) => [
        limpiarPdf(m.label),
        String(m.cantidad),
        limpiarPdf(formatARS(m.total)),
        `${Math.round(m.porcentaje * 100)}%`,
      ]),
      [
        "TOTAL GENERAL",
        String(datos.resumen.cantidadCompletadas),
        limpiarPdf(formatARS(datos.resumen.totalCompletadas)),
        datos.resumen.totalCompletadas > 0 ? "100%" : "0%",
      ],
    ],
    theme: "grid",
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5, textColor: [30, 41, 59] },
    columnStyles: {
      1: { halign: "right", cellWidth: 26 },
      2: { halign: "right", cellWidth: 38 },
      3: { halign: "right", cellWidth: 20 },
    },
    didParseCell: (hookData) => {
      if (hookData.section === "body" && hookData.row.index === datos.porMetodo.length) {
        hookData.cell.styles.fillColor = [209, 250, 229];
        hookData.cell.styles.textColor = [6, 95, 70];
        hookData.cell.styles.fontStyle = "bold";
      }
    },
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 35;
  y += 7;

  // Sección 2: Evolución del período
  const tituloEvo =
    datos.periodo.agrupacionEvolucion === "hora"
      ? "2. Evolución por hora"
      : datos.periodo.agrupacionEvolucion === "dia"
        ? "2. Evolución diaria del período"
        : "2. Evolución mensual del período";

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(limpiarPdf(tituloEvo), marginX, y);

  const filasEvo =
    datos.periodo.agrupacionEvolucion === "hora"
      ? datos.evolucion.filter((e) => e.total > 0 || e.cantidad > 0)
      : datos.evolucion;
  const maxEvo = Math.max(1, ...filasEvo.map((e) => e.total));
  const picoEvo = filasEvo.reduce<(typeof filasEvo)[number] | null>(
    (best, curr) => (!best || curr.total > best.total ? curr : best),
    null,
  );

  if (picoEvo && picoEvo.total > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(5, 150, 105);
    doc.text(
      limpiarPdf(`Pico: ${picoEvo.etiqueta} (${formatARS(picoEvo.total)})`),
      pageWidth - marginX,
      y,
      { align: "right" },
    );
  }

  autoTable(doc, {
    startY: y + 2.5,
    margin: { left: marginX, right: marginX },
    head: [["Período", "Operaciones", "Total vendido", "% sobre máx."]],
    body: filasEvo.length
      ? filasEvo.map((pt) => [
          limpiarPdf(pt.etiqueta),
          String(pt.cantidad),
          limpiarPdf(formatARS(pt.total)),
          `${Math.round((pt.total / maxEvo) * 100)}%`,
        ])
      : [["Sin ventas registradas en el período", "0", formatARS(0), "0%"]],
    theme: "striped",
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8, textColor: [30, 41, 59] },
    columnStyles: {
      1: { halign: "right", cellWidth: 26 },
      2: { halign: "right", cellWidth: 38 },
      3: { halign: "right", cellWidth: 24 },
    },
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 35;
  y += 7;

  // Sección 3: Top productos
  if (datos.topProductos.length > 0) {
    if (y > 245) {
      doc.addPage();
      y = 18;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text("3. Top 10 productos más vendidos", marginX, y);

    autoTable(doc, {
      startY: y + 2.5,
      margin: { left: marginX, right: marginX },
      head: [
        datos.incluirRentabilidad
          ? ["Producto", "Cant.", "Facturado", "Rentabilidad"]
          : ["Producto", "Cant.", "Facturado"],
      ],
      body: datos.topProductos.map((p) => {
        const base = [
          limpiarPdf(p.nombre),
          limpiarPdf(formatCantidadResumen(p.unidades, p.unidad)),
          limpiarPdf(formatARS(p.total)),
        ];
        if (datos.incluirRentabilidad) {
          base.push(limpiarPdf(formatARS(p.ganancia ?? 0)));
        }
        return base;
      }),
      theme: "striped",
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 8.5 },
      bodyStyles: { fontSize: 8, textColor: [30, 41, 59] },
      columnStyles: datos.incluirRentabilidad
        ? {
            1: { halign: "right", cellWidth: 22 },
            2: { halign: "right", cellWidth: 32 },
            3: { halign: "right", cellWidth: 32 },
          }
        : {
            1: { halign: "right", cellWidth: 24 },
            2: { halign: "right", cellWidth: 36 },
          },
    });

    y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 35;
    y += 7;
  }

  // Sección 4: Detalle de ventas
  if (y > 240) {
    doc.addPage();
    y = 18;
  }

  const seccionDetalleNum = datos.topProductos.length > 0 ? "4" : "3";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`${seccionDetalleNum}. Detalle de ventas del período`, marginX, y);

  const ventasPdf = datos.ventas.slice(0, MAX_FILAS_DETALLE_PDF);
  const omitidas = datos.ventas.length - ventasPdf.length;

  autoTable(doc, {
    startY: y + 2.5,
    margin: { left: marginX, right: marginX },
    head: [["Fecha / Hora", "Ref.", "Medio", "Operador", "Estado", "Detalle", "Total"]],
    body: ventasPdf.length
      ? ventasPdf.map((v) => [
          limpiarPdf(v.fechaHora),
          limpiarPdf(v.ref),
          limpiarPdf(v.metodoPago),
          limpiarPdf(v.operador),
          v.estado,
          limpiarPdf(v.detalleItems.slice(0, 70)),
          limpiarPdf(formatARS(v.total)),
        ])
      : [["-", "-", "-", "-", "-", "No se registraron ventas en este período", formatARS(0)]],
    theme: "striped",
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7.5 },
    bodyStyles: { fontSize: 7.3, textColor: [30, 41, 59], cellPadding: 1.5 },
    columnStyles: {
      0: { cellWidth: 25 },
      1: { cellWidth: 17 },
      2: { cellWidth: 22 },
      3: { cellWidth: 20 },
      4: { cellWidth: 18 },
      6: { halign: "right", cellWidth: 22 },
    },
    didParseCell: (hookData) => {
      if (hookData.section === "body" && ventasPdf[hookData.row.index]?.estado === "Anulada") {
        hookData.cell.styles.textColor = [185, 28, 28];
      }
    },
  });

  if (omitidas > 0 || datos.truncado) {
    const finalY =
      (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 260;
    const noteY = finalY + 5;
    if (noteY < 282) {
      doc.setFont("helvetica", "italic");
      doc.setFontSize(8);
      doc.setTextColor(180, 83, 9);
      doc.text(
        limpiarPdf(
          `Nota: Se muestran las ${ventasPdf.length} ventas más recientes en PDF. Descargá el Excel (.xlsx) para ver el listado completo.`,
        ),
        marginX,
        noteY,
      );
    }
  }

  // Pie de página en todas las hojas
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      limpiarPdf(`MiKioskoStock - ${datos.negocioNombre} - ${datos.periodo.label}`),
      marginX,
      290,
    );
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - marginX, 290, { align: "right" });
  }

  return Buffer.from(doc.output("arraybuffer"));
}
