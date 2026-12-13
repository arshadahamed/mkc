import "server-only";
import { query, queryMany } from "@/lib/db";
import { oneOf } from "@/lib/sort";
import { PERS, searchPeriod, type SearchPeriod } from "@/lib/search-period";
import type { DataSpan } from "@/lib/periods";
import { getDataRange, likeText, str, tradingDayNear, type SearchParams } from "./common";

/** Same rule as the Customers screen: only accounts in the customer groups (116 and below). */
const CUSTOMER_GROUPS = `
grp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = 116
  UNION ALL
  SELECT m.Code FROM Master1 m JOIN grp ON m.ParentGrp = grp.Code WHERE m.MasterType = 1
)`;

const safeTop = (limit: number, fallback: number) => Math.max(1, Math.min(200, Math.floor(Number(limit) || fallback)));

export async function searchCustomers(q: string, limit = 8) {
  return query<{ code: number; name: string; town: string | null; mobile: string | null; balance: number }>(
    `
WITH ${CUSTOMER_GROUPS}
SELECT TOP (${safeTop(limit, 8)}) a.Code AS code, a.Name AS name, NULLIF(ad.Address1, '') AS town, NULLIF(ad.Mobile, '') AS mobile,
       ISNULL(f.D1, 0) + ISNULL((SELECT SUM(Value1) FROM Tran2 WHERE RecType = 1 AND MasterCode1 = a.Code), 0) AS balance
FROM Master1 a
LEFT JOIN Folio1 f ON f.MasterCode = a.Code
LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
WHERE a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM grp)
  AND (a.Name LIKE '%' + @q + '%' OR ad.Mobile LIKE '%' + @q + '%' OR ad.Address1 LIKE '%' + @q + '%')
ORDER BY CASE WHEN a.Name LIKE @q + '%' THEN 0 ELSE 1 END, a.Name;`,
    { q: likeText(q) },
  );
}

export async function searchProducts(q: string, limit = 10) {
  return query<{ code: number; name: string; alias: string; unit: string | null; retail: number; wholesale: number }>(
    `
SELECT TOP (${safeTop(limit, 10)}) i.Code AS code, i.Name AS name, i.Alias AS alias, u.Name AS unit, i.D2 AS retail, i.D3 AS wholesale
FROM Master1 i LEFT JOIN Master1 u ON u.Code = i.CM1
WHERE i.MasterType = 6 AND (i.Name LIKE '%' + @q + '%' OR ISNULL(i.NameSL, '') LIKE '%' + @q + '%' OR i.Alias = @qExact)
ORDER BY CASE WHEN i.Alias = @qExact THEN 0 WHEN i.Name LIKE @q + '%' THEN 1 ELSE 2 END, i.Name;`,
    { q: likeText(q), qExact: q },
  );
}

export async function searchBills(q: string, limit = 8) {
  return query<{ vchCode: number; vchNo: string; date: Date; party: string | null; amount: number }>(
    `
SELECT TOP (${safeTop(limit, 8)}) t.VchCode AS vchCode, LTRIM(RTRIM(t.VchNo)) AS vchNo, t.Date AS date, a.Name AS party, t.VchAmtBaseCur AS amount
FROM Tran1 t LEFT JOIN Master1 a ON a.Code = t.MasterCode1
WHERE t.VchType = 9 AND LTRIM(t.VchNo) LIKE '%' + @q + '%'
ORDER BY CASE WHEN LTRIM(t.VchNo) = @qExact THEN 0 ELSE 1 END, t.Date DESC, t.VchCode DESC;`,
    { q: likeText(q), qExact: q },
  );
}

export interface ProductSales {
  rows: { code: number; name: string; alias: string; unit: string | null; retail: number; wholesale: number; qty: number; amount: number; bills: number }[];
  /** How many products match the search (the list shows the first ones). */
  matched: number;
  /** Every matching product together, on sales bills in the period. */
  totals: { amount: number; bills: number; products: number };
  /** Quantity sold per main unit (bottles in L, packets in ML…: units can't be added together). */
  units: { unit: string | null; qty: number }[];
  /** Sales per day (YYYY-MM-DD) or per month (YYYY-MM), for the bars. */
  series: Record<string, number>;
}

/**
 * Products matching the search with what they sold on sales bills in the period (quantity in the main unit, line
 * amounts, bills), plus the same for all matches together. Same matching and order as searchProducts, or best
 * selling first.
 */
