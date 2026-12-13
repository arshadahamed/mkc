import Link from "next/link";
import { ArrowUpRight, CalendarRange, PackagePlus, Sprout, UserMinus } from "lucide-react";
import type { AgroSeason, SeasonalPlannerBundle } from "@/lib/queries/seasonal";
import { compact, date, int, money, qty } from "@/lib/format";
import { Empty, Notice, Panel, Tag } from "@/components/ui";

const SEASON_META: Record<AgroSeason, { title: string; months: string; tone: "green" | "amber" | "grey" }> = {
  yala: { title: "Yala Season", months: "Apr – Aug", tone: "amber" },
  maha: { title: "Maha Season", months: "Oct – Feb", tone: "green" },
  inter: { title: "Inter-Season Prep", months: "Mar & Sep", tone: "grey" },
};

function deltaText(cur: number, prev: number) {
  if (!prev) return null;
  const pct = ((cur - prev) / Math.abs(prev)) * 100;
  const up = pct >= 0;
  return (
    <span className={`tnum rounded-full px-2 py-0.5 text-[0.68rem] font-bold ${up ? "bg-brand-soft text-brand-strong" : "bg-danger-soft text-danger"}`}>
      {up ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}% YoY
    </span>
  );
}

export function AnalysisSeasonalSection({ data }: { data: SeasonalPlannerBundle }) {
  const maxMonthSales = Math.max(...data.monthly.map((m) => m.sales), 1);
  const seasonOrder: AgroSeason[] = ["yala", "maha", "inter"];

  return (
    <div className="space-y-4">
      {data.mode === "single-fy" && (
        <Notice>
          <strong>Single-FY Seasonal View ({data.currentFyLabel}):</strong> Showing Yala vs. Maha performance and 45-day seasonal run-rate stock risks from your active database. Link a previous financial year in{" "}
          <Link href="/years" className="font-semibold text-brand-strong underline">
            Financial years
          </Link>{" "}
          to unlock side-by-side multi-year YoY comparisons.
        </Notice>
      )}

      {/* Yala / Maha / Inter-Season Scorecards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {seasonOrder.map((key) => {
          const meta = SEASON_META[key];
          const cur = data.currentSeasons[key];
          const prev = data.priorSeasons?.[key] ?? null;
          const isActive = data.currentSeason === key;

          return (
            <div
              key={key}
              className={`rounded-2xl border bg-surface p-4 shadow-2xs ${
                isActive ? "border-brand/50 ring-1 ring-brand/15" : "border-rule"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <Sprout size={15} className={key === "maha" ? "text-brand" : key === "yala" ? "text-coconut" : "text-ink-3"} />
                    <h3 className="font-display text-sm font-bold text-ink">{meta.title}</h3>
                    {isActive && <Tag tone="green">Current</Tag>}
                  </div>
                  <div className="mt-0.5 text-xs text-ink-3">{meta.months}</div>
                </div>
                {prev && deltaText(cur.sales, prev.sales)}
              </div>

              <div data-sensitive className="tnum mt-3 font-display text-2xl font-bold text-ink">
                {compact(cur.sales)}
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2 border-t border-rule/80 pt-2.5 text-xs">
                <div>
                  <div className="text-[0.66rem] text-ink-3">Margin</div>
                  <div data-sensitive className="tnum font-semibold text-ink">
                    {cur.grossMarginPct !== null ? `${cur.grossMarginPct.toFixed(1)}%` : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-[0.66rem] text-ink-3">Bills</div>
                  <div className="tnum font-semibold text-ink">{int(cur.bills)}</div>
                </div>
                <div>
                  <div className="text-[0.66rem] text-ink-3">Dealers</div>
                  <div className="tnum font-semibold text-ink">{int(cur.activeCustomers)}</div>
                </div>
              </div>

              {prev && (
                <div data-sensitive className="mt-2 rounded-lg bg-canvas/70 px-2.5 py-1.5 text-[0.7rem] text-ink-3">
                  {data.priorFyLabel}: <strong className="text-ink-2">{compact(prev.sales)}</strong> · {int(prev.bills)} bills ·{" "}
                  {prev.grossMarginPct !== null ? `${prev.grossMarginPct.toFixed(1)}% margin` : "—"}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Monthly Seasonal Rhythm Bar Strip */}
      {data.monthly.length > 0 && (
        <Panel title={`Monthly Agro-Sales Rhythm (${data.currentFyLabel})`} aside={`Data through ${date(data.asOfDate)}`}>
          <div className="overflow-x-auto p-4">
            <div className="flex min-w-[34rem] items-end gap-2" style={{ height: 150 }}>
              {data.monthly.map((m) => {
                const h = Math.max(8, Math.round((m.sales / maxMonthSales) * 116));
                const barCls = m.season === "maha" ? "bg-brand" : m.season === "yala" ? "bg-coconut" : "bg-ink-3/45";
                return (
                  <div key={`${m.year}-${m.month}`} className="flex min-w-10 flex-1 flex-col items-center gap-1">
                    <span data-sensitive className="tnum text-[0.64rem] font-medium text-ink-3">
                      {compact(m.sales)}
                    </span>
                    <div className={`w-full max-w-9 rounded-t-md transition-all ${barCls}`} style={{ height: h }} title={`${m.label}: ${money(m.sales)} (${int(m.bills)} bills)`} />
                    <span className="text-[0.66rem] font-medium text-ink-2">{m.label}</span>
                  </div>
                );
              })}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-4 text-[0.7rem] text-ink-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-xs bg-coconut" /> Yala (Apr–Aug)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-xs bg-brand" /> Maha (Oct–Feb)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-xs bg-ink-3/45" /> Inter-Season (Mar &amp; Sep)
              </span>
            </div>
          </div>
        </Panel>
      )}

      {/* Two-Column Action Radars */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Upcoming 45-Day Seasonal Stock-Up Radar */}
        <Panel
          title="Upcoming 45-Day Seasonal Stock-Up Radar"
          aside={
            <Link href="/suppliers/reorder" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-strong hover:underline">
              <PackagePlus size={13} />
              Open Auto-Reorder PO
            </Link>
          }
          className="xl:col-span-7"
        >
          {data.stockUpRadar.length === 0 ? (
            <Empty>Current stock covers the upcoming 45-day seasonal run-rate across all top SKUs.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="ledger w-full">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th className="num">45d Demand</th>
                    <th className="num">Live Stock</th>
                    <th className="num">Shortfall</th>
                    <th className="num">Cover</th>
                  </tr>
                </thead>
                <tbody>
                  {data.stockUpRadar.map((it) => (
                    <tr key={it.code}>
                      <td>
                        <Link href={`/items/${it.code}`} className="font-medium hover:text-brand-strong hover:underline">
                          {it.name}
                        </Link>
                        {it.nameSl && it.nameSl !== it.name && <div className="text-xs text-ink-2">{it.nameSl}</div>}
                        <div className="text-[0.68rem] text-ink-3">
                          {it.supplierName} · {it.basisLabel}
                        </div>
                      </td>
                      <td className="num tnum whitespace-nowrap">
                        {qty(it.referenceQty)} {it.unit}
                      </td>
                      <td className={`num tnum whitespace-nowrap font-semibold ${it.currentStock <= 0 ? "text-danger" : ""}`}>
                        {qty(it.currentStock)} {it.unit}
                      </td>
                      <td className="num tnum whitespace-nowrap font-bold text-coconut-ink">
                        +{qty(it.shortfallQty)} {it.unit}
                      </td>
                      <td className="num whitespace-nowrap">
                        <Tag tone={it.coverRatioPct < 25 ? "red" : "amber"}>{it.coverRatioPct}%</Tag>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {/* Lost-Season Dealer Rescue */}
        <Panel
          title={data.mode === "cross-fy" ? `Lost-Season Dealer Rescue (vs ${data.priorFyLabel})` : "Quiet Season Dealer Rescue"}
          aside={
            <span className="inline-flex items-center gap-1 text-xs text-ink-3">
              <UserMinus size={13} />
              {int(data.lostDealers.length)} dealers
            </span>
          }
          className="xl:col-span-5"
        >
          {data.lostDealers.length === 0 ? (
            <Empty>No major seasonal dealer drop-offs detected.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="ledger w-full">
                <thead>
                  <tr>
                    <th>Dealer</th>
                    <th className="num">Prior Season</th>
                    <th className="num">Current</th>
                    <th className="num">Drop</th>
                  </tr>
                </thead>
                <tbody>
                  {data.lostDealers.map((d) => (
                    <tr key={d.code}>
                      <td>
                        <Link href={`/customers/${d.code}`} className="inline-flex items-center gap-1 font-medium hover:text-brand-strong hover:underline">
                          <span>{d.name}</span>
                          <ArrowUpRight size={11} className="shrink-0 text-ink-3" />
                        </Link>
                        <div className="text-[0.68rem] text-ink-3">
                          {[d.town, d.lastBillDate && `Last bill ${date(d.lastBillDate)}`].filter(Boolean).join(" · ")}
                        </div>
                      </td>
                      <td data-sensitive className="num tnum text-xs">
                        {compact(d.priorSeasonSales)}
                      </td>
                      <td data-sensitive className="num tnum text-xs">
                        {d.currentSeasonSales > 0 ? compact(d.currentSeasonSales) : "—"}
                      </td>
                      <td className="num">
                        <Tag tone="red">−{d.dropPct}%</Tag>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>

      <div className="flex items-center justify-end gap-2 text-xs text-ink-3">
        <CalendarRange size={13} />
        <span>
          Window analyzed: {data.upcomingWindowLabel} ·{" "}
          <Link href="/years" className="font-medium text-brand-strong hover:underline">
            Manage linked financial years →
          </Link>
        </span>
      </div>
    </div>
  );
}
