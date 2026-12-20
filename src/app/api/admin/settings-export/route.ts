import { localDay } from "@/lib/format";
import { clientIp, figuresHidden, requireApiFullLiveAdmin } from "@/lib/auth/session";
import { getSettings, logActivity } from "@/lib/store";

export const dynamic = "force-dynamic";

/**
 * A copy of the app's settings (business details, price names, targets, limits, notices, security policy) as JSON.
 * Users, passwords and database credentials are not part of it. Administrators only.
 */
export async function GET() {
  const auth = await requireApiFullLiveAdmin("Confirm your password before downloading settings backups.");
  if ("error" in auth) return auth.error;
  const user = auth.user;
  // Sales targets and discount limits are figures: not while they're hidden on this device (Ctrl+Shift+H).
  if (figuresHidden(user)) return new Response("Figures are hidden on this device. Show them with your password first, then download again.", { status: 423 });
  // Sealed secrets (AI API key, Telegram Bot token, Webhook URL) are never included in settings backups.
  const { ai, pushChannels, ...rest } = await getSettings();
  const settings = {
    ...rest,
    ai: { ...ai, apiKeySealed: ai.apiKeySealed ? "(set; not included in backups)" : undefined },
    pushChannels: {
      ...pushChannels,
      telegramBotTokenSealed: pushChannels.telegramBotTokenSealed ? "(set; not included in backups)" : undefined,
      webhookUrlSealed: pushChannels.webhookUrlSealed ? "(set; not included in backups)" : undefined,
    },
  };
  await logActivity({ username: user.username, action: "Downloaded settings backup", ip: await clientIp() });
  return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), by: user.username, settings }, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="mkc-settings-${localDay()}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
