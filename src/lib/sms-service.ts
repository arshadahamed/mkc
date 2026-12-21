import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { GROUP, VCH } from "@/lib/busy";
import { query } from "@/lib/db";
import { date as fmtDate, localDay, money } from "@/lib/format";
import { computeBusyTendered, computeSaleBalance } from "@/lib/live-sale-math";
import { getSettings, logActivity } from "@/lib/store";
import { activeSandboxDataDir, getActiveDemoContext } from "@/lib/demo-context";
import { isPrivateOrLoopbackHost } from "@/lib/net/private-address";
import {
  SMS_EVENT_MAP,
  hasUnfilledPlaceholders,
  measureSms,
  normalizeSriLankaSmsPhone,
  renderSmsTemplate,
  type SmsEventKey,
} from "@/lib/sms-templates";

/**
 * Reusable Text.lk v3 SMS Service, Atomic History & Deduplication Store (`data/sms-history.json`),
 * Sri Lanka Party Phone Resolver, and Read-Only BUSY Voucher SMS Watcher.
 *
 * Security & Reliability Guarantees:
 * - Strictly uses Text.lk API v3 (`POST ${TEXTLK_BASE_URL}/sms/send`) with `Authorization: Bearer <token>`.
 * - Never uses the legacy `/api/http/` query-string endpoint.
 * - Never exposes `TEXTLK_API_TOKEN` to client code, API payloads, history records, or error logs.
 * - Fire-and-forget safe: slow or failed SMS calls never throw into, delay, or roll back app saves.
 * - Deduplicated once per `(event, recordKey)` across double-clicks, refreshes, and restarts.
 * - Request timeout (`10s`) with ZERO automatic retries (prevents duplicate billing/messages after uncertain timeouts);
 *   administrators can trigger an explicit manual "Resend" on failed history rows.
 */

const DEFAULT_BASE_URL = "https://app.text.lk/api/v3";
const DEFAULT_SENDER_ID = "MKCTC";
const REQUEST_TIMEOUT_MS = 10_000;
const TEST_COOLDOWN_MS = 5_000;
const MAX_HISTORY_ENTRIES = 500;
const MAX_DEDUP_KEYS = 5_000;

export type SmsHistoryStatus = "sent" | "delivered" | "failed" | "skipped";
export type SmsHistoryEvent = SmsEventKey | "test";

export interface SmsHistoryEntry {
  id: string;
  createdAt: string;
  updatedAt: string;
  event: SmsHistoryEvent;
  eventLabel: string;
  recordKey: string;
  dedupKey: string | null;
  partyCode: number | null;
  partyName: string | null;
  rawPhone: string | null;
  /** Normalized `947XXXXXXXX` recipient when valid, or `null` when skipped. */
  recipient: string | null;
  senderId: string;
  message: string;
  encoding: "gsm7" | "unicode";
  length: number;
  parts: number;
  status: SmsHistoryStatus;
  /** Text.lk message ID (`data.uid` or `data.sms_id`). */
  providerId: string | null;
  providerStatus: string | null;
  error: string | null;
  triggeredBy: string;
  resendCount: number;
  lastResentAt?: string;
  checkedAt?: string;
}

export interface PublicSmsConnectionInfo {
  configured: boolean;
  senderId: string;
  baseUrl: string;
  baseUrlError: string | null;
}

interface SmsHistoryStoreFile {
  entries: SmsHistoryEntry[];
  dedupKeys: Record<string, string>;
  watermarks: {
    saleVchCode?: number;
    receiptVchCode?: number;
  };
  /** Automatic SMS handed to the gateway today (the daily spend cap, Settings > SMS). */
  daily?: { day: string; count: number };
}

/* ---------- Test Transport Injection & Process State ---------- */

type SmsFetchFn = typeof fetch;

const globalHolder = globalThis as unknown as {
  __mkcSmsFetchOverride?: SmsFetchFn | null;
  __mkcSmsInFlight?: Set<string>;
  __mkcSmsResendInFlight?: Set<string>;
  __mkcSmsLastTestAt?: number;
  __mkcSmsTimer?: ReturnType<typeof setInterval>;
  __mkcSmsTickBusy?: boolean;
};

const inFlightKeys = (globalHolder.__mkcSmsInFlight ??= new Set<string>());
const inFlightResends = (globalHolder.__mkcSmsResendInFlight ??= new Set<string>());

/** Allows automated tests to mock Text.lk HTTP calls without ever making real network requests. */
export function setSmsFetchForTests(fn: SmsFetchFn | null): void {
  globalHolder.__mkcSmsFetchOverride = fn;
}

/** Resets test cooldown and in-flight state in isolated unit tests. */
export function resetSmsTestStateForTests(): void {
  globalHolder.__mkcSmsLastTestAt = 0;
  inFlightKeys.clear();
  inFlightResends.clear();
}

function getFetch(): SmsFetchFn {
  return globalHolder.__mkcSmsFetchOverride ?? fetch;
}

/* ---------- Credentials, URL Validation & Token Redaction ---------- */

interface SmsEnvCredentials {
  token: string;
  senderId: string;
  baseUrl: string;
  baseUrlError: string | null;
}

export function validateTextLkBaseUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return "TEXTLK_BASE_URL cannot be empty.";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "TEXTLK_BASE_URL is not a valid URL.";
  }
  if (parsed.protocol !== "https:") {
    return "TEXTLK_BASE_URL must use https://.";
  }
  if (parsed.username || parsed.password) {
    return "TEXTLK_BASE_URL cannot contain embedded credentials.";
  }
  if (/\/api\/http(\/|$)/i.test(parsed.pathname)) {
    return "Text.lk HTTP query-string API (/api/http/) is blocked for security; use v3 (/api/v3).";
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    return "TEXTLK_BASE_URL cannot target localhost, private LAN, or link-local addresses.";
  }
  return null;
}

