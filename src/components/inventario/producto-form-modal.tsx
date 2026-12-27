"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Banknote, Camera, Clock, Info, Link2, Loader2, Save, Smartphone, Smile, Sparkles, Trash2, Truck, X } from "lucide-react";
import { toast } from "sonner";
import { actualizarProducto, crearProducto, eliminarProducto, registrarCompraMercaderia } from "@/actions/productos";
import { crearCategoria } from "@/actions/categorias";
import { CameraScanner } from "@/components/barcode/camera-scanner";
import { EmojiPicker } from "@/components/inventario/emoji-picker";
import { generarCodigoInterno, normalizarCodigo } from "@/lib/barcode";
import {
  ESTADOS_PAGO_COMPRA,
  METODOS_EGRESO,
  MOTIVOS_STOCK,
  esMotivoCompraProveedor,
  type MetodoEgreso,
} from "@/lib/bitacora";
import {
  EMOJI_FALLBACK, EMOJI_POR_CATEGORIA, normalizarNombreCategoria, normalizarUnidadVenta, redondearDinero, redondearStock,
} from "@/lib/producto-ui";
import { cn, formatARS, formatCantidad, nuevoIdOperacion, parseNumeroPositivo } from "@/lib/utils";
import type { EstadoPagoCompra, ProductoUI, UnidadVenta } from "@/types";

type Cat = { id: string; nombre: string };

export type FormProducto = {
  codigo: string; nombre: string; costo: string; venta: string;
  stock: string; minimo: string; cat: string; emoji: string; favorito: boolean;
  /** `"unit"` = por unidad, `"kg"` = por peso (migración 0010). */
  unidad: UnidadVenta;
};

/** Formulario en blanco; si se pasa un producto, precarga sus datos para editarlo. */
export function formDesdeProducto(p: ProductoUI | null, codigoInicial = ""): FormProducto {
  return {
    codigo: p?.codigo_barras ?? codigoInicial,
    nombre: p?.nombre ?? "",
    costo: p ? String(p.precio_costo) : "",
    venta: p ? String(p.precio_venta) : "",
    stock: p ? String(p.stock) : "",
    minimo: p ? String(p.stock_minimo) : "5",
    cat: p?.categoria_id ?? "",
    emoji: p?.emoji ?? "",
    favorito: p?.acceso_rapido ?? false,
    unidad: normalizarUnidadVenta(p?.unidad_venta),
  };
}

const inputCls = "min-h-[44px] w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-base sm:text-sm outline-none focus:border-emerald-400";

/** Valor centinela del `<select>` de categoría para dar de alta una nueva. */
const NUEVA_CATEGORIA = "__nueva__";

