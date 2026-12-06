import Link from "next/link";
import type { Metadata } from "next";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  CalendarDays,
  Download,
  Landmark,
  Layers,
  Scale,
  Wallet,
  X,
} from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { GROUP, VCH } from "@/lib/busy";
import { dateRange, num, page, str, type SearchParams } from "@/lib/queries/common";
import {
  PAYMENT_FLOW_FILTERS,
  PAYMENT_SORTS,
  getPaymentAccountBreakdown,
  getPaymentsSummary,
  listPaymentParties,
  listPaymentsAndReceipts,
  monthlyPaymentsTotals,
  type PaymentFlowFilter,
} from "@/lib/queries/payments";
import { numFilter, oneOf, readSort } from "@/lib/sort";
import { rangeText } from "@/lib/periods";
import { compact, int, money } from "@/lib/format";
import { hrefWith } from "@/lib/url";
import { Field, FilterBar, Pagination } from "@/components/ui";
import { PeriodSection } from "@/components/period-picker";
import { RangeFields, SortSelect } from "@/components/sort";
import { SearchSelect } from "@/components/search-select";
import { PrintButton } from "@/components/print-button";
import { AdminSurfaceMotion } from "@/components/admin/admin-surface-motion";
import { PaymentsLedger } from "@/components/payments-ledger";

export const metadata: Metadata = { title: "Payments & receipts" };

const FLOW_LABELS: Record<PaymentFlowFilter, string> = {
  all: "All entries",
  receipts: "Receipts (Money in)",
  payments: "Payments (Money out)",
};

const FLOW_SHORT: Record<PaymentFlowFilter, string> = {
  all: "All entries",
  receipts: "Receipts",
  payments: "Payments",
};

const SORT_LABELS: Record<string, string> = {
  "date:desc": "Newest first",
  "date:asc": "Oldest first",
  "amount:desc": "Largest amount",
  "amount:asc": "Smallest amount",
  "party:asc": "Party A–Z",
  "party:desc": "Party Z–A",
  "account:asc": "Cash / Bank A–Z",
  "account:desc": "Cash / Bank Z–A",
  "number:asc": "Voucher number",
  "number:desc": "Voucher number (Z–A)",
  "type:asc": "Type (Receipt first)",
  "type:desc": "Type (Payment first)",
};

const CHANNEL_GRADIENTS = [
  { bg: "linear-gradient(90deg, #1f8a57 0%, #34d399 100%)", dot: "#34d399" },
  { bg: "linear-gradient(90deg, #0d9488 0%, #2dd4bf 100%)", dot: "#2dd4bf" },
  { bg: "linear-gradient(90deg, #3b6998 0%, #60a5fa 100%)", dot: "#60a5fa" },
  { bg: "linear-gradient(90deg, #d97706 0%, #fbbf24 100%)", dot: "#fbbf24" },
  { bg: "linear-gradient(90deg, #6366f1 0%, #a5b4fc 100%)", dot: "#a5b4fc" },
];

