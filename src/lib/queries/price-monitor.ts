import "server-only";
import { query, queryMany } from "@/lib/db";
import { likeText } from "./common";
import type { ItemPriceSnapshot } from "@/lib/price-monitor-core";

/**
 * Read-only BUSY SQL queries for Price & Cost Monitoring.
 * Every query is strictly SELECT-only (assertReadOnly) and compatible with both SQL Server
 * and the optional MySQL copy (no OUTER/CROSS APPLY, standard CTEs + window functions).
 */

const STOCK_CTE = `
op AS (SELECT MasterCode1 AS code, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1),
mv AS (SELECT MasterCode1 AS code, SUM(Value1) AS q FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1)`;

/** Whole-unit line filter (same rule as lib/queries/items.ts & lib/queries/customers.ts). */
const WHOLE_UNIT_LINE = `(t.CM3 = 0 OR t.CM2 = 0 OR t.CM3 = t.CM2)`;

export interface LiveSnapshotResult {
  database: string | null;
  maxModifiedAt: string | null;
  items: ItemPriceSnapshot[];
}

/**
 * Reads every product's current BUSY Master1 price levels (List D2, Counter D3, Purchase D4, Loose D21),
 * stock on hand, supplier, and last-modified audit fields from the ACTIVE current financial year.
 */
export async function fetchLiveMasterPriceSnapshot(): Promise<LiveSnapshotResult> {
  const [metaRows, rows] = await queryMany(
    `
    SELECT DB_NAME() AS dbName,
           CONVERT(varchar(23), MAX(ModificationTime), 121) AS maxMod
    FROM Master1
    WHERE MasterType = 6;

    WITH ${STOCK_CTE}
    SELECT i.Code AS code,
           i.Name AS name,
           ISNULL(i.Alias, '') AS alias,
           u.Name AS unit,
           au.Name AS altUnit,
           ISNULL(i.D1, 0) AS conv,
           ISNULL(i.D2, 0) AS salePrice,
           ISNULL(i.D3, 0) AS wholesalePrice,
           ISNULL(i.D4, 0) AS purchasePrice,
           ISNULL(i.D21, 0) AS loosePrice,
           sup.Name AS supplier,
           sup.Code AS supplierCode,
           ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock,
           NULLIF(LTRIM(RTRIM(ISNULL(i.ModifiedBy, ''))), '') AS modifiedBy,
           CASE WHEN i.ModificationTime IS NOT NULL AND i.ModificationTime >= '1901-01-01'
                THEN CONVERT(varchar(23), i.ModificationTime, 126) ELSE NULL END AS modifiedAt
    FROM Master1 i
    LEFT JOIN Master1 u ON u.Code = i.CM1
    LEFT JOIN Master1 au ON au.Code = i.CM2 AND i.CM2 <> i.CM1
    LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
    LEFT JOIN op ON op.code = i.Code
    LEFT JOIN mv ON mv.code = i.Code
    WHERE i.MasterType = 6
    ORDER BY i.Code;`,
    {},
    { fresh: true, database: null },
  );

  const meta = (metaRows?.[0] ?? {}) as { dbName?: string; maxMod?: string | null };
  const items: ItemPriceSnapshot[] = (rows ?? []).map((r) => ({
    code: Number(r.code),
    name: String(r.name ?? ""),
    alias: String(r.alias ?? ""),
    unit: r.unit ? String(r.unit) : null,
    altUnit: r.altUnit ? String(r.altUnit) : null,
    conv: Number(r.conv ?? 0),
    salePrice: Number(r.salePrice ?? 0),
    wholesalePrice: Number(r.wholesalePrice ?? 0),
    purchasePrice: Number(r.purchasePrice ?? 0),
    loosePrice: Number(r.loosePrice ?? 0),
    supplier: r.supplier ? String(r.supplier) : null,
    supplierCode: r.supplierCode ? Number(r.supplierCode) : null,
    stock: Number(r.stock ?? 0),
    modifiedBy: r.modifiedBy ? String(r.modifiedBy) : null,
    modifiedAt: r.modifiedAt ? String(r.modifiedAt) : null,
  }));

  return {
    database: meta.dbName ? String(meta.dbName) : null,
    maxModifiedAt: meta.maxMod ? String(meta.maxMod) : null,
    items,
  };
}

