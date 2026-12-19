"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  AlertTriangle,
  Bell,
  Boxes,
  FileText,
  Landmark,
  ReceiptText,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Users,
  UserCircle,
  LogOut,
  Store,
  Settings,
  Menu,
  X
} from "lucide-react";
import { logout } from "@/actions/auth";
import type { EstadoSuscripcionCalculado } from "@/lib/suscripcion";
import { ConnectionStatusPill } from "@/components/offline/connection-status-pill";
import { OfflineSyncProvider } from "@/components/offline/offline-sync-provider";
import { usePwa } from "@/components/pwa/pwa-provider";
import { MODULOS_POR_ROL, ROL_LABEL } from "@/lib/permisos";
import { cn } from "@/lib/utils";
import type { RolUsuario } from "@/types";

const todosLosLinks = [
  { href: "/pos", label: "Ventas (POS)", icon: ShoppingCart },
  { href: "/inventario", label: "Inventario", icon: Boxes },
  { href: "/caja", label: "Caja", icon: Landmark },
  { href: "/clientes", label: "Clientes", icon: Users },
  { href: "/ventas", label: "Historial / Ticket X", icon: ReceiptText },
  { href: "/reportes", label: "Reportes", icon: FileText },
  { href: "/equipo", label: "Mi Equipo", icon: Users },
  { href: "/configuracion", label: "Configuración", icon: Settings },
];

const titles: Record<string, string> = {
  "/pos": "Punto de Venta",
  "/inventario": "Inventario",
  "/caja": "Caja",
  "/clientes": "Clientes",
  "/ventas": "Historial de Ventas y Comprobantes",
  "/reportes": "Reportes",
  "/configuracion": "Configuración del Sistema",
  "/equipo": "Gestión de Equipo",
  "/admin": "Panel Admin Plataforma",
};

