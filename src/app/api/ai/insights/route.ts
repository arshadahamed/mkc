import type { NextRequest } from "next/server";
import { clientIp, figuresHidden, isSameOrigin, requireApiUser } from "@/lib/auth/session";
import { viewingYear } from "@/lib/fy";
import { getSettings } from "@/lib/store";
import { AiError, apiKey } from "@/lib/ai/deepseek";
import { generateInsights, localDay, readInsights } from "@/lib/ai/insights";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function failure(err: unknown) {
  if (err instanceof AiError) {
    const status = err.code === "rate" ? 429 : err.code === "not_configured" ? 409 : err.code === "auth" || err.code === "balance" ? 402 : 502;
    return Response.json({ error: err.message, code: err.code }, { status });
  }
  return Response.json({ error: "Couldn't make the insights right now. Try again in a minute.", code: "server" }, { status: 500 });
}

// BusyPos briefings are about the current year (and are saved per day), so none are made from a previous year.
const historyReply = (label: string) =>
  Response.json({ error: `BusyPos insights cover the current financial year. You are viewing ${label}; switch back to the current year to see them.`, code: "history" }, { status: 409, headers: { "Cache-Control": "no-store" } });

// Figures hidden on this device (Ctrl+Shift+H): the briefing is full of figures, so it isn't sent at all.
const hiddenReply = () =>
  Response.json({ error: "Figures are hidden on this device. Show them with your password to see the briefing.", code: "hidden" }, { status: 423, headers: { "Cache-Control": "no-store" } });

/** Today's insights (made automatically the first time each day when that is turned on), or a past day's. */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser("dashboard");
  if ("error" in auth) return auth.error;
  if (auth.user.isDemo) {
    return Response.json({ entry: null, days: [], enabled: false, configured: false, sharesNames: false, demoMode: true }, { headers: { "Cache-Control": "no-store" } });
  }
  if (figuresHidden(auth.user)) return hiddenReply();
  const year = await viewingYear();
  if (year) return historyReply(year.label);
  const { ai } = await getSettings();
  const day = request.nextUrl.searchParams.get("day") ?? undefined;
  const configured = Boolean(await apiKey());
  let view = await readInsights(day);
  const today = !day || day === localDay();
  if (!view.entry && today && ai.enabled && ai.autoDaily && configured) {
    try {
      await generateInsights(auth.user.username, "auto", await clientIp());
      view = await readInsights();
    } catch (err) {
      return failure(err);
    }
  }
  return Response.json({ ...view, enabled: ai.enabled, configured, sharesNames: ai.includeCustomerNames }, { headers: { "Cache-Control": "no-store" } });
}

/** Make new insights now (counts against the daily limit). */
export async function POST(request: NextRequest) {
  const auth = await requireApiUser("dashboard");
  if ("error" in auth) return auth.error;
  if (auth.user.isDemo) {
    return Response.json({ error: "AI Insights generation is disabled in Demo Mode sandbox." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  if (figuresHidden(auth.user)) return hiddenReply();
  const year = await viewingYear();
  if (year) return historyReply(year.label);
  const { ai } = await getSettings();
  try {
    await generateInsights(auth.user.username, "manual", await clientIp());
    const view = await readInsights();
    return Response.json({ ...view, enabled: ai.enabled, configured: true, sharesNames: ai.includeCustomerNames }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return failure(err);
  }
}
