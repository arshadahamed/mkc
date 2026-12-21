import Link from "next/link";
import type { Metadata } from "next";
import type { CSSProperties, ReactNode } from "react";
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Boxes,
  CalendarRange,
  CircleAlert,
  CircleCheck,
  Clock,
  Compass,
  Eye,
  Flame,
  Gauge,
  Layers,
  Package,
  Percent,
  PhoneCall,
  RotateCcw,
  ShieldCheck,
  ShoppingBasket,
  Sparkles,
  Store,
  Target,
  TrendingDown,
  TrendingUp,
  Truck,
  Users,
  Wallet,
} from "lucide-react";
import { canAccess, requireUser } from "@/lib/auth/session";
import { dateRange, str, tradingDayNear, type SearchParams } from "@/lib/queries/common";
import { getAnalysisRaw } from "@/lib/queries/analysis";
import { getMarketBasketAnalysis } from "@/lib/queries/market-basket";
import { getSeasonalPlanner } from "@/lib/queries/seasonal";
import { monthlyTotals } from "@/lib/queries/reports";
import { buildAnalysis, type Analysis, type Finding, type Segment, type SupplierTier } from "@/lib/analysis";
import { getSettings } from "@/lib/store";
import { AGE_RAMP, SERIES } from "@/lib/chart-colors";
import { Empty, NoCell, NoHead, Tag } from "@/components/ui";
import { PeriodSection } from "@/components/period-picker";
import { InfoTip } from "@/components/tip";
import { PrintButton } from "@/components/print-button";
import { AdminSurfaceMotion } from "@/components/admin/admin-surface-motion";
import { AnalysisSectionNav, type AnalysisNavItem } from "@/components/analysis-section-nav";
import { ConcentrationCurve, DiscountBands, DiscountTrend, SeasonChart, TradingDayChart } from "@/components/analysis-charts";
import { StrategicPlaybook } from "@/components/analysis-strategy";
import { AnalysisMarketBasket } from "@/components/analysis-market-basket";
import { AnalysisSeasonalSection } from "@/components/analysis-seasonal";
import { discountTone } from "@/components/discount-cells";
import { compact, date, int, money, qty } from "@/lib/format";

export const metadata: Metadata = { title: "Analysis" };

const pct = (n: number | null | undefined, digits = 1) =>
  n === null || n === undefined || !Number.isFinite(n) ? "–" : `${n.toFixed(digits)}%`;
const change = (a: number, b: number) => (b ? ((a - b) / Math.abs(b)) * 100 : null);

function Delta({
  now,
  before,
  invert = false,
  points = false,
  hasBefore = true,
  onDark = false,
}: {
  now: number;
  before: number;
  invert?: boolean;
  points?: boolean;
  hasBefore?: boolean;
  onDark?: boolean;
}) {
  if (!hasBefore) return null;
  const d = points ? now - before : change(now, before);
  if (d === null || !Number.isFinite(d) || Math.abs(d) < 0.05) {
    return (
      <span
        className={`rounded-full px-2 py-0.5 text-[0.68rem] font-medium ${
          onDark ? "bg-white/10 text-[#b8cbc5]" : "bg-sunken text-ink-3"
        }`}
      >
        flat
      </span>
    );
  }
  const good = invert ? d < 0 : d > 0;
  const tone = onDark
    ? good
      ? "bg-[#1f6b47]/45 text-[#a7f3d0] border border-[#7fe0a5]/30"
      : "bg-[#b42318]/35 text-[#fecaca] border border-[#fca5a5]/30"
    : good
      ? "bg-brand-soft text-brand-strong"
      : "bg-danger-soft text-danger";
  return (
    <span className={`tnum inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 text-[0.68rem] font-bold ${tone}`}>
      {d > 0 ? "▲" : "▼"} {Math.abs(d).toFixed(1)}
      {points ? " pts" : "%"}
    </span>
  );
}

function Stat({
  label,
  tip,
  value,
  note,
  delta,
  tone,
}: {
  label: string;
  tip?: string;
  value: ReactNode;
  note?: ReactNode;
  delta?: ReactNode;
  tone?: "emerald" | "amber" | "danger" | "teal";
}) {
  return (
    <div data-admin-spot data-tone={tone} className="anl-kpi min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-1.5 text-xs text-ink-3">
        <span className="inline-flex items-center gap-1 font-medium leading-snug">
          {label}
          {tip && <InfoTip text={tip} />}
        </span>
        {delta}
      </div>
      <div
        data-sensitive
        className={`tnum mt-2 truncate font-display text-[1.45rem] font-bold leading-tight tracking-tight ${
          tone === "danger"
            ? "text-danger"
            : tone === "amber"
              ? "text-coconut-ink"
              : tone === "teal"
                ? "text-credit"
                : "text-ink"
        }`}
      >
        {value}
      </div>
      {note && (
        <div data-sensitive className="mt-1 truncate text-xs text-ink-3">
          {note}
        </div>
      )}
    </div>
  );
}

function BentoGrid({ children, cols = 3 }: { children: ReactNode; cols?: 2 | 3 | 4 | 6 }) {
  const cls = {
    2: "grid-cols-1 sm:grid-cols-2",
    3: "grid-cols-1 sm:grid-cols-3",
    4: "grid-cols-2 lg:grid-cols-4",
    6: "grid-cols-2 sm:grid-cols-3 2xl:grid-cols-6",
  }[cols];
  return <div className={`grid gap-3 ${cls}`}>{children}</div>;
}

function Card({
  title,
  aside,
  icon,
  children,
  className = "",
}: {
  title: ReactNode;
  aside?: ReactNode;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`anl-card -mx-4 sm:mx-0 ${className}`}>
      <header className="anl-card-head">
        <div className="flex min-w-0 items-center gap-2.5">
          {icon && (
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-brand-soft/80 text-brand-strong ring-1 ring-brand/15">
              {icon}
            </span>
          )}
          <h3 className="min-w-0 font-display text-[0.95rem] font-bold leading-snug text-ink">{title}</h3>
        </div>
        {aside && (
          <span className="rounded-full border border-rule bg-surface px-2.5 py-0.5 text-[0.7rem] font-medium text-ink-3">
            {aside}
          </span>
        )}
      </header>
      {children}
    </section>
  );
}

