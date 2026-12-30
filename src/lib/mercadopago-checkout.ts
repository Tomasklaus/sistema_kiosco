export const MP_REASON_MAX_LENGTH = 60;
export const MP_EXTERNAL_REF_MAX_LENGTH = 255;
export const MP_ITEM_TITLE_MAX_LENGTH = 60;
export const MP_ITEM_DESCRIPTION_MAX_LENGTH = 256;
export const PAYPAL_DESCRIPTION_MAX_LENGTH = 127;

const PLAN_DEFAULT = "Plan Pioneros";
const MOTIVO_DEFAULT = "renovacion";
const DESCRIPCION_LLAVE_EN_MANO =
  "Carga inicial de catálogo, configuración de lector de barras y capacitación en vivo.";

/**
 * Colapsa secuencias de whitespace (espacios, tabs, saltos de línea) a un solo espacio y recorta extremos.
 */
export function normalizarEspacios(texto: string): string {
  return texto.replace(/\s+/g, " ").trim();
}

function cortarSinPartirSurrogate(texto: string, maxLength: number): string {
  if (maxLength <= 0) return "";
  if (texto.length <= maxLength) return texto;
  let end = maxLength;
  const lastCode = texto.charCodeAt(end - 1);
  // Evita partir un par sustituto UTF-16 (ej. emojis) a la mitad.
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return texto.slice(0, end);
}

/**
 * Normaliza espacios y trunca el texto a un máximo de `maxLength` caracteres UTF-16
 * sin cortar pares sustitutos ni dejar espacios sobrantes al final.
 */
export function truncarTextoSeguro(texto: string, maxLength: number): string {
  const normalizado = normalizarEspacios(texto);
  if (normalizado.length <= maxLength) return normalizado;
  return cortarSinPartirSurrogate(normalizado, maxLength).trimEnd();
}

/**
 * Construye el campo `reason` de Mercado Pago `/preapproval` en formato corto
 * `MiKioskoStock - <Plan>`, garantizando máximo 60 caracteres.
 */
export function construirReasonSuscripcionMP(plan?: string): string {
  const planNormalizado = normalizarEspacios(plan ?? "") || PLAN_DEFAULT;
  return truncarTextoSeguro(`MiKioskoStock - ${planNormalizado}`, MP_REASON_MAX_LENGTH);
}

function sanitizarSegmentoRef(texto: string): string {
  return normalizarEspacios(texto).replace(/:/g, "-");
}

/**
 * Construye `external_reference` manteniendo `tenantId:userId` en los dos primeros
 * segmentos (compatible con el parser `split(":")` del webhook de Mercado Pago),
 * y agrega `motivo` y el nombre del comercio dentro del límite de 255 caracteres.
 */
export function construirExternalReferenceSuscripcionMP(params: {
  tenantId: string;
  userId: string;
  negocioNombre: string;
  motivo?: string;
}): string {
  const tenantId = sanitizarSegmentoRef(params.tenantId);
  const userId = sanitizarSegmentoRef(params.userId);
  const prefijo = `${tenantId}:${userId}`;

  if (prefijo.length >= MP_EXTERNAL_REF_MAX_LENGTH) {
    return cortarSinPartirSurrogate(prefijo, MP_EXTERNAL_REF_MAX_LENGTH).trimEnd();
  }

  const motivo = sanitizarSegmentoRef(params.motivo ?? "") || MOTIVO_DEFAULT;
  const nombre = sanitizarSegmentoRef(params.negocioNombre);

  const sufijoMotivo = `:${motivo}`;
  const disponibleTrasPrefijo = MP_EXTERNAL_REF_MAX_LENGTH - prefijo.length;
  if (sufijoMotivo.length >= disponibleTrasPrefijo) {
    return `${prefijo}${cortarSinPartirSurrogate(sufijoMotivo, disponibleTrasPrefijo).trimEnd()}`;
  }

  const baseConMotivo = `${prefijo}${sufijoMotivo}`;
  if (!nombre) return baseConMotivo;

  const disponibleNombre = MP_EXTERNAL_REF_MAX_LENGTH - baseConMotivo.length - 1;
  if (disponibleNombre <= 0) return baseConMotivo;

  const nombreTruncado = cortarSinPartirSurrogate(nombre, disponibleNombre).trimEnd();
  return nombreTruncado ? `${baseConMotivo}:${nombreTruncado}` : baseConMotivo;
}

