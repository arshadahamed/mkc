import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  CheckCircle2,
  Download,
  History,
  Radar,
  ShieldAlert,
  Tags,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { canAccess, requireUser } from "@/lib/auth/session";
import { num, page, str, type SearchParams } from "@/lib/queries/common";
import { listItemSuppliers } from "@/lib/queries/items";
import { getPriceLevels } from "@/lib/price-levels";
import { viewingYear } from "@/lib/fy";
import { hrefWith } from "@/lib/url";
import { date, dateTime, int, money, qty } from "@/lib/format";
import { calcMarginPct, type MasterPriceChangeEvent, type PriceField } from "@/lib/price-monitor-core";
import { ensureBaselineReady, listMasterPriceEvents, listWatchlist } from "@/lib/price-monitor";
import { getCostDriftAlerts, getTransactionPriceMovements, getWatchlistLiveItems, type DriftSeverity } from "@/lib/queries/price-monitor";
import {
  ButtonLink,
  Check,
  DesktopTable,
  Empty,
  Field,
  FilterBar,
  Meta,
  MobileList,
  MobileRow,
  NoCell,
  NoHead,
  Notice,
  Pagination,
  Panel,
  Tag,
} from "@/components/ui";
import { SearchSelect } from "@/components/search-select";
import { PriceTimelineModalTrigger } from "@/components/price-history-chart";
import { AddWatchlistForm, EventNoteEditor, RemoveWatchButton, ScanNowButton, WatchToggleButton } from "@/components/price-monitor-controls";
import { HoldToRevealCost } from "@/components/hold-to-reveal-cost";

export const metadata: Metadata = { title: "Price monitor" };
export const dynamic = "force-dynamic";

type TabKey = "changes" | "drift" | "history" | "watchlist";

function relativeAgo(iso: string | null): string {
  if (!iso) return "never";
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return "just now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function DeltaPill({ delta, pct, invert = false }: { delta: number; pct: number | null; invert?: boolean }) {
  const up = delta > 0;
  // For purchase cost, rising is bad (amber/red) and falling is good (green).
  // For selling prices, rising is emerald/green and falling is amber.
  const tone = invert ? (up ? "red" : "green") : up ? "green" : "amber";
  return (
    <Tag tone={tone}>
      <span data-sensitive className="inline-flex items-center gap-0.5">
        {up ? <ArrowUpRight size={12} aria-hidden /> : <ArrowDownRight size={12} aria-hidden />}
        {up ? "+" : "−"}
        {money(Math.abs(delta))}
        {pct !== null ? ` (${up ? "+" : ""}${pct.toFixed(1)}%)` : ""}
      </span>
    </Tag>
  );
}

function SeverityTag({ severity }: { severity: DriftSeverity }) {
  switch (severity) {
    case "loss":
      return <Tag tone="red">Below cost</Tag>;
    case "thin":
      return <Tag tone="amber">Thin margin</Tag>;
    case "cost_up":
      return <Tag tone="amber">Cost rose</Tag>;
    case "cost_down":
      return <Tag tone="teal">Cost dropped</Tag>;
  }
}

