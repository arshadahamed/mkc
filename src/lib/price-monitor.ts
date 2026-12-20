import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { logActivity } from "@/lib/store";
import { onQueryCacheChange } from "@/lib/db";
import { activeSandboxDataDir } from "@/lib/demo-context";
import {
  MAX_PRICE_EVENTS,
  diffPriceSnapshots,
  emptyPriceMonitorStore,
  redactEventForViewer,
  sanitizeWatchlistForViewer,
  type MasterPriceChangeEvent,
  type PriceMonitorStore,
  type ScanTrigger,
  type WatchlistEntry,
} from "@/lib/price-monitor-core";
import {
  fetchLiveMasterPriceSnapshot,
  fetchMasterPriceSignature,
  getProductTransactionHistory,
  type ProductPriceHistory,
} from "@/lib/queries/price-monitor";

/**
 * Persistent local Price & Cost Monitor store (`data/price-monitor.json`).
 *
 * BUSY Accounting overwrites Item Master prices (`Master1.D2/D3/D4/D21`) in place with no built-in
 * change log. This module keeps a read-only local baseline snapshot of every item's prices, diffs it
 * automatically whenever BUSY's Item Master changes, and records an immutable audit trail of every
 * price and cost change — without ever writing to SQL Server.
 */

const FILE_NAME = "price-monitor.json";
const AUTO_DEBOUNCE_MS = 10_000;
const AUTO_POLL_MS = 5 * 60_000; // Lightweight 1-row signature check every 5 min when app is idle.

async function monitorDir(): Promise<string> {
  return activeSandboxDataDir();
}

async function monitorFile(): Promise<string> {
  return path.join(/*turbopackIgnore: true*/ await monitorDir(), FILE_NAME);
}

interface MonitorRuntime {
  writeChain: Promise<unknown>;
  cache: { file: string; mtimeMs: number; size: number; data: PriceMonitorStore } | null;
  inflightScan: Promise<ScanSummary> | null;
  debounceTimer: ReturnType<typeof setTimeout> | null;
  pollTimer: ReturnType<typeof setInterval> | null;
  autoStarted: boolean;
}

const holder = globalThis as unknown as { __mkcPriceMonitor?: MonitorRuntime };
const rt: MonitorRuntime = (holder.__mkcPriceMonitor ??= {
  writeChain: Promise.resolve(),
  cache: null,
  inflightScan: null,
  debounceTimer: null,
  pollTimer: null,
  autoStarted: false,
});

function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = rt.writeChain.then(fn, fn);
  rt.writeChain = next.catch(() => undefined);
  return next;
}

async function renameSafe(src: string, dest: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await fs.rename(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if ((code === "EPERM" || code === "EBUSY" || code === "EACCES") && attempt < 3) {
        await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
        continue;
      }
      await fs.rm(src, { force: true }).catch(() => undefined);
      throw err;
    }
  }
}

export async function readPriceMonitorStore(): Promise<PriceMonitorStore> {
  const file = await monitorFile();
  try {
    const st = await fs.stat(file);
    if (rt.cache && rt.cache.file === file && rt.cache.mtimeMs === st.mtimeMs && rt.cache.size === st.size) {
      return structuredClone(rt.cache.data);
    }
    const raw = JSON.parse(await fs.readFile(file, "utf8")) as Partial<PriceMonitorStore>;
    const normalized: PriceMonitorStore = {
      ...emptyPriceMonitorStore(),
      ...raw,
      version: 1,
      snapshot: raw.snapshot && typeof raw.snapshot === "object" ? raw.snapshot : {},
      events: Array.isArray(raw.events) ? raw.events : [],
      watchlist: Array.isArray(raw.watchlist) ? raw.watchlist : [],
    };
    rt.cache = { file, mtimeMs: st.mtimeMs, size: st.size, data: normalized };
    return structuredClone(normalized);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return emptyPriceMonitorStore();
    throw err;
  }
}