/** Modal para crear o editar un producto con todos sus campos. */
export function ProductoFormModal({ producto, categorias, codigoInicial, ocultarCostos = false, turnoAbierto = true, onClose, onSaved }: {
  producto?: ProductoUI | null;
  categorias: Cat[];
  codigoInicial?: string;
  ocultarCostos?: boolean;
  /** Si el operador tiene un turno de caja abierto (requerido para descontar compras en efectivo o transferencia). */
  turnoAbierto?: boolean;
  onClose: () => void;
  onSaved?: (mensaje: string) => void;
}) {
  const editando = Boolean(producto?.id);
  const [form, setForm] = useState<FormProducto>(() => formDesdeProducto(producto ?? null, codigoInicial));
  const [guardando, setGuardando] = useState(false);
  const [borrando, setBorrando] = useState(false);
  const [emojis, setEmojis] = useState(false);
  const [camara, setCamara] = useState(false);
  const [borrar, setBorrar] = useState(false);
  // Categoría nueva escrita desde el propio formulario (se crea antes de guardar)
  const [catNueva, setCatNueva] = useState("");
  // Trazabilidad del cambio de stock (bitácora de caja, migración 0008 / 0016)
  const [motivo, setMotivo] = useState<string>("compra_proveedor");
  const [proveedorStock, setProveedorStock] = useState("");
  const [estadoPagoCompra, setEstadoPagoCompra] = useState<EstadoPagoCompra>("pendiente");
  const [totalCompraManual, setTotalCompraManual] = useState<string | null>(null);
  const [detalleStock, setDetalleStock] = useState("");
  const [referenciaStock, setReferenciaStock] = useState("");
  // ¿La baja de stock estuvo vinculada con un egreso de caja?
  const [conEgreso, setConEgreso] = useState(false);
  // De dónde salió la plata del egreso en bajas de stock (migración 0011).
  const [metodoPago, setMetodoPago] = useState<MetodoEgreso>("efectivo");
  // Id de este guardado: si se reintenta (red lenta, doble clic) la base no
  // vuelve a sumar el stock (migración 0015).
  const [operacionId] = useState(() => nuevoIdOperacion());
  // Candado síncrono: `guardando` (estado) llega tarde ante un doble clic.
  const guardandoRef = useRef(false);

  const set = (parcial: Partial<FormProducto>) => setForm((f) => ({ ...f, ...parcial }));

  const stockCambio = editando ? redondearStock(parseNumeroPositivo(form.stock) - Number(producto?.stock ?? 0)) : 0;
  const stockAumenta = stockCambio > 0;
  const esCompraStock = stockAumenta && esMotivoCompraProveedor(motivo);
  const afectaCaja = stockAumenta
    ? esCompraStock && estadoPagoCompra !== "pendiente"
    : conEgreso;
  const totalCompraCalculado = esCompraStock
    ? redondearDinero(stockCambio * parseNumeroPositivo(form.costo))
    : 0;
  const totalCompraFinal =
    totalCompraManual !== null ? parseNumeroPositivo(totalCompraManual) : totalCompraCalculado;
  const requiereCajaCompra =
    editando && esCompraStock && (estadoPagoCompra === "efectivo" || estadoPagoCompra === "transferencia");
  const sinCajaParaCompra = requiereCajaCompra && !turnoAbierto;
  // Producto pesable: el precio es por kg y el stock está en kg (3 decimales).
  const pesable = form.unidad === "kg";
  const sufijoStock = pesable ? "kg" : "u.";
  // Pasar de pesable a por unidad con stock decimal dejaría fracciones de
  // unidad imposibles de vender: se avisa antes de guardar.
  const stockDecimal = redondearStock(parseNumeroPositivo(form.stock)) % 1 !== 0;

  // Escape cierra el modal (salvo cuando hay un sub-modal abierto)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !emojis && !camara) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [emojis, camara, onClose]);

  const sugerido = (form.cat && EMOJI_POR_CATEGORIA[categorias.find((c) => c.id === form.cat)?.nombre ?? ""]) || EMOJI_FALLBACK;
  const emojiMostrado = form.emoji || sugerido;
  const margen = parseNumeroPositivo(form.venta) > 0
    ? ((parseNumeroPositivo(form.venta) - parseNumeroPositivo(form.costo)) / parseNumeroPositivo(form.venta)) * 100
    : 0;

  const guardar = async () => {
    // Se impide un segundo envío mientras el primero está en curso (doble clic
    // duplicaría el producto // reenviaría el ajuste de stock).
    if (guardando || guardandoRef.current) return;
    if (!form.nombre.trim()) return toast.error("El nombre es obligatorio");
    if (!form.venta || parseNumeroPositivo(form.venta) < 0) return toast.error("Ingresá un precio de venta válido");
    if (editando && stockCambio !== 0 && !motivo) {
      return toast.error("Indicá por qué cambió el stock: queda en la bitácora de caja");
    }
    if (!pesable && stockDecimal) {
      return toast.error("Un producto por unidad no puede tener stock con decimales: ajustá el stock");
    }
    if (sinCajaParaCompra) {
      return toast.error(
        `No hay una caja abierta. Abrí un turno de caja para descontar el pago en ${
          estadoPagoCompra === "efectivo" ? "efectivo" : "transferencia / Mercado Pago"
        } o elegí "Pendiente / Cuenta corriente".`,
      );
    }
    if (requiereCajaCompra && totalCompraFinal <= 0) {
      return toast.error(
        "Indicá un monto total de compra mayor a $0 para descontar de la caja (o elegí Pendiente / Cuenta corriente).",
      );
    }

    guardandoRef.current = true;
    setGuardando(true);
    const terminar = () => { guardandoRef.current = false; setGuardando(false); };

    try {
      // Si eligió "+ Nueva categoría…", la creamos primero y usamos su id
      let categoriaId: string | null = form.cat === NUEVA_CATEGORIA ? null : form.cat || null;
      if (form.cat === NUEVA_CATEGORIA) {
        const nombreCat = normalizarNombreCategoria(catNueva);
        if (!nombreCat) {
          terminar();
          return toast.error("Escribí el nombre de la categoría nueva");
        }
        const rc = await crearCategoria({ nombre: nombreCat });
        if (!rc.ok || !rc.data) {
          terminar();
          return toast.error(rc.error ?? "No se pudo crear la categoría");
        }
        categoriaId = rc.data.id;
        // Si el guardado del producto falla, el reintento usa la categoría ya creada.
        set({ cat: rc.data.id });
        toast.success(`Categoría "${rc.data.nombre}" creada`);
      }

      const datos = {
        categoria_id: categoriaId,
        nombre: form.nombre,
        precio_costo: parseNumeroPositivo(form.costo),
        precio_venta: parseNumeroPositivo(form.venta),
        // La cantidad comprada/cargada, nunca un precio ni un total.
        stock: redondearStock(parseNumeroPositivo(form.stock)),
        stock_minimo: redondearStock(parseNumeroPositivo(form.minimo)),
        codigo_barras: form.codigo,
        emoji: form.emoji || null,
        acceso_rapido: form.favorito,
        unidad_venta: form.unidad,
      };

      // Si está editando y aumentó el stock por compra a proveedor,
      // usamos `registrarCompraMercaderia` para que sume el stock y, si corresponde,
      // descuente automáticamente el egreso en la caja activa vinculado por compra_id.
      if (editando && esCompraStock) {
        const { stock: _stockNuevo, ...datosSinStock } = datos;
        void _stockNuevo;
        const rCampos = await actualizarProducto(producto!.id, datosSinStock);
        if (!rCampos.ok) {
          terminar();
          return toast.error(rCampos.error ?? "Error al actualizar datos del producto");
        }
        const rCompra = await registrarCompraMercaderia({
          items: [
            {
              producto_id: producto!.id,
              cantidad: stockCambio,
              costo_unitario: datos.precio_costo > 0 ? datos.precio_costo : undefined,
            },
          ],
          estado_pago: estadoPagoCompra,
          proveedor: proveedorStock.trim() || null,
          total: totalCompraFinal,
          motivo: motivo || "compra_proveedor",
          referencia: referenciaStock.trim() || null,
          detalle: detalleStock.trim() || null,
          operacion_id: operacionId,
        });
        terminar();
        if (!rCompra.ok) return toast.error(rCompra.error ?? "Error al registrar el ingreso de stock");
        const msgExtra =
          estadoPagoCompra === "efectivo"
            ? ` · Egreso de ${formatARS(totalCompraFinal)} en Efectivo`
            : estadoPagoCompra === "transferencia"
              ? ` · Egreso de ${formatARS(totalCompraFinal)} en Transf./MP`
              : "";
        const mensaje = `Stock actualizado (+${formatCantidad(stockCambio)} ${sufijoStock})${msgExtra}`;
        toast.success(mensaje);
        onSaved?.(mensaje);
        onClose();
        return;
      }

      const r = editando
        ? await actualizarProducto(producto!.id, datos, {
            motivo: motivo || undefined,
            detalle: detalleStock.trim() || undefined,
            referencia: stockAumenta && !esCompraStock ? undefined : referenciaStock.trim() || undefined,
            afecta_caja: afectaCaja,
            // Los pagos por transferencia / MP no descuentan el efectivo de la caja.
            metodo_pago: metodoPago,
            // Se aplica la DIFERENCIA sobre el stock real (no se pisan ventas
            // hechas mientras el formulario estaba abierto) y un reintento con el
            // mismo id no suma dos veces.
            stock_anterior: Number(producto?.stock ?? 0),
            operacion_id: operacionId,
          })
        : await crearProducto({ ...datos, codigo_barras: form.codigo });
      terminar();

      if (!r.ok) return toast.error(r.error ?? "Error al guardar");
      const mensaje = editando ? "Producto actualizado" : "Producto creado";
      toast.success(mensaje);
      onSaved?.(mensaje);
      onClose();
    } catch (e) {
      terminar();
      toast.error(e instanceof Error ? e.message : "Error al guardar");
    }
  };

  const confirmarBorrado = async () => {
    if (!producto || guardando || borrando) return;
    setBorrando(true);
    try {
      const r = await eliminarProducto(producto.id);
      if (!r.ok) return toast.error(r.error ?? "No se pudo dar de baja");
      toast.success("Producto dado de baja");
      onSaved?.("Producto dado de baja");
      onClose();
    } finally {
      setBorrando(false);
    }
  };

  const autogenerarCodigo = () => {
    const codigo = generarCodigoInterno(producto?.codigo_barras ? [producto.codigo_barras] : []);
    set({ codigo });
    toast.success(`Código interno generado: ${codigo}`);
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-sm"
        role="dialog" aria-label={editando ? "Editar producto" : "Nuevo producto"}>
        <div className="panel pop flex max-h-[95dvh] sm:max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl rounded-b-none sm:rounded-2xl">
          <div className="flex shrink-0 items-center justify-between border-b border-white/5 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold">{editando ? "Editar producto" : "Nuevo producto"}</p>
              <p className="truncate text-xs text-slate-500">{form.nombre || "Completá los datos del producto"}</p>
            </div>
            <button onClick={onClose} aria-label="Cerrar" className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"><X className="size-5" /></button>
          </div>

          <div className="scroll-thin min-h-0 flex-1 overflow-y-auto grid grid-cols-2 gap-2.5 p-4 sm:grid-cols-6">
            {/* Código + cámara + generador */}
            <div className="relative col-span-2 flex items-center sm:col-span-6">
              <input placeholder="Código de barras" value={form.codigo} inputMode="numeric"
                onChange={(e) => set({ codigo: e.target.value })} className={cn(inputCls, "pr-24 font-mono")} />
              <div className="absolute right-1 flex items-center gap-0.5">
                <button type="button" onClick={() => setCamara(true)} title="Escanear con cámara" aria-label="Escanear con cámara"
                  className="grid min-h-[40px] min-w-[40px] place-items-center rounded-md text-slate-400 hover:bg-white/10 hover:text-emerald-300"><Camera className="size-4" /></button>
                <button type="button" onClick={autogenerarCodigo} title="Generar código interno (EAN-13)" aria-label="Generar código interno"
                  className="grid min-h-[40px] min-w-[40px] place-items-center rounded-md text-slate-400 hover:bg-white/10 hover:text-amber-300"><Sparkles className="size-4" /></button>
              </div>
            </div>

            {/* Nombre + emoji */}
            <input placeholder="Nombre del producto" value={form.nombre}
              onChange={(e) => set({ nombre: e.target.value })} className={cn(inputCls, "col-span-2 sm:col-span-5")} />
            <button type="button" onClick={() => setEmojis(true)} title="Elegir emoji del producto"
              className={cn(inputCls, "col-span-2 flex items-center justify-center gap-1.5 sm:col-span-1")}>
              <span className="text-lg leading-none">{emojiMostrado}</span>
              <Smile className="size-4 text-slate-400" />
            </button>

            {!ocultarCostos && (
              <label className="col-span-1 text-[11px] font-medium text-slate-400">
                Costo ($)
                <input placeholder="0" value={form.costo} inputMode="decimal"
                  onChange={(e) => set({ costo: e.target.value.replace(/[^\d.,]/g, "") })}
                  className={cn(inputCls, "mt-1")} />
              </label>
            )}
            <label className={cn("col-span-1 text-[11px] font-medium text-slate-400", ocultarCostos && "col-span-2 sm:col-span-3")}>
              {pesable ? "Precio por Kg ($)" : "Venta ($)"}
              <input placeholder="0" value={form.venta} inputMode="decimal"
                onChange={(e) => set({ venta: e.target.value.replace(/[^\d.,]/g, "") })}
                className={cn(inputCls, "mt-1")} />
            </label>
            <label className="col-span-1 text-[11px] font-medium text-slate-400">
              {pesable ? "Stock actual (Kg)" : "Stock"}
              <input placeholder="0" value={form.stock} inputMode={pesable ? "decimal" : "numeric"}
                onChange={(e) => set({ stock: pesable ? e.target.value.replace(/[^\d.,]/g, "") : e.target.value.replace(/\D/g, "") })}
                className={cn(inputCls, "mt-1")} />
            </label>
            <label className="col-span-1 text-[11px] font-medium text-slate-400">
              {pesable ? "Mínimo (Kg)" : "Mínimo"}
              <input placeholder="5" value={form.minimo} inputMode={pesable ? "decimal" : "numeric"}
                onChange={(e) => set({ minimo: pesable ? e.target.value.replace(/[^\d.,]/g, "") : e.target.value.replace(/\D/g, "") })}
                className={cn(inputCls, "mt-1")} />
            </label>

            {/* Tipo de venta: por unidad (kiosco) o por peso (fiambres, verduras) */}
            <div className="col-span-2 sm:col-span-6">
              <p className="mb-1 text-[11px] font-medium text-slate-400">Tipo de venta</p>
              <div className="flex gap-2">
                {([
                  { id: "unit" as const, label: "Por unidad", hint: "Alfajor, gaseosa…" },
                  { id: "kg" as const, label: "Por peso", hint: "Queso, tomate… (se cobra por kg)" },
                ]).map((op) => (
                  <button key={op.id} type="button" onClick={() => set({ unidad: op.id })}
                    aria-pressed={form.unidad === op.id}
                    className={cn(
                      "min-h-[44px] flex-1 rounded-lg border px-3 py-2 text-left text-xs transition",
                      form.unidad === op.id
                        ? "border-emerald-400 bg-emerald-400/10 text-emerald-200"
                        : "border-white/10 bg-black/20 text-slate-300 hover:bg-white/5"
                    )}>
                    <span className="block font-semibold">{op.label}</span>
                    <span className="block text-[10px] text-slate-400">{op.hint}</span>
                  </button>
                ))}
              </div>
              {!pesable && stockDecimal && (
                <p className="mt-1.5 rounded-md border border-amber-400/30 bg-amber-400/10 px-2 py-1 text-[11px] text-amber-200">
                  El stock tiene decimales. Un producto por unidad necesita un stock entero:
                  si querés venderlo por peso, elegí “Por peso”.
                </p>
              )}
            </div>

            <label className="col-span-2 text-[11px] font-medium text-slate-400">
              Categoría
              <select value={form.cat} onChange={(e) => {
                if (e.target.value === NUEVA_CATEGORIA) setCatNueva("");
                set({ cat: e.target.value });
              }} className={cn(inputCls, "mt-1")}>
                <option value="">Sin categoría</option>
                {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                <option value={NUEVA_CATEGORIA}>+ Nueva categoría…</option>
              </select>
            </label>

            {/* Trazabilidad del stock: queda en la bitácora de caja del turno */}
            {editando && stockCambio !== 0 && (
              <div className="col-span-2 space-y-2.5 rounded-lg border border-sky-400/25 bg-sky-400/5 p-3 sm:col-span-6">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-200">
                  <Link2 className="size-3.5" />
                  {stockAumenta
                    ? `Ingreso de +${formatCantidad(Math.abs(stockCambio))} ${sufijoStock}`
                    : `Egreso de −${formatCantidad(Math.abs(stockCambio))} ${sufijoStock}`} de stock · queda vinculado en la bitácora
                </p>

                <div className={cn("grid gap-2", stockAumenta && !esCompraStock ? "sm:grid-cols-1" : "sm:grid-cols-2")}>
                  <label className="text-[11px] font-medium text-slate-400">
                    Motivo
                    <select value={motivo} onChange={(e) => setMotivo(e.target.value)} className={cn(inputCls, "mt-1")}>
                      <option value="">Elegí el motivo…</option>
                      {MOTIVOS_STOCK.map((m) => (
                        <option key={m.id} value={m.id}>{m.label}</option>
                      ))}
                    </select>
                  </label>
                  {(!stockAumenta || esCompraStock) && (
                    <label className="text-[11px] font-medium text-slate-400">
                      Nº de comprobante (opcional)
                      <input value={referenciaStock} onChange={(e) => setReferenciaStock(e.target.value)}
                        placeholder="Ej. factura A-0001-123" className={cn(inputCls, "mt-1")} />
                    </label>
                  )}
                </div>

                {esCompraStock ? (
                  <>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="text-[11px] font-medium text-slate-400">
                        <span className="flex items-center gap-1 text-slate-300">
                          <Truck className="size-3.5 text-emerald-400" /> Proveedor (opcional)
                        </span>
                        <input
                          value={proveedorStock}
                          onChange={(e) => setProveedorStock(e.target.value)}
                          placeholder="Ej: Preventista Coca-Cola"
                          className={cn(inputCls, "mt-1")}
                        />
                      </label>
                      <label className="text-[11px] font-medium text-slate-400">
                        Total de la compra ($)
                        <input
                          value={totalCompraManual !== null ? totalCompraManual : String(totalCompraCalculado || "")}
                          inputMode="decimal"
                          onChange={(e) => setTotalCompraManual(e.target.value.replace(/[^\d.,]/g, ""))}
                          placeholder="0"
                          className={cn(inputCls, "mt-1 font-bold text-emerald-300")}
                        />
                      </label>
                    </div>

                    <div className="space-y-1.5 rounded-lg border border-white/10 bg-black/25 p-2.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Estado / Medio de pago del pedido
                      </p>
                      <div className="grid gap-1.5 sm:grid-cols-3">
                        {ESTADOS_PAGO_COMPRA.map((op) => {
                          const activo = estadoPagoCompra === op.id;
                          const Icon =
                            op.id === "efectivo"
                              ? Banknote
                              : op.id === "transferencia"
                                ? Smartphone
                                : Clock;
                          return (
                            <button
                              key={op.id}
                              type="button"
                              aria-pressed={activo}
                              onClick={() => setEstadoPagoCompra(op.id)}
                              className={cn(
                                "min-h-[44px] rounded-lg border p-2 text-left text-[11px] font-semibold transition",
                                activo
                                  ? op.id === "efectivo"
                                    ? "border-emerald-400/60 bg-emerald-400/15 text-emerald-200"
                                    : op.id === "transferencia"
                                      ? "border-sky-400/60 bg-sky-400/15 text-sky-200"
                                      : "border-amber-400/60 bg-amber-400/15 text-amber-200"
                                  : "border-white/10 bg-white/5 text-slate-400 hover:bg-white/10",
                              )}
                            >
                              <span className="flex items-center gap-1">
                                <Icon className="size-3.5 shrink-0" />
                                {op.label}
                              </span>
                              <span className="mt-0.5 block text-[10px] font-normal opacity-80">
                                {op.detalle}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {sinCajaParaCompra && (
                        <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
                          <span>
                            <b>No hay una caja abierta.</b> Abrí un turno de caja para descontar el pago en{" "}
                            {estadoPagoCompra === "efectivo" ? "efectivo" : "transferencia / MP"}, o elegí{" "}
                            <b>Pendiente / Cuenta corriente</b>.
                          </span>
                        </div>
                      )}
                    </div>

                    <input
                      value={detalleStock}
                      onChange={(e) => setDetalleStock(e.target.value)}
                      placeholder="Observaciones adicionales (opcional)…"
                      className={cn(inputCls, "w-full")}
                    />
                  </>
                ) : stockAumenta ? (
                  <>
                    <div className="flex items-start gap-2 rounded-lg border border-sky-400/25 bg-sky-500/10 px-2.5 py-2 text-[11px] text-sky-200">
                      <Info className="mt-0.5 size-3.5 shrink-0 text-sky-300" />
                      <span>
                        Solo suma stock en góndola. No descuenta dinero de la caja ni registra deuda.
                      </span>
                    </div>
                    <input
                      value={detalleStock}
                      onChange={(e) => setDetalleStock(e.target.value)}
                      placeholder="Observaciones adicionales (opcional)…"
                      className={cn(inputCls, "w-full")}
                    />
                  </>
                ) : (
                  <>
                    <input value={detalleStock} onChange={(e) => setDetalleStock(e.target.value)}
                      placeholder="Especificación: motivo de la baja, observaciones…"
                      className={cn(inputCls, "w-full")} />
                    <label className="flex items-center gap-2 text-[11px] text-slate-300">
                      <input type="checkbox"
                        checked={conEgreso}
                        onChange={(e) => setConEgreso(e.target.checked)}
                        className="size-4 accent-emerald-500" />
                      El stock salió vinculado con un egreso de caja
                    </label>
                    {afectaCaja && (
                      <div className="space-y-1.5 rounded-lg border border-white/10 bg-black/20 p-2.5">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                          Método de pago
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {METODOS_EGRESO.map((m) => {
                            const activo = metodoPago === m.id;
                            return (
                              <button key={m.id} type="button" aria-pressed={activo}
                                onClick={() => setMetodoPago(m.id)} title={m.detalle}
                                className={cn(
                                  "rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-semibold transition",
                                  activo
                                    ? m.id === "efectivo"
                                      ? "border-emerald-400/50 bg-emerald-400/10 text-emerald-200"
                                      : "border-sky-400/50 bg-sky-400/10 text-sky-200"
                                    : "border-white/10 bg-white/5 text-slate-400 hover:bg-white/10",
                                )}>
                                {m.label}
                                <span className="mt-0.5 block text-[10px] font-normal opacity-80">{m.detalle}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {form.cat === NUEVA_CATEGORIA && (
              <label className="col-span-2 text-[11px] font-medium text-slate-400">
                Nombre de la nueva categoría
                <input autoFocus value={catNueva} onChange={(e) => setCatNueva(e.target.value)} maxLength={40}
                  placeholder="Ej. Librería"
                  className={cn(inputCls, "mt-1")} />
              </label>
            )}

            <label className="col-span-2 flex min-h-[44px] cursor-pointer items-center gap-2 self-end rounded-lg border border-white/10 bg-black/20 px-3 py-2.5 text-xs font-medium text-slate-300 sm:col-span-2">
              <input type="checkbox" checked={form.favorito} onChange={(e) => set({ favorito: e.target.checked })}
                className="size-4 accent-emerald-500" />
              Acceso rápido
            </label>

            {!ocultarCostos && (
              <div className="col-span-2 self-end text-right text-[11px] text-slate-400">
                Margen
                <p className={cn("text-sm font-semibold", margen < 20 ? "text-amber-300" : "text-emerald-400")}>
                  {margen.toFixed(0)}% · {formatARS(parseNumeroPositivo(form.venta))}{pesable ? "/kg" : ""}
                </p>
              </div>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-white/5 bg-[#11182c]/95 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            {editando && (
              borrar ? (
                <button onClick={confirmarBorrado} disabled={guardando || borrando}
                  className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-red-500 px-3 py-2 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50">
                  {borrando ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                  {borrando ? "Dando de baja..." : "Confirmar baja"}
                </button>
              ) : (
                <button onClick={() => setBorrar(true)} disabled={guardando || borrando} title="Dar de baja el producto (conserva las ventas)"
                  className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-2 text-xs font-semibold text-red-400 hover:bg-red-500/10 disabled:opacity-50">
                  <Trash2 className="size-3.5" /> Dar de baja
                </button>
              )
            )}
            <div className="ml-auto flex items-center gap-2">
              <button onClick={onClose} className="min-h-[44px] rounded-lg border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-semibold text-slate-300 hover:bg-white/10">
                Cancelar
              </button>
              <button onClick={guardar} disabled={guardando || borrando}
                className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:brightness-110 disabled:opacity-50">
                {guardando ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                {guardando ? "Guardando..." : editando ? "Guardar cambios" : "Crear producto"}
              </button>
            </div>
          </div>
        </div>
      </div>

      {emojis && (
        <EmojiPicker
          titulo={form.nombre || "Producto"}
          sugerido={sugerido}
          actual={form.emoji || null}
          onSelect={(emoji) => { set({ emoji: emoji ?? "" }); setEmojis(false); }}
          onClose={() => setEmojis(false)}
        />
      )}

      {camara && (
        <CameraScanner
          onDetect={(code) => {
            const normalizado = normalizarCodigo(code);
            set({ codigo: normalizado });
            toast.success(`Código escaneado: ${normalizado}`);
          }}
          onClose={() => setCamara(false)}
        />
      )}
    </>
  );
}
