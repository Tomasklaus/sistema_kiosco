import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const formatARS = (n: number) =>
  new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" }).format(n);

export const formatUSD = (n: number) =>
  `US$${new Intl.NumberFormat("es-AR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n)}`;

/**
 * Identificador único (UUID v4) para una operación que no debe aplicarse dos
 * veces (doble clic, reintento de red). `crypto.randomUUID` sólo existe en
 * contextos seguros (https / localhost): en una PC del local por IP se usa el
 * respaldo con `getRandomValues`.
 */
export function nuevoIdOperacion(): string {
  const c = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Lee un número escrito a mano (formato es-AR) sin redondearlo de más.
 *
 * - `"1.000"` → 1000 (punto como separador de miles), `"1,5"` → 1.5.
 * - `"2000"` → 2000; `""`, `"-"`, `"abc"` → null.
 *
 * Se usa en cantidades de stock y en montos de caja para que "2.000" nunca se
 * lea como 2 ni como 0, y para no aceptar valores negativos.
 */
export function parseNumero(valor: string | number | null | undefined): number | null {
  if (typeof valor === "number") return Number.isFinite(valor) ? valor : null;
  let texto = (valor ?? "").replace(/\s/g, "");
  if (!texto) return null;

  if (texto.includes(",")) {
    // Decimales con coma: el punto (si queda) es separador de miles.
    texto = texto.replace(/\./g, "").replace(",", ".");
  } else if (/\.\d{3}(\.|$)/.test(texto) || /^\d{1,3}(\.\d{3})+$/.test(texto)) {
    // "1.000" / "1.000.000": separadores de miles sin decimales.
    texto = texto.replace(/\./g, "");
  }

  const n = Number(texto);
  return Number.isFinite(n) ? n : null;
}

/** Igual que `parseNumero` pero nunca negativo y con `0` como valor por defecto. */
export function parseNumeroPositivo(valor: string | number | null | undefined): number {
  const n = parseNumero(valor);
  return n === null ? 0 : Math.max(0, n);
}

/** Redondea una cantidad a 3 decimales para eliminar ruido binario de punto flotante. */
export const redondearCantidad3 = (n: number): number => {
  if (!Number.isFinite(n)) return 0;
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
};

/** Muestra cantidades con separador de miles (es-AR) y hasta 3 decimales limpios. */
export const formatCantidad = (n: number) =>
  Number.isFinite(n)
    ? new Intl.NumberFormat("es-AR", { maximumFractionDigits: 3 }).format(redondearCantidad3(n))
    : "";

/**
 * Peso en kg con hasta 3 decimales y sufijo "kg" (es-AR): `0.35` → "0,35 kg".
 * Se usa en el POS, el ticket y el inventario de productos pesables.
 */
export const formatKg = (kg: number) =>
  Number.isFinite(kg) ? `${formatCantidad(kg)} kg` : "—";

/**
 * Cantidad lista para mostrar según el tipo de venta: `"3 u."` o `"0,35 kg"`.
 */
export const formatCantidadVenta = (cantidad: number, unidad: "unit" | "kg") =>
  unidad === "kg" ? formatKg(cantidad) : `${formatCantidad(cantidad)} u.`;

/**
 * Formatea una cantidad acumulada para rankings y resúmenes:
 * - Enteros por unidad: `"4"`
 * - Pesables o fraccionados: `"1,235 kg"` (hasta 3 decimales, es-AR)
 */
export const formatCantidadResumen = (cantidad: number, unidad?: "unit" | "kg"): string => {
  if (!Number.isFinite(cantidad)) return "0";
  const valor = redondearCantidad3(cantidad);
  const texto = formatCantidad(valor);
  const esPesableOFraccionado = unidad === "kg" || !Number.isInteger(valor);
  return esPesableOFraccionado ? `${texto} kg` : texto;
};

/**
 * Convierte gramos a kilos con 3 decimales (250 → 0.25) evitando las colas
 * binarias (0.1 + 0.2 ≠ 0.30000000000000004).
 */
export const gramosAKg = (gramos: number) =>
  Math.round((Number.isFinite(gramos) ? gramos : 0)) / 1000;

