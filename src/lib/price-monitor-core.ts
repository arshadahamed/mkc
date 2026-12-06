/**
 * Pure Price & Cost Monitor types, snapshot diff engine, margin/stock impact calculator,
 * and viewer redaction helpers. Zero Node/DB imports so it can be shared safely and unit-tested in isolation.
 */

export type PriceField = "list" | "counter" | "purchase" | "loose";

export type PriceFlag =
  | "below_cost"
  | "thin_margin"
  | "cost_spike"
  | "cost_drop"
  | "price_increase"
  | "price_drop";

export type ScanTrigger = "startup" | "auto" | "manual";

export interface ItemPriceSnapshot {
  code: number;
  name: string;
  alias: string;
  unit: string | null;
  altUnit: string | null;
  conv: number;
  supplier: string | null;
  supplierCode: number | null;
  /** List price (MRP), BUSY Master1.D2 */
  salePrice: number;
  /** Counter retail price, BUSY Master1.D3 */
  wholesalePrice: number;
  /** Purchase cost, BUSY Master1.D4 */
  purchasePrice: number;
  /** Loose price per alternate unit, BUSY Master1.D21 */
  loosePrice: number;
  stock: number;
  modifiedBy: string | null;
  modifiedAt: string | null;
}

export interface PriceFieldChange {
  field: PriceField;
  oldValue: number;
  newValue: number;
  delta: number;
  pctChange: number | null;
}

export interface PriceLevelValues {
  list: number;
  counter: number;
  purchase: number;
  loose: number;
}

export interface MasterPriceChangeEvent {
  id: string;
  detectedAt: string;
  busyModifiedAt: string | null;
  busyModifiedBy: string | null;
  trigger: ScanTrigger;
  code: number;
  name: string;
  alias: string;
  unit: string | null;
  altUnit: string | null;
  conv: number;
  supplier: string | null;
  supplierCode: number | null;
  stockAtChange: number;
  changes: PriceFieldChange[];
  before: PriceLevelValues;
  after: PriceLevelValues;
  marginBefore: { counter: number | null; list: number | null };
  marginAfter: { counter: number | null; list: number | null };
  /** Stock on hand × purchase cost delta (only when stock > 0 and cost changed). */
  stockCostImpact: number | null;
  /** Stock on hand × counter price delta (only when stock > 0 and counter changed). */
  stockCounterImpact: number | null;
  flags: PriceFlag[];
  note?: string;
  noteUpdatedBy?: string;
  noteUpdatedAt?: string;
}

export interface WatchlistEntry {
  code: number;
  addedAt: string;
  addedBy: string;
  /** Alert if counter margin over cost drops below this percentage. */
  minMarginPct: number | null;
  /** Alert if purchase cost or latest GRN rises above this amount. */
  maxCost: number | null;
  note?: string;
}

export interface PriceMonitorStore {
  version: 1;
  database: string | null;
  baselineCapturedAt: string | null;
  lastScanAt: string | null;
  lastScanDurationMs: number | null;
  lastScanTrigger: ScanTrigger | null;
  lastMasterModAt: string | null;
  scanCount: number;
  trackedItemsCount: number;
  snapshot: Record<string, ItemPriceSnapshot>;
  events: MasterPriceChangeEvent[];
  watchlist: WatchlistEntry[];
}

export const PRICE_EPS = 0.005;
export const MAX_PRICE_EVENTS = 5000;

