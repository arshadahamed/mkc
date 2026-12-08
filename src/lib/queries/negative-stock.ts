import "server-only";
import { query, queryMany } from "@/lib/db";
import { VCH } from "@/lib/busy";
import { getLatestSaleCode } from "@/lib/queries/vouchers";

export interface NegativeStockSaleRow {
  vchCode: number;
  srNo: number;
  vchNo: string;
  seriesCode: number | null;
  series: string | null;
  party: string | null;
  date: Date;
  itemCode: number;
  itemName: string;
  alias: string;
  unit: string | null;
  soldQty: number;
  lineAmount: number;
  currentStock: number;
  /** Approximate stock right before this line (currentStock + soldQty). */
  stockBefore: number;
  /** True when the item was already negative before this sale line; false when this sale pushed it below zero. */
  wasAlreadyNegative: boolean;
}

export interface NegativeStockSummary {
  itemCount: number;
  totalDeficit: number;
}

export interface WorstNegativeItem {
  itemCode: number;
  itemName: string;
  alias: string;
  unit: string | null;
  currentStock: number;
}

export interface DashboardHazardData {
  summary: NegativeStockSummary;
  worstItem: WorstNegativeItem | null;
  incidents: NegativeStockSaleRow[];
  windowDays: number;
  sinceDay: string | null;
  distinctItemsInWindow: number;
  distinctBillsInWindow: number;
}

/**
 * Strictly read-only, SQL Server 2008 R2 & MySQL compatible SQL queries for
 * detecting products sold under or into negative stock.
 *
 * BUSY stock rule (matches `src/lib/queries/items.ts`):
 *   stock = ISNULL(SUM(Tran4.D1), 0) + ISNULL(SUM(Tran2.Value1 WHERE RecType = 2), 0)
 * Sales lines (`Tran1.VchType = 9`, `Tran2.RecType = 2`) record stock-out as negative `Value1`.
 */
export const SQL_NEGATIVE_STOCK_SALES_AFTER = `
WITH sold_lines AS (
  SELECT t.VchCode AS vchCode,
         l.SrNo AS srNo,
         LTRIM(RTRIM(t.VchNo)) AS vchNo,
         t.VchSeriesCode AS seriesCode,
         s.Name AS series,
         a.Name AS party,
         t.Date AS date,
         l.MasterCode1 AS itemCode,
         i.Name AS itemName,
         i.Alias AS alias,
         u.Name AS unit,
         ABS(l.Value1) AS soldQty,
         ABS(l.D5) AS lineAmount
  FROM Tran1 t
  JOIN Tran2 l ON l.VchCode = t.VchCode AND l.RecType = 2
  JOIN Master1 i ON i.Code = l.MasterCode1 AND i.MasterType = 6
  LEFT JOIN Master1 u ON u.Code = i.CM1
  LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
  LEFT JOIN Master1 a ON a.Code = t.MasterCode1
  WHERE t.VchType = ${VCH.SALES} AND t.VchCode > @after AND l.Value1 < 0
),
touched AS (
  SELECT DISTINCT itemCode FROM sold_lines
),
op AS (
  SELECT t4.MasterCode1 AS code, SUM(t4.D1) AS q
  FROM Tran4 t4
  JOIN touched k ON k.itemCode = t4.MasterCode1
  GROUP BY t4.MasterCode1
),
mv AS (
  SELECT t2.MasterCode1 AS code, SUM(t2.Value1) AS q
  FROM Tran2 t2
  JOIN touched k ON k.itemCode = t2.MasterCode1
  WHERE t2.RecType = 2
  GROUP BY t2.MasterCode1
)
SELECT TOP 12
       sl.vchCode, sl.srNo, sl.vchNo, sl.seriesCode, sl.series, sl.party, sl.date,
       sl.itemCode, sl.itemName, sl.alias, sl.unit, sl.soldQty, sl.lineAmount,
       ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS currentStock
FROM sold_lines sl
LEFT JOIN op ON op.code = sl.itemCode
LEFT JOIN mv ON mv.code = sl.itemCode
WHERE (ISNULL(op.q, 0) + ISNULL(mv.q, 0)) < @cutoff
ORDER BY sl.vchCode DESC, sl.srNo ASC`;

