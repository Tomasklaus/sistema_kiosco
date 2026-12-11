"use client";

import { useDeferredValue, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Gift,
  Loader2,
  Pencil,
  Plus,
  Power,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  cambiarEstadoCombo,
  eliminarCombo,
  toggleFavoritoCombo,
} from "@/actions/combos";
import { ComboFormModal } from "@/components/inventario/combo-form-modal";
import { beepError, beepOk } from "@/lib/barcode";
import { cn, formatARS, formatCantidad } from "@/lib/utils";
import type { ComboConDetalle, ProductoUI } from "@/types";

type FiltroEstado = "todos" | "activos" | "inactivos" | "sin_stock";

function ComboStockBadge({ stock, activo }: { stock: number; activo: boolean }) {
  if (!activo) {
    return (
      <span className="rounded-full bg-slate-500/20 px-2 py-0.5 text-[11px] font-medium text-slate-300 ring-1 ring-slate-500/30">
        Inactivo
      </span>
    );
  }
  if (stock <= 0) {
    return (
      <span className="rounded-full bg-red-500/20 px-2 py-0.5 text-[11px] font-medium text-red-400 ring-1 ring-red-500/40 animate-pulse">
        Sin stock
      </span>
    );
  }
  return (
    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 ring-1 ring-emerald-500/30">
      {stock} {stock === 1 ? "disponible" : "disponibles"}
    </span>
  );
}

