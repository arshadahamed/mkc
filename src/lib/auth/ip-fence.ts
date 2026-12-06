/**
 * Pure helpers for viewer IP allowlist matching and shop-local quiet-hours evaluation.
 * Kept dependency-free so both server code and automated unit tests can invoke them directly.
 */

const SHOP_TZ = "Asia/Colombo";

/** Normalize an IP string (strips IPv6-mapped IPv4 prefix like ::ffff:192.168.1.5). */
export function normalizeIp(raw: string | null | undefined): string {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return "";
  if (s.startsWith("::ffff:")) return s.slice(7);
  return s;
}

/** Parse comma/newline-separated IP or prefix entries into a clean unique list. */
export function parseAllowedIps(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\r\n,;]+/)) {
    const clean = normalizeIp(part).replace(/\*+$/, "");
    if (!clean || clean.length > 64) continue;
    if (!/^[a-f0-9.:]+$|^direct$|^localhost$/.test(clean)) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
    if (out.length >= 40) break;
  }
  return out;
}

/**
 * Checks whether a client IP matches any allowed IP or prefix (e.g. "192.168.1." or "10.0.").
 * Local loopback aliases ("127.0.0.1", "::1", "localhost", "direct") match each other cleanly.
 */
export function ipMatchesAllowlist(clientIp: string, allowed: readonly string[]): boolean {
  if (!allowed.length) return true;
  const ip = normalizeIp(clientIp);
  if (!ip) return false;
  const isLoopback = ip === "127.0.0.1" || ip === "::1" || ip === "localhost" || ip === "direct";

  for (const entry of allowed) {
    const rule = normalizeIp(entry);
    if (!rule) continue;
    if (rule === ip) return true;
    if (isLoopback && (rule === "127.0.0.1" || rule === "::1" || rule === "localhost" || rule === "direct")) {
      return true;
    }
    // Prefix rule ending in '.' or ':' (e.g. "192.168.1." or "10.0.")
    if ((rule.endsWith(".") || rule.endsWith(":")) && ip.startsWith(rule)) {
      return true;
    }
  }
  return false;
}

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
};

/** Returns true if current shop time (Asia/Colombo) falls inside a quiet-hours window (supports overnight spans like 20:00 -> 07:00). */
export function isQuietHoursNow(from: string, to: string, now = new Date()): boolean {
  if (!/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to)) return false;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: SHOP_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const hh = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const mm = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const cur = hh * 60 + mm;
  const start = toMinutes(from);
  const end = toMinutes(to);
  if (start === end) return false;
  return start < end ? cur >= start && cur < end : cur >= start || cur < end;
}
