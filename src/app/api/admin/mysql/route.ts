import type { NextRequest } from "next/server";
import { clientIp, isSameOrigin, requireApiLiveAdmin, stepUp403Response } from "@/lib/auth/session";
import { clearQueryCache } from "@/lib/db";
import { clearDataRangeCache } from "@/lib/queries/common";
import { logActivity } from "@/lib/store";
import { AUTO_COPY_CHOICES, cleanMysqlSettings, clearMysqlSettings, getMysqlSettings, saveMysqlSettings, toPublicMysql, type MysqlSettings } from "@/lib/mysql-settings";
import { mysqlStatus } from "@/lib/mysql-status";
import { latestCopy, probeMysql, resetMysqlPool } from "@/lib/mysql";
import { cancelCopy, copyRunning, startCopy } from "@/lib/mysql-copy";
import { runCompare } from "@/lib/mysql-compare";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function admin(request: NextRequest) {
  const auth = await requireApiLiveAdmin();
  if ("error" in auth)
    return { error: Response.json({ error: auth.error.status === 401 ? "Sign in again." : "Only administrators can manage the MySQL copy, from a device allowed to use administration." }, { status: auth.error.status }) };
  if (auth.user.authLevel !== "full") return { error: stepUp403Response("Confirm your password to view or change MySQL connection settings.") };
  if (request.method !== "GET" && !isSameOrigin(request)) {
    return { error: Response.json({ error: "Cross-site request refused." }, { status: 403 }) };
  }
  return { user: auth.user };
}

export async function GET(request: NextRequest) {
  const a = await admin(request);
  if (a.error) return a.error;
  return Response.json(await mysqlStatus(), { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const a = await admin(request);
  if (a.error) return a.error;
  const user = a.user!;
  const ip = await clientIp();
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    settings?: Partial<MysqlSettings>;
    keepPassword?: boolean;
    engine?: string;
    autoCopyMinutes?: number;
    copyAfterRestore?: boolean;
  };
  const current = await getMysqlSettings();

  if (body.action === "test" || body.action === "save") {
    const { settings, error } = cleanMysqlSettings(body.settings ?? {}, current, body.keepPassword !== false);
    if (!settings) return Response.json({ ok: false, error }, { status: 400 });
    const probe = await probeMysql(settings);
    if (body.action === "test") return Response.json(probe);
    if (!probe.ok) return Response.json({ ...probe, saved: false }, { status: 422 });
    if (!probe.supported) return Response.json({ ...probe, ok: false, saved: false, error: `${probe.product} is too old. Use MySQL 8.0 or newer, or MariaDB 10.6 or newer.` }, { status: 422 });
    if (copyRunning()) return Response.json({ ...probe, ok: false, saved: false, error: "Wait for the copy that is running to finish." }, { status: 409 });
    const saved = await saveMysqlSettings(settings, user.username);
    await resetMysqlPool();
    await logActivity({ username: user.username, action: "MySQL copy connection changed", detail: `${settings.database} on ${settings.host}:${settings.port} as ${settings.user} (${probe.product})`, ip });
    return Response.json({ ...probe, saved: true, ...(await mysqlStatus()), settings: toPublicMysql(saved) });
  }

  if (!current.configured) return Response.json({ error: "Set up the MySQL connection first." }, { status: 409 });

  switch (body.action) {
    case "copy":
      try {
        await startCopy(user.username, "manual");
        await logActivity({ username: user.username, action: "Started a copy to MySQL", detail: current.database, ip });
        return Response.json(await mysqlStatus());
      } catch (err) {
        return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 409 });
      }
    case "cancel":
      cancelCopy();
      return Response.json(await mysqlStatus());
    case "compare":
      try {
        await runCompare(user.username);
        return Response.json(await mysqlStatus());
      } catch (err) {
        return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 409 });
      }
    case "use": {
      const use = body.engine === "mysql";
      if (use && !(await latestCopy())) return Response.json({ error: "Make a copy first: the MySQL database has no BUSY data yet." }, { status: 409 });
      await saveMysqlSettings({ ...current, use }, user.username);
      clearQueryCache();
      clearDataRangeCache();
      await logActivity({ username: user.username, action: "Screens data source changed", detail: use ? `MySQL copy (${current.database} on ${current.host})` : "SQL Server (live)", ip });
      return Response.json(await mysqlStatus());
    }
    case "schedule": {
      const minutes = Number(body.autoCopyMinutes);
      if (!(AUTO_COPY_CHOICES as readonly number[]).includes(minutes)) return Response.json({ error: "Pick how often to copy from the list." }, { status: 400 });
      await saveMysqlSettings({ ...current, autoCopyMinutes: minutes, copyAfterRestore: body.copyAfterRestore !== false }, user.username);
      await logActivity({ username: user.username, action: "MySQL copy schedule changed", detail: minutes ? `every ${minutes} minutes` : "only by hand", ip });
      return Response.json(await mysqlStatus());
    }
    case "forget":
      if (copyRunning()) return Response.json({ error: "Wait for the copy that is running to finish." }, { status: 409 });
      await clearMysqlSettings();
      await resetMysqlPool();
      clearQueryCache();
      clearDataRangeCache();
      await logActivity({ username: user.username, action: "MySQL copy removed", detail: "screens read SQL Server; the MySQL database itself was not changed", ip });
      return Response.json(await mysqlStatus());
    default:
      return Response.json({ error: "Unknown action." }, { status: 400 });
  }
}
