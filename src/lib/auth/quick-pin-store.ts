import "server-only";
import bcrypt from "bcryptjs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { realDataDir } from "@/lib/demo-mode";
import {
  QUICK_PIN_FULL_LOGIN_MAX_DAYS,
  QUICK_PIN_IDLE_MINUTES,
  QUICK_PIN_MAX_ATTEMPTS,
} from "./quick-pin-policy";

/**
 * Server-only Quick PIN store (`data/quick-pins.json`).
 *
 * Security invariants:
 * - Never stores plain-text PINs or plain-text device tokens:
 *   - `tokenHash`: SHA-256 hex digest of the browser's 32-byte random `mkc_pin_device` cookie.
 *   - `pinHash`: bcrypt hash (cost 12) of the 4-digit PIN.
 * - Stored strictly in `realDataDir()` (never in SQL Server and never inside `data/demo/`).
 * - Requires BOTH a valid `mkc_pin_device` cookie AND the matching PIN.
 * - Automatically deletes the device PIN record on the 5th failed attempt.
 * - Enforces 30-day `lastFullLoginAt` freshness and 15-minute `quick` session inactivity on the server.
 */

export interface QuickPinDeviceRecord {
  id: string;
  tokenHash: string;
  userId: string;
  deviceId?: string;
  pinHash: string;
  failedAttempts: number;
  createdAt: string;
  lastUsedAt?: string;
  lastFullLoginAt: string;
  quickLastActiveAt?: string;
}

interface QuickPinsFile {
  pins: QuickPinDeviceRecord[];
}

const DAY_MS = 86_400_000;
const FULL_LOGIN_MAX_MS = QUICK_PIN_FULL_LOGIN_MAX_DAYS * DAY_MS;
const QUICK_IDLE_MAX_MS = QUICK_PIN_IDLE_MINUTES * 60_000;
const ACTIVITY_PERSIST_INTERVAL_MS = 20_000;

let dummyPinHash: string | null = null;
function getDummyPinHash(): string {
  return (dummyPinHash ??= bcrypt.hashSync("9047", 12));
}

/** In-memory high-resolution tracker for quick-session activity so every page load doesn't block on disk writes. */
const globalState = globalThis as unknown as {
  __mkcQuickPinQueue?: Promise<void>;
  __mkcQuickPinActiveMs?: Map<string, number>;
};
const activeMsMap = (globalState.__mkcQuickPinActiveMs ??= new Map<string, number>());

function storePath(): string {
  return path.join(realDataDir(), "quick-pins.json");
}

export function newPinDeviceToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashPinDeviceToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

