import Link from "next/link";
import type { Metadata } from "next";
import {
  ArrowUpRight,
  Banknote,
  CalendarDays,
  Clock,
  CreditCard,
  Download,
  Landmark,
  Layers,
  Receipt,
  Store,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { dateRange, num, page, str, tradingDayNear, type SearchParams } from "@/lib/queries/common";
import { PAY_FILTERS, VOUCHER_SORTS, getSalesSummary, listSeries, listVouchers, type PayFilter } from "@/lib/queries/vouchers";
import { monthlyTotals } from "@/lib/queries/reports";
import { VCH } from "@/lib/busy";
import { numFilter, oneOf, readSort } from "@/lib/sort";
import { getSettings } from "@/lib/store";
import { rangeText } from "@/lib/periods";
import { compact, int, money } from "@/lib/format";
import { hrefWith } from "@/lib/url";
import { Field, FilterBar, Pagination } from "@/components/ui";
import { PeriodSection } from "@/components/period-picker";
import { RangeFields, SortSelect } from "@/components/sort";
import { PrintButton } from "@/components/print-button";
import { AdminSurfaceMotion } from "@/components/admin/admin-surface-motion";
import { SalesInvoiceLedger } from "@/components/sales-invoice-ledger";

export const metadata: Metadata = { title: "Sales invoices" };

const PAY_LABELS: Record<PayFilter, string> = {
  any: "Any payment",
  cash: "Paid by cash",
  card: "Paid by card",
  cheque: "Paid by cheque",
  credit: "On account (credit)",
};

const PAY_SHORT: Record<PayFilter, string> = {
  any: "All bills",
  cash: "Cash",
  card: "Card",
  cheque: "Cheque",
  credit: "On account",
};

const SORT_LABELS: Record<string, string> = {
  "date:desc": "Newest first",
  "date:asc": "Oldest first",
  "amount:desc": "Largest amount",
  "amount:asc": "Smallest amount",
  "party:asc": "Customer A–Z",
  "party:desc": "Customer Z–A",
  "number:asc": "Bill number",
  "number:desc": "Bill number (Z–A)",
  "lines:desc": "Most lines",
  "lines:asc": "Fewest lines",
  "cash:desc": "Highest cash",
  "card:desc": "Highest card",
  "cheque:desc": "Highest cheque",
  "series:asc": "Counter A–Z",
};

function cleanSeries(name: string) {
  return name.replace(/^\d{2}/, "").trim();
}

export default async function SalesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireUser("sales");
  const sp = await searchParams;
  const { from, to, data } = await dateRange(sp);
  const q = str(sp, "q");
  const series = num(sp, "series");
  const minAmount = numFilter(sp, "min");
  const maxAmount = numFilter(sp, "max");
  const pay = oneOf(sp, "pay", PAY_FILTERS);
  const sort = readSort(sp, VOUCHER_SORTS, "date");
  const pg = page(sp, 50);

  const baseFilter = { types: [VCH.SALES], from, to, q, series, minAmount, maxAmount };
  const singleDay = from === to;
  const [list, summary, periodMix, seriesList, settings, monthly, tradingBefore, tradingAfter] = await Promise.all([
    listVouchers({ ...baseFilter, pay, orderBy: sort.orderBy, offset: pg.offset, pageSize: pg.pageSize }),
    getSalesSummary({ ...baseFilter, pay }),
    pay !== "any" ? getSalesSummary({ ...baseFilter, pay: "any" }) : Promise.resolve(null),
    listSeries([VCH.SALES]),
    getSettings(),
    monthlyTotals(VCH.SALES).catch(() => ({}) as Record<string, number>),
    singleDay ? tradingDayNear(from, -1, VCH.SALES).catch(() => null) : Promise.resolve(null),
    singleDay ? tradingDayNear(from, 1, VCH.SALES).catch(() => null) : Promise.resolve(null),
  ]);

  const mix = periodMix ?? summary;
  const dealerCodes = new Set(settings.dealerSeries ?? []);
  const dealerSeriesNames = new Set(seriesList.filter((s) => dealerCodes.has(s.code)).map((s) => s.name));
  const selectedSeries = series ? seriesList.find((s) => s.code === series) : undefined;

  const avgBill = summary.count > 0 ? summary.amount / summary.count : 0;
  const settledTotal = summary.cashAmount + summary.cardAmount + summary.chequeAmount;
  const settledPct = summary.amount > 0 ? Math.min(100, (settledTotal / summary.amount) * 100) : 0;
  const creditPct = summary.amount > 0 ? Math.min(100, (summary.creditAmount / summary.amount) * 100) : 0;

  // Proportions for the glossy payment-mix bar inside the Hero
  const mixDenom = mix.cashAmount + mix.cardAmount + mix.chequeAmount + mix.creditAmount || 1;
  const mixSegments: { key: PayFilter; label: string; amount: number; count: number; pct: number; color: string; dot: string }[] = [
    {
      key: "cash",
      label: "Cash",
      amount: mix.cashAmount,
      count: mix.cashCount,
      pct: (mix.cashAmount / mixDenom) * 100,
      color: "linear-gradient(90deg, #1f8a57 0%, #34d399 100%)",
      dot: "#34d399",
    },
    {
      key: "card",
      label: "Card",
      amount: mix.cardAmount,
      count: mix.cardCount,
      pct: (mix.cardAmount / mixDenom) * 100,
      color: "linear-gradient(90deg, #0d9488 0%, #2dd4bf 100%)",
      dot: "#2dd4bf",
    },
    {
      key: "cheque",
      label: "Cheque",
      amount: mix.chequeAmount,
      count: mix.chequeCount,
      pct: (mix.chequeAmount / mixDenom) * 100,
      color: "linear-gradient(90deg, #3b6998 0%, #60a5fa 100%)",
      dot: "#60a5fa",
    },
    {
      key: "credit",
      label: "On account",
      amount: mix.creditAmount,
      count: mix.creditCount,
      pct: (mix.creditAmount / mixDenom) * 100,
      color: "linear-gradient(90deg, #d97706 0%, #fbbf24 100%)",
      dot: "#fbbf24",
    },
  ];

  const resetHref = hrefWith("/sales", { from: str(sp, "from"), to: str(sp, "to") });
  const exportHref = hrefWith(
    "/api/export/sales",
    {},
    {
      from,
      to,
      q: q || null,
      series: series ? String(series) : null,
      min: minAmount === null ? null : String(minAmount),
      max: maxAmount === null ? null : String(maxAmount),
      pay: pay === "any" ? null : pay,
      sort: `${sort.key}:${sort.dir}`,
    },
  );

  const active =
    (series ? 1 : 0) +
    (minAmount !== null || maxAmount !== null ? 1 : 0) +
    (pay !== "any" ? 1 : 0) +
    (sort.isDefault ? 0 : 1);

  const activeChips: { key: string; label: string; href: string }[] = [];
  if (q) activeChips.push({ key: "q", label: `Search: "${q}"`, href: hrefWith("/sales", sp, { q: null, page: null }) });
  if (selectedSeries) {
    activeChips.push({
      key: "series",
      label: `Counter: ${cleanSeries(selectedSeries.name)}`,
      href: hrefWith("/sales", sp, { series: null, page: null }),
    });
  }
  if (pay !== "any") {
    activeChips.push({ key: "pay", label: PAY_LABELS[pay], href: hrefWith("/sales", sp, { pay: null, page: null }) });
  }
  if (minAmount !== null || maxAmount !== null) {
    const rangeLbl =
      minAmount !== null && maxAmount !== null
        ? `${money(minAmount)} – ${money(maxAmount)}`
        : minAmount !== null
          ? `≥ ${money(minAmount)}`
          : `≤ ${money(maxAmount!)}`;
    activeChips.push({ key: "amt", label: `Amount: ${rangeLbl}`, href: hrefWith("/sales", sp, { min: null, max: null, page: null }) });
  }
  if (!sort.isDefault) {
    const sk = `${sort.key}:${sort.dir}`;
    activeChips.push({
      key: "sort",
      label: `Sort: ${SORT_LABELS[sk] ?? `${sort.key} (${sort.dir})`}`,
      href: hrefWith("/sales", sp, { sort: null, dir: null, page: null }),
    });
  }

  const payTabs: { key: PayFilter; count: number; icon: React.ReactNode }[] = [
    { key: "any", count: mix.count, icon: <Layers size={13} aria-hidden /> },
    { key: "cash", count: mix.cashCount, icon: <Banknote size={13} aria-hidden /> },
    { key: "card", count: mix.cardCount, icon: <CreditCard size={13} aria-hidden /> },
    { key: "cheque", count: mix.chequeCount, icon: <Landmark size={13} aria-hidden /> },
    { key: "credit", count: mix.creditCount, icon: <Clock size={13} aria-hidden /> },
  ];

  return (
    <AdminSurfaceMotion className="sls-page space-y-4">
      {/* Monsoon Slate POS Register Hero */}
      <section className="sls-hero p-5 sm:p-6">
        <div className="sls-rim-beam" aria-hidden />
        <div className="sls-hero-pattern" aria-hidden />
        <div className="sls-hero-ticket hidden lg:block" aria-hidden />

        <div className="relative z-10">
          {/* Top bar: Eyebrow + Actions */}
          <div data-admin-hero-item className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#7fe0a5]/30 bg-[#1f6b47]/35 px-2.5 py-1 text-[0.68rem] font-bold uppercase tracking-wider text-[#a7f3d0]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#6be2a3]" aria-hidden />
                Register Ledger
              </span>
              <span
                data-public
                className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-2.5 py-1 text-xs font-medium text-[#d3e4dc]"
              >
                <CalendarDays size={12} className="text-[#a9d986]" aria-hidden />
                {rangeText({ from, to })}
              </span>
              {pay !== "any" && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#ffd07a]/35 bg-[#e07b12]/25 px-2.5 py-1 text-[0.7rem] font-semibold text-[#fde68a]">
                  {PAY_LABELS[pay]}
                </span>
              )}
            </div>

            <div className="no-print flex items-center gap-2">
              <a href={exportHref} className="sls-hero-btn" title="Download matching sales invoices as CSV">
                <Download size={14} aria-hidden />
                <span>Export CSV</span>
              </a>
              <PrintButton />
            </div>
          </div>

          {/* Title & Description */}
          <div data-admin-hero-item className="mt-3.5 max-w-2xl">
            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-[1.95rem]">Sales invoices</h1>
            <p className="mt-1 text-sm text-[#bed3ca]">
              POS and wholesale bills in the active period. Click any bill stamp to inspect line items, discounts, and settlement details.
            </p>
          </div>

          {/* 4 Frosted Register Spotlight KPI Tiles */}
          <div data-admin-hero-item className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
            {/* Tile 1: Total Billed */}
            <div data-admin-spot className="sls-hero-tile">
              <div className="flex items-center justify-between gap-2 text-xs text-[#b7cdc4]">
                <span className="font-medium">Total billed</span>
                <Receipt size={15} className="text-[#a9d986]" aria-hidden />
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold tracking-tight text-white">
                {money(summary.amount)}
              </div>
              <div data-public className="mt-1 text-xs text-[#9fb8ae]">
                {int(summary.count)} bill{summary.count === 1 ? "" : "s"} · {int(summary.distinctCustomers)} customer
                {summary.distinctCustomers === 1 ? "" : "s"}
              </div>
            </div>

            {/* Tile 2: Average & Peak Bill */}
            <div data-admin-spot className="sls-hero-tile">
              <div className="flex items-center justify-between gap-2 text-xs text-[#b7cdc4]">
                <span className="font-medium">Average bill</span>
                <TrendingUp size={15} className="text-[#5eead4]" aria-hidden />
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold tracking-tight text-white">
                {money(avgBill)}
              </div>
              <div data-sensitive className="tnum mt-1 text-xs text-[#9fb8ae]">
                Peak single bill {money(summary.maxAmount)}
              </div>
            </div>

            {/* Tile 3: Settled at Counter */}
            <div data-admin-spot data-tone="teal" className="sls-hero-tile">
              <div className="flex items-center justify-between gap-2 text-xs text-[#b7cdc4]">
                <span className="font-medium">Settled at counter</span>
                <Wallet size={15} className="text-[#5eead4]" aria-hidden />
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold tracking-tight text-[#d2faf4]">
                {money(settledTotal)}
              </div>
              <div data-sensitive className="tnum mt-1 text-xs text-[#9fb8ae]">
                {settledPct.toFixed(1)}% paid (Cash · Card · Cheque)
              </div>
            </div>

            {/* Tile 4: On Account (Credit) — interactive shortcut */}
            <Link
              href={hrefWith("/sales", sp, { pay: pay === "credit" ? null : "credit", page: null })}
              scroll={false}
              data-admin-spot
              data-tone={summary.creditAmount > 0.005 ? "amber" : undefined}
              className="sls-hero-tile group"
              title={pay === "credit" ? "Show all payment modes" : "Filter to bills left on account (credit)"}
            >
              <div className="flex items-center justify-between gap-2 text-xs text-[#f5d5a7]">
                <span className="font-medium">On account (credit)</span>
                <span className="inline-flex items-center gap-0.5 text-[0.68rem] font-semibold text-[#ffd07a]">
                  {pay === "credit" ? "Filtered" : "Filter"}
                  <ArrowUpRight size={12} className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden />
                </span>
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold tracking-tight text-[#ffe2a8]">
                {money(summary.creditAmount)}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-[#d6be9c]">
                <span data-public>
                  {int(summary.creditCount)} bill{summary.creditCount === 1 ? "" : "s"}
                </span>
                <span data-sensitive className="tnum">
                  {creditPct.toFixed(1)}% of total
                </span>
              </div>
            </Link>
          </div>

          {/* Interactive Payment Mix Proportion Ribbon */}
          {mix.count > 0 && (
            <div data-admin-hero-item className="mt-4 rounded-xl border border-white/10 bg-black/20 p-3 backdrop-blur-sm">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[0.72rem]">
                <span className="font-semibold uppercase tracking-wider text-[#b7cdc4]">Tender mix</span>
                <span data-public className="text-[#96b0a6]">
                  Click a mode to filter bills
                </span>
              </div>
              <div className="sls-mix-track" aria-hidden>
                {mixSegments
                  .filter((s) => s.amount > 0.005)
                  .map((s) => (
                    <div
                      key={s.key}
                      className="sls-mix-seg"
                      style={{
                        width: `${Math.max(2, s.pct)}%`,
                        background: s.color,
                        opacity: pay === "any" || pay === s.key ? 1 : 0.3,
                      }}
                    />
                  ))}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                {mixSegments.map((s) => {
                  const isOn = pay === s.key;
                  return (
                    <Link
                      key={s.key}
                      href={hrefWith("/sales", sp, { pay: isOn ? null : s.key, page: null })}
                      scroll={false}
                      className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-2.5 py-1.5 transition-colors lg:min-h-0 lg:px-2 lg:py-0.5 ${
                        isOn
                          ? "bg-white/16 text-white ring-1 ring-white/30"
                          : "text-[#cfe0d8] hover:bg-white/10 hover:text-white"
                      }`}
                    >
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.dot }} aria-hidden />
                      <span className="font-medium">{s.label}</span>
                      <span data-sensitive className="tnum font-semibold text-white">
                        {compact(s.amount)}
                      </span>
                      <span data-sensitive className="tnum text-[0.68rem] text-[#9eb7ad]">
                        ({s.pct.toFixed(0)}%)
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Period Picker */}
      <PeriodSection
        basePath="/sales"
        sp={sp}
        range={{ from, to }}
        span={data}
        monthly={monthly}
        tradingBefore={tradingBefore}
        tradingAfter={tradingAfter}
      />

      {/* Quick-Filter Command Strip: Payment Mode Tabs + Counter Switcher + Active Filter Chips */}
      <section aria-label="Quick filters" className="no-print sls-command-bar p-3 sm:px-4">
        <div className="flex flex-col gap-3">
          {/* Payment Mode Tabs */}
          <div className="-mx-3 flex items-center gap-1.5 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
            {payTabs.map((t) => {
              const isOn = pay === t.key;
              return (
                <Link
                  key={t.key}
                  href={hrefWith("/sales", sp, { pay: t.key === "any" ? null : t.key, page: null })}
                  scroll={false}
                  aria-current={isOn ? "true" : undefined}
                  data-active={isOn ? "true" : undefined}
                  data-mode={t.key}
                  className="sls-pay-tab"
                >
                  {t.icon}
                  <span>{PAY_SHORT[t.key]}</span>
                  <span
                    data-public
                    className={`tnum rounded-full px-1.5 py-0.5 text-[0.66rem] font-bold leading-none ${
                      isOn ? "bg-white/20 text-current" : "bg-sunken text-ink-3"
                    }`}
                  >
                    {int(t.count)}
                  </span>
                </Link>
              );
            })}
          </div>

          {/* Counter Quick-Switch Pills (shown when multiple counters exist) */}
          {seriesList.length > 1 && (
            <div className="flex items-center gap-2 border-t border-rule/80 pt-2.5">
              <span className="hidden shrink-0 items-center gap-1 text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3 sm:inline-flex">
                <Store size={12} aria-hidden />
                Counter
              </span>
              <div className="-mx-3 flex flex-1 items-center gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
                <Link
                  href={hrefWith("/sales", sp, { series: null, page: null })}
                  scroll={false}
                  data-active={!series ? "true" : undefined}
                  className="sls-counter-pill"
                >
                  All counters
                </Link>
                {seriesList.map((s) => {
                  const isOn = series === s.code;
                  const isDealer = dealerCodes.has(s.code);
                  return (
                    <Link
                      key={s.code}
                      href={hrefWith("/sales", sp, { series: isOn ? null : String(s.code), page: null })}
                      scroll={false}
                      data-active={isOn ? "true" : undefined}
                      data-dealer={isDealer ? "true" : undefined}
                      className="sls-counter-pill"
                    >
                      <span>{cleanSeries(s.name)}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          )}

          {/* Active Filter Chips */}
          {activeChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-rule/80 pt-2.5">
              <span className="text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3">Active:</span>
              {activeChips.map((chip) => (
                <Link key={chip.key} href={chip.href} scroll={false} className="sls-active-chip" title={`Remove ${chip.label}`}>
                  <span>{chip.label}</span>
                  <X size={12} aria-hidden />
                </Link>
              ))}
              <Link
                href={resetHref}
                scroll={false}
                className="ml-1 text-xs font-semibold text-ink-3 hover:text-danger hover:underline"
              >
                Clear all
              </Link>
            </div>
          )}
        </div>
      </section>

      {/* Precision Search & Range Filter Form */}
      <FilterBar
        resetHref={resetHref}
        activeCount={active}
        primary={
          <Field label="Bill number or customer">
            <input
              name="q"
              type="search"
              defaultValue={q}
              placeholder="e.g. W-0245 or Gunathilaka"
              className="field-input md:w-full"
            />
          </Field>
        }
      >
        {str(sp, "from") && <input type="hidden" name="from" value={str(sp, "from")} />}
        {str(sp, "to") && <input type="hidden" name="to" value={str(sp, "to")} />}
        <Field label="Counter">
          <select name="series" defaultValue={series || ""} className="field-input">
            <option value="">All counters</option>
            {seriesList.map((s) => (
              <option key={s.code} value={s.code}>
                {cleanSeries(s.name)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Paid by">
          <select name="pay" defaultValue={pay} className="field-input">
            {PAY_FILTERS.map((p) => (
              <option key={p} value={p}>
                {PAY_LABELS[p]}
              </option>
            ))}
          </select>
        </Field>
        <RangeFields label="Bill amount (LKR)" minName="min" maxName="max" min={minAmount} max={maxAmount} placeholderMin="From" placeholderMax="To" />
        <SortSelect
          sort={sort}
          choices={[
            ["date", "desc", "Newest first"],
            ["date", "asc", "Oldest first"],
            ["amount", "desc", "Largest amount"],
            ["amount", "asc", "Smallest amount"],
            ["party", "asc", "Customer A–Z"],
            ["number", "asc", "Bill number"],
            ["lines", "desc", "Most lines"],
          ]}
        />
      </FilterBar>

      {/* Sculpted Invoice Register Ledger + Mobile Receipt Tickets */}
      <SalesInvoiceLedger
        rows={list.rows}
        start={pg.offset}
        summary={summary}
        dealerSeriesNames={dealerSeriesNames}
        sorting={{ sort, base: "/sales", sp }}
        pageSize={pg.pageSize}
        resetHref={resetHref}
        footerSlot={<Pagination base="/sales" sp={sp} page={pg.page} pageSize={pg.pageSize} total={list.count} />}
      />
    </AdminSurfaceMotion>
  );
}
