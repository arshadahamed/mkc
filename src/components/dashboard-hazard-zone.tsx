"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Package,
  Receipt,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Siren,
} from "lucide-react";
import type { NegativeStockNotification } from "@/app/api/alerts/negative-stock/route";
import { LIVE_NEG_STOCK_HAZARD_EVENT, NegativeStockPreviewButton } from "@/components/negative-stock-notifier";
import type { HazardAlarmMode } from "@/lib/store";
import { date, int, money, qty } from "@/lib/format";

export interface DashboardHazardIncident {
  key: string;
  vchCode: number;
  srNo: number;
  invoiceNo: string;
  counterType: string;
  party: string | null;
  dateIso: string;
  itemCode: number;
  itemName: string;
  alias: string;
  unit: string;
  soldQty: number;
  lineAmount: number | null;
  currentStock: number;
  stockBefore: number;
  wasAlreadyNegative: boolean;
  liveNow?: boolean;
}

export interface DashboardHazardZoneProps {
  incidents: DashboardHazardIncident[];
  summary: { itemCount: number; totalDeficit: number };
  worstItem: {
    itemCode: number;
    itemName: string;
    alias: string;
    unit: string;
    currentStock: number;
  } | null;
  windowDays: number;
  sinceDay: string | null;
  minDeficit: number;
  alarmEnabled: boolean;
  alarmMode: HazardAlarmMode;
  intervalSeconds: number;
  isAdmin: boolean;
  canItems: boolean;
  canSales: boolean;
  archivedYearLabel?: string | null;
}

type FilterMode = "all" | "critical" | "dropped";

const ALARM_LABEL: Record<HazardAlarmMode, string> = {
  siren: "Continuous siren",
  pulse: "Warning klaxon",
  off: "Visual only",
};

function windowLabel(days: number, sinceDay: string | null): string {
  if (days === 0) return "entire financial year";
  if (days === 1) return sinceDay ? `latest trading day (${date(sinceDay)})` : "latest trading day";
  return sinceDay ? `last ${days} days (since ${date(sinceDay)})` : `last ${days} days`;
}

