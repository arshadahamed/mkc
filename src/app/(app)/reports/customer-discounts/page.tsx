import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import type { Metadata } from "next";
import {
  ArrowUpRight,
  ChevronRight,
  Download,
  Flame,
  Layers,
  Percent,
  Printer,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag as TagIcon,
  TrendingDown,
  Users,
  X,
} from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { dateRange, num, page, str, tradingDayNear, type SearchParams } from "@/lib/queries/common";
import { DISCOUNT_SORTS, customerLastDiscounts, listSalesCustomers, monthlyTotals } from "@/lib/queries/reports";
import { getCustomerCard } from "@/lib/queries/customers";
import { numFilter, readSort } from "@/lib/sort";
import { RangeFields, SortHeader, SortSelect } from "@/components/sort";
import { SearchSelect } from "@/components/search-select";
import { getSettings } from "@/lib/store";
import { getBrand } from "@/lib/branding";
import { limitFor, limitSql } from "@/lib/discount-limits";
import { Check, DesktopTable, Empty, Field, FilterBar, Meta, MobileList, NoCell, NoHead, Pagination } from "@/components/ui";
import { compact, date, int, money, qty } from "@/lib/format";
import { hrefWith } from "@/lib/url";
import { PeriodSection } from "@/components/period-picker";
import { DiscountBadge, DiscountLegend, discountTone, InvoiceDate, NetPrice } from "@/components/discount-cells";
import { columnsFor } from "@/lib/columns";
import { ColumnsButton } from "@/components/columns-button";
import { AdminSurfaceMotion } from "@/components/admin/admin-surface-motion";
import { DiscountsA4Sheet, type A4CustomerDossier } from "@/components/discounts-a4-sheet";

export const metadata: Metadata = { title: "Customer discounts" };

/** Subtle column tints calibrated for both Light and Dark modes so the three key columns scan effortlessly. */
const COL = {
  discount: "bg-coconut-soft/35 dark:bg-coconut-soft/20",
  rate: "bg-brand-soft/40 dark:bg-brand-soft/25",
  invoice: "bg-sunken/45 dark:bg-sunken/30",
} as const;

function pct(n: number) {
  return `${Math.abs(n - Math.round(n)) < 0.05 ? Math.round(n) : n.toFixed(1)}%`;
}

function pctExact(n: number) {
  return `${n.toFixed(n % 1 ? 2 : 0)}%`;
}

function initials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}

