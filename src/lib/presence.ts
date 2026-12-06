import "server-only";

/**
 * Lightweight in-memory live presence registry (zero disk writes, shared across routes & actions on globalThis).
 * Tracks which authenticated users are actively logged in right now via:
 *   1) server-side touches on authenticated requests (`getCurrentUser` / sign-in), and
 *   2) lightweight 25s client heartbeats (`POST /api/presence`) with immediate tab-close `leave` beacons.
 * Entries expire automatically after ONLINE_TTL_MS if a device disconnects abruptly without signing out.
 */

export const ONLINE_TTL_MS = 75_000;

export interface PresenceEntry {
  userId: string;
  username: string;
  /** Unique key per browser tab ("tab:<id>") or fallback per device ("dev:<deviceId|browser>"). */
  sessionKey: string;
  deviceId: string;
  deviceLabel: string;
  path?: string;
  lastSeenAt: number;
}

export interface UserPresenceDevice {
  id: string;
  label: string;
  path?: string;
  lastSeenAt: number;
}

export interface UserPresenceSummary {
  userId: string;
  online: boolean;
  lastSeenAt: number;
  sessionsCount: number;
  devices: UserPresenceDevice[];
  currentPath?: string;
}

type PresenceMap = Map<string, Map<string, PresenceEntry>>;

const holder = globalThis as unknown as { __mkcPresence?: PresenceMap };
const store: PresenceMap = (holder.__mkcPresence ??= new Map());

/** Human-friendly screen name from a pathname, shown in admin online tooltips and individual activity trails. */
export function screenNameForPath(pathname?: string): string | undefined {
  if (!pathname) return undefined;
  const p = pathname.split("?")[0];
  if (p === "/" || p === "/dashboard") return "Dashboard";
  if (/^\/sales\/\d+/.test(p)) return `Sales invoice #${p.split("/")[2]}`;
  if (p.startsWith("/sales")) return "Sales invoices";
  if (/^\/payments\/\d+/.test(p)) return `Payment / receipt #${p.split("/")[2]}`;
  if (p.startsWith("/payments")) return "Payments & receipts";
  if (/^\/customers\/[^/]+/.test(p)) return "Customer profile";
  if (p.startsWith("/customers")) return "Customers";
  if (p.startsWith("/price-monitor")) return "Price monitor";
  if (p.startsWith("/price-list")) return "Price list";
  if (/^\/items\/[^/]+/.test(p)) return "Item profile";
  if (p.startsWith("/items")) return "Items & stock";
  if (/^\/accounts\/[^/]+/.test(p)) return "Account ledger";
  if (p.startsWith("/accounts")) return "Accounts & ledgers";
  if (/^\/vouchers\/\d+/.test(p)) return `Voucher #${p.split("/")[2]}`;
  if (p.startsWith("/vouchers")) return "Purchases & returns";
  if (p.startsWith("/reports/customer-discounts/print")) return "Discounts A4 print";
  if (p.startsWith("/reports/customer-discounts")) return "Discounts report";
  if (p.startsWith("/reports")) return "Reports";
  if (p.startsWith("/analysis")) return "Analysis";
  if (p.startsWith("/years")) return "Financial years";
  if (p.startsWith("/search")) return "Search";
  if (p.startsWith("/account")) return "My account";
  if (/^\/admin\/users\/[^/]+\/activity/.test(p)) return "User activity dossier";
  if (p.startsWith("/admin/users")) return "Users & access";
  if (p.startsWith("/admin/devices")) return "Devices";
  if (p.startsWith("/admin/activity")) return "Activity log";
  if (p.startsWith("/admin/system")) return "Database & data";
  if (p.startsWith("/admin/settings")) return "Settings";
  return undefined;
}

type NavTrailMap = Map<string, { path: string; at: number }>;
const navHolder = globalThis as unknown as { __mkcNavTrail?: NavTrailMap };
const navTrail: NavTrailMap = (navHolder.__mkcNavTrail ??= new Map());

/**
 * Deduplicates screen-visit logging per user/device/tab so periodic presence heartbeats
 * or rapid reloads on the same route never spam activity.jsonl, while real route changes are captured.
 */
export function shouldLogNavigation(userId: string, deviceId: string | undefined, tabId: string | undefined, path: string): boolean {
  const cleanPath = path.trim();
  if (!cleanPath.startsWith("/")) return false;
  const key = `${userId}:${deviceId || "browser"}:${tabId || "default"}`;
  const now = Date.now();
  const prev = navTrail.get(key);
  if (prev && prev.path === cleanPath && now - prev.at < 10 * 60_000) return false;
  navTrail.set(key, { path: cleanPath, at: now });
  if (navTrail.size > 500) {
    for (const [k, v] of navTrail.entries()) {
      if (now - v.at > 30 * 60_000) navTrail.delete(k);
    }
  }
  return true;
}

function pruneExpired(now = Date.now()) {
  for (const [userId, sessions] of store.entries()) {
    for (const [key, entry] of sessions.entries()) {
      if (now - entry.lastSeenAt > ONLINE_TTL_MS) sessions.delete(key);
    }
    if (sessions.size === 0) store.delete(userId);
  }
}

