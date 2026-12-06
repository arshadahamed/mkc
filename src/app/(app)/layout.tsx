import { Suspense } from "react";
import { cookies } from "next/headers";
import { BottomTabs, HeaderSearch, MobileTopBar, Rail, type NavGroup, type NavItem } from "@/components/nav";
import { RouteProgress } from "@/components/route-progress";
import { NoticeBanners } from "@/components/notice-banners";
import { PrivacyShortcut } from "@/components/privacy";
import { IdleWatch } from "@/components/idle-watch";
import { PresencePing } from "@/components/presence-ping";
import { LiveSalesNotifier } from "@/components/live-sales-notifier";
import { QuickLookupModal } from "@/components/quick-lookup-modal";
import { PrintStamp } from "@/components/print-stamp";
import { adminAllowedHere, canAccess, figuresHidden, requireUser } from "@/lib/auth/session";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { getSettings, listDevices, listYears, type ModuleKey } from "@/lib/store";
import { getDataRange } from "@/lib/queries/common";
import { date, localDay } from "@/lib/format";
import Link from "next/link";
import { CalendarRange } from "lucide-react";
import { viewingYear } from "@/lib/fy";
import { activeYear } from "@/lib/years";
import { BackToCurrentYear } from "@/components/year-switcher";
import { BrandLogoSvg } from "@/components/brand-logo-svg";
import { getBrand } from "@/lib/branding";
import { screenEngine } from "@/lib/db";
import { latestCopy } from "@/lib/mysql";

export const dynamic = "force-dynamic";

type Entry = NavItem & { module: ModuleKey | ModuleKey[] };

const LOOKUP: Entry[] = [
  { href: "/customers", label: "Customers", icon: "customers", module: "customers" },
  { href: "/price-list", label: "Price list", short: "Prices", icon: "pricelist", module: "pricelist" },
  { href: "/price-monitor", label: "Price monitor", short: "Monitor", icon: "trend", module: ["pricelist", "items"] },
];

const RECORDS: Entry[] = [
  { href: "/dashboard", label: "Dashboard", icon: "dashboard", module: "dashboard" },
  { href: "/sales", label: "Sales invoices", short: "Sales", icon: "sales", module: "sales" },
  { href: "/payments", label: "Payments & receipts", short: "Cashflow", icon: "wallet", module: "vouchers" },
  { href: "/vouchers", label: "Purchases & returns", short: "Purchases", icon: "vouchers", module: "vouchers" },
  { href: "/items", label: "Items & stock", short: "Stock", icon: "items", module: "items" },
  { href: "/accounts", label: "Accounts & ledgers", short: "Ledgers", icon: "accounts", module: "accounts" },
  { href: "/reports/customer-discounts", label: "Discounts, all customers", short: "Discounts", icon: "reports", module: "reports" },
  { href: "/analysis", label: "Analysis", icon: "analysis", module: "analysis" },
  { href: "/years", label: "Financial years", short: "Years", icon: "history", module: "history" },
];

