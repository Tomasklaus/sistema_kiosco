"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Banknote,
  Camera,
  Clock,
  Info,
  Loader2,
  PackagePlus,
  Plus,
  Search,
  Smartphone,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { registrarCompraMercaderia, registrarIngresoStockSinDinero } from "@/actions/productos";
import { CameraScanner } from "@/components/barcode/camera-scanner";
import { useBarcodeScanner } from "@/hooks/use-barcode-scanner";
import { beepError, beepOk, buscarPorCodigo, normalizarCodigo } from "@/lib/barcode";
import {
  ESTADOS_PAGO_COMPRA,
  MOTIVOS_INGRESO_MODAL,
  esMotivoCompraProveedor,
  etiquetaMotivoIngresoModal,
} from "@/lib/bitacora";
import { esPesable, redondearDinero, redondearStock } from "@/lib/producto-ui";
import {
  cn,
  formatARS,
  formatCantidad,
  nuevoIdOperacion,
  parseNumero,
  parseNumeroPositivo,
} from "@/lib/utils";
import type { EstadoPagoCompra, ProductoUI } from "@/types";

type LineaCompra = {
  producto: ProductoUI;
  cantidad: string;
  costoUnitario: string;
};

const inputCls =
  "min-h-[44px] w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-base sm:text-sm text-white outline-none focus:border-emerald-400";

