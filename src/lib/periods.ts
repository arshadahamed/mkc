/**
 * Date periods for the dashboard's period picker: quick presets (day, week, month, financial-year quarter, year),
 * stepping a period back or forward by its own kind, and the months of the financial year (1 April to 31 March).
 * Weeks start on Monday, like the dashboard's weekly trend. Everything is clamped to the dates that have data.
 * Pure functions on "YYYY-MM-DD" strings (UTC), no imports.
 */

export interface Range {
  from: string;
  to: string;
}

export interface DataSpan {
  /** First and last voucher dates in the year's data. */
  first: string;
  last: string;
  /** 1 April of the financial year that holds `last`. */
  fyStart: string;
}

export type PresetGroup = "Day" | "Week" | "Month" | "Quarter" | "Year";

export interface Preset extends Range {
  key: string;
  group: PresetGroup;
  label: string;
  /** Wholly outside the dates with data. */
  disabled: boolean;
}

export type PeriodKind = "day" | "week" | "month" | "quarter" | "fy" | "custom";

// ---------- day arithmetic ----------

const parse = (d: string) => new Date(`${d}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => iso(new Date(parse(d).getTime() + n * 86_400_000));
export const daysBetween = (from: string, to: string) => Math.round((parse(to).getTime() - parse(from).getTime()) / 86_400_000) + 1;
const ymd = (d: string) => [Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))] as const;
const make = (y: number, m: number, day: number) => iso(new Date(Date.UTC(y, m, day)));

/** Monday of the week holding `d`. */
export const weekStart = (d: string) => addDays(d, -((parse(d).getUTCDay() + 6) % 7));
export const monthStart = (d: string) => `${d.slice(0, 8)}01`;
export const monthEnd = (d: string) => {
  const [y, m] = ymd(d);
  return make(y, m + 1, 0);
};
/** Financial-year quarters: Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar. */
export const quarterStart = (d: string) => {
  const [y, m] = ymd(d);
  return make(y, m - ((m - 3 + 12) % 3), 1);
};
export const quarterEnd = (d: string) => {
  const [y, m] = ymd(quarterStart(d));
  return make(y, m + 3, 0);
};
export const fyStartOf = (d: string) => {
  const [y, m] = ymd(d);
  return `${m >= 3 ? y : y - 1}-04-01`;
};

/** The earliest day a period may start: 1 April of the year, or the first voucher if that is earlier. */
export const lowestDay = (span: DataSpan) => (span.first < span.fyStart ? span.first : span.fyStart);

/**
 * Keeps a period inside the year (from 1 April, or the first voucher if earlier, to the last voucher). A period
 * counts as outside only when it has no day with data at all, so "Financial year" stays 1 April to the last day
 * even for a company whose first bill came later in the year.
 */
function clamp(r: Range, span: DataSpan): Range & { outside: boolean } {
  const lo = lowestDay(span);
  const from = r.from < lo ? lo : r.from;
  const to = r.to > span.last ? span.last : r.to;
  return { from, to, outside: from > to || to < span.first || from > span.last };
}

// ---------- presets ----------

export function presets(span: DataSpan): Preset[] {
  const L = span.last;
  const lastWeekStart = addDays(weekStart(L), -7);
  const lastMonthStart = monthStart(addDays(monthStart(L), -1));
  const lastQuarterStart = quarterStart(addDays(quarterStart(L), -1));
  const raw: Omit<Preset, "disabled">[] = [
    { key: "day", group: "Day", label: "Latest day", from: L, to: L },
    { key: "week", group: "Week", label: "This week", from: weekStart(L), to: L },
    { key: "lastweek", group: "Week", label: "Last week", from: lastWeekStart, to: addDays(lastWeekStart, 6) },
    { key: "7d", group: "Week", label: "Last 7 days", from: addDays(L, -6), to: L },
    { key: "month", group: "Month", label: "This month", from: monthStart(L), to: L },
    { key: "lastmonth", group: "Month", label: "Last month", from: lastMonthStart, to: monthEnd(lastMonthStart) },
    { key: "30d", group: "Month", label: "Last 30 days", from: addDays(L, -29), to: L },
    { key: "quarter", group: "Quarter", label: "This quarter", from: quarterStart(L), to: L },
    { key: "lastquarter", group: "Quarter", label: "Last quarter", from: lastQuarterStart, to: quarterEnd(lastQuarterStart) },
    { key: "90d", group: "Quarter", label: "Last 90 days", from: addDays(L, -89), to: L },
    { key: "fy", group: "Year", label: "Financial year", from: span.fyStart, to: L },
  ];
  return raw.map((p) => {
    const c = clamp(p, span);
    return { ...p, from: c.from, to: c.to, disabled: c.outside };
  });
}

// ---------- what kind of period is on screen ----------

export function kindOf(r: Range, span: DataSpan): PeriodKind {
  const { from, to } = r;
  const endsAt = (end: string) => to === end || (to === span.last && to < end);
  if (from === to) return "day";
  if (from === span.fyStart && to === span.last) return "fy";
  if (from === monthStart(from) && endsAt(monthEnd(from))) return "month";
  if (from === quarterStart(from) && endsAt(quarterEnd(from))) return "quarter";
  if (from === weekStart(from) && endsAt(addDays(from, 6))) return "week";
  return "custom";
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = MONTHS.map((m) => m.slice(0, 3));
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** "1 Dec", or "1 Dec 2025" when the year differs from `year`. */
export function shortDate(d: string, year?: number): string {
  const [y, m, day] = ymd(d);
  return `${day} ${SHORT[m]}${year !== undefined && y !== year ? ` ${y}` : ""}`;
}

/** "1 – 30 Nov 2026", "29 Nov – 2 Dec 2026", "1 Apr 2025 – 2 Dec 2026", or one day. */
export function rangeText(r: Range): string {
  const [fy, fm] = ymd(r.from);
  const [ty, tm, td] = ymd(r.to);
  if (r.from === r.to) return `${td} ${SHORT[tm]} ${ty}`;
  if (fy !== ty) return `${shortDate(r.from)} ${fy} – ${td} ${SHORT[tm]} ${ty}`;
  if (fm === tm) return `${Number(r.from.slice(8, 10))} – ${td} ${SHORT[tm]} ${ty}`;
  return `${shortDate(r.from)} – ${td} ${SHORT[tm]} ${ty}`;
}

/** A name for the period on screen: the matching preset, else what it is ("November 2026", "Week of 23 Nov"). */
export function periodTitle(r: Range, span: DataSpan, list: Preset[]): string {
  const p = list.find((x) => !x.disabled && x.from === r.from && x.to === r.to);
  if (p) return p.label;
  const [y, m, d] = ymd(r.from);
  switch (kindOf(r, span)) {
    case "day":
      return `${WEEKDAYS[parse(r.from).getUTCDay()]} ${d} ${SHORT[m]}`;
    case "week":
      return `Week of ${d} ${SHORT[m]}`;
    case "month":
      return `${MONTHS[m]} ${y}`;
    case "quarter": {
      const q = Math.floor(((m - 3 + 12) % 12) / 3) + 1;
      return `Q${q}, ${SHORT[m]}–${SHORT[(m + 2) % 12]} ${y}`;
    }
    default:
      return "Custom range";
  }
}

// ---------- stepping back and forward ----------

export interface Step extends Range {
  /** "day", "week", … for the button's label. */
  unit: string;
}

/**
 * The period before (-1) or after (+1) this one, of the same kind: the trading day before or after (passed in,
 * since only the data knows which days had bills), the previous week/month/quarter, or as many days earlier or
 * later. Null when it would leave the dates with data, or for the financial year (earlier years live in their own
 * databases: Financial years).
 */
export function step(r: Range, dir: -1 | 1, span: DataSpan, tradingDay?: string | null): Step | null {
  const kind = kindOf(r, span);
  let next: Range | null = null;
  let unit = "period";
  switch (kind) {
    case "fy":
      return null;
    case "day":
      unit = "day";
      next = tradingDay ? { from: tradingDay, to: tradingDay } : { from: addDays(r.from, dir), to: addDays(r.from, dir) };
      break;
    case "week": {
      unit = "week";
      const s = addDays(r.from, dir * 7);
      next = { from: s, to: addDays(s, 6) };
      break;
    }
    case "month": {
      unit = "month";
      const s = dir < 0 ? monthStart(addDays(r.from, -1)) : addDays(monthEnd(r.from), 1);
      next = { from: s, to: monthEnd(s) };
      break;
    }
    case "quarter": {
      unit = "quarter";
      const s = dir < 0 ? quarterStart(addDays(r.from, -1)) : addDays(quarterEnd(r.from), 1);
      next = { from: s, to: quarterEnd(s) };
      break;
    }
    default: {
      const n = daysBetween(r.from, r.to);
      unit = `${n} days`;
      next = dir < 0 ? { from: addDays(r.from, -n), to: addDays(r.from, -1) } : { from: addDays(r.to, 1), to: addDays(r.to, n) };
    }
  }
  const c = clamp(next, span);
  return c.outside ? null : { from: c.from, to: c.to, unit };
}

// ---------- the financial year's months ----------

export interface MonthCell extends Range {
  key: string; // YYYY-MM
  label: string; // Apr
  name: string; // April 2026
  /** Wholly outside the dates with data. */
  disabled: boolean;
  /** How the month sits against the period on screen. */
  inPeriod: "all" | "part" | "none";
}

export function fyMonths(span: DataSpan, r: Range): MonthCell[] {
  const [y] = ymd(span.fyStart);
  return Array.from({ length: 12 }, (_, i) => {
    const start = make(y, 3 + i, 1);
    const end = monthEnd(start);
    const c = clamp({ from: start, to: end }, span);
    const overlap = r.from <= end && r.to >= start;
    const covered = r.from <= (c.outside ? start : c.from) && r.to >= (c.outside ? end : c.to);
    const [yy, mm] = ymd(start);
    return {
      key: start.slice(0, 7),
      label: SHORT[mm],
      name: `${MONTHS[mm]} ${yy}`,
      from: c.from,
      to: c.to,
      disabled: c.outside,
      inPeriod: !overlap || c.outside ? "none" : covered ? "all" : "part",
    };
  });
}
