import type { NextRequest } from "next/server";
import { figuresHidden, requireApiUser } from "@/lib/auth/session";
import { getDataRange } from "@/lib/queries/common";
import { getMarketBasketAnalysis, type BasketChannel } from "@/lib/queries/market-basket";
import { getSettings } from "@/lib/store";
import { isDay } from "@/lib/format";

export const dynamic = "force-dynamic";

/**
 * Interactive Apriori Market Basket Analysis endpoint used by `/analysis#basket`
 * so managers can tune Support %, Confidence %, Lift, and Channel live without full-page reloads.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser("analysis");
  if ("error" in auth) return auth.error;

  const sp = request.nextUrl.searchParams;
  const [data, settings] = await Promise.all([getDataRange(), getSettings()]);
  const rawFrom = sp.get("from") ?? "";
  const rawTo = sp.get("to") ?? "";
  let from = isDay(rawFrom) ? rawFrom : data.fyStart;
  let to = isDay(rawTo) ? rawTo : data.last;
  if (from > to) [from, to] = [to, from];

  const channelRaw = sp.get("channel") ?? "all";
  const channel: BasketChannel =
    channelRaw === "dealer" || channelRaw === "counter" ? channelRaw : "all";

  const parseNum = (key: string, fallback: number, min: number, max: number) => {
    const raw = sp.get(key);
    if (raw === null || raw.trim() === "") return fallback;
    const v = Number(raw);
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  };

  // Accept percentages as human-friendly decimals or % values (API expects fractions: 0.004 = 0.4%, 0.2 = 20%)
  const minSupport = parseNum("minSupport", 0.004, 0.0005, 0.5);
  const minConfidence = parseNum("minConfidence", 0.2, 0.05, 1);
  const minLift = parseNum("minLift", 1.2, 0.5, 25);
  const maxItemsetSize: 2 | 3 = sp.get("maxSize") === "2" ? 2 : 3;

  const result = await getMarketBasketAnalysis(from, to, {
    dealerSeries: settings.dealerSeries,
    channel,
    minSupport,
    minConfidence,
    minLift,
    maxItemsetSize,
  });

  const isPrivate = figuresHidden(auth.user);
  const payload = isPrivate
    ? {
        ...result,
        rules: result.rules.map((r) => ({ ...r, avgBasketAmount: 0 })),
        frequentPairs: result.frequentPairs.map((p) => ({ ...p, avgBasketAmount: 0 })),
        frequentTriplets: result.frequentTriplets.map((t) => ({ ...t, avgBasketAmount: 0 })),
        privacyHidden: true,
      }
    : { ...result, privacyHidden: false };

  return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
}
