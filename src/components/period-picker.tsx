import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { hrefWith } from "@/lib/url";
import { str, tradingDayNear, type SearchParams } from "@/lib/queries/common";
import { monthlyTotals } from "@/lib/queries/reports";
import { daysBetween, fyMonths, lowestDay, periodTitle, presets, rangeText, step, type DataSpan, type PresetGroup, type Range, type Step } from "@/lib/periods";

/*
 * The period on the dashboard, sales, purchases, discounts and analysis screens: what is on screen (with the period it is compared with), arrows to the previous or next
 * day / week / month / quarter, quick presets in groups, the financial year's months as a strip (each month's net
 * sales as a bar; click one to open that month), and custom dates. Server-rendered links, so it works before any
 * JavaScript loads, and every other choice in the address (rankings and so on) is kept.
 */

const GROUPS: PresetGroup[] = ["Day", "Week", "Month", "Quarter", "Year"];
const SKIP_PARAMS = new Set(["from", "to", "page"]);

function StepLink({ s, dir, href }: { s: Step | null; dir: -1 | 1; href: string | null }) {
  const Icon = dir < 0 ? ChevronLeft : ChevronRight;
  const word = dir < 0 ? "Previous" : "Next";
  const cls = "grid h-10 w-10 shrink-0 place-items-center rounded-lg border md:h-9 md:w-9";
  if (!s || !href)
    return (
      <span aria-disabled="true" title={dir < 0 ? "Nothing earlier in this year's data" : "Nothing later yet"} className={`${cls} border-rule text-ink-3/40`}>
        <Icon size={18} aria-hidden />
      </span>
    );
  return (
    <Link href={href} scroll={false} aria-label={`${word} ${s.unit}: ${rangeText(s)}`} title={`${word} ${s.unit}: ${rangeText(s)}`} className={`${cls} border-rule bg-surface text-ink-2 hover:border-brand hover:text-brand-strong`}>
      <Icon size={18} aria-hidden />
    </Link>
  );
}

