"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Gift,
  Loader2,
  Minus,
  Plus,
  Save,
  Search,
  Smile,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { actualizarCombo, crearCombo } from "@/actions/combos";
import { CameraScanner } from "@/components/barcode/camera-scanner";
import { EmojiPicker } from "@/components/inventario/emoji-picker";
import { useBarcodeScanner } from "@/hooks/use-barcode-scanner";
import { beepError, beepOk, buscarPorCodigo, generarCodigoInterno, normalizarCodigo } from "@/lib/barcode";
import {
  calcularStockCombo,
  calcularTotalesReferenciaCombo,
  EMOJI_COMBO_DEFAULT,
} from "@/lib/combos";
import { esPesable, redondearDinero, redondearStock } from "@/lib/producto-ui";
import { cn, formatARS, formatCantidad, parseNumeroPositivo } from "@/lib/utils";
import type { ComboConDetalle, ProductoUI } from "@/types";

type LineaComponente = {
  producto: ProductoUI;
  cantidad: string;
};

const inputCls =
  "min-h-[44px] w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-base sm:text-sm text-white outline-none focus:border-emerald-400";

export function ComboFormModal({
  combo,
  productos,
  ocultarCostos = false,
  onClose,
  onSaved,
}: {
  combo?: ComboConDetalle | null;
  productos: ProductoUI[];
  ocultarCostos?: boolean;
  onClose: () => void;
  onSaved?: (mensaje: string) => void;
}) {
  const editando = Boolean(combo?.id);
  const productosPorId = useMemo(
    () => new Map(productos.map((p) => [p.id, p])),
    [productos],
  );

  const [nombre, setNombre] = useState(combo?.nombre ?? "");
  const [descripcion, setDescripcion] = useState(combo?.descripcion ?? "");
  const [codigo, setCodigo] = useState(combo?.codigo_barras ?? "");
  const [emoji, setEmoji] = useState(combo?.emoji ?? "");
  const [precioVenta, setPrecioVenta] = useState(
    combo ? String(combo.precio_venta) : "",
  );
  const [activo, setActivo] = useState(combo?.activo ?? true);
  const [accesoRapido, setAccesoRapido] = useState(combo?.acceso_rapido ?? false);

  const [lineas, setLineas] = useState<LineaComponente[]>(() => {
    if (!combo?.items?.length) return [];
    return combo.items.map((it) => {
      const enCatalogo = productosPorId.get(it.producto_id);
      const fallbackProd: ProductoUI = {
        id: it.producto_id,
        tenant_id: combo.tenant_id,
        categoria_id: null,
        categoria: null,
        codigo_barras: null,
        nombre: it.producto?.nombre ?? "Producto eliminado o inactivo",
        precio_costo: it.producto?.precio_costo ?? 0,
        precio_venta: it.producto?.precio_venta ?? 0,
        stock: it.producto?.stock ?? 0,
        stock_minimo: 0,
        unidad_venta: it.producto?.unidad_venta ?? "unit",
        acceso_rapido: false,
        activo: it.producto?.activo ?? false,
        emoji: it.producto?.emoji ?? "📦",
      };
      return {
        producto: enCatalogo ?? fallbackProd,
        cantidad: String(it.cantidad),
      };
    });
  });

  const [busqueda, setBusqueda] = useState("");
  const deferredBusqueda = useDeferredValue(busqueda);
  const [emojis, setEmojis] = useState(false);
  const [camaraModo, setCamaraModo] = useState<"combo" | "producto" | null>(null);
  const [guardando, setGuardando] = useState(false);
  const guardandoRef = useRef(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !emojis && !camaraModo && !guardandoRef.current) {
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [emojis, camaraModo, onClose]);

  const agregarProducto = useCallback((prod: ProductoUI) => {
    setLineas((prev) => {
      const idx = prev.findIndex((l) => l.producto.id === prod.id);
      if (idx >= 0) {
        const copia = [...prev];
        const actual = parseNumeroPositivo(copia[idx].cantidad) || 0;
        const paso = esPesable(prod) ? 0.5 : 1;
        copia[idx] = {
          ...copia[idx],
          cantidad: String(redondearStock(actual + paso)),
        };
        return copia;
      }
      return [
        ...prev,
        {
          producto: prod,
          cantidad: esPesable(prod) ? "0.5" : "1",
        },
      ];
    });
    setBusqueda("");
  }, []);

  const onScanComponente = useCallback(
    (raw: string) => {
      const code = normalizarCodigo(raw);
      if (!code) return;
      const prod = buscarPorCodigo(productos, code);
      if (!prod) {
        beepError();
        toast.error(`Código ${code} no encontrado en tu catálogo de productos`);
        return;
      }
      beepOk();
      agregarProducto(prod);
      toast.success(`${prod.nombre} agregado al combo`);
    },
    [productos, agregarProducto],
  );

  useBarcodeScanner(onScanComponente, { enabled: !emojis && !camaraModo });

  const sugerencias = useMemo(() => {
    const q = deferredBusqueda.trim().toLowerCase();
    if (!q) return [];
    return productos
      .filter(
        (p) =>
          p.nombre.toLowerCase().includes(q) ||
          (p.codigo_barras ?? "").toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [deferredBusqueda, productos]);

  const itemsNumericos = useMemo(
    () =>
      lineas.map((l) => ({
        producto: l.producto,
        producto_id: l.producto.id,
        cantidad: redondearStock(parseNumeroPositivo(l.cantidad)),
      })),
    [lineas],
  );

  const { costo_referencia: costoReferencia, precio_referencia: precioReferencia } = useMemo(
    () =>
      calcularTotalesReferenciaCombo(
        itemsNumericos.map((it) => ({
          cantidad: it.cantidad,
          precio_costo: it.producto.precio_costo,
          precio_venta: it.producto.precio_venta,
        })),
      ),
    [itemsNumericos],
  );

  const stockDisponible = useMemo(() => {
    const stockMap = new Map(
      lineas.map((l) => [
        l.producto.id,
        { stock: Number(l.producto.stock ?? 0), activo: l.producto.activo },
      ]),
    );
    return calcularStockCombo(
      itemsNumericos.map((it) => ({ producto_id: it.producto_id, cantidad: it.cantidad })),
      stockMap,
    );
  }, [lineas, itemsNumericos]);

  const precioFinalNum = redondearDinero(parseNumeroPositivo(precioVenta));
  const ahorro = redondearDinero(precioReferencia - precioFinalNum);
  const pctDescuento =
    precioReferencia > 0 ? Math.round((ahorro / precioReferencia) * 100) : 0;
  const margen =
    precioFinalNum > 0
      ? ((precioFinalNum - costoReferencia) / precioFinalNum) * 100
      : 0;

  const actualizarCantidad = (productoId: string, cantidad: string) => {
    setLineas((prev) =>
      prev.map((l) => (l.producto.id === productoId ? { ...l, cantidad } : l)),
    );
  };

  const ajustarCantidadPaso = (prod: ProductoUI, delta: number) => {
    setLineas((prev) =>
      prev.flatMap((l) => {
        if (l.producto.id !== prod.id) return [l];
        const actual = parseNumeroPositivo(l.cantidad);
        const siguiente = redondearStock(actual + delta);
        if (siguiente <= 0) return [];
        return [{ ...l, cantidad: String(siguiente) }];
      }),
    );
  };

  const quitarLinea = (productoId: string) => {
    setLineas((prev) => prev.filter((l) => l.producto.id !== productoId));
  };

  const autogenerarCodigo = () => {
    const nuevo = generarCodigoInterno(combo?.codigo_barras ? [combo.codigo_barras] : []);
    setCodigo(nuevo);
    toast.success(`Código interno generado: ${nuevo}`);
  };

  const guardar = async () => {
    if (guardando || guardandoRef.current) return;
    if (!nombre.trim()) return toast.error("El nombre del combo es obligatorio");
    if (!precioVenta.trim() || precioFinalNum < 0) {
      return toast.error("Ingresá un precio de venta válido para el combo");
    }
    if (!lineas.length) {
      return toast.error("Agregá al menos un producto al combo");
    }

    for (const it of itemsNumericos) {
      if (it.cantidad <= 0) {
        return toast.error(`Indicá una cantidad mayor a 0 para "${it.producto.nombre}"`);
      }
      if (!esPesable(it.producto) && it.cantidad % 1 !== 0) {
        return toast.error(
          `"${it.producto.nombre}" se vende por unidad y requiere cantidad entera`,
        );
      }
    }

    guardandoRef.current = true;
    setGuardando(true);
    try {
      const payload = {
        nombre: nombre.trim(),
        descripcion: descripcion.trim() || null,
        precio_venta: precioFinalNum,
        codigo_barras: codigo.trim() || null,
        emoji: emoji.trim() || null,
        acceso_rapido: accesoRapido,
        activo,
        items: itemsNumericos.map((it) => ({
          producto_id: it.producto_id,
          cantidad: it.cantidad,
        })),
      };

      const res = editando
        ? await actualizarCombo(combo!.id, payload)
        : await crearCombo(payload);

      if (!res.ok) {
        toast.error(res.error ?? "No se pudo guardar el combo");
        return;
      }

      const msg = editando ? "Combo actualizado" : "Combo creado";
      toast.success(msg);
      onSaved?.(msg);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error al guardar el combo");
    } finally {
      guardandoRef.current = false;
      setGuardando(false);
    }
  };

  const emojiMostrado = emoji || EMOJI_COMBO_DEFAULT;

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-sm"
        role="dialog"
        aria-label={editando ? "Editar combo" : "Nuevo combo"}
      >
        <div className="panel pop flex h-[96dvh] sm:h-auto sm:max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl rounded-b-none sm:rounded-2xl">
          {/* Cabecera */}
          <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="grid size-8 shrink-0 place-items-center rounded-xl bg-emerald-500/15 text-emerald-400">
                <Gift className="size-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-white truncate">
                  {editando ? "Editar combo" : "Nuevo combo"}
                </h2>
                <p className="text-[11px] text-slate-400 truncate">
                  Armá promociones con descuento automático del stock real de cada producto
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="size-5" />
            </button>
          </div>

          {/* Cuerpo */}
          <div className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            {/* Identificación */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-6">
              <div className="relative sm:col-span-6 flex items-center">
                <input
                  placeholder="Código de barras del combo (opcional)"
                  value={codigo}
                  inputMode="numeric"
                  onChange={(e) => setCodigo(e.target.value)}
                  className={cn(inputCls, "pr-24 font-mono")}
                />
                <div className="absolute right-1 flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => setCamaraModo("combo")}
                    title="Escanear código para el combo"
                    aria-label="Escanear código del combo"
                    className="grid min-h-[40px] min-w-[40px] place-items-center rounded-md text-slate-400 hover:bg-white/10 hover:text-emerald-300"
                  >
                    <Camera className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={autogenerarCodigo}
                    title="Generar código interno (EAN-13)"
                    aria-label="Generar código interno"
                    className="grid min-h-[40px] min-w-[40px] place-items-center rounded-md text-slate-400 hover:bg-white/10 hover:text-amber-300"
                  >
                    <Sparkles className="size-4" />
                  </button>
                </div>
              </div>

              <div className="sm:col-span-5">
                <input
                  placeholder="Nombre del combo (ej: Promo Pancho + Gaseosa)"
                  value={nombre}
                  maxLength={120}
                  onChange={(e) => setNombre(e.target.value)}
                  className={inputCls}
                />
              </div>

              <button
                type="button"
                onClick={() => setEmojis(true)}
                title="Elegir emoji del combo"
                className={cn(inputCls, "flex items-center justify-center gap-1.5 sm:col-span-1")}
              >
                <span className="text-lg leading-none">{emojiMostrado}</span>
                <Smile className="size-4 text-slate-400" />
              </button>

              <div className="sm:col-span-6">
                <input
                  placeholder="Descripción corta (opcional, ej: 1 salchicha + 1 pan + 1 Coca 500ml)"
                  value={descripcion}
                  maxLength={300}
                  onChange={(e) => setDescripcion(e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>

            {/* Buscador de productos componentes */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Productos incluidos en el combo
                </label>
                <span className="text-[11px] text-slate-400">
                  Stock calculado al vuelo:{" "}
                  <b className={stockDisponible > 0 ? "text-emerald-300" : "text-red-400"}>
                    {stockDisponible} {stockDisponible === 1 ? "combo" : "combos"}
                  </b>
                </span>
              </div>

              <div className="relative flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
                  <input
                    value={busqueda}
                    onChange={(e) => setBusqueda(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && sugerencias.length > 0) {
                        e.preventDefault();
                        agregarProducto(sugerencias[0]);
                      }
                    }}
                    placeholder="Buscar producto por nombre o código para agregar..."
                    className={cn(inputCls, "pl-9")}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setCamaraModo("producto")}
                  title="Escanear producto componente con cámara"
                  className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10"
                >
                  <Camera className="size-4 text-emerald-400" />
                  <span className="hidden sm:inline">Agregar por cámara</span>
                </button>
              </div>

              {sugerencias.length > 0 && (
                <div className="max-h-48 overflow-y-auto rounded-xl border border-white/10 bg-[#0b1020] p-1 shadow-xl">
                  {sugerencias.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => agregarProducto(p)}
                      className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-emerald-500/15"
                    >
                      <span className="min-w-0 truncate font-medium text-white">
                        {p.emoji} {p.nombre}
                        <span className="ml-2 text-[11px] text-slate-400">
                          {formatARS(p.precio_venta)} · Stock: {formatCantidad(p.stock)}{" "}
                          {esPesable(p) ? "kg" : "u."}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 font-semibold text-emerald-300">
                        <Plus className="size-3.5" /> Agregar
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {!lineas.length ? (
                <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.02] py-6 text-center text-xs text-slate-400">
                  Buscá o escaneá productos de tu catálogo para definir qué incluye este combo.
                </div>
              ) : (
                <div className="space-y-2">
                  {lineas.map((l) => {
                    const pesable = esPesable(l.producto);
                    const cantNum = redondearStock(parseNumeroPositivo(l.cantidad));
                    const stockActual = Number(l.producto.stock ?? 0);
                    const combosPosiblesItem =
                      !l.producto.activo || cantNum <= 0 || stockActual <= 0
                        ? 0
                        : Math.floor(Math.round(stockActual * 1000) / Math.round(cantNum * 1000));
                    const subVenta = redondearDinero(cantNum * l.producto.precio_venta);
                    const paso = pesable ? 0.25 : 1;

                    return (
                      <div
                        key={l.producto.id}
                        className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-white/10 bg-black/25 p-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-base leading-none">{l.producto.emoji}</span>
                            <p className="truncate font-semibold text-white">{l.producto.nombre}</p>
                            {!l.producto.activo && (
                              <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-bold text-red-300">
                                Inactivo
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            Precio indiv.: <b className="text-slate-200">{formatARS(l.producto.precio_venta)}</b>
                            {!ocultarCostos && (
                              <> · Costo: <span className="text-slate-300">{formatARS(l.producto.precio_costo)}</span></>
                            )}
                            {" · "}
                            Stock:{" "}
                            <b className={combosPosiblesItem > 0 ? "text-emerald-300" : "text-red-400"}>
                              {formatCantidad(stockActual)} {pesable ? "kg" : "u."}
                            </b>{" "}
                            <span className="text-slate-500">
                              (alcanza para {combosPosiblesItem} combo{combosPosiblesItem === 1 ? "" : "s"})
                            </span>
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center rounded-lg border border-white/10 bg-black/40">
                            <button
                              type="button"
                              onClick={() => ajustarCantidadPaso(l.producto, -paso)}
                              aria-label="Restar cantidad"
                              className="grid min-h-[38px] min-w-[34px] place-items-center text-slate-300 hover:bg-white/10 rounded-l-lg"
                            >
                              <Minus className="size-3.5" />
                            </button>
                            <input
                              value={l.cantidad}
                              inputMode={pesable ? "decimal" : "numeric"}
                              onChange={(e) =>
                                actualizarCantidad(
                                  l.producto.id,
                                  pesable
                                    ? e.target.value.replace(/[^\d.,]/g, "")
                                    : e.target.value.replace(/\D/g, ""),
                                )
                              }
                              className="w-16 bg-transparent px-1 py-1 text-center text-xs font-bold text-emerald-300 outline-none"
                            />
                            <span className="pr-1.5 text-[10px] text-slate-500">
                              {pesable ? "kg" : "u."}
                            </span>
                            <button
                              type="button"
                              onClick={() => ajustarCantidadPaso(l.producto, paso)}
                              aria-label="Sumar cantidad"
                              className="grid min-h-[38px] min-w-[34px] place-items-center text-slate-300 hover:bg-white/10 rounded-r-lg"
                            >
                              <Plus className="size-3.5" />
                            </button>
                          </div>

                          <span className="w-20 text-right font-mono font-semibold text-slate-200">
                            {formatARS(subVenta)}
                          </span>

                          <button
                            type="button"
                            onClick={() => quitarLinea(l.producto.id)}
                            aria-label={`Quitar ${l.producto.nombre}`}
                            className="grid min-h-[38px] min-w-[34px] place-items-center rounded-lg text-slate-400 hover:bg-red-500/15 hover:text-red-400"
                          >
                            <Trash2 className="size-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Comparativa de precios, costo y precio final */}
            <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] p-3.5 space-y-3">
              <div className={cn("grid gap-2.5", ocultarCostos ? "sm:grid-cols-2" : "sm:grid-cols-3")}>
                {!ocultarCostos && (
                  <div className="rounded-lg border border-white/10 bg-black/25 px-3 py-2">
                    <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                      Costo sumado (ref.)
                    </span>
                    <b className="text-sm font-bold text-slate-200">{formatARS(costoReferencia)}</b>
                  </div>
                )}

                <div className="rounded-lg border border-white/10 bg-black/25 px-3 py-2">
                  <span className="block text-[10px] uppercase tracking-wider text-slate-400">
                    Precio indiv. sumado (ref.)
                  </span>
                  <div className="flex items-center justify-between gap-2">
                    <b className="text-sm font-bold text-sky-300">{formatARS(precioReferencia)}</b>
                    {precioReferencia > 0 && (
                      <button
                        type="button"
                        onClick={() => setPrecioVenta(String(precioReferencia))}
                        className="text-[10px] font-semibold text-sky-300 underline hover:text-sky-200"
                      >
                        Usar suma
                      </button>
                    )}
                  </div>
                </div>

                <label className="block rounded-lg border border-emerald-400/35 bg-black/35 px-3 py-2">
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                    Precio final del combo ($)
                  </span>
                  <input
                    value={precioVenta}
                    inputMode="decimal"
                    onChange={(e) => setPrecioVenta(e.target.value.replace(/[^\d.,]/g, ""))}
                    placeholder="0"
                    className="mt-0.5 w-full bg-transparent text-base font-extrabold text-white outline-none"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  {precioReferencia > 0 && precioVenta !== "" && (
                    <span
                      className={cn(
                        "font-semibold",
                        ahorro > 0 ? "text-emerald-300" : ahorro < 0 ? "text-amber-300" : "text-slate-400",
                      )}
                    >
                      {ahorro > 0
                        ? `Ahorro cliente: ${formatARS(ahorro)} (${pctDescuento}% OFF)`
                        : ahorro < 0
                          ? `Recargo vs. suma: +${formatARS(Math.abs(ahorro))}`
                          : "Mismo precio que comprando por separado"}
                    </span>
                  )}

                  {!ocultarCostos && precioFinalNum > 0 && (
                    <span className={cn("font-semibold", margen < 15 ? "text-amber-300" : "text-emerald-400")}>
                      Ganancia: {formatARS(precioFinalNum - costoReferencia)} ({margen.toFixed(0)}%)
                    </span>
                  )}
                </div>

                {lineas.length > 0 && stockDisponible === 0 && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300">
                    <AlertTriangle className="size-3.5" />
                    Actualmente sin stock disponible para armar 1 combo
                  </span>
                )}
              </div>
            </div>

            {/* Opciones de visibilidad */}
            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs font-medium text-slate-200">
                <input
                  type="checkbox"
                  checked={activo}
                  onChange={(e) => setActivo(e.target.checked)}
                  className="size-4 accent-emerald-500"
                />
                Combo activo (disponible para vender en el POS)
              </label>

              <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-xs font-medium text-slate-200">
                <input
                  type="checkbox"
                  checked={accesoRapido}
                  onChange={(e) => setAccesoRapido(e.target.checked)}
                  className="size-4 accent-emerald-500"
                />
                Acceso rápido (favoritos del POS)
              </label>
            </div>
          </div>

          {/* Pie */}
          <div className="flex shrink-0 items-center justify-end gap-2 border-t border-white/10 bg-[#11182c]/95 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-lg border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-semibold text-slate-300 hover:bg-white/10"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void guardar()}
              disabled={guardando}
              aria-busy={guardando}
              className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:brightness-110 disabled:opacity-50"
            >
              {guardando ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
              {guardando ? "Guardando..." : editando ? "Guardar combo" : "Crear combo"}
            </button>
          </div>
        </div>
      </div>

      {emojis && (
        <EmojiPicker
          titulo={nombre || "Combo"}
          subtitulo="Emoji del combo"
          sugerido={EMOJI_COMBO_DEFAULT}
          actual={emoji || null}
          onSelect={(sel) => {
            setEmoji(sel ?? "");
            setEmojis(false);
          }}
          onClose={() => setEmojis(false)}
        />
      )}

      {camaraModo && (
        <CameraScanner
          continuo={camaraModo === "producto"}
          onDetect={(code) => {
            if (camaraModo === "combo") {
              const norm = normalizarCodigo(code);
              setCodigo(norm);
              toast.success(`Código escaneado: ${norm}`);
              setCamaraModo(null);
            } else {
              onScanComponente(code);
            }
          }}
          onClose={() => setCamaraModo(null)}
        />
      )}
    </>
  );
}
