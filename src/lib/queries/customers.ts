import "server-only";
import { query, queryMany } from "@/lib/db";
import { alt } from "@/lib/sql-dialect";
import { likeText } from "./common";

/**
 * Customer-centred queries. "Last" always means across all data in BUSY (no date filter),
 * so the card answers "what did we charge this customer last time?".
 */

const CUSTOMER_GROUPS = `
grp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = 116
  UNION ALL
  SELECT m.Code FROM Master1 m JOIN grp ON m.ParentGrp = grp.Code WHERE m.MasterType = 1
)`;

export interface CustomerRow {
  code: number;
  name: string;
  town: string | null;
  mobile: string | null;
  balance: number;
  bills: number;
  sales: number;
  lastBill: Date | null;
  total: number;
}

/** Sort whitelist. Balance ascending = biggest amount owed (Dr is negative) first. */
export const CUSTOMER_SORTS = {
  name: { sql: "x.name", dir: "asc", label: "Name" },
  town: { sql: "x.town", dir: "asc", label: "Town", tie: "x.name ASC" },
  balance: { sql: "x.balance", dir: "asc", label: "Balance", tie: "x.name ASC" },
  bills: { sql: "x.bills", dir: "desc", label: "Bills", tie: "x.name ASC" },
  sales: { sql: "x.sales", dir: "desc", label: "Total bought", tie: "x.name ASC" },
  lastBill: { sql: "x.lastBill", dir: "desc", label: "Last bill", tie: "x.name ASC" },
  recent: { sql: "x.lastBill", dir: "desc", label: "Last bill", tie: "x.name ASC" }, // older links
} as const satisfies Record<string, import("@/lib/sort").SortOption>;

export const BALANCE_FILTERS = ["all", "owing", "advance", "settled"] as const;
export type BalanceFilter = (typeof BALANCE_FILTERS)[number];
const BALANCE_SQL: Record<BalanceFilter, string> = {
  all: "1 = 1",
  owing: "x.balance <= -0.005",
  advance: "x.balance >= 0.005",
  settled: "ABS(x.balance) < 0.005",
};

/** "Last bill" filter, counted back from the newest voucher in BUSY (not today, in case data is old). */
export const ACTIVITY_FILTERS = ["any", "30", "90", "over90", "never"] as const;
export type ActivityFilter = (typeof ACTIVITY_FILTERS)[number];
const ACTIVITY_SQL: Record<ActivityFilter, string> = {
  any: "1 = 1",
  "30": "x.lastBill >= DATEADD(day, -30, @ref)",
  "90": "x.lastBill >= DATEADD(day, -90, @ref)",
  over90: "x.lastBill < DATEADD(day, -90, @ref)",
  never: "x.lastBill IS NULL",
};