async function writePriceMonitorStore(data: PriceMonitorStore): Promise<void> {
  const dir = await monitorDir();
  const file = await monitorFile();
  await fs.mkdir(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data), "utf8");
  await renameSafe(tmp, file);
  rt.cache = null;
}

export interface ScanSummary {
  ok: boolean;
  baselineInitialized: boolean;
  databaseChanged: boolean;
  trackedItemsCount: number;
  changesDetected: number;
  newItemsCount: number;
  removedItemsCount: number;
  durationMs: number;
  scannedAt: string;
  trigger: ScanTrigger;
  newEvents: MasterPriceChangeEvent[];
}

/**
 * Scans BUSY's live Item Master prices (always on the active current year), compares against
 * the local baseline snapshot, records any detected changes, and updates the snapshot atomically.
 * Concurrent calls coalesce into a single scan so duplicate events are never recorded.
 */
export async function scanPriceChanges(opts: {
  trigger: ScanTrigger;
  by?: string;
  ip?: string;
  device?: string;
  deviceId?: string;
}): Promise<ScanSummary> {
  if (rt.inflightScan) return rt.inflightScan;

  const job = (async (): Promise<ScanSummary> => {
    const t0 = Date.now();
    const live = await fetchLiveMasterPriceSnapshot();
    const nowIso = new Date().toISOString();

    const result = await serial(async () => {
      const store = await readPriceMonitorStore();
      const hasBaseline = Boolean(store.baselineCapturedAt) && Object.keys(store.snapshot).length > 0;
      const databaseChanged = Boolean(
        hasBaseline &&
          store.database &&
          live.database &&
          store.database.toLowerCase() !== live.database.toLowerCase(),
      );

      if (!hasBaseline || databaseChanged) {
        const nextSnapshot: PriceMonitorStore["snapshot"] = {};
        for (const item of live.items) nextSnapshot[String(item.code)] = item;
        const durationMs = Date.now() - t0;
        const nextStore: PriceMonitorStore = {
          ...store,
          version: 1,
          database: live.database,
          baselineCapturedAt: nowIso,
          lastScanAt: nowIso,
          lastScanDurationMs: durationMs,
          lastScanTrigger: opts.trigger,
          lastMasterModAt: live.maxModifiedAt,
          scanCount: store.scanCount + 1,
          trackedItemsCount: live.items.length,
          snapshot: nextSnapshot,
          // Keep prior events & watchlist on same-company DB; only clear events if switched to a brand-new DB.
          events: databaseChanged ? [] : store.events,
        };
        await writePriceMonitorStore(nextStore);
        return {
          ok: true,
          baselineInitialized: true,
          databaseChanged,
          trackedItemsCount: live.items.length,
          changesDetected: 0,
          newItemsCount: live.items.length,
          removedItemsCount: 0,
          durationMs,
          scannedAt: nowIso,
          trigger: opts.trigger,
          newEvents: [],
        } satisfies ScanSummary;
      }

      const diff = diffPriceSnapshots(store.snapshot, live.items, {
        detectedAt: nowIso,
        trigger: opts.trigger,
        makeId: () => randomUUID(),
      });

      const mergedEvents =
        diff.newEvents.length > 0
          ? [...diff.newEvents, ...store.events].slice(0, MAX_PRICE_EVENTS)
          : store.events;

      const durationMs = Date.now() - t0;
      const nextStore: PriceMonitorStore = {
        ...store,
        database: live.database ?? store.database,
        lastScanAt: nowIso,
        lastScanDurationMs: durationMs,
        lastScanTrigger: opts.trigger,
        lastMasterModAt: live.maxModifiedAt,
        scanCount: store.scanCount + 1,
        trackedItemsCount: live.items.length,
        snapshot: diff.nextSnapshot,
        events: mergedEvents,
      };
      await writePriceMonitorStore(nextStore);

      return {
        ok: true,
        baselineInitialized: false,
        databaseChanged: false,
        trackedItemsCount: live.items.length,
        changesDetected: diff.newEvents.length,
        newItemsCount: diff.newItemsCount,
        removedItemsCount: diff.removedItemsCount,
        durationMs,
        scannedAt: nowIso,
        trigger: opts.trigger,
        newEvents: diff.newEvents,
      } satisfies ScanSummary;
    });

    if (opts.trigger === "manual" && opts.by) {
      await logActivity({
        username: opts.by,
        action: "Scanned BUSY prices",
        detail: result.baselineInitialized
          ? `Baseline captured (${result.trackedItemsCount} products)`
          : `${result.changesDetected} price change${result.changesDetected === 1 ? "" : "s"} detected across ${result.trackedItemsCount} products`,
        device: opts.device,
        deviceId: opts.deviceId,
        ip: opts.ip,
      }).catch(() => undefined);
    }

    return result;
  })();

  rt.inflightScan = job;
  try {
    return await job;
  } finally {
    if (rt.inflightScan === job) rt.inflightScan = null;
  }
}