/** Tiny 1-row check (<2ms) to detect whether any item master changed in BUSY before doing a full snapshot scan. */
export async function fetchMasterPriceSignature(): Promise<{ database: string | null; count: number; maxModifiedAt: string | null }> {
  const rows = await query<{ dbName: string | null; cnt: number; maxMod: string | null }>(
    `SELECT DB_NAME() AS dbName, COUNT(*) AS cnt, CONVERT(varchar(23), MAX(ModificationTime), 121) AS maxMod
     FROM Master1 WHERE MasterType = 6`,
    {},
    { fresh: true, database: null },
  );
  const r = rows[0];
  return {
    database: r?.dbName ? String(r.dbName) : null,
    count: Number(r?.cnt ?? 0),
    maxModifiedAt: r?.maxMod ? String(r.maxMod) : null,
  };
}

/* ---------- Engine B1: Cost Drift & Margin Erosion Alerts (Admin) ---------- */

export type DriftSeverity = "loss" | "thin" | "cost_up" | "cost_down";

export interface CostDriftRow {
  code: number;
  name: string;
  alias: string;
  unit: string | null;
  supplier: string | null;
  supplierCode: number | null;
  stock: number;
  masterList: number;
  masterCounter: number;
  masterCost: number;
  latestGrnCost: number | null;
  latestGrnDate: Date | null;
  latestGrnVchCode: number | null;
  latestGrnVchNo: string | null;
  prevGrnCost: number | null;
  prevGrnDate: Date | null;
  /** Effective cost = latest GRN cost if purchased, otherwise BUSY master cost. */
  effectiveCost: number;
  /** Latest GRN minus BUSY Master Cost (positive = BUSY cost is stale/too low). */
  costDrift: number;
  costDriftPct: number | null;
  /** Counter margin % calculated against effectiveCost. */
  effectiveMarginPct: number | null;
  /** List margin % calculated against effectiveCost. */
  listMarginPct: number | null;
  /** Stock valuation gap = stock > 0 ? stock * costDrift : 0 */
  stockGap: number;
  severity: DriftSeverity;
}

export interface CostDriftSummary {
  totalAlerts: number;
  belowCostCount: number;
  thinMarginCount: number;
  costUpCount: number;
  costDownCount: number;
  inStockGapTotal: number;
  rows: CostDriftRow[];
  filteredTotal: number;
}

