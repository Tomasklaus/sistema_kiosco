"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Banknote,
  BookUser,
  Camera,
  CloudUpload,
  CreditCard,
  Gift,
  Handshake,
  Loader2,
  Lock,
  Minus,
  Plus,
  Pencil,
  Printer,
  Radio,
  ReceiptText,
  RefreshCw,
  Scale,
  Search,
  Trash2,
  Receipt,
  Grid,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { obtenerComprobanteVenta } from "@/actions/afip";
import { abrirTurno } from "@/actions/caja";
import { cantidadItem, useCartItems, useCartStore } from "@/stores/cart-store";
import { useBarcodeScanner } from "@/hooks/use-barcode-scanner";
import { useOfflineSync } from "@/components/offline/offline-sync-provider";
import { CameraScanner } from "@/components/barcode/camera-scanner";
import { ProductoFormModal } from "@/components/inventario/producto-form-modal";
import { ComboFormModal } from "@/components/inventario/combo-form-modal";
import { PesoModal } from "@/components/pos/peso-modal";
import { TicketFiscalModal } from "@/components/facturacion/ticket-fiscal-modal";
import { beepError, beepOk, buscarPorCodigo, normalizarCodigo } from "@/lib/barcode";
import { comboToProductoUI, resumenComponentesCombo } from "@/lib/combos";
import { limpiarDigitos, validarCuit } from "@/lib/afip/fiscal";
import {
  getCatalogCache,
  saveCatalogCache,
  type CachedCatalog,
  type OfflineSaleRecord,
} from "@/lib/offline/db";
import {
  enviarVentaAlServidor,
  refrescarCatalogoOnline,
  type CatalogoRemoto,
} from "@/lib/offline/sync-client";
import { esPesable } from "@/lib/producto-ui";
import { textoDetalleLinea, textoStock } from "@/lib/pesables";
import { cn, formatARS, formatCantidad, nuevoIdOperacion, parseNumeroPositivo, redondearCantidad3 } from "@/lib/utils";
import type { MetodosPagoNegocio } from "@/actions/configuracion";
import type {
  AfipConfigPublic,
  ComboConDetalle,
  CondicionIvaReceptorAfip,
  DocTipoAfip,
  MetodoPago,
  ProductoUI,
  TicketFiscalData,
} from "@/types";

const PAGOS: { id: MetodoPago; key: string; label: string; icon: typeof Banknote }[] = [
  { id: "efectivo", key: "F2", label: "Efectivo", icon: Banknote },
  { id: "mercadopago", key: "F3", label: "MercadoPago", icon: Handshake },
  { id: "tarjeta", key: "F4", label: "Tarjeta", icon: CreditCard },
  { id: "cuenta_corriente", key: "F5", label: "A cuenta", icon: BookUser },
];

const COLORES = [
  "from-red-500/25 to-red-500/5 border-red-400/30", "from-amber-500/25 to-amber-500/5 border-amber-400/30",
  "from-sky-500/25 to-sky-500/5 border-sky-400/30", "from-emerald-500/25 to-emerald-500/5 border-emerald-400/30",
  "from-violet-500/25 to-violet-500/5 border-violet-400/30", "from-pink-500/25 to-pink-500/5 border-pink-400/30",
  "from-green-500/25 to-green-500/5 border-green-400/30",
];

// Facturación electrónica AFIP/ARCA deshabilitada temporalmente (Próximamente)
const AFIP_ACTIVO = false;