/**
 * Checks the lightweight 1-row Master1 signature first; only runs a full snapshot diff if
 * no baseline exists yet, the item count changed, or MAX(ModificationTime) advanced.
 */
export async function scanIfMasterChanged(trigger: ScanTrigger = "auto"): Promise<ScanSummary | null> {
  if (rt.inflightScan) return rt.inflightScan;
  const store = await readPriceMonitorStore();
  if (!store.baselineCapturedAt || Object.keys(store.snapshot).length === 0) {
    return scanPriceChanges({ trigger });
  }
  const sig = await fetchMasterPriceSignature();
  const sameDb = !store.database || !sig.database || store.database.toLowerCase() === sig.database.toLowerCase();
  if (sameDb && sig.count === store.trackedItemsCount && sig.maxModifiedAt === store.lastMasterModAt) {
    return null;
  }
  return scanPriceChanges({ trigger });
}

/**
 * Ensures the baseline snapshot exists (runs initial capture if not yet initialized).
 * Safe to call during page render; fails gracefully if BUSY is momentarily unreachable.
 */
export async function ensureBaselineReady(): Promise<PriceMonitorStore> {
  const store = await readPriceMonitorStore();
  if (store.baselineCapturedAt && Object.keys(store.snapshot).length > 0) return store;
  try {
    await scanPriceChanges({ trigger: "startup" });
    return await readPriceMonitorStore();
  } catch {
    return store;
  }
}

function scheduleDebouncedAutoScan() {
  if (rt.debounceTimer) clearTimeout(rt.debounceTimer);
  rt.debounceTimer = setTimeout(() => {
    rt.debounceTimer = null;
    void scanIfMasterChanged("auto").catch(() => undefined);
  }, AUTO_DEBOUNCE_MS);
  rt.debounceTimer.unref?.();
}

/**
 * Registers automatic background price tracking:
 * 1) Fires a debounced signature check whenever `db.ts` detects BUSY data changed.
 * 2) Runs a lightweight 1-row signature poll every 5 minutes so even idle sessions catch edits.
 * Called once from `src/instrumentation.ts` on server boot.
 */
export function ensurePriceMonitorAutoSync(): void {
  onQueryCacheChange("price-monitor", () => {
    scheduleDebouncedAutoScan();
  });

  if (rt.autoStarted) return;
  rt.autoStarted = true;

  rt.pollTimer = setInterval(() => {
    void scanIfMasterChanged("auto").catch(() => undefined);
  }, AUTO_POLL_MS);
  rt.pollTimer.unref?.();
}

/* ---------- Events & Notes ---------- */

export async function getMonitorStatus(): Promise<{
  database: string | null;
  baselineCapturedAt: string | null;
  lastScanAt: string | null;
  lastScanDurationMs: number | null;
  lastScanTrigger: ScanTrigger | null;
  scanCount: number;
  trackedItemsCount: number;
  totalEvents: number;
  watchlistCount: number;
}> {
  const store = await readPriceMonitorStore();
  return {
    database: store.database,
    baselineCapturedAt: store.baselineCapturedAt,
    lastScanAt: store.lastScanAt,
    lastScanDurationMs: store.lastScanDurationMs,
    lastScanTrigger: store.lastScanTrigger,
    scanCount: store.scanCount,
    trackedItemsCount: store.trackedItemsCount,
    totalEvents: store.events.length,
    watchlistCount: store.watchlist.length,
  };
}