export default async function PriceMonitorPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  if (!canAccess(user, "pricelist") && !canAccess(user, "items")) redirect("/no-access");

  const isAdminRole = user.role === "admin";
  const isAdmin = isAdminRole && user.authLevel === "full";
  const costLockedByQuickPin = isAdminRole && user.authLevel !== "full";
  const canItems = canAccess(user, "items");
  const sp = await searchParams;
  const viewing = await viewingYear();

  const rawTab = str(sp, "tab");
  const tab: TabKey =
    rawTab === "drift" && isAdmin
      ? "drift"
      : rawTab === "history" || rawTab === "watchlist" || rawTab === "changes"
        ? (rawTab as TabKey)
        : "changes";

  const q = str(sp, "q");
  const supplier = num(sp, "supplier");
  const pg = page(sp, 50);

  // Initialize baseline snapshot on first visit to active FY.
  const [store, levels, suppliers] = await Promise.all([
    !viewing ? ensureBaselineReady() : import("@/lib/price-monitor").then((m) => m.readPriceMonitorStore()),
    getPriceLevels(),
    listItemSuppliers(),
  ]);

  const fieldRaw = str(sp, "field");
  const fieldFilter: "all" | PriceField =
    fieldRaw === "list" || fieldRaw === "counter" || fieldRaw === "loose" || (fieldRaw === "purchase" && isAdmin)
      ? fieldRaw
      : "all";
  const dirRaw = str(sp, "dir");
  const dirFilter: "all" | "up" | "down" = dirRaw === "up" || dirRaw === "down" ? dirRaw : "all";
  const daysRaw = num(sp, "days");
  const daysFilter = daysRaw === 7 || daysRaw === 30 || daysRaw === 90 ? daysRaw : null;

  const sevRaw = str(sp, "sev");
  const sevFilter: "all" | DriftSeverity =
    sevRaw === "loss" || sevRaw === "thin" || sevRaw === "cost_up" || sevRaw === "cost_down" ? sevRaw : "all";
  const inStockOnly = str(sp, "stock") === "1";

  const kindRaw = str(sp, "kind");
  const histKind: "all" | "sale" | "purchase" =
    isAdmin && (kindRaw === "sale" || kindRaw === "purchase") ? kindRaw : isAdmin ? "all" : "sale";

  // Fetch summary stats + active tab payload in parallel.
  const [eventsData, driftData, historyData, watchlistEntries] = await Promise.all([
    listMasterPriceEvents({
      includeCost: isAdmin,
      q: tab === "changes" ? q : "",
      supplier: tab === "changes" ? supplier || undefined : undefined,
      field: tab === "changes" ? fieldFilter : "all",
      direction: tab === "changes" ? dirFilter : "all",
      days: tab === "changes" ? daysFilter : null,
      offset: tab === "changes" ? pg.offset : 0,
      pageSize: tab === "changes" ? pg.pageSize : 5,
    }),
    isAdmin
      ? getCostDriftAlerts({
          q: tab === "drift" ? q : "",
          supplier: tab === "drift" ? supplier || undefined : undefined,
          severity: tab === "drift" ? sevFilter : "all",
          inStockOnly: tab === "drift" ? inStockOnly : false,
          offset: tab === "drift" ? pg.offset : 0,
          pageSize: tab === "drift" ? pg.pageSize : 6,
        })
      : Promise.resolve(null),
    getTransactionPriceMovements({
      includeCost: isAdmin,
      kind: tab === "history" ? histKind : isAdmin ? "all" : "sale",
      direction: tab === "history" ? dirFilter : "all",
      q: tab === "history" ? q : "",
      supplier: tab === "history" ? supplier || undefined : undefined,
      offset: tab === "history" ? pg.offset : 0,
      pageSize: tab === "history" ? pg.pageSize : 6,
    }),
    listWatchlist(isAdmin),
  ]);

  const watchedSet = new Set(watchlistEntries.map((w) => w.code));
  const watchlistLiveMap =
    watchlistEntries.length > 0
      ? await getWatchlistLiveItems(
          watchlistEntries.map((w) => w.code),
          isAdmin,
        )
      : new Map();

  // Compute watchlist breaches (admin margin floor / max cost) and latest event per watched code.
  const latestEventByCode = new Map<number, MasterPriceChangeEvent>();
  for (const ev of store.events) {
    if (!latestEventByCode.has(ev.code)) latestEventByCode.set(ev.code, ev);
  }

  const allWatchlistRows = watchlistEntries.map((entry) => {
    const live = watchlistLiveMap.get(entry.code) ?? null;
    const effectiveCost = live ? (live.latestGrnCost ?? live.purchasePrice) : 0;
    const liveMargin = isAdmin && live ? calcMarginPct(live.wholesalePrice, effectiveCost) : null;
    const marginBreach =
      isAdmin && entry.minMarginPct !== null && liveMargin !== null && liveMargin < entry.minMarginPct;
    const costBreach =
      isAdmin && entry.maxCost !== null && effectiveCost > 0.005 && effectiveCost > entry.maxCost;
    const belowCost = isAdmin && liveMargin !== null && liveMargin <= 0;
    const lastEv = latestEventByCode.get(entry.code) ?? null;
    return { entry, live, effectiveCost, liveMargin, marginBreach, costBreach, belowCost, lastEv };
  });

  const watchlistAlertsCount = allWatchlistRows.filter((r) => r.marginBreach || r.costBreach || r.belowCost).length;

  const watchlistRows = allWatchlistRows.filter((r) => {
    if (tab !== "watchlist" || !q.trim()) return true;
    const ql = q.trim().toLowerCase();
    return (
      (r.live?.name ?? "").toLowerCase().includes(ql) ||
      (r.live?.alias ?? "").toLowerCase().includes(ql) ||
      (r.entry.note ?? "").toLowerCase().includes(ql)
    );
  });

  const fieldLabel = (f: PriceField) =>
    f === "list" ? levels.list.short : f === "counter" ? levels.counter.short : f === "purchase" ? levels.purchase.short : levels.loose.short;

  const tabHref = (nextTab: TabKey) => `/price-monitor?tab=${nextTab}`;

  const tabs: { key: TabKey; label: string; count: number; urgent?: boolean }[] = [
    { key: "changes", label: "Master edit log", count: store.events.length },
    ...(isAdmin
      ? [
          {
            key: "drift" as const,
            label: "Cost drift & margin alerts",
            count: driftData?.totalAlerts ?? 0,
            urgent: (driftData?.belowCostCount ?? 0) > 0,
          },
        ]
      : []),
    {
      key: "history",
      label: isAdmin ? "Invoice & GRN price moves" : "Invoice price moves",
      count: historyData.saleChangedCount + (isAdmin ? historyData.purchaseChangedCount : 0),
    },
    {
      key: "watchlist",
      label: "Watchlist",
      count: watchlistEntries.length,
      urgent: watchlistAlertsCount > 0,
    },
  ];

  const exportHref =
    tab === "drift" && isAdmin
      ? hrefWith("/api/export/cost-drift", sp, { page: null, tab: null })
      : hrefWith("/api/export/price-changes", sp, { page: null, tab: null });
  const exportLabel = tab === "drift" && isAdmin ? "Export drift CSV" : "Export changes CSV";

  const activeFiltersCount = [
    supplier > 0,
    tab === "changes" && fieldFilter !== "all",
    (tab === "changes" || tab === "history") && dirFilter !== "all",
    tab === "changes" && daysFilter !== null,
    tab === "drift" && sevFilter !== "all",
    tab === "drift" && inStockOnly,
    tab === "history" && isAdmin && histKind !== "all",
  ].filter(Boolean).length;

  return (
    <>
      {/* Executive Hero Banner — Monsoon Slate */}
      <section className="mb-5 overflow-hidden rounded-2xl border border-slate-2/60 bg-slate px-5 py-5 text-white shadow-sm sm:px-6 sm:py-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white/90">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#6be2a3] opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#6be2a3]" />
              </span>
              <Radar size={13} aria-hidden />
              <span>
                {store.baselineCapturedAt
                  ? `Auto-tracking ${int(store.trackedItemsCount)} BUSY products`
                  : "Initializing price baseline"}
              </span>
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-[1.85rem]">
              Price &amp; cost monitor
            </h1>
            <p className="mt-1 max-w-[68ch] text-sm text-white/75">
              Tracks every Item Master price and cost edit in BUSY automatically — capturing before/after prices, margin shifts, and supplier GRN cost drift without ever writing to your BUSY database.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-white/65">
              <span>
                Baseline:{" "}
                <strong className="font-medium text-white/90">
                  {store.baselineCapturedAt ? dateTime(store.baselineCapturedAt) : "not captured yet"}
                </strong>
              </span>
              <span>
                Last scan:{" "}
                <strong className="font-medium text-white/90">
                  {store.lastScanAt ? `${relativeAgo(store.lastScanAt)} (${store.lastScanDurationMs ?? 0}ms)` : "pending"}
                </strong>
              </span>
              <span>
                Scans run: <strong className="tnum font-medium text-white/90">{int(store.scanCount)}</strong>
              </span>
            </div>
          </div>

          <div className="no-print flex flex-wrap items-start gap-2 sm:items-center lg:flex-col lg:items-end">
            {!viewing && <ScanNowButton variant="hero" />}
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={exportHref}
                prefetch={false}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-3 text-xs font-medium text-white/90 hover:bg-white/15"
              >
                <Download size={14} aria-hidden />
                <span>{exportLabel}</span>
              </Link>
              {canAccess(user, "pricelist") && (
                <Link
                  href="/price-list"
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-3 text-xs font-medium text-white/90 hover:bg-white/15"
                >
                  <Tags size={14} aria-hidden />
                  <span>Price list</span>
                </Link>
              )}
            </div>
          </div>
        </div>
      </section>

      {viewing && (
        <div className="mb-4">
          <Notice>
            Live BUSY Item Master monitoring always tracks the <strong>current financial year</strong> so archived years never overwrite active price snapshots. Historical invoice &amp; GRN tabs below show{" "}
            <strong>{viewing.label}</strong> records.
          </Notice>
        </div>
      )}

      {costLockedByQuickPin && (
        <div className="mb-4">
          <Notice tone="amber">
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>
                <strong>Quick PIN session:</strong> Purchase costs, GRN cost drift, and exact margin figures are hidden until you confirm your password.
              </span>
              <HoldToRevealCost requiresStepUp priceLabel="purchase costs & margin alerts" compact />
            </span>
          </Notice>
        </div>
      )}

      {/* 4 Executive KPI Cards */}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Link
          href={tabHref("changes")}
          className="group rounded-xl border border-rule bg-surface p-4 transition-colors hover:border-brand"
        >
          <div className="flex items-center justify-between text-xs font-medium text-ink-3">
            <span>Master edits logged</span>
            <History size={15} className="text-brand" aria-hidden />
          </div>
          <div data-sensitive className="tnum mt-1.5 font-display text-2xl font-bold text-ink">
            {int(eventsData.last30DaysCount)}
            <span className="ml-1.5 text-xs font-normal text-ink-3">last 30d</span>
          </div>
          <div data-sensitive className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-3">
            <span>{int(store.events.length)} total</span>
            {eventsData.increasesCount > 0 && (
              <span className="inline-flex items-center gap-0.5 text-brand-strong">
                <TrendingUp size={12} /> {int(eventsData.increasesCount)}
              </span>
            )}
            {eventsData.decreasesCount > 0 && (
              <span className="inline-flex items-center gap-0.5 text-coconut-ink">
                <TrendingDown size={12} /> {int(eventsData.decreasesCount)}
              </span>
            )}
          </div>
        </Link>

        {isAdmin && driftData ? (
          <>
            <Link
              href="/price-monitor?tab=drift&sev=cost_up"
              className="group rounded-xl border border-rule bg-surface p-4 transition-colors hover:border-coconut"
            >
              <div className="flex items-center justify-between text-xs font-medium text-ink-3">
                <span>Cost drift vs GRN</span>
                <AlertTriangle size={15} className="text-coconut" aria-hidden />
              </div>
              <div data-sensitive className="tnum mt-1.5 font-display text-2xl font-bold text-ink">
                {int(driftData.totalAlerts)}
              </div>
              <div data-sensitive className="mt-1 text-xs text-ink-3">
                <span className="font-medium text-coconut-ink">{int(driftData.costUpCount)} rose</span> above BUSY cost ·{" "}
                <span>{int(driftData.costDownCount)} dropped</span>
              </div>
            </Link>

            <Link
              href="/price-monitor?tab=drift&sev=loss"
              className={`group rounded-xl border p-4 transition-colors ${
                driftData.belowCostCount > 0
                  ? "border-danger/40 bg-danger-soft/40 hover:border-danger"
                  : "border-rule bg-surface hover:border-brand"
              }`}
            >
              <div className="flex items-center justify-between text-xs font-medium text-ink-3">
                <span>Margin risk alerts</span>
                <ShieldAlert
                  size={15}
                  className={driftData.belowCostCount > 0 ? "text-danger" : "text-brand"}
                  aria-hidden
                />
              </div>
              <div
                data-sensitive
                className={`tnum mt-1.5 font-display text-2xl font-bold ${
                  driftData.belowCostCount > 0 ? "text-danger" : "text-ink"
                }`}
              >
                {int(driftData.belowCostCount + driftData.thinMarginCount)}
              </div>
              <div data-sensitive className="mt-1 text-xs text-ink-3">
                <span className={driftData.belowCostCount > 0 ? "font-semibold text-danger" : ""}>
                  {int(driftData.belowCostCount)} at/below cost
                </span>{" "}
                · {int(driftData.thinMarginCount)} thin (&lt;5%)
              </div>
            </Link>
          </>
        ) : (
          <>
            <Link
              href={tabHref("history")}
              className="group rounded-xl border border-rule bg-surface p-4 transition-colors hover:border-brand"
            >
              <div className="flex items-center justify-between text-xs font-medium text-ink-3">
                <span>Invoice price changes</span>
                <TrendingUp size={15} className="text-brand" aria-hidden />
              </div>
              <div data-sensitive className="tnum mt-1.5 font-display text-2xl font-bold text-ink">
                {int(historyData.saleChangedCount)}
              </div>
              <div className="mt-1 text-xs text-ink-3">Products with changed list prices this FY</div>
            </Link>

            <div className="rounded-xl border border-rule bg-surface p-4">
              <div className="flex items-center justify-between text-xs font-medium text-ink-3">
                <span>Monitored catalogue</span>
                <CheckCircle2 size={15} className="text-brand" aria-hidden />
              </div>
              <div data-sensitive className="tnum mt-1.5 font-display text-2xl font-bold text-ink">
                {int(store.trackedItemsCount)}
              </div>
              <div className="mt-1 text-xs text-ink-3">Selling prices watched live</div>
            </div>
          </>
        )}

        <Link
          href={tabHref("watchlist")}
          className="group rounded-xl border border-rule bg-surface p-4 transition-colors hover:border-brand"
        >
          <div className="flex items-center justify-between text-xs font-medium text-ink-3">
            <span>Pinned watchlist</span>
            <Bookmark size={15} className="text-credit" aria-hidden />
          </div>
          <div data-sensitive className="tnum mt-1.5 font-display text-2xl font-bold text-ink">
            {int(watchlistEntries.length)}
          </div>
          <div className="mt-1 text-xs text-ink-3">
            {watchlistAlertsCount > 0 ? (
              <span className="font-semibold text-danger">
                {int(watchlistAlertsCount)} threshold alert{watchlistAlertsCount === 1 ? "" : "s"}
              </span>
            ) : (
              "Pin critical items to track closely"
            )}
          </div>
        </Link>
      </div>

      {/* Navigation Tab Strip */}
      <nav
        aria-label="Price monitor views"
        className="mb-4 flex items-center gap-1.5 overflow-x-auto border-b border-rule pb-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((t) => {
          const active = tab === t.key;
          return (
            <Link
              key={t.key}
              href={tabHref(t.key)}
              aria-current={active ? "page" : undefined}
              className={`inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-3.5 text-sm font-medium transition-colors md:h-9 md:text-[0.8125rem] ${
                active
                  ? "border-brand bg-brand text-white shadow-xs"
                  : "border-rule bg-surface text-ink-2 hover:border-brand hover:text-ink"
              }`}
            >
              <span>{t.label}</span>
              <span
                className={`tnum rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${
                  active
                    ? "bg-white/20 text-white"
                    : t.urgent
                      ? "bg-danger-soft text-danger"
                      : "bg-sunken text-ink-3"
                }`}
              >
                {int(t.count)}
              </span>
            </Link>
          );
        })}
      </nav>

      {/* ==================== TAB 1: MASTER EDIT LOG ==================== */}
      {tab === "changes" && (
        <>
          <FilterBar
            resetHref="/price-monitor?tab=changes"
            activeCount={activeFiltersCount}
            primary={
              <Field label="Product, code, supplier or note">
                <input name="q" type="search" defaultValue={q} placeholder="e.g. UREA, 1264 or Baur" className="field-input md:w-full" />
              </Field>
            }
          >
            <input type="hidden" name="tab" value="changes" />
            <SearchSelect
              name="supplier"
              label="Supplier / brand"
              emptyLabel="All suppliers"
              searchPlaceholder="Type a supplier name"
              defaultValue={supplier ? String(supplier) : ""}
              options={suppliers.map((s) => ({ value: String(s.code), label: s.name, hint: `${int(s.items)} items` }))}
            />
            <Field label="Price level">
              <select name="field" defaultValue={fieldFilter} className="field-input">
                <option value="all">All levels</option>
                <option value="list">{levels.list.label}</option>
                <option value="counter">{levels.counter.label}</option>
                {isAdmin && <option value="purchase">{levels.purchase.label}</option>}
                <option value="loose">{levels.loose.label}</option>
              </select>
            </Field>
            <Field label="Direction">
              <select name="dir" defaultValue={dirFilter} className="field-input">
                <option value="all">Rises &amp; drops</option>
                <option value="up">Increases only</option>
                <option value="down">Decreases only</option>
              </select>
            </Field>
            <Field label="Time window">
              <select name="days" defaultValue={daysFilter ? String(daysFilter) : ""} className="field-input">
                <option value="">All recorded</option>
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
              </select>
            </Field>
          </FilterBar>

          {eventsData.events.length > 0 ? (
            <Panel
              title="Detected Item Master price & cost edits"
              aside={`${int(eventsData.total)} change event${eventsData.total === 1 ? "" : "s"}`}
            >
              <DesktopTable at="lg">
                <table className="ledger">
                  <thead>
                    <tr>
                      <NoHead />
                      <th>When &amp; user</th>
                      <th>Product</th>
                      <th>Price changes (Old → New)</th>
                      {isAdmin && <th className="num">Margin &amp; impact</th>}
                      <th className="num">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {eventsData.events.map((ev, idx) => (
                      <tr key={ev.id}>
                        <NoCell n={pg.offset + idx + 1} />
                        <td className="whitespace-nowrap align-top">
                          <div className="font-medium text-ink">{dateTime(ev.busyModifiedAt || ev.detectedAt)}</div>
                          <div className="text-xs text-ink-3">
                            {ev.busyModifiedBy ? `BUSY: ${ev.busyModifiedBy}` : `Detected ${relativeAgo(ev.detectedAt)}`}
                          </div>
                        </td>
                        <td className="align-top">
                          <div>
                            {canItems ? (
                              <Link href={`/items/${ev.code}`} className="font-medium">
                                {ev.name}
                              </Link>
                            ) : (
                              <span className="font-medium">{ev.name}</span>
                            )}
                          </div>
                          <div className="mt-0.5 text-xs text-ink-3">
                            {ev.alias ? `Code ${ev.alias}` : `#${ev.code}`}
                            {ev.supplier ? ` · ${ev.supplier}` : ""}
                            {ev.unit ? ` · ${ev.unit}` : ""}
                          </div>
                          {ev.flags.length > 0 && (
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {ev.flags.includes("below_cost") && <Tag tone="red">Below cost</Tag>}
                              {ev.flags.includes("thin_margin") && <Tag tone="amber">Thin margin</Tag>}
                              {ev.flags.includes("cost_spike") && <Tag tone="amber">Cost spike</Tag>}
                              {ev.flags.includes("cost_drop") && <Tag tone="teal">Cost dropped</Tag>}
                            </div>
                          )}
                          {ev.note && (
                            <div className="mt-1.5 rounded-md bg-sunken/70 px-2 py-1 text-xs text-ink-2">
                              “{ev.note}”
                              {ev.noteUpdatedBy && <span className="ml-1 text-ink-3">— {ev.noteUpdatedBy}</span>}
                            </div>
                          )}
                        </td>
                        <td className="align-top">
                          <ul className="space-y-1.5">
                            {ev.changes.map((c) => (
                              <li key={c.field} className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="w-20 shrink-0 font-semibold text-ink-2">{fieldLabel(c.field)}</span>
                                <span data-sensitive className="tnum text-ink-3 line-through">
                                  {money(c.oldValue)}
                                </span>
                                <ArrowRight size={12} className="text-ink-3" aria-hidden />
                                <span data-sensitive className="tnum font-semibold text-ink">
                                  {money(c.newValue)}
                                </span>
                                <DeltaPill delta={c.delta} pct={c.pctChange} invert={c.field === "purchase"} />
                              </li>
                            ))}
                          </ul>
                        </td>
                        {isAdmin && (
                          <td className="num whitespace-nowrap align-top">
                            {ev.marginAfter.counter !== null ? (
                              <div>
                                <div className="text-[11px] text-ink-3">Counter margin</div>
                                <div data-sensitive className="tnum text-xs font-semibold">
                                  {ev.marginBefore.counter !== null ? `${ev.marginBefore.counter.toFixed(1)}% → ` : ""}
                                  <span
                                    className={
                                      ev.marginAfter.counter <= 0
                                        ? "text-danger"
                                        : ev.marginAfter.counter < 5
                                          ? "text-coconut-ink"
                                          : "text-brand-strong"
                                    }
                                  >
                                    {ev.marginAfter.counter.toFixed(1)}%
                                  </span>
                                </div>
                              </div>
                            ) : (
                              <span className="text-xs text-ink-3">–</span>
                            )}
                            {ev.stockCostImpact !== null && Math.abs(ev.stockCostImpact) >= 1 && (
                              <div data-sensitive className="mt-1 text-[11px] text-ink-3">
                                Stock ({qty(ev.stockAtChange)}):{" "}
                                <span className={ev.stockCostImpact > 0 ? "font-medium text-coconut-ink" : "font-medium text-brand-strong"}>
                                  {ev.stockCostImpact > 0 ? "+" : "−"}
                                  {money(Math.abs(ev.stockCostImpact))}
                                </span>
                              </div>
                            )}
                          </td>
                        )}
                        <td className="num whitespace-nowrap align-top">
                          <div className="flex flex-col items-end gap-1.5">
                            <div className="flex items-center gap-1.5">
                              <PriceTimelineModalTrigger code={ev.code} name={ev.name} compact />
                              <WatchToggleButton code={ev.code} initialWatched={watchedSet.has(ev.code)} compact />
                            </div>
                            {isAdmin && <EventNoteEditor eventId={ev.id} initialNote={ev.note} />}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DesktopTable>

              <MobileList at="lg">
                {eventsData.events.map((ev) => (
                  <MobileRow
                    key={ev.id}
                    href={canItems ? `/items/${ev.code}` : undefined}
                    title={ev.name}
                    subtitle={`${dateTime(ev.busyModifiedAt || ev.detectedAt)}${ev.busyModifiedBy ? ` · ${ev.busyModifiedBy}` : ""}`}
                    badge={
                      ev.flags.includes("below_cost") ? (
                        <Tag tone="red">Below cost</Tag>
                      ) : ev.flags.includes("cost_spike") ? (
                        <Tag tone="amber">Cost spike</Tag>
                      ) : undefined
                    }
                    meta={
                      <div className="mt-1 flex w-full flex-col gap-1">
                        {ev.changes.map((c) => (
                          <div key={c.field} data-sensitive className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="font-semibold text-ink-2">{fieldLabel(c.field)}:</span>
                            <span className="tnum text-ink-3 line-through">{money(c.oldValue)}</span>
                            <span>→</span>
                            <span className="tnum font-semibold text-ink">{money(c.newValue)}</span>
                            <DeltaPill delta={c.delta} pct={c.pctChange} invert={c.field === "purchase"} />
                          </div>
                        ))}
                        {ev.note && <div className="text-xs italic text-ink-2">“{ev.note}”</div>}
                      </div>
                    }
                  />
                ))}
              </MobileList>

              <Pagination base="/price-monitor" sp={sp} page={pg.page} pageSize={pg.pageSize} total={eventsData.total} />
            </Panel>
          ) : store.events.length === 0 ? (
            /* Rich Day-1 Armed Baseline Experience */
            <div className="space-y-5">
              <div className="rounded-xl border border-brand/30 bg-brand-soft/45 p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-display text-base font-bold text-brand-strong">
                      <CheckCircle2 size={18} aria-hidden />
                      <span>Baseline captured for {int(store.trackedItemsCount)} products — live tracking is active</span>
                    </div>
                    <p className="mt-1.5 max-w-[70ch] text-sm text-ink-2">
                      Because BUSY overwrites Item Master prices in place, MKC Back Office has saved a baseline snapshot of every product&rsquo;s{" "}
                      {isAdmin
                        ? `${levels.list.label}, ${levels.counter.label}, ${levels.purchase.label}, and ${levels.loose.label}`
                        : `${levels.list.label}, ${levels.counter.label}, and ${levels.loose.label}`}
                      . From this point forward, whenever anyone edits a product price or cost in BUSY, it will be logged here automatically (or click{" "}
                      <strong>Scan BUSY now</strong> above to capture it immediately).
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  {isAdmin && driftData && driftData.totalAlerts > 0 && (
                    <ButtonLink href="/price-monitor?tab=drift" variant="primary">
                      Review {int(driftData.totalAlerts)} live cost drift &amp; margin alerts
                    </ButtonLink>
                  )}
                  <ButtonLink href="/price-monitor?tab=history">
                    Explore {int(historyData.saleChangedCount + (isAdmin ? historyData.purchaseChangedCount : 0))} historical FY price moves
                  </ButtonLink>
                  <ButtonLink href="/price-monitor?tab=watchlist">Pin key products to watchlist</ButtonLink>
                </div>
              </div>

              {/* Instant Day-1 Preview Grid so the screen immediately delivers actionable value */}
              <div className={`grid grid-cols-1 gap-5 ${isAdmin ? "xl:grid-cols-2" : ""}`}>
                {isAdmin && driftData && driftData.rows.length > 0 && (
                  <Panel
                    title="Urgent cost drift & margin alerts (live right now)"
                    aside={
                      <Link href="/price-monitor?tab=drift" className="font-medium text-brand-strong hover:underline">
                        View all {int(driftData.totalAlerts)} →
                      </Link>
                    }
                  >
                    <ul className="divide-y divide-rule">
                      {driftData.rows.slice(0, 6).map((r) => (
                        <li key={r.code} className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <SeverityTag severity={r.severity} />
                              <Link href={`/items/${r.code}`} className="truncate font-medium text-ink hover:text-brand-strong">
                                {r.name}
                              </Link>
                            </div>
                            <div data-sensitive className="mt-0.5 text-xs text-ink-3">
                              BUSY cost {money(r.masterCost)} → Latest GRN{" "}
                              <strong className="text-ink-2">{r.latestGrnCost !== null ? money(r.latestGrnCost) : "–"}</strong>
                              {" · "}Counter {money(r.masterCounter)}
                              {r.effectiveMarginPct !== null ? ` (${r.effectiveMarginPct.toFixed(1)}% margin)` : ""}
                            </div>
                          </div>
                          <div className="shrink-0">
                            <PriceTimelineModalTrigger code={r.code} name={r.name} compact />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </Panel>
                )}

                {historyData.rows.length > 0 && (
                  <Panel
                    title="Recent price changes found in BUSY bills (this FY)"
                    aside={
                      <Link href="/price-monitor?tab=history" className="font-medium text-brand-strong hover:underline">
                        View all {int(historyData.saleChangedCount + (isAdmin ? historyData.purchaseChangedCount : 0))} →
                      </Link>
                    }
                  >
                    <ul className="divide-y divide-rule">
                      {historyData.rows.slice(0, 6).map((r) => (
                        <li key={`${r.kind}-${r.code}`} className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Tag tone={r.kind === "purchase" ? "amber" : "teal"}>
                                {r.kind === "purchase" ? "GRN cost" : "Invoice list"}
                              </Tag>
                              {canItems ? (
                                <Link href={`/items/${r.code}`} className="truncate font-medium text-ink hover:text-brand-strong">
                                  {r.name}
                                </Link>
                              ) : (
                                <span className="truncate font-medium text-ink">{r.name}</span>
                              )}
                            </div>
                            <div data-sensitive className="mt-0.5 text-xs text-ink-3">
                              {money(r.firstPrice)} → <strong className="text-ink-2">{money(r.latestPrice)}</strong> ({int(r.distinctPrices)} rates, last {date(r.latestDate)})
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <DeltaPill delta={r.delta} pct={r.pctChange} invert={r.kind === "purchase"} />
                            <PriceTimelineModalTrigger code={r.code} name={r.name} compact />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </Panel>
                )}
              </div>
            </div>
          ) : (
            <Panel title="Detected Item Master price & cost edits">
              <Empty>
                No recorded edits match these filters.{" "}
                <Link href="/price-monitor?tab=changes" className="font-medium text-brand-strong hover:underline">
                  Clear filters
                </Link>
              </Empty>
            </Panel>
          )}
        </>
      )}

      {/* ==================== TAB 2: COST DRIFT & MARGIN ALERTS (ADMIN) ==================== */}
      {tab === "drift" && isAdmin && driftData && (
        <>
          <FilterBar
            resetHref="/price-monitor?tab=drift"
            activeCount={activeFiltersCount}
            primary={
              <Field label="Product name or code">
                <input name="q" type="search" defaultValue={q} placeholder="e.g. UREA or 1264" className="field-input md:w-full" />
              </Field>
            }
            extra={
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ["all", "All alerts", driftData.totalAlerts],
                    ["loss", "Below cost", driftData.belowCostCount],
                    ["thin", "Thin margin (<5%)", driftData.thinMarginCount],
                    ["cost_up", "GRN cost rose", driftData.costUpCount],
                    ["cost_down", "GRN cost dropped", driftData.costDownCount],
                  ] as const
                ).map(([k, lbl, cnt]) => {
                  const on = sevFilter === k;
                  return (
                    <Link
                      key={k}
                      href={hrefWith("/price-monitor", sp, { tab: "drift", sev: k === "all" ? null : k, page: null })}
                      scroll={false}
                      className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors ${
                        on
                          ? "border-brand bg-brand-soft font-semibold text-brand-strong"
                          : "border-rule bg-surface text-ink-2 hover:border-brand"
                      }`}
                    >
                      <span>{lbl}</span>
                      <span className="tnum text-ink-3">{int(cnt)}</span>
                    </Link>
                  );
                })}
              </div>
            }
          >
            <input type="hidden" name="tab" value="drift" />
            {sevFilter !== "all" && <input type="hidden" name="sev" value={sevFilter} />}
            <SearchSelect
              name="supplier"
              label="Supplier / brand"
              emptyLabel="All suppliers"
              searchPlaceholder="Type a supplier name"
              defaultValue={supplier ? String(supplier) : ""}
              options={suppliers.map((s) => ({ value: String(s.code), label: s.name, hint: `${int(s.items)} items` }))}
            />
            <Check name="stock" value="1" defaultChecked={inStockOnly}>
              Only items currently in stock
            </Check>
          </FilterBar>

          <Panel
            title="Supplier GRN cost vs BUSY Item Master"
            aside={
              <span data-sensitive>
                {int(driftData.filteredTotal)} alert{driftData.filteredTotal === 1 ? "" : "s"}
                {driftData.inStockGapTotal > 0 ? ` · In-stock cost gap ${money(driftData.inStockGapTotal)}` : ""}
              </span>
            }
          >
            {driftData.rows.length > 0 ? (
              <>
                <DesktopTable at="lg">
                  <table className="ledger">
                    <thead>
                      <tr>
                        <NoHead />
                        <th>Alert</th>
                        <th>Product</th>
                        <th className="num">BUSY cost</th>
                        <th className="num">Latest GRN</th>
                        <th className="num">Drift</th>
                        <th className="num">{levels.counter.short} / {levels.list.short}</th>
                        <th className="num">True margin</th>
                        <th className="num">Stock</th>
                        <th className="num">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {driftData.rows.map((r, idx) => (
                        <tr key={r.code}>
                          <NoCell n={pg.offset + idx + 1} />
                          <td className="whitespace-nowrap">
                            <SeverityTag severity={r.severity} />
                          </td>
                          <td>
                            <Link href={`/items/${r.code}`} className="font-medium">
                              {r.name}
                            </Link>
                            <div className="text-xs text-ink-3">
                              {r.alias ? `Code ${r.alias}` : `#${r.code}`}
                              {r.supplier ? ` · ${r.supplier}` : ""}
                            </div>
                          </td>
                          <td data-sensitive className="num text-ink-2">
                            {money(r.masterCost)}
                          </td>
                          <td className="num whitespace-nowrap">
                            {r.latestGrnCost !== null ? (
                              <>
                                <div data-sensitive className="font-semibold text-ink">
                                  {money(r.latestGrnCost)}
                                </div>
                                <div className="text-xs text-ink-3">
                                  {r.latestGrnVchCode ? (
                                    <Link href={`/vouchers/${r.latestGrnVchCode}`} className="hover:underline">
                                      {r.latestGrnVchNo || `#${r.latestGrnVchCode}`}
                                    </Link>
                                  ) : null}
                                  {r.latestGrnDate ? ` · ${date(r.latestGrnDate)}` : ""}
                                </div>
                                {r.prevGrnCost !== null && Math.abs(r.latestGrnCost - r.prevGrnCost) >= 0.5 && (
                                  <div data-sensitive className="text-[11px] text-ink-3">
                                    prev {money(r.prevGrnCost)}
                                  </div>
                                )}
                              </>
                            ) : (
                              <span className="text-ink-3">No GRN</span>
                            )}
                          </td>
                          <td className="num whitespace-nowrap">
                            {Math.abs(r.costDrift) >= 0.5 ? (
                              <DeltaPill delta={r.costDrift} pct={r.costDriftPct} invert />
                            ) : (
                              <span className="text-xs text-ink-3">Matches</span>
                            )}
                          </td>
                          <td data-sensitive className="num whitespace-nowrap">
                            <div className="font-medium text-ink">{money(r.masterCounter)}</div>
                            <div className="text-xs text-ink-3">List {money(r.masterList)}</div>
                          </td>
                          <td data-sensitive className="num whitespace-nowrap">
                            {r.effectiveMarginPct !== null ? (
                              <Tag tone={r.effectiveMarginPct <= 0 ? "red" : r.effectiveMarginPct < 5 ? "amber" : "green"}>
                                {r.effectiveMarginPct.toFixed(1)}%
                              </Tag>
                            ) : (
                              <span className="text-ink-3">–</span>
                            )}
                          </td>
                          <td data-sensitive className={`num whitespace-nowrap ${r.stock < -0.0005 ? "text-danger" : ""}`}>
                            <div>{qty(r.stock)}</div>
                            {Math.abs(r.stockGap) >= 1 && (
                              <div className={`text-[11px] ${r.stockGap > 0 ? "text-coconut-ink" : "text-brand-strong"}`}>
                                {r.stockGap > 0 ? "+" : "−"}
                                {money(Math.abs(r.stockGap))}
                              </div>
                            )}
                          </td>
                          <td className="num whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <PriceTimelineModalTrigger code={r.code} name={r.name} compact />
                              <WatchToggleButton code={r.code} initialWatched={watchedSet.has(r.code)} compact />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DesktopTable>

                <MobileList at="lg">
                  {driftData.rows.map((r) => (
                    <MobileRow
                      key={r.code}
                      href={`/items/${r.code}`}
                      title={r.name}
                      subtitle={[r.alias && `Code ${r.alias}`, r.supplier].filter(Boolean).join(" · ") || undefined}
                      badge={<SeverityTag severity={r.severity} />}
                      value={<span data-sensitive>{r.latestGrnCost !== null ? money(r.latestGrnCost) : money(r.masterCost)}</span>}
                      valueNote={r.latestGrnDate ? `GRN ${date(r.latestGrnDate)}` : "BUSY cost"}
                      meta={
                        <>
                          <Meta label="BUSY cost">
                            <span data-sensitive>{money(r.masterCost)}</span>
                          </Meta>
                          <Meta label={levels.counter.short}>
                            <span data-sensitive>{money(r.masterCounter)}</span>
                          </Meta>
                          {r.effectiveMarginPct !== null && (
                            <Meta label="Margin">
                              <span data-sensitive className={r.effectiveMarginPct <= 0 ? "text-danger" : ""}>
                                {r.effectiveMarginPct.toFixed(1)}%
                              </span>
                            </Meta>
                          )}
                          <Meta label="Stock">{qty(r.stock)}</Meta>
                        </>
                      }
                    />
                  ))}
                </MobileList>

                <Pagination base="/price-monitor" sp={sp} page={pg.page} pageSize={pg.pageSize} total={driftData.filteredTotal} />
              </>
            ) : (
              <Empty>No cost drift or margin alerts match these filters.</Empty>
            )}
          </Panel>
        </>
      )}

      {/* ==================== TAB 3: INVOICE & GRN HISTORICAL PRICE MOVES ==================== */}
      {tab === "history" && (
        <>
          <FilterBar
            resetHref="/price-monitor?tab=history"
            activeCount={activeFiltersCount}
            primary={
              <Field label="Product name or code">
                <input name="q" type="search" defaultValue={q} placeholder="e.g. UREA, EVISECT or 1264" className="field-input md:w-full" />
              </Field>
            }
          >
            <input type="hidden" name="tab" value="history" />
            <SearchSelect
              name="supplier"
              label="Supplier / brand"
              emptyLabel="All suppliers"
              searchPlaceholder="Type a supplier name"
              defaultValue={supplier ? String(supplier) : ""}
              options={suppliers.map((s) => ({ value: String(s.code), label: s.name, hint: `${int(s.items)} items` }))}
            />
            {isAdmin && (
              <Field label="Source">
                <select name="kind" defaultValue={histKind} className="field-input">
                  <option value="all">Sales list &amp; GRN cost</option>
                  <option value="sale">Sales invoice list price ({int(historyData.saleChangedCount)})</option>
                  <option value="purchase">GRN purchase cost ({int(historyData.purchaseChangedCount)})</option>
                </select>
              </Field>
            )}
            <Field label="Direction">
              <select name="dir" defaultValue={dirFilter} className="field-input">
                <option value="all">Rises &amp; drops</option>
                <option value="up">Net increase</option>
                <option value="down">Net decrease</option>
              </select>
            </Field>
          </FilterBar>

          <Panel
            title="Products whose billed price or purchase cost moved this financial year"
            aside={`${int(historyData.total)} product stream${historyData.total === 1 ? "" : "s"}`}
          >
            {historyData.rows.length > 0 ? (
              <>
                <DesktopTable at="lg">
                  <table className="ledger">
                    <thead>
                      <tr>
                        <NoHead />
                        <th>Type</th>
                        <th>Product</th>
                        <th className="num">First rate</th>
                        <th className="num">Latest rate</th>
                        <th className="num">Min – Max</th>
                        <th className="num">Net change</th>
                        <th className="num">BUSY now</th>
                        <th className="num">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {historyData.rows.map((r, idx) => (
                        <tr key={`${r.kind}-${r.code}`}>
                          <NoCell n={pg.offset + idx + 1} />
                          <td className="whitespace-nowrap">
                            <Tag tone={r.kind === "purchase" ? "amber" : "teal"}>
                              {r.kind === "purchase" ? "GRN cost" : levels.list.short}
                            </Tag>
                            <div className="mt-0.5 text-[11px] text-ink-3">{int(r.distinctPrices)} distinct rates</div>
                          </td>
                          <td>
                            {canItems ? (
                              <Link href={`/items/${r.code}`} className="font-medium">
                                {r.name}
                              </Link>
                            ) : (
                              <span className="font-medium">{r.name}</span>
                            )}
                            <div className="text-xs text-ink-3">
                              {r.alias ? `Code ${r.alias}` : `#${r.code}`}
                              {r.supplier ? ` · ${r.supplier}` : ""}
                            </div>
                          </td>
                          <td data-sensitive className="num whitespace-nowrap">
                            <div>{money(r.firstPrice)}</div>
                            <div className="text-xs text-ink-3">{date(r.firstDate)}</div>
                          </td>
                          <td data-sensitive className="num whitespace-nowrap">
                            <div className="font-semibold text-ink">{money(r.latestPrice)}</div>
                            <div className="text-xs text-ink-3">{date(r.latestDate)}</div>
                          </td>
                          <td data-sensitive className="num whitespace-nowrap text-xs text-ink-2">
                            {money(r.minPrice)} – {money(r.maxPrice)}
                          </td>
                          <td className="num whitespace-nowrap">
                            <DeltaPill delta={r.delta} pct={r.pctChange} invert={r.kind === "purchase"} />
                          </td>
                          <td data-sensitive className="num whitespace-nowrap font-medium">
                            {money(r.currentMasterPrice)}
                          </td>
                          <td className="num whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <PriceTimelineModalTrigger code={r.code} name={r.name} compact />
                              <WatchToggleButton code={r.code} initialWatched={watchedSet.has(r.code)} compact />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DesktopTable>

                <MobileList at="lg">
                  {historyData.rows.map((r) => (
                    <MobileRow
                      key={`${r.kind}-${r.code}`}
                      href={canItems ? `/items/${r.code}` : undefined}
                      title={r.name}
                      subtitle={`${r.kind === "purchase" ? "GRN cost" : levels.list.label} · ${int(r.distinctPrices)} rates · last ${date(r.latestDate)}`}
                      badge={<DeltaPill delta={r.delta} pct={r.pctChange} invert={r.kind === "purchase"} />}
                      value={<span data-sensitive>{money(r.latestPrice)}</span>}
                      valueNote={<span data-sensitive>from {money(r.firstPrice)}</span>}
                      meta={
                        <>
                          <Meta label="Range">
                            <span data-sensitive>
                              {money(r.minPrice)}–{money(r.maxPrice)}
                            </span>
                          </Meta>
                          <Meta label="BUSY now">
                            <span data-sensitive>{money(r.currentMasterPrice)}</span>
                          </Meta>
                        </>
                      }
                    />
                  ))}
                </MobileList>

                <Pagination base="/price-monitor" sp={sp} page={pg.page} pageSize={pg.pageSize} total={historyData.total} />
              </>
            ) : (
              <Empty>No historical price changes match these filters.</Empty>
            )}
          </Panel>
        </>
      )}

      {/* ==================== TAB 4: WATCHLIST ==================== */}
      {tab === "watchlist" && (
        <div className="space-y-4">
          <AddWatchlistForm isAdmin={isAdmin} />

          <Panel
            title="Pinned products"
            aside={`${int(watchlistRows.length)} watched product${watchlistRows.length === 1 ? "" : "s"}`}
          >
            {watchlistRows.length > 0 ? (
              <>
                <DesktopTable at="lg">
                  <table className="ledger">
                    <thead>
                      <tr>
                        <NoHead />
                        <th>Product</th>
                        <th className="num">{levels.list.short}</th>
                        <th className="num">{levels.counter.short}</th>
                        {isAdmin && <th className="num">Master / GRN cost</th>}
                        {isAdmin && <th className="num">Live margin</th>}
                        <th className="num">Stock</th>
                        <th>Status / note</th>
                        <th className="num">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {watchlistRows.map(({ entry, live, liveMargin, marginBreach, costBreach, belowCost, lastEv }, idx) => (
                        <tr key={entry.code}>
                          <NoCell n={idx + 1} />
                          <td>
                            {canItems ? (
                              <Link href={`/items/${entry.code}`} className="font-medium">
                                {live?.name ?? `Item #${entry.code}`}
                              </Link>
                            ) : (
                              <span className="font-medium">{live?.name ?? `Item #${entry.code}`}</span>
                            )}
                            <div className="text-xs text-ink-3">
                              {live?.alias ? `Code ${live.alias}` : `#${entry.code}`}
                              {live?.supplier ? ` · ${live.supplier}` : ""}
                            </div>
                          </td>
                          <td data-sensitive className="num font-semibold">
                            {live ? money(live.salePrice) : "–"}
                          </td>
                          <td data-sensitive className="num">
                            {live ? money(live.wholesalePrice) : "–"}
                          </td>
                          {isAdmin && (
                            <td data-sensitive className="num whitespace-nowrap">
                              <div>{live ? money(live.purchasePrice) : "–"}</div>
                              {live?.latestGrnCost !== null && live?.latestGrnCost !== undefined && (
                                <div className="text-xs text-coconut-ink">
                                  GRN {money(live.latestGrnCost)}
                                </div>
                              )}
                            </td>
                          )}
                          {isAdmin && (
                            <td data-sensitive className="num whitespace-nowrap">
                              {liveMargin !== null ? (
                                <Tag tone={belowCost || marginBreach ? "red" : liveMargin < 5 ? "amber" : "green"}>
                                  {liveMargin.toFixed(1)}%
                                </Tag>
                              ) : (
                                <span className="text-ink-3">–</span>
                              )}
                              {entry.minMarginPct !== null && (
                                <div className="mt-0.5 text-[11px] text-ink-3">min {entry.minMarginPct}%</div>
                              )}
                            </td>
                          )}
                          <td data-sensitive className={`num whitespace-nowrap ${live && live.stock < -0.0005 ? "text-danger" : ""}`}>
                            {live ? qty(live.stock) : "–"}
                          </td>
                          <td className="text-xs">
                            <div className="flex flex-wrap gap-1">
                              {belowCost && <Tag tone="red">Below cost</Tag>}
                              {marginBreach && !belowCost && <Tag tone="red">Below min margin</Tag>}
                              {costBreach && <Tag tone="amber">Above max cost</Tag>}
                              {lastEv && (
                                <span className="text-ink-3">
                                  Edited {relativeAgo(lastEv.busyModifiedAt || lastEv.detectedAt)}
                                </span>
                              )}
                            </div>
                            {entry.note && <div className="mt-0.5 text-ink-2">{entry.note}</div>}
                          </td>
                          <td className="num whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <PriceTimelineModalTrigger code={entry.code} name={live?.name ?? `Item #${entry.code}`} compact />
                              <RemoveWatchButton code={entry.code} name={live?.name ?? `Item #${entry.code}`} />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DesktopTable>

                <MobileList at="lg">
                  {watchlistRows.map(({ entry, live, liveMargin, marginBreach, costBreach, belowCost }) => (
                    <MobileRow
                      key={entry.code}
                      href={canItems ? `/items/${entry.code}` : undefined}
                      title={live?.name ?? `Item #${entry.code}`}
                      subtitle={[live?.alias && `Code ${live.alias}`, entry.note || live?.supplier].filter(Boolean).join(" · ") || undefined}
                      badge={
                        belowCost ? (
                          <Tag tone="red">Below cost</Tag>
                        ) : marginBreach ? (
                          <Tag tone="red">Below min margin</Tag>
                        ) : costBreach ? (
                          <Tag tone="amber">Above max cost</Tag>
                        ) : undefined
                      }
                      value={<span data-sensitive>{live ? money(live.salePrice) : "–"}</span>}
                      valueNote={levels.list.short}
                      meta={
                        <>
                          <Meta label={levels.counter.short}>
                            <span data-sensitive>{live ? money(live.wholesalePrice) : "–"}</span>
                          </Meta>
                          {isAdmin && live && (
                            <Meta label="Cost">
                              <span data-sensitive>{money(live.latestGrnCost ?? live.purchasePrice)}</span>
                            </Meta>
                          )}
                          {isAdmin && liveMargin !== null && (
                            <Meta label="Margin">
                              <span data-sensitive>{liveMargin.toFixed(1)}%</span>
                            </Meta>
                          )}
                        </>
                      }
                    />
                  ))}
                </MobileList>
              </>
            ) : (
              <Empty>
                No products pinned yet. Use the search box above (or click <strong>Watch</strong> on any product) to track key products like Urea or fast-moving agrochemicals here.
              </Empty>
            )}
          </Panel>
        </div>
      )}
    </>
  );
}