export async function getCostDriftAlerts(opts: {
  q?: string;
  supplier?: number;
  severity?: "all" | DriftSeverity;
  inStockOnly?: boolean;
  offset?: number;
  pageSize?: number;
} = {}): Promise<CostDriftSummary> {
  const rows = await query<{
    code: number;
    name: string;
    alias: string;
    unit: string | null;
    supplier: string | null;
    supplierCode: number | null;
    stock: number;
    masterList: number;
    masterCounter: number;
    masterCost: number;
    latestGrnCost: number | null;
    latestGrnDate: Date | null;
    latestGrnVchCode: number | null;
    latestGrnVchNo: string | null;
    prevGrnCost: number | null;
    prevGrnDate: Date | null;
  }>(
    `WITH ${STOCK_CTE},
    grn AS (
      SELECT t.MasterCode1 AS code, t.D2 AS rate, t.Date AS dt, t.VchCode AS vchCode,
             LTRIM(RTRIM(ISNULL(h.VchNo, ''))) AS vchNo,
             ROW_NUMBER() OVER (PARTITION BY t.MasterCode1 ORDER BY t.Date DESC, t.VchCode DESC, t.SrNo DESC) AS rn
      FROM Tran2 t
      JOIN Tran1 h ON h.VchCode = t.VchCode
      WHERE t.RecType = 2 AND t.VchType = 2 AND t.D2 > 0.005 AND ${WHOLE_UNIT_LINE}
    ),
    g1 AS (SELECT code, rate, dt, vchCode, vchNo FROM grn WHERE rn = 1),
    g2 AS (SELECT code, rate, dt FROM grn WHERE rn = 2)
    SELECT i.Code AS code, i.Name AS name, ISNULL(i.Alias, '') AS alias, u.Name AS unit,
           sup.Name AS supplier, sup.Code AS supplierCode,
           ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock,
           ISNULL(i.D2, 0) AS masterList, ISNULL(i.D3, 0) AS masterCounter, ISNULL(i.D4, 0) AS masterCost,
           g1.rate AS latestGrnCost, g1.dt AS latestGrnDate, g1.vchCode AS latestGrnVchCode, g1.vchNo AS latestGrnVchNo,
           g2.rate AS prevGrnCost, g2.dt AS prevGrnDate
    FROM Master1 i
    LEFT JOIN Master1 u ON u.Code = i.CM1
    LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
    LEFT JOIN op ON op.code = i.Code
    LEFT JOIN mv ON mv.code = i.Code
    LEFT JOIN g1 ON g1.code = i.Code
    LEFT JOIN g2 ON g2.code = i.Code
    WHERE i.MasterType = 6
      AND (
        (g1.rate IS NOT NULL AND ABS(g1.rate - ISNULL(i.D4, 0)) >= 0.5)
        OR (ISNULL(i.D3, 0) > 0.005 AND ISNULL(g1.rate, ISNULL(i.D4, 0)) > 0.005
            AND (ISNULL(i.D3, 0) <= ISNULL(g1.rate, ISNULL(i.D4, 0)) + 0.005
                 OR ((ISNULL(i.D3, 0) - ISNULL(g1.rate, ISNULL(i.D4, 0))) / ISNULL(i.D3, 0)) < 0.05))
      )`,
  );

  const allAlerts: CostDriftRow[] = [];
  let belowCostCount = 0;
  let thinMarginCount = 0;
  let costUpCount = 0;
  let costDownCount = 0;
  let inStockGapTotal = 0;

  for (const r of rows) {
    const masterList = Number(r.masterList ?? 0);
    const masterCounter = Number(r.masterCounter ?? 0);
    const masterCost = Number(r.masterCost ?? 0);
    const latestGrnCost = r.latestGrnCost !== null && r.latestGrnCost !== undefined ? Number(r.latestGrnCost) : null;
    const prevGrnCost = r.prevGrnCost !== null && r.prevGrnCost !== undefined ? Number(r.prevGrnCost) : null;
    const stock = Number(r.stock ?? 0);
    const effectiveCost = latestGrnCost !== null && latestGrnCost > 0.005 ? latestGrnCost : masterCost;
    const costDrift = latestGrnCost !== null ? Math.round((latestGrnCost - masterCost) * 100) / 100 : 0;
    const costDriftPct =
      latestGrnCost !== null && masterCost > 0.005
        ? Math.round(((latestGrnCost - masterCost) / masterCost) * 1000) / 10
        : null;
    const effectiveMarginPct =
      masterCounter > 0.005 && effectiveCost > 0.005
        ? Math.round(((masterCounter - effectiveCost) / masterCounter) * 1000) / 10
        : null;
    const listMarginPct =
      masterList > 0.005 && effectiveCost > 0.005
        ? Math.round(((masterList - effectiveCost) / masterList) * 1000) / 10
        : null;

    let severity: DriftSeverity;
    if (effectiveMarginPct !== null && effectiveMarginPct <= 0) {
      severity = "loss";
      belowCostCount += 1;
    } else if (effectiveMarginPct !== null && effectiveMarginPct < 5) {
      severity = "thin";
      thinMarginCount += 1;
    } else if (costDrift >= 0.5) {
      severity = "cost_up";
      costUpCount += 1;
    } else if (costDrift <= -0.5) {
      severity = "cost_down";
      costDownCount += 1;
    } else {
      continue;
    }

    const stockGap = stock > 0.0005 && Math.abs(costDrift) >= 0.5 ? Math.round(stock * costDrift * 100) / 100 : 0;
    if (stockGap > 0) inStockGapTotal += stockGap;

    allAlerts.push({
      code: Number(r.code),
      name: String(r.name ?? ""),
      alias: String(r.alias ?? ""),
      unit: r.unit ? String(r.unit) : null,
      supplier: r.supplier ? String(r.supplier) : null,
      supplierCode: r.supplierCode ? Number(r.supplierCode) : null,
      stock,
      masterList,
      masterCounter,
      masterCost,
      latestGrnCost,
      latestGrnDate: r.latestGrnDate ? new Date(r.latestGrnDate) : null,
      latestGrnVchCode: r.latestGrnVchCode ? Number(r.latestGrnVchCode) : null,
      latestGrnVchNo: r.latestGrnVchNo ? String(r.latestGrnVchNo) : null,
      prevGrnCost,
      prevGrnDate: r.prevGrnDate ? new Date(r.prevGrnDate) : null,
      effectiveCost,
      costDrift,
      costDriftPct,
      effectiveMarginPct,
      listMarginPct,
      stockGap,
      severity,
    });
  }

  // Prioritize urgent loss alerts first, then thin margins, then cost rises, then cost drops; tie-break by largest impact.
  const rank: Record<DriftSeverity, number> = { loss: 0, thin: 1, cost_up: 2, cost_down: 3 };
  allAlerts.sort((a, b) => {
    if (rank[a.severity] !== rank[b.severity]) return rank[a.severity] - rank[b.severity];
    const impA = Math.abs(a.stockGap) || Math.abs(a.costDrift);
    const impB = Math.abs(b.stockGap) || Math.abs(b.costDrift);
    if (impB !== impA) return impB - impA;
    return a.name.localeCompare(b.name);
  });

  const qLower = (opts.q ?? "").trim().toLowerCase();
  const filtered = allAlerts.filter((r) => {
    if (opts.severity && opts.severity !== "all" && r.severity !== opts.severity) return false;
    if (opts.supplier && r.supplierCode !== opts.supplier) return false;
    if (opts.inStockOnly && r.stock <= 0.0005) return false;
    if (qLower && !r.name.toLowerCase().includes(qLower) && r.alias.toLowerCase() !== qLower && !r.alias.toLowerCase().includes(qLower)) return false;
    return true;
  });

  const offset = Math.max(0, opts.offset ?? 0);
  const pageSize = Math.max(1, opts.pageSize ?? 50);

  return {
    totalAlerts: allAlerts.length,
    belowCostCount,
    thinMarginCount,
    costUpCount,
    costDownCount,
    inStockGapTotal: Math.round(inStockGapTotal * 100) / 100,
    rows: filtered.slice(offset, offset + pageSize),
    filteredTotal: filtered.length,
  };
}

