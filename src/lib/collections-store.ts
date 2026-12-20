import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { activeSandboxDataDir } from "@/lib/demo-context";

/**
 * Atomic JSON stores under `data/` for:
 *  1. `collections-crm.json` — Customer payment call/WhatsApp logs, promises-to-pay, and local WhatsApp phone overrides.
 *  2. `cheque-tracker.json`  — Physical deposit/cleared/bounced tracking & date/bank overrides for BUSY `CHQ IN HAND` cheques.
 *
 * Strictly separate from BUSY SQL Server (zero database writes).
 */

export const FOLLOWUP_OUTCOMES = ["promised", "whatsapp", "called", "visited", "disputed", "no_answer"] as const;
export type FollowUpOutcome = (typeof FOLLOWUP_OUTCOMES)[number];

export interface CollectionFollowUp {
  id: string;
  partyCode: number;
  partyName: string;
  outcome: FollowUpOutcome;
  note: string;
  promisedAmount?: number | null;
  promisedDate?: string | null; // YYYY-MM-DD
  nextFollowUpDate?: string | null; // YYYY-MM-DD
  createdAt: string;
  by: string;
}

export interface CollectionsCrmData {
  followUps: CollectionFollowUp[];
  /** partyCode (string) -> saved Sri Lanka WhatsApp/mobile number override */
  phoneOverrides: Record<string, string>;
}

export const CHEQUE_STATUSES = ["in_hand", "deposited", "cleared", "bounced"] as const;
export type ChequeStatus = (typeof CHEQUE_STATUSES)[number];

export interface ChequeTrackRecord {
  entryKey: string;
  vchCode: number;
  status: ChequeStatus;
  bankOverride?: string;
  chequeNoOverride?: string;
  maturityDateOverride?: string; // YYYY-MM-DD
  depositBank?: string;
  note?: string;
  updatedAt: string;
  updatedBy: string;
}

export interface ChequeTrackerData {
  records: Record<string, ChequeTrackRecord>;
}

async function dataDir() {
  return activeSandboxDataDir();
}

async function crmFile() {
  return path.join(await dataDir(), "collections-crm.json");
}

async function chequeFile() {
  return path.join(await dataDir(), "cheque-tracker.json");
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

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(file, "utf8");
    if (!raw.trim()) return structuredClone(fallback);
    return JSON.parse(raw) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return structuredClone(fallback);
    throw err;
  }
}

async function writeJson(file: string, value: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2), "utf8");
  await renameSafe(tmp, file);
}

function cleanIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

// ---------- Collections CRM CRUD ----------