function readSmsCredentials(): SmsEnvCredentials {
  const token = (process.env.TEXTLK_API_TOKEN ?? "").trim();
  const senderId = (process.env.TEXTLK_SENDER_ID ?? "").trim() || DEFAULT_SENDER_ID;
  const baseUrl = ((process.env.TEXTLK_BASE_URL ?? "").trim() || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const baseUrlError = validateTextLkBaseUrl(baseUrl);
  return { token, senderId, baseUrl, baseUrlError };
}

/** Strips any occurrence of `TEXTLK_API_TOKEN` or `Bearer ...` tokens from error messages and logs. */
export function redactSmsSecrets(input: unknown): string {
  const raw = input instanceof Error ? input.message : String(input ?? "");
  const token = (process.env.TEXTLK_API_TOKEN ?? "").trim();
  let safe = raw.replace(/Bearer\s+[A-Za-z0-9._|~+-]+/gi, "Bearer [REDACTED]");
  if (token.length >= 4) {
    safe = safe.split(token).join("[REDACTED]");
    const encoded = encodeURIComponent(token);
    if (encoded !== token) {
      safe = safe.split(encoded).join("[REDACTED]");
    }
  }
  return safe.slice(0, 400);
}

/** Safe connection metadata for Admin UI (never includes `TEXTLK_API_TOKEN`). */
export function getPublicSmsConnectionInfo(): PublicSmsConnectionInfo {
  const creds = readSmsCredentials();
  return {
    configured: creds.token.length > 0 && !creds.baseUrlError,
    senderId: creds.senderId,
    baseUrl: creds.baseUrl,
    baseUrlError: creds.baseUrlError,
  };
}

/* ---------- Text.lk v3 REST Transport (`POST /sms/send` & `GET /sms/{uid}`) ---------- */

export type TextLkSendResult =
  | {
      ok: true;
      providerId: string;
      providerStatus: string | null;
      deliveryStatus: "sent" | "delivered";
    }
  | {
      ok: false;
      error: string;
    };

function extractTextLkDataObject(data: unknown): Record<string, unknown> | null {
  if (Array.isArray(data) && data.length > 0 && data[0] && typeof data[0] === "object") {
    return data[0] as Record<string, unknown>;
  }
  if (data && typeof data === "object" && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  return null;
}

/**
 * Calls Text.lk API v3 `POST ${baseUrl}/sms/send` with `type: "plain"`.
 * Handles both documented Text.lk success schemas:
 *  - `{ status: "success", data: { uid: "..." } }`
 *  - `{ status: true, data: { sms_id: "..." } }`
 * Treats anything else as a failure. Never auto-retries on timeout/network failure.
 */
export async function sendTextLkV3Sms(opts: {
  recipient: string;
  message: string;
  senderId?: string;
  timeoutMs?: number;
}): Promise<TextLkSendResult> {
  if (await getActiveDemoContext()) {
    return { ok: false, error: "Demo Mode sandbox: outbound Text.lk SMS sending is disabled so no SMS credits are used." };
  }
  const creds = readSmsCredentials();
  if (creds.baseUrlError) {
    return { ok: false, error: creds.baseUrlError };
  }
  if (!creds.token) {
    return { ok: false, error: "TEXTLK_API_TOKEN is not set on the server (.env.local)." };
  }

  const senderId = (opts.senderId ?? creds.senderId).trim() || DEFAULT_SENDER_ID;
  const timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const url = `${creds.baseUrl}/sms/send`;

  let res: Response;
  try {
    const doFetch = getFetch();
    res = await doFetch(url, {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${creds.token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        recipient: opts.recipient,
        sender_id: senderId,
        type: "plain",
        message: opts.message,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const e = err as Error;
    const isTimeout = e?.name === "TimeoutError" || e?.name === "AbortError" || /timed?\s*out|abort/i.test(e?.message ?? "");
    const msg = isTimeout
      ? `Text.lk request timed out after ${Math.round(timeoutMs / 1000)}s (not auto-retried; check status before resending).`
      : `Text.lk network error: ${redactSmsSecrets(e)}`;
    return { ok: false, error: msg };
  }

  let rawText = "";
  let parsed: Record<string, unknown> | null = null;
  try {
    rawText = await res.text();
    parsed = rawText.trim() ? (JSON.parse(rawText) as Record<string, unknown>) : null;
  } catch {
    parsed = null;
  }

  const statusField = parsed?.status;
  const isSuccessStatus = statusField === "success" || statusField === true;
  const dataObj = extractTextLkDataObject(parsed?.data);
  const rawId = dataObj ? (dataObj.uid ?? dataObj.sms_id) : undefined;
  const providerId = rawId !== undefined && rawId !== null ? String(rawId).trim() : "";

  if (!res.ok || !isSuccessStatus || !providerId) {
    const apiMessage =
      (typeof parsed?.message === "string" && parsed.message.trim()) ||
      (typeof parsed?.error === "string" && parsed.error.trim()) ||
      (rawText.trim() ? rawText.trim().slice(0, 220) : `HTTP ${res.status}`);
    const prefix = !res.ok ? `Text.lk HTTP ${res.status}: ` : "Text.lk rejected SMS: ";
    return {
      ok: false,
      error: redactSmsSecrets(
        !providerId && res.ok && isSuccessStatus
          ? "Text.lk response missing message ID (data.uid / data.sms_id)."
          : `${prefix}${apiMessage}`,
      ),
    };
  }

  const rawProviderStatus =
    typeof dataObj?.status === "string" && dataObj.status.trim()
      ? dataObj.status.trim()
      : null;
  const isConfirmedDelivered = rawProviderStatus?.toLowerCase() === "delivered";

  return {
    ok: true,
    providerId,
    providerStatus: rawProviderStatus,
    deliveryStatus: isConfirmedDelivered ? "delivered" : "sent",
  };
}

/* ---------- Atomic JSON History & Deduplication Store (`data/sms-history.json`) ---------- */

async function dataDir(): Promise<string> {
  return activeSandboxDataDir();
}

async function historyFile(): Promise<string> {
  return path.join(await dataDir(), "sms-history.json");
}

let writeChain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => undefined);
  return next;
}

async function renameSafe(src: string, dest: string): Promise<void> {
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

async function readStoreUnsafe(): Promise<SmsHistoryStoreFile> {
  try {
    const raw = await fs.readFile(await historyFile(), "utf8");
    if (!raw.trim()) return { entries: [], dedupKeys: {}, watermarks: {} };
    const parsed = JSON.parse(raw) as Partial<SmsHistoryStoreFile>;
    return {
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      dedupKeys: parsed.dedupKeys && typeof parsed.dedupKeys === "object" ? parsed.dedupKeys : {},
      watermarks: parsed.watermarks && typeof parsed.watermarks === "object" ? parsed.watermarks : {},
      ...(parsed.daily && typeof parsed.daily.day === "string" && Number.isFinite(parsed.daily.count)
        ? { daily: { day: parsed.daily.day, count: parsed.daily.count } }
        : {}),
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { entries: [], dedupKeys: {}, watermarks: {} };
    }
    throw err;
  }
}

function trimDedupKeys(map: Record<string, string>): Record<string, string> {
  const pairs = Object.entries(map);
  if (pairs.length <= MAX_DEDUP_KEYS) return map;
  pairs.sort((a, b) => a[1].localeCompare(b[1]));
  return Object.fromEntries(pairs.slice(pairs.length - MAX_DEDUP_KEYS));
}

async function writeStoreUnsafe(store: SmsHistoryStoreFile): Promise<void> {
  const dest = await historyFile();
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const normalized: SmsHistoryStoreFile = {
    entries: store.entries.slice(0, MAX_HISTORY_ENTRIES),
    dedupKeys: trimDedupKeys(store.dedupKeys),
    watermarks: store.watermarks,
    ...(store.daily ? { daily: store.daily } : {}),
  };
  const tmp = `${dest}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 6)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(normalized, null, 2), "utf8");
  await renameSafe(tmp, dest);
}

/** Releases a claimed dedupKey only if an internal error occurred BEFORE any gateway send attempt. */
async function releaseDedupKey(dedupKey: string): Promise<void> {
  try {
    await serial(async () => {
      const store = await readStoreUnsafe();
      if (store.dedupKeys[dedupKey] && !store.entries.some((e) => e.dedupKey === dedupKey)) {
        delete store.dedupKeys[dedupKey];
        await writeStoreUnsafe(store);
      }
    });
  } catch {
    /* best-effort cleanup */
  }
}

/** Atomically claims `${event}:${recordKey}` once across concurrent requests and restarts. */
async function claimDedupKey(dedupKey: string): Promise<boolean> {
  if (inFlightKeys.has(dedupKey)) return false;
  inFlightKeys.add(dedupKey);
  try {
    return await serial(async () => {
      const store = await readStoreUnsafe();
      if (store.dedupKeys[dedupKey] || store.entries.some((e) => e.dedupKey === dedupKey)) {
        return false;
      }
      store.dedupKeys[dedupKey] = new Date().toISOString();
      await writeStoreUnsafe(store);
      return true;
    });
  } finally {
    inFlightKeys.delete(dedupKey);
  }
}

/**
 * Takes one slot of today's automatic SMS allowance. Returns false (and takes nothing) once `maxPerDay` automatic
 * messages have gone to the gateway today, so a runaway trigger or a flood of vouchers can't run up the bill.
 */
async function claimDailySend(maxPerDay: number): Promise<boolean> {
  return serial(async () => {
    const store = await readStoreUnsafe();
    const today = localDay();
    const used = store.daily?.day === today ? store.daily.count : 0;
    if (used >= maxPerDay) return false;
    store.daily = { day: today, count: used + 1 };
    await writeStoreUnsafe(store);
    return true;
  });
}

async function appendHistoryEntry(entry: SmsHistoryEntry): Promise<SmsHistoryEntry> {
  return serial(async () => {
    const store = await readStoreUnsafe();
    if (entry.dedupKey) {
      store.dedupKeys[entry.dedupKey] = entry.createdAt;
    }
    store.entries = [entry, ...store.entries.filter((e) => e.id !== entry.id)].slice(0, MAX_HISTORY_ENTRIES);
    await writeStoreUnsafe(store);
    return entry;
  });
}

async function updateHistoryEntry(
  id: string,
  mutator: (existing: SmsHistoryEntry) => SmsHistoryEntry,
): Promise<SmsHistoryEntry | null> {
  return serial(async () => {
    const store = await readStoreUnsafe();
    const idx = store.entries.findIndex((e) => e.id === id);
    if (idx < 0) return null;
    const updated = mutator(store.entries[idx]);
    store.entries[idx] = updated;
    await writeStoreUnsafe(store);
    return updated;
  });
}

export interface ListSmsHistoryFilter {
  event?: string;
  status?: string;
  q?: string;
  limit?: number;
}

export interface ListSmsHistoryResult {
  entries: SmsHistoryEntry[];
  counts: {
    total: number;
    sent: number;
    delivered: number;
    failed: number;
    skipped: number;
  };
}

export async function listSmsHistory(filter: ListSmsHistoryFilter = {}): Promise<ListSmsHistoryResult> {
  const store = await readStoreUnsafe();
  const counts = {
    total: store.entries.length,
    sent: 0,
    delivered: 0,
    failed: 0,
    skipped: 0,
  };
  for (const e of store.entries) {
    if (e.status === "sent") counts.sent += 1;
    else if (e.status === "delivered") counts.delivered += 1;
    else if (e.status === "failed") counts.failed += 1;
    else if (e.status === "skipped") counts.skipped += 1;
  }

  const ev = (filter.event ?? "").trim();
  const st = (filter.status ?? "").trim();
  const q = (filter.q ?? "").trim().toLowerCase();
  const limit = Math.min(500, Math.max(1, filter.limit ?? 200));

  const filtered = store.entries.filter((e) => {
    if (ev && ev !== "all" && e.event !== ev) return false;
    if (st && st !== "all" && e.status !== st) return false;
    if (q) {
      const hay = `${e.recipient ?? ""} ${e.rawPhone ?? ""} ${e.partyName ?? ""} ${e.message} ${e.providerId ?? ""} ${e.error ?? ""} ${e.recordKey}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return {
    entries: filtered.slice(0, limit),
    counts,
  };
}

/* ---------- Party Phone Resolution (Local Overrides + Read-Only BUSY `MasterAddressInfo`) ---------- */

export const SQL_PARTY_PHONE = `
SELECT NULLIF(LTRIM(RTRIM(ISNULL(ad.Mobile, ''))), '') AS mobile,
       NULLIF(LTRIM(RTRIM(ISNULL(ad.TelNo, ''))), '') AS telNo
FROM MasterAddressInfo ad
WHERE ad.MasterCode = @code;
`;

async function resolvePartyRawPhone(opts: {
  rawPhone?: string | null;
  partyCode?: number | null;
  partyKind?: "customer" | "supplier";
}): Promise<string> {
  const candidates: string[] = [];
  if (opts.rawPhone && opts.rawPhone.trim()) {
    candidates.push(opts.rawPhone.trim());
  }

  const code = opts.partyCode && Number.isInteger(opts.partyCode) && opts.partyCode > 0 ? opts.partyCode : null;
  if (code !== null) {
    if (opts.partyKind === "supplier") {
      try {
        const { listSupplierContacts } = await import("@/lib/procurement-store");
        const contacts = await listSupplierContacts();
        const phone = contacts[code]?.phone?.trim();
        if (phone) candidates.push(phone);
      } catch {
        /* ignore store read error */
      }
    } else {
      try {
        const [{ getCollectionsCrm }, { getLocationsData }] = await Promise.all([
          import("@/lib/collections-store"),
          import("@/lib/routes-store"),
        ]);
        const [crm, locs] = await Promise.all([getCollectionsCrm(), getLocationsData()]);
        const override = crm.phoneOverrides[String(code)]?.trim();
        if (override) candidates.push(override);
        const locPhone = locs.customers.find((c) => c.partyCode === code)?.phone?.trim();
        if (locPhone) candidates.push(locPhone);
      } catch {
        /* ignore local store read error */
      }
    }

    // Only hit BUSY SQL Server if local overrides didn't already supply a valid Sri Lanka mobile number
    const preCheck = candidates.length > 0 ? normalizeSriLankaSmsPhone(candidates.join(" / ")) : null;
    if (!preCheck || !preCheck.ok) {
      try {
        const rows = await query<{ mobile: string | null; telNo: string | null }>(
          SQL_PARTY_PHONE,
          { code },
          { database: null },
        );
        if (rows[0]?.mobile) candidates.push(rows[0].mobile);
        if (rows[0]?.telNo) candidates.push(rows[0].telNo);
      } catch {
        /* BUSY DB unreachable or mocked in unit tests */
      }
    }
  }

  return candidates.join(" / ");
}

/* ---------- Core Reusable Event SMS Dispatcher ---------- */

export interface SendEventSmsInput {
  event: SmsEventKey;
  recordKey: string;
  rawPhone?: string | null;
  partyCode?: number | null;
  partyName?: string | null;
  partyKind?: "customer" | "supplier";
  values: Record<string, string | number | null | undefined>;
  triggeredBy?: string;
}

export type SendEventSmsOutcome =
  | { action: "disabled" }
  | { action: "duplicate" }
  | { action: "sent" | "delivered" | "failed" | "skipped"; entry: SmsHistoryEntry };

export async function sendEventSms(input: SendEventSmsInput): Promise<SendEventSmsOutcome> {
  let claimedDedupKey: string | null = null;
  let gatewayAttempted = false;
  try {
    const settings = await getSettings();
    if (!settings.sms.enabled || !settings.sms.events[input.event]) {
      return { action: "disabled" };
    }

    const recordKey = String(input.recordKey ?? "").trim();
    if (!recordKey) return { action: "disabled" };

    const dedupKey = `${input.event}:${recordKey}`;
    const claimed = await claimDedupKey(dedupKey);
    if (!claimed) {
      return { action: "duplicate" };
    }
    claimedDedupKey = dedupKey;

    const creds = readSmsCredentials();
    const def = SMS_EVENT_MAP[input.event];
    const template = settings.sms.templates[input.event] || def.defaultTemplate;
    const mergedValues: Record<string, string | number | null | undefined> = {
      company_name: settings.companyName,
      shop_phone: settings.business.phone,
      ...input.values,
    };

    const resolvedRawPhone = await resolvePartyRawPhone({
      rawPhone: input.rawPhone,
      partyCode: input.partyCode,
      partyKind: input.partyKind ?? "customer",
    });
    const phoneNorm = normalizeSriLankaSmsPhone(resolvedRawPhone);
    const rendered = renderSmsTemplate(input.event, template, mergedValues);
    const previewText = rendered.ok ? rendered.message : template;
    const metrics = measureSms(previewText);
    const nowIso = new Date().toISOString();

    if (!phoneNorm.ok) {
      const skippedEntry = await appendHistoryEntry({
        id: randomUUID(),
        createdAt: nowIso,
        updatedAt: nowIso,
        event: input.event,
        eventLabel: def.label,
        recordKey,
        dedupKey,
        partyCode: input.partyCode ?? null,
        partyName: input.partyName?.trim() || null,
        rawPhone: resolvedRawPhone || null,
        recipient: null,
        senderId: creds.senderId,
        message: previewText,
        encoding: metrics.encoding,
        length: metrics.length,
        parts: metrics.parts,
        status: "skipped",
        providerId: null,
        providerStatus: null,
        error: phoneNorm.reason,
        triggeredBy: input.triggeredBy || "system",
        resendCount: 0,
      });
      return { action: "skipped", entry: skippedEntry };
    }

    if (!rendered.ok) {
      const failedEntry = await appendHistoryEntry({
        id: randomUUID(),
        createdAt: nowIso,
        updatedAt: nowIso,
        event: input.event,
        eventLabel: def.label,
        recordKey,
        dedupKey,
        partyCode: input.partyCode ?? null,
        partyName: input.partyName?.trim() || null,
        rawPhone: resolvedRawPhone || null,
        recipient: phoneNorm.phone,
        senderId: creds.senderId,
        message: template,
        encoding: metrics.encoding,
        length: metrics.length,
        parts: metrics.parts,
        status: "failed",
        providerId: null,
        providerStatus: null,
        error: rendered.error,
        triggeredBy: input.triggeredBy || "system",
        resendCount: 0,
      });
      return { action: "failed", entry: failedEntry };
    }

    if (!(await claimDailySend(settings.sms.maxPerDay))) {
      // Kept as "failed" so an administrator can still send it by hand with Resend in SMS history.
      const cappedEntry = await appendHistoryEntry({
        id: randomUUID(),
        createdAt: nowIso,
        updatedAt: nowIso,
        event: input.event,
        eventLabel: def.label,
        recordKey,
        dedupKey,
        partyCode: input.partyCode ?? null,
        partyName: input.partyName?.trim() || null,
        rawPhone: resolvedRawPhone || null,
        recipient: phoneNorm.phone,
        senderId: creds.senderId,
        message: rendered.message,
        encoding: metrics.encoding,
        length: metrics.length,
        parts: metrics.parts,
        status: "failed",
        providerId: null,
        providerStatus: null,
        error: `Daily automatic SMS limit reached (${settings.sms.maxPerDay} per day, Settings > SMS). Not sent.`,
        triggeredBy: input.triggeredBy || "system",
        resendCount: 0,
      });
      return { action: "failed", entry: cappedEntry };
    }

    gatewayAttempted = true;
    const sendRes = await sendTextLkV3Sms({
      recipient: phoneNorm.phone,
      message: rendered.message,
      senderId: creds.senderId,
    });

    const status: SmsHistoryStatus = sendRes.ok ? sendRes.deliveryStatus : "failed";
    const entry = await appendHistoryEntry({
      id: randomUUID(),
      createdAt: nowIso,
      updatedAt: nowIso,
      event: input.event,
      eventLabel: def.label,
      recordKey,
      dedupKey,
      partyCode: input.partyCode ?? null,
      partyName: input.partyName?.trim() || null,
      rawPhone: resolvedRawPhone || null,
      recipient: phoneNorm.phone,
      senderId: creds.senderId,
      message: rendered.message,
      encoding: metrics.encoding,
      length: metrics.length,
      parts: metrics.parts,
      status,
      providerId: sendRes.ok ? sendRes.providerId : null,
      providerStatus: sendRes.ok ? sendRes.providerStatus : null,
      error: sendRes.ok ? null : sendRes.error,
      triggeredBy: input.triggeredBy || "system",
      resendCount: 0,
    });

    return { action: status, entry };
  } catch (err) {
    // Only release dedupKey if failure happened BEFORE calling Text.lk (never retry after send attempt).
    if (claimedDedupKey && !gatewayAttempted) {
      await releaseDedupKey(claimedDedupKey);
    }
    void err;
    return { action: "disabled" };
  }
}

/* ---------- Connection Test SMS, Manual Resend & Delivery Status Refresh ---------- */

export async function sendTestSms(opts: {
  rawPhone: string;
  triggeredBy: string;
}): Promise<{ ok: boolean; entry?: SmsHistoryEntry; error?: string; cooldownSeconds?: number }> {
  const now = Date.now();
  const lastAt = globalHolder.__mkcSmsLastTestAt ?? 0;
  if (now - lastAt < TEST_COOLDOWN_MS) {
    const waitSec = Math.max(1, Math.ceil((TEST_COOLDOWN_MS - (now - lastAt)) / 1000));
    return {
      ok: false,
      cooldownSeconds: waitSec,
      error: `Please wait ${waitSec}s before sending another test SMS.`,
    };
  }

  const norm = normalizeSriLankaSmsPhone(opts.rawPhone);
  if (!norm.ok) {
    return { ok: false, error: norm.reason };
  }

  globalHolder.__mkcSmsLastTestAt = now;
  const settings = await getSettings();
  const creds = readSmsCredentials();
  const company = settings.companyName || "MKC";
  const message = `Test SMS from ${company} (${creds.senderId}): Text.lk v3 gateway is connected.`;
  const metrics = measureSms(message);

  const sendRes = await sendTextLkV3Sms({
    recipient: norm.phone,
    message,
    senderId: creds.senderId,
  });

  const nowIso = new Date().toISOString();
  const entry = await appendHistoryEntry({
    id: randomUUID(),
    createdAt: nowIso,
    updatedAt: nowIso,
    event: "test",
    eventLabel: "Connection test",
    recordKey: `test:${nowIso}`,
    dedupKey: null,
    partyCode: null,
    partyName: "Test recipient",
    rawPhone: opts.rawPhone.trim(),
    recipient: norm.phone,
    senderId: creds.senderId,
    message,
    encoding: metrics.encoding,
    length: metrics.length,
    parts: metrics.parts,
    status: sendRes.ok ? sendRes.deliveryStatus : "failed",
    providerId: sendRes.ok ? sendRes.providerId : null,
    providerStatus: sendRes.ok ? sendRes.providerStatus : null,
    error: sendRes.ok ? null : sendRes.error,
    triggeredBy: opts.triggeredBy,
    resendCount: 0,
  });

  await logActivity({
    username: opts.triggeredBy,
    action: sendRes.ok ? "Sent Text.lk test SMS" : "Failed Text.lk test SMS",
    detail: sendRes.ok
      ? `To ${norm.phone} · ID ${sendRes.providerId}`
      : `To ${norm.phone} · ${sendRes.error}`,
    path: "/admin/settings?tab=sms",
  });

  return sendRes.ok ? { ok: true, entry } : { ok: false, entry, error: sendRes.error };
}

export async function resendFailedSms(
  historyId: string,
  triggeredBy: string,
): Promise<{ ok: boolean; entry?: SmsHistoryEntry; error?: string }> {
  if (inFlightResends.has(historyId)) {
    return { ok: false, error: "A resend is already in progress for this SMS." };
  }
  inFlightResends.add(historyId);
  try {
    const store = await readStoreUnsafe();
    const target = store.entries.find((e) => e.id === historyId);
    if (!target) {
      return { ok: false, error: "SMS history record not found." };
    }
    if (target.status !== "failed") {
      return { ok: false, error: "Only failed SMS messages can be resent." };
    }

    const norm = normalizeSriLankaSmsPhone(target.recipient || target.rawPhone);
    if (!norm.ok) {
      return { ok: false, error: norm.reason };
    }
    if (!target.message.trim() || hasUnfilledPlaceholders(target.message)) {
      return { ok: false, error: "Cannot resend a message with empty text or unfilled placeholders." };
    }

    const creds = readSmsCredentials();
    const sendRes = await sendTextLkV3Sms({
      recipient: norm.phone,
      message: target.message,
      senderId: creds.senderId,
    });
    const nowIso = new Date().toISOString();

    const updated = await updateHistoryEntry(historyId, (prev) => ({
      ...prev,
      updatedAt: nowIso,
      recipient: norm.phone,
      senderId: creds.senderId,
      status: sendRes.ok ? sendRes.deliveryStatus : "failed",
      providerId: sendRes.ok ? sendRes.providerId : prev.providerId,
      providerStatus: sendRes.ok ? sendRes.providerStatus : prev.providerStatus,
      error: sendRes.ok ? null : sendRes.error,
      triggeredBy,
      resendCount: (prev.resendCount || 0) + 1,
      lastResentAt: nowIso,
    }));

    await logActivity({
      username: triggeredBy,
      action: sendRes.ok ? "Resent failed SMS" : "SMS resend attempt failed",
      detail: `${target.eventLabel} -> ${norm.phone}${sendRes.ok ? ` (ID ${sendRes.providerId})` : ` (${sendRes.error})`}`,
      path: "/admin/settings?tab=sms",
    });

    return sendRes.ok
      ? { ok: true, entry: updated ?? undefined }
      : { ok: false, entry: updated ?? undefined, error: sendRes.error };
  } finally {
    inFlightResends.delete(historyId);
  }
}

export async function refreshSmsDeliveryStatus(
  historyId: string,
): Promise<{ ok: boolean; entry?: SmsHistoryEntry; error?: string }> {
  const store = await readStoreUnsafe();
  const target = store.entries.find((e) => e.id === historyId);
  if (!target) return { ok: false, error: "SMS history record not found." };
  if (!target.providerId) {
    return { ok: false, error: "This entry has no Text.lk message ID to query." };
  }

  const creds = readSmsCredentials();
  if (creds.baseUrlError) return { ok: false, error: creds.baseUrlError };
  if (!creds.token) return { ok: false, error: "TEXTLK_API_TOKEN is not set on the server." };

  let res: Response;
  try {
    const doFetch = getFetch();
    res = await doFetch(`${creds.baseUrl}/sms/${encodeURIComponent(target.providerId)}`, {
      method: "GET",
      redirect: "error",
      headers: {
        Authorization: `Bearer ${creds.token}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, error: `Text.lk status check failed: ${redactSmsSecrets(err)}` };
  }

  let parsed: Record<string, unknown> | null = null;
  try {
    const raw = await res.text();
    parsed = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : null;
  } catch {
    parsed = null;
  }

  const okFlag = parsed?.status === "success" || parsed?.status === true;
  const dataObj = extractTextLkDataObject(parsed?.data);
  if (!res.ok || !okFlag || !dataObj) {
    const msg =
      (typeof parsed?.message === "string" && parsed.message.trim()) || `HTTP ${res.status}`;
    return { ok: false, error: redactSmsSecrets(`Text.lk status lookup failed: ${msg}`) };
  }

  const rawProviderStatus =
    typeof dataObj.status === "string" && dataObj.status.trim()
      ? dataObj.status.trim()
      : target.providerStatus;
  const low = (rawProviderStatus ?? "").toLowerCase();
  const nextStatus: SmsHistoryStatus =
    low === "delivered"
      ? "delivered"
      : low === "failed" || low === "undelivered" || low === "rejected"
        ? "failed"
        : target.status;

  const nowIso = new Date().toISOString();
  const updated = await updateHistoryEntry(historyId, (prev) => ({
    ...prev,
    updatedAt: nowIso,
    checkedAt: nowIso,
    providerStatus: rawProviderStatus ?? prev.providerStatus,
    status: nextStatus,
    error: nextStatus === "failed" && !prev.error ? `Text.lk status: ${rawProviderStatus}` : prev.error,
  }));

  return { ok: true, entry: updated ?? undefined };
}

/* ---------- Domain Event Trigger Helpers (All Fire-and-Forget Safe) ---------- */

function formatIsoDayLabel(iso: string | null | undefined): string {
  if (!iso) return fmtDate(new Date(`${localDay()}T00:00:00Z`));
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    return fmtDate(new Date(`${iso}T00:00:00Z`)) || iso;
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return fmtDate(new Date(`${localDay(parsed)}T00:00:00Z`)) || iso;
}

export async function triggerSmsForFollowUp(
  followUp: {
    id: string;
    partyCode: number;
    partyName: string;
    outcome: string;
    promisedAmount?: number | null;
    promisedDate?: string | null;
    createdAt: string;
  },
  triggeredBy?: string,
): Promise<void> {
  if (followUp.outcome !== "promised" || !followUp.promisedAmount || followUp.promisedAmount <= 0 || !followUp.promisedDate) {
    return;
  }
  await sendEventSms({
    event: "collection_followup",
    recordKey: `followup:${followUp.id}`,
    partyCode: followUp.partyCode,
    partyName: followUp.partyName,
    values: {
      customer_name: followUp.partyName,
      promised_amount: money(followUp.promisedAmount),
      promised_date: formatIsoDayLabel(followUp.promisedDate),
      date: formatIsoDayLabel(followUp.createdAt),
    },
    triggeredBy,
  });
}

export async function triggerSmsForChequeStatus(
  prevStatus: string | null | undefined,
  record: {
    entryKey: string;
    vchCode: number;
    status: string;
    bankOverride?: string;
    chequeNoOverride?: string;
  },
  triggeredBy?: string,
): Promise<void> {
  if (record.status !== "bounced" && record.status !== "cleared") return;
  if (prevStatus === record.status) return;

  try {
    const { getCollectionsData } = await import("@/lib/queries/collections");
    const col = await getCollectionsData().catch(() => null);
    const match = col?.cheques.find((c) => c.entryKey === record.entryKey);
    const partyCode = match?.partyCode ?? null;
    const partyName = match?.partyName?.trim() || "Customer";
    const bank = record.bankOverride?.trim() || match?.parsedBank?.trim() || "Bank";
    const chequeNo = record.chequeNoOverride?.trim() || match?.parsedChequeNo?.trim() || match?.vchNo || String(record.vchCode);
    const amount = match?.amount ?? 0;
    if (amount <= 0 && !match) return;

    await sendEventSms({
      event: "cheque_status_changed",
      recordKey: `cheque:${record.entryKey}:${record.status}`,
      rawPhone: match?.partyPhone,
      partyCode,
      partyName,
      values: {
        customer_name: partyName,
        cheque_no: chequeNo,
        bank,
        amount: money(amount),
        status: record.status.toUpperCase(),
        date: formatIsoDayLabel(null),
      },
      triggeredBy,
    });
  } catch {
    /* fire-and-forget */
  }
}

export async function triggerSmsForQuote(
  quote: {
    id: string;
    quoteNo: string;
    partyCode: number | null;
    customerName: string;
    customerPhone?: string;
    validUntil: string;
    status: string;
    items: readonly unknown[];
    grandTotal: number;
  },
  triggeredBy?: string,
): Promise<void> {
  if (quote.status !== "sent") return;
  await sendEventSms({
    event: "quote_sent",
    recordKey: `quote:${quote.id}`,
    rawPhone: quote.customerPhone,
    partyCode: quote.partyCode,
    partyName: quote.customerName,
    values: {
      customer_name: quote.customerName,
      quote_no: quote.quoteNo,
      item_count: String(quote.items.length),
      total: money(quote.grandTotal),
      valid_until: formatIsoDayLabel(quote.validUntil),
    },
    triggeredBy,
  });
}

export async function triggerSmsForDispatchOut(
  dispatch: {
    id: string;
    dispatchNo: string;
    dispatchDate: string;
    driver?: string;
    vehicleNo?: string;
    status: string;
    stops: ReadonlyArray<{
      partyCode: number;
      partyName: string;
      phone?: string;
      invoicesCount: number;
      invoiceTotal: number;
      invoiceNos: readonly string[];
    }>;
  },
  triggeredBy?: string,
): Promise<void> {
  if (dispatch.status !== "dispatched") return;
  const driverParts = [dispatch.driver?.trim(), dispatch.vehicleNo?.trim() ? `(${dispatch.vehicleNo.trim()})` : ""]
    .filter(Boolean)
    .join(" ");
  const driverLabel = driverParts || "Shop delivery van";

  for (const stop of dispatch.stops) {
    if (stop.invoicesCount <= 0 && stop.invoiceTotal <= 0 && stop.invoiceNos.length === 0) continue;
    const invLabel = stop.invoiceNos.length > 0 ? stop.invoiceNos.join(", ") : `${stop.invoicesCount} bill(s)`;
    await sendEventSms({
      event: "dispatch_out",
      recordKey: `dispatch:${dispatch.id}:stop:${stop.partyCode}`,
      rawPhone: stop.phone,
      partyCode: stop.partyCode,
      partyName: stop.partyName,
      values: {
        customer_name: stop.partyName,
        dispatch_no: dispatch.dispatchNo,
        invoice_nos: invLabel,
        total: money(stop.invoiceTotal),
        driver: driverLabel,
        date: formatIsoDayLabel(dispatch.dispatchDate),
      },
      triggeredBy,
    });
  }
}

export async function triggerSmsForDispatchStop(
  dispatch: {
    id: string;
    dispatchNo: string;
    stops: ReadonlyArray<{
      partyCode: number;
      partyName: string;
      phone?: string;
      status: string;
      cashCollected: number;
      chequeCollected: number;
      checkedInAt?: string;
    }>;
  },
  partyCode: number,
  triggeredBy?: string,
): Promise<void> {
  const stop = dispatch.stops.find((s) => s.partyCode === partyCode);
  if (!stop || (stop.status !== "delivered" && stop.status !== "partial")) return;
  const collected = Math.max(0, Number(stop.cashCollected ?? 0)) + Math.max(0, Number(stop.chequeCollected ?? 0));

  await sendEventSms({
    event: "dispatch_delivered",
    recordKey: `dispatch:${dispatch.id}:pod:${stop.partyCode}:${stop.status}`,
    rawPhone: stop.phone,
    partyCode: stop.partyCode,
    partyName: stop.partyName,
    values: {
      customer_name: stop.partyName,
      dispatch_no: dispatch.dispatchNo,
      status: stop.status.toUpperCase(),
      collected: money(collected),
      date: formatIsoDayLabel(stop.checkedInAt),
    },
    triggeredBy,
  });
}

export async function triggerSmsForPurchaseOrder(
  order: {
    id: string;
    poNo: string;
    supplierCode: number;
    supplierName: string;
    supplierPhone?: string;
    repName?: string;
    status: string;
    items: readonly unknown[];
    totalEst: number;
    updatedAt: string;
  },
  triggeredBy?: string,
): Promise<void> {
  if (order.status !== "sent") return;
  let repName = order.repName?.trim() || "";
  if (!repName && order.supplierCode > 0) {
    try {
      const { listSupplierContacts } = await import("@/lib/procurement-store");
      const contacts = await listSupplierContacts();
      repName = contacts[order.supplierCode]?.repName?.trim() || "";
    } catch {
      /* ignore */
    }
  }
  await sendEventSms({
    event: "po_sent",
    recordKey: `po:${order.id}`,
    rawPhone: order.supplierPhone,
    partyCode: order.supplierCode,
    partyName: order.supplierName,
    partyKind: "supplier",
    values: {
      supplier_name: order.supplierName,
      rep_name: repName || order.supplierName,
      po_no: order.poNo,
      item_count: String(order.items.length),
      total: money(order.totalEst),
      date: formatIsoDayLabel(order.updatedAt),
    },
    triggeredBy,
  });
}

export async function triggerSmsForDayClose(
  record: {
    date: string;
    countedCash: number;
    expectedCash: number;
    variance: number;
    netSalesSnapshot: number;
    billsSnapshot: number;
    closedBy: string;
  },
  triggeredBy?: string,
): Promise<void> {
  const settings = await getSettings();
  const ownerRaw = settings.sms.ownerPhone.trim() || settings.business.phone.trim();
  const varPrefix = record.variance > 0.005 ? "+" : record.variance < -0.005 ? "-" : "";
  await sendEventSms({
    event: "day_close_saved",
    recordKey: `dayclose:${record.date}`,
    rawPhone: ownerRaw,
    partyName: `${settings.companyName || "Shop"} Owner`,
    values: {
      date: formatIsoDayLabel(record.date),
      net_sales: money(record.netSalesSnapshot),
      bills_count: String(record.billsSnapshot),
      counted_cash: money(record.countedCash),
      expected_cash: money(record.expectedCash),
      variance: `${varPrefix}${money(Math.abs(record.variance))}`,
      closed_by: record.closedBy || triggeredBy || "admin",
    },
    triggeredBy,
  });
}

/* ---------- Read-Only BUSY SQL Watcher (`sale_completed`, `credit_sale_due`, `payment_received`) ---------- */

export const SQL_LATEST_RECEIPT_CODE = `
SELECT ISNULL(MAX(VchCode), 0) AS latestCode
FROM Tran1
WHERE VchType = ${VCH.RECEIPT};
`;

export const SQL_NEW_RECEIPTS_AFTER = `
WITH grp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = ${GROUP.CUSTOMERS}
  UNION ALL
  SELECT m.Code FROM Master1 m JOIN grp ON m.ParentGrp = grp.Code WHERE m.MasterType = 1
),
cb AS (
  SELECT t.VchCode,
         t.Date,
         LTRIM(RTRIM(t.VchNo)) AS vchNo,
         t.VchAmtBaseCur AS amount,
         t.MasterCode1 AS accountCode
  FROM Tran1 t
  WHERE t.VchType = ${VCH.RECEIPT} AND t.VchCode > @after
),
plines AS (
  SELECT l.VchCode,
         l.MasterCode1 AS partyCode,
         ROW_NUMBER() OVER (PARTITION BY l.VchCode ORDER BY ABS(l.Value1) DESC, l.SrNo ASC) AS rn
  FROM Tran2 l
  JOIN cb ON cb.VchCode = l.VchCode
  JOIN Master1 p ON p.Code = l.MasterCode1
  WHERE l.RecType = 1
    AND l.MasterCode1 <> cb.accountCode
    AND p.MasterType = 2
    AND p.ParentGrp IN (SELECT Code FROM grp)
)
SELECT TOP 20
       cb.VchCode AS vchCode,
       cb.Date AS date,
       cb.vchNo AS vchNo,
       cb.amount AS amount,
       acc.Name AS accountName,
       pl.partyCode AS partyCode,
       cust.Name AS partyName,
       NULLIF(LTRIM(RTRIM(ISNULL(NULLIF(ad.Mobile, ''), ISNULL(ad.TelNo, '')))), '') AS partyPhone
FROM cb
JOIN plines pl ON pl.VchCode = cb.VchCode AND pl.rn = 1
JOIN Master1 cust ON cust.Code = pl.partyCode
LEFT JOIN Master1 acc ON acc.Code = cb.accountCode
LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = pl.partyCode
ORDER BY cb.VchCode ASC;
`;

interface NewBusyReceiptRow {
  vchCode: number;
  date: Date;
  vchNo: string;
  amount: number;
  accountName: string | null;
  partyCode: number;
  partyName: string;
  partyPhone: string | null;
}

function formatReceiptMode(accountName: string | null): string {
  const name = (accountName ?? "").trim();
  if (!name) return "Cash";
  if (/chq|cheque/i.test(name)) return "Cheque";
  if (/card|pos|visa|master/i.test(name)) return "Card";
  if (/cash/i.test(name)) return "Cash";
  return name;
}

async function getLatestReceiptCode(): Promise<number> {
  const rows = await query<{ latestCode: number }>(
    SQL_LATEST_RECEIPT_CODE,
    {},
    { fresh: true, database: null },
  );
  return Number(rows[0]?.latestCode ?? 0);
}

/**
 * Resets BUSY voucher watermarks to the current `MAX(VchCode)` (or clears them so the next tick
 * baselines without sending) whenever automatic BUSY SMS toggles are turned ON in Settings.
 * Prevents sales/receipts posted while SMS was turned OFF from flooding out when re-enabled.
 */
export async function baselineBusySmsWatermarks(): Promise<void> {
  let latestSale: number | undefined;
  let latestReceipt: number | undefined;
  try {
    const { getLatestSaleCode } = await import("@/lib/queries/vouchers");
    [latestSale, latestReceipt] = await Promise.all([
      getLatestSaleCode().catch(() => undefined),
      getLatestReceiptCode().catch(() => undefined),
    ]);
  } catch {
    /* DB unreachable; clearing to undefined forces next tick to baseline safely */
  }
  await serial(async () => {
    const store = await readStoreUnsafe();
    store.watermarks = {
      saleVchCode: latestSale,
      receiptVchCode: latestReceipt,
    };
    await writeStoreUnsafe(store);
  });
}

export async function runScheduledSmsBusyTick(): Promise<void> {
  if (globalHolder.__mkcSmsTickBusy) return;
  globalHolder.__mkcSmsTickBusy = true;
  try {
    const settings = await getSettings();
    if (!settings.sms.enabled) return;

    const wantSales = settings.sms.events.sale_completed || settings.sms.events.credit_sale_due;
    const wantReceipts = settings.sms.events.payment_received;
    if (!wantSales && !wantReceipts) return;

    const store = await readStoreUnsafe();

    // 1. Watch new Sales vouchers (Tran1.VchType = 9)
    if (wantSales) {
      const { getLatestSaleCode, getNewSalesAfter } = await import("@/lib/queries/vouchers");
      if (store.watermarks.saleVchCode === undefined) {
        const baseline = await getLatestSaleCode();
        await serial(async () => {
          const cur = await readStoreUnsafe();
          cur.watermarks.saleVchCode = baseline;
          await writeStoreUnsafe(cur);
        });
      } else {
        const { latestCode, sales } = await getNewSalesAfter(store.watermarks.saleVchCode);
        let maxProcessedSale = store.watermarks.saleVchCode;
        for (const s of sales) {
          const hasPosTender = s.cash > 0.005 || s.cashRecd > 0.005 || s.card > 0.005 || s.cheque > 0.005;
          const tenderedVal = hasPosTender
            ? computeBusyTendered({ cash: s.cash, cashRecd: s.cashRecd, card: s.card, cheque: s.cheque })
            : s.partyCode === null
              ? s.amount
              : 0;
          const amounts = computeSaleBalance({ total: s.amount, tendered: tenderedVal });
          const customerName = s.party?.trim() || "Customer";
          const invNo = s.vchNo || `#${s.vchCode}`;
          const dateLabel = fmtDate(s.date) || formatIsoDayLabel(null);

          if (amounts.isBalanceDue) {
            if (settings.sms.events.credit_sale_due) {
              await sendEventSms({
                event: "credit_sale_due",
                recordKey: `vch:${s.vchCode}`,
                partyCode: s.partyCode,
                partyName: customerName,
                values: {
                  customer_name: customerName,
                  invoice_no: invNo,
                  total: money(amounts.total),
                  paid: money(amounts.tendered),
                  balance_due: money(amounts.balanceDisplay),
                  date: dateLabel,
                },
                triggeredBy: s.createdBy || "busy-pos",
              });
            }
          } else if (settings.sms.events.sale_completed) {
            await sendEventSms({
              event: "sale_completed",
              recordKey: `vch:${s.vchCode}`,
              partyCode: s.partyCode,
              partyName: customerName,
              values: {
                customer_name: customerName,
                invoice_no: invNo,
                total: money(amounts.total),
                paid: money(amounts.tendered),
                balance: money(amounts.balanceDisplay),
                date: dateLabel,
              },
              triggeredBy: s.createdBy || "busy-pos",
            });
          }
          if (s.vchCode > maxProcessedSale) maxProcessedSale = s.vchCode;
        }
        const nextSaleWatermark = sales.length > 0 ? maxProcessedSale : Math.max(maxProcessedSale, latestCode);
        if (nextSaleWatermark > store.watermarks.saleVchCode) {
          await serial(async () => {
            const cur = await readStoreUnsafe();
            cur.watermarks.saleVchCode = Math.max(cur.watermarks.saleVchCode ?? 0, nextSaleWatermark);
            await writeStoreUnsafe(cur);
          });
        }
      }
    }

    // 2. Watch new Customer Receipt vouchers (Tran1.VchType = 14)
    if (wantReceipts) {
      const freshStore = await readStoreUnsafe();
      if (freshStore.watermarks.receiptVchCode === undefined) {
        const baseline = await getLatestReceiptCode();
        await serial(async () => {
          const cur = await readStoreUnsafe();
          cur.watermarks.receiptVchCode = baseline;
          await writeStoreUnsafe(cur);
        });
      } else {
        const latestRec = await getLatestReceiptCode();
        if (latestRec > freshStore.watermarks.receiptVchCode) {
          const rows = await query<NewBusyReceiptRow>(
            SQL_NEW_RECEIPTS_AFTER,
            { after: freshStore.watermarks.receiptVchCode },
            { fresh: true, database: null },
          );
          let maxProcessedRec = freshStore.watermarks.receiptVchCode;
          for (const r of rows) {
            const vchCode = Number(r.vchCode);
            const customerName = String(r.partyName || "Customer").trim();
            await sendEventSms({
              event: "payment_received",
              recordKey: `receipt:${vchCode}`,
              rawPhone: r.partyPhone,
              partyCode: Number(r.partyCode),
              partyName: customerName,
              values: {
                customer_name: customerName,
                receipt_no: String(r.vchNo || `#${vchCode}`).trim(),
                amount: money(r.amount),
                payment_mode: formatReceiptMode(r.accountName),
                date: fmtDate(r.date) || formatIsoDayLabel(null),
              },
              triggeredBy: "busy-pos",
            });
            if (vchCode > maxProcessedRec) maxProcessedRec = vchCode;
          }
          // If fewer than 20 customer receipts matched (e.g. non-customer receipts), advance to latestRec;
          // otherwise advance to the 20th processed receipt so bursts >20 continue cleanly next tick.
          const nextRecWatermark = rows.length >= 20 ? maxProcessedRec : Math.max(maxProcessedRec, latestRec);
          if (nextRecWatermark > freshStore.watermarks.receiptVchCode) {
            await serial(async () => {
              const cur = await readStoreUnsafe();
              cur.watermarks.receiptVchCode = Math.max(cur.watermarks.receiptVchCode ?? 0, nextRecWatermark);
              await writeStoreUnsafe(cur);
            });
          }
        }
      }
    }
  } catch {
    // Background BUSY watcher must never crash the server process
  } finally {
    globalHolder.__mkcSmsTickBusy = false;
  }
}

export function ensureSmsBusySchedule(): void {
  if (globalHolder.__mkcSmsTimer) return;
  globalHolder.__mkcSmsTimer = setInterval(() => {
    void runScheduledSmsBusyTick();
  }, 20_000);
  if (typeof globalHolder.__mkcSmsTimer.unref === "function") {
    globalHolder.__mkcSmsTimer.unref();
  }
}
