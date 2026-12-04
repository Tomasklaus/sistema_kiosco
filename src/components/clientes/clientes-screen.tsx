"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { HandCoins, Loader2, Plus, Search, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { crearCliente, registrarMovCuenta } from "@/actions/clientes";
import { cn, formatARS, parseNumero } from "@/lib/utils";
import type { ClienteConMovs, MetodoPago } from "@/types";

const saldoDe = (c: ClienteConMovs) =>
  c.movimientos_cuenta.reduce((a, m) => a + (m.tipo === "cargo" ? Number(m.monto) : -Number(m.monto)), 0);

// saldo > 0: el cliente debe. saldo < 0: tiene saldo a favor.
const etiquetaSaldo = (s: number) => (s > 0 ? `Debe ${formatARS(s)}` : s < 0 ? `A favor ${formatARS(-s)}` : "Saldo $0");
const colorSaldo = (s: number) => (s > 0 ? "text-red-400" : s < 0 ? "text-emerald-400" : "text-slate-500");

export function ClientesScreen({ clientes }: { clientes: ClienteConMovs[] }) {
  const router = useRouter();
  const [pending, startT] = useTransition();
  const start = (fn: () => Promise<unknown>) => startT(async () => { await fn(); });
  const [q, setQ] = useState("");
  const [orden, setOrden] = useState<"alfa" | "deuda">("deuda");
  const [sel, setSel] = useState(clientes[0]?.id ?? "");
  const [accion, setAccion] = useState<null | "cargo" | "pago">(null);
  const [monto, setMonto] = useState("");
  const [detalle, setDetalle] = useState("");
  const [metodo, setMetodo] = useState<MetodoPago>("efectivo");
  const [nuevo, setNuevo] = useState(false);
  const [nuevoForm, setNuevoForm] = useState({ nombre: "", telefono: "" });

  const lista = useMemo(() => {
    const f = clientes.filter((c) => c.nombre.toLowerCase().includes(q.toLowerCase()));
    return f.sort((a, b) => orden === "alfa" ? a.nombre.localeCompare(b.nombre) : saldoDe(b) - saldoDe(a));
  }, [clientes, q, orden]);

  const cliente = clientes.find((c) => c.id === sel) ?? clientes[0];
  const input = "min-h-[44px] rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-base sm:text-sm outline-none focus:border-emerald-400";

  const montoNum = parseNumero(monto) ?? 0;

  const confirmar = () => {
    const m = parseNumero(monto);
    if (!cliente || !accion || m === null || m <= 0) return toast.error("Ingresá un monto");
    start(async () => {
      const r = await registrarMovCuenta(cliente.id, accion, m, detalle || (accion === "pago" ? "Pago a cuenta" : "Deuda manual"), metodo);
      if (!r.ok) return toast.error(r.error);
      toast.success(accion === "pago" ? "Pago registrado" : "Deuda sumada");
      setAccion(null); setMonto(""); setDetalle(""); router.refresh();
    });
  };

  const crear = () => {
    if (!nuevoForm.nombre.trim()) return toast.error("Ingresá el nombre");
    start(async () => {
      const r = await crearCliente(nuevoForm.nombre.trim(), nuevoForm.telefono);
      if (!r.ok) return toast.error(r.error);
      toast.success("Cliente creado");
      setNuevoForm({ nombre: "", telefono: "" }); setNuevo(false); router.refresh();
    });
  };

  return (
    <div className="grid grid-cols-1 md:h-full md:grid-cols-[300px_1fr] lg:grid-cols-[340px_1fr] gap-4">
      <aside className="panel flex max-h-[45dvh] min-h-[220px] md:max-h-none md:min-h-0 flex-col p-3">
        <div className="mb-3 flex min-h-[44px] items-center gap-2 rounded-lg bg-black/30 px-3 py-2">
          <Search className="size-4 text-slate-500" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente..." className="min-w-0 flex-1 bg-transparent text-base sm:text-sm outline-none" />
          <button onClick={() => setNuevo((v) => !v)} title="Nuevo cliente" aria-label="Nuevo cliente" className="grid min-h-[36px] min-w-[36px] place-items-center text-emerald-400"><UserPlus className="size-4" /></button>
        </div>
        {nuevo && (
          <div className="mb-3 space-y-2 rounded-xl border border-emerald-400/30 p-2.5">
            <input placeholder="Nombre" value={nuevoForm.nombre} onChange={(e) => setNuevoForm({ ...nuevoForm, nombre: e.target.value })} className={cn(input, "w-full")} />
            <input placeholder="Teléfono" inputMode="tel" value={nuevoForm.telefono} onChange={(e) => setNuevoForm({ ...nuevoForm, telefono: e.target.value })} className={cn(input, "w-full")} />
            <button onClick={crear} disabled={pending} className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50">
              {pending && <Loader2 className="size-4 animate-spin" />}
              {pending ? "Creando..." : "Crear cliente"}
            </button>
          </div>
        )}
        <div className="mb-2 flex gap-1 text-xs">
          {(["deuda", "alfa"] as const).map((o) => (
            <button key={o} onClick={() => setOrden(o)} className={cn("min-h-[36px] rounded-md px-3 py-1", orden === o ? "bg-white/10 text-white" : "text-slate-500")}>
              {o === "deuda" ? "Por deuda" : "A–Z"}
            </button>
          ))}
        </div>
        <div className="scroll-thin min-h-0 flex-1 space-y-1 overflow-y-auto">
          {lista.map((c) => {
            const s = saldoDe(c);
            return (
              <button key={c.id} onClick={() => setSel(c.id)}
                className={cn("min-h-[44px] w-full rounded-xl px-3 py-2.5 text-left transition hover:bg-white/5", cliente?.id === c.id && "bg-white/10 ring-1 ring-emerald-400/40")}>
                <p className="text-sm font-medium">{c.nombre}</p>
                <p className={cn("text-xs", colorSaldo(s))}>{etiquetaSaldo(s)}</p>
              </button>
            );
          })}
          {!lista.length && <p className="py-6 text-center text-sm text-slate-500">Sin clientes. Creá uno con el ícono +.</p>}
        </div>
      </aside>

      {cliente ? (
        <section className="panel flex min-h-0 flex-col p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-xl sm:text-2xl font-bold truncate">{cliente.nombre}</h2>
              <p className="text-sm text-slate-500">📞 {cliente.telefono ?? "Sin teléfono"}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-xs uppercase tracking-wider text-slate-500">
                {saldoDe(cliente) < 0 ? "Saldo a favor" : saldoDe(cliente) > 0 ? "Deuda actual" : "Saldo"}
              </p>
              <p className={cn("text-2xl sm:text-3xl font-extrabold", saldoDe(cliente) > 0 ? "text-red-400" : saldoDe(cliente) < 0 ? "text-emerald-400" : "text-slate-400")}>
                {formatARS(Math.abs(saldoDe(cliente)))}
              </p>
            </div>
          </div>

          <div className="my-4 grid grid-cols-2 gap-3">
            <button onClick={() => setAccion("cargo")} className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-red-400/30 bg-red-500/10 py-3 sm:py-4 text-sm font-semibold text-red-300 hover:bg-red-500/20">
              <Plus className="size-5" /> Sumar Deuda
            </button>
            <button onClick={() => setAccion("pago")} className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 py-3 sm:py-4 text-sm font-bold text-slate-950 hover:brightness-110">
              <HandCoins className="size-5" /> Registrar Pago
            </button>
          </div>

          {accion && (
            <div className="mb-4 flex flex-wrap items-center gap-2.5 sm:gap-3 rounded-xl border border-white/10 bg-black/20 p-3">
              <span className="text-sm font-medium">{accion === "pago" ? "Pago:" : "Deuda:"}</span>
              <input autoFocus placeholder="Monto" value={monto} inputMode="decimal" onChange={(e) => setMonto(e.target.value.replace(/[^\d.,]/g, ""))} onKeyDown={(e) => e.key === "Enter" && confirmar()} className={cn(input, "w-32 flex-1 sm:flex-initial")} />
              {accion === "pago" && (
                <select value={metodo} onChange={(e) => setMetodo(e.target.value as MetodoPago)} className={cn(input, "flex-1 sm:flex-initial")}>
                  <option value="efectivo">Efectivo</option><option value="mercadopago">MercadoPago</option><option value="tarjeta">Tarjeta</option>
                </select>
              )}
              <input placeholder="Detalle (opcional)" value={detalle} onChange={(e) => setDetalle(e.target.value)} className={cn(input, "w-full sm:w-auto sm:min-w-40 sm:flex-1")} />
              {accion === "pago" && montoNum > Math.max(0, saldoDe(cliente)) && (
                <span className="w-full text-xs text-emerald-400">
                  Quedará {formatARS(montoNum - Math.max(0, saldoDe(cliente)))} a favor del cliente.
                </span>
              )}
              <div className="flex w-full sm:w-auto items-center gap-2 sm:ml-auto">
                <button onClick={confirmar} disabled={pending} className="flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50">
                  {pending && <Loader2 className="size-4 animate-spin" />}
                  {pending ? "Guardando..." : "Confirmar"}
                </button>
                <button onClick={() => setAccion(null)} className="min-h-[44px] rounded-lg border border-white/10 px-3 py-2 text-sm text-slate-400 hover:text-white">Cancelar</button>
              </div>
            </div>
          )}

          <div className="scroll-thin md:min-h-0 md:flex-1 md:overflow-y-auto">
            {/* Tarjetas en móvil */}
            <div className="space-y-2 md:hidden">
              {[...cliente.movimientos_cuenta].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-3 rounded-xl border border-white/5 bg-white/[0.02] px-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-white">{m.notas ?? (m.tipo === "cargo" ? "Cargo" : "Pago")}</p>
                    <p suppressHydrationWarning className="text-[11px] text-slate-500">
                      {new Date(m.created_at).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" })}
                    </p>
                  </div>
                  <span className={cn("shrink-0 font-bold", m.tipo === "cargo" ? "text-red-400" : "text-emerald-400")}>
                    {m.tipo === "cargo" ? "+" : "−"}{formatARS(Number(m.monto))}
                  </span>
                </div>
              ))}
              {!cliente.movimientos_cuenta.length && <p className="py-8 text-center text-sm text-slate-500">Sin movimientos</p>}
            </div>

            {/* Tabla en escritorio */}
            <table className="hidden w-full text-sm md:table">
              <thead className="text-left text-[11px] uppercase tracking-wider text-slate-500">
                <tr><th className="py-2">Fecha</th><th>Detalle</th><th className="text-right">Cargo</th><th className="text-right">Pago</th></tr>
              </thead>
              <tbody>
                {[...cliente.movimientos_cuenta].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((m) => (
                  <tr key={m.id} className="border-t border-white/5">
                    <td suppressHydrationWarning className="py-2.5 text-slate-500">
                      {new Date(m.created_at).toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" })}
                    </td>
                    <td>{m.notas ?? (m.tipo === "cargo" ? "Cargo" : "Pago")}</td>
                    <td className="text-right text-red-400">{m.tipo === "cargo" ? formatARS(Number(m.monto)) : ""}</td>
                    <td className="text-right text-emerald-400">{m.tipo === "pago" ? formatARS(Number(m.monto)) : ""}</td>
                  </tr>
                ))}
                {!cliente.movimientos_cuenta.length && <tr><td colSpan={4} className="py-10 text-center text-slate-500">Sin movimientos</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="panel grid place-items-center text-slate-500">Creá tu primer cliente para empezar.</section>
      )}
    </div>
  );
}
