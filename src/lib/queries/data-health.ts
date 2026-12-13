import "server-only";
import { queryMany } from "@/lib/db";
import { conversionLooksInverted } from "@/lib/units";

/**
 * Strictly read-only BUSY Master Data Hygiene & Stock Integrity Diagnostics.
 * Runs 8 targeted SELECT checks under READ UNCOMMITTED (SQL Server 2008 R2+ & MySQL 8 compatible)
 * to surface deactivated items, below-cost pricing, missing purchase costs, negative stock,
 * unit conversion anomalies, unassigned suppliers, zero-price active items, and unadjusted customer credits.
 */

export interface HygieneItemRow {
  code: number;
  name: string;
  alias: string;
  unit: string | null;
  altUnit: string | null;
  conv: number;
  salePrice: number;
  wholesalePrice: number;
  purchasePrice: number;
  supplier: string | null;
  stock: number;
  deactivated: boolean;
  blocked: boolean;
  modifiedBy: string | null;
  modifiedAt: Date | null;
  lastSale: Date | null;
}

export interface UnadjustedCreditRow {
  code: number;
  name: string;
  town: string | null;
  debitPending: number;
  creditPending: number;
  openBills: number;
  unadjustedRefs: number;
}

export interface BusyDataHealthReport {
  score: number;
  grade: string;
  tone: "good" | "watch" | "act";
  summary: {
    totalItems: number;
    deactivatedCount: number;
    blockedCount: number;
    belowCostCount: number;
    missingCostCount: number;
    negativeStockCount: number;
    negativeStockUnits: number;
    missingSupplierCount: number;
    zeroPriceActiveCount: number;
    invertedUnitCount: number;
    unadjustedCustomerCount: number;
    unadjustedCreditTotal: number;
    totalIssues: number;
  };
  deactivated: HygieneItemRow[];
  belowCost: HygieneItemRow[];
  missingCost: HygieneItemRow[];
  negativeStock: HygieneItemRow[];
  missingSupplier: HygieneItemRow[];
  zeroPriceActive: HygieneItemRow[];
  invertedUnits: HygieneItemRow[];
  unadjustedCredits: UnadjustedCreditRow[];
}

const ITEM_STOCK_CTE = `
op AS (SELECT MasterCode1 AS code, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1),
mv AS (
  SELECT MasterCode1 AS code,
         SUM(Value1) AS q,
         MAX(CASE WHEN VchType = 9 THEN Date END) AS lastSale
  FROM Tran2
  WHERE RecType = 2
  GROUP BY MasterCode1
),
base AS (
  SELECT i.Code AS code,
         i.Name AS name,
         ISNULL(i.Alias, '') AS alias,
         u.Name AS unit,
         au.Name AS altUnit,
         ISNULL(i.D1, 0) AS conv,
         ISNULL(i.D2, 0) AS salePrice,
         ISNULL(i.D3, 0) AS wholesalePrice,
         ISNULL(i.D4, 0) AS purchasePrice,
         sup.Name AS supplier,
         i.CM9 AS supplierCode,
         i.CM1 AS unitCode,
         i.CM2 AS altUnitCode,
         ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock,
         CAST(ISNULL(i.DeactiveMaster, 0) AS bit) AS deactivated,
         CAST(ISNULL(i.BlockedMaster, 0) AS bit) AS blocked,
         NULLIF(i.ModifiedBy, '') AS modifiedBy,
         i.ModificationTime AS modifiedAt,
         mv.lastSale
  FROM Master1 i
  LEFT JOIN Master1 u ON u.Code = i.CM1
  LEFT JOIN Master1 au ON au.Code = i.CM2 AND i.CM2 <> i.CM1
  LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
  LEFT JOIN op ON op.code = i.Code
  LEFT JOIN mv ON mv.code = i.Code
  WHERE i.MasterType = 6
)`;

