import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Download, TrendingUp, X } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getUnifiedProductPriceTimeline } from "@/lib/price-monitor";
import { PriceEvolutionChart } from "@/components/price-history-chart";
import { WatchToggleButton } from "@/components/price-monitor-controls";
import { HoldToRevealCost } from "@/components/hold-to-reveal-cost";
import { dateRange, page, str, type SearchParams } from "@/lib/queries/common";
import { MOVEMENT_LIMIT, getItem, itemMonthlySales } from "@/lib/queries/items";
import { vchName } from "@/lib/busy";
import { ButtonLink, DesktopTable, Empty, Field, Figure, Figures, FilterBar, Meta, MobileList, MobileRow, NoCell, NoHead, Notice, PageHeader, Pagination, Panel, Tag } from "@/components/ui";
import { PeriodSection } from "@/components/period-picker";
import { conversionLooksInverted, conversionText, hasAltUnit, inAltUnits, marginPct, perAltUnit } from "@/lib/units";
import { getPriceLevels, type PriceLevels } from "@/lib/price-levels";
import { date, dateTime, int, money, qty } from "@/lib/format";
import { hrefWith } from "@/lib/url";
import { RangeFields, SortHeader, SortSelect } from "@/components/sort";
import {
  MOVE_SORT_CHOICES,
  discountPerTyped,
  filterMoves,
  moveSummary,
  readMoveFilters,
  readMoveSort,
  sortMoves,
  typeCounts,
  wayCounts,
  withRunning,
} from "@/lib/item-moves";

export const metadata: Metadata = { title: "Item" };