export function emptyPriceMonitorStore(): PriceMonitorStore {
  return {
    version: 1,
    database: null,
    baselineCapturedAt: null,
    lastScanAt: null,
    lastScanDurationMs: null,
    lastScanTrigger: null,
    lastMasterModAt: null,
    scanCount: 0,
    trackedItemsCount: 0,
    snapshot: {},
    events: [],
    watchlist: [],
  };
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Gross margin % over selling price: (sell - cost) / sell * 100. Matches lib/units.ts marginPct. */
export function calcMarginPct(sell: number, cost: number): number | null {
  if (!Number.isFinite(sell) || !Number.isFinite(cost) || sell <= PRICE_EPS || cost <= PRICE_EPS) return null;
  return Math.round(((sell - cost) / sell) * 1000) / 10;
}

export function calcPctChange(oldValue: number, newValue: number): number | null {
  if (!Number.isFinite(oldValue) || !Number.isFinite(newValue) || Math.abs(oldValue) < PRICE_EPS) return null;
  return Math.round(((newValue - oldValue) / oldValue) * 1000) / 10;
}

export function computeChangeFlags(
  changes: PriceFieldChange[],
  after: PriceLevelValues,
  marginAfter: { counter: number | null; list: number | null },
): PriceFlag[] {
  const flags: PriceFlag[] = [];
  const hasCost = after.purchase > PRICE_EPS;
  const counterBelowCost = hasCost && after.counter > PRICE_EPS && after.counter <= after.purchase + PRICE_EPS;
  const listBelowCost = hasCost && after.list > PRICE_EPS && after.list <= after.purchase + PRICE_EPS;

  if (counterBelowCost || listBelowCost) {
    flags.push("below_cost");
  } else if (marginAfter.counter !== null && marginAfter.counter < 5) {
    flags.push("thin_margin");
  }

  const purchaseChange = changes.find((c) => c.field === "purchase");
  if (purchaseChange) {
    if (purchaseChange.delta > 0 && (purchaseChange.pctChange === null || purchaseChange.pctChange >= 5)) {
      flags.push("cost_spike");
    } else if (purchaseChange.delta < 0 && (purchaseChange.pctChange === null || purchaseChange.pctChange <= -5)) {
      flags.push("cost_drop");
    }
  }

  const sellingChanges = changes.filter((c) => c.field !== "purchase");
  if (sellingChanges.some((c) => c.delta > 0)) flags.push("price_increase");
  if (sellingChanges.some((c) => c.delta < 0)) flags.push("price_drop");

  return flags;
}

export interface DiffResult {
  nextSnapshot: Record<string, ItemPriceSnapshot>;
  newEvents: MasterPriceChangeEvent[];
  newItemsCount: number;
  removedItemsCount: number;
}

/**
 * Compares the previously saved BUSY Master1 price snapshot with the live items list.
 * Produces immutable MasterPriceChangeEvent entries for every item whose List, Counter, Purchase, or Loose price changed.
 */
export function diffPriceSnapshots(
  prevSnapshot: Record<string, ItemPriceSnapshot>,
  currentItems: ItemPriceSnapshot[],
  meta: {
    detectedAt: string;
    trigger: ScanTrigger;
    makeId: () => string;
  },
): DiffResult {
  const nextSnapshot: Record<string, ItemPriceSnapshot> = {};
  const newEvents: MasterPriceChangeEvent[] = [];
  let newItemsCount = 0;

  for (const cur of currentItems) {
    const key = String(cur.code);
    nextSnapshot[key] = cur;
    const prev = prevSnapshot[key];
    if (!prev) {
      newItemsCount += 1;
      continue;
    }

    const pairs: [PriceField, number, number][] = [
      ["list", Number(prev.salePrice || 0), Number(cur.salePrice || 0)],
      ["counter", Number(prev.wholesalePrice || 0), Number(cur.wholesalePrice || 0)],
      ["purchase", Number(prev.purchasePrice || 0), Number(cur.purchasePrice || 0)],
      ["loose", Number(prev.loosePrice || 0), Number(cur.loosePrice || 0)],
    ];

    const changes: PriceFieldChange[] = [];
    for (const [field, oldValue, newValue] of pairs) {
      if (Math.abs(newValue - oldValue) >= PRICE_EPS) {
        changes.push({
          field,
          oldValue: round2(oldValue),
          newValue: round2(newValue),
          delta: round2(newValue - oldValue),
          pctChange: calcPctChange(oldValue, newValue),
        });
      }
    }

    if (changes.length === 0) continue;

    const before: PriceLevelValues = {
      list: round2(Number(prev.salePrice || 0)),
      counter: round2(Number(prev.wholesalePrice || 0)),
      purchase: round2(Number(prev.purchasePrice || 0)),
      loose: round2(Number(prev.loosePrice || 0)),
    };
    const after: PriceLevelValues = {
      list: round2(Number(cur.salePrice || 0)),
      counter: round2(Number(cur.wholesalePrice || 0)),
      purchase: round2(Number(cur.purchasePrice || 0)),
      loose: round2(Number(cur.loosePrice || 0)),
    };
    const marginBefore = {
      counter: calcMarginPct(before.counter, before.purchase),
      list: calcMarginPct(before.list, before.purchase),
    };
    const marginAfter = {
      counter: calcMarginPct(after.counter, after.purchase),
      list: calcMarginPct(after.list, after.purchase),
    };

    const stock = Number(cur.stock || 0);
    const purchaseDiff = changes.find((c) => c.field === "purchase");
    const counterDiff = changes.find((c) => c.field === "counter");
    const stockCostImpact = purchaseDiff && stock > 0.0005 ? round2(stock * purchaseDiff.delta) : null;
    const stockCounterImpact = counterDiff && stock > 0.0005 ? round2(stock * counterDiff.delta) : null;

    newEvents.push({
      id: meta.makeId(),
      detectedAt: meta.detectedAt,
      busyModifiedAt: cur.modifiedAt,
      busyModifiedBy: cur.modifiedBy,
      trigger: meta.trigger,
      code: cur.code,
      name: cur.name,
      alias: cur.alias,
      unit: cur.unit,
      altUnit: cur.altUnit,
      conv: cur.conv,
      supplier: cur.supplier,
      supplierCode: cur.supplierCode,
      stockAtChange: round2(stock),
      changes,
      before,
      after,
      marginBefore,
      marginAfter,
      stockCostImpact,
      stockCounterImpact,
      flags: computeChangeFlags(changes, after, marginAfter),
    });
  }

  let removedItemsCount = 0;
  for (const key of Object.keys(prevSnapshot)) {
    if (!Object.hasOwn(nextSnapshot, key)) removedItemsCount += 1;
  }

  // Sort newly detected events by BUSY modification time (newest first), then name.
  newEvents.sort((a, b) => {
    const ta = a.busyModifiedAt ? Date.parse(a.busyModifiedAt) : 0;
    const tb = b.busyModifiedAt ? Date.parse(b.busyModifiedAt) : 0;
    if (tb !== ta) return tb - ta;
    return a.name.localeCompare(b.name);
  });

  return { nextSnapshot, newEvents, newItemsCount, removedItemsCount };
}

const COST_FLAGS = new Set<PriceFlag>(["below_cost", "thin_margin", "cost_spike", "cost_drop"]);

/**
 * Strips all purchase-cost and margin information from a change event for non-admin viewers.
 * Returns null if the event only modified purchase cost (so viewers never learn a cost edit happened).
 */
export function redactEventForViewer(event: MasterPriceChangeEvent): MasterPriceChangeEvent | null {
  const sellingChanges = event.changes.filter((c) => c.field !== "purchase");
  if (sellingChanges.length === 0) return null;
  return {
    ...event,
    changes: sellingChanges,
    before: { ...event.before, purchase: 0 },
    after: { ...event.after, purchase: 0 },
    marginBefore: { counter: null, list: null },
    marginAfter: { counter: null, list: null },
    stockCostImpact: null,
    flags: event.flags.filter((f) => !COST_FLAGS.has(f)),
  };
}

export function sanitizeWatchlistForViewer(entry: WatchlistEntry): WatchlistEntry {
  return {
    ...entry,
    minMarginPct: null,
    maxCost: null,
  };
}
