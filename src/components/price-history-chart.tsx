"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowUpRight, ExternalLink, LineChart as LineChartIcon, Loader2, X } from "lucide-react";
import { Legend } from "@/components/dashboard-charts";
import type { ChartSeriesPoint, UnifiedProductTimeline } from "@/lib/price-monitor";

const INK_3 = "var(--color-ink-3)";
const GRID = "var(--chart-grid)";
const AXIS = "var(--chart-axis)";

const COLORS = {
  list: "#0f7a4c", // Paddy green — List / MRP
  counter: "#0a706b", // Teal — Counter price
  purchase: "#d9740e", // King coconut — Purchase cost
  loose: "#6b7280", // Neutral slate — Loose price
} as const;

const fmtMoney = new Intl.NumberFormat("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtCompact = new Intl.NumberFormat("en-LK", { notation: "compact", maximumFractionDigits: 1 });

function moneyStr(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  return fmtMoney.format(n);
}

function shortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

function fullDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

export interface PriceLabelMap {
  list: string;
  counter: string;
  loose: string;
  purchase: string;
}

/**
 * Interactive step-line price & cost evolution chart (Recharts).
 * Reused both inline on `/items/[code]` and inside the Price Monitor modal.
 */
export function PriceEvolutionChart({
  points,
  labels,
  showCost,
  unit,
  height = 248,
}: {
  points: ChartSeriesPoint[];
  labels: PriceLabelMap;
  showCost: boolean;
  unit?: string | null;
  height?: number;
}) {
  const hasList = points.some((p) => p.list !== null && p.list > 0);
  const hasCounter = points.some((p) => p.counter !== null && p.counter > 0);
  const hasPurchase = showCost && points.some((p) => p.purchase !== null && p.purchase > 0);

  if (points.length < 2 || (!hasList && !hasCounter && !hasPurchase)) {
    return (
      <div className="px-4 py-8 text-center text-sm text-ink-3">
        Not enough historical price points yet to draw a timeline chart. Once BUSY bills or item price edits are recorded, the price curve will appear here automatically.
      </div>
    );
  }

  const legendItems = [
    ...(hasList ? [{ label: labels.list, color: COLORS.list, shape: "line" as const }] : []),
    ...(hasCounter ? [{ label: labels.counter, color: COLORS.counter, shape: "line" as const }] : []),
    ...(hasPurchase ? [{ label: labels.purchase, color: COLORS.purchase, shape: "line" as const }] : []),
  ];

  return (
    <div data-sensitive>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
        <Legend items={legendItems} />
        <span className="text-xs text-ink-3">
          Step price curve{unit ? ` (LKR / ${unit})` : " (LKR)"}
        </span>
      </div>
      <div className="w-full px-1 sm:px-2" style={{ height }} role="img" aria-label="Product price and cost history chart">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 10, right: 16, bottom: 4, left: 6 }}>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis
              dataKey="date"
              tickFormatter={shortDate}
              tick={{ fontSize: 12, fill: INK_3 }}
              tickLine={false}
              axisLine={{ stroke: AXIS }}
              minTickGap={24}
            />
            <YAxis
              tickFormatter={(v: number) => fmtCompact.format(v)}
              tick={{ fontSize: 12, fill: INK_3 }}
              tickLine={false}
              axisLine={false}
              width={52}
              domain={["auto", "auto"]}
            />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload as ChartSeriesPoint;
                return (
                  <div className="min-w-48 rounded-lg border border-rule bg-surface px-3 py-2 text-xs shadow-[0_8px_24px_-12px_rgba(23,32,27,0.35)]">
                    <div className="mb-1 font-semibold text-ink">{fullDate(d.date)}</div>
                    <div className="mb-1.5 text-[11px] text-ink-3">{d.detail}</div>
                    {d.list !== null && d.list > 0 && (
                      <div className="flex items-center justify-between gap-4 py-0.5">
                        <span className="flex items-center gap-1.5 text-ink-2">
                          <span className="h-0.5 w-3 rounded-full" style={{ background: COLORS.list }} />
                          {labels.list}
                        </span>
                        <span className="tnum font-semibold text-ink">{moneyStr(d.list)}</span>
                      </div>
                    )}
                    {d.counter !== null && d.counter > 0 && (
                      <div className="flex items-center justify-between gap-4 py-0.5">
                        <span className="flex items-center gap-1.5 text-ink-2">
                          <span className="h-0.5 w-3 rounded-full" style={{ background: COLORS.counter }} />
                          {labels.counter}
                        </span>
                        <span className="tnum font-semibold text-ink">{moneyStr(d.counter)}</span>
                      </div>
                    )}
                    {showCost && d.purchase !== null && d.purchase > 0 && (
                      <div className="flex items-center justify-between gap-4 py-0.5">
                        <span className="flex items-center gap-1.5 text-ink-2">
                          <span className="h-0.5 w-3 rounded-full" style={{ background: COLORS.purchase }} />
                          {labels.purchase}
                        </span>
                        <span className="tnum font-semibold text-ink">{moneyStr(d.purchase)}</span>
                      </div>
                    )}
                  </div>
                );
              }}
            />
            {hasList && (
              <Line
                type="stepAfter"
                dataKey="list"
                name={labels.list}
                stroke={COLORS.list}
                strokeWidth={2.25}
                dot={{ r: 3, strokeWidth: 1.5, fill: "var(--color-surface)" }}
                activeDot={{ r: 5 }}
                connectNulls
              />
            )}
            {hasCounter && (
              <Line
                type="stepAfter"
                dataKey="counter"
                name={labels.counter}
                stroke={COLORS.counter}
                strokeWidth={2}
                strokeDasharray="5 3"
                dot={{ r: 2.5, strokeWidth: 1.5, fill: "var(--color-surface)" }}
                activeDot={{ r: 4.5 }}
                connectNulls
              />
            )}
            {hasPurchase && (
              <Line
                type="stepAfter"
                dataKey="purchase"
                name={labels.purchase}
                stroke={COLORS.purchase}
                strokeWidth={2.25}
                dot={{ r: 3, strokeWidth: 1.5, fill: "var(--color-surface)" }}
                activeDot={{ r: 5 }}
                connectNulls
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/**
 * Compact button that opens an interactive modal displaying the full price & cost timeline
 * for any product (chart + master edits + GRN purchase history + invoice list price steps).
 */
export function PriceTimelineModalTrigger({
  code,
  name,
  compact = false,
}: {
  code: number;
  name: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<{
    canSeeCost: boolean;
    labels: PriceLabelMap;
    timeline: UnifiedProductTimeline;
  } | null>(null);

  const openModal = () => {
    setOpen(true);
    setLoading(true);
    setError(null);
    fetch(`/api/price-monitor?code=${encodeURIComponent(String(code))}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
        setData(json);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not load price history.");
      })
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={openModal}
        title={`View price & cost timeline for ${name}`}
        className={`inline-flex items-center gap-1 rounded-md border border-rule bg-surface font-medium text-ink-2 transition-colors hover:border-brand hover:text-brand-strong ${
          compact ? "h-7 px-2 text-xs" : "h-8 px-2.5 text-xs"
        }`}
      >
        <LineChartIcon size={13.5} aria-hidden />
        <span>History</span>
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={`Price history for ${name}`}>
            <button
              type="button"
              aria-label="Close modal"
              onClick={() => setOpen(false)}
              className="absolute inset-0 bg-slate/60 backdrop-blur-[2px]"
            />
            <div className="relative z-10 flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-rule bg-surface shadow-2xl">
              <div className="flex shrink-0 items-start justify-between gap-3 border-b border-rule bg-sunken/40 px-4 py-3 sm:px-5 sm:py-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="line-clamp-2 font-display text-base font-bold text-ink sm:text-lg">{data?.timeline.item.name ?? name}</h3>
                    {data?.timeline.item.alias && (
                      <span className="rounded bg-sunken px-1.5 py-0.5 text-xs font-medium text-ink-3">
                        Code {data.timeline.item.alias}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-ink-3">
                    {data?.timeline.item.supplier ? `${data.timeline.item.supplier} · ` : ""}
                    Complete price &amp; cost timeline from BUSY transactions and monitored Item Master edits
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Link
                    href={`/items/${code}`}
                    onClick={() => setOpen(false)}
                    aria-label="Open item page"
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-rule bg-surface px-2.5 text-xs font-medium text-ink-2 hover:border-brand hover:text-brand-strong"
                  >
                    <span className="hidden sm:inline">Item page</span>
                    <ExternalLink size={12.5} aria-hidden />
                  </Link>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="Close"
                    className="grid h-8 w-8 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink"
                  >
                    <X size={18} />
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto pb-5">
                {loading && (
                  <div className="flex items-center justify-center gap-2 py-16 text-sm text-ink-3">
                    <Loader2 size={18} className="animate-spin text-brand" />
                    Loading price timeline…
                  </div>
                )}

                {!loading && error && (
                  <div className="m-5 rounded-lg border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
                    {error}
                  </div>
                )}

                {!loading && !error && data && (
                  <>
                    {/* Current price snapshot strip */}
                    <div data-sensitive className="grid grid-cols-2 gap-3 border-b border-rule bg-canvas/40 px-5 py-3.5 sm:grid-cols-4">
                      <div>
                        <div className="text-[11px] font-medium text-ink-3">{data.labels.list}</div>
                        <div className="tnum font-display text-base font-bold text-ink">{moneyStr(data.timeline.item.salePrice)}</div>
                      </div>
                      <div>
                        <div className="text-[11px] font-medium text-ink-3">{data.labels.counter}</div>
                        <div className="tnum font-display text-base font-bold text-ink">{moneyStr(data.timeline.item.wholesalePrice)}</div>
                      </div>
                      {data.canSeeCost && (
                        <>
                          <div>
                            <div className="text-[11px] font-medium text-ink-3">BUSY {data.labels.purchase}</div>
                            <div className="tnum font-display text-base font-bold text-ink">{moneyStr(data.timeline.item.purchasePrice)}</div>
                          </div>
                          <div>
                            <div className="text-[11px] font-medium text-ink-3">Latest GRN cost</div>
                            <div className="tnum font-display text-base font-bold text-coconut-ink">
                              {data.timeline.latestGrnCost !== null ? moneyStr(data.timeline.latestGrnCost) : "No GRN"}
                            </div>
                            {data.timeline.latestGrnDate && (
                              <div className="text-[11px] text-ink-3">{fullDate(data.timeline.latestGrnDate)}</div>
                            )}
                          </div>
                        </>
                      )}
                    </div>

                    {/* Step-line Recharts graph */}
                    <div className="border-b border-rule pb-2">
                      <PriceEvolutionChart
                        points={data.timeline.chartPoints}
                        labels={data.labels}
                        showCost={data.canSeeCost}
                        unit={data.timeline.item.unit}
                        height={240}
                      />
                    </div>

                    {/* Recorded Item Master Edits */}
                    {data.timeline.masterEvents.length > 0 && (
                      <div className="border-b border-rule px-5 py-4">
                        <h4 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-ink-3">
                          Monitored BUSY Item Master edits ({data.timeline.masterEvents.length})
                        </h4>
                        <ul className="space-y-2">
                          {data.timeline.masterEvents.slice(0, 12).map((ev) => (
                            <li key={ev.id} className="rounded-lg border border-rule bg-canvas/40 px-3 py-2 text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-ink-3">
                                <span className="font-medium text-ink-2">
                                  {fullDate((ev.busyModifiedAt || ev.detectedAt).slice(0, 10))}
                                  {ev.busyModifiedBy ? ` · BUSY user ${ev.busyModifiedBy}` : ""}
                                </span>
                                {ev.note && <span className="italic text-ink-2">“{ev.note}”</span>}
                              </div>
                              <div data-sensitive className="mt-1.5 flex flex-wrap gap-2">
                                {ev.changes.map((c) => {
                                  const lbl =
                                    c.field === "list"
                                      ? data.labels.list
                                      : c.field === "counter"
                                        ? data.labels.counter
                                        : c.field === "purchase"
                                          ? data.labels.purchase
                                          : data.labels.loose;
                                  const up = c.delta > 0;
                                  return (
                                    <span
                                      key={c.field}
                                      className={`tnum inline-flex flex-wrap items-center gap-x-1 gap-y-0.5 rounded-md px-2 py-0.5 font-medium ${
                                        up ? "bg-coconut-soft text-coconut-ink" : "bg-brand-soft text-brand-strong"
                                      }`}
                                    >
                                      <span>{lbl}:</span>
                                      <span>{moneyStr(c.oldValue)} → {moneyStr(c.newValue)}</span>
                                      <span>({up ? "+" : ""}{moneyStr(c.delta)}{c.pctChange !== null ? `, ${up ? "+" : ""}${c.pctChange}%` : ""})</span>
                                    </span>
                                  );
                                })}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* GRN Purchase Cost & Sales Invoice Steps */}
                    <div className={`grid gap-4 px-5 pt-4 ${data.canSeeCost ? "sm:grid-cols-2" : "grid-cols-1"}`}>
                      {data.canSeeCost && (
                        <div>
                          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-3">
                            Supplier GRN purchases ({data.timeline.grnHistory.length})
                          </h4>
                          {data.timeline.grnHistory.length > 0 ? (
                            <div className="max-h-56 overflow-auto rounded-lg border border-rule">
                              <table className="ledger text-xs">
                                <thead>
                                  <tr>
                                    <th>Date</th>
                                    <th>GRN</th>
                                    <th className="num">Cost</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {[...data.timeline.grnHistory].reverse().slice(0, 20).map((g, idx) => (
                                    <tr key={`${g.vchCode}-${idx}`}>
                                      <td className="whitespace-nowrap">{fullDate(g.date)}</td>
                                      <td>
                                        <Link
                                          href={`/vouchers/${g.vchCode}`}
                                          onClick={() => setOpen(false)}
                                          className="inline-flex items-center gap-0.5 text-brand-strong hover:underline"
                                        >
                                          {g.vchNo || `#${g.vchCode}`}
                                          <ArrowUpRight size={11} />
                                        </Link>
                                      </td>
                                      <td data-sensitive className="num font-semibold">{moneyStr(g.rate)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          ) : (
                            <p className="text-xs text-ink-3">No whole-unit purchases recorded in this financial year.</p>
                          )}
                        </div>
                      )}

                      <div>
                        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-3">
                          Billed {data.labels.list.toLowerCase()} steps ({data.timeline.salePriceSteps.length})
                        </h4>
                        {data.timeline.salePriceSteps.length > 0 ? (
                          <div className="max-h-56 overflow-auto rounded-lg border border-rule">
                            <table className="ledger text-xs">
                              <thead>
                                <tr>
                                  <th>Date</th>
                                  <th>Invoice</th>
                                  <th className="num">{data.labels.list}</th>
                                </tr>
                              </thead>
                              <tbody>
                                {[...data.timeline.salePriceSteps].reverse().slice(0, 20).map((s, idx) => (
                                  <tr key={`${s.vchCode}-${idx}`}>
                                    <td className="whitespace-nowrap">{fullDate(s.date)}</td>
                                    <td>
                                      <Link
                                        href={`/sales/${s.vchCode}`}
                                        onClick={() => setOpen(false)}
                                        className="inline-flex items-center gap-0.5 text-brand-strong hover:underline"
                                      >
                                        {s.vchNo || `#${s.vchCode}`}
                                        <ArrowUpRight size={11} />
                                      </Link>
                                    </td>
                                    <td data-sensitive className="num font-semibold">{moneyStr(s.listPrice)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <p className="text-xs text-ink-3">No whole-unit sales recorded in this financial year.</p>
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