async function readStore(): Promise<QuickPinsFile> {
  try {
    const raw = await fs.readFile(storePath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<QuickPinsFile>;
    if (!Array.isArray(parsed.pins)) return { pins: [] };
    return {
      pins: parsed.pins.filter(
        (r): r is QuickPinDeviceRecord =>
          Boolean(
            r &&
              typeof r.id === "string" &&
              typeof r.tokenHash === "string" &&
              typeof r.userId === "string" &&
              typeof r.pinHash === "string" &&
              typeof r.failedAttempts === "number" &&
              typeof r.createdAt === "string" &&
              typeof r.lastFullLoginAt === "string",
          ),
      ),
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { pins: [] };
    throw err;
  }
}

async function writeStore(data: QuickPinsFile): Promise<void> {
  const file = storePath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
  await fs.rename(tmp, file);
}

function withStoreLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = globalState.__mkcQuickPinQueue ?? Promise.resolve();
  const run = prev.then(fn, fn);
  globalState.__mkcQuickPinQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function isQuickPinFullLoginExpired(
  rec: Pick<QuickPinDeviceRecord, "lastFullLoginAt">,
  nowMs = Date.now(),
): boolean {
  const ts = Date.parse(rec.lastFullLoginAt);
  if (!Number.isFinite(ts)) return true;
  return nowMs - ts > FULL_LOGIN_MAX_MS;
}

export function isQuickSessionIdleExpired(
  rec: Pick<QuickPinDeviceRecord, "id" | "quickLastActiveAt" | "lastUsedAt">,
  nowMs = Date.now(),
): boolean {
  const memTs = activeMsMap.get(rec.id);
  const diskTs = Date.parse(rec.quickLastActiveAt ?? rec.lastUsedAt ?? "");
  const latest = Math.max(memTs ?? 0, Number.isFinite(diskTs) ? diskTs : 0);
  if (!latest) return true;
  return nowMs - latest > QUICK_IDLE_MAX_MS;
}

export async function findQuickPinByToken(rawToken: string | undefined): Promise<QuickPinDeviceRecord | null> {
  if (!rawToken || rawToken.length < 20) return null;
  const th = hashPinDeviceToken(rawToken);
  const { pins } = await readStore();
  return pins.find((p) => p.tokenHash === th) ?? null;
}

export async function findQuickPinById(id: string | undefined): Promise<QuickPinDeviceRecord | null> {
  if (!id) return null;
  const { pins } = await readStore();
  return pins.find((p) => p.id === id) ?? null;
}

/**
 * Enables or replaces the Quick PIN on this specific browser/device.
 * Always rotates the random device token and hashes the PIN with bcrypt (cost 12).
 */
export async function saveQuickPinForDevice(params: {
  existingToken?: string;
  userId: string;
  deviceId?: string;
  pin: string;
  lastFullLoginAt?: string;
}): Promise<{ record: QuickPinDeviceRecord; rawToken: string }> {
  const pinHash = await bcrypt.hash(params.pin, 12);
  const rawToken = newPinDeviceToken();
  const tokenHash = hashPinDeviceToken(rawToken);
  const oldHash = params.existingToken ? hashPinDeviceToken(params.existingToken) : null;
  const now = new Date().toISOString();

  return withStoreLock(async () => {
    const store = await readStore();
    const filtered = store.pins.filter((p) => {
      if (oldHash && p.tokenHash === oldHash) {
        activeMsMap.delete(p.id);
        return false;
      }
      return true;
    });
    const record: QuickPinDeviceRecord = {
      id: randomUUID(),
      tokenHash,
      userId: params.userId,
      ...(params.deviceId ? { deviceId: params.deviceId } : {}),
      pinHash,
      failedAttempts: 0,
      createdAt: now,
      lastFullLoginAt: params.lastFullLoginAt ?? now,
    };
    filtered.push(record);
    await writeStore({ pins: filtered });
    return { record, rawToken };
  });
}

/**
 * Refreshes `lastFullLoginAt` (and clears failedAttempts) when the owner completes a full password (+2FA) login
 * on a browser that already has a Quick PIN set up. If the cookie belonged to a different user, revokes it.
 */
export async function syncQuickPinOnFullLogin(
  rawToken: string | undefined,
  userId: string,
  deviceId?: string,
): Promise<"updated" | "revoked_other_user" | "none"> {
  if (!rawToken || rawToken.length < 20) return "none";
  const th = hashPinDeviceToken(rawToken);
  const now = new Date().toISOString();

  return withStoreLock(async () => {
    const store = await readStore();
    const idx = store.pins.findIndex((p) => p.tokenHash === th);
    if (idx < 0) return "none";
    const existing = store.pins[idx]!;
    if (existing.userId !== userId) {
      activeMsMap.delete(existing.id);
      store.pins.splice(idx, 1);
      await writeStore(store);
      return "revoked_other_user";
    }
    store.pins[idx] = {
      ...existing,
      ...(deviceId ? { deviceId } : {}),
      failedAttempts: 0,
      lastFullLoginAt: now,
    };
    await writeStore(store);
    return "updated";
  });
}

export type VerifyQuickPinResult =
  | { status: "missing" }
  | { status: "expired"; userId: string; deviceId?: string }
  | { status: "wrong"; userId: string; deviceId?: string; attemptsLeft: number }
  | { status: "locked"; userId: string; deviceId?: string }
  | { status: "ok"; record: QuickPinDeviceRecord };

/**
 * Verifies a Quick PIN attempt on the server.
 * - Requires BOTH a valid `mkc_pin_device` cookie token AND matching `pinHash`.
 * - Runs constant-time dummy bcrypt compare if token is missing so timing never leaks token validity.
 * - Increments `failedAttempts` per device; on the 5th wrong PIN, deletes the record immediately.
 */
export async function verifyQuickPinAttempt(
  rawToken: string | undefined,
  pin: string,
): Promise<VerifyQuickPinResult> {
  if (!rawToken || rawToken.length < 20) {
    await bcrypt.compare(pin || "0000", getDummyPinHash());
    return { status: "missing" };
  }
  const th = hashPinDeviceToken(rawToken);

  return withStoreLock(async () => {
    const store = await readStore();
    const idx = store.pins.findIndex((p) => p.tokenHash === th);
    if (idx < 0) {
      await bcrypt.compare(pin || "0000", getDummyPinHash());
      return { status: "missing" };
    }

    const rec = store.pins[idx]!;
    if (isQuickPinFullLoginExpired(rec)) {
      activeMsMap.delete(rec.id);
      store.pins.splice(idx, 1);
      await writeStore(store);
      return { status: "expired", userId: rec.userId, deviceId: rec.deviceId };
    }

    const validDigitFormat = typeof pin === "string" && /^\d{4}$/.test(pin);
    const matches = validDigitFormat && (await bcrypt.compare(pin, rec.pinHash));
    if (!matches) {
      const nextFails = rec.failedAttempts + 1;
      if (nextFails >= QUICK_PIN_MAX_ATTEMPTS) {
        activeMsMap.delete(rec.id);
        store.pins.splice(idx, 1);
        await writeStore(store);
        return { status: "locked", userId: rec.userId, deviceId: rec.deviceId };
      }
      store.pins[idx] = { ...rec, failedAttempts: nextFails };
      await writeStore(store);
      return {
        status: "wrong",
        userId: rec.userId,
        deviceId: rec.deviceId,
        attemptsLeft: QUICK_PIN_MAX_ATTEMPTS - nextFails,
      };
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const updated: QuickPinDeviceRecord = {
      ...rec,
      failedAttempts: 0,
      lastUsedAt: nowIso,
      quickLastActiveAt: nowIso,
    };
    store.pins[idx] = updated;
    activeMsMap.set(updated.id, nowMs);
    await writeStore(store);
    return { status: "ok", record: updated };
  });
}

/**
 * Checks that a `quick` session's device PIN record still exists, matches this browser's PIN cookie,
 * is within the 30-day full-login window, and has not been idle for more than 15 minutes.
 * Updates activity timestamp when `touchActivity !== false` (background pollers pass `false` so
 * automated heartbeats never defeat the 15-minute inactivity lock).
 */
export async function validateAndTouchQuickSession(params: {
  pinRecordId: string | undefined;
  rawToken: string | undefined;
  userId: string;
  touchActivity?: boolean;
}): Promise<"ok" | "idle_expired" | "invalid"> {
  const { pinRecordId, rawToken, userId, touchActivity = true } = params;
  if (!pinRecordId || !rawToken || rawToken.length < 20) return "invalid";
  const th = hashPinDeviceToken(rawToken);
  const store = await readStore();
  const rec = store.pins.find((p) => p.id === pinRecordId);
  if (!rec || rec.tokenHash !== th || rec.userId !== userId) return "invalid";
  if (isQuickPinFullLoginExpired(rec)) return "invalid";

  const nowMs = Date.now();
  if (isQuickSessionIdleExpired(rec, nowMs)) {
    activeMsMap.delete(rec.id);
    return "idle_expired";
  }

  if (!touchActivity) {
    return "ok";
  }

  activeMsMap.set(rec.id, nowMs);
  const persistedMs = Date.parse(rec.quickLastActiveAt ?? "");
  if (!Number.isFinite(persistedMs) || nowMs - persistedMs >= ACTIVITY_PERSIST_INTERVAL_MS) {
    const nowIso = new Date(nowMs).toISOString();
    void withStoreLock(async () => {
      const latest = await readStore();
      const idx = latest.pins.findIndex((p) => p.id === rec.id);
      if (idx >= 0) {
        latest.pins[idx] = { ...latest.pins[idx]!, quickLastActiveAt: nowIso };
        await writeStore(latest);
      }
    }).catch(() => {});
  }
  return "ok";
}

/** Deletes the Quick PIN associated with this browser's `mkc_pin_device` cookie (e.g. on "Sign out" or disable). */
export async function revokeQuickPinByToken(rawToken: string | undefined): Promise<QuickPinDeviceRecord | null> {
  if (!rawToken || rawToken.length < 20) return null;
  const th = hashPinDeviceToken(rawToken);
  return withStoreLock(async () => {
    const store = await readStore();
    const idx = store.pins.findIndex((p) => p.tokenHash === th);
    if (idx < 0) return null;
    const [removed] = store.pins.splice(idx, 1);
    if (removed) activeMsMap.delete(removed.id);
    await writeStore(store);
    return removed ?? null;
  });
}

/** Cancels Quick PIN on every device for `userId` (password change, password reset, sign-out-all-devices, block/delete). */
export async function revokeAllQuickPinsForUser(userId: string): Promise<number> {
  return withStoreLock(async () => {
    const store = await readStore();
    let removed = 0;
    const remaining = store.pins.filter((p) => {
      if (p.userId === userId) {
        activeMsMap.delete(p.id);
        removed++;
        return false;
      }
      return true;
    });
    if (removed > 0) await writeStore({ pins: remaining });
    return removed;
  });
}

/** Cancels Quick PINs linked to a specific `DeviceRecord` id (when an admin blocks, forgets, or signs out a device). */
export async function revokeQuickPinsForDeviceId(deviceId: string): Promise<number> {
  return withStoreLock(async () => {
    const store = await readStore();
    let removed = 0;
    const remaining = store.pins.filter((p) => {
      if (p.deviceId === deviceId) {
        activeMsMap.delete(p.id);
        removed++;
        return false;
      }
      return true;
    });
    if (removed > 0) await writeStore({ pins: remaining });
    return removed;
  });
}

/** Cancels every Quick PIN across all users and devices ("Sign out all users"). */
export async function revokeAllQuickPinsEverywhere(): Promise<number> {
  return withStoreLock(async () => {
    const store = await readStore();
    const count = store.pins.length;
    activeMsMap.clear();
    if (count > 0) await writeStore({ pins: [] });
    return count;
  });
}