export function DashboardHazardZone({
  incidents: initialIncidents,
  summary,
  worstItem,
  windowDays,
  sinceDay,
  minDeficit,
  alarmEnabled,
  alarmMode,
  intervalSeconds,
  isAdmin,
  canItems,
  canSales,
  archivedYearLabel = null,
}: DashboardHazardZoneProps) {
  const [liveAdded, setLiveAdded] = useState<DashboardHazardIncident[]>([]);
  const [filter, setFilter] = useState<FilterMode>("all");
  const [expanded, setExpanded] = useState(false);

  // Instantly prepend newly detected live negative-stock sales without waiting for reload (current FY only).
  useEffect(() => {
    if (archivedYearLabel) return;
    const onLive = (e: Event) => {
      const incoming = (e as CustomEvent<NegativeStockNotification[]>).detail;
      if (!Array.isArray(incoming) || !incoming.length) return;
      const mapped: DashboardHazardIncident[] = incoming.map((n) => ({
        key: n.key,
        vchCode: n.vchCode,
        srNo: n.srNo,
        invoiceNo: n.invoiceNo,
        counterType: n.counterType,
        party: n.party,
        dateIso: n.detectedAt.slice(0, 10),
        itemCode: n.itemCode,
        itemName: n.itemName,
        alias: n.alias,
        unit: n.unit || "units",
        soldQty: n.soldQty,
        lineAmount: n.lineAmount,
        currentStock: n.currentStock,
        stockBefore: n.stockBefore,
        wasAlreadyNegative: n.wasAlreadyNegative,
        liveNow: true,
      }));
      setLiveAdded((prev) => {
        const seen = new Set(mapped.map((m) => m.key));
        return [...mapped, ...prev.filter((p) => !seen.has(p.key))].slice(0, 20);
      });
    };
    window.addEventListener(LIVE_NEG_STOCK_HAZARD_EVENT, onLive);
    return () => window.removeEventListener(LIVE_NEG_STOCK_HAZARD_EVENT, onLive);
  }, [archivedYearLabel]);

  const allIncidents = useMemo(() => {
    if (!liveAdded.length) return initialIncidents;
    const liveKeys = new Set(liveAdded.map((r) => r.key));
    return [...liveAdded, ...initialIncidents.filter((r) => !liveKeys.has(r.key))];
  }, [initialIncidents, liveAdded]);

  const criticalCount = useMemo(
    () => allIncidents.filter((r) => r.wasAlreadyNegative).length,
    [allIncidents],
  );
  const droppedCount = allIncidents.length - criticalCount;

  const filtered = useMemo(() => {
    if (filter === "critical") return allIncidents.filter((r) => r.wasAlreadyNegative);
    if (filter === "dropped") return allIncidents.filter((r) => !r.wasAlreadyNegative);
    return allIncidents;
  }, [allIncidents, filter]);

  const visibleRows = expanded ? filtered : filtered.slice(0, 6);
  const distinctItems = useMemo(() => new Set(allIncidents.map((r) => r.itemCode)).size, [allIncidents]);
  const distinctBills = useMemo(() => new Set(allIncidents.map((r) => r.vchCode)).size, [allIncidents]);

  const hasActiveHazard = allIncidents.length > 0 || summary.itemCount > 0;

  // Compact reassuring guard bar when zero negative-stock items exist.
  if (!hasActiveHazard) {
    return (
      <section
        id="stock-hazard"
        aria-label="Negative stock hazard monitor"
        className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/25 bg-brand-soft/45 px-4 py-3 text-xs"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand text-white shadow-2xs">
            <ShieldCheck size={16} aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="font-display text-sm font-semibold text-brand-strong">
              Stock Hazard Monitor · All Clear
            </div>
            <p className="text-xs text-ink-2">
              Zero negative-stock products sold ({windowLabel(windowDays, sinceDay)}).
              {alarmEnabled ? ` Live hazard alarm armed (${ALARM_LABEL[alarmMode]} · ${intervalSeconds}s).` : " Live alarm is currently turned off."}
            </p>
          </div>
        </div>
        {isAdmin && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <NegativeStockPreviewButton compact />
            <Link
              href="/admin/settings?tab=alerts#negative-stock-alerts"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:text-brand-strong"
            >
              <Settings2 size={13} aria-hidden />
              Alarm settings
            </Link>
          </div>
        )}
      </section>
    );
  }

  return (
    <section
      id="stock-hazard"
      aria-label="Negative stock sale hazard zone"
      className="hazard-zone-shell mb-6 scroll-mt-24"
    >
      {/* Top animated industrial caution hazard stripe */}
      <div className="hazard-stripe-bar h-2 w-full" aria-hidden />

      {/* Header Ribbon */}
      <div className="flex flex-col gap-3 border-b border-danger/20 px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl bg-danger text-[#fef08a] shadow-sm">
            <Siren size={20} className={allIncidents.length > 0 ? "animate-pulse" : ""} aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-danger/35 bg-danger px-2.5 py-0.5 text-[0.65rem] font-extrabold uppercase tracking-[0.14em] text-white">
                <span className="size-1.5 rounded-full bg-[#fde047]" aria-hidden />
                Stock Hazard Zone
              </span>
              {liveAdded.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[0.65rem] font-extrabold uppercase tracking-wider text-[#1c1008]">
                  +{liveAdded.length} Live now
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.68rem] font-semibold ${
                  alarmEnabled
                    ? "border-danger/30 bg-danger-soft text-danger"
                    : "border-rule bg-sunken text-ink-3"
                }`}
              >
                <ShieldAlert size={11} aria-hidden />
                {archivedYearLabel
                  ? `Archived FY ${archivedYearLabel} · Live alarm paused`
                  : alarmEnabled
                    ? `Alarm armed · ${ALARM_LABEL[alarmMode]} (${intervalSeconds}s)`
                    : "Live alarm off"}
              </span>
            </div>

            <h2 className="mt-1.5 font-display text-base font-bold leading-snug text-ink sm:text-lg">
              {allIncidents.length > 0
                ? `${int(distinctItems)} product${distinctItems === 1 ? "" : "s"} sold under negative stock`
                : `${int(summary.itemCount)} product${summary.itemCount === 1 ? "" : "s"} currently sitting in negative stock`}
            </h2>
            <p className="mt-0.5 text-xs text-ink-2">
              {allIncidents.length > 0
                ? `Flagged across ${int(distinctBills)} invoice${distinctBills === 1 ? "" : "s"} in the ${windowLabel(windowDays, sinceDay)} (threshold: stock < ${minDeficit > 0 ? `−${qty(minDeficit)}` : "0"}). Check missing GRNs, stock journals, or wrong loose-unit conversions in BUSY.`
                : `No new negative-stock sales in the ${windowLabel(windowDays, sinceDay)}, but ${int(summary.itemCount)} ledger items remain below ${minDeficit > 0 ? `−${qty(minDeficit)}` : "0"}.`}
            </p>
          </div>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2 lg:shrink-0">
          {isAdmin && <NegativeStockPreviewButton compact />}
          {canItems && (
            <Link
              href="/items?stock=negative&sort=stock&dir=asc"
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-danger px-3 text-xs font-semibold text-white shadow-2xs transition-opacity hover:opacity-90"
            >
              All negative items ({int(summary.itemCount)})
              <ArrowUpRight size={13} aria-hidden />
            </Link>
          )}
          {isAdmin && (
            <Link
              href="/admin/settings?tab=alerts#negative-stock-alerts"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 transition-colors hover:border-danger/45 hover:text-danger"
            >
              <Settings2 size={13} aria-hidden />
              Configure
            </Link>
          )}
        </div>
      </div>

      {/* 4-Tile Hazard Telemetry Strip */}
      <dl className="grid grid-cols-2 gap-3 border-b border-danger/15 bg-danger-soft/20 px-4 py-3.5 sm:px-5 xl:grid-cols-4">
        <div className="rounded-xl border border-danger/20 bg-surface/95 p-3">
          <dt className="text-[0.68rem] font-semibold uppercase tracking-wider text-ink-3">Products sold negative</dt>
          <dd className="tnum mt-1 font-display text-xl font-extrabold text-danger">{int(distinctItems)}</dd>
          <div className="tnum mt-0.5 truncate text-[0.7rem] text-ink-3">
            Across {int(distinctBills)} bill{distinctBills === 1 ? "" : "s"} ({windowDays === 0 ? "FY" : `${windowDays}d`})
          </div>
        </div>

        <div className="rounded-xl border border-danger/20 bg-surface/95 p-3">
          <dt className="text-[0.68rem] font-semibold uppercase tracking-wider text-ink-3">Hazard sale lines</dt>
          <dd className="tnum mt-1 flex items-baseline gap-2 font-display text-xl font-extrabold text-ink">
            <span>{int(allIncidents.length)}</span>
            {criticalCount > 0 && (
              <span className="rounded-full bg-danger-soft px-1.5 py-0.5 text-[0.65rem] font-bold text-danger">
                {int(criticalCount)} critical
              </span>
            )}
          </dd>
          <div className="tnum mt-0.5 truncate text-[0.7rem] text-ink-3">
            {droppedCount > 0 ? `${int(droppedCount)} newly pushed below 0` : "All sold while already negative"}
          </div>
        </div>

        <div className="rounded-xl border border-danger/20 bg-surface/95 p-3">
          <dt className="text-[0.68rem] font-semibold uppercase tracking-wider text-ink-3">Negative SKUs now</dt>
          <dd className="tnum mt-1 font-display text-xl font-extrabold text-danger">{int(summary.itemCount)}</dd>
          <div className="tnum mt-0.5 truncate text-[0.7rem] text-ink-3">
            Total deficit: &minus;{qty(summary.totalDeficit)} units
          </div>
        </div>

        <div className="rounded-xl border border-danger/20 bg-surface/95 p-3">
          <dt className="text-[0.68rem] font-semibold uppercase tracking-wider text-ink-3">Worst negative SKU</dt>
          {worstItem ? (
            <>
              <dd className="mt-1 truncate font-display text-sm font-bold text-ink">
                {canItems ? (
                  <Link href={`/items/${worstItem.itemCode}`} className="hover:text-danger hover:underline">
                    {worstItem.itemName}
                  </Link>
                ) : (
                  worstItem.itemName
                )}
              </dd>
              <div className="tnum mt-0.5 flex items-center gap-1.5 text-xs font-bold text-danger">
                <span>
                  {qty(worstItem.currentStock)} {worstItem.unit}
                </span>
                {worstItem.alias && <span className="font-mono text-[0.68rem] font-normal text-ink-3">#{worstItem.alias}</span>}
              </div>
            </>
          ) : (
            <dd className="mt-1 text-sm font-medium text-ink-3">None</dd>
          )}
        </div>
      </dl>

      {/* Incident List & Filters */}
      {allIncidents.length > 0 && (
        <div>
          {/* Filter Pills */}
          <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-rule/80 px-4 py-2.5 sm:px-5">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filter hazard incidents">
              {(
                [
                  ["all", `All hazards (${allIncidents.length})`],
                  ["critical", `Already negative (${criticalCount})`],
                  ["dropped", `Dropped below 0 (${droppedCount})`],
                ] as const
              ).map(([mode, label]) => {
                const active = filter === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setFilter(mode)}
                    className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${
                      active
                        ? "border-danger/45 bg-danger text-white shadow-2xs"
                        : "border-rule bg-canvas text-ink-2 hover:border-danger/35 hover:text-ink"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            <span className="text-[0.7rem] text-ink-3">
              Showing {visibleRows.length} of {filtered.length} incident{filtered.length === 1 ? "" : "s"}
            </span>
          </div>

          {filtered.length === 0 ? (
            <p className="px-5 py-6 text-center text-xs text-ink-3">
              No incidents match this severity filter.
            </p>
          ) : (
            <>
              {/* Desktop Ruled Hazard Ledger */}
              <div className="hidden overflow-x-auto md:block">
                <table className="ledger text-xs">
                  <thead>
                    <tr>
                      <th className="text-left">Severity</th>
                      <th className="text-left">Product</th>
                      <th className="text-left">Invoice &amp; Counter</th>
                      <th className="text-left">Customer</th>
                      <th className="num">Qty Sold</th>
                      <th className="num">Stock Impact</th>
                      <th className="num">Line Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((r) => (
                      <tr
                        key={r.key}
                        className={r.liveNow ? "bg-danger-soft/45" : undefined}
                      >
                        <td className="whitespace-nowrap">
                          {r.liveNow ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-danger px-2 py-0.5 text-[0.65rem] font-extrabold uppercase tracking-wider text-[#fef08a]">
                              <Siren size={10} aria-hidden />
                              Live now
                            </span>
                          ) : r.wasAlreadyNegative ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-danger/35 bg-danger-soft px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-wider text-danger">
                              <AlertTriangle size={10} aria-hidden />
                              Critical
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-coconut/35 bg-coconut-soft px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-wider text-coconut-ink">
                              <AlertTriangle size={10} aria-hidden />
                              Below 0
                            </span>
                          )}
                        </td>
                        <td className="max-w-[16rem]">
                          {canItems ? (
                            <Link
                              href={`/items/${r.itemCode}`}
                              className="block truncate font-semibold text-ink hover:text-danger hover:underline"
                            >
                              {r.itemName}
                            </Link>
                          ) : (
                            <span className="block truncate font-semibold text-ink">{r.itemName}</span>
                          )}
                          <div className="tnum text-[0.68rem] text-ink-3">
                            {date(r.dateIso)}
                            {r.alias ? ` · Code ${r.alias}` : ""}
                          </div>
                        </td>
                        <td className="whitespace-nowrap">
                          {canSales ? (
                            <Link
                              href={`/sales/${r.vchCode}`}
                              className="tnum font-mono font-semibold text-brand-strong hover:underline"
                            >
                              {r.invoiceNo}
                            </Link>
                          ) : (
                            <span className="tnum font-mono font-semibold text-ink">{r.invoiceNo}</span>
                          )}
                          <div className="text-[0.68rem] text-ink-3">{r.counterType}</div>
                        </td>
                        <td className="max-w-[12rem] truncate text-ink-2">
                          {r.party || "Walk-in customer"}
                        </td>
                        <td className="num font-semibold text-ink">
                          {qty(r.soldQty)} {r.unit}
                        </td>
                        <td className="num whitespace-nowrap">
                          <span className="tnum mr-1.5 text-[0.7rem] text-ink-3">
                            {qty(r.stockBefore)} &rarr;
                          </span>
                          <span className="tnum inline-flex items-center rounded-md border border-danger/35 bg-danger-soft px-2 py-0.5 text-xs font-extrabold text-danger">
                            {qty(r.currentStock)} {r.unit}
                          </span>
                        </td>
                        <td data-sensitive className="num text-ink-2">
                          {r.lineAmount !== null ? money(r.lineAmount) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Tactile Hazard Cards */}
              <ul className="divide-y divide-rule/80 md:hidden">
                {visibleRows.map((r) => (
                  <li key={r.key} className={`flex flex-col gap-2 px-4 py-3.5 ${r.liveNow ? "bg-danger-soft/40" : ""}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.62rem] font-extrabold uppercase tracking-wider ${
                              r.liveNow
                                ? "bg-danger text-[#fef08a]"
                                : r.wasAlreadyNegative
                                  ? "border border-danger/35 bg-danger-soft text-danger"
                                  : "border border-coconut/35 bg-coconut-soft text-coconut-ink"
                            }`}
                          >
                            <AlertTriangle size={10} aria-hidden />
                            {r.liveNow ? "Live now" : r.wasAlreadyNegative ? "Critical" : "Below 0"}
                          </span>
                          <span className="tnum text-[0.7rem] text-ink-3">{date(r.dateIso)}</span>
                        </div>
                        <div className="text-sm font-bold leading-snug text-ink">
                          {canItems ? (
                            <Link href={`/items/${r.itemCode}`} className="hover:text-danger hover:underline">
                              {r.itemName}
                            </Link>
                          ) : (
                            r.itemName
                          )}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="tnum rounded-lg border border-danger/35 bg-danger-soft px-2 py-1 text-xs font-extrabold text-danger">
                          {qty(r.currentStock)} {r.unit}
                        </div>
                        <div className="tnum mt-0.5 text-[0.68rem] text-ink-3">
                          Sold {qty(r.soldQty)}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                        <Receipt size={12} className="shrink-0 text-ink-3" aria-hidden />
                        <span className="tnum font-mono font-semibold text-ink">{r.invoiceNo}</span>
                        <span className="truncate text-ink-3">· {r.party || "Walk-in"}</span>
                      </span>
                      <div className="flex shrink-0 items-center gap-2">
                        {canItems && (
                          <Link
                            href={`/items/${r.itemCode}`}
                            className="inline-flex items-center gap-0.5 font-semibold text-danger hover:underline"
                          >
                            <Package size={12} aria-hidden />
                            Stock
                          </Link>
                        )}
                        {canSales && (
                          <Link
                            href={`/sales/${r.vchCode}`}
                            className="inline-flex items-center gap-0.5 font-semibold text-brand-strong hover:underline"
                          >
                            Bill
                            <ArrowUpRight size={12} aria-hidden />
                          </Link>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>

              {filtered.length > 6 && (
                <div className="no-print border-t border-rule/80 px-4 py-2.5 text-center">
                  <button
                    type="button"
                    onClick={() => setExpanded((e) => !e)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-surface px-3.5 py-1 text-xs font-semibold text-ink-2 transition-colors hover:border-danger/40 hover:text-danger"
                  >
                    {expanded ? (
                      <>
                        Show fewer <ChevronUp size={13} aria-hidden />
                      </>
                    ) : (
                      <>
                        Show all {filtered.length} hazard incidents <ChevronDown size={13} aria-hidden />
                      </>
                    )}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