export async function listCustomers(opts: {
  q: string;
  orderBy: string;
  balance: BalanceFilter;
  activity: ActivityFilter;
  offset: number;
  pageSize: number;
}) {
  const rows = await query<CustomerRow>(
    `
DECLARE @ref datetime = (SELECT MAX(Date) FROM Tran1 WHERE VchType <> 61);
WITH ${CUSTOMER_GROUPS},
bal AS (SELECT MasterCode1 AS code, SUM(Value1) AS net FROM Tran2 WHERE RecType = 1 GROUP BY MasterCode1),
sal AS (SELECT MasterCode1 AS code, COUNT(*) AS bills, SUM(VchAmtBaseCur) AS sales, MAX(Date) AS lastBill FROM Tran1 WHERE VchType = 9 GROUP BY MasterCode1),
x AS (
  SELECT a.Code AS code, a.Name AS name,
         NULLIF(LTRIM(RTRIM(ISNULL(ad.Address1, ''))), '') AS town, NULLIF(ad.Mobile, '') AS mobile,
         ISNULL(f.D1, 0) + ISNULL(bal.net, 0) AS balance,
         ISNULL(sal.bills, 0) AS bills, ISNULL(sal.sales, 0) AS sales, sal.lastBill
  FROM Master1 a
  LEFT JOIN Folio1 f ON f.MasterCode = a.Code
  LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
  LEFT JOIN bal ON bal.code = a.Code
  LEFT JOIN sal ON sal.code = a.Code
  WHERE a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM grp)
    AND (@q = '' OR a.Name LIKE '%' + @q + '%' OR ad.Mobile LIKE '%' + @q + '%' OR ad.Address1 LIKE '%' + @q + '%')
),
p AS (
  SELECT x.*, COUNT(*) OVER () AS total,
         ROW_NUMBER() OVER (ORDER BY ${opts.orderBy}) AS _rn
  FROM x
  WHERE ${BALANCE_SQL[opts.balance]} AND ${ACTIVITY_SQL[opts.activity]}
)
SELECT code, name, town, mobile, balance, bills, sales, lastBill, total
FROM p
WHERE _rn > @offset AND _rn <= @offset + @pageSize
ORDER BY _rn;`,
    { q: likeText(opts.q), offset: opts.offset, pageSize: opts.pageSize },
  );
  return { rows, total: rows[0]?.total ?? 0 };
}

/** Customer names for the quick switcher on the card. */
export async function listCustomerNames() {
  return query<{ code: number; name: string }>(
    `WITH ${CUSTOMER_GROUPS}
     SELECT a.Code AS code, a.Name AS name FROM Master1 a
     WHERE a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM grp) ORDER BY a.Name`,
  );
}

export interface RoutingCustomerOption {
  code: number;
  name: string;
  town: string | null;
  address: string | null;
  mobile: string | null;
  balance: number;
}

/** Lightweight customer directory for Routes & Location pinning (read-only). */
export async function listCustomersForRouting(): Promise<RoutingCustomerOption[]> {
  const rows = await query<RoutingCustomerOption>(
    `WITH ${CUSTOMER_GROUPS},
     bal AS (SELECT MasterCode1 AS code, SUM(Value1) AS net FROM Tran2 WHERE RecType = 1 GROUP BY MasterCode1)
     SELECT a.Code AS code,
            a.Name AS name,
            NULLIF(LTRIM(RTRIM(ISNULL(ad.Address1, ''))), '') AS town,
            NULLIF(LTRIM(RTRIM(ISNULL(ad.Address1, '') + ' ' + ISNULL(ad.Address2, ''))), '') AS address,
            NULLIF(LTRIM(RTRIM(ISNULL(NULLIF(ad.Mobile, ''), ISNULL(ad.TelNo, '')))), '') AS mobile,
            ISNULL(f.D1, 0) + ISNULL(bal.net, 0) AS balance
     FROM Master1 a
     LEFT JOIN Folio1 f ON f.MasterCode = a.Code
     LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
     LEFT JOIN bal ON bal.code = a.Code
     WHERE a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM grp)
     ORDER BY a.Name`,
  );
  return rows.map((r) => ({
    ...r,
    code: Number(r.code),
    balance: Number(r.balance ?? 0),
  }));
}

export interface CustomerCard {
  customer: {
    code: number;
    name: string;
    groupName: string | null;
    address1: string | null;
    address2: string | null;
    mobile: string | null;
    telNo: string | null;
    balance: number;
    openingFy: number;
    lastPayment: Date | null;
    lastPaymentAmount: number | null;
  };
  sales: { bills: number; amount: number; lastBill: Date | null; firstBill: Date | null; listValue: number; discount: number };
  /** amount: unpaid bills (Dr, negative). onAccount: receipts not matched to a bill (Cr, positive). */
  pending: { count: number; amount: number; onAccount: number; oldest: Date | null };
}

