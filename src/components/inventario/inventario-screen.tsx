"use client";

import { useCallback, useDeferredValue, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Boxes, Camera, Database, Gift, Loader2, PackagePlus, Pencil, Plus, Printer, Scale, Search, Star, Tag, TrendingUp, X } from "lucide-react";
import { toast } from "sonner";
import { actualizarProducto, aplicarAumentoCategoria, cargarDatosDemo } from "@/actions/productos";
import { crearCategoria } from "@/actions/categorias";
import { useBarcodeScanner } from "@/hooks/use-barcode-scanner";
import { CameraScanner } from "@/components/barcode/camera-scanner";
import { CategoriasModal } from "@/components/inventario/categorias-modal";
import { CombosPanel } from "@/components/inventario/combos-panel";
import { EmojiPicker } from "@/components/inventario/emoji-picker";
import { IngresoMercaderiaModal } from "@/components/inventario/ingreso-mercaderia-modal";
import { ProductoFormModal } from "@/components/inventario/producto-form-modal";
import { beepError, beepOk, buscarPorCodigo, imprimirEtiquetas, normalizarCodigo } from "@/lib/barcode";
import { EMOJI_FALLBACK, EMOJI_POR_CATEGORIA, esPesable, normalizarNombreCategoria } from "@/lib/producto-ui";
import { cn, formatARS, formatCantidad, nuevoIdOperacion, parseNumero } from "@/lib/utils";
import type { CategoriaConUso, ComboConDetalle, ProductoUI } from "@/types";

type Cat = { id: string; nombre: string; emoji?: string };

/** Emoji que vería el producto si no tuviera uno propio (según su categoría). */
function emojiSugerido(categorias: Cat[], categoriaId: string | null): string {
  const nombre = categorias.find((c) => c.id === categoriaId)?.nombre;
  return (nombre && EMOJI_POR_CATEGORIA[nombre]) || EMOJI_FALLBACK;
}

/** Lee el borrador de una celda numérica (admite "1.000" y "1,5"). */
function numeroCelda(draft: string): number {
  return Math.max(0, parseNumero(draft) ?? 0);
}

/** Celda numérica: admite decimales (costo, precios, stock). */
function EditableCell({ value, money, onSave }: { value: number; money?: boolean; onSave: (v: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const guardar = () => {
    // Sin número válido no se guarda nada (evita un 0 que borre el stock).
    if (parseNumero(draft) === null) return setEditing(false);
    onSave(numeroCelda(draft));
    setEditing(false);
  };
  if (editing) {
    return (
      <input autoFocus value={draft} inputMode="decimal"
        onChange={(e) => setDraft(e.target.value.replace(/[^\d.,]/g, ""))}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setEditing(false);
          if (e.key === "Enter") { e.preventDefault(); guardar(); }
        }}
        className="w-24 rounded-md border border-emerald-400 bg-black/40 px-2 py-1 text-right text-sm outline-none" />
    );
  }
  return (
    <button onClick={() => { setDraft(formatCantidad(value)); setEditing(true); }} title="Clic para editar"
      className="rounded-md px-2 py-1 transition hover:bg-white/10">
      {money ? formatARS(value) : formatCantidad(value)}
    </button>
  );
}

/** Celda de texto: clic para editar el nombre del producto. */
function EditableText({ value, onSave, className }: { value: string; onSave: (v: string) => void; className?: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  if (editing) {
    return (
      <input autoFocus value={draft} maxLength={120}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setEditing(false);
          if (e.key === "Enter") {
            const limpio = draft.trim();
            setEditing(false);
            if (!limpio) return toast.error("El nombre no puede quedar vacío");
            if (limpio !== value) onSave(limpio);
          }
        }}
        className={cn("w-44 rounded-md border border-emerald-400 bg-black/40 px-2 py-1 text-sm outline-none", className)} />
    );
  }
  return (
    <button onClick={() => { setDraft(value); setEditing(true); }} title="Clic para editar el nombre"
      className={cn("rounded-md px-1 -mx-1 py-0.5 text-left transition hover:bg-white/10", className)}>
      {value}
    </button>
  );
}

const NUEVA_CATEGORIA = "__nueva__";