const pctOf = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(0)}%` : "");
const oneDecimal = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 1 });
const q1 = (n: number) => oneDecimal.format(n);
const twoDecimals = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 });
/** "5 to 10", "from 5", "up to 10" for a range filter. */
const rangeLabel = (lo: number | null, hi: number | null) =>
  lo !== null && hi !== null ? `${twoDecimals.format(lo)} to ${twoDecimals.format(hi)}` : lo !== null ? `from ${twoDecimals.format(lo)}` : `up to ${twoDecimals.format(hi ?? 0)}`;

/** A quick filter: a link that sets one choice, with how many lines it would show. */
function Chip({ href, on, label, count }: { href: string; on: boolean; label: string; count: number }) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={on ? "true" : undefined}
      className={`inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-sm md:h-7 md:px-3 md:text-xs ${
        on ? "border-brand bg-brand-soft font-semibold text-brand-strong" : "border-rule text-ink-2 hover:border-brand hover:text-ink"
      } ${count === 0 && !on ? "border-dashed" : ""}`}
    >
      {label}
      <span className={`tnum ${on ? "" : "text-ink-3"}`}>{int(count)}</span>
    </Link>
  );
}

type ItemRecord = NonNullable<Awaited<ReturnType<typeof getItem>>>["item"];

/** Every price level BUSY holds for the item, per main unit and per alternate unit, with the margin over cost (admins in full session). */
function PricePanel({
  i,
  alt,
  levels,
  canSeeCost,
  costLockedByQuickPin,
}: {
  i: ItemRecord;
  alt: boolean;
  levels: PriceLevels;
  canSeeCost: boolean;
  costLockedByQuickPin: boolean;
}) {
  const cost = Number(i.purchasePrice);
  const conv = Number(i.conv);
  const hasLoose = alt && Number(i.loosePrice) > 0;
  const showMarginCol = canSeeCost || costLockedByQuickPin;
  const rows: { key: string; label: string; help: string; main: number | null; altPrice: number | null; margin: number | null; strong?: "main" | "alt"; lockedCost?: boolean }[] = [
    { key: "list", ...levels.list, main: i.salePrice, altPrice: alt ? perAltUnit(i.salePrice, conv) : null, margin: canSeeCost ? marginPct(i.salePrice, cost) : null, strong: "main" },
    { key: "counter", ...levels.counter, main: i.wholesalePrice, altPrice: alt ? perAltUnit(i.wholesalePrice, conv) : null, margin: canSeeCost ? marginPct(i.wholesalePrice, cost) : null, strong: "main" },
    ...(hasLoose
      ? [{ key: "loose", label: levels.loose.label, help: `Per ${i.altUnit}, when a ${i.unit} is opened`, main: i.loosePrice * conv, altPrice: i.loosePrice, margin: canSeeCost ? marginPct(i.loosePrice, perAltUnit(cost, conv)) : null, strong: "alt" as const }]
      : []),
    ...(i.mrp && Math.abs(i.mrp - i.salePrice) >= 0.005 ? [{ key: "mrp", label: "MRP (item extras)", help: "Differs from the list price on this item", main: i.mrp, altPrice: alt ? perAltUnit(i.mrp, conv) : null, margin: null }] : []),
    ...(canSeeCost
      ? [{ key: "purchase", ...levels.purchase, main: cost, altPrice: alt ? perAltUnit(cost, conv) : null, margin: null }]
      : costLockedByQuickPin
        ? [{ key: "purchase", ...levels.purchase, main: null, altPrice: null, margin: null, lockedCost: true }]
        : []),
  ];
  const cell = (v: number | null, strong: boolean, lockedCost?: boolean) =>
    lockedCost ? (
      <HoldToRevealCost requiresStepUp priceLabel={levels.purchase.label} compact />
    ) : v && Math.abs(v) >= 0.005 ? (
      <span className={strong ? "font-semibold text-ink" : "text-ink-2"}>{money(v)}</span>
    ) : (
      <span className="text-ink-3">Not set</span>
    );
  const marginTag = (m: number | null, rowKey: string) =>
    costLockedByQuickPin && rowKey !== "purchase" && rowKey !== "mrp" ? (
      <span className="text-ink-3">••••</span>
    ) : m === null ? (
      <span className="text-ink-3">–</span>
    ) : (
      <Tag tone={m < 0 ? "red" : m < 5 ? "amber" : "green"}>{m.toFixed(1)}%</Tag>
    );
  const looseGain = hasLoose && i.wholesalePrice > 0 ? i.loosePrice * conv - i.wholesalePrice : null;

  return (
    <Panel title="Prices" aside={alt ? conversionText(i) : `Sold by the ${i.unit ?? "unit"}`} className="mb-5">
      <MobileList>
        {rows.map((r) => (
          <li key={r.key} className="flex items-start justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <div className="font-medium text-ink">{r.label}</div>
              <div className="text-xs text-ink-3">{r.help}</div>
            </div>
            <div className="shrink-0 text-right text-sm">
              <div className="tnum">
                {cell(r.strong === "alt" ? r.altPrice : r.main, true, r.lockedCost)}
                {!r.lockedCost && <span className="text-xs text-ink-3"> / {r.strong === "alt" ? i.altUnit : i.unit}</span>}
              </div>
              {alt && !r.lockedCost && (
                <div className="tnum text-xs text-ink-3">
                  {money(r.strong === "alt" ? r.main : r.altPrice)} / {r.strong === "alt" ? i.unit : i.altUnit}
                </div>
              )}
              {(r.margin !== null || (costLockedByQuickPin && r.key !== "purchase" && r.key !== "mrp")) && (
                <div className="mt-1">{marginTag(r.margin, r.key)}</div>
              )}
            </div>
          </li>
        ))}
      </MobileList>
      <DesktopTable>
        <table className="ledger">
          <thead>
            <tr>
              <th>Price level</th>
              <th className="num">Per {i.unit ?? "unit"}</th>
              {alt && <th className="num">Per {i.altUnit}</th>}
              {showMarginCol && <th className="num">Margin over cost</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>
                  <span className="font-medium text-ink">{r.label}</span>
                  <div className="text-xs text-ink-3">{r.help}</div>
                </td>
                <td className="num">{cell(r.main, r.strong === "main", r.lockedCost)}</td>
                {alt && <td className="num">{r.lockedCost ? <span className="text-ink-3">••••</span> : cell(r.altPrice, r.strong === "alt")}</td>}
                {showMarginCol && <td className="num">{marginTag(r.margin, r.key)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </DesktopTable>
      {(looseGain !== null || i.salePrice > 0) && (
        <div className="flex flex-col gap-1 border-t border-rule px-4 py-2.5 text-xs text-ink-3">
          {looseGain !== null && (
            <p>
              Selling a whole {i.unit} loose by the {i.altUnit} brings {money(i.loosePrice * conv)},{" "}
              <span className={looseGain >= 0 ? "font-medium text-brand-strong" : "font-medium text-danger"}>
                {money(Math.abs(looseGain))} {looseGain >= 0 ? "more" : "less"}
              </span>{" "}
              than the counter price.
            </p>
          )}
          {i.salePrice > 0 && <p>Dealers pay the list price less the discount on their bill. Each customer&rsquo;s card shows their last discount on this item.</p>}
        </div>
      )}
    </Panel>
  );
}

export default async function ItemPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SearchParams> }) {
  const user = await requireUser("items");
  const isAdminRole = user.role === "admin";
  const isAdmin = isAdminRole && user.authLevel === "full";
  const costLockedByQuickPin = isAdminRole && user.authLevel !== "full";
  const levels = await getPriceLevels();
  const code = Number((await params).code);
  if (!Number.isInteger(code)) notFound();
  const sp = await searchParams;
  const { from, to, data } = await dateRange(sp);
  const [d, monthly, priceTimeline] = await Promise.all([
    getItem(code, from, to),
    itemMonthlySales(code).catch(() => ({}) as Record<string, number>),
    getUnifiedProductPriceTimeline(code, isAdmin).catch(() => null),
  ]);
  if (!d) notFound();
  const i = d.item;
  const base = `/items/${code}`;
  const unitName = i.unit ?? "units";

  // Running stock is worked out over every movement in date order first, then filtered and sorted,
  // so each row still shows the real stock after that movement.
  const allMoves = withRunning(d.movements, d.openingAtFrom);
  const f = readMoveFilters(sp);
  const sort = readMoveSort(sp);
  const filteredMoves = filterMoves(allMoves, f);
  const sortedMoves = sortMoves(filteredMoves, sort.key, sort.dir);
  // 100 movements per page keeps the page light; the running balance was worked out over all of them above.
  const pg = page(sp, 100);
  const moves = sortedMoves.slice(pg.offset, pg.offset + pg.pageSize);
  const moveSort = { key: sort.key, dir: sort.dir };
  const MH = { sort: moveSort, base, sp };
  const sum = moveSummary(filteredMoves);

  // Quick chips: voucher types and directions, each with how many lines it would show under the other filters.
  const typesPresent = [...new Set(allMoves.map((m) => m.vchType))].sort((a, b) => a - b);
  const types = typeCounts(allMoves, f);
  const typesAll = [...types.values()].reduce((s, n) => s + n, 0);
  const ways = wayCounts(allMoves, f);
  const hasBothWays = allMoves.some((m) => m.qty > 0) && allMoves.some((m) => m.qty < 0);
  const anyLoose = allMoves.some((m) => m.loose);
  const anyDisc = allMoves.some((m) => Math.abs(Number(m.discPerUnit)) >= 0.005);

  // Filters in effect, each with a link that removes just that one. The period stays as it is.
  const period = { from: str(sp, "from"), to: str(sp, "to") };
  const clearHref = hrefWith(base, period);
  const without = (...keys: string[]) => hrefWith(base, sp, Object.fromEntries([...keys, "page"].map((k) => [k, null])));
  const active: { key: string; label: string; href: string }[] = [
    ...(f.who ? [{ key: "who", label: `“${str(sp, "who")}”`, href: without("who") }] : []),
    ...(f.unit !== "any" ? [{ key: "unit", label: f.unit === "loose" ? `Loose only${i.altUnit ? ` (by the ${i.altUnit})` : ""}` : `Whole ${unitName} only`, href: without("unit") }] : []),
    ...(f.disc !== "any" ? [{ key: "disc", label: f.disc === "yes" ? "With a discount" : "No discount", href: without("disc") }] : []),
    ...(f.minQty !== null || f.maxQty !== null ? [{ key: "qty", label: `Quantity ${rangeLabel(f.minQty, f.maxQty)} ${unitName}`, href: without("minqty", "maxqty") }] : []),
    ...(f.minRate !== null || f.maxRate !== null ? [{ key: "rate", label: `Rate ${rangeLabel(f.minRate, f.maxRate)}`, href: without("minrate", "maxrate") }] : []),
  ];
  const moveFiltered = Boolean(f.vtype || f.way !== "all" || active.length);
  const foldedActive = [f.unit !== "any", f.disc !== "any", f.minQty !== null || f.maxQty !== null, f.minRate !== null || f.maxRate !== null, !sort.isDefault].filter(Boolean).length;

  // Totals for exactly the lines that pass the filters (every page of them).
  const tiles: { label: string; value: string; note?: string }[] = [
    { label: "Lines", value: int(sum.lines), note: moveFiltered ? `of ${int(allMoves.length)} in the period` : "in the period" },
    { label: `In (${unitName})`, value: qty(sum.inQty) },
    { label: `Out (${unitName})`, value: qty(sum.outQty) },
    ...(sum.salesQty > 0.0005
      ? [
          { label: "Sales value", value: money(sum.salesAmount) },
          { label: `Avg sale price / ${unitName}`, value: money(sum.salesAmount / sum.salesQty) },
          { label: "Discount given", value: money(sum.discount), note: sum.discLines ? `on ${int(sum.discLines)} ${sum.discLines === 1 ? "line" : "lines"}` : "none" },
        ]
      : []),
    ...(isAdmin && sum.purchaseQty > 0.0005
      ? [
          { label: "Bought value", value: money(sum.purchaseAmount) },
          { label: `Avg cost / ${unitName}`, value: money(sum.purchaseAmount / sum.purchaseQty) },
        ]
      : []),
  ];

  const sold = d.totals.find((t) => t.vchType === 9);
  const bought = d.totals.find((t) => t.vchType === 2);
  const alt = hasAltUnit(i);
  const inverted = conversionLooksInverted(i);
  const counterMargin = marginPct(i.wholesalePrice, i.purchasePrice);
  const unitSales = d.salesByUnit.filter((u) => Math.abs(u.amount) >= 0.005);
  const unitSalesTotal = unitSales.reduce((s, u) => s + u.amount, 0);
  // BUSY's own record of how many main units the loose lines moved, against what the item's conversion says.
  const lc = d.looseCheck;
  const looseExpected = alt && !inverted && lc.lines ? lc.entered / i.conv : null;
  const looseStockError = looseExpected !== null && Math.abs(lc.recorded - looseExpected) >= 0.05 ? lc.recorded - looseExpected : null;

  const typeChoices = [...new Set([...typesPresent, ...(f.vtype ? [f.vtype] : [])])];
  const quickChips =
    typesPresent.length > 1 || hasBothWays || f.vtype || f.way !== "all" ? (
      <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center lg:gap-x-6">
        {(typesPresent.length > 1 || f.vtype > 0) && (
          <nav aria-label="Voucher type" className="-mx-3 flex items-center gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden">
            <span className="w-16 shrink-0 text-xs text-ink-3 md:w-auto md:pr-1">Type</span>
            <Chip href={hrefWith(base, sp, { vtype: null, page: null })} on={!f.vtype} label="All types" count={typesAll} />
            {typeChoices.map((t) => (
              <Chip key={t} href={hrefWith(base, sp, { vtype: t, page: null })} on={f.vtype === t} label={vchName(t)} count={types.get(t) ?? 0} />
            ))}
          </nav>
        )}
        {(hasBothWays || f.way !== "all") && (
          <nav aria-label="Direction" className="-mx-3 flex items-center gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0 [&::-webkit-scrollbar]:hidden">
            <span className="w-16 shrink-0 text-xs text-ink-3 md:w-auto md:pr-1">Direction</span>
            <Chip href={hrefWith(base, sp, { way: null, page: null })} on={f.way === "all"} label="In and out" count={ways.all} />
            <Chip href={hrefWith(base, sp, { way: "in", page: null })} on={f.way === "in"} label="Stock in" count={ways.in} />
            <Chip href={hrefWith(base, sp, { way: "out", page: null })} on={f.way === "out"} label="Stock out" count={ways.out} />
          </nav>
        )}
      </div>
    ) : undefined;

  return (
    <>
      <PageHeader
        back={{ href: "/items", label: "Items & stock" }}
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{i.name}</span>
            {i.deactivated && <Tag tone="red">Deactivated in BUSY</Tag>}
            {!i.deactivated && i.blocked && <Tag tone="red">Blocked in BUSY</Tag>}
          </span>
        }
        actions={
          <>
            <WatchToggleButton code={code} initialWatched={Boolean(priceTimeline?.watched)} />
            <ButtonLink href="/price-monitor" icon={<TrendingUp size={16} />}>
              Price monitor
            </ButtonLink>
          </>
        }
        description={
          <>
            {i.nameSl && i.nameSl !== i.name && <span className="mr-2 font-medium text-ink-2">{i.nameSl} ·</span>}
            Item code {i.alias || "none"}, {i.group ?? "no group"}
            {i.supplier && (
              <>
                , supplied by{" "}
                <Link className="text-brand-strong hover:underline" href={`/accounts/${i.supplierCode}`}>
                  {i.supplier}
                </Link>
              </>
            )}
          </>
        }
      />

      {(i.deactivated || i.blocked) && (
        <div className="mb-4">
          <Notice tone="red">
            <strong>{i.deactivated ? "Deactivated in BUSY POS:" : "Blocked in BUSY POS:"}</strong> This product is currently hidden from BUSY billing and cannot be billed until reactivated
            {i.modifiedBy ? ` (last modified by ${i.modifiedBy}${i.modifiedAt ? ` on ${dateTime(i.modifiedAt)}` : ""})` : ""}. To make it visible in BUSY desktop, open{" "}
            <strong>Administration → Utilities → Block / Deactivate Masters → Item</strong>, locate code <strong>{i.alias || i.code}</strong>, set Deactivate to <strong>No</strong>, and save.
          </Notice>
        </div>
      )}

      {!i.deactivated && !i.blocked && isAdmin && i.purchasePrice > 0 && ((i.wholesalePrice > 0 && i.wholesalePrice < i.purchasePrice - 0.005) || (i.salePrice > 0 && i.salePrice < i.purchasePrice - 0.005)) && (
        <div className="mb-4">
          <Notice tone="amber">
            <strong>Below-cost pricing warning:</strong> Current BUSY purchase cost ({money(i.purchasePrice)}) is higher than the{" "}
            {i.wholesalePrice > 0 && i.wholesalePrice < i.purchasePrice - 0.005 ? `counter price (${money(i.wholesalePrice)})` : `list price (${money(i.salePrice)})`}. Review prices in BUSY Item Modify to prevent negative margin sales.
          </Notice>
        </div>
      )}

      {inverted && (
        <div className="mb-4">
          <Notice>
            Check this item in BUSY: its conversion <strong>{conversionText(i)}</strong> looks upside down. If a {i.unit} holds more than one {i.altUnit}, every {i.altUnit} sold
            loose takes {q1(1 / i.conv)} {i.unit} off stock.
          </Notice>
        </div>
      )}

      {looseStockError !== null && looseExpected !== null && (
        <div className="mb-4">
          <Notice tone="red">
            Stock for this item is off in BUSY: {q1(Math.abs(lc.entered))} {i.altUnit} sold loose were taken off stock as {q1(Math.abs(lc.recorded))} {i.unit}. At {conversionText(i)}{" "}
            that is {q1(Math.abs(looseExpected))} {i.unit}, so the stock shown here and in BUSY is about{" "}
            <strong>
              {q1(Math.abs(looseStockError))} {i.unit} too {looseStockError < 0 ? "low" : "high"}
            </strong>
            . A stock journal in BUSY can correct it.
          </Notice>
        </div>
      )}

      <Figures cols={4} className="mb-5">
        <Figure
          label={`Stock now (${i.unit ?? "units"})`}
          value={qty(i.stockNow)}
          tone={i.stockNow < -0.0005 ? "danger" : undefined}
          note={alt ? `${qty(inAltUnits(i.stockNow, i.conv))} ${i.altUnit}, ${conversionText(i)}` : undefined}
        />
        <Figure label={`Sold in period (${i.unit ?? "units"})`} value={qty(-(sold?.qty ?? 0))} note={sold ? `${money(sold.amount)} in ${int(sold.lines)} bills` : "No sales"} />
        <Figure label={`Bought in period (${i.unit ?? "units"})`} value={qty(bought?.qty ?? 0)} note={bought ? (isAdmin ? money(bought.amount) : costLockedByQuickPin ? "•••• (Quick PIN)" : undefined) : "No purchases"} />
        <Figure
          label="Margin at counter price"
          value={!isAdmin ? (costLockedByQuickPin ? "••••" : "–") : counterMargin === null ? "–" : `${counterMargin.toFixed(1)}%`}
          tone={isAdmin && counterMargin !== null && counterMargin < 0 ? "danger" : undefined}
          note={
            !isAdmin
              ? costLockedByQuickPin
                ? "Confirm password to view cost & margin"
                : "Administrator view only"
              : counterMargin === null
                ? "Needs a counter and a purchase price"
                : `${money(i.wholesalePrice - i.purchasePrice)} a ${i.unit} over cost`
          }
        />
      </Figures>

      <PricePanel i={i} alt={alt} levels={levels} canSeeCost={isAdmin} costLockedByQuickPin={costLockedByQuickPin} />

      {priceTimeline && (priceTimeline.chartPoints.length >= 2 || priceTimeline.masterEvents.length > 0 || (isAdmin && priceTimeline.latestGrnCost !== null && Math.abs(priceTimeline.latestGrnCost - i.purchasePrice) >= 0.5)) && (
        <Panel
          title="Price & cost history"
          aside={
            <Link href="/price-monitor" className="font-medium text-brand-strong hover:underline">
              Open Price monitor →
            </Link>
          }
          className="mb-5"
        >
          {isAdmin && priceTimeline.latestGrnCost !== null && Math.abs(priceTimeline.latestGrnCost - i.purchasePrice) >= 0.5 && (
            <div className="border-b border-rule px-4 py-3">
              <Notice tone={priceTimeline.latestGrnCost > i.purchasePrice ? "amber" : "green"}>
                <span data-sensitive>
                  Latest GRN purchase cost is <strong>{money(priceTimeline.latestGrnCost)}</strong>
                  {priceTimeline.latestGrnDate ? ` (${date(priceTimeline.latestGrnDate)})` : ""}, which is{" "}
                  <strong>
                    {money(Math.abs(priceTimeline.latestGrnCost - i.purchasePrice))}{" "}
                    {priceTimeline.latestGrnCost > i.purchasePrice ? "higher" : "lower"}
                  </strong>{" "}
                  than BUSY&rsquo;s Item Master purchase price ({money(i.purchasePrice)}).
                </span>
              </Notice>
            </div>
          )}

          {priceTimeline.chartPoints.length >= 2 && (
            <div className="pb-2">
              <PriceEvolutionChart
                points={priceTimeline.chartPoints}
                labels={{
                  list: levels.list.label,
                  counter: levels.counter.label,
                  loose: levels.loose.label,
                  purchase: levels.purchase.label,
                }}
                showCost={isAdmin}
                unit={i.unit}
                height={220}
              />
            </div>
          )}

          {priceTimeline.masterEvents.length > 0 && (
            <div className="border-t border-rule px-4 py-3">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-3">
                Recorded BUSY Item Master edits ({int(priceTimeline.masterEvents.length)})
              </div>
              <ul className="space-y-2">
                {priceTimeline.masterEvents.slice(0, 6).map((ev) => (
                  <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rule bg-canvas/40 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-ink-2">
                        {dateTime(ev.busyModifiedAt || ev.detectedAt)}
                        {ev.busyModifiedBy ? ` (${ev.busyModifiedBy})` : ""}
                      </span>
                      {ev.changes.map((c) => {
                        const lbl =
                          c.field === "list"
                            ? levels.list.short
                            : c.field === "counter"
                              ? levels.counter.short
                              : c.field === "purchase"
                                ? levels.purchase.short
                                : levels.loose.short;
                        const up = c.delta > 0;
                        return (
                          <Tag key={c.field} tone={c.field === "purchase" ? (up ? "red" : "green") : up ? "green" : "amber"}>
                            <span data-sensitive>
                              {lbl}: {money(c.oldValue)} → {money(c.newValue)} ({up ? "+" : "−"}
                              {money(Math.abs(c.delta))})
                            </span>
                          </Tag>
                        );
                      })}
                    </div>
                    {ev.note && <span className="italic text-ink-3">“{ev.note}”</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      )}

      <PeriodSection basePath={base} sp={sp} range={{ from, to }} span={data} monthly={monthly} monthlyLabel="net sales of this item" />

      <FilterBar
        resetHref={clearHref}
        activeCount={foldedActive}
        primary={
          <Field label="Party or voucher no.">
            <input name="who" type="search" defaultValue={str(sp, "who")} placeholder="e.g. Gunathilaka or W-0245" className="field-input md:w-full" />
          </Field>
        }
        extra={quickChips}
      >
        {period.from && <input type="hidden" name="from" value={period.from} />}
        {period.to && <input type="hidden" name="to" value={period.to} />}
        {f.vtype > 0 && <input type="hidden" name="vtype" value={f.vtype} />}
        {f.way !== "all" && <input type="hidden" name="way" value={f.way} />}
        {(alt || anyLoose || f.unit !== "any") && (
          <Field label="Unit">
            <select name="unit" defaultValue={f.unit} className="field-input">
              <option value="any">Any unit</option>
              <option value="whole">Whole {unitName} only</option>
              <option value="loose">Loose only{i.altUnit ? ` (by the ${i.altUnit})` : ""}</option>
            </select>
          </Field>
        )}
        {(anyDisc || f.disc !== "any") && (
          <Field label="Discount">
            <select name="disc" defaultValue={f.disc} className="field-input">
              <option value="any">With or without</option>
              <option value="yes">With a discount</option>
              <option value="no">No discount</option>
            </select>
          </Field>
        )}
        <RangeFields label={`Quantity (${unitName})`} minName="minqty" maxName="maxqty" min={f.minQty} max={f.maxQty} placeholderMin="From" placeholderMax="To" />
        <RangeFields label="Rate (LKR)" minName="minrate" maxName="maxrate" min={f.minRate} max={f.maxRate} placeholderMin="From" placeholderMax="To" />
        <SortSelect sort={moveSort} choices={MOVE_SORT_CHOICES} />
      </FilterBar>

      <div className="grid grid-cols-1 gap-5 2xl:grid-cols-3">
        <Panel title="Stock movement" aside={`Opening ${qty(d.openingAtFrom)} on ${date(from)}`} className="2xl:col-span-2">
          <div className="flex items-center gap-2 border-b border-rule px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <span className="mr-1 text-sm text-ink-2">
                {moveFiltered ? (
                  <>
                    Showing <span className="font-semibold text-ink">{int(sum.lines)}</span> of {int(allMoves.length)} lines
                  </>
                ) : (
                  <>{int(allMoves.length)} lines in this period</>
                )}
              </span>
              {active.map((a) => (
                <Link
                  key={a.key}
                  href={a.href}
                  scroll={false}
                  aria-label={`Remove filter: ${a.label}`}
                  className="inline-flex h-9 max-w-full items-center gap-1 rounded-full border border-brand/40 bg-brand-soft pl-3 pr-2 text-sm text-brand-strong hover:border-brand md:h-7 md:text-xs"
                >
                  <span className="truncate">{a.label}</span>
                  <X size={14} aria-hidden className="shrink-0" />
                </Link>
              ))}
              {moveFiltered && (
                <Link href={clearHref} scroll={false} className="relative px-1 text-sm text-ink-3 after:absolute after:-inset-x-1 after:-inset-y-3 hover:text-ink hover:underline md:text-xs">
                  Clear all
                </Link>
              )}
            </div>
            {sum.lines > 0 && (
              <div className="shrink-0">
                <ButtonLink href={hrefWith("/api/export/item-movements", sp, { code, page: null })} prefetch={false} icon={<Download size={16} />}>
                  Export CSV
                </ButtonLink>
              </div>
            )}
          </div>
          {sum.lines > 0 && (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-rule bg-sunken/40 px-4 py-3 sm:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]">
              {tiles.map((t) => (
                <div key={t.label} className="min-w-0">
                  <dt className="truncate text-xs text-ink-3">{t.label}</dt>
                  <dd data-sensitive className="tnum truncate font-display text-base font-semibold text-ink">
                    {t.value}
                  </dd>
                  {t.note && (
                    <dd data-sensitive className="truncate text-xs text-ink-3">
                      {t.note}
                    </dd>
                  )}
                </div>
              ))}
            </dl>
          )}
          {d.movements.length >= MOVEMENT_LIMIT && (
            <div className="p-3">
              <Notice>Showing the first {int(MOVEMENT_LIMIT)} movements. Narrow the dates to see the rest.</Notice>
            </div>
          )}
          {moves.length ? (
            <>
            <MobileList at="lg">
              {moves.map((m, idx) => (
                <MobileRow
                  key={`${m.vchCode}-${idx}`}
                  href={`/${m.vchType === 9 ? "sales" : "vouchers"}/${m.vchCode}`}
                  title={m.party ?? vchName(m.vchType)}
                  subtitle={`${m.vchNo || vchName(m.vchType)}, ${date(m.date)}`}
                  value={<span className={m.qty < 0 ? "text-ink" : "text-brand-strong"}>{m.qty > 0 ? "+" : "−"}{qty(Math.abs(m.qty))}</span>}
                  valueNote={<span className={m.running < -0.0005 ? "text-danger" : undefined}>balance {qty(m.running)}</span>}
                  meta={
                    <>
                      <span>{vchName(m.vchType)}</span>
                      {m.loose && (
                        <span className="font-medium text-ink-2">
                          {qty(m.enteredQty)} {m.enteredUnit} loose
                        </span>
                      )}
                      <Meta label="Rate">
                        {money(m.rate)}
                        {m.loose && m.enteredUnit ? ` / ${m.enteredUnit}` : ""}
                      </Meta>
                      {Math.abs(m.discPerUnit) >= 0.005 && <span className="text-coconut-ink">less {money(discountPerTyped(m))}</span>}
                      <Meta label="Amount">{money(m.amount)}</Meta>
                    </>
                  }
                />
              ))}
            </MobileList>
            <DesktopTable at="lg" className="max-h-[38rem] overflow-auto">
              <table className="ledger">
                <thead>
                  <tr>
                    <NoHead />
                    <SortHeader label="Date" k="date" {...MH} />
                    <th>Voucher</th>
                    <SortHeader label="Party" k="party" {...MH} />
                    <SortHeader label={`In${i.unit ? ` (${i.unit})` : ""}`} k="qty" dir="desc" className="num" {...MH} />
                    <SortHeader label={`Out${i.unit ? ` (${i.unit})` : ""}`} k="qty" dir="desc" className="num" {...MH} />
                    <SortHeader label="Rate" k="rate" dir="desc" className="num" {...MH} />
                    <SortHeader label="Amount" k="amount" dir="desc" className="num" {...MH} />
                    <th className="num">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {moves.map((m, idx) => (
                    <tr key={`${m.vchCode}-${idx}`}>
                      <NoCell n={pg.offset + idx + 1} />
                      <td className="whitespace-nowrap">{date(m.date)}</td>
                      <td className="whitespace-nowrap">
                        <Link href={`/${m.vchType === 9 ? "sales" : "vouchers"}/${m.vchCode}`}>{m.vchNo || vchName(m.vchType)}</Link>
                        <div className="text-xs text-ink-3">{vchName(m.vchType)}</div>
                      </td>
                      <td>{m.partyCode ? <Link href={hrefWith(`/accounts/${m.partyCode}`, { from, to })}>{m.party}</Link> : m.party}</td>
                      <td className="num">
                        {m.qty > 0 ? qty(m.qty) : ""}
                        {m.qty > 0 && m.loose && <div className="text-xs text-ink-3">{qty(m.enteredQty)} {m.enteredUnit}</div>}
                      </td>
                      <td className="num">
                        {m.qty < 0 ? qty(-m.qty) : ""}
                        {m.qty < 0 && m.loose && <div className="text-xs text-ink-3">{qty(m.enteredQty)} {m.enteredUnit} loose</div>}
                      </td>
                      <td className="num">
                        {money(m.rate)}
                        {m.loose && m.enteredUnit && <span className="text-xs text-ink-3"> / {m.enteredUnit}</span>}
                        {Math.abs(m.discPerUnit) >= 0.005 && <div className="text-xs text-coconut-ink">less {money(discountPerTyped(m))}</div>}
                      </td>
                      <td className="num">{money(m.amount)}</td>
                      <td className={`num font-medium ${m.running < -0.0005 ? "text-danger" : ""}`}>{qty(m.running)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DesktopTable>
            </>
          ) : (
            <Empty>
              {moveFiltered ? (
                <>
                  No movements match these filters.{" "}
                  <Link href={clearHref} className="font-medium text-brand-strong hover:underline">
                    Clear the filters
                  </Link>
                </>
              ) : (
                "No stock movement in this period."
              )}
            </Empty>
          )}
          <Pagination base={base} sp={sp} page={pg.page} pageSize={pg.pageSize} total={sortedMoves.length} />
        </Panel>

        <div className="flex flex-col gap-5">
          {unitSales.length > 1 || unitSales.some((u) => u.loose) ? (
            <Panel title="Sold by unit" aside="in this period">
              <div className="px-4 pt-4">
                <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={unitSales.map((u) => `${u.unit}: ${pctOf(u.amount, unitSalesTotal)}`).join(", ")}>
                  {unitSales.map((u, idx) => (
                    <div key={u.unit ?? idx} className={idx === 0 ? "bg-brand" : "bg-coconut"} style={{ width: `${(Math.max(0, u.amount) / (unitSalesTotal || 1)) * 100}%` }} />
                  ))}
                </div>
              </div>
              <ul className="divide-y divide-rule">
                {unitSales.map((u, idx) => (
                  <li key={u.unit ?? idx} className="flex items-start gap-3 px-4 py-3 text-sm">
                    <span aria-hidden className={`mt-1.5 size-2.5 shrink-0 rounded-sm ${idx === 0 ? "bg-brand" : "bg-coconut"}`} />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-ink">
                        {u.loose ? `Loose, by the ${u.unit}` : `Whole ${u.unit ?? "units"}`}
                      </div>
                      <div className="text-xs text-ink-3">
                        {qty(u.enteredQty)} {u.unit}
                        {u.loose && i.unit && alt && !inverted ? ` (= ${qty(u.enteredQty / i.conv)} ${i.unit})` : ""}, {int(u.lines)} lines, avg {money(u.avgRate)} / {u.unit}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="tnum font-semibold">{money(u.amount)}</div>
                      <div className="text-xs text-ink-3">{pctOf(u.amount, unitSalesTotal)}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
          <Panel title="Top buyers in period">
            {d.topCustomers.length ? (
              <div className="overflow-x-auto">
                <table className="ledger">
                  <thead>
                    <tr>
                      <NoHead />
                      <th>Customer</th>
                      <th className="num">Qty{i.unit ? ` (${i.unit})` : ""}</th>
                      <th className="num">Sales</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.topCustomers.map((c, idx) => (
                      <tr key={c.code}>
                        <NoCell n={idx + 1} />
                        <td>
                          <Link href={`/accounts/${c.code}`} className="-my-1.5 inline-block py-1.5">
                            {c.name}
                          </Link>
                          <div className="text-xs text-ink-3">{int(c.bills)} bills</div>
                        </td>
                        <td className="num">{qty(c.qty)}</td>
                        <td className="num">{money(c.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>Not sold in this period.</Empty>
            )}
          </Panel>
          <Panel title="Item record">
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 p-4 text-sm">
              <dt className="text-ink-3">Print name</dt>
              <dd className="min-w-0 break-words">{i.printName}</dd>
              {i.nameSl && (
                <>
                  <dt className="text-ink-3">Sinhala name</dt>
                  <dd className="min-w-0 break-words">{i.nameSl}</dd>
                </>
              )}
              <dt className="text-ink-3">Units</dt>
              <dd className="min-w-0 break-words">
                {i.unit}
                {alt ? `, alternate ${i.altUnit} (${conversionText(i)})` : ""}
              </dd>
              <dt className="text-ink-3">Opening stock</dt>
              <dd className="min-w-0 break-words">
                {qty(i.openingQty)}
                {isAdmin ? ` worth ${money(i.openingValue)}` : ""}
              </dd>
              {i.hsn && (
                <>
                  <dt className="text-ink-3">HSN code</dt>
                  <dd>{i.hsn}</dd>
                </>
              )}
              {i.createdBy && (
                <>
                  <dt className="text-ink-3">Created</dt>
                  <dd>
                    {dateTime(i.createdAt)} by {i.createdBy}
                  </dd>
                </>
              )}
              {i.modifiedBy && (
                <>
                  <dt className="text-ink-3">Last edited</dt>
                  <dd>
                    {dateTime(i.modifiedAt)} by {i.modifiedBy}
                  </dd>
                </>
              )}
            </dl>
          </Panel>
        </div>
      </div>
    </>
  );
}
