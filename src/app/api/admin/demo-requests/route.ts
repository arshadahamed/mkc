import { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { clientIp, isSameOrigin, requireApiSuperAdmin } from "@/lib/auth/session";
import { getConnectionSettings } from "@/lib/connection";
import { query } from "@/lib/db";
import { getLiveSettings, logActivity, updateLiveSettings } from "@/lib/store";
import {
  approveDemoRequest,
  clearLiveDemoFlagsCache,
  extendDemoSession,
  getDemoSandboxStatus,
  isSafeDemoDatabase,
  listDemoRequests,
  normalizeDemoModeSettings,
  rejectDemoRequest,
  resetDemoSandboxFiles,
  revokeDemoSession,
  type DemoGrantRole,
} from "@/lib/demo-mode";

export const dynamic = "force-dynamic";

interface DemoDatabaseInfo {
  name: string;
  online: boolean;
  busy: boolean;
  vouchers: number | null;
}

async function discoverDemoDatabases(liveDbName: string): Promise<DemoDatabaseInfo[]> {
  try {
    const rows = await query<{ name: string; state: string; busy: number }>(
      `SELECT name, state_desc AS state,
              CASE WHEN HAS_DBACCESS(name) = 1 AND state_desc = 'ONLINE'
                    AND OBJECT_ID(QUOTENAME(name) + '.dbo.Tran1') IS NOT NULL
                    AND OBJECT_ID(QUOTENAME(name) + '.dbo.Master1') IS NOT NULL THEN 1 ELSE 0 END AS busy
       FROM sys.databases
       WHERE database_id > 4 AND LOWER(name) LIKE '%demo%'
       ORDER BY name`,
      {},
      { fresh: true, database: null, engine: "mssql" },
    );

    const out: DemoDatabaseInfo[] = [];
    for (const r of rows) {
      if (!isSafeDemoDatabase(r.name, liveDbName)) continue;
      let vouchers: number | null = null;
      if (r.busy === 1) {
        try {
          const esc = r.name.replace(/]/g, "]]");
          const cnt = await query<{ n: number }>(
            `SELECT COUNT(*) AS n FROM [${esc}].dbo.Tran1 WITH (NOLOCK) WHERE VchType <> 61`,
            {},
            { fresh: true, database: null, engine: "mssql" },
          );
          vouchers = Number(cnt[0]?.n ?? 0);
        } catch {
          vouchers = null;
        }
      }
      out.push({ name: r.name, online: r.state === "ONLINE", busy: r.busy === 1, vouchers });
    }
    return out;
  } catch {
    return [];
  }
}

async function buildPayload() {
  const [liveSettings, conn, requests, sandbox] = await Promise.all([
    getLiveSettings(),
    getConnectionSettings(),
    listDemoRequests(),
    getDemoSandboxStatus(),
  ]);
  const demoDatabases = await discoverDemoDatabases(conn.database);
  return {
    settings: liveSettings.demoMode,
    liveDatabase: conn.database,
    sandbox,
    demoDatabases,
    requests,
  };
}

/** Super Admin only: returns live Demo Mode settings, available SQL demo DBs, sandbox status, and request queue. */
export async function GET() {
  const auth = await requireApiSuperAdmin();
  if ("error" in auth) return auth.error;
  return Response.json(await buildPayload(), { headers: { "Cache-Control": "no-store" } });
}

