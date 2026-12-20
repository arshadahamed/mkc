import type { NextRequest } from "next/server";
import { clientIp, isSameOrigin, requireApiLiveAdmin, stepUp403Response } from "@/lib/auth/session";
import { logActivity } from "@/lib/store";
import { probeConnection, resetPool } from "@/lib/db";
import { clearDataRangeCache } from "@/lib/queries/common";
import {
  cleanSettings,
  clearConnectionSettings,
  getConnectionSettings,
  saveConnectionSettings,
  serverAddress,
  toPublic,
  type ConnectionSettings,
} from "@/lib/connection";
import { discoverSqlServers, installedOdbcDrivers, thisPcName } from "@/lib/sql-discovery";

export const dynamic = "force-dynamic";

async function admin(request: NextRequest) {
  const auth = await requireApiLiveAdmin();
  if ("error" in auth) return { error: Response.json({ error: auth.error.status === 401 ? "Sign in again." : "Only administrators can change the database connection, from a device allowed to use administration." }, { status: auth.error.status }) };
  if (auth.user.authLevel !== "full") return { error: stepUp403Response("Confirm your password to view or change database connection details.") };
  const user = auth.user;
  if (request.method !== "GET" && !isSameOrigin(request)) {
    return { error: Response.json({ error: "Cross-site request refused." }, { status: 403 }) };
  }
  return { user };
}

/** Current settings (never the password), installed ODBC drivers and this PC's name. */
export async function GET(request: NextRequest) {
  const a = await admin(request);
  if (a.error) return a.error;
  const [current, drivers] = await Promise.all([getConnectionSettings(), installedOdbcDrivers()]);
  return Response.json({ current: toPublic(current), drivers, thisPc: thisPcName() }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const a = await admin(request);
  if (a.error) return a.error;
  const user = a.user!;
  const body = (await request.json().catch(() => ({}))) as { action?: string; settings?: Partial<ConnectionSettings>; keepPassword?: boolean };

  if (body.action === "discover") {
    return Response.json({ servers: await discoverSqlServers() });
  }

  if (body.action === "reset") {
    await clearConnectionSettings();
    await resetPool();
    clearDataRangeCache();
    await logActivity({ username: user.username, action: "Database connection reset", detail: "back to .env.local", ip: await clientIp() });
    return Response.json({ ok: true, current: toPublic(await getConnectionSettings()) });
  }

  if (body.action === "test" || body.action === "save") {
    const current = await getConnectionSettings();
    const { settings, error } = cleanSettings(body.settings ?? {}, current, body.keepPassword !== false);
    if (!settings) return Response.json({ ok: false, error }, { status: 400 });
    const probe = await probeConnection(settings);
    if (body.action === "test") return Response.json(probe);

    // Save only settings that work and point at a BUSY company database.
    if (!probe.ok) return Response.json({ ...probe, saved: false }, { status: 422 });
    if (!probe.database?.exists) return Response.json({ ...probe, ok: false, saved: false, error: `Database ${settings.database} was not found on that server.` }, { status: 422 });
    if (!probe.database.busy) return Response.json({ ...probe, ok: false, saved: false, error: `${settings.database} doesn't look like a BUSY company database (no Tran1/Master1 tables).` }, { status: 422 });
    await saveConnectionSettings(settings, user.username);
    await resetPool();
    clearDataRangeCache();
    await logActivity({
      username: user.username,
      action: "Database connection changed",
      detail: `${settings.database} on ${settings.connectionString ? "custom connection string" : serverAddress(settings)} (${settings.auth === "windows" ? "Windows authentication" : `SQL login ${settings.user}`}), ${probe.versionName}`,
      ip: await clientIp(),
    });
    return Response.json({ ...probe, saved: true, current: toPublic(await getConnectionSettings()) });
  }

  return Response.json({ error: "Unknown action." }, { status: 400 });
}
