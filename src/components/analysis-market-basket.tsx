"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Boxes,
  Compass,
  Filter,
  Layers,
  Loader2,
  Package,
  RefreshCw,
  Search,
  ShoppingBasket,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import type { AprioriResult, AssociationRule } from "@/lib/apriori";
import type { BasketChannel } from "@/lib/queries/market-basket";
import { compact, int } from "@/lib/format";

type BasketTab = "rules" | "bundles" | "recommender";
type RuleSort = "relevance" | "lift" | "confidence" | "support" | "conviction";

export interface MarketBasketStudioProps {
  initial: AprioriResult & { channel: BasketChannel; from: string; to: string };
  canItems: boolean;
}

const SUPPORT_OPTIONS = [
  [0.002, "0.2% (broad discovery)"],
  [0.004, "0.4% (balanced)"],
  [0.005, "0.5%"],
  [0.01, "1.0% (popular combos)"],
  [0.02, "2.0% (core staples)"],
  [0.05, "5.0% (top sellers only)"],
] as const;

const CONFIDENCE_OPTIONS = [
  [0.1, "≥ 10%"],
  [0.15, "≥ 15%"],
  [0.2, "≥ 20% (recommended)"],
  [0.3, "≥ 30%"],
  [0.5, "≥ 50% (strong)"],
  [0.7, "≥ 70% (very strict)"],
] as const;

const LIFT_OPTIONS = [
  [1.0, "≥ 1.0× (any positive)"],
  [1.2, "≥ 1.2× (recommended)"],
  [1.5, "≥ 1.5× (moderate+)"],
  [2.0, "≥ 2.0× (strong affinity)"],
  [3.0, "≥ 3.0× (power bundles)"],
] as const;

const BUCKET_COLORS = ["#64748b", "#1f6b47", "#0a706b", "#e07b12"];

function pct(v: number, digits = 1): string {
  return `${(v * 100).toFixed(digits)}%`;
}

function liftTone(lift: number): string {
  if (lift >= 2.5) return "border-brand/35 bg-brand-soft text-brand-strong";
  if (lift >= 1.5) return "border-credit/35 bg-credit-soft text-credit";
  return "border-coconut/35 bg-coconut-soft text-coconut-ink";
}

function actionTip(r: AssociationRule): string {
  if (r.lift >= 3 && r.confidence >= 0.45) {
    return "High-affinity bundle — stock side-by-side & train counter staff to suggest automatically.";
  }
  if (r.antecedent.length >= 2) {
    return "3-item combo pattern — ideal for a seasonal farmer/dealer starter pack.";
  }
  if (r.confidence >= 0.4) {
    return "Strong repeat pairing — attach as a quick counter upsell when invoicing the trigger item.";
  }
  return "Positive co-purchase signal — feature together on displays or wholesale quotation sheets.";
}

