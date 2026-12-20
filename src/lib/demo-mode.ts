import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";

/**
 * Isolated Demo Mode Request & Session Governance (`data/demo-requests.json`).
 *
 * Security invariants:
 * - Stored strictly in the REAL data directory (`APP_DATA_DIR` / `data/`), never inside `data/demo/`.
 * - Every target demo database MUST satisfy `isSafeDemoDatabase()` (contains "demo" and never matches live DB).
 * - Public login-page requests are rate-limited per IP and expire automatically after 30 minutes if undecided.
 * - Only a real, live Super Administrator may approve, reject, extend, revoke, or configure Demo Mode.
 * - Active demo sessions are re-verified against this store on every request so Revoke takes effect immediately.
 */

export type DemoRequestStatus = "pending" | "approved" | "rejected" | "revoked" | "cancelled" | "expired";
export type DemoGrantRole = "admin" | "viewer";

export interface DemoModeSettings {
  /** Master switch: activates or deactivates Demo Mode across the entire app (turning off immediately suspends demo sessions). */
  active: boolean;
  /** Show or hide the "Request Demo Mode from Super Admin" button on the public /login screen. */
  showLoginButton: boolean;
  /** Legacy alias kept in sync with `showLoginButton` for backward compatibility. */
  enabled: boolean;
  /** Target isolated SQL Server demo database (must contain "demo"). */
  database: string;
  /** Default role granted when Super Admin approves a request. */
  defaultRole: DemoGrantRole;
  /** Default approved session lifetime in minutes (30..1440). */
  defaultDurationMinutes: number;
  /** Allow Demo Admin sessions to test and edit isolated Demo Settings inside `data/demo/settings.json`. */
  allowDemoSettingsEdit: boolean;
}

export const DEFAULT_DEMO_MODE_SETTINGS: DemoModeSettings = {
  active: true,
  showLoginButton: true,
  enabled: true,
  database: "BusyComp_Demo_2026",
  defaultRole: "admin",
  defaultDurationMinutes: 120,
  allowDemoSettingsEdit: true,
};

export interface DemoAccessRequest {
  id: string;
  /** Short 8-char human-readable verification code, e.g. "DM7K-4P9X". */
  code: string;
  requesterName: string;
  company?: string;
  purpose?: string;
  status: DemoRequestStatus;
  requestedAt: string;
  /** Pending requests automatically expire if untouched for 30 minutes. */
  pendingExpiresAt: string;
  ip: string;
  deviceSummary: string;
  decidedAt?: string;
  decidedBy?: string;
  decisionNote?: string;
  grantRole?: DemoGrantRole;
  database?: string;
  durationMinutes?: number;
  expiresAt?: string;
  revokedAt?: string;
  revokedBy?: string;
  lastSeenAt?: string;
}

interface DemoRequestsFile {
  requests: DemoAccessRequest[];
}

const PENDING_TTL_MS = 30 * 60_000;
const MAX_STORED_REQUESTS = 120;
const MAX_PENDING_GLOBAL = 12;
const IP_WINDOW_MS = 15 * 60_000;
const MAX_PER_IP_WINDOW = 5;

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function realDataDir(): string {
  return process.env.APP_DATA_DIR || path.join(process.cwd(), "data");
}

export function demoSandboxDir(): string {
  return path.join(realDataDir(), "demo");
}

export function demoBaselineDir(): string {
  return path.join(demoSandboxDir(), ".baseline");
}

function requestsFile(): string {
  return path.join(realDataDir(), "demo-requests.json");
}

/** Strict database safety guard: ONLY allows isolated demo DB names and refuses live BUSY databases. */
export function isSafeDemoDatabase(name: string | null | undefined, liveDbName?: string | null): boolean {
  const clean = String(name ?? "").trim();
  if (!/^[A-Za-z0-9_-]{3,64}$/.test(clean)) return false;
  if (!/demo/i.test(clean)) return false;
  if (clean.toLowerCase() === "busycomp0021_db12026") return false;
  if (liveDbName && clean.toLowerCase() === liveDbName.trim().toLowerCase()) return false;
  return true;
}

