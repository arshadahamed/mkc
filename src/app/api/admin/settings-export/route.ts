import { localDay } from "@/lib/format";
import { clientIp, figuresHidden, requireApiUser } from "@/lib/auth/session";
import { getSettings, logActivity } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * A copy of the app's settings (business details, price names, targets, limits, notices, security policy) as JSON.
 * Users, passwords and database credentials are not part of it. Administrators only.
 */
export async function GET() {
  const auth = await requireApiUser("admin");
  if ("error" in auth) return auth.error;
  const user = auth.user;
  // Sales targets and discount limits are figures: not while they're hidden on this device (Ctrl+Shift+H).
  if (figuresHidden(user)) return new Response("Figures are hidden on this device. Show them with your password first, then download again.", { status: 423 });
  // The AI key is stored encrypted, but a backup file doesn't need it at all.
  const { ai, ...rest } = await getSettings();
  const settings = { ...rest, ai: { ...ai, apiKeySealed: ai.apiKeySealed ? "(set; not included in backups)" : undefined } };
  await logActivity({ username: user.username, action: "Downloaded settings backup", ip: await clientIp() });
  return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), by: user.username, settings }, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="mkc-settings-${localDay()}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