export function AnalysisMarketBasket({ initial, canItems }: MarketBasketStudioProps) {
  const [data, setData] = useState(initial);
  const [channel, setChannel] = useState<BasketChannel>(initial.channel);
  const [minSupport, setMinSupport] = useState<number>(initial.params.minSupport);
  const [minConfidence, setMinConfidence] = useState<number>(initial.params.minConfidence);
  const [minLift, setMinLift] = useState<number>(initial.params.minLift);
  const [maxSize, setMaxSize] = useState<2 | 3>(initial.params.maxItemsetSize);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState<BasketTab>("rules");
  const [ruleSort, setRuleSort] = useState<RuleSort>("relevance");
  const [ruleSearch, setRuleSearch] = useState("");
  const [selectedItemCode, setSelectedItemCode] = useState<number>(initial.recommendableItems[0]?.code ?? 0);
  const [showAllRules, setShowAllRules] = useState(false);

  const runLiveApriori = async (next?: {
    channel?: BasketChannel;
    minSupport?: number;
    minConfidence?: number;
    minLift?: number;
    maxSize?: 2 | 3;
  }) => {
    const ch = next?.channel ?? channel;
    const sup = next?.minSupport ?? minSupport;
    const conf = next?.minConfidence ?? minConfidence;
    const lift = next?.minLift ?? minLift;
    const sz = next?.maxSize ?? maxSize;

    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        from: data.from,
        to: data.to,
        channel: ch,
        minSupport: String(sup),
        minConfidence: String(conf),
        minLift: String(lift),
        maxSize: String(sz),
      });
      const res = await fetch(`/api/analysis/market-basket?${qs.toString()}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (!res.ok) {
        setError("Could not re-run Apriori right now. Try again in a moment.");
        return;
      }
      const fresh = (await res.json()) as AprioriResult & { channel: BasketChannel; from: string; to: string };
      setData(fresh);
      if (fresh.recommendableItems.length > 0 && !fresh.recommendableItems.some((i) => i.code === selectedItemCode)) {
        setSelectedItemCode(fresh.recommendableItems[0].code);
      }
    } catch {
      setError("Network error while running Apriori market basket mining.");
    } finally {
      setLoading(false);
    }
  };

  const filteredRules = useMemo(() => {
    const q = ruleSearch.trim().toLowerCase();
    const list = q
      ? data.rules.filter(
          (r) =>
            r.antecedent.some((i) => i.name.toLowerCase().includes(q)) ||
            r.consequent.some((i) => i.name.toLowerCase().includes(q)),
        )
      : [...data.rules];

    if (ruleSort === "lift") list.sort((a, b) => b.lift - a.lift || b.confidence - a.confidence);
    else if (ruleSort === "confidence") list.sort((a, b) => b.confidence - a.confidence || b.lift - a.lift);
    else if (ruleSort === "support") list.sort((a, b) => b.count - a.count || b.lift - a.lift);
    else if (ruleSort === "conviction") list.sort((a, b) => b.conviction - a.conviction || b.lift - a.lift);

    return list;
  }, [data.rules, ruleSearch, ruleSort]);

  const visibleRules = showAllRules ? filteredRules : filteredRules.slice(0, 12);

  const recommendedRules = useMemo(() => {
    if (!selectedItemCode) return [];
    return data.rules
      .filter((r) => r.antecedent.some((a) => a.code === selectedItemCode))
      .sort((a, b) => b.confidence - a.confidence || b.lift - a.lift);
  }, [data.rules, selectedItemCode]);

  const topRule = data.rules[0] ?? null;
  const maxLift = useMemo(
    () => (data.rules.length ? Math.max(...data.rules.map((r) => r.lift)) : 0),
    [data.rules],
  );

  const renderItemChip = (item: { code: number; name: string }, tone: "ant" | "con") => {
    const cls =
      tone === "ant"
        ? "border-rule bg-surface text-ink hover:border-brand/50 hover:text-brand-strong"
        : "border-brand/35 bg-brand-soft/65 text-brand-strong hover:bg-brand hover:text-white";
    return canItems ? (
      <Link
        key={item.code}
        href={`/items/${item.code}`}
        className={`inline-flex max-w-full items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-semibold transition-colors ${cls}`}
      >
        <span className="truncate">{item.name}</span>
      </Link>
    ) : (
      <span
        key={item.code}
        className={`inline-flex max-w-full items-center gap-1 rounded-lg border px-2 py-0.5 text-xs font-semibold ${cls}`}
      >
        <span className="truncate">{item.name}</span>
      </span>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="anl-kpi min-w-0">
          <div className="text-xs font-medium text-ink-3">Multi-item baskets</div>
          <div className="tnum mt-2 font-display text-[1.45rem] font-bold leading-tight text-ink">
            {data.multiItemPct.toFixed(1)}%
          </div>
          <div className="tnum mt-1 truncate text-xs text-ink-3">
            {int(data.multiItemTransactions)} of {int(data.totalTransactions)} bills &middot; avg {data.avgItemsPerBill.toFixed(2)} items/bill
          </div>
        </div>

        <div className="anl-kpi min-w-0">
          <div className="text-xs font-medium text-ink-3">Apriori frequent sets</div>
          <div className="tnum mt-2 font-display text-[1.45rem] font-bold leading-tight text-ink">
            {int(data.stats.l2Count)} <span className="text-sm font-semibold text-ink-3">pairs</span>
            {data.stats.l3Count > 0 && (
              <span className="ml-1.5 text-sm font-semibold text-brand-strong">+{int(data.stats.l3Count)} 3-item</span>
            )}
          </div>
          <div className="tnum mt-1 truncate text-xs text-ink-3">
            L1: {int(data.stats.l1Count)} frequent SKUs (&ge; {int(data.params.minCount)} bills)
          </div>
        </div>

        <div className="anl-kpi min-w-0" data-tone={maxLift >= 2 ? "emerald" : undefined}>
          <div className="text-xs font-medium text-ink-3">Strongest lift</div>
          <div className="tnum mt-2 font-display text-[1.45rem] font-bold leading-tight text-brand-strong">
            {maxLift > 0 ? `${maxLift.toFixed(2)}×` : "–"}
          </div>
          <div className="tnum mt-1 truncate text-xs text-ink-3">
            {int(data.stats.rulesGenerated)} association rule{data.stats.rulesGenerated === 1 ? "" : "s"} mined
          </div>
        </div>

        <div className="anl-kpi min-w-0">
          <div className="text-xs font-medium text-ink-3">Apriori engine speed</div>
          <div className="tnum mt-2 font-display text-[1.45rem] font-bold leading-tight text-ink">
            {data.stats.executionMs.toFixed(1)} ms
          </div>
          <div className="tnum mt-1 truncate text-xs text-ink-3">
            Max basket: {int(data.maxBasketSize)} items &middot; {data.channel === "all" ? "All channels" : data.channel}
          </div>
        </div>
      </div>

      {/* Basket Size Distribution Bar */}
      <div className="anl-card -mx-4 p-4 sm:mx-0">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-display font-bold text-ink">Invoice Basket Size Mix</span>
          <span className="tnum text-ink-3">
            {int(data.totalTransactions)} total sales bills analyzed
          </span>
        </div>
        <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-sunken" role="img" aria-label="Invoice basket size mix">
          {data.basketSizes.map((b, i) => (
            <div
              key={b.label}
              style={{ width: `${Math.max(b.bills > 0 ? 1.5 : 0, b.sharePct)}%`, background: BUCKET_COLORS[i] }}
              title={`${b.label}: ${int(b.bills)} bills (${b.sharePct.toFixed(1)}%)`}
            />
          ))}
        </div>
        <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
          {data.basketSizes.map((b, i) => (
            <div key={b.label} className="flex items-center gap-2">
              <span className="size-2.5 shrink-0 rounded-xs" style={{ background: BUCKET_COLORS[i] }} aria-hidden />
              <span className="font-medium text-ink-2">{b.label}:</span>
              <span className="tnum font-semibold text-ink">{b.sharePct.toFixed(1)}%</span>
              <span className="tnum hidden text-ink-3 sm:inline">({int(b.bills)})</span>
            </div>
          ))}
        </div>
      </div>

      {/* Interactive Apriori Tuning Bar */}
      <div className="no-print anl-card -mx-4 p-4 sm:mx-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="grid size-7 place-items-center rounded-lg bg-brand-soft text-brand-strong">
              <Filter size={14} aria-hidden />
            </span>
            <div>
              <h3 className="font-display text-sm font-bold text-ink">Apriori Algorithm Parameters</h3>
              <p className="text-[0.72rem] text-ink-3">
                Tune Support, Confidence, Lift &amp; Channel to uncover broad counter trends or ultra-high-precision combos live.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void runLiveApriori()}
            disabled={loading}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-xs font-semibold text-white shadow-2xs transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            {loading ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <RefreshCw size={13} aria-hidden />}
            Run Apriori
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
            Channel
            <select
              value={channel}
              onChange={(e) => {
                const v = e.target.value as BasketChannel;
                setChannel(v);
                void runLiveApriori({ channel: v });
              }}
              className="field-input w-full"
            >
              <option value="all">All sales (Dealers + Counter)</option>
              <option value="dealer">Wholesale dealers only</option>
              <option value="counter">Retail counter only</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
            Min Support (%)
            <select
              value={minSupport}
              onChange={(e) => {
                const v = Number(e.target.value);
                setMinSupport(v);
                void runLiveApriori({ minSupport: v });
              }}
              className="field-input w-full"
            >
              {SUPPORT_OPTIONS.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
            Min Confidence (%)
            <select
              value={minConfidence}
              onChange={(e) => {
                const v = Number(e.target.value);
                setMinConfidence(v);
                void runLiveApriori({ minConfidence: v });
              }}
              className="field-input w-full"
            >
              {CONFIDENCE_OPTIONS.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
            Min Lift
            <select
              value={minLift}
              onChange={(e) => {
                const v = Number(e.target.value);
                setMinLift(v);
                void runLiveApriori({ minLift: v });
              }}
              className="field-input w-full"
            >
              {LIFT_OPTIONS.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
            Combo Depth
            <select
              value={maxSize}
              onChange={(e) => {
                const v = (Number(e.target.value) === 2 ? 2 : 3) as 2 | 3;
                setMaxSize(v);
                void runLiveApriori({ maxSize: v });
              }}
              className="field-input w-full"
            >
              <option value={3}>Pairs + 3-Item Combos (L2 + L3)</option>
              <option value={2}>2-Item Pairs only (L2)</option>
            </select>
          </label>
        </div>

        {error && (
          <div role="alert" className="mt-3 rounded-lg border border-danger/35 bg-danger-soft px-3 py-2 text-xs font-medium text-danger">
            {error}
          </div>
        )}
      </div>

      {/* Main Market Basket Studio Card */}
      <div className="anl-card -mx-4 overflow-hidden sm:mx-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-canvas/60 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Market basket views">
            {(
              [
                ["rules", "Association Rules", Sparkles, data.rules.length],
                ["bundles", "Frequent Bundles (L2 & L3)", Boxes, data.frequentPairs.length + data.frequentTriplets.length],
                ["recommender", "What Goes With…?", ShoppingBasket, data.recommendableItems.length],
              ] as const
            ).map(([key, label, Icon, count]) => {
              const active = tab === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(key)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? "border-slate bg-slate text-white shadow-2xs"
                      : "border-rule bg-surface text-ink-2 hover:border-brand/40 hover:text-ink"
                  }`}
                >
                  <Icon size={13} aria-hidden />
                  <span>{label}</span>
                  <span
                    className={`tnum rounded-full px-1.5 py-0.25 text-[0.65rem] font-bold ${
                      active ? "bg-white/20 text-white" : "bg-sunken text-ink-3"
                    }`}
                  >
                    {int(count)}
                  </span>
                </button>
              );
            })}
          </div>

          {tab === "rules" && data.rules.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
                <input
                  type="search"
                  value={ruleSearch}
                  onChange={(e) => setRuleSearch(e.target.value)}
                  placeholder="Filter by product..."
                  className="h-8 w-44 rounded-lg border border-rule bg-surface pl-7 pr-2.5 text-xs focus:border-brand focus:outline-none"
                />
              </div>
              <select
                aria-label="Sort association rules"
                value={ruleSort}
                onChange={(e) => setRuleSort(e.target.value as RuleSort)}
                className="h-8 rounded-lg border border-rule bg-surface px-2 text-xs font-medium text-ink-2 focus:border-brand focus:outline-none"
              >
                <option value="relevance">Sort: Best cross-sell</option>
                <option value="lift">Sort: Highest lift</option>
                <option value="confidence">Sort: Highest confidence</option>
                <option value="support">Sort: Most bills together</option>
                <option value="conviction">Sort: Highest conviction</option>
              </select>
            </div>
          )}
        </div>

        {/* TAB 1: ASSOCIATION RULES */}
        {tab === "rules" && (
          <div>
            {visibleRules.length > 0 ? (
              <>
                <div className="hidden overflow-x-auto md:block">
                  <table className="ledger text-xs">
                    <thead>
                      <tr>
                        <th className="text-left">If Customer Buys (Antecedent) &rarr; Also Buys (Consequent)</th>
                        <th className="num">Bills Together</th>
                        <th className="num">Support</th>
                        <th className="num">Confidence</th>
                        <th className="num">Lift</th>
                        <th className="num">Conviction</th>
                        <th className="num">Avg Basket</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRules.map((r) => (
                        <tr key={r.id}>
                          <td className="max-w-[26rem]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {r.antecedent.map((a, idx) => (
                                <span key={a.code} className="inline-flex items-center gap-1">
                                  {idx > 0 && <span className="text-[0.68rem] font-bold text-ink-3">+</span>}
                                  {renderItemChip(a, "ant")}
                                </span>
                              ))}
                              <ArrowRight size={13} className="shrink-0 text-brand-strong" aria-hidden />
                              {r.consequent.map((c) => renderItemChip(c, "con"))}
                            </div>
                            <div className="mt-1 text-[0.7rem] text-ink-3">{actionTip(r)}</div>
                          </td>
                          <td className="num font-semibold text-ink">{int(r.count)}</td>
                          <td className="num text-ink-2">{pct(r.support, 2)}</td>
                          <td className="num">
                            <div className="inline-flex flex-col items-end gap-0.5">
                              <span className="font-bold text-ink">{pct(r.confidence, 1)}</span>
                              <span className="block h-1.5 w-16 overflow-hidden rounded-full bg-sunken">
                                <span
                                  className="block h-full rounded-full bg-brand"
                                  style={{ width: `${Math.min(100, r.confidence * 100)}%` }}
                                />
                              </span>
                            </div>
                          </td>
                          <td className="num">
                            <span
                              className={`tnum inline-flex items-center rounded-full border px-2 py-0.5 text-[0.72rem] font-extrabold ${liftTone(r.lift)}`}
                            >
                              {r.lift.toFixed(2)}×
                            </span>
                          </td>
                          <td className="num text-ink-2">{r.conviction >= 99 ? "∞" : r.conviction.toFixed(2)}</td>
                          <td data-sensitive className="num font-medium text-ink-2">
                            {r.avgBasketAmount > 0 ? compact(r.avgBasketAmount) : "–"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Association Rule Cards */}
                <ul className="divide-y divide-rule/80 md:hidden">
                  {visibleRules.map((r) => (
                    <li key={r.id} className="flex flex-col gap-2 p-4 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {r.antecedent.map((a, idx) => (
                          <span key={a.code} className="inline-flex items-center gap-1">
                            {idx > 0 && <span className="font-bold text-ink-3">+</span>}
                            {renderItemChip(a, "ant")}
                          </span>
                        ))}
                        <ArrowRight size={13} className="text-brand-strong" aria-hidden />
                        {r.consequent.map((c) => renderItemChip(c, "con"))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[0.72rem]">
                        <span className={`tnum rounded-full border px-2 py-0.5 font-extrabold ${liftTone(r.lift)}`}>
                          {r.lift.toFixed(2)}× lift
                        </span>
                        <span className="tnum font-semibold text-ink">{pct(r.confidence)} conf</span>
                        <span className="tnum text-ink-3">{int(r.count)} bills ({pct(r.support, 2)})</span>
                      </div>
                      <p className="text-[0.72rem] text-ink-3">{actionTip(r)}</p>
                    </li>
                  ))}
                </ul>

                {filteredRules.length > 12 && (
                  <div className="no-print border-t border-rule px-4 py-2.5 text-center">
                    <button
                      type="button"
                      onClick={() => setShowAllRules((v) => !v)}
                      className="rounded-full border border-rule bg-surface px-3.5 py-1 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
                    >
                      {showAllRules ? "Show top 12 rules" : `Show all ${filteredRules.length} rules`}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="px-5 py-10 text-center text-xs text-ink-3">
                No association rules met Support &ge; {pct(data.params.minSupport, 2)}, Confidence &ge; {pct(data.params.minConfidence, 0)}, Lift &ge; {data.params.minLift.toFixed(1)}×. Try lowering <b>Min Support</b> or <b>Min Confidence</b> above.
              </div>
            )}
          </div>
        )}

        {/* TAB 2: FREQUENT ITEMSETS (L2 PAIRS & L3 TRIPLETS) */}
        {tab === "bundles" && (
          <div className="grid gap-5 p-4 lg:grid-cols-2">
            <div>
              <h4 className="mb-2.5 flex items-center gap-1.5 font-display text-xs font-bold uppercase tracking-wider text-ink-3">
                <Layers size={13} className="text-brand-strong" aria-hidden />
                Top 2-Item Frequent Pairs (L2 · {data.frequentPairs.length})
              </h4>
              {data.frequentPairs.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {data.frequentPairs.slice(0, 12).map((p, idx) => (
                    <li
                      key={p.items.map((x) => x.code).join("-")}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rule bg-canvas/55 px-3 py-2.5 text-xs"
                    >
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                        <span className="tnum grid size-5 shrink-0 place-items-center rounded-full bg-slate text-[0.65rem] font-bold text-white">
                          {idx + 1}
                        </span>
                        {renderItemChip(p.items[0], "ant")}
                        <span className="font-bold text-ink-3">+</span>
                        {renderItemChip(p.items[1], "con")}
                      </div>
                      <div className="tnum shrink-0 text-right">
                        <div className="font-bold text-ink">{int(p.count)} bills</div>
                        <div className="text-[0.68rem] text-ink-3">
                          {pct(p.support, 2)} sup
                          {p.avgBasketAmount > 0 ? ` · avg ${compact(p.avgBasketAmount)}` : ""}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-xl border border-dashed border-rule p-6 text-center text-xs text-ink-3">
                  No 2-item pairs reached the current minimum support ({int(data.params.minCount)} bills).
                </p>
              )}
            </div>

            <div>
              <h4 className="mb-2.5 flex items-center gap-1.5 font-display text-xs font-bold uppercase tracking-wider text-ink-3">
                <Package size={13} className="text-coconut" aria-hidden />
                Top 3-Item Power Combos (L3 · {data.frequentTriplets.length})
              </h4>
              {data.frequentTriplets.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {data.frequentTriplets.map((t, idx) => (
                    <li
                      key={t.items.map((x) => x.code).join("-")}
                      className="flex flex-col gap-2 rounded-xl border border-brand/25 bg-brand-soft/25 p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="tnum grid size-5 shrink-0 place-items-center rounded-full bg-brand text-[0.65rem] font-bold text-white">
                          {idx + 1}
                        </span>
                        {t.items.map((it, ii) => (
                          <span key={it.code} className="inline-flex items-center gap-1">
                            {ii > 0 && <span className="font-bold text-ink-3">+</span>}
                            {renderItemChip(it, ii === 2 ? "con" : "ant")}
                          </span>
                        ))}
                      </div>
                      <div className="tnum flex flex-wrap items-center justify-between gap-2 text-[0.7rem] text-ink-2">
                        <span>
                          Bought together on <strong className="font-bold text-ink">{int(t.count)}</strong> bills ({pct(t.support, 2)} support)
                        </span>
                        {t.avgBasketAmount > 0 && (
                          <span data-sensitive className="font-semibold text-brand-strong">
                            Avg bill {compact(t.avgBasketAmount)}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-xl border border-dashed border-rule p-6 text-center text-xs text-ink-3">
                  No 3-item combos met the current support threshold ({int(data.params.minCount)} bills). Lower <b>Min Support</b> to 0.2% to explore 3-item farmer &amp; dealer packs.
                </p>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: INTERACTIVE PRODUCT CROSS-SELL RECOMMENDER */}
        {tab === "recommender" && (
          <div className="p-4">
            {data.recommendableItems.length > 0 ? (
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                  <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-medium text-ink-3">
                    When a customer puts this product in their basket:
                    <select
                      value={selectedItemCode}
                      onChange={(e) => setSelectedItemCode(Number(e.target.value))}
                      className="field-input w-full max-w-lg font-medium text-ink"
                    >
                      {data.recommendableItems.map((it) => (
                        <option key={it.code} value={it.code}>
                          {it.name} ({it.ruleCount} companion{it.ruleCount === 1 ? "" : "s"} · up to {it.topLift.toFixed(1)}× lift)
                        </option>
                      ))}
                    </select>
                  </label>
                  <span className="text-xs text-ink-3">
                    {recommendedRules.length} Apriori recommendation{recommendedRules.length === 1 ? "" : "s"}
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {recommendedRules.slice(0, 9).map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-col justify-between gap-2.5 rounded-xl border border-brand/25 bg-canvas/65 p-3.5 text-xs"
                    >
                      <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-[0.68rem] font-bold uppercase tracking-wider text-brand-strong">
                            <TrendingUp size={12} aria-hidden />
                            Recommend adding
                          </span>
                          <span className={`tnum rounded-full border px-2 py-0.25 text-[0.68rem] font-extrabold ${liftTone(r.lift)}`}>
                            {r.lift.toFixed(2)}× lift
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {r.consequent.map((c) => renderItemChip(c, "con"))}
                        </div>
                        {r.antecedent.length > 1 && (
                          <div className="mt-1.5 text-[0.68rem] text-ink-3">
                            Combined with{" "}
                            {r.antecedent
                              .filter((a) => a.code !== selectedItemCode)
                              .map((a) => a.name)
                              .join(" + ")}
                          </div>
                        )}
                      </div>

                      <div className="tnum flex items-center justify-between border-t border-rule/80 pt-2 text-[0.72rem] text-ink-2">
                        <span>
                          <strong className="font-bold text-ink">{pct(r.confidence, 1)}</strong> buy together
                        </span>
                        <span className="text-ink-3">{int(r.count)} bills</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="py-8 text-center text-xs text-ink-3">
                Adjust Min Support or Min Confidence above to populate counter product recommendations.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Specialist Takeaway */}
      {topRule && (
        <div className="flex items-start gap-3 rounded-xl border border-brand/25 bg-brand-soft/45 px-4 py-3 text-xs leading-relaxed text-ink-2 dark:bg-brand/15">
          <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg bg-brand text-white" aria-hidden>
            <Compass size={13} />
          </span>
          <div className="min-w-0 flex-1">
            <span className="mr-1.5 font-display text-[0.72rem] font-bold uppercase tracking-wider text-brand-strong">
              Apriori Cross-Sell Insight:
            </span>
            <span>
              Your strongest validated basket rule is{" "}
              <strong className="text-ink">{topRule.antecedent.map((x) => x.name).join(" + ")}</strong> &rarr;{" "}
              <strong className="text-brand-strong">{topRule.consequent.map((x) => x.name).join(" + ")}</strong>{" "}
              ({pct(topRule.confidence, 1)} confidence, <b>{topRule.lift.toFixed(2)}× lift</b> across {int(topRule.count)} bills). With{" "}
              <b>{(100 - data.multiItemPct).toFixed(0)}%</b> of invoices currently containing only 1 item, training counter staff to prompt these high-lift pairings is the fastest zero-discount way to raise average basket value.
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
