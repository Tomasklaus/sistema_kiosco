"use client";

import type { ComboConDetalle, MetodoPago, ProductoUI, UnidadVenta } from "@/types";

export interface CachedCatalog {
  tenant_id: string;
  productos: ProductoUI[];
  combos?: ComboConDetalle[];
  categorias: { id: string; nombre: string }[];
  clientes: { id: string; nombre: string }[];
  turno_abierto: boolean;
  updated_at: string;
}

export interface OfflineSaleItem {
  producto_id: string;
  combo_id?: string | null;
  es_combo?: boolean;
  combo_items?: { producto_id: string; nombre: string; cantidad: number; unidad_venta?: UnidadVenta }[];
  cantidad: number;
  nombre_producto: string;
  precio_unitario: number;
  subtotal: number;
}

export type OfflineSaleStatus = "pending" | "syncing" | "error";

export interface OfflineSaleRecord {
  idempotency_key: string;
  tenant_id: string;
  usuario_id: string;
  created_at: string;
  items: OfflineSaleItem[];
  metodo_pago: MetodoPago;
  monto_recibido: number | null;
  vuelto: number | null;
  cliente_id: string | null;
  total_estimado: number;
  status: OfflineSaleStatus;
  attempts: number;
  last_error: string | null;
  last_attempt_at: string | null;
}

const DB_NAME = "mikioskostock_offline_v1";
const DB_VERSION = 1;
const STORE_CATALOG = "catalog_cache";
const STORE_QUEUE = "offline_sales_queue";
const LS_CATALOG_PREFIX = "mikioskostock_catalog_";
const LS_QUEUE_KEY = "mikioskostock_offline_sales_queue";
const BROADCAST_CHANNEL = "mikioskostock_offline_sync";

let dbPromise: Promise<IDBDatabase> | null = null;

function isBrowser(): boolean {
  return typeof window !== "undefined";
}

function notifyQueueUpdated(tenantId?: string): void {
  if (!isBrowser() || typeof BroadcastChannel === "undefined") return;
  try {
    const ch = new BroadcastChannel(BROADCAST_CHANNEL);
    ch.postMessage({ type: "queue_updated", tenantId: tenantId ?? null });
    ch.close();
  } catch {
    // BroadcastChannel puede fallar en entornos restringidos; ignorar silenciosamente.
  }
}

export function subscribeOfflineSyncBroadcast(callback: () => void): () => void {
  if (!isBrowser() || typeof BroadcastChannel === "undefined") return () => {};
  try {
    const ch = new BroadcastChannel(BROADCAST_CHANNEL);
    const handler = () => callback();
    ch.addEventListener("message", handler);
    return () => {
      ch.removeEventListener("message", handler);
      ch.close();
    };
  } catch {
    return () => {};
  }
}

function openDB(): Promise<IDBDatabase> {
  if (!isBrowser() || !("indexedDB" in window)) {
    return Promise.reject(new Error("IndexedDB no disponible"));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CATALOG)) {
          db.createObjectStore(STORE_CATALOG, { keyPath: "tenant_id" });
        }
        if (!db.objectStoreNames.contains(STORE_QUEUE)) {
          const queueStore = db.createObjectStore(STORE_QUEUE, { keyPath: "idempotency_key" });
          queueStore.createIndex("by_tenant", "tenant_id", { unique: false });
          queueStore.createIndex("by_tenant_created_at", ["tenant_id", "created_at"], {
            unique: false,
          });
        }
      };

      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      req.onerror = () => {
        dbPromise = null;
        reject(req.error ?? new Error("No se pudo abrir IndexedDB"));
      };
    } catch (err) {
      dbPromise = null;
      reject(err);
    }
  });

  return dbPromise;
}

function readLocalStorageQueue(): OfflineSaleRecord[] {
  if (!isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(LS_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineSaleRecord[]) : [];
  } catch {
    return [];
  }
}

function writeLocalStorageQueue(records: OfflineSaleRecord[]): void {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(LS_QUEUE_KEY, JSON.stringify(records));
  } catch {
    // Cuota agotada o almacenamiento bloqueado.
  }
}

