import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { localDay } from "@/lib/format";
import { activeSandboxDataDir } from "@/lib/demo-context";

/**
 * Atomic JSON store for Live Delivery Dispatch Runs, Van Load Manifests & Driver POD / Collection Check-ins (`data/route-dispatches.json`).
 * Strictly local — never writes to BUSY SQL Server.
 */

export const DISPATCH_STATUSES = ["loading", "dispatched", "completed", "cancelled"] as const;
export type DispatchStatus = (typeof DISPATCH_STATUSES)[number];

export const STOP_DELIVERY_STATUSES = ["pending", "delivered", "partial", "failed"] as const;
export type StopDeliveryStatus = (typeof STOP_DELIVERY_STATUSES)[number];

export interface RouteDispatchStop {
  partyCode: number;
  partyName: string;
  order: number;
  town?: string;
  phone?: string;
  invoicesCount: number;
  invoiceTotal: number;
  invoiceNos: string[];
  balanceOwed: number;
  status: StopDeliveryStatus;
  cashCollected: number;
  chequeCollected: number;
  chequeNote?: string;
  podNote?: string;
  checkedInAt?: string;
  checkedInBy?: string;
}

export interface RouteDispatchLoadItem {
  itemCode: number;
  name: string;
  nameSl?: string | null;
  alias?: string;
  unit: string;
  totalQty: number;
  billCount: number;
  totalAmount: number;
}

export interface RouteDispatchRecord {
  id: string;
  dispatchNo: string;
  routeId: string;
  routeName: string;
  dispatchDate: string; // YYYY-MM-DD
  invoiceFrom: string;
  invoiceTo: string;
  driver?: string;
  vehicleNo?: string;
  status: DispatchStatus;
  stops: RouteDispatchStop[];
  loadItems: RouteDispatchLoadItem[];
  totalInvoiceValue: number;
  totalCashCollected: number;
  totalChequeCollected: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
}

async function dataDir() {
  return activeSandboxDataDir();
}

async function filePath() {
  return path.join(await dataDir(), "route-dispatches.json");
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

async function writeAtomic(dispatches: RouteDispatchRecord[]) {
  const dest = await filePath();
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify({ dispatches }, null, 2), "utf8");
  await renameSafe(tmp, dest);
}

function sumCollections(stops: RouteDispatchStop[]): { cash: number; cheque: number } {
  let cash = 0;
  let cheque = 0;
  for (const s of stops) {
    cash += Number(s.cashCollected) || 0;
    cheque += Number(s.chequeCollected) || 0;
  }
  return { cash: Math.round(cash * 100) / 100, cheque: Math.round(cheque * 100) / 100 };
}

