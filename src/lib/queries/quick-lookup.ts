import "server-only";
import { query } from "@/lib/db";
import { likeText } from "./common";

export type QuickLookupScope = "all" | "bought" | "discounted";

export interface QuickProductRow {
  code: number;
  name: string;
  nameSl: string | null;
  alias: string;
  unit: string | null;
  altUnit: string | null;
  conv: number;
  salePrice: number;
  wholesalePrice: number;
  loosePrice: number;
  purchasePrice: number;
  supplier: string | null;
  stock: number;
  deactivated: boolean;
  blocked: boolean;
  lastDate: Date | null;
  lastVchCode: number | null;
  lastVchNo: string | null;
  lastListPrice: number | null;
  lastDiscPerUnit: number | null;
  lastDiscPct: number | null;
  lastRate: number | null;
  lastQty: number | null;
  timesBought: number;
  total: number;
}

export interface QuickCustomerSummary {
  boughtItems: number;
  discountedItems: number;
  avgDiscPct: number;
}

const STOCK_CTE = `
op AS (SELECT MasterCode1 AS code, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1),
mv AS (SELECT MasterCode1 AS code, SUM(Value1) AS q FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1)`;

/**
 * Fast product catalog query optionally overlaid with a selected customer's latest invoice & discount per product.
 * Uses pure ANSI CTE + window functions (compatible with both SQL Server 2008 R2+ and MySQL 8 via toMySql).
 */