/* ---------- Engine B2: Historical Invoice & GRN Price Movements (Day-1 History) ---------- */

export type MovementKind = "sale" | "purchase";

export interface HistoricalPriceMovementRow {
  code: number;
  name: string;
  alias: string;
  unit: string | null;
  supplier: string | null;
  supplierCode: number | null;
  kind: MovementKind;
  firstPrice: number;
  firstDate: Date;
  latestPrice: number;
  latestDate: Date;
  minPrice: number;
  maxPrice: number;
  distinctPrices: number;
  delta: number;
  pctChange: number | null;
  currentMasterPrice: number;
  stock: number;
}

export async function getTransactionPriceMovements(opts: {
  includeCost: boolean;
  kind?: "all" | MovementKind;
  direction?: "all" | "up" | "down";
  q?: string;
  supplier?: number;
  offset?: number;
  pageSize?: number;
}): Promise<{ rows: HistoricalPriceMovementRow[]; total: number; saleChangedCount: number; purchaseChangedCount: number }> {
  const effectiveKind = !opts.includeCost ? "sale" : opts.kind ?? "all";
  const wantSale = effectiveKind === "all" || effectiveKind === "sale";
  const wantPurchase = opts.includeCost && (effectiveKind === "all" || effectiveKind === "purchase");

  // Run sale and purchase historical movement aggregations in parallel.
  const [saleRows, purchaseRows] = await Promise.all([
    query<{
      code: number;
      name: string;
      alias: string;
      unit: string | null;
      supplier: string | null;
      supplierCode: number | null;
      firstPrice: number;
      firstDate: Date;
      latestPrice: number;
      latestDate: Date;
      minPrice: number;
      maxPrice: number;
      distinctPrices: number;
      currentMasterPrice: number;
      stock: number;
    }>(
      `WITH ${STOCK_CTE},
      s AS (
        SELECT t.MasterCode1 AS code, ROUND(t.D4, 2) AS p, t.Date AS dt,
               ROW_NUMBER() OVER (PARTITION BY t.MasterCode1 ORDER BY t.Date ASC, t.VchCode ASC, t.SrNo ASC) AS rnAsc,
               ROW_NUMBER() OVER (PARTITION BY t.MasterCode1 ORDER BY t.Date DESC, t.VchCode DESC, t.SrNo DESC) AS rnDesc
        FROM Tran2 t
        WHERE t.RecType = 2 AND t.VchType = 9 AND t.D4 > 0.005 AND ${WHOLE_UNIT_LINE}
      ),
      agg AS (
        SELECT code,
               MIN(p) AS minPrice, MAX(p) AS maxPrice, COUNT(DISTINCT p) AS distinctPrices,
               MAX(CASE WHEN rnAsc = 1 THEN p END) AS firstPrice,
               MAX(CASE WHEN rnAsc = 1 THEN dt END) AS firstDate,
               MAX(CASE WHEN rnDesc = 1 THEN p END) AS latestPrice,
               MAX(CASE WHEN rnDesc = 1 THEN dt END) AS latestDate
        FROM s
        GROUP BY code
        HAVING COUNT(DISTINCT p) > 1
      )
      SELECT i.Code AS code, i.Name AS name, ISNULL(i.Alias, '') AS alias, u.Name AS unit,
             sup.Name AS supplier, sup.Code AS supplierCode,
             agg.firstPrice, agg.firstDate, agg.latestPrice, agg.latestDate,
             agg.minPrice, agg.maxPrice, agg.distinctPrices,
             ISNULL(i.D2, 0) AS currentMasterPrice,
             ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock
      FROM agg
      JOIN Master1 i ON i.Code = agg.code AND i.MasterType = 6
      LEFT JOIN Master1 u ON u.Code = i.CM1
      LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
      LEFT JOIN op ON op.code = i.Code
      LEFT JOIN mv ON mv.code = i.Code`,
    ),
    opts.includeCost
      ? query<{
          code: number;
          name: string;
          alias: string;
          unit: string | null;
          supplier: string | null;
          supplierCode: number | null;
          firstPrice: number;
          firstDate: Date;
          latestPrice: number;
          latestDate: Date;
          minPrice: number;
          maxPrice: number;
          distinctPrices: number;
          currentMasterPrice: number;
          stock: number;
        }>(
          `WITH ${STOCK_CTE},
          p AS (
            SELECT t.MasterCode1 AS code, ROUND(t.D2, 2) AS pr, t.Date AS dt,
                   ROW_NUMBER() OVER (PARTITION BY t.MasterCode1 ORDER BY t.Date ASC, t.VchCode ASC, t.SrNo ASC) AS rnAsc,
                   ROW_NUMBER() OVER (PARTITION BY t.MasterCode1 ORDER BY t.Date DESC, t.VchCode DESC, t.SrNo DESC) AS rnDesc
            FROM Tran2 t
            WHERE t.RecType = 2 AND t.VchType = 2 AND t.D2 > 0.005 AND ${WHOLE_UNIT_LINE}
          ),
          agg AS (
            SELECT code,
                   MIN(pr) AS minPrice, MAX(pr) AS maxPrice, COUNT(DISTINCT pr) AS distinctPrices,
                   MAX(CASE WHEN rnAsc = 1 THEN pr END) AS firstPrice,
                   MAX(CASE WHEN rnAsc = 1 THEN dt END) AS firstDate,
                   MAX(CASE WHEN rnDesc = 1 THEN pr END) AS latestPrice,
                   MAX(CASE WHEN rnDesc = 1 THEN dt END) AS latestDate
            FROM p
            GROUP BY code
            HAVING COUNT(DISTINCT pr) > 1
          )
          SELECT i.Code AS code, i.Name AS name, ISNULL(i.Alias, '') AS alias, u.Name AS unit,
                 sup.Name AS supplier, sup.Code AS supplierCode,
                 agg.firstPrice, agg.firstDate, agg.latestPrice, agg.latestDate,
                 agg.minPrice, agg.maxPrice, agg.distinctPrices,
                 ISNULL(i.D4, 0) AS currentMasterPrice,
                 ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock
          FROM agg
          JOIN Master1 i ON i.Code = agg.code AND i.MasterType = 6
          LEFT JOIN Master1 u ON u.Code = i.CM1
          LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
          LEFT JOIN op ON op.code = i.Code
          LEFT JOIN mv ON mv.code = i.Code`,
        )
      : Promise.resolve([]),
  ]);

  const mapRow = (r: (typeof saleRows)[number], kind: MovementKind): HistoricalPriceMovementRow => {
    const firstPrice = Number(r.firstPrice ?? 0);
    const latestPrice = Number(r.latestPrice ?? 0);
    const delta = Math.round((latestPrice - firstPrice) * 100) / 100;
    const pctChange = firstPrice > 0.005 ? Math.round(((latestPrice - firstPrice) / firstPrice) * 1000) / 10 : null;
    return {
      code: Number(r.code),
      name: String(r.name ?? ""),
      alias: String(r.alias ?? ""),
      unit: r.unit ? String(r.unit) : null,
      supplier: r.supplier ? String(r.supplier) : null,
      supplierCode: r.supplierCode ? Number(r.supplierCode) : null,
      kind,
      firstPrice,
      firstDate: new Date(r.firstDate),
      latestPrice,
      latestDate: new Date(r.latestDate),
      minPrice: Number(r.minPrice ?? 0),
      maxPrice: Number(r.maxPrice ?? 0),
      distinctPrices: Number(r.distinctPrices ?? 0),
      delta,
      pctChange,
      currentMasterPrice: Number(r.currentMasterPrice ?? 0),
      stock: Number(r.stock ?? 0),
    };
  };

  const combined: HistoricalPriceMovementRow[] = [
    ...(wantSale ? saleRows.map((r) => mapRow(r, "sale")) : []),
    ...(wantPurchase ? purchaseRows.map((r) => mapRow(r, "purchase")) : []),
  ];

  const qLower = (opts.q ?? "").trim().toLowerCase();
  const filtered = combined.filter((r) => {
    if (opts.supplier && r.supplierCode !== opts.supplier) return false;
    if (opts.direction === "up" && r.delta <= 0.005) return false;
    if (opts.direction === "down" && r.delta >= -0.005) return false;
    if (qLower && !r.name.toLowerCase().includes(qLower) && r.alias.toLowerCase() !== qLower && !r.alias.toLowerCase().includes(qLower)) return false;
    return true;
  });

  // Sort by latest change date DESC, then largest percentage move DESC.
  filtered.sort((a, b) => {
    const diff = b.latestDate.getTime() - a.latestDate.getTime();
    if (diff !== 0) return diff;
    return Math.abs(b.pctChange ?? 0) - Math.abs(a.pctChange ?? 0);
  });

  const offset = Math.max(0, opts.offset ?? 0);
  const pageSize = Math.max(1, opts.pageSize ?? 50);

  return {
    rows: filtered.slice(offset, offset + pageSize),
    total: filtered.length,
    saleChangedCount: saleRows.length,
    purchaseChangedCount: purchaseRows.length,
  };
}