export async function getCustomerCard(code: number): Promise<CustomerCard | null> {
  // Only accounts in the customer groups: the Customers screen must not reveal supplier,
  // cash or bank balances to people who don't have "Accounts & ledgers" access.
  const [customer, sales, pending] = await queryMany(
    `
WITH ${CUSTOMER_GROUPS}
SELECT a.Code AS code, a.Name AS name, g.Name AS groupName,
       NULLIF(ad.Address1, '') AS address1, NULLIF(ad.Address2, '') AS address2,
       NULLIF(ad.Mobile, '') AS mobile, NULLIF(ad.TelNo, '') AS telNo,
       ISNULL(f.D1, 0) + ISNULL((SELECT SUM(Value1) FROM Tran2 WHERE RecType = 1 AND MasterCode1 = a.Code), 0) AS balance,
       ISNULL(f.D1, 0) AS openingFy,
       lp.Date AS lastPayment, lp.Value1 AS lastPaymentAmount
FROM Master1 a
LEFT JOIN Master1 g ON g.Code = a.ParentGrp
LEFT JOIN Folio1 f ON f.MasterCode = a.Code
LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
${alt(
  `OUTER APPLY (
  SELECT TOP 1 l.Date, l.Value1 FROM Tran2 l
  WHERE l.RecType = 1 AND l.MasterCode1 = a.Code AND l.VchType = 14
  ORDER BY l.Date DESC, l.VchCode DESC
) lp`,
  // MySQL: the customer's newest receipt line, picked with ROW_NUMBER.
  `LEFT JOIN (
  SELECT r.MasterCode1, r.Date, r.Value1 FROM (
    SELECT l.MasterCode1, l.Date, l.Value1, ROW_NUMBER() OVER (ORDER BY l.Date DESC, l.VchCode DESC) AS rn
    FROM Tran2 l WHERE l.RecType = 1 AND l.MasterCode1 = @code AND l.VchType = 14
  ) r WHERE r.rn = 1
) lp ON lp.MasterCode1 = a.Code`,
)}
WHERE a.Code = @code AND a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM grp);

SELECT COUNT(DISTINCT t.VchCode) AS bills,
       ISNULL((SELECT SUM(VchAmtBaseCur) FROM Tran1 WHERE VchType = 9 AND MasterCode1 = @code), 0) AS amount,
       MAX(t.Date) AS lastBill, MIN(t.Date) AS firstBill,
       ISNULL(SUM(l.D4 * ABS(l.D1)), 0) AS listValue,
       ISNULL(SUM(l.D10 * ABS(l.D1)), 0) AS discount
FROM Tran1 t LEFT JOIN Tran2 l ON l.VchCode = t.VchCode AND l.RecType = 2
WHERE t.VchType = 9 AND t.MasterCode1 = @code;

SELECT ISNULL(SUM(CASE WHEN p.pending < 0 THEN 1 ELSE 0 END), 0) AS count,
       ISNULL(SUM(CASE WHEN p.pending < 0 THEN p.pending ELSE 0 END), 0) AS amount,
       ISNULL(SUM(CASE WHEN p.pending > 0 THEN p.pending ELSE 0 END), 0) AS onAccount,
       MIN(CASE WHEN p.pending < 0 THEN p.date END) AS oldest
FROM (
  SELECT SUM(Value1) AS pending, MIN(CASE WHEN Method = 1 THEN Date END) AS date
  FROM Tran3 WHERE MasterCode1 = @code GROUP BY RefCode
  HAVING ABS(SUM(Value1)) >= 0.005
) p;
`,
    { code },
  );
  if (!customer.length) return null;
  return {
    customer: customer[0] as CustomerCard["customer"],
    sales: sales[0] as CustomerCard["sales"],
    pending: pending[0] as CustomerCard["pending"],
  };
}

