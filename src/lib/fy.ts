import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { canAccess, getCurrentUser } from "@/lib/auth/session";
import { activeDemoDatabase } from "@/lib/demo-context";
import { listYears, type YearDb } from "@/lib/store";

/*
 * Which financial year a request reads. By default the active year (the database in the connection settings).
 * Someone allowed to see previous years ("Previous financial years" permission) can pick one; the choice is a
 * cookie on their browser, and it only counts while they still have the permission and the year is still listed,
 * so setting the cookie by hand gets nobody anywhere. The active year's database and connection never change.
 */

export const FY_COOKIE = "mkc_fy";

/** "2025/26" for a financial year starting in April 2025. */
export const fyLabel = (startYear: number) => `${startYear}/${String((startYear + 1) % 100).padStart(2, "0")}`;

/** The financial-year start year from a BUSY database name ("BusyComp0021_db12025" -> 2025), or null. */
export function yearFromName(database: string): number | null {
  const m = /(\d{4})$/.exec(database);
  const y = m ? Number(m[1]) : NaN;
  return y >= 2000 && y <= 2100 ? y : null;
}

/** Financial-year start year that contains a date (April to March). */
export const fyOfDate = (iso: string) => (Number(iso.slice(5, 7)) >= 4 ? Number(iso.slice(0, 4)) : Number(iso.slice(0, 4)) - 1);

/** The previous year this person is viewing, or null for the active year. Cached per request. */
export const viewingYear = cache(async (): Promise<YearDb | null> => {
  if (await activeDemoDatabase()) return null;
  let chosen: string | undefined;
  try {
    chosen = (await cookies()).get(FY_COOKIE)?.value;
  } catch {
    return null; // not in a request (start-up warm-up, background work): always the active year
  }
  if (!chosen) return null;
  const year = (await listYears()).find((y) => y.database === chosen);
  if (!year) return null;
  const user = await getCurrentUser();
  if (!user || !canAccess(user, "history")) return null;
  return year;
});

/** Database for this request's queries: an approved demo DB, a chosen previous year, or null for the active one. */
export async function requestDatabase(): Promise<string | null> {
  const demoDb = await activeDemoDatabase();
  if (demoDb) return demoDb;
  return (await viewingYear())?.database ?? null;
}