export const SQL_DATA_HEALTH_ITEMS = `
WITH ${ITEM_STOCK_CTE}
SELECT
  COUNT(*) AS totalItems,
  ISNULL(SUM(CASE WHEN deactivated = 1 THEN 1 ELSE 0 END), 0) AS deactivatedCount,
  ISNULL(SUM(CASE WHEN blocked = 1 THEN 1 ELSE 0 END), 0) AS blockedCount,
  ISNULL(SUM(CASE WHEN deactivated = 0 AND blocked = 0 AND purchasePrice > 0 AND ((wholesalePrice > 0 AND wholesalePrice < purchasePrice - 0.005) OR (salePrice > 0 AND salePrice < purchasePrice - 0.005)) THEN 1 ELSE 0 END), 0) AS belowCostCount,
  ISNULL(SUM(CASE WHEN deactivated = 0 AND blocked = 0 AND purchasePrice <= 0 AND (salePrice > 0 OR wholesalePrice > 0) THEN 1 ELSE 0 END), 0) AS missingCostCount,
  ISNULL(SUM(CASE WHEN stock < -0.005 THEN 1 ELSE 0 END), 0) AS negativeStockCount,
  ISNULL(SUM(CASE WHEN stock < -0.005 THEN -stock ELSE 0 END), 0) AS negativeStockUnits,
  ISNULL(SUM(CASE WHEN deactivated = 0 AND blocked = 0 AND supplierCode = 0 AND (salePrice > 0 OR wholesalePrice > 0 OR ABS(stock) > 0.005) THEN 1 ELSE 0 END), 0) AS missingSupplierCount,
  ISNULL(SUM(CASE WHEN deactivated = 0 AND blocked = 0 AND salePrice <= 0 AND wholesalePrice <= 0 AND (ABS(stock) > 0.005 OR lastSale IS NOT NULL) THEN 1 ELSE 0 END), 0) AS zeroPriceActiveCount
FROM base;

WITH ${ITEM_STOCK_CTE}
SELECT TOP (100) code, name, alias, unit, altUnit, conv, salePrice, wholesalePrice, purchasePrice, supplier, stock, deactivated, blocked, modifiedBy, modifiedAt, lastSale
FROM base
WHERE deactivated = 1 OR blocked = 1
ORDER BY lastSale DESC, name ASC;

WITH ${ITEM_STOCK_CTE}
SELECT TOP (100) code, name, alias, unit, altUnit, conv, salePrice, wholesalePrice, purchasePrice, supplier, stock, deactivated, blocked, modifiedBy, modifiedAt, lastSale
FROM base
WHERE deactivated = 0 AND blocked = 0
  AND purchasePrice > 0
  AND ((wholesalePrice > 0 AND wholesalePrice < purchasePrice - 0.005) OR (salePrice > 0 AND salePrice < purchasePrice - 0.005))
ORDER BY (purchasePrice - CASE WHEN wholesalePrice > 0 THEN wholesalePrice ELSE salePrice END) DESC, name ASC;

WITH ${ITEM_STOCK_CTE}
SELECT TOP (120) code, name, alias, unit, altUnit, conv, salePrice, wholesalePrice, purchasePrice, supplier, stock, deactivated, blocked, modifiedBy, modifiedAt, lastSale
FROM base
WHERE deactivated = 0 AND blocked = 0
  AND purchasePrice <= 0 AND (salePrice > 0 OR wholesalePrice > 0)
ORDER BY lastSale DESC, stock DESC, name ASC;

WITH ${ITEM_STOCK_CTE}
SELECT TOP (120) code, name, alias, unit, altUnit, conv, salePrice, wholesalePrice, purchasePrice, supplier, stock, deactivated, blocked, modifiedBy, modifiedAt, lastSale
FROM base
WHERE stock < -0.005
ORDER BY stock ASC, lastSale DESC;

WITH ${ITEM_STOCK_CTE}
SELECT TOP (100) code, name, alias, unit, altUnit, conv, salePrice, wholesalePrice, purchasePrice, supplier, stock, deactivated, blocked, modifiedBy, modifiedAt, lastSale
FROM base
WHERE deactivated = 0 AND blocked = 0
  AND supplierCode = 0
  AND (salePrice > 0 OR wholesalePrice > 0 OR ABS(stock) > 0.005)
ORDER BY lastSale DESC, name ASC;

WITH ${ITEM_STOCK_CTE}
SELECT TOP (100) code, name, alias, unit, altUnit, conv, salePrice, wholesalePrice, purchasePrice, supplier, stock, deactivated, blocked, modifiedBy, modifiedAt, lastSale
FROM base
WHERE deactivated = 0 AND blocked = 0
  AND salePrice <= 0 AND wholesalePrice <= 0
  AND (ABS(stock) > 0.005 OR lastSale IS NOT NULL)
ORDER BY lastSale DESC, ABS(stock) DESC;

WITH ${ITEM_STOCK_CTE}
SELECT TOP (150) code, name, alias, unit, altUnit, conv, salePrice, wholesalePrice, purchasePrice, supplier, stock, deactivated, blocked, modifiedBy, modifiedAt, lastSale
FROM base
WHERE deactivated = 0 AND blocked = 0
  AND altUnitCode <> 0 AND altUnitCode <> unitCode
ORDER BY name ASC;
`;