export interface CustomerProductRow {
  itemCode: number;
  item: string;
  alias: string;
  date: Date;
  vchCode: number;
  vchNo: string;
  qty: number;
  unit: string | null;
  listPrice: number;
  discPct: number;
  discPerUnit: number;
  discAmount: number;
  rate: number;
  amount: number;
  /** Today's list price in the same unit as the last bill: the loose price for loose lines, else the list price (MRP). */
  priceNow: number;
  /** Today's counter price per main unit (null for loose lines). */
  counterNow: number | null;
  /** The last bill sold it loose, in the alternate unit. */
  loose: boolean;
  mainUnit: string | null;
  times: number;
  totalQty: number;
  prevDiscPct: number | null;
}

export const PRODUCT_SORTS = {
  recent: { sql: ["x.date", "x.vchCode"], dir: "desc", label: "Last bill", tie: "x.item ASC" },
  name: { sql: "x.item", dir: "asc", label: "Product" },
  qty: { sql: "x.qty", dir: "desc", label: "Qty", tie: "x.item ASC" },
  listPrice: { sql: "x.listPrice", dir: "desc", label: "List price", tie: "x.item ASC" },
  discount: { sql: "x.discPct", dir: "desc", label: "Discount %", tie: "x.item ASC" },
  discUnit: { sql: "x.discPerUnit", dir: "desc", label: "Discount per unit", tie: "x.item ASC" },
  discAmount: { sql: "x.discAmount", dir: "desc", label: "Discount amount", tie: "x.item ASC" },
  rate: { sql: "x.rate", dir: "desc", label: "Net rate", tie: "x.item ASC" },
  priceNow: { sql: "x.priceNow", dir: "desc", label: "Price today", tie: "x.item ASC" },
  amount: { sql: "x.amount", dir: "desc", label: "Line amount", tie: "x.item ASC" },
  times: { sql: "x.times", dir: "desc", label: "Times bought", tie: "x.item ASC" },
} as const satisfies Record<string, import("@/lib/sort").SortOption>;

export interface ProductFilter {
  q: string;
  orderBy: string;
  onlyDiscounted?: boolean;
  minDiscPct?: number | null;
  /** "changed": price today differs from the list price on the last bill. */
  priceChanged?: boolean;
}

/** Every product the customer has bought, with the discount on the most recent bill line. */
export async function customerProducts(code: number, f: ProductFilter): Promise<CustomerProductRow[]> {
  return query<CustomerProductRow>(
    `
WITH s AS (
  SELECT l.MasterCode1 AS itemCode, l.Date AS date, l.VchCode AS vchCode, ABS(l.D1) AS qty, l.CM3 AS unitCode,
         CASE WHEN l.CM3 <> 0 AND l.CM2 <> 0 AND l.CM3 <> l.CM2 THEN 1 ELSE 0 END AS isLoose,
         l.D4 AS listPrice, l.D10 AS discPerUnit, l.D2 AS rate, l.D5 AS amount,
         CASE WHEN l.D4 > 0 THEN l.D10 * 100.0 / l.D4 ELSE 0 END AS discPct,
         ROW_NUMBER() OVER (PARTITION BY l.MasterCode1 ORDER BY l.Date DESC, l.VchCode DESC, l.SrNo DESC) AS rn,
         COUNT(*) OVER (PARTITION BY l.MasterCode1) AS times,
         SUM(ABS(l.D1)) OVER (PARTITION BY l.MasterCode1) AS totalQty
  FROM Tran2 l
  WHERE l.RecType = 2 AND l.VchType = 9 AND l.CM1 = @code
),
x AS (
  SELECT s.itemCode, i.Name AS item, i.Alias AS alias, s.date, s.vchCode, LTRIM(RTRIM(h.VchNo)) AS vchNo,
         s.qty, u.Name AS unit, s.listPrice, s.discPct, s.discPerUnit, s.discPerUnit * s.qty AS discAmount,
         s.rate, s.amount,
         CASE WHEN s.isLoose = 1 THEN (CASE WHEN i.D21 <> 0 THEN i.D21 WHEN i.D1 > 0 THEN i.D2 / i.D1 ELSE i.D2 END) ELSE i.D2 END AS priceNow,
         CASE WHEN s.isLoose = 1 THEN NULL ELSE i.D3 END AS counterNow,
         CAST(s.isLoose AS bit) AS loose, mu.Name AS mainUnit, s.times, s.totalQty,
         p.discPct AS prevDiscPct
  FROM s
  JOIN Master1 i ON i.Code = s.itemCode
  JOIN Tran1 h ON h.VchCode = s.vchCode
  LEFT JOIN Master1 u ON u.Code = s.unitCode
  LEFT JOIN Master1 mu ON mu.Code = i.CM1
  LEFT JOIN s p ON p.itemCode = s.itemCode AND p.rn = 2
  WHERE s.rn = 1 AND (@q = '' OR i.Name LIKE '%' + @q + '%' OR i.Alias = @qExact)
)
SELECT * FROM x
WHERE (@onlyDisc = 0 OR ABS(x.discPerUnit) >= 0.005)
  AND (@minPct IS NULL OR x.discPct >= @minPct)
  AND (@changed = 0 OR ABS(x.priceNow - x.listPrice) >= 0.005)
ORDER BY ${f.orderBy};`,
    { code, q: likeText(f.q), qExact: f.q, onlyDisc: f.onlyDiscounted ? 1 : 0, minPct: f.minDiscPct ?? null, changed: f.priceChanged ? 1 : 0 },
  );
}

