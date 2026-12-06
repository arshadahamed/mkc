import "server-only";
import { query } from "@/lib/db";
import { likeText } from "./common";

export interface LastDiscountRow {
  partyCode: number;
  party: string;
  itemCode: number;
  item: string;
  alias: string;
  date: Date;
  vchCode: number;
  vchNo: string;
  qty: number;
  unit: string | null;
  listPrice: number;
  discEntered: number;
  discPerUnit: number;
  discPct: number;
  discAmount: number;
  rate: number;
  amount: number;
  times: number;
  totalQty: number;
  totalAmount: number;
  /** Discount limit for this customer from Settings > Alerts, or null. */
  discLimit: number | null;
  total: number;
}

/** Sort whitelist for the all-customers discount report (default: customer, then product). */
export const DISCOUNT_SORTS = {
  party: { sql: ["x.party", "x.item"], dir: "asc", label: "Customer" },
  item: { sql: ["x.item", "x.party"], dir: "asc", label: "Product" },
  date: { sql: ["x.date", "x.vchCode"], dir: "desc", label: "Last invoice", tie: "x.party ASC" },
  qty: { sql: "x.qty", dir: "desc", label: "Qty", tie: "x.party ASC" },
  listPrice: { sql: "x.listPrice", dir: "desc", label: "List price", tie: "x.party ASC" },
  discount: { sql: "x.discPct", dir: "desc", label: "Discount %", tie: "x.party ASC" },
  discUnit: { sql: "x.discPerUnit", dir: "desc", label: "Discount per unit", tie: "x.party ASC" },
  discAmount: { sql: "x.discAmount", dir: "desc", label: "Discount amount", tie: "x.party ASC" },
  rate: { sql: "x.rate", dir: "desc", label: "Net rate", tie: "x.party ASC" },
  amount: { sql: "x.amount", dir: "desc", label: "Line amount", tie: "x.party ASC" },
  times: { sql: "x.times", dir: "desc", label: "Times bought", tie: "x.party ASC" },
} as const satisfies Record<string, import("@/lib/sort").SortOption>;

export interface LastDiscountFilter {
  from: string;
  to: string;
  party: number;
  q: string;
  onlyDiscounted: boolean;
  includeWalkIn: boolean;
  minDiscPct?: number | null;
  maxDiscPct?: number | null;
  /** ORDER BY from readSort(sp, DISCOUNT_SORTS, "party"). */
  orderBy?: string;
  /** SQL expression for each row's discount limit, from limitSql(rules, "x.partyCode"). */
  limitSql?: string | null;
  /** Only lines whose discount is above their limit. */
  overLimit?: boolean;
  offset: number;
  pageSize: number;
}

export interface DiscountReportSummary {
  total: number;
  totalDiscAmount: number;
  totalListValue: number;
  maxDiscPct: number;
  overLimitCount: number;
  strongCount: number;
  mediumCount: number;
  lightCount: number;
}

type LastDiscountQueryRow = LastDiscountRow & {
  totalDiscAmount: number;
  totalListValue: number;
  maxDiscPct: number;
  overLimitCount: number;
  strongCount: number;
  mediumCount: number;
  lightCount: number;
};

/**
 * For every customer + product pair, the most recent sales invoice line in the period,
 * with the list price, discount given and net rate on that invoice, plus full-result
 * discount telemetry (total value given away, band distribution, peak %, over-limit count)
 * computed in the same single round trip via window aggregates.
 * Discount per unit is BUSY's D10; it is applied to the entered quantity (D1) and its unit (CM3).
 */
