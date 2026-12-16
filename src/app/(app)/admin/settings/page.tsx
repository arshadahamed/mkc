import Link from "next/link";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import {
  Activity,
  ArrowUpRight,
  BellRing,
  Building2,
  CheckCircle2,
  ChevronDown,
  Cpu,
  Download,
  Eye,
  FileDown,
  Flame,
  Gauge,
  Globe,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Megaphone,
  MessageSquareText,
  Monitor,
  Moon,
  Palette,
  Pencil,
  Pin,
  Printer,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Sparkles,
  Tags,
  Target,
  Trash2,
  TriangleAlert,
  Unlock,
  Volume2,
  Wrench,
  Zap,
} from "lucide-react";
import { apiKey, keyHint } from "@/lib/ai/deepseek";
import { readInsights } from "@/lib/ai/insights";
import { PasswordInput } from "@/components/password-input";
import { clientIp, figuresHidden, requireAdmin } from "@/lib/auth/session";
import {
  activityStats,
  getSettings,
  listUsers,
  readActivity,
  type AppNotice,
  type DefaultPeriod,
  type DiscountRule,
  type SalesTarget,
  type Settings,
  type StartScreen,
} from "@/lib/store";
import {
  applySecurityPresetAction,
  deleteDiscountRuleAction,
  deleteNoticeAction,
  deleteTargetAction,
  pruneActivityAction,
  refreshDataAction,
  saveBusinessAction,
  saveBrandingAction,
  saveDefaultsAction,
  saveIdleAction,
  saveIpAllowlistAction,
  saveMaintenanceModeAction,
  savePrintingAction,
  saveRetentionAction,
  saveViewerHoursAction,
  saveDiscountRuleAction,
  saveNoticeAction,
  savePricingAction,
  saveSecurityAction,
  saveTargetAction,
  saveThresholdsAction,
  saveLiveSalesAction,
  saveNegativeStockAlertsAction,
  saveAiAction,
  saveAiKeyAction,
  clearAiKeyAction,
  checkAiKeyAction,
  savePerformanceAction,
  warmCacheAction,
  resetPerfStatsAction,
  saveDataSecurityAction,
  clearLockoutsAction,
  signOutAllUsersAction,
  toggleMaintenanceModeAction,
} from "@/lib/admin-actions";
import { listSalesCustomers, listSalesSeries, monthlyNetSales } from "@/lib/queries/reports";
import { getNegativeStockSummary, getRecentNegativeStockSales } from "@/lib/queries/negative-stock";
import { PRICE_LEVELS } from "@/lib/units";
import { Check, Empty, Notice, Panel, Tag } from "@/components/ui";
import { ActionForm } from "@/components/forms";
import { SearchSelect } from "@/components/search-select";
import { appTime, compact, date, int, localDay, qty } from "@/lib/format";
import { getDataRange, periodStart, str, type DataRange, type SearchParams } from "@/lib/queries/common";
import { performanceMetrics, queryCacheStats } from "@/lib/db";
import { listActiveLockouts } from "@/lib/auth/lockouts";
import { getOnlineState } from "@/lib/presence";
import { hoursText } from "@/lib/auth/hours";
import { SettingsRestore } from "@/components/settings-restore";
import { SettingsDownload } from "@/components/settings-download";
import { AUTH_APPS } from "@/lib/auth/auth-apps";
import { BRAND_LIMITS, brandUrl } from "@/lib/branding";
import { BrandUpload } from "@/components/brand-upload";
import { BrandMark } from "@/components/brand-mark";
import { LiveSalePreviewButton } from "@/components/live-sales-notifier";
import { DesktopNotificationPermissionButton, NegativeStockPreviewButton } from "@/components/negative-stock-notifier";
import { InstallAppButton } from "@/components/install-app-button";
import { AdminSurfaceMotion } from "@/components/admin/admin-surface-motion";
import { SettingsTabNav } from "@/components/admin/settings-tab-nav";
import { CostCodeSettingsCard } from "@/components/admin/cost-code-settings";
import { ShopLocationSettingsCard } from "@/components/admin/shop-location-settings";
import { PushChannelsSettingsCard } from "@/components/admin/push-channels-settings";
import { SmsSettingsPanel } from "@/components/admin/sms-settings-panel";
import { readPushLog, toPublicPushSettings } from "@/lib/push-channels";
import { getPublicSmsConnectionInfo, listSmsHistory } from "@/lib/sms-service";
import { DEFAULT_SHOP_LOCATION, getLocationsData } from "@/lib/routes-store";

export const metadata: Metadata = { title: "Settings" };

const TABS = [
  { key: "business", label: "Business details", note: "Name, contact, Google Maps pin", icon: Building2 },
  { key: "branding", label: "Branding", note: "System name, logo, icon, printouts", icon: Palette },
  { key: "defaults", label: "Screens & defaults", note: "Start screen, date range", icon: LayoutDashboard },
  { key: "pricing", label: "Prices & channels", note: "Price names, cost code 0–9, dealers", icon: Tags },
  { key: "targets", label: "Sales targets", note: "Monthly goals", icon: Target },
  { key: "alerts", label: "Alerts & limits", note: "Live sales, limits, stock", icon: BellRing },
  { key: "sms", label: "SMS gateway", note: "Text.lk v3, templates, log", icon: MessageSquareText },
  { key: "notices", label: "Notices", note: "Messages for everyone", icon: Megaphone },
  { key: "ai", label: "AI insights", note: "BusyPos, DeepSeek", icon: Sparkles },
  { key: "performance", label: "Performance", note: "Cache, memory, speed", icon: Gauge },
  { key: "security", label: "Security", note: "Sign-in rules, exports, posture", icon: ShieldCheck },
  { key: "maintenance", label: "Maintenance", note: "Activity log, backup", icon: Wrench },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const label = "flex flex-col gap-1 text-xs font-medium text-ink-3";
const hint = "font-normal text-ink-3";
const today = () => localDay();
const plusDays = (n: number) => localDay(new Date(Date.now() + n * 86_400_000));
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** One row of an add/edit/delete list: summary line, and an Edit area that opens in place. */
function Row({ summary, aside, children }: { summary: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <details className="group border-b border-rule last:border-b-0">
      <summary className="flex min-h-14 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5 transition-colors hover:bg-[#f9fbf8] dark:hover:bg-sunken/50 sm:flex-nowrap">
        <span className="block min-w-0 flex-1 basis-48">{summary}</span>
        <span className="flex shrink-0 items-center gap-2">
          {aside}
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-rule bg-canvas px-2.5 py-1 text-xs font-semibold text-ink-2 transition-colors group-hover:border-brand/40 group-hover:bg-brand-soft/50 group-hover:text-brand-strong">
            <Pencil size={12} className="group-open:hidden" aria-hidden />
            <span className="group-open:hidden">Edit</span>
            <span className="hidden group-open:inline">Close</span>
            <ChevronDown size={13} className="transition-transform duration-150 group-open:rotate-180" aria-hidden />
          </span>
        </span>
      </summary>
      <div className="border-t border-rule/80 bg-[#f5f7f4] px-4 py-4 dark:bg-canvas/75">{children}</div>
    </details>
  );
}

function DeleteButton({ action, id, what }: { action: typeof deleteTargetAction; id: string; what: string }) {
  return (
    <ActionForm
      action={action}
      submit={
        <span className="inline-flex items-center gap-1.5">
          <Trash2 size={14} aria-hidden /> Delete
        </span>
      }
      tone="danger"
      confirm={`Delete ${what}? This can't be undone.`}
    >
      <input type="hidden" name="id" value={id} />
    </ActionForm>
  );
}

/* ---------------- tabs ---------------- */

async function BusinessTab({ s }: { s: Settings }) {
  const contact = [s.business.address, s.business.phone && `Tel ${s.business.phone}`, s.business.email].filter(Boolean).join(", ");
  const locData = await getLocationsData();
  const shopLocation =
    !locData.shop.updatedAt && s.companyName
      ? {
          ...locData.shop,
          name: `${s.companyName} (Our Shop)`,
          address: s.business.address || DEFAULT_SHOP_LOCATION.address,
        }
      : locData.shop;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Panel title="Business details">
          <ActionForm action={saveBusinessAction} submit="Save business details" className="grid gap-4 p-4 md:grid-cols-2">
            <label className={`${label} md:col-span-2`}>
              Company name
              <input name="companyName" defaultValue={s.companyName} required maxLength={60} className="field-input md:w-full" />
              <span className={hint}>Shown in the menu, on the sign-in page and on printouts.</span>
            </label>
            <label className={`${label} md:col-span-2`}>
              Address
              <input name="address" defaultValue={s.business.address} maxLength={160} placeholder="e.g. No. 69, Kurunegala Road, Galgamuwa" className="field-input md:w-full" />
            </label>
            <label className={label}>
              Phone
              <input name="phone" defaultValue={s.business.phone} maxLength={40} inputMode="tel" placeholder="e.g. 037 222 3344" className="field-input md:w-full" />
            </label>
            <label className={label}>
              Email
              <input name="email" type="email" defaultValue={s.business.email} maxLength={120} className="field-input md:w-full" />
            </label>
            <label className={`${label} md:col-span-2`}>
              Note at the foot of the printed price list
              <input name="priceListNote" defaultValue={s.business.priceListNote} maxLength={200} className="field-input md:w-full" />
            </label>
          </ActionForm>
        </Panel>
        <Panel title="Printed price list heading" aside="preview">
          <div className="m-4 break-words rounded-lg border border-dashed border-rule bg-white p-4 dark:bg-surface">
            <div className="font-display text-lg font-semibold text-ink">{s.companyName} price list</div>
            {contact && <div className="mt-0.5 text-xs text-ink-2">{contact}</div>}
            <div className="mt-0.5 text-xs text-ink-2">
              Prices as of {date(today())}. {s.business.priceListNote}
            </div>
            <div className="mt-3 space-y-1.5" aria-hidden>
              {[78, 64, 70].map((w) => (
                <div key={w} className="h-2 rounded bg-sunken" style={{ width: `${w}%` }} />
              ))}
            </div>
          </div>
        </Panel>
      </div>

      <ShopLocationSettingsCard initial={shopLocation} />
    </div>
  );
}

function BrandingTab({ s }: { s: Settings }) {
  const b = s.branding;
  const full = `${s.companyName} ${b.systemName}`.trim();
  const logo = brandUrl("logo", b.logo);
  const favicon = brandUrl("favicon", b.favicon);
  return (
    <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-5">
        <Panel title="Name and footers">
          <ActionForm action={saveBrandingAction} submit="Save branding" className="grid gap-4 p-4 md:grid-cols-2">
            <label className={label}>
              System name
              <input name="systemName" defaultValue={b.systemName} required maxLength={40} placeholder="Back Office" className="field-input md:w-full" />
              <span className={hint}>
                Follows the company name ({s.companyName}) in the browser tab, the menu, the sign-in page and authenticator apps. Change the company name under{" "}
                <Link href="/admin/settings?tab=business" className="text-brand-strong hover:underline">
                  Business details
                </Link>
                .
              </span>
            </label>
            <label className={label}>
              Sign-in page headline
              <input name="tagline" defaultValue={b.tagline} maxLength={120} placeholder="Every bill, bag and balance from the shop, in one place." className="field-input md:w-full" />
              <span className={hint}>Large line on the sign-in page. Empty uses the built-in one.</span>
            </label>
            <label className={`${label} md:col-span-2`}>
              Footer under every screen
              <input name="footer" defaultValue={b.footer} maxLength={200} placeholder="e.g. MKC Traders, Kurunegala. For staff use only." className="field-input md:w-full" />
              <span className={hint}>Optional note shown above the default system footer.</span>
            </label>
            <label className={label}>
              Footer on the sign-in page
              <input name="loginFooter" defaultValue={b.loginFooter} maxLength={200} placeholder="e.g. Help: call 037 222 3344" className="field-input md:w-full" />
            </label>
            <label className={label}>
              Footer on printouts
              <input name="printFooter" defaultValue={b.printFooter} maxLength={200} placeholder="e.g. Printed from MKC Back Office" className="field-input md:w-full" />
              <span className={hint}>Price list, customer cards, bills and every other printed page.</span>
            </label>
          </ActionForm>
        </Panel>
        <Panel title="Logo and browser tab icon">
          <div className="grid gap-6 p-4 2xl:grid-cols-2">
            <BrandUpload
              kind="logo"
              current={logo}
              title="Logo"
              limits={BRAND_LIMITS.logo.label}
              accept="image/png,image/jpeg,image/webp"
              maxBytes={BRAND_LIMITS.logo.maxBytes}
              tile="h-16 w-16 rounded-xl p-1.5"
              builtIn={<BrandMark logo={null} size={52} />}
            />
            <BrandUpload
              kind="favicon"
              current={favicon}
              title="Browser tab icon (favicon)"
              limits={`${BRAND_LIMITS.favicon.label}, square, 32 to 512 px`}
              accept="image/png,image/x-icon,.ico"
              maxBytes={BRAND_LIMITS.favicon.maxBytes}
              tile="h-16 w-16 rounded-xl p-3"
              builtIn={
                // eslint-disable-next-line @next/next/no-img-element
                <img src="/favicon.ico" alt="" width={32} height={32} />
              }
            />
          </div>
          <p className="border-t border-rule px-4 py-2.5 text-xs text-ink-3">
            A square logo with a plain background works best; it sits on a white tile in the dark menu. Images are kept in the app&rsquo;s data folder, never in BUSY.
          </p>
        </Panel>
        <Panel title="Printouts">
          <ActionForm action={savePrintingAction} submit="Save printouts" className="flex flex-col gap-3 p-4">
            <Check name="printHeader" value="on" defaultChecked={Boolean(b.printHeader)}>
              Company heading on every printout: logo, {s.companyName}, address and phone
            </Check>
            <Check name="printStamp" value="on" defaultChecked={Boolean(b.printStamp)}>
              &ldquo;Printed by &hellip; on &hellip;&rdquo; at the foot of every printout
            </Check>
            <p className={`${hint} text-xs`}>
              Applies to customer cards, bills, the price list and every other printed screen. The address and phone come from{" "}
              <Link href="/admin/settings?tab=business" className="text-brand-strong hover:underline">
                Business details
              </Link>
              .
            </p>
          </ActionForm>
        </Panel>
      </div>
      <Panel title="Preview" aside="saved settings">
        <div className="flex flex-col gap-4 p-4">
          <div>
            <div className="mb-1.5 text-xs font-medium text-ink-3">Browser tab</div>
            <div className="flex items-center gap-2 rounded-t-lg border border-b-0 border-rule bg-sunken px-3 py-2 text-xs text-ink-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={favicon ?? "/favicon.ico"} alt="" width={16} height={16} className="h-4 w-4 object-contain" />
              <span className="truncate">Dashboard | {full}</span>
            </div>
            <div className="h-2 rounded-b-lg border border-t-0 border-rule bg-surface" />
          </div>
          <div>
            <div className="mb-1.5 text-xs font-medium text-ink-3">Menu</div>
            <div className="flex items-center gap-3 rounded-xl bg-slate px-3 py-3 text-white">
              <BrandMark logo={logo} size={40} />
              <span className="min-w-0">
                <span className="block truncate font-display text-[1.05rem] font-bold leading-tight tracking-tight">{s.companyName}</span>
                <span className="block truncate text-xs text-white/65">{b.systemName}, read-only</span>
              </span>
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-medium text-ink-3">Sign-in page</div>
            <div className="rounded-xl bg-slate px-4 py-4 text-white">
              <p className="font-display text-base font-semibold leading-snug">{b.tagline || "Every bill, bag and balance from the shop, in one place."}</p>
            </div>
            {b.loginFooter && <p className="mt-1.5 text-center text-xs text-ink-3">{b.loginFooter}</p>}
          </div>
          <dl className="grid gap-2 text-xs">
            <div>
              <dt className="font-medium text-ink-3">Screen footer</dt>
              <dd className="text-ink-2">{b.footer || "None"}</dd>
            </div>
            <div>
              <dt className="font-medium text-ink-3">Print footer</dt>
              <dd className="text-ink-2">{b.printFooter || "None"}</dd>
            </div>
          </dl>
        </div>
      </Panel>
    </div>
  );
}

