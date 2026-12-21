import type { NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { isSameOrigin, requireApiFullUser } from "@/lib/auth/session";
import { getSettings, logActivity, updateSettings } from "@/lib/store";
import {
  DEFAULT_SMS_TEMPLATES,
  SMS_EVENTS,
  SMS_EVENT_KEYS,
  SMS_EVENT_MAP,
  isSmsEventKey,
  normalizeSmsMaxPerDay,
  normalizeSriLankaSmsPhone,
  validateSmsTemplate,
  type SmsEventKey,
} from "@/lib/sms-templates";
import {
  baselineBusySmsWatermarks,
  getPublicSmsConnectionInfo,
  listSmsHistory,
  refreshSmsDeliveryStatus,
  resendFailedSms,
  sendTestSms,
} from "@/lib/sms-service";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireApiFullUser("admin", "Confirm your password to view SMS gateway and credit settings.");
  if ("error" in auth) return auth.error;

  const sp = request.nextUrl.searchParams;
  const [settings, historyRes] = await Promise.all([
    getSettings(),
    listSmsHistory({
      event: sp.get("event") ?? undefined,
      status: sp.get("status") ?? undefined,
      q: sp.get("q") ?? undefined,
      limit: sp.get("limit") ? Number(sp.get("limit")) : 200,
    }),
  ]);

  return Response.json(
    {
      connection: getPublicSmsConnectionInfo(),
      sms: settings.sms,
      shop: {
        companyName: settings.companyName,
        phone: settings.business.phone,
      },
      eventsCatalog: SMS_EVENTS,
      history: historyRes.entries,
      counts: historyRes.counts,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireApiFullUser("admin", "Confirm your password to modify SMS gateway settings or send test SMS.");
  if ("error" in auth) return auth.error;
  if (!isSameOrigin(request)) {
    return Response.json({ error: "Cross-origin request blocked." }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const kind = String(body.kind ?? "");

  if (kind === "save-settings") {
    const enabled = Boolean(body.enabled);
    const rawOwnerPhone = typeof body.ownerPhone === "string" ? body.ownerPhone.trim() : "";
    if (rawOwnerPhone) {
      const check = normalizeSriLankaSmsPhone(rawOwnerPhone);
      if (!check.ok) {
        return Response.json(
          { error: `Owner mobile number: ${check.reason}` },
          { status: 400, headers: { "Cache-Control": "no-store" } },
        );
      }
    }

    const incomingEvents =
      body.events && typeof body.events === "object" ? (body.events as Record<string, unknown>) : {};
    const prev = (await getSettings()).sms;
    const nextEvents = Object.fromEntries(
      SMS_EVENT_KEYS.map((k) => [
        k,
        k in incomingEvents ? Boolean(incomingEvents[k]) : Boolean(prev.events[k]),
      ]),
    ) as Record<SmsEventKey, boolean>;

    const prevBusyActive =
      prev.enabled &&
      (prev.events.sale_completed || prev.events.credit_sale_due || prev.events.payment_received);
    const nextBusyActive =
      enabled &&
      (nextEvents.sale_completed || nextEvents.credit_sale_due || nextEvents.payment_received);
    const newlyEnabledBusyEvent =
      (!prevBusyActive && nextBusyActive) ||
      (enabled &&
        ((!prev.events.sale_completed && nextEvents.sale_completed) ||
          (!prev.events.credit_sale_due && nextEvents.credit_sale_due) ||
          (!prev.events.payment_received && nextEvents.payment_received)));

    if (newlyEnabledBusyEvent) {
      await baselineBusySmsWatermarks();
    }

    const maxPerDay = body.maxPerDay === undefined ? prev.maxPerDay : normalizeSmsMaxPerDay(body.maxPerDay);

    const saved = await updateSettings((s) => ({
      ...s,
      sms: {
        ...s.sms,
        enabled,
        ownerPhone: rawOwnerPhone.slice(0, 40),
        maxPerDay,
        events: nextEvents,
      },
    }));

    const activeCount = SMS_EVENT_KEYS.filter((k) => saved.sms.events[k]).length;
    await logActivity({
      username: auth.user.username,
      action: "Updated Text.lk SMS switches",
      detail: `Master ${saved.sms.enabled ? "ON" : "OFF"} · ${activeCount}/${SMS_EVENT_KEYS.length} event(s) enabled · max ${saved.sms.maxPerDay}/day`,
      path: "/admin/settings?tab=sms",
    });
    revalidatePath("/admin/settings");
    return Response.json({ ok: true, sms: saved.sms }, { headers: { "Cache-Control": "no-store" } });
  }

  if (kind === "save-template") {
    const eventRaw = String(body.event ?? "");
    if (!isSmsEventKey(eventRaw)) {
      return Response.json({ error: "Unknown SMS event." }, { status: 400 });
    }
    const rawTemplate = typeof body.template === "string" ? body.template : "";
    const valid = validateSmsTemplate(eventRaw, rawTemplate);
    if (!valid.ok) {
      return Response.json({ error: valid.error }, { status: 400 });
    }

    const saved = await updateSettings((s) => ({
      ...s,
      sms: {
        ...s.sms,
        templates: {
          ...s.sms.templates,
          [eventRaw]: valid.cleaned,
        },
      },
    }));

    await logActivity({
      username: auth.user.username,
      action: "Saved SMS template",
      detail: `${SMS_EVENT_MAP[eventRaw].label} (${valid.cleaned.length} chars)`,
      path: "/admin/settings?tab=sms",
    });
    revalidatePath("/admin/settings");
    return Response.json(
      { ok: true, sms: saved.sms, template: valid.cleaned },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  if (kind === "reset-template") {
    const eventRaw = String(body.event ?? "");
    if (!isSmsEventKey(eventRaw)) {
      return Response.json({ error: "Unknown SMS event." }, { status: 400 });
    }
    const defaultTpl = DEFAULT_SMS_TEMPLATES[eventRaw];
    const saved = await updateSettings((s) => ({
      ...s,
      sms: {
        ...s.sms,
        templates: {
          ...s.sms.templates,
          [eventRaw]: defaultTpl,
        },
      },
    }));

    await logActivity({
      username: auth.user.username,
      action: "Reset SMS template to default",
      detail: SMS_EVENT_MAP[eventRaw].label,
      path: "/admin/settings?tab=sms",
    });
    revalidatePath("/admin/settings");
    return Response.json(
      { ok: true, sms: saved.sms, template: defaultTpl },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  if (kind === "test") {
    const rawPhone = typeof body.phone === "string" ? body.phone : "";
    const res = await sendTestSms({ rawPhone, triggeredBy: auth.user.username });
    const historyRes = await listSmsHistory({ limit: 200 });
    const httpStatus = res.ok ? 200 : res.cooldownSeconds ? 429 : res.entry ? 502 : 400;
    return Response.json(
      {
        ok: res.ok,
        entry: res.entry,
        error: res.error,
        cooldownSeconds: res.cooldownSeconds,
        history: historyRes.entries,
        counts: historyRes.counts,
      },
      { status: httpStatus, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (kind === "resend") {
    const id = String(body.id ?? "").trim();
    if (!id) {
      return Response.json({ error: "Missing SMS history id." }, { status: 400 });
    }
    const res = await resendFailedSms(id, auth.user.username);
    const historyRes = await listSmsHistory({ limit: 200 });
    return Response.json(
      {
        ok: res.ok,
        entry: res.entry,
        error: res.error,
        history: historyRes.entries,
        counts: historyRes.counts,
      },
      { status: res.ok ? 200 : 502, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (kind === "check-status") {
    const id = String(body.id ?? "").trim();
    if (!id) {
      return Response.json({ error: "Missing SMS history id." }, { status: 400 });
    }
    const res = await refreshSmsDeliveryStatus(id);
    const historyRes = await listSmsHistory({ limit: 200 });
    return Response.json(
      {
        ok: res.ok,
        entry: res.entry,
        error: res.error,
        history: historyRes.entries,
        counts: historyRes.counts,
      },
      { status: res.ok ? 200 : 502, headers: { "Cache-Control": "no-store" } },
    );
  }

  return Response.json({ error: "Unknown SMS admin action." }, { status: 400 });
}
