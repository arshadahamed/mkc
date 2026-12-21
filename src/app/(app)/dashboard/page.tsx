import Link from "next/link";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  CalendarDays,
  CreditCard,
  Hourglass,
  Info,
  Minus,
  PackageCheck,
  Percent,
  Receipt,
  Siren,
  Store,
  Tags,
  TrendingUp,
  TriangleAlert,
  Trophy,
  UserMinus,
  Users,
  Wallet,
} from "lucide-react";
import { canAccess, requireUser, startPath } from "@/lib/auth/session";
import { dateRange, tradingDayNear, type SearchParams } from "@/lib/queries/common";
import { CUSTOMER_RANKS, ITEM_RANKS, getDashboard, type CustomerRank, type ItemRank } from "@/lib/queries/dashboard";
import { getDashboardNegativeStockHazard } from "@/lib/queries/negative-stock";
import { monthlyTotals } from "@/lib/queries/reports";
import { oneOf } from "@/lib/sort";
import { getSettings } from "@/lib/store";
import { viewingYear } from "@/lib/fy";
import { DrCr, NoHead, RowLink, Tag } from "@/components/ui";
import { PeriodSection } from "@/components/period-picker";
import { SalesTrend, Sparkline, WeekdayBars } from "@/components/dashboard-charts";
import { AiInsights } from "@/components/ai-insights";
import { DashboardMotion } from "@/components/dashboard-motion";
import { DashboardClock } from "@/components/dashboard-clock";
import { DashboardHazardZone, type DashboardHazardIncident } from "@/components/dashboard-hazard-zone";
import { NotificationCenterTrigger } from "@/components/notification-center";
import { AGE_RAMP, SERIES } from "@/lib/chart-colors";
import { compact, date, int, money, qty } from "@/lib/format";
import { hrefWith } from "@/lib/url";

export const metadata: Metadata = { title: "Dashboard" };

const DOW_LONG = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
const AGE_BANDS = ["Up to 30 days", "31 to 60 days", "61 to 90 days", "Over 90 days"].map((label, i) => ({ label, color: AGE_RAMP[i] }));

const pct = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0);
/** Shares and rates: one decimal under 10%, a real minus sign, never "-0.0%", and "<0.1%" for slivers. */
function pctText(n: number) {
  if (n > 0 && n < 0.05) return "<0.1%";
  const digits = Math.abs(n) < 10 ? 1 : 0;
  const rounded = Number(n.toFixed(digits));
  if (rounded === 0) return "0%";
  return `${rounded < 0 ? "−" : ""}${Math.abs(rounded).toFixed(digits)}%`;
}
const oneDecimal = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 1 });
const q1 = (n: number) => oneDecimal.format(n);
/** Money that can go negative, compact, with a real minus sign. */
const signedCompact = (n: number) => `${n < 0 ? "−" : ""}${compact(Math.abs(n))}`;

/** Change against the previous period: pill with arrow + figure, coloured by whether that direction is good. */
function Delta({ cur, prev, upIsGood = true, points = false }: { cur: number; prev: number; upIsGood?: boolean; points?: boolean }) {
  if (!points && !prev) {
    return cur ? (
      <span className="rounded-full border border-rule bg-sunken px-2 py-0.5 text-[0.7rem] font-semibold text-ink-3">new</span>
    ) : null;
  }
  const change = points ? cur - prev : ((cur - prev) / Math.abs(prev)) * 100;
  const flat = Math.abs(change) < 0.05;
  const up = change > 0;
  const good = up === upIsGood;
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  const text = `${Math.abs(change).toFixed(1)}${points ? " pts" : "%"}`;
  return (
    <span
      data-sensitive
      className={`tnum inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[0.7rem] font-semibold ${
        flat
          ? "border-rule bg-sunken text-ink-3"
          : good
            ? "border-brand/25 bg-brand-soft/80 text-brand-strong"
            : "border-danger/25 bg-danger-soft text-danger"
      }`}
      aria-label={flat ? "about the same as the previous period" : `${up ? "up" : "down"} ${text} on the previous period`}
    >
      <Icon size={12} aria-hidden />
      {flat ? "same" : text}
    </span>
  );
}

function Tile({
  label,
  value,
  delta,
  note,
  tone,
  href,
  icon,
  iconClass = "bg-brand-soft/75 text-brand-strong",
}: {
  label: string;
  value: ReactNode;
  delta?: ReactNode;
  note?: ReactNode;
  tone?: "danger";
  href?: string;
  icon?: ReactNode;
  iconClass?: string;
}) {
  const body = (
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1.5">
        <div className="flex min-w-0 items-center gap-2">
          {icon && (
            <span className={`grid size-7 shrink-0 place-items-center rounded-lg ${iconClass}`} aria-hidden>
              {icon}
            </span>
          )}
          <span className="text-xs font-medium leading-snug text-ink-3">{label}</span>
        </div>
        {delta}
      </div>
      <div className="mt-3 flex items-baseline justify-between gap-2">
        <div
          data-sensitive
          className={`tnum font-display text-[1.65rem] font-bold leading-none tracking-tight ${tone === "danger" ? "text-danger" : "text-ink"}`}
        >
          {value}
        </div>
        {href && (
          <ArrowUpRight
            size={15}
            className="shrink-0 text-ink-3/60 transition-transform duration-150 group-hover/tile:-translate-y-0.5 group-hover/tile:translate-x-0.5 group-hover/tile:text-brand-strong"
            aria-hidden
          />
        )}
      </div>
      {note && (
        <div data-sensitive className="mt-2 text-xs leading-snug text-ink-3">
          {note}
        </div>
      )}
    </>
  );

  return href ? (
    <Link href={href} data-dash-spot data-dash-kpi data-tone={tone} className="dash-kpi group/tile min-w-0">
      {body}
    </Link>
  ) : (
    <div data-dash-spot data-dash-kpi data-tone={tone} className="dash-kpi min-w-0">
      {body}
    </div>
  );
}