/* ---------- Engine B3: Per-Product Unified Price & Cost Timeline ---------- */

export interface ProductTimelinePoint {
  date: string; // YYYY-MM-DD
  source: "grn" | "sale" | "master_edit" | "current";
  list?: number | null;
  counter?: number | null;
  purchase?: number | null;
  loose?: number | null;
  vchCode?: number | null;
  vchNo?: string | null;
  party?: string | null;
  by?: string | null;
  note?: string | null;
}

export interface ProductPriceHistory {
  item: {
    code: number;
    name: string;
    alias: string;
    unit: string | null;
    altUnit: string | null;
    conv: number;
    supplier: string | null;
    supplierCode: number | null;
    salePrice: number;
    wholesalePrice: number;
    purchasePrice: number;
    loosePrice: number;
    stock: number;
    modifiedBy: string | null;
    modifiedAt: string | null;
  };
  grnHistory: { date: string; rate: number; qty: number; vchCode: number; vchNo: string; supplier: string | null }[];
  salePriceSteps: { date: string; listPrice: number; avgNetRate: number; vchCode: number; vchNo: string }[];
  latestGrnCost: number | null;
  latestGrnDate: string | null;
}

export async function getProductTransactionHistory(code: number, includeCost: boolean): Promise<ProductPriceHistory | null> {
  const [itemRows, saleRows, grnRows] = await queryMany(
    `
    WITH ${STOCK_CTE}
    SELECT i.Code AS code, i.Name AS name, ISNULL(i.Alias, '') AS alias,
           u.Name AS unit, au.Name AS altUnit, ISNULL(i.D1, 0) AS conv,
           ISNULL(i.D2, 0) AS salePrice, ISNULL(i.D3, 0) AS wholesalePrice,
           ISNULL(i.D4, 0) AS purchasePrice, ISNULL(i.D21, 0) AS loosePrice,
           sup.Name AS supplier, sup.Code AS supplierCode,
           ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock,
           NULLIF(LTRIM(RTRIM(ISNULL(i.ModifiedBy, ''))), '') AS modifiedBy,
           CASE WHEN i.ModificationTime IS NOT NULL AND i.ModificationTime >= '1901-01-01'
                THEN CONVERT(varchar(23), i.ModificationTime, 126) ELSE NULL END AS modifiedAt
    FROM Master1 i
    LEFT JOIN Master1 u ON u.Code = i.CM1
    LEFT JOIN Master1 au ON au.Code = i.CM2 AND i.CM2 <> i.CM1
    LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
    LEFT JOIN op ON op.code = i.Code
    LEFT JOIN mv ON mv.code = i.Code
    WHERE i.Code = @code AND i.MasterType = 6;

    SELECT CONVERT(char(10), t.Date, 23) AS dt,
           ROUND(t.D4, 2) AS listPrice,
           ROUND(t.D2, 2) AS netRate,
           t.VchCode AS vchCode,
           LTRIM(RTRIM(ISNULL(h.VchNo, ''))) AS vchNo
    FROM Tran2 t
    JOIN Tran1 h ON h.VchCode = t.VchCode
    WHERE t.RecType = 2 AND t.VchType = 9 AND t.MasterCode1 = @code AND t.D4 > 0.005 AND ${WHOLE_UNIT_LINE}
    ORDER BY t.Date ASC, t.VchCode ASC, t.SrNo ASC;

    SELECT CONVERT(char(10), t.Date, 23) AS dt,
           ROUND(t.D2, 2) AS rate,
           ABS(t.Value1) AS qty,
           t.VchCode AS vchCode,
           LTRIM(RTRIM(ISNULL(h.VchNo, ''))) AS vchNo,
           p.Name AS supplier
    FROM Tran2 t
    JOIN Tran1 h ON h.VchCode = t.VchCode
    LEFT JOIN Master1 p ON p.Code = h.MasterCode1
    WHERE t.RecType = 2 AND t.VchType = 2 AND t.MasterCode1 = @code AND t.D2 > 0.005 AND ${WHOLE_UNIT_LINE}
    ORDER BY t.Date ASC, t.VchCode ASC, t.SrNo ASC;`,
    { code },
  );

  const rawItem = itemRows?.[0];
  if (!rawItem) return null;

  // Compress sales lines to step changes (keep first point, any point where listPrice changed >= 0.50, and last point).
  const saleSteps: ProductPriceHistory["salePriceSteps"] = [];
  const allSales = saleRows ?? [];
  for (let idx = 0; idx < allSales.length; idx++) {
    const r = allSales[idx];
    const lp = Number(r.listPrice ?? 0);
    const nr = Number(r.netRate ?? 0);
    const dt = String(r.dt ?? "");
    const prev = saleSteps[saleSteps.length - 1];
    const isLast = idx === allSales.length - 1;
    if (!prev || Math.abs(lp - prev.listPrice) >= 0.5 || (isLast && dt !== prev.date)) {
      saleSteps.push({
        date: dt,
        listPrice: lp,
        avgNetRate: nr,
        vchCode: Number(r.vchCode),
        vchNo: String(r.vchNo ?? ""),
      });
    }
  }

  const grnHistory: ProductPriceHistory["grnHistory"] = includeCost
    ? (grnRows ?? []).map((r) => ({
        date: String(r.dt ?? ""),
        rate: Number(r.rate ?? 0),
        qty: Number(r.qty ?? 0),
        vchCode: Number(r.vchCode),
        vchNo: String(r.vchNo ?? ""),
        supplier: r.supplier ? String(r.supplier) : null,
      }))
    : [];

  const lastGrn = grnHistory[grnHistory.length - 1] ?? null;

  return {
    item: {
      code: Number(rawItem.code),
      name: String(rawItem.name ?? ""),
      alias: String(rawItem.alias ?? ""),
      unit: rawItem.unit ? String(rawItem.unit) : null,
      altUnit: rawItem.altUnit ? String(rawItem.altUnit) : null,
      conv: Number(rawItem.conv ?? 0),
      salePrice: Number(rawItem.salePrice ?? 0),
      wholesalePrice: Number(rawItem.wholesalePrice ?? 0),
      purchasePrice: includeCost ? Number(rawItem.purchasePrice ?? 0) : 0,
      loosePrice: Number(rawItem.loosePrice ?? 0),
      supplier: rawItem.supplier ? String(rawItem.supplier) : null,
      supplierCode: rawItem.supplierCode ? Number(rawItem.supplierCode) : null,
      stock: Number(rawItem.stock ?? 0),
      modifiedBy: rawItem.modifiedBy ? String(rawItem.modifiedBy) : null,
      modifiedAt: rawItem.modifiedAt ? String(rawItem.modifiedAt) : null,
    },
    grnHistory,
    salePriceSteps: saleSteps,
    latestGrnCost: lastGrn ? lastGrn.rate : null,
    latestGrnDate: lastGrn ? lastGrn.date : null,
  };
}

