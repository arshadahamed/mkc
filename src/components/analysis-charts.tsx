"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { SERIES } from "@/lib/chart-colors";

/*
 * Analysis charts. Same rules as the dashboard: one axis per chart, thin marks, the validated counter/dealer
 * colours for those two series, grey for context (last year), a hover tooltip on every chart, and a text
 * alternative for screen readers.
 */

const INK_3 = "var(--color-ink-3)";
const GRID = "var(--chart-grid)";
const CONTEXT = "var(--chart-context)";
const SURFACE = "var(--chart-bar-stroke)";
const CURSOR = "var(--chart-cursor)";
const compact = new Intl.NumberFormat("en-LK", { notation: "compact", maximumFractionDigits: 1 });
const full = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 0 });
const pctFmt = (v: number) => `${v.toFixed(v < 10 ? 1 : 0)}%`;

function TipBox({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <div className="min-w-40 rounded-lg border border-rule bg-surface px-3 py-2 text-xs shadow-[0_8px_24px_-12px_rgba(23,32,27,0.35)]">
      {title && <div className="mb-1 font-semibold text-ink">{title}</div>}
      {children}
    </div>
  );
}

function Row({ color, label, value, dashed }: { color?: string; label: string; value: string; dashed?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      {color ? <span aria-hidden className="w-3.5 border-t-2" style={{ borderColor: color, borderStyle: dashed ? "dashed" : "solid" }} /> : <span className="w-3.5" />}
      <span className="tnum font-semibold text-ink">{value}</span>
      <span className="text-ink-3">{label}</span>
    </div>
  );
}

export function ChartLegend({ items }: { items: { label: string; color: string; dashed?: boolean; shape?: "line" | "bar" }[] }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-2">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          {i.shape === "bar" ? (
            <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: i.color }} />
          ) : (
            <span aria-hidden className="w-4 border-t-2" style={{ borderColor: i.color, borderStyle: i.dashed ? "dashed" : "solid" }} />
          )}
          {i.label}
        </li>
      ))}
    </ul>
  );
}

const monthLabel = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });

/** How concentrated sales are: share of products (best first) against the share of sales they bring. */
export function ConcentrationCurve({ points, top20 }: { points: { x: number; y: number }[]; top20: number }) {
  return (
    <div className="h-56 w-full" role="img" aria-label={`Concentration of sales: the best 20% of products bring ${top20.toFixed(0)}% of sales.`}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 10, right: 16, bottom: 4, left: 0 }}>
          <defs>
            <linearGradient id="an-curve" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={SERIES.counter} stopOpacity={0.28} />
              <stop offset="1" stopColor={SERIES.counter} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="x" type="number" domain={[0, 100]} ticks={[0, 20, 40, 60, 80, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: INK_3, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: INK_3, fontSize: 12 }} tickLine={false} axisLine={false} width={40} />
          <ReferenceLine segment={[{ x: 0, y: 0 }, { x: 100, y: 100 }]} stroke={CONTEXT} strokeDasharray="4 4" ifOverflow="extendDomain" />
          <ReferenceLine x={20} stroke={CONTEXT} strokeDasharray="2 3" />
          <Tooltip
            cursor={{ stroke: INK_3, strokeDasharray: "3 3" }}
            content={({ active, payload }) =>
              active && payload?.length ? (
                <TipBox>
                  <div className="text-ink-2">
                    The best <b className="tnum text-ink">{pctFmt(Number(payload[0].payload.x))}</b> of products bring <b className="tnum text-ink">{pctFmt(Number(payload[0].payload.y))}</b> of sales
                  </div>
                </TipBox>
              ) : null
            }
          />
          <Area type="monotone" dataKey="y" stroke={SERIES.counter} strokeWidth={2} fill="url(#an-curve)" activeDot={{ r: 4, stroke: SURFACE, strokeWidth: 2 }} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Average discount per month, dealers and counter, as a share of list value. */
