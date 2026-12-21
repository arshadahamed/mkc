import { Suspense } from "react";
import { cookies } from "next/headers";
import { BottomTabs, HeaderSearch, MobileTopBar, Rail, type NavGroup, type NavItem } from "@/components/nav";
import { RouteProgress } from "@/components/route-progress";
import { NoticeBanners } from "@/components/notice-banners";
import { PrivacyShortcut } from "@/components/privacy";
import { IdleWatch } from "@/components/idle-watch";
import { PresencePing } from "@/components/presence-ping";
import { LiveSalesNotifier } from "@/components/live-sales-notifier";
import { NegativeStockNotifier } from "@/components/negative-stock-notifier";
import { NotificationCenterModal } from "@/components/notification-center";
import { QuickLookupModal } from "@/components/quick-lookup-modal";
import { AiCopilotDrawer } from "@/components/ai-copilot-drawer";
import { PrintStamp } from "@/components/print-stamp";
import { SiteFooter } from "@/components/site-footer";
import { PrintRestrictionGuard, ScreenWatermark } from "@/components/security-watermark";
import { DemoModeBanner } from "@/components/demo-mode-banner";
import { QuickSessionBanner, StepUpModal } from "@/components/step-up-modal";
import { adminAllowedHere, canAccess, figuresHidden, requireUser } from "@/lib/auth/session";
import { QUICK_PIN_IDLE_MINUTES } from "@/lib/auth/quick-pin-policy";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { countPendingDemoRequests } from "@/lib/demo-mode";
import { getSettings, listDevices, listYears, type ModuleKey } from "@/lib/store";
import { getDataRange } from "@/lib/queries/common";
import { date, localDay } from "@/lib/format";
import Link from "next/link";
import { CalendarRange, KeyRound, Wrench } from "lucide-react";
import { viewingYear } from "@/lib/fy";
import { activeYear } from "@/lib/years";
import { BackToCurrentYear } from "@/components/year-switcher";
import { getBrand } from "@/lib/branding";
import { screenEngine } from "@/lib/db";
import { latestCopy } from "@/lib/mysql";

export const dynamic = "force-dynamic";

type Entry = NavItem & { module: ModuleKey | ModuleKey[] };

const LOOKUP: Entry[] = [
  { href: "/customers", label: "Customers", icon: "customers", module: "customers" },
  { href: "/collections", label: "Collections & cheques", short: "Collect", icon: "collections", module: "customers" },
  { href: "/routes", label: "Routes & maps", short: "Routes", icon: "routes", module: "customers" },
  { href: "/price-list", label: "Price list", short: "Prices", icon: "pricelist", module: "pricelist" },
  { href: "/quotes", label: "Quotations & cart", short: "Quotes", icon: "quotes", module: ["pricelist", "customers", "sales"] },
  { href: "/price-monitor", label: "Price monitor", short: "Monitor", icon: "trend", module: ["pricelist", "items"] },
];

const RECORDS: Entry[] = [
  { href: "/dashboard", label: "Dashboard", icon: "dashboard", module: "dashboard" },
  { href: "/sales", label: "Sales invoices", short: "Sales", icon: "sales", module: "sales" },
  { href: "/close-day", label: "Daily close & Z-report", short: "Z-Report", icon: "closeday", module: "sales" },
  { href: "/payments", label: "Payments & receipts", short: "Cashflow", icon: "wallet", module: "vouchers" },
  { href: "/suppliers", label: "Suppliers & reorder", short: "Suppliers", icon: "suppliers", module: ["vouchers", "items", "accounts"] },
  { href: "/vouchers", label: "Purchases & returns", short: "Purchases", icon: "vouchers", module: "vouchers" },
  { href: "/items", label: "Items & stock", short: "Stock", icon: "items", module: "items" },
  { href: "/accounts", label: "Accounts & ledgers", short: "Ledgers", icon: "accounts", module: "accounts" },
  { href: "/reports/customer-discounts", label: "Discounts, all customers", short: "Discounts", icon: "reports", module: "reports" },
  { href: "/analysis", label: "Analysis", icon: "analysis", module: "analysis" },
  { href: "/years", label: "Financial years", short: "Years", icon: "history", module: "history" },
];