/** Super Admin only: approve, reject, revoke, extend Demo Mode requests, update settings, or reset demo sandbox JSONs. */
export async function POST(request: NextRequest) {
  const auth = await requireApiSuperAdmin();
  if ("error" in auth) return auth.error;
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid request payload." }, { status: 400 });
  }

  const action = String(body.action ?? "");
  const ip = await clientIp();
  const conn = await getConnectionSettings();
  const liveSettings = await getLiveSettings();
  let message = "Done.";

  if (action === "toggle_active") {
    const nextActive = Boolean(body.next);
    await updateLiveSettings((s) => ({
      ...s,
      demoMode: normalizeDemoModeSettings({ ...s.demoMode, active: nextActive }),
    }));
    clearLiveDemoFlagsCache();
    revalidatePath("/login");
    revalidatePath("/admin/settings");
    revalidatePath("/", "layout");
    await logActivity({
      username: auth.user.username,
      action: nextActive ? "Activated Demo Mode" : "Deactivated Demo Mode",
      detail: nextActive
        ? `Demo Mode sandbox active (${liveSettings.demoMode.database})`
        : "Suspended all active Demo Mode sessions and disabled login demo requests",
      ip,
    });
    message = nextActive
      ? "Demo Mode is now ACTIVE."
      : "Demo Mode is now DEACTIVATED. Active demo sessions are paused and the login request button is hidden.";
  } else if (action === "toggle_login_button") {
    const nextShow = Boolean(body.next);
    await updateLiveSettings((s) => ({
      ...s,
      demoMode: normalizeDemoModeSettings({ ...s.demoMode, showLoginButton: nextShow, enabled: nextShow }),
    }));
    clearLiveDemoFlagsCache();
    revalidatePath("/login");
    revalidatePath("/admin/settings");
    await logActivity({
      username: auth.user.username,
      action: nextShow ? "Shown Demo Mode button on login page" : "Hidden Demo Mode button on login page",
      detail: nextShow ? "Request Demo Mode button visible on /login" : "Request Demo Mode button hidden from /login",
      ip,
    });
    message = nextShow
      ? "“Request Demo Mode” button is now SHOWN on the login page."
      : "“Request Demo Mode” button is now HIDDEN on the login page.";
  } else if (action === "approve") {
    if (!liveSettings.demoMode.active) {
      return Response.json(
        { error: "Demo Mode is currently deactivated. Turn on Demo Mode first before approving requests." },
        { status: 400 },
      );
    }
    const id = String(body.id ?? "").trim();
    const grantRole: DemoGrantRole = body.grantRole === "viewer" ? "viewer" : "admin";
    const database = String(body.database ?? liveSettings.demoMode.database ?? "BusyComp_Demo_2026").trim();
    const durationMinutes = Number(body.durationMinutes ?? liveSettings.demoMode.defaultDurationMinutes ?? 120);
    const note = typeof body.note === "string" ? body.note : undefined;

    // Verify the chosen demo database actually exists & has BUSY tables before approving
    const dbs = await discoverDemoDatabases(conn.database);
    const match = dbs.find((d) => d.name.toLowerCase() === database.toLowerCase() && d.online && d.busy);
    if (!match) {
      return Response.json(
        {
          error: `Demo database "${database}" is not online or not seeded yet. Run "npm run demo:sandbox" on the SQL Server host first (keeps live data & users untouched).`,
        },
        { status: 400 },
      );
    }

    const res = await approveDemoRequest({
      id,
      by: auth.user.username,
      grantRole,
      database: match.name,
      durationMinutes,
      liveDbName: conn.database,
      note,
    });
    if (!res.ok) return Response.json({ error: res.error }, { status: 400 });

    await logActivity({
      username: auth.user.username,
      action: "Approved Demo Mode request",
      detail: `${res.request.requesterName} (${res.request.code}) -> ${match.name}, ${grantRole}, ${res.request.durationMinutes} min`,
      ip,
    });
    message = `Approved Demo Mode for ${res.request.requesterName} (${res.request.code}). Their sign-in screen will enter Demo Mode automatically within seconds.`;
  } else if (action === "reject") {
    const id = String(body.id ?? "").trim();
    const note = typeof body.note === "string" ? body.note : undefined;
    const res = await rejectDemoRequest({ id, by: auth.user.username, note });
    if (!res.ok) return Response.json({ error: res.error }, { status: 400 });
    await logActivity({
      username: auth.user.username,
      action: "Declined Demo Mode request",
      detail: `${res.request.requesterName} (${res.request.code})${note ? `: ${note.trim().slice(0, 80)}` : ""}`,
      ip,
    });
    message = `Declined Demo Mode request from ${res.request.requesterName}.`;
  } else if (action === "revoke") {
    const id = String(body.id ?? "").trim();
    const res = await revokeDemoSession({ id, by: auth.user.username });
    if (!res.ok) return Response.json({ error: res.error }, { status: 400 });
    await logActivity({
      username: auth.user.username,
      action: "Revoked Demo Mode session",
      detail: `${res.request.requesterName} (${res.request.code})`,
      ip,
    });
    message = `Revoked Demo Mode session for ${res.request.requesterName}. They will be signed out on their next click.`;
  } else if (action === "extend") {
    const id = String(body.id ?? "").trim();
    const addMinutes = Number(body.addMinutes ?? 60);
    const res = await extendDemoSession({ id, addMinutes, by: auth.user.username });
    if (!res.ok) return Response.json({ error: res.error }, { status: 400 });
    await logActivity({
      username: auth.user.username,
      action: "Extended Demo Mode session",
      detail: `${res.request.requesterName} (${res.request.code}) +${addMinutes} min`,
      ip,
    });
    message = `Extended Demo Mode for ${res.request.requesterName}.`;
  } else if (action === "save_settings") {
    const dbInput = String(body.database ?? "").trim();
    if (!isSafeDemoDatabase(dbInput, conn.database)) {
      return Response.json(
        { error: `Target demo database must contain "demo" and cannot match the live database (${conn.database}).` },
        { status: 400 },
      );
    }
    const showBtn = body.showLoginButton !== undefined ? Boolean(body.showLoginButton) : Boolean(body.enabled);
    const nextDemo = normalizeDemoModeSettings({
      active: body.active !== undefined ? Boolean(body.active) : liveSettings.demoMode.active,
      showLoginButton: showBtn,
      enabled: showBtn,
      database: dbInput,
      defaultRole: body.defaultRole === "viewer" ? "viewer" : "admin",
      defaultDurationMinutes: Number(body.defaultDurationMinutes ?? 120),
      allowDemoSettingsEdit: Boolean(body.allowDemoSettingsEdit),
    });
    await updateLiveSettings((s) => ({ ...s, demoMode: nextDemo }));
    clearLiveDemoFlagsCache();
    revalidatePath("/login");
    revalidatePath("/admin/settings");
    revalidatePath("/", "layout");
    await logActivity({
      username: auth.user.username,
      action: "Updated Demo Mode settings",
      detail: `Demo Mode ${nextDemo.active ? "ACTIVE" : "OFF"}, login button ${nextDemo.showLoginButton ? "SHOWN" : "HIDDEN"}, DB ${nextDemo.database}, default ${nextDemo.defaultRole} (${nextDemo.defaultDurationMinutes}m), sandbox settings ${nextDemo.allowDemoSettingsEdit ? "editable" : "read-only"}`,
      ip,
    });
    message = "Demo Mode settings saved.";
  } else if (action === "reset_sandbox") {
    const res = await resetDemoSandboxFiles();
    if (!res.ok) return Response.json({ error: res.error }, { status: 400 });
    await logActivity({
      username: auth.user.username,
      action: "Reset Demo Mode sandbox files",
      detail: `Restored ${res.restored} clean demo JSON files from baseline`,
      ip,
    });
    message = `Demo sandbox reset (${res.restored} clean JSON files restored).`;
  } else {
    return Response.json({ error: "Unknown action." }, { status: 400 });
  }

  return Response.json(
    { ok: true, message, ...(await buildPayload()) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