export async function customerBillsPage(
  code: number,
  opts: { offset: number; pageSize: number },
): Promise<{ rows: CustomerBill[]; total: number }> {
  const safeOffset = Math.max(0, Math.floor(opts.offset) || 0);
  const safeSize = Math.max(1, Math.min(5000, Math.floor(opts.pageSize) || 10));
  const rows = await query<CustomerBill & { total: number }>(
    `
WITH paged AS (
  SELECT t.VchCode, t.Date, t.VchNo, t.VchSeriesCode, t.VchAmtBaseCur,
         COUNT(*) OVER () AS total,
         ROW_NUMBER() OVER (ORDER BY t.Date DESC, t.VchCode DESC) AS _rn
  FROM Tran1 t
  WHERE t.VchType = 9 AND t.MasterCode1 = @code
)
SELECT paged.VchCode AS vchCode, paged.Date AS date, LTRIM(RTRIM(paged.VchNo)) AS vchNo, s.Name AS series,
       ISNULL(li.lines, 0) AS lines, ISNULL(li.listValue, 0) AS listValue, ISNULL(li.discount, 0) AS lineDiscount,
       ISNULL(bs.discount, 0) AS billDiscount, paged.VchAmtBaseCur AS amount,
       p.CashAmt AS cash, p.CCAmt1 + p.CCAmt2 + p.CCAmt3 AS card, p.ChequeAmt AS cheque,
       paged.total
FROM paged
LEFT JOIN Master1 s ON s.Code = paged.VchSeriesCode
LEFT JOIN POSDet p ON p.VchCode = paged.VchCode
${alt(
  `OUTER APPLY (
  SELECT COUNT(*) AS lines, SUM(l.D4 * ABS(l.D1)) AS listValue, SUM(l.D10 * ABS(l.D1)) AS discount
  FROM Tran2 l WHERE l.VchCode = paged.VchCode AND l.RecType = 2
) li
OUTER APPLY (
  SELECT SUM(b2.Value3) AS discount FROM Tran2 b2 JOIN Master1 m ON m.Code = b2.MasterCode1
  WHERE b2.VchCode = paged.VchCode AND b2.RecType = 3 AND m.Name LIKE '%Discount%'
) bs`,
  `LEFT JOIN (
  SELECT l.VchCode, COUNT(*) AS lines, SUM(l.D4 * ABS(l.D1)) AS listValue, SUM(l.D10 * ABS(l.D1)) AS discount
  FROM Tran2 l JOIN Tran1 h ON h.VchCode = l.VchCode
  WHERE l.RecType = 2 AND h.VchType = 9 AND h.MasterCode1 = @code
  GROUP BY l.VchCode
) li ON li.VchCode = paged.VchCode
LEFT JOIN (
  SELECT b2.VchCode, SUM(b2.Value3) AS discount
  FROM Tran2 b2 JOIN Master1 m ON m.Code = b2.MasterCode1 JOIN Tran1 h ON h.VchCode = b2.VchCode
  WHERE b2.RecType = 3 AND m.Name LIKE '%Discount%' AND h.VchType = 9 AND h.MasterCode1 = @code
  GROUP BY b2.VchCode
) bs ON bs.VchCode = paged.VchCode`,
)}
WHERE paged._rn > @offset AND paged._rn <= @offset + @pageSize
ORDER BY paged._rn;`,
    { code, offset: safeOffset, pageSize: safeSize },
  );
  return {
    rows,
    total: rows.length > 0 ? Number(rows[0]!.total) : 0,
  };
}

