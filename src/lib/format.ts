const moneyFmt = new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const intFmt = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 0 });
const qtyFmt = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 3 });
const compactFmt = new Intl.NumberFormat("en-LK", { notation: "compact", maximumFractionDigits: 1 });

export function money(v: unknown): string {
  const n = Number(v ?? 0);
  return moneyFmt.format(Math.abs(n) < 0.005 ? 0 : n);
}

export function int(v: unknown): string {
  return intFmt.format(Number(v ?? 0));
}

export function qty(v: unknown): string {
  const n = Number(v ?? 0);
  return qtyFmt.format(Math.abs(n) < 0.0005 ? 0 : n);
}

export function compact(v: unknown): string {
  return compactFmt.format(Number(v ?? 0));
}

/** BUSY signs: debit is negative, credit is positive. */
export function drCr(v: unknown): string {
  const n = Number(v ?? 0);
  if (Math.abs(n) < 0.005) return "0.00";
  return `${moneyFmt.format(Math.abs(n))} ${n < 0 ? "Dr" : "Cr"}`;
}

/** Dates from BUSY are calendar days stored at midnight; always read them in UTC. */
export function date(v: unknown): string {
  if (!v) return "";
  const d = v instanceof Date ? v : new Date(String(v));
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() < 1900) return "";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

export function dateTime(v: unknown): string {
  if (!v) return "";
  const d = v instanceof Date ? v : new Date(String(v));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
}

/** Local timestamps written by this app (ISO strings) shown in the server's time zone. */
export function appTime(iso: string | undefined | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** A real calendar day written YYYY-MM-DD (not just the shape: 2026-13-45 and 2026-02-30 are refused). */
export function isDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && isoDay(d) === s;
}

/**
 * Today (or `d`) as YYYY-MM-DD in this computer's time zone, i.e. the shop's date. toISOString() would give the UTC
 * date, which in Sri Lanka is still yesterday until 05:30.
 */
export function localDay(d: Date = new Date()): string {
  return d.toLocaleDateString("en-CA");
}