export function CombosPanel({
  combos,
  productos,
  ocultarCostos = false,
}: {
  combos: ComboConDetalle[];
  productos: ProductoUI[];
  ocultarCostos?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [filtro, setFiltro] = useState<FiltroEstado>("todos");
  const [modalTarget, setModalTarget] = useState<"nuevo" | string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const lista = useMemo(() => {
    const term = deferredQ.trim().toLowerCase();
    return combos.filter((c) => {
      if (filtro === "activos" && !c.activo) return false;
      if (filtro === "inactivos" && c.activo) return false;
      if (filtro === "sin_stock" && c.stock_disponible > 0) return false;

      if (!term) return true;
      const enComponentes = c.items.some((it) =>
        (it.producto?.nombre ?? "").toLowerCase().includes(term),
      );
      return (
        c.nombre.toLowerCase().includes(term) ||
        (c.descripcion ?? "").toLowerCase().includes(term) ||
        (c.codigo_barras ?? "").toLowerCase().includes(term) ||
        enComponentes
      );
    });
  }, [combos, deferredQ, filtro]);

  const ejecutar = (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string) => {
    startTransition(async () => {
      const res = await fn();
      if (!res.ok) {
        beepError();
        toast.error(res.error ?? "No se pudo completar la operación");
        return;
      }
      beepOk();
      toast.success(okMsg);
      setConfirmDeleteId(null);
      router.refresh();
    });
  };

  const comboEditando =
    modalTarget && modalTarget !== "nuevo"
      ? combos.find((c) => c.id === modalTarget) ?? null
      : null;

  return (
    <>
      {/* Barra de filtros y acciones */}
      <div className="panel flex flex-wrap items-center gap-2.5 sm:gap-3 px-3 sm:px-4 py-3">
        <div className="flex min-h-[44px] min-w-0 w-full sm:min-w-60 sm:w-auto flex-1 items-center gap-2 rounded-lg bg-black/30 px-3 py-2">
          <Search className="size-4 shrink-0 text-slate-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar combo, código o producto componente..."
            className="min-w-0 flex-1 bg-transparent text-base sm:text-sm outline-none"
          />
          {q && (
            <button
              type="button"
              onClick={() => setQ("")}
              aria-label="Limpiar búsqueda"
              className="grid min-h-[36px] min-w-[36px] place-items-center text-slate-400 hover:text-white"
            >
              <X className="size-4" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <select
            value={filtro}
            onChange={(e) => setFiltro(e.target.value as FiltroEstado)}
            className="min-h-[44px] rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-base sm:text-sm outline-none focus:border-emerald-400"
          >
            <option value="todos">Todos los combos</option>
            <option value="activos">Solo activos</option>
            <option value="inactivos">Solo inactivos</option>
            <option value="sin_stock">Sin stock disponible</option>
          </select>

          <button
            type="button"
            onClick={() => setModalTarget("nuevo")}
            className="flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-950 hover:brightness-110"
          >
            <Plus className="size-4" /> Nuevo Combo
          </button>

          {pending && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
              <Loader2 className="size-3.5 animate-spin" /> Guardando...
            </span>
          )}
        </div>
      </div>

      {/* Listado */}
      <div className="panel scroll-thin md:min-h-0 md:flex-1 md:overflow-auto">
        {/* Vista móvil */}
        <div className="space-y-2.5 p-2.5 md:hidden">
          {lista.map((c) => {
            const margen =
              c.precio_venta > 0
                ? ((c.precio_venta - c.costo_referencia) / c.precio_venta) * 100
                : 0;
            const ahorro = Math.round((c.precio_referencia - c.precio_venta) * 100) / 100;
            return (
              <div
                key={c.id}
                className={cn(
                  "rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2.5",
                  !c.activo && "opacity-70",
                )}
              >
                <div className="flex items-start gap-2.5">
                  <div className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-xl bg-black/30 text-2xl">
                    {c.emoji_resuelto}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white leading-snug break-words">
                          {c.nombre}
                        </p>
                        {c.descripcion && (
                          <p className="text-[11px] text-slate-400 break-words">{c.descripcion}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          ejecutar(
                            () => toggleFavoritoCombo(c.id, !c.acceso_rapido),
                            c.acceso_rapido ? "Quitado de acceso rápido" : "Agregado a acceso rápido",
                          )
                        }
                        aria-pressed={c.acceso_rapido}
                        className={cn(
                          "grid min-h-[40px] min-w-[40px] -mt-1 -mr-1 shrink-0 place-items-center rounded-lg",
                          c.acceso_rapido ? "text-amber-300" : "text-slate-600 hover:text-slate-300",
                        )}
                      >
                        <Star className={cn("size-4", c.acceso_rapido && "fill-amber-300")} />
                      </button>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <ComboStockBadge stock={c.stock_disponible} activo={c.activo} />
                      {c.codigo_barras && (
                        <span className="rounded bg-black/40 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                          {c.codigo_barras}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Componentes */}
                <div className="flex flex-wrap gap-1">
                  {c.items.map((it) => {
                    const stockOk =
                      Boolean(it.producto?.activo) &&
                      Number(it.producto?.stock ?? 0) >= it.cantidad;
                    return (
                      <span
                        key={it.id}
                        className={cn(
                          "rounded-md border px-2 py-0.5 text-[11px]",
                          stockOk
                            ? "border-white/10 bg-black/25 text-slate-300"
                            : "border-red-500/30 bg-red-500/10 text-red-300",
                        )}
                      >
                        {formatCantidad(it.cantidad)}
                        {it.producto?.unidad_venta === "kg" ? " kg" : "×"}{" "}
                        {it.producto?.nombre ?? "Producto"}
                      </span>
                    );
                  })}
                </div>

                <div className={cn("grid gap-2 rounded-lg bg-black/25 px-3 py-2 text-xs", ocultarCostos ? "grid-cols-2" : "grid-cols-3")}>
                  <div>
                    <span className="block text-[10px] uppercase text-slate-500">Precio combo</span>
                    <b className="text-sm font-bold text-emerald-400">{formatARS(c.precio_venta)}</b>
                  </div>
                  <div>
                    <span className="block text-[10px] uppercase text-slate-500">Suma indiv.</span>
                    <span className="font-medium text-slate-300">{formatARS(c.precio_referencia)}</span>
                    {ahorro > 0 && (
                      <span className="ml-1 text-[10px] text-emerald-300">
                        (−{formatARS(ahorro)})
                      </span>
                    )}
                  </div>
                  {!ocultarCostos && (
                    <div className="text-right">
                      <span className="block text-[10px] uppercase text-slate-500">Costo / Margen</span>
                      <span className="font-medium text-slate-300">{formatARS(c.costo_referencia)}</span>
                      <span className={cn("ml-1 text-[11px] font-semibold", margen < 15 ? "text-amber-300" : "text-emerald-400")}>
                        ({margen.toFixed(0)}%)
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      ejecutar(
                        () => cambiarEstadoCombo(c.id, !c.activo),
                        c.activo ? "Combo desactivado" : "Combo activado",
                      )
                    }
                    className={cn(
                      "flex min-h-[42px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition",
                      c.activo
                        ? "border-amber-400/30 text-amber-300 hover:bg-amber-500/10"
                        : "border-emerald-400/30 text-emerald-300 hover:bg-emerald-500/10",
                    )}
                  >
                    <Power className="size-3.5" />
                    {c.activo ? "Desactivar" : "Activar"}
                  </button>

                  <button
                    type="button"
                    onClick={() => setModalTarget(c.id)}
                    className="flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25"
                  >
                    <Pencil className="size-3.5" /> Editar
                  </button>

                  {confirmDeleteId === c.id ? (
                    <button
                      type="button"
                      onClick={() => ejecutar(() => eliminarCombo(c.id), "Combo eliminado")}
                      className="flex min-h-[42px] items-center gap-1 rounded-lg bg-red-500 px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Confirmar
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(c.id)}
                      aria-label={`Eliminar ${c.nombre}`}
                      className="grid min-h-[42px] min-w-[42px] place-items-center rounded-lg border border-red-500/30 text-red-400 hover:bg-red-500/10"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {!lista.length && (
            <div className="py-12 text-center text-sm text-slate-500 space-y-3">
              <Gift className="mx-auto size-8 text-slate-600" />
              <p>
                {combos.length
                  ? "No hay combos que coincidan con tu búsqueda."
                  : "Todavía no creaste combos. Armá tu primer combo promocional con stock automático."}
              </p>
              {!combos.length && (
                <button
                  type="button"
                  onClick={() => setModalTarget("nuevo")}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:brightness-110"
                >
                  <Plus className="size-4" /> Crear primer combo
                </button>
              )}
            </div>
          )}
        </div>

        {/* Vista escritorio */}
        <table className="hidden w-full text-sm md:table">
          <thead className="sticky top-0 bg-[#131a2e] text-left text-[11px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-2 py-3 text-center" title="Acceso rápido en POS">★</th>
              <th className="px-3 py-3">Combo</th>
              <th className="px-3 py-3">Componentes</th>
              <th className="px-3 py-3">Código</th>
              {!ocultarCostos && <th className="px-3 py-3 text-right">Costo sum.</th>}
              <th className="px-3 py-3 text-right">Suma indiv.</th>
              <th className="px-3 py-3 text-right">Precio combo</th>
              {!ocultarCostos && <th className="px-3 py-3 text-right">Margen</th>}
              <th className="px-3 py-3">Stock disp.</th>
              <th className="px-3 py-3 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {lista.map((c) => {
              const margen =
                c.precio_venta > 0
                  ? ((c.precio_venta - c.costo_referencia) / c.precio_venta) * 100
                  : 0;
              const ahorro = Math.round((c.precio_referencia - c.precio_venta) * 100) / 100;
              return (
                <tr
                  key={c.id}
                  className={cn(
                    "border-t border-white/5 hover:bg-white/[0.03]",
                    !c.activo && "opacity-65",
                  )}
                >
                  <td className="px-2 py-2.5 text-center">
                    <button
                      type="button"
                      onClick={() =>
                        ejecutar(
                          () => toggleFavoritoCombo(c.id, !c.acceso_rapido),
                          c.acceso_rapido ? "Quitado de acceso rápido" : "Agregado a acceso rápido",
                        )
                      }
                      aria-pressed={c.acceso_rapido}
                      className={cn(
                        "rounded-md p-1 transition hover:bg-white/10",
                        c.acceso_rapido ? "text-amber-300" : "text-slate-600 hover:text-slate-300",
                      )}
                    >
                      <Star className={cn("size-4", c.acceso_rapido && "fill-amber-300")} />
                    </button>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="text-lg leading-none">{c.emoji_resuelto}</span>
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate max-w-[14rem]">{c.nombre}</p>
                        {c.descripcion && (
                          <p className="text-[11px] text-slate-400 truncate max-w-[14rem]">
                            {c.descripcion}
                          </p>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1 max-w-xs">
                      {c.items.map((it) => {
                        const stockOk =
                          Boolean(it.producto?.activo) &&
                          Number(it.producto?.stock ?? 0) >= it.cantidad;
                        return (
                          <span
                            key={it.id}
                            className={cn(
                              "rounded-md border px-1.5 py-0.5 text-[11px]",
                              stockOk
                                ? "border-white/10 bg-black/25 text-slate-300"
                                : "border-red-500/30 bg-red-500/10 text-red-300",
                            )}
                          >
                            {formatCantidad(it.cantidad)}
                            {it.producto?.unidad_venta === "kg" ? " kg" : "×"}{" "}
                            {it.producto?.nombre ?? "Producto"}
                          </span>
                        );
                      })}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-xs text-slate-400">
                    {c.codigo_barras ?? <span className="text-slate-600">—</span>}
                  </td>
                  {!ocultarCostos && (
                    <td className="px-3 py-2.5 text-right text-slate-400">
                      {formatARS(c.costo_referencia)}
                    </td>
                  )}
                  <td className="px-3 py-2.5 text-right text-slate-300">
                    <div>{formatARS(c.precio_referencia)}</div>
                    {ahorro > 0 && (
                      <div className="text-[10px] text-emerald-300">Ahorra {formatARS(ahorro)}</div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-bold text-emerald-400">
                    {formatARS(c.precio_venta)}
                  </td>
                  {!ocultarCostos && (
                    <td
                      className={cn(
                        "px-3 py-2.5 text-right font-medium",
                        margen < 15 ? "text-amber-300" : "text-emerald-400",
                      )}
                    >
                      {margen.toFixed(0)}%
                    </td>
                  )}
                  <td className="px-3 py-2.5">
                    <ComboStockBadge stock={c.stock_disponible} activo={c.activo} />
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          ejecutar(
                            () => cambiarEstadoCombo(c.id, !c.activo),
                            c.activo ? "Combo desactivado" : "Combo activado",
                          )
                        }
                        title={c.activo ? "Desactivar combo" : "Activar combo"}
                        className={cn(
                          "rounded-md p-1.5 transition",
                          c.activo
                            ? "text-amber-300 hover:bg-amber-500/15"
                            : "text-emerald-300 hover:bg-emerald-500/15",
                        )}
                      >
                        <Power className="size-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setModalTarget(c.id)}
                        title="Editar combo"
                        className="rounded-md p-1.5 text-slate-400 transition hover:bg-emerald-500/15 hover:text-emerald-300"
                      >
                        <Pencil className="size-4" />
                      </button>
                      {confirmDeleteId === c.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => ejecutar(() => eliminarCombo(c.id), "Combo eliminado")}
                            className="rounded bg-red-500 px-2 py-1 text-[11px] font-bold text-white"
                          >
                            Eliminar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded border border-white/10 px-2 py-1 text-[11px] text-slate-300"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(c.id)}
                          title="Eliminar combo"
                          className="rounded-md p-1.5 text-slate-400 transition hover:bg-red-500/15 hover:text-red-400"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!lista.length && (
              <tr>
                <td colSpan={ocultarCostos ? 8 : 10} className="py-12 text-center text-slate-500">
                  {combos.length ? (
                    "Sin resultados para tu búsqueda"
                  ) : (
                    <div className="space-y-3">
                      <Gift className="mx-auto size-8 text-slate-600" />
                      <p>Todavía no creaste combos.</p>
                      <button
                        type="button"
                        onClick={() => setModalTarget("nuevo")}
                        className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:brightness-110"
                      >
                        <Plus className="size-4" /> Crear primer combo
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {modalTarget && (
        <ComboFormModal
          combo={comboEditando}
          productos={productos}
          ocultarCostos={ocultarCostos}
          onClose={() => setModalTarget(null)}
          onSaved={() => router.refresh()}
        />
      )}
    </>
  );
}
