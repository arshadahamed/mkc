import { isDay } from "@/lib/format";
import { addDays, fyStartOf, lowestDay, monthEnd, monthStart, type DataSpan, type Range } from "@/lib/periods";

/**
 * The period for product sales on the Search screen: one day, one calendar month or one financial year (1 April to
 * 31 March), around an anchor day (?on=YYYY-MM-DD, the latest day with data by default). Pure, no data access: the
 * trading days either side of a single day come from the page.
 */

export const PERS = ["month", "day", "year"] as const;
export type Per = (typeof PERS)[number];

export interface SearchPeriod {
  per: Per;
  /** The anchor day, kept inside the year's data. */
  on: string;
  range: Range;
  title: string;
  /** Anchor days of the period before and after, or null at the edge of the data. */
  prev: string | null;
  next: string | null;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dayTitle = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const fyEnd = (fyStart: string) => `${Number(fyStart.slice(0, 4)) + 1}-03-31`;

export function searchPeriod(per: Per, onRaw: string, span: DataSpan, trading?: { before: string | null; after: string | null }): SearchPeriod {
  const lo = lowestDay(span);
  let on = isDay(onRaw) ? onRaw : span.last;
  if (on > span.last) on = span.last;
  if (on < lo) on = lo;
  const cap = (d: string) => (d > span.last ? span.last : d);

  if (per === "day") {
    return { per, on, range: { from: on, to: on }, title: dayTitle.format(new Date(`${on}T00:00:00Z`)), prev: trading?.before ?? null, next: trading?.after ?? null };
  }
  if (per === "month") {
    const from = monthStart(on);
    const before = monthStart(addDays(from, -1));
    const after = addDays(monthEnd(on), 1);
    return {
      per,
      on,
      range: { from, to: cap(monthEnd(on)) },
      title: `${MONTHS[Number(on.slice(5, 7)) - 1]} ${on.slice(0, 4)}`,
      prev: monthEnd(before) >= span.first ? before : null,
      next: after <= span.last ? after : null,
    };
  }
  const from = fyStartOf(on);
  const y = Number(from.slice(0, 4));
  const after = `${y + 1}-04-01`;
  return {
    per,
    on,
    range: { from, to: cap(fyEnd(from)) },
    title: `Financial year ${y}/${String((y + 1) % 100).padStart(2, "0")}`,
    // Earlier years live in their own databases (Financial years), so this usually stops at 1 April.
    prev: addDays(from, -1) >= span.first ? fyStartOf(addDays(from, -1)) : null,
    next: after <= span.last ? after : null,
  };
}

/** The bars under the totals: each day of a month, or each month of a financial year. None for a single day. */
export function salesBars(p: SearchPeriod, span: DataSpan): { key: string; label: string; name: string; on: string; per: Per; open: boolean }[] {
  if (p.per === "day") return [];
  if (p.per === "month") {
    const last = Number(monthEnd(p.on).slice(8, 10));
    return Array.from({ length: last }, (_, i) => {
      const day = `${p.on.slice(0, 8)}${String(i + 1).padStart(2, "0")}`;
      return { key: day, label: String(i + 1), name: dayTitle.format(new Date(`${day}T00:00:00Z`)), on: day, per: "day" as const, open: day >= lowestDay(span) && day <= span.last };
    });
  }
  const y = Number(p.range.from.slice(0, 4));
  return Array.from({ length: 12 }, (_, i) => {
    const m = (3 + i) % 12;
    const start = `${m < 3 ? y + 1 : y}-${String(m + 1).padStart(2, "0")}-01`;
    return { key: start.slice(0, 7), label: MONTHS[m].slice(0, 3), name: `${MONTHS[m]} ${start.slice(0, 4)}`, on: start, per: "month" as const, open: monthEnd(start) >= span.first && start <= span.last };
  });
}