export const SQL_DATA_HEALTH_CREDITS = `
WITH grp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = 116
  UNION ALL
  SELECT m.Code FROM Master1 m JOIN grp ON m.ParentGrp = grp.Code WHERE m.MasterType = 1
),
refs AS (
  SELECT MasterCode1 AS code, RefCode, SUM(Value1) AS pending
  FROM Tran3
  GROUP BY MasterCode1, RefCode
  HAVING ABS(SUM(Value1)) >= 0.005
),
agg AS (
  SELECT r.code,
         ISNULL(SUM(CASE WHEN r.pending < 0 THEN -r.pending ELSE 0 END), 0) AS debitPending,
         ISNULL(SUM(CASE WHEN r.pending > 0 THEN r.pending ELSE 0 END), 0) AS creditPending,
         ISNULL(SUM(CASE WHEN r.pending < 0 THEN 1 ELSE 0 END), 0) AS openBills,
         ISNULL(SUM(CASE WHEN r.pending > 0 THEN 1 ELSE 0 END), 0) AS unadjustedRefs
  FROM refs r
  JOIN Master1 a ON a.Code = r.code
  WHERE a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM grp)
  GROUP BY r.code
)
SELECT TOP (100) a.Code AS code,
       a.Name AS name,
       NULLIF(LTRIM(RTRIM(ISNULL(ad.Address1, ''))), '') AS town,
       agg.debitPending,
       agg.creditPending,
       agg.openBills,
       agg.unadjustedRefs
FROM agg
JOIN Master1 a ON a.Code = agg.code
LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
WHERE agg.creditPending >= 1
ORDER BY agg.creditPending DESC;
`;

function mapItem(r: Record<string, unknown>): HygieneItemRow {
  return {
    code: Number(r.code),
    name: String(r.name ?? ""),
    alias: String(r.alias ?? ""),
    unit: r.unit ? String(r.unit) : null,
    altUnit: r.altUnit ? String(r.altUnit) : null,
    conv: Number(r.conv ?? 0),
    salePrice: Number(r.salePrice ?? 0),
    wholesalePrice: Number(r.wholesalePrice ?? 0),
    purchasePrice: Number(r.purchasePrice ?? 0),
    supplier: r.supplier ? String(r.supplier) : null,
    stock: Number(r.stock ?? 0),
    deactivated: Boolean(r.deactivated),
    blocked: Boolean(r.blocked),
    modifiedBy: r.modifiedBy ? String(r.modifiedBy) : null,
    modifiedAt: r.modifiedAt ? new Date(String(r.modifiedAt)) : null,
    lastSale: r.lastSale ? new Date(String(r.lastSale)) : null,
  };
}

function gradeOf(score: number): { grade: string; tone: "good" | "watch" | "act" } {
  const tone = score >= 78 ? "good" : score >= 55 ? "watch" : "act";
  if (score >= 92) return { grade: "A+", tone };
  if (score >= 84) return { grade: "A", tone };
  if (score >= 76) return { grade: "B+", tone };
  if (score >= 66) return { grade: "B", tone };
  if (score >= 55) return { grade: "C", tone };
  return { grade: "D", tone };
}

