"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  FileKey2,
  FileText,
  FlaskConical,
  Loader2,
  PlugZap,
  Save,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import {
  esCertPemValido,
  esKeyPemValida,
  formatearComprobante,
  formatearCuit,
  limpiarDigitos,
  validarCuit,
} from "@/lib/afip/fiscal";
import { cn } from "@/lib/utils";
import type { AfipConfigPublic, AfipEnvironment, CondicionIvaEmisor } from "@/types";

interface TestResult {
  serverStatus?: {
    AppServer?: string;
    DbServer?: string;
    AuthServer?: string;
  };
  punto_venta: number;
  tipo_comprobante: number;
  tipo_comprobante_nombre: string;
  ultimo_comprobante: number;
  environment: AfipEnvironment;
  message: string;
}

export function AfipConfigPanel({
  initialConfig,
  nombreNegocio,
}: {
  initialConfig: AfipConfigPublic | null;
  nombreNegocio: string;
}) {
  const router = useRouter();
  const [config, setConfig] = useState<AfipConfigPublic | null>(initialConfig);

  const [cuit, setCuit] = useState(initialConfig?.cuit ?? "");
  const [puntoVenta, setPuntoVenta] = useState(
    initialConfig?.punto_venta ? String(initialConfig.punto_venta) : "1",
  );
  const [condicionIva, setCondicionIva] = useState<CondicionIvaEmisor>(
    initialConfig?.condicion_iva ?? "monotributo",
  );
  const [environment, setEnvironment] = useState<AfipEnvironment>(
    initialConfig?.environment ?? "homologacion",
  );
  const [enabled, setEnabled] = useState(initialConfig?.enabled ?? false);

  const [razonSocial, setRazonSocial] = useState(
    initialConfig?.razon_social ?? nombreNegocio ?? "",
  );
  const [domicilio, setDomicilio] = useState(initialConfig?.domicilio_comercial ?? "");
  const [ingresosBrutos, setIngresosBrutos] = useState(initialConfig?.ingresos_brutos ?? "");
  const [inicioActividades, setInicioActividades] = useState(
    initialConfig?.inicio_actividades ?? "",
  );

  // Archivos .crt y .key leídos como texto plano en memoria del cliente (nunca se descargan de la BD)
  const [certContent, setCertContent] = useState<string | null>(null);
  const [certFileName, setCertFileName] = useState<string | null>(null);
  const [keyContent, setKeyContent] = useState<string | null>(null);
  const [keyFileName, setKeyFileName] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const cuitDigits = limpiarDigitos(cuit);
  const cuitValido = cuitDigits.length === 11 && validarCuit(cuitDigits);
  const pvNum = Number.parseInt(puntoVenta || "0", 10);
  const pvValido = Number.isInteger(pvNum) && pvNum >= 1 && pvNum <= 99999;

  const tieneCert = Boolean(certContent || config?.has_cert);
  const tieneKey = Boolean(keyContent || config?.has_key);

  const handleCertFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (!esCertPemValido(text)) {
      toast.error(
        "El archivo seleccionado no parece un certificado PEM válido (-----BEGIN CERTIFICATE-----)",
      );
      e.target.value = "";
      return;
    }
    setCertContent(text);
    setCertFileName(file.name);
    toast.success(`Certificado "${file.name}" cargado en memoria. Guardá para aplicarlo.`);
  };

  const handleKeyFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    if (!esKeyPemValida(text)) {
      toast.error(
        "El archivo seleccionado no parece una clave privada PEM válida (-----BEGIN PRIVATE KEY-----)",
      );
      e.target.value = "";
      return;
    }
    setKeyContent(text);
    setKeyFileName(file.name);
    toast.success(`Clave privada "${file.name}" cargada en memoria. Guardá para aplicarla.`);
  };

  const guardarConfig = async (silencioso = false): Promise<AfipConfigPublic | null> => {
    if (!cuitValido) {
      toast.error("Ingresá un CUIT argentino válido de 11 dígitos");
      return null;
    }
    if (!pvValido) {
      toast.error("El Punto de Venta debe estar entre 1 y 99999");
      return null;
    }
    if (enabled && (!tieneCert || !tieneKey)) {
      toast.error(
        "Cargá el certificado (.crt) y la clave privada (.key) antes de habilitar la facturación",
      );
      return null;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/afip/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cuit: cuitDigits,
          punto_venta: pvNum,
          condicion_iva: condicionIva,
          environment,
          enabled,
          razon_social: razonSocial.trim() || null,
          domicilio_comercial: domicilio.trim() || null,
          ingresos_brutos: ingresosBrutos.trim() || null,
          inicio_actividades: inicioActividades.trim() || null,
          ...(certContent ? { cert_content: certContent } : {}),
          ...(keyContent ? { key_content: keyContent } : {}),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        toast.error(json.error ?? "No se pudo guardar la configuración fiscal");
        return null;
      }

      const saved = json.config as AfipConfigPublic;
      setConfig(saved);
      setCertContent(null);
      setKeyContent(null);
      setCertFileName(null);
      setKeyFileName(null);
      if (!silencioso) {
        toast.success("Configuración fiscal AFIP/ARCA guardada");
      }
      router.refresh();
      return saved;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Error de red al guardar configuración");
      return null;
    } finally {
      setSaving(false);
    }
  };

  const probarConexion = async () => {
    setTestResult(null);
    setTestError(null);

    // Guardamos los últimos cambios (incluyendo archivos seleccionados si los hay) antes de probar
    const hayCambiosPendientes =
      !config ||
      Boolean(certContent) ||
      Boolean(keyContent) ||
      config.cuit !== cuitDigits ||
      config.punto_venta !== pvNum ||
      config.condicion_iva !== condicionIva ||
      config.environment !== environment ||
      config.enabled !== enabled;

    if (hayCambiosPendientes) {
      const saved = await guardarConfig(true);
      if (!saved) return;
    }

    setTesting(true);
    try {
      const res = await fetch("/api/afip/test-connection", { method: "POST" });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        const msg = json.error ?? "No se pudo conectar con AFIP";
        setTestError(msg);
        toast.error(msg);
        return;
      }
      setTestResult(json.data as TestResult);
      toast.success("Conexión exitosa con AFIP/ARCA");
      router.refresh();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error de red al probar conexión";
      setTestError(msg);
      toast.error(msg);
    } finally {
      setTesting(false);
    }
  };

  const inputCls =
    "w-full rounded-xl border border-white/10 bg-black/40 px-3.5 py-2.5 text-sm text-white outline-none transition focus:border-emerald-400";

  return (
    <div className="space-y-6">
      {/* Banner superior */}
      <div className="panel p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-emerald-500/20">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-lg font-bold text-white">Facturación Electrónica AFIP / ARCA</h3>
            <span
              className={cn(
                "rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide",
                environment === "produccion"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-amber-500/40 bg-amber-500/15 text-amber-300",
              )}
            >
              {environment === "produccion" ? "Producción (Real)" : "Homologación (Pruebas)"}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Configurá el CUIT, Punto de Venta y certificados digitales (.crt y .key) propios de tu
            comercio. La clave privada se almacena protegida en el servidor y nunca vuelve al navegador.
          </p>
        </div>

        <label className="flex shrink-0 cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-2.5">
          <div>
            <span className="block text-xs font-bold text-white">Emitir en POS</span>
            <span className="block text-[10px] text-slate-400">
              {enabled ? "Habilitado para cajeros" : "Deshabilitado"}
            </span>
          </div>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="size-5 accent-emerald-500 cursor-pointer"
          />
        </label>
      </div>

      {/* Selector de entorno */}
      <div className="panel p-5 space-y-4">
        <h4 className="text-sm font-bold text-white">1. Entorno y Datos Fiscales del Emisor</h4>

        <div className="grid sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => setEnvironment("homologacion")}
            className={cn(
              "flex items-start gap-3 rounded-xl border p-3.5 text-left transition",
              environment === "homologacion"
                ? "border-amber-400/60 bg-amber-500/10 text-amber-100"
                : "border-white/10 bg-white/[0.02] text-slate-400 hover:bg-white/[0.05]",
            )}
          >
            <FlaskConical
              className={cn(
                "mt-0.5 size-5 shrink-0",
                environment === "homologacion" ? "text-amber-400" : "text-slate-500",
              )}
            />
            <div>
              <span className="block text-sm font-bold">Homologación (Testing AFIP)</span>
              <span className="block text-[11px] opacity-80">
                Emite CAE de prueba sin validez fiscal. Ideal para verificar tu punto de venta y
                certificados.
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setEnvironment("produccion")}
            className={cn(
              "flex items-start gap-3 rounded-xl border p-3.5 text-left transition",
              environment === "produccion"
                ? "border-emerald-400/60 bg-emerald-500/10 text-emerald-100"
                : "border-white/10 bg-white/[0.02] text-slate-400 hover:bg-white/[0.05]",
            )}
          >
            <ShieldCheck
              className={cn(
                "mt-0.5 size-5 shrink-0",
                environment === "produccion" ? "text-emerald-400" : "text-slate-500",
              )}
            />
            <div>
              <span className="block text-sm font-bold">Producción (ARCA Oficial)</span>
              <span className="block text-[11px] opacity-80">
                Emite facturas legales con CAE real ante ARCA usando tus certificados productivos.
              </span>
            </div>
          </button>
        </div>

        {environment === "produccion" && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-400" />
            <span>
              En modo <strong>Producción</strong> cada comprobante emitido queda registrado ante
              ARCA y no puede eliminarse (requiere Nota de Crédito para anularse).
            </span>
          </div>
        )}

        <div className="grid sm:grid-cols-3 gap-4 pt-1">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-300">
              CUIT del Comercio (11 dígitos)
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={13}
              value={cuit}
              onChange={(e) => setCuit(e.target.value.replace(/[^\d-]/g, ""))}
              placeholder="20123456789"
              className={cn(
                inputCls,
                "font-mono",
                cuitDigits.length > 0 && !cuitValido && "border-red-500/60 focus:border-red-400",
              )}
            />
            <p className="mt-1 text-[11px] text-slate-500">
              {cuitValido ? (
                <span className="text-emerald-400">CUIT válido: {formatearCuit(cuitDigits)}</span>
              ) : cuitDigits.length > 0 ? (
                <span className="text-red-400">Ingresá los 11 dígitos sin errores</span>
              ) : (
                "Sin guiones ni espacios"
              )}
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-300">
              Punto de Venta (Web Service)
            </label>
            <input
              type="number"
              min={1}
              max={99999}
              value={puntoVenta}
              onChange={(e) => setPuntoVenta(e.target.value)}
              placeholder="1"
              className={cn(inputCls, "font-mono")}
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Formato comprobante:{" "}
              <span className="font-mono text-slate-300">
                {pvValido ? formatearComprobante(pvNum, 1) : "00001-00000001"}
              </span>
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-300">
              Condición frente al IVA
            </label>
            <select
              value={condicionIva}
              onChange={(e) => setCondicionIva(e.target.value as CondicionIvaEmisor)}
              className={inputCls}
            >
              <option value="monotributo">Monotributista (Factura C)</option>
              <option value="responsable_inscripto">
                Responsable Inscripto (Factura A / B)
              </option>
            </select>
            <p className="mt-1 text-[11px] text-slate-500">
              {condicionIva === "monotributo"
                ? "Emite Factura C (Cód. 11) automáticamente"
                : "Emite Factura B (Cód. 06) o Factura A (Cód. 01) con CUIT"}
            </p>
          </div>
        </div>
      </div>

      {/* Datos opcionales de membrete fiscal */}
      <div className="panel p-5 space-y-4">
        <div>
          <h4 className="text-sm font-bold text-white">2. Datos para el Encabezado del Ticket</h4>
          <p className="text-[11px] text-slate-400">
            Se imprimen en los tickets térmicos de 80mm y comprobantes PDF junto al código QR.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-300">
              Razón Social / Titular
            </label>
            <input
              type="text"
              value={razonSocial}
              onChange={(e) => setRazonSocial(e.target.value)}
              placeholder={nombreNegocio || "Ej: Pérez Juan Carlos"}
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-300">
              Domicilio Comercial
            </label>
            <input
              type="text"
              value={domicilio}
              onChange={(e) => setDomicilio(e.target.value)}
              placeholder="Ej: Av. San Martín 1234, CABA"
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-300">
              Ingresos Brutos (opcional)
            </label>
            <input
              type="text"
              value={ingresosBrutos}
              onChange={(e) => setIngresosBrutos(e.target.value)}
              placeholder="Ej: 901-123456-7 / Exento"
              className={inputCls}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-300">
              Inicio de Actividades (opcional)
            </label>
            <input
              type="date"
              value={inicioActividades}
              onChange={(e) => setInicioActividades(e.target.value)}
              className={inputCls}
            />
          </div>
        </div>
      </div>

      {/* Carga de Certificados (.crt y .key) */}
      <div className="panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-white">3. Certificados Digitales (.crt y .key)</h4>
            <p className="text-[11px] text-slate-400">
              Generados en AFIP / ARCA (WSASS en homologación o Administrador de Relaciones en
              producción para el servicio <code>wsfe</code>).
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-semibold text-emerald-300">
            <ShieldAlert className="size-3.5" /> Protegidos por RLS (nunca legibles en cliente)
          </span>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          {/* Certificado .crt */}
          <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-xs font-bold text-white">
                <FileText className="size-4 text-sky-400" />
                Certificado Digital (.crt / .pem)
              </span>
              {certFileName ? (
                <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                  Listo para guardar
                </span>
              ) : config?.has_cert ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <CheckCircle2 className="size-3" /> Guardado en servidor
                </span>
              ) : (
                <span className="rounded-full bg-slate-500/20 px-2 py-0.5 text-[10px] font-semibold text-slate-400">
                  Sin cargar
                </span>
              )}
            </div>

            <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/15 bg-black/30 px-3 py-4 text-center transition hover:border-emerald-400/50 hover:bg-black/40">
              <Upload className="size-4 text-slate-400" />
              <span className="text-xs font-medium text-slate-200">
                {certFileName
                  ? certFileName
                  : config?.has_cert
                    ? "Reemplazar certificado (.crt)"
                    : "Seleccionar archivo .crt o .pem"}
              </span>
              <span className="text-[10px] text-slate-500">
                Se lee localmente como texto PEM y se envía al servidor
              </span>
              <input
                type="file"
                accept=".crt,.pem,.cer,.txt"
                onChange={handleCertFile}
                className="hidden"
              />
            </label>
          </div>

          {/* Clave privada .key */}
          <div className="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-xs font-bold text-white">
                <FileKey2 className="size-4 text-amber-400" />
                Clave Privada (.key / .pem)
              </span>
              {keyFileName ? (
                <span className="rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                  Listo para guardar
                </span>
              ) : config?.has_key ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  <CheckCircle2 className="size-3" /> Guardada (oculta)
                </span>
              ) : (
                <span className="rounded-full bg-slate-500/20 px-2 py-0.5 text-[10px] font-semibold text-slate-400">
                  Sin cargar
                </span>
              )}
            </div>

            <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-white/15 bg-black/30 px-3 py-4 text-center transition hover:border-emerald-400/50 hover:bg-black/40">
              <Upload className="size-4 text-slate-400" />
              <span className="text-xs font-medium text-slate-200">
                {keyFileName
                  ? keyFileName
                  : config?.has_key
                    ? "Reemplazar clave privada (.key)"
                    : "Seleccionar archivo .key o .pem"}
              </span>
              <span className="text-[10px] text-slate-500">
                Solo el servidor con Service Role puede leer esta clave para firmar
              </span>
              <input
                type="file"
                accept=".key,.pem,.txt"
                onChange={handleKeyFile}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {/* Acciones */}
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => void guardarConfig(false)}
            disabled={saving || testing}
            className="flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-bold text-slate-950 transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
          >
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            {saving ? "Guardando..." : "Guardar Configuración"}
          </button>

          <button
            type="button"
            onClick={() => void probarConexion()}
            disabled={saving || testing || !tieneCert || !tieneKey}
            className="flex items-center gap-2 rounded-xl border border-sky-400/40 bg-sky-500/15 px-5 py-2.5 text-sm font-bold text-sky-200 transition hover:bg-sky-500/25 active:scale-[0.98] disabled:opacity-40"
          >
            {testing ? <Loader2 className="size-4 animate-spin" /> : <PlugZap className="size-4" />}
            {testing ? "Consultando AFIP..." : "Probar Conexión con AFIP"}
          </button>
        </div>

        {/* Resultado de prueba en vivo o última prueba guardada */}
        {testResult && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-xs space-y-2">
            <div className="flex items-center gap-2 font-bold text-emerald-300">
              <CheckCircle2 className="size-4" />
              {testResult.message}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-slate-200">
              <div className="rounded-lg bg-black/30 px-2.5 py-1.5">
                <span className="block text-slate-400">AppServer</span>
                <b>{testResult.serverStatus?.AppServer ?? "OK"}</b>
              </div>
              <div className="rounded-lg bg-black/30 px-2.5 py-1.5">
                <span className="block text-slate-400">DbServer</span>
                <b>{testResult.serverStatus?.DbServer ?? "OK"}</b>
              </div>
              <div className="rounded-lg bg-black/30 px-2.5 py-1.5">
                <span className="block text-slate-400">AuthServer</span>
                <b>{testResult.serverStatus?.AuthServer ?? "OK"}</b>
              </div>
              <div className="rounded-lg bg-black/30 px-2.5 py-1.5">
                <span className="block text-slate-400">Último {testResult.tipo_comprobante_nombre}</span>
                <b className="font-mono">
                  {formatearComprobante(testResult.punto_venta, testResult.ultimo_comprobante)}
                </b>
              </div>
            </div>
          </div>
        )}

        {testError && (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-xs text-red-200">
            <p className="font-bold text-red-300">No se pudo validar la conexión con AFIP/ARCA:</p>
            <p className="mt-1 font-mono text-[11px] break-words">{testError}</p>
          </div>
        )}

        {!testResult && !testError && config?.last_test_at && (
          <div
            className={cn(
              "rounded-xl border px-3.5 py-2.5 text-xs",
              config.last_test_ok
                ? "border-emerald-500/25 bg-emerald-500/5 text-emerald-200"
                : "border-red-500/25 bg-red-500/5 text-red-200",
            )}
          >
            <span className="font-semibold">
              Última prueba ({new Date(config.last_test_at).toLocaleString("es-AR")}):
            </span>{" "}
            {config.last_test_message}
          </div>
        )}
      </div>
    </div>
  );
}
