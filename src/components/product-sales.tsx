import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { SearchParams } from "@/lib/queries/common";
import type { ProductSales } from "@/lib/queries/search";
import type { DataSpan } from "@/lib/periods";
import { rangeText } from "@/lib/periods";
import { salesBars, type SearchPeriod } from "@/lib/search-period";
import { int, money, qty } from "@/lib/format";
import { hrefWith } from "@/lib/url";

const PER_LABEL = { day: "Day", month: "Month", year: "Year" } as const;
const UNIT_WORD = { day: "day", month: "month", year: "year" } as const;

function Step({ href, dir, unit }: { href: string | null; dir: -1 | 1; unit: string }) {
  const Icon = dir < 0 ? ChevronLeft : ChevronRight;
  const label = `${dir < 0 ? "Previous" : "Next"} ${unit}`;
  const cls = "grid size-11 shrink-0 place-items-center rounded-lg border md:size-9 md:rounded-md";
  return href ? (
    <Link href={href} scroll={false} aria-label={label} title={label} className={`${cls} border-rule text-ink-2 hover:border-brand hover:text-ink`}>
      <Icon size={18} aria-hidden />
    </Link>
  ) : (
    <span aria-disabled="true" title={`No ${dir < 0 ? "earlier" : "later"} ${unit} in this year's data`} className={`${cls} border-dashed border-rule text-ink-3/50`}>
      <Icon size={18} aria-hidden />
    </span>
  );
}

/**
 * Sales of every product matching a search, for one day, month or financial year: the period switch and arrows,
 * the totals, and a bar for each day of the month or each month of the year (pick one to open it). Its links keep
 * the page's other parameters and set ?per= (day/year; month is the default), ?on= (anchor day) on `basePath`.
 * Load its data with loadProductSales (lib/queries/search.ts).
 */
export function ProductSalesSummary({
  q,
  sp,
  period,
  span,
  data,
  basePath = "/search",
}: {
  q: string;
  sp: SearchParams;
  period: SearchPeriod;
  span: DataSpan;
  data: ProductSales;
  /** The page the links go to (Search, or Items & stock). */
  basePath?: string;
}) {
  const link = (over: Record<string, string | null>) => hrefWith(basePath, sp, { ...over, page: null });
  const bars = salesBars(period, span);
  const top = Math.max(1, ...bars.map((b) => data.series[b.key] ?? 0));
  const unitText = data.units
    .filter((u) => Math.abs(u.qty) >= 0.0005)
    .map((u) => `${qty(u.qty)} ${u.unit ?? "units"}`)
    .join(", ");
  const figures = [
    { label: "Sales", value: money(data.totals.amount), note: "line amounts on sales bills" },
    { label: "Bills", value: int(data.totals.bills), note: data.totals.bills === 1 ? "sales bill" : "sales bills" },
    { label: "Products sold", value: int(data.totals.products), note: `of ${int(data.matched)} matching` },
    { label: "Quantity sold", value: unitText || "0", note: data.units.length > 1 ? "per main unit" : "in the main unit" },
  ];

  return (
    <section aria-label="Sales of matching products" className="no-print mb-5 overflow-hidden rounded-xl border border-rule bg-surface">
      <div data-public className="flex flex-col gap-3 border-b border-rule p-3 md:flex-row md:items-center md:justify-between md:p-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex shrink-0 gap-1.5">
            <Step dir={-1} unit={UNIT_WORD[period.per]} href={period.prev ? link({ on: period.prev }) : null} />
            <Step dir={1} unit={UNIT_WORD[period.per]} href={period.next ? link({ on: period.next }) : null} />
          </div>
          <div className="min-w-0">
            <h2 className="truncate font-display text-lg font-bold leading-tight text-ink md:text-xl">{period.title}</h2>
            <p className="text-sm text-ink-3">
              Sold, products matching &ldquo;{q}&rdquo;
              {period.per !== "day" && <span className="tabular-nums">, {rangeText(period.range)}</span>}
            </p>
          </div>
        </div>
        <nav aria-label="Period length" className="flex shrink-0 rounded-lg border border-rule p-0.5 md:rounded-md">
          {(["day", "month", "year"] as const).map((p) => (
            <Link
              key={p}
              href={link({ per: p === "month" ? null : p })}
              scroll={false}
              aria-current={period.per === p ? "true" : undefined}
              className={`grid h-10 flex-1 place-items-center rounded-md px-4 text-sm md:h-8 md:flex-none md:rounded md:px-3.5 md:text-xs ${
                period.per === p ? "bg-brand font-semibold text-white" : "text-ink-2 hover:bg-sunken hover:text-ink"
              }`}
            >
              {PER_LABEL[p]}
            </Link>
          ))}
        </nav>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 px-3 py-3 md:grid-cols-4 md:px-4">
        {figures.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt className="text-xs text-ink-3">{f.label}</dt>
            <dd data-sensitive className="tnum mt-0.5 break-words font-display text-lg font-semibold leading-snug text-ink md:text-xl">
              {f.value}
            </dd>
            <dd className="text-xs text-ink-3">{f.note}</dd>
          </div>
        ))}
      </dl>

      {bars.length > 0 && (
        <div className="border-t border-rule px-3 pb-3 pt-2.5 md:px-4">
          <div data-public className="mb-1.5 flex items-baseline justify-between gap-3 text-xs text-ink-3">
            <span>{period.per === "year" ? "Sales by month" : "Sales by day"}</span>
            <span className="hidden sm:inline">Pick a {period.per === "year" ? "month" : "day"} to open it</span>
          </div>
          <ol className="flex gap-px md:gap-0.5" style={{ minHeight: "3.5rem" }}>
            {bars.map((b, idx) => {
              const value = data.series[b.key] ?? 0;
              const h = value > 0 ? Math.max(6, Math.round((value / top) * 100)) : 0;
              // Every day labelled from tablets up; on phones every 7th, so the numbers stay readable.
              const showLabel = period.per === "year" || idx % 7 === 0;
              const body = (
                <>
                  <span className="flex h-10 items-end md:h-14">
                    {h > 0 && <span data-sensitive className="w-full rounded-t-[2px] bg-brand group-hover:bg-brand-strong" style={{ height: `${h}%` }} />}
                  </span>
                  <span className={`flex justify-center whitespace-nowrap border-t border-rule pt-1 text-center text-[10px] leading-none text-ink-3 sm:text-xs ${showLabel ? "" : "invisible md:visible"}`}>
                    {b.label}
                  </span>
                </>
              );
              return (
                <li key={b.key} className="min-w-0 flex-1">
                  {b.open ? (
                    <Link
                      href={link({ per: b.per === "month" ? null : b.per, on: b.on })}
                      scroll={false}
                      aria-label={b.name}
                      title={b.name}
                      className="group block rounded-sm pb-0.5 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-brand"
                    >
                      {body}
                    </Link>
                  ) : (
                    <span aria-disabled="true" title={`${b.name}: not in this year's data`} className="block opacity-40">
                      {body}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}