export async function searchProductSales(q: string, limit: number, from: string, to: string, opts: { order: "name" | "sales"; bucket: "day" | "month" }): Promise<ProductSales> {
  const match = (a: string) => `${a}.MasterType = 6 AND (${a}.Name LIKE '%' + @q + '%' OR ISNULL(${a}.NameSL, '') LIKE '%' + @q + '%' OR ${a}.Alias = @qExact)`;
  const sold = `l.RecType = 2 AND l.VchType = 9 AND l.Date BETWEEN @f AND @t`;
  const key = opts.bucket === "month" ? "CONVERT(char(7), l.Date, 126)" : "CONVERT(char(10), l.Date, 23)";
  const [rows, count, totals, units, series] = await queryMany(
    `
DECLARE @f datetime = CAST(@from AS datetime), @t datetime = CAST(@to AS datetime);

SELECT TOP (${Math.max(1, Math.floor(limit))}) i.Code AS code, i.Name AS name, i.Alias AS alias, u.Name AS unit, i.D2 AS retail, i.D3 AS wholesale,
       ISNULL(s.qty, 0) AS qty, ISNULL(s.amount, 0) AS amount, ISNULL(s.bills, 0) AS bills
FROM Master1 i
LEFT JOIN Master1 u ON u.Code = i.CM1
LEFT JOIN (
  SELECT l.MasterCode1 AS code, SUM(-l.Value1) AS qty, SUM(-l.Value3) AS amount, COUNT(DISTINCT l.VchCode) AS bills
  FROM Tran2 l JOIN Master1 m ON m.Code = l.MasterCode1
  WHERE ${sold} AND ${match("m")}
  GROUP BY l.MasterCode1
) s ON s.code = i.Code
WHERE ${match("i")}
ORDER BY ${opts.order === "sales" ? "ISNULL(s.amount, 0) DESC, " : ""}CASE WHEN i.Alias = @qExact THEN 0 WHEN i.Name LIKE @q + '%' THEN 1 ELSE 2 END, i.Name;

SELECT COUNT(*) AS n FROM Master1 i WHERE ${match("i")};

SELECT ISNULL(SUM(-l.Value3), 0) AS amount, COUNT(DISTINCT l.VchCode) AS bills, COUNT(DISTINCT l.MasterCode1) AS products
FROM Tran2 l JOIN Master1 i ON i.Code = l.MasterCode1
WHERE ${sold} AND ${match("i")};

SELECT u.Name AS unit, SUM(-l.Value1) AS qty
FROM Tran2 l JOIN Master1 i ON i.Code = l.MasterCode1 LEFT JOIN Master1 u ON u.Code = i.CM1
WHERE ${sold} AND ${match("i")}
GROUP BY u.Name
ORDER BY SUM(-l.Value3) DESC;

SELECT ${key} AS k, SUM(-l.Value3) AS amount
FROM Tran2 l JOIN Master1 i ON i.Code = l.MasterCode1
WHERE ${sold} AND ${match("i")}
GROUP BY ${key};
`,
    { q: likeText(q), qExact: q, from, to },
  );
  const t = totals[0] ?? {};
  return {
    rows: rows as ProductSales["rows"],
    matched: Number(count[0]?.n ?? 0),
    totals: { amount: Number(t.amount ?? 0), bills: Number(t.bills ?? 0), products: Number(t.products ?? 0) },
    units: (units as { unit: string | null; qty: number }[]).map((u) => ({ unit: u.unit, qty: Number(u.qty) })),
    series: Object.fromEntries((series as { k: string; amount: number }[]).map((r) => [String(r.k).trim(), Number(r.amount)])),
  };
}

export const PRODUCT_ORDERS = ["name", "sales"] as const;

/**
 * Everything the product sales panel needs for a search, read from the address: ?per= (day, month or year; month when
 * absent), ?on= (the anchor day; the latest day with data when absent) and ?order= (name or sales). For a single day
 * it also finds the days with sales bills either side, for the arrows.
 */
export async function loadProductSales(
  q: string,
  sp: SearchParams,
  limit: number,
): Promise<{ span: DataSpan; period: SearchPeriod; order: (typeof PRODUCT_ORDERS)[number]; data: ProductSales }> {
  const span = await getDataRange();
  const per = oneOf(sp, "per", PERS);
  const order = oneOf(sp, "order", PRODUCT_ORDERS);
  let period = searchPeriod(per, str(sp, "on"), span);
  if (period.per === "day") {
    const [before, after] = await Promise.all([tradingDayNear(period.on, -1).catch(() => null), tradingDayNear(period.on, 1).catch(() => null)]);
    period = searchPeriod(per, period.on, span, { before, after });
  }
  const data = await searchProductSales(q, limit, period.range.from, period.range.to, { order, bucket: period.per === "year" ? "month" : "day" });
  return { span, period, order, data };
}
