import type { NextRequest } from "next/server";
import { canAccess, figuresHidden, requireApiUser } from "@/lib/auth/session";
import { viewingYear } from "@/lib/fy";
import { getSettings, logActivity } from "@/lib/store";
import { isQuietHoursNow } from "@/lib/auth/ip-fence";
import { triggerVersionRefresh } from "@/lib/db";
import { getLatestSaleCode } from "@/lib/queries/vouchers";
import { getNegativeStockSalesAfter } from "@/lib/queries/negative-stock";

export const dynamic = "force-dynamic";

export interface NegativeStockNotification {
  key: string;
  vchCode: number;
  srNo: number;
  invoiceNo: string;
  counterType: string;
  party: string | null;
  itemCode: number;
  itemName: string;
  alias: string;
  unit: string;
  soldQty: number;
  currentStock: number;
  stockBefore: number;
  wasAlreadyNegative: boolean;
  lineAmount: number | null;
  hidden: boolean;
  detectedAt: string;
  preview?: boolean;
}

// Deduplicate audit log entries across concurrent open tabs / users in the same process.
const loggedStore = globalThis as unknown as { __mkcLoggedNegStockAlerts?: Set<string> };
const loggedAlerts = (loggedStore.__mkcLoggedNegStockAlerts ??= new Set<string>());

function cleanCounter(series: string | null): string {
  const cleaned = (series ?? "").replace(/^\d{2}/, "").trim();
  return cleaned || "Main Counter";
}

function fmtQty(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
}

/**
 * Live polling endpoint that detects whenever a product is sold in BUSY while
 * (or resulting in) negative stock.
 *
 * - Without `?after=`: returns the current highest Sales `VchCode` watermark (no historical flood).
 * - With `?after=<vchCode>`: inspects newly posted Sales lines and returns any items whose
 *   resulting stock sits below `-minDeficit`.
 * - Respects Settings > Alerts & limits > Negative stock sale alerts, permissions,
 *   archived financial years, quiet hours, and hidden-figures privacy mode.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser(undefined, { touchQuickActivity: false });
  if ("error" in auth) return auth.error;

  const hasPermission =
    auth.user.role === "admin" || canAccess(auth.user, "items") || canAccess(auth.user, "sales");
  if (!hasPermission) {
    return Response.json(
      { error: "You don't have access to stock or sales alerts." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const year = await viewingYear();
  if (year) {
    return Response.json(
      { enabled: false, reason: "history", alerts: [] as NegativeStockNotification[] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const settings = await getSettings();
  const cfg = settings.negativeStockAlerts;
  const allowedByAudience = cfg.audience === "everyone" || auth.user.role === "admin";
  if (!cfg.enabled || !allowedByAudience) {
    return Response.json(
      { enabled: false, reason: "disabled", alerts: [] as NegativeStockNotification[] },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const rawAfter = request.nextUrl.searchParams.get("after");
  const parsedAfter = rawAfter !== null && /^\d+$/.test(rawAfter) ? Number(rawAfter) : null;
  const isPrivate = figuresHidden(auth.user);
  const quietNow =
    cfg.respectQuietHours &&
    settings.liveSales.quietHoursEnabled &&
    isQuietHoursNow(settings.liveSales.quietFrom, settings.liveSales.quietTo);
  const effectiveAlarmMode = quietNow ? "off" : cfg.alarmMode;
  const effectiveSound = effectiveAlarmMode !== "off";

  try {
    if (parsedAfter === null || !Number.isSafeInteger(parsedAfter)) {
      const latestCode = await getLatestSaleCode();
      return Response.json(
        {
          enabled: true,
          sound: effectiveSound,
          alarmMode: effectiveAlarmMode,
          browserNotification: cfg.browserNotification,
          sticky: cfg.sticky,
          intervalSeconds: cfg.intervalSeconds,
          minDeficit: cfg.minDeficit,
          latestCode,
          alerts: [] as NegativeStockNotification[],
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const { latestCode, alerts } = await getNegativeStockSalesAfter(parsedAfter, cfg.minDeficit);
    if (alerts.length > 0) triggerVersionRefresh();
    const now = new Date().toISOString();

    const items: NegativeStockNotification[] = alerts.map((r) => ({
      key: `${r.vchCode}:${r.srNo}:${r.itemCode}`,
      vchCode: r.vchCode,
      srNo: r.srNo,
      invoiceNo: r.vchNo || `#${r.vchCode}`,
      counterType: cleanCounter(r.series),
      party: r.party?.trim() || null,
      itemCode: r.itemCode,
      itemName: r.itemName || `Item #${r.itemCode}`,
      alias: r.alias,
      unit: r.unit || "units",
      soldQty: r.soldQty,
      currentStock: r.currentStock,
      stockBefore: r.stockBefore,
      wasAlreadyNegative: r.wasAlreadyNegative,
      lineAmount: isPrivate ? null : r.lineAmount,
      hidden: isPrivate,
      detectedAt: now,
    }));

    if (cfg.logToActivity && items.length > 0) {
      const freshForLog = items.filter((it) => !loggedAlerts.has(it.key));
      for (const it of freshForLog) {
        loggedAlerts.add(it.key);
        const unit = it.unit ? ` ${it.unit}` : "";
        await logActivity({
          username: "system",
          action: "Negative stock sale alert",
          detail: `${it.itemName} sold ${fmtQty(it.soldQty)}${unit} on bill ${it.invoiceNo} (${it.counterType}) — stock now ${fmtQty(it.currentStock)}${unit}`,
          path: `/sales/${it.vchCode}`,
        }).catch(() => undefined);
      }
      if (loggedAlerts.size > 500) {
        const keep = [...loggedAlerts].slice(-250);
        loggedAlerts.clear();
        for (const k of keep) loggedAlerts.add(k);
      }
    }

    return Response.json(
      {
        enabled: true,
        sound: effectiveSound,
        alarmMode: effectiveAlarmMode,
        browserNotification: cfg.browserNotification,
        sticky: cfg.sticky,
        intervalSeconds: cfg.intervalSeconds,
        minDeficit: cfg.minDeficit,
        latestCode,
        alerts: items,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json(
      {
        enabled: true,
        sound: effectiveSound,
        alarmMode: effectiveAlarmMode,
        browserNotification: cfg.browserNotification,
        sticky: cfg.sticky,
        intervalSeconds: cfg.intervalSeconds,
        offline: true,
        alerts: [] as NegativeStockNotification[],
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
}
