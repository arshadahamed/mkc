"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { adminAllowedHere, canAccess, clientIp, getCurrentUser } from "@/lib/auth/session";
import { secureCookie } from "@/lib/auth/cookie-secure";
import { listYears, logActivity, removeYear, saveYear } from "@/lib/store";
import { FY_COOKIE } from "@/lib/fy";
import { activeYear, describeDatabase, scanServer, toYearDb } from "@/lib/years";

type Result = { ok: string } | { error: string };

/** Switch the year this browser views: a listed previous year, or "" for the current one. */
export async function switchYearAction(database: string): Promise<Result> {
  const user = await getCurrentUser();
  if (!user) return { error: "Your sign-in has ended. Sign in again." };
  if (!canAccess(user, "history")) return { error: "Your account can't view previous financial years. Ask an administrator." };
  const jar = await cookies();
  const ip = await clientIp();
  if (!database) {
    jar.delete(FY_COOKIE);
    await logActivity({ username: user.username, action: "Back to the current financial year", ip });
    revalidatePath("/", "layout");
    return { ok: "Showing the current financial year." };
  }
  const year = (await listYears()).find((y) => y.database === database);
  if (!year) return { error: "That financial year isn't in the list any more." };
  jar.set(FY_COOKIE, year.database, {
    httpOnly: true,
    sameSite: "lax",
    secure: await secureCookie(),
    path: "/",
    maxAge: 12 * 3600,
  });
  await logActivity({ username: user.username, action: "Viewed a previous financial year", detail: `${year.label} (${year.database})`, ip });
  revalidatePath("/", "layout");
  return { ok: `Showing ${year.label}.` };
}

async function admin() {
  const user = await getCurrentUser();
  if (!user || user.role !== "admin" || !adminAllowedHere(user)) return null;
  return user;
}

/** Add a previous year's database that is already on the SQL Server (nothing on the server changes). */
export async function linkYearAction(database: string): Promise<Result> {
  const user = await admin();
  if (!user) return { error: "Only administrators can add financial years." };
  const found = (await scanServer()).find((c) => c.database === database);
  if (!found) return { error: "That database isn't on the SQL Server, or isn't a BUSY company database." };
  if (found.active) return { error: "That is the current year's database; it is always available." };
  if (!found.online) return { error: "That database is offline on the SQL Server." };
  const previous = (await listYears()).find((y) => y.database === database);
  await saveYear(toYearDb(found, "linked", user.username, previous));
  await logActivity({ username: user.username, action: "Added a financial year", detail: `${found.label} (${found.database}, ${found.vouchers} vouchers)`, ip: await clientIp() });
  revalidatePath("/years");
  return { ok: `${found.label} added. Anyone allowed to see previous years can now pick it.` };
}

/** Take a year off the list. The database itself is not touched. */
export async function unlinkYearAction(database: string): Promise<Result> {
  const user = await admin();
  if (!user) return { error: "Only administrators can remove financial years." };
  const year = (await listYears()).find((y) => y.database === database);
  if (!year || !(await removeYear(database))) return { error: "That year isn't in the list." };
  await logActivity({ username: user.username, action: "Removed a financial year from the list", detail: `${year.label} (${year.database}); the database was not changed`, ip: await clientIp() });
  revalidatePath("/", "layout");
  return { ok: `${year.label} removed from the list. Its database on the SQL Server is unchanged.` };
}

/** Re-read a listed year's figures (after a newer backup of that year was restored, for example). */
export async function recheckYearAction(database: string): Promise<Result> {
  const user = await admin();
  if (!user) return { error: "Only administrators can do this." };
  const year = (await listYears()).find((y) => y.database === database);
  if (!year) return { error: "That year isn't in the list." };
  const [s, active] = await Promise.all([describeDatabase(database).catch(() => null), activeYear()]);
  if (!s) return { error: "That database can't be read now. Is it still on the SQL Server?" };
  if (s.database.toLowerCase() === active.database.toLowerCase()) return { error: "That is now the current year's database." };
  await saveYear(toYearDb(s, year.source, user.username, year));
  revalidatePath("/years");
  return { ok: `${s.label}: ${s.vouchers.toLocaleString("en-LK")} vouchers, ${s.firstVoucher ?? "–"} to ${s.lastVoucher ?? "–"}.` };
}