export const SQL_NEGATIVE_STOCK_SUMMARY = `
WITH op AS (
  SELECT MasterCode1 AS code, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1
),
mv AS (
  SELECT MasterCode1 AS code, SUM(Value1) AS q FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1
),
neg AS (
  SELECT i.Code AS code, ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock
  FROM Master1 i
  LEFT JOIN op ON op.code = i.Code
  LEFT JOIN mv ON mv.code = i.Code
  WHERE i.MasterType = 6 AND (ISNULL(op.q, 0) + ISNULL(mv.q, 0)) < @cutoff
)
SELECT COUNT(*) AS itemCount, ISNULL(SUM(ABS(stock)), 0) AS totalDeficit
FROM neg`;

export const SQL_RECENT_NEGATIVE_STOCK_SALES = `
WITH op AS (
  SELECT MasterCode1 AS code, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1
),
mv AS (
  SELECT MasterCode1 AS code, SUM(Value1) AS q FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1
),
neg AS (
  SELECT i.Code AS code, i.Name AS name, i.Alias AS alias, u.Name AS unit,
         ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS currentStock
  FROM Master1 i
  LEFT JOIN Master1 u ON u.Code = i.CM1
  LEFT JOIN op ON op.code = i.Code
  LEFT JOIN mv ON mv.code = i.Code
  WHERE i.MasterType = 6 AND (ISNULL(op.q, 0) + ISNULL(mv.q, 0)) < @cutoff
)
SELECT TOP 12
       t.VchCode AS vchCode,
       l.SrNo AS srNo,
       LTRIM(RTRIM(t.VchNo)) AS vchNo,
       t.VchSeriesCode AS seriesCode,
       s.Name AS series,
       a.Name AS party,
       t.Date AS date,
       neg.code AS itemCode,
       neg.name AS itemName,
       neg.alias AS alias,
       neg.unit AS unit,
       ABS(l.Value1) AS soldQty,
       ABS(l.D5) AS lineAmount,
       neg.currentStock AS currentStock
FROM Tran2 l
JOIN neg ON neg.code = l.MasterCode1
JOIN Tran1 t ON t.VchCode = l.VchCode
LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
LEFT JOIN Master1 a ON a.Code = t.MasterCode1
WHERE l.RecType = 2 AND t.VchType = ${VCH.SALES} AND l.Value1 < 0
ORDER BY t.Date DESC, t.VchCode DESC, l.SrNo ASC`;

export const SQL_DASHBOARD_HAZARD_SALES = `
WITH op AS (
  SELECT MasterCode1 AS code, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1
),
mv AS (
  SELECT MasterCode1 AS code, SUM(Value1) AS q FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1
),
neg AS (
  SELECT i.Code AS code, i.Name AS name, i.Alias AS alias, u.Name AS unit,
         ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS currentStock
  FROM Master1 i
  LEFT JOIN Master1 u ON u.Code = i.CM1
  LEFT JOIN op ON op.code = i.Code
  LEFT JOIN mv ON mv.code = i.Code
  WHERE i.MasterType = 6 AND (ISNULL(op.q, 0) + ISNULL(mv.q, 0)) < @cutoff
)
SELECT TOP 20
       t.VchCode AS vchCode,
       l.SrNo AS srNo,
       LTRIM(RTRIM(t.VchNo)) AS vchNo,
       t.VchSeriesCode AS seriesCode,
       s.Name AS series,
       a.Name AS party,
       t.Date AS date,
       neg.code AS itemCode,
       neg.name AS itemName,
       neg.alias AS alias,
       neg.unit AS unit,
       ABS(l.Value1) AS soldQty,
       ABS(l.D5) AS lineAmount,
       neg.currentStock AS currentStock
FROM Tran2 l
JOIN neg ON neg.code = l.MasterCode1
JOIN Tran1 t ON t.VchCode = l.VchCode
LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
LEFT JOIN Master1 a ON a.Code = t.MasterCode1
WHERE l.RecType = 2 AND t.VchType = ${VCH.SALES} AND l.Value1 < 0
  AND (@fromDate IS NULL OR t.Date >= CAST(@fromDate AS datetime))
ORDER BY t.Date DESC, t.VchCode DESC, l.SrNo ASC`;

