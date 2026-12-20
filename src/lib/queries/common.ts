import "server-only";
import { currentDatabase, engineFor, onQueryCacheChange, query } from "@/lib/db";
import { isDay, isoDay } from "@/lib/format";
import { getSettings, type DefaultPeriod } from "@/lib/store";
import { clearActiveYearCache } from "@/lib/years";

export type SearchParams = Record<string, string | string[] | undefined>;

export function str(sp: SearchParams, key: string, fallback = ""): string {
  const v = sp[key];
  return (Array.isArray(v) ? v[0] : v)?.trim() ?? fallback;
}

export function num(sp: SearchParams, key: string, fallback = 0): number {
  const n = Number(str(sp, key));
  return Number.isFinite(n) && str(sp, key) !== "" ? n : fallback;
}

export function page(sp: SearchParams, pageSize = 50) {
  // Page numbers typed into the address are kept to a sane range (past the end just shows an empty page).
  const p = Math.min(100_000, Math.max(1, Math.floor(num(sp, "page", 1))));
  return { page: p, pageSize, offset: (p - 1) * pageSize };
}

export interface DataRange {
  first: string; // first voucher date in the data
  last: string; // last voucher date in the data
  fyStart: string; // start of the financial year that contains `last`
}

// On globalThis so a restore or connection change (API route) also refreshes the pages' copy. One entry per
// database: the active year ("") and any previous year someone is viewing.
const rangeStore = globalThis as unknown as { __mkcDataRanges?: Map<string, { at: number; value: DataRange }> };
const ranges = (rangeStore.__mkcDataRanges ??= new Map());

/** Forget the cached voucher date ranges (call after new data was restored). */
export function clearDataRangeCache() {
  ranges.clear();
  clearActiveYearCache();
}
onQueryCacheChange("dataRange", clearDataRangeCache);

/** Date span of the vouchers in the year being viewed, refreshed every 5 minutes. */
export async function getDataRange(): Promise<DataRange> {
  const database = await currentDatabase();
  // Per engine too: the MySQL copy can be a little behind SQL Server.
  const db = `${await engineFor(database)}:${(database ?? "").toLowerCase()}`;
  const cachedRange = ranges.get(db);
  if (cachedRange && Date.now() - cachedRange.at < 5 * 60_000) return cachedRange.value;
  const [row] = await query<{ first: Date | null; last: Date | null }>(
    "SELECT MIN(Date) AS first, MAX(Date) AS last FROM Tran1 WHERE VchType <> 61",
  );
  const last = row?.last ?? new Date();
  const first = row?.first ?? last;
  const fyYear = last.getUTCMonth() >= 3 ? last.getUTCFullYear() : last.getUTCFullYear() - 1;
  const value = { first: isoDay(first), last: isoDay(last), fyStart: `${fyYear}-04-01` };
  ranges.set(db, { at: Date.now(), value });
  return value;
}


/** Reads ?from=&to= (YYYY-MM-DD). Defaults to the financial year up to the last voucher. */
/** First day of the default range (Settings > Screens & defaults), counted back from the latest day with data. */
export function periodStart(period: DefaultPeriod, r: DataRange): string {
  const back = (days: number) => isoDay(new Date(Date.parse(`${r.last}T00:00:00Z`) - days * 86_400_000));
  switch (period) {
    case "month":
      return `${r.last.slice(0, 8)}01`;
    case "30d":
      return back(29);
    case "7d":
      return back(6);
    case "day":
      return r.last;
    default:
      return r.fyStart;
  }
}

export async function dateRange(sp: SearchParams, defaultPeriod?: DefaultPeriod) {
  const r = await getDataRange();
  let from = str(sp, "from");
  let to = str(sp, "to");
  if (!isDay(from)) from = periodStart(defaultPeriod ?? (await getSettings()).defaults.period, r);
  if (!isDay(to)) to = r.last;
  if (from > to) [from, to] = [to, from];
  return { from, to, data: r };
}

/**
 * The nearest day before (-1) or after (+1) `day` with vouchers of this type (sales bills by default), for stepping
 * one trading day at a time (a shop closed on Sundays skips them). Null when there is none in this year's data.
 */
export async function tradingDayNear(day: string, dir: -1 | 1, vchType = 9): Promise<string | null> {
  if (!isDay(day)) return null;
  const [row] = await query<{ d: string | null }>(
    dir < 0
      ? "SELECT CONVERT(char(10), MAX(Date), 23) AS d FROM Tran1 WHERE VchType = @t AND Date < CAST(@day AS datetime)"
      : "SELECT CONVERT(char(10), MIN(Date), 23) AS d FROM Tran1 WHERE VchType = @t AND Date > CAST(@day AS datetime)",
    { day, t: vchType },
  );
  return row?.d ?? null;
}

/** Escapes LIKE wildcards in user search text. */
export function likeText(s: string): string {
  return s.replace(/[\[\]%_]/g, (c) => `[${c}]`);
}