export async function customerLastDiscounts(f: LastDiscountFilter) {
  const limitExpr = f.limitSql ? f.limitSql.replace(/\bx\./g, "base.") : "NULL";
  const overWhere =
    f.overLimit && f.limitSql
      ? `x.discLimit IS NOT NULL AND ABS(x.discPerUnit) >= 0.005 AND x.discPct > x.discLimit + 0.005`
      : "1 = 1";
  const cte = `
WITH s AS (
  SELECT l.CM1 AS partyCode, l.MasterCode1 AS itemCode, l.Date AS date, l.VchCode AS vchCode, l.SrNo,
         ABS(l.D1) AS qty, l.CM3 AS unitCode, l.D4 AS listPrice, l.D9 AS discEntered, l.D10 AS discPerUnit,
         l.D2 AS rate, l.D5 AS amount,
         ROW_NUMBER() OVER (PARTITION BY l.CM1, l.MasterCode1 ORDER BY l.Date DESC, l.VchCode DESC, l.SrNo DESC) AS rn,
         COUNT(*) OVER (PARTITION BY l.CM1, l.MasterCode1) AS times,
         SUM(ABS(l.D1)) OVER (PARTITION BY l.CM1, l.MasterCode1) AS totalQty,
         SUM(l.D5) OVER (PARTITION BY l.CM1, l.MasterCode1) AS totalAmount
  FROM Tran2 l
  WHERE l.RecType = 2 AND l.VchType = 9
    AND l.Date BETWEEN CAST(@from AS datetime) AND CAST(@to AS datetime)
    AND (@party = 0 OR l.CM1 = @party)
),
base AS (
  SELECT s.partyCode, a.Name AS party, s.itemCode, i.Name AS item, i.Alias AS alias, s.date, s.vchCode,
         LTRIM(RTRIM(h.VchNo)) AS vchNo, s.qty, u.Name AS unit, s.listPrice, s.discEntered, s.discPerUnit,
         CASE WHEN s.listPrice > 0 THEN s.discPerUnit * 100.0 / s.listPrice ELSE 0 END AS discPct,
         s.discPerUnit * s.qty AS discAmount, s.rate, s.amount, s.times, s.totalQty, s.totalAmount
  FROM s
  JOIN Master1 a ON a.Code = s.partyCode
  JOIN Master1 i ON i.Code = s.itemCode
  JOIN Tran1 h ON h.VchCode = s.vchCode
  LEFT JOIN Master1 u ON u.Code = s.unitCode
  WHERE s.rn = 1
    AND (@includeWalkIn = 1 OR a.ParentGrp NOT IN (111, 112))
    AND (@onlyDiscounted = 0 OR ABS(s.discPerUnit) >= 0.005)
    AND (@q = '' OR i.Name LIKE '%' + @q + '%' OR a.Name LIKE '%' + @q + '%' OR i.Alias = @qExact)
),
x AS (
  SELECT base.*, ${limitExpr} AS discLimit
  FROM base
)`;
  const baseParams = {
    from: f.from,
    to: f.to,
    party: f.party,
    q: likeText(f.q),
    qExact: f.q,
    onlyDiscounted: f.onlyDiscounted ? 1 : 0,
    includeWalkIn: f.includeWalkIn ? 1 : 0,
    minPct: f.minDiscPct ?? null,
    maxPct: f.maxDiscPct ?? null,
  };
  const rows = await query<LastDiscountQueryRow>(
    `${cte},
p AS (
  SELECT x.*,
         COUNT(*) OVER () AS total,
         ISNULL(SUM(CASE WHEN ABS(x.discPerUnit) >= 0.005 THEN x.discAmount ELSE 0 END) OVER (), 0) AS totalDiscAmount,
         ISNULL(SUM(x.listPrice * x.qty) OVER (), 0) AS totalListValue,
         ISNULL(MAX(CASE WHEN ABS(x.discPerUnit) >= 0.005 THEN x.discPct ELSE 0 END) OVER (), 0) AS maxDiscPct,
         ISNULL(SUM(CASE WHEN x.discLimit IS NOT NULL AND ABS(x.discPerUnit) >= 0.005 AND x.discPct > x.discLimit + 0.005 THEN 1 ELSE 0 END) OVER (), 0) AS overLimitCount,
         ISNULL(SUM(CASE WHEN ABS(x.discPerUnit) >= 0.005 AND x.discPct >= 25 THEN 1 ELSE 0 END) OVER (), 0) AS strongCount,
         ISNULL(SUM(CASE WHEN ABS(x.discPerUnit) >= 0.005 AND x.discPct >= 10 AND x.discPct < 25 THEN 1 ELSE 0 END) OVER (), 0) AS mediumCount,
         ISNULL(SUM(CASE WHEN ABS(x.discPerUnit) >= 0.005 AND x.discPct < 10 THEN 1 ELSE 0 END) OVER (), 0) AS lightCount,
         ROW_NUMBER() OVER (ORDER BY ${f.orderBy || "x.party ASC, x.item ASC"}) AS _rn
  FROM x
  WHERE (@minPct IS NULL OR x.discPct >= @minPct) AND (@maxPct IS NULL OR x.discPct <= @maxPct)
    AND ${overWhere}
)
SELECT partyCode, party, itemCode, item, alias, date, vchCode, vchNo, qty, unit, listPrice, discEntered, discPerUnit,
       discPct, discAmount, rate, amount, times, totalQty, totalAmount, discLimit,
       total, totalDiscAmount, totalListValue, maxDiscPct, overLimitCount, strongCount, mediumCount, lightCount
FROM p
WHERE _rn > @offset AND _rn <= @offset + @pageSize
ORDER BY _rn;`,
    {
      ...baseParams,
      offset: f.offset,
      pageSize: f.pageSize,
    },
  );
  // If the requested page is past the last row, fetch the aggregate summary once so hero KPIs and Pagination stay accurate.
  let agg: Partial<DiscountReportSummary> | undefined = rows[0];
  if (!agg && f.offset > 0) {
    const [sumRow] = await query<DiscountReportSummary>(
      `${cte}
SELECT COUNT(*) AS total,
       ISNULL(SUM(CASE WHEN ABS(x.discPerUnit) >= 0.005 THEN x.discAmount ELSE 0 END), 0) AS totalDiscAmount,
       ISNULL(SUM(x.listPrice * x.qty), 0) AS totalListValue,
       ISNULL(MAX(CASE WHEN ABS(x.discPerUnit) >= 0.005 THEN x.discPct ELSE 0 END), 0) AS maxDiscPct,
       ISNULL(SUM(CASE WHEN x.discLimit IS NOT NULL AND ABS(x.discPerUnit) >= 0.005 AND x.discPct > x.discLimit + 0.005 THEN 1 ELSE 0 END), 0) AS overLimitCount,
       ISNULL(SUM(CASE WHEN ABS(x.discPerUnit) >= 0.005 AND x.discPct >= 25 THEN 1 ELSE 0 END), 0) AS strongCount,
       ISNULL(SUM(CASE WHEN ABS(x.discPerUnit) >= 0.005 AND x.discPct >= 10 AND x.discPct < 25 THEN 1 ELSE 0 END), 0) AS mediumCount,
       ISNULL(SUM(CASE WHEN ABS(x.discPerUnit) >= 0.005 AND x.discPct < 10 THEN 1 ELSE 0 END), 0) AS lightCount
FROM x
WHERE (@minPct IS NULL OR x.discPct >= @minPct) AND (@maxPct IS NULL OR x.discPct <= @maxPct)
  AND ${overWhere};`,
      baseParams,
    );
    agg = sumRow;
  }
  const summary: DiscountReportSummary = {
    total: Number(agg?.total ?? 0),
    totalDiscAmount: Number(agg?.totalDiscAmount ?? 0),
    totalListValue: Number(agg?.totalListValue ?? 0),
    maxDiscPct: Number(agg?.maxDiscPct ?? 0),
    overLimitCount: Number(agg?.overLimitCount ?? 0),
    strongCount: Number(agg?.strongCount ?? 0),
    mediumCount: Number(agg?.mediumCount ?? 0),
    lightCount: Number(agg?.lightCount ?? 0),
  };
  return { rows: rows as LastDiscountRow[], total: summary.total, summary };
}