function DashCard({
  title,
  aside,
  icon,
  iconClass = "bg-brand-soft/80 text-brand-strong",
  accent,
  className = "",
  children,
}: {
  title: ReactNode;
  aside?: ReactNode;
  icon?: ReactNode;
  iconClass?: string;
  accent?: "amber" | "red" | "green";
  className?: string;
  children: ReactNode;
}) {
  return (
    <section data-dash-card data-accent={accent} className={`dash-card min-w-0 ${className}`}>
      <div className="dash-card-head">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon && (
            <span className={`grid size-7 shrink-0 place-items-center rounded-lg ${iconClass}`} aria-hidden>
              {icon}
            </span>
          )}
          <h2 className="font-display text-[0.95rem] font-semibold leading-tight text-ink">{title}</h2>
        </div>
        {aside && <div className="text-right text-xs text-ink-3">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

/** Ranked bars on one baseline: a name, a bar and a figure per row. */
function MeterList({ rows, color = SERIES.counter }: { rows: { label: ReactNode; value: number; note?: ReactNode; color?: string; href?: string }[]; color?: string }) {
  const max = Math.max(...rows.map((r) => Math.max(0, r.value)), 1);
  const total = rows.reduce((s, r) => s + Math.max(0, r.value), 0) || 1;
  return (
    <ul className="flex flex-col gap-3 p-4 sm:p-5">
      {rows.map((r, i) => (
        <li key={i} className="rounded-lg px-1 py-0.5 transition-colors hover:bg-[#f7faf6] dark:hover:bg-sunken/55">
          <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[0.8125rem]">
            <span className="min-w-0 truncate font-medium text-ink-2">
              {r.href ? (
                <Link href={r.href} className="hover:text-brand-strong hover:underline">
                  {r.label}
                </Link>
              ) : (
                r.label
              )}
            </span>
            <span data-sensitive className="tnum shrink-0 font-semibold text-ink">
              {compact(r.value)}{" "}
              <span className="rounded bg-sunken px-1.5 py-0.25 text-[0.7rem] font-medium text-ink-3">{pctText(pct(Math.max(0, r.value), total))}</span>
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-sunken">
            <div
              className="h-2 rounded-full transition-[width] duration-300"
              style={{ width: `${Math.max(2, (Math.max(0, r.value) / max) * 100)}%`, background: r.color ?? color }}
            />
          </div>
          {r.note && (
            <div data-sensitive className="mt-1 text-xs text-ink-3">
              {r.note}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function Insight({ children }: { children: ReactNode }) {
  return (
    <p data-sensitive className="border-t border-rule/80 bg-[#f7faf6] px-4 py-3 text-[0.8125rem] leading-snug text-ink-2 dark:bg-sunken/45 sm:px-5">
      {children}
    </p>
  );
}

/** Two-way switch in a panel header that re-ranks a top-10 list; keeps the dates and the other list's choice. */
function RankSwitch<V extends string>({ label, param, value, options, sp }: { label: string; param: string; value: V; options: readonly [V, string][]; sp: SearchParams }) {
  return (
    <span role="group" aria-label={label} data-public className="inline-flex rounded-full border border-rule bg-canvas p-0.5 text-xs">
      {options.map(([v, text], i) => (
        <Link
          key={v}
          href={hrefWith("/dashboard", sp, { [param]: i === 0 ? null : v })}
          scroll={false}
          aria-current={value === v ? "true" : undefined}
          className={`inline-flex min-h-8 items-center rounded-full px-3 transition-all md:min-h-6 md:px-2.5 ${
            value === v ? "bg-slate font-semibold text-white shadow-xs" : "text-ink-3 hover:text-ink"
          }`}
        >
          {text}
        </Link>
      ))}
    </span>
  );
}

function RankBadge({ n }: { n: number }) {
  const cls =
    n === 1
      ? "bg-coconut-soft text-coconut-ink border-coconut/35"
      : n === 2
        ? "bg-brand-soft text-brand-strong border-brand/25"
        : n === 3
          ? "bg-credit-soft text-credit border-credit/25"
          : "bg-sunken/70 text-ink-3 border-transparent";
  return (
    <td data-public className="row-no">
      <span className={`tnum inline-grid size-5 place-items-center rounded-full border text-[0.7rem] font-bold ${cls}`}>{n}</span>
    </td>
  );
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  if (!canAccess(user, "dashboard")) redirect(await startPath(user));
  const sp = await searchParams;
  const [{ from, to, data }, settings, viewing] = await Promise.all([dateRange(sp, "day"), getSettings(), viewingYear()]);
  const itemRank = oneOf(sp, "items", Object.keys(ITEM_RANKS) as ItemRank[]);
  const customerRank = oneOf(sp, "cust", Object.keys(CUSTOMER_RANKS) as CustomerRank[]);
  const canItems = canAccess(user, "items");
  const canCustomers = canAccess(user, "customers");
  const canSales = canAccess(user, "sales");
  const showHazardZone =
    settings.negativeStockAlerts.showDashboardHazard &&
    (user.role === "admin" || canItems || canSales) &&
    (settings.negativeStockAlerts.audience === "everyone" || user.role === "admin");

  const singleDay = from === to;
  const [d, hazardData, monthly, tradingBefore, tradingAfter] = await Promise.all([
    getDashboard(
      from,
      to,
      { items: itemRank, customers: customerRank },
      { dealerSeries: settings.dealerSeries, restockDays: settings.thresholds.restockDays, slowDays: settings.thresholds.slowDays },
    ),
    showHazardZone
      ? getDashboardNegativeStockHazard(
          settings.negativeStockAlerts.minDeficit,
          settings.negativeStockAlerts.hazardWindowDays,
          data.last,
        ).catch(() => null)
      : Promise.resolve(null),
    monthlyTotals(9).catch(() => ({}) as Record<string, number>),
    singleDay ? tradingDayNear(from, -1, 9).catch(() => null) : Promise.resolve(null),
    singleDay ? tradingDayNear(from, 1, 9).catch(() => null) : Promise.resolve(null),
  ]);
  const { cur, prev } = d;
  const range = { from, to };
  const hazardIncidents: DashboardHazardIncident[] = (hazardData?.incidents ?? []).map((r) => ({
    key: `${r.vchCode}:${r.srNo}:${r.itemCode}`,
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
    lineAmount: r.lineAmount,
    currentStock: r.currentStock,
    stockBefore: r.stockBefore,
    wasAlreadyNegative: r.wasAlreadyNegative,
  }));
  const hazardCount = hazardIncidents.length;

  // Headline
  const net = cur.sales - cur.salesReturns;
  const prevNet = prev.sales - prev.salesReturns;
  const counterSales = d.trend.reduce((s, r) => s + r.counter, 0);
  const dealerSales = d.trend.reduce((s, r) => s + r.dealer, 0);
  const channelTotal = counterSales + dealerSales || 1;
  const bestDay = d.daily.reduce<(typeof d.daily)[number] | null>((m, x) => (!m || x.sales > m.sales ? x : m), null);

  // Monthly target (Settings > Targets): shown when the period starts on the 1st and stays inside one month.
  const month = from.slice(0, 7);
  const target = from.endsWith("-01") && to.slice(0, 7) === month ? settings.targets.find((t) => t.month === month) : undefined;
  const daysInMonth = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  const dayReached = Number(to.slice(8, 10));
  const targetPct = target ? pct(net, target.amount) : 0;
  const pace = target && dayReached < daysInMonth ? (net / dayReached) * daysInMonth : null;
  const monthName = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

  // Margin at average purchase cost
  const margin = cur.costedValue ? pct(cur.costedValue - cur.cost, cur.costedValue) : null;
  const prevMargin = prev.costedValue ? pct(prev.costedValue - prev.cost, prev.costedValue) : null;
  const counterMargin = cur.counterCostedValue ? pct(cur.counterCostedValue - cur.counterCost, cur.counterCostedValue) : null;
  const dealerMargin = cur.dealerCostedValue ? pct(cur.dealerCostedValue - cur.dealerCost, cur.dealerCostedValue) : null;

  // Dealer discount and collections
  const discRate = pct(cur.dealerDiscount, cur.dealerListValue);
  const prevDiscRate = pct(prev.dealerDiscount, prev.dealerListValue);
  const paidAtTill = d.payments.cash + d.payments.card + d.payments.cheque;
  const creditSales = Math.max(0, cur.sales - paidAtTill);
  const owed = d.ageing.reduce((s, a) => s + a.amount, 0);
  const owedOld = d.ageing.filter((a) => a.band > 0).reduce((s, a) => s + a.amount, 0);
  const owingCustomers = Math.max(0, ...d.ageing.map((a) => a.customers));

  // Weekday reading
  const days = d.weekdays.filter((w) => w.days > 0);
  const busiest = days.reduce<(typeof days)[number] | null>((m, x) => (!m || x.avgSales > m.avgSales ? x : m), null);
  const quietest = days.reduce<(typeof days)[number] | null>((m, x) => (!m || x.avgSales < m.avgSales ? x : m), null);

  const dealerBills = d.bySeries.filter((s) => s.dealer).reduce((s, x) => s + x.bills, 0);
  const risers = d.movers.filter((m) => m.delta > 0);
  const fallers = d.movers.filter((m) => m.delta < 0).sort((a, b) => a.delta - b.delta);
  const moverMax = Math.max(...d.movers.map((m) => Math.abs(m.delta)), 1);
  const belowCostItems = d.belowCost[0]?.items ?? 0;
  const belowCostTotal = d.belowCost[0]?.totalLoss ?? 0;
  const attentionCount = d.restock.length + d.belowCost.length + d.stockChecks.length;

  return (
    <DashboardMotion>
      {/* Monsoon Slate Executive Trading Banner */}
      <header className="dash-hero mb-5 p-5 sm:p-6">
        <div className="dash-rim-beam" aria-hidden />
        <div className="dash-hero-grid" aria-hidden />
        <div className="dash-hero-aura" aria-hidden />

        <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-stretch lg:justify-between">
          <div className="min-w-0">
            <div data-public className="mb-2.5 inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1 text-[0.72rem] font-medium text-[#d7ebe0] backdrop-blur-xs">
              <span className="dev-beacon text-[#7fe0a5]" aria-hidden />
              Trading pulse &middot; BUSY data through <strong className="font-semibold text-white">{date(data.last)}</strong>
            </div>
            <h1 className="font-display text-[1.7rem] font-bold leading-tight tracking-tight text-white md:text-[2rem]">
              Dashboard
            </h1>
            <p className="mt-1.5 max-w-[66ch] text-sm leading-relaxed text-[#bdd0c9]">
              Sales, margin, stock and money owed across counter &amp; dealer channels for the period below.
            </p>
          </div>

          <div className="flex flex-col gap-3 lg:items-end lg:justify-between">
            <div className="no-print flex flex-wrap items-center gap-2 lg:justify-end">
              <DashboardClock />
              <NotificationCenterTrigger variant="hero" initialCount={hazardCount} />
            </div>
            <nav data-public aria-label="Dashboard sections" className="no-print flex flex-wrap items-center gap-1.5 lg:justify-end">
            <a
              href="#trend"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-[#d9ebe2] transition-colors hover:border-[#7fe0a5]/45 hover:bg-white/[0.12] hover:text-white"
            >
              <BarChart3 size={13} className="text-[#8ad7a9]" aria-hidden />
              Channel trend
            </a>
            <a
              href="#cashflow"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-[#d9ebe2] transition-colors hover:border-[#7fe0a5]/45 hover:bg-white/[0.12] hover:text-white"
            >
              <Wallet size={13} className="text-[#5eead4]" aria-hidden />
              Cash &amp; credit
            </a>
            <a
              href="#rankings"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-[#d9ebe2] transition-colors hover:border-[#7fe0a5]/45 hover:bg-white/[0.12] hover:text-white"
            >
              <Trophy size={13} className="text-[#ffd07a]" aria-hidden />
              Top performers
            </a>
            {showHazardZone && hazardData && (
              <a
                href="#stock-hazard"
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  hazardCount > 0 || hazardData.summary.itemCount > 0
                    ? "border-[#f87171]/55 bg-[#b42318]/45 text-[#fef08a] hover:bg-[#b42318]/65"
                    : "border-white/12 bg-white/[0.06] text-[#d9ebe2] hover:border-[#7fe0a5]/45 hover:bg-white/[0.12] hover:text-white"
                }`}
              >
                <Siren size={13} className={hazardCount > 0 ? "animate-pulse text-[#fde047]" : "text-[#8ad7a9]"} aria-hidden />
                Stock hazard
                {(hazardCount > 0 || hazardData.summary.itemCount > 0) && (
                  <span className="tnum rounded-full bg-[#fde047] px-1.5 py-0.25 text-[0.65rem] font-extrabold text-[#1c1008]">
                    {hazardCount > 0 ? hazardCount : hazardData.summary.itemCount}
                  </span>
                )}
              </a>
            )}
            <a
              href="#attention"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-[#d9ebe2] transition-colors hover:border-[#ffbe6b]/55 hover:bg-white/[0.12] hover:text-white"
            >
              <TriangleAlert size={13} className={attentionCount > 0 ? "text-[#ffbe6b]" : "text-[#8ad7a9]"} aria-hidden />
              Attention
              {attentionCount > 0 && (
                <span className="tnum rounded-full bg-[#e07b12]/35 px-1.5 py-0.25 text-[0.65rem] font-bold text-[#ffe0b2]">
                  {attentionCount}
                </span>
              )}
            </a>
            {canSales && (
              <>
                <Link
                  href="/close-day"
                  className="inline-flex items-center gap-1 rounded-full border border-[#7fe0a5]/35 bg-[#1f6b47]/45 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1f6b47]/65"
                >
                  Close day
                  <ArrowUpRight size={13} aria-hidden />
                </Link>
                <Link
                  href={hrefWith("/sales", range)}
                  className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.08] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/[0.15]"
                >
                  Open sales
                  <ArrowUpRight size={13} aria-hidden />
                </Link>
              </>
            )}
            {(canItems || canAccess(user, "vouchers")) && (
              <Link
                href="/suppliers/reorder"
                className="inline-flex items-center gap-1 rounded-full border border-[#ffd07a]/35 bg-[#7a4b0b]/45 px-3 py-1.5 text-xs font-semibold text-[#ffe8b3] transition-colors hover:bg-[#7a4b0b]/65"
              >
                Auto-reorder
                <ArrowUpRight size={13} aria-hidden />
              </Link>
            )}
            </nav>
          </div>
        </div>
      </header>

      {/* Special Stock Hazard Warning Zone — highlights products sold under negative stock */}
      {showHazardZone && hazardData && (
        <DashboardHazardZone
          incidents={hazardIncidents}
          summary={hazardData.summary}
          worstItem={
            hazardData.worstItem
              ? {
                  ...hazardData.worstItem,
                  unit: hazardData.worstItem.unit || "units",
                }
              : null
          }
          windowDays={hazardData.windowDays}
          sinceDay={hazardData.sinceDay}
          minDeficit={settings.negativeStockAlerts.minDeficit}
          alarmEnabled={settings.negativeStockAlerts.enabled && !viewing}
          alarmMode={settings.negativeStockAlerts.alarmMode}
          intervalSeconds={settings.negativeStockAlerts.intervalSeconds}
          isAdmin={user.role === "admin"}
          canItems={canItems}
          canSales={canSales}
          archivedYearLabel={viewing?.label ?? null}
        />
      )}

      {/* Above the date filter on purpose: the briefing always covers the last 30 days, whatever dates are picked below. */}
      <AiInsights isAdmin={user.role === "admin"} />

      <PeriodSection
        basePath="/dashboard"
        sp={sp}
        range={range}
        span={data}
        compare={{ from: d.prevFrom, to: d.prevTo }}
        monthly={monthly}
        tradingBefore={tradingBefore}
        tradingAfter={tradingAfter}
      />

      {/* Flagship Headline Net Sales + 6 Sculpted KPI Bento Cards */}
      <div className="mb-6 grid gap-5 xl:grid-cols-12">
        <section data-dash-kpi className="dash-net-card xl:col-span-5">
          <div className="dash-net-rim" aria-hidden />
          <div className="px-5 pt-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="grid size-7 place-items-center rounded-lg bg-brand-soft text-brand-strong">
                  <TrendingUp size={15} aria-hidden />
                </span>
                <h2 className="font-display text-sm font-semibold text-ink-2">Net sales, after returns</h2>
              </div>
              <Delta cur={net} prev={prevNet} />
            </div>

            <div data-sensitive className="tnum mt-3 font-display text-[3.1rem] font-bold leading-none tracking-tight text-ink sm:text-[3.4rem]">
              {compact(net)}
            </div>
            <div data-sensitive className="tnum mt-2 text-xs text-ink-3">
              <strong className="font-semibold text-ink-2">LKR {money(net)}</strong> from {int(cur.bills)} bills &middot; {compact(cur.salesReturns)} returned
            </div>

            {target && (
              <div className="mt-4 rounded-xl border border-brand/20 bg-brand-soft/30 p-3">
                <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-brand-strong">{monthName} target</span>
                  <span data-sensitive className="tnum font-bold text-ink">
                    {pctText(targetPct)}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-white/90 dark:bg-surface/85" role="img" aria-label={`${pctText(targetPct)} of the ${monthName} target`}>
                  <div
                    className="h-2 rounded-full bg-gradient-to-r from-[#15523a] via-[#2b8759] to-[#7bb752]"
                    style={{ width: `${Math.min(100, targetPct)}%` }}
                  />
                </div>
                <p data-sensitive className="mt-1.5 text-xs text-ink-2">
                  Target {compact(target.amount)}
                  {pace !== null && (
                    <>
                      {" "}
                      &middot; on pace for{" "}
                      <span className={`font-semibold ${pace >= target.amount ? "text-brand-strong" : "text-coconut-ink"}`}>
                        {compact(pace)}
                      </span>{" "}
                      ({pctText(pct(pace, target.amount))})
                    </>
                  )}
                </p>
              </div>
            )}
          </div>

          <div data-sensitive className="mt-3 px-3">
            <Sparkline data={d.daily} />
          </div>

          {bestDay && (
            <p data-sensitive className="px-5 text-xs text-ink-3">
              Best day <span className="font-medium text-ink-2">{date(bestDay.day)}</span>:{" "}
              <span className="tnum font-semibold text-ink">{money(bestDay.sales)}</span> from {int(bestDay.bills)} bills.
            </p>
          )}

          {/* Recessed Counter vs Dealer Split Footer */}
          <div className="mt-auto border-t border-rule/80 bg-[#f7faf6] px-5 pb-4 pt-4 dark:bg-sunken/45">
            <div
              className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-sunken"
              role="img"
              aria-label={`Counter ${pctText(pct(counterSales, channelTotal))}, dealers ${pctText(pct(dealerSales, channelTotal))}`}
            >
              <div className="rounded-l-full" style={{ width: `${pct(counterSales, channelTotal)}%`, background: SERIES.counter }} />
              <div className="rounded-r-full" style={{ width: `${pct(dealerSales, channelTotal)}%`, background: SERIES.dealer }} />
            </div>

            <dl className="mt-3.5 grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl border border-rule/75 bg-surface px-3 py-2.5">
                <dt className="flex items-center gap-1.5 text-xs font-medium text-ink-3">
                  <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: SERIES.counter }} /> Counter (walk-in)
                </dt>
                <dd data-sensitive className="tnum mt-1 font-display text-base font-bold text-ink">
                  {compact(counterSales)}{" "}
                  <span className="text-xs font-semibold text-brand-strong">{pctText(pct(counterSales, channelTotal))}</span>
                </dd>
                {cur.looseValue > 0 && (
                  <dd data-sensitive className="mt-0.5 text-[0.7rem] text-ink-3">
                    {compact(cur.looseValue)} sold loose
                  </dd>
                )}
              </div>

              <div className="rounded-xl border border-rule/75 bg-surface px-3 py-2.5">
                <dt className="flex items-center gap-1.5 text-xs font-medium text-ink-3">
                  <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: SERIES.dealer }} /> Dealers (wholesale)
                </dt>
                <dd data-sensitive className="tnum mt-1 font-display text-base font-bold text-ink">
                  {compact(dealerSales)}{" "}
                  <span className="text-xs font-semibold text-coconut-ink">{pctText(pct(dealerSales, channelTotal))}</span>
                </dd>
                <dd data-sensitive className="mt-0.5 text-[0.7rem] text-ink-3">
                  {int(dealerBills)} bills &middot; avg {compact(dealerBills ? dealerSales / dealerBills : 0)}
                </dd>
              </div>
            </dl>
          </div>
        </section>

        <div className="grid grid-cols-1 gap-3 xs:grid-cols-2 lg:grid-cols-3 xl:col-span-7 xl:grid-cols-2 2xl:grid-cols-3">
          <Tile
            label="Gross margin (estimate)"
            icon={<Percent size={14} />}
            iconClass={margin !== null && margin < 0 ? "bg-danger-soft text-danger" : "bg-brand-soft text-brand-strong"}
            value={margin === null ? "–" : pctText(margin)}
            tone={margin !== null && margin < 0 ? "danger" : undefined}
            delta={margin !== null && prevMargin !== null ? <Delta cur={margin} prev={prevMargin} points /> : undefined}
            note={
              margin === null ? (
                "No purchase costs to compare with"
              ) : (
                <>
                  {compact(Math.abs(cur.costedValue - cur.cost))} {cur.costedValue >= cur.cost ? "over" : "below"} average cost.{" "}
                  {counterMargin !== null && dealerMargin !== null && (
                    <>
                      Counter <span className={counterMargin < 0 ? "font-medium text-danger" : undefined}>{pctText(counterMargin)}</span>, dealers {pctText(dealerMargin)}.
                    </>
                  )}
                </>
              )
            }
          />
          <Tile
            label="Dealer discounts given"
            icon={<Tags size={14} />}
            iconClass="bg-coconut-soft text-coconut-ink"
            value={compact(cur.dealerDiscount)}
            delta={<Delta cur={discRate} prev={prevDiscRate} points upIsGood={false} />}
            note={`${pctText(discRate)} off list price on average`}
            href={canAccess(user, "reports") ? hrefWith("/reports/customer-discounts", range) : undefined}
          />
          <Tile
            label="Collected from customers"
            icon={<Wallet size={14} />}
            iconClass="bg-credit-soft text-credit"
            value={compact(cur.receipts)}
            delta={<Delta cur={cur.receipts} prev={prev.receipts} />}
            note={creditSales ? `${pctText(pct(cur.receipts, creditSales))} of the ${compact(creditSales)} sold on credit` : "No credit sales"}
          />
          <Tile
            label="Owed by customers now"
            icon={<Hourglass size={14} />}
            iconClass="bg-coconut-soft text-coconut-ink"
            value={compact(owed)}
            note={owed ? `${pctText(pct(owedOld, owed))} is over 30 days old, across ${int(owingCustomers)} customers` : "Nothing owed"}
            href={canCustomers ? "/customers?balance=owing&sort=balance&dir=asc" : undefined}
          />
          <Tile
            label="Bills"
            icon={<Receipt size={14} />}
            iconClass="bg-sunken text-ink-2"
            value={int(cur.bills)}
            delta={<Delta cur={cur.bills} prev={prev.bills} />}
            note={`Average bill ${money(cur.bills ? cur.sales / cur.bills : 0)}, ${int(cur.tradingDays ? cur.bills / cur.tradingDays : 0)} a day`}
          />
          <Tile
            label="Customers who bought"
            icon={<Users size={14} />}
            iconClass="bg-brand-soft/80 text-brand-strong"
            value={int(cur.customers)}
            delta={<Delta cur={cur.customers} prev={prev.customers} />}
            note={d.newCustomers ? `${int(d.newCustomers)} bought for the first time` : "No first-time customers"}
          />
        </div>
      </div>

      {/* Chapter 1: Trend + weekdays */}
      <div id="trend" className="scroll-mt-20">
        <div className="dash-chapter">Channel performance &amp; trading rhythm</div>
        <div className="mb-6 grid gap-5 xl:grid-cols-12">
          <DashCard title="Sales by channel" icon={<BarChart3 size={15} />} className="xl:col-span-8">
            <div className="pt-3">{d.trend.length ? <SalesTrend data={d.trend} grain={d.grain} /> : <p className="px-4 py-16 text-center text-ink-3">No sales in this period.</p>}</div>
            {dealerSales > 0 && (
              <Insight>
                Dealers brought {pctText(pct(dealerSales, channelTotal))} of sales from {int(dealerBills)} of the {int(cur.bills)} bills. Counter sales averaged{" "}
                {compact(cur.tradingDays ? counterSales / cur.tradingDays : 0)} a trading day.
              </Insight>
            )}
          </DashCard>

          <DashCard title="Busiest days" aside="average per trading day" icon={<CalendarDays size={15} />} iconClass="bg-credit-soft text-credit" className="xl:col-span-4">
            <div className="pt-3">
              <WeekdayBars data={d.weekdays} />
            </div>
            {busiest && quietest && busiest.dow !== quietest.dow && (
              <Insight>
                {DOW_LONG[busiest.dow]} are busiest at {compact(busiest.avgSales)} a day, {pctText(pct(busiest.avgSales - quietest.avgSales, quietest.avgSales))} more than{" "}
                {DOW_LONG[quietest.dow]} ({compact(quietest.avgSales)}).
              </Insight>
            )}
          </DashCard>
        </div>
      </div>

      {/* Chapter 2: Money in and out */}
      <div id="cashflow" className="scroll-mt-20">
        <div className="dash-chapter">Receivables, collections &amp; counters</div>
        <div className="mb-6 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          <DashCard title="Owed by customers, by age" aside="as of today" icon={<Hourglass size={15} />} iconClass="bg-coconut-soft text-coconut-ink">
            {owed ? (
              <>
                <MeterList
                  rows={AGE_BANDS.map((b, i) => {
                    const a = d.ageing.find((x) => x.band === i);
                    return { label: b.label, value: a?.amount ?? 0, color: b.color, note: a ? `${int(a.customers)} customer${a.customers === 1 ? "" : "s"}` : undefined };
                  })}
                />
                <Insight>
                  Each customer&rsquo;s balance is matched to their latest bills first, because most receipts are entered on account rather than against a bill.
                </Insight>
              </>
            ) : (
              <p className="px-4 py-12 text-center text-ink-3">No customer owes anything.</p>
            )}
          </DashCard>

          <DashCard title="How customers paid" aside="this period" icon={<CreditCard size={15} />} iconClass="bg-credit-soft text-credit">
            <MeterList
              rows={[
                { label: "Cash", value: d.payments.cash },
                { label: "Card", value: d.payments.card },
                { label: "Cheque", value: d.payments.cheque },
                { label: "On account (credit)", value: creditSales, color: SERIES.dealer },
              ].filter((r) => r.value >= 0.005)}
            />
          </DashCard>

          <DashCard title="Sales by counter" aside="this period" icon={<Store size={15} />} iconClass="bg-brand-soft text-brand-strong">
            <MeterList
              rows={d.bySeries.map((s) => ({
                label: s.series.replace(/^\d{2}/, ""),
                value: s.amount,
                color: s.dealer ? SERIES.dealer : SERIES.counter,
                note: `${int(s.bills)} bills, avg ${compact(s.bills ? s.amount / s.bills : 0)}`,
              }))}
            />
          </DashCard>
        </div>
      </div>

      {/* Chapter 3: Products and customers */}
      <div id="rankings" className="scroll-mt-20">
        <div className="dash-chapter">Top performers</div>
        <div className="mb-6 grid gap-5 xl:grid-cols-12 xl:items-start">
          <DashCard
            title="Best-selling items"
            icon={<Trophy size={15} />}
            iconClass="bg-coconut-soft text-coconut-ink"
            className="xl:col-span-8"
            aside={<RankSwitch label="Rank items by" param="items" value={itemRank} sp={sp} options={[["amount", "By value"], ["qty", "By quantity"]]} />}
          >
            <div className="overflow-x-auto">
              <table className="ledger">
                <thead>
                  <tr>
                    <NoHead />
                    <th>Item</th>
                    <th className="num">Qty sold</th>
                    <th className="num">Sales</th>
                    <th className="num">Margin</th>
                  </tr>
                </thead>
                <tbody>
                  {d.topItems.map((i, idx) => {
                    const m = i.cost && i.costedAmount ? pct(i.costedAmount - i.cost, i.costedAmount) : null;
                    return (
                      <tr key={i.code}>
                        <RankBadge n={idx + 1} />
                        <td>
                          {canItems ? (
                            <Link href={hrefWith(`/items/${i.code}`, range)} className="-my-1.5 inline-block py-1.5 font-medium">
                              {i.name}
                            </Link>
                          ) : (
                            <span className="font-medium text-ink">{i.name}</span>
                          )}
                        </td>
                        <td className="num whitespace-nowrap">
                          {qty(i.qty)} <span className="text-xs text-ink-3">{i.unit}</span>
                        </td>
                        <td className="num font-semibold text-ink">{money(i.amount)}</td>
                        <td className="num">
                          {m === null ? (
                            <span className="text-ink-3">–</span>
                          ) : (
                            <Tag tone={m < 0 ? "red" : m < 3 ? "amber" : "green"}>{pctText(m)}</Tag>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </DashCard>

          <DashCard
            title="Top customers"
            icon={<Users size={15} />}
            iconClass="bg-brand-soft text-brand-strong"
            className="xl:col-span-4"
            aside={<RankSwitch label="Rank customers by" param="cust" value={customerRank} sp={sp} options={[["amount", "By value"], ["bills", "By bills"]]} />}
          >
            <div className="overflow-x-auto">
              <table className="ledger">
                <thead>
                  <tr>
                    <NoHead />
                    <th>Customer</th>
                    <th className="num">Sales</th>
                  </tr>
                </thead>
                <tbody>
                  {d.topCustomers.map((c, idx) => (
                    <tr key={c.code}>
                      <RankBadge n={idx + 1} />
                      <td>
                        {canCustomers ? (
                          <Link href={`/customers/${c.code}`} className="-my-1.5 inline-block py-1.5 font-medium">
                            {c.name}
                          </Link>
                        ) : (
                          <span className="font-medium text-ink">{c.name}</span>
                        )}
                        <div className="text-xs text-ink-3">
                          {int(c.bills)} bill{c.bills === 1 ? "" : "s"}
                        </div>
                      </td>
                      <td className="num font-semibold text-ink">{money(c.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="border-t border-rule/80 bg-[#f7faf6] px-4 py-2.5 text-xs text-ink-3 dark:bg-sunken/45">Walk-in cash sales are left out.</p>
          </DashCard>
        </div>
      </div>

      {/* Chapter 4: What needs attention + Stock health */}
      <div id="attention" className="scroll-mt-20">
        <div className="dash-chapter">Attention &amp; stock health</div>
        <div className="mb-5 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          <DashCard title="Rising and falling" aside="vs previous period" icon={<TrendingUp size={15} />}>
            {d.movers.length ? (
              <ul className="divide-y divide-rule/80">
                {[...risers, ...fallers].map((m) => {
                  const up = m.delta > 0;
                  return (
                    <li key={m.code} className="px-4 py-3 transition-colors hover:bg-[#f9fbf8] dark:hover:bg-sunken/55">
                      <div className="flex items-baseline justify-between gap-3 text-[0.8125rem]">
                        <span className="min-w-0 font-medium text-ink">
                          <RowLink href={canItems ? hrefWith(`/items/${m.code}`, range) : null}>{m.name}</RowLink>
                        </span>
                        <span
                          data-sensitive
                          className={`tnum inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-xs font-semibold ${
                            up ? "bg-brand-soft/80 text-brand-strong" : "bg-danger-soft text-danger"
                          }`}
                        >
                          {up ? <ArrowUpRight size={13} aria-hidden /> : <ArrowDownRight size={13} aria-hidden />}
                          {compact(Math.abs(m.delta))}
                        </span>
                      </div>
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sunken">
                          <div className="h-1.5 rounded-full bg-[#a9b3ac]" style={{ width: `${(Math.abs(m.delta) / moverMax) * 100}%` }} />
                        </div>
                        <span data-sensitive className="tnum shrink-0 whitespace-nowrap text-right text-xs text-ink-3">
                          {compact(m.prev)} to {compact(m.cur)}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="px-4 py-12 text-center text-ink-3">No sales to compare.</p>
            )}
          </DashCard>

          <DashCard
            title="Restock soon"
            aside="last 30 days' pace"
            icon={<PackageCheck size={15} />}
            iconClass="bg-coconut-soft text-coconut-ink"
            accent={d.restock.length > 0 ? "amber" : undefined}
          >
            {d.restock.length ? (
              <ul className="divide-y divide-rule/80">
                {d.restock.map((r) => (
                  <li key={r.code} className="flex items-start justify-between gap-3 px-4 py-3 text-[0.8125rem] transition-colors hover:bg-[#f9fbf8] dark:hover:bg-sunken/55">
                    <div className="min-w-0">
                      <div className="min-w-0 font-medium text-ink">
                        <RowLink href={canItems ? `/items/${r.code}` : null}>{r.name}</RowLink>
                      </div>
                      <div data-sensitive className="mt-0.5 text-xs text-ink-3">
                        Sold {qty(r.qty30)} {r.unit} in 30 days, {compact(r.amount30)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      {r.stock <= 0.0005 ? (
                        <Tag tone="red">{r.stock < -0.0005 ? "Below zero" : "Out of stock"}</Tag>
                      ) : (
                        <Tag tone="amber">{r.daysLeft < 1 ? "Under a day" : `${Math.round(r.daysLeft)} day${Math.round(r.daysLeft) === 1 ? "" : "s"} left`}</Tag>
                      )}
                      <div data-sensitive className={`tnum mt-1 text-xs ${r.stock < -0.0005 ? "text-danger" : "text-ink-3"}`}>
                        {qty(r.stock)} {r.unit} in stock
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-12 text-center text-ink-3">Everything selling has at least {d.restockDays} days of stock.</p>
            )}
          </DashCard>

          <DashCard
            title="Selling below cost"
            aside="this period"
            icon={<TriangleAlert size={15} />}
            iconClass={d.belowCost.length > 0 ? "bg-danger-soft text-danger" : "bg-brand-soft text-brand-strong"}
            accent={d.belowCost.length > 0 ? "red" : undefined}
          >
            {d.belowCost.length ? (
              <>
                <ul className="divide-y divide-rule/80">
                  {d.belowCost.map((b) => (
                    <li key={b.code} className="flex items-start justify-between gap-3 px-4 py-3 text-[0.8125rem] transition-colors hover:bg-[#fff9f8] dark:hover:bg-danger-soft/35">
                      <div className="min-w-0">
                        <div className="min-w-0 font-medium text-ink">
                          <RowLink href={canItems ? hrefWith(`/items/${b.code}`, range) : null}>{b.name}</RowLink>
                        </div>
                        <div data-sensitive className="mt-0.5 text-xs text-ink-3">
                          Sold {compact(b.sales)}, cost {compact(b.cost)}
                        </div>
                      </div>
                      <span data-sensitive className="tnum shrink-0 rounded-full bg-danger-soft px-2 py-0.5 text-xs font-semibold text-danger">
                        {signedCompact(-b.loss)}
                      </span>
                    </li>
                  ))}
                </ul>
                <Insight>
                  {int(belowCostItems)} product{belowCostItems === 1 ? "" : "s"} sold for less than their average purchase cost, {compact(belowCostTotal)} short in total. Supplier rebates
                  aren&rsquo;t on purchase bills, so check these against them.
                </Insight>
              </>
            ) : (
              <p className="px-4 py-12 text-center text-ink-3">Nothing sold below its average purchase cost.</p>
            )}
          </DashCard>
        </div>

        <div className="grid gap-5 lg:grid-cols-2">
          <DashCard
            title="Customers gone quiet"
            aside={`bought ${date(d.prevFrom)} to ${date(d.prevTo)}, not since`}
            icon={<UserMinus size={15} />}
            iconClass="bg-sunken text-ink-2"
          >
            {d.quiet.length ? (
              <ul className="divide-y divide-rule/80">
                {d.quiet.map((c) => (
                  <li key={c.code} className="flex items-start justify-between gap-3 px-4 py-3 text-[0.8125rem] transition-colors hover:bg-[#f9fbf8] dark:hover:bg-sunken/55">
                    <div className="min-w-0">
                      <div className="min-w-0 font-medium text-ink">
                        <RowLink href={canCustomers ? `/customers/${c.code}` : null}>{c.name}</RowLink>
                      </div>
                      <div data-sensitive className="mt-0.5 text-xs text-ink-3">
                        Bought {compact(c.prev)} in {int(c.prevBills)} bill{c.prevBills === 1 ? "" : "s"}, last on {date(c.lastBill)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right text-xs">
                      <div className="text-[0.68rem] uppercase tracking-wider text-ink-3">balance</div>
                      <DrCr value={c.balance} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-12 text-center text-ink-3">Everyone who bought last period has bought again.</p>
            )}
          </DashCard>

          <DashCard title="Stock" aside={`as of ${date(d.asOf)}`} icon={<Boxes size={15} />} iconClass="bg-credit-soft text-credit">
            <div className="grid grid-cols-2 gap-3 p-4">
              <Tile
                label="Stock value at purchase price"
                value={compact(d.stock.stockValue)}
                note={`${int(d.stock.items - d.stock.zero - d.stock.negative)} items in stock`}
                href={canItems ? "/items?stock=inStock&sort=value&dir=desc" : undefined}
              />
              <Tile
                label="Slow stock"
                value={compact(d.stock.slowValue)}
                note={`${int(d.stock.slowItems)} items in stock, not sold for ${d.slowDays} days`}
                href={canItems ? "/items?stock=inStock&sold=notSold90&sort=value&dir=desc" : undefined}
              />
              <Tile
                label="Out of stock"
                value={int(d.stock.zero)}
                note="items with no stock"
                href={canItems ? "/items?stock=zero&sort=lastSale&dir=desc" : undefined}
              />
              <Tile
                label="Below zero"
                value={int(d.stock.negative)}
                tone={d.stock.negative > 0 ? "danger" : undefined}
                note="more sold than BUSY shows as received"
                href={canItems ? "/items?stock=negative&sort=stock&dir=asc" : undefined}
              />
            </div>

            {d.stockChecks.length > 0 && (
              <div className="border-t border-rule/80 bg-[#fffaf5] dark:bg-coconut-soft/30">
                <h3 className="flex items-center gap-2 px-4 pt-3.5 text-xs font-bold uppercase tracking-wider text-coconut-ink">
                  <TriangleAlert size={13} aria-hidden />
                  Stock records to fix in BUSY
                </h3>
                <ul className="divide-y divide-rule/75">
                  {d.stockChecks.map((s) => (
                    <li key={s.code} className="flex items-start justify-between gap-3 px-4 py-3 text-[0.8125rem]">
                      <div className="min-w-0">
                        <div className="min-w-0 font-medium text-ink">
                          <RowLink href={canItems ? `/items/${s.code}` : null}>{s.name}</RowLink>
                        </div>
                        <div data-sensitive className="mt-0.5 text-xs text-ink-3">
                          {s.stockError !== null ? (
                            <>
                              {q1(Math.abs(s.entered))} {s.altUnit} sold loose were taken off as {q1(Math.abs(s.recorded))} {s.unit}; at {q1(s.conv)} {s.altUnit} a {s.unit} that is{" "}
                              {q1(Math.abs(s.entered) / s.conv)}.
                            </>
                          ) : (
                            <>
                              Conversion is set as 1 {s.unit} = {qty(s.conv)} {s.altUnit}, so {q1(Math.abs(s.entered))} {s.altUnit} sold loose took {q1(Math.abs(s.recorded))} {s.unit} off stock.
                            </>
                          )}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        {s.stockError !== null ? (
                          <>
                            <Tag tone="red">
                              Shows {q1(Math.abs(s.stockError))} {s.unit} too {s.stockError < 0 ? "low" : "high"}
                            </Tag>
                            {s.errorValue ? (
                              <div data-sensitive className="tnum mt-1 text-xs text-ink-3">
                                {compact(s.errorValue)} at cost
                              </div>
                            ) : null}
                          </>
                        ) : (
                          <Tag tone="amber">Check conversion</Tag>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </DashCard>
        </div>
      </div>

      {/* Editorial Methodology Footnote */}
      <aside className="mt-6 flex items-start gap-3 rounded-xl border border-rule/80 bg-surface/85 px-4 py-3 text-xs leading-relaxed text-ink-3">
        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-sunken text-ink-2">
          <Info size={14} aria-hidden />
        </span>
        <p>
          Margins use each item&rsquo;s average purchase cost from this year&rsquo;s purchase bills, or its purchase price in BUSY where it hasn&rsquo;t been bought this year. Supplier
          rebates and credit notes aren&rsquo;t on purchase bills, so real margins are likely higher. Dealer sales are bills on the series chosen in Settings (WHOLE SALE unless changed); all other bills are counter sales.
        </p>
      </aside>
    </DashboardMotion>
  );
}