async function PricingTab({ s }: { s: Settings }) {
  let series: Awaited<ReturnType<typeof listSalesSeries>> = [];
  let dbError = false;
  try {
    series = await listSalesSeries();
  } catch {
    dbError = true;
  }
  const auto = series.filter((x) => /WHOLE/i.test(x.name)).map((x) => x.name.replace(/^\d{2}/, ""));
  const chosen = new Set(s.dealerSeries ?? []);
  const levels: [keyof typeof PRICE_LEVELS, string][] = [
    ["list", "BUSY item field D2"],
    ["counter", "BUSY item field D3"],
    ["loose", "BUSY item field D21, per kg or litre"],
    ["purchase", "BUSY item field D4"],
  ];
  return (
    <div className="flex flex-col gap-5">
      <CostCodeSettingsCard initial={s.costCode} />

      <ActionForm action={savePricingAction} submit="Save prices & channels" className="flex flex-col gap-5">
        <Panel title="Price level names" aside="leave empty for the built-in name">
          <div className="grid gap-4 p-4 md:grid-cols-2">
            {levels.map(([k, field]) => (
              <label key={k} className={label}>
                {PRICE_LEVELS[k].label}
                <input name={k} defaultValue={s.priceLabels[k]} maxLength={40} placeholder={PRICE_LEVELS[k].label} className="field-input md:w-full" />
                <span className={hint}>
                  {PRICE_LEVELS[k].help}. {field}.
                </span>
              </label>
            ))}
          </div>
          <p className="border-t border-rule px-4 py-2.5 text-xs text-ink-3">These names appear on Items &amp; stock, item pages, the price list and CSV exports.</p>
        </Panel>

        <Panel title="Dealer sales" aside="splits the dashboard into counter and dealer sales">
          <fieldset className="flex flex-col gap-3 p-4">
            <legend className="sr-only">Which bills count as dealer sales</legend>
            <label className="flex items-start gap-2.5 text-sm text-ink-2">
              <input type="radio" name="dealerMode" value="auto" defaultChecked={!s.dealerSeries} className="mt-0.5 h-5 w-5 accent-brand md:h-4 md:w-4" />
              <span>
                <span className="font-medium text-ink">Automatic</span>: any series with &ldquo;WHOLE&rdquo; in its name
                {auto.length ? ` (now ${auto.join(", ")})` : ""}
              </span>
            </label>
            <label className="flex items-start gap-2.5 text-sm text-ink-2">
              <input type="radio" name="dealerMode" value="chosen" defaultChecked={Boolean(s.dealerSeries)} className="mt-0.5 h-5 w-5 accent-brand md:h-4 md:w-4" />
              <span>
                <span className="font-medium text-ink">Only the series ticked below</span>
              </span>
            </label>
            {dbError ? (
              <Notice>The BUSY database can&rsquo;t be reached, so the series list isn&rsquo;t available right now.</Notice>
            ) : (
              <ul className="ml-1 grid gap-1 rounded-lg border border-rule bg-canvas p-2 sm:grid-cols-2">
                {series.map((x) => (
                  <li key={x.code}>
                    <label className="flex min-h-11 items-center gap-2.5 rounded-md px-2 text-sm text-ink-2 hover:bg-surface md:min-h-9">
                      <input type="checkbox" name="dealerSeries" value={x.code} defaultChecked={s.dealerSeries ? chosen.has(x.code) : /WHOLE/i.test(x.name)} className="h-5 w-5 accent-brand md:h-4 md:w-4" />
                      <span className="min-w-0 flex-1 truncate font-medium text-ink">{x.name.replace(/^\d{2}/, "")}</span>
                      <span className="tnum shrink-0 text-xs text-ink-3">{x.bills ? `${int(x.bills)} bills` : "unused"}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </fieldset>
        </Panel>
      </ActionForm>
    </div>
  );
}

function TargetFields({ t }: { t?: SalesTarget }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[10rem_12rem_minmax(0,1fr)]">
      {t && <input type="hidden" name="id" value={t.id} />}
      <label className={label}>
        Month
        <input type="month" name="month" required defaultValue={t?.month ?? today().slice(0, 7)} className="field-input md:w-full" />
      </label>
      <label className={label}>
        Net sales target (LKR)
        <input name="amount" required inputMode="decimal" defaultValue={t ? String(t.amount) : ""} placeholder="e.g. 150000000" className="field-input md:w-full" />
      </label>
      <label className={`${label} sm:col-span-2 lg:col-span-1`}>
        Note (optional)
        <input name="note" maxLength={120} defaultValue={t?.note ?? ""} placeholder="e.g. Yala season" className="field-input md:w-full" />
      </label>
    </div>
  );
}

async function TargetsTab({ s }: { s: Settings }) {
  let actual: Record<string, number> = {};
  try {
    actual = await monthlyNetSales();
  } catch {
    actual = {};
  }
  const now = today().slice(0, 7);
  return (
    <div className="flex flex-col gap-5">
      <Panel title="Add a monthly target">
        <ActionForm action={saveTargetAction} submit="Add target" resetOnSuccess className="p-4">
          <TargetFields />
          <p className="mt-2 text-xs text-ink-3">The dashboard shows progress and the month&rsquo;s pace when you view a month from its 1st day.</p>
        </ActionForm>
      </Panel>
      <Panel title="Targets" aside={s.targets.length ? `${s.targets.length} month${s.targets.length === 1 ? "" : "s"}` : undefined}>
        {s.targets.length ? (
          s.targets.map((t) => {
            const got = actual[t.month] ?? 0;
            const p = t.amount ? (got / t.amount) * 100 : 0;
            const state = t.month > now ? "upcoming" : t.month === now ? "in progress" : p >= 100 ? "reached" : "missed";
            return (
              <Row
                key={t.id}
                summary={
                  <>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-ink">{monthName(t.month)}</span>
                      <Tag tone={state === "reached" ? "green" : state === "missed" ? "red" : state === "in progress" ? "amber" : "grey"}>{state}</Tag>
                      {t.note && <span className="text-xs text-ink-3">{t.note}</span>}
                    </span>
                    <span className="mt-1.5 flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                      <span className="block h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-brand-soft sm:flex-1">
                        <span className="block h-1.5 rounded-full bg-brand" style={{ width: `${Math.min(100, p)}%` }} />
                      </span>
                      <span className="tnum text-xs text-ink-2">
                        {compact(got)} of {compact(t.amount)} ({p.toFixed(0)}%)
                      </span>
                    </span>
                  </>
                }
              >
                <ActionForm action={saveTargetAction} submit="Save target">
                  <TargetFields t={t} />
                </ActionForm>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3 text-xs text-ink-3 [&_form>div]:mt-0">
                  <span>
                    Last changed {appTime(t.updatedAt)} by {t.by}
                  </span>
                  <DeleteButton action={deleteTargetAction} id={t.id} what={`the ${monthName(t.month)} target`} />
                </div>
              </Row>
            );
          })
        ) : (
          <Empty>No targets yet. Add one above to track the month on the dashboard.</Empty>
        )}
      </Panel>
    </div>
  );
}

function RuleFields({ r, customers }: { r?: DiscountRule; customers: { code: number; name: string; town: string | null }[] }) {
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1fr)]">
      {r && <input type="hidden" name="id" value={r.id} />}
      <SearchSelect
        name="party"
        label="Customer"
        emptyLabel="All customers"
        searchPlaceholder="Type a customer or town"
        defaultValue={r?.partyCode ? String(r.partyCode) : ""}
        options={customers.map((c) => ({ value: String(c.code), label: c.name, hint: c.town?.replace(/[\s,]+$/, "") }))}
      />
      <label className={label}>
        Highest discount %
        <input name="maxPct" required inputMode="decimal" defaultValue={r ? String(r.maxPct) : ""} placeholder="e.g. 25" className="field-input md:w-full" />
      </label>
      <label className={`${label} md:col-span-2 xl:col-span-1`}>
        Note (optional)
        <input name="note" maxLength={120} defaultValue={r?.note ?? ""} placeholder="e.g. Agreed in March" className="field-input md:w-full" />
      </label>
    </div>
  );
}

const LIVE_SALES_INTERVAL_OPTIONS = [
  [5, "Every 5 seconds (fastest)"],
  [10, "Every 10 seconds (recommended)"],
  [15, "Every 15 seconds"],
  [30, "Every 30 seconds"],
  [60, "Every 60 seconds"],
] as const;

const NEG_STOCK_INTERVAL_OPTIONS = [
  [10, "Every 10 seconds (fastest)"],
  [15, "Every 15 seconds (recommended)"],
  [30, "Every 30 seconds"],
  [60, "Every 60 seconds"],
] as const;

const HAZARD_WINDOW_OPTIONS = [
  [1, "Latest trading day (24h)"],
  [7, "Last 7 days (recommended)"],
  [30, "Last 30 days"],
  [0, "Entire financial year"],
] as const;

const HAZARD_ALARM_LABELS = {
  siren: "Siren",
  pulse: "Klaxon",
  off: "Silent",
} as const;

async function AlertsTab({ s }: { s: Settings }) {
  const ls = s.liveSales;
  const neg = s.negativeStockAlerts;
  const th = s.thresholds;

  const [customers, negSummary, recentNegSales] = await Promise.all([
    listSalesCustomers(false).catch(() => []),
    getNegativeStockSummary(neg.minDeficit).catch(() => null),
    getRecentNegativeStockSales(neg.minDeficit).catch(() => []),
  ]);

  return (
    <div className="flex flex-col gap-5">
      {/* Live Alert Rules Summary Strip */}
      <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <a
          href="#negative-stock-alerts"
          className="rounded-2xl border border-rule bg-surface p-3.5 shadow-2xs transition-colors hover:border-danger/45"
        >
          <dt className="text-[0.7rem] font-medium text-ink-3">Stock hazard alarm</dt>
          <dd className="mt-1 flex items-center gap-2 font-display text-base font-bold text-ink">
            <span>{neg.enabled ? HAZARD_ALARM_LABELS[neg.alarmMode] : "Off"}</span>
            <Tag tone={neg.enabled ? "red" : "grey"}>
              {neg.minDeficit > 0 ? `< -${qty(neg.minDeficit)}` : "< 0"}
            </Tag>
          </dd>
          <div className="tnum mt-0.5 truncate text-[0.7rem] text-ink-3">
            {negSummary
              ? `${int(negSummary.itemCount)} negative now · Dashboard ${neg.showDashboardHazard ? "on" : "off"}`
              : `${neg.audience === "admins" ? "Admins only" : "Sales & stock staff"} · ${neg.intervalSeconds}s`}
          </div>
        </a>
        <div className="rounded-2xl border border-rule bg-surface p-3.5 shadow-2xs">
          <dt className="text-[0.7rem] font-medium text-ink-3">Live sales popups</dt>
          <dd className="mt-1 flex items-center gap-2 font-display text-base font-bold text-ink">
            <span>{ls.enabled ? "Active" : "Off"}</span>
            <Tag tone={ls.enabled ? "green" : "grey"}>{ls.channelFilter}</Tag>
          </dd>
          <div className="tnum mt-0.5 truncate text-[0.7rem] text-ink-3">
            {ls.minAmount > 0 ? `Bills ≥ Rs ${int(ls.minAmount)}` : "Every invoice"}
            {ls.quietHoursEnabled ? ` · quiet ${ls.quietFrom}–${ls.quietTo}` : ""}
          </div>
        </div>
        <div className="rounded-2xl border border-rule bg-surface p-3.5 shadow-2xs">
          <dt className="text-[0.7rem] font-medium text-ink-3">Discount ceilings</dt>
          <dd className="tnum mt-1 font-display text-base font-bold text-ink">
            {int(s.discountRules.length)} rule{s.discountRules.length === 1 ? "" : "s"}
          </dd>
          <div className="mt-0.5 truncate text-[0.7rem] text-ink-3">Flagged in Discounts &amp; Quick Lookup</div>
        </div>
        <div className="rounded-2xl border border-rule bg-surface p-3.5 shadow-2xs">
          <dt className="text-[0.7rem] font-medium text-ink-3">Margin, stock &amp; credit</dt>
          <dd className="tnum mt-1 font-display text-base font-bold text-ink">
            &lt; {th.minMarginPct}% · {int(th.restockDays)}d · {int(th.overdueAlertDays)}d
          </dd>
          <div className="tnum mt-0.5 truncate text-[0.7rem] text-ink-3">
            {th.creditExposureLimit > 0 ? `Balance watch ≥ Rs ${compact(th.creditExposureLimit)}` : `Price drift ≥ ${th.priceChangeAlertPct}% · Slow > ${int(th.slowDays)}d`}
          </div>
        </div>
      </dl>

      <Panel
        title="Live sales notifications"
        aside={
          <Tag tone={ls.enabled ? "green" : "grey"}>
            {ls.enabled ? `On · ${ls.intervalSeconds}s` : "Off"}
          </Tag>
        }
      >
        <div className="flex flex-col gap-4 p-4">
          <ActionForm action={saveLiveSalesAction} submit="Save live sales alerts" className="flex flex-col gap-4">
            <label className="dev-switch-card">
              <input type="checkbox" name="enabled" value="on" defaultChecked={ls.enabled} className="sr-only" />
              <span className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-strong">
                  <BellRing size={16} aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ink">Show a live popup when a new sale is added</span>
                  <span className="mt-0.5 block text-xs text-ink-3">
                    Shows a corner popup with Invoice #, Total, Tendered, and Balance / Balance due (closes after 8s; Balance due stays until closed).
                  </span>
                </span>
              </span>
              <span className="dev-switch-track" aria-hidden>
                <span className="dev-switch-thumb" />
              </span>
            </label>

            <label className="dev-switch-card">
              <input
                type="checkbox"
                name="windowsNotifications"
                value="on"
                defaultChecked={ls.windowsNotifications}
                className="sr-only"
              />
              <span className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-sunken text-ink-2">
                  <Monitor size={16} aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ink">
                    Windows notification when minimized or in the background
                  </span>
                  <span className="mt-0.5 block text-xs text-ink-3">
                    Sends a native Windows toast (&ldquo;New sale #1042 — Tendered 2,000.00 · Balance 150.00&rdquo;) when the app is unfocused; clicking it restores the app and opens that sale.
                  </span>
                </span>
              </span>
              <span className="dev-switch-track" aria-hidden>
                <span className="dev-switch-thumb" />
              </span>
            </label>

            <label className="dev-switch-card">
              <input type="checkbox" name="sound" value="on" defaultChecked={ls.sound} className="sr-only" />
              <span className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-sunken text-ink-2">
                  <Volume2 size={16} aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ink">Play a soft chime on new sales</span>
                  <span className="mt-0.5 block text-xs text-ink-3">
                    Off by default. Plays a gentle POS bell tone when a new invoice arrives.
                  </span>
                </span>
              </span>
              <span className="dev-switch-track" aria-hidden>
                <span className="dev-switch-thumb" />
              </span>
            </label>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className={label}>
                Check for new sales
                <select name="intervalSeconds" defaultValue={ls.intervalSeconds} className="field-input md:w-full">
                  {LIVE_SALES_INTERVAL_OPTIONS.map(([v, text]) => (
                    <option key={v} value={v}>
                      {text}
                    </option>
                  ))}
                </select>
                <span className={hint}>Continues watching in the background so Windows notifications arrive while minimized.</span>
              </label>

              <label className={label}>
                Shown to
                <select name="audience" defaultValue={ls.audience} className="field-input md:w-full">
                  <option value="everyone">Everyone allowed to open Sales</option>
                  <option value="admins">Administrators only</option>
                </select>
                <span className={hint}>Hidden-figures mode (Ctrl + Shift + H) automatically hides amounts in popups too.</span>
              </label>
            </div>

            {/* Smart Filtering & High-Value VIP Alert */}
            <div className="grid gap-4 border-t border-rule pt-4 md:grid-cols-3">
              <label className={label}>
                Sales channel filter
                <select name="channelFilter" defaultValue={ls.channelFilter} className="field-input md:w-full">
                  <option value="all">All sales (Dealers + Counter)</option>
                  <option value="dealer">Wholesale dealers only</option>
                  <option value="counter">Retail counter only</option>
                </select>
                <span className={hint}>Focus popups on wholesale bills or watch every counter.</span>
              </label>

              <label className={label}>
                Minimum bill amount (LKR)
                <input
                  name="minAmount"
                  type="number"
                  min={0}
                  step={500}
                  defaultValue={ls.minAmount}
                  placeholder="0"
                  className="field-input md:w-full"
                />
                <span className={hint}>0 = show every bill. Set e.g. 25,000 to skip small cash slips.</span>
              </label>

              <label className={label}>
                High-value VIP highlight (LKR)
                <input
                  name="highValueThreshold"
                  type="number"
                  min={0}
                  step={5000}
                  defaultValue={ls.highValueThreshold}
                  placeholder="100000"
                  className="field-input md:w-full"
                />
                <span className={hint}>Bills ≥ this amount show a gold HIGH VALUE badge (0 = off).</span>
              </label>
            </div>

            {/* Quiet Hours for Chime */}
            <div className="rounded-xl border border-rule bg-canvas/70 p-3.5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <Check name="quietHoursEnabled" value="on" defaultChecked={ls.quietHoursEnabled}>
                    <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                      <Moon size={13} className="text-ink-3" aria-hidden /> Mute chimes during quiet hours
                    </span>
                  </Check>
                  <p className="ml-7 mt-0.5 text-xs text-ink-3">
                    Silences notification audio outside shop hours (Asia/Colombo) while visual popups still appear silently.
                  </p>
                </div>
                <div className="ml-7 flex shrink-0 items-center gap-2 sm:ml-0">
                  <input type="time" name="quietFrom" aria-label="Quiet hours start" defaultValue={ls.quietFrom} className="field-input w-28" />
                  <span className="text-xs text-ink-3">to</span>
                  <input type="time" name="quietTo" aria-label="Quiet hours end" defaultValue={ls.quietTo} className="field-input w-28" />
                </div>
              </div>
            </div>
          </ActionForm>

          <div className="flex flex-col gap-3 border-t border-rule pt-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-ink-3">
                Grant browser permission once on this device to receive Windows notifications when minimized (requires HTTPS or localhost, and at least one open tab/PWA window).
              </p>
              <DesktopNotificationPermissionButton />
            </div>
            <div className="flex flex-col gap-2 rounded-xl border border-rule bg-canvas/60 p-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs font-medium text-ink-2">
                Test scenarios (Overpayment, Exact, Balance due, 5 quick sales, and 3s delayed Windows toast):
              </p>
              <LiveSalePreviewButton />
            </div>
          </div>
        </div>
      </Panel>

      <div id="negative-stock-alerts" className="scroll-mt-24">
        <Panel
          title="Negative stock hazard warning alarm"
          aside={
            <div className="flex flex-wrap items-center gap-2">
              {negSummary && negSummary.itemCount > 0 && (
                <Link
                  href="/dashboard#stock-hazard"
                  className="inline-flex items-center gap-1 rounded-full border border-danger/35 bg-danger-soft/80 px-2.5 py-0.5 text-[0.72rem] font-semibold text-danger transition-colors hover:bg-danger-soft"
                >
                  <span className="tnum">{int(negSummary.itemCount)} negative · Dashboard zone</span>
                  <ArrowUpRight size={12} aria-hidden />
                </Link>
              )}
              <Tag tone={neg.enabled ? "red" : "grey"}>
                {neg.enabled ? `${HAZARD_ALARM_LABELS[neg.alarmMode]} · ${neg.intervalSeconds}s` : "Off"}
              </Tag>
            </div>
          }
        >
          <div className="hazard-stripe-bar h-1.5 w-full" aria-hidden />
          <div className="flex flex-col gap-4 p-4">
            <ActionForm action={saveNegativeStockAlertsAction} submit="Save hazard alarm settings" className="flex flex-col gap-4">
              <label className="dev-switch-card">
                <input type="checkbox" name="enabled" value="on" defaultChecked={neg.enabled} className="sr-only" />
                <span className="flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-danger text-[#fef08a]">
                    <Siren size={16} aria-hidden />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink">Arm live hazard warning alarm for negative-stock sales</span>
                    <span className="mt-0.5 block text-xs text-ink-3">
                      Watches newly posted BUSY sales invoices (Tran1 / Tran2) and fires an industrial caution hazard banner, alarm siren, and live incident card whenever a product is billed under negative stock.
                    </span>
                  </span>
                </span>
                <span className="dev-switch-track" aria-hidden>
                  <span className="dev-switch-thumb" />
                </span>
              </label>

              <div className="grid gap-3 md:grid-cols-3">
                <label className="dev-switch-card">
                  <input type="checkbox" name="showDashboardHazard" value="on" defaultChecked={neg.showDashboardHazard} className="sr-only" />
                  <span className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-danger-soft text-danger">
                      <ShieldAlert size={14} aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-ink">Dashboard Hazard Zone</span>
                      <span className="mt-0.5 block text-[0.7rem] text-ink-3">Special hazard section on Dashboard</span>
                    </span>
                  </span>
                  <span className="dev-switch-track" aria-hidden>
                    <span className="dev-switch-thumb" />
                  </span>
                </label>

                <label className="dev-switch-card">
                  <input type="checkbox" name="browserNotification" value="on" defaultChecked={neg.browserNotification} className="sr-only" />
                  <span className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-sunken text-ink-2">
                      <Monitor size={14} aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-ink">OS desktop toast</span>
                      <span className="mt-0.5 block text-[0.7rem] text-ink-3">Alerts even behind BUSY</span>
                    </span>
                  </span>
                  <span className="dev-switch-track" aria-hidden>
                    <span className="dev-switch-thumb" />
                  </span>
                </label>

                <label className="dev-switch-card">
                  <input type="checkbox" name="sticky" value="on" defaultChecked={neg.sticky} className="sr-only" />
                  <span className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-sunken text-ink-2">
                      <Pin size={14} aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-ink">Pin until acknowledged</span>
                      <span className="mt-0.5 block text-[0.7rem] text-ink-3">Off = auto-hide in 15s</span>
                    </span>
                  </span>
                  <span className="dev-switch-track" aria-hidden>
                    <span className="dev-switch-thumb" />
                  </span>
                </label>
              </div>

              <div className="grid gap-4 border-t border-rule pt-4 sm:grid-cols-2 lg:grid-cols-3">
                <label className={label}>
                  Hazard alarm sound mode
                  <select name="alarmMode" defaultValue={neg.alarmMode} className="field-input md:w-full">
                    <option value="siren">Continuous hazard siren (repeats until silenced)</option>
                    <option value="pulse">Urgent klaxon burst (3-pulse warning once)</option>
                    <option value="off">Visual hazard banner only (silent)</option>
                  </select>
                  <span className={hint}>Continuous siren includes a one-click Silence button on screen.</span>
                </label>

                <label className={label}>
                  Dashboard Hazard Zone window
                  <select name="hazardWindowDays" defaultValue={neg.hazardWindowDays} className="field-input md:w-full">
                    {HAZARD_WINDOW_OPTIONS.map(([v, text]) => (
                      <option key={v} value={v}>
                        {text}
                      </option>
                    ))}
                  </select>
                  <span className={hint}>How far back negative-stock sales appear in the Dashboard Hazard Zone.</span>
                </label>

                <label className={label}>
                  Check frequency
                  <select name="intervalSeconds" defaultValue={neg.intervalSeconds} className="field-input md:w-full">
                    {NEG_STOCK_INTERVAL_OPTIONS.map(([v, text]) => (
                      <option key={v} value={v}>
                        {text}
                      </option>
                    ))}
                  </select>
                  <span className={hint}>Only runs a full stock check when a new bill arrives.</span>
                </label>

                <label className={label}>
                  Notify who
                  <select name="audience" defaultValue={neg.audience} className="field-input md:w-full">
                    <option value="admins">Administrators only (recommended)</option>
                    <option value="everyone">Everyone with Sales or Stock access</option>
                  </select>
                  <span className={hint}>Works independently even when Live sales popups are turned off.</span>
                </label>

                <label className={label}>
                  Minimum negative deficit (units)
                  <input
                    name="minDeficit"
                    type="number"
                    min={0}
                    max={100000}
                    step="any"
                    defaultValue={neg.minDeficit}
                    placeholder="0"
                    className="field-input md:w-full"
                  />
                  <span className={hint}>0 = alert on any stock &lt; 0. Set e.g. 5 to alert only below &minus;5 units.</span>
                </label>
              </div>

              <div className="grid gap-3 rounded-xl border border-rule bg-canvas/70 p-3.5 sm:grid-cols-2">
                <Check name="logToActivity" value="on" defaultChecked={neg.logToActivity}>
                  <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                    <ScrollText size={13} className="text-ink-3" aria-hidden /> Record hazard alarms in Activity log
                  </span>
                </Check>
                <Check name="respectQuietHours" value="on" defaultChecked={neg.respectQuietHours}>
                  <span className="inline-flex items-center gap-1.5 font-medium text-ink">
                    <Moon size={13} className="text-ink-3" aria-hidden /> Silence siren during quiet hours
                  </span>
                </Check>
              </div>
            </ActionForm>

            <div className="flex flex-col gap-3 border-t border-rule pt-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <DesktopNotificationPermissionButton />
              <NegativeStockPreviewButton />
            </div>

            {/* Live Audit View: Recent sales lines whose items currently sit in negative stock */}
            <div className="rounded-xl border border-rule bg-canvas/60">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule px-3.5 py-2.5">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-ink">
                    Recent sales on currently negative-stock items
                  </div>
                  <div className="text-[0.7rem] text-ink-3">
                    Latest invoices in BUSY whose billed product currently sits below {neg.minDeficit > 0 ? `-${qty(neg.minDeficit)}` : "0"} units.
                  </div>
                </div>
                <Link
                  href="/items?stock=negative"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-strong hover:underline"
                >
                  All negative items
                  <ArrowUpRight size={13} aria-hidden />
                </Link>
              </div>

              {recentNegSales.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="ledger text-xs">
                    <thead>
                      <tr>
                        <th className="text-left">Product</th>
                        <th className="text-left">Invoice</th>
                        <th className="hidden text-left sm:table-cell">Customer</th>
                        <th className="num">Sold</th>
                        <th className="num">Current Stock</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recentNegSales.slice(0, 8).map((r) => (
                        <tr key={`${r.vchCode}-${r.srNo}-${r.itemCode}`}>
                          <td className="max-w-[14rem]">
                            <Link href={`/items/${r.itemCode}`} className="block truncate font-medium text-ink hover:text-brand-strong hover:underline">
                              {r.itemName}
                            </Link>
                            <div className="tnum text-[0.68rem] text-ink-3">
                              {date(r.date)}
                              {r.alias ? ` · #${r.alias}` : ""}
                            </div>
                          </td>
                          <td>
                            <Link href={`/sales/${r.vchCode}`} className="tnum font-mono font-semibold text-brand-strong hover:underline">
                              {r.vchNo || `#${r.vchCode}`}
                            </Link>
                            <div className="text-[0.68rem] text-ink-3">
                              {(r.series ?? "Counter").replace(/^\d{2}/, "")}
                            </div>
                          </td>
                          <td className="hidden max-w-[11rem] truncate text-ink-2 sm:table-cell">
                            {r.party || "Walk-in"}
                          </td>
                          <td className="num text-ink-2">
                            {qty(r.soldQty)} {r.unit ?? ""}
                          </td>
                          <td className="num">
                            <Tag tone="red">
                              {qty(r.currentStock)} {r.unit ?? ""}
                            </Tag>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="px-3.5 py-4 text-xs text-ink-3">
                  {negSummary === null
                    ? "BUSY database is currently unreachable — recent negative-stock sales will appear here once connected."
                    : "No sales found on negative-stock products matching your threshold. Stock ledger looks clean!"}
                </div>
              )}
            </div>
          </div>
        </Panel>
      </div>

      <Panel title="Discount limits" aside="checked on the discounts report and customer cards">
        <ActionForm action={saveDiscountRuleAction} submit="Add limit" resetOnSuccess className="border-b border-rule p-4">
          <RuleFields customers={customers} />
          <p className="mt-2 text-xs text-ink-3">A limit for one customer overrides the limit for all customers. Lines above the limit are marked red, and the report can show only those.</p>
        </ActionForm>
        {s.discountRules.length ? (
          s.discountRules.map((r) => (
            <Row
              key={r.id}
              summary={
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-ink">{r.partyName ?? "All customers"}</span>
                  {r.partyCode === null && <Tag tone="teal">default</Tag>}
                  {r.note && <span className="text-xs text-ink-3">{r.note}</span>}
                </span>
              }
              aside={<Tag tone="amber" size="lg">up to {r.maxPct}%</Tag>}
            >
              <ActionForm action={saveDiscountRuleAction} submit="Save limit">
                <RuleFields r={r} customers={customers} />
              </ActionForm>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3 text-xs text-ink-3 [&_form>div]:mt-0">
                <span>
                  Last changed {appTime(r.updatedAt)} by {r.by}
                </span>
                <DeleteButton action={deleteDiscountRuleAction} id={r.id} what={`the limit for ${r.partyName ?? "all customers"}`} />
              </div>
            </Row>
          ))
        ) : (
          <Empty>No limits yet. Discounts are shown without a limit.</Empty>
        )}
      </Panel>

      <Panel title="Business risk & stock guardrails" aside="Dashboard · Analysis · Price Monitor">
        <ActionForm action={saveThresholdsAction} submit="Save guardrails" className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className={label}>
            Restock warning (days left)
            <input name="restockDays" type="number" min={1} max={90} required defaultValue={th.restockDays} className="field-input md:w-full" />
            <span className={hint}>Flags active items under this cover. Built-in: 10 days.</span>
          </label>
          <label className={label}>
            Slow / dead stock (idle days)
            <input name="slowDays" type="number" min={7} max={730} required defaultValue={th.slowDays} className="field-input md:w-full" />
            <span className={hint}>In stock with zero sales past this many days. Built-in: 90.</span>
          </label>
          <label className={label}>
            Minimum healthy margin (%)
            <input name="minMarginPct" type="number" min={0} max={60} step={0.5} required defaultValue={th.minMarginPct} className="field-input md:w-full" />
            <span className={hint}>Class A best sellers below this margin trigger Analysis &amp; Playbook warnings (default 8%).</span>
          </label>
          <label className={label}>
            Price / cost drift alert (%)
            <input name="priceChangeAlertPct" type="number" min={0.5} max={50} step={0.5} required defaultValue={th.priceChangeAlertPct} className="field-input md:w-full" />
            <span className={hint}>Highlights sudden price or supplier GRN cost jumps ≥ this % in Price Monitor.</span>
          </label>
          <label className={label}>
            Overdue receivables alert (days)
            <input name="overdueAlertDays" type="number" min={15} max={365} required defaultValue={th.overdueAlertDays} className="field-input md:w-full" />
            <span className={hint}>Age threshold for high-priority debt follow-up (default 90 days).</span>
          </label>
          <label className={label}>
            Customer credit watch limit (LKR)
            <input name="creditExposureLimit" type="number" min={0} step={10000} defaultValue={th.creditExposureLimit} placeholder="0" className="field-input md:w-full" />
            <span className={hint}>0 = off. Set e.g. 500,000 to watch single-account exposure.</span>
          </label>
        </ActionForm>
      </Panel>
    </div>
  );
}

async function SmsTab({ s }: { s: Settings }) {
  const connection = getPublicSmsConnectionInfo();
  const historyRes = await listSmsHistory({ limit: 200 }).catch(() => ({
    entries: [],
    counts: { total: 0, sent: 0, delivered: 0, failed: 0, skipped: 0 },
  }));

  return (
    <SmsSettingsPanel
      initialConnection={connection}
      initialSms={s.sms}
      initialHistory={historyRes.entries}
      initialCounts={historyRes.counts}
      shopName={s.companyName}
      shopPhone={s.business.phone}
    />
  );
}

const TONE_LABEL = { info: "Information", warning: "Warning", urgent: "Urgent" } as const;
const TONE_TAG = { info: "teal", warning: "amber", urgent: "red" } as const;

function NoticeFields({ n }: { n?: AppNotice }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
      {n && <input type="hidden" name="id" value={n.id} />}
      <label className={`${label} sm:col-span-2 2xl:col-span-4`}>
        Message
        <textarea name="message" required maxLength={500} rows={2} defaultValue={n?.message ?? ""} placeholder="e.g. Stock count on Sunday 7 December. Bills from Saturday evening will be entered on Monday." className="field-input h-auto py-2 md:w-full" />
      </label>
      <label className={label}>
        Looks like
        <select name="tone" defaultValue={n?.tone ?? "info"} className="field-input md:w-full">
          <option value="info">Information</option>
          <option value="warning">Warning</option>
          <option value="urgent">Urgent</option>
        </select>
      </label>
      <label className={label}>
        Shown to
        <select name="audience" defaultValue={n?.audience ?? "everyone"} className="field-input md:w-full">
          <option value="everyone">Everyone</option>
          <option value="admins">Administrators only</option>
        </select>
      </label>
      <label className={label}>
        First day
        <input type="date" name="from" required defaultValue={n?.from ?? today()} className="field-input md:w-full" />
      </label>
      <label className={label}>
        Last day
        <input type="date" name="to" required defaultValue={n?.to ?? plusDays(7)} className="field-input md:w-full" />
      </label>
      <div className="sm:col-span-2 2xl:col-span-4">
        <Check name="active" value="on" defaultChecked={n ? n.active : true}>
          Show it (untick to pause without deleting)
        </Check>
      </div>
    </div>
  );
}

function NoticesTab({ s }: { s: Settings }) {
  const t = today();
  return (
    <div className="flex flex-col gap-5">
      <Panel title="Post a notice">
        <ActionForm action={saveNoticeAction} submit="Post notice" resetOnSuccess className="p-4">
          <NoticeFields />
          <p className="mt-2 text-xs text-ink-3">Notices appear at the top of every page between the two days. Each person can hide one for themselves; editing it shows it again.</p>
        </ActionForm>
      </Panel>
      <Panel title="Notices" aside={s.notices.length ? `${s.notices.length}` : undefined}>
        {s.notices.length ? (
          s.notices.map((n) => {
            const state = !n.active ? "paused" : n.to < t ? "ended" : n.from > t ? "scheduled" : "showing now";
            return (
              <Row
                key={n.id}
                summary={
                  <>
                    <span className="flex flex-wrap items-center gap-2">
                      <Tag tone={state === "showing now" ? "green" : state === "scheduled" ? "teal" : "grey"}>{state}</Tag>
                      <Tag tone={TONE_TAG[n.tone]}>{TONE_LABEL[n.tone]}</Tag>
                      <span className="text-xs text-ink-3">
                        {date(n.from)} to {date(n.to)}, {n.audience === "admins" ? "administrators" : "everyone"}
                      </span>
                    </span>
                    <span className="mt-1 line-clamp-2 block text-sm text-ink">{n.message}</span>
                  </>
                }
              >
                <ActionForm action={saveNoticeAction} submit="Save notice">
                  <NoticeFields n={n} />
                </ActionForm>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3 text-xs text-ink-3 [&_form>div]:mt-0">
                  <span>
                    Last changed {appTime(n.updatedAt)} by {n.by}
                  </span>
                  <DeleteButton action={deleteNoticeAction} id={n.id} what="this notice" />
                </div>
              </Row>
            );
          })
        ) : (
          <Empty>No notices. Post one to tell everyone about a stock count, holiday or price change.</Empty>
        )}
      </Panel>
    </div>
  );
}

const IDLE_OPTIONS = [
  [0, "Never"],
  [2, "2 minutes"],
  [5, "5 minutes"],
  [10, "10 minutes"],
  [15, "15 minutes"],
  [30, "30 minutes"],
  [60, "1 hour"],
  [120, "2 hours"],
  [240, "4 hours"],
] as const;

/** Security: figures hidden after signing in, and what happens when a signed-in screen is left alone. */
function IdlePanel({ s }: { s: Settings }) {
  return (
    <Panel title="Hiding figures and signing out">
      <ActionForm action={saveIdleAction} submit="Save" className="grid gap-4 p-4 sm:grid-cols-2">
        <label className={`${label} sm:col-span-2`}>
          Hide figures when someone signs in
          <select name="hideOnSignIn" defaultValue={s.security.hideOnSignIn} className="field-input md:w-full md:max-w-80">
            <option value="everyone">Everyone</option>
            <option value="viewers">Viewers only</option>
            <option value="off">No, show figures after signing in</option>
          </select>
          <span className={hint}>
            The screens open as if Ctrl + Shift + H had been pressed: amounts, balances and charts are blurred until the person enters their password again (eye
            button in the header, or Ctrl + Shift + H).
          </span>
        </label>
        <label className={label}>
          Hide figures after
          <select name="idleHideMinutes" defaultValue={s.security.idleHideMinutes} className="field-input md:w-full">
            {IDLE_OPTIONS.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
          <span className={hint}>Like pressing Ctrl + Shift + H: amounts blur and the password shows them again. Good for counter PCs.</span>
        </label>
        <label className={label}>
          Sign out after
          <select name="idleSignOutMinutes" defaultValue={s.security.idleSignOutMinutes} className="field-input md:w-full">
            {IDLE_OPTIONS.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
          <span className={hint}>A one-minute countdown appears first. &ldquo;Without use&rdquo; means no key press, click, scroll or touch in any tab of the app.</span>
        </label>
      </ActionForm>
    </Panel>
  );
}

const WEEK = [
  [1, "Mon"],
  [2, "Tue"],
  [3, "Wed"],
  [4, "Thu"],
  [5, "Fri"],
  [6, "Sat"],
  [0, "Sun"],
] as const;

/** Security: when viewer accounts may use the app (shop time). */
function HoursPanel({ s }: { s: Settings }) {
  const h = s.security.viewerHours;
  return (
    <Panel title="Sign-in hours for viewers" aside={h.enabled ? hoursText(h) : "Any time"}>
      <ActionForm action={saveViewerHoursAction} submit="Save sign-in hours" className="flex flex-col gap-4 p-4">
        <Check name="enabled" value="on" defaultChecked={h.enabled}>
          Only let viewers use the app during these hours
        </Check>
        <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end">
          <div className="grid grid-cols-2 gap-3 sm:flex sm:gap-4">
            <label className={label}>
              From
              <input name="from" type="time" required defaultValue={h.from} className="field-input md:w-32" />
            </label>
            <label className={label}>
              Until
              <input name="to" type="time" required defaultValue={h.to} className="field-input md:w-32" />
            </label>
          </div>
          <fieldset className="w-full sm:w-auto">
            <legend className="mb-1 text-xs font-medium text-ink-3">On</legend>
            <div className="grid grid-cols-7 gap-1 sm:flex sm:flex-wrap sm:gap-1.5">
              {WEEK.map(([d, n]) => (
                <label key={d} className="cursor-pointer">
                  <input type="checkbox" name="days" value={d} defaultChecked={h.days.includes(d)} className="peer sr-only" />
                  <span className="grid h-10 w-full place-items-center rounded-lg border border-rule bg-surface text-xs font-medium text-ink-3 peer-checked:border-brand peer-checked:bg-brand-soft peer-checked:text-brand-strong peer-focus-visible:ring-3 peer-focus-visible:ring-brand-soft sm:w-12 sm:text-sm md:h-9">
                    {n}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <p className={`${hint} text-xs`}>
          Shop time (this computer&rsquo;s clock). Outside these hours viewers are signed out and can&rsquo;t sign in; administrators are never limited. A range such as 20:00 until 06:00 runs overnight.
        </p>
      </ActionForm>
    </Panel>
  );
}

function formatUptime(totalSeconds: number): string {
  const d = Math.floor(totalSeconds / 86400);
  const h = Math.floor((totalSeconds % 86400) / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(1, m)}m`;
}

function evaluateSecurityPosture(s: Settings, activeCount: number, withTwoStepCount: number) {
  const cookieSecure = process.env.COOKIE_SECURE === "true";
  const hasSessionSecret = Boolean(process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32);
  const twoStepRatio = activeCount > 0 ? withTwoStepCount / activeCount : 1;

  const checks = [
    {
      label: "Two-step sign-in policy",
      ok: s.security.requireTwoStep !== "none" || twoStepRatio >= 0.8,
      pts: s.security.requireTwoStep === "everyone" ? 20 : s.security.requireTwoStep === "admins" ? 16 : twoStepRatio >= 0.5 ? 10 : 0,
      max: 20,
      detail:
        s.security.requireTwoStep === "everyone"
          ? "Compulsory for every user"
          : s.security.requireTwoStep === "admins"
            ? "Compulsory for administrators"
            : `${int(withTwoStepCount)} of ${int(activeCount)} active accounts enrolled`,
    },
    {
      label: "Device approval gate",
      ok: s.devices.approval !== "off",
      pts: s.devices.approval === "everyone" ? 15 : s.devices.approval === "viewers" ? 13 : 0,
      max: 15,
      detail: s.devices.approval === "off" ? "New devices sign in without approval" : `Required for ${s.devices.approval}`,
    },
    {
      label: "Idle privacy & auto sign-out",
      ok: s.security.idleHideMinutes > 0 || s.security.idleSignOutMinutes > 0,
      pts: s.security.idleHideMinutes > 0 && s.security.idleSignOutMinutes > 0 ? 15 : s.security.idleHideMinutes > 0 || s.security.idleSignOutMinutes > 0 ? 10 : 0,
      max: 15,
      detail:
        s.security.idleHideMinutes > 0 || s.security.idleSignOutMinutes > 0
          ? `Blur ${s.security.idleHideMinutes ? `${s.security.idleHideMinutes}m` : "off"} · Sign-out ${s.security.idleSignOutMinutes ? `${s.security.idleSignOutMinutes}m` : "off"}`
          : "Counter PCs stay unlocked when unattended",
    },
    {
      label: "Data-leak protection (CSV, print & watermark)",
      ok: s.security.csvExports !== "everyone" || s.security.screenWatermark !== "off" || s.security.printPolicy !== "everyone",
      pts:
        (s.security.csvExports !== "everyone" ? 8 : 0) +
        (s.security.screenWatermark !== "off" ? 4 : 0) +
        (s.security.printPolicy !== "everyone" ? 3 : 0),
      max: 15,
      detail: `CSV: ${s.security.csvExports} · Print: ${s.security.printPolicy} · Watermark: ${s.security.screenWatermark}`,
    },
    {
      label: "Password policy & brute-force lock",
      ok: s.security.lockAttempts <= 6 && s.security.lockMinutes >= 5 && s.security.minPasswordLength >= 10,
      pts:
        (s.security.lockAttempts <= 6 && s.security.lockMinutes >= 5 ? 6 : 3) +
        (s.security.minPasswordLength >= 12 ? 6 : 4) +
        (s.security.passwordMaxAgeDays > 0 ? 3 : 0),
      max: 15,
      detail: `${s.security.lockAttempts} tries → ${s.security.lockMinutes}m · min ${s.security.minPasswordLength} chars${s.security.passwordMaxAgeDays ? ` · rotate ${s.security.passwordMaxAgeDays}d` : ""}`,
    },
    {
      label: "Session & network discipline",
      ok: s.security.sessionHours <= 24 || s.security.singleSession || s.security.ipAllowlistEnabled,
      pts:
        (s.security.sessionHours <= 24 ? 5 : 2) +
        (s.security.singleSession ? 3 : 0) +
        (s.security.ipAllowlistEnabled && s.security.allowedIps.length > 0 ? 2 : 0),
      max: 10,
      detail: `${s.security.sessionHours}h max · ${s.security.singleSession ? "single-session" : "multi-device"}${s.security.ipAllowlistEnabled ? ` · IP fence (${s.security.allowedIps.length})` : ""}`,
    },
    {
      label: "Transport & cookie signing",
      ok: cookieSecure && hasSessionSecret,
      pts: (cookieSecure ? 5 : 0) + (hasSessionSecret ? 5 : 0),
      max: 10,
      detail: `${cookieSecure ? "HTTPS cookies on" : "COOKIE_SECURE off (HTTP/LAN)"} · ${hasSessionSecret ? "SESSION_SECRET set" : "SESSION_SECRET short/missing"}`,
    },
  ];

  const score = Math.min(100, checks.reduce((sum, c) => sum + c.pts, 0));
  const grade = score >= 85 ? "Strong" : score >= 65 ? "Good" : score >= 45 ? "Fair" : "Needs attention";
  const tone: "green" | "amber" | "red" = score >= 80 ? "green" : score >= 55 ? "amber" : "red";
  return { score, grade, tone, checks };
}

async function PerformanceTab({ s }: { s: Settings }) {
  const perf = await performanceMetrics();
  const p = s.performance;
  const fillPct = Math.min(100, Math.round((perf.entries / Math.max(1, perf.maxEntries)) * 100));
  const hitTone: "green" | "amber" | "grey" =
    perf.hits + perf.misses === 0 ? "grey" : perf.hitRatePct >= 70 ? "green" : "amber";

  return (
    <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-5">
        <Panel
          title="Query cache & freshness tuning"
          aside={<Tag tone={p.cacheEnabled ? "green" : "amber"}>{p.cacheEnabled ? "Cache active" : "Cache bypassed"}</Tag>}
        >
          <ActionForm action={savePerformanceAction} submit="Save performance settings" className="flex flex-col gap-5 p-4">
            <div className="rounded-xl border border-rule bg-canvas/70 p-3.5">
              <Check name="cacheEnabled" value="on" defaultChecked={p.cacheEnabled}>
                <span className="font-semibold text-ink">Enable in-memory BUSY query caching</span>
              </Check>
              <p className="ml-7 mt-0.5 text-xs text-ink-3">
                Recommended. Reuses read-only reports until BUSY posts a new voucher, slashing repeated dashboard, sales, and ledger loads from hundreds of milliseconds down to ~1 ms.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className={label}>
                BUSY version check (seconds)
                <input name="versionCheckSeconds" type="number" min={10} max={300} required defaultValue={p.versionCheckSeconds} className="field-input md:w-full" />
                <span className={hint}>10–300 s. How often BUSY is polled for new vouchers.</span>
              </label>

              <label className={label}>
                Background refresh window (sec)
                <input
                  name="staleWhileRevalidateSeconds"
                  type="number"
                  min={0}
                  max={300}
                  required
                  defaultValue={p.staleWhileRevalidateSeconds}
                  className="field-input md:w-full"
                />
                <span className={hint}>0–300 s. Serves warm cache in 0 ms while refreshing in background.</span>
              </label>

              <label className={label}>
                Max cache lifetime (minutes)
                <input name="maxAgeMinutes" type="number" min={1} max={60} required defaultValue={p.maxAgeMinutes} className="field-input md:w-full" />
                <span className={hint}>1–60 min. Hard expiry even if BUSY stays quiet.</span>
              </label>

              <label className={label}>
                Max cached results (LRU)
                <input name="maxEntries" type="number" min={100} max={2000} required defaultValue={p.maxEntries} className="field-input md:w-full" />
                <span className={hint}>100–2,000 queries held in memory.</span>
              </label>

              <label className={label}>
                Slow-query threshold (ms)
                <input name="slowQueryMs" type="number" min={100} max={5000} required defaultValue={p.slowQueryMs} className="field-input md:w-full" />
                <span className={hint}>100–5,000 ms. Flags slow SQL below for diagnosis.</span>
              </label>
            </div>
          </ActionForm>
        </Panel>

        <Panel
          title="Slow query watchdog"
          aside={
            <span className="tnum">
              Threshold &gt; {int(perf.slowQueryMs)} ms · {int(perf.slowQueries.length)} captured
            </span>
          }
        >
          {perf.slowQueries.length > 0 ? (
            <ul className="divide-y divide-rule">
              {perf.slowQueries.map((sq, idx) => (
                <li key={`${sq.at}-${idx}`} className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Tag tone={sq.ms >= perf.slowQueryMs * 2 ? "red" : "amber"}>{int(sq.ms)} ms</Tag>
                      <Tag tone="grey">{sq.engine === "mysql" ? "MySQL" : "SQL Server"}</Tag>
                      <span className="text-xs text-ink-3">{appTime(sq.at)}</span>
                    </div>
                    <p className="mt-1 break-all font-mono text-[0.72rem] leading-snug text-ink-2">{sq.summary}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="flex items-center gap-3 px-4 py-6 text-sm text-ink-2">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-strong">
                <CheckCircle2 size={18} aria-hidden />
              </span>
              <div>
                <div className="font-semibold text-ink">No slow queries captured</div>
                <p className="text-xs text-ink-3">
                  Every database read since startup finished under {int(perf.slowQueryMs)} ms (average {int(perf.avgDbMs)} ms across {int(perf.dbRuns)} database runs).
                </p>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {/* Right Column: Live Runtime Telemetry & Instant Controls */}
      <div className="flex min-w-0 flex-col gap-5">
        <Panel
          title="Live runtime telemetry"
          aside={<Tag tone={perf.engine === "mysql" ? "teal" : "green"}>{perf.engine === "mysql" ? "MySQL copy" : "SQL Server"}</Tag>}
        >
          <dl className="grid grid-cols-2 gap-px bg-rule">
            <div className="bg-surface px-4 py-3">
              <dt className="text-xs text-ink-3">Cache hit rate</dt>
              <dd className="mt-0.5 flex items-baseline gap-1.5">
                <span className="tnum font-display text-xl font-bold text-ink">{perf.hitRatePct.toFixed(1)}%</span>
                <Tag tone={hitTone}>{perf.hits + perf.misses ? `${int(perf.hits)}/${int(perf.hits + perf.misses)}` : "idle"}</Tag>
              </dd>
            </div>
            <div className="bg-surface px-4 py-3">
              <dt className="text-xs text-ink-3">Avg DB latency</dt>
              <dd className="tnum mt-0.5 font-display text-xl font-bold text-ink">
                {int(perf.avgDbMs)} <span className="text-xs font-medium text-ink-3">ms</span>
              </dd>
              <div className="tnum text-[0.68rem] text-ink-3">Last: {int(perf.lastDbMs)} ms</div>
            </div>
            <div className="bg-surface px-4 py-3">
              <dt className="inline-flex items-center gap-1 text-xs text-ink-3">
                <Cpu size={12} aria-hidden /> Node memory
              </dt>
              <dd className="tnum mt-0.5 font-display text-lg font-bold text-ink">{perf.heapUsedMb} MB</dd>
              <div className="tnum text-[0.68rem] text-ink-3">RSS {perf.rssMb} MB</div>
            </div>
            <div className="bg-surface px-4 py-3">
              <dt className="inline-flex items-center gap-1 text-xs text-ink-3">
                <Activity size={12} aria-hidden /> Server uptime
              </dt>
              <dd className="tnum mt-0.5 font-display text-lg font-bold text-ink">{formatUptime(perf.uptimeSeconds)}</dd>
              <div className="tnum text-[0.68rem] text-ink-3">{int(perf.inflight)} in-flight</div>
            </div>
          </dl>

          <div className="border-t border-rule p-4">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-medium text-ink-2">Cache occupancy</span>
              <span className="tnum font-semibold text-ink">
                {int(perf.entries)} / {int(perf.maxEntries)} ({fillPct}%)
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-sunken">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${Math.max(2, fillPct)}%`,
                  background: fillPct >= 90 ? "linear-gradient(90deg, #e07b12, #b42318)" : "linear-gradient(90deg, #1f6b47, #6be2a3)",
                }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-[0.7rem] text-ink-3">
              <span>LRU evictions: {int(perf.evictions)}</span>
              <span>
                Last check: {perf.checkedAt ? appTime(new Date(perf.checkedAt).toISOString()).split(", ").pop() : "Not yet"}
              </span>
            </div>
          </div>
        </Panel>

        <Panel title="Instant speed actions">
          <div className="flex flex-col gap-3 p-4">
            <ActionForm
              action={warmCacheAction}
              submit={
                <span className="inline-flex items-center gap-1.5">
                  <Flame size={14} aria-hidden /> Warm up core cache now
                </span>
              }
            >
              <p className="text-xs leading-relaxed text-ink-3">
                Pre-loads date spans, monthly sales bars, counters, account groups, and customer lists into memory so the next screen opens immediately.
              </p>
            </ActionForm>

            <div className="flex flex-wrap gap-2 border-t border-rule pt-3">
              <ActionForm
                action={refreshDataAction}
                submit={
                  <span className="inline-flex items-center gap-1.5">
                    <Zap size={14} aria-hidden /> Flush query cache
                  </span>
                }
                tone="plain"
              >
                <span />
              </ActionForm>

              <ActionForm action={resetPerfStatsAction} submit="Reset counters" tone="plain">
                <span />
              </ActionForm>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}

async function SecurityTab({ s, meHasTwoStep, meId }: { s: Settings; meHasTwoStep: boolean; meId: string }) {
  const [users, recentLogs, myIp] = await Promise.all([listUsers(), readActivity(120), clientIp()]);
  const active = users.filter((u) => u.active);
  const without = active.filter((u) => !u.totp);
  const lockouts = listActiveLockouts();
  const { online } = getOnlineState();
  const otherOnlineCount = Object.values(online).filter((u) => u.online && u.userId !== meId).length;
  const posture = evaluateSecurityPosture(s, active.length, active.length - without.length);
  const securityEvents = recentLogs
    .filter((e) => /login|lock|blocked|sign-out|security|preset|maintenance|two-step|password|device/i.test(e.action))
    .slice(0, 6);

  const RULES = [
    { v: "none", title: "Optional", text: "Each person decides on their account page." },
    { v: "admins", title: "Administrators", text: "Administrators must set it up before using the app." },
    { v: "everyone", title: "Everyone", text: "Nobody can use the app without it." },
  ] as const;

  const CSV_OPTIONS = [
    { v: "everyone", title: "Anyone with screen access", text: "Both viewers and administrators can export CSV spreadsheets." },
    { v: "admins", title: "Administrators only", text: "Viewers can view & print screens, but cannot bulk-download CSV lists." },
    { v: "disabled", title: "Disabled for everyone", text: "Blocks all report CSV downloads across the back office." },
  ] as const;

  const PRINT_OPTIONS = [
    { v: "everyone", title: "Everyone", text: "All signed-in staff can print price lists, bills & reports." },
    { v: "admins", title: "Administrators only", text: "Prevents viewers from printing or saving screens to PDF." },
    { v: "disabled", title: "Disabled for all", text: "Disables browser printing across the entire system." },
  ] as const;

  const WATERMARK_OPTIONS = [
    { v: "off", title: "Off", text: "Clean screens with no background overlay." },
    { v: "viewers", title: "Viewers only", text: "Subtle @username watermark on viewer screens (traceable phone photos)." },
    { v: "everyone", title: "Everyone", text: "Applies the subtle diagonal watermark to every account." },
  ] as const;

  const PRESETS = [
    {
      id: "balanced",
      name: "Balanced Shop",
      badge: "Everyday",
      tone: "grey" as const,
      summary: "12h sessions, 10-char passwords, 30m idle blur, open CSV/print, no watermark.",
    },
    {
      id: "strict",
      name: "Strict Counter",
      badge: "Recommended",
      tone: "green" as const,
      summary: "Admin 2FA, 12-char passwords (180d rotation), 15m blur / 60m sign-out, CSV admins-only, single session & viewer watermark.",
    },
    {
      id: "lockdown",
      name: "Maximum Lockdown",
      badge: "High Security",
      tone: "amber" as const,
      summary: "2FA everyone, 8h sessions, 3 tries → 15m lock, 14-char (90d rotation), CSV off, admin-only print & watermark everywhere.",
    },
  ] as const;

  return (
    <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_21rem]">
      <div className="flex min-w-0 flex-col gap-5">
        {/* One-Click Security Profiles */}
        <Panel title="Quick security profiles" aside="1-click posture templates">
          <div className="grid gap-3 p-4 md:grid-cols-3">
            {PRESETS.map((pr) => (
              <div
                key={pr.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-rule bg-canvas/65 p-3.5"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-display text-sm font-bold text-ink">{pr.name}</span>
                    <Tag tone={pr.tone}>{pr.badge}</Tag>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-3">{pr.summary}</p>
                </div>
                <div className="[&_div]:mt-0">
                  <ActionForm
                    action={applySecurityPresetAction}
                    submit={`Apply ${pr.name}`}
                    tone={pr.id === "strict" ? "primary" : "plain"}
                    confirm={`Apply the "${pr.name}" security preset? This updates sign-in, idle, password, CSV, print, and watermark rules at once.`}
                  >
                    <input type="hidden" name="preset" value={pr.id} />
                  </ActionForm>
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Sign-in rules">
          <ActionForm action={saveSecurityAction} submit="Save security settings" className="flex flex-col gap-5 p-4">
            <fieldset>
              <legend className="mb-2 text-xs font-medium text-ink-3">Two-step sign-in is required for</legend>
              <div className="grid gap-2 md:grid-cols-3">
                {RULES.map((r) => (
                  <label
                    key={r.v}
                    className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-rule bg-surface p-3.5 transition-all hover:border-brand/50 has-[:checked]:border-brand has-[:checked]:bg-brand-soft/45 has-[:checked]:shadow-[0_0_0_3px_rgba(31,107,71,0.12)]"
                  >
                    <input type="radio" name="requireTwoStep" value={r.v} defaultChecked={s.security.requireTwoStep === r.v} className="mt-0.5 h-5 w-5 accent-brand md:h-4 md:w-4" />
                    <span>
                      <span className="block text-sm font-semibold text-ink">{r.title}</span>
                      <span className="mt-0.5 block text-xs text-ink-3">{r.text}</span>
                    </span>
                  </label>
                ))}
              </div>
              {!meHasTwoStep && (
                <p className="mt-2 text-xs text-coconut-ink">
                  Turn on two-step sign-in for your own account first (<Link href="/account#two-step" className="underline">My account</Link>) before requiring it.
                </p>
              )}
            </fieldset>
            <div className="grid gap-4 md:grid-cols-3">
              <label className={label}>
                Stay signed in for (hours)
                <input name="sessionHours" type="number" min={1} max={168} required defaultValue={s.security.sessionHours} className="field-input md:w-full" />
                <span className={hint}>1 to 168. Then sign in again.</span>
              </label>
              <label className={label}>
                Failed attempts before locking
                <input name="lockAttempts" type="number" min={3} max={20} required defaultValue={s.security.lockAttempts} className="field-input md:w-full" />
                <span className={hint}>Per username, 3 to 20.</span>
              </label>
              <label className={label}>
                Lock for (minutes)
                <input name="lockMinutes" type="number" min={1} max={1440} required defaultValue={s.security.lockMinutes} className="field-input md:w-full" />
                <span className={hint}>1 to 1440.</span>
              </label>
            </div>
          </ActionForm>
        </Panel>

        <Panel
          title="Data-leak protection, printing & session hardening"
          aside={
            <Tag tone={s.security.csvExports !== "everyone" || s.security.screenWatermark !== "off" ? "green" : "grey"}>
              CSV: {s.security.csvExports} · Print: {s.security.printPolicy}
            </Tag>
          }
        >
          <ActionForm action={saveDataSecurityAction} submit="Save protection rules" className="flex flex-col gap-5 p-4">
            <fieldset>
              <legend className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-ink-3">
                <FileDown size={13} aria-hidden /> Bulk CSV report downloads
              </legend>
              <div className="grid gap-2 md:grid-cols-3">
                {CSV_OPTIONS.map((o) => (
                  <label
                    key={o.v}
                    className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-rule bg-surface p-3.5 transition-all hover:border-brand/50 has-[:checked]:border-brand has-[:checked]:bg-brand-soft/45 has-[:checked]:shadow-[0_0_0_3px_rgba(31,107,71,0.12)]"
                  >
                    <input type="radio" name="csvExports" value={o.v} defaultChecked={s.security.csvExports === o.v} className="mt-0.5 h-5 w-5 accent-brand md:h-4 md:w-4" />
                    <span>
                      <span className="block text-sm font-semibold text-ink">{o.title}</span>
                      <span className="mt-0.5 block text-xs text-ink-3">{o.text}</span>
                    </span>
                  </label>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-ink-3">
                Protects customer phone numbers, purchase prices, and full discount lists from unauthorized bulk export. Blocked attempts are logged in Activity log.
              </p>
            </fieldset>

            <fieldset className="border-t border-rule pt-4">
              <legend className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-ink-3">
                <Printer size={13} aria-hidden /> Browser printing &amp; PDF save policy
              </legend>
              <div className="grid gap-2 md:grid-cols-3">
                {PRINT_OPTIONS.map((o) => (
                  <label
                    key={o.v}
                    className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-rule bg-surface p-3.5 transition-all hover:border-brand/50 has-[:checked]:border-brand has-[:checked]:bg-brand-soft/45 has-[:checked]:shadow-[0_0_0_3px_rgba(31,107,71,0.12)]"
                  >
                    <input type="radio" name="printPolicy" value={o.v} defaultChecked={s.security.printPolicy === o.v} className="mt-0.5 h-5 w-5 accent-brand md:h-4 md:w-4" />
                    <span>
                      <span className="block text-sm font-semibold text-ink">{o.title}</span>
                      <span className="mt-0.5 block text-xs text-ink-3">{o.text}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="border-t border-rule pt-4">
              <legend className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-ink-3">
                <Eye size={13} aria-hidden /> Anti-leak screen watermark (traceable screenshots &amp; phone photos)
              </legend>
              <div className="grid gap-2 md:grid-cols-3">
                {WATERMARK_OPTIONS.map((o) => (
                  <label
                    key={o.v}
                    className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-rule bg-surface p-3.5 transition-all hover:border-brand/50 has-[:checked]:border-brand has-[:checked]:bg-brand-soft/45 has-[:checked]:shadow-[0_0_0_3px_rgba(31,107,71,0.12)]"
                  >
                    <input type="radio" name="screenWatermark" value={o.v} defaultChecked={s.security.screenWatermark === o.v} className="mt-0.5 h-5 w-5 accent-brand md:h-4 md:w-4" />
                    <span>
                      <span className="block text-sm font-semibold text-ink">{o.title}</span>
                      <span className="mt-0.5 block text-xs text-ink-3">{o.text}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-4 border-t border-rule pt-4 md:grid-cols-3">
              <div className="rounded-xl border border-rule bg-canvas/70 p-3.5">
                <Check name="singleSession" value="on" defaultChecked={s.security.singleSession}>
                  <span className="font-semibold text-ink">Single active session</span>
                </Check>
                <p className="ml-7 mt-0.5 text-xs text-ink-3">
                  Signing in on a new browser or phone signs out earlier sessions immediately.
                </p>
              </div>

              <label className={label}>
                <span className="inline-flex items-center gap-1">
                  <KeyRound size={12} aria-hidden /> Minimum password length
                </span>
                <select name="minPasswordLength" defaultValue={s.security.minPasswordLength} className="field-input md:w-full">
                  <option value={10}>10 characters (standard)</option>
                  <option value={12}>12 characters (recommended)</option>
                  <option value={14}>14 characters (strict)</option>
                  <option value={16}>16 characters (maximum)</option>
                </select>
                <span className={hint}>Enforced on new users, changes &amp; resets.</span>
              </label>

              <label className={label}>
                Password rotation reminder
                <select name="passwordMaxAgeDays" defaultValue={s.security.passwordMaxAgeDays} className="field-input md:w-full">
                  <option value={0}>Off (no expiry reminder)</option>
                  <option value={90}>Every 90 days (high security)</option>
                  <option value={180}>Every 180 days (recommended)</option>
                  <option value={365}>Every 1 year</option>
                </select>
                <span className={hint}>Displays a rotation reminder banner once passwords exceed this age.</span>
              </label>
            </div>
          </ActionForm>
        </Panel>

        <IdlePanel s={s} />
        <HoursPanel s={s} />

        {/* Network IP Allowlist Fence for Viewers */}
        <Panel
          title="Network IP allowlist (viewer fence)"
          aside={
            <Tag tone={s.security.ipAllowlistEnabled ? "green" : "grey"}>
              {s.security.ipAllowlistEnabled ? `On · ${s.security.allowedIps.length} rule${s.security.allowedIps.length === 1 ? "" : "s"}` : "Off"}
            </Tag>
          }
        >
          <ActionForm action={saveIpAllowlistAction} submit="Save network fence" className="flex flex-col gap-4 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rule bg-canvas/70 px-3.5 py-2.5 text-xs">
              <span className="inline-flex items-center gap-1.5 text-ink-2">
                <Globe size={14} className="text-brand-strong" aria-hidden />
                Your detected connection IP: <code className="rounded bg-surface px-1.5 py-0.5 font-mono font-semibold text-ink">{myIp}</code>
              </span>
              <span className="text-ink-3">Administrators always bypass this fence</span>
            </div>

            <Check name="ipAllowlistEnabled" value="on" defaultChecked={s.security.ipAllowlistEnabled}>
              <span className="font-semibold text-ink">Allow viewer accounts only from the IP addresses or LAN prefixes below</span>
            </Check>

            <label className={label}>
              Approved shop IP addresses or prefixes (one per line or comma-separated)
              <textarea
                name="allowedIps"
                rows={3}
                defaultValue={s.security.allowedIps.join("\n")}
                placeholder={"127.0.0.1\n192.168.1.\n203.94.10.25"}
                className="field-input h-auto py-2 font-mono text-xs md:w-full"
              />
              <span className={hint}>
                End a prefix with a dot (e.g. <code className="font-mono">192.168.1.</code>) to allow the entire shop LAN subnet. Set <code className="font-mono">TRUST_PROXY=true</code> behind Cloudflare Tunnel for real public IPs.
              </span>
            </label>
          </ActionForm>
        </Panel>

        <Panel
          title="Emergency controls & login lockouts"
          aside={lockouts.length > 0 ? <Tag tone="red">{int(lockouts.length)} locked now</Tag> : <Tag tone="green">0 locked</Tag>}
        >
          <div className="grid gap-4 p-4 sm:grid-cols-2">
            {/* Active Lockouts */}
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-rule bg-canvas/60 p-3.5">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <Lock size={15} className={lockouts.length > 0 ? "text-danger" : "text-ink-3"} aria-hidden />
                  Brute-force lockouts
                </div>
                {lockouts.length > 0 ? (
                  <ul className="mt-2 space-y-1.5 text-xs">
                    {lockouts.map((l) => (
                      <li key={l.username} className="flex items-center justify-between gap-2 rounded-lg border border-danger/25 bg-danger-soft/50 px-2.5 py-1.5 text-danger">
                        <span className="font-mono font-semibold">{l.username}</span>
                        <span className="tnum font-medium">
                          {Math.ceil(l.remainingSeconds / 60)}m left ({l.attempts} tries)
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1.5 text-xs text-ink-3">No usernames are currently locked out from failed password attempts.</p>
                )}
              </div>
              <ActionForm
                action={clearLockoutsAction}
                submit={
                  <span className="inline-flex items-center gap-1.5">
                    <Unlock size={14} aria-hidden /> Unlock all accounts
                  </span>
                }
                tone="plain"
              >
                <span />
              </ActionForm>
            </div>

            {/* Emergency Global Sign-Out */}
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-danger/25 bg-danger-soft/25 p-3.5">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-danger">
                  <ShieldAlert size={15} aria-hidden />
                  Emergency session kill-switch
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-2">
                  Immediately revokes every other active session ({int(otherOnlineCount)} other user{otherOnlineCount === 1 ? "" : "s"} online right now). Use if a counter PC is lost or credentials may be exposed. Your own session stays signed in.
                </p>
              </div>
              <ActionForm
                action={signOutAllUsersAction}
                submit={
                  <span className="inline-flex items-center gap-1.5">
                    <LogOut size={14} aria-hidden /> Sign out everyone else now
                  </span>
                }
                tone="danger"
                confirm="Sign out every other user across all browsers and phones immediately? Your own session will stay open."
              >
                <span />
              </ActionForm>
            </div>
          </div>
        </Panel>
      </div>

      {/* Right Column: Live Security Posture Scorecard + Accounts 2FA Coverage */}
      <div className="flex min-w-0 flex-col gap-5">
        <Panel
          title="Security posture"
          aside={
            <Tag tone={posture.tone} size="lg">
              {posture.score} / 100 · {posture.grade}
            </Tag>
          }
        >
          <div className="border-b border-rule px-4 py-3.5">
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-sunken">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${Math.max(4, posture.score)}%`,
                  background:
                    posture.tone === "green"
                      ? "linear-gradient(90deg, #1f6b47 0%, #34d399 100%)"
                      : posture.tone === "amber"
                        ? "linear-gradient(90deg, #d97706 0%, #fbbf24 100%)"
                        : "linear-gradient(90deg, #b42318 0%, #f87171 100%)",
                }}
              />
            </div>
            <p className="mt-2 text-xs text-ink-3">Live score computed from your active sign-in, device, export, and server rules.</p>
          </div>

          <ul className="divide-y divide-rule">
            {posture.checks.map((c) => (
              <li key={c.label} className="flex items-start gap-2.5 px-4 py-2.5">
                {c.ok ? (
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-brand-strong" aria-hidden />
                ) : (
                  <TriangleAlert size={15} className="mt-0.5 shrink-0 text-coconut" aria-hidden />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs font-semibold text-ink">
                    <span>{c.label}</span>
                    <span className="tnum shrink-0 text-[0.68rem] text-ink-3">
                      {c.pts}/{c.max}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[0.72rem] text-ink-3">{c.detail}</div>
                </div>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Accounts now">
          <dl className="grid grid-cols-2 gap-px bg-rule">
            <div className="bg-surface px-4 py-3">
              <dt className="text-xs text-ink-3">Active accounts</dt>
              <dd className="text-xl font-semibold text-ink">{int(active.length)}</dd>
            </div>
            <div className="bg-surface px-4 py-3">
              <dt className="text-xs text-ink-3">With two-step</dt>
              <dd className="text-xl font-semibold text-ink">{int(active.length - without.length)}</dd>
            </div>
          </dl>
          {active.length > without.length && (
            <ul className="flex flex-col gap-1 border-t border-rule px-4 py-3 text-sm">
              {(["google", "microsoft", undefined] as const).map((app) => {
                const n = active.filter((u) => u.totp && u.totp.app === app).length;
                return n ? (
                  <li key={app ?? "other"} className="flex justify-between gap-3">
                    <span className="text-ink-2">{app ? AUTH_APPS[app].name : "App not recorded"}</span>
                    <span className="tnum font-semibold text-ink">{int(n)}</span>
                  </li>
                ) : null;
              })}
            </ul>
          )}
          {without.length > 0 && (
            <div className="border-t border-rule px-4 py-3">
              <div className="mb-1.5 text-xs font-medium text-ink-3">Without two-step sign-in</div>
              <ul className="flex flex-wrap gap-1.5">
                {without.map((u) => (
                  <li key={u.id}>
                    <Tag tone={u.role === "admin" ? "amber" : "grey"}>
                      {u.displayName} ({u.role === "admin" ? "admin" : "viewer"})
                    </Tag>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="border-t border-rule px-4 py-2.5 text-xs text-ink-3">
            Passwords and two-step for each person are managed on <Link href="/admin/users" className="text-brand-strong hover:underline">Users &amp; access</Link>.
          </p>
        </Panel>

        {/* Recent Security Events Mini-Feed */}
        <Panel
          title="Recent security events"
          aside={
            <Link href="/admin/activity" className="text-xs font-semibold text-brand-strong hover:underline">
              Full log →
            </Link>
          }
        >
          {securityEvents.length > 0 ? (
            <ul className="divide-y divide-rule">
              {securityEvents.map((ev, idx) => (
                <li key={`${ev.at}-${idx}`} className="px-4 py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">{ev.action}</span>
                    <span className="tnum shrink-0 text-[0.68rem] text-ink-3">{appTime(ev.at)}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[0.72rem] text-ink-3">
                    @{ev.username}
                    {ev.detail ? ` · ${ev.detail}` : ""}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-4 text-xs text-ink-3">No recent security alerts logged.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}

async function AiTab({ s }: { s: Settings }) {
  const k = await apiKey();
  const latest = await readInsights();
  const LANGS = { en: "English", si: "Sinhala", ta: "Tamil" } as const;
  return (
    <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-5">
        <Panel title="BusyPos insights">
          <ActionForm action={saveAiAction} submit="Save AI settings" className="flex flex-col gap-4 p-4">
            <div className="flex flex-col gap-1">
              <Check name="enabled" value="on" defaultChecked={s.ai.enabled}>
                Show the BusyPos briefing on the dashboard
              </Check>
              <Check name="autoDaily" value="on" defaultChecked={s.ai.autoDaily}>
                Make it automatically once a day (the first time someone opens the dashboard)
              </Check>
              <Check name="includeCustomerNames" value="on" defaultChecked={s.ai.includeCustomerNames}>
                Send real customer names to the AI
              </Check>
              <p className="ml-7 text-xs text-ink-3">
                Off (recommended): customers are sent as codes like CUST_01 and their names are put back only on this screen, so names never leave this computer.
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <label className={label}>
                Model
                <select name="model" defaultValue={s.ai.model} className="field-input md:w-full">
                  <option value="deepseek-chat">deepseek-chat (fast, low cost)</option>
                  <option value="deepseek-reasoner">deepseek-reasoner (deeper, slower)</option>
                </select>
              </label>
              <label className={label}>
                Language
                <select name="language" defaultValue={s.ai.language} className="field-input md:w-full">
                  {Object.entries(LANGS).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label className={label}>
                Regenerations per day
                <input name="maxPerDay" type="number" min={1} max={50} required defaultValue={s.ai.maxPerDay} className="field-input md:w-full" />
                <span className={hint}>For everyone together, to control cost.</span>
              </label>
            </div>
          </ActionForm>
        </Panel>

        <Panel title="DeepSeek API key">
          <div className="flex flex-col gap-4 p-4">
            <p className="text-sm text-ink-2">
              {k ? (
                <>
                  In use: <span className="tnum font-semibold text-ink">{keyHint(k.key)}</span>, {k.source === "settings" ? "saved here (encrypted)" : "from the server file .env.local"}.
                </>
              ) : (
                "No key is set, so the briefing can't be made."
              )}
            </p>
            {k && (
              <ActionForm action={checkAiKeyAction} submit="Check the key with DeepSeek" tone="plain">
                <p className="text-xs text-ink-3">Asks DeepSeek which models the key can use. Costs nothing.</p>
              </ActionForm>
            )}
            <ActionForm action={saveAiKeyAction} submit="Check and save key" resetOnSuccess className="border-t border-rule pt-4">
              <PasswordInput name="apiKey" label="Replace with a new key" autoComplete="off" placeholder="sk-…" inputClassName="md:w-full" />
              <p className="mt-1 text-xs text-ink-3">The key is checked with DeepSeek first, then stored encrypted on this computer. It is never sent to browsers or included in backups.</p>
            </ActionForm>
            {s.ai.apiKeySealed && (
              <ActionForm action={clearAiKeyAction} submit="Remove the saved key" tone="danger" confirm="Remove the key saved here? The key in the server file (if any) is used instead.">
                <span />
              </ActionForm>
            )}
          </div>
        </Panel>
      </div>

      <div className="flex min-w-0 flex-col gap-5">
        <Panel title="What the AI sees">
          <div className="flex flex-col gap-3 p-4 text-sm text-ink-2">
            <p>
              <span className="font-semibold text-ink">Sent:</span> totals for the last 30 days and the 30 before (sales, margins, discounts, collections, amounts owed by age, stock),
              product names, and customers {s.ai.includeCustomerNames ? "by name" : "as codes"}.
            </p>
            <p>
              <span className="font-semibold text-ink">Never sent:</span> the company name, people&rsquo;s names and logins, passwords, phone numbers, addresses, or database details.
            </p>
            <p className="text-xs text-ink-3">The AI only reads; it can&rsquo;t change anything in BUSY or in this app.</p>
          </div>
        </Panel>
        <Panel title="Latest briefing">
          <div className="p-4 text-sm text-ink-2">
            {latest.entry ? (
              <>
                <p className="font-medium text-ink">{latest.entry.insights.headline}</p>
                <p className="mt-1 text-xs text-ink-3">
                  {appTime(latest.entry.generatedAt)} by {latest.entry.by}, {latest.entry.model}, {(latest.entry.usage.prompt + latest.entry.usage.completion).toLocaleString("en-LK")} tokens.{" "}
                  {latest.manualLeft} of {latest.maxPerDay} regenerations left today.
                </p>
              </>
            ) : (
              <p>None today yet. It appears on the dashboard.</p>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}

async function MaintenanceTab({ s, hidden }: { s: Settings; hidden: boolean }) {
  const stats = await activityStats();
  const cache = queryCacheStats();
  const mode = s.maintenance.mode;
  return (
    <div className="flex flex-col gap-5">
      {/* Whole-System Maintenance Mode Command Panel */}
      <Panel
        title="System maintenance mode"
        aside={
          <Tag tone={mode.enabled ? "red" : "green"}>
            {mode.enabled ? "Active · Viewers blocked" : "Off · System live"}
          </Tag>
        }
      >
        {/* Live status banner & instant 1-click toggle */}
        <div
          className={`flex flex-col gap-3 border-b border-rule px-4 py-4 sm:flex-row sm:items-center sm:justify-between ${
            mode.enabled ? "bg-danger-soft/45" : "bg-brand-soft/35"
          }`}
        >
          <div className="flex min-w-0 items-start gap-3">
            <span
              className={`mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl ${
                mode.enabled ? "bg-danger text-white" : "bg-brand text-white"
              }`}
            >
              <Wrench size={17} aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="font-display text-sm font-bold text-ink">
                {mode.enabled ? "Maintenance mode is currently ON" : "System is online for all users"}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-2">
                {mode.enabled
                  ? `Viewers and non-admin API calls are redirected to the maintenance screen.${
                      mode.enabledAt ? ` Started ${appTime(mode.enabledAt)}${mode.enabledBy ? ` by ${mode.enabledBy}` : ""}.` : ""
                    }`
                  : "Turn this on during BUSY restores, stock counts, or upgrades to temporarily pause viewer access without stopping the server."}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/maintenance?preview=1"
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-rule bg-surface px-3 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:text-brand-strong md:h-9"
            >
              <Eye size={14} aria-hidden />
              Preview screen
            </Link>
            <div className="[&_div]:mt-0">
              <ActionForm
                action={toggleMaintenanceModeAction}
                submit={mode.enabled ? "Turn OFF & resume live" : "Turn ON maintenance mode"}
                tone={mode.enabled ? "primary" : "danger"}
                confirm={
                  mode.enabled
                    ? undefined
                    : "Turn ON whole-system maintenance mode? All viewer accounts and non-admin API traffic will immediately see the maintenance screen. Administrators keep full access."
                }
              >
                <input type="hidden" name="next" value={mode.enabled ? "off" : "on"} />
              </ActionForm>
            </div>
          </div>
        </div>

        {/* Custom title, message & expected return time */}
        <ActionForm action={saveMaintenanceModeAction} submit="Save maintenance settings" className="grid gap-4 p-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Check name="enabled" value="on" defaultChecked={mode.enabled}>
              <span className="font-semibold text-ink">Enable whole-system maintenance mode</span>
            </Check>
            <p className="ml-7 mt-0.5 text-xs text-ink-3">
              Administrators always keep full access to sign in, manage settings, restore backups, and turn maintenance mode back off — you cannot lock yourself out.
            </p>
          </div>

          <label className={label}>
            Maintenance screen headline
            <input
              name="title"
              defaultValue={mode.title}
              maxLength={100}
              required
              placeholder="Scheduled System Maintenance"
              className="field-input md:w-full"
            />
          </label>

          <label className={label}>
            Expected back (optional)
            <input
              name="expectedBack"
              defaultValue={mode.expectedBack}
              maxLength={80}
              placeholder="e.g. Today at 10:30 PM or Within 15 minutes"
              className="field-input md:w-full"
            />
            <span className={hint}>Shown as a badge on the maintenance screen. Leave empty if unknown.</span>
          </label>

          <label className={`${label} sm:col-span-2`}>
            Message shown to staff &amp; visitors
            <textarea
              name="message"
              rows={3}
              maxLength={400}
              required
              defaultValue={mode.message}
              placeholder="MKC Trade Center POS System is currently undergoing scheduled maintenance. Please check back shortly."
              className="field-input h-auto py-2 md:w-full"
            />
          </label>
        </ActionForm>
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
      <Panel title="Activity log">
        <dl className="grid grid-cols-2 gap-px bg-rule sm:grid-cols-3">
          <div className="bg-surface px-3 py-3 sm:px-4">
            <dt className="text-xs text-ink-3">Entries</dt>
            <dd className="tnum text-base font-semibold text-ink sm:text-lg">{int(stats.entries)}</dd>
          </div>
          <div className="bg-surface px-3 py-3 sm:px-4">
            <dt className="text-xs text-ink-3">File size</dt>
            <dd className="tnum text-base font-semibold text-ink sm:text-lg">{stats.bytes < 1024 * 1024 ? `${Math.max(1, Math.round(stats.bytes / 1024))} KB` : `${(stats.bytes / 1024 / 1024).toFixed(1)} MB`}</dd>
          </div>
          <div className="col-span-2 bg-surface px-3 py-3 sm:col-span-1 sm:px-4">
            <dt className="text-xs text-ink-3">Oldest entry</dt>
            <dd className="tnum truncate text-base font-semibold text-ink sm:text-lg">{stats.oldest ? date(stats.oldest) : "None"}</dd>
          </div>
        </dl>
        <div className="flex flex-col gap-4 border-t border-rule p-4">
          <a href="/api/admin/activity-export" className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-rule bg-surface px-4 text-sm font-semibold text-ink-2 hover:border-brand sm:w-fit md:h-9 md:rounded-md md:text-[0.8125rem]">
            <Download size={15} aria-hidden /> Download the whole log (CSV)
          </a>
          <ActionForm action={saveRetentionAction} submit="Save" className="flex flex-col gap-3">
            <label className={label}>
              Delete old activity automatically
              <select name="activityKeepDays" defaultValue={s.maintenance.activityKeepDays} className="field-input md:w-full md:max-w-56">
                <option value={0}>Never, keep everything</option>
                <option value={30}>Older than 30 days</option>
                <option value={90}>Older than 90 days</option>
                <option value={180}>Older than 6 months</option>
                <option value={365}>Older than 1 year</option>
                <option value={730}>Older than 2 years</option>
                <option value={1825}>Older than 5 years</option>
              </select>
              <span className={hint}>Checked a few times a day. Saving a period also deletes what is already older than it.</span>
            </label>
          </ActionForm>
          <details className="group rounded-lg border border-rule">
            <summary className="cursor-pointer list-none px-3 py-2.5 text-sm font-medium text-ink-2 hover:text-ink">Delete older entries now&hellip;</summary>
            <div className="border-t border-rule p-3">
              <ActionForm action={pruneActivityAction} submit="Delete older entries" tone="danger" confirm="Delete the older activity entries? Download the log first if you want to keep a copy.">
                <label className={label}>
                  Keep the activity of the last
                  <select name="days" defaultValue="365" className="field-input md:w-full md:max-w-56">
                    <option value="30">30 days</option>
                    <option value="90">90 days</option>
                    <option value="180">6 months</option>
                    <option value="365">1 year</option>
                    <option value="730">2 years</option>
                  </select>
                  <span className={hint}>Everything older is deleted.</span>
                </label>
              </ActionForm>
            </div>
          </details>
        </div>
      </Panel>
      <div className="flex min-w-0 flex-col gap-5">
        <Panel title="Data from BUSY">
          <dl className="grid grid-cols-2 gap-px bg-rule">
            <div className="bg-surface px-4 py-3">
              <dt className="text-xs text-ink-3">Results kept ready</dt>
              <dd className="text-lg font-semibold text-ink">{int(cache.entries)}</dd>
            </div>
            <div className="bg-surface px-4 py-3">
              <dt className="text-xs text-ink-3">BUSY last checked</dt>
              <dd className="text-lg font-semibold text-ink">{cache.checkedAt ? appTime(new Date(cache.checkedAt).toISOString()).split(", ").pop() : "Not yet"}</dd>
            </div>
          </dl>
          <ActionForm action={refreshDataAction} submit="Refresh data now" className="flex flex-col gap-2 border-t border-rule p-4">
            <p className="text-sm text-ink-2">
              {s.performance.cacheEnabled ? (
                <>
                  The app checks BUSY for new or changed vouchers every{" "}
                  <strong className="font-semibold text-ink">{int(s.performance.versionCheckSeconds)} seconds</strong> (configurable in{" "}
                  <Link href="/admin/settings?tab=performance" className="text-brand-strong hover:underline">
                    Performance
                  </Link>
                  ) and reloads what changed. Use this after a restore or a big import if a screen still looks old.
                </>
              ) : (
                <>
                  Query caching is currently turned off in{" "}
                  <Link href="/admin/settings?tab=performance" className="text-brand-strong hover:underline">
                    Performance
                  </Link>
                  , so every screen reads directly from the database.
                </>
              )}
            </p>
          </ActionForm>
        </Panel>
        <Panel title="Settings backup">
          <div className="flex flex-col gap-3 p-4 text-sm text-ink-2">
            <p>A copy of everything on this page: business details, price names, dealer series, targets, discount limits, notices and the sign-in rules. Users, passwords and database details are not included.</p>
            <SettingsDownload hiddenAtStart={hidden} />
            <p className="text-xs text-ink-3">Keep it with the database backups. It is a plain file, so store it somewhere only administrators can open.</p>
            <SettingsRestore />
          </div>
        </Panel>
      </div>
      </div>
    </div>
  );
}

const START_LABELS: { v: StartScreen; label: string }[] = [
  { v: "auto", label: "The first screen they can open" },
  { v: "dashboard", label: "Dashboard" },
  { v: "customers", label: "Customers" },
  { v: "pricelist", label: "Price list" },
  { v: "sales", label: "Sales invoices" },
  { v: "vouchers", label: "Purchases & returns" },
  { v: "items", label: "Items & stock" },
  { v: "accounts", label: "Accounts & ledgers" },
  { v: "reports", label: "Discounts, all customers" },
  { v: "analysis", label: "Analysis" },
  { v: "history", label: "Financial years" },
];

const PERIOD_LABELS: { v: DefaultPeriod; title: string; text: string }[] = [
  { v: "fy", title: "Financial year so far", text: "From 1 April to the latest day in BUSY" },
  { v: "month", title: "This month", text: "From the 1st of the latest month" },
  { v: "30d", title: "Last 30 days", text: "The latest 30 days in BUSY" },
  { v: "7d", title: "Last 7 days", text: "The latest week in BUSY" },
  { v: "day", title: "Latest day", text: "Only the latest trading day" },
];

/** Screens & defaults: where people land and which dates screens open with. */
async function DefaultsTab({ s }: { s: Settings }) {
  let range: DataRange | null = null;
  try {
    range = await getDataRange();
  } catch {
    range = null; // database unreachable: the examples are just left out
  }
  const example = (p: DefaultPeriod) => (range ? `${date(periodStart(p, range))} to ${date(range.last)}` : null);
  return (
    <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_20rem]">
      <Panel title="Start screen and dates">
        <ActionForm action={saveDefaultsAction} submit="Save defaults" className="grid gap-5 p-4 md:grid-cols-2">
          <label className={label}>
            Administrators start on
            <select name="startAdmin" defaultValue={s.defaults.startAdmin} className="field-input md:w-full">
              {START_LABELS.map((o) => (
                <option key={o.v} value={o.v}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            Viewers start on
            <select name="startViewer" defaultValue={s.defaults.startViewer} className="field-input md:w-full">
              {START_LABELS.map((o) => (
                <option key={o.v} value={o.v}>
                  {o.label}
                </option>
              ))}
            </select>
            <span className={hint}>Someone who can&rsquo;t open the chosen screen starts on the first one they can.</span>
          </label>
          <fieldset className="md:col-span-2">
            <legend className="mb-2 text-xs font-medium text-ink-3">Screens with dates open showing</legend>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {PERIOD_LABELS.map((p) => (
                <label
                  key={p.v}
                  className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-rule bg-surface p-3.5 transition-all hover:border-brand/50 has-[:checked]:border-brand has-[:checked]:bg-brand-soft/45 has-[:checked]:shadow-[0_0_0_3px_rgba(31,107,71,0.12)]"
                >
                  <input type="radio" name="period" value={p.v} defaultChecked={s.defaults.period === p.v} className="mt-0.5 h-5 w-5 accent-brand md:h-4 md:w-4" />
                  <span>
                    <span className="block text-sm font-semibold text-ink">{p.title}</span>
                    <span className="mt-0.5 block text-xs text-ink-3">{example(p.v) ?? p.text}</span>
                  </span>
                </label>
              ))}
            </div>
            <p className={`${hint} mt-2 text-xs`}>The dashboard, sales invoices, purchases &amp; returns and the discounts report. Anyone can still pick other dates on the screen.</p>
          </fieldset>
        </ActionForm>
      </Panel>
      <Panel title="Now">
        <dl className="flex flex-col divide-y divide-rule text-sm">
          <div className="px-4 py-3">
            <dt className="text-xs text-ink-3">Administrators land on</dt>
            <dd className="font-medium text-ink">{START_LABELS.find((o) => o.v === s.defaults.startAdmin)?.label}</dd>
          </div>
          <div className="px-4 py-3">
            <dt className="text-xs text-ink-3">Viewers land on</dt>
            <dd className="font-medium text-ink">{START_LABELS.find((o) => o.v === s.defaults.startViewer)?.label}</dd>
          </div>
          <div className="px-4 py-3">
            <dt className="text-xs text-ink-3">Dates open at</dt>
            <dd className="font-medium text-ink">{example(s.defaults.period) ?? PERIOD_LABELS.find((p) => p.v === s.defaults.period)?.title}</dd>
          </div>
        </dl>
      </Panel>
    </div>
  );
}

/* ---------------- page ---------------- */

export default async function SettingsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const admin = await requireAdmin();
  const sp = await searchParams;
  const tab: TabKey = (TABS.find((t) => t.key === str(sp, "tab"))?.key ?? "business") as TabKey;
  const [s, allUsers, perfSnap] = await Promise.all([getSettings(), listUsers(), performanceMetrics()]);
  const current = TABS.find((t) => t.key === tab)!;
  const CurrentIcon = current.icon;
  const todayStr = today();
  const activeNotices = s.notices.filter((n) => n.active && n.from <= todayStr && todayStr <= n.to).length;
  const activeUsers = allUsers.filter((u) => u.active);
  const postureHero = evaluateSecurityPosture(s, activeUsers.length, activeUsers.filter((u) => Boolean(u.totp)).length);
  const appName = s.branding.systemName ? `${s.companyName} ${s.branding.systemName}` : s.companyName;

  return (
    <AdminSurfaceMotion className="set-page">
      {/* Monsoon Slate Configuration Studio Hero */}
      <header className="set-hero mb-5 p-5 sm:p-6">
        <div className="set-rim-beam" aria-hidden />
        <div className="set-hero-ring" aria-hidden />

        <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <div className="mb-2.5 inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1 text-[0.72rem] font-medium text-[#d7ebe0] backdrop-blur-xs">
              <CurrentIcon size={13} className="shrink-0 text-[#a9d986]" aria-hidden />
              <span>{current.label}</span>
              <span className="hidden opacity-75 sm:inline">&middot; {current.note}</span>
            </div>
            <h1 className="font-display text-[1.7rem] font-bold leading-tight tracking-tight text-white md:text-[2rem]">
              Settings
            </h1>
            <p className="mt-1.5 max-w-[64ch] text-sm leading-relaxed text-[#bdd0c9]">
              How the app works for everyone. Every change is recorded in the activity log.
            </p>
          </div>

          {/* Live System Posture Pills */}
          <div className="no-print grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <Link href="/admin/settings?tab=maintenance" data-admin-spot data-admin-hero-item className="set-posture-pill justify-center sm:justify-start">
              {s.maintenance.mode.enabled ? (
                <span className="dev-beacon text-[#fca5a5]" aria-hidden />
              ) : (
                <Wrench size={13} className="shrink-0 text-[#8ad7a9]" aria-hidden />
              )}
              <span className="truncate">
                Maintenance:{" "}
                <strong className={`font-semibold ${s.maintenance.mode.enabled ? "text-[#fecaca]" : "text-white"}`}>
                  {s.maintenance.mode.enabled ? "ON" : "Off"}
                </strong>
              </span>
            </Link>

            <Link href="/admin/settings?tab=alerts" data-admin-spot data-admin-hero-item className="set-posture-pill justify-center sm:justify-start">
              {s.liveSales.enabled ? (
                <span className="dev-beacon text-[#7fe0a5]" aria-hidden />
              ) : (
                <span className="size-2 rounded-full bg-white/35" aria-hidden />
              )}
              <span className="truncate">
                Live sales: <strong className="font-semibold text-white">{s.liveSales.enabled ? "On" : "Off"}</strong>
              </span>
            </Link>

            <Link href="/admin/settings?tab=alerts#negative-stock-alerts" data-admin-spot data-admin-hero-item className="set-posture-pill justify-center sm:justify-start">
              {s.negativeStockAlerts.enabled ? (
                <span className="dev-beacon text-[#fca5a5]" aria-hidden />
              ) : (
                <span className="size-2 rounded-full bg-white/35" aria-hidden />
              )}
              <span className="truncate">
                Hazard alarm:{" "}
                <strong className="font-semibold text-white">
                  {s.negativeStockAlerts.enabled ? HAZARD_ALARM_LABELS[s.negativeStockAlerts.alarmMode] : "Off"}
                </strong>
              </span>
            </Link>

            <Link href="/admin/settings?tab=performance" data-admin-spot data-admin-hero-item className="set-posture-pill justify-center sm:justify-start">
              <Gauge size={13} className="shrink-0 text-[#5eead4]" aria-hidden />
              <span className="truncate">
                Cache:{" "}
                <strong className="tnum font-semibold text-white">
                  {!perfSnap.cacheEnabled
                    ? "Off"
                    : perfSnap.hits + perfSnap.misses > 0
                      ? `${perfSnap.hitRatePct.toFixed(0)}% hit`
                      : `${int(perfSnap.entries)} cached`}
                </strong>
              </span>
            </Link>

            <Link href="/admin/settings?tab=security" data-admin-spot data-admin-hero-item className="set-posture-pill justify-center sm:justify-start">
              <ShieldCheck
                size={13}
                className={`shrink-0 ${postureHero.tone === "green" ? "text-[#8ad7a9]" : postureHero.tone === "amber" ? "text-[#ffd07a]" : "text-[#fca5a5]"}`}
                aria-hidden
              />
              <span className="truncate">
                Security: <strong className="tnum font-semibold text-white">{postureHero.score}/100</strong>
              </span>
            </Link>

            <Link href="/admin/settings?tab=ai" data-admin-spot data-admin-hero-item className="set-posture-pill justify-center sm:justify-start">
              <Sparkles size={13} className={`shrink-0 ${s.ai.enabled ? "text-[#ffd07a]" : "text-white/45"}`} aria-hidden />
              <span className="truncate">
                AI insights: <strong className="font-semibold text-white">{s.ai.enabled ? "On" : "Off"}</strong>
              </span>
            </Link>

            <Link href="/admin/settings?tab=sms" data-admin-spot data-admin-hero-item className="set-posture-pill justify-center sm:justify-start">
              <MessageSquareText size={13} className={`shrink-0 ${s.sms.enabled ? "text-[#8ad7a9]" : "text-white/55"}`} aria-hidden />
              <span className="truncate">
                SMS gateway: <strong className="font-semibold text-white">{s.sms.enabled ? "On" : "Off"}</strong>
              </span>
            </Link>

            <Link href="/admin/settings?tab=notices" data-admin-spot data-admin-hero-item className="set-posture-pill justify-center sm:justify-start">
              <Megaphone size={13} className={`shrink-0 ${activeNotices > 0 ? "text-[#ffbe6b]" : "text-white/55"}`} aria-hidden />
              <span className="truncate">
                Notices: <strong className="tnum font-semibold text-white">{activeNotices}</strong> active
              </span>
            </Link>

            <InstallAppButton variant="hero" appName={appName} className="col-span-2 justify-center sm:col-span-1 sm:justify-start" />
          </div>
        </div>
      </header>

      <div className="grid min-w-0 gap-5 xl:grid-cols-[15.5rem_minmax(0,1fr)]">
        <SettingsTabNav
          tabs={TABS.map(({ key, label: tabLabel, note }) => ({ key, label: tabLabel, note }))}
          activeKey={tab}
          liveSalesEnabled={s.liveSales.enabled}
          negativeStockEnabled={s.negativeStockAlerts.enabled}
          smsEnabled={s.sms.enabled}
          activeNotices={activeNotices}
          maintenanceModeEnabled={s.maintenance.mode.enabled}
        />

        <section aria-label={current.label} data-admin-reveal className="min-w-0">
          {tab === "business" && <BusinessTab s={s} />}
          {tab === "branding" && (
            <div className="flex flex-col gap-5">
              <InstallAppButton variant="card" appName={appName} />
              <BrandingTab s={s} />
            </div>
          )}
          {tab === "pricing" && <PricingTab s={s} />}
          {tab === "targets" && <TargetsTab s={s} />}
          {tab === "alerts" && (
            <div className="flex flex-col gap-5">
              <PushChannelsSettingsCard
                initialPush={toPublicPushSettings(s.pushChannels)}
                initialOfflinePolicy={s.security.offlinePriceList}
                initialLog={await readPushLog().catch(() => [])}
              />
              <AlertsTab s={s} />
            </div>
          )}
          {tab === "sms" && (
            <SmsTab s={s} />
          )}
          {tab === "notices" && <NoticesTab s={s} />}
          {tab === "ai" && <AiTab s={s} />}
          {tab === "performance" && <PerformanceTab s={s} />}
          {tab === "security" && <SecurityTab s={s} meHasTwoStep={admin.twoFactor} meId={admin.id} />}
          {tab === "maintenance" && <MaintenanceTab s={s} hidden={figuresHidden(admin)} />}
          {tab === "defaults" && (
            <div className="flex flex-col gap-5">
              <InstallAppButton variant="card" appName={appName} />
              <DefaultsTab s={s} />
            </div>
          )}
        </section>
      </div>
    </AdminSurfaceMotion>
  );
}