export interface CustomerBill {
  vchCode: number;
  date: Date;
  vchNo: string;
  series: string | null;
  lines: number;
  listValue: number;
  lineDiscount: number;
  billDiscount: number;
  amount: number;
  cash: number | null;
  card: number | null;
  cheque: number | null;
}

export async function customerLatestBills(code: number, limit = 12): Promise<CustomerBill[]> {
  return query<CustomerBill>(
    `
SELECT TOP (${Math.max(1, Math.min(100, Math.floor(limit)))})
       t.VchCode AS vchCode, t.Date AS date, LTRIM(RTRIM(t.VchNo)) AS vchNo, s.Name AS series,
       ISNULL(li.lines, 0) AS lines, ISNULL(li.listValue, 0) AS listValue, ISNULL(li.discount, 0) AS lineDiscount,
       ISNULL(bs.discount, 0) AS billDiscount, t.VchAmtBaseCur AS amount,
       p.CashAmt AS cash, p.CCAmt1 + p.CCAmt2 + p.CCAmt3 AS card, p.ChequeAmt AS cheque
FROM Tran1 t
LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
LEFT JOIN POSDet p ON p.VchCode = t.VchCode
${alt(
  `OUTER APPLY (
  SELECT COUNT(*) AS lines, SUM(l.D4 * ABS(l.D1)) AS listValue, SUM(l.D10 * ABS(l.D1)) AS discount
  FROM Tran2 l WHERE l.VchCode = t.VchCode AND l.RecType = 2
) li
OUTER APPLY (
  SELECT SUM(b.Value3) AS discount FROM Tran2 b JOIN Master1 m ON m.Code = b.MasterCode1
  WHERE b.VchCode = t.VchCode AND b.RecType = 3 AND m.Name LIKE '%Discount%'
) bs`,
  // MySQL: the same totals per bill, for this customer's sales bills only.
  `LEFT JOIN (
  SELECT l.VchCode, COUNT(*) AS lines, SUM(l.D4 * ABS(l.D1)) AS listValue, SUM(l.D10 * ABS(l.D1)) AS discount
  FROM Tran2 l JOIN Tran1 h ON h.VchCode = l.VchCode
  WHERE l.RecType = 2 AND h.VchType = 9 AND h.MasterCode1 = @code
  GROUP BY l.VchCode
) li ON li.VchCode = t.VchCode
LEFT JOIN (
  SELECT b.VchCode, SUM(b.Value3) AS discount
  FROM Tran2 b JOIN Master1 m ON m.Code = b.MasterCode1 JOIN Tran1 h ON h.VchCode = b.VchCode
  WHERE b.RecType = 3 AND m.Name LIKE '%Discount%' AND h.VchType = 9 AND h.MasterCode1 = @code
  GROUP BY b.VchCode
) bs ON bs.VchCode = t.VchCode`,
)}
WHERE t.VchType = 9 AND t.MasterCode1 = @code
ORDER BY t.Date DESC, t.VchCode DESC;`,
    { code },
  );
}
