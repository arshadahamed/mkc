import type { SearchParams } from "@/lib/queries/common";

/**
 * Sorting from the URL, safely. Pages define a whitelist of sort keys -> SQL expressions;
 * only those expressions ever reach ORDER BY, so nothing typed into the URL can change the query.
 *
 *   ?sort=amount&dir=desc     (column header links)
 *   ?sort=amount:desc         (the "Sort by" select on phones)
 */

export type SortDir = "asc" | "desc";

export interface SortOption {
  /** One or more SQL expressions (or JS field names for in-memory lists), all sorted in the chosen direction. */
  sql: string | string[];
  /** Direction used when this column is first picked. */
  dir: SortDir;
  label: string;
  /** Tie-breaker appended as-is, e.g. "x.name ASC". */
  tie?: string;
}

export interface SortState<K extends string = string> {
  key: K;
  dir: SortDir;
  orderBy: string;
  isDefault: boolean;
}

function first(sp: SearchParams, key: string): string {
  const v = sp[key];
  return ((Array.isArray(v) ? v[0] : v) ?? "").trim();
}

export function readSort<T extends Record<string, SortOption>>(sp: SearchParams, options: T, fallback: keyof T & string, fallbackDir?: SortDir): SortState<keyof T & string> {
  const raw = first(sp, "sort");
  let [key, dir] = raw.includes(":") ? raw.split(":", 2) : [raw, first(sp, "dir")];
  if (!Object.prototype.hasOwnProperty.call(options, key)) {
    key = fallback;
    dir = dir || fallbackDir || "";
  }
  const opt = options[key];
  const d: SortDir = dir === "asc" || dir === "desc" ? dir : key === fallback && fallbackDir ? fallbackDir : opt.dir;
  const cols = Array.isArray(opt.sql) ? opt.sql : [opt.sql];
  const orderBy = cols.map((c) => `${c} ${d.toUpperCase()}`).join(", ") + (opt.tie ? `, ${opt.tie}` : "");
  return { key: key as keyof T & string, dir: d, orderBy, isDefault: key === fallback && d === (fallbackDir ?? options[fallback].dir) };
}

/** In-memory sort for lists that don't come from SQL (users, activity log, item movements). */
export function sortRows<R>(rows: R[], get: (r: R) => string | number | null | undefined, dir: SortDir): R[] {
  const m = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    if (x === y) return 0;
    if (x === null || x === undefined || x === "") return 1; // empty values last either way
    if (y === null || y === undefined || y === "") return -1;
    if (typeof x === "number" && typeof y === "number") return (x - y) * m;
    return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" }) * m;
  });
}

/** Reads a number filter (e.g. minimum amount); empty or invalid means "no limit". */
export function numFilter(sp: SearchParams, key: string): number | null {
  const raw = first(sp, key).replace(/,/g, "");
  if (raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Reads one of a fixed set of values, falling back to the first. */
export function oneOf<T extends string>(sp: SearchParams, key: string, values: readonly T[]): T {
  const v = first(sp, key) as T;
  return values.includes(v) ? v : values[0];
}