/**
 * Celda de categoría: cambia la categoría del producto desde la tabla.
 * La última opción permite crear una categoría nueva sin salir de la fila.
 */
function CategoryCell({ value, categorias, onSave, onCrear }: {
  value: string | null; categorias: Cat[]; onSave: (id: string | null) => void;
  onCrear: (nombre: string) => Promise<string | null>;
}) {
  const [creando, setCreando] = useState(false);
  const [draft, setDraft] = useState("");

  const confirmar = async () => {
    const nombre = normalizarNombreCategoria(draft);
    setCreando(false);
    setDraft("");
    if (!nombre) return;
    const id = await onCrear(nombre);
    if (id) onSave(id);
  };

  if (creando) {
    return (
      <span className="flex items-center gap-1">
        <input autoFocus value={draft} placeholder="Nueva categoría" maxLength={40}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => setCreando(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setCreando(false);
            if (e.key === "Enter") confirmar();
          }}
          className="w-32 rounded-md border border-emerald-400 bg-black/40 px-1.5 py-1 text-xs outline-none" />
        <button onMouseDown={(e) => e.preventDefault()} onClick={confirmar} aria-label="Crear categoría"
          className="rounded-md p-1 text-slate-400 hover:text-emerald-300"><Plus className="size-3.5" /></button>
      </span>
    );
  }

  return (
    <select value={value ?? ""} title="Cambiar categoría"
      onChange={(e) => {
        if (e.target.value === NUEVA_CATEGORIA) {
          setCreando(true);
          return;
        }
        onSave(e.target.value || null);
      }}
      className="rounded-md border border-transparent bg-black/30 px-1.5 py-1 text-xs text-slate-300 outline-none transition hover:border-white/10 focus:border-emerald-400">
      <option value="">Sin categoría</option>
      {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
      <option value={NUEVA_CATEGORIA}>+ Nueva categoría…</option>
    </select>
  );
}

/** Interruptor de "acceso rápido" (favoritos del POS). */
function FavoriteToggle({ value, onToggle }: { value: boolean; onToggle: () => void }) {
  return (
    <button onClick={onToggle} title={value ? "Quitar de acceso rápido" : "Agregar a acceso rápido"}
      aria-pressed={value}
      className={cn("rounded-md p-1 transition hover:bg-white/10", value ? "text-amber-300" : "text-slate-600 hover:text-slate-300")}>
      <Star className={cn("size-4", value && "fill-amber-300")} />
    </button>
  );
}


/** Celda de código: clic para escribirlo o escanearlo y asignarlo al producto. */
function CodeCell({ id, value, onSave, onCamera }: {
  id: string; value: string | null; onSave: (v: string) => void; onCamera: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  if (editing) {
    return (
      <span className="flex items-center gap-1">
        <input autoFocus value={draft} inputMode="numeric" data-scan-field={id} placeholder="Escaneá o escribí"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => setTimeout(() => setEditing(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
            if (e.key === "Enter") { onSave(draft); setEditing(false); }
          }}
          className="w-36 rounded-md border border-emerald-400 bg-black/40 px-2 py-1 font-mono text-xs outline-none" />
        <button onMouseDown={(e) => e.preventDefault()} onClick={() => { setEditing(false); onCamera(); }}
          aria-label="Escanear con cámara" className="text-slate-400 hover:text-emerald-300"><Camera className="size-3.5" /></button>
      </span>
    );
  }
  return (
    <button onClick={() => { setDraft(value ?? ""); setEditing(true); }} title="Clic para asignar o cambiar el código"
      className={cn("rounded-md px-1.5 py-1 font-mono text-xs transition hover:bg-white/10", value ? "text-slate-400" : "text-amber-400 underline decoration-dotted")}>
      {value ?? "+ asignar"}
    </button>
  );
}

function StockBadge({ stock, min }: { stock: number; min: number }) {
  const [txt, cls] =
    stock <= 0 ? ["Agotado", "bg-red-500/20 text-red-400 ring-red-500/40 animate-pulse"]
    : stock <= min ? ["Bajo mínimo", "bg-red-500/15 text-red-400 ring-red-500/30"]
    : stock <= min * 2 ? ["Alerta", "bg-amber-500/15 text-amber-300 ring-amber-500/30"]
    : ["Normal", "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30"];
  return <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium ring-1", cls)}>{txt}</span>;
}

/** Tipo de venta del producto: "Unidad" o "Kg" (productos pesables). */
function TipoBadge({ unidad }: { unidad: ProductoUI["unidad_venta"] }) {
  return unidad === "kg" ? (
    <span title="Se vende por peso: el precio es por kg"
      className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-300 ring-1 ring-sky-500/30">
      <Scale className="size-3" /> Kg
    </span>
  ) : (
    <span className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] font-medium text-slate-400 ring-1 ring-white/10">
      Unidad
    </span>
  );
}

