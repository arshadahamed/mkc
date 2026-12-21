import type { NextRequest } from "next/server";
import { figuresHidden, requireApiUser } from "@/lib/auth/session";
import { viewingYear } from "@/lib/fy";
import { getSettings } from "@/lib/store";
import { isQuietHoursNow } from "@/lib/auth/ip-fence";
import { triggerVersionRefresh } from "@/lib/db";
import { computeBusyTendered, computeSaleBalance, formatBusySaleTime, fromCents, toCents } from "@/lib/live-sale-math";
import { getLatestSaleCode, getNewSalesAfter, type LiveSaleItemPreview, type LiveSaleRow } from "@/lib/queries/vouchers";

export const dynamic = "force-dynamic";

export type { LiveSaleItemPreview };

export interface LiveSaleTenderBreakdown {
  cash: number;
  card: number;
  cheque: number;
  credit: number;
}

export interface LiveSaleNotification {
  vchCode: number;
  invoiceNo: string;
  counterType: string;
  channel: "counter" | "dealer";
  /** Kept in sync with `total` for Notification Center and legacy callers. */
  amount: number | null;
  total: number | null;
  tendered: number | null;
  /** Non-negative balance amount (`tendered - total` change, or `Math.abs` balance due). */
  balance: number | null;
  balanceLabel: "Balance" | "Balance due";
  isBalanceDue: boolean;
  /** Total line-item discount granted on this bill in LKR (`null` when hidden). */
  discountTotal?: number | null;
  /** Split tender breakdown across Cash / Card / Cheque / Credit (`null` when hidden). */
  tenders?: LiveSaleTenderBreakdown | null;
  hidden: boolean;
  payment: string | null;
  saleTime: string;
  partyCode?: number | null;
  party: string | null;
  createdBy?: string | null;
  lines: number;
  /** Top 2-3 billed items (`name`, `qty`, `unit`) for quick at-a-glance basket inspection. */
  topItems?: LiveSaleItemPreview[];
  detectedAt: string;
  highValue?: boolean;
  preview?: boolean;
}

function paymentLabel(r: LiveSaleRow, tendered: number, total: number): string {
  const parts: string[] = [];
  if (r.cash > 0.005 || r.cashRecd > 0.005) parts.push("Cash");
  if (r.card > 0.005) parts.push("Card");
  if (r.cheque > 0.005) parts.push("Cheque");
  if (total > 0.005 && tendered < total - 0.005) parts.push("Credit");
  return parts.length ? parts.join(" + ") : total <= 0.005 ? "Cash" : "Credit";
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
  const auth = await requireApiUser("sales", { touchQuickActivity: false });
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
  const windowsNotifications = cfg.windowsNotifications !== false;

  try {
    if (parsedAfter === null || !Number.isSafeInteger(parsedAfter)) {
      const latestCode = await getLatestSaleCode();
      return Response.json(
        {
          enabled: true,
          windowsNotifications,
          sound: effectiveSound,
          intervalSeconds: cfg.intervalSeconds,
          fields: cfg.fields,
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
      .map(({ r, channel }) => {
        const tenderedVal = computeBusyTendered({
          cash: r.cash,
          cashRecd: r.cashRecd,
          card: r.card,
          cheque: r.cheque,
        });
        const amounts = computeSaleBalance({ total: r.amount, tendered: tenderedVal });
        const cashTendered = fromCents(
          Math.max(0, toCents(r.cashRecd) > 0 ? toCents(r.cashRecd) : toCents(r.cash)),
        );
        const cardTendered = fromCents(Math.max(0, toCents(r.card)));
        const chequeTendered = fromCents(Math.max(0, toCents(r.cheque)));
        const creditDue = amounts.isBalanceDue ? amounts.balanceDisplay : 0;

        return {
          vchCode: r.vchCode,
          invoiceNo: r.vchNo || `#${r.vchCode}`,
          counterType: cleanCounter(r.series),
          channel,
          amount: isPrivate ? null : amounts.total,
          total: isPrivate ? null : amounts.total,
          tendered: isPrivate ? null : amounts.tendered,
          balance: isPrivate ? null : amounts.balanceDisplay,
          balanceLabel: amounts.balanceLabel,
          isBalanceDue: amounts.isBalanceDue,
          discountTotal: isPrivate ? null : r.discountTotal,
          tenders: isPrivate
            ? null
            : {
                cash: cashTendered,
                card: cardTendered,
                cheque: chequeTendered,
                credit: creditDue,
              },
          hidden: isPrivate,
          payment: isPrivate ? null : paymentLabel(r, amounts.tendered, amounts.total),
          saleTime: formatBusySaleTime(r.createdAt, now),
          partyCode: r.partyCode,
          party: r.party?.trim() || null,
          createdBy: r.createdBy,
          lines: r.lines,
          topItems: r.topItems,
          detectedAt: now,
          highValue: cfg.highValueThreshold > 0 && amounts.total >= cfg.highValueThreshold,
        };
      });

    return Response.json(
      {
        enabled: true,
        windowsNotifications,
        sound: effectiveSound,
        intervalSeconds: cfg.intervalSeconds,
        fields: cfg.fields,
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
        windowsNotifications,
        sound: cfg.sound,
        intervalSeconds: cfg.intervalSeconds,
        fields: cfg.fields,
        offline: true,
        sales: [] as LiveSaleNotification[],
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
