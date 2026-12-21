import Link from "next/link";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/session";
import { dateRange, num, page, str, tradingDayNear, type SearchParams } from "@/lib/queries/common";
import { VOUCHER_SORTS, listSeries, listVoucherParties, listVouchers } from "@/lib/queries/vouchers";
import { monthlyTotals } from "@/lib/queries/reports";
import { VOUCHER_TABS } from "@/lib/busy";
import { numFilter, readSort } from "@/lib/sort";
import { Field, FilterBar, PageHeader, Pagination, Panel } from "@/components/ui";
import { PeriodSection } from "@/components/period-picker";
import { RangeFields, SortSelect } from "@/components/sort";
import { VoucherTable } from "@/components/voucher-table";
import { hrefWith } from "@/lib/url";

export const metadata: Metadata = { title: "Purchases & returns" };

export default async function VouchersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireUser("vouchers");
  const sp = await searchParams;
  const tab = VOUCHER_TABS.find((t) => t.slug === str(sp, "type")) ?? VOUCHER_TABS[0];
  const { from, to, data } = await dateRange(sp);
  const q = str(sp, "q");
  const party = num(sp, "party");
  const series = num(sp, "series");
  const minAmount = numFilter(sp, "min");
  const maxAmount = numFilter(sp, "max");
  const sort = readSort(sp, VOUCHER_SORTS, "date");
  const pg = page(sp, 50);
  const singleDay = from === to;
  const [list, parties, seriesList, monthly, tradingBefore, tradingAfter] = await Promise.all([
    listVouchers({ types: [tab.type], from, to, q, party, series, minAmount, maxAmount, orderBy: sort.orderBy, offset: pg.offset, pageSize: pg.pageSize }),
    listVoucherParties([tab.type]),
    listSeries([tab.type]),
    monthlyTotals(tab.type).catch(() => ({}) as Record<string, number>),
    singleDay ? tradingDayNear(from, -1, tab.type).catch(() => null) : Promise.resolve(null),
    singleDay ? tradingDayNear(from, 1, tab.type).catch(() => null) : Promise.resolve(null),
  ]);
  const partyLabel = tab.type === 8 ? "Location" : tab.type === 2 || tab.type === 10 ? "Supplier" : tab.type === 14 ? "Received into" : "Customer";
  const active =
    (party ? 1 : 0) + (series ? 1 : 0) + (minAmount !== null || maxAmount !== null ? 1 : 0) + (sort.isDefault ? 0 : 1);

  return (
    <>
      <PageHeader title="Purchases, returns & receipts" description="Every non-sales voucher recorded in BUSY. Click a column heading to sort; open a voucher to see its items and accounting entries." />

      {/* Scrolls sideways on phones instead of wrapping onto several lines. */}
      <nav className="no-print -mx-4 mb-4 flex gap-1 overflow-x-auto border-b border-rule px-4 sm:mx-0 sm:px-0" aria-label="Voucher type">
        {VOUCHER_TABS.map((t) => {
          const isActive = t.slug === tab.slug;
          return (
            <Link
              key={t.slug}
              href={hrefWith("/vouchers", { from: str(sp, "from"), to: str(sp, "to") }, { type: t.slug })}
              aria-current={isActive ? "page" : undefined}
              className={`-mb-px inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-sm md:min-h-9 md:text-[0.8125rem] ${
                isActive ? "border-coconut font-semibold text-ink" : "border-transparent text-ink-3 hover:text-ink"
              }`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>

      <PeriodSection
        basePath="/vouchers"
        sp={sp}
        range={{ from, to }}
        span={data}
        vchType={tab.type}
        monthly={monthly}
        monthlyLabel={tab.label.toLowerCase()}
        tradingBefore={tradingBefore}
        tradingAfter={tradingAfter}
      />

      <FilterBar
        resetHref={hrefWith("/vouchers", { type: tab.slug, from: str(sp, "from"), to: str(sp, "to") })}
        activeCount={active}
        primary={
          <Field label="Number or party">
            <input name="q" type="search" defaultValue={q} placeholder="e.g. GRN-41 or CIC" className="field-input md:w-full" />
          </Field>
        }
      >
        <input type="hidden" name="type" value={tab.slug} />
        {str(sp, "from") && <input type="hidden" name="from" value={str(sp, "from")} />}
        {str(sp, "to") && <input type="hidden" name="to" value={str(sp, "to")} />}
        {parties.length > 1 && (
          <Field label={partyLabel}>
            <select name="party" defaultValue={party || ""} className="field-input md:max-w-64">
              <option value="">All</option>
              {parties.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name} ({p.vouchers})
                </option>
              ))}
            </select>
          </Field>
        )}
        {seriesList.length > 1 && (
          <Field label="Series">
            <select name="series" defaultValue={series || ""} className="field-input">
              <option value="">All series</option>
              {seriesList.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name.replace(/^\d{2}/, "")}
                </option>
              ))}
            </select>
          </Field>
        )}
        <RangeFields label="Amount (LKR)" minName="min" maxName="max" min={minAmount} max={maxAmount} placeholderMin="From" placeholderMax="To" />
        <SortSelect
          sort={sort}
          choices={[
            ["date", "desc", "Newest first"],
            ["date", "asc", "Oldest first"],
            ["amount", "desc", "Largest amount"],
            ["amount", "asc", "Smallest amount"],
            ["party", "asc", `${partyLabel} A–Z`],
            ["number", "asc", "Number"],
          ]}
        />
      </FilterBar>

      <Panel>
        <VoucherTable
          rows={list.rows}
          start={pg.offset}
          detailBase="/vouchers"
          showPayments={false}
          partyLabel={partyLabel}
          footer={{ count: list.count, amount: list.amount }}
          sorting={{ sort, base: "/vouchers", sp }}
        />
        <Pagination base="/vouchers" sp={sp} page={pg.page} pageSize={pg.pageSize} total={list.count} />
      </Panel>
    </>
  );
}