/**
 * Construye el payload completo para `POST https://api.mercadopago.com/preapproval`.
 * Nota: `/preapproval` no admite campo `metadata`, por eso los datos largos e identificadores
 * se envían en `external_reference` respetando el límite de 255 caracteres.
 */
export function construirPayloadPreapprovalMP(params: {
  tenantId: string;
  userId: string;
  email: string;
  negocioNombre: string;
  baseUrl: string;
  precio: number;
  plan?: string;
  motivo?: string;
}) {
  return {
    reason: construirReasonSuscripcionMP(params.plan),
    external_reference: construirExternalReferenceSuscripcionMP({
      tenantId: params.tenantId,
      userId: params.userId,
      negocioNombre: params.negocioNombre,
      motivo: params.motivo,
    }),
    payer_email: params.email,
    auto_recurring: {
      frequency: 1,
      frequency_type: "months",
      transaction_amount: params.precio,
      currency_id: "ARS",
    },
    back_url: `${params.baseUrl}/configuracion?pago=mp_exito`,
    status: "pending",
  };
}

/**
 * Construye el payload completo para `POST https://api.mercadopago.com/checkout/preferences`
 * del servicio "Llave en Mano", con título corto y datos completos en `external_reference` y `metadata`.
 */
export function construirPayloadPreferenciaLlaveMP(params: {
  tenantId: string;
  userId: string;
  email: string;
  negocioNombre: string;
  baseUrl: string;
  precio: number;
}) {
  const tenantId = sanitizarSegmentoRef(params.tenantId);
  const userId = sanitizarSegmentoRef(params.userId);
  const externalRef = truncarTextoSeguro(
    `llave_en_mano:${tenantId}:${userId}`,
    MP_EXTERNAL_REF_MAX_LENGTH,
  );

  return {
    items: [
      {
        id: "llave_en_mano",
        title: truncarTextoSeguro("MiKioskoStock - Llave en Mano", MP_ITEM_TITLE_MAX_LENGTH),
        description: truncarTextoSeguro(
          DESCRIPCION_LLAVE_EN_MANO,
          MP_ITEM_DESCRIPTION_MAX_LENGTH,
        ),
        quantity: 1,
        currency_id: "ARS",
        unit_price: params.precio,
      },
    ],
    payer: { email: params.email },
    external_reference: externalRef,
    metadata: {
      tenant_id: params.tenantId,
      usuario_id: params.userId,
      negocio_nombre: truncarTextoSeguro(params.negocioNombre, 200),
      motivo: "llave_en_mano",
    },
    back_urls: {
      success: `${params.baseUrl}/configuracion?pago=llave_exito`,
      failure: `${params.baseUrl}/configuracion?pago=cancelado`,
      pending: `${params.baseUrl}/configuracion?pago=pendiente`,
    },
    auto_return: "approved",
    notification_url: `${params.baseUrl}/api/webhooks/mercadopago`,
  };
}

const EMAIL_SIMPLE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Normaliza y valida el e-mail del pagador para Mercado Pago.
 * Devuelve el e-mail en minúsculas sin espacios o `null` si no tiene formato válido.
 */
export function normalizarEmailPayerMP(email?: string | null): string | null {
  if (typeof email !== "string") return null;
  const normalizado = email.trim().toLowerCase();
  if (!normalizado || !EMAIL_SIMPLE_RE.test(normalizado)) return null;
  return normalizado;
}

/**
 * Extrae `tenantId` y `usuarioId` desde `external_reference` (formato `tenantId:userId`,
 * `tenantId:userId:motivo:nombre`, `llave_en_mano:tenantId:userId` o solo un UUID).
 */
export function parseExternalRefMP(raw: unknown): {
  esLlaveEnMano: boolean;
  tenantId: string | null;
  usuarioId: string | null;
} {
  if (typeof raw !== "string" || !raw.trim()) {
    return { esLlaveEnMano: false, tenantId: null, usuarioId: null };
  }
  const partes = raw.trim().split(":");
  if (partes[0] === "llave_en_mano") {
    return {
      esLlaveEnMano: true,
      tenantId: partes[1] ?? null,
      usuarioId: partes[2] ?? null,
    };
  }
  if (partes.length >= 2) {
    return {
      esLlaveEnMano: false,
      tenantId: partes[0] ?? null,
      usuarioId: partes[1] ?? null,
    };
  }
  return {
    esLlaveEnMano: false,
    tenantId: null,
    usuarioId: partes[0] ?? null,
  };
}
