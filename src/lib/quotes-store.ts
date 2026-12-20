import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { localDay } from "@/lib/format";
import { activeSandboxDataDir } from "@/lib/demo-context";

/**
 * Atomic JSON store for Multi-Item Counter Quotations & Pro-Forma Orders (`data/quotes.json`).
 * Strictly local — never writes to BUSY SQL Server.
 */

export const QUOTE_STATUSES = ["draft", "sent", "converted", "expired"] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export interface QuoteLineItem {
  itemCode: number;
  name: string;
  nameSl?: string | null;
  alias?: string;
  unit: string;
  isLoose: boolean;
  qty: number;
  listPrice: number;
  discPct: number;
  netRate: number;
  amount: number;
  stockSnapshot?: number;
}

export interface QuoteRecord {
  id: string;
  quoteNo: string;
  partyCode: number | null;
  customerName: string;
  customerPhone?: string;
  validUntil: string; // YYYY-MM-DD
  status: QuoteStatus;
  items: QuoteLineItem[];
  subtotal: number;
  discountTotal: number;
  grandTotal: number;
  note?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  updatedBy: string;
}

async function dataDir() {
  return activeSandboxDataDir();
}

async function filePath() {
  return path.join(await dataDir(), "quotes.json");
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

export async function listQuotes(): Promise<QuoteRecord[]> {
  try {
    const raw = await fs.readFile(await filePath(), "utf8");
    if (!raw.trim()) return [];
    const parsed = JSON.parse(raw) as { quotes?: QuoteRecord[] };
    return Array.isArray(parsed.quotes)
      ? parsed.quotes
          .filter((q) => q && typeof q.id === "string" && Array.isArray(q.items))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

function normalizeItems(items: QuoteLineItem[]): { lines: QuoteLineItem[]; subtotal: number; discountTotal: number; grandTotal: number } {
  const lines: QuoteLineItem[] = [];
  let subtotal = 0;
  let grandTotal = 0;

  for (const raw of items.slice(0, 80)) {
    const qty = Math.max(0.01, Math.min(100_000, Number(raw.qty) || 0));
    const listPrice = Math.max(0, Number(raw.listPrice) || 0);
    const discPct = Math.max(0, Math.min(100, Number(raw.discPct) || 0));
    const netRate = Math.round(listPrice * (1 - discPct / 100) * 100) / 100;
    const amount = Math.round(netRate * qty * 100) / 100;
    const lineList = Math.round(listPrice * qty * 100) / 100;
    subtotal += lineList;
    grandTotal += amount;
    lines.push({
      itemCode: Number(raw.itemCode) || 0,
      name: String(raw.name || "Item").trim().slice(0, 140),
      nameSl: raw.nameSl ? String(raw.nameSl).trim().slice(0, 140) : null,
      alias: raw.alias ? String(raw.alias).trim().slice(0, 40) : undefined,
      unit: String(raw.unit || "Unit").trim().slice(0, 24),
      isLoose: Boolean(raw.isLoose),
      qty: Math.round(qty * 1000) / 1000,
      listPrice: Math.round(listPrice * 100) / 100,
      discPct: Math.round(discPct * 100) / 100,
      netRate,
      amount,
      stockSnapshot: typeof raw.stockSnapshot === "number" && Number.isFinite(raw.stockSnapshot) ? raw.stockSnapshot : undefined,
    });
  }

  subtotal = Math.round(subtotal * 100) / 100;
  grandTotal = Math.round(grandTotal * 100) / 100;
  const discountTotal = Math.max(0, Math.round((subtotal - grandTotal) * 100) / 100);
  return { lines, subtotal, discountTotal, grandTotal };
}

export async function createQuote(
  input: {
    partyCode?: number | null;
    customerName: string;
    customerPhone?: string;
    validUntil?: string;
    status?: QuoteStatus;
    items: QuoteLineItem[];
    note?: string;
  },
  by: string,
): Promise<QuoteRecord> {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new Error("Add at least one product line to save a quotation.");
  }
  const { lines, subtotal, discountTotal, grandTotal } = normalizeItems(input.items);

  return serial(async () => {
    const existing = await listQuotes();
    const year = new Date().getFullYear();
    const prefix = `QT-${year}-`;
    let maxSeq = 0;
    for (const q of existing) {
      if (q.quoteNo.startsWith(prefix)) {
        const n = Number(q.quoteNo.slice(prefix.length));
        if (Number.isInteger(n) && n > maxSeq) maxSeq = n;
      }
    }
    const quoteNo = `${prefix}${String(maxSeq + 1).padStart(4, "0")}`;
    const now = new Date().toISOString();
    const defaultValid = localDay(new Date(Date.now() + 7 * 86_400_000));
    const validUntil = input.validUntil && /^\d{4}-\d{2}-\d{2}$/.test(input.validUntil) ? input.validUntil : defaultValid;

    const record: QuoteRecord = {
      id: randomUUID(),
      quoteNo,
      partyCode: input.partyCode && Number.isInteger(Number(input.partyCode)) && Number(input.partyCode) > 0 ? Number(input.partyCode) : null,
      customerName: input.customerName.trim().slice(0, 140) || "Walk-in Customer",
      customerPhone: input.customerPhone?.trim() ? input.customerPhone.trim().slice(0, 40) : undefined,
      validUntil,
      status: QUOTE_STATUSES.includes(input.status as QuoteStatus) ? (input.status as QuoteStatus) : "draft",
      items: lines,
      subtotal,
      discountTotal,
      grandTotal,
      note: input.note?.trim() ? input.note.trim().slice(0, 400) : undefined,
      createdAt: now,
      updatedAt: now,
      createdBy: by,
      updatedBy: by,
    };

    const next = [record, ...existing].slice(0, 500);
    const dest = await filePath();
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ quotes: next }, null, 2), "utf8");
    await renameSafe(tmp, dest);
    return record;
  });
}

export async function updateQuoteStatus(id: string, status: QuoteStatus, by: string): Promise<QuoteRecord | null> {
  if (!QUOTE_STATUSES.includes(status)) throw new Error("Invalid quote status.");
  return serial(async () => {
    const existing = await listQuotes();
    const idx = existing.findIndex((q) => q.id === id);
    if (idx === -1) return null;
    const updated: QuoteRecord = { ...existing[idx]!, status, updatedAt: new Date().toISOString(), updatedBy: by };
    const next = [...existing];
    next[idx] = updated;
    const dest = await filePath();
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ quotes: next }, null, 2), "utf8");
    await renameSafe(tmp, dest);
    return updated;
  });
}

export async function deleteQuote(id: string): Promise<boolean> {
  return serial(async () => {
    const existing = await listQuotes();
    const next = existing.filter((q) => q.id !== id);
    if (next.length === existing.length) return false;
    const dest = await filePath();
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ quotes: next }, null, 2), "utf8");
    await renameSafe(tmp, dest);
    return true;
  });
}
