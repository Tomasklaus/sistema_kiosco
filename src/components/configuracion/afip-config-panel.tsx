"use client";

import Link from "next/link";
import {
  Clock,
  FileCheck2,
  Printer,
  QrCode,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
} from "lucide-react";
import type { AfipConfigPublic } from "@/types";

export function AfipConfigPanel({
  nombreNegocio,
}: {
  initialConfig?: AfipConfigPublic | null;
  nombreNegocio?: string;
}) {
  return (
    <div className="space-y-5">
      {/* Banner principal: Próximamente */}
      <div className="panel relative overflow-hidden border-amber-500/30 bg-gradient-to-br from-amber-500/10 via-slate-900/40 to-emerald-500/5 p-6 sm:p-8">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-amber-300">
              <Clock className="size-3.5" />
              Próximamente
            </span>
            {nombreNegocio && (
              <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] text-slate-300">
                {nombreNegocio}
              </span>
            )}
          </div>

          <div className="space-y-2">
            <h3 className="flex items-center gap-2.5 text-xl sm:text-2xl font-bold text-white">
              <ReceiptText className="size-6 shrink-0 text-amber-400" />
              Facturación Electrónica AFIP / ARCA — Se habilitará próximamente
            </h3>
            <p className="max-w-2xl text-sm leading-relaxed text-slate-300">
              Estamos preparando la activación oficial de facturación electrónica ante AFIP / ARCA
              (comprobantes A, B y C con CAE y código QR) para que puedas habilitarla en tu comercio
              en una próxima actualización.
            </p>
          </div>
        </div>
      </div>

      {/* Tarjeta destacada: Ticket X ya disponible */}
      <div className="panel border-emerald-500/30 bg-gradient-to-r from-emerald-500/10 to-transparent p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-300">
                Ya disponible
              </span>
              <h4 className="text-base font-bold text-white">Ticket X (Comprobante interno)</h4>
            </div>
            <p className="max-w-xl text-xs leading-relaxed text-slate-300">
              Hoy ya podés emitir, previsualizar e imprimir <strong>Tickets X</strong> de cada venta
              en impresoras térmicas de <strong>80mm</strong> o exportar en <strong>PDF A4</strong>{" "}
              directamente desde el Punto de Venta y desde el Historial de Ventas.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Link
              href="/pos"
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:brightness-110"
            >
              <ShoppingCart className="size-4" />
              Ir al Punto de Venta
            </Link>
            <Link
              href="/ventas"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-white/10"
            >
              <Printer className="size-4" />
              Ver Historial / Ticket X
            </Link>
          </div>
        </div>
      </div>

      {/* Qué incluirá esta sección próximamente */}
      <div className="panel p-5 sm:p-6 space-y-4">
        <h4 className="text-sm font-bold text-white">Qué incluirá esta sección próximamente</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex items-start gap-3 rounded-xl border border-white/5 bg-white/[0.02] p-3.5">
            <FileCheck2 className="mt-0.5 size-4 shrink-0 text-emerald-400" />
            <div>
              <p className="text-xs font-bold text-white">Monotributo y Responsable Inscripto</p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Emisión automática de Factura C, Factura B y Factura A según tu condición frente al
                IVA y los datos del cliente.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-white/5 bg-white/[0.02] p-3.5">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-sky-400" />
            <div>
              <p className="text-xs font-bold text-white">Certificados .crt y .key por comercio</p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Carga segura de CUIT, Punto de Venta y certificados digitales propios almacenados
                con aislamiento multi-tenant.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-white/5 bg-white/[0.02] p-3.5">
            <QrCode className="mt-0.5 size-4 shrink-0 text-cyan-400" />
            <div>
              <p className="text-xs font-bold text-white">Código QR oficial de ARCA y CAE</p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Impresión directa de CAE, fecha de vencimiento y código QR oficial en tickets de
                80mm y PDF.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-white/5 bg-white/[0.02] p-3.5">
            <RefreshCw className="mt-0.5 size-4 shrink-0 text-amber-400" />
            <div>
              <p className="text-xs font-bold text-white">Reintento ante caídas de AFIP</p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Tus ventas nunca se frenan: si el servicio de AFIP tiene demoras, podés reintentar
                la autorización desde el historial.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
