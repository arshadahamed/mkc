import "server-only";
import fs from "node:fs";
import path from "node:path";
import { deviceCode } from "./device-code";

/**
 * Shared login throttling registry (on globalThis so pages, actions and Settings > Security share the same live
 * state), saved to data/login-lockouts.json so a restart doesn't hand an attacker a fresh set of attempts.
 *
 * Keys (chosen in src/lib/auth/actions.ts):
 * - a lowercase username: failures from browsers this account has never signed in on;
 * - `dev:<device id>:<username>`: failures from a device this account has already signed in on, so a stranger
 *   locking the username out can't lock the owner out of their own devices;
 * - `ip:<address>`: the per-address limit across all usernames.
 * Each repeat lockout of the same key doubles its lock time (capped at 24 hours) until a day passes without
 * failures for it.
 */

type Fail = {
  count: number;
  until: number;
  lastAt: number;
  /** Lockouts in a row; the next lock lasts lockMs × 2^strikes. */
  strikes?: number;
};

const DEVICE_PREFIX = "dev:";

/** The throttling key for `username` signing in on one of the devices it has already used. */
export function deviceLockKey(deviceId: string, username: string): string {
  return `${DEVICE_PREFIX}${deviceId}:${username.toLowerCase()}`;
}

/** How a key reads in Settings > Security. */
function keyLabel(key: string): string {
  if (key.startsWith("ip:")) return `address ${key.slice(3)}`;
  if (key.startsWith(DEVICE_PREFIX)) {
    const rest = key.slice(DEVICE_PREFIX.length);
    const cut = rest.indexOf(":");
    if (cut > 0) return `${rest.slice(cut + 1)} on device ${deviceCode(rest.slice(0, cut))}`;
  }
  return key;
}

const STALE_UNLOCKED_MS = 15 * 60_000;
const STRIKE_MEMORY_MS = 24 * 3600_000;
const MAX_LOCK_MS = 24 * 3600_000;
const MAX_SAVED = 2000;

const store = globalThis as unknown as {
  __mkcLoginFails?: Map<string, Fail>;
  __mkcLoginFailsLoaded?: boolean;
  __mkcLoginFailsSaveTimer?: ReturnType<typeof setTimeout>;
  __mkcLoginFailsSaving?: Promise<void>;
};
const fails = (store.__mkcLoginFails ??= new Map());

/** Strikes are forgotten a day after the last failure or the end of the last lock, whichever is later. */
const strikesRemembered = (f: Fail, now: number) => Boolean(f.strikes) && now - Math.max(f.lastAt, f.until) < STRIKE_MEMORY_MS;

function file(): string {
  return path.join(/*turbopackIgnore: true*/ process.env.APP_DATA_DIR || path.join(process.cwd(), "data"), "login-lockouts.json");
}

function validFail(v: unknown): v is Fail {
  const f = v as Fail;
  return Boolean(f) && Number.isFinite(f.count) && Number.isFinite(f.until) && Number.isFinite(f.lastAt) && (f.strikes === undefined || Number.isFinite(f.strikes));
}

/** Loads saved lockouts once per process (synchronously, so lockedFor() stays synchronous). */
function ensureLoaded() {
  if (store.__mkcLoginFailsLoaded) return;
  store.__mkcLoginFailsLoaded = true;
  try {
    const parsed = JSON.parse(fs.readFileSync(file(), "utf8")) as { entries?: Record<string, unknown> };
    const now = Date.now();
    for (const [key, value] of Object.entries(parsed.entries ?? {})) {
      if (key.length > 200 || !validFail(value)) continue;
      if (worthKeeping(value, now)) {
        if (!fails.has(key)) fails.set(key, { count: value.count, until: value.until, lastAt: value.lastAt, strikes: value.strikes });
      }
    }
  } catch {
    // No saved file yet, or unreadable: start empty.
  }
}

function worthKeeping(f: Fail, now: number): boolean {
  return f.until > now || strikesRemembered(f, now) || now - f.lastAt < STALE_UNLOCKED_MS;
}