export async function getCollectionsCrm(): Promise<CollectionsCrmData> {
  const raw = await readJson<Partial<CollectionsCrmData>>(await crmFile(), {});
  const followUps: CollectionFollowUp[] = Array.isArray(raw.followUps)
    ? raw.followUps
        .filter((f) => f && typeof f.id === "string" && Number.isInteger(Number(f.partyCode)))
        .map((f) => ({
          id: String(f.id),
          partyCode: Number(f.partyCode),
          partyName: String(f.partyName || `Customer #${f.partyCode}`).slice(0, 140),
          outcome: FOLLOWUP_OUTCOMES.includes(f.outcome as FollowUpOutcome) ? (f.outcome as FollowUpOutcome) : "called",
          note: String(f.note || "").slice(0, 500),
          promisedAmount: typeof f.promisedAmount === "number" && Number.isFinite(f.promisedAmount) && f.promisedAmount > 0 ? f.promisedAmount : null,
          promisedDate: cleanIsoDate(f.promisedDate),
          nextFollowUpDate: cleanIsoDate(f.nextFollowUpDate),
          createdAt: String(f.createdAt || ""),
          by: String(f.by || "system"),
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    : [];

  const phoneOverrides: Record<string, string> = {};
  if (raw.phoneOverrides && typeof raw.phoneOverrides === "object") {
    for (const [k, v] of Object.entries(raw.phoneOverrides)) {
      if (/^\d+$/.test(k) && typeof v === "string" && v.trim()) {
        phoneOverrides[k] = v.trim().slice(0, 40);
      }
    }
  }
  return { followUps, phoneOverrides };
}

export async function addCollectionFollowUp(
  input: {
    partyCode: number;
    partyName: string;
    outcome: FollowUpOutcome;
    note: string;
    promisedAmount?: number | null;
    promisedDate?: string | null;
    nextFollowUpDate?: string | null;
  },
  by: string,
): Promise<CollectionFollowUp> {
  if (!Number.isInteger(input.partyCode) || input.partyCode <= 0) {
    throw new Error("Choose a valid customer.");
  }
  if (!FOLLOWUP_OUTCOMES.includes(input.outcome)) {
    throw new Error("Invalid follow-up outcome.");
  }
  const note = input.note.trim().slice(0, 500);
  if (!note && input.outcome !== "whatsapp") {
    throw new Error("Add a short note describing the call or promise.");
  }

  return serial(async () => {
    const data = await getCollectionsCrm();
    const entry: CollectionFollowUp = {
      id: randomUUID(),
      partyCode: input.partyCode,
      partyName: input.partyName.trim().slice(0, 140) || `Customer #${input.partyCode}`,
      outcome: input.outcome,
      note: note || "Sent WhatsApp payment reminder.",
      promisedAmount:
        typeof input.promisedAmount === "number" && Number.isFinite(input.promisedAmount) && input.promisedAmount > 0
          ? Math.round(input.promisedAmount * 100) / 100
          : null,
      promisedDate: cleanIsoDate(input.promisedDate),
      nextFollowUpDate: cleanIsoDate(input.nextFollowUpDate),
      createdAt: new Date().toISOString(),
      by,
    };
    const next = [entry, ...data.followUps].slice(0, 2000);
    await writeJson(await crmFile(), { ...data, followUps: next });
    return entry;
  });
}

export async function deleteCollectionFollowUp(id: string): Promise<boolean> {
  return serial(async () => {
    const data = await getCollectionsCrm();
    const next = data.followUps.filter((f) => f.id !== id);
    if (next.length === data.followUps.length) return false;
    await writeJson(await crmFile(), { ...data, followUps: next });
    return true;
  });
}

export async function saveCustomerPhoneOverride(partyCode: number, phone: string): Promise<string> {
  if (!Number.isInteger(partyCode) || partyCode <= 0) throw new Error("Invalid customer code.");
  const cleaned = phone.trim().slice(0, 40);
  return serial(async () => {
    const data = await getCollectionsCrm();
    const overrides = { ...data.phoneOverrides };
    if (cleaned) overrides[String(partyCode)] = cleaned;
    else delete overrides[String(partyCode)];
    await writeJson(await crmFile(), { ...data, phoneOverrides: overrides });
    return cleaned;
  });
}

// ---------- Cheque Tracker CRUD ----------

const SAFE_CHEQUE_KEY = /^[A-Za-z0-9:_-]{1,64}$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_CHEQUE_RECORDS = 2000;

export async function getChequeTracker(): Promise<ChequeTrackerData> {
  const raw = await readJson<Partial<ChequeTrackerData>>(await chequeFile(), {});
  const records: Record<string, ChequeTrackRecord> = {};
  if (raw.records && typeof raw.records === "object") {
    for (const [k, v] of Object.entries(raw.records)) {
      if (!SAFE_CHEQUE_KEY.test(k) || FORBIDDEN_KEYS.has(k) || !v || typeof v !== "object") continue;
      const rec = v as Partial<ChequeTrackRecord>;
      records[k] = {
        entryKey: k,
        vchCode: Number(rec.vchCode ?? 0),
        status: CHEQUE_STATUSES.includes(rec.status as ChequeStatus) ? (rec.status as ChequeStatus) : "in_hand",
        bankOverride: rec.bankOverride ? String(rec.bankOverride).trim().slice(0, 80) : undefined,
        chequeNoOverride: rec.chequeNoOverride ? String(rec.chequeNoOverride).trim().slice(0, 40) : undefined,
        maturityDateOverride: cleanIsoDate(rec.maturityDateOverride) ?? undefined,
        depositBank: rec.depositBank ? String(rec.depositBank).trim().slice(0, 80) : undefined,
        note: rec.note ? String(rec.note).trim().slice(0, 300) : undefined,
        updatedAt: String(rec.updatedAt || ""),
        updatedBy: String(rec.updatedBy || "system"),
      };
    }
  }
  return { records };
}

export async function upsertChequeTrack(
  input: {
    entryKey: string;
    vchCode: number;
    status: ChequeStatus;
    bankOverride?: string;
    chequeNoOverride?: string;
    maturityDateOverride?: string;
    depositBank?: string;
    note?: string;
  },
  by: string,
): Promise<ChequeTrackRecord> {
  const key = input.entryKey.trim().slice(0, 64);
  if (!key || !SAFE_CHEQUE_KEY.test(key) || FORBIDDEN_KEYS.has(key) || !Number.isInteger(input.vchCode) || input.vchCode <= 0) {
    throw new Error("Invalid cheque entry identifier.");
  }
  if (!CHEQUE_STATUSES.includes(input.status)) {
    throw new Error("Invalid cheque status.");
  }

  return serial(async () => {
    const data = await getChequeTracker();
    const record: ChequeTrackRecord = {
      entryKey: key,
      vchCode: input.vchCode,
      status: input.status,
      bankOverride: input.bankOverride?.trim() ? input.bankOverride.trim().slice(0, 80) : undefined,
      chequeNoOverride: input.chequeNoOverride?.trim() ? input.chequeNoOverride.trim().slice(0, 40) : undefined,
      maturityDateOverride: cleanIsoDate(input.maturityDateOverride) ?? undefined,
      depositBank: input.depositBank?.trim() ? input.depositBank.trim().slice(0, 80) : undefined,
      note: input.note?.trim() ? input.note.trim().slice(0, 300) : undefined,
      updatedAt: new Date().toISOString(),
      updatedBy: by,
    };
    const merged: Record<string, ChequeTrackRecord> = { ...data.records, [key]: record };
    const entries = Object.entries(merged);
    const bounded =
      entries.length > MAX_CHEQUE_RECORDS
        ? Object.fromEntries(
            entries
              .sort((a, b) => b[1].updatedAt.localeCompare(a[1].updatedAt))
              .slice(0, MAX_CHEQUE_RECORDS),
          )
        : merged;
    await writeJson(await chequeFile(), { records: bounded });
    return record;
  });
}