export default async function CustomerDiscountsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser("reports");
  const sp = await searchParams;
  const [{ from, to, data }, settings, brand] = await Promise.all([dateRange(sp), getSettings(), getBrand()]);
  const { discountRules } = settings;

  const party = num(sp, "party");
  const q = str(sp, "q");
  // Checkbox defaults: "only discounted" on until the form has been submitted once.
  const submitted = str(sp, "f") === "1";
  const onlyDiscounted = submitted ? str(sp, "disc") === "1" : true;
  const limitExpr = limitSql(discountRules, "x.partyCode");
  const overLimit = Boolean(limitExpr) && str(sp, "over") === "1";
  const includeWalkIn = str(sp, "walkin") === "1";
  const minDiscPct = numFilter(sp, "minpct");
  const maxDiscPct = numFilter(sp, "maxpct");
  const sort = readSort(sp, DISCOUNT_SORTS, "party");
  // Rows are grouped under each customer only when sorted by customer.
  const grouped = sort.key === "party";
  const pg = page(sp, 100);

  const singleDay = from === to;
  const [{ rows, total, summary }, customers, customerCard, monthly, tradingBefore, tradingAfter] = await Promise.all([
    customerLastDiscounts({
      from,
      to,
      party,
      q,
      onlyDiscounted,
      includeWalkIn,
      minDiscPct,
      maxDiscPct,
      orderBy: sort.orderBy,
      limitSql: limitExpr,
      overLimit,
      offset: pg.offset,
      pageSize: pg.pageSize,
    }),
    listSalesCustomers(includeWalkIn),
    party ? getCustomerCard(party).catch(() => null) : Promise.resolve(null),
    monthlyTotals(9).catch(() => ({}) as Record<string, number>),
    singleDay ? tradingDayNear(from, -1, 9).catch(() => null) : Promise.resolve(null),
    singleDay ? tradingDayNear(from, 1, 9).catch(() => null) : Promise.resolve(null),
  ]);

  const selectedCustomer = party ? customers.find((c) => c.code === party) : undefined;
  const printHref = hrefWith("/reports/customer-discounts/print", {
    from: str(sp, "from") || undefined,
    to: str(sp, "to") || undefined,
    party: party ? String(party) : undefined,
    q: q || undefined,
    f: "1",
    disc: onlyDiscounted ? "1" : "0",
    walkin: includeWalkIn ? "1" : undefined,
    minpct: minDiscPct === null ? undefined : String(minDiscPct),
    maxpct: maxDiscPct === null ? undefined : String(maxDiscPct),
    over: overLimit ? "1" : undefined,
    sort: sort.isDefault ? undefined : `${sort.key}:${sort.dir}`,
  });
  const custLimit = party ? limitFor(discountRules, party) : null;
  const a4Customer: A4CustomerDossier | null = customerCard
    ? {
        code: customerCard.customer.code,
        name: customerCard.customer.name,
        groupName: customerCard.customer.groupName,
        address: [customerCard.customer.address1, customerCard.customer.address2].filter(Boolean).join(", "),
        phone: [customerCard.customer.mobile, customerCard.customer.telNo].filter(Boolean).join(" · "),
        balance: Number(customerCard.customer.balance ?? 0),
        bills: Number(customerCard.sales.bills ?? 0),
        totalBought: Number(customerCard.sales.amount ?? 0),
        lastBill: customerCard.sales.lastBill ? new Date(customerCard.sales.lastBill).toISOString() : null,
        avgDiscPct: customerCard.sales.listValue > 0 ? (customerCard.sales.discount / customerCard.sales.listValue) * 100 : 0,
        pendingCount: Number(customerCard.pending.count ?? 0),
        pendingAmount: Number(customerCard.pending.amount ?? 0),
        discountLimit: custLimit,
      }
    : selectedCustomer
      ? {
          code: selectedCustomer.code,
          name: selectedCustomer.name,
          groupName: null,
          address: selectedCustomer.town?.replace(/[\s,]+$/, "") ?? "",
          phone: "",
          balance: 0,
          bills: 0,
          totalBought: rows.reduce((s, r) => s + Number(r.amount), 0),
          lastBill: rows[0]?.date ? new Date(rows[0].date).toISOString() : null,
          avgDiscPct: summary.totalListValue > 0 ? (summary.totalDiscAmount / summary.totalListValue) * 100 : 0,
          pendingCount: 0,
          pendingAmount: 0,
          discountLimit: custLimit,
        }
      : null;
  const a4ScopeLabel = [
    overLimit ? "Over policy limit" : onlyDiscounted ? "Discounted items only" : "All products (incl. full-price)",
    minDiscPct !== null && maxDiscPct !== null
      ? `${minDiscPct}%–${maxDiscPct}%`
      : minDiscPct !== null
        ? `≥ ${minDiscPct}%`
        : maxDiscPct !== null
          ? `≤ ${maxDiscPct}%`
          : "",
    includeWalkIn ? "Walk-in included" : "",
    q ? `Match "${q}"` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const exportParams = {
    from,
    to,
    party: party ? String(party) : "",
    q,
    disc: onlyDiscounted ? "1" : "0",
    walkin: includeWalkIn ? "1" : "0",
    minpct: minDiscPct === null ? "" : String(minDiscPct),
    maxpct: maxDiscPct === null ? "" : String(maxDiscPct),
    over: overLimit ? "1" : "",
    sort: `${sort.key}:${sort.dir}`,
  };
  const activeCount = [party, !onlyDiscounted, includeWalkIn, overLimit, minDiscPct !== null || maxDiscPct !== null, !sort.isDefault].filter(Boolean).length;
  const isOver = (r: { discPct: number; discPerUnit: number; discLimit: number | null }) =>
    r.discLimit !== null && Math.abs(r.discPerUnit) >= 0.005 && r.discPct > r.discLimit + 0.005;

  // Full-result telemetry derived from window aggregates (all matching pairs, not just current page)
  const weightedAvgPct = summary.totalListValue > 0 ? (summary.totalDiscAmount / summary.totalListValue) * 100 : 0;
  const discountedTotal = summary.lightCount + summary.mediumCount + summary.strongCount;
  const bandDenom = discountedTotal || 1;
  const lightShare = (summary.lightCount / bandDenom) * 100;
  const mediumShare = (summary.mediumCount / bandDenom) * 100;
  const strongShare = (summary.strongCount / bandDenom) * 100;
  const distinctCustomersOnPage = new Set(rows.map((r) => r.partyCode)).size;

  // Quick-filter URL builder (preserves active date range, customer, query, walk-in preference)
  const baseQuick: Record<string, string | undefined> = {
    from: str(sp, "from") || undefined,
    to: str(sp, "to") || undefined,
    party: party ? String(party) : undefined,
    q: q || undefined,
    walkin: includeWalkIn ? "1" : undefined,
    f: "1",
  };
  const quickUrl = (overrides: Record<string, string | undefined>) =>
    hrefWith("/reports/customer-discounts", { ...baseQuick, ...overrides });

  const isDefaultDiscounted = onlyDiscounted && !overLimit && minDiscPct === null && maxDiscPct === null;
  const isDeepBand = onlyDiscounted && !overLimit && minDiscPct === 25 && maxDiscPct === null;
  const isMediumBand = onlyDiscounted && !overLimit && minDiscPct === 10 && maxDiscPct !== null && maxDiscPct >= 24.99 && maxDiscPct <= 25;
  const isLightBand = onlyDiscounted && !overLimit && minDiscPct === null && maxDiscPct !== null && maxDiscPct < 10;
  const isHighestSort = sort.key === "discount" && sort.dir === "desc";

  const showingFrom = total ? pg.offset + 1 : 0;
  const showingTo = Math.min(pg.offset + rows.length, total);

  const H = { sort, base: "/reports/customer-discounts", sp };
  const cols = columnsFor(user, "customer-discounts");
  const showCode = cols.includes("code");
  const HEAD: Record<string, ReactNode> = {
    party: <SortHeader label="Customer" k="party" {...H} />,
    item: <SortHeader label="Product" k="item" {...H} />,
    code: <th>Item code</th>,
    invoice: (
      <SortHeader
        label="Last invoiced"
        k="date"
        dir="desc"
        className={COL.invoice}
        tip="Date of the latest bill with this product for this customer in the period. The chip shows how long ago: green within 30 days, orange within 90, grey older."
        {...H}
      />
    ),
    qty: <SortHeader label="Qty" k="qty" dir="desc" className="num" tip="Quantity on that last bill, in the unit it was sold in." {...H} />,
    listPrice: <SortHeader label="List price" k="listPrice" dir="desc" className="num" tip="The price before any discount (MRP) on that bill." {...H} />,
    discount: (
      <SortHeader
        label="Discount"
        k="discount"
        dir="desc"
        className={`num ${COL.discount}`}
        tip="Discount on the last bill as a share of the list price. Stronger orange means a bigger discount; red means it is over this customer's limit (Settings > Alerts)."
        {...H}
      />
    ),
    discUnit: <SortHeader label="Disc. / unit" k="discUnit" dir="desc" className="num" tip="Rupees taken off each unit." {...H} />,
    discAmount: <SortHeader label="Disc. amount" k="discAmount" dir="desc" className="num" tip="Discount per unit × quantity: the money given away on that line." {...H} />,
    rate: (
      <SortHeader
        label="Net price"
        k="rate"
        dir="desc"
        className={`num ${COL.rate}`}
        tip="What the customer actually paid per unit after the discount."
        {...H}
      />
    ),
    amount: <SortHeader label="Line amount" k="amount" dir="desc" className="num" tip="Net price × quantity on that bill line." {...H} />,
    times: <SortHeader label="Times bought" k="times" dir="desc" className="num" tip="How many bills in the period had this product for this customer." {...H} />,
    totalQty: <th className="num">Total qty</th>,
  };

  const cell = (k: string, r: (typeof rows)[number], firstOfParty: boolean): ReactNode => {
    const hasDisc = Math.abs(r.discPerUnit) >= 0.005;
    switch (k) {
      case "party":
        return (
          <td className="font-medium">
            {firstOfParty ? (
              <Link href={`/customers/${r.partyCode}`} className="group/party inline-flex items-center gap-2 font-semibold text-ink hover:text-brand-strong">
                {grouped && (
                  <span
                    aria-hidden
                    className="grid size-6 shrink-0 place-items-center rounded-md bg-brand-soft text-[0.65rem] font-bold tracking-tight text-brand-strong ring-1 ring-brand/15"
                  >
                    {initials(r.party)}
                  </span>
                )}
                <span className="group-hover/party:underline">{r.party}</span>
              </Link>
            ) : null}
          </td>
        );
      case "item":
        return (
          <td>
            <Link href={hrefWith(`/items/${r.itemCode}`, { from, to })} className="font-medium text-ink hover:text-brand-strong">
              {r.item}
            </Link>
            {r.alias && !showCode && (
              <span className="ml-2 inline-block rounded bg-sunken px-1.5 py-px font-mono text-[0.68rem] text-ink-3">{r.alias}</span>
            )}
          </td>
        );
      case "code":
        return <td className="whitespace-nowrap font-mono text-xs text-ink-3">{r.alias}</td>;
      case "invoice":
        return (
          <td className={COL.invoice}>
            <InvoiceDate when={r.date} vchNo={r.vchNo} vchCode={r.vchCode} />
          </td>
        );
      case "qty":
        return (
          <td className="num">
            {qty(r.qty)} <span className="text-xs text-ink-3">{r.unit}</span>
          </td>
        );
      case "listPrice":
        return <td className="num text-ink-2">{money(r.listPrice)}</td>;
      case "discount":
        return (
          <td className={`num ${COL.discount}`}>
            <DiscountBadge pct={r.discPct} perUnit={r.discPerUnit} listPrice={r.listPrice} rate={r.rate} unit={r.unit} limit={r.discLimit} over={isOver(r)} />
            {isOver(r) && <div className="mt-0.5 text-[0.7rem] font-semibold text-danger">over {pctExact(r.discLimit!)} limit</div>}
          </td>
        );
      case "discUnit":
        return <td className="num text-ink-2">{hasDisc ? money(r.discPerUnit) : ""}</td>;
      case "discAmount":
        return <td className="num font-medium text-coconut-ink">{hasDisc ? money(r.discAmount) : ""}</td>;
      case "rate":
        return (
          <td className={`num ${COL.rate}`}>
            <NetPrice rate={r.rate} unit={r.unit} listPrice={r.listPrice} />
          </td>
        );
      case "amount":
        return <td className="num font-semibold text-ink">{money(r.amount)}</td>;
      case "times":
        return (
          <td className="num">
            <span className="font-semibold text-ink">{int(r.times)}</span>
            {!cols.includes("totalQty") && <div className="text-xs text-ink-3">{qty(r.totalQty)} total</div>}
          </td>
        );
      case "totalQty":
        return <td className="num">{qty(r.totalQty)}</td>;
      default:
        return null;
    }
  };

  return (
    <AdminSurfaceMotion className="dsc-page">
      <div className="dsc-screen-only">
      {/* ==================== MONSOON SLATE DISCOUNT INTELLIGENCE HERO ==================== */}
      <header className="dsc-hero mb-5 p-5 sm:p-6">
        <div className="dsc-rim-beam" aria-hidden />
        <div className="dsc-hero-grid" aria-hidden />
        <div className="dsc-hero-glow" aria-hidden />

        <div className="relative z-10">
          {/* Top title + actions */}
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <div className="mb-2.5 flex flex-wrap items-center gap-2">
                <span
                  data-public
                  className="inline-flex items-center gap-2 rounded-full border border-[#ffbe6b]/30 bg-[#e07b12]/20 px-3 py-1 text-[0.72rem] font-medium text-[#ffe3bc] backdrop-blur-xs"
                >
                  <Percent size={12} className="text-[#ffd07a]" aria-hidden />
                  Price &amp; Discount Audit &middot; {date(from)} &ndash; {date(to)}
                </span>
                {selectedCustomer && (
                  <span
                    data-public
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#7fe0a5]/30 bg-[#1f6b47]/35 px-3 py-1 text-[0.72rem] font-semibold text-[#d7f9e6]"
                  >
                    <Users size={12} aria-hidden />
                    {selectedCustomer.name}
                  </span>
                )}
                {includeWalkIn && (
                  <span data-public className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.07] px-2.5 py-1 text-[0.7rem] font-medium text-[#d4e5df]">
                    Walk-in included
                  </span>
                )}
              </div>

              <h1 className="font-display text-[1.7rem] font-bold leading-tight tracking-tight text-white md:text-[2rem]">
                Discounts, all customers
              </h1>
              <p className="mt-1.5 max-w-[68ch] text-sm leading-relaxed text-[#bdd0c9]">
                For every customer and product, the latest sales invoice in the period &mdash; list price, discount percentage, and net rate actually paid.
              </p>
            </div>

            <div className="no-print flex flex-wrap items-center gap-2">
              {user.role === "admin" && (
                <Link
                  href="/admin/settings?tab=alerts"
                  className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-white/14 bg-white/[0.07] px-3.5 text-xs font-semibold text-[#dbece3] backdrop-blur-xs transition-colors hover:border-[#ffbe6b]/45 hover:bg-white/[0.13] hover:text-white md:h-9"
                >
                  <SlidersHorizontal size={13} className="text-[#ffd07a]" aria-hidden />
                  Discount limits
                  <ArrowUpRight size={12} className="opacity-70" aria-hidden />
                </Link>
              )}
              <Link
                href={printHref}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#ffd07a]/35 bg-[#e07b12]/25 px-3.5 text-xs font-semibold text-[#ffe6be] backdrop-blur-xs transition-all hover:border-[#ffd07a]/65 hover:bg-[#e07b12]/40 hover:text-white md:h-9"
                title={selectedCustomer ? `Open A4 print statement for ${selectedCustomer.name}` : "Open A4 print preview studio"}
              >
                <Printer size={14} className="text-[#ffd07a]" aria-hidden />
                Print A4
              </Link>
              <Link
                prefetch={false}
                href={hrefWith("/api/export/customer-discounts", exportParams)}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-[#7fe0a5]/35 bg-[#1f6b47]/70 px-4 text-xs font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] backdrop-blur-xs transition-all hover:border-[#7fe0a5]/65 hover:bg-[#237a50] md:h-9"
              >
                <Download size={14} className="text-[#a9d986]" aria-hidden />
                Export CSV
              </Link>
            </div>
          </div>

          {/* 4 Live Discount Telemetry Bento Tiles */}
          <div className="mt-5 grid grid-cols-1 gap-3 xs:grid-cols-2 xl:grid-cols-4">
            {/* Tile 1: Matched pairs */}
            <div data-admin-spot data-admin-hero-item className="dsc-stat-tile">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5]">Matched pairs</span>
                <Layers size={14} className="text-[#8ad7a9]" aria-hidden />
              </div>
              <div data-public className="tnum mt-2 font-display text-2xl font-bold leading-none text-white sm:text-[1.65rem]">
                {int(total)}
              </div>
              <div data-public className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                {onlyDiscounted ? "Discounted latest lines" : "All latest invoice lines"}
                {distinctCustomersOnPage > 0 ? ` · ${int(distinctCustomersOnPage)} on page` : ""}
              </div>
            </div>

            {/* Tile 2: Total discount value & weighted avg % */}
            <div data-admin-spot data-admin-hero-item className="dsc-stat-tile">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5]">Discount value</span>
                <TrendingDown size={14} className="text-[#ffd07a]" aria-hidden />
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold leading-none text-[#ffe0b2] sm:text-[1.65rem]">
                {compact(summary.totalDiscAmount)}
              </div>
              <div data-sensitive className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                {summary.totalListValue > 0 ? `${pct(weightedAvgPct)} avg off ${compact(summary.totalListValue)} list` : "Latest bills combined"}
              </div>
            </div>

            {/* Tile 3: Discount band intensity bar */}
            <div data-admin-spot data-admin-hero-item className="dsc-stat-tile">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-xs font-medium text-[#b8cbc5]">Intensity spread</span>
                <span data-sensitive className="tnum shrink-0 whitespace-nowrap rounded-full bg-[#e07b12]/25 px-1.5 py-0.5 text-[0.66rem] font-bold text-[#ffd07a]">
                  Peak {pct(summary.maxDiscPct)}
                </span>
              </div>
              <div className="mt-2.5 flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-white/10" role="img" aria-label={`Discount spread: ${summary.lightCount} under 10%, ${summary.mediumCount} between 10 and 25%, ${summary.strongCount} at 25% or higher`}>
                {summary.lightCount > 0 && <span className="h-full rounded-l-full bg-[#f6c48d]" style={{ width: `${Math.max(4, lightShare)}%` }} />}
                {summary.mediumCount > 0 && <span className="h-full bg-[#e07b12]" style={{ width: `${Math.max(4, mediumShare)}%` }} />}
                {summary.strongCount > 0 && <span className="h-full rounded-r-full bg-[#b42318]" style={{ width: `${Math.max(4, strongShare)}%` }} />}
              </div>
              <div data-public className="tnum mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[0.68rem] text-[#b4cbc3]">
                <span className="inline-flex items-center gap-1">
                  <span className="size-1.5 rounded-full bg-[#f6c48d]" aria-hidden />
                  &lt;10%: <strong className="text-white">{int(summary.lightCount)}</strong>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="size-1.5 rounded-full bg-[#e07b12]" aria-hidden />
                  10–25%: <strong className="text-white">{int(summary.mediumCount)}</strong>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="size-1.5 rounded-full bg-[#f87171]" aria-hidden />
                  25%+: <strong className="text-white">{int(summary.strongCount)}</strong>
                </span>
              </div>
            </div>

            {/* Tile 4: Policy / Over-Limit Watch */}
            {limitExpr ? (
              <Link
                href={overLimit ? quickUrl({ disc: "1", over: undefined }) : quickUrl({ disc: "1", over: "1", minpct: undefined, maxpct: undefined, sort: "discount:desc" })}
                data-admin-spot
                data-admin-hero-item
                data-alert={summary.overLimitCount > 0 ? "true" : undefined}
                className="dsc-stat-tile group/alert"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/alert:text-white">
                    {overLimit ? "Showing over-limit" : "Over policy limit"}
                  </span>
                  {summary.overLimitCount > 0 ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="dev-beacon text-[#fca5a5]" aria-hidden />
                      <ShieldAlert size={14} className="text-[#fca5a5]" aria-hidden />
                    </span>
                  ) : (
                    <ShieldCheck size={14} className="text-[#7fe0a5]" aria-hidden />
                  )}
                </div>
                <div
                  data-public
                  className={`tnum mt-2 font-display text-2xl font-bold leading-none sm:text-[1.65rem] ${
                    summary.overLimitCount > 0 ? "text-[#fecaca]" : "text-[#7fe0a5]"
                  }`}
                >
                  {int(summary.overLimitCount)}
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[0.72rem] text-[#9bb3ab]">
                  <span className="truncate">
                    {summary.overLimitCount > 0
                      ? overLimit
                        ? "Click to clear filter"
                        : "Click to inspect breaches"
                      : "Every line within limits"}
                  </span>
                  <ChevronRight size={13} className="shrink-0 opacity-65 transition-transform group-hover/alert:translate-x-0.5" aria-hidden />
                </div>
              </Link>
            ) : (
              <div data-admin-spot data-admin-hero-item className="dsc-stat-tile">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#b8cbc5]">Limit rules</span>
                  <Sparkles size={14} className="text-[#5eead4]" aria-hidden />
                </div>
                <div className="mt-2 font-display text-lg font-bold leading-tight text-white">Not configured</div>
                <div className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                  {user.role === "admin" ? "Set caps in Settings → Alerts" : "No cap rules set by admin"}
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* ==================== PERIOD PICKER ==================== */}
      <PeriodSection
        basePath="/reports/customer-discounts"
        sp={sp}
        range={{ from, to }}
        span={data}
        monthly={monthly}
        tradingBefore={tradingBefore}
        tradingAfter={tradingAfter}
      />

      {/* ==================== QUICK FILTER PRESET STRIP ==================== */}
      <div className="no-print dsc-quick-strip mb-4" role="region" aria-label="Quick discount filters">
        <span className="mr-1 inline-flex items-center gap-1.5 text-[0.7rem] font-bold uppercase tracking-[0.11em] text-ink-3">
          <TagIcon size={12} className="text-coconut" aria-hidden /> Quick lens
        </span>

        <Link
          href={quickUrl({ disc: "1", over: undefined, minpct: undefined, maxpct: undefined })}
          data-active={isDefaultDiscounted ? "true" : undefined}
          className="dsc-chip"
        >
          All discounted
        </Link>

        {limitExpr && (
          <Link
            href={quickUrl({ disc: "1", over: overLimit ? undefined : "1", minpct: undefined, maxpct: undefined, sort: "discount:desc" })}
            data-active={overLimit ? "true" : undefined}
            data-tone="danger"
            className="dsc-chip"
          >
            <ShieldAlert size={13} className={overLimit ? "" : "text-danger"} aria-hidden />
            Over limit
            {summary.overLimitCount > 0 && (
              <span
                data-public
                className={`tnum rounded-full px-1.5 py-px text-[0.65rem] font-bold ${
                  overLimit ? "bg-white/20 text-white" : "bg-danger-soft text-danger"
                }`}
              >
                {int(summary.overLimitCount)}
              </span>
            )}
          </Link>
        )}

        <Link
          href={quickUrl({ disc: "1", over: undefined, minpct: "25", maxpct: undefined, sort: "discount:desc" })}
          data-active={isDeepBand ? "true" : undefined}
          data-tone="amber"
          className="dsc-chip"
        >
          <Flame size={13} className={isDeepBand ? "" : "text-coconut"} aria-hidden />
          25%+ deep
        </Link>

        <Link
          href={quickUrl({ disc: "1", over: undefined, minpct: "10", maxpct: "24.99", sort: "discount:desc" })}
          data-active={isMediumBand ? "true" : undefined}
          data-tone="amber"
          className="dsc-chip"
        >
          10&ndash;25% band
        </Link>

        <Link
          href={quickUrl({ disc: "1", over: undefined, minpct: undefined, maxpct: "9.99" })}
          data-active={isLightBand ? "true" : undefined}
          className="dsc-chip"
        >
          Under 10%
        </Link>

        <Link
          href={quickUrl({
            disc: onlyDiscounted ? "1" : "0",
            over: overLimit ? "1" : undefined,
            minpct: minDiscPct === null ? undefined : String(minDiscPct),
            maxpct: maxDiscPct === null ? undefined : String(maxDiscPct),
            sort: isHighestSort ? "party:asc" : "discount:desc",
          })}
          data-active={isHighestSort ? "true" : undefined}
          className="dsc-chip"
        >
          Highest % first
        </Link>

        <Link
          href={quickUrl({
            disc: onlyDiscounted ? "0" : "1",
            over: undefined,
            minpct: undefined,
            maxpct: undefined,
          })}
          data-active={!onlyDiscounted ? "true" : undefined}
          className="dsc-chip"
        >
          Include full-price
        </Link>

        {selectedCustomer && (
          <Link
            href={quickUrl({ party: undefined, disc: onlyDiscounted ? "1" : "0" })}
            title="Clear customer filter"
            className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-full border border-brand/35 bg-brand-soft/65 px-3 text-xs font-semibold text-brand-strong transition-colors hover:bg-brand-soft"
          >
            <span className="max-w-44 truncate">{selectedCustomer.name}</span>
            <X size={13} aria-hidden />
          </Link>
        )}
      </div>

      {/* ==================== DETAILED FILTER DECK ==================== */}
      <FilterBar
        resetHref={hrefWith("/reports/customer-discounts", { from: str(sp, "from"), to: str(sp, "to") })}
        activeCount={activeCount}
        primary={
          <Field label="Product or customer name">
            <input name="q" type="search" defaultValue={q} className="field-input md:w-full" placeholder="e.g. COMPRO or dealer name" />
          </Field>
        }
      >
        <input type="hidden" name="f" value="1" />
        {str(sp, "from") && <input type="hidden" name="from" value={str(sp, "from")} />}
        {str(sp, "to") && <input type="hidden" name="to" value={str(sp, "to")} />}
        <SearchSelect
          name="party"
          label="Customer"
          emptyLabel="All customers"
          searchPlaceholder="Type a customer or town"
          defaultValue={party ? String(party) : ""}
          options={customers.map((c) => ({ value: String(c.code), label: c.name, hint: c.town?.replace(/[\s,]+$/, "") }))}
        />
        <RangeFields label="Discount %" minName="minpct" maxName="maxpct" min={minDiscPct} max={maxDiscPct} placeholderMin="From" placeholderMax="To" />
        <SortSelect
          sort={sort}
          choices={[
            ["party", "asc", "Customer, then product"],
            ["item", "asc", "Product, then customer"],
            ["discount", "desc", "Highest discount %"],
            ["discount", "asc", "Lowest discount %"],
            ["discAmount", "desc", "Largest discount amount"],
            ["date", "desc", "Most recent invoice"],
            ["amount", "desc", "Largest line amount"],
          ]}
        />
        <div className="flex flex-col md:gap-1">
          <Check name="disc" defaultChecked={onlyDiscounted}>
            Only lines with a discount
          </Check>
          {limitExpr && (
            <Check name="over" defaultChecked={overLimit}>
              Only lines over the discount limit
            </Check>
          )}
          <Check name="walkin" defaultChecked={includeWalkIn}>
            Include walk-in cash and card sales
          </Check>
        </div>
      </FilterBar>

      {/* ==================== SCULPTED DISCOUNT LEDGER ==================== */}
      <section className="dsc-ledger-card -mx-4 rounded-none border-x-0 sm:mx-0 sm:rounded-[1.15rem] sm:border-x" data-admin-reveal>
        <header className="dsc-ledger-head">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-coconut-soft text-coconut-ink ring-1 ring-coconut/20">
              <Percent size={16} aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-bold leading-snug text-ink">Last invoice per customer &amp; product</h2>
                <span data-public className="rounded-full border border-rule bg-surface px-2 py-0.5 text-[0.68rem] font-semibold text-ink-3">
                  {grouped ? "Grouped by customer" : "Flat ranked list"}
                </span>
              </div>
              <p data-public className="tnum mt-0.5 text-xs text-ink-3">
                {total ? `Showing ${int(showingFrom)}–${int(showingTo)} of ${int(total)} pairs` : "No matching customer-product pairs"}
              </p>
            </div>
          </div>

          <div className="no-print ml-auto flex shrink-0 items-center gap-2">
            <ColumnsButton user={user} screen="customer-discounts" at="lg" />
            <Link
              href={printHref}
              className="inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg border border-rule bg-surface px-3 text-[0.8125rem] font-semibold text-ink-2 transition-colors hover:border-brand hover:text-brand-strong md:h-9 md:rounded-md"
              title={selectedCustomer ? `Open A4 print statement for ${selectedCustomer.name}` : "Open A4 print preview studio"}
            >
              <Printer size={15} aria-hidden />
              <span className="hidden sm:inline">Print A4</span>
            </Link>
          </div>
        </header>

        {rows.length ? (
          <>
            <div className="border-b border-rule/80 bg-canvas/65 px-4 py-2.5 dark:bg-sunken/35">
              <DiscountLegend limits={Boolean(limitExpr)} />
            </div>

            {/* Mobile Card List */}
            <MobileList at="lg">
              {rows.map((r, idx) => {
                const firstOfParty = grouped && (idx === 0 || rows[idx - 1].partyCode !== r.partyCode);
                const hasDisc = Math.abs(r.discPerUnit) >= 0.005;
                const over = isOver(r);
                return (
                  <Fragment key={`${r.partyCode}-${r.itemCode}`}>
                    {firstOfParty && (
                      <li className="sticky top-14 z-10 border-b border-rule/80 bg-sunken/95 px-4 py-2 backdrop-blur-xs">
                        <Link href={`/customers/${r.partyCode}`} className="flex items-center gap-2.5 py-0.5 font-display text-sm font-bold text-brand-strong">
                          <span className="grid size-6 shrink-0 place-items-center rounded-md bg-brand-soft text-[0.65rem] font-bold text-brand-strong ring-1 ring-brand/20">
                            {initials(r.party)}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{r.party}</span>
                          <ChevronRight size={15} className="shrink-0 opacity-65" aria-hidden />
                        </Link>
                      </li>
                    )}
                    <li className={over ? "border-l-[3px] border-l-danger bg-danger-soft/25" : undefined}>
                      <Link href={`/sales/${r.vchCode}`} className="flex items-center gap-2.5 px-4 py-3.5 active:bg-sunken">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="font-semibold leading-snug text-ink">{r.item}</div>
                              {!grouped && <div className="mt-0.5 truncate text-xs font-medium text-brand-strong">{r.party}</div>}
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-3">
                                <span className="font-medium text-ink-2">{date(r.date)}</span>
                                <span className="tnum font-mono text-[0.72rem]">{r.vchNo}</span>
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              {hasDisc ? (
                                <span className={`tnum inline-block rounded-md px-2 py-0.5 text-xs font-bold ${discountTone(r.discPct, over)}`}>
                                  {pctExact(r.discPct)} off{over ? ` · cap ${pctExact(r.discLimit!)}` : ""}
                                </span>
                              ) : (
                                <span className="inline-block rounded-md bg-sunken px-2 py-0.5 text-xs font-medium text-ink-3">no discount</span>
                              )}
                              <div className="tnum mt-1.5 inline-flex items-baseline gap-1 rounded-md bg-brand-soft px-2 py-0.5 text-sm font-bold text-brand-strong">
                                {money(r.rate)}
                                {r.unit && <span className="text-[0.68rem] font-medium opacity-75">/{r.unit}</span>}
                              </div>
                            </div>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-3">
                            <Meta label="List">{money(r.listPrice)}</Meta>
                            {hasDisc && <Meta label="Off/unit">{money(r.discPerUnit)}</Meta>}
                            {hasDisc && <Meta label="Off total">{money(r.discAmount)}</Meta>}
                            <Meta label="Qty">
                              {qty(r.qty)} {r.unit}
                            </Meta>
                            <Meta label="Times">{int(r.times)}</Meta>
                          </div>
                        </div>
                        <ChevronRight size={16} className="shrink-0 text-ink-3/55" aria-hidden />
                      </Link>
                    </li>
                  </Fragment>
                );
              })}
            </MobileList>

            {/* Desktop Ledger Table */}
            <DesktopTable at="lg">
              <table className="ledger dsc-table">
                <thead>
                  <tr>
                    <NoHead />
                    {cols.map((k) => (
                      <Fragment key={k}>{HEAD[k]}</Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, idx) => {
                    const firstOfParty = !grouped || idx === 0 || rows[idx - 1].partyCode !== r.partyCode;
                    const over = isOver(r);
                    return (
                      <tr
                        key={`${r.partyCode}-${r.itemCode}`}
                        data-group-start={grouped && firstOfParty && idx > 0 ? "true" : undefined}
                        data-over={over ? "true" : undefined}
                      >
                        <NoCell n={pg.offset + idx + 1} />
                        {cols.map((k) => (
                          <Fragment key={k}>{cell(k, r, firstOfParty)}</Fragment>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </DesktopTable>
          </>
        ) : (
          <Empty>
            No matching invoices.{" "}
            {overLimit
              ? "Great news — no lines exceeded your configured discount limits in this range."
              : onlyDiscounted
                ? "Untick “Only lines with a discount” or tap “Include full-price” above to see undiscounted sales."
                : "Try a wider date range or clear filters."}
          </Empty>
        )}

        <Pagination base="/reports/customer-discounts" sp={sp} page={pg.page} pageSize={pg.pageSize} total={total} />
      </section>
      </div>

      {/* Print-only A4 Sheet for direct Ctrl+P on /reports/customer-discounts */}
      <div className="a4d-print-only">
        <DiscountsA4Sheet
          brand={{
            company: brand.company,
            system: brand.system,
            tagline: brand.tagline,
            logo: brand.logo,
            printFooter: brand.printFooter,
            address: settings.business.address,
            phone: settings.business.phone,
            email: settings.business.email,
          }}
          preparedBy={user.displayName}
          from={from}
          to={to}
          scopeLabel={a4ScopeLabel}
          selectedCustomer={a4Customer}
          rows={rows.map((r) => ({
            partyCode: Number(r.partyCode),
            party: r.party,
            itemCode: Number(r.itemCode),
            item: r.item,
            alias: r.alias,
            date: r.date instanceof Date ? r.date.toISOString() : String(r.date),
            vchNo: r.vchNo,
            qty: Number(r.qty),
            unit: r.unit,
            listPrice: Number(r.listPrice),
            discPerUnit: Number(r.discPerUnit),
            discPct: Number(r.discPct),
            discAmount: Number(r.discAmount),
            discLimit: r.discLimit === null ? null : Number(r.discLimit),
            rate: Number(r.rate),
            amount: Number(r.amount),
            times: Number(r.times),
            totalQty: Number(r.totalQty),
          }))}
          total={total}
          summary={summary}
          grouped={grouped}
        />
      </div>
    </AdminSurfaceMotion>
  );
}