export async function queryQuickProducts(opts: {
  q: string;
  party: number;
  supplier: number;
  inStock: boolean;
  scope: QuickLookupScope;
  limit: number;
}): Promise<{ rows: QuickProductRow[]; total: number }> {
  const limit = Math.min(120, Math.max(10, Math.floor(opts.limit || 60)));
  const hasParty = opts.party > 0;
  const scope: QuickLookupScope = hasParty ? opts.scope : "all";

  if (!hasParty) {
    const sql = `
WITH ${STOCK_CTE},
x AS (
  SELECT i.Code AS code,
         i.Name AS name,
         NULLIF(LTRIM(RTRIM(ISNULL(i.NameSL, ''))), '') AS nameSl,
         ISNULL(i.Alias, '') AS alias,
         u.Name AS unit,
         au.Name AS altUnit,
         ISNULL(i.D1, 0) AS conv,
         ISNULL(i.D2, 0) AS salePrice,
         ISNULL(i.D3, 0) AS wholesalePrice,
         ISNULL(i.D21, 0) AS loosePrice,
         ISNULL(i.D4, 0) AS purchasePrice,
         sup.Name AS supplier,
         ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock,
         CAST(ISNULL(i.DeactiveMaster, 0) AS bit) AS deactivated,
         CAST(ISNULL(i.BlockedMaster, 0) AS bit) AS blocked
  FROM Master1 i
  LEFT JOIN Master1 u ON u.Code = i.CM1
  LEFT JOIN Master1 au ON au.Code = i.CM2 AND i.CM2 <> i.CM1
  LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
  LEFT JOIN op ON op.code = i.Code
  LEFT JOIN mv ON mv.code = i.Code
  WHERE i.MasterType = 6
    AND (@q = '' OR i.Name LIKE '%' + @q + '%' OR ISNULL(i.NameSL, '') LIKE '%' + @q + '%' OR ISNULL(i.Alias, '') LIKE '%' + @q + '%' OR ISNULL(sup.Name, '') LIKE '%' + @q + '%')
    AND (@supplier = 0 OR i.CM9 = @supplier)
)
SELECT TOP (@limit) x.*, COUNT(*) OVER () AS total
FROM x
WHERE (@inStock = 0 OR x.stock > 0.0005)
ORDER BY x.name ASC;`;

    const rows = await query<Record<string, unknown>>(sql, {
      q: likeText(opts.q),
      supplier: opts.supplier,
      inStock: opts.inStock ? 1 : 0,
      limit,
    });

    return {
      rows: rows.map((r) => ({
        code: Number(r.code),
        name: String(r.name ?? ""),
        nameSl: r.nameSl ? String(r.nameSl) : null,
        alias: String(r.alias ?? ""),
        unit: r.unit ? String(r.unit) : null,
        altUnit: r.altUnit ? String(r.altUnit) : null,
        conv: Number(r.conv ?? 0),
        salePrice: Number(r.salePrice ?? 0),
        wholesalePrice: Number(r.wholesalePrice ?? 0),
        loosePrice: Number(r.loosePrice ?? 0),
        purchasePrice: Number(r.purchasePrice ?? 0),
        supplier: r.supplier ? String(r.supplier) : null,
        stock: Number(r.stock ?? 0),
        deactivated: Boolean(r.deactivated),
        blocked: Boolean(r.blocked),
        lastDate: null,
        lastVchCode: null,
        lastVchNo: null,
        lastListPrice: null,
        lastDiscPerUnit: null,
        lastDiscPct: null,
        lastRate: null,
        lastQty: null,
        timesBought: 0,
        total: Number(r.total ?? 0),
      })),
      total: Number(rows[0]?.total ?? 0),
    };
  }

  const scopeClause =
    scope === "discounted"
      ? "x.lastVchCode IS NOT NULL AND ABS(ISNULL(x.lastDiscPerUnit, 0)) >= 0.005"
      : scope === "bought"
        ? "x.lastVchCode IS NOT NULL"
        : "1 = 1";

  const sql = `
WITH ${STOCK_CTE},
cs AS (
  SELECT l.MasterCode1 AS itemCode,
         l.Date AS lastDate,
         l.VchCode AS lastVchCode,
         ABS(l.D1) AS lastQty,
         l.D4 AS lastListPrice,
         l.D10 AS lastDiscPerUnit,
         l.D2 AS lastRate,
         ROW_NUMBER() OVER (PARTITION BY l.MasterCode1 ORDER BY l.Date DESC, l.VchCode DESC, l.SrNo DESC) AS rn,
         COUNT(*) OVER (PARTITION BY l.MasterCode1) AS timesBought
  FROM Tran2 l
  WHERE l.RecType = 2 AND l.VchType = 9 AND l.CM1 = @party
),
cl AS (
  SELECT cs.itemCode,
         cs.lastDate,
         cs.lastVchCode,
         LTRIM(RTRIM(h.VchNo)) AS lastVchNo,
         cs.lastQty,
         cs.lastListPrice,
         cs.lastDiscPerUnit,
         CASE WHEN cs.lastListPrice > 0 THEN cs.lastDiscPerUnit * 100.0 / cs.lastListPrice ELSE 0 END AS lastDiscPct,
         cs.lastRate,
         cs.timesBought
  FROM cs
  JOIN Tran1 h ON h.VchCode = cs.lastVchCode
  WHERE cs.rn = 1
),
x AS (
  SELECT i.Code AS code,
         i.Name AS name,
         NULLIF(LTRIM(RTRIM(ISNULL(i.NameSL, ''))), '') AS nameSl,
         ISNULL(i.Alias, '') AS alias,
         u.Name AS unit,
         au.Name AS altUnit,
         ISNULL(i.D1, 0) AS conv,
         ISNULL(i.D2, 0) AS salePrice,
         ISNULL(i.D3, 0) AS wholesalePrice,
         ISNULL(i.D21, 0) AS loosePrice,
         ISNULL(i.D4, 0) AS purchasePrice,
         sup.Name AS supplier,
         ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock,
         CAST(ISNULL(i.DeactiveMaster, 0) AS bit) AS deactivated,
         CAST(ISNULL(i.BlockedMaster, 0) AS bit) AS blocked,
         cl.lastDate,
         cl.lastVchCode,
         cl.lastVchNo,
         cl.lastListPrice,
         cl.lastDiscPerUnit,
         cl.lastDiscPct,
         cl.lastRate,
         cl.lastQty,
         ISNULL(cl.timesBought, 0) AS timesBought,
         CASE WHEN cl.lastVchCode IS NOT NULL THEN 0 ELSE 1 END AS boughtRank
  FROM Master1 i
  LEFT JOIN Master1 u ON u.Code = i.CM1
  LEFT JOIN Master1 au ON au.Code = i.CM2 AND i.CM2 <> i.CM1
  LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
  LEFT JOIN op ON op.code = i.Code
  LEFT JOIN mv ON mv.code = i.Code
  LEFT JOIN cl ON cl.itemCode = i.Code
  WHERE i.MasterType = 6
    AND (@q = '' OR i.Name LIKE '%' + @q + '%' OR ISNULL(i.NameSL, '') LIKE '%' + @q + '%' OR ISNULL(i.Alias, '') LIKE '%' + @q + '%' OR ISNULL(sup.Name, '') LIKE '%' + @q + '%')
    AND (@supplier = 0 OR i.CM9 = @supplier)
)
SELECT TOP (@limit) x.*, COUNT(*) OVER () AS total
FROM x
WHERE (${scopeClause})
  AND (@inStock = 0 OR x.stock > 0.0005)
ORDER BY x.boughtRank ASC, x.lastDate DESC, x.name ASC;`;

  const rows = await query<Record<string, unknown>>(sql, {
    q: likeText(opts.q),
    party: opts.party,
    supplier: opts.supplier,
    inStock: opts.inStock ? 1 : 0,
    limit,
  });

  return {
    rows: rows.map((r) => ({
      code: Number(r.code),
      name: String(r.name ?? ""),
      nameSl: r.nameSl ? String(r.nameSl) : null,
      alias: String(r.alias ?? ""),
      unit: r.unit ? String(r.unit) : null,
      altUnit: r.altUnit ? String(r.altUnit) : null,
      conv: Number(r.conv ?? 0),
      salePrice: Number(r.salePrice ?? 0),
      wholesalePrice: Number(r.wholesalePrice ?? 0),
      loosePrice: Number(r.loosePrice ?? 0),
      purchasePrice: Number(r.purchasePrice ?? 0),
      supplier: r.supplier ? String(r.supplier) : null,
      stock: Number(r.stock ?? 0),
      deactivated: Boolean(r.deactivated),
      blocked: Boolean(r.blocked),
      lastDate: r.lastDate ? new Date(String(r.lastDate)) : null,
      lastVchCode: r.lastVchCode === null || r.lastVchCode === undefined ? null : Number(r.lastVchCode),
      lastVchNo: r.lastVchNo ? String(r.lastVchNo) : null,
      lastListPrice: r.lastListPrice === null || r.lastListPrice === undefined ? null : Number(r.lastListPrice),
      lastDiscPerUnit: r.lastDiscPerUnit === null || r.lastDiscPerUnit === undefined ? null : Number(r.lastDiscPerUnit),
      lastDiscPct: r.lastDiscPct === null || r.lastDiscPct === undefined ? null : Number(r.lastDiscPct),
      lastRate: r.lastRate === null || r.lastRate === undefined ? null : Number(r.lastRate),
      lastQty: r.lastQty === null || r.lastQty === undefined ? null : Number(r.lastQty),
      timesBought: Number(r.timesBought ?? 0),
      total: Number(r.total ?? 0),
    })),
    total: Number(rows[0]?.total ?? 0),
  };
}

