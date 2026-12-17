import "server-only";

/**
 * Shared in-memory login throttling registry (keyed by lowercase username on globalThis so
 * pages, actions and Settings > Security share the exact same live lockout state).
 */

type Fail = { count: number; until: number; lastAt: number };

const STALE_UNLOCKED_MS = 15 * 60_000;
const store = globalThis as unknown as { __mkcLoginFails?: Map<string, Fail> };
const fails = (store.__mkcLoginFails ??= new Map());

export interface ActiveLockout {
  username: string;
  attempts: number;
  remainingSeconds: number;
  until: string;
}

export function lockedFor(key: string): number {
  const f = fails.get(key);
  return f && f.until > Date.now() ? f.until - Date.now() : 0;
}

export function recordFailureCount(key: string, maxFails: number, lockMs: number): number {
  const now = Date.now();
  // Keep memory bounded if an automated scan tries many unknown usernames, WITHOUT evicting active
  // lockouts or recent in-progress failure counters (prevents username-flood lockout reset bypass).
  if (fails.size > 500) {
    for (const [k, v] of fails.entries()) {
      const expiredLock = v.until > 0 && v.until <= now;
      const staleUnlocked = v.until === 0 && now - v.lastAt > STALE_UNLOCKED_MS;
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
  const expired = Boolean(prev && ((prev.until > 0 && prev.until <= now) || (prev.until === 0 && now - prev.lastAt > STALE_UNLOCKED_MS)));
  const count = (expired ? 0 : prev?.count ?? 0) + 1;
  fails.set(key, { count, until: count >= maxFails ? now + lockMs : 0, lastAt: now });
  return count;
}

export function clearLockoutFor(key: string): void {
  fails.delete(key);
}

/** Returns all usernames currently locked out after repeated failed sign-in attempts. */
export function listActiveLockouts(): ActiveLockout[] {
  const now = Date.now();
  const active: ActiveLockout[] = [];
  for (const [username, f] of fails.entries()) {
    if (f.until > now) {
      active.push({
        username,
        attempts: f.count,
        remainingSeconds: Math.max(1, Math.ceil((f.until - now) / 1000)),
        until: new Date(f.until).toISOString(),
      });
    } else if (f.until > 0 && f.until <= now) {
      fails.delete(username);
    }
  }
  return active.sort((a, b) => b.remainingSeconds - a.remainingSeconds);
}

/** Clears every active login lockout and failure counter. Returns how many locked usernames were unlocked. */
export function clearAllLockouts(): number {
  const now = Date.now();
  let unlocked = 0;
  for (const f of fails.values()) {
    if (f.until > now) unlocked += 1;
  }
  fails.clear();
  return unlocked;
}
