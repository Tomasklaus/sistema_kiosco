import type {
  CondicionIvaEmisor,
  CondicionIvaReceptorAfip,
  DocTipoAfip,
  TipoComprobanteAfip,
} from "@/types";

export function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function limpiarDigitos(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  return String(raw).replace(/\D/g, "");
}

/**
 * Valida un CUIT/CUIL argentino de 11 dígitos incluyendo el dígito verificador (módulo 11).
 */
export function validarCuit(raw: string): boolean {
  const digits = limpiarDigitos(raw);
  if (!/^\d{11}$/.test(digits)) return false;
  // Evitar números triviales repetidos (00000000000)
  if (/^(\d)\1{10}$/.test(digits)) return false;

  const mult = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits[i]) * mult[i];
  }
  const mod = 11 - (sum % 11);
  const esperado = mod === 11 ? 0 : mod === 10 ? 9 : mod;
  return esperado === Number(digits[10]);
}

export function formatearCuit(cuit: string | null | undefined): string {
  const d = limpiarDigitos(cuit);
  if (d.length !== 11) return cuit ?? "";
  return `${d.slice(0, 2)}-${d.slice(2, 10)}-${d.slice(10)}`;
}

export function formatearComprobante(
  ptoVta: number | null | undefined,
  nro: number | null | undefined,
): string {
  const pv = String(Math.max(0, Number(ptoVta ?? 0))).padStart(5, "0");
  const num = String(Math.max(0, Number(nro ?? 0))).padStart(8, "0");
  return `${pv}-${num}`;
}

export function infoComprobante(tipo: number | null | undefined): {
  letra: "A" | "B" | "C" | "X";
  codigo: string;
  nombre: string;
} {
  switch (tipo) {
    case 1:
      return { letra: "A", codigo: "01", nombre: "Factura A" };
    case 6:
      return { letra: "B", codigo: "06", nombre: "Factura B" };
    case 11:
      return { letra: "C", codigo: "11", nombre: "Factura C" };
    default:
      return { letra: "X", codigo: "00", nombre: "Comprobante" };
  }
}

export function etiquetaCondicionIvaEmisor(c: CondicionIvaEmisor | null | undefined): string {
  if (c === "monotributo") return "Responsable Monotributo";
  if (c === "responsable_inscripto") return "IVA Responsable Inscripto";
  return "Consumidor Final";
}

export function etiquetaCondicionIvaReceptor(id: number | null | undefined): string {
  switch (id) {
    case 1:
      return "IVA Responsable Inscripto";
    case 4:
      return "IVA Sujeto Exento";
    case 6:
      return "Responsable Monotributo";
    case 5:
    default:
      return "Consumidor Final";
  }
}

export function etiquetaDocTipo(docTipo: number | null | undefined): string {
  switch (docTipo) {
    case 80:
      return "CUIT";
    case 96:
      return "DNI";
    case 99:
    default:
      return "Consumidor Final";
  }
}

export interface ResolverReceptorInput {
  condicionIvaEmisor: CondicionIvaEmisor;
  docTipo?: DocTipoAfip | number | null;
  docNro?: string | number | null;
  condicionIvaReceptor?: CondicionIvaReceptorAfip | number | null;
}

export interface ReceptorYComprobanteResuelto {
  docTipo: DocTipoAfip;
  docNro: number;
  condicionIvaReceptor: CondicionIvaReceptorAfip;
  tipoComprobante: TipoComprobanteAfip;
}

/**
 * Resuelve el tipo/número de documento, la condición de IVA del receptor (RG 5616)
 * y el tipo de comprobante AFIP según la condición frente al IVA del comercio emisor.
 */
export function resolverReceptorYComprobante(
  input: ResolverReceptorInput,
): ReceptorYComprobanteResuelto {
  const rawDigits = limpiarDigitos(input.docNro);
  let docTipo: DocTipoAfip;
  let docNro: number;

  if (!rawDigits || rawDigits === "0" || input.docTipo === 99) {
    docTipo = 99;
    docNro = 0;
  } else {
    if (input.docTipo === 80 || input.docTipo === 96) {
      docTipo = input.docTipo;
    } else if (rawDigits.length === 11) {
      docTipo = 80;
    } else if (rawDigits.length >= 7 && rawDigits.length <= 8) {
      docTipo = 96;
    } else {
      throw new Error("Documento del cliente inválido: ingresá un DNI (7-8 dígitos) o CUIT (11 dígitos)");
    }

    if (docTipo === 80) {
      if (!validarCuit(rawDigits)) {
        throw new Error("El CUIT del receptor es inválido (verificá los 11 dígitos)");
      }
    } else if (docTipo === 96) {
      if (rawDigits.length < 7 || rawDigits.length > 8) {
        throw new Error("El DNI del receptor debe tener entre 7 y 8 dígitos");
      }
    }
    docNro = Number(rawDigits);
  }

  let condicionIvaReceptor: CondicionIvaReceptorAfip;
  const reqCond = input.condicionIvaReceptor;
  if (docTipo === 99) {
    condicionIvaReceptor = 5;
  } else if (reqCond === 1 || reqCond === 4 || reqCond === 5 || reqCond === 6) {
    condicionIvaReceptor = reqCond;
  } else if (docTipo === 80) {
    condicionIvaReceptor = 1; // IVA Responsable Inscripto por defecto para CUIT
  } else {
    condicionIvaReceptor = 5; // Consumidor Final para DNI
  }

  let tipoComprobante: TipoComprobanteAfip;
  if (input.condicionIvaEmisor === "monotributo") {
    tipoComprobante = 11; // Factura C
  } else {
    // Responsable Inscripto: Factura A si el receptor tiene CUIT y es RI (1) o Monotributo (6)
    if (docTipo === 80 && (condicionIvaReceptor === 1 || condicionIvaReceptor === 6)) {
      tipoComprobante = 1; // Factura A
    } else {
      tipoComprobante = 6; // Factura B
    }
  }

  return {
    docTipo,
    docNro,
    condicionIvaReceptor,
    tipoComprobante,
  };
}