export function InventarioScreen({
  productos,
  combos = [],
  categorias,
  codigoInicial,
  tabInicial = "productos",
  ocultarCostos = false,
  turnoAbierto = false,
}: {
  productos: ProductoUI[];
  combos?: ComboConDetalle[];
  categorias: CategoriaConUso[];
  codigoInicial?: string;
  tabInicial?: "productos" | "combos";
  ocultarCostos?: boolean;
  turnoAbierto?: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"productos" | "combos">(codigoInicial ? "productos" : tabInicial);
  const [pending, startT] = useTransition();
  const start = (fn: () => Promise<unknown>) => startT(async () => { await fn(); });
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [soloBajo, setSoloBajo] = useState(false);
  const [soloPesables, setSoloPesables] = useState(false);
  const [cat, setCat] = useState("todas");
  const [aumento, setAumento] = useState(false);
  const [aumCat, setAumCat] = useState("");
  const [pct, setPct] = useState("10");
  // Modal de alta/edición: "nuevo" | id del producto | null (cerrado)
  const [formTarget, setFormTarget] = useState<"nuevo" | string | null>(codigoInicial ? "nuevo" : null);
  // Código con el que se abre el alta (viene del lector o de la URL)
  const [codigoAlta, setCodigoAlta] = useState(codigoInicial ?? "");

  // Modal de escáner con cámara en inventario
  const [camaraTarget, setCamaraTarget] = useState<"nuevo" | string | null>(null);

  // Selector de emoji para un producto ya existente
  const [emojiTarget, setEmojiTarget] = useState<"nuevo" | string | null>(null);

  // Gestión de categorías (alta, renombrado, emoji y baja)
  const [gestionCats, setGestionCats] = useState(false);

  // Modal de ingreso de mercadería / compra a proveedor vinculada a caja
  const [ingresoMercaderia, setIngresoMercaderia] = useState(false);

  // Si se pasa un código inicial por querystring (desde el POS al no encontrar un producto),
  // el estado inicial del modal ya abre el alta precargada con ese código.

  // Se puede filtrar por categoría por id o por nombre (como llega desde el POS)
  const lista = useMemo(() => {
    const term = deferredQ.trim().toLowerCase();
    return productos.filter((p) => {
      if (term && !`${p.nombre} ${p.codigo_barras ?? ""}`.toLowerCase().includes(term)) return false;
      if (soloBajo && p.stock > p.stock_minimo) return false;
      if (soloPesables && !esPesable(p)) return false;
      if (cat !== "todas" && p.categoria_id !== cat && (p.categoria ?? "").toLowerCase() !== cat.toLowerCase()) return false;
      return true;
    });
  }, [productos, deferredQ, soloBajo, soloPesables, cat]);

  const run = useCallback((fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        beepError();
        return toast.error(r.error ?? "Error");
      }
      beepOk();
      toast.success(okMsg);
      after?.();
      router.refresh();
    }), [router]);

  const editar = (id: string, campo: "precio_costo" | "precio_venta" | "stock" | "stock_minimo", v: number, stockAnterior?: number) =>
    run(() => actualizarProducto(
      id,
      { [campo]: v },
      // Stock: se aplica la diferencia sobre el stock real (migración 0015), no un valor absoluto.
      campo === "stock" && stockAnterior !== undefined
        ? { stock_anterior: stockAnterior, operacion_id: nuevoIdOperacion() }
        : undefined,
    ), "Guardado");

  const renombrar = (id: string, nombre: string) =>
    run(() => actualizarProducto(id, { nombre }), "Nombre actualizado");

  const cambiarCategoria = (id: string, categoria_id: string | null) =>
    run(() => actualizarProducto(id, { categoria_id }), "Categoría actualizada");

  const toggleFavorito = (p: ProductoUI) =>
    run(() => actualizarProducto(p.id, { acceso_rapido: !p.acceso_rapido }), p.acceso_rapido ? "Quitado de acceso rápido" : "Agregado a acceso rápido");

  const asignarCodigo = useCallback((id: string, codigo: string) =>
    run(() => actualizarProducto(id, { codigo_barras: codigo }), "Código de barras actualizado"), [run]);

  const asignarEmoji = (id: string, emoji: string | null) =>
    run(() => actualizarProducto(id, { emoji }), emoji ? "Emoji actualizado" : "Emoji restablecido al de la categoría");

  /** Crea una categoría desde inventario y devuelve su id (o `null` si falló). */
  const crearCategoriaRapida = (nombre: string): Promise<string | null> => {
    const yaExiste = categorias.find((c) => c.nombre.toLowerCase() === nombre.toLowerCase());
    if (yaExiste) {
      toast.info(`Ya existe la categoría "${yaExiste.nombre}"`);
      return Promise.resolve(yaExiste.id);
    }
    return new Promise((resolve) => {
      start(async () => {
        const r = await crearCategoria({ nombre });
        if (!r.ok || !r.data) {
          beepError();
          toast.error(r.error ?? "No se pudo crear la categoría");
          return resolve(null);
        }
        beepOk();
        toast.success(`Categoría "${r.data.nombre}" creada`);
        router.refresh();
        resolve(r.data.id);
      });
    });
  };

  const abrirEdicion = (p: ProductoUI) => {
    setCodigoAlta(p.codigo_barras ?? "");
    setFormTarget(p.id);
  };

  const abrirAlta = (codigo = "") => {
    setCodigoAlta(codigo);
    setFormTarget("nuevo");
  };

  const aplicar = () => {
    const id = aumCat || categorias[0]?.id;
    if (!id) return toast.error("No hay categorías");
    const porcentaje = parseNumero(pct);
    if (porcentaje === null || porcentaje <= 0) return toast.error("Ingresá un porcentaje válido");
    run(() => aplicarAumentoCategoria(id, porcentaje), `Aumento de ${porcentaje}% aplicado`, () => setAumento(false));
  };

  const imprimirSeleccionadas = () => {
    const paraImprimir = lista
      .filter((p) => p.codigo_barras)
      .map((p) => ({ nombre: p.nombre, codigo: p.codigo_barras!, precio: p.precio_venta }));
    if (!paraImprimir.length) return toast.warning("No hay productos con código de barras en la lista actual");
    imprimirEtiquetas(paraImprimir);
  };

  // Escáner HID en la pantalla de inventario: si no hay un input editándose, busca el producto o abre el alta
  const onScanInventario = useCallback((raw: string, targetEl: HTMLElement | null) => {
    const code = normalizarCodigo(raw);
    if (!code) return;

    // Si el formulario de alta está abierto, completamos el código en el modal
    if (formTarget === "nuevo") {
      setCodigoAlta(code);
      beepOk();
      toast.success(`Código escaneado: ${code}`);
      return;
    }

    // Si hay un input con data-scan-field, lo asignamos directamente a ese producto
    const prodIdAsignar = targetEl?.getAttribute("data-scan-field");
    if (prodIdAsignar) {
      asignarCodigo(prodIdAsignar, code);
      return;
    }

    // Búsqueda rápida por escáner
    const existente = buscarPorCodigo(productos, code);
    if (existente) {
      beepOk();
      setQ(code);
      toast.info(`Producto encontrado: ${existente.nombre}`);
    } else {
      beepError();
      abrirAlta(code);
      toast.info(`Código ${code} no existe. Listo para darlo de alta.`);
    }
  }, [formTarget, productos, asignarCodigo]);

  useBarcodeScanner(onScanInventario, { enabled: tab === "productos" && !camaraTarget && !emojiTarget && !formTarget && !gestionCats && !ingresoMercaderia });

  const input = "min-h-[44px] rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-base sm:text-sm outline-none focus:border-emerald-400";

  return (
    <div className="flex flex-col gap-3 md:h-full md:min-h-0">
      {/* Pestañas Productos / Combos */}
      <div className="flex shrink-0 items-center gap-1.5 self-start rounded-xl border border-white/10 bg-white/[0.04] p-1">
        <button
          type="button"
          onClick={() => setTab("productos")}
          className={cn(
            "flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition",
            tab === "productos"
              ? "bg-emerald-500 text-slate-950 shadow-sm"
              : "text-slate-400 hover:text-white",
          )}
        >
          <Boxes className="size-4" />
          Productos
          <span
            className={cn(
              "rounded-full px-1.5 py-0.5 text-[10px] font-bold",
              tab === "productos" ? "bg-black/20 text-slate-950" : "bg-white/10 text-slate-300",
            )}
          >
            {productos.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setTab("combos")}
          className={cn(
            "flex min-h-[40px] items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition",
            tab === "combos"
              ? "bg-emerald-500 text-slate-950 shadow-sm"
              : "text-slate-400 hover:text-white",
          )}
        >
          <Gift className="size-4" />
          Combos
          <span
            className={cn(
              "rounded-full px-1.5 py-0.5 text-[10px] font-bold",
              tab === "combos" ? "bg-black/20 text-slate-950" : "bg-white/10 text-slate-300",
            )}
          >
            {combos.length}
          </span>
        </button>
      </div>

      {tab === "combos" ? (
        <CombosPanel combos={combos} productos={productos} ocultarCostos={ocultarCostos} />
      ) : (
        <>
      <div className="panel flex flex-wrap items-center gap-2.5 sm:gap-3 px-3 sm:px-4 py-3">
        <div className="flex min-h-[44px] min-w-0 w-full sm:min-w-60 sm:w-auto flex-1 items-center gap-2 rounded-lg bg-black/30 px-3 py-2">
          <Search className="size-4 shrink-0 text-slate-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre o escanear código..." className="min-w-0 flex-1 bg-transparent text-base sm:text-sm outline-none" />
          {q && (
            <button onClick={() => setQ("")} aria-label="Limpiar búsqueda" className="grid min-h-[36px] min-w-[36px] place-items-center text-slate-400 hover:text-white">
              <X className="size-4" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-xs sm:text-sm text-slate-300">
            <input type="checkbox" checked={soloBajo} onChange={(e) => setSoloBajo(e.target.checked)} className="size-4 accent-emerald-500" />
            Solo bajo stock
          </label>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-xs sm:text-sm text-slate-300"
            title="Productos que se venden por kilo/gramos (fiambres, verduras)">
            <input type="checkbox" checked={soloPesables} onChange={(e) => setSoloPesables(e.target.checked)} className="size-4 accent-emerald-500" />
            <Scale className="size-3.5 text-emerald-400" /> Pesables
          </label>
          <select value={cat} onChange={(e) => setCat(e.target.value)} className={cn(input, "flex-1 sm:flex-initial")}>
            <option value="todas">Todas las categorías</option>
            {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button onClick={() => abrirAlta()} className="flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs sm:text-sm font-semibold text-slate-950 hover:brightness-110">
            <Plus className="size-4" /> Nuevo Producto
          </button>
          <button
            onClick={() => setIngresoMercaderia(true)}
            title="Ingresar mercadería o compra a proveedor y descontar automáticamente de la caja"
            className="flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-500/15 px-3.5 py-2 text-xs sm:text-sm font-semibold text-sky-200 hover:bg-sky-500/25"
          >
            <PackagePlus className="size-4 text-sky-300" /> Ingresar Mercadería
          </button>
          <button onClick={() => setGestionCats(true)} title="Crear, renombrar o eliminar categorías"
            className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs sm:text-sm font-semibold text-slate-200 hover:bg-white/10">
            <Tag className="size-4 text-emerald-400" /> Categorías
            <span className="rounded-full bg-black/40 px-1.5 text-[11px] text-slate-400">{categorias.length}</span>
          </button>
          {!ocultarCostos && (
            <button onClick={() => setAumento((v) => !v)} className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-orange-500 px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-950 hover:brightness-110">
              <TrendingUp className="size-4" /> Aumento Masivo
            </button>
          )}
          <button onClick={imprimirSeleccionadas} title="Imprimir etiquetas de códigos de barra para góndola" className="flex min-h-[44px] items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs sm:text-sm font-semibold text-slate-200 hover:bg-white/10">
            <Printer className="size-4 text-emerald-400" /> Etiquetas
          </button>
          {pending && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
              <Loader2 className="size-3.5 animate-spin" /> Guardando...
            </span>
          )}
        </div>
      </div>

      {aumento && (
        <div className="panel flex flex-wrap items-center gap-2.5 sm:gap-3 border-orange-400/30 px-4 py-3 text-sm">
          <b className="text-orange-300 w-full sm:w-auto">Aumento masivo</b>
          <select value={aumCat || categorias[0]?.id || ""} onChange={(e) => setAumCat(e.target.value)} className={cn(input, "flex-1 sm:flex-initial")}>
            {categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
          <div className="flex items-center gap-1.5">
            <input value={pct} onChange={(e) => setPct(e.target.value.replace(/[^\d.,]/g, ""))} inputMode="decimal" className={cn(input, "w-20 text-right")} />
            <span>%</span>
          </div>
          <button onClick={aplicar} disabled={pending} className="flex min-h-[44px] items-center gap-1.5 rounded-lg bg-orange-500 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">
            {pending && <Loader2 className="size-4 animate-spin" />}
            {pending ? "Aplicando..." : "Aplicar"}
          </button>
          <button onClick={() => setAumento(false)} aria-label="Cerrar" className="ml-auto grid min-h-[44px] min-w-[44px] place-items-center text-slate-500 hover:text-white"><X className="size-4" /></button>
        </div>
      )}


      <div className="panel scroll-thin md:min-h-0 md:flex-1 md:overflow-auto">
        {/* Vista móvil: tarjetas táctiles sin scroll horizontal */}
        <div className="space-y-2.5 p-2.5 md:hidden">
          {lista.map((p) => {
            const margen = p.precio_venta ? ((p.precio_venta - p.precio_costo) / p.precio_venta) * 100 : 0;
            const pesable = esPesable(p);
            return (
              <div key={p.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <button
                    type="button"
                    onClick={() => setEmojiTarget(p.id)}
                    title="Cambiar emoji"
                    className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-xl bg-black/30 text-2xl transition hover:bg-white/10"
                  >
                    {p.emoji}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-white leading-snug break-words">{p.nombre}</p>
                      <button
                        type="button"
                        onClick={() => toggleFavorito(p)}
                        aria-pressed={p.acceso_rapido}
                        aria-label={p.acceso_rapido ? "Quitar de acceso rápido" : "Agregar a acceso rápido"}
                        className={cn(
                          "grid min-h-[44px] min-w-[44px] -mt-2 -mr-2 shrink-0 place-items-center rounded-lg transition",
                          p.acceso_rapido ? "text-amber-300" : "text-slate-600 hover:text-slate-300"
                        )}
                      >
                        <Star className={cn("size-4", p.acceso_rapido && "fill-amber-300")} />
                      </button>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="rounded-md bg-white/5 px-2 py-0.5 text-slate-300">
                        {p.categoria ?? "Sin categoría"}
                      </span>
                      <TipoBadge unidad={p.unidad_venta} />
                      <StockBadge stock={p.stock} min={p.stock_minimo} />
                    </div>
                  </div>
                </div>

                <div className={cn("grid gap-2 rounded-lg bg-black/25 px-3 py-2 text-xs", ocultarCostos ? "grid-cols-2" : "grid-cols-3")}>
                  <div>
                    <span className="block text-[10px] uppercase text-slate-500">Venta</span>
                    <b className="text-sm font-bold text-emerald-400">
                      {formatARS(p.precio_venta)}{pesable ? <span className="text-[10px]">/kg</span> : ""}
                    </b>
                  </div>
                  {!ocultarCostos && (
                    <div>
                      <span className="block text-[10px] uppercase text-slate-500">Costo / Margen</span>
                      <span className="font-medium text-slate-300">{formatARS(p.precio_costo)}</span>
                      <span className={cn("ml-1 text-[11px] font-semibold", margen < 20 ? "text-amber-300" : "text-emerald-400")}>
                        ({margen.toFixed(0)}%)
                      </span>
                    </div>
                  )}
                  <div className="text-right">
                    <span className="block text-[10px] uppercase text-slate-500">Stock / Mín</span>
                    <b className="text-slate-100">{formatCantidad(p.stock)}{pesable ? " kg" : ""}</b>
                    <span className="text-slate-500"> / {formatCantidad(p.stock_minimo)}</span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setCamaraTarget(p.id)}
                    className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-left font-mono text-xs text-slate-300 hover:border-emerald-400/40"
                  >
                    <Camera className="size-4 shrink-0 text-emerald-400" />
                    <span className="truncate">{p.codigo_barras ?? "Escanear código"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => abrirEdicion(p)}
                    className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 px-4 py-2 text-xs font-bold text-emerald-300 hover:bg-emerald-500/25"
                  >
                    <Pencil className="size-3.5" /> Editar
                  </button>
                </div>
              </div>
            );
          })}

          {!lista.length && (
            <div className="py-10 text-center text-sm text-slate-500">
              {productos.length ? "Sin resultados" : (
                <div className="space-y-3">
                  <p>Todavía no tenés productos.</p>
                  <button onClick={() => run(cargarDatosDemo, "Datos de ejemplo cargados")} disabled={pending}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-emerald-400/40 px-4 py-2 text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50">
                    {pending ? <Loader2 className="size-4 animate-spin" /> : <Database className="size-4" />}
                    {pending ? "Cargando..." : "Cargar datos de ejemplo"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Vista escritorio: tabla completa */}
        <table className="hidden w-full text-sm md:table">
          <thead className="sticky top-0 bg-[#131a2e] text-left text-[11px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-2 py-3 text-center" title="Acceso rápido en el POS">★</th>
              <th className="px-4 py-3">Código</th>
              <th>Producto</th>
              <th>Categoría</th>
              <th className="text-center">Tipo</th>
              {!ocultarCostos && <th className="text-right">Costo</th>}
              <th className="text-right">Venta</th>
              {!ocultarCostos && <th className="text-right">Margen</th>}
              <th className="pl-6">Stock</th>
              <th className="pl-4">Mín.</th>
              <th className="pr-4">Estado</th>
              <th className="pr-2 text-center">Editar</th>
            </tr>
          </thead>
          <tbody>
            {lista.map((p) => {
              const margen = p.precio_venta ? ((p.precio_venta - p.precio_costo) / p.precio_venta) * 100 : 0;
              return (
                <tr key={p.id} className="border-t border-white/5 hover:bg-white/[0.03]">
                  <td className="px-2 py-2 text-center"><FavoriteToggle value={p.acceso_rapido} onToggle={() => toggleFavorito(p)} /></td>
                  <td className="px-4 py-2 font-mono text-xs">
                    <CodeCell
                      id={p.id}
                      value={p.codigo_barras}
                      onSave={(v) => asignarCodigo(p.id, v)}
                      onCamera={() => setCamaraTarget(p.id)}
                    />
                  </td>
                  <td className="py-2 font-medium">
                    <div className="flex items-center gap-1">
                      <button onClick={() => setEmojiTarget(p.id)} title="Cambiar emoji del producto"
                        className="rounded-md px-1 py-0.5 text-base transition hover:bg-white/10">
                        {p.emoji}
                      </button>
                      <EditableText value={p.nombre} onSave={(v) => renombrar(p.id, v)} className="max-w-[16rem] truncate" />
                    </div>
                  </td>
                  <td className="py-2">
                    <CategoryCell value={p.categoria_id} categorias={categorias} onSave={(v) => cambiarCategoria(p.id, v)}
                      onCrear={crearCategoriaRapida} />
                  </td>
                  <td className="text-center">
                    <TipoBadge unidad={p.unidad_venta} />
                  </td>
                  {!ocultarCostos && (
                    <td className="pr-2 text-right text-slate-400"><EditableCell money value={p.precio_costo} onSave={(v) => editar(p.id, "precio_costo", v)} /></td>
                  )}
                  <td className="text-right">
                    <EditableCell money value={p.precio_venta} onSave={(v) => editar(p.id, "precio_venta", v)} />
                    {esPesable(p) && <span className="text-[10px] font-semibold text-emerald-300/80">/kg</span>}
                  </td>
                  {!ocultarCostos && (
                    <td className={cn("pr-2 text-right font-medium", margen < 20 ? "text-amber-300" : "text-emerald-400")}>{margen.toFixed(0)}%</td>
                  )}
                  <td className="pl-6"><EditableCell value={p.stock} onSave={(v) => editar(p.id, "stock", v, p.stock)} />
                    {esPesable(p) && <span className="ml-0.5 text-[10px] text-slate-500">kg</span>}</td>
                  <td className="pl-4"><EditableCell value={p.stock_minimo} onSave={(v) => editar(p.id, "stock_minimo", v)} />
                    {esPesable(p) && <span className="ml-0.5 text-[10px] text-slate-500">kg</span>}</td>
                  <td className="pr-4"><StockBadge stock={p.stock} min={p.stock_minimo} /></td>
                  <td className="pr-2 text-center">
                    <button onClick={() => abrirEdicion(p)} title="Editar todos los datos del producto"
                      className="rounded-md p-1.5 text-slate-400 transition hover:bg-emerald-500/15 hover:text-emerald-300">
                      <Pencil className="size-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
            {!lista.length && (
              <tr><td colSpan={12} className="py-12 text-center text-slate-500">
                {productos.length ? "Sin resultados" : (
                  <div className="space-y-3">
                    <p>Todavía no tenés productos.</p>
                    <button onClick={() => run(cargarDatosDemo, "Datos de ejemplo cargados")} disabled={pending}
                      className="inline-flex items-center gap-2 rounded-lg border border-emerald-400/40 px-4 py-2 text-emerald-300 hover:bg-emerald-500/10 disabled:opacity-50">
                      <Database className="size-4" /> Cargar datos de ejemplo
                    </button>
                  </div>
                )}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {emojiTarget && emojiTarget !== "nuevo" && (() => {
        const producto = productos.find((p) => p.id === emojiTarget) ?? null;
        return (
          <EmojiPicker
            titulo={producto?.nombre ?? "Producto"}
            sugerido={emojiSugerido(categorias, producto?.categoria_id ?? null)}
            actual={producto?.emoji ?? null}
            onSelect={(emoji) => {
              asignarEmoji(emojiTarget, emoji);
              setEmojiTarget(null);
            }}
            onClose={() => setEmojiTarget(null)}
          />
        );
      })()}

      {camaraTarget && camaraTarget !== "nuevo" && (
        <CameraScanner
          onDetect={(code) => {
            asignarCodigo(camaraTarget, normalizarCodigo(code));
            setCamaraTarget(null);
          }}
          onClose={() => setCamaraTarget(null)}
        />
      )}

      {gestionCats && (
        <CategoriasModal
          categorias={categorias}
          onClose={() => setGestionCats(false)}
          onSaved={() => router.refresh()}
        />
      )}

      {formTarget && (
        <ProductoFormModal
          producto={formTarget === "nuevo" ? null : productos.find((p) => p.id === formTarget) ?? null}
          categorias={categorias}
          codigoInicial={formTarget === "nuevo" ? codigoAlta : undefined}
          ocultarCostos={ocultarCostos}
          turnoAbierto={turnoAbierto}
          onClose={() => setFormTarget(null)}
          onSaved={() => router.refresh()}
        />
      )}

      {ingresoMercaderia && (
        <IngresoMercaderiaModal
          productos={productos}
          turnoAbierto={turnoAbierto}
          ocultarCostos={ocultarCostos}
          onClose={() => setIngresoMercaderia(false)}
          onSaved={() => router.refresh()}
        />
      )}
        </>
      )}
    </div>
  );
}