export async function listMasterPriceEvents(opts: {
  includeCost: boolean;
  code?: number;
  q?: string;
  supplier?: number;
  field?: "all" | "list" | "counter" | "purchase" | "loose";
  direction?: "all" | "up" | "down";
  days?: number | null;
  offset?: number;
  pageSize?: number;
}): Promise<{
  events: MasterPriceChangeEvent[];
  total: number;
  last30DaysCount: number;
  increasesCount: number;
  decreasesCount: number;
  belowCostEventsCount: number;
}> {
  const store = await readPriceMonitorStore();
  const visible = opts.includeCost
    ? store.events
    : store.events.map(redactEventForViewer).filter((e): e is MasterPriceChangeEvent => e !== null);

  const cutoff30 = Date.now() - 30 * 86_400_000;
  let last30DaysCount = 0;
  let increasesCount = 0;
  let decreasesCount = 0;
  let belowCostEventsCount = 0;

  for (const e of visible) {
    const t = Date.parse(e.busyModifiedAt || e.detectedAt);
    if (Number.isFinite(t) && t >= cutoff30) last30DaysCount += 1;
    if (e.changes.some((c) => c.delta > 0)) increasesCount += 1;
    if (e.changes.some((c) => c.delta < 0)) decreasesCount += 1;
    if (e.flags.includes("below_cost")) belowCostEventsCount += 1;
  }

  const qLower = (opts.q ?? "").trim().toLowerCase();
  const dayCutoff = opts.days && opts.days > 0 ? Date.now() - opts.days * 86_400_000 : null;
  const fieldFilter = !opts.includeCost && opts.field === "purchase" ? "all" : opts.field ?? "all";

  const filtered = visible.filter((e) => {
    if (opts.code && e.code !== opts.code) return false;
    if (opts.supplier && e.supplierCode !== opts.supplier) return false;
    if (fieldFilter !== "all" && !e.changes.some((c) => c.field === fieldFilter)) return false;
    if (opts.direction === "up" && !e.changes.some((c) => c.delta > 0)) return false;
    if (opts.direction === "down" && !e.changes.some((c) => c.delta < 0)) return false;
    if (dayCutoff !== null) {
      const t = Date.parse(e.busyModifiedAt || e.detectedAt);
      if (Number.isFinite(t) && t < dayCutoff) return false;
    }
    if (qLower) {
      const hitName = e.name.toLowerCase().includes(qLower);
      const hitAlias = e.alias.toLowerCase().includes(qLower);
      const hitNote = (e.note ?? "").toLowerCase().includes(qLower);
      const hitSup = (e.supplier ?? "").toLowerCase().includes(qLower);
      if (!hitName && !hitAlias && !hitNote && !hitSup) return false;
    }
    return true;
  });

  const offset = Math.max(0, opts.offset ?? 0);
  const pageSize = Math.max(1, opts.pageSize ?? 50);

  return {
    events: filtered.slice(offset, offset + pageSize),
    total: filtered.length,
    last30DaysCount,
    increasesCount,
    decreasesCount,
    belowCostEventsCount,
  };
}

export async function savePriceEventNote(
  eventId: string,
  note: string,
  username: string,
): Promise<MasterPriceChangeEvent | null> {
  const cleanNote = note.trim().slice(0, 300);
  return serial(async () => {
    const store = await readPriceMonitorStore();
    const idx = store.events.findIndex((e) => e.id === eventId);
    if (idx < 0) return null;
    const next: MasterPriceChangeEvent = {
      ...store.events[idx],
      note: cleanNote || undefined,
      noteUpdatedBy: cleanNote ? username : undefined,
      noteUpdatedAt: cleanNote ? new Date().toISOString() : undefined,
    };
    store.events[idx] = next;
    await writePriceMonitorStore(store);
    return next;
  });
}