function isCashAccount(groupCode: number | null, name: string): boolean {
  if (groupCode === GROUP.CASH_IN_HAND) return true;
  if (groupCode === GROUP.BANK_ACCOUNTS) return false;
  return /cash/i.test(name);
}

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireUser("vouchers");
  const sp = await searchParams;
  const { from, to, data } = await dateRange(sp);
  const q = str(sp, "q");
  const flow = oneOf(sp, "flow", PAYMENT_FLOW_FILTERS);
  const account = num(sp, "account");
  const party = num(sp, "party");
  const minAmount = numFilter(sp, "min");
  const maxAmount = numFilter(sp, "max");
  const sort = readSort(sp, PAYMENT_SORTS, "date");
  const pg = page(sp, 50);

  const baseFilter = { from, to, flow, q, party, account, minAmount, maxAmount };
  const [list, summary, accounts, parties, monthly] = await Promise.all([
    listPaymentsAndReceipts({ ...baseFilter, orderBy: sort.orderBy, offset: pg.offset, pageSize: pg.pageSize }),
    getPaymentsSummary(baseFilter),
    getPaymentAccountBreakdown({ from, to, flow, q, party, minAmount, maxAmount }),
    listPaymentParties(),
    monthlyPaymentsTotals(flow),
  ]);

  const selectedAccount = account ? accounts.find((a) => a.accountCode === account) : undefined;
  const selectedParty = party ? parties.find((p) => p.code === party) : undefined;

  const netCashflow = summary.receiptAmount - summary.paymentAmount;
  const avgReceipt = summary.receiptCount > 0 ? summary.receiptAmount / summary.receiptCount : 0;
  const avgPayment = summary.paymentCount > 0 ? summary.paymentAmount / summary.paymentCount : 0;
  const grossVolume = summary.cashAmount + summary.bankAmount;
  const cashPct = grossVolume > 0 ? (summary.cashAmount / grossVolume) * 100 : 0;
  const bankPct = grossVolume > 0 ? (summary.bankAmount / grossVolume) * 100 : 0;

  const totalAccountVolume = accounts.reduce((s, a) => s + a.totalAmount, 0) || 1;
  const channelSegments = accounts.slice(0, 5).map((a, idx) => {
    const palette = CHANNEL_GRADIENTS[idx % CHANNEL_GRADIENTS.length]!;
    return {
      ...a,
      pct: (a.totalAmount / totalAccountVolume) * 100,
      color: palette.bg,
      dot: palette.dot,
      isCash: isCashAccount(a.accountGroupCode, a.accountName),
    };
  });

  const resetHref = hrefWith("/payments", { from: str(sp, "from"), to: str(sp, "to") });
  const exportHref = hrefWith(
    "/api/export/payments",
    {},
    {
      from,
      to,
      flow: flow === "all" ? null : flow,
      q: q || null,
      account: account ? String(account) : null,
      party: party ? String(party) : null,
      min: minAmount === null ? null : String(minAmount),
      max: maxAmount === null ? null : String(maxAmount),
      sort: `${sort.key}:${sort.dir}`,
    },
  );

  const active =
    (flow !== "all" ? 1 : 0) +
    (account ? 1 : 0) +
    (party ? 1 : 0) +
    (minAmount !== null || maxAmount !== null ? 1 : 0) +
    (sort.isDefault ? 0 : 1);

  const activeChips: { key: string; label: string; href: string }[] = [];
  if (q) activeChips.push({ key: "q", label: `Search: "${q}"`, href: hrefWith("/payments", sp, { q: null, page: null }) });
  if (flow !== "all") {
    activeChips.push({ key: "flow", label: FLOW_LABELS[flow], href: hrefWith("/payments", sp, { flow: null, page: null }) });
  }
  if (account) {
    activeChips.push({
      key: "account",
      label: `Account: ${selectedAccount?.accountName ?? `#${account}`}`,
      href: hrefWith("/payments", sp, { account: null, page: null }),
    });
  }
  if (party) {
    activeChips.push({
      key: "party",
      label: `Party: ${selectedParty?.name ?? `#${party}`}`,
      href: hrefWith("/payments", sp, { party: null, page: null }),
    });
  }
  if (minAmount !== null || maxAmount !== null) {
    const rangeLbl =
      minAmount !== null && maxAmount !== null
        ? `${money(minAmount)} – ${money(maxAmount)}`
        : minAmount !== null
          ? `≥ ${money(minAmount)}`
          : `≤ ${money(maxAmount!)}`;
    activeChips.push({
      key: "amt",
      label: `Amount: ${rangeLbl}`,
      href: hrefWith("/payments", sp, { min: null, max: null, page: null }),
    });
  }
  if (!sort.isDefault) {
    const sk = `${sort.key}:${sort.dir}`;
    activeChips.push({
      key: "sort",
      label: `Sort: ${SORT_LABELS[sk] ?? `${sort.key} (${sort.dir})`}`,
      href: hrefWith("/payments", sp, { sort: null, dir: null, page: null }),
    });
  }

  const flowTabs: { key: PaymentFlowFilter; count: number; icon: React.ReactNode }[] = [
    { key: "all", count: summary.scopeTotalCount, icon: <Layers size={13} aria-hidden /> },
    { key: "receipts", count: summary.scopeReceiptCount, icon: <ArrowDownLeft size={13} aria-hidden /> },
    { key: "payments", count: summary.scopePaymentCount, icon: <ArrowUpRight size={13} aria-hidden /> },
  ];

  const partyOptions = parties.map((p) => ({
    value: String(p.code),
    label: p.name,
    hint: p.groupName ? `${p.groupName} · ${p.count} vch` : `${p.count} vch`,
  }));

  return (
    <AdminSurfaceMotion className="pmt-page space-y-4">
      {/* Monsoon Slate Dual-Current Treasury Hero */}
      <section className="pmt-hero p-5 sm:p-6">
        <div className="pmt-rim-beam" aria-hidden />
        <div className="pmt-hero-mesh" aria-hidden />
        <div className="pmt-hero-rings hidden lg:block" aria-hidden />

        <div className="relative z-10">
          {/* Eyebrow & Actions */}
          <div data-admin-hero-item className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#7fe0a5]/30 bg-[#1f6b47]/35 px-2.5 py-1 text-[0.68rem] font-bold uppercase tracking-wider text-[#a7f3d0]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#6be2a3]" aria-hidden />
                Treasury Cashflow
              </span>
              <span
                data-public
                className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-2.5 py-1 text-xs font-medium text-[#d3e4dc]"
              >
                <CalendarDays size={12} className="text-[#a9d986]" aria-hidden />
                {rangeText({ from, to })}
              </span>
              {flow !== "all" && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[0.7rem] font-semibold ${
                    flow === "receipts"
                      ? "border-[#6be2a3]/35 bg-[#1f8a57]/30 text-[#a7f3d0]"
                      : "border-[#ffd07a]/35 bg-[#e07b12]/25 text-[#fde68a]"
                  }`}
                >
                  {FLOW_LABELS[flow]}
                </span>
              )}
            </div>

            <div className="no-print flex items-center gap-2">
              <a href={exportHref} className="pmt-hero-btn" title="Download matching payments and receipts as CSV">
                <Download size={14} aria-hidden />
                <span>Export CSV</span>
              </a>
              <PrintButton />
            </div>
          </div>

          {/* Title & Subtitle */}
          <div data-admin-hero-item className="mt-3.5 max-w-2xl">
            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-[1.95rem]">
              Payments &amp; receipts
            </h1>
            <p className="mt-1 text-sm text-[#bed3ca]">
              Customer collections and supplier or expense disbursements across cash and bank accounts. Open any voucher stamp for full ledger postings and bill settlements.
            </p>
          </div>

          {/* 4 Frosted Treasury Spotlight KPI Tiles */}
          <div data-admin-hero-item className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {/* Tile 1: Receipts (Money In) — Interactive Filter */}
            <Link
              href={hrefWith("/payments", sp, { flow: flow === "receipts" ? null : "receipts", page: null })}
              scroll={false}
              data-admin-spot
              data-tone="in"
              className="pmt-hero-tile group"
              title={flow === "receipts" ? "Show both receipts and payments" : "Filter to receipts (money in)"}
            >
              <div className="flex items-center justify-between gap-2 text-xs text-[#bdebd0]">
                <span className="font-medium">Receipts (inflow)</span>
                <span className="inline-flex items-center gap-0.5 text-[0.68rem] font-semibold text-[#86efac]">
                  {flow === "receipts" ? "Filtered" : "In"}
                  <ArrowDownLeft size={13} className="transition-transform group-hover:-translate-x-0.5 group-hover:translate-y-0.5" aria-hidden />
                </span>
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold tracking-tight text-[#d2faf4]">
                +{money(summary.receiptAmount)}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-[#9fc9b5]">
                <span data-public>
                  {int(summary.receiptCount)} receipt{summary.receiptCount === 1 ? "" : "s"}
                </span>
                {summary.receiptCount > 0 && (
                  <span data-sensitive className="tnum">
                    avg {compact(avgReceipt)}
                  </span>
                )}
              </div>
            </Link>

            {/* Tile 2: Payments (Money Out) — Interactive Filter */}
            <Link
              href={hrefWith("/payments", sp, { flow: flow === "payments" ? null : "payments", page: null })}
              scroll={false}
              data-admin-spot
              data-tone="out"
              className="pmt-hero-tile group"
              title={flow === "payments" ? "Show both receipts and payments" : "Filter to payments (money out)"}
            >
              <div className="flex items-center justify-between gap-2 text-xs text-[#f5d5a7]">
                <span className="font-medium">Payments (outflow)</span>
                <span className="inline-flex items-center gap-0.5 text-[0.68rem] font-semibold text-[#ffd07a]">
                  {flow === "payments" ? "Filtered" : "Out"}
                  <ArrowUpRight size={13} className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden />
                </span>
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold tracking-tight text-[#ffe2a8]">
                {summary.paymentAmount > 0.005 ? `−${money(summary.paymentAmount)}` : money(0)}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-[#d6be9c]">
                <span data-public>
                  {int(summary.paymentCount)} payment{summary.paymentCount === 1 ? "" : "s"}
                </span>
                {summary.paymentCount > 0 && (
                  <span data-sensitive className="tnum">
                    avg {compact(avgPayment)}
                  </span>
                )}
              </div>
            </Link>

            {/* Tile 3: Net Cashflow */}
            <div data-admin-spot data-tone={netCashflow >= 0 ? "teal" : "out"} className="pmt-hero-tile">
              <div className="flex items-center justify-between gap-2 text-xs text-[#b7cdc4]">
                <span className="font-medium">Net cashflow</span>
                <Scale size={15} className="text-[#5eead4]" aria-hidden />
              </div>
              <div
                data-sensitive
                className={`tnum mt-2 font-display text-2xl font-bold tracking-tight ${
                  netCashflow >= 0 ? "text-white" : "text-[#ffe2a8]"
                }`}
              >
                {netCashflow >= 0 ? "+" : "−"}
                {money(Math.abs(netCashflow))}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-[#9fb8ae]">
                <span data-public>
                  {int(summary.distinctParties)} part{summary.distinctParties === 1 ? "y" : "ies"}
                </span>
                <span data-sensitive className="tnum">
                  Peak {compact(summary.maxAmount)}
                </span>
              </div>
            </div>

            {/* Tile 4: Cash vs Bank / Cheque Channels */}
            <div data-admin-spot className="pmt-hero-tile">
              <div className="flex items-center justify-between gap-2 text-xs text-[#b7cdc4]">
                <span className="font-medium">Cash vs bank / cheque</span>
                <Landmark size={15} className="text-[#a9d986]" aria-hidden />
              </div>
              <div data-sensitive className="tnum mt-2 flex items-baseline gap-2 font-display text-xl font-bold tracking-tight text-white">
                <span>{compact(summary.cashAmount)}</span>
                <span className="text-xs font-medium text-[#8ba69c]">/</span>
                <span className="text-[#99f6e4]">{compact(summary.bankAmount)}</span>
              </div>
              <div data-sensitive className="tnum mt-1 text-xs text-[#9fb8ae]">
                {grossVolume > 0
                  ? `${cashPct.toFixed(0)}% cash · ${bankPct.toFixed(0)}% bank, card & chq`
                  : "No channel volume in range"}
              </div>
            </div>
          </div>

          {/* Interactive Cash & Bank Channel Proportion Strip */}
          {channelSegments.length > 0 && (
            <div data-admin-hero-item className="mt-4 rounded-xl border border-white/10 bg-black/20 p-3 backdrop-blur-sm">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[0.72rem]">
                <span className="font-semibold uppercase tracking-wider text-[#b7cdc4]">Cash &amp; bank channels</span>
                <span data-public className="text-[#96b0a6]">
                  Click an account to filter entries
                </span>
              </div>
              <div className="pmt-flow-track" aria-hidden>
                {channelSegments
                  .filter((s) => s.totalAmount > 0.005)
                  .map((s) => (
                    <div
                      key={s.accountCode}
                      className="pmt-flow-seg"
                      style={{
                        width: `${Math.max(2, s.pct)}%`,
                        background: s.color,
                        opacity: !account || account === s.accountCode ? 1 : 0.28,
                      }}
                    />
                  ))}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                {channelSegments.map((s) => {
                  const isOn = account === s.accountCode;
                  return (
                    <Link
                      key={s.accountCode}
                      href={hrefWith("/payments", sp, { account: isOn ? null : String(s.accountCode), page: null })}
                      scroll={false}
                      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 transition-colors ${
                        isOn
                          ? "bg-white/16 text-white ring-1 ring-white/30"
                          : "text-[#cfe0d8] hover:bg-white/10 hover:text-white"
                      }`}
                    >
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.dot }} aria-hidden />
                      <span className="font-medium">{s.accountName}</span>
                      <span data-sensitive className="tnum font-semibold text-white">
                        {compact(s.totalAmount)}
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

      {/* Period Picker with Monthly Cashflow Bars */}
      <PeriodSection
        basePath="/payments"
        sp={sp}
        range={{ from, to }}
        span={data}
        vchType={flow === "payments" ? VCH.PAYMENT : VCH.RECEIPT}
        monthly={monthly}
        monthlyLabel={flow === "receipts" ? "receipts" : flow === "payments" ? "payments" : "cashflow"}
      />

      {/* Quick-Filter Command Strip: Flow Tabs + Cash/Bank Account Pills + Active Filter Chips */}
      <section aria-label="Quick filters" className="no-print pmt-command-bar p-3 sm:px-4">
        <div className="flex flex-col gap-3">
          {/* Directional Flow Tabs */}
          <div className="-mx-3 flex items-center gap-1.5 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
            {flowTabs.map((t) => {
              const isOn = flow === t.key;
              return (
                <Link
                  key={t.key}
                  href={hrefWith("/payments", sp, { flow: t.key === "all" ? null : t.key, page: null })}
                  scroll={false}
                  aria-current={isOn ? "true" : undefined}
                  data-active={isOn ? "true" : undefined}
                  data-flow={t.key}
                  className="pmt-flow-tab"
                >
                  {t.icon}
                  <span>{FLOW_SHORT[t.key]}</span>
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

          {/* Cash / Bank Account Quick-Switch Pills */}
          {accounts.length > 0 && (
            <div className="flex items-center gap-2 border-t border-rule/80 pt-2.5">
              <span className="hidden shrink-0 items-center gap-1 text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3 sm:inline-flex">
                <Wallet size={12} aria-hidden />
                Account
              </span>
              <div className="-mx-3 flex flex-1 items-center gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
                <Link
                  href={hrefWith("/payments", sp, { account: null, page: null })}
                  scroll={false}
                  data-active={!account ? "true" : undefined}
                  className="pmt-acc-pill"
                >
                  All accounts
                </Link>
                {accounts.map((a) => {
                  const isOn = account === a.accountCode;
                  const cash = isCashAccount(a.accountGroupCode, a.accountName);
                  return (
                    <Link
                      key={a.accountCode}
                      href={hrefWith("/payments", sp, { account: isOn ? null : String(a.accountCode), page: null })}
                      scroll={false}
                      data-active={isOn ? "true" : undefined}
                      data-kind={cash ? "cash" : "bank"}
                      className="pmt-acc-pill"
                    >
                      {cash ? <Banknote size={11} aria-hidden /> : <Landmark size={11} aria-hidden />}
                      <span>{a.accountName}</span>
                      <span data-public className="tnum text-[0.66rem] opacity-75">
                        {int(a.count)}
                      </span>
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
                <Link key={chip.key} href={chip.href} scroll={false} className="pmt-active-chip" title={`Remove ${chip.label}`}>
                  <span>{chip.label}</span>
                  <X size={12} aria-hidden />
                </Link>
              ))}
              <Link href={resetHref} scroll={false} className="ml-1 text-xs font-semibold text-ink-3 hover:text-danger hover:underline">
                Clear all
              </Link>
            </div>
          )}
        </div>
      </section>

      {/* Precision Search, Party, Account, Amount Range & Sort Filter Bar */}
      <FilterBar
        resetHref={resetHref}
        activeCount={active}
        primary={
          <Field label="Voucher no., party, bank, narration or ref">
            <input
              name="q"
              type="search"
              defaultValue={q}
              placeholder="e.g. SP AGRO, Boc-118803 or Cash"
              className="field-input md:w-full"
            />
          </Field>
        }
      >
        {str(sp, "from") && <input type="hidden" name="from" value={str(sp, "from")} />}
        {str(sp, "to") && <input type="hidden" name="to" value={str(sp, "to")} />}

        <Field label="Flow type">
          <select name="flow" defaultValue={flow} className="field-input">
            {PAYMENT_FLOW_FILTERS.map((fl) => (
              <option key={fl} value={fl}>
                {FLOW_LABELS[fl]}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Cash / Bank">
          <select name="account" defaultValue={account || ""} className="field-input">
            <option value="">All accounts</option>
            {accounts.map((a) => (
              <option key={a.accountCode} value={a.accountCode}>
                {a.accountName} ({int(a.count)})
              </option>
            ))}
            {account > 0 && !selectedAccount && <option value={account}>Account #{account}</option>}
          </select>
        </Field>

        <Field label="Party">
          <SearchSelect
            name="party"
            label="Party"
            emptyLabel="All parties"
            searchPlaceholder="Type customer or supplier..."
            defaultValue={party ? String(party) : ""}
            options={partyOptions}
            className="md:w-56"
          />
        </Field>

        <RangeFields
          label="Amount (LKR)"
          minName="min"
          maxName="max"
          min={minAmount}
          max={maxAmount}
          placeholderMin="From"
          placeholderMax="To"
        />

        <SortSelect
          sort={sort}
          choices={[
            ["date", "desc", "Newest first"],
            ["date", "asc", "Oldest first"],
            ["amount", "desc", "Largest amount"],
            ["amount", "asc", "Smallest amount"],
            ["party", "asc", "Party A–Z"],
            ["account", "asc", "Cash / Bank A–Z"],
            ["number", "asc", "Voucher number"],
            ["type", "asc", "Type (Receipt first)"],
          ]}
        />
      </FilterBar>

      {/* Sculpted Payments & Receipts Ledger + Mobile Treasury Cards */}
      <PaymentsLedger
        rows={list.rows}
        start={pg.offset}
        summary={summary}
        sorting={{ sort, base: "/payments", sp }}
        pageSize={pg.pageSize}
        resetHref={resetHref}
        footerSlot={<Pagination base="/payments" sp={sp} page={pg.page} pageSize={pg.pageSize} total={list.total} />}
      />
    </AdminSurfaceMotion>
  );
}