/** Sales voucher series (BUSY series names start with the voucher type, 09 = sales), for Settings > Prices & channels. */
export async function listSalesSeries() {
  return query<{ code: number; name: string; bills: number; lastBill: Date | null }>(
    `SELECT s.Code AS code, s.Name AS name, COUNT(t.VchCode) AS bills, MAX(t.Date) AS lastBill
     FROM Master1 s LEFT JOIN Tran1 t ON t.VchSeriesCode = s.Code AND t.VchType = 9
     WHERE s.MasterType = 21 AND s.Name LIKE '09%'
     GROUP BY s.Code, s.Name
     ORDER BY COUNT(t.VchCode) DESC, s.Name`,
  );
}

/** Net sales (sales less sales returns) per month, YYYY-MM, for target progress in Settings. */
export async function monthlyNetSales(): Promise<Record<string, number>> {
  const rows = await query<{ m: string; net: number }>(
    `SELECT CONVERT(char(7), Date, 126) AS m,
            SUM(CASE WHEN VchType = 9 THEN VchAmtBaseCur WHEN VchType = 3 THEN -VchAmtBaseCur ELSE 0 END) AS net
     FROM Tran1 WHERE VchType IN (3, 9)
     GROUP BY CONVERT(char(7), Date, 126)`,
  );
  return Object.fromEntries(rows.map((r) => [r.m, Number(r.net)]));
}

/**
 * Totals per month, YYYY-MM, for the period section's month strip: net sales for sales (9), otherwise the total of
 * that voucher type (purchases, receipts, …).
 */
export async function monthlyTotals(vchType: number): Promise<Record<string, number>> {
  if (vchType === 9) return monthlyNetSales();
  const rows = await query<{ m: string; v: number }>(
    `SELECT CONVERT(char(7), Date, 126) AS m, SUM(VchAmtBaseCur) AS v FROM Tran1 WHERE VchType = @t GROUP BY CONVERT(char(7), Date, 126)`,
    { t: vchType },
  );
  return Object.fromEntries(rows.map((r) => [r.m, Number(r.v)]));
}

/** An account's name, to label a discount rule. */
export async function accountName(code: number): Promise<string | null> {
  const rows = await query<{ name: string }>(`SELECT Name AS name FROM Master1 WHERE Code = @code AND MasterType = 2`, { code });
  return rows[0]?.name ?? null;
}

/** Customers who appear on sales invoices, for the report's customer filter. Town helps tell same-named shops apart. */
export async function listSalesCustomers(includeWalkIn: boolean) {
  return query<{ code: number; name: string; town: string | null }>(
    `SELECT a.Code AS code, a.Name AS name, NULLIF(LTRIM(RTRIM(ad.Address1)), '') AS town
     FROM Master1 a
     LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
     WHERE a.MasterType = 2 AND (@w = 1 OR a.ParentGrp NOT IN (111, 112))
       AND EXISTS (SELECT 1 FROM Tran1 t WHERE t.VchType = 9 AND t.MasterCode1 = a.Code)
     ORDER BY a.Name`,
    { w: includeWalkIn ? 1 : 0 },
  );
}
