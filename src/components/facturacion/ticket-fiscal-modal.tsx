"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileDown,
  Loader2,
  Printer,
  RefreshCw,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { obtenerComprobanteVenta } from "@/actions/afip";
import {
  etiquetaCondicionIvaEmisor,
  etiquetaCondicionIvaReceptor,
  etiquetaDocTipo,
  formatearComprobante,
  formatearCuit,
  infoComprobante,
  round2,
} from "@/lib/afip/fiscal";
import { cn, formatARS, formatCantidad } from "@/lib/utils";
import type { MetodoPago, TicketFiscalData } from "@/types";

const METODO_LABEL: Record<MetodoPago, string> = {
  efectivo: "Efectivo",
  mercadopago: "Transferencia / Mercado Pago",
  tarjeta: "Tarjeta",
  cuenta_corriente: "Cuenta Corriente",
};

const LEYENDA_TICKET_X = "COMPROBANTE NO VÁLIDO COMO FACTURA - DOCUMENTO INTERNO";

function codigoCortoVenta(ventaId: string): string {
  return (ventaId || "").replace(/-/g, "").slice(0, 8).toUpperCase() || "00000000";
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatFechaHoraAR(iso: string): string {
  return new Date(iso).toLocaleString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatFechaSoloAR(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return new Date(dateStr).toLocaleDateString("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires",
  });
}

function construirHtmlImpresion(
  ticket: TicketFiscalData,
  qrDataUrl: string | null,
  modo: "80mm" | "a4",
): string {
  const { emisor, fiscal } = ticket;
  const esAutorizada = fiscal.afip_status === "authorized" && Boolean(fiscal.cae);
  const comp = infoComprobante(fiscal.tipo_comprobante);
  const numeroFmt = formatearComprobante(fiscal.punto_venta, fiscal.numero_comprobante);
  const refInterna = codigoCortoVenta(ticket.venta_id);
  const receptorDoc =
    fiscal.receptor_doc_tipo && fiscal.receptor_doc_tipo !== 99 && fiscal.receptor_doc_nro
      ? `${etiquetaDocTipo(fiscal.receptor_doc_tipo)}: ${fiscal.receptor_doc_nro}`
      : "Consumidor Final";

  const impNeto = round2(ticket.total / 1.21);
  const impIva = round2(ticket.total - impNeto);

  const itemsHtml = ticket.items
    .map((it) => {
      const detalleCombo = it.componentes?.length
        ? `<div style="font-size:9px;color:#555;margin-top:1px;">Incluye: ${escapeHtml(
            it.componentes
              .map((c) => `${formatCantidad(c.cantidad_por_combo)}${c.unidad_venta === "kg" ? " kg" : "×"} ${c.nombre}`)
              .join(", "),
          )}</div>`
        : "";
      return `
      <tr>
        <td style="padding:3px 0;vertical-align:top;">
          <div style="font-weight:600;">${escapeHtml(it.nombre_producto)}</div>
          ${detalleCombo}
          <div style="font-size:10px;color:#444;">${escapeHtml(formatCantidad(it.cantidad))} × ${escapeHtml(formatARS(it.precio_unitario))}</div>
        </td>
        <td style="padding:3px 0;text-align:right;vertical-align:top;white-space:nowrap;font-weight:600;">
          ${escapeHtml(formatARS(it.subtotal))}
        </td>
      </tr>`;
    })
    .join("");

  const pageCss =
    modo === "80mm"
      ? `@page { size: 80mm auto; margin: 2mm; }
         body { width: 74mm; margin: 0 auto; font-size: 11px; }`
      : `@page { size: A4; margin: 14mm; }
         body { max-width: 96mm; margin: 12px auto; font-size: 12px; border: 1px solid #d1d5db; padding: 14px; border-radius: 6px; }`;

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${esAutorizada ? `${escapeHtml(comp.nombre)} ${escapeHtml(numeroFmt)}` : `Ticket X #${escapeHtml(refInterna)}`}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: #000;
      background: #fff;
      line-height: 1.35;
    }
    ${pageCss}
    .center { text-align: center; }
    .sep { border-top: 1px dashed #000; margin: 7px 0; }
    .letra-box {
      display: inline-block;
      border: 2px solid #000;
      padding: 2px 10px;
      font-size: 20px;
      font-weight: 800;
      line-height: 1.1;
    }
    .cod { font-size: 9px; display: block; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; }
    .homo {
      background: #fef3c7;
      border: 1px solid #d97706;
      padding: 3px 6px;
      font-size: 10px;
      font-weight: 700;
      text-align: center;
      margin-bottom: 6px;
    }
    .leyenda-x {
      border: 1px solid #000;
      padding: 4px 6px;
      font-size: 9.5px;
      font-weight: 800;
      text-align: center;
      margin-top: 5px;
      letter-spacing: 0.2px;
    }
  </style>
</head>
<body>
  ${emisor.environment === "homologacion" && esAutorizada ? `<div class="homo">COMPROBANTE DE PRUEBA (HOMOLOGACIÓN)</div>` : ""}
  ${esAutorizada
      ? `<div class="center">
           <div class="letra-box">${escapeHtml(comp.letra)}</div>
           <span class="cod">Cód. ${escapeHtml(comp.codigo)} · ORIGINAL</span>
           <div style="font-weight:800;font-size:13px;margin-top:4px;">${escapeHtml(comp.nombre.toUpperCase())}</div>
           <div style="font-weight:700;">N° ${escapeHtml(numeroFmt)}</div>
         </div>`
      : `<div class="center">
           <div class="letra-box">X</div>
           <div style="font-weight:800;font-size:13px;margin-top:4px;">COMPROBANTE INTERNO DE VENTA</div>
           <div style="font-size:10px;font-weight:700;">Ref. #${escapeHtml(refInterna)}</div>
           <div class="leyenda-x">${escapeHtml(LEYENDA_TICKET_X)}</div>
         </div>`
    }
  <div class="sep"></div>
  <div>
    <div style="font-weight:800;font-size:12px;">${escapeHtml(emisor.razon_social || emisor.nombre_negocio)}</div>
    ${emisor.razon_social && emisor.razon_social !== emisor.nombre_negocio ? `<div>Nombre fantasía: ${escapeHtml(emisor.nombre_negocio)}</div>` : ""}
    ${emisor.cuit ? `<div>CUIT: ${escapeHtml(formatearCuit(emisor.cuit))}</div>` : ""}
    ${emisor.condicion_iva ? `<div>IVA: ${escapeHtml(etiquetaCondicionIvaEmisor(emisor.condicion_iva))}</div>` : ""}
    ${emisor.domicilio_comercial ? `<div>Domicilio: ${escapeHtml(emisor.domicilio_comercial)}</div>` : ""}
    ${emisor.ingresos_brutos ? `<div>IIBB: ${escapeHtml(emisor.ingresos_brutos)}</div>` : ""}
    ${emisor.inicio_actividades ? `<div>Inicio Act.: ${escapeHtml(formatFechaSoloAR(emisor.inicio_actividades))}</div>` : ""}
    <div>Fecha: ${escapeHtml(formatFechaHoraAR(ticket.created_at))}</div>
  </div>
  <div class="sep"></div>
  <div>
    <div><b>Cliente:</b> ${escapeHtml(receptorDoc)}</div>
    ${esAutorizada ? `<div><b>Cond. IVA:</b> ${escapeHtml(etiquetaCondicionIvaReceptor(fiscal.receptor_condicion_iva))}</div>` : ""}
  </div>
  <div class="sep"></div>
  <table>
    <tbody>
      ${itemsHtml}
    </tbody>
  </table>
  <div class="sep"></div>
  ${esAutorizada && fiscal.tipo_comprobante === 1
      ? `<table>
           <tr><td>Importe Neto Gravado:</td><td style="text-align:right;">${escapeHtml(formatARS(impNeto))}</td></tr>
           <tr><td>IVA 21%:</td><td style="text-align:right;">${escapeHtml(formatARS(impIva))}</td></tr>
         </table>`
      : ""
    }
  <table>
    <tr>
      <td style="font-size:14px;font-weight:800;">TOTAL</td>
      <td style="font-size:14px;font-weight:800;text-align:right;">${escapeHtml(formatARS(ticket.total))}</td>
    </tr>
  </table>
  ${esAutorizada && fiscal.tipo_comprobante === 6
      ? `<div style="font-size:9px;color:#333;margin-top:3px;">Régimen de Transparencia Fiscal (Ley 27.743) · IVA Contenido: ${escapeHtml(formatARS(impIva))}</div>`
      : ""
    }
  <div style="font-size:10px;margin-top:4px;">
    Medio de pago: <b>${escapeHtml(METODO_LABEL[ticket.metodo_pago] ?? ticket.metodo_pago)}</b>
    ${ticket.monto_recibido && ticket.monto_recibido > 0 ? `<br/>Recibido: ${escapeHtml(formatARS(ticket.monto_recibido))}` : ""}
    ${ticket.vuelto && ticket.vuelto > 0 ? ` · Vuelto: ${escapeHtml(formatARS(ticket.vuelto))}` : ""}
  </div>
  ${esAutorizada
      ? `<div class="sep"></div>
         <div class="center">
           ${qrDataUrl ? `<img src="${qrDataUrl}" alt="QR AFIP" style="width:128px;height:128px;margin:4px auto;display:block;" />` : ""}
           <div style="font-size:10px;font-weight:700;">Comprobante Autorizado ARCA</div>
           <div style="font-size:11px;font-weight:700;">CAE N°: ${escapeHtml(fiscal.cae ?? "")}</div>
           <div style="font-size:10px;">Fecha Vto. CAE: ${escapeHtml(formatFechaSoloAR(fiscal.cae_vencimiento))}</div>
         </div>`
      : `<div class="sep"></div>
         <div class="center" style="font-size:9px;font-weight:700;">${escapeHtml(LEYENDA_TICKET_X)}</div>`
    }
  <div class="sep"></div>
  <div class="center" style="font-size:10px;">¡Gracias por su compra!</div>
</body>
</html>`;
}

export function TicketFiscalModal({
  ticket: initialTicket,
  onClose,
  onRetrySuccess,
}: {
  ticket: TicketFiscalData;
  onClose: () => void;
  onRetrySuccess?: (updated: TicketFiscalData) => void;
}) {
  const [override, setOverride] = useState<{
    base: TicketFiscalData;
    data: TicketFiscalData;
  } | null>(null);
  const ticket = override && override.base === initialTicket ? override.data : initialTicket;

  const [qrState, setQrState] = useState<{ forData: string; url: string } | null>(null);
  const qrDataUrl =
    ticket.fiscal.qr_data && qrState?.forData === ticket.fiscal.qr_data ? qrState.url : null;

  const [reintentando, setReintentando] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    const qrText = ticket.fiscal.qr_data;
    if (!qrText) return;
    let cancelado = false;
    QRCode.toDataURL(qrText, {
      width: 192,
      margin: 1,
      errorCorrectionLevel: "M",
    })
      .then((url) => {
        if (!cancelado) setQrState({ forData: qrText, url });
      })
      .catch(() => {
        // Ignorado: si falla la generación del canvas QR, se omite la imagen
      });
    return () => {
      cancelado = true;
    };
  }, [ticket.fiscal.qr_data]);

  const imprimir = (modo: "80mm" | "a4") => {
    const html = construirHtmlImpresion(ticket, qrDataUrl, modo);
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);

    const doc = iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      toast.error("No se pudo abrir la vista de impresión");
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        setTimeout(() => {
          if (document.body.contains(iframe)) {
            document.body.removeChild(iframe);
          }
        }, 1500);
      }
    }, 200);
  };

  const reintentarFactura = async () => {
    setReintentando(true);
    try {
      const res = await fetch("/api/afip/emitir", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ venta_id: ticket.venta_id }),
      });
      const json = await res.json();
      const actualizado = await obtenerComprobanteVenta(ticket.venta_id);
      if (actualizado) {
        setOverride({ base: initialTicket, data: actualizado });
      }

      if (!res.ok || !json.ok) {
        toast.error(json.error ?? "AFIP rechazó el reintento");
        return;
      }

      toast.success(`Factura autorizada · CAE ${json.cae}`);
      if (actualizado && onRetrySuccess) {
        onRetrySuccess(actualizado);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error de red al reintentar");
    } finally {
      setReintentando(false);
    }
  };

  const { emisor, fiscal } = ticket;
  const esAutorizada = fiscal.afip_status === "authorized" && Boolean(fiscal.cae);
  const comp = infoComprobante(fiscal.tipo_comprobante);
  const numeroFmt = formatearComprobante(fiscal.punto_venta, fiscal.numero_comprobante);
  const receptorDoc =
    fiscal.receptor_doc_tipo && fiscal.receptor_doc_tipo !== 99 && fiscal.receptor_doc_nro
      ? `${etiquetaDocTipo(fiscal.receptor_doc_tipo)}: ${fiscal.receptor_doc_nro}`
      : "Consumidor Final";
  const impNeto = round2(ticket.total / 1.21);
  const impIva = round2(ticket.total - impNeto);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0e1426] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Barra superior */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            {esAutorizada ? (
              <CheckCircle2 className="size-4 text-emerald-400" />
            ) : fiscal.afip_status === "error" ? (
              <AlertTriangle className="size-4 text-red-400" />
            ) : fiscal.afip_status === "pending" ? (
              <Clock className="size-4 text-amber-400" />
            ) : (
              <Printer className="size-4 text-slate-400" />
            )}
            <h3 className="text-sm font-bold text-white">
              {esAutorizada
                ? `${comp.nombre} ${numeroFmt}`
                : fiscal.afip_status === "error"
                  ? "Ticket X (Factura con error fiscal)"
                  : `Ticket X · Comprobante Interno #${codigoCortoVenta(ticket.venta_id)}`}
            </h3>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg border border-white/10 p-1.5 text-slate-300 hover:bg-white/10"
            aria-label="Cerrar"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Estado de error / pendiente */}
        {(fiscal.afip_status === "error" || fiscal.afip_status === "pending") && (
          <div className="border-b border-red-500/30 bg-red-500/10 px-4 py-3 text-xs space-y-2">
            <p className="font-semibold text-red-200">
              La venta se cobró correctamente, pero la emisión en AFIP quedó{" "}
              {fiscal.afip_status === "pending" ? "pendiente" : "con error"}.
            </p>
            {fiscal.afip_error && (
              <p className="rounded-lg bg-black/40 p-2 font-mono text-[11px] text-red-300 break-words">
                {fiscal.afip_error}
              </p>
            )}
            <button
              type="button"
              onClick={() => void reintentarFactura()}
              disabled={reintentando}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-50"
            >
              {reintentando ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <RefreshCw className="size-3.5" />
              )}
              {reintentando ? "Reintentando en AFIP..." : "Reintentar Factura"}
            </button>
          </div>
        )}

        {/* Vista previa térmica 80mm */}
        <div className="scroll-thin flex-1 overflow-y-auto bg-slate-950/60 p-4">
          <div className="mx-auto w-full max-w-[320px] rounded-lg bg-white p-4 font-mono text-[11px] leading-snug text-slate-900 shadow-xl">
            {emisor.environment === "homologacion" && esAutorizada && (
              <div className="mb-2 rounded border border-amber-500 bg-amber-100 px-2 py-1 text-center text-[10px] font-bold text-amber-900">
                COMPROBANTE DE PRUEBA (HOMOLOGACIÓN)
              </div>
            )}

            {esAutorizada ? (
              <div className="text-center">
                <div className="mx-auto inline-block border-2 border-slate-900 px-3 py-0.5 text-lg font-extrabold">
                  {comp.letra}
                </div>
                <p className="mt-0.5 text-[9px] text-slate-600">Cód. {comp.codigo} · ORIGINAL</p>
                <p className="mt-1 text-xs font-extrabold uppercase">{comp.nombre}</p>
                <p className="font-bold">N° {numeroFmt}</p>
              </div>
            ) : (
              <div className="text-center">
                <div className="mx-auto inline-block border-2 border-slate-900 px-3 py-0.5 text-lg font-extrabold">
                  X
                </div>
                <p className="mt-1 text-xs font-extrabold uppercase">Comprobante Interno de Venta</p>
                <p className="text-[10px] font-bold text-slate-700">Ref. #{codigoCortoVenta(ticket.venta_id)}</p>
                <div className="mt-1.5 rounded border border-slate-900 bg-slate-100 px-2 py-1 text-[9.5px] font-extrabold leading-tight text-slate-900">
                  {LEYENDA_TICKET_X}
                </div>
              </div>
            )}

            <hr className="my-2 border-dashed border-slate-400" />

            <div className="space-y-0.5">
              <p className="text-xs font-bold">{emisor.razon_social || emisor.nombre_negocio}</p>
              {emisor.razon_social && emisor.razon_social !== emisor.nombre_negocio && (
                <p>Comercio: {emisor.nombre_negocio}</p>
              )}
              {emisor.cuit && <p>CUIT: {formatearCuit(emisor.cuit)}</p>}
              {emisor.condicion_iva && <p>IVA: {etiquetaCondicionIvaEmisor(emisor.condicion_iva)}</p>}
              {emisor.domicilio_comercial && <p>Dom.: {emisor.domicilio_comercial}</p>}
              {emisor.ingresos_brutos && <p>IIBB: {emisor.ingresos_brutos}</p>}
              {emisor.inicio_actividades && (
                <p>Inicio Act.: {formatFechaSoloAR(emisor.inicio_actividades)}</p>
              )}
              <p>Fecha: {formatFechaHoraAR(ticket.created_at)}</p>
            </div>

            <hr className="my-2 border-dashed border-slate-400" />

            <div>
              <p>
                <b>Cliente:</b> {receptorDoc}
              </p>
              {esAutorizada && (
                <p>
                  <b>Cond. IVA:</b> {etiquetaCondicionIvaReceptor(fiscal.receptor_condicion_iva)}
                </p>
              )}
            </div>

            <hr className="my-2 border-dashed border-slate-400" />

            <div className="space-y-1.5">
              {ticket.items.map((it, idx) => (
                <div key={`${it.nombre_producto}-${idx}`} className="flex justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold break-words">{it.nombre_producto}</p>
                    {it.componentes && it.componentes.length > 0 && (
                      <p className="text-[9.5px] text-slate-500 break-words">
                        Incluye:{" "}
                        {it.componentes
                          .map(
                            (c) =>
                              `${formatCantidad(c.cantidad_por_combo)}${c.unidad_venta === "kg" ? " kg" : "×"} ${c.nombre}`,
                          )
                          .join(", ")}
                      </p>
                    )}
                    <p className="text-[10px] text-slate-600">
                      {formatCantidad(it.cantidad)} × {formatARS(it.precio_unitario)}
                    </p>
                  </div>
                  <span className="shrink-0 font-bold">{formatARS(it.subtotal)}</span>
                </div>
              ))}
            </div>

            <hr className="my-2 border-dashed border-slate-400" />

            {esAutorizada && fiscal.tipo_comprobante === 1 && (
              <div className="mb-1 space-y-0.5 text-[10px]">
                <div className="flex justify-between">
                  <span>Importe Neto Gravado</span>
                  <span>{formatARS(impNeto)}</span>
                </div>
                <div className="flex justify-between">
                  <span>IVA 21%</span>
                  <span>{formatARS(impIva)}</span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between text-sm font-extrabold">
              <span>TOTAL</span>
              <span>{formatARS(ticket.total)}</span>
            </div>

            {esAutorizada && fiscal.tipo_comprobante === 6 && (
              <p className="mt-1 text-[9px] text-slate-600">
                Transparencia Fiscal (Ley 27.743) · IVA Contenido: {formatARS(impIva)}
              </p>
            )}

            <p className="mt-1 text-[10px] text-slate-700">
              Medio de pago: <b>{METODO_LABEL[ticket.metodo_pago] ?? ticket.metodo_pago}</b>
              {ticket.monto_recibido && ticket.monto_recibido > 0
                ? ` · Recibido: ${formatARS(ticket.monto_recibido)}`
                : ""}
              {ticket.vuelto && ticket.vuelto > 0 ? ` · Vuelto: ${formatARS(ticket.vuelto)}` : ""}
            </p>

            {esAutorizada ? (
              <>
                <hr className="my-2 border-dashed border-slate-400" />
                <div className="text-center space-y-1">
                  {qrDataUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={qrDataUrl}
                      alt="Código QR AFIP ARCA"
                      className="mx-auto size-28 border border-slate-200"
                    />
                  )}
                  <p className="text-[10px] font-bold">Comprobante Autorizado ARCA</p>
                  <p className="font-bold">CAE N°: {fiscal.cae}</p>
                  <p className="text-[10px]">
                    Fecha Vto. CAE: {formatFechaSoloAR(fiscal.cae_vencimiento)}
                  </p>
                </div>
              </>
            ) : (
              <>
                <hr className="my-2 border-dashed border-slate-400" />
                <p className="text-center text-[9px] font-extrabold text-slate-700">
                  {LEYENDA_TICKET_X}
                </p>
              </>
            )}

            <hr className="my-2 border-dashed border-slate-400" />
            <p className="text-center text-[10px] text-slate-600">¡Gracias por su compra!</p>
          </div>
        </div>

        {/* Botones de impresión */}
        <div className="flex flex-wrap items-center gap-2 border-t border-white/10 px-4 py-3">
          <button
            type="button"
            onClick={() => imprimir("80mm")}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2.5 text-xs font-bold text-slate-950 transition hover:brightness-110"
          >
            <Printer className="size-4" />
            Imprimir 80mm
          </button>
          <button
            type="button"
            onClick={() => imprimir("a4")}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-white/10",
            )}
          >
            <FileDown className="size-4" />
            PDF / A4
          </button>
        </div>
      </div>
    </div>
  );
}
