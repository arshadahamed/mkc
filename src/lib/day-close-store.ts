import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { activeSandboxDataDir } from "@/lib/demo-context";

/**
 * Atomic JSON persistence for End-of-Day Counter Z-Report & Physical Cash Drawer Counts (`data/day-closes.json`).
 * Strictly local — never writes to BUSY SQL Server.
 */

export const LKR_DENOMS = [5000, 2000, 1000, 500, 100, 50, 20, 10] as const;

export interface DayCloseRecord {
  /** YYYY-MM-DD (unique key per business day) */
  date: string;
  openingFloat: number;
  /** Note denomination -> count */
  notes: Record<string, number>;
  coinsAmount: number;
  countedCash: number;
  expectedCash: number;
  variance: number;
  netSalesSnapshot: number;
  billsSnapshot: number;
  note: string;
  closedAt: string;
  closedBy: string;
}

async function dataDir() {
  return activeSandboxDataDir();
}

async function filePath() {
  return path.join(await dataDir(), "day-closes.json");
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

export function computeCountedCash(notes: Record<string, number>, coinsAmount: number): number {
  let sum = Math.max(0, Number(coinsAmount) || 0);
  for (const d of LKR_DENOMS) {
    const qty = Math.max(0, Math.floor(Number(notes[String(d)] ?? 0) || 0));
    sum += d * qty;
  }
  return Math.round(sum * 100) / 100;
}

export async function listDayCloses(): Promise<DayCloseRecord[]> {
  try {
    const raw = await fs.readFile(await filePath(), "utf8");
    if (!raw.trim()) return [];
    const parsed = JSON.parse(raw) as { closes?: DayCloseRecord[] };
    const list = Array.isArray(parsed.closes) ? parsed.closes : [];
    return list
      .filter((r) => r && typeof r.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date))
      .sort((a, b) => b.date.localeCompare(a.date));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

export async function saveDayClose(
  input: {
    date: string;
    openingFloat: number;
    notes: Record<string, number>;
    coinsAmount: number;
    expectedCash: number;
    netSalesSnapshot: number;
    billsSnapshot: number;
    note?: string;
  },
  by: string,
): Promise<DayCloseRecord> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
    throw new Error("Invalid close date (expected YYYY-MM-DD).");
  }
  const cleanNotes: Record<string, number> = {};
  for (const d of LKR_DENOMS) {
    cleanNotes[String(d)] = Math.max(0, Math.floor(Number(input.notes?.[String(d)] ?? 0) || 0));
  }
  const openingFloat = Math.max(0, Number(input.openingFloat) || 0);
  const coinsAmount = Math.max(0, Number(input.coinsAmount) || 0);
  const countedCash = computeCountedCash(cleanNotes, coinsAmount);
  const expectedCash = Math.round((Number(input.expectedCash) || 0) * 100) / 100;
  const variance = Math.round((countedCash - expectedCash) * 100) / 100;

  return serial(async () => {
    const existing = await listDayCloses();
    const record: DayCloseRecord = {
      date: input.date,
      openingFloat,
      notes: cleanNotes,
      coinsAmount,
      countedCash,
      expectedCash,
      variance,
      netSalesSnapshot: Math.round((Number(input.netSalesSnapshot) || 0) * 100) / 100,
      billsSnapshot: Math.max(0, Math.floor(Number(input.billsSnapshot) || 0)),
      note: (input.note ?? "").trim().slice(0, 400),
      closedAt: new Date().toISOString(),
      closedBy: by,
    };
    const next = [record, ...existing.filter((r) => r.date !== record.date)]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 400);
    const dest = await filePath();
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ closes: next }, null, 2), "utf8");
    await renameSafe(tmp, dest);
    return record;
  });
}

export async function deleteDayClose(dateIso: string): Promise<boolean> {
  return serial(async () => {
    const existing = await listDayCloses();
    const next = existing.filter((r) => r.date !== dateIso);
    if (next.length === existing.length) return false;
    const dest = await filePath();
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ closes: next }, null, 2), "utf8");
    await renameSafe(tmp, dest);
    return true;
  });
}