export function DiscountTrend({ data }: { data: { month: string; dealerPct: number | null; counterPct: number | null; disc: number }[] }) {
  return (
    <div>
      <div className="mb-2 px-1">
        <ChartLegend
          items={[
            { label: "Dealers", color: SERIES.dealer },
            { label: "Counter", color: SERIES.counter },
          ]}
        />
      </div>
      <div className="h-56 w-full" role="img" aria-label="Average discount per month for dealers and the counter, as a percentage of the list price.">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="month" tickFormatter={monthLabel} tick={{ fill: INK_3, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} interval="preserveStartEnd" />
            <YAxis tickFormatter={(v) => `${v}%`} tick={{ fill: INK_3, fontSize: 12 }} tickLine={false} axisLine={false} width={40} />
            <Tooltip
              cursor={{ stroke: INK_3, strokeDasharray: "3 3" }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const r = payload[0].payload as (typeof data)[number];
                return (
                  <TipBox title={new Date(`${r.month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}>
                    {r.dealerPct !== null && <Row color={SERIES.dealer} label="dealers" value={pctFmt(r.dealerPct)} />}
                    {r.counterPct !== null && <Row color={SERIES.counter} label="counter" value={pctFmt(r.counterPct)} />}
                    <Row label="given away" value={full.format(r.disc)} />
                  </TipBox>
                );
              }}
            />
            <Line type="monotone" dataKey="dealerPct" stroke={SERIES.dealer} strokeWidth={2} dot={{ r: 3, fill: SERIES.dealer, strokeWidth: 0 }} activeDot={{ r: 5, stroke: SURFACE, strokeWidth: 2 }} connectNulls isAnimationActive={false} />
            <Line type="monotone" dataKey="counterPct" stroke={SERIES.counter} strokeWidth={2} dot={{ r: 3, fill: SERIES.counter, strokeWidth: 0 }} activeDot={{ r: 5, stroke: SURFACE, strokeWidth: 2 }} connectNulls isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Shorten discount-band axis labels so all 8 bars stay legible on narrow screens; tooltip still shows the full label. */
function shortBandLabel(label: string): string {
  if (label === "None") return "0%";
  if (label.startsWith("Up to ")) return `≤${label.slice(6)}`;
  if (label.startsWith("Over ")) return `${label.slice(5)}+`;
  return label.replace(/%/g, "");
}

/** Share of the list value sold at each discount size. */
export function DiscountBands({ data }: { data: { label: string; share: number; lines: number; disc: number }[] }) {
  return (
    <div className="h-56 w-full" role="img" aria-label={`Share of sales by discount size: ${data.map((d) => `${d.label} ${d.share.toFixed(0)}%`).join(", ")}.`}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="22%">
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="label" tickFormatter={shortBandLabel} tick={{ fill: INK_3, fontSize: 11 }} tickLine={false} axisLine={{ stroke: GRID }} interval={0} />
          <YAxis tickFormatter={(v) => `${v}%`} tick={{ fill: INK_3, fontSize: 12 }} tickLine={false} axisLine={false} width={38} />
          <Tooltip
            cursor={{ fill: CURSOR }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const r = payload[0].payload as (typeof data)[number];
              return (
                <TipBox title={`Discount ${r.label.toLowerCase()}`}>
                  <Row label="of sales (list value)" value={pctFmt(r.share)} />
                  <Row label="bill lines" value={full.format(r.lines)} />
                  {r.disc > 0 && <Row label="given away" value={full.format(r.disc)} />}
                </TipBox>
              );
            }}
          />
          <Bar dataKey="share" fill={SERIES.dealer} radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Net sales per month: this financial year against last year (grey, for comparison). */
export function SeasonChart({ data, fyLabel }: { data: { label: string; current: number | null; previous: number | null }[]; fyLabel: string }) {
  return (
    <div>
      <div className="mb-2 px-1">
        <ChartLegend
          items={[
            { label: `This year (${fyLabel})`, color: SERIES.counter },
            { label: "Last year", color: CONTEXT, dashed: true },
          ]}
        />
      </div>
      <div className="h-64 w-full" role="img" aria-label="Net sales per month from April: this financial year and last year.">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 4 }}>
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="label" tick={{ fill: INK_3, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} />
            <YAxis tickFormatter={(v) => compact.format(v)} tick={{ fill: INK_3, fontSize: 12 }} tickLine={false} axisLine={false} width={48} />
            <Tooltip
              cursor={{ stroke: INK_3, strokeDasharray: "3 3" }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const r = payload[0].payload as (typeof data)[number];
                const diff = r.current !== null && r.previous ? ((r.current - r.previous) / r.previous) * 100 : null;
                return (
                  <TipBox title={r.label}>
                    {r.current !== null && <Row color={SERIES.counter} label="this year" value={full.format(r.current)} />}
                    {r.previous !== null && <Row color={CONTEXT} dashed label="last year" value={full.format(r.previous)} />}
                    {diff !== null && <div className={`mt-1 font-medium ${diff >= 0 ? "text-brand-strong" : "text-danger"}`}>{`${diff >= 0 ? "+" : ""}${diff.toFixed(1)}% on last year`}</div>}
                  </TipBox>
                );
              }}
            />
            <Line type="monotone" dataKey="previous" stroke={CONTEXT} strokeWidth={2} strokeDasharray="5 4" dot={false} activeDot={{ r: 4 }} connectNulls isAnimationActive={false} />
            <Line type="monotone" dataKey="current" stroke={SERIES.counter} strokeWidth={2.5} dot={{ r: 3, fill: SERIES.counter, strokeWidth: 0 }} activeDot={{ r: 5, stroke: SURFACE, strokeWidth: 2 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/** Average net sales by day of the week (Mon–Sun) so staffing and dealer outreach match trading rhythm. */
export function TradingDayChart({
  data,
}: {
  data: { short: string; label: string; avgSales: number; avgBills: number; days: number; isPeak: boolean; isQuiet: boolean }[];
}) {
  return (
    <div>
      <div className="mb-2 px-1">
        <ChartLegend
          items={[
            { label: "Peak day", color: SERIES.counter, shape: "bar" },
            { label: "Typical day", color: "#0a706b", shape: "bar" },
            { label: "Quietest day", color: SERIES.dealer, shape: "bar" },
          ]}
        />
      </div>
      <div className="h-56 w-full" role="img" aria-label={`Average daily net sales by weekday: ${data.filter((d) => d.days > 0).map((d) => `${d.short} ${compact.format(d.avgSales)}`).join(", ")}.`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="24%">
            <CartesianGrid stroke={GRID} vertical={false} />
            <XAxis dataKey="short" tick={{ fill: INK_3, fontSize: 12 }} tickLine={false} axisLine={{ stroke: GRID }} />
            <YAxis tickFormatter={(v) => compact.format(v)} tick={{ fill: INK_3, fontSize: 12 }} tickLine={false} axisLine={false} width={46} />
            <Tooltip
              cursor={{ fill: CURSOR }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const r = payload[0].payload as (typeof data)[number];
                return (
                  <TipBox title={`${r.label}${r.isPeak ? " (Peak day)" : r.isQuiet ? " (Quietest)" : ""}`}>
                    {r.days > 0 ? (
                      <>
                        <Row color={r.isPeak ? SERIES.counter : r.isQuiet ? SERIES.dealer : "#0a706b"} label="avg daily sales" value={full.format(r.avgSales)} />
                        <Row label="avg bills / day" value={r.avgBills.toFixed(1)} />
                        <Row label="active trading days" value={String(r.days)} />
                      </>
                    ) : (
                      <div className="text-ink-3">Closed / no sales recorded</div>
                    )}
                  </TipBox>
                );
              }}
            />
            <Bar dataKey="avgSales" radius={[5, 5, 0, 0]} isAnimationActive={false}>
              {data.map((d) => (
                <Cell
                  key={d.short}
                  fill={d.days === 0 ? GRID : d.isPeak ? SERIES.counter : d.isQuiet ? SERIES.dealer : "#0a706b"}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
