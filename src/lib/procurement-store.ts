import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { activeSandboxDataDir } from "@/lib/demo-context";

/**
 * Atomic JSON stores for Smart Procurement & Supplier Hub:
 *  - `data/supplier-contacts.json` (supplier rep name, WhatsApp phone, email, lead time — since 92/93 suppliers in BUSY lack phone numbers)
 *  - `data/purchase-orders.json` (sequential `PO-YYYY-####` purchase orders generated from Auto-Reorder Engine)
 * Strictly local — never modifies BUSY SQL Server.
 */

export interface SupplierContactRecord {
  supplierCode: number;
  supplierName: string;
  repName?: string;
  phone?: string;
  email?: string;
  leadTimeDays?: number;
  paymentTerms?: string;
  note?: string;
  updatedAt: string;
  updatedBy: string;
}

export const PO_STATUSES = ["draft", "sent", "received", "cancelled"] as const;
export type PoStatus = (typeof PO_STATUSES)[number];

export interface PurchaseOrderLine {
  itemCode: number;
  name: string;
  alias?: string;
  unit: string;
  qty: number;
  estUnitCost: number;
  estTotal: number;
  stockAtOrder?: number;
}

export interface PurchaseOrderRecord {
  id: string;
  poNo: string;
  supplierCode: number;
  supplierName: string;
  supplierPhone?: string;
  repName?: string;
  expectedDate?: string; // YYYY-MM-DD
  status: PoStatus;
  items: PurchaseOrderLine[];
  totalEst: number;
  note?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
}

async function dataDir() {
  return activeSandboxDataDir();
}

async function contactsPath() {
  return path.join(await dataDir(), "supplier-contacts.json");
}

async function posPath() {
  return path.join(await dataDir(), "purchase-orders.json");
}

let writeChain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => undefined);
  return next;
}

async function renameSafe(src: string, dest: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await fs.rename(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if ((code === "EPERM" || code === "EBUSY" || code === "EACCES") && attempt < 3) {
        await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
        continue;
      }
      await fs.rm(src, { force: true }).catch(() => undefined);
      throw err;
    }
  }
}

async function writeAtomic(file: string, data: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
  await renameSafe(tmp, file);
}

/* ---------- Supplier Contacts ---------- */

