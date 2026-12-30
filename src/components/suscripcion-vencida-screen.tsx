"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertOctagon,
  CalendarClock,
  CreditCard,
  Download,
  FileSpreadsheet,
  Globe,
  Loader2,
  LogOut,
  MessageCircle,
  RefreshCw,
  ShieldOff,
  Store,
} from "lucide-react";
import { toast } from "sonner";
import { logout } from "@/actions/auth";
import {
  iniciarSuscripcionMercadoPago,
  iniciarSuscripcionPayPal,
} from "@/actions/configuracion";
import { confirmarSuscripcionMercadoPago } from "@/actions/mercadopago-confirm";
import { confirmarSuscripcionPayPal } from "@/actions/paypal-confirm";
import { MercadoPagoEmailModal } from "@/components/configuracion/mp-email-modal";
import type { EstadoSuscripcionCalculado } from "@/lib/suscripcion";
import type { RolUsuario } from "@/types";

const WHATSAPP_COMERCIAL =
  process.env.NEXT_PUBLIC_WHATSAPP_COMERCIAL || "5492664000000";

function formatearFechaAr(iso: string | null | undefined): string {
  if (!iso) return "Sin fecha registrada";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Sin fecha registrada";
  return d.toLocaleDateString("es-AR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "America/Argentina/Buenos_Aires",
  });
}