export function AppShell({
  children,
  esAdmin = false,
  tenantId = "",
  usuarioId = "",
  rolUsuario = "owner",
  nombreUsuario = "Usuario",
  nombreNegocio = "Mi Kiosco",
  suscripcion,
}: {
  children: React.ReactNode;
  esAdmin?: boolean;
  tenantId?: string;
  usuarioId?: string;
  rolUsuario?: RolUsuario;
  nombreUsuario?: string;
  nombreNegocio?: string;
  suscripcion?: EstadoSuscripcionCalculado;
}) {
  const path = usePathname();
  const { clearOfflinePagesCache } = usePwa();

  // Filtrar enlaces visibles según el rango (cajero: ventas, inventario, caja, clientes)
  const linksVisibles = todosLosLinks.filter((l) =>
    (MODULOS_POR_ROL[l.href] ?? []).includes(rolUsuario)
  );
  const navLinks = esAdmin
    ? [...linksVisibles, { href: "/admin", label: "Plataforma SuperAdmin", icon: ShieldCheck }]
    : linksVisibles;

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const cerrarModales = () => {
    if (menuOpen) setMenuOpen(false);
    if (notifOpen) setNotifOpen(false);
  };

  const rolLabel = ROL_LABEL[rolUsuario] ?? rolUsuario;

  return (
    <OfflineSyncProvider tenantId={tenantId} usuarioId={usuarioId}>
      <div className="flex h-dvh w-full overflow-hidden bg-[#0b1020]" onClick={cerrarModales}>
      {/* Backdrop para mobile drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-xs md:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Sidebar: fija en escritorio, drawer deslizable en móvil */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-white/5 bg-[#0e1426] p-4 transition-transform duration-300 ease-in-out md:static md:w-56 md:translate-x-0 md:shrink-0",
          mobileNavOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"
        )}
      >
        <div className="mb-5 flex items-center justify-between px-2 text-emerald-400">
          <div className="flex items-center gap-2">
            <Store className="size-7" />
            <div>
              <span className="text-base font-bold text-white block leading-tight truncate max-w-[130px]">
                {nombreNegocio}
              </span>
              <span className="text-[10px] text-slate-400 font-normal">Mi Kiosko Stock</span>
            </div>
          </div>
          {/* Botón cerrar en mobile */}
          <button
            onClick={() => setMobileNavOpen(false)}
            className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg p-1.5 text-slate-400 hover:text-white md:hidden"
            aria-label="Cerrar menú"
          >
            <X className="size-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto">
          {navLinks.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => setMobileNavOpen(false)}
              className={cn(
                "flex min-h-[44px] items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-slate-400 transition hover:bg-white/5 hover:text-white",
                path.startsWith(href) && "bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 shadow-inner"
              )}
            >
              <Icon className="size-4 shrink-0" /> {label}
            </Link>
          ))}
        </nav>

        {/* Info del usuario actual */}
        <div className="pt-3 border-t border-white/5 space-y-2">
          <div className="px-2 py-1">
            <p className="text-xs font-semibold text-white truncate">{nombreUsuario}</p>
            <span className="inline-block rounded-md bg-white/5 px-2 py-0.5 text-[10px] font-medium text-emerald-400 border border-white/5">
              {rolLabel}
            </span>
          </div>

          <form action={logout} onSubmit={() => clearOfflinePagesCache()}>
            <button className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 py-2 text-xs font-medium text-slate-400 transition hover:bg-red-500/10 hover:text-red-400">
              <LogOut className="size-3.5 shrink-0" /> Cerrar sesión
            </button>
          </form>
        </div>
      </aside>

      {/* Contenido principal */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-white/5 px-3 sm:px-4 md:px-6">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            {/* Botón hamburguesa para mobile */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                setMobileNavOpen(true);
              }}
              className="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl border border-white/10 bg-white/5 text-slate-300 hover:text-white md:hidden"
              aria-label="Abrir menú"
            >
              <Menu className="size-5" />
            </button>
            <h1 className="text-base sm:text-lg md:text-xl font-bold text-white truncate max-w-[180px] sm:max-w-none">
              {titles[path] ?? "Mi Kiosko Stock"}
            </h1>
          </div>

          <div className="flex items-center gap-2 md:gap-3 text-slate-400" onClick={e => e.stopPropagation()}>
            {/* Indicador de conectividad y cola de ventas offline */}
            <ConnectionStatusPill />

            {/* Pill de estado de suscripción / prueba / gracia */}
            {suscripcion && !esAdmin && (
              suscripcion.vigencia === "gracia" ? (
                <Link
                  href={rolUsuario === "cajero" ? "/pos" : "/configuracion"}
                  className="inline-flex items-center gap-1.5 rounded-full border border-red-500/40 bg-red-500/15 px-3 py-1 text-[11px] font-bold text-red-200 transition hover:bg-red-500/25"
                  title="Período de gracia por abono vencido"
                >
                  <AlertTriangle className="size-3.5 text-red-400" />
                  En gracia: {suscripcion.diasGraciaRestantes}d
                </Link>
              ) : suscripcion.vigencia === "por_vencer" ? (
                <Link
                  href={rolUsuario === "cajero" ? "/pos" : "/configuracion"}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-[11px] font-bold text-amber-200 transition hover:bg-amber-500/25"
                  title="Tu suscripción o prueba está por vencer"
                >
                  <AlertTriangle className="size-3.5 text-amber-400" />
                  {suscripcion.diasRestantes <= 0
                    ? "Vence hoy"
                    : `Vence en ${suscripcion.diasRestantes}d`}
                </Link>
              ) : suscripcion.operativa && suscripcion.estado === "prueba" ? (
                <Link
                  href={rolUsuario === "cajero" ? "/pos" : "/configuracion"}
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3 py-1 text-[11px] font-semibold text-cyan-300 transition hover:bg-cyan-500/20"
                  title="Días restantes de tu prueba gratis"
                >
                  <Sparkles className="size-3.5 text-cyan-400" />
                  Prueba gratis: {Math.max(0, suscripcion.diasRestantes)}d
                </Link>
              ) : null
            )}

            {/* Notificaciones */}
            <div className="relative">
              <button
                className="relative grid min-h-[44px] min-w-[44px] place-items-center rounded-xl p-2 hover:bg-white/5 focus:outline-none"
                aria-label="Notificaciones"
                onClick={() => { setNotifOpen(!notifOpen); setMenuOpen(false); }}
              >
                <Bell className="size-5" />
                <span className="absolute right-2.5 top-2.5 size-2 rounded-full bg-red-500" />
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-2xl border border-white/10 bg-[#161f36] p-4 shadow-2xl z-50">
                  <h3 className="mb-2 text-sm font-semibold text-white">Notificaciones</h3>
                  <div className="text-xs text-slate-400">No tienes notificaciones nuevas.</div>
                </div>
              )}
            </div>

            {/* Menú de usuario */}
            <div className="relative">
              <button
                className="min-h-[44px] min-w-[44px] rounded-xl bg-white/10 px-2.5 py-2 focus:outline-none hover:bg-white/20 transition flex items-center justify-center gap-2"
                aria-label="Usuario"
                onClick={() => { setMenuOpen(!menuOpen); setNotifOpen(false); }}
              >
                <UserCircle className="size-5 text-white" />
                <span className="text-xs text-white font-medium hidden sm:inline">{nombreUsuario}</span>
              </button>
              {menuOpen && (
                <div className="absolute right-0 mt-2 w-56 rounded-2xl border border-white/10 bg-[#161f36] p-2 shadow-2xl z-50 flex flex-col gap-1">
                  <div className="px-3 py-2 border-b border-white/5 mb-1">
                    <p className="text-xs font-bold text-white truncate">{nombreUsuario}</p>
                    <p className="text-[10px] text-emerald-400 font-semibold">{rolLabel}</p>
                  </div>

                  {rolUsuario !== "cajero" && (
                    <>
                      <Link href="/equipo" className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-white hover:bg-white/10 transition" onClick={() => setMenuOpen(false)}>
                        <Users className="size-4 text-emerald-400" /> Mi Equipo
                      </Link>
                      <Link href="/configuracion" className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-white hover:bg-white/10 transition" onClick={() => setMenuOpen(false)}>
                        <Settings className="size-4 text-emerald-400" /> Configuración
                      </Link>
                    </>
                  )}

                  <form action={logout} onSubmit={() => clearOfflinePagesCache()}>
                    <button className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold text-red-400 hover:bg-red-500/10 transition">
                      <LogOut className="size-4" /> Salir
                    </button>
                  </form>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Banner por vencer (<= 3 días) o período de gracia */}
        {suscripcion && !esAdmin && suscripcion.vigencia === "por_vencer" && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/15 px-4 py-2 text-xs text-amber-100">
            <span className="flex items-center gap-2 font-medium">
              <AlertTriangle className="size-4 shrink-0 text-amber-400" />
              {suscripcion.diasRestantes <= 0
                ? `Tu ${suscripcion.estado === "prueba" ? "período de prueba" : "suscripción"} vence hoy. Renová para evitar interrupciones.`
                : `Tu ${suscripcion.estado === "prueba" ? "período de prueba" : "suscripción"} vence en ${suscripcion.diasRestantes} ${suscripcion.diasRestantes === 1 ? "día" : "días"}.`}
            </span>
            {rolUsuario !== "cajero" && (
              <Link
                href="/configuracion"
                className="rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-bold text-slate-950 transition hover:bg-amber-400"
              >
                Renovar
              </Link>
            )}
          </div>
        )}

        {suscripcion && !esAdmin && suscripcion.vigencia === "gracia" && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-red-500/40 bg-red-500/20 px-4 py-2 text-xs text-red-100">
            <span className="flex items-center gap-2 font-medium">
              <AlertTriangle className="size-4 shrink-0 text-red-400" />
              {`Tu abono venció. Tenés ${suscripcion.diasGraciaRestantes} ${suscripcion.diasGraciaRestantes === 1 ? "día" : "días"} de gracia antes de que se suspenda el acceso. Registrá tu pago para evitar cortes.`}
            </span>
            {rolUsuario !== "cajero" && (
              <Link
                href="/configuracion"
                className="rounded-lg bg-red-500 px-3 py-1 text-[11px] font-bold text-white transition hover:bg-red-400"
              >
                Renovar ahora
              </Link>
            )}
          </div>
        )}

        {/* Área de contenido con scroll nativo fluido */}
        <main className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 md:p-6 pb-[calc(4.75rem+env(safe-area-inset-bottom))] md:pb-6">
          {children}
        </main>

        {/* Barra de navegación inferior móvil rápida (solo links autorizados) */}
        <nav className="fixed bottom-0 inset-x-0 z-30 flex min-h-16 items-center justify-around border-t border-white/10 bg-[#0e1426]/95 backdrop-blur-md px-1.5 pb-[env(safe-area-inset-bottom)] md:hidden">
          {navLinks.slice(0, 5).map(({ href, label, icon: Icon }) => {
            const active = path.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={cn(
                  "flex min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 py-1.5 px-1 text-[10px] font-medium transition",
                  active ? "text-emerald-400" : "text-slate-400 hover:text-white"
                )}
              >
                <Icon className={cn("size-5", active && "scale-110 text-emerald-400")} />
                <span className="truncate max-w-[64px]">{label.split(" ")[0]}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
    </OfflineSyncProvider>
  );
}