/**
 * Single-pass batch for the Dashboard Hazard Zone: computes negative stock once into `@neg`
 * and returns (0) summary count/deficit, (1) worst negative SKU, and (2) top 20 recent hazard sales
 * in ONE round-trip instead of 3 separate full Tran2 scans (~3x faster cold load).
 */
export const SQL_DASHBOARD_HAZARD_BATCH = `
DECLARE @neg TABLE (
  code int PRIMARY KEY,
  name nvarchar(200),
  alias nvarchar(60),
  unit nvarchar(40),
  currentStock float
);
WITH op AS (
  SELECT MasterCode1 AS code, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1
),
mv AS (
  SELECT MasterCode1 AS code, SUM(Value1) AS q FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1
)
INSERT @neg (code, name, alias, unit, currentStock)
SELECT i.Code, i.Name, ISNULL(i.Alias, ''), u.Name, ISNULL(op.q, 0) + ISNULL(mv.q, 0)
FROM Master1 i
LEFT JOIN Master1 u ON u.Code = i.CM1
LEFT JOIN op ON op.code = i.Code
LEFT JOIN mv ON mv.code = i.Code
WHERE i.MasterType = 6 AND (ISNULL(op.q, 0) + ISNULL(mv.q, 0)) < @cutoff;

SELECT COUNT(*) AS itemCount, ISNULL(SUM(ABS(currentStock)), 0) AS totalDeficit FROM @neg;

SELECT TOP 1 code AS itemCode, name AS itemName, alias, unit, currentStock
FROM @neg
ORDER BY currentStock ASC;

SELECT TOP 20
       t.VchCode AS vchCode,
       l.SrNo AS srNo,
       LTRIM(RTRIM(t.VchNo)) AS vchNo,
       t.VchSeriesCode AS seriesCode,
       s.Name AS series,
       a.Name AS party,
       t.Date AS date,
       neg.code AS itemCode,
       neg.name AS itemName,
       neg.alias AS alias,
       neg.unit AS unit,
       ABS(l.Value1) AS soldQty,
       ABS(l.D5) AS lineAmount,
       neg.currentStock AS currentStock
FROM Tran2 l
JOIN @neg neg ON neg.code = l.MasterCode1
JOIN Tran1 t ON t.VchCode = l.VchCode
LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
LEFT JOIN Master1 a ON a.Code = t.MasterCode1
WHERE l.RecType = 2 AND t.VchType = ${VCH.SALES} AND l.Value1 < 0
  AND (@fromDate IS NULL OR t.Date >= CAST(@fromDate AS datetime))
ORDER BY t.Date DESC, t.VchCode DESC, l.SrNo ASC;`;

function cutoffFor(minDeficit: number): number {
  const safe = Number.isFinite(minDeficit) && minDeficit > 0 ? minDeficit : 0;
  return -(safe + 0.0005);
}

function hydrateRow(r: Record<string, unknown>): NegativeStockSaleRow {
  const soldQty = Number(r.soldQty ?? 0);
  const currentStock = Number(r.currentStock ?? 0);
  const stockBefore = Math.round((currentStock + soldQty) * 1000) / 1000;
  return {
    vchCode: Number(r.vchCode),
    srNo: Number(r.srNo ?? 0),
    vchNo: String(r.vchNo ?? "").trim(),
    seriesCode: r.seriesCode === null || r.seriesCode === undefined ? null : Number(r.seriesCode),
    series: r.series ? String(r.series) : null,
    party: r.party ? String(r.party) : null,
    date: r.date instanceof Date ? r.date : new Date(String(r.date)),
    itemCode: Number(r.itemCode),
    itemName: String(r.itemName ?? "").trim(),
    alias: String(r.alias ?? "").trim(),
    unit: r.unit ? String(r.unit).trim() : null,
    soldQty,
    lineAmount: Number(r.lineAmount ?? 0),
    currentStock,
    stockBefore,
    wasAlreadyNegative: stockBefore < -0.0005,
  };
}

