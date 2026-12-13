/**
 * Client-side IndexedDB storage & search helper for the Offline Price List PWA Snapshot.
 * Strictly excludes purchase costs (server endpoint never sends them).
 */

export interface OfflinePriceItem {
  code: number;
  alias: string;
  name: string;
  nameSl: string | null;
  unit: string | null;
  altUnit: string | null;
  conv: number;
  salePrice: number;
  wholesalePrice: number;
  loosePrice: number;
  supplier: string | null;
  stock: number;
  deactivated?: boolean;
  blocked?: boolean;
}

export interface OfflinePriceSnapshot {
  companyName: string;
  capturedAt: string;
  itemCount: number;
  items: OfflinePriceItem[];
}

const DB_NAME = "mkc_offline_v1";
const STORE_NAME = "snapshots";
const SNAPSHOT_KEY = "price_list_latest";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this browser."));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open IndexedDB."));
  });
}

export async function saveOfflinePriceSnapshot(snapshot: OfflinePriceSnapshot): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(snapshot, SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Could not save offline snapshot."));
    });
  } finally {
    db.close();
  }
}

export async function loadOfflinePriceSnapshot(): Promise<OfflinePriceSnapshot | null> {
  const db = await openDb();
  try {
    return await new Promise<OfflinePriceSnapshot | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(SNAPSHOT_KEY);
      req.onsuccess = () => resolve((req.result as OfflinePriceSnapshot | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("Could not read offline snapshot."));
    });
  } finally {
    db.close();
  }
}

export async function clearOfflinePriceSnapshot(): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(SNAPSHOT_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Could not clear offline snapshot."));
    });
  } finally {
    db.close();
  }
}

/** Pure client-safe English + Sinhala (`nameSl`) + item-code filter for offline search. */
export function filterOfflineSnapshot(items: OfflinePriceItem[], queryText: string, limit = 80): OfflinePriceItem[] {
  const q = queryText.trim().toLocaleLowerCase();
  if (!q) return items.slice(0, limit);
  const terms = q.split(/\s+/).filter(Boolean);
  const out: OfflinePriceItem[] = [];
  for (const it of items) {
    const hay = `${it.name} ${it.nameSl ?? ""} ${it.alias} ${it.supplier ?? ""}`.toLocaleLowerCase();
    if (terms.every((t) => hay.includes(t))) {
      out.push(it);
      if (out.length >= limit) break;
    }
  }
  return out;
}
