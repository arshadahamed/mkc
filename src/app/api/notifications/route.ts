import { adminAllowedHere, canAccess, figuresHidden, requireApiUser } from "@/lib/auth/session";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { countPendingDemoRequests } from "@/lib/demo-mode";
import { getDataRange } from "@/lib/queries/common";
import { getDashboardNegativeStockHazard } from "@/lib/queries/negative-stock";
import { getBusyAuditAlertSummary } from "@/lib/queries/busy-audit";
import { getCollectionsCrm } from "@/lib/collections-store";
import { getSettings, listDevices, type HazardAlarmMode, type NoticeTone } from "@/lib/store";
import { viewingYear } from "@/lib/fy";
import { localDay, money } from "@/lib/format";

export const dynamic = "force-dynamic";

export interface NotificationHazardItem {
  id: string;
  vchCode: number;
  srNo: number;
  invoiceNo: string;
  counterType: string;
  party: string | null;
  dateIso: string;
  itemCode: number;
  itemName: string;
  alias: string;
  unit: string;
  soldQty: number;
  currentStock: number;
  stockBefore: number;
  wasAlreadyNegative: boolean;
  lineAmount: number | null;
  liveNow?: boolean;
}

export interface NotificationNoticeItem {
  id: string;
  message: string;
  tone: NoticeTone;
  from: string;
  to: string;
  updatedAt: string;
}

export interface NotificationSystemItem {
  id: string;
  title: string;
  detail: string;
  severity: "danger" | "warning" | "info";
  href: string;
  actionLabel: string;
}

export interface NotificationCenterPayload {
  generatedAt: string;
  isAdmin: boolean;
  canItems: boolean;
  canSales: boolean;
  viewingHistory: boolean;
  alarm: {
    enabled: boolean;
    alarmMode: HazardAlarmMode;
    intervalSeconds: number;
    minDeficit: number;
    windowDays: number;
  };
  summary: {
    hazardCount: number;
    negativeItemCount: number;
    totalDeficit: number;
    noticeCount: number;
    systemCount: number;
  };
  hazards: NotificationHazardItem[];
  notices: NotificationNoticeItem[];
  systemAlerts: NotificationSystemItem[];
}

/**
 * Unified read-only notification feed powering the Header Notification Bell & Modal.
 * Combines negative-stock hazard sales, active shop notices, and operational/security alerts
 * scoped strictly to the signed-in user's permissions and privacy state.
 */