export async function listDispatches(): Promise<RouteDispatchRecord[]> {
  try {
    const raw = await fs.readFile(await filePath(), "utf8");
    if (!raw.trim()) return [];
    const parsed = JSON.parse(raw) as { dispatches?: RouteDispatchRecord[] };
    return Array.isArray(parsed.dispatches)
      ? parsed.dispatches
          .filter((d) => d && typeof d.id === "string" && Array.isArray(d.stops))
          .sort((a, b) => b.dispatchDate.localeCompare(a.dispatchDate) || b.updatedAt.localeCompare(a.updatedAt))
      : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

export async function createDispatch(
  input: {
    routeId: string;
    routeName: string;
    dispatchDate: string;
    invoiceFrom: string;
    invoiceTo: string;
    driver?: string;
    vehicleNo?: string;
    stops: Omit<RouteDispatchStop, "status" | "cashCollected" | "chequeCollected">[];
    loadItems: RouteDispatchLoadItem[];
    totalInvoiceValue: number;
    notes?: string;
  },
  by: string,
): Promise<RouteDispatchRecord> {
  if (!input.routeName.trim()) throw new Error("Select a route to dispatch.");
  if (!Array.isArray(input.stops) || input.stops.length === 0) {
    throw new Error("A dispatch run must have at least one customer stop.");
  }

  const normalizedStops: RouteDispatchStop[] = input.stops.slice(0, 50).map((s, idx) => ({
    partyCode: Number(s.partyCode) || 0,
    partyName: String(s.partyName || `Customer #${s.partyCode}`).trim().slice(0, 140),
    order: idx + 1,
    town: s.town?.trim() ? s.town.trim().slice(0, 100) : undefined,
    phone: s.phone?.trim() ? s.phone.trim().slice(0, 40) : undefined,
    invoicesCount: Math.max(0, Math.floor(Number(s.invoicesCount) || 0)),
    invoiceTotal: Math.max(0, Math.round((Number(s.invoiceTotal) || 0) * 100) / 100),
    invoiceNos: Array.isArray(s.invoiceNos) ? s.invoiceNos.slice(0, 20).map((n) => String(n).slice(0, 32)) : [],
    balanceOwed: Math.max(0, Math.round((Number(s.balanceOwed) || 0) * 100) / 100),
    status: "pending",
    cashCollected: 0,
    chequeCollected: 0,
  }));

  const normalizedItems: RouteDispatchLoadItem[] = (input.loadItems ?? []).slice(0, 200).map((it) => ({
    itemCode: Number(it.itemCode) || 0,
    name: String(it.name || "Item").trim().slice(0, 140),
    nameSl: it.nameSl ? String(it.nameSl).trim().slice(0, 140) : null,
    alias: it.alias ? String(it.alias).trim().slice(0, 40) : undefined,
    unit: String(it.unit || "Unit").trim().slice(0, 24),
    totalQty: Math.round((Number(it.totalQty) || 0) * 1000) / 1000,
    billCount: Math.max(0, Math.floor(Number(it.billCount) || 0)),
    totalAmount: Math.round((Number(it.totalAmount) || 0) * 100) / 100,
  }));

  return serial(async () => {
    const existing = await listDispatches();
    const year = new Date().getFullYear();
    const prefix = `DSP-${year}-`;
    let maxSeq = 0;
    for (const d of existing) {
      if (d.dispatchNo.startsWith(prefix)) {
        const n = Number(d.dispatchNo.slice(prefix.length));
        if (Number.isInteger(n) && n > maxSeq) maxSeq = n;
      }
    }
    const dispatchNo = `${prefix}${String(maxSeq + 1).padStart(4, "0")}`;
    const now = new Date().toISOString();
    const dayFallback = localDay();

    const record: RouteDispatchRecord = {
      id: randomUUID(),
      dispatchNo,
      routeId: input.routeId.slice(0, 64),
      routeName: input.routeName.trim().slice(0, 120),
      dispatchDate: /^\d{4}-\d{2}-\d{2}$/.test(input.dispatchDate) ? input.dispatchDate : dayFallback,
      invoiceFrom: /^\d{4}-\d{2}-\d{2}$/.test(input.invoiceFrom) ? input.invoiceFrom : dayFallback,
      invoiceTo: /^\d{4}-\d{2}-\d{2}$/.test(input.invoiceTo) ? input.invoiceTo : dayFallback,
      driver: input.driver?.trim() ? input.driver.trim().slice(0, 80) : undefined,
      vehicleNo: input.vehicleNo?.trim() ? input.vehicleNo.trim().slice(0, 32) : undefined,
      status: "loading",
      stops: normalizedStops,
      loadItems: normalizedItems,
      totalInvoiceValue: Math.round((Number(input.totalInvoiceValue) || 0) * 100) / 100,
      totalCashCollected: 0,
      totalChequeCollected: 0,
      notes: input.notes?.trim() ? input.notes.trim().slice(0, 400) : undefined,
      createdAt: now,
      updatedAt: now,
      createdBy: by,
      updatedBy: by,
    };

    const next = [record, ...existing].slice(0, 300);
    await writeAtomic(next);
    return record;
  });
}

export async function updateDispatchStop(
  dispatchId: string,
  partyCode: number,
  patch: {
    status?: StopDeliveryStatus;
    cashCollected?: number;
    chequeCollected?: number;
    chequeNote?: string;
    podNote?: string;
  },
  by: string,
): Promise<RouteDispatchRecord | null> {
  return serial(async () => {
    const existing = await listDispatches();
    const idx = existing.findIndex((d) => d.id === dispatchId);
    if (idx === -1) return null;

    const target = existing[idx]!;
    const now = new Date().toISOString();
    let foundStop = false;
    const stops = target.stops.map((s) => {
      if (s.partyCode !== partyCode) return s;
      foundStop = true;
      const nextStatus =
        patch.status && STOP_DELIVERY_STATUSES.includes(patch.status) ? patch.status : s.status;
      return {
        ...s,
        status: nextStatus,
        cashCollected:
          patch.cashCollected !== undefined ? Math.max(0, Math.round((Number(patch.cashCollected) || 0) * 100) / 100) : s.cashCollected,
        chequeCollected:
          patch.chequeCollected !== undefined ? Math.max(0, Math.round((Number(patch.chequeCollected) || 0) * 100) / 100) : s.chequeCollected,
        chequeNote: patch.chequeNote !== undefined ? patch.chequeNote.trim().slice(0, 120) || undefined : s.chequeNote,
        podNote: patch.podNote !== undefined ? patch.podNote.trim().slice(0, 200) || undefined : s.podNote,
        checkedInAt: now,
        checkedInBy: by,
      };
    });
    if (!foundStop) return null;

    const totals = sumCollections(stops);
    const updated: RouteDispatchRecord = {
      ...target,
      stops,
      totalCashCollected: totals.cash,
      totalChequeCollected: totals.cheque,
      updatedAt: now,
      updatedBy: by,
    };
    const next = [...existing];
    next[idx] = updated;
    await writeAtomic(next);
    return updated;
  });
}

export async function updateDispatchStatus(
  dispatchId: string,
  status: DispatchStatus,
  by: string,
): Promise<RouteDispatchRecord | null> {
  if (!DISPATCH_STATUSES.includes(status)) throw new Error("Invalid dispatch status.");
  return serial(async () => {
    const existing = await listDispatches();
    const idx = existing.findIndex((d) => d.id === dispatchId);
    if (idx === -1) return null;
    const updated: RouteDispatchRecord = {
      ...existing[idx]!,
      status,
      updatedAt: new Date().toISOString(),
      updatedBy: by,
    };
    const next = [...existing];
    next[idx] = updated;
    await writeAtomic(next);
    return updated;
  });
}

export async function deleteDispatch(dispatchId: string): Promise<boolean> {
  return serial(async () => {
    const existing = await listDispatches();
    const next = existing.filter((d) => d.id !== dispatchId);
    if (next.length === existing.length) return false;
    await writeAtomic(next);
    return true;
  });
}