export function normalizeDemoModeSettings(raw?: Partial<DemoModeSettings> | null): DemoModeSettings {
  const dbCandidate = typeof raw?.database === "string" ? raw.database.trim() : "";
  const database = isSafeDemoDatabase(dbCandidate) ? dbCandidate : DEFAULT_DEMO_MODE_SETTINGS.database;
  const defaultRole: DemoGrantRole = raw?.defaultRole === "viewer" ? "viewer" : "admin";
  const durRaw = Number(raw?.defaultDurationMinutes);
  const defaultDurationMinutes =
    Number.isFinite(durRaw) && durRaw >= 15 && durRaw <= 1440
      ? Math.round(durRaw)
      : DEFAULT_DEMO_MODE_SETTINGS.defaultDurationMinutes;
  const active = raw?.active !== undefined ? Boolean(raw.active) : DEFAULT_DEMO_MODE_SETTINGS.active;
  const showLoginButton =
    raw?.showLoginButton !== undefined
      ? Boolean(raw.showLoginButton)
      : raw?.enabled !== undefined
        ? Boolean(raw.enabled)
        : DEFAULT_DEMO_MODE_SETTINGS.showLoginButton;
  return {
    active,
    showLoginButton,
    enabled: showLoginButton,
    database,
    defaultRole,
    defaultDurationMinutes,
    allowDemoSettingsEdit:
      raw?.allowDemoSettingsEdit !== undefined
        ? Boolean(raw.allowDemoSettingsEdit)
        : DEFAULT_DEMO_MODE_SETTINGS.allowDemoSettingsEdit,
  };
}

let cachedLiveDemoFlags: { at: number; mtimeMs: number; flags: DemoModeSettings } | null = null;

/** Fast, non-circular check of live `data/settings.json` Demo Mode flags (enforces instant master deactivation). */
export async function readLiveDemoModeFlags(): Promise<DemoModeSettings> {
  const file = path.join(realDataDir(), "settings.json");
  const now = Date.now();
  if (cachedLiveDemoFlags && now - cachedLiveDemoFlags.at < 250) return cachedLiveDemoFlags.flags;
  try {
    const st = await fs.stat(file);
    if (cachedLiveDemoFlags && cachedLiveDemoFlags.mtimeMs === st.mtimeMs) {
      cachedLiveDemoFlags.at = now;
      return cachedLiveDemoFlags.flags;
    }
    const parsed = JSON.parse(await fs.readFile(file, "utf8")) as { demoMode?: Partial<DemoModeSettings> };
    const flags = normalizeDemoModeSettings(parsed?.demoMode);
    cachedLiveDemoFlags = { at: now, mtimeMs: st.mtimeMs, flags };
    return flags;
  } catch {
    return { ...DEFAULT_DEMO_MODE_SETTINGS };
  }
}

export function clearLiveDemoFlagsCache(): void {
  cachedLiveDemoFlags = null;
}

function generateRequestCode(): string {
  const bytes = randomBytes(6);
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
  return `DM-${chars.slice(0, 3)}-${chars.slice(3)}`;
}

// ---------- Atomic serial persistence ----------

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