/**
 * Checks newly posted Sales invoices (`VchCode > afterCode`) for any product lines
 * whose current BUSY stock sits below `-minDeficit`.
 * Fast path: only checks `MAX(VchCode)` when no new sale has been posted.
 */
export async function getNegativeStockSalesAfter(
  afterCode: number,
  minDeficit = 0,
): Promise<{ latestCode: number; alerts: NegativeStockSaleRow[] }> {
  const latestCode = await getLatestSaleCode();
  if (latestCode <= afterCode) return { latestCode, alerts: [] };

  const rows = await query<Record<string, unknown>>(
    SQL_NEGATIVE_STOCK_SALES_AFTER,
    { after: afterCode, cutoff: cutoffFor(minDeficit) },
    { fresh: true, database: null },
  );

  const list = rows.map(hydrateRow);
  // Chronological order so alerts stack naturally oldest -> newest.
  list.reverse();
  return { latestCode, alerts: list };
}

/** Current count of products sitting below `-minDeficit` (active year by default, or current request FY when `followActiveFy` is true). */
export async function getNegativeStockSummary(
  minDeficit = 0,
  followActiveFy = false,
): Promise<NegativeStockSummary> {
  const rows = await query<{ itemCount: number; totalDeficit: number }>(
    SQL_NEGATIVE_STOCK_SUMMARY,
    { cutoff: cutoffFor(minDeficit) },
    followActiveFy ? undefined : { database: null },
  );
  return {
    itemCount: Number(rows[0]?.itemCount ?? 0),
    totalDeficit: Number(rows[0]?.totalDeficit ?? 0),
  };
}

/** Latest sales invoice lines for items that currently sit in negative stock (for Settings audit view). */
export async function getRecentNegativeStockSales(minDeficit = 0): Promise<NegativeStockSaleRow[]> {
  const rows = await query<Record<string, unknown>>(
    SQL_RECENT_NEGATIVE_STOCK_SALES,
    { cutoff: cutoffFor(minDeficit) },
    { database: null },
  );
  return rows.map(hydrateRow);
}

/**
 * Full dataset for the Dashboard's dedicated Negative Stock Hazard Warning Zone.
 * Computes lookback from `refDay` (BUSY's latest voucher date) and follows whichever
 * financial year the Dashboard is currently viewing (`followActiveFy = true` by default).
 */
export async function getDashboardNegativeStockHazard(
  minDeficit = 0,
  windowDays = 7,
  refDay?: string,
  followActiveFy = true,
): Promise<DashboardHazardData> {
  const cutoff = cutoffFor(minDeficit);
  let sinceDay: string | null = null;
  if (windowDays > 0 && refDay && /^\d{4}-\d{2}-\d{2}$/.test(refDay)) {
    const refMs = Date.parse(`${refDay}T00:00:00Z`);
    const backDays = Math.max(0, windowDays - 1);
    sinceDay = new Date(refMs - backDays * 86_400_000).toISOString().slice(0, 10);
  }

  const dbOpt = followActiveFy ? undefined : { database: null };
  const [summaryRows, worstRows, incidentRows] = await queryMany(
    SQL_DASHBOARD_HAZARD_BATCH,
    { cutoff, fromDate: sinceDay },
    dbOpt,
  );
  const summary: NegativeStockSummary = {
    itemCount: Number(summaryRows?.[0]?.itemCount ?? 0),
    totalDeficit: Number(summaryRows?.[0]?.totalDeficit ?? 0),
  };

  const incidents = incidentRows.map(hydrateRow);
  const w = worstRows[0];
  const worstItem: WorstNegativeItem | null = w
    ? {
        itemCode: Number(w.itemCode),
        itemName: String(w.itemName ?? "").trim(),
        alias: String(w.alias ?? "").trim(),
        unit: w.unit ? String(w.unit).trim() : null,
        currentStock: Number(w.currentStock ?? 0),
      }
    : null;

  const distinctItemsInWindow = new Set(incidents.map((r) => r.itemCode)).size;
  const distinctBillsInWindow = new Set(incidents.map((r) => r.vchCode)).size;

  return {
    summary,
    worstItem,
    incidents,
    windowDays,
    sinceDay,
    distinctItemsInWindow,
    distinctBillsInWindow,
  };
}