async function writeNow(): Promise<void> {
  const now = Date.now();
  const entries = [...fails.entries()].filter(([, f]) => worthKeeping(f, now));
  entries.sort((a, b) => b[1].lastAt - a[1].lastAt);
  const body = JSON.stringify({ savedAt: new Date(now).toISOString(), entries: Object.fromEntries(entries.slice(0, MAX_SAVED)) });
  const target = file();
  const tmp = `${target}.${process.pid}.${now}.tmp`;
  try {
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.writeFile(tmp, body, "utf8");
    for (let attempt = 0; ; attempt++) {
      try {
        await fs.promises.rename(tmp, target);
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (attempt < 3 && (code === "EPERM" || code === "EBUSY" || code === "EACCES")) {
          await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
  } catch {
    await fs.promises.rm(tmp, { force: true }).catch(() => undefined);
    // Saving is best effort: the in-memory registry still enforces every limit.
  }
}

/** Saves shortly after a change (several failures in a burst are written once). */
function scheduleSave() {
  if (store.__mkcLoginFailsSaveTimer) return;
  const timer = setTimeout(() => {
    store.__mkcLoginFailsSaveTimer = undefined;
    const previous = store.__mkcLoginFailsSaving ?? Promise.resolve();
    store.__mkcLoginFailsSaving = previous.then(writeNow, writeNow);
  }, 250);
  timer.unref?.();
  store.__mkcLoginFailsSaveTimer = timer;
}

export interface ActiveLockout {
  /** The registry key (unique; for React lists). */
  key: string;
  /** What is locked, as shown to administrators: a username, "<username> on device <code>" or "address <ip>". */
  username: string;
  attempts: number;
  remainingSeconds: number;
  until: string;
}

export function lockedFor(key: string): number {
  ensureLoaded();
  const f = fails.get(key);
  return f && f.until > Date.now() ? f.until - Date.now() : 0;
}

export function recordFailureCount(key: string, maxFails: number, lockMs: number): number {
  ensureLoaded();
  const now = Date.now();
  // Keep memory bounded if an automated scan tries many unknown usernames, WITHOUT evicting active
  // lockouts or recent in-progress failure counters (prevents username-flood lockout reset bypass).
  if (fails.size > 500) {
    for (const [k, v] of fails.entries()) {
      const expiredLock = v.until > 0 && v.until <= now && !strikesRemembered(v, now);
      const staleUnlocked = v.until === 0 && now - v.lastAt > STALE_UNLOCKED_MS && !strikesRemembered(v, now);
      if (expiredLock || staleUnlocked) fails.delete(k);
    }
    if (fails.size > 1000) {
      // Evict only the oldest unlocked single-attempt entry first; never evict actively locked keys.
      let victim: string | undefined;
      let victimAt = Infinity;
      for (const [k, v] of fails.entries()) {
        if (v.until <= now && v.count <= 1 && v.lastAt < victimAt) {
          victim = k;
          victimAt = v.lastAt;
        }
      }
      if (victim !== undefined) {
        fails.delete(victim);
      } else {
        // Fallback: oldest unlocked entry regardless of count
        for (const [k, v] of fails.entries()) {
          if (v.until <= now && v.lastAt < victimAt) {
            victim = k;
            victimAt = v.lastAt;
          }
        }
        if (victim !== undefined) fails.delete(victim);
      }
    }
  }
  const prev = fails.get(key);
  const lockOver = Boolean(prev && prev.until > 0 && prev.until <= now);
  const stale = Boolean(prev && prev.until === 0 && now - prev.lastAt > STALE_UNLOCKED_MS);
  const strikes = prev && strikesRemembered(prev, now) ? prev.strikes ?? 0 : 0;
  const count = (lockOver || stale ? 0 : prev?.count ?? 0) + 1;
  if (count >= maxFails) {
    const lockFor = Math.min(MAX_LOCK_MS, lockMs * 2 ** Math.min(strikes, 16));
    fails.set(key, { count, until: now + lockFor, lastAt: now, strikes: strikes + 1 });
  } else {
    fails.set(key, { count, until: 0, lastAt: now, ...(strikes ? { strikes } : {}) });
  }
  scheduleSave();
  return count;
}

export function clearLockoutFor(key: string): void {
  ensureLoaded();
  if (fails.delete(key)) scheduleSave();
}

/** Returns every username (and device or network address) currently locked out after repeated failed sign-in attempts. */
export function listActiveLockouts(): ActiveLockout[] {
  ensureLoaded();
  const now = Date.now();
  const active: ActiveLockout[] = [];
  for (const [key, f] of fails.entries()) {
    if (f.until > now) {
      active.push({
        key,
        username: keyLabel(key),
        attempts: f.count,
        remainingSeconds: Math.max(1, Math.ceil((f.until - now) / 1000)),
        until: new Date(f.until).toISOString(),
      });
    }
  }
  return active.sort((a, b) => b.remainingSeconds - a.remainingSeconds);
}

/** Clears every active login lockout and failure counter. Returns how many locked keys were unlocked. */
export function clearAllLockouts(): number {
  ensureLoaded();
  const now = Date.now();
  let unlocked = 0;
  for (const f of fails.values()) {
    if (f.until > now) unlocked += 1;
  }
  fails.clear();
  scheduleSave();
  return unlocked;
}
