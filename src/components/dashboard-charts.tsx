"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { SERIES } from "@/lib/chart-colors";

const INK_3 = "var(--color-ink-3)";
const GRID = "var(--chart-grid)";
const AXIS = "var(--chart-axis)";
const BAR_STROKE = "var(--chart-bar-stroke)";
const CURSOR = "var(--chart-cursor)";
const MUTED = "var(--chart-muted)";
const CONTEXT = "var(--chart-context)";

const full = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat("en-LK", { notation: "compact", maximumFractionDigits: 1 });
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DOW_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

type Grain = "day" | "week" | "month";

const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
function tickLabel(iso: string, grain: Grain) {
  const d = asDate(iso);
  return grain === "month"
    ? d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })
    : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}
function longLabel(iso: string, grain: Grain) {
  const d = asDate(iso);
  if (grain === "month") return d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const s = d.toLocaleDateString("en-GB", { weekday: grain === "day" ? "short" : undefined, day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return grain === "week" ? `Week of ${s}` : s;
}

/** Tooltip row: value first and strong, series name after it, keyed by a short stroke of the series colour. */
function Row({ color, label, value }: { color?: string; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      {color ? <span aria-hidden className="h-0.5 w-3 rounded-full" style={{ background: color }} /> : <span className="w-3" />}
      <span className="tnum font-semibold text-ink">{value}</span>
      <span className="text-ink-3">{label}</span>
    </div>
  );
}

function TipBox({ children }: { children: React.ReactNode }) {
  return <div className="min-w-44 rounded-lg border border-rule bg-surface px-3 py-2 text-xs shadow-[0_8px_24px_-12px_rgba(23,32,27,0.35)]">{children}</div>;
}

export function Legend({ items }: { items: { label: string; color: string; shape?: "bar" | "line" }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-2">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span aria-hidden className={i.shape === "line" ? "h-0.5 w-3.5 rounded-full" : "size-2.5 rounded-[3px]"} style={{ background: i.color }} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

type TrendRow = { bucket: string; counter: number; dealer: number; returns: number; bills: number };

/**
 * Sales over the period, counter and dealer stacked. Returns are about 1% of sales, too small to read as bars,
 * so they live in the tooltip and the table instead of stretching the axis below zero.
 * One bar per day for short ranges, per week or month for longer ones, so bars never get thinner than a hairline.
 */
export function SalesTrend({ data, grain }: { data: TrendRow[]; grain: Grain }) {
  const rows = data;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3 px-4">
        <Legend
          items={[
            { label: "Counter", color: SERIES.counter },
            { label: "Dealers", color: SERIES.dealer },
          ]}
        />
        <span className="text-xs text-ink-3">{grain === "day" ? "Per day" : grain === "week" ? "Per week, from Monday" : "Per month"}</span>
      </div>
      <div className="h-72 w-full px-1 sm:px-2" role="img" aria-label={`Sales per ${grain}, counter and dealers stacked. The table under the chart has every value, with returns.`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 4 }} barCategoryGap={grain === "day" ? 2 : "28%"}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="bucket" tickFormatter={(v: string) => tickLabel(v, grain)} tick={{ fontSize: 12, fill: INK_3 }} tickLine={false} axisLine={{ stroke: AXIS }} minTickGap={18} />
            <YAxis tickFormatter={(v: number) => compact.format(v)} tick={{ fontSize: 12, fill: INK_3 }} tickLine={false} axisLine={false} width={44} />
            <Tooltip
              cursor={{ fill: CURSOR }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload as (typeof rows)[number];
                return (
                  <TipBox>
                    <div className="mb-1.5 font-semibold text-ink">{longLabel(d.bucket, grain)}</div>
                    <Row color={SERIES.dealer} label="dealers" value={full.format(d.dealer)} />
                    <Row color={SERIES.counter} label="counter" value={full.format(d.counter)} />
                    {d.returns > 0 && <Row color={SERIES.returns} label="returned" value={full.format(d.returns)} />}
                    <div className="mt-1.5 border-t border-rule pt-1.5">
                      <Row label={`total, ${full.format(d.bills)} bills`} value={full.format(d.counter + d.dealer)} />
                    </div>
                  </TipBox>
                );
              }}
            />
            <Bar dataKey="counter" stackId="s" fill={SERIES.counter} maxBarSize={24} stroke={BAR_STROKE} strokeWidth={1} />
            <Bar dataKey="dealer" stackId="s" fill={SERIES.dealer} maxBarSize={24} radius={[4, 4, 0, 0]} stroke={BAR_STROKE} strokeWidth={1} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="group border-t border-rule px-4 py-2.5 text-xs">
        <summary className="-my-2.5 cursor-pointer list-none py-2.5 font-medium text-brand-strong hover:underline">
          <span className="group-open:hidden">Show the numbers</span>
          <span className="hidden group-open:inline">Hide the numbers</span>
        </summary>
        <div className="mt-2 max-h-72 overflow-auto">
          <table className="ledger">
            <thead>
              <tr>
                <th>{grain === "day" ? "Day" : grain === "week" ? "Week of" : "Month"}</th>
                <th className="num">Counter</th>
                <th className="num">Dealers</th>
                <th className="num">Returns</th>
                <th className="num">Bills</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.bucket}>
                  <td>{longLabel(d.bucket, grain)}</td>
                  <td className="num">{full.format(d.counter)}</td>
                  <td className="num">{full.format(d.dealer)}</td>
                  <td className="num">{d.returns ? full.format(d.returns) : ""}</td>
                  <td className="num">{full.format(d.bills)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** Average sales per trading day by weekday. The busiest day is the one coloured bar; the rest are context. */
export function WeekdayBars({ data }: { data: { dow: number; avgSales: number; avgBills: number; days: number }[] }) {
  const rows = DOW.map((name, dow) => {
    const d = data.find((x) => x.dow === dow);
    return { name, long: DOW_LONG[dow], avgSales: d?.avgSales ?? 0, avgBills: d?.avgBills ?? 0, days: d?.days ?? 0 };
  });
  const max = Math.max(...rows.map((r) => r.avgSales));
  return (
    <div className="h-56 w-full px-1 sm:px-2" role="img" aria-label={`Average sales by weekday. ${rows.map((r) => `${r.long} ${full.format(r.avgSales)}`).join(", ")}.`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 22, right: 8, bottom: 0, left: 4 }} barCategoryGap="30%">
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="name" tick={{ fontSize: 12, fill: INK_3 }} tickLine={false} axisLine={false} />
          <YAxis tickFormatter={(v: number) => compact.format(v)} tick={{ fontSize: 12, fill: INK_3 }} tickLine={false} axisLine={false} width={40} />
          <Tooltip
            cursor={{ fill: CURSOR }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const d = payload[0].payload as (typeof rows)[number];
              return (
                <TipBox>
                  <div className="mb-1 font-semibold text-ink">{d.long}</div>
                  <Row color={d.avgSales === max ? SERIES.counter : MUTED} label="a day on average" value={full.format(d.avgSales)} />
                  <Row label={`bills a day, over ${d.days} ${d.long}s`} value={full.format(d.avgBills)} />
                </TipBox>
              );
            }}
          />
          <Bar dataKey="avgSales" maxBarSize={24} radius={[4, 4, 0, 0]}>
            {rows.map((r) => (
              <Cell key={r.name} fill={r.avgSales === max && max > 0 ? SERIES.counter : MUTED} />
            ))}
            <LabelList
              dataKey="avgSales"
              position="top"
              content={(p) => {
                const { x, y, width, value } = p as { x?: number; y?: number; width?: number; value?: number };
                if (value !== max || !max || x === undefined || y === undefined || width === undefined) return null;
                return (
                  <text x={x + width / 2} y={y - 6} textAnchor="middle" fontSize={12} fontWeight={600} fill="var(--color-ink)">
                    {compact.format(value)}
                  </text>
                );
              }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Daily sales as a quiet line under the headline number; hover finds the day. */
export function Sparkline({ data }: { data: { day: string; sales: number; bills: number }[] }) {
  if (data.length < 2) return null;
  return (
    <div className="h-16 w-full" role="img" aria-label="Daily sales in this period">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 2, bottom: 0, left: 2 }}>
          <defs>
            <linearGradient id="spark-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={SERIES.counter} stopOpacity={0.14} />
              <stop offset="100%" stopColor={SERIES.counter} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <Tooltip
            cursor={{ stroke: CONTEXT, strokeWidth: 1 }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const d = payload[0].payload as (typeof data)[number];
              return (
                <TipBox>
                  <div className="mb-1 font-semibold text-ink">{longLabel(d.day, "day")}</div>
                  <Row color={SERIES.counter} label={`sales, ${full.format(d.bills)} bills`} value={full.format(d.sales)} />
                </TipBox>
              );
            }}
          />
          <Area type="monotone" dataKey="sales" stroke={SERIES.counter} strokeWidth={2} fill="url(#spark-fill)" dot={false} activeDot={{ r: 4, stroke: BAR_STROKE, strokeWidth: 2 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