/* ---------- Watchlist ---------- */

export async function listWatchlist(includeCost: boolean): Promise<WatchlistEntry[]> {
  const store = await readPriceMonitorStore();
  return includeCost ? store.watchlist : store.watchlist.map(sanitizeWatchlistForViewer);
}

export async function isItemWatched(code: number): Promise<boolean> {
  const store = await readPriceMonitorStore();
  return store.watchlist.some((w) => w.code === code);
}

export async function upsertWatchlistItem(input: {
  code: number;
  addedBy: string;
  /** Pass `undefined` to preserve any existing admin-configured threshold; pass `null` to clear. */
  minMarginPct?: number | null;
  /** Pass `undefined` to preserve any existing admin-configured ceiling; pass `null` to clear. */
  maxCost?: number | null;
  note?: string;
}): Promise<WatchlistEntry> {
  if (!Number.isInteger(input.code) || input.code <= 0) throw new Error("Invalid product code.");
  const hasMinMargin = input.minMarginPct !== undefined;
  const hasMaxCost = input.maxCost !== undefined;
  const parsedMinMargin =
    input.minMarginPct !== undefined && input.minMarginPct !== null && Number.isFinite(input.minMarginPct)
      ? Math.max(0, Math.min(95, Math.round(input.minMarginPct * 10) / 10))
      : null;
  const parsedMaxCost =
    input.maxCost !== undefined && input.maxCost !== null && Number.isFinite(input.maxCost) && input.maxCost > 0
      ? Math.round(input.maxCost * 100) / 100
      : null;
  const note = input.note?.trim().slice(0, 200) || undefined;

  return serial(async () => {
    const store = await readPriceMonitorStore();
    const existing = store.watchlist.find((w) => w.code === input.code);
    const entry: WatchlistEntry = {
      code: input.code,
      addedAt: existing?.addedAt ?? new Date().toISOString(),
      addedBy: existing?.addedBy ?? input.addedBy,
      minMarginPct: hasMinMargin ? parsedMinMargin : (existing?.minMarginPct ?? null),
      maxCost: hasMaxCost ? parsedMaxCost : (existing?.maxCost ?? null),
      note,
    };
    store.watchlist = [entry, ...store.watchlist.filter((w) => w.code !== input.code)].slice(0, 250);
    await writePriceMonitorStore(store);
    return entry;
  });
}

export async function removeWatchlistItem(code: number): Promise<boolean> {
  return serial(async () => {
    const store = await readPriceMonitorStore();
    const before = store.watchlist.length;
    store.watchlist = store.watchlist.filter((w) => w.code !== code);
    if (store.watchlist.length === before) return false;
    await writePriceMonitorStore(store);
    return true;
  });
}

/* ---------- Unified Per-Product Timeline (Chart + History Feed) ---------- */

export interface ChartSeriesPoint {
  /** YYYY-MM-DD */
  date: string;
  list: number | null;
  counter: number | null;
  purchase: number | null;
  loose: number | null;
  source: "grn" | "sale" | "master" | "now";
  detail: string;
}

export interface UnifiedProductTimeline {
  item: ProductPriceHistory["item"];
  latestGrnCost: number | null;
  latestGrnDate: string | null;
  watched: boolean;
  watchlistEntry: WatchlistEntry | null;
  masterEvents: MasterPriceChangeEvent[];
  grnHistory: ProductPriceHistory["grnHistory"];
  salePriceSteps: ProductPriceHistory["salePriceSteps"];
  chartPoints: ChartSeriesPoint[];
}