export async function GET() {
  const auth = await requireApiUser(undefined, { touchQuickActivity: false });
  if ("error" in auth) return auth.error;

  const user = auth.user;
  const isAdmin = user.role === "admin" && adminAllowedHere(user);
  const canItems = canAccess(user, "items");
  const canSales = canAccess(user, "sales");
  const isPrivate = figuresHidden(user);
  const today = localDay();

  const isSuper = isSuperAdmin(user) && !user.isDemo;

  const [settings, viewing, dataRange, devices, crmData, pendingDemoCount] = await Promise.all([
    getSettings(),
    viewingYear(),
    getDataRange().catch(() => null),
    isAdmin && !user.isDemo ? listDevices().catch(() => []) : Promise.resolve([]),
    canAccess(user, "customers") ? getCollectionsCrm().catch(() => null) : Promise.resolve(null),
    isSuper ? countPendingDemoRequests().catch(() => 0) : Promise.resolve(0),
  ]);

  const auditAlerts =
    isAdmin && !viewing ? await getBusyAuditAlertSummary(dataRange?.last, 14).catch(() => null) : null;

  const neg = settings.negativeStockAlerts;
  const canViewHazards =
    !viewing &&
    (user.role === "admin" || canItems || canSales) &&
    (neg.audience === "everyone" || user.role === "admin");

  const hazardData = canViewHazards
    ? await getDashboardNegativeStockHazard(neg.minDeficit, neg.hazardWindowDays, dataRange?.last, false).catch(() => null)
    : null;

  const hazards: NotificationHazardItem[] = (hazardData?.incidents ?? []).map((r) => ({
    id: `hazard:${r.vchCode}:${r.srNo}:${r.itemCode}`,
    vchCode: r.vchCode,
    srNo: r.srNo,
    invoiceNo: r.vchNo || `#${r.vchCode}`,
    counterType: (r.series ?? "").replace(/^\d{2}/, "").trim() || "Main Counter",
    party: r.party?.trim() || null,
    dateIso: r.date instanceof Date ? r.date.toISOString().slice(0, 10) : String(r.date).slice(0, 10),
    itemCode: r.itemCode,
    itemName: r.itemName || `Item #${r.itemCode}`,
    alias: r.alias,
    unit: r.unit || "units",
    soldQty: r.soldQty,
    currentStock: r.currentStock,
    stockBefore: r.stockBefore,
    wasAlreadyNegative: r.wasAlreadyNegative,
    lineAmount: isPrivate ? null : r.lineAmount,
  }));

  const notices: NotificationNoticeItem[] = settings.notices
    .filter((n) => n.active && n.from <= today && today <= n.to && (n.audience === "everyone" || user.role === "admin"))
    .map((n) => ({
      id: `notice:${n.id}:${n.updatedAt}`,
      message: n.message,
      tone: n.tone,
      from: n.from,
      to: n.to,
      updatedAt: n.updatedAt,
    }));

  const systemAlerts: NotificationSystemItem[] = [];

  if (settings.maintenance.mode.enabled && user.role === "admin") {
    systemAlerts.push({
      id: `sys:maintenance:${settings.maintenance.mode.enabledAt ?? "on"}`,
      title: "Maintenance mode is active",
      detail: settings.maintenance.mode.expectedBack
        ? `Non-admin viewers see the maintenance screen. Expected back: ${settings.maintenance.mode.expectedBack}.`
        : "Non-admin viewers and API calls are currently blocked by the maintenance screen.",
      severity: "danger",
      href: "/admin/settings?tab=maintenance",
      actionLabel: "Manage",
    });
  }

  if (isSuper && pendingDemoCount > 0) {
    systemAlerts.push({
      id: `sys:demo-requests:${pendingDemoCount}`,
      title: `${pendingDemoCount} Demo Mode request${pendingDemoCount === 1 ? "" : "s"} waiting for approval`,
      detail: "Someone requested temporary Demo Mode sandbox access from the sign-in screen.",
      severity: "warning",
      href: "/admin/settings?tab=demo",
      actionLabel: "Review & approve",
    });
  }

  if (isAdmin && !user.isDemo) {
    const pendingDevices = devices.filter((d) => d.status === "pending").length;
    if (pendingDevices > 0) {
      systemAlerts.push({
        id: `sys:devices:${pendingDevices}`,
        title: `${pendingDevices} device${pendingDevices === 1 ? "" : "s"} waiting for approval`,
        detail: "Approve or reject new devices requesting access to MKC Back Office.",
        severity: "warning",
        href: "/admin/devices",
        actionLabel: "Review devices",
      });
    }
  }

  const passwordDate = user.passwordChangedAt || user.createdAt;
  const todayMs = Date.parse(`${today}T23:59:59Z`);
  const passwordAgeDays = passwordDate ? Math.max(0, Math.floor((todayMs - Date.parse(passwordDate)) / 86_400_000)) : 0;
  if (settings.security.passwordMaxAgeDays > 0 && passwordAgeDays >= settings.security.passwordMaxAgeDays) {
    systemAlerts.push({
      id: `sys:password-age:${settings.security.passwordMaxAgeDays}`,
      title: "Password rotation due",
      detail: `Your password is ${passwordAgeDays} days old (policy: every ${settings.security.passwordMaxAgeDays} days).`,
      severity: "warning",
      href: "/account#password",
      actionLabel: "Update",
    });
  }

  if (hazardData && hazardData.summary.itemCount > 0 && hazards.length === 0 && canItems) {
    systemAlerts.push({
      id: `sys:neg-ledger:${hazardData.summary.itemCount}`,
      title: `${hazardData.summary.itemCount} item${hazardData.summary.itemCount === 1 ? "" : "s"} currently negative in BUSY`,
      detail: `No new negative-stock sales in the last ${neg.hazardWindowDays || "FY"} days, but existing ledger deficits remain.`,
      severity: "warning",
      href: "/items?stock=negative&sort=stock&dir=asc",
      actionLabel: "Inspect stock",
    });
  }

  if (auditAlerts && auditAlerts.recentDeletedCount > 0) {
    systemAlerts.push({
      id: `sys:busy-del:${auditAlerts.recentDeletedCount}:${Math.round(auditAlerts.recentDeletedAmount)}`,
      title: `${auditAlerts.recentDeletedCount} BUSY voucher${auditAlerts.recentDeletedCount === 1 ? "" : "s"} deleted in last 14 days`,
      detail: isPrivate
        ? "Open POS Audit Watchdog to inspect who deleted vouchers and from which terminal PC."
        : `Total original value ${money(auditAlerts.recentDeletedAmount)}. Review terminal & operator details in POS Audit Watchdog.`,
      severity: "danger",
      href: "/admin/audit",
      actionLabel: "Audit log",
    });
  }

  if (auditAlerts && auditAlerts.recentLateEditsCount > 0) {
    systemAlerts.push({
      id: `sys:busy-late-edits:${auditAlerts.recentLateEditsCount}`,
      title: `${auditAlerts.recentLateEditsCount} bill${auditAlerts.recentLateEditsCount === 1 ? "" : "s"} edited >24h after creation`,
      detail: "Late post-billing edits detected in BUSY CheckList over the last 14 days.",
      severity: "warning",
      href: "/admin/audit",
      actionLabel: "Review edits",
    });
  }

  if (crmData && crmData.followUps.length > 0) {
    const latestByParty = new Map<number, (typeof crmData.followUps)[number]>();
    for (const f of crmData.followUps) {
      if (!latestByParty.has(f.partyCode)) latestByParty.set(f.partyCode, f);
    }
    let dueCount = 0;
    for (const f of latestByParty.values()) {
      const due = f.promisedDate || f.nextFollowUpDate;
      if (due && due <= today) dueCount++;
    }
    if (dueCount > 0) {
      systemAlerts.push({
        id: `sys:collections-due:${dueCount}:${today}`,
        title: `${dueCount} customer payment follow-up${dueCount === 1 ? "" : "s"} due`,
        detail: "Promises-to-pay or scheduled collection follow-ups are due today or overdue.",
        severity: "warning",
        href: "/collections",
        actionLabel: "Collections",
      });
    }
  }

  const payload: NotificationCenterPayload = {
    generatedAt: new Date().toISOString(),
    isAdmin,
    canItems,
    canSales,
    viewingHistory: Boolean(viewing),
    alarm: {
      enabled: neg.enabled,
      alarmMode: neg.alarmMode,
      intervalSeconds: neg.intervalSeconds,
      minDeficit: neg.minDeficit,
      windowDays: neg.hazardWindowDays,
    },
    summary: {
      hazardCount: hazards.length,
      negativeItemCount: hazardData?.summary.itemCount ?? 0,
      totalDeficit: hazardData?.summary.totalDeficit ?? 0,
      noticeCount: notices.length,
      systemCount: systemAlerts.length,
    },
    hazards,
    notices,
    systemAlerts,
  };

  return Response.json(payload, { headers: { "Cache-Control": "no-store" } });
}
