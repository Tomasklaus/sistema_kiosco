"use client";

import { useState, type FormEvent } from "react";
import { CreditCard, Loader2, Mail, X } from "lucide-react";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function MercadoPagoEmailModalContent({
  defaultEmail,
  loading,
  onClose,
  onConfirm,
}: {
  defaultEmail: string;
  loading: boolean;
  onClose: () => void;
  onConfirm: (payerEmail: string) => void;
}) {
  const [email, setEmail] = useState(defaultEmail);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const limpio = email.trim().toLowerCase();
    if (!limpio || !EMAIL_RE.test(limpio)) {
      setError("Ingresá un e-mail válido asociado a tu cuenta de Mercado Pago.");
      return;
    }
    setError(null);
    onConfirm(limpio);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="mp-email-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-sky-500/30 bg-[#10172b] p-6 text-slate-100 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-400">
              <CreditCard className="size-5" />
            </div>
            <div>
              <h2 id="mp-email-modal-title" className="text-base font-bold text-white">
                Confirmá tu e-mail de Mercado Pago
              </h2>
              <p className="text-xs text-slate-400">Suscripción mensual • Plan Pioneros</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white disabled:opacity-50"
            aria-label="Cerrar"
          >
            <X className="size-4" />
          </button>
        </div>

        <p className="mt-4 text-xs leading-relaxed text-slate-300">
          Mercado Pago exige que este correo <strong className="text-white">coincida exactamente</strong>{" "}
          con el e-mail de la cuenta de Mercado Pago con la que vas a pagar. Si usás otro correo distinto
          al de MiKioskoStock, editalo antes de continuar.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label htmlFor="mp-payer-email" className="mb-1.5 block text-xs font-semibold text-slate-200">
              E-mail de tu cuenta de Mercado Pago
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <input
                id="mp-payer-email"
                type="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="tu-cuenta@gmail.com"
                autoComplete="email"
                autoFocus
                disabled={loading}
                className="w-full rounded-xl border border-white/15 bg-black/40 py-2.5 pl-10 pr-3 text-sm text-white outline-none transition focus:border-sky-400 disabled:opacity-60"
              />
            </div>
            {error && <p className="mt-1.5 text-xs text-red-400">{error}</p>}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-semibold text-slate-300 transition hover:bg-white/10 disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl bg-sky-500 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-sky-500/20 transition hover:bg-sky-400 disabled:opacity-60"
            >
              {loading && <Loader2 className="size-3.5 animate-spin" />}
              Continuar a Mercado Pago
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function MercadoPagoEmailModal({
  open,
  defaultEmail,
  loading,
  onClose,
  onConfirm,
}: {
  open: boolean;
  defaultEmail: string;
  loading: boolean;
  onClose: () => void;
  onConfirm: (payerEmail: string) => void;
}) {
  if (!open) return null;
  return (
    <MercadoPagoEmailModalContent
      key={defaultEmail}
      defaultEmail={defaultEmail}
      loading={loading}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  );
}