function CustomDates({ basePath, sp, range, span, resetHref }: { basePath: string; sp: SearchParams; range: Range; span: DataSpan; resetHref: string | null }) {
  // The boxes accept the whole year and whatever is on screen now, so changing only one date never trips the
  // browser's own range check.
  const lo = [lowestDay(span), range.from].sort()[0];
  const hi = [span.last, range.to].sort()[1];
  const keep = Object.entries(sp).flatMap(([k, v]) => {
    const val = Array.isArray(v) ? v[0] : v;
    return !SKIP_PARAMS.has(k) && val ? [[k, val] as const] : [];
  });
  return (
    <form method="get" action={basePath} className="flex flex-wrap items-end gap-2">
      {keep.map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <label className="flex min-w-36 flex-1 flex-col gap-1 text-xs font-medium text-ink-3 md:flex-none">
        From
        <input className="field-input md:w-36" type="date" name="from" defaultValue={range.from} min={lo} max={hi} required />
      </label>
      <label className="flex min-w-36 flex-1 flex-col gap-1 text-xs font-medium text-ink-3 md:flex-none">
        To
        <input className="field-input md:w-36" type="date" name="to" defaultValue={range.to} min={lo} max={hi} required />
      </label>
      <button type="submit" className="h-11 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong md:h-9 md:rounded-md md:text-[0.8125rem]">
        Apply
      </button>
      {resetHref && (
        <Link href={resetHref} scroll={false} className="h-11 px-1 text-sm leading-[2.75rem] text-ink-3 hover:text-ink md:h-9 md:text-[0.8125rem] md:leading-9">
          Reset
        </Link>
      )}
    </form>
  );
}

export function PeriodPicker({
  basePath,
  sp,
  range,
  span,
  compare,
  monthly,
  monthlyLabel = "net sales",
  tradingBefore,
  tradingAfter,
  resetHref,
}: {
  basePath: string;
  sp: SearchParams;
  range: Range;
  span: DataSpan;
  /** The period the figures are compared with. */
  compare?: Range | null;
  /** Totals per month, YYYY-MM, and what they are ("net sales"). */
  monthly: Record<string, number>;
  monthlyLabel?: string;
  /** The trading days before and after a single day on screen (for the arrows). */
  tradingBefore?: string | null;
  tradingAfter?: string | null;
  /** Back to the default period (Settings > Screens & defaults); null when already on it. */
  resetHref: string | null;
}) {
  const list = presets(span);
  const title = periodTitle(range, span, list);
  const days = daysBetween(range.from, range.to);
  const prev = step(range, -1, span, tradingBefore);
  const next = step(range, 1, span, tradingAfter);
  const link = (r: Range) => hrefWith(basePath, sp, { from: r.from, to: r.to, page: null });
  const months = fyMonths(span, range);
  const top = Math.max(1, ...months.map((m) => monthly[m.key] ?? 0));
  const fyYear = Number(span.fyStart.slice(0, 4));
  const fyText = `${fyYear}/${String((fyYear + 1) % 100).padStart(2, "0")}`;

  const monthStrip = (
    <div className="min-w-0">
      <div data-public className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="text-xs text-ink-3">
          Financial year {fyText}, {monthlyLabel} by month
        </span>
        <span className="hidden text-xs text-ink-3 sm:inline">Pick a month to open it</span>
      </div>
      <ol className="grid grid-cols-12 gap-0.5 md:gap-1">
        {months.map((m) => {
          const value = monthly[m.key] ?? 0;
          const h = m.disabled || value <= 0 ? 0 : Math.max(8, Math.round((value / top) * 100));
          const bar = m.inPeriod === "all" ? "bg-brand" : m.inPeriod === "part" ? "bg-brand/45" : "bg-ink-3/25 group-hover:bg-brand/35";
          const body = (
            <>
              <span className="flex h-10 items-end px-0.5 md:h-14 md:px-1.5">
                {h > 0 && <span data-sensitive className={`w-full rounded-t-[3px] transition-colors ${bar}`} style={{ height: `${h}%` }} />}
              </span>
              <span
                className={`block border-t pt-1 text-center text-[0.625rem] leading-none sm:text-xs ${
                  m.inPeriod === "none" ? "border-rule text-ink-3" : "border-brand font-semibold text-brand-strong"
                }`}
              >
                {m.label}
              </span>
            </>
          );
          return (
            <li key={m.key} className="min-w-0">
              {m.disabled ? (
                <span aria-disabled="true" title={`${m.name}: not in this year's data yet`} className="block opacity-40">
                  {body}
                </span>
              ) : (
                <Link
                  href={link(m)}
                  scroll={false}
                  aria-current={m.from === range.from && m.to === range.to ? "true" : undefined}
                  aria-label={m.name}
                  title={m.name}
                  className="group block rounded-md pb-1 hover:bg-sunken focus-visible:outline-2 focus-visible:outline-brand"
                >
                  {body}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );

  return (
    <section aria-label="Period" className="no-print mb-4 overflow-hidden rounded-xl border border-rule bg-surface">
      <div className="grid xl:grid-cols-[minmax(24rem,1fr)_auto]">
        {/* The period on screen, and the year month by month */}
        <div className="flex min-w-0 flex-col justify-between gap-4 p-3 md:p-4">
          <div data-public className="flex items-start gap-3">
            <div className="flex shrink-0 gap-1.5">
              <StepLink s={prev} dir={-1} href={prev ? link(prev) : null} />
              <StepLink s={next} dir={1} href={next ? link(next) : null} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate font-display text-xl font-bold leading-tight tracking-tight text-ink md:text-2xl">{title}</h2>
              <p className="text-sm text-ink-2">
                <span className="tabular-nums">{rangeText(range)}</span>
                <span className="text-ink-3">
                  , {days} {days === 1 ? "day" : "days"}
                </span>
              </p>
              {compare && (
                <p className="mt-0.5 text-xs text-ink-3">
                  Compared with <span className="tabular-nums">{rangeText(compare)}</span>, the same number of days before it
                </p>
              )}
            </div>
          </div>
          {monthStrip}
        </div>

        {/* Quick presets, then custom dates */}
        <div className="flex min-w-0 flex-col gap-3 border-t border-rule p-3 md:p-4 xl:border-l xl:border-t-0">
          <nav
            data-public
            aria-label="Quick periods"
            className="-mx-3 flex gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:mx-0 md:grid md:grid-cols-[4.25rem_1fr] md:items-center md:gap-x-2 md:gap-y-1.5 md:overflow-visible md:px-0"
          >
            {GROUPS.map((g) => (
              <div key={g} className="contents">
                <span className="hidden text-xs text-ink-3 md:block">{g}</span>
                <div className="flex shrink-0 gap-1.5 md:flex-wrap">
                  {list
                    .filter((p) => p.group === g)
                    .map((p) => {
                      const on = !p.disabled && p.from === range.from && p.to === range.to;
                      const cls = "inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-full border px-3.5 text-sm lg:h-7 lg:px-3 lg:text-xs";
                      if (p.disabled)
                        return (
                          <span key={p.key} aria-disabled="true" title="Not in this year's data" className={`${cls} border-dashed border-rule text-ink-3/60`}>
                            {p.label}
                          </span>
                        );
                      return (
                        <Link
                          key={p.key}
                          href={link(p)}
                          scroll={false}
                          aria-current={on ? "true" : undefined}
                          title={rangeText(p)}
                          className={`${cls} ${on ? "border-brand bg-brand-soft font-semibold text-brand-strong" : "border-rule text-ink-2 hover:border-brand hover:text-ink"}`}
                        >
                          {p.label}
                        </Link>
                      );
                    })}
                </div>
              </div>
            ))}
          </nav>

          {/* Custom dates: a row of the list from tablets up, folded away on phones */}
          <div className="hidden border-t border-rule pt-3 md:grid md:grid-cols-[4.25rem_1fr] md:items-end md:gap-x-2">
            <span className="pb-2.5 text-xs text-ink-3">Custom</span>
            <CustomDates basePath={basePath} sp={sp} range={range} span={span} resetHref={resetHref} />
          </div>
          <details className="group md:hidden">
            <summary className="flex h-11 cursor-pointer list-none items-center justify-between rounded-lg border border-rule px-3 text-sm font-medium text-ink-2">
              Custom dates
              <ChevronRight size={16} className="transition-transform group-open:rotate-90" aria-hidden />
            </summary>
            <div className="pt-3">
              <CustomDates basePath={basePath} sp={sp} range={range} span={span} resetHref={resetHref} />
            </div>
          </details>
        </div>
      </div>
    </section>
  );
}

/**
 * The period section with its own data: each month's totals for the strip and, when one day is on screen, the
 * trading days either side for the arrows. `vchType` picks the vouchers (9 = sales, shown as net sales); a page
 * can pass its own `monthly` totals instead (one item's sales on the item page).
 */
export async function PeriodSection({
  basePath,
  sp,
  range,
  span,
  compare,
  vchType = 9,
  monthly: given,
  monthlyLabel,
  tradingBefore: givenBefore,
  tradingAfter: givenAfter,
}: {
  basePath: string;
  sp: SearchParams;
  range: Range;
  span: DataSpan;
  compare?: Range | null;
  vchType?: number;
  monthly?: Record<string, number>;
  monthlyLabel?: string;
  tradingBefore?: string | null;
  tradingAfter?: string | null;
}) {
  const single = range.from === range.to;
  const [monthly, tradingBefore, tradingAfter] = await Promise.all([
    given ?? monthlyTotals(vchType).catch(() => ({}) as Record<string, number>),
    single
      ? givenBefore !== undefined
        ? Promise.resolve(givenBefore)
        : tradingDayNear(range.from, -1, vchType).catch(() => null)
      : null,
    single
      ? givenAfter !== undefined
        ? Promise.resolve(givenAfter)
        : tradingDayNear(range.from, 1, vchType).catch(() => null)
      : null,
  ]);
  const picked = Boolean(str(sp, "from") || str(sp, "to"));
  return (
    <PeriodPicker
      basePath={basePath}
      sp={sp}
      range={range}
      span={span}
      compare={compare}
      monthly={monthly}
      monthlyLabel={monthlyLabel}
      tradingBefore={tradingBefore}
      tradingAfter={tradingAfter}
      resetHref={picked ? hrefWith(basePath, sp, { from: null, to: null, page: null }) : null}
    />
  );
}