export async function listSupplierContacts(): Promise<Record<number, SupplierContactRecord>> {
  try {
    const raw = await fs.readFile(await contactsPath(), "utf8");
    if (!raw.trim()) return {};
    const parsed = JSON.parse(raw) as { contacts?: Record<string, SupplierContactRecord> };
    const out: Record<number, SupplierContactRecord> = {};
    if (parsed.contacts && typeof parsed.contacts === "object") {
      for (const [k, v] of Object.entries(parsed.contacts)) {
        const code = Number(k);
        if (Number.isInteger(code) && code > 0 && v) out[code] = { ...v, supplierCode: code };
      }
    }
    return out;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
}

export async function upsertSupplierContact(
  input: {
    supplierCode: number;
    supplierName: string;
    repName?: string;
    phone?: string;
    email?: string;
    leadTimeDays?: number | null;
    paymentTerms?: string;
    note?: string;
  },
  by: string,
): Promise<SupplierContactRecord> {
  const supplierCode = Math.floor(Number(input.supplierCode));
  if (!Number.isInteger(supplierCode) || supplierCode <= 0) {
    throw new Error("Invalid supplier code.");
  }

  return serial(async () => {
    const map = await listSupplierContacts();
    const lead =
      input.leadTimeDays !== null && input.leadTimeDays !== undefined && Number.isFinite(Number(input.leadTimeDays))
        ? Math.max(0, Math.min(180, Math.round(Number(input.leadTimeDays))))
        : undefined;
    const record: SupplierContactRecord = {
      supplierCode,
      supplierName: input.supplierName.trim().slice(0, 140),
      repName: input.repName?.trim() ? input.repName.trim().slice(0, 100) : undefined,
      phone: input.phone?.trim() ? input.phone.trim().slice(0, 40) : undefined,
      email: input.email?.trim() ? input.email.trim().slice(0, 120) : undefined,
      leadTimeDays: lead,
      paymentTerms: input.paymentTerms?.trim() ? input.paymentTerms.trim().slice(0, 80) : undefined,
      note: input.note?.trim() ? input.note.trim().slice(0, 400) : undefined,
      updatedAt: new Date().toISOString(),
      updatedBy: by,
    };
    map[supplierCode] = record;
    await writeAtomic(await contactsPath(), { contacts: map });
    return record;
  });
}

/* ---------- Purchase Orders ---------- */

export async function listPurchaseOrders(): Promise<PurchaseOrderRecord[]> {
  try {
    const raw = await fs.readFile(await posPath(), "utf8");
    if (!raw.trim()) return [];
    const parsed = JSON.parse(raw) as { orders?: PurchaseOrderRecord[] };
    return Array.isArray(parsed.orders)
      ? parsed.orders
          .filter((o) => o && typeof o.id === "string" && Array.isArray(o.items))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

export async function createPurchaseOrder(
  input: {
    supplierCode: number;
    supplierName: string;
    supplierPhone?: string;
    repName?: string;
    expectedDate?: string;
    status?: PoStatus;
    items: PurchaseOrderLine[];
    note?: string;
  },
  by: string,
): Promise<PurchaseOrderRecord> {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error("Select at least one product to generate a purchase order.");
  }

  const lines: PurchaseOrderLine[] = [];
  let totalEst = 0;
  for (const raw of input.items.slice(0, 150)) {
    const q = Math.max(0.01, Math.min(100_000, Number(raw.qty) || 0));
    const cost = Math.max(0, Number(raw.estUnitCost) || 0);
    const estTotal = Math.round(q * cost * 100) / 100;
    totalEst += estTotal;
    lines.push({
      itemCode: Number(raw.itemCode) || 0,
      name: String(raw.name || "Item").trim().slice(0, 140),
      alias: raw.alias ? String(raw.alias).trim().slice(0, 40) : undefined,
      unit: String(raw.unit || "Unit").trim().slice(0, 24),
      qty: Math.round(q * 1000) / 1000,
      estUnitCost: Math.round(cost * 100) / 100,
      estTotal,
      stockAtOrder: typeof raw.stockAtOrder === "number" && Number.isFinite(raw.stockAtOrder) ? raw.stockAtOrder : undefined,
    });
  }
  totalEst = Math.round(totalEst * 100) / 100;

  return serial(async () => {
    const existing = await listPurchaseOrders();
    const year = new Date().getFullYear();
    const prefix = `PO-${year}-`;
    let maxSeq = 0;
    for (const o of existing) {
      if (o.poNo.startsWith(prefix)) {
        const n = Number(o.poNo.slice(prefix.length));
        if (Number.isInteger(n) && n > maxSeq) maxSeq = n;
      }
    }
    const poNo = `${prefix}${String(maxSeq + 1).padStart(4, "0")}`;
    const now = new Date().toISOString();

    const record: PurchaseOrderRecord = {
      id: randomUUID(),
      poNo,
      supplierCode: Math.max(0, Math.floor(Number(input.supplierCode) || 0)),
      supplierName: input.supplierName.trim().slice(0, 140) || "Supplier",
      supplierPhone: input.supplierPhone?.trim() ? input.supplierPhone.trim().slice(0, 40) : undefined,
      repName: input.repName?.trim() ? input.repName.trim().slice(0, 100) : undefined,
      expectedDate: input.expectedDate && /^\d{4}-\d{2}-\d{2}$/.test(input.expectedDate) ? input.expectedDate : undefined,
      status: PO_STATUSES.includes(input.status as PoStatus) ? (input.status as PoStatus) : "draft",
      items: lines,
      totalEst,
      note: input.note?.trim() ? input.note.trim().slice(0, 400) : undefined,
      createdAt: now,
      updatedAt: now,
      createdBy: by,
      updatedBy: by,
    };

    const next = [record, ...existing].slice(0, 500);
    await writeAtomic(await posPath(), { orders: next });
    return record;
  });
}

export async function updatePurchaseOrderStatus(id: string, status: PoStatus, by: string): Promise<PurchaseOrderRecord | null> {
  if (!PO_STATUSES.includes(status)) throw new Error("Invalid PO status.");
  return serial(async () => {
    const existing = await listPurchaseOrders();
    const idx = existing.findIndex((o) => o.id === id);
    if (idx === -1) return null;
    const updated: PurchaseOrderRecord = { ...existing[idx]!, status, updatedAt: new Date().toISOString(), updatedBy: by };
    const next = [...existing];
    next[idx] = updated;
    await writeAtomic(await posPath(), { orders: next });
    return updated;
  });
}

export async function deletePurchaseOrder(id: string): Promise<boolean> {
  return serial(async () => {
    const existing = await listPurchaseOrders();
    const next = existing.filter((o) => o.id !== id);
    if (next.length === existing.length) return false;
    await writeAtomic(await posPath(), { orders: next });
    return true;
  });
}
