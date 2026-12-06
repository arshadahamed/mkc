import type { NextRequest } from "next/server";
import { figuresHidden, requireApiUser } from "@/lib/auth/session";
import { viewingYear } from "@/lib/fy";
import { getSettings } from "@/lib/store";
import { isQuietHoursNow } from "@/lib/auth/ip-fence";
import { triggerVersionRefresh } from "@/lib/db";
import { getLatestSaleCode, getNewSalesAfter, type LiveSaleRow } from "@/lib/queries/vouchers";

export const dynamic = "force-dynamic";

export interface LiveSaleNotification {
  vchCode: number;
  invoiceNo: string;
  counterType: string;
  channel: "counter" | "dealer";
  amount: number | null;
  hidden: boolean;
  payment: string | null;
  party: string | null;
  lines: number;
  detectedAt: string;
  highValue?: boolean;
  preview?: boolean;
}

function paymentLabel(r: LiveSaleRow): string {
  const paid = r.cash + r.card + r.cheque;
  const parts: string[] = [];
  if (r.cash > 0.005) parts.push("Cash");
  if (r.card > 0.005) parts.push("Card");
  if (r.cheque > 0.005) parts.push("Cheque");
  if (r.amount > 0.005 && paid < r.amount - 0.005) parts.push("Credit");
  return parts.length ? parts.join(" + ") : "Credit";
}

function cleanCounter(series: string | null): string {
  const cleaned = (series ?? "").replace(/^\d{2}/, "").trim();
  return cleaned || "Main Counter";
}

/**
 * Live polling endpoint for newly posted BUSY Sales bills (`Tran1.VchType = 9`).
 * - Without `?after=`: returns the current highest `VchCode` watermark (no historical spam).
 * - With `?after=<vchCode>`: returns up to 5 newest sales posted after that code.
 * - Respects Settings > Alerts & limits > Live sales notifications, Sales permission,
 *   archived financial years, and hidden-figures privacy mode.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser("sales");
  if ("error" in auth) return auth.error;

  const year = await viewingYear();
  if (year) {
    return Response.json(
      { enabled: false, reason: "history", sales: [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const settings = await getSettings();
  const cfg = settings.liveSales;
  const allowedByAudience = cfg.audience === "everyone" || auth.user.role === "admin";
  if (!cfg.enabled || !allowedByAudience) {
    return Response.json(
      { enabled: false, reason: "disabled", sales: [] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const rawAfter = request.nextUrl.searchParams.get("after");
  const parsedAfter = rawAfter !== null && /^\d+$/.test(rawAfter) ? Number(rawAfter) : null;
  const isPrivate = figuresHidden(auth.user);
  const quietNow = cfg.quietHoursEnabled && isQuietHoursNow(cfg.quietFrom, cfg.quietTo);
  const effectiveSound = cfg.sound && !quietNow;

  try {
    if (parsedAfter === null || !Number.isSafeInteger(parsedAfter)) {
      const latestCode = await getLatestSaleCode();
      return Response.json(
        {
          enabled: true,
          sound: effectiveSound,
          intervalSeconds: cfg.intervalSeconds,
          latestCode,
          moreCount: 0,
          sales: [] as LiveSaleNotification[],
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const { latestCode, moreCount, sales } = await getNewSalesAfter(parsedAfter);
    if (sales.length > 0) triggerVersionRefresh();
    const now = new Date().toISOString();
    const dealerSet = settings.dealerSeries ? new Set(settings.dealerSeries) : null;

    const items: LiveSaleNotification[] = sales
      .map((r) => {
        const isDealer = dealerSet ? r.seriesCode !== null && dealerSet.has(r.seriesCode) : /WHOLE/i.test(r.series ?? "");
        const channel: "dealer" | "counter" = isDealer ? "dealer" : "counter";
        return { r, channel };
      })
      .filter(({ r, channel }) => {
        if (cfg.channelFilter !== "all" && channel !== cfg.channelFilter) return false;
        if (cfg.minAmount > 0 && r.amount < cfg.minAmount) return false;
        return true;
      })
      .map(({ r, channel }) => ({
        vchCode: r.vchCode,
        invoiceNo: r.vchNo || `#${r.vchCode}`,
        counterType: cleanCounter(r.series),
        channel,
        amount: isPrivate ? null : r.amount,
        hidden: isPrivate,
        payment: isPrivate ? null : paymentLabel(r),
        party: r.party?.trim() || null,
        lines: r.lines,
        detectedAt: now,
        highValue: cfg.highValueThreshold > 0 && r.amount >= cfg.highValueThreshold,
      }));

    return Response.json(
      {
        enabled: true,
        sound: effectiveSound,
        intervalSeconds: cfg.intervalSeconds,
        latestCode,
        moreCount,
        sales: items,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json(
      {
        enabled: true,
        sound: cfg.sound,
        intervalSeconds: cfg.intervalSeconds,
        offline: true,
        sales: [] as LiveSaleNotification[],
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