function Section({
  id,
  chapter,
  icon,
  title,
  lead,
  children,
}: {
  id: string;
  chapter: string;
  icon: ReactNode;
  title: string;
  lead: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="mt-10 scroll-mt-32" data-admin-reveal>
      <div className="anl-sec-head">
        <span className="anl-sec-badge" aria-hidden>
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="tnum rounded-md bg-sunken px-1.5 py-0.5 font-mono text-[0.66rem] font-bold tracking-wider text-ink-3">
              {chapter}
            </span>
            <h2 className="font-display text-xl font-bold tracking-tight text-ink sm:text-[1.35rem]">{title}</h2>
          </div>
          <p className="mt-1 max-w-[78ch] text-sm leading-relaxed text-ink-3">{lead}</p>
        </div>
      </div>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

function Table({ head, children }: { head: ReactNode; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="ledger">
        <thead>
          <tr>
            <NoHead />
            {head}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** Smooth gradient bar for share-of-sales inside tables. */
function ShareBar({ share, color = SERIES.counter }: { share: number; color?: string }) {
  return (
    <span className="inline-flex w-full min-w-24 items-center gap-2">
      <span className="h-2 flex-1 overflow-hidden rounded-full bg-sunken">
        <span
          className="block h-full rounded-full"
          style={{ width: `${Math.min(100, Math.max(2, share))}%`, background: color }}
        />
      </span>
      <span className="tnum w-11 text-right text-xs font-medium text-ink-2">{pct(share)}</span>
    </span>
  );
}

const FINDING = {
  good: { Icon: CircleCheck, cls: "bg-brand-soft text-brand-strong", pill: "bg-brand-soft text-brand-strong", label: "Healthy" },
  watch: { Icon: Eye, cls: "bg-coconut-soft text-coconut-ink", pill: "bg-coconut-soft text-coconut-ink", label: "Watch" },
  act: { Icon: CircleAlert, cls: "bg-danger-soft text-danger", pill: "bg-danger-soft text-danger", label: "Act now" },
} as const;

function FindingsDeck({ items }: { items: Finding[] }) {
  const order = { act: 0, watch: 1, good: 2 } as const;
  const sorted = [...items].sort((a, b) => order[a.tone] - order[b.tone]);
  const actCount = items.filter((i) => i.tone === "act").length;
  const watchCount = items.filter((i) => i.tone === "watch").length;
  const goodCount = items.filter((i) => i.tone === "good").length;

  return (
    <section id="findings" className="scroll-mt-32" data-admin-reveal>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-xl bg-brand-soft text-brand-strong ring-1 ring-brand/20">
            <Sparkles size={15} aria-hidden />
          </span>
          <div>
            <h2 className="font-display text-lg font-bold leading-tight text-ink">Key findings</h2>
            <p className="text-xs text-ink-3">Automated signals pulled straight from your sales, margins, receivables &amp; stock</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[0.7rem] font-semibold">
          {actCount > 0 && <Tag tone="red">{actCount} act now</Tag>}
          {watchCount > 0 && <Tag tone="amber">{watchCount} watch</Tag>}
          {goodCount > 0 && <Tag tone="green">{goodCount} healthy</Tag>}
        </div>
      </div>

      {sorted.length ? (
        <div className="grid gap-3 md:grid-cols-2">
          {sorted.map((f, i) => {
            const t = FINDING[f.tone];
            return (
              <a key={i} href={f.href} data-tone={f.tone} className="anl-finding-card group">
                <span className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl ${t.cls}`} aria-hidden>
                  <t.Icon size={16} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="mb-1 flex items-center gap-2">
                    <span className={`inline-flex rounded-full px-2 py-px text-[0.65rem] font-bold uppercase tracking-wider ${t.pill}`}>
                      {t.label}
                    </span>
                  </span>
                  <span className="block text-[0.84rem] leading-snug text-ink-2 group-hover:text-ink">{f.text}</span>
                </span>
                <ArrowUpRight
                  size={15}
                  className="mt-1 shrink-0 text-ink-3/60 transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-ink"
                  aria-hidden
                />
              </a>
            );
          })}
        </div>
      ) : (
        <div className="anl-card -mx-4 sm:mx-0">
          <Empty>Not enough sales in these dates to say much. Try a longer period.</Empty>
        </div>
      )}
    </section>
  );
}

const ABC_TONE = { A: "green", B: "amber", C: "grey" } as const;
const ABC_COLOR = { A: "#1f6b47", B: "#e07b12", C: "#64748b" } as const;

const SEG_ACCENT: Record<Segment, string> = {
  best: "#1f6b47",
  loyal: "#0a706b",
  new: "#2563eb",
  slipping: "#e07b12",
  quiet: "#b42318",
  occasional: "#64748b",
};

const STOCK_COLOR: Record<string, string> = {
  dead: "#b42318",
  over: "#d9770f",
  healthy: "#0f7a4c",
  low: "#eda65c",
  out: "#6f3a04",
};

const SUPPLIER_TIER_TONE: Record<SupplierTier, "green" | "amber" | "red" | "teal" | "grey"> = {
  "Core Profit Engine": "green",
  "Volume Driver": "amber",
  "Capital Heavy": "red",
  "High-Margin Growth": "teal",
  "Steady Partner": "grey",
};

/** Specialist takeaway strip placed inside every chapter to translate data into management direction. */
function SpecialistTakeaway({ label = "Specialist takeaway", text }: { label?: string; text: string }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-brand/25 bg-brand-soft/45 px-4 py-3 text-xs leading-relaxed text-ink-2 dark:bg-brand/15">
      <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg bg-brand text-white" aria-hidden>
        <Compass size={13} />
      </span>
      <div className="min-w-0 flex-1">
        <span className="mr-1.5 font-display text-[0.72rem] font-bold uppercase tracking-wider text-brand-strong">
          {label}:
        </span>
        <span data-sensitive>{text}</span>
      </div>
    </div>
  );
}

/** Circular executive health gauge (0–100) rendered in crisp SVG without heavy dependencies. */
function HealthGauge({ score, grade, tone }: { score: number; grade: string; tone: "good" | "watch" | "act" }) {
  const r = 42;
  const circ = 2 * Math.PI * r;
  const dash = (Math.max(0, Math.min(100, score)) / 100) * circ;
  const stroke = tone === "good" ? "#1f6b47" : tone === "watch" ? "#e07b12" : "#b42318";
  const badgeCls =
    tone === "good"
      ? "bg-brand-soft text-brand-strong"
      : tone === "watch"
        ? "bg-coconut-soft text-coconut-ink"
        : "bg-danger-soft text-danger";

  return (
    <div className="relative grid size-28 shrink-0 place-items-center">
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden>
        <circle cx="50" cy="50" r={r} fill="none" stroke="var(--color-sunken)" strokeWidth="8.5" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke={stroke}
          strokeWidth="8.5"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circ}`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span data-sensitive className="tnum font-display text-2xl font-extrabold leading-none text-ink">
          {score}
        </span>
        <span className={`mt-1 rounded-full px-2 py-px text-[0.65rem] font-bold ${badgeCls}`}>Grade {grade}</span>
      </div>
    </div>
  );
}

export default async function AnalysisPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser("analysis");
  const sp = await searchParams;
  // Analysis needs a long view: without chosen dates it opens on the financial year so far.
  const picked = Boolean(str(sp, "from") || str(sp, "to"));
  const [range, settings] = await Promise.all([dateRange(sp), getSettings()]);
  const data = range.data;
  const from = picked ? range.from : data.fyStart;
  const to = picked ? range.to : data.last;
  const singleDay = from === to;
  const [raw, basket, seasonal, monthly, tradingBefore, tradingAfter] = await Promise.all([
    getAnalysisRaw(from, to, { dealerSeries: settings.dealerSeries }),
    getMarketBasketAnalysis(from, to, { dealerSeries: settings.dealerSeries }),
    getSeasonalPlanner().catch(() => null),
    monthlyTotals(9).catch(() => ({}) as Record<string, number>),
    singleDay ? tradingDayNear(from, -1, 9).catch(() => null) : Promise.resolve(null),
    singleDay ? tradingDayNear(from, 1, 9).catch(() => null) : Promise.resolve(null),
  ]);
  const a: Analysis = buildAnalysis(raw, {
    restockDays: settings.thresholds.restockDays,
    slowDays: settings.thresholds.slowDays,
    minMarginPct: settings.thresholds.minMarginPct,
  });

  const hasPrev = a.prev.bills > 0;
  const canItems = canAccess(user, "items");
  const canCustomers = canAccess(user, "customers");
  const item = (code: number, name: string) =>
    canItems ? (
      <Link href={`/items/${code}`} className="-my-1.5 inline-block py-1.5 font-medium text-ink hover:text-brand-strong hover:underline">
        {name}
      </Link>
    ) : (
      name
    );
  const cust = (code: number, name: string) =>
    canCustomers ? (
      <Link href={`/customers/${code}`} className="-my-1.5 inline-block py-1.5 font-medium text-ink hover:text-brand-strong hover:underline">
        {name}
      </Link>
    ) : (
      name
    );

  const actCount = a.findings.filter((f) => f.tone === "act").length;
  const watchCount = a.findings.filter((f) => f.tone === "watch").length;
  const urgentStrategyCount = a.strategies.filter((s) => s.priority === "critical" || s.priority === "high").length;
  const over90Share = a.owed.total > 0 ? (a.owed.buckets[3] / a.owed.total) * 100 : 0;

  const navItems: AnalysisNavItem[] = [
    { id: "strategy", label: "Strategy & Health", badge: urgentStrategyCount || undefined, badgeTone: urgentStrategyCount > 0 ? "danger" : "brand" },
    { id: "findings", label: "Key findings", badge: actCount || undefined, badgeTone: "danger" },
    { id: "summary", label: "Summary & Cash" },
    { id: "products", label: "Products", badge: a.lowMarginStars.length || undefined, badgeTone: "amber" },
    { id: "basket", label: "Market Basket", badge: basket.rules.length || undefined, badgeTone: "brand" },
    { id: "suppliers", label: "Suppliers" },
    { id: "discounts", label: "Discounts" },
    { id: "customers", label: "Customers", badge: a.slipping.length || undefined, badgeTone: "amber" },
    { id: "owed", label: "Money owed", badge: a.owed.over90Count || undefined, badgeTone: "danger" },
    { id: "stock", label: "Stock", badge: a.stock.reorderList.length || undefined, badgeTone: "amber" },
    { id: "seasons", label: "Yala / Maha Seasons", badge: seasonal?.stockUpRadar.length || undefined, badgeTone: "amber" },
  ];

  return (
    <AdminSurfaceMotion className="anl-page">
      {/* ==================== MONSOON SLATE BUSINESS INTELLIGENCE HERO ==================== */}
      <header className="anl-hero mb-5 p-5 sm:p-6">
        <div className="anl-rim-beam" aria-hidden />
        <div className="anl-hero-grid" aria-hidden />
        <div className="anl-hero-orbit" aria-hidden />

        <div className="relative z-10 flex flex-col gap-5">
          {/* Top identity & action badges */}
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <div className="mb-2.5 flex flex-wrap items-center gap-2">
                <span
                  data-public
                  className="inline-flex items-center gap-2 rounded-full border border-[#7fe0a5]/30 bg-[#1f6b47]/30 px-3 py-1 text-[0.72rem] font-medium text-[#d7f9e6] backdrop-blur-xs"
                >
                  <Activity size={12} className="text-[#7fe0a5]" aria-hidden />
                  Business Intelligence &middot; {date(from)} &ndash; {date(to)}
                </span>
                <span
                  data-public
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/14 bg-white/[0.06] px-2.5 py-1 text-[0.7rem] font-medium text-[#c5dbd3]"
                >
                  <Clock size={11} aria-hidden />
                  Balances &amp; stock as of {date(a.asOf)}
                </span>
              </div>

              <h1 className="font-display text-[1.75rem] font-bold leading-tight tracking-tight text-white md:text-[2.1rem]">
                Strategic Business Analysis
              </h1>
              <p className="mt-1.5 max-w-[72ch] text-sm leading-relaxed text-[#bdd0c9]">
                Executive health scorecard, channel profitability, working-capital efficiency, and prioritized manager recommendations distilled from live BUSY records.
              </p>
            </div>

            <div className="no-print flex flex-wrap items-center gap-2">
              <a
                href="#strategy"
                className={`inline-flex h-9 items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold backdrop-blur-xs transition-colors ${
                  a.health.tone === "good"
                    ? "border-[#7fe0a5]/40 bg-[#1f6b47]/40 text-[#d7f9e6] hover:bg-[#1f6b47]/60"
                    : a.health.tone === "watch"
                      ? "border-[#ffbe6b]/40 bg-[#e07b12]/25 text-[#ffe0b2] hover:bg-[#e07b12]/40"
                      : "border-[#fca5a5]/45 bg-[#b42318]/40 text-[#fecaca] hover:bg-[#b42318]/60"
                }`}
              >
                <Gauge size={14} aria-hidden />
                <span data-sensitive className="tnum">
                  Health {a.health.score}/100 ({a.health.grade})
                </span>
              </a>
              {actCount > 0 && (
                <a
                  href="#findings"
                  className="inline-flex h-9 items-center gap-2 rounded-xl border border-[#fca5a5]/40 bg-[#b42318]/35 px-3.5 text-xs font-semibold text-[#fecaca] backdrop-blur-xs transition-colors hover:bg-[#b42318]/55 hover:text-white"
                >
                  <span className="dev-beacon text-[#fca5a5]" aria-hidden />
                  {actCount} action {actCount === 1 ? "item" : "items"}
                </a>
              )}
              {watchCount > 0 && (
                <a
                  href="#findings"
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#ffbe6b]/35 bg-[#e07b12]/20 px-3 text-xs font-semibold text-[#ffe0b2] backdrop-blur-xs transition-colors hover:bg-[#e07b12]/35"
                >
                  <Eye size={13} aria-hidden />
                  {watchCount} to watch
                </a>
              )}
              <div className="[&_button]:h-9 [&_button]:rounded-xl [&_button]:border-white/15 [&_button]:bg-white/[0.08] [&_button]:text-white [&_button]:hover:border-[#7fe0a5]/50 [&_button]:hover:bg-white/[0.14]">
                <PrintButton />
              </div>
            </div>
          </div>

          {/* 4 Frosted Hero Executive Spotlight Tiles */}
          <div className="grid grid-cols-1 gap-3 xs:grid-cols-2 xl:grid-cols-4">
            {/* 1. Net Sales */}
            <a href="#summary" data-admin-spot data-admin-hero-item className="anl-hero-tile group">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-xs font-medium text-[#b8cbc5] group-hover:text-white">Net sales</span>
                <Delta hasBefore={hasPrev} now={a.cur.net} before={a.prev.net} onDark />
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold leading-none text-white sm:text-[1.7rem]">
                {compact(a.cur.net)}
              </div>
              <div data-public className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                {int(a.cur.bills)} bills &middot; {int(a.cur.customers)} customers
              </div>
            </a>

            {/* 2. Gross Margin */}
            <a href="#products" data-admin-spot data-admin-hero-item className="anl-hero-tile group">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-xs font-medium text-[#b8cbc5] group-hover:text-white">Gross margin</span>
                <Delta hasBefore={hasPrev} now={a.cur.marginPct} before={a.prev.marginPct} points onDark />
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold leading-none text-[#a7f3d0] sm:text-[1.7rem]">
                {pct(a.cur.marginPct)}
              </div>
              <div data-sensitive className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                {compact(a.cur.margin)} earned &middot; {pct(a.cur.costedShare, 0)} costed
              </div>
            </a>

            {/* 3. Discount Impact */}
            <a href="#discounts" data-admin-spot data-admin-hero-item data-tone="amber" className="anl-hero-tile group">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-xs font-medium text-[#b8cbc5] group-hover:text-white">Discounts given</span>
                <Delta hasBefore={hasPrev} now={a.cur.disc} before={a.prev.disc} invert onDark />
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold leading-none text-[#ffe0b2] sm:text-[1.7rem]">
                {compact(a.cur.disc)}
              </div>
              <div data-sensitive className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                {pct(a.cur.discPct)} of list &middot; dealer {pct(a.cur.dealerDiscPct)}
              </div>
            </a>

            {/* 4. Receivables Watch */}
            <a
              href="#owed"
              data-admin-spot
              data-admin-hero-item
              data-tone={over90Share >= 20 ? "danger" : undefined}
              className="anl-hero-tile group"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-xs font-medium text-[#b8cbc5] group-hover:text-white">Owed by customers</span>
                <Wallet size={14} className={over90Share >= 20 ? "text-[#fca5a5]" : "text-[#5eead4]"} aria-hidden />
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold leading-none text-white sm:text-[1.7rem]">
                {compact(a.owed.total)}
              </div>
              <div data-sensitive className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                {a.owed.buckets[3] > 0.5
                  ? `${compact(a.owed.buckets[3])} over 90d (${a.owed.over90Count})`
                  : `${int(a.owed.debtors)} debtors · ${a.owed.dso !== null ? `${Math.round(a.owed.dso)}d DSO` : "healthy"}`}
              </div>
            </a>
          </div>
        </div>
      </header>

      {/* ==================== PERIOD PICKER ==================== */}
      <PeriodSection
        basePath="/analysis"
        sp={sp}
        range={{ from, to }}
        span={data}
        compare={hasPrev ? { from: raw.prevFrom, to: raw.prevTo } : null}
        monthly={monthly}
        tradingBefore={tradingBefore}
        tradingAfter={tradingAfter}
      />

      {/* ==================== STICKY SCROLL-SPY SECTION RIBBON ==================== */}
      <AnalysisSectionNav items={navItems} />

      {/* ==================== 00 · EXECUTIVE HEALTH & STRATEGIC MANAGER PLAYBOOK ==================== */}
      <section id="strategy" className="mb-10 scroll-mt-32" data-admin-reveal>
        <div className="anl-sec-head">
          <span className="anl-sec-badge" aria-hidden>
            <Compass size={17} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="tnum rounded-md bg-brand-soft px-1.5 py-0.5 font-mono text-[0.66rem] font-bold tracking-wider text-brand-strong">
                ADVISORY
              </span>
              <h2 className="font-display text-xl font-bold tracking-tight text-ink sm:text-[1.35rem]">
                Business Health &amp; Strategic Playbook
              </h2>
            </div>
            <p className="mt-1 max-w-[82ch] text-sm leading-relaxed text-ink-3">
              Weighted 5-pillar diagnostic scorecard, quantified LKR profit &amp; cash opportunity levers, and prioritized action plans tailored to your current trading numbers.
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-4">
          {/* Composite Health Gauge + 5 Strategic Pillars */}
          <div className="grid gap-4 xl:grid-cols-12">
            {/* Composite Health Card */}
            <div className="anl-card -mx-4 flex flex-col justify-between p-5 sm:mx-0 xl:col-span-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-ink-3">
                    <ShieldCheck size={14} className="text-brand-strong" aria-hidden />
                    Executive Health Index
                  </span>
                  <InfoTip text="Weighted score across Profitability (25%), Pricing & Discounts (20%), Cash & Receivables (20%), Inventory & Capital (20%), and Growth & Customers (15%)." />
                </div>

                <div className="mt-4 flex flex-col items-center gap-4 text-center sm:flex-row sm:text-left xl:flex-col xl:text-center 2xl:flex-row 2xl:text-left">
                  <HealthGauge score={a.health.score} grade={a.health.grade} tone={a.health.tone} />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold uppercase tracking-wider text-ink-3">Specialist verdict</div>
                    <p data-sensitive className="mt-1 text-sm font-medium leading-relaxed text-ink">
                      {a.health.verdict}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 border-t border-rule pt-3.5 text-xs">
                <a
                  href={a.health.strongest.href}
                  className="rounded-xl border border-brand/25 bg-brand-soft/45 px-3 py-2 transition-colors hover:border-brand/50"
                >
                  <div className="text-[0.65rem] font-bold uppercase tracking-wider text-brand-strong">Strongest pillar</div>
                  <div className="mt-0.5 truncate font-semibold text-ink">{a.health.strongest.label}</div>
                  <div data-sensitive className="tnum text-[0.72rem] font-bold text-brand-strong">
                    {a.health.strongest.score}/100 ({a.health.strongest.grade})
                  </div>
                </a>
                <a
                  href={a.health.weakest.href}
                  className="rounded-xl border border-coconut/35 bg-coconut-soft/45 px-3 py-2 transition-colors hover:border-coconut/60"
                >
                  <div className="text-[0.65rem] font-bold uppercase tracking-wider text-coconut-ink">Focus first</div>
                  <div className="mt-0.5 truncate font-semibold text-ink">{a.health.weakest.label}</div>
                  <div data-sensitive className="tnum text-[0.72rem] font-bold text-coconut-ink">
                    {a.health.weakest.score}/100 ({a.health.weakest.grade})
                  </div>
                </a>
              </div>
            </div>

            {/* 5 Weighted Strategic Pillar Cards */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:col-span-8 2xl:grid-cols-3">
              {a.health.pillars.map((p) => {
                const barColor =
                  p.tone === "good" ? "var(--color-brand)" : p.tone === "watch" ? "var(--color-coconut)" : "var(--color-danger)";
                const pillTone =
                  p.tone === "good"
                    ? "bg-brand-soft text-brand-strong"
                    : p.tone === "watch"
                      ? "bg-coconut-soft text-coconut-ink"
                      : "bg-danger-soft text-danger";
                return (
                  <a
                    key={p.key}
                    href={p.href}
                    className="group flex min-w-0 flex-col justify-between rounded-2xl border border-rule bg-surface p-4 shadow-2xs transition-all hover:border-brand/45"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-bold leading-snug text-ink group-hover:text-brand-strong">{p.label}</div>
                          <div className="text-[0.68rem] text-ink-3">Weight {p.weight}%</div>
                        </div>
                        <span data-sensitive className={`tnum shrink-0 rounded-full px-2 py-0.5 text-xs font-bold ${pillTone}`}>
                          {p.score} · {p.grade}
                        </span>
                      </div>

                      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-sunken" aria-hidden>
                        <span className="block h-full rounded-full" style={{ width: `${p.score}%`, background: barColor }} />
                      </div>

                      <div data-sensitive className="tnum mt-2 text-xs font-semibold text-ink-2">
                        {p.headline}
                      </div>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-rule/70 pt-2 text-[0.72rem] text-ink-3">
                      <span data-sensitive className="truncate">
                        {p.topLever}
                      </span>
                      <ArrowUpRight size={13} className="shrink-0 opacity-60 group-hover:text-brand-strong group-hover:opacity-100" aria-hidden />
                    </div>
                  </a>
                );
              })}
            </div>
          </div>

          {/* Quantified What-If Financial Opportunity Levers */}
          <Card
            icon={<Target size={14} />}
            title="Quantified Financial Levers (What-If Opportunity)"
            aside={
              <span data-sensitive className="tnum">
                +{compact(a.totalProfitUpside)} profit · +{compact(a.totalCashUnlock)} cash potential
              </span>
            }
          >
            <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
              {a.levers.map((lv) => (
                <a
                  key={lv.id}
                  href={lv.href}
                  className="group flex min-w-0 flex-col justify-between rounded-xl border border-rule/85 bg-canvas/60 p-3.5 transition-all hover:border-brand/45 hover:bg-surface"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-wider ${
                          lv.kind === "profit" ? "bg-brand-soft text-brand-strong" : "bg-credit-soft text-credit"
                        }`}
                      >
                        {lv.kind === "profit" ? "Profit lift" : "Cash unlock"}
                      </span>
                      <ArrowUpRight size={13} className="text-ink-3/60 group-hover:text-brand-strong" aria-hidden />
                    </div>
                    <div className="mt-2 text-xs font-semibold text-ink">{lv.label}</div>
                    <div
                      data-sensitive
                      className={`tnum mt-1 font-display text-xl font-extrabold leading-tight ${
                        lv.value > 0 ? (lv.kind === "profit" ? "text-brand-strong" : "text-credit") : "text-ink-3"
                      }`}
                    >
                      {lv.value > 0 ? `+${compact(lv.value)}` : "Captured"}
                    </div>
                    <div data-sensitive className="mt-0.5 text-[0.7rem] font-medium text-ink-3">
                      {lv.assumption}
                    </div>
                  </div>
                  <p data-sensitive className="mt-2 border-t border-rule/70 pt-2 text-[0.72rem] leading-relaxed text-ink-2">
                    {lv.detail}
                  </p>
                </a>
              ))}
            </div>
          </Card>

          {/* Interactive Prioritized Strategic Manager Playbook */}
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-bold text-ink">Strategic Manager Action Playbook</h3>
                <p className="text-xs text-ink-3">
                  Prioritized commercial initiatives ranked by urgency and LKR impact — filter by discipline to assign weekly actions.
                </p>
              </div>
              <span data-public className="tnum rounded-full border border-rule bg-surface px-2.5 py-0.5 text-xs font-semibold text-ink-2">
                {a.strategies.length} recommendation{a.strategies.length === 1 ? "" : "s"}
              </span>
            </div>
            <StrategicPlaybook items={a.strategies} />
          </div>
        </div>
      </section>

      {/* ==================== EXECUTIVE FINDINGS DECK ==================== */}
      <FindingsDeck items={a.findings} />

      {/* ==================== 01 · SUMMARY ==================== */}
      <Section
        id="summary"
        chapter="01"
        icon={<BarChart3 size={17} />}
        title="Summary"
        lead={
          hasPrev
            ? `${date(from)} to ${date(to)}, compared with the same number of days before (${date(raw.prevFrom)} to ${date(raw.prevTo)}).`
            : `${date(from)} to ${date(to)}. BUSY has no sales before these dates, so there is nothing earlier to compare with.`
        }
      >
        <BentoGrid cols={6}>
          <Stat
            label="Net sales"
            tip="Sales bills minus sales returns."
            value={compact(a.cur.net)}
            note={`${int(a.cur.bills)} bills`}
            delta={<Delta hasBefore={hasPrev} now={a.cur.net} before={a.prev.net} />}
            tone="emerald"
          />
          <Stat
            label="Gross margin"
            tip="Net sales minus what the goods cost (average purchase cost from this year's purchase bills). Supplier rebates are not included, so the real margin is a little higher."
            value={pct(a.cur.marginPct)}
            note={`${compact(a.cur.margin)} earned`}
            delta={<Delta hasBefore={hasPrev} now={a.cur.marginPct} before={a.prev.marginPct} points />}
            tone="emerald"
          />
          <Stat
            label="Discount given"
            tip="Money taken off list prices on sales bills."
            value={compact(a.cur.disc)}
            note={`${pct(a.cur.discPct)} of list value`}
            delta={<Delta hasBefore={hasPrev} now={a.cur.disc} before={a.prev.disc} invert />}
            tone="amber"
          />
          <Stat
            label="Dealer discount"
            tip="Average discount on dealer (wholesale series) bills, as a share of the list price."
            value={pct(a.cur.dealerDiscPct)}
            note={`counter ${pct(a.cur.counterDiscPct)}`}
            delta={<Delta hasBefore={hasPrev} now={a.cur.dealerDiscPct} before={a.prev.dealerDiscPct} invert points />}
            tone="amber"
          />
          <Stat
            label="Average bill"
            value={compact(a.cur.avgBill)}
            delta={<Delta hasBefore={hasPrev} now={a.cur.avgBill} before={a.prev.avgBill} />}
            tone="teal"
          />
          <Stat
            label="Customers"
            tip="Named customers who bought in the period (walk-in cash and card sales not counted)."
            value={int(a.cur.customers)}
            delta={<Delta hasBefore={hasPrev} now={a.cur.customers} before={a.prev.customers} />}
            tone="teal"
          />
        </BentoGrid>

        {/* Profit Waterfall + Working Capital & CFO Efficiency */}
        <div className="grid gap-4 xl:grid-cols-2">
          {/* Profit Bridge Waterfall */}
          <Card
            icon={<Layers size={14} />}
            title="Profit Bridge (List Value → Gross Profit)"
            aside={`${pct(a.capital.waterfall.costedShare, 0)} costed`}
          >
            <div className="space-y-3 p-4">
              {[
                {
                  label: "List price value",
                  value: a.capital.waterfall.list,
                  share: 100,
                  color: "#475569",
                  sign: "",
                },
                {
                  label: "Less: Discounts given",
                  value: a.capital.waterfall.disc,
                  share: a.capital.waterfall.list > 0 ? (a.capital.waterfall.disc / a.capital.waterfall.list) * 100 : 0,
                  color: "#e07b12",
                  sign: "−",
                },
                {
                  label: "Less: Sales returns",
                  value: a.capital.waterfall.returns,
                  share: a.capital.waterfall.list > 0 ? (a.capital.waterfall.returns / a.capital.waterfall.list) * 100 : 0,
                  color: "#b42318",
                  sign: "−",
                },
                {
                  label: "Net realised sales",
                  value: a.capital.waterfall.netSales,
                  share: a.capital.waterfall.list > 0 ? (a.capital.waterfall.netSales / a.capital.waterfall.list) * 100 : 0,
                  color: "#0a706b",
                  sign: "",
                  bold: true,
                },
                {
                  label: "Less: Cost of goods (costed lines)",
                  value: a.capital.waterfall.cost,
                  share: a.capital.waterfall.list > 0 ? (a.capital.waterfall.cost / a.capital.waterfall.list) * 100 : 0,
                  color: "#64748b",
                  sign: "−",
                },
                {
                  label: "Gross profit earned",
                  value: a.capital.waterfall.grossProfit,
                  share: a.capital.waterfall.list > 0 ? (a.capital.waterfall.grossProfit / a.capital.waterfall.list) * 100 : 0,
                  color: "#1f6b47",
                  sign: "",
                  bold: true,
                },
              ].map((step) => (
                <div key={step.label} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className={step.bold ? "font-semibold text-ink" : "text-ink-2"}>{step.label}</span>
                    <span data-sensitive className={`tnum ${step.bold ? "font-display text-sm font-bold text-ink" : "font-medium text-ink-2"}`}>
                      {step.sign}
                      {compact(step.value)}{" "}
                      <span className="text-[0.7rem] font-normal text-ink-3">({pct(step.share)})</span>
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-sunken" aria-hidden>
                    <span
                      className="block h-full rounded-full"
                      style={{ width: `${Math.max(step.value > 0 ? 2 : 0, Math.min(100, step.share))}%`, background: step.color }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Working Capital & CFO Efficiency */}
          <Card
            icon={<Wallet size={14} />}
            title="Working Capital & Inventory Efficiency"
            aside={a.capital.shortWindow ? `${a.periodDays}d window` : "Annualized"}
          >
            <div className="grid grid-cols-1 gap-3 p-4 xs:grid-cols-2">
              <div className="rounded-xl border border-rule/85 bg-canvas/60 p-3.5">
                <div className="flex items-center justify-between gap-1 text-xs text-ink-3">
                  <span className="font-medium">GMROI</span>
                  <InfoTip text="Gross Margin Return on Inventory = Annualized Gross Profit ÷ Current Stock Value. Above 1.5× is strong; below 1.0× means too much cash is tied up in slow stock." />
                </div>
                <div
                  data-sensitive
                  className={`tnum mt-1.5 font-display text-2xl font-bold leading-none ${
                    a.capital.gmroi !== null && a.capital.gmroi >= 1.5
                      ? "text-brand-strong"
                      : a.capital.gmroi !== null && a.capital.gmroi < 1
                        ? "text-danger"
                        : "text-ink"
                  }`}
                >
                  {a.capital.gmroi !== null ? `${a.capital.gmroi.toFixed(2)}×` : "–"}
                </div>
                <div className="mt-1 text-[0.72rem] text-ink-3">
                  {a.capital.stockTurnover !== null ? `${a.capital.stockTurnover.toFixed(1)}× annual stock turns` : "Gross profit per Rs 1 stock"}
                </div>
              </div>

              <div className="rounded-xl border border-rule/85 bg-canvas/60 p-3.5">
                <div className="flex items-center justify-between gap-1 text-xs text-ink-3">
                  <span className="font-medium">Operating Cash Cycle</span>
                  <InfoTip text="Days Inventory Outstanding (DIO) + Days Sales Outstanding (DSO). Shows total days from paying for stock until customer cash arrives." />
                </div>
                <div
                  data-sensitive
                  className={`tnum mt-1.5 font-display text-2xl font-bold leading-none ${
                    a.capital.cashCycleDays !== null && a.capital.cashCycleDays > 120 ? "text-coconut-ink" : "text-ink"
                  }`}
                >
                  {a.capital.cashCycleDays !== null ? `${Math.round(a.capital.cashCycleDays)} days` : "–"}
                </div>
                <div data-sensitive className="mt-1 text-[0.72rem] text-ink-3">
                  {a.capital.dio !== null ? `${Math.round(a.capital.dio)}d stock` : "–"} +{" "}
                  {a.capital.dso !== null ? `${Math.round(a.capital.dso)}d credit` : "–"}
                </div>
              </div>

              <div className="rounded-xl border border-rule/85 bg-canvas/60 p-3.5">
                <div className="flex items-center justify-between gap-1 text-xs text-ink-3">
                  <span className="font-medium">Working Capital Employed</span>
                  <InfoTip text="Current Customer Receivables + Inventory at purchase cost — total cash invested in day-to-day shop operations." />
                </div>
                <div data-sensitive className="tnum mt-1.5 font-display text-2xl font-bold leading-none text-ink">
                  {compact(a.capital.totalWorkingCapital)}
                </div>
                <div data-sensitive className="mt-1 text-[0.72rem] text-ink-3">
                  {pct(a.capital.inventorySharePct, 0)} stock &middot; {pct(a.capital.receivablesSharePct, 0)} receivables
                </div>
              </div>

              <div className="rounded-xl border border-rule/85 bg-canvas/60 p-3.5">
                <div className="flex items-center justify-between gap-1 text-xs text-ink-3">
                  <span className="font-medium">Trapped Capital</span>
                  <InfoTip text="Cash stuck in >90-day overdue receivables + dead stock + 6+ month overstock. Releasing this funds growth without borrowing." />
                </div>
                <div
                  data-sensitive
                  className={`tnum mt-1.5 font-display text-2xl font-bold leading-none ${
                    a.capital.trappedSharePct >= 30 ? "text-danger" : a.capital.trappedSharePct >= 15 ? "text-coconut-ink" : "text-brand-strong"
                  }`}
                >
                  {compact(a.capital.trappedCapital)}
                </div>
                <div data-sensitive className="mt-1 text-[0.72rem] text-ink-3">
                  {pct(a.capital.trappedSharePct, 0)} of working capital
                </div>
              </div>
            </div>
          </Card>
        </div>

        {/* Channel Economics: Wholesale Dealers vs. Retail Counter */}
        <Card
          icon={<Store size={14} />}
          title="Channel Economics: Wholesale Dealers vs. Retail Counter"
          aside={
            <span data-sensitive className="tnum">
              {Math.abs(a.channels.marginSpreadPts).toFixed(1)} pt margin spread
            </span>
          }
        >
          <div className="grid gap-3 p-4 md:grid-cols-2">
            {[
              {
                key: "dealer",
                name: "Wholesale Dealers",
                sub: "Wholesale invoice series",
                color: SERIES.dealer,
                data: a.channels.dealer,
              },
              {
                key: "counter",
                name: "Retail Counter",
                sub: "Counter & cash/card invoices",
                color: SERIES.counter,
                data: a.channels.counter,
              },
            ].map((ch) => (
              <div key={ch.key} className="rounded-xl border border-rule/85 bg-canvas/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span aria-hidden className="size-2.5 rounded-full" style={{ background: ch.color }} />
                      <span className="font-display text-sm font-bold text-ink">{ch.name}</span>
                    </div>
                    <div className="text-xs text-ink-3">{ch.sub}</div>
                  </div>
                  <Delta hasBefore={hasPrev && ch.data.prevNet > 0} now={ch.data.net} before={ch.data.prevNet} />
                </div>

                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div>
                    <div className="text-[0.68rem] text-ink-3">Net sales</div>
                    <div data-sensitive className="tnum font-display text-base font-bold text-ink">
                      {compact(ch.data.net)}
                    </div>
                    <div data-sensitive className="tnum text-[0.68rem] text-ink-3">
                      {pct(ch.data.salesShare, 0)} of sales
                    </div>
                  </div>
                  <div>
                    <div className="text-[0.68rem] text-ink-3">Gross margin</div>
                    <div data-sensitive className="tnum font-display text-base font-bold text-brand-strong">
                      {pct(ch.data.marginPct)}
                    </div>
                    <div data-sensitive className="tnum text-[0.68rem] text-ink-3">
                      {pct(ch.data.profitShare, 0)} of profit
                    </div>
                  </div>
                  <div>
                    <div className="text-[0.68rem] text-ink-3">Avg discount</div>
                    <div data-sensitive className="tnum font-display text-base font-bold text-coconut-ink">
                      {pct(ch.data.discPct)}
                    </div>
                    <div data-sensitive className="tnum text-[0.68rem] text-ink-3">
                      {compact(ch.data.disc)} off
                    </div>
                  </div>
                  <div>
                    <div className="text-[0.68rem] text-ink-3">Avg bill</div>
                    <div data-sensitive className="tnum font-display text-base font-bold text-ink">
                      {compact(ch.data.avgBill)}
                    </div>
                    <div data-public className="tnum text-[0.68rem] text-ink-3">
                      {int(ch.data.bills)} bills
                    </div>
                  </div>
                </div>

                <div className="mt-3 space-y-1">
                  <div className="flex justify-between text-[0.68rem] text-ink-3">
                    <span>Revenue share vs. Profit share</span>
                    <span data-sensitive className="tnum font-semibold text-ink-2">
                      {pct(ch.data.salesShare, 0)} rev / {pct(ch.data.profitShare, 0)} profit
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-sunken" aria-hidden>
                    <span className="block h-full rounded-full" style={{ width: `${Math.max(2, ch.data.salesShare)}%`, background: ch.color }} />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Trading Rhythm (Mon–Sun) + Sales Returns & Leakage */}
        <div className="grid gap-4 xl:grid-cols-2">
          <Card
            icon={<Clock size={14} />}
            title="Weekly Trading Rhythm & Run-Rate"
            aside={`${int(a.rhythm.tradingDays)} active day${a.rhythm.tradingDays === 1 ? "" : "s"}`}
          >
            <div className="space-y-4 p-4">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl border border-rule/80 bg-canvas/60 px-2.5 py-2">
                  <div className="text-[0.66rem] text-ink-3">Avg daily sales</div>
                  <div data-sensitive className="tnum mt-0.5 font-display text-sm font-bold text-ink sm:text-base">
                    {compact(a.rhythm.avgDailySales)}
                  </div>
                </div>
                <div className="rounded-xl border border-rule/80 bg-canvas/60 px-2.5 py-2">
                  <div className="text-[0.66rem] text-ink-3">Avg bills / day</div>
                  <div data-public className="tnum mt-0.5 font-display text-sm font-bold text-ink sm:text-base">
                    {a.rhythm.avgDailyBills.toFixed(1)}
                  </div>
                </div>
                <div className="rounded-xl border border-rule/80 bg-canvas/60 px-2.5 py-2">
                  <div className="text-[0.66rem] text-ink-3">Annual run-rate</div>
                  <div data-sensitive className="tnum mt-0.5 font-display text-sm font-bold text-brand-strong sm:text-base">
                    {compact(a.rhythm.annualSalesRunRate)}
                  </div>
                </div>
              </div>
              <TradingDayChart data={a.rhythm.weekdays} />
            </div>
          </Card>

          <Card
            icon={<RotateCcw size={14} />}
            title="Sales Returns & Quality Leakage"
            aside={
              <span data-sensitive className="tnum">
                {pct(a.returns.ratePct)} of gross sales
              </span>
            }
          >
            <div className="p-4">
              <div className="mb-3 grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-rule/80 bg-canvas/60 px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-2 text-xs text-ink-3">
                    <span>Return rate</span>
                    <Delta hasBefore={hasPrev} now={a.returns.ratePct} before={a.returns.prevRatePct} invert points />
                  </div>
                  <div
                    data-sensitive
                    className={`tnum mt-1 font-display text-xl font-bold leading-none ${
                      a.returns.ratePct >= 2 ? "text-danger" : "text-ink"
                    }`}
                  >
                    {pct(a.returns.ratePct)}
                  </div>
                </div>
                <div className="rounded-xl border border-rule/80 bg-canvas/60 px-3.5 py-2.5">
                  <div className="text-xs text-ink-3">Total returns value</div>
                  <div data-sensitive className="tnum mt-1 font-display text-xl font-bold leading-none text-ink">
                    {compact(a.returns.amount)}
                  </div>
                </div>
              </div>

              {a.returns.topItems.length ? (
                <Table
                  head={
                    <>
                      <th>Most returned product</th>
                      <th className="num">Returned</th>
                      <th className="num">Qty</th>
                      <th className="num">Return %</th>
                    </>
                  }
                >
                  {a.returns.topItems.slice(0, 6).map((r, idx) => (
                    <tr key={r.code}>
                      <NoCell n={idx + 1} />
                      <td className="font-medium">{item(r.code, r.name)}</td>
                      <td data-sensitive className="num font-semibold text-danger">
                        {compact(r.amount)}
                      </td>
                      <td className="num">
                        {qty(r.qty)} <span className="text-xs text-ink-3">{r.unit}</span>
                      </td>
                      <td data-sensitive className="num">
                        {r.returnPct !== null ? (
                          <span
                            className={`tnum inline-block rounded-md px-1.5 py-0.5 text-xs font-bold ${
                              r.returnPct >= 5 ? "bg-danger-soft text-danger" : "text-ink-2"
                            }`}
                          >
                            {pct(r.returnPct)}
                          </span>
                        ) : (
                          "–"
                        )}
                      </td>
                    </tr>
                  ))}
                </Table>
              ) : (
                <Empty>No sales returns recorded in these dates — clean order fulfilment.</Empty>
              )}
            </div>
          </Card>
        </div>
      </Section>

      {/* ==================== 02 · PRODUCTS ==================== */}
      <Section
        id="products"
        chapter="02"
        icon={<Package size={17} />}
        title="Where the money comes from"
        lead="Products ranked by sales. A few always bring most of the money: keep those in stock and watch their margin."
      >
        <SpecialistTakeaway text={a.takeaways.products} />
        <div className="grid gap-4 xl:grid-cols-2">
          <Card
            icon={<TrendingUp size={14} />}
            title={
              <span className="inline-flex items-center gap-1.5">
                Sales concentration
                <InfoTip text="ABC ranking: A products make the first 80% of sales, B the next 15%, C the last 5%. The curve shows how quickly sales add up as you go down the list from the best seller." />
              </span>
            }
            aside={`${int(a.productCount)} products sold`}
          >
            <div className="grid gap-4 p-4">
              <ConcentrationCurve points={a.curve} top20={a.top20Share} />
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {a.abcSummary.map((g) => (
                  <div key={g.abc} className="anl-abc-card">
                    <div className="flex items-center justify-between gap-2">
                      <Tag tone={ABC_TONE[g.abc]}>Class {g.abc}</Tag>
                      <span className="tnum text-xs text-ink-3">{int(g.items)} items</span>
                    </div>
                    <div data-sensitive className="tnum mt-2 font-display text-xl font-bold leading-none text-ink">
                      {pct(g.share, 0)}
                    </div>
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-sunken" aria-hidden>
                      <span
                        className="block h-full rounded-full"
                        style={{ width: `${Math.max(4, Math.min(100, g.share))}%`, background: ABC_COLOR[g.abc] }}
                      />
                    </div>
                    <div data-sensitive className="mt-1.5 text-xs text-ink-3">
                      of sales &middot; margin <strong className="font-semibold text-ink-2">{pct(g.marginPct)}</strong>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Card>

          <div className="flex min-w-0 flex-col gap-4">
            <Card icon={<TrendingDown size={14} />} title="Best sellers with thin margin" aside={`A products under ${settings.thresholds.minMarginPct}%`}>
              {a.lowMarginStars.length ? (
                <Table
                  head={
                    <>
                      <th>Product</th>
                      <th className="num">Sales</th>
                      <th className="num">Margin</th>
                      <th className="num">Avg discount</th>
                    </>
                  }
                >
                  {a.lowMarginStars.map((p, idx) => (
                    <tr key={p.code}>
                      <NoCell n={idx + 1} />
                      <td className="font-medium">{item(p.code, p.name)}</td>
                      <td className="num">{compact(p.net)}</td>
                      <td className="num">
                        <span className="tnum inline-block rounded-md bg-danger-soft px-1.5 py-0.5 text-xs font-bold text-danger">
                          {pct(p.marginPct)}
                        </span>
                      </td>
                      <td className="num">{pct(p.discPct)}</td>
                    </tr>
                  ))}
                </Table>
              ) : (
                <Empty>None: every A product earns at least 8%.</Empty>
              )}
            </Card>

            <Card icon={<Flame size={14} />} title="Worth pushing" aside="Good margin, not yet top sellers">
              {a.pushThese.length ? (
                <Table
                  head={
                    <>
                      <th>Product</th>
                      <th className="num">Sales</th>
                      <th className="num">Margin</th>
                      <th className="num">Customers</th>
                    </>
                  }
                >
                  {a.pushThese.map((p, idx) => (
                    <tr key={p.code}>
                      <NoCell n={idx + 1} />
                      <td className="font-medium">
                        {item(p.code, p.name)}{" "}
                        <span className="ml-1 inline-block">
                          <Tag tone={ABC_TONE[p.abc]}>{p.abc}</Tag>
                        </span>
                      </td>
                      <td className="num">{compact(p.net)}</td>
                      <td className="num">
                        <span className="tnum inline-block rounded-md bg-brand-soft px-1.5 py-0.5 text-xs font-bold text-brand-strong">
                          {pct(p.marginPct)}
                        </span>
                      </td>
                      <td className="num">{int(p.customers)}</td>
                    </tr>
                  ))}
                </Table>
              ) : (
                <Empty>No B or C products with 20%+ margin and repeat sales in these dates.</Empty>
              )}
            </Card>
          </div>
        </div>

        {a.costCheckCount > 0 && (
          <p className="flex items-start gap-2.5 rounded-xl border border-coconut/40 bg-coconut-soft/60 px-3.5 py-2.5 text-xs leading-relaxed text-coconut-ink">
            <CircleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
            <span>
              {a.costCheckCount === 1 ? "One product shows" : `${int(a.costCheckCount)} products show`} a margin over 70%, which usually means the purchase cost in BUSY is missing or wrong. They are
              marked &ldquo;check cost&rdquo; and left out of the margin figures on this page; fixing the purchase price in BUSY brings them back.
            </span>
          </p>
        )}

        <Card icon={<Package size={14} />} title="Top 25 products" aside="by net sales">
          <Table
            head={
              <>
                <th>Product</th>
                <th>
                  <span className="inline-flex items-center gap-1">
                    Class <InfoTip text="A: the products making the first 80% of sales. B: the next 15%. C: the rest." />
                  </span>
                </th>
                <th className="num">Sales</th>
                <th>Share of sales</th>
                <th className="num">Qty</th>
                <th className="num">
                  <span className="inline-flex items-center gap-1">
                    Margin <InfoTip text="Sales minus cost on the lines that can be costed. Red under 8%, green 20% and over." />
                  </span>
                </th>
                <th className="num">Avg discount</th>
                <th className="num">Customers</th>
              </>
            }
          >
            {a.products.slice(0, 25).map((p, idx) => (
              <tr key={p.code}>
                <NoCell n={idx + 1} />
                <td className="font-medium">
                  {item(p.code, p.name)}
                  {p.supplier && <div className="text-xs font-normal text-ink-3">{p.supplier}</div>}
                </td>
                <td>
                  <Tag tone={ABC_TONE[p.abc]}>{p.abc}</Tag>
                </td>
                <td className="num font-semibold">{money(p.net)}</td>
                <td>
                  <ShareBar share={p.share} />
                </td>
                <td className="num">
                  {qty(p.qty)} <span className="text-xs text-ink-3">{p.unit}</span>
                </td>
                <td className="num">
                  {p.costCheck ? (
                    <Tag tone="amber">check cost</Tag>
                  ) : p.marginPct === null ? (
                    <span className="text-ink-3">–</span>
                  ) : (
                    <span
                      className={`tnum inline-block rounded-md px-1.5 py-0.5 text-xs font-bold ${
                        p.marginPct < 8
                          ? "bg-danger-soft text-danger"
                          : p.marginPct >= 20
                            ? "bg-brand-soft text-brand-strong"
                            : "text-ink"
                      }`}
                    >
                      {pct(p.marginPct)}
                    </span>
                  )}
                </td>
                <td className="num">{pct(p.discPct)}</td>
                <td className="num">{int(p.customers)}</td>
              </tr>
            ))}
          </Table>
        </Card>
      </Section>

      {/* ==================== 02B · MARKET BASKET ANALYSIS (APRIORI) ==================== */}
      <Section
        id="basket"
        chapter="02B · Apriori Market Basket"
        icon={<ShoppingBasket size={17} />}
        title="Market Basket Analysis (Apriori Algorithm)"
        lead="Discovers which products customers genuinely buy together on the same invoice using multi-pass Apriori association rule mining (Support, Confidence, Lift & Conviction)."
      >
        <AnalysisMarketBasket initial={basket} canItems={canItems} />
      </Section>

      {/* ==================== 03 · SUPPLIERS ==================== */}
      <Section
        id="suppliers"
        chapter="03"
        icon={<Truck size={17} />}
        title="Suppliers and brands"
        lead="Which suppliers' goods bring the sales and the margin, how efficiently their stock turns (GMROI), and their strategic role."
      >
        <SpecialistTakeaway text={a.takeaways.suppliers} />
        <Card icon={<Truck size={14} />} title="By supplier" aside={`${int(a.suppliers.length)} with sales · top 2 = ${pct(a.supplierTop2Share, 0)}`}>
          {a.suppliers.length ? (
            <Table
              head={
                <>
                  <th>Supplier</th>
                  <th>Strategic role</th>
                  <th className="num">Sales</th>
                  <th>Share of sales</th>
                  <th className="num">Margin</th>
                  <th className="num">
                    <span className="inline-flex items-center gap-1">
                      GMROI <InfoTip text="Annualized gross profit earned per Rs 1 held in this supplier's stock. Higher means faster, more profitable stock." />
                    </span>
                  </th>
                  <th className="num">Products</th>
                  <th className="num">
                    <span className="inline-flex items-center gap-1">
                      Stock held <InfoTip text="Value of this supplier's goods in stock now, at purchase price." />
                    </span>
                  </th>
                </>
              }
            >
              {a.suppliers.slice(0, 15).map((s, idx) => (
                <tr key={s.name}>
                  <NoCell n={idx + 1} />
                  <td className="font-medium text-ink">{s.name}</td>
                  <td>
                    <Tag tone={SUPPLIER_TIER_TONE[s.tier]}>{s.tier}</Tag>
                  </td>
                  <td data-sensitive className="num font-semibold">{money(s.net)}</td>
                  <td>
                    <ShareBar share={s.share} color={SERIES.dealer} />
                  </td>
                  <td data-sensitive className="num">
                    {s.marginPct === null ? (
                      <span className="text-ink-3">–</span>
                    ) : (
                      <span
                        className={`tnum inline-block rounded-md px-1.5 py-0.5 text-xs font-bold ${
                          s.marginPct < 8
                            ? "bg-danger-soft text-danger"
                            : s.marginPct >= 20
                              ? "bg-brand-soft text-brand-strong"
                              : "text-ink"
                        }`}
                      >
                        {pct(s.marginPct)}
                      </span>
                    )}
                  </td>
                  <td data-sensitive className="num">
                    {s.gmroi !== null ? (
                      <span className={`tnum font-semibold ${s.gmroi >= 1.5 ? "text-brand-strong" : s.gmroi < 0.8 ? "text-danger" : "text-ink-2"}`}>
                        {s.gmroi.toFixed(1)}×
                      </span>
                    ) : (
                      <span className="text-ink-3">–</span>
                    )}
                  </td>
                  <td className="num">{int(s.items)}</td>
                  <td data-sensitive className="num">{s.stockValue ? compact(s.stockValue) : "–"}</td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty>No sales in these dates.</Empty>
          )}
        </Card>
      </Section>

      {/* ==================== 04 · DISCOUNTS ==================== */}
      <Section
        id="discounts"
        chapter="04"
        icon={<Percent size={17} />}
        title="Discounts"
        lead="How much is given away, to whom, and whether it is creeping up. Percentages are of the list price."
      >
        <SpecialistTakeaway text={a.takeaways.discounts} />
        <div className="grid gap-4 xl:grid-cols-2">
          <Card icon={<TrendingDown size={14} />} title="Average discount per month" aside="last 12 months">
            <div className="p-4">
              <DiscountTrend data={a.discTrend} />
            </div>
          </Card>
          <Card
            icon={<Percent size={14} />}
            title={
              <span className="inline-flex items-center gap-1.5">
                How big discounts are
                <InfoTip text="Each bar is the share of sales (at list value) given at that discount size in the chosen dates." />
              </span>
            }
            aside="share of sales"
          >
            <div className="p-4">
              <DiscountBands data={a.discBands} />
            </div>
          </Card>
        </div>

        <Card icon={<Users size={14} />} title="Customers given the most discount" aside="in these dates">
          {a.discCustomers.length ? (
            <Table
              head={
                <>
                  <th>Customer</th>
                  <th className="num">Bills</th>
                  <th className="num">Bought (net)</th>
                  <th className="num">Discount given</th>
                  <th className="num">
                    <span className="inline-flex items-center gap-1">
                      Avg discount{" "}
                      <InfoTip
                        text={`Their discount as a share of the list price. Flagged when it is more than 3 points above the dealer average (${pct(a.cur.dealerDiscPct)}) while they buy less than most of these customers.`}
                      />
                    </span>
                  </th>
                </>
              }
            >
              {a.discCustomers.map((c, idx) => (
                <tr key={c.code}>
                  <NoCell n={idx + 1} />
                  <td className="font-medium">
                    {cust(c.code, c.name)}{" "}
                    {c.generous && (
                      <span className="ml-1 inline-block">
                        <Tag tone="red">generous for volume</Tag>
                      </span>
                    )}
                  </td>
                  <td className="num">{int(c.bills)}</td>
                  <td className="num">{money(c.net)}</td>
                  <td className="num font-semibold text-coconut-ink">{money(c.disc)}</td>
                  <td className="num">
                    <span className={`tnum inline-block rounded-md px-2 py-0.5 text-[0.8125rem] font-bold ${discountTone(c.discPct, false)}`}>
                      {pct(c.discPct)}
                    </span>
                  </td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty>No discounts given in these dates.</Empty>
          )}
        </Card>
      </Section>

      {/* ==================== 05 · CUSTOMERS ==================== */}
      <Section
        id="customers"
        chapter="05"
        icon={<Users size={17} />}
        title="Customers"
        lead={`Grouped by how recently, how often and how much they bought in the 365 days to ${date(a.asOf)}. Walk-in cash and card sales are not included.`}
      >
        <SpecialistTakeaway text={a.takeaways.customers} />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {a.segments.map((s) => (
            <div
              key={s.key}
              style={{ "--seg-accent": SEG_ACCENT[s.key] } as CSSProperties}
              className="anl-seg-card flex flex-col justify-between"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[0.82rem] font-bold leading-snug text-ink">{s.label}</span>
                <InfoTip text={`${s.text}. ${s.action}`} />
              </div>
              <div data-public className="tnum mt-2 font-display text-2xl font-bold leading-none text-ink">
                {int(s.count)}
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-sunken" aria-hidden>
                <span
                  className="block h-full rounded-full"
                  style={{ width: `${Math.max(4, Math.min(100, s.share))}%`, background: SEG_ACCENT[s.key] }}
                />
              </div>
              <div data-sensitive className="mt-1.5 text-[0.72rem] text-ink-3">
                <strong className="tnum font-semibold text-ink-2">{pct(s.share, 0)}</strong> of year&rsquo;s sales
              </div>
            </div>
          ))}
        </div>

        <BentoGrid cols={3}>
          <Stat
            label="Top 10 customers' share"
            tip="How much of the period's sales came from the ten biggest named customers. High means a lot depends on a few."
            value={pct(a.concentration.top10Share, 0)}
            note="of all sales in these dates"
            tone="amber"
          />
          <Stat
            label="Walk-in share"
            tip="Cash and card sales at the counter without a customer account."
            value={pct(a.concentration.walkinShare, 0)}
            note="of all sales in these dates"
            tone="teal"
          />
          <Stat label="Named customers buying" value={int(a.concentration.named)} note="in these dates" tone="emerald" />
        </BentoGrid>

        <div className="grid gap-4 xl:grid-cols-2">
          <Card
            icon={<PhoneCall size={14} className="text-coconut-ink" />}
            title="Slipping away: call these first"
            aside="good buyers, 2–6 months silent"
          >
            {a.slipping.length ? (
              <Table
                head={
                  <>
                    <th>Customer</th>
                    <th className="num">Last bill</th>
                    <th className="num">Bought (12 mo)</th>
                    <th className="num">Owes</th>
                  </>
                }
              >
                {a.slipping.map((c, idx) => (
                  <tr key={c.code}>
                    <NoCell n={idx + 1} />
                    <td className="font-medium">{cust(c.code, c.name)}</td>
                    <td className="num">
                      <span className="tnum inline-block rounded-md bg-coconut-soft px-1.5 py-0.5 text-xs font-bold text-coconut-ink">
                        {int(c.recency)} days
                      </span>
                    </td>
                    <td className="num">{money(c.sales365)}</td>
                    <td className="num">{c.owed > 0.5 ? money(c.owed) : "–"}</td>
                  </tr>
                ))}
              </Table>
            ) : (
              <Empty>Nobody: every good customer has bought in the last 60 days.</Empty>
            )}
          </Card>

          <Card icon={<TrendingUp size={14} />} title="Best customers" aside="recent, frequent, top spenders">
            {a.best.length ? (
              <Table
                head={
                  <>
                    <th>Customer</th>
                    <th className="num">Bills (12 mo)</th>
                    <th className="num">Bought (12 mo)</th>
                    <th className="num">
                      <span className="inline-flex items-center gap-1">
                        Trend <InfoTip text="Last 12 months against the 12 months before. A dash means there is no earlier year in BUSY to compare with." />
                      </span>
                    </th>
                  </>
                }
              >
                {a.best.map((c, idx) => {
                  const d = change(c.sales365, c.salesPrev365);
                  return (
                    <tr key={c.code}>
                      <NoCell n={idx + 1} />
                      <td className="font-medium">{cust(c.code, c.name)}</td>
                      <td className="num">{int(c.bills365)}</td>
                      <td className="num font-semibold">{money(c.sales365)}</td>
                      <td className="num">
                        {d === null ? (
                          <span className="text-xs text-ink-3">–</span>
                        ) : (
                          <span
                            className={`tnum inline-block rounded-full px-2 py-0.5 text-[0.7rem] font-bold ${
                              d >= 0 ? "bg-brand-soft text-brand-strong" : "bg-danger-soft text-danger"
                            }`}
                          >
                            {d >= 0 ? "▲" : "▼"} {Math.abs(d).toFixed(0)}%
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </Table>
            ) : (
              <Empty>Not enough repeat buyers yet.</Empty>
            )}
          </Card>
        </div>

        {a.quietBig.length > 0 && (
          <Card icon={<Clock size={14} />} title="Gone quiet: the big ones" aside="no bill for over 6 months">
            <Table
              head={
                <>
                  <th>Customer</th>
                  <th className="num">Last bill</th>
                  <th className="num">Bought in last 2 years</th>
                  <th className="num">Owes</th>
                </>
              }
            >
              {a.quietBig.map((c, idx) => (
                <tr key={c.code}>
                  <NoCell n={idx + 1} />
                  <td className="font-medium">{cust(c.code, c.name)}</td>
                  <td className="num">{date(c.lastBill)}</td>
                  <td className="num">{money(c.salesPrev365 + c.sales365)}</td>
                  <td className="num">{c.owed > 0.5 ? money(c.owed) : "–"}</td>
                </tr>
              ))}
            </Table>
          </Card>
        )}
      </Section>

      {/* ==================== 06 · MONEY OWED ==================== */}
      <Section
        id="owed"
        chapter="06"
        icon={<Wallet size={17} />}
        title="Money owed"
        lead={`What customers owe now (as of ${date(a.asOf)}), by how old the unpaid bills are. Payments are matched to the oldest bills first.`}
      >
        <SpecialistTakeaway text={a.takeaways.owed} />
        <BentoGrid cols={4}>
          <Stat label="Owed now" value={compact(a.owed.total)} note={`${int(a.owed.debtors)} customers`} tone="amber" />
          <Stat
            label="Over 90 days"
            tip="Unpaid for more than 90 days, including old opening balances."
            value={compact(a.owed.buckets[3])}
            note={`${int(a.owed.over90Count)} customers`}
            tone={a.owed.buckets[3] > 0.5 ? "danger" : "emerald"}
          />
          <Stat
            label="Days to get paid"
            tip="Money owed now ÷ average daily credit sales over the last 90 days. Lower is better; above 60 means customers are slow."
            value={a.owed.dso === null ? "–" : `${Math.round(a.owed.dso)} days`}
            note="on average"
            tone={a.owed.dso !== null && a.owed.dso > 60 ? "amber" : "teal"}
          />
          <Stat label="Owed within 30 days" value={compact(a.owed.buckets[0])} note="recent, normal credit" tone="emerald" />
        </BentoGrid>

        <Card icon={<Wallet size={14} />} title="Age of the money owed" aside={`${int(a.owed.debtors)} accounts`}>
          <div className="p-4">
            <div
              className="anl-meter-track"
              role="img"
              aria-label={`Owed: ${["0–30 days", "31–60 days", "61–90 days", "over 90 days"].map((l, i) => `${l} ${compact(a.owed.buckets[i])}`).join(", ")}`}
            >
              {a.owed.buckets.map((v, i) =>
                v > 0 ? (
                  <span
                    key={i}
                    className="anl-meter-seg"
                    style={{ width: `${a.owed.total ? Math.max(1.5, (v / a.owed.total) * 100) : 0}%`, background: AGE_RAMP[i] }}
                  />
                ) : null,
              )}
            </div>
            <ul className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {["0–30 days", "31–60 days", "61–90 days", "Over 90 days"].map((l, i) => {
                const share = a.owed.total > 0 ? (a.owed.buckets[i] / a.owed.total) * 100 : 0;
                return (
                  <li key={l} className="anl-legend-tile">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 text-ink-3">
                        <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: AGE_RAMP[i] }} />
                        {l}
                      </span>
                      <span className="tnum text-[0.7rem] font-semibold text-ink-3">{pct(share, 0)}</span>
                    </div>
                    <div data-sensitive className="tnum font-display text-base font-bold text-ink">
                      {compact(a.owed.buckets[i])}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </Card>

        <Card icon={<CircleAlert size={14} className="text-danger" />} title="Chase first" aside="most overdue first">
          {a.owed.chase.length ? (
            <Table
              head={
                <>
                  <th>Customer</th>
                  <th className="num">Owes</th>
                  <th className="num">Over 90 days</th>
                  <th className="num">
                    <span className="inline-flex items-center gap-1">
                      Oldest unpaid{" "}
                      <InfoTip text='Age of the oldest bill not yet covered by payments. "Opening" means part of the debt is from the opening balance, before the bills in BUSY.' />
                    </span>
                  </th>
                  <th className="num">Last payment</th>
                </>
              }
            >
              {a.owed.chase.map((d, idx) => (
                <tr key={d.code}>
                  <NoCell n={idx + 1} />
                  <td className="font-medium">{cust(d.code, d.name)}</td>
                  <td className="num font-semibold">{money(d.owed)}</td>
                  <td className="num">
                    {d.b3 > 0.5 ? (
                      <span className="tnum inline-block rounded-md bg-danger-soft px-1.5 py-0.5 text-xs font-bold text-danger">
                        {money(d.b3)}
                      </span>
                    ) : (
                      <span className="text-ink-3">–</span>
                    )}
                  </td>
                  <td className="num">
                    {d.oldestDays === null ? <Tag tone="amber">opening</Tag> : `${int(d.oldestDays)} days`}
                  </td>
                  <td className="num">
                    {d.sinceLastPayment === null ? (
                      <span className="font-semibold text-danger">none</span>
                    ) : (
                      `${int(d.sinceLastPayment)} days ago`
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          ) : (
            <Empty>Nobody owes the shop money.</Empty>
          )}
        </Card>
      </Section>

      {/* ==================== 07 · STOCK ==================== */}
      <Section
        id="stock"
        chapter="07"
        icon={<Boxes size={17} />}
        title="Stock"
        lead={`Stock now (${date(a.asOf)}) at purchase price, judged by the last 90 days of sales. Thresholds come from Settings > Alerts.`}
      >
        <SpecialistTakeaway text={a.takeaways.stock} />
        <BentoGrid cols={4}>
          <Stat label="Stock value" value={compact(a.stock.value)} note="at purchase price" tone="emerald" />
          {a.stock.states
            .filter((s) => s.key !== "healthy" && s.key !== "out")
            .map((s) => (
              <Stat
                key={s.key}
                label={s.label}
                tip={s.text}
                value={compact(s.value)}
                note={`${int(s.count)} items`}
                tone={s.key === "dead" ? "danger" : "amber"}
              />
            ))}
        </BentoGrid>

        <Card icon={<Boxes size={14} />} title="Where the stock money sits" aside="at purchase cost">
          <div className="p-4">
            <div
              className="anl-meter-track"
              role="img"
              aria-label={a.stock.states.map((s) => `${s.label} ${compact(s.value)}`).join(", ")}
            >
              {a.stock.states.map((s) =>
                s.value > 0 ? (
                  <span
                    key={s.key}
                    className="anl-meter-seg"
                    style={{
                      width: `${a.stock.value ? Math.max(1.5, (s.value / a.stock.value) * 100) : 0}%`,
                      background: STOCK_COLOR[s.key],
                    }}
                  />
                ) : null,
              )}
            </div>
            <ul className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-5">
              {a.stock.states.map((s) => {
                const share = a.stock.value > 0 ? (s.value / a.stock.value) * 100 : 0;
                return (
                  <li key={s.key} className="anl-legend-tile">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 text-ink-3">
                        <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: STOCK_COLOR[s.key] }} />
                        {s.label}
                      </span>
                      {s.key !== "out" && <span className="tnum text-[0.7rem] font-semibold text-ink-3">{pct(share, 0)}</span>}
                    </div>
                    <div data-sensitive className="tnum font-display text-base font-bold text-ink">
                      {s.key === "out" ? `${int(s.count)} items` : compact(s.value)}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          <Card icon={<CircleAlert size={14} className="text-danger" />} title="Reorder now" aside={`under ${settings.thresholds.restockDays} days`}>
            {a.stock.reorderList.length ? (
              <Table
                head={
                  <>
                    <th>Product</th>
                    <th className="num">Stock</th>
                    <th className="num">Days left</th>
                  </>
                }
              >
                {a.stock.reorderList.map((it, idx) => (
                  <tr key={it.code}>
                    <NoCell n={idx + 1} />
                    <td className="font-medium">{item(it.code, it.name)}</td>
                    <td className={`num ${it.stock <= 0 ? "text-danger" : ""}`}>
                      {qty(it.stock)} <span className="text-xs text-ink-3">{it.unit}</span>
                    </td>
                    <td className="num">
                      <span className="tnum inline-block rounded-md bg-danger-soft px-1.5 py-0.5 text-xs font-bold text-danger">
                        {it.state === "out" ? "out" : int(it.cover)}
                      </span>
                    </td>
                  </tr>
                ))}
              </Table>
            ) : (
              <Empty>Nothing that sells is running low.</Empty>
            )}
          </Card>

          <Card icon={<Clock size={14} />} title="Dead stock" aside={`${settings.thresholds.slowDays}+ days idle`}>
            {a.stock.deadList.length ? (
              <Table
                head={
                  <>
                    <th>Product</th>
                    <th className="num">Value</th>
                    <th className="num">Last sold</th>
                  </>
                }
              >
                {a.stock.deadList.map((it, idx) => (
                  <tr key={it.code}>
                    <NoCell n={idx + 1} />
                    <td className="font-medium">{item(it.code, it.name)}</td>
                    <td className="num font-semibold">{compact(it.value)}</td>
                    <td className="num text-ink-3">{it.lastSale ? date(it.lastSale) : "never"}</td>
                  </tr>
                ))}
              </Table>
            ) : (
              <Empty>No dead stock.</Empty>
            )}
          </Card>

          <Card icon={<Boxes size={14} />} title="Overstocked" aside="6+ months cover">
            {a.stock.overList.length ? (
              <Table
                head={
                  <>
                    <th>Product</th>
                    <th className="num">Value</th>
                    <th className="num">
                      <span className="inline-flex items-center gap-1">
                        Lasts <InfoTip text="How long the stock would last at the last 90 days' pace of sales." />
                      </span>
                    </th>
                  </>
                }
              >
                {a.stock.overList.map((it, idx) => (
                  <tr key={it.code}>
                    <NoCell n={idx + 1} />
                    <td className="font-medium">{item(it.code, it.name)}</td>
                    <td className="num font-semibold">{compact(it.value)}</td>
                    <td className="num">
                      {it.cover === null
                        ? "–"
                        : it.cover >= 730
                          ? `${Math.round(it.cover / 365)} yrs`
                          : `${(it.cover / 30).toFixed(it.cover < 300 ? 1 : 0)} mo`}
                    </td>
                  </tr>
                ))}
              </Table>
            ) : (
              <Empty>Nothing badly overstocked.</Empty>
            )}
          </Card>
        </div>
      </Section>

      {/* ==================== 08 · SEASONS ==================== */}
      <Section
        id="seasons"
        chapter="08"
        icon={<CalendarRange size={17} />}
        title="Seasons"
        lead={`Net sales per month from April. ${
          a.seasons.yoy !== null && a.seasons.sameMonthsPrev > 0
            ? `So far this financial year is ${Math.abs(a.seasons.yoy).toFixed(1)}% ${a.seasons.yoy >= 0 ? "ahead of" : "behind"} the same months last year.`
            : ""
        } ${
          a.seasons.bestMonths.length
            ? `Last year's busiest months were ${a.seasons.bestMonths.map((m) => m.label).join(", ")}: stock up before them.`
            : "Last year's line appears once BUSY holds the year before to compare with."
        }`}
      >
        <SpecialistTakeaway text={a.takeaways.seasons} />
        <Card
          icon={<CalendarRange size={14} />}
          title={`This financial year (${a.seasons.fyLabel}) against last year`}
          aside={
            a.seasons.yoy !== null && a.seasons.sameMonthsPrev > 0
              ? `${a.seasons.yoy >= 0 ? "+" : ""}${a.seasons.yoy.toFixed(1)}% YoY`
              : "Monthly trend"
          }
        >
          <div className="p-4">
            <SeasonChart data={a.seasons.months} fyLabel={a.seasons.fyLabel} />
          </div>
        </Card>
        {seasonal && <AnalysisSeasonalSection data={seasonal} />}
      </Section>

      {/* Footnote */}
      <footer className="mt-8 rounded-xl border border-rule/80 bg-surface/70 px-4 py-3 text-xs leading-relaxed text-ink-3">
        Margins use each item&rsquo;s average purchase cost from this year&rsquo;s purchase bills (or its purchase price in BUSY); supplier rebates and credit notes are not on purchase bills, so the
        real margin is a little higher. <strong className="font-semibold text-ink-2">{pct(a.cur.costedShare, 0)}</strong> of sales in these dates could be costed.
      </footer>
    </AdminSurfaceMotion>
  );
}