/* ---------- Watchlist Live Details & Quick Item Search ---------- */

export interface WatchlistLiveItem {
  code: number;
  name: string;
  alias: string;
  unit: string | null;
  altUnit: string | null;
  conv: number;
  supplier: string | null;
  supplierCode: number | null;
  salePrice: number;
  wholesalePrice: number;
  purchasePrice: number;
  loosePrice: number;
  stock: number;
  latestGrnCost: number | null;
  latestGrnDate: Date | null;
  modifiedBy: string | null;
  modifiedAt: string | null;
}

export async function getWatchlistLiveItems(codes: number[], includeCost: boolean): Promise<Map<number, WatchlistLiveItem>> {
  const cleanCodes = [...new Set(codes.filter((c) => Number.isInteger(c) && c > 0))];
  const map = new Map<number, WatchlistLiveItem>();
  if (!cleanCodes.length) return map;

  // Safe integer list (validated strictly with Number.isInteger && > 0).
  const inList = cleanCodes.join(",");
  const rows = await query<{
    code: number;
    name: string;
    alias: string;
    unit: string | null;
    altUnit: string | null;
    conv: number;
    supplier: string | null;
    supplierCode: number | null;
    salePrice: number;
    wholesalePrice: number;
    purchasePrice: number;
    loosePrice: number;
    stock: number;
    latestGrnCost: number | null;
    latestGrnDate: Date | null;
    modifiedBy: string | null;
    modifiedAt: string | null;
  }>(
    `WITH ${STOCK_CTE},
    grn AS (
      SELECT t.MasterCode1 AS code, t.D2 AS rate, t.Date AS dt,
             ROW_NUMBER() OVER (PARTITION BY t.MasterCode1 ORDER BY t.Date DESC, t.VchCode DESC, t.SrNo DESC) AS rn
      FROM Tran2 t
      WHERE t.RecType = 2 AND t.VchType = 2 AND t.D2 > 0.005 AND ${WHOLE_UNIT_LINE} AND t.MasterCode1 IN (${inList})
    )
    SELECT i.Code AS code, i.Name AS name, ISNULL(i.Alias, '') AS alias,
           u.Name AS unit, au.Name AS altUnit, ISNULL(i.D1, 0) AS conv,
           sup.Name AS supplier, sup.Code AS supplierCode,
           ISNULL(i.D2, 0) AS salePrice, ISNULL(i.D3, 0) AS wholesalePrice,
           ISNULL(i.D4, 0) AS purchasePrice, ISNULL(i.D21, 0) AS loosePrice,
           ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock,
           g.rate AS latestGrnCost, g.dt AS latestGrnDate,
           NULLIF(LTRIM(RTRIM(ISNULL(i.ModifiedBy, ''))), '') AS modifiedBy,
           CASE WHEN i.ModificationTime IS NOT NULL AND i.ModificationTime >= '1901-01-01'
                THEN CONVERT(varchar(23), i.ModificationTime, 126) ELSE NULL END AS modifiedAt
    FROM Master1 i
    LEFT JOIN Master1 u ON u.Code = i.CM1
    LEFT JOIN Master1 au ON au.Code = i.CM2 AND i.CM2 <> i.CM1
    LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
    LEFT JOIN op ON op.code = i.Code
    LEFT JOIN mv ON mv.code = i.Code
    LEFT JOIN grn g ON g.code = i.Code AND g.rn = 1
    WHERE i.MasterType = 6 AND i.Code IN (${inList})`,
  );

  for (const r of rows) {
    map.set(Number(r.code), {
      code: Number(r.code),
      name: String(r.name ?? ""),
      alias: String(r.alias ?? ""),
      unit: r.unit ? String(r.unit) : null,
      altUnit: r.altUnit ? String(r.altUnit) : null,
      conv: Number(r.conv ?? 0),
      supplier: r.supplier ? String(r.supplier) : null,
      supplierCode: r.supplierCode ? Number(r.supplierCode) : null,
      salePrice: Number(r.salePrice ?? 0),
      wholesalePrice: Number(r.wholesalePrice ?? 0),
      purchasePrice: includeCost ? Number(r.purchasePrice ?? 0) : 0,
      loosePrice: Number(r.loosePrice ?? 0),
      stock: Number(r.stock ?? 0),
      latestGrnCost: includeCost && r.latestGrnCost !== null && r.latestGrnCost !== undefined ? Number(r.latestGrnCost) : null,
      latestGrnDate: includeCost && r.latestGrnDate ? new Date(r.latestGrnDate) : null,
      modifiedBy: r.modifiedBy ? String(r.modifiedBy) : null,
      modifiedAt: r.modifiedAt ? String(r.modifiedAt) : null,
    });
  }
  return map;
}