export function IngresoMercaderiaModal({
  productos,
  turnoAbierto,
  ocultarCostos = false,
  onClose,
  onSaved,
}: {
  productos: ProductoUI[];
  turnoAbierto: boolean;
  ocultarCostos?: boolean;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const [lineas, setLineas] = useState<LineaCompra[]>([]);
  const [busqueda, setBusqueda] = useState("");
  const deferredBusqueda = useDeferredValue(busqueda);
  const [proveedor, setProveedor] = useState("");
  const [referencia, setReferencia] = useState("");
  const [motivo, setMotivo] = useState("compra_proveedor");
  const [detalle, setDetalle] = useState("");
  const [estadoPago, setEstadoPago] = useState<EstadoPagoCompra>(
    turnoAbierto ? "efectivo" : "pendiente",
  );
  const [totalManual, setTotalManual] = useState<string | null>(null);
  const [camara, setCamara] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const guardandoRef = useRef(false);
  const [operacionId] = useState(() => nuevoIdOperacion());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !camara && !guardandoRef.current) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [camara, onClose]);

  const agregarProducto = useCallback((prod: ProductoUI) => {
    setLineas((prev) => {
      const idx = prev.findIndex((l) => l.producto.id === prod.id);
      if (idx >= 0) {
        const copia = [...prev];
        const actual = parseNumeroPositivo(copia[idx].cantidad) || 0;
        copia[idx] = {
          ...copia[idx],
          cantidad: String(redondearStock(actual + 1)),
        };
        return copia;
      }
      return [
        ...prev,
        {
          producto: prod,
          cantidad: "1",
          costoUnitario: prod.precio_costo > 0 ? String(prod.precio_costo) : "",
        },
      ];
    });
    setBusqueda("");
  }, []);

  const onScan = useCallback(
    (raw: string) => {
      const code = normalizarCodigo(raw);
      if (!code) return;
      const prod = buscarPorCodigo(productos, code);
      if (!prod) {
        beepError();
        toast.error(`Código ${code} no encontrado en el catálogo`);
        return;
      }
      beepOk();
      agregarProducto(prod);
      toast.success(`${prod.nombre} sumado al ingreso`);
    },
    [productos, agregarProducto],
  );

  useBarcodeScanner(onScan, { enabled: !camara });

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

  const totalCalculado = useMemo(() => {
    return redondearDinero(
      lineas.reduce((acc, l) => {
        const cant = parseNumeroPositivo(l.cantidad);
        const costo = parseNumeroPositivo(l.costoUnitario);
        return acc + cant * costo;
      }, 0),
    );
  }, [lineas]);

  const esCompra = esMotivoCompraProveedor(motivo);
  const mostrarCostos = esCompra && !ocultarCostos;

  const totalFinal =
    totalManual !== null ? parseNumeroPositivo(totalManual) : totalCalculado;

  const resumenCantidades = useMemo(() => {
    let unidades = 0;
    let kilos = 0;
    for (const l of lineas) {
      const cant = parseNumeroPositivo(l.cantidad);
      if (esPesable(l.producto)) kilos += cant;
      else unidades += cant;
    }
    const partes: string[] = [];
    const u = redondearStock(unidades);
    const k = redondearStock(kilos);
    if (u > 0) partes.push(`+${formatCantidad(u)} ${u === 1 ? "unidad" : "unidades"}`);
    if (k > 0) partes.push(`+${formatCantidad(k)} kg`);
    return partes.length ? partes.join(" · ") : "+0 unidades";
  }, [lineas]);

  const requiereCaja = esCompra && (estadoPago === "efectivo" || estadoPago === "transferencia");
  const sinCajaAbierta = requiereCaja && !turnoAbierto;

  const textoBotonPrincipal = useMemo(() => {
    if (guardando) return "Registrando...";
    if (esCompra) {
      return estadoPago === "efectivo"
        ? `Ingresar (${formatARS(totalFinal)} Efvo.)`
        : estadoPago === "transferencia"
          ? `Ingresar (${formatARS(totalFinal)} MP/Transf.)`
          : "Ingresar stock (Pendiente)";
    }
    switch (motivo) {
      case "reposicion":
        return "Confirmar reposición";
      case "ajuste_inventario":
        return "Confirmar ajuste";
      case "devolucion_cliente":
        return "Confirmar devolución";
      case "carga_inicial":
        return "Confirmar carga inicial";
      default:
        return "Confirmar ingreso de stock";
    }
  }, [guardando, esCompra, estadoPago, totalFinal, motivo]);

  const actualizarLinea = (id: string, parcial: Partial<Pick<LineaCompra, "cantidad" | "costoUnitario">>) => {
    setLineas((prev) =>
      prev.map((l) => (l.producto.id === id ? { ...l, ...parcial } : l)),
    );
  };

  const quitarLinea = (id: string) => {
    setLineas((prev) => prev.filter((l) => l.producto.id !== id));
  };

  const confirmar = async () => {
    if (guardando || guardandoRef.current) return;
    if (!lineas.length) {
      return toast.error("Agregá al menos un producto al ingreso de mercadería");
    }

    const itemsPayload = lineas.map((l) => ({
      producto: l.producto,
      producto_id: l.producto.id,
      cantidad: redondearStock(parseNumeroPositivo(l.cantidad)),
      costo_unitario: parseNumeroPositivo(l.costoUnitario),
    }));

    for (const it of itemsPayload) {
      if (it.cantidad <= 0) {
        return toast.error(`Indicá una cantidad mayor a 0 para "${it.producto.nombre}"`);
      }
      if (!esPesable(it.producto) && it.cantidad % 1 !== 0) {
        return toast.error(`"${it.producto.nombre}" se vende por unidad y requiere cantidad entera`);
      }
    }

    if (sinCajaAbierta) {
      return toast.error(
        `No hay una caja abierta. Abrí un turno de caja para descontar en ${
          estadoPago === "efectivo" ? "efectivo" : "transferencia / Mercado Pago"
        } o elegí "Pendiente / Cuenta corriente".`,
      );
    }

    if (requiereCaja && totalFinal <= 0) {
      return toast.error(
        "Indicá el monto total de la compra mayor a $0 para descontar de la caja (o elegí Pendiente / Cuenta corriente).",
      );
    }

    guardandoRef.current = true;
    setGuardando(true);
    try {
      if (!esCompra) {
        const res = await registrarIngresoStockSinDinero({
          items: itemsPayload.map((i) => ({
            producto_id: i.producto_id,
            cantidad: i.cantidad,
          })),
          motivo,
          detalle: detalle.trim() || null,
          operacion_id: operacionId,
        });

        if (!res.ok) {
          toast.error(res.error ?? "No se pudo registrar el ingreso de stock");
          return;
        }

        const msgExito =
          motivo === "reposicion"
            ? `Reposición confirmada (${resumenCantidades}) · sin movimiento de caja`
            : `Stock actualizado (${resumenCantidades}) · sin movimiento de caja`;

        toast.success(msgExito);
        onSaved?.();
        onClose();
        return;
      }

      const res = await registrarCompraMercaderia({
        items: itemsPayload.map((i) => ({
          producto_id: i.producto_id,
          cantidad: i.cantidad,
          costo_unitario: i.costo_unitario > 0 ? i.costo_unitario : undefined,
        })),
        estado_pago: estadoPago,
        proveedor: proveedor.trim() || null,
        total: totalFinal,
        motivo,
        referencia: referencia.trim() || null,
        detalle: detalle.trim() || null,
        operacion_id: operacionId,
      });

      if (!res.ok) {
        toast.error(res.error ?? "No se pudo registrar el ingreso de mercadería");
        return;
      }

      const msgPago =
        estadoPago === "efectivo"
          ? `y egreso de ${formatARS(totalFinal)} descontado en Efectivo`
          : estadoPago === "transferencia"
            ? `y egreso de ${formatARS(totalFinal)} descontado de Transferencia / MP`
            : "(sin descontar de caja · Pendiente / Cuenta corriente)";

      toast.success(`Mercadería ingresada correctamente ${msgPago}`);
      onSaved?.();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Error al registrar la compra");
    } finally {
      guardandoRef.current = false;
      setGuardando(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-sm"
        role="dialog"
        aria-label="Ingreso de mercadería y compra a proveedor"
      >
        <div className="panel pop flex h-[96dvh] sm:h-auto sm:max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl rounded-b-none sm:rounded-2xl">
          {/* Cabecera */}
          <div className="flex shrink-0 items-center justify-between border-b border-white/10 px-4 py-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="grid size-8 shrink-0 place-items-center rounded-xl bg-emerald-500/15 text-emerald-400">
                <PackagePlus className="size-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-white truncate">
                  Ingreso de Mercadería / Compra a Proveedor
                </h2>
                <p className="text-[11px] text-slate-400 truncate">
                  {esCompra
                    ? "Sumá stock y descontá el pago automáticamente de la caja en un solo paso"
                    : "Sumá stock en góndola sin descontar dinero de la caja ni registrar deuda"}
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              aria-label="Cerrar"
              className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="size-5" />
            </button>
          </div>

          {/* Cuerpo scrollable */}
          <div className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
            {/* Motivo del ingreso (y proveedor / comprobante solo para compras) */}
            {esCompra ? (
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="text-[11px] font-medium text-slate-400 sm:col-span-1">
                  <span className="flex items-center gap-1 text-slate-300">
                    <Truck className="size-3.5 text-emerald-400" /> Proveedor (opcional)
                  </span>
                  <input
                    value={proveedor}
                    onChange={(e) => setProveedor(e.target.value)}
                    placeholder="Ej: Preventista Coca-Cola"
                    className={cn(inputCls, "mt-1")}
                  />
                </label>

                <label className="text-[11px] font-medium text-slate-400 sm:col-span-1">
                  Motivo del ingreso
                  <select
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                    className={cn(inputCls, "mt-1")}
                  >
                    {MOTIVOS_INGRESO_MODAL.map((m) => (
                      <option key={m.id} value={m.id}>
                        {etiquetaMotivoIngresoModal(m)}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="text-[11px] font-medium text-slate-400 sm:col-span-1">
                  Nº comprobante / remito (opcional)
                  <input
                    value={referencia}
                    onChange={(e) => setReferencia(e.target.value)}
                    placeholder="Ej: Remito 0001-4821"
                    className={cn(inputCls, "mt-1")}
                  />
                </label>
              </div>
            ) : (
              <div className="space-y-2.5">
                <label className="block text-[11px] font-medium text-slate-400">
                  Motivo del ingreso
                  <select
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                    className={cn(inputCls, "mt-1")}
                  >
                    {MOTIVOS_INGRESO_MODAL.map((m) => (
                      <option key={m.id} value={m.id}>
                        {etiquetaMotivoIngresoModal(m)}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex items-start gap-2 rounded-xl border border-sky-400/25 bg-sky-500/10 px-3 py-2.5 text-xs text-sky-200">
                  <Info className="mt-0.5 size-4 shrink-0 text-sky-300" />
                  <p className="leading-snug">
                    {motivo === "reposicion"
                      ? "Solo suma stock en góndola. No descuenta dinero de la caja ni registra deuda."
                      : "Solo actualiza el stock y deja registro en el historial. No descuenta dinero de la caja ni registra deuda."}
                  </p>
                </div>
              </div>
            )}

            {/* Buscador / escáner de productos */}
            <div className="space-y-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Productos recibidos
              </label>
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
                    placeholder="Buscar producto por nombre o escanear código de barras..."
                    className={cn(inputCls, "pl-9")}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setCamara(true)}
                  title="Escanear con cámara"
                  className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10"
                >
                  <Camera className="size-4 text-emerald-400" /> <span className="hidden sm:inline">Cámara</span>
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
                      <span className="min-w-0 font-medium text-white">
                        {p.emoji} {p.nombre}
                        <span className="ml-2 text-[11px] text-slate-400">
                          (Stock: {formatCantidad(p.stock)} {esPesable(p) ? "kg" : "u."})
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-emerald-300 font-semibold">
                        <Plus className="size-3.5" /> Agregar
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* Líneas cargadas: tarjetas en móvil, tabla en escritorio */}
              {!lineas.length ? (
                <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.02] py-6 text-center text-xs text-slate-400">
                  {esCompra
                    ? "Escaneá o buscá los productos que trajo el proveedor para sumarlos al pedido."
                    : "Escaneá o buscá los productos para sumar al stock en góndola."}
                </div>
              ) : (
                <>
                  {/* Tarjetas móviles */}
                  <div className="space-y-2.5 md:hidden">
                    {lineas.map((l) => {
                      const pesable = esPesable(l.producto);
                      const cantNum = parseNumeroPositivo(l.cantidad);
                      const costoNum = parseNumeroPositivo(l.costoUnitario);
                      const sub = redondearDinero(cantNum * costoNum);
                      return (
                        <div key={l.producto.id} className="rounded-xl border border-white/10 bg-black/25 p-3 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-white truncate">
                                {l.producto.emoji} {l.producto.nombre}
                              </p>
                              <p className="text-[11px] text-slate-400">
                                Stock: {formatCantidad(l.producto.stock)} →{" "}
                                <b className="text-emerald-300">
                                  {formatCantidad(redondearStock(l.producto.stock + cantNum))}{" "}
                                  {pesable ? "kg" : "u."}
                                </b>
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => quitarLinea(l.producto.id)}
                              className="grid min-h-[44px] min-w-[44px] -mt-1.5 -mr-1.5 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-red-500/15 hover:text-red-400"
                              aria-label="Quitar producto"
                            >
                              <Trash2 className="size-4" />
                            </button>
                          </div>

                          <div className={cn("grid gap-2", mostrarCostos ? "grid-cols-2" : "grid-cols-1")}>
                            <label className="text-[11px] font-medium text-slate-400">
                              Cantidad (+) {pesable ? "(kg)" : "(u.)"}
                              <input
                                value={l.cantidad}
                                inputMode={pesable ? "decimal" : "numeric"}
                                onChange={(e) =>
                                  actualizarLinea(l.producto.id, {
                                    cantidad: pesable
                                      ? e.target.value.replace(/[^\d.,]/g, "")
                                      : e.target.value.replace(/\D/g, ""),
                                  })
                                }
                                placeholder={pesable ? "1,5" : "1"}
                                className="mt-1 min-h-[44px] w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-center text-base font-bold text-emerald-300 outline-none focus:border-emerald-400"
                              />
                            </label>
                            {mostrarCostos && (
                              <label className="text-[11px] font-medium text-slate-400">
                                Costo unit. ($)
                                <input
                                  value={l.costoUnitario}
                                  inputMode="decimal"
                                  onChange={(e) =>
                                    actualizarLinea(l.producto.id, {
                                      costoUnitario: e.target.value.replace(/[^\d.,]/g, ""),
                                    })
                                  }
                                  placeholder="0"
                                  className="mt-1 min-h-[44px] w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-right text-base text-white outline-none focus:border-emerald-400"
                                />
                              </label>
                            )}
                          </div>

                          {mostrarCostos && (
                            <div className="flex items-center justify-between border-t border-white/5 pt-1.5 text-xs">
                              <span className="text-slate-400">Subtotal línea</span>
                              <b className="font-mono text-slate-100">{formatARS(sub)}</b>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Tabla escritorio */}
                  <div className="hidden overflow-hidden rounded-xl border border-white/10 bg-black/20 md:block">
                    <table className="w-full text-xs">
                      <thead className="bg-white/5 text-left text-[10px] uppercase text-slate-400">
                        <tr>
                          <th className="px-3 py-2">Producto</th>
                          <th className="px-2 py-2 text-center w-28">Cantidad (+)</th>
                          {mostrarCostos && (
                            <th className="px-2 py-2 text-center w-32">Costo unit. ($)</th>
                          )}
                          {mostrarCostos && (
                            <th className="px-3 py-2 text-right w-28">Subtotal</th>
                          )}
                          <th className="px-2 py-2 w-8"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {lineas.map((l) => {
                          const pesable = esPesable(l.producto);
                          const cantNum = parseNumeroPositivo(l.cantidad);
                          const costoNum = parseNumeroPositivo(l.costoUnitario);
                          const sub = redondearDinero(cantNum * costoNum);
                          return (
                            <tr key={l.producto.id}>
                              <td className="px-3 py-2">
                                <p className="font-semibold text-white">
                                  {l.producto.emoji} {l.producto.nombre}
                                </p>
                                <p className="text-[10px] text-slate-400">
                                  Stock: {formatCantidad(l.producto.stock)} →{" "}
                                  <b className="text-emerald-300">
                                    {formatCantidad(redondearStock(l.producto.stock + cantNum))}{" "}
                                    {pesable ? "kg" : "u."}
                                  </b>
                                </p>
                              </td>
                              <td className="px-2 py-2">
                                <input
                                  value={l.cantidad}
                                  inputMode={pesable ? "decimal" : "numeric"}
                                  onChange={(e) =>
                                    actualizarLinea(l.producto.id, {
                                      cantidad: pesable
                                        ? e.target.value.replace(/[^\d.,]/g, "")
                                        : e.target.value.replace(/\D/g, ""),
                                    })
                                  }
                                  placeholder={pesable ? "1,5" : "1"}
                                  className="w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-center text-xs font-bold text-emerald-300 outline-none focus:border-emerald-400"
                                />
                              </td>
                              {mostrarCostos && (
                                <td className="px-2 py-2">
                                  <input
                                    value={l.costoUnitario}
                                    inputMode="decimal"
                                    onChange={(e) =>
                                      actualizarLinea(l.producto.id, {
                                        costoUnitario: e.target.value.replace(/[^\d.,]/g, ""),
                                      })
                                    }
                                    placeholder="0"
                                    className="w-full rounded-lg border border-white/10 bg-black/40 px-2 py-1 text-right text-xs text-white outline-none focus:border-emerald-400"
                                  />
                                </td>
                              )}
                              {mostrarCostos && (
                                <td className="px-3 py-2 text-right font-mono font-semibold text-slate-200">
                                  {formatARS(sub)}
                                </td>
                              )}
                              <td className="px-2 py-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => quitarLinea(l.producto.id)}
                                  className="rounded p-1 text-slate-400 hover:bg-red-500/15 hover:text-red-400"
                                  aria-label="Quitar producto"
                                >
                                  <Trash2 className="size-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            {/* Pago y total solo aplican a Compra a proveedor */}
            {esCompra ? (
              <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.02] p-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Estado / Medio de pago del pedido
                </p>
                <div className="grid gap-2 sm:grid-cols-3">
                  {ESTADOS_PAGO_COMPRA.map((op) => {
                    const activo = estadoPago === op.id;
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
                        onClick={() => setEstadoPago(op.id)}
                        className={cn(
                          "flex min-h-[44px] flex-col justify-between rounded-xl border p-2.5 text-left transition",
                          activo
                            ? op.id === "efectivo"
                              ? "border-emerald-400 bg-emerald-500/15 text-emerald-200"
                              : op.id === "transferencia"
                                ? "border-sky-400 bg-sky-500/15 text-sky-200"
                                : "border-amber-400 bg-amber-500/15 text-amber-200"
                            : "border-white/10 bg-black/20 text-slate-300 hover:bg-white/5",
                        )}
                      >
                        <span className="flex items-center gap-1.5 text-xs font-bold">
                          <Icon className="size-3.5 shrink-0" />
                          {op.label}
                        </span>
                        <span className="mt-1 block text-[10px] leading-snug opacity-80">
                          {op.detalle}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Aviso claro si se elige descontar de caja y no hay caja abierta */}
                {sinCajaAbierta && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
                    <div className="space-y-1">
                      <p className="font-bold text-white">
                        No hay una caja abierta en este momento
                      </p>
                      <p className="text-[11px] opacity-90">
                        Para descontar el pago en{" "}
                        <b>
                          {estadoPago === "efectivo"
                            ? "Efectivo"
                            : "Transferencia / Mercado Pago"}
                        </b>{" "}
                        primero tenés que abrir tu turno de caja, o bien elegir{" "}
                        <b>Pendiente / Cuenta corriente</b> para sumar el stock sin tocar la caja.
                      </p>
                      <Link
                        href="/caja"
                        className="inline-block font-semibold text-emerald-300 underline hover:text-emerald-200"
                      >
                        Ir a abrir turno de Caja →
                      </Link>
                    </div>
                  </div>
                )}

                {/* Monto total a descontar y observación */}
                <div className="grid gap-3 pt-1 sm:grid-cols-2">
                  <label className="text-[11px] font-medium text-slate-400">
                    {requiereCaja
                      ? `Total a descontar de ${estadoPago === "efectivo" ? "Caja (Efectivo)" : "Saldo Digital (MP/Transf.)"} ($)`
                      : "Total estimado del pedido ($)"}
                    <input
                      value={totalManual !== null ? totalManual : String(totalCalculado || "")}
                      inputMode="decimal"
                      onChange={(e) => {
                        const val = e.target.value.replace(/[^\d.,]/g, "");
                        setTotalManual(val);
                      }}
                      placeholder="0"
                      className={cn(
                        inputCls,
                        "mt-1 font-bold",
                        requiereCaja ? "border-emerald-400/40 text-emerald-300" : "",
                      )}
                    />
                    {totalManual !== null && parseNumero(totalManual) !== totalCalculado && (
                      <button
                        type="button"
                        onClick={() => setTotalManual(null)}
                        className="mt-1 text-[10px] text-sky-300 hover:underline"
                      >
                        Restaurar suma calculada ({formatARS(totalCalculado)})
                      </button>
                    )}
                  </label>

                  <label className="text-[11px] font-medium text-slate-400">
                    Observaciones / Detalle (opcional)
                    <input
                      value={detalle}
                      onChange={(e) => setDetalle(e.target.value)}
                      placeholder="Ej: Pack gaseosas + aguas"
                      className={cn(inputCls, "mt-1")}
                    />
                  </label>
                </div>
              </div>
            ) : (
              <label className="block text-[11px] font-medium text-slate-400">
                Observaciones / Detalle (opcional)
                <input
                  value={detalle}
                  onChange={(e) => setDetalle(e.target.value)}
                  placeholder={
                    motivo === "reposicion"
                      ? "Ej: Reposición desde depósito"
                      : "Ej: Conteo físico de inventario"
                  }
                  className={cn(inputCls, "mt-1")}
                />
              </label>
            )}
          </div>

          {/* Pie de acciones */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-t border-white/10 bg-[#11182c]/95 px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <div className="text-xs text-slate-400">
              {lineas.length} producto{lineas.length === 1 ? "" : "s"} ·{" "}
              <b className="text-white">{esCompra ? formatARS(totalFinal) : resumenCantidades}</b>
            </div>
            <div className="flex w-full sm:w-auto items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-lg border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-semibold text-slate-300 hover:bg-white/10"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void confirmar()}
                disabled={guardando || sinCajaAbierta}
                aria-busy={guardando}
                className="flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs sm:text-sm font-bold text-slate-950 hover:brightness-110 disabled:opacity-50"
              >
                {guardando ? <Loader2 className="size-4 animate-spin" /> : <PackagePlus className="size-4" />}
                {textoBotonPrincipal}
              </button>
            </div>
          </div>
        </div>
      </div>

      {camara && (
        <CameraScanner
          continuo
          onDetect={(code) => onScan(code)}
          onClose={() => setCamara(false)}
        />
      )}
    </>
  );
}