export function PosScreen({
  productos,
  combos = [],
  categorias = [],
  turnoAbierto,
  clientes,
  puedeEditar = false,
  metodosActivos = { efectivo: true, mercadopago: true, tarjeta: true, cuenta_corriente: true },
  afipConfig = null,
  nombreNegocio = "Mi Kiosco",
  tenantId = "",
  usuarioId = "",
  catalogoOnlineOk = true,
}: {
  productos: ProductoUI[];
  combos?: ComboConDetalle[];
  categorias?: { id: string; nombre: string }[];
  turnoAbierto: boolean;
  clientes: { id: string; nombre: string }[];
  /** Dueño/admin: pueden editar el producto directo desde el POS. */
  puedeEditar?: boolean;
  /** Métodos de cobro habilitados para este kiosco desde Configuración. */
  metodosActivos?: MetodosPagoNegocio;
  /** Configuración pública de Facturación Electrónica AFIP/ARCA del comercio. */
  afipConfig?: AfipConfigPublic | null;
  /** Nombre del comercio para el Ticket X cuando aún no se cargó AFIP. */
  nombreNegocio?: string;
  tenantId?: string;
  usuarioId?: string;
  catalogoOnlineOk?: boolean;
}) {
  const router = useRouter();
  const {
    tenantId: ctxTenantId,
    usuarioId: ctxUsuarioId,
    isOnline,
    isSyncing,
    pendingCount,
    pendingQtyByProduct,
    enqueueSale,
    syncNow,
  } = useOfflineSync();
  const effectiveTenantId = tenantId || ctxTenantId;
  const effectiveUsuarioId = usuarioId || ctxUsuarioId;

  const [catalogoCache, setCatalogoCache] = useState<CachedCatalog | null>(null);
  const [catalogoRemoto, setCatalogoRemoto] = useState<CatalogoRemoto | null>(null);
  const [abriendoTurno, setAbriendoTurno] = useState(false);
  const abriendoTurnoRef = useRef(false);
  // Estado propio del cobro: la transición de React puede quedar "pendiente" por
  // un refresh de la página y trabar el botón sin motivos.
  const [cobrando, setCobrando] = useState(false);
  const cobrandoRef = useRef(false);
  const { add, setCantidad, remove, clear, total } = useCartStore();
  const items = useCartItems();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [categoriaFiltro, setCategoriaFiltro] = useState<string>("todas");
  const pagosDisponibles = useMemo(() => {
    const filtrados = PAGOS.filter((p) => metodosActivos[p.id] !== false);
    return filtrados.length ? filtrados : PAGOS;
  }, [metodosActivos]);
  const [pago, setPago] = useState<MetodoPago>(() => pagosDisponibles[0]?.id ?? "efectivo");
  const [recibido, setRecibido] = useState("");
  const [clienteId, setClienteId] = useState("");
  const [fondo, setFondo] = useState("");
  const [fondoDigital, setFondoDigital] = useState("");
  const [flash, setFlash] = useState(false);
  const [camara, setCamara] = useState(false);
  const [lectura, setLectura] = useState(false);
  const [ultimo, setUltimo] = useState<string | null>(null);

  // Vista en móvil: "catalogo" (para agregar productos) o "ticket" (para cobrar)
  const [vistaMobile, setVistaMobile] = useState<"catalogo" | "ticket">("catalogo");

  // Edición rápida del producto o combo desde el POS (dueño/admin)
  const [editandoTarget, setEditandoTarget] = useState<{ id: string; esCombo: boolean } | null>(null);

  // Producto pesable que se está pesando (modal de kg/gramos)
  const [pesando, setPesando] = useState<{ producto: ProductoUI; kg: number | null } | null>(null);

  const [emitirFactura, setEmitirFactura] = useState<boolean>(false);
  // Comprobante interno (Ticket X) cuando no se emite factura electrónica
  const [abrirTicketX, setAbrirTicketX] = useState<boolean>(false);
  const [ultimoTicket, setUltimoTicket] = useState<TicketFiscalData | null>(null);
  const [receptorTipo, setReceptorTipo] = useState<DocTipoAfip>(99);
  const [receptorDocNro, setReceptorDocNro] = useState("");
  const [receptorCondIva, setReceptorCondIva] = useState<CondicionIvaReceptorAfip>(5);
  const [emitiendoAfip, setEmitiendoAfip] = useState(false);
  const [ticketModal, setTicketModal] = useState<TicketFiscalData | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);

  // Sincronizar catálogo local (IndexedDB) al cargar online y leer respaldo cuando falla la red o se recarga offline desde el Service Worker
  useEffect(() => {
    if (!effectiveTenantId) return;
    let active = true;

    if (catalogoOnlineOk && isOnline) {
      void saveCatalogCache({
        tenant_id: effectiveTenantId,
        productos,
        combos,
        categorias,
        clientes,
        turno_abierto: turnoAbierto,
        updated_at: new Date().toISOString(),
      });
      return () => {
        active = false;
      };
    }

    void (async () => {
      const cached = await getCatalogCache(effectiveTenantId);
      if (active && cached) {
        setCatalogoCache(cached);
      }
    })();

    return () => {
      active = false;
    };
  }, [effectiveTenantId, catalogoOnlineOk, isOnline, productos, combos, categorias, clientes, turnoAbierto]);

  // Al recuperar internet luego de iniciar con caché local, refrescar catálogo desde el servidor
  const prevOnlineRef = useRef(isOnline);
  useEffect(() => {
    const pasoAOnline = !prevOnlineRef.current && isOnline;
    prevOnlineRef.current = isOnline;
    if (!effectiveTenantId || !isOnline) return;
    if (!pasoAOnline && catalogoOnlineOk) return;

    let active = true;
    void (async () => {
      const remoto = await refrescarCatalogoOnline();
      if (!active || !remoto) return;
      setCatalogoRemoto(remoto);
      await saveCatalogCache({
        tenant_id: effectiveTenantId,
        productos: remoto.productos,
        combos: remoto.combos,
        categorias: remoto.categorias,
        clientes: remoto.clientes,
        turno_abierto: remoto.turnoAbierto,
        updated_at: new Date().toISOString(),
      });
      router.refresh();
    })();

    return () => {
      active = false;
    };
  }, [isOnline, catalogoOnlineOk, effectiveTenantId, router]);

  const preferirCache = !catalogoRemoto && (!catalogoOnlineOk || !isOnline) && Boolean(catalogoCache);
  const usandoCacheLocal = preferirCache;
  const baseProductos = useMemo(
    () =>
      catalogoRemoto?.productos ??
      (preferirCache ? catalogoCache?.productos ?? productos : productos),
    [catalogoRemoto, preferirCache, productos, catalogoCache],
  );
  const baseCombos = useMemo(
    () =>
      catalogoRemoto?.combos ??
      (preferirCache ? catalogoCache?.combos ?? combos : combos),
    [catalogoRemoto, preferirCache, combos, catalogoCache],
  );
  const categoriasActivas = useMemo(
    () =>
      catalogoRemoto?.categorias ??
      (preferirCache ? catalogoCache?.categorias ?? categorias : categorias),
    [catalogoRemoto, preferirCache, categorias, catalogoCache],
  );
  const clientesActivos = useMemo(
    () =>
      catalogoRemoto?.clientes ??
      (preferirCache ? catalogoCache?.clientes ?? clientes : clientes),
    [catalogoRemoto, preferirCache, clientes, catalogoCache],
  );
  const turnoAbiertoEfectivo = catalogoRemoto
    ? catalogoRemoto.turnoAbierto
    : preferirCache
      ? (catalogoCache?.turno_abierto ?? turnoAbierto)
      : turnoAbierto;

  // Descuento optimista en UI para los ítems aún pendientes en la cola offline
  const productosActivos = useMemo(() => {
    if (Object.keys(pendingQtyByProduct).length === 0) return baseProductos;
    return baseProductos.map((p) => {
      const desc = pendingQtyByProduct[p.id] ?? 0;
      if (!desc) return p;
      return {
        ...p,
        stock: Math.round((Number(p.stock) - desc) * 1000) / 1000,
      };
    });
  }, [baseProductos, pendingQtyByProduct]);

  const mapaProductosActivos = useMemo(
    () => new Map(productosActivos.map((p) => [p.id, p])),
    [productosActivos],
  );

  // Stock disponible de cada combo calculado al vuelo sobre productosActivos
  const combosUI = useMemo(
    () =>
      baseCombos
        .filter((c) => c.activo)
        .map((c) => comboToProductoUI(c, mapaProductosActivos)),
    [baseCombos, mapaProductosActivos],
  );

  const catalogoPos = useMemo(
    () => [...combosUI, ...productosActivos],
    [combosUI, productosActivos],
  );

  const totalVenta = total();
  const cantidadItems = redondearCantidad3(items.reduce((a, b) => a + cantidadItem(b), 0));
  const recibidoNum = parseNumeroPositivo(recibido);
  const vuelto = pago === "efectivo" ? Math.max(0, recibidoNum - totalVenta) : 0;
  const falta = recibidoNum < totalVenta;
  const favoritos = useMemo(() => catalogoPos.filter((p) => p.acceso_rapido), [catalogoPos]);

  const productosIndex = useMemo(
    () =>
      catalogoPos.map((p) => {
        const compNames = p.combo_items?.map((c) => c.nombre).join(" ") ?? "";
        return {
          prod: p,
          search: `${p.nombre} ${p.codigo_barras ?? ""} ${p.categoria ?? ""} ${p.descripcion ?? ""} ${compNames}`.toLowerCase(),
        };
      }),
    [catalogoPos],
  );

  const lista = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    return productosIndex
      .filter(({ prod, search }) => {
        if (categoriaFiltro === "__combos__") {
          if (!prod.es_combo) return false;
        } else if (
          categoriaFiltro !== "todas" &&
          (prod.es_combo ||
            (prod.categoria_id !== categoriaFiltro &&
              (prod.categoria ?? "").toLowerCase() !== categoriaFiltro.toLowerCase()))
        ) {
          return false;
        }
        return q ? search.includes(q) : true;
      })
      .map(({ prod }) => prod);
  }, [deferredQuery, categoriaFiltro, productosIndex]);

  const agregar = useCallback((prod: ProductoUI, cant = 1) => {
    if (esPesable(prod)) {
      // Los pesables no se agregan "de a uno": se abre el modal de peso.
      setPesando({ producto: prod, kg: null });
      return false;
    }
    add(prod, cant);
    setFlash(true);
    setTimeout(() => setFlash(false), 150);
    return true;
  }, [add]);

  /** Confirma el peso: agrega la línea nueva o reemplaza los kg de la existente. */
  const confirmarPeso = (kg: number) => {
    if (!pesando) return;
    const existente = items.find((i) => i.producto.id === pesando.producto.id);
    if (existente) setCantidad(pesando.producto.id, kg);
    else add(pesando.producto, kg);
    setFlash(true);
    setTimeout(() => setFlash(false), 150);
    setUltimo(pesando.producto.nombre);
    setVistaMobile("ticket");
  };

  const onScan = useCallback((raw: string) => {
    const code = normalizarCodigo(raw);
    setQuery("");
    setLectura(true);
    setTimeout(() => setLectura(false), 400);
    const prod = buscarPorCodigo(catalogoPos, code);
    if (!prod) {
      beepError();
      setUltimo(null);
      toast.error(`Código ${code} no encontrado`, {
        action: { label: "Crear producto", onClick: () => router.push(`/inventario?codigo=${encodeURIComponent(code)}`) },
      });
      return;
    }
    // Si la lectura vino del lector USB/teclado físico (cámara cerrada), emitir el bip de caja
    if (!camara) {
      beepOk();
    }
    // Los pesables abren el modal de kg/gramos (el escaneo sólo identifica el producto).
    agregar(prod);
    setUltimo(prod.nombre);
    if (prod.stock <= 0) {
      toast.warning(
        prod.es_combo
          ? `${prod.nombre} figura sin stock disponible en sus componentes`
          : `${prod.nombre} figura sin stock`,
      );
    }
  }, [agregar, camara, catalogoPos, router]);

  useBarcodeScanner(onScan, { enabled: turnoAbiertoEfectivo && !camara && !ticketModal && !editandoTarget });

  const buscarEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || !query.trim()) return;
    const porCodigo = buscarPorCodigo(catalogoPos, query);
    const unico = lista.length === 1 ? lista[0] : undefined;
    const prod = porCodigo ?? unico;
    if (prod) {
      agregar(prod);
      setUltimo(prod.nombre);
      setQuery("");
      if (prod.stock <= 0) {
        toast.warning(
          prod.es_combo
            ? `${prod.nombre} figura sin stock disponible en sus componentes`
            : `${prod.nombre} figura sin stock`,
        );
      }
    }
  };

  const tipoComprobantePreview = useMemo(() => {
    if (!afipConfig) return null;
    if (afipConfig.condicion_iva === "monotributo") return "Factura C";
    if (receptorTipo === 80 && (receptorCondIva === 1 || receptorCondIva === 6)) return "Factura A";
    return "Factura B";
  }, [afipConfig, receptorTipo, receptorCondIva]);

  const cambiarTipoReceptor = (tipo: DocTipoAfip) => {
    setReceptorTipo(tipo);
    if (tipo === 99) {
      setReceptorDocNro("");
      setReceptorCondIva(5);
    } else if (tipo === 96) {
      setReceptorCondIva(5);
    } else if (tipo === 80) {
      setReceptorCondIva(afipConfig?.condicion_iva === "responsable_inscripto" ? 1 : 5);
    }
  };

  const cobrar = useCallback(async () => {
    // Candado síncrono: `pending` llega tarde si se hace doble clic o se aprieta
    // F9 dos veces, y la venta se registraría (y descontaría stock) dos veces.
    if (cobrandoRef.current) return;
    if (!items.length) return toast.error("El ticket está vacío");
    if (pago === "efectivo" && recibido && falta) return toast.error("El monto recibido no alcanza");
    if (pago === "cuenta_corriente" && !clienteId) return toast.error("Elegí un cliente para la venta a cuenta");

    const debeEmitirAfip = Boolean(AFIP_ACTIVO && afipConfig?.enabled && emitirFactura);
    const docDigits = limpiarDigitos(receptorDocNro);
    if (debeEmitirAfip) {
      if (receptorTipo === 96 && (docDigits.length < 7 || docDigits.length > 8)) {
        return toast.error("Ingresá un DNI válido de 7 u 8 dígitos para la factura");
      }
      if (receptorTipo === 80 && !validarCuit(docDigits)) {
        return toast.error("Ingresá un CUIT válido de 11 dígitos para la factura");
      }
    }

    const receptorSnapshot = {
      docTipo: receptorTipo,
      docNro: receptorTipo === 99 ? "0" : docDigits,
      condIva: receptorTipo === 99 ? (5 as CondicionIvaReceptorAfip) : receptorCondIva,
    };

    cobrandoRef.current = true;
    setCobrando(true);
    try {
      const idempotencyKey = nuevoIdOperacion();
      const createdAt = new Date().toISOString();

      // Sólo la cantidad comprada de cada producto o combo: nunca precios ni totales al servidor.
      const payload = items.map((i) => {
        const cant = cantidadItem(i);
        return i.producto.es_combo
          ? { combo_id: i.producto.id, cantidad: cant }
          : { producto_id: i.producto.id, cantidad: cant };
      });
      const itemsSnapshot = items.map((i) => {
        const cant = cantidadItem(i);
        const esCombo = Boolean(i.producto.es_combo);
        return {
          producto_id: i.producto.id,
          ...(esCombo
            ? {
                combo_id: i.producto.id,
                es_combo: true,
                combo_items: (i.producto.combo_items ?? []).map((ci) => ({
                  producto_id: ci.producto_id,
                  nombre: ci.nombre,
                  cantidad: ci.cantidad,
                  unidad_venta: ci.unidad_venta,
                })),
              }
            : {}),
          nombre_producto: i.producto.nombre,
          cantidad: cant,
          precio_unitario: i.producto.precio_venta,
          subtotal: Math.round(i.producto.precio_venta * cant * 100) / 100,
        };
      });
      const recibidoVal = pago === "efectivo" && recibido ? parseNumeroPositivo(recibido) : null;
      const vueltoVal =
        pago === "efectivo" && recibidoVal !== null ? Math.max(0, recibidoVal - totalVenta) : null;

      const construirTicketLocal = (ventaId: string): TicketFiscalData => ({
        venta_id: ventaId,
        created_at: createdAt,
        total: totalVenta,
        metodo_pago: pago,
        monto_recibido: recibidoVal,
        vuelto: vueltoVal,
        estado_venta: "completada",
        items: itemsSnapshot.map((it) => ({
          nombre_producto: it.nombre_producto,
          cantidad: it.cantidad,
          precio_unitario: it.precio_unitario,
          subtotal: it.subtotal,
          ...(it.es_combo && it.combo_items?.length
            ? {
                componentes: it.combo_items.map((ci) => ({
                  nombre: ci.nombre,
                  cantidad_por_combo: ci.cantidad,
                  cantidad_total: Math.round(ci.cantidad * it.cantidad * 1000) / 1000,
                  unidad_venta: ci.unidad_venta,
                })),
              }
            : {}),
        })),
        emisor: {
          nombre_negocio: nombreNegocio,
          razon_social: afipConfig?.razon_social ?? null,
          cuit: afipConfig?.cuit ?? null,
          condicion_iva: afipConfig?.condicion_iva ?? null,
          domicilio_comercial: afipConfig?.domicilio_comercial ?? null,
          ingresos_brutos: afipConfig?.ingresos_brutos ?? null,
          inicio_actividades: afipConfig?.inicio_actividades ?? null,
          environment: afipConfig?.environment ?? null,
        },
        fiscal: {
          afip_status: "none",
          tipo_comprobante: null,
          punto_venta: null,
          numero_comprobante: null,
          cae: null,
          cae_vencimiento: null,
          qr_data: null,
          afip_error: null,
          receptor_doc_tipo: 99,
          receptor_doc_nro: null,
          receptor_condicion_iva: 5,
          afip_emitted_at: null,
        },
      });

      const limpiarFormularioVenta = () => {
        clear();
        setRecibido("");
        setClienteId("");
        setReceptorTipo(99);
        setReceptorDocNro("");
        setReceptorCondIva(5);
        setVistaMobile("catalogo");
      };

      const finalizarVentaOffline = async () => {
        const offlineRecord: OfflineSaleRecord = {
          idempotency_key: idempotencyKey,
          tenant_id: effectiveTenantId,
          usuario_id: effectiveUsuarioId,
          created_at: createdAt,
          items: itemsSnapshot,
          metodo_pago: pago,
          monto_recibido: recibidoVal,
          vuelto: vueltoVal,
          cliente_id: pago === "cuenta_corriente" ? clienteId : null,
          total_estimado: totalVenta,
          status: "pending",
          attempts: 0,
          last_error: null,
          last_attempt_at: null,
        };

        await enqueueSale(offlineRecord);
        const ticketLocal = construirTicketLocal(idempotencyKey);
        setUltimoTicket(ticketLocal);
        limpiarFormularioVenta();

        if (abrirTicketX) {
          toast.warning(
            `Venta guardada localmente (${formatARS(totalVenta)}) · Pendiente de sincronización`,
          );
          setTicketModal(ticketLocal);
        } else {
          toast.warning(
            `Sin conexión: venta ${formatARS(totalVenta)} registrada localmente pendiente de sincronizar`,
            {
              action: {
                label: "Ver Ticket X",
                onClick: () => setTicketModal(ticketLocal),
              },
            },
          );
        }
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        await finalizarVentaOffline();
        return;
      }

      const res = await enviarVentaAlServidor(
        {
          idempotency_key: idempotencyKey,
          items: payload,
          metodo_pago: pago,
          monto_recibido: recibidoVal,
          cliente_id: pago === "cuenta_corriente" ? clienteId : null,
          offline_created_at: null,
          is_offline_sync: false,
        },
        { timeoutMs: 12000 },
      );

      if (res.status === "network_error") {
        await finalizarVentaOffline();
        return;
      }

      if (res.status === "rejected") {
        return toast.error(res.error ?? "No se pudo registrar la venta");
      }

      const ventaId = res.ventaId;
      const ticketLocal = construirTicketLocal(ventaId);
      setUltimoTicket(ticketLocal);
      limpiarFormularioVenta();

      if (debeEmitirAfip) {
        setEmitiendoAfip(true);
        try {
          const afipRes = await fetch("/api/afip/emitir", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              venta_id: ventaId,
              receptor_doc_tipo: receptorSnapshot.docTipo,
              receptor_doc_nro: receptorSnapshot.docNro,
              receptor_condicion_iva: receptorSnapshot.condIva,
            }),
          });
          const afipJson = await afipRes.json();
          const ticket = (await obtenerComprobanteVenta(ventaId)) ?? ticketLocal;
          setUltimoTicket(ticket);

          if (afipRes.ok && afipJson.ok) {
            toast.success(`Venta ${formatARS(totalVenta)} · CAE ${afipJson.cae}`);
          } else {
            toast.error(
              `Venta cobrada (${formatARS(totalVenta)}), pero AFIP falló: ${afipJson.error ?? "error al autorizar"}`,
            );
          }

          setTicketModal(ticket);
        } catch (afipNetErr) {
          toast.error(
            `Venta cobrada (${formatARS(totalVenta)}), pero falló la conexión con AFIP: ${afipNetErr instanceof Error ? afipNetErr.message : "error de red"}`,
          );
          const ticket = (await obtenerComprobanteVenta(ventaId)) ?? ticketLocal;
          setUltimoTicket(ticket);
          setTicketModal(ticket);
        } finally {
          setEmitiendoAfip(false);
        }
      } else if (abrirTicketX) {
        toast.success(`Venta cobrada ${formatARS(totalVenta)}`);
        const ticket = (await obtenerComprobanteVenta(ventaId)) ?? ticketLocal;
        setUltimoTicket(ticket);
        setTicketModal(ticket);
      } else {
        toast.success(`Venta cobrada ${formatARS(totalVenta)}`, {
          action: {
            label: "Ver Ticket X",
            onClick: () => {
              void obtenerComprobanteVenta(ventaId).then((t) => setTicketModal(t ?? ticketLocal));
            },
          },
        });
      }

      router.refresh();
    } catch (e) {
      // Sin esto, un error de red dejaba la venta "en curso" para siempre.
      toast.error(e instanceof Error ? e.message : "No se pudo registrar la venta");
    } finally {
      cobrandoRef.current = false;
      setCobrando(false);
    }
  }, [
    items,
    pago,
    recibido,
    falta,
    clienteId,
    totalVenta,
    clear,
    router,
    afipConfig,
    emitirFactura,
    abrirTicketX,
    nombreNegocio,
    receptorTipo,
    receptorDocNro,
    receptorCondIva,
    effectiveTenantId,
    effectiveUsuarioId,
    enqueueSale,
  ]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const map: Record<string, MetodoPago> = { F2: "efectivo", F3: "mercadopago", F4: "tarjeta", F5: "cuenta_corriente" };
      if (e.key === "F1") { e.preventDefault(); searchRef.current?.focus(); }
      const targetMetodo = map[e.key];
      if (targetMetodo && pagosDisponibles.some((p) => p.id === targetMetodo)) {
        e.preventDefault();
        setPago(targetMetodo);
      }
      // Si ya se está cobrando (o hay modal abierto), F9 no hace nada.
      if (e.key === "F9") {
        e.preventDefault();
        if (cobrandoRef.current || !turnoAbiertoEfectivo || ticketModal) return;
        void cobrar();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [cobrar, turnoAbiertoEfectivo, pagosDisponibles, ticketModal]);


  const handleAbrirTurno = async () => {
    if (abriendoTurnoRef.current || abriendoTurno) return;
    abriendoTurnoRef.current = true;
    setAbriendoTurno(true);
    try {
      const r = await abrirTurno(
        parseNumeroPositivo(fondo),
        parseNumeroPositivo(fondoDigital),
      );
      if (!r.ok) return toast.error(r.error);
      toast.success("Turno abierto");
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "No se pudo abrir el turno");
    } finally {
      abriendoTurnoRef.current = false;
      setAbriendoTurno(false);
    }
  };

  if (!turnoAbiertoEfectivo) {
    return (
      <div className="grid h-full place-items-center py-6 px-3 sm:px-4">
        <div className="panel w-full max-w-md space-y-4 p-5 sm:p-6 text-center">
          <Lock className="mx-auto size-10 text-emerald-400" />
          <h2 className="text-xl font-bold">No hay turno de caja abierto</h2>
          <p className="text-sm text-slate-400">
            Abrí el turno indicando el efectivo inicial y, opcionalmente, el saldo inicial en Mercado Pago.
          </p>
          <div className="space-y-3 text-left">
            <label className="block text-xs font-semibold text-slate-300">
              <span className="text-emerald-300">Efectivo inicial en caja ($)</span>
              <input
                value={fondo}
                onChange={(e) => setFondo(e.target.value.replace(/[^\d.,]/g, ""))}
                placeholder="Ej: 10000"
                inputMode="decimal"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-base outline-none focus:border-emerald-400"
              />
            </label>
            <label className="block text-xs font-semibold text-slate-300">
              <span className="text-sky-300">Saldo inicial digital — Mercado Pago / Transf. (opcional)</span>
              <input
                value={fondoDigital}
                onChange={(e) => setFondoDigital(e.target.value.replace(/[^\d.,]/g, ""))}
                placeholder="0 (opcional, ej: 25000)"
                inputMode="decimal"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-base outline-none focus:border-sky-400"
              />
            </label>
          </div>
          <button
            type="button"
            disabled={abriendoTurno}
            aria-busy={abriendoTurno}
            onClick={() => void handleAbrirTurno()}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 py-3 font-bold text-slate-950 transition active:scale-[0.99] disabled:opacity-50"
          >
            {abriendoTurno && <Loader2 className="size-4 animate-spin" />}
            {abriendoTurno ? "Abriendo turno..." : "Abrir turno"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0 gap-2.5 sm:gap-3">
      {/* Banner no invasivo de modo offline / catálogo local / cola pendiente */}
      {(!isOnline || usandoCacheLocal || pendingCount > 0) && (
        <div
          className={cn(
            "flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs",
            !isOnline
              ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
              : "border-sky-500/35 bg-sky-500/10 text-sky-200",
          )}
        >
          <span className="flex items-center gap-2 font-medium">
            {!isOnline ? (
              <WifiOff className="size-4 shrink-0 text-amber-400" />
            ) : (
              <CloudUpload className="size-4 shrink-0 text-sky-300" />
            )}
            <span>
              {!isOnline
                ? "Modo sin conexión activo: seguís vendiendo con el catálogo guardado localmente."
                : usandoCacheLocal
                  ? "Mostrando copia local del catálogo mientras se restablece el servidor."
                  : null}
              {pendingCount > 0 && (
                <b className={cn(!isOnline || usandoCacheLocal ? "ml-1.5" : "")}>
                  {pendingCount === 1
                    ? "1 venta pendiente de sincronizar."
                    : `${pendingCount} ventas pendientes de sincronizar.`}
                </b>
              )}
            </span>
          </span>

          {pendingCount > 0 && (
            <button
              type="button"
              disabled={!isOnline || isSyncing}
              onClick={() => void syncNow({ silent: false, retryErrors: true })}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-white/15 bg-black/30 px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-black/50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={cn("size-3.5", isSyncing && "animate-spin")} />
              {isSyncing ? "Sincronizando..." : "Sincronizar ahora"}
            </button>
          )}
        </div>
      )}

      {/* Selector móvil de vista Catálogo / Ticket */}
      <div className="flex shrink-0 md:hidden rounded-xl border border-white/10 bg-white/5 p-1 gap-1">
        <button
          type="button"
          onClick={() => setVistaMobile("catalogo")}
          className={cn(
            "flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg py-2 text-xs font-bold transition",
            vistaMobile === "catalogo" ? "bg-emerald-500 text-slate-950" : "text-slate-400 hover:text-white"
          )}
        >
          <Grid className="size-4" /> Catálogo ({catalogoPos.length})
        </button>
        <button
          type="button"
          onClick={() => setVistaMobile("ticket")}
          className={cn(
            "flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg py-2 text-xs font-bold transition",
            vistaMobile === "ticket" ? "bg-emerald-500 text-slate-950" : "text-slate-400 hover:text-white"
          )}
        >
          <Receipt className="size-4" /> Ticket ({formatCantidad(cantidadItems)}) · {formatARS(totalVenta)}
        </button>
      </div>

      {/* Grid principal responsivo */}
      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[1fr_360px] lg:grid-cols-[1fr_390px] gap-3 sm:gap-4">
        {/* SECCIÓN 1: CATÁLOGO Y BÚSQUEDA */}
        <section className={cn(
          "flex min-h-0 flex-col gap-2.5 sm:gap-3",
          vistaMobile === "ticket" && "hidden md:flex"
        )}>
          {/* Barra de búsqueda, lector y cámara */}
          <div className="panel flex shrink-0 items-center gap-2 p-2 sm:p-3">
            <Search className="ml-1 size-4.5 text-slate-500 shrink-0" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={buscarEnter}
              placeholder="Buscar producto, combo o código..."
              className="min-h-[44px] flex-1 min-w-0 bg-transparent text-base sm:text-sm outline-none placeholder:text-slate-500"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Limpiar búsqueda"
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg text-slate-400 hover:text-white"
              >
                <X className="size-4" />
              </button>
            )}

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {ultimo && (
                <span className="hidden xl:inline max-w-36 truncate text-[11px] text-slate-400">
                  Último: <b className="text-slate-200">{ultimo}</b>
                </span>
              )}

              <button
                type="button"
                onClick={() => setCamara(true)}
                title="Escanear con la cámara del dispositivo"
                aria-label="Escanear con cámara"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/10 px-3 py-2 text-xs font-semibold text-slate-300 transition hover:border-emerald-400/50 hover:text-emerald-300"
              >
                <Camera className="size-4" /> <span className="hidden sm:inline">CÁMARA</span>
              </button>

              <span className={cn(
                "hidden sm:flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold transition shrink-0",
                lectura ? "scale-105 bg-emerald-400 text-slate-950" : "bg-emerald-500/15 text-emerald-400"
              )}>
                <Radio className="size-3 animate-pulse" /> {lectura ? "LEÍDO" : "LECTOR"}
              </span>
            </div>
          </div>

          {/* Filtro rápido local por categoría y combos */}
          {(categoriasActivas.length > 0 || combosUI.length > 0) && (
            <div className="scroll-thin flex shrink-0 items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setCategoriaFiltro("todas")}
                className={cn(
                  "min-h-[38px] shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition",
                  categoriaFiltro === "todas"
                    ? "border-emerald-400 bg-emerald-500/20 text-emerald-300"
                    : "border-white/10 bg-white/5 text-slate-400 hover:text-white",
                )}
              >
                Todas
              </button>
              {combosUI.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCategoriaFiltro("__combos__")}
                  className={cn(
                    "inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition",
                    categoriaFiltro === "__combos__"
                      ? "border-violet-400 bg-violet-500/20 text-violet-200"
                      : "border-white/10 bg-white/5 text-slate-300 hover:text-white",
                  )}
                >
                  <Gift className="size-3.5 text-violet-300" /> Combos ({combosUI.length})
                </button>
              )}
              {categoriasActivas.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategoriaFiltro(c.id)}
                  className={cn(
                    "min-h-[38px] shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition",
                    categoriaFiltro === c.id
                      ? "border-emerald-400 bg-emerald-500/20 text-emerald-300"
                      : "border-white/10 bg-white/5 text-slate-400 hover:text-white",
                  )}
                >
                  {c.nombre}
                </button>
              ))}
            </div>
          )}

          {/* Favoritos / Acceso rápido */}
          {favoritos.length > 0 && !query.trim() && categoriaFiltro === "todas" && (
            <div className="panel shrink-0 p-3 sm:p-4">
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-widest text-slate-500">Favoritos / Acceso rápido</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
                {favoritos.slice(0, 8).map((p, i) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => agregar(p)}
                    className={cn(
                      "group relative flex min-h-[56px] sm:h-16 flex-col justify-between rounded-xl border bg-gradient-to-br p-2 text-left text-xs sm:text-sm font-medium transition hover:-translate-y-0.5 active:scale-95",
                      COLORES[i % COLORES.length]
                    )}
                  >
                    {puedeEditar && (
                      <span role="button" tabIndex={0}
                        onClick={(e) => { e.stopPropagation(); setEditandoTarget({ id: p.id, esCombo: Boolean(p.es_combo) }); }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); e.preventDefault(); setEditandoTarget({ id: p.id, esCombo: Boolean(p.es_combo) }); }
                        }}
                        title={p.es_combo ? "Editar combo" : "Editar producto"} aria-label={`Editar ${p.nombre}`}
                        className="absolute right-1 top-1 rounded-md bg-black/50 p-1.5 text-white/75 opacity-80 md:opacity-0 transition hover:bg-emerald-500/30 hover:text-emerald-200 focus:opacity-100 group-hover:opacity-100"
                      >
                        <Pencil className="size-3" />
                      </span>
                    )}
                    <div className="flex items-center gap-1">
                      <span className="text-base sm:text-lg leading-none">{p.emoji}</span>
                      {p.es_combo && (
                        <span className="rounded bg-violet-500/30 px-1 py-0.2 text-[9px] font-bold uppercase tracking-wide text-violet-200">
                          Combo
                        </span>
                      )}
                    </div>
                    <span className="truncate">{p.nombre}</span>
                    {esPesable(p) && (
                      <span className="absolute bottom-1 right-1.5 text-[9px] font-bold uppercase tracking-wide text-emerald-200/80">
                        {formatARS(p.precio_venta)}/kg
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Grilla de productos con scroll */}
          <div className="panel scroll-thin min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5 sm:gap-3">
              {lista.map((prod) => {
                const sinStockCombo = Boolean(prod.es_combo && prod.stock <= 0);
                return (
                <button
                  key={`${prod.es_combo ? "combo" : "prod"}-${prod.id}`}
                  type="button"
                  onClick={() => agregar(prod)}
                  className={cn(
                    "group relative flex flex-col justify-between rounded-xl border p-2.5 sm:p-3 text-left transition hover:-translate-y-0.5 active:scale-[0.97]",
                    prod.es_combo
                      ? sinStockCombo
                        ? "border-red-500/30 bg-red-500/[0.04] hover:border-red-400/50"
                        : "border-violet-400/25 bg-violet-500/[0.06] hover:border-violet-400/60"
                      : "border-white/5 bg-white/[0.03] hover:border-emerald-400/40",
                  )}
                >
                  <span className="flex items-start justify-between gap-1">
                    {puedeEditar && (
                      <span role="button" tabIndex={0}
                        onClick={(e) => { e.stopPropagation(); setEditandoTarget({ id: prod.id, esCombo: Boolean(prod.es_combo) }); }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); e.preventDefault(); setEditandoTarget({ id: prod.id, esCombo: Boolean(prod.es_combo) }); }
                        }}
                        title={prod.es_combo ? "Editar combo" : "Editar producto"}
                        aria-label={`Editar ${prod.nombre}`}
                        className="rounded-md bg-black/50 p-1.5 text-slate-300 opacity-80 md:opacity-0 transition hover:bg-emerald-500/20 hover:text-emerald-300 focus:opacity-100 group-hover:opacity-100"
                      >
                        <Pencil className="size-3.5" />
                      </span>
                    )}
                    {prod.es_combo && (
                      <span className="rounded-md bg-violet-500/25 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-violet-200">
                        COMBO
                      </span>
                    )}
                    <span className={cn(
                      "ml-auto rounded-md bg-black/60 px-1.5 py-0.5 text-[9px] font-mono",
                      prod.stock <= prod.stock_minimo ? "text-red-400" : "text-slate-400"
                    )}>
                      {prod.es_combo
                        ? prod.stock <= 0
                          ? "Sin stock"
                          : `Disp: ${formatCantidad(prod.stock)}`
                        : `Stock: ${textoStock(prod.stock, prod.unidad_venta)}`}
                    </span>
                  </span>

                  <div className="grid h-14 sm:h-20 place-items-center text-4xl sm:text-5xl transition group-hover:scale-110">
                    {prod.emoji}
                  </div>

                  <div className="mt-1">
                    <p className="text-xs sm:text-sm font-medium truncate">{prod.nombre}</p>
                    {prod.es_combo && prod.combo_items && prod.combo_items.length > 0 && (
                      <p className="truncate text-[10px] text-slate-400">
                        {resumenComponentesCombo(prod.combo_items)}
                      </p>
                    )}
                    <p className="font-bold text-emerald-400 text-xs sm:text-sm">
                      {formatARS(prod.precio_venta)}
                      {esPesable(prod) && (
                        <span className="ml-0.5 text-[10px] font-semibold text-emerald-300/80">/kg</span>
                      )}
                    </p>
                  </div>
                </button>
                );
              })}
              {!lista.length && (
                <p className="col-span-full py-12 text-center text-sm text-slate-500">
                  {catalogoPos.length ? "Sin resultados para tu búsqueda." : "Todavía no hay productos. Cargalos desde Inventario."}
                </p>
              )}
            </div>
          </div>

          {/* Barra resumen fija en móvil al navegar el catálogo */}
          {items.length > 0 && (
            <div className="panel shrink-0 flex items-center justify-between gap-3 border-emerald-400/30 bg-[#111a2f] px-3.5 py-2.5 md:hidden">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-slate-400">
                  {formatCantidad(cantidadItems)} {cantidadItems === 1 ? "ítem" : "ítems"} en ticket
                </p>
                <p className="text-lg font-extrabold text-emerald-400 leading-tight">
                  {formatARS(totalVenta)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVistaMobile("ticket")}
                className="flex min-h-[44px] items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 px-4 py-2.5 text-sm font-extrabold text-slate-950 shadow-lg shadow-emerald-500/20 active:scale-[0.98]"
              >
                <Receipt className="size-4" /> Ver ticket / Cobrar
              </button>
            </div>
          )}
        </section>

        {/* SECCIÓN 2: TICKET DE VENTA Y COBRO */}
        <aside className={cn(
          "flex min-h-0 flex-col gap-2.5 sm:gap-3",
          vistaMobile === "catalogo" && "hidden md:flex"
        )}>
          {/* El ticket + medios de pago */}
          <div className="panel flex min-h-0 flex-1 flex-col p-3 sm:p-4">
            <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Receipt className="size-4 text-emerald-400" />
                <h2 className="font-semibold text-sm">El Ticket ({formatCantidad(cantidadItems)})</h2>
              </div>
              <div className="flex items-center gap-2">
                {ultimoTicket && (
                  <button
                    type="button"
                    onClick={() => setTicketModal(ultimoTicket)}
                    title="Ver o imprimir comprobante de la última venta"
                    className="flex min-h-[36px] items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-400/20 transition"
                  >
                    <Printer className="size-3" /> Último Ticket
                  </button>
                )}
                {items.length > 0 && (
                  <button
                    type="button"
                    onClick={clear}
                    className="flex min-h-[36px] items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-400 hover:text-red-400 transition"
                  >
                    <Trash2 className="size-3.5" /> Vaciar
                  </button>
                )}
              </div>
            </div>

            <div className="ticket scroll-thin min-h-[96px] md:min-h-[140px] flex-1 overflow-y-auto px-3 pb-5 pt-3">
              {!items.length && (
                <div className="py-8 text-center text-xs text-slate-400 space-y-1">
                  <p>El ticket está vacío.</p>
                  <p className="text-[11px] text-slate-500">Elegí productos del catálogo o pasalos por el lector.</p>
                </div>
              )}
              {items.map((item) => {
                const { producto, cantidad } = item;
                const kg = esPesable(producto);
                const subtotal = Math.round(producto.precio_venta * cantidad * 100) / 100;
                return (
                  <div key={producto.id} className="pop flex items-center gap-2 border-t border-dashed border-slate-300 py-2">
                    {kg ? (
                      // Pesable: se ajusta el peso (no "un clic más"): botón de balanza.
                      <button
                        type="button"
                        onClick={() => setPesando({ producto, kg: cantidad })}
                        title="Cambiar el peso"
                        aria-label={`Cambiar el peso de ${producto.nombre}`}
                        className="flex min-h-[40px] shrink-0 items-center gap-1 rounded-md bg-slate-200 px-2 py-1 text-xs font-bold text-slate-800 hover:bg-slate-300"
                      >
                        <Scale className="size-3.5" /> {formatCantidad(cantidad)} kg
                      </button>
                    ) : (
                      <div className="flex items-center rounded-md bg-slate-200 text-xs font-bold text-slate-800">
                        <button
                          type="button"
                          onClick={() => setCantidad(producto.id, cantidad - 1)}
                          className="grid min-h-[40px] min-w-[36px] md:min-h-[30px] md:min-w-[26px] place-items-center hover:bg-slate-300 rounded-l"
                          aria-label="Menos"
                        >
                          <Minus className="size-3.5" />
                        </button>
                        <span className="min-w-6 text-center text-xs">{cantidad}</span>
                        <button
                          type="button"
                          onClick={() => setCantidad(producto.id, cantidad + 1)}
                          className="grid min-h-[40px] min-w-[36px] md:min-h-[30px] md:min-w-[26px] place-items-center hover:bg-slate-300 rounded-r"
                          aria-label="Más"
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <p className="truncate text-xs font-semibold leading-tight">{producto.nombre}</p>
                        {producto.es_combo && (
                          <span className="shrink-0 rounded bg-violet-500/20 px-1 py-0.2 text-[8px] font-bold uppercase text-violet-700">
                            Combo
                          </span>
                        )}
                      </div>
                      {producto.es_combo && producto.combo_items && producto.combo_items.length > 0 && (
                        <p className="truncate text-[9.5px] text-slate-500">
                          {resumenComponentesCombo(producto.combo_items)}
                        </p>
                      )}
                      <p className="text-[10px] text-slate-500 font-mono">{textoDetalleLinea(producto, cantidad)}</p>
                    </div>
                    <span className="text-xs font-bold whitespace-nowrap">{formatARS(subtotal)}</span>
                    <button
                      type="button"
                      onClick={() => remove(producto.id)}
                      className="grid min-h-[40px] min-w-[36px] md:min-h-[28px] md:min-w-[28px] place-items-center text-slate-400 hover:text-red-500"
                      aria-label="Quitar"
                    >
                      <Trash2 className="size-4 md:size-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Total general en escritorio (en móvil se muestra fijo junto al botón COBRAR) */}
            <div className="mt-3 hidden md:block text-center">
              <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Total a cobrar</span>
              <p className={cn("glow-total text-3xl sm:text-4xl font-extrabold tracking-tight transition", flash && "scale-105")}>
                {formatARS(totalVenta)}
              </p>
            </div>

            {/* Selector de métodos de pago */}
            <div className="mt-2.5 shrink-0 grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {pagosDisponibles.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPago(id)}
                  className={cn(
                    "flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-xl border p-2 text-[11px] font-semibold transition active:scale-95",
                    pago === id ? "border-emerald-400 bg-emerald-500/15 text-emerald-300" : "border-white/10 bg-white/5 text-slate-400 hover:bg-white/10"
                  )}
                >
                  <Icon className="size-3.5" />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Panel de cobro, cálculo de vuelto y botón de acción siempre accesible */}
          <div className="panel shrink-0 p-3 space-y-2">
            {pago === "cuenta_corriente" ? (
              <select
                value={clienteId}
                onChange={(e) => setClienteId(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-base sm:text-xs outline-none focus:border-emerald-400 text-white"
              >
                <option value="">Elegí el cliente fiado...</option>
                {clientesActivos.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <label className="flex-1 text-[11px] text-slate-400 font-medium">
                  Paga con:
                  <input
                    value={recibido}
                    onChange={(e) => setRecibido(e.target.value.replace(/[^\d.,]/g, ""))}
                    disabled={pago !== "efectivo"}
                    placeholder="$0"
                    inputMode="decimal"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-white/10 bg-black/40 px-3 py-1.5 text-base font-bold text-white outline-none focus:border-emerald-400 disabled:opacity-40"
                  />
                </label>
                <div className="pt-4 text-right">
                  <span className="text-[10px] text-slate-400 block">Vuelto:</span>
                  <b className={cn("text-lg", vuelto > 0 ? "text-emerald-400" : "text-slate-300")}>
                    {formatARS(vuelto)}
                  </b>
                </div>
              </div>
            )}

            {/* Facturación Electrónica AFIP / ARCA */}
            {AFIP_ACTIVO && afipConfig?.enabled ? (
              <div className="rounded-xl border border-white/10 bg-white/[0.03] p-2.5 space-y-2">
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-xs font-semibold text-white">
                    <ReceiptText className="size-4 text-emerald-400" />
                    Emitir Factura Electrónica
                  </span>
                  <span className="flex items-center gap-2">
                    {emitirFactura && tipoComprobantePreview && (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                        {tipoComprobantePreview}
                        {afipConfig.environment === "homologacion" ? " · TEST" : ""}
                      </span>
                    )}
                    <input
                      type="checkbox"
                      checked={emitirFactura}
                      onChange={(e) => setEmitirFactura(e.target.checked)}
                      className="size-4 accent-emerald-500 cursor-pointer"
                    />
                  </span>
                </label>

                {emitirFactura && (
                  <div className="space-y-2 pt-1 border-t border-white/5">
                    <div className="grid grid-cols-3 gap-1 rounded-lg bg-black/40 p-1">
                      {([
                        { id: 99, label: "Cons. Final" },
                        { id: 96, label: "DNI" },
                        { id: 80, label: "CUIT" },
                      ] as const).map((op) => (
                        <button
                          key={op.id}
                          type="button"
                          onClick={() => cambiarTipoReceptor(op.id)}
                          className={cn(
                            "rounded-md py-1 text-[10px] font-semibold transition",
                            receptorTipo === op.id
                              ? "bg-emerald-500 text-slate-950"
                              : "text-slate-400 hover:text-white",
                          )}
                        >
                          {op.label}
                        </button>
                      ))}
                    </div>

                    {receptorTipo !== 99 && (
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={receptorDocNro}
                          onChange={(e) => setReceptorDocNro(e.target.value.replace(/\D/g, ""))}
                          maxLength={receptorTipo === 80 ? 11 : 8}
                          placeholder={receptorTipo === 80 ? "CUIT (11 dígitos)" : "DNI del cliente"}
                          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs font-mono text-white outline-none focus:border-emerald-400"
                        />
                        {afipConfig.condicion_iva === "responsable_inscripto" && receptorTipo === 80 && (
                          <select
                            value={receptorCondIva}
                            onChange={(e) =>
                              setReceptorCondIva(Number(e.target.value) as CondicionIvaReceptorAfip)
                            }
                            className="rounded-lg border border-white/10 bg-black/40 px-2 py-1.5 text-[11px] text-white outline-none focus:border-emerald-400"
                          >
                            <option value={1}>Resp. Inscr. (Fact. A)</option>
                            <option value={6}>Monotrib. (Fact. A)</option>
                            <option value={4}>Exento (Fact. B)</option>
                          </select>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {!emitirFactura && (
                  <label className="flex cursor-pointer items-center justify-between gap-2 pt-1 border-t border-white/5 text-xs text-slate-300">
                    <span className="flex items-center gap-1.5">
                      <Printer className="size-3.5 text-sky-300" />
                      Abrir Ticket X (comprobante interno) al cobrar
                    </span>
                    <input
                      type="checkbox"
                      checked={abrirTicketX}
                      onChange={(e) => setAbrirTicketX(e.target.checked)}
                      className="size-4 accent-emerald-500 cursor-pointer"
                    />
                  </label>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 space-y-1.5">
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-xs font-semibold text-white">
                    <Printer className="size-3.5 text-emerald-400" />
                    Abrir Ticket X (comprobante interno) al cobrar
                  </span>
                  <input
                    type="checkbox"
                    checked={abrirTicketX}
                    onChange={(e) => setAbrirTicketX(e.target.checked)}
                    className="size-4 accent-emerald-500 cursor-pointer"
                  />
                </label>
                <div className="flex items-center justify-between border-t border-white/5 pt-1 text-[10px] text-slate-400">
                  <span className="flex items-center gap-1">
                    <ReceiptText className="size-3" /> Facturación electrónica AFIP / ARCA
                  </span>
                  {puedeEditar ? (
                    <Link
                      href="/configuracion?tab=facturacion"
                      className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-300 transition hover:bg-amber-500/20"
                    >
                      Se habilitará próximamente
                    </Link>
                  ) : (
                    <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[9px] font-bold text-amber-300">
                      Próximamente
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 md:block">
              <div className="md:hidden">
                <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Total
                </span>
                <b className={cn("glow-total text-xl font-extrabold", flash && "scale-105")}>
                  {formatARS(totalVenta)}
                </b>
              </div>
              <button
                type="button"
                onClick={() => void cobrar()}
                disabled={cobrando || emitiendoAfip}
                aria-busy={cobrando || emitiendoAfip}
                className="flex min-h-[48px] flex-1 md:w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 px-4 py-3 font-extrabold text-slate-950 transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 text-sm shadow-lg shadow-emerald-500/20"
              >
                {(cobrando || emitiendoAfip) && <Loader2 className="size-4 animate-spin" />}
                {emitiendoAfip
                  ? "Emitiendo en AFIP..."
                  : cobrando
                    ? "Procesando venta..."
                    : `COBRAR (${formatARS(totalVenta)})`}
              </button>
            </div>
          </div>
        </aside>
      </div>

      {camara && <CameraScanner continuo onDetect={onScan} onClose={() => setCamara(false)} />}

      {pesando && (
        <PesoModal
          producto={pesando.producto}
          cantidadInicial={pesando.kg}
          onConfirm={confirmarPeso}
          onClose={() => setPesando(null)}
        />
      )}

      {ticketModal && (
        <TicketFiscalModal
          ticket={ticketModal}
          onClose={() => setTicketModal(null)}
          onRetrySuccess={(updated) => {
            setTicketModal(updated);
            router.refresh();
          }}
        />
      )}

      {puedeEditar && editandoTarget && !editandoTarget.esCombo && (() => {
        const producto = productosActivos.find((p) => p.id === editandoTarget.id) ?? null;
        if (!producto) return null;
        return (
          <ProductoFormModal
            producto={producto}
            categorias={categoriasActivas}
            turnoAbierto={turnoAbiertoEfectivo}
            onClose={() => setEditandoTarget(null)}
            onSaved={() => router.refresh()}
          />
        );
      })()}

      {puedeEditar && editandoTarget && editandoTarget.esCombo && (() => {
        const combo = baseCombos.find((c) => c.id === editandoTarget.id) ?? null;
        if (!combo) return null;
        return (
          <ComboFormModal
            combo={combo}
            productos={productosActivos}
            onClose={() => setEditandoTarget(null)}
            onSaved={() => router.refresh()}
          />
        );
      })()}
    </div>
  );
}
