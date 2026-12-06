import "server-only";

/**
 * Shared in-memory login throttling registry (keyed by lowercase username on globalThis so
 * pages, actions and Settings > Security share the exact same live lockout state).
 */

type Fail = { count: number; until: number };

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
  // Keep memory bounded if an automated scan tries many unknown usernames.
  if (fails.size > 500) {
    for (const [k, v] of fails.entries()) {
      if (v.until <= now) fails.delete(k);
    }
    if (fails.size > 1000) {
      const oldest = fails.keys().next().value;
      if (oldest !== undefined) fails.delete(oldest);
    }
  }
  const prev = fails.get(key);
  const count = (prev && prev.until && prev.until <= now ? 0 : prev?.count ?? 0) + 1;
  fails.set(key, { count, until: count >= maxFails ? now + lockMs : 0 });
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