async function readAllRaw(): Promise<DemoAccessRequest[]> {
  try {
    const raw = await fs.readFile(requestsFile(), "utf8");
    if (!raw.trim()) return [];
    const parsed = JSON.parse(raw) as Partial<DemoRequestsFile>;
    return Array.isArray(parsed.requests) ? parsed.requests : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

async function writeAllRaw(requests: DemoAccessRequest[]) {
  await fs.mkdir(realDataDir(), { recursive: true });
  const trimmed = requests.slice(0, MAX_STORED_REQUESTS);
  const dest = requestsFile();
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify({ requests: trimmed }, null, 2), "utf8");
  await renameSafe(tmp, dest);
}

/** Auto-marks expired pending requests and expired approved sessions in memory (and persists when called inside a write). */
function applyExpirations(list: DemoAccessRequest[], nowMs = Date.now()): { list: DemoAccessRequest[]; changed: boolean } {
  let changed = false;
  const next = list.map((r) => {
    if (r.status === "pending" && Date.parse(r.pendingExpiresAt) <= nowMs) {
      changed = true;
      return { ...r, status: "expired" as const };
    }
    if (r.status === "approved" && r.expiresAt && Date.parse(r.expiresAt) <= nowMs) {
      changed = true;
      return { ...r, status: "expired" as const };
    }
    return r;
  });
  return { list: next, changed };
}

export async function listDemoRequests(): Promise<DemoAccessRequest[]> {
  const raw = await readAllRaw();
  const { list } = applyExpirations(raw);
  return list.sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
}

export async function countPendingDemoRequests(): Promise<number> {
  const list = await listDemoRequests();
  return list.filter((r) => r.status === "pending").length;
}

export async function getDemoRequest(id: string): Promise<DemoAccessRequest | null> {
  if (!id) return null;
  const list = await listDemoRequests();
  return list.find((r) => r.id === id) ?? null;
}

export async function createDemoRequest(input: {
  requesterName: string;
  company?: string;
  purpose?: string;
  ip: string;
  deviceSummary: string;
}): Promise<{ ok: true; request: DemoAccessRequest } | { ok: false; error: string }> {
  const requesterName = input.requesterName.trim().slice(0, 60);
  if (requesterName.length < 2) {
    return { ok: false, error: "Enter your name (at least 2 characters)." };
  }
  const company = input.company?.trim().slice(0, 80) || undefined;
  const purpose = input.purpose?.trim().slice(0, 160) || undefined;

  return serial(async () => {
    const nowMs = Date.now();
    const { list } = applyExpirations(await readAllRaw(), nowMs);

    // Rate-limit per IP to prevent notification flooding on public /login
    const ip = input.ip || "direct";
    const recentFromIp = list.filter((r) => r.ip === ip && nowMs - Date.parse(r.requestedAt) < IP_WINDOW_MS);
    if (recentFromIp.length >= MAX_PER_IP_WINDOW) {
      return { ok: false, error: "Too many Demo Mode requests from this network. Try again in a few minutes." };
    }

    const pendingCount = list.filter((r) => r.status === "pending").length;
    if (pendingCount >= MAX_PENDING_GLOBAL) {
      return { ok: false, error: "Several Demo Mode requests are already waiting for the Super Admin. Try again shortly." };
    }

    const nowIso = new Date(nowMs).toISOString();
    const req: DemoAccessRequest = {
      id: randomUUID(),
      code: generateRequestCode(),
      requesterName,
      company,
      purpose,
      status: "pending",
      requestedAt: nowIso,
      pendingExpiresAt: new Date(nowMs + PENDING_TTL_MS).toISOString(),
      ip,
      deviceSummary: input.deviceSummary.trim().slice(0, 140) || "Browser",
    };
    list.unshift(req);
    await writeAllRaw(list);
    return { ok: true, request: req };
  });
}

export async function cancelDemoRequest(id: string): Promise<void> {
  if (!id) return;
  await serial(async () => {
    const { list } = applyExpirations(await readAllRaw());
    const idx = list.findIndex((r) => r.id === id);
    if (idx >= 0 && list[idx].status === "pending") {
      list[idx] = { ...list[idx], status: "cancelled", decidedAt: new Date().toISOString() };
      await writeAllRaw(list);
    }
  });
}

export async function approveDemoRequest(input: {
  id: string;
  by: string;
  grantRole: DemoGrantRole;
  database: string;
  durationMinutes: number;
  liveDbName?: string | null;
  note?: string;
}): Promise<{ ok: true; request: DemoAccessRequest } | { ok: false; error: string }> {
  if (!isSafeDemoDatabase(input.database, input.liveDbName)) {
    return { ok: false, error: `Refused: "${input.database}" is not a valid isolated demo database name.` };
  }
  const durationMinutes = Math.min(1440, Math.max(15, Math.round(Number(input.durationMinutes) || 120)));
  const grantRole: DemoGrantRole = input.grantRole === "viewer" ? "viewer" : "admin";

  return serial(async () => {
    const nowMs = Date.now();
    const { list } = applyExpirations(await readAllRaw(), nowMs);
    const idx = list.findIndex((r) => r.id === input.id);
    if (idx < 0) return { ok: false, error: "Demo request not found." };
    if (list[idx].status !== "pending") {
      return { ok: false, error: `This request is already ${list[idx].status}.` };
    }
    const nowIso = new Date(nowMs).toISOString();
    const updated: DemoAccessRequest = {
      ...list[idx],
      status: "approved",
      decidedAt: nowIso,
      decidedBy: input.by,
      decisionNote: input.note?.trim().slice(0, 140) || undefined,
      grantRole,
      database: input.database.trim(),
      durationMinutes,
      expiresAt: new Date(nowMs + durationMinutes * 60_000).toISOString(),
    };
    list[idx] = updated;
    await writeAllRaw(list);
    return { ok: true, request: updated };
  });
}

export async function rejectDemoRequest(input: {
  id: string;
  by: string;
  note?: string;
}): Promise<{ ok: true; request: DemoAccessRequest } | { ok: false; error: string }> {
  return serial(async () => {
    const nowMs = Date.now();
    const { list } = applyExpirations(await readAllRaw(), nowMs);
    const idx = list.findIndex((r) => r.id === input.id);
    if (idx < 0) return { ok: false, error: "Demo request not found." };
    if (list[idx].status !== "pending") {
      return { ok: false, error: `This request is already ${list[idx].status}.` };
    }
    const updated: DemoAccessRequest = {
      ...list[idx],
      status: "rejected",
      decidedAt: new Date(nowMs).toISOString(),
      decidedBy: input.by,
      decisionNote: input.note?.trim().slice(0, 140) || undefined,
    };
    list[idx] = updated;
    await writeAllRaw(list);
    return { ok: true, request: updated };
  });
}

export async function revokeDemoSession(input: {
  id: string;
  by: string;
}): Promise<{ ok: true; request: DemoAccessRequest } | { ok: false; error: string }> {
  return serial(async () => {
    const nowMs = Date.now();
    const { list } = applyExpirations(await readAllRaw(), nowMs);
    const idx = list.findIndex((r) => r.id === input.id);
    if (idx < 0) return { ok: false, error: "Demo session not found." };
    if (list[idx].status !== "approved") {
      return { ok: false, error: `This session is already ${list[idx].status}.` };
    }
    const nowIso = new Date(nowMs).toISOString();
    const updated: DemoAccessRequest = {
      ...list[idx],
      status: "revoked",
      revokedAt: nowIso,
      revokedBy: input.by,
    };
    list[idx] = updated;
    await writeAllRaw(list);
    return { ok: true, request: updated };
  });
}

export async function extendDemoSession(input: {
  id: string;
  addMinutes: number;
  by: string;
}): Promise<{ ok: true; request: DemoAccessRequest } | { ok: false; error: string }> {
  const add = Math.min(720, Math.max(15, Math.round(Number(input.addMinutes) || 60)));
  return serial(async () => {
    const nowMs = Date.now();
    const { list } = applyExpirations(await readAllRaw(), nowMs);
    const idx = list.findIndex((r) => r.id === input.id);
    if (idx < 0) return { ok: false, error: "Demo session not found." };
    if (list[idx].status !== "approved" || !list[idx].expiresAt) {
      return { ok: false, error: "Only active demo sessions can be extended." };
    }
    const baseMs = Math.max(nowMs, Date.parse(list[idx].expiresAt));
    const maxCapMs = nowMs + 24 * 60 * 60_000;
    const nextExp = new Date(Math.min(maxCapMs, baseMs + add * 60_000)).toISOString();
    const updated: DemoAccessRequest = {
      ...list[idx],
      expiresAt: nextExp,
      durationMinutes: (list[idx].durationMinutes ?? 120) + add,
      decidedBy: input.by,
    };
    list[idx] = updated;
    await writeAllRaw(list);
    return { ok: true, request: updated };
  });
}

// Throttled in-memory lastSeen tracker to avoid rewriting JSON on every HTTP hit
const lastSeenTouch = new Map<string, number>();

export function touchDemoSession(id: string): void {
  const now = Date.now();
  if (now - (lastSeenTouch.get(id) ?? 0) < 60_000) return;
  lastSeenTouch.set(id, now);
  void serial(async () => {
    const raw = await readAllRaw();
    const idx = raw.findIndex((r) => r.id === id);
    if (idx >= 0 && raw[idx].status === "approved") {
      raw[idx] = { ...raw[idx], lastSeenAt: new Date(now).toISOString() };
      await writeAllRaw(raw);
    }
  }).catch(() => undefined);
}

// ---------- Sandbox Folder Helpers (`data/demo/` + `.baseline/`) ----------

const SANDBOX_JSON_FILES = [
  "settings.json",
  "customer-locations.json",
  "delivery-routes.json",
  "route-dispatches.json",
  "quotes.json",
  "collections-crm.json",
  "cheque-tracker.json",
  "supplier-contacts.json",
  "purchase-orders.json",
  "day-closes.json",
  "price-monitor.json",
  "ai-insights.json",
  "sms-history.json",
] as const;

export async function getDemoSandboxStatus(): Promise<{
  ready: boolean;
  hasBaseline: boolean;
  filesPresent: number;
  totalFiles: number;
}> {
  const dir = demoSandboxDir();
  const base = demoBaselineDir();
  let filesPresent = 0;
  for (const name of SANDBOX_JSON_FILES) {
    try {
      await fs.access(path.join(dir, name));
      filesPresent += 1;
    } catch {
      // missing
    }
  }
  let hasBaseline = false;
  try {
    await fs.access(path.join(base, "settings.json"));
    hasBaseline = true;
  } catch {
    hasBaseline = false;
  }
  return {
    ready: filesPresent >= 5,
    hasBaseline,
    filesPresent,
    totalFiles: SANDBOX_JSON_FILES.length,
  };
}

/** Restores `data/demo/*.json` cleanly from `data/demo/.baseline/*.json` so Super Admin can reset edits anytime. */
export async function resetDemoSandboxFiles(): Promise<{ ok: true; restored: number } | { ok: false; error: string }> {
  const dir = demoSandboxDir();
  const base = demoBaselineDir();
  let restored = 0;
  try {
    await fs.mkdir(dir, { recursive: true });
    for (const name of SANDBOX_JSON_FILES) {
      const src = path.join(base, name);
      try {
        await fs.copyFile(src, path.join(dir, name));
        restored += 1;
      } catch {
        // optional file missing in baseline
      }
    }
    if (restored === 0) {
      return { ok: false, error: "No demo sandbox baseline found. Run `npm run demo:sandbox` to generate clean demo fixtures." };
    }
    return { ok: true, restored };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Could not reset demo sandbox files." };
  }
}
