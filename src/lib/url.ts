import type { SearchParams } from "@/lib/queries/common";

/** Builds a link that keeps the current filters and applies overrides (null/"" removes a key). */
export function hrefWith(base: string, sp: SearchParams, overrides: Record<string, string | number | null | undefined> = {}): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    const val = Array.isArray(v) ? v[0] : v;
    if (val !== undefined && val !== "") params.set(k, val);
  }
  for (const [k, v] of Object.entries(overrides)) {
    if (v === null || v === undefined || v === "") params.delete(k);
    else params.set(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}