/** Phone tab bar: Dashboard first, then everyday counter screens, followed by "More". */
const TAB_ORDER: ModuleKey[] = ["dashboard", "customers", "pricelist", "sales", "items", "accounts", "vouchers", "reports", "analysis", "history"];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // The layout wraps the account page too, so compulsory two-step is enforced by each page, not here (no redirect loop).
  const user = await requireUser(undefined, { securitySetup: true });
  const isAdminHere = user.role === "admin" && adminAllowedHere(user);
  const canHistory = canAccess(user, "history");

  const isDemo = Boolean(user.isDemo);
  const isSuperLive = isSuperAdmin(user) && !isDemo;

  // Run all independent shell lookups in parallel instead of a sequential waterfall.
  const [settings, brand, dataRange, devices, jar, viewing, years, engine, pendingDemoCount] = await Promise.all([
    getSettings(),
    getBrand(),
    getDataRange().catch(() => null),
    isAdminHere && !isDemo ? listDevices() : Promise.resolve([]),
    cookies(),
    viewingYear(),
    canHistory ? listYears() : Promise.resolve([]),
    screenEngine(),
    isSuperLive ? countPendingDemoRequests().catch(() => 0) : Promise.resolve(0),
  ]);

  const shellBrand = { company: brand.company, system: brand.system, logo: brand.logo };
  const today = localDay(); // the shop's date, not UTC (notices run from/to local days)
  const notices = settings.notices.filter(
    (n) => n.active && n.from <= today && today <= n.to && (n.audience === "everyone" || user.role === "admin"),
  );
  const dataTo = dataRange ? date(dataRange.last) : null;

  const allowedEntry = (e: Entry) => (Array.isArray(e.module) ? e.module.some((m) => canAccess(user, m)) : canAccess(user, e.module));
  const strip = (list: Entry[]): NavItem[] =>
    list.filter(allowedEntry).map(({ href, label, short, icon }) => ({ href, label, short, icon }));

  const groups: NavGroup[] = [
    { label: "Look up", items: strip(LOOKUP) },
    { label: "Records", items: strip(RECORDS) },
  ];
  // Administration only on devices allowed to use it (an administrator can switch it off per device).
  if (isAdminHere) {
    if (isDemo) {
      groups.push({
        label: "Administration (Demo)",
        items: [
          { href: "/admin/audit", label: "POS audit watchdog", icon: "audit" },
          { href: "/admin/data-health", label: "BUSY data health", icon: "health" },
          { href: "/admin/settings", label: "Demo settings", icon: "settings" },
        ],
      });
    } else {
      const waiting = devices.filter((d) => d.status === "pending").length;
      groups.push({
        label: "Administration",
        items: [
          { href: "/admin/users", label: "Users & access", icon: "users" },
          { href: "/admin/devices", label: "Devices", icon: "devices", badge: waiting || undefined },
          { href: "/admin/audit", label: "POS audit watchdog", icon: "audit" },
          { href: "/admin/data-health", label: "BUSY data health", icon: "health" },
          { href: "/admin/activity", label: "Activity log", icon: "activity" },
          { href: "/admin/system", label: "Database & data", icon: "system" },
          { href: "/admin/settings", label: "Settings", icon: "settings", badge: pendingDemoCount || undefined },
        ],
      });
    }
  }
  const visibleGroups = groups.filter((g) => g.items.length > 0);

  const all = [...LOOKUP, ...RECORDS];
  const tabs: NavItem[] = TAB_ORDER.map((m) => all.find((e) => e.module === m))
    .filter((e): e is Entry => e !== undefined && allowedEntry(e))
    .slice(0, 4)
    .map(({ href, label, short, icon }) => ({ href, label, short, icon }));

  const shellUser = {
    displayName: user.displayName,
    username: user.username,
    role: user.role,
    superAdmin: isSuperAdmin(user),
    twoFactor: user.twoFactor,
    hasQuickPin: Boolean(user.hasQuickPin),
    baseAuthLevel: user.baseAuthLevel,
  };
  const effectiveIdleSignOut =
    user.baseAuthLevel === "quick"
      ? settings.security.idleSignOutMinutes > 0
        ? Math.min(QUICK_PIN_IDLE_MINUTES, settings.security.idleSignOutMinutes)
        : QUICK_PIN_IDLE_MINUTES
      : settings.security.idleSignOutMinutes;
  const collapsed = jar.get("mkc_rail")?.value === "collapsed";
  const isPrivate = figuresHidden(user);

  // Secondary metadata (only when applicable), also fetched in parallel.
  const [activeYr, copy] = await Promise.all([
    canHistory && years.length ? activeYear().catch(() => null) : Promise.resolve(null),
    !viewing && engine === "mysql" ? latestCopy().catch(() => null) : Promise.resolve(null),
  ]);
  const currentLabel = activeYr ? activeYr.label : canHistory && years.length ? "this year" : "";
  const yearSwitch = canHistory && years.length ? { years: years.map((y) => ({ database: y.database, label: y.label })), currentLabel, selected: viewing?.database ?? null } : null;
  // Screens reading the MySQL copy (current year only): say how old its figures are.
  const copiedAt =
    !viewing && engine === "mysql"
      ? copy
        ? new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(copy.copiedAt))
        : "time unknown"
      : null;
  const contact = [settings.business.address, settings.business.phone && `Tel ${settings.business.phone}`, settings.business.email].filter(Boolean).join(", ");
  const liveSalesEnabled =
    !viewing &&
    settings.liveSales.enabled &&
    canAccess(user, "sales") &&
    (settings.liveSales.audience === "everyone" || user.role === "admin");
  const negativeStockEnabled =
    !viewing &&
    settings.negativeStockAlerts.enabled &&
    (user.role === "admin" || canAccess(user, "items") || canAccess(user, "sales")) &&
    (settings.negativeStockAlerts.audience === "everyone" || user.role === "admin");
  const canQuickLookup =
    user.role === "admin" ||
    canAccess(user, "pricelist") ||
    canAccess(user, "items") ||
    canAccess(user, "customers") ||
    canAccess(user, "reports");
  const showWatermark =
    settings.security.screenWatermark === "everyone" ||
    (settings.security.screenWatermark === "viewers" && user.role !== "admin");
  const blockPrinting =
    settings.security.printPolicy === "disabled" ||
    (settings.security.printPolicy === "admins" && user.role !== "admin");
  const passwordDate = user.passwordChangedAt || user.createdAt;
  const todayMs = Date.parse(`${today}T23:59:59Z`);
  const passwordAgeDays = passwordDate ? Math.max(0, Math.floor((todayMs - Date.parse(passwordDate)) / 86_400_000)) : 0;
  const passwordExpired =
    !isDemo && settings.security.passwordMaxAgeDays > 0 && passwordAgeDays >= settings.security.passwordMaxAgeDays;
  const pendingDeviceCount = isAdminHere && !isDemo ? devices.filter((d) => d.status === "pending").length : 0;
  const hideSystemNotifications = Boolean(user.prefs?.hideSystemNotifications);
  const initialNotificationCount = hideSystemNotifications
    ? 0
    : notices.length +
      (pendingDeviceCount > 0 ? 1 : 0) +
      (pendingDemoCount > 0 ? 1 : 0) +
      (!isDemo && settings.maintenance.mode.enabled && user.role === "admin" ? 1 : 0) +
      (passwordExpired ? 1 : 0);

  return (
    <div className="lg:flex">
      <Suspense fallback={null}>
        <RouteProgress />
      </Suspense>
      <Rail brand={shellBrand} groups={visibleGroups} user={shellUser} collapsed={collapsed} />
      <div className="min-w-0 flex-1">
        <MobileTopBar
          brand={shellBrand}
          dataTo={dataTo}
          privacy={isPrivate}
          canQuickLookup={canQuickLookup}
          canAskAi={isAdminHere && !isDemo}
          notificationCount={initialNotificationCount}
        />
        <HeaderSearch
          dataTo={dataTo}
          copiedAt={copiedAt}
          privacy={isPrivate}
          years={yearSwitch}
          canQuickLookup={canQuickLookup}
          canAskAi={isAdminHere && !isDemo}
          notificationCount={initialNotificationCount}
        />
        <main className="mx-auto w-full max-w-[1500px] px-4 pb-28 pt-5 sm:px-6 lg:px-8 lg:pb-10 lg:pt-6">
          {/* Settings > Branding > Printouts: company heading on every printed page (paper only). */}
          {settings.branding.printHeader && (
            <header className="mb-4 hidden items-center gap-3 border-b border-ink/30 pb-3 print:flex">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={brand.logo || "/logo.svg"} alt="" width={48} height={48} className="h-12 w-12 shrink-0 object-contain" />
              <div>
                <div className="font-display text-lg font-bold leading-tight text-ink">{settings.companyName}</div>
                {contact && <div className="text-xs text-ink-2">{contact}</div>}
              </div>
            </header>
          )}
          {blockPrinting && <PrintRestrictionGuard />}
          {isDemo && (
            <DemoModeBanner
              database={user.demoDatabase || "BusyComp_Demo_2026"}
              code={user.demoCode}
              expiresAt={user.demoExpiresAt}
              role={user.role}
            />
          )}
          <QuickSessionBanner
            baseAuthLevel={user.baseAuthLevel}
            initialElevatedUntil={user.elevatedUntil}
          />
          {passwordExpired && (
            <div
              role="status"
              className="no-print mb-4 flex flex-col gap-2 rounded-xl border border-coconut/45 bg-coconut-soft/80 px-4 py-2.5 text-xs text-coconut-ink sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <KeyRound size={15} className="shrink-0" aria-hidden />
                <p className="min-w-0 flex-1">
                  <b>Password rotation due:</b> Your password was last updated {passwordAgeDays} days ago (policy: every {settings.security.passwordMaxAgeDays} days).
                </p>
              </div>
              <Link
                href="/account#password"
                className="inline-flex h-8 shrink-0 items-center rounded-lg bg-coconut-ink px-3 text-xs font-semibold text-white hover:opacity-90"
              >
                Update password
              </Link>
            </div>
          )}
          {settings.maintenance.mode.enabled && (
            <div
              role="status"
              className="no-print mb-4 flex flex-col gap-3 rounded-xl border border-danger/40 bg-danger-soft/85 px-4 py-3 text-sm text-danger sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <Wrench size={18} className="mt-0.5 shrink-0" aria-hidden />
                <p className="min-w-0 flex-1">
                  <b>Maintenance mode is active</b> — viewers and non-admin API requests are currently seeing the maintenance screen.
                  {settings.maintenance.mode.expectedBack ? ` Expected back: ${settings.maintenance.mode.expectedBack}.` : ""}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Link
                  href="/maintenance?preview=1"
                  className="inline-flex h-8 items-center rounded-lg border border-danger/35 bg-surface px-3 text-xs font-semibold text-danger hover:bg-danger-soft"
                >
                  Preview
                </Link>
                <Link
                  href="/admin/settings?tab=maintenance"
                  className="inline-flex h-8 items-center rounded-lg bg-danger px-3 text-xs font-semibold text-white hover:opacity-90"
                >
                  Manage / Turn off
                </Link>
              </div>
            </div>
          )}
          {viewing && (
            <>
              <div role="status" className="no-print mb-4 flex flex-col gap-3 rounded-xl border border-coconut/50 bg-coconut-soft px-4 py-3 text-sm text-coconut-ink sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <CalendarRange size={18} className="mt-0.5 shrink-0" aria-hidden />
                  <p className="min-w-0 flex-1">
                    <b>Viewing financial year {viewing.label}</b> ({date(viewing.fyStart)} to {date(viewing.fyEnd)}), a previous year. Every screen shows that year&rsquo;s records;
                    nothing in any year is changed.{" "}
                    <Link href="/years" className="font-medium underline">
                      Other years
                    </Link>
                  </p>
                </div>
                <div className="shrink-0 self-start sm:self-center">
                  <BackToCurrentYear label={currentLabel || "the current year"} />
                </div>
              </div>
              <p className="mb-2 hidden text-xs font-semibold print:block">Financial year {viewing.label} ({date(viewing.fyStart)} to {date(viewing.fyEnd)})</p>
            </>
          )}
          {notices.length > 0 && <NoticeBanners notices={notices.map(({ id, message, tone, updatedAt }) => ({ id, message, tone, updatedAt }))} />}
          {children}
          <SiteFooter note={brand.footer} />
          {(brand.printFooter || settings.branding.printStamp) && (
            <footer className="mt-6 hidden border-t border-rule pt-2 print:block">
              {brand.printFooter && <p className="text-center text-[0.7rem] text-ink-2">{brand.printFooter}</p>}
              {settings.branding.printStamp && <PrintStamp name={user.displayName} />}
            </footer>
          )}
        </main>
      </div>
      <BottomTabs
        tabs={tabs}
        groups={visibleGroups}
        user={shellUser}
        appName={brand.full}
        dataTo={dataTo}
        copiedAt={copiedAt}
        years={yearSwitch}
      />
      <PrivacyShortcut initial={isPrivate} user={{ name: user.displayName, username: user.username }} />
      <IdleWatch
        hideAfter={settings.security.idleHideMinutes}
        signOutAfter={effectiveIdleSignOut}
        quickSession={user.baseAuthLevel === "quick"}
      />
      <StepUpModal
        baseAuthLevel={user.baseAuthLevel}
        initialAuthLevel={user.authLevel}
        initialElevatedUntil={user.elevatedUntil}
        displayName={user.displayName}
        username={user.username}
      />
      <PresencePing />
      <LiveSalesNotifier
        enabled={liveSalesEnabled}
        windowsNotifications={settings.liveSales.windowsNotifications}
        sound={settings.liveSales.sound}
        intervalSeconds={settings.liveSales.intervalSeconds}
        fields={settings.liveSales.fields}
        initialPrivacyHidden={isPrivate}
      />
      <NegativeStockNotifier
        enabled={negativeStockEnabled}
        alarmMode={settings.negativeStockAlerts.alarmMode}
        browserNotification={settings.negativeStockAlerts.browserNotification}
        sticky={settings.negativeStockAlerts.sticky}
        intervalSeconds={settings.negativeStockAlerts.intervalSeconds}
        initialPrivacyHidden={isPrivate}
      />
      <NotificationCenterModal
        initialPrivacyHidden={isPrivate}
        userKey={user.id}
        initialHideSystem={hideSystemNotifications}
      />
      {canQuickLookup && <QuickLookupModal />}
      {isAdminHere && !isDemo && <AiCopilotDrawer />}
      {showWatermark && <ScreenWatermark username={user.username} company={brand.company} date={today} />}
    </div>
  );
}