function sortFifo(records: OfflineSaleRecord[]): OfflineSaleRecord[] {
  return [...records].sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export async function saveCatalogCache(catalog: CachedCatalog): Promise<void> {
  if (!isBrowser() || !catalog.tenant_id) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CATALOG, "readwrite");
      tx.objectStore(STORE_CATALOG).put(catalog);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return;
  } catch {
    try {
      window.localStorage.setItem(`${LS_CATALOG_PREFIX}${catalog.tenant_id}`, JSON.stringify(catalog));
    } catch {
      // Sin almacenamiento disponible.
    }
  }
}

export async function getCatalogCache(tenantId: string): Promise<CachedCatalog | null> {
  if (!isBrowser() || !tenantId) return null;
  try {
    const db = await openDB();
    const row = await new Promise<CachedCatalog | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_CATALOG, "readonly");
      const req = tx.objectStore(STORE_CATALOG).get(tenantId);
      req.onsuccess = () => resolve(req.result as CachedCatalog | undefined);
      req.onerror = () => reject(req.error);
    });
    if (row) return row;
  } catch {
    // Fallback a localStorage abajo.
  }

  try {
    const raw = window.localStorage.getItem(`${LS_CATALOG_PREFIX}${tenantId}`);
    if (!raw) return null;
    return JSON.parse(raw) as CachedCatalog;
  } catch {
    return null;
  }
}

export async function enqueueOfflineSale(sale: OfflineSaleRecord): Promise<void> {
  if (!isBrowser()) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, "readwrite");
      tx.objectStore(STORE_QUEUE).put(sale);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    notifyQueueUpdated(sale.tenant_id);
    return;
  } catch {
    const queue = readLocalStorageQueue().filter(
      (item) => item.idempotency_key !== sale.idempotency_key,
    );
    queue.push(sale);
    writeLocalStorageQueue(sortFifo(queue));
    notifyQueueUpdated(sale.tenant_id);
  }
}

export async function listOfflineSales(tenantId: string): Promise<OfflineSaleRecord[]> {
  if (!isBrowser() || !tenantId) return [];
  try {
    const db = await openDB();
    const rows = await new Promise<OfflineSaleRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, "readonly");
      const store = tx.objectStore(STORE_QUEUE);
      const index = store.index("by_tenant");
      const req = index.getAll(IDBKeyRange.only(tenantId));
      req.onsuccess = () => resolve((req.result as OfflineSaleRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    return sortFifo(rows);
  } catch {
    return sortFifo(readLocalStorageQueue().filter((r) => r.tenant_id === tenantId));
  }
}

export async function updateOfflineSale(
  idempotencyKey: string,
  patch: Partial<OfflineSaleRecord>,
): Promise<OfflineSaleRecord | null> {
  if (!isBrowser() || !idempotencyKey) return null;
  try {
    const db = await openDB();
    const updated = await new Promise<OfflineSaleRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, "readwrite");
      const store = tx.objectStore(STORE_QUEUE);
      const getReq = store.get(idempotencyKey);
      getReq.onsuccess = () => {
        const current = getReq.result as OfflineSaleRecord | undefined;
        if (!current) {
          resolve(null);
          return;
        }
        const next: OfflineSaleRecord = { ...current, ...patch };
        store.put(next);
        tx.oncomplete = () => resolve(next);
      };
      getReq.onerror = () => reject(getReq.error);
      tx.onerror = () => reject(tx.error);
    });
    if (updated) notifyQueueUpdated(updated.tenant_id);
    return updated;
  } catch {
    const queue = readLocalStorageQueue();
    const idx = queue.findIndex((r) => r.idempotency_key === idempotencyKey);
    if (idx === -1) return null;
    const next = { ...queue[idx], ...patch };
    queue[idx] = next;
    writeLocalStorageQueue(queue);
    notifyQueueUpdated(next.tenant_id);
    return next;
  }
}

export async function removeOfflineSale(idempotencyKey: string, tenantId?: string): Promise<void> {
  if (!isBrowser() || !idempotencyKey) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, "readwrite");
      tx.objectStore(STORE_QUEUE).delete(idempotencyKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    notifyQueueUpdated(tenantId);
    return;
  } catch {
    const queue = readLocalStorageQueue().filter((r) => r.idempotency_key !== idempotencyKey);
    writeLocalStorageQueue(queue);
    notifyQueueUpdated(tenantId);
  }
}
