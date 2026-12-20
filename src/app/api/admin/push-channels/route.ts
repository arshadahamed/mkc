import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { adminAllowedHere, isSameOrigin, requireApiFullLiveAdmin } from "@/lib/auth/session";
import { OFFLINE_PRICE_POLICIES, getSettings, logActivity, updateSettings, type OfflinePricePolicy } from "@/lib/store";
import {
  buildDailyOwnerDigest,
  dispatchPushMessage,
  readPushLog,
  sealTelegramToken,
  sealWebhookUrl,
  toPublicPushSettings,
  validateWebhookUrl,
} from "@/lib/push-channels";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireApiFullLiveAdmin("Confirm your password to view push notification channel settings.");
  if ("error" in auth) return auth.error;
  if (!adminAllowedHere(auth.user)) return Response.json({ error: "Admin access is disabled on this device." }, { status: 403 });

  const [settings, log] = await Promise.all([getSettings(), readPushLog()]);
  return Response.json(
    {
      pushChannels: toPublicPushSettings(settings.pushChannels),
      offlinePriceList: settings.security.offlinePriceList,
      log: log.slice(0, 20),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireApiFullLiveAdmin("Confirm your password to change push notification channel settings.");
  if ("error" in auth) return auth.error;
  if (!adminAllowedHere(auth.user)) return Response.json({ error: "Admin access is disabled on this device." }, { status: 403 });
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const kind = String(body.kind ?? "save");

  if (kind === "test") {
    const settings = await getSettings();
    const res = await dispatchPushMessage({
      key: `test:${Date.now()}`,
      kind: "test",
      title: `${settings.companyName} — Push Channel Test`,
      text: `Triggered by ${auth.user.username} at ${new Date().toLocaleString("en-GB")}. Your Telegram / Webhook channel is connected and working.`,
      force: true,
    });
    await logActivity({
      username: auth.user.username,
      action: "Tested owner push channels",
      detail: res.ok ? `Delivered via ${res.channels.join(", ")}` : `Failed: ${res.error}`,
      path: "/admin/settings",
    });
    return Response.json({ ...res, log: (await readPushLog()).slice(0, 20) }, { status: res.ok ? 200 : 400, headers: { "Cache-Control": "no-store" } });
  }

  if (kind === "digest") {
    const digest = await buildDailyOwnerDigest();
    const res = await dispatchPushMessage({
      key: `digest-manual:${Date.now()}`,
      kind: "digest",
      title: digest.title,
      text: digest.text,
      force: true,
    });
    await logActivity({
      username: auth.user.username,
      action: "Sent manual daily owner digest",
      detail: res.ok ? `${digest.dayIso} via ${res.channels.join(", ")}` : `Failed: ${res.error}`,
      path: "/admin/settings",
    });
    return Response.json(
      { ...res, preview: `${digest.title}\n\n${digest.text}`, log: (await readPushLog()).slice(0, 20) },
      { status: res.ok ? 200 : 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  // Save configuration
  const rawWebhook = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
  if (rawWebhook) {
    const err = validateWebhookUrl(rawWebhook);
    if (err) return Response.json({ error: err }, { status: 400 });
  }
  const rawToken = typeof body.telegramBotToken === "string" ? body.telegramBotToken.trim() : "";
  const clearToken = Boolean(body.clearTelegramToken);
  const clearWebhook = Boolean(body.clearWebhookUrl);

  const nextSettings = await updateSettings((cur) => {
    const p = cur.pushChannels;
    const offlinePolicy: OfflinePricePolicy =
      typeof body.offlinePriceList === "string" && OFFLINE_PRICE_POLICIES.includes(body.offlinePriceList as OfflinePricePolicy)
        ? (body.offlinePriceList as OfflinePricePolicy)
        : cur.security.offlinePriceList;

    return {
      ...cur,
      security: {
        ...cur.security,
        offlinePriceList: offlinePolicy,
      },
      pushChannels: {
        ...p,
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : p.enabled,
        telegramEnabled: body.telegramEnabled !== undefined ? Boolean(body.telegramEnabled) : p.telegramEnabled,
        telegramBotTokenSealed: clearToken
          ? undefined
          : rawToken
            ? sealTelegramToken(rawToken)
            : p.telegramBotTokenSealed,
        telegramChatId:
          typeof body.telegramChatId === "string" ? body.telegramChatId.trim().slice(0, 80) : p.telegramChatId,
        webhookEnabled: body.webhookEnabled !== undefined ? Boolean(body.webhookEnabled) : p.webhookEnabled,
        webhookUrlSealed: clearWebhook ? undefined : rawWebhook ? sealWebhookUrl(rawWebhook) : p.webhookUrlSealed,
        dailyDigestEnabled:
          body.dailyDigestEnabled !== undefined ? Boolean(body.dailyDigestEnabled) : p.dailyDigestEnabled,
        dailyDigestHour:
          body.dailyDigestHour !== undefined && body.dailyDigestHour !== "" && Number.isFinite(Number(body.dailyDigestHour))
            ? Math.min(23, Math.max(0, Math.floor(Number(body.dailyDigestHour))))
            : p.dailyDigestHour,
        alertNegativeStock:
          body.alertNegativeStock !== undefined ? Boolean(body.alertNegativeStock) : p.alertNegativeStock,
        alertDeletedVouchers:
          body.alertDeletedVouchers !== undefined ? Boolean(body.alertDeletedVouchers) : p.alertDeletedVouchers,
        alertChequeMaturity:
          body.alertChequeMaturity !== undefined ? Boolean(body.alertChequeMaturity) : p.alertChequeMaturity,
      },
    };
  });

  await logActivity({
    username: auth.user.username,
    action: "Updated owner push & offline price settings",
    detail: `push=${nextSettings.pushChannels.enabled ? "on" : "off"}, telegram=${nextSettings.pushChannels.telegramEnabled ? "on" : "off"}, offlinePrices=${nextSettings.security.offlinePriceList}`,
    path: "/admin/settings",
  });
  revalidatePath("/admin/settings");
  revalidatePath("/price-list");

  return Response.json(
    {
      ok: true,
      pushChannels: toPublicPushSettings(nextSettings.pushChannels),
      offlinePriceList: nextSettings.security.offlinePriceList,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