export function SuscripcionVencidaScreen({
  nombreNegocio,
  nombreUsuario,
  emailUsuario,
  rolUsuario,
  suscripcion,
  pagosOnline,
}: {
  nombreNegocio: string;
  nombreUsuario: string;
  emailUsuario: string;
  rolUsuario: RolUsuario;
  suscripcion: EstadoSuscripcionCalculado;
  pagosOnline: { mercadopago: boolean; paypal: boolean };
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [loadingMp, setLoadingMp] = useState(false);
  const [modalEmailMp, setModalEmailMp] = useState(false);
  const [loadingPp, setLoadingPp] = useState(false);
  const [verificando, setVerificando] = useState(false);
  const [descargando, setDescargando] = useState<string | null>(null);

  const esCajero = rolUsuario === "cajero";
  const fechaVencimientoTexto = formatearFechaAr(suscripcion.fechaFin);

  useEffect(() => {
    const pago = searchParams.get("pago");
    const subId = searchParams.get("subscription_id");
    if (!pago) return;

    if (pago === "paypal_exito") {
      if (subId) {
        toast.loading("Confirmando suscripción con PayPal...", { id: "paypal-confirm" });
        confirmarSuscripcionPayPal(subId).then((res) => {
          if (res.ok) {
            toast.success("¡Suscripción activada con éxito!", { id: "paypal-confirm" });
            router.push("/pos");
            router.refresh();
          } else {
            toast.info(
              "Pago recibido. Si los días demoran en actualizarse, aguardá unos instantes.",
              { id: "paypal-confirm" },
            );
          }
        });
      } else {
        toast.success("¡Pago procesado con éxito! Verificando tu acceso...");
        router.refresh();
      }
    } else if (pago === "mp_exito") {
      const preapprovalId = searchParams.get("preapproval_id") || searchParams.get("id");
      toast.loading("Confirmando suscripción con Mercado Pago...", { id: "mp-confirm" });
      confirmarSuscripcionMercadoPago(preapprovalId).then((res) => {
        if (res.ok) {
          toast.success("¡Suscripción activada con éxito!", { id: "mp-confirm" });
          router.push("/pos");
          router.refresh();
        } else {
          toast.error(
            res.error || "No se pudo confirmar la suscripción en Mercado Pago todavía.",
            { id: "mp-confirm" },
          );
        }
      });
    } else if (pago === "cancelado") {
      toast.warning("El proceso de pago fue cancelado.");
    }
  }, [searchParams, router]);

  const titulo =
    suscripcion.motivoBloqueo === "suspendido_admin"
      ? "Servicio suspendido"
      : suscripcion.motivoBloqueo === "suscripcion_pausada"
        ? "Suscripción pausada"
        : "Suscripción vencida";

  const subtitulo =
    suscripcion.motivoBloqueo === "suspendido_admin"
      ? "El acceso operativo de este comercio fue suspendido temporalmente."
      : suscripcion.motivoBloqueo === "suscripcion_pausada"
        ? "Tu abono se encuentra pausado. Reactivá el servicio para volver a operar."
        : "Finalizó el período de vigencia y los días de gracia. Renová tu suscripción para continuar operando.";

  const mensajeWhatsapp = [
    `Hola! Soy ${nombreUsuario} del comercio "${nombreNegocio}" (${emailUsuario}).`,
    `Mi acceso en MiKioskoStock figura ${
      suscripcion.motivoBloqueo === "suspendido_admin"
        ? "suspendido"
        : `vencido (vencimiento: ${fechaVencimientoTexto})`
    }.`,
    "Quiero enviar el comprobante de transferencia y solicitar la reactivación.",
  ].join(" ");

  const urlWhatsapp = `https://wa.me/${WHATSAPP_COMERCIAL}?text=${encodeURIComponent(
    mensajeWhatsapp,
  )}`;

  const iniciarPagoMP = () => {
    setModalEmailMp(true);
  };

  const iniciarPagoMPConEmail = async (payerEmail: string) => {
    setLoadingMp(true);
    toast.info("Conectando con Mercado Pago...");
    try {
      const res = await iniciarSuscripcionMercadoPago({
        motivo: "renovacion",
        payerEmail,
      });
      if (!res.ok || !res.data?.url) {
        toast.error(res.error || "No se pudo iniciar el checkout en Mercado Pago");
        setLoadingMp(false);
        return;
      }
      window.location.href = res.data.url;
    } catch (err) {
      console.error("Error iniciando renovación Mercado Pago:", err);
      toast.error("Error de red al conectar con Mercado Pago. Recargá la página e intentá de nuevo.");
      setLoadingMp(false);
    }
  };

  const iniciarPagoPP = async () => {
    setLoadingPp(true);
    toast.info("Conectando con PayPal...");
    try {
      const res = await iniciarSuscripcionPayPal();
      if (!res.ok || !res.data?.url) {
        toast.error(res.error || "No se pudo iniciar el checkout en PayPal");
        setLoadingPp(false);
        return;
      }
      window.location.href = res.data.url;
    } catch {
      toast.error("Error de red al conectar con PayPal");
      setLoadingPp(false);
    }
  };

  const descargarRespaldo = async (
    key: string,
    url: string,
    fallbackName: string,
  ) => {
    setDescargando(key);
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        toast.error(err?.error || "No se pudo descargar el respaldo");
        return;
      }
      const blob = await res.blob();
      const disp = res.headers.get("Content-Disposition") ?? "";
      const match = /filename="([^"]+)"/i.exec(disp);
      const filename = match?.[1] || fallbackName;

      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
      toast.success("Descarga iniciada");
    } catch {
      toast.error("Error de red al descargar el respaldo");
    } finally {
      setDescargando(null);
    }
  };

  const verificarAcceso = async () => {
    setVerificando(true);
    try {
      if (pagosOnline.mercadopago) {
        const res = await confirmarSuscripcionMercadoPago();
        if (res.ok) {
          toast.success("¡Suscripción activada con éxito!");
          router.push("/pos");
          router.refresh();
          return;
        }
        toast.info(res.error || "Todavía no se confirmó la suscripción. Verificando estado...");
      }
      router.refresh();
    } catch {
      router.refresh();
    } finally {
      setTimeout(() => setVerificando(false), 600);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#0b1020] text-slate-100 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-2xl rounded-3xl border border-red-500/25 bg-[#10172b] p-6 sm:p-8 shadow-2xl space-y-6">
        {/* Encabezado */}
        <div className="flex flex-col sm:flex-row sm:items-start gap-4">
          <div className="flex size-14 shrink-0 items-center justify-center rounded-2xl border border-red-500/30 bg-red-500/15 text-red-400">
            {suscripcion.motivoBloqueo === "suspendido_admin" ? (
              <ShieldOff className="size-7" />
            ) : (
              <AlertOctagon className="size-7" />
            )}
          </div>
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/15 px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-red-300">
              Acceso operativo bloqueado
            </span>
            <h1 className="text-2xl font-extrabold tracking-tight text-white">
              {titulo}
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">{subtitulo}</p>
          </div>
        </div>

        {/* Datos del comercio y vencimiento */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-400">
              <Store className="size-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Comercio
              </p>
              <p className="text-sm font-bold text-white truncate">
                {nombreNegocio}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-red-500/10 text-red-400">
              <CalendarClock className="size-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wider text-slate-400">
                Fecha de vencimiento
              </p>
              <p className="text-sm font-bold text-white">
                {fechaVencimientoTexto}
              </p>
            </div>
          </div>
        </div>

        {/* Opciones de renovación / reactivación */}
        <div className="space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Renovar y reactivar acceso
          </h2>

          {esCajero ? (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200">
              Ingresaste con usuario <span className="font-semibold">Cajero</span>.
              Pedile al dueño o administrador del comercio que regularice el abono
              para rehabilitar la caja y el punto de venta.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {pagosOnline.mercadopago && (
                <button
                  type="button"
                  onClick={iniciarPagoMP}
                  disabled={loadingMp || loadingPp}
                  className="flex items-center justify-center gap-2.5 rounded-2xl bg-sky-500 px-4 py-3.5 text-sm font-bold text-white shadow-lg shadow-sky-500/20 transition hover:bg-sky-400 disabled:opacity-60"
                >
                  {loadingMp ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <CreditCard className="size-4" />
                  )}
                  Pagar con Mercado Pago
                </button>
              )}

              {pagosOnline.paypal && (
                <button
                  type="button"
                  onClick={iniciarPagoPP}
                  disabled={loadingMp || loadingPp}
                  className="flex items-center justify-center gap-2.5 rounded-2xl bg-[#0070ba] px-4 py-3.5 text-sm font-bold text-white shadow-lg shadow-blue-600/20 transition hover:bg-[#005ea6] disabled:opacity-60"
                >
                  {loadingPp ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Globe className="size-4" />
                  )}
                  Pagar con PayPal
                </button>
              )}

              <a
                href={urlWhatsapp}
                target="_blank"
                rel="noopener noreferrer"
                className={`flex items-center justify-center gap-2.5 rounded-2xl bg-emerald-600 px-4 py-3.5 text-sm font-bold text-white shadow-lg shadow-emerald-600/20 transition hover:bg-emerald-500 ${
                  !pagosOnline.mercadopago && !pagosOnline.paypal
                    ? "sm:col-span-2"
                    : pagosOnline.mercadopago !== pagosOnline.paypal
                      ? ""
                      : "sm:col-span-2"
                }`}
              >
                <MessageCircle className="size-4" />
                Enviar comprobante por WhatsApp
              </a>
            </div>
          )}
        </div>

        {/* Garantía de propiedad de datos: exportación siempre disponible */}
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 space-y-3">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <FileSpreadsheet className="size-4 text-emerald-400" />
              Tus datos son tuyos
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Aunque no renueves ahora, podés descargar un respaldo completo de tu
              catálogo de productos y tu historial de ventas.
            </p>
          </div>

          {esCajero ? (
            <p className="text-xs text-slate-400">
              La exportación completa está habilitada para el dueño o administrador
              del comercio.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  descargarRespaldo(
                    "xlsx",
                    "/api/export/respaldo?formato=xlsx",
                    "respaldo-mikioskostock.xlsx",
                  )
                }
                disabled={descargando !== null}
                className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3.5 py-2 text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-60"
              >
                {descargando === "xlsx" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Download className="size-3.5" />
                )}
                Descargar Catálogo y Ventas (Excel)
              </button>

              <button
                type="button"
                onClick={() =>
                  descargarRespaldo(
                    "csv-cat",
                    "/api/export/respaldo?formato=csv&tipo=catalogo",
                    "catalogo-mikioskostock.csv",
                  )
                }
                disabled={descargando !== null}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-60"
              >
                {descargando === "csv-cat" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Download className="size-3.5" />
                )}
                Catálogo (.csv)
              </button>

              <button
                type="button"
                onClick={() =>
                  descargarRespaldo(
                    "csv-vta",
                    "/api/export/respaldo?formato=csv&tipo=ventas",
                    "ventas-mikioskostock.csv",
                  )
                }
                disabled={descargando !== null}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-60"
              >
                {descargando === "csv-vta" ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Download className="size-3.5" />
                )}
                Ventas (.csv)
              </button>
            </div>
          )}
        </div>

        {/* Acciones finales */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/10">
          <button
            type="button"
            onClick={verificarAcceso}
            disabled={verificando}
            className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-white/10 disabled:opacity-60"
          >
            <RefreshCw className={`size-3.5 ${verificando ? "animate-spin" : ""}`} />
            Ya renové / Verificar acceso
          </button>

          <form action={logout}>
            <button className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-slate-400 transition hover:bg-red-500/10 hover:text-red-300">
              <LogOut className="size-3.5" /> Cerrar sesión
            </button>
          </form>
        </div>
      </div>

      <MercadoPagoEmailModal
        open={modalEmailMp}
        defaultEmail={emailUsuario}
        loading={loadingMp}
        onClose={() => setModalEmailMp(false)}
        onConfirm={iniciarPagoMPConEmail}
      />
    </div>
  );
}
