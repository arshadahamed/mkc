import type { NextRequest } from "next/server";
import { localDay } from "@/lib/format";
import { clientIp, requireApiFullLiveAdmin } from "@/lib/auth/session";
import { isSuperAdmin, superAdminNames } from "@/lib/auth/super-admin";
import { listUsers, logActivity, readActivity } from "@/lib/store";
import { csvCell } from "@/lib/csv";

export const dynamic = "force-dynamic";

const esc = (v: string | undefined) => csvCell(v ?? "");

/**
 * Activity log export as CSV, oldest first. Administrators only.
 * Supports optional `?user=<username>` to export an individual user's full activity log.
 * Super Administrator entries are restricted to the Super Administrator.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiFullLiveAdmin("Confirm your password before exporting activity logs.");
  if ("error" in auth) return auth.error;
  const user = auth.user;

  const targetUser = (request.nextUrl.searchParams.get("user") ?? "").trim();
  const superNames = superAdminNames(await listUsers());
  const isSuperName = (name: string) => superNames.has(name.trim().toLowerCase());
  if (targetUser && !isSuperAdmin(user) && isSuperName(targetUser)) {
    return Response.json(
      { error: "Only the Super Administrator can export that user's activity log." },
      { status: 403 },
    );
  }

  const allRows = (await readActivity(1_000_000)).reverse();
  const visible = allRows.filter((e) => {
    if (!isSuperAdmin(user) && isSuperName(e.username)) return false;
    if (targetUser && e.username.toLowerCase() !== targetUser.toLowerCase()) return false;
    return true;
  });

  const body =
    "\uFEFF" +
    [
      ["When (UTC)", "User", "What happened", "Details", "Screen / Path", "Device", "From IP"],
      ...visible.map((e) => [e.at, e.username, e.action, e.detail, e.path, e.device, e.ip]),
    ]
      .map((r) => r.map(esc).join(","))
      .join("\r\n");

  const safeSlug = targetUser ? targetUser.toLowerCase().replace(/[^a-z0-9._-]+/g, "-") : "";
  await logActivity({
    username: user.username,
    action: "Exported CSV",
    detail: targetUser ? `individual activity log for @${targetUser} (${visible.length} rows)` : `activity log (${visible.length} rows)`,
    device: user.device?.label,
    deviceId: user.device?.id,
    ip: await clientIp(),
  });

  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${safeSlug ? `activity-${safeSlug}` : "activity-log"}-${localDay()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