export async function getUnifiedProductPriceTimeline(
  code: number,
  includeCost: boolean,
): Promise<UnifiedProductTimeline | null> {
  const [tx, store] = await Promise.all([
    getProductTransactionHistory(code, includeCost),
    readPriceMonitorStore(),
  ]);
  if (!tx) return null;

  const rawEvents = store.events.filter((e) => e.code === code);
  const masterEvents = includeCost
    ? rawEvents
    : rawEvents.map(redactEventForViewer).filter((e): e is MasterPriceChangeEvent => e !== null);

  const watchRaw = store.watchlist.find((w) => w.code === code) ?? null;
  const watchlistEntry = watchRaw ? (includeCost ? watchRaw : sanitizeWatchlistForViewer(watchRaw)) : null;

  // Merge all chronological observations by date for a smooth step-line chart.
  type RawEvent = {
    date: string;
    order: number;
    list?: number;
    counter?: number;
    purchase?: number;
    loose?: number;
    source: ChartSeriesPoint["source"];
    detail: string;
  };
  const timeline: RawEvent[] = [];

  for (const s of tx.salePriceSteps) {
    if (!s.date) continue;
    timeline.push({
      date: s.date,
      order: 1,
      list: s.listPrice > 0 ? s.listPrice : undefined,
      source: "sale",
      detail: `Invoice ${s.vchNo || `#${s.vchCode}`} list price`,
    });
  }

  if (includeCost) {
    for (const g of tx.grnHistory) {
      if (!g.date) continue;
      timeline.push({
        date: g.date,
        order: 2,
        purchase: g.rate > 0 ? g.rate : undefined,
        source: "grn",
        detail: `GRN ${g.vchNo || `#${g.vchCode}`}${g.supplier ? ` (${g.supplier})` : ""}`,
      });
    }
  }

  // Master events are stored newest-first; walk oldest-first for the chart.
  const oldestEvents = [...masterEvents].reverse();
  for (const ev of oldestEvents) {
    const dt = (ev.busyModifiedAt || ev.detectedAt).slice(0, 10);
    timeline.push({
      date: dt,
      order: 3,
      list: ev.after.list > 0 ? ev.after.list : undefined,
      counter: ev.after.counter > 0 ? ev.after.counter : undefined,
      purchase: includeCost && ev.after.purchase > 0 ? ev.after.purchase : undefined,
      loose: ev.after.loose > 0 ? ev.after.loose : undefined,
      source: "master",
      detail: `Master edit${ev.busyModifiedBy ? ` by ${ev.busyModifiedBy}` : ""}`,
    });
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  timeline.push({
    date: todayIso,
    order: 4,
    list: tx.item.salePrice > 0 ? tx.item.salePrice : undefined,
    counter: tx.item.wholesalePrice > 0 ? tx.item.wholesalePrice : undefined,
    purchase: includeCost && tx.item.purchasePrice > 0 ? tx.item.purchasePrice : undefined,
    loose: tx.item.loosePrice > 0 ? tx.item.loosePrice : undefined,
    source: "now",
    detail: "Current BUSY master price",
  });

  timeline.sort((a, b) => (a.date !== b.date ? a.date.localeCompare(b.date) : a.order - b.order));

  // Collapse points falling on the same date while carrying forward known levels for continuous step lines.
  const byDate = new Map<string, ChartSeriesPoint>();
  let curList: number | null = null;
  let curCounter: number | null = null;
  let curPurchase: number | null = null;
  let curLoose: number | null = null;

  for (const ev of timeline) {
    if (ev.list !== undefined) curList = ev.list;
    if (ev.counter !== undefined) curCounter = ev.counter;
    if (ev.purchase !== undefined) curPurchase = ev.purchase;
    if (ev.loose !== undefined) curLoose = ev.loose;

    const existing = byDate.get(ev.date);
    byDate.set(ev.date, {
      date: ev.date,
      list: curList,
      counter: curCounter,
      purchase: includeCost ? curPurchase : null,
      loose: curLoose,
      source: ev.source,
      detail: existing ? `${existing.detail} · ${ev.detail}` : ev.detail,
    });
  }

  return {
    item: tx.item,
    latestGrnCost: tx.latestGrnCost,
    latestGrnDate: tx.latestGrnDate,
    watched: Boolean(watchlistEntry),
    watchlistEntry,
    masterEvents,
    grnHistory: tx.grnHistory,
    salePriceSteps: tx.salePriceSteps,
    chartPoints: [...byDate.values()],
  };
}