export function touchPresence(input: {
  userId: string;
  username: string;
  deviceId?: string | null;
  deviceLabel?: string | null;
  tabId?: string | null;
  path?: string | null;
}): void {
  const now = Date.now();
  const deviceId = input.deviceId?.trim() || "browser";
  const cleanTab = input.tabId && /^[A-Za-z0-9_-]{6,64}$/.test(input.tabId) ? input.tabId : null;
  const sessionKey = cleanTab ? `tab:${cleanTab}` : `dev:${deviceId}`;

  let sessions = store.get(input.userId);
  if (!sessions) {
    sessions = new Map();
    store.set(input.userId, sessions);
  }

  const prev = sessions.get(sessionKey);
  const devFallbackKey = `dev:${deviceId}`;

  // Once a real tab heartbeat arrives for this device, replace the SSR fallback entry so 1 tab never counts as 2 sessions.
  if (cleanTab) {
    sessions.delete(devFallbackKey);
  } else {
    // If this device already has an active tab heartbeat, just refresh its timestamp without adding a duplicate dev fallback.
    let updatedExistingTab = false;
    for (const entry of sessions.values()) {
      if (entry.deviceId === deviceId && entry.sessionKey.startsWith("tab:") && now - entry.lastSeenAt <= ONLINE_TTL_MS) {
        entry.lastSeenAt = now;
        if (input.deviceLabel) entry.deviceLabel = input.deviceLabel;
        updatedExistingTab = true;
      }
    }
    if (updatedExistingTab) return;
  }

  const cleanPath = input.path && input.path.startsWith("/") ? input.path.slice(0, 120) : prev?.path;
  sessions.set(sessionKey, {
    userId: input.userId,
    username: input.username,
    sessionKey,
    deviceId,
    deviceLabel: input.deviceLabel?.trim() || prev?.deviceLabel || "Web browser",
    path: cleanPath,
    lastSeenAt: now,
  });

  // Cap per-user tracked tabs to prevent runaway memory from unusual clients.
  if (sessions.size > 16) {
    const oldest = [...sessions.values()].sort((a, b) => a.lastSeenAt - b.lastSeenAt)[0];
    if (oldest) sessions.delete(oldest.sessionKey);
  }
}

/** Removes a single tab or device entry (e.g. when a tab closes or a user clicks Sign out on one browser). */
export function leavePresence(userId: string, tabId?: string | null, deviceId?: string | null): void {
  const sessions = store.get(userId);
  if (!sessions) return;
  const cleanTab = tabId && /^[A-Za-z0-9_-]{6,64}$/.test(tabId) ? tabId : null;
  if (cleanTab) {
    const devKey = deviceId?.trim() || "browser";
    sessions.delete(`tab:${cleanTab}`);
    const hasOtherTabsOnDevice = [...sessions.values()].some((e) => e.deviceId === devKey && e.sessionKey.startsWith("tab:"));
    if (!hasOtherTabsOnDevice) sessions.delete(`dev:${devKey}`);
  } else if (deviceId) {
    for (const [key, entry] of sessions.entries()) {
      if (entry.deviceId === deviceId) sessions.delete(key);
    }
  } else {
    sessions.clear();
  }
  if (sessions.size === 0) store.delete(userId);
}

/** Immediately removes all live presence entries for a user (used on admin Sign Out, Block, Delete, Password Reset). */
export function clearUserPresence(userId: string, keepDeviceId?: string | null): void {
  if (!keepDeviceId) {
    store.delete(userId);
    return;
  }
  const sessions = store.get(userId);
  if (!sessions) return;
  for (const [key, entry] of sessions.entries()) {
    if (entry.deviceId !== keepDeviceId) sessions.delete(key);
  }
  if (sessions.size === 0) store.delete(userId);
}

/** Immediately removes live presence entries belonging to a specific device (e.g. device blocked/signed out). */
export function clearDevicePresence(deviceId: string): void {
  for (const [userId, sessions] of store.entries()) {
    for (const [key, entry] of sessions.entries()) {
      if (entry.deviceId === deviceId) sessions.delete(key);
    }
    if (sessions.size === 0) store.delete(userId);
  }
}

/** Immediately updates the displayed device nickname across all active live presence sessions for that device. */
export function renameDevicePresence(deviceId: string, deviceLabel: string): void {
  const clean = deviceLabel.trim();
  if (!clean) return;
  for (const sessions of store.values()) {
    for (const entry of sessions.values()) {
      if (entry.deviceId === deviceId) {
        entry.deviceLabel = clean;
      }
    }
  }
}

export function getOnlineState(): { at: number; online: Record<string, UserPresenceSummary> } {
  const at = Date.now();
  return { at, online: getOnlineSnapshot(at) };
}

/** Returns a JSON-serializable map of all currently online users keyed by userId. */
export function getOnlineSnapshot(now = Date.now()): Record<string, UserPresenceSummary> {
  pruneExpired(now);
  const out: Record<string, UserPresenceSummary> = {};

  for (const [userId, sessions] of store.entries()) {
    const byDevice = new Map<string, UserPresenceDevice>();
    let latestSeen = 0;
    let latestPath: string | undefined;

    for (const entry of sessions.values()) {
      if (entry.lastSeenAt >= latestSeen) {
        latestSeen = entry.lastSeenAt;
        if (entry.path) latestPath = entry.path;
      }
      const existing = byDevice.get(entry.deviceId);
      if (!existing || entry.lastSeenAt >= existing.lastSeenAt) {
        byDevice.set(entry.deviceId, {
          id: entry.deviceId,
          label: entry.deviceLabel,
          path: entry.path ?? existing?.path,
          lastSeenAt: entry.lastSeenAt,
        });
      }
    }

    const devices = [...byDevice.values()].sort((a, b) => b.lastSeenAt - a.lastSeenAt);
    if (devices.length === 0) continue;

    out[userId] = {
      userId,
      online: true,
      lastSeenAt: latestSeen,
      sessionsCount: devices.length,
      devices,
      currentPath: latestPath ?? devices[0]?.path,
    };
  }

  return out;
}

export function isUserOnline(userId: string): boolean {
  pruneExpired();
  return (store.get(userId)?.size ?? 0) > 0;
}