/** Compact discount summary for one selected customer across all products they purchased this year. */
export async function getQuickCustomerSummary(party: number): Promise<QuickCustomerSummary> {
  if (!party || party <= 0) return { boughtItems: 0, discountedItems: 0, avgDiscPct: 0 };
  const rows = await query<Record<string, number>>(
    `
WITH cs AS (
  SELECT l.MasterCode1 AS itemCode,
         l.D4 AS listPrice,
         l.D10 AS discPerUnit,
         ROW_NUMBER() OVER (PARTITION BY l.MasterCode1 ORDER BY l.Date DESC, l.VchCode DESC, l.SrNo DESC) AS rn
  FROM Tran2 l
  WHERE l.RecType = 2 AND l.VchType = 9 AND l.CM1 = @party
)
SELECT
  COUNT(*) AS boughtItems,
  ISNULL(SUM(CASE WHEN ABS(discPerUnit) >= 0.005 THEN 1 ELSE 0 END), 0) AS discountedItems,
  ISNULL(AVG(CASE WHEN ABS(discPerUnit) >= 0.005 AND listPrice > 0 THEN discPerUnit * 100.0 / listPrice ELSE NULL END), 0) AS avgDiscPct
FROM cs
WHERE rn = 1;`,
    { party },
  );
  const r = rows[0] ?? {};
  return {
    boughtItems: Number(r.boughtItems ?? 0),
    discountedItems: Number(r.discountedItems ?? 0),
    avgDiscPct: Number(r.avgDiscPct ?? 0),
  };
}