/** Phone tab bar: the screens people use on the go, in this order, then "More". */
const TAB_ORDER: ModuleKey[] = ["customers", "pricelist", "sales", "items", "dashboard", "accounts", "vouchers", "reports", "analysis", "history"];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // The layout wraps the account page too, so compulsory two-step is enforced by each page, not here (no redirect loop).
  const user = await requireUser(undefined, { securitySetup: true });
  const isAdminHere = user.role === "admin" && adminAllowedHere(user);
  const canHistory = canAccess(user, "history");

  // Run all independent shell lookups in parallel instead of a sequential waterfall.
  const [settings, brand, dataRange, devices, jar, viewing, years, engine] = await Promise.all([
    getSettings(),
    getBrand(),
    getDataRange().catch(() => null),
    isAdminHere ? listDevices() : Promise.resolve([]),
    cookies(),
    viewingYear(),
    canHistory ? listYears() : Promise.resolve([]),
    screenEngine(),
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
    const waiting = devices.filter((d) => d.status === "pending").length;
    groups.push({
      label: "Administration",
      items: [
        { href: "/admin/users", label: "Users & access", icon: "users" },
        { href: "/admin/devices", label: "Devices", icon: "devices", badge: waiting || undefined },
        { href: "/admin/activity", label: "Activity log", icon: "activity" },
        { href: "/admin/system", label: "Database & data", icon: "system" },
        { href: "/admin/settings", label: "Settings", icon: "settings" },
      ],
    });
  }
  const visibleGroups = groups.filter((g) => g.items.length > 0);

  const all = [...LOOKUP, ...RECORDS];
  const tabs: NavItem[] = TAB_ORDER.map((m) => all.find((e) => e.module === m))
    .filter((e): e is Entry => e !== undefined && allowedEntry(e))
    .slice(0, 4)
    .map(({ href, label, short, icon }) => ({ href, label, short, icon }));

  const shellUser = { displayName: user.displayName, username: user.username, role: user.role, superAdmin: isSuperAdmin(user), twoFactor: user.twoFactor };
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
  const canQuickLookup =
    user.role === "admin" ||
    canAccess(user, "pricelist") ||
    canAccess(user, "items") ||
    canAccess(user, "customers") ||
    canAccess(user, "reports");

  return (
    <div className="lg:flex">
      <Suspense fallback={null}>
        <RouteProgress />
      </Suspense>
      <Rail brand={shellBrand} groups={visibleGroups} user={shellUser} collapsed={collapsed} />
      <div className="min-w-0 flex-1">
        <MobileTopBar brand={shellBrand} privacy={isPrivate} canQuickLookup={canQuickLookup} />
        <HeaderSearch dataTo={dataTo} copiedAt={copiedAt} privacy={isPrivate} years={yearSwitch} canQuickLookup={canQuickLookup} />
        <main className="mx-auto w-full max-w-[1500px] px-4 pb-28 pt-5 sm:px-6 lg:px-8 lg:pb-10 lg:pt-6">
          {/* Settings > Branding > Printouts: company heading on every printed page (paper only). */}
          {settings.branding.printHeader && (
            <header className="mb-4 hidden items-center gap-3 border-b border-ink/30 pb-3 print:flex">
              <BrandLogoSvg className="h-12 w-12 shrink-0" />
              <div>
                <div className="font-display text-lg font-bold leading-tight text-ink">{settings.companyName}</div>
                {contact && <div className="text-xs text-ink-2">{contact}</div>}
              </div>
            </header>
          )}
          {viewing && (
            <>
              <div role="status" className="no-print mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-coconut/50 bg-coconut-soft px-4 py-3 text-sm text-coconut-ink">
                <CalendarRange size={18} className="shrink-0" aria-hidden />
                <p className="min-w-0 flex-1">
                  <b>Viewing financial year {viewing.label}</b> ({date(viewing.fyStart)} to {date(viewing.fyEnd)}), a previous year. Every screen shows that year&rsquo;s records;
                  nothing in any year is changed.{" "}
                  <Link href="/years" className="font-medium underline">
                    Other years
                  </Link>
                </p>
                <BackToCurrentYear label={currentLabel || "the current year"} />
              </div>
              <p className="mb-2 hidden text-xs font-semibold print:block">Financial year {viewing.label} ({date(viewing.fyStart)} to {date(viewing.fyEnd)})</p>
            </>
          )}
          {notices.length > 0 && <NoticeBanners notices={notices.map(({ id, message, tone, updatedAt }) => ({ id, message, tone, updatedAt }))} />}
          {children}
          {brand.footer && <footer className="no-print mt-10 border-t border-rule pt-4 text-center text-xs text-ink-3">{brand.footer}</footer>}
          {(brand.printFooter || settings.branding.printStamp) && (
            <footer className="mt-6 hidden border-t border-rule pt-2 print:block">
              {brand.printFooter && <p className="text-center text-[0.7rem] text-ink-2">{brand.printFooter}</p>}
              {settings.branding.printStamp && <PrintStamp name={user.displayName} />}
            </footer>
          )}
        </main>
      </div>
      <BottomTabs tabs={tabs} groups={visibleGroups} user={shellUser} appName={brand.full} />
      <PrivacyShortcut initial={isPrivate} user={{ name: user.displayName, username: user.username }} />
      <IdleWatch hideAfter={settings.security.idleHideMinutes} signOutAfter={settings.security.idleSignOutMinutes} />
      <PresencePing />
      <LiveSalesNotifier
        enabled={liveSalesEnabled}
        sound={settings.liveSales.sound}
        intervalSeconds={settings.liveSales.intervalSeconds}
        initialPrivacyHidden={isPrivate}
      />
      {canQuickLookup && <QuickLookupModal />}
    </div>
  );
}