export interface ImportesAfip {
  impTotal: number;
  impNeto: number;
  impIVA: number;
  iva?: Array<{ Id: number; BaseImp: number; Importe: number }>;
}

/**
 * Calcula los importes netos e IVA (21% incluido en precio final) para AFIP.
 * En Factura C (Monotributo) no se discrimina IVA ni se envía el array `Iva`.
 */
export function calcularImportesAfip(
  total: number,
  tipoComprobante: TipoComprobanteAfip,
): ImportesAfip {
  const impTotal = round2(total);
  if (impTotal <= 0 || !Number.isFinite(impTotal)) {
    throw new Error("El importe total de la venta debe ser mayor a cero para facturar");
  }

  if (tipoComprobante === 11) {
    return {
      impTotal,
      impNeto: impTotal,
      impIVA: 0,
      iva: undefined,
    };
  }

  // Factura A (1) o B (6): los precios del kiosco son finales (IVA 21% incluido).
  const impNeto = round2(impTotal / 1.21);
  const impIVA = round2(impTotal - impNeto);
  return {
    impTotal,
    impNeto,
    impIVA,
    iva: [
      {
        Id: 5, // 21%
        BaseImp: impNeto,
        Importe: impIVA,
      },
    ],
  };
}

export function fechaHoyArgentina(): { iso: string; afipInt: number } {
  const iso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return {
    iso,
    afipInt: Number(iso.replace(/-/g, "")),
  };
}

export function normalizarFechaCae(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const digits = s.replace(/\D/g, "");
  if (/^\d{8}$/.test(digits)) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  }
  return null;
}

function utf8ToBase64(str: string): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(str, "utf8").toString("base64");
  }
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export interface QrAfipParams {
  fecha: string;
  cuit: string | number;
  ptoVta: number;
  tipoCmp: number;
  nroCmp: number;
  importe: number;
  moneda?: string;
  ctz?: number;
  tipoDocRec: number;
  nroDocRec: number | string;
  tipoCodAut?: "E" | "A";
  codAut: string | number;
}

/**
 * Construye la URL oficial del código QR de AFIP / ARCA:
 * `https://www.arca.gob.ar/fe/qr/?p=<base64_json>`
 */
export function construirQrAfipUrl(params: QrAfipParams): string {
  const cuitNum = Number(limpiarDigitos(params.cuit));
  const nroDocNum = Number(limpiarDigitos(params.nroDocRec) || "0");
  const codAutDigits = limpiarDigitos(params.codAut);
  const codAutNum = Number(codAutDigits);

  const payload = {
    ver: 1,
    fecha: params.fecha,
    cuit: cuitNum,
    ptoVta: Number(params.ptoVta),
    tipoCmp: Number(params.tipoCmp),
    nroCmp: Number(params.nroCmp),
    importe: round2(params.importe),
    moneda: params.moneda ?? "PES",
    ctz: params.ctz ?? 1,
    tipoDocRec: Number(params.tipoDocRec),
    nroDocRec: nroDocNum,
    tipoCodAut: params.tipoCodAut ?? "E",
    codAut: Number.isSafeInteger(codAutNum) ? codAutNum : codAutDigits,
  };

  const json = JSON.stringify(payload);
  const base64 = utf8ToBase64(json);
  return `https://www.arca.gob.ar/fe/qr/?p=${base64}`;
}

export function normalizarPem(text: string): string {
  return text.replace(/\r\n/g, "\n").trim() + "\n";
}

export function esCertPemValido(text: string): boolean {
  const n = text.trim();
  return /-----BEGIN CERTIFICATE-----[\s\S]+-----END CERTIFICATE-----/.test(n);
}

export function esKeyPemValida(text: string): boolean {
  const n = text.trim();
  return /-----BEGIN ([A-Z0-9 ]*PRIVATE KEY)-----[\s\S]+-----END \1-----/.test(n);
}