/** Fast autocomplete search for adding products to the Price Monitor watchlist. */
export async function searchItemsForWatchlist(q: string): Promise<{ code: number; name: string; alias: string; unit: string | null; supplier: string | null; salePrice: number; wholesalePrice: number }[]> {
  const clean = q.trim();
  if (!clean) return [];
  const rows = await query<{
    code: number;
    name: string;
    alias: string;
    unit: string | null;
    supplier: string | null;
    salePrice: number;
    wholesalePrice: number;
  }>(
    `SELECT TOP 15 i.Code AS code, i.Name AS name, ISNULL(i.Alias, '') AS alias, u.Name AS unit,
            sup.Name AS supplier, ISNULL(i.D2, 0) AS salePrice, ISNULL(i.D3, 0) AS wholesalePrice
     FROM Master1 i
     LEFT JOIN Master1 u ON u.Code = i.CM1
     LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
     WHERE i.MasterType = 6
       AND (i.Name LIKE '%' + @q + '%' OR i.Alias LIKE '%' + @q + '%')
     ORDER BY CASE WHEN i.Alias = @qExact THEN 0 WHEN i.Name LIKE @q + '%' THEN 1 ELSE 2 END, i.Name ASC`,
    { q: likeText(clean), qExact: clean },
  );
  return rows.map((r) => ({
    code: Number(r.code),
    name: String(r.name ?? ""),
    alias: String(r.alias ?? ""),
    unit: r.unit ? String(r.unit) : null,
    supplier: r.supplier ? String(r.supplier) : null,
    salePrice: Number(r.salePrice ?? 0),
    wholesalePrice: Number(r.wholesalePrice ?? 0),
  }));
}