export async function getBusyDataHealth(): Promise<BusyDataHealthReport> {
  const [itemSets, creditSets] = await Promise.all([
    queryMany(SQL_DATA_HEALTH_ITEMS),
    queryMany(SQL_DATA_HEALTH_CREDITS),
  ]);

  const s = (itemSets[0]?.[0] ?? {}) as Record<string, unknown>;
  const deactivated = (itemSets[1] ?? []).map((r) => mapItem(r as Record<string, unknown>));
  const belowCost = (itemSets[2] ?? []).map((r) => mapItem(r as Record<string, unknown>));
  const missingCost = (itemSets[3] ?? []).map((r) => mapItem(r as Record<string, unknown>));
  const negativeStock = (itemSets[4] ?? []).map((r) => mapItem(r as Record<string, unknown>));
  const missingSupplier = (itemSets[5] ?? []).map((r) => mapItem(r as Record<string, unknown>));
  const zeroPriceActive = (itemSets[6] ?? []).map((r) => mapItem(r as Record<string, unknown>));
  const altUnitCandidates = (itemSets[7] ?? []).map((r) => mapItem(r as Record<string, unknown>));
  const invertedUnits = altUnitCandidates.filter((i) => i.conv <= 0 || conversionLooksInverted(i));

  const unadjustedCredits: UnadjustedCreditRow[] = (creditSets[0] ?? []).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      code: Number(row.code),
      name: String(row.name ?? ""),
      town: row.town ? String(row.town) : null,
      debitPending: Number(row.debitPending ?? 0),
      creditPending: Number(row.creditPending ?? 0),
      openBills: Number(row.openBills ?? 0),
      unadjustedRefs: Number(row.unadjustedRefs ?? 0),
    };
  });

  const deactivatedCount = Number(s.deactivatedCount ?? 0);
  const blockedCount = Number(s.blockedCount ?? 0);
  const belowCostCount = Number(s.belowCostCount ?? 0);
  const missingCostCount = Number(s.missingCostCount ?? 0);
  const negativeStockCount = Number(s.negativeStockCount ?? 0);
  const missingSupplierCount = Number(s.missingSupplierCount ?? 0);
  const zeroPriceActiveCount = Number(s.zeroPriceActiveCount ?? 0);
  const invertedUnitCount = invertedUnits.length;
  const unadjustedCustomerCount = unadjustedCredits.length;
  const unadjustedCreditTotal = unadjustedCredits.reduce((acc, c) => acc + c.creditPending, 0);

  // Weighted hygiene penalty (capped cleanly per category so one noisy issue doesn't crush the whole score)
  const penalty =
    Math.min(18, belowCostCount * 4) +
    Math.min(10, (deactivatedCount + blockedCount) * 2) +
    Math.min(22, Math.round(negativeStockCount * 0.12)) +
    Math.min(14, Math.round(missingCostCount * 0.12)) +
    Math.min(10, invertedUnitCount * 2.5) +
    Math.min(8, missingSupplierCount) +
    Math.min(8, Math.round(zeroPriceActiveCount * 0.15)) +
    Math.min(10, Math.round(unadjustedCustomerCount * 0.4));

  const score = Math.max(15, Math.min(100, Math.round(100 - penalty)));
  const { grade, tone } = gradeOf(score);

  return {
    score,
    grade,
    tone,
    summary: {
      totalItems: Number(s.totalItems ?? 0),
      deactivatedCount,
      blockedCount,
      belowCostCount,
      missingCostCount,
      negativeStockCount,
      negativeStockUnits: Number(s.negativeStockUnits ?? 0),
      missingSupplierCount,
      zeroPriceActiveCount,
      invertedUnitCount,
      unadjustedCustomerCount,
      unadjustedCreditTotal,
      totalIssues:
        deactivatedCount +
        blockedCount +
        belowCostCount +
        missingCostCount +
        negativeStockCount +
        missingSupplierCount +
        zeroPriceActiveCount +
        invertedUnitCount +
        unadjustedCustomerCount,
    },
    deactivated,
    belowCost,
    missingCost,
    negativeStock,
    missingSupplier,
    zeroPriceActive,
    invertedUnits,
    unadjustedCredits,
  };
}
