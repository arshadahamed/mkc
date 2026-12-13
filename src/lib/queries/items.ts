import "server-only";
import { query, queryMany } from "@/lib/db";
import { likeText } from "./common";

/** Opening stock (Tran4) + every item line (Tran2 RecType 2). Quantities are in the item's main unit. */
const STOCK_CTE = `
op AS (SELECT MasterCode1 AS code, SUM(D1) AS q, SUM(D3) AS v FROM Tran4 GROUP BY MasterCode1),
mv AS (SELECT MasterCode1 AS code, SUM(Value1) AS q,
              MAX(CASE WHEN VchType = 9 THEN Date END) AS lastSale,
              MAX(CASE WHEN VchType = 2 THEN Date END) AS lastPurchase
       FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1)`;

export interface ItemRow {
  code: number;
  name: string;
  nameSl: string | null;
  alias: string;
  unit: string | null;
  altUnit: string | null;
  conv: number;
  /** List price (MRP), BUSY D2. See lib/units.ts for how each price is used. */
  salePrice: number;
  /** Counter price, BUSY D3. */
  wholesalePrice: number;
  purchasePrice: number;
  /** Loose price per alternate unit, BUSY D21 (0 when not set). */
  loosePrice: number;
  supplier: string | null;
  supplierCode: number | null;
  stock: number;
  stockValue: number;
  lastSale: Date | null;
  lastPurchase: Date | null;
  deactivated: boolean;
  blocked: boolean;
  total: number;
}

/** Sort whitelist for item lists (items page, price list, CSV exports). */
export const ITEM_SORTS = {
  name: { sql: "x.name", dir: "asc", label: "Name" },
  code: { sql: ["LEN(x.alias)", "x.alias"], dir: "asc", label: "Item code", tie: "x.name ASC" },
  supplier: { sql: "x.supplier", dir: "asc", label: "Supplier", tie: "x.name ASC" },
  unit: { sql: "x.unit", dir: "asc", label: "Unit", tie: "x.name ASC" },
  salePrice: { sql: "x.salePrice", dir: "desc", label: "List price (MRP)", tie: "x.name ASC" },
  wholesalePrice: { sql: "x.wholesalePrice", dir: "desc", label: "Counter price", tie: "x.name ASC" },
  loosePrice: { sql: "x.loosePrice", dir: "desc", label: "Loose price", tie: "x.name ASC" },
  purchasePrice: { sql: "x.purchasePrice", dir: "desc", label: "Purchase price", tie: "x.name ASC" },
  stock: { sql: "x.stock", dir: "desc", label: "Stock", tie: "x.name ASC" },
  value: { sql: "x.stockValue", dir: "desc", label: "Stock value", tie: "x.name ASC" },
  lastSale: { sql: "x.lastSale", dir: "desc", label: "Last sold", tie: "x.name ASC" },
} as const satisfies Record<string, import("@/lib/sort").SortOption>;

export const STOCK_FILTERS = {
  all: "1 = 1",
  inStock: "x.stock > 0.0005",
  zero: "ABS(x.stock) <= 0.0005",
  negative: "x.stock < -0.0005",
} as const;
export type StockFilter = keyof typeof STOCK_FILTERS;

/** "Last sold" filter, counted back from the newest voucher in BUSY. Finds slow movers. */
export const SOLD_FILTERS = {
  any: "1 = 1",
  sold30: "x.lastSale >= DATEADD(day, -30, @ref)",
  notSold30: "(x.lastSale IS NULL OR x.lastSale < DATEADD(day, -30, @ref))",
  notSold90: "(x.lastSale IS NULL OR x.lastSale < DATEADD(day, -90, @ref))",
  never: "x.lastSale IS NULL",
} as const;
export type SoldFilter = keyof typeof SOLD_FILTERS;

/** Items with a real second unit (not BUSY's unused 1:1 pairs), or a loose price per that unit. */
export const UNIT_FILTERS = {
  any: "1 = 1",
  two: "i.CM2 <> i.CM1 AND i.D1 > 0 AND ABS(i.D1 - 1) > 0.000001",
  loose: "i.D21 <> 0",
} as const;
export type UnitFilter = keyof typeof UNIT_FILTERS;

export async function listItems(opts: {
  q: string;
  stock: StockFilter;
  /** ORDER BY from readSort(sp, ITEM_SORTS, ...). */
  orderBy: string;
  supplier: number;
  sold?: SoldFilter;
  units?: UnitFilter;
  minPrice?: number | null;
  maxPrice?: number | null;
  /** Only items that have a list or counter price set in BUSY. */
  pricedOnly?: boolean;
  /** Exclude items marked DeactiveMaster or BlockedMaster in BUSY. */
  hideDeactivated?: boolean;
  offset: number;
  pageSize: number;
}) {
  const sql = `
DECLARE @ref datetime = (SELECT MAX(Date) FROM Tran1 WHERE VchType <> 61);
WITH ${STOCK_CTE},
x AS (
  SELECT i.Code AS code, i.Name AS name, NULLIF(LTRIM(RTRIM(ISNULL(i.NameSL, ''))), '') AS nameSl, i.Alias AS alias, u.Name AS unit, au.Name AS altUnit, i.D1 AS conv,
         i.D2 AS salePrice, i.D3 AS wholesalePrice, i.D4 AS purchasePrice, i.D21 AS loosePrice,
         sup.Name AS supplier, sup.Code AS supplierCode,
         ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock,
         CASE WHEN ISNULL(op.q, 0) + ISNULL(mv.q, 0) > 0 THEN (ISNULL(op.q, 0) + ISNULL(mv.q, 0)) * i.D4 ELSE 0 END AS stockValue,
         mv.lastSale, mv.lastPurchase,
         CAST(ISNULL(i.DeactiveMaster, 0) AS bit) AS deactivated,
         CAST(ISNULL(i.BlockedMaster, 0) AS bit) AS blocked
  FROM Master1 i
  LEFT JOIN Master1 u ON u.Code = i.CM1
  LEFT JOIN Master1 au ON au.Code = i.CM2 AND i.CM2 <> i.CM1
  LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
  LEFT JOIN op ON op.code = i.Code
  LEFT JOIN mv ON mv.code = i.Code
  WHERE i.MasterType = 6
    AND (@q = '' OR i.Name LIKE '%' + @q + '%' OR ISNULL(i.NameSL, '') LIKE '%' + @q + '%' OR i.Alias = @qExact)
    AND (@supplier = 0 OR i.CM9 = @supplier)
    AND (@pricedOnly = 0 OR i.D2 <> 0 OR i.D3 <> 0)
    AND (@hideDeactivated = 0 OR (ISNULL(i.DeactiveMaster, 0) = 0 AND ISNULL(i.BlockedMaster, 0) = 0))
    AND (@minPrice IS NULL OR i.D2 >= @minPrice)
    AND (@maxPrice IS NULL OR i.D2 <= @maxPrice)
    AND ${UNIT_FILTERS[opts.units ?? "any"]}
),
p AS (
  SELECT x.*, COUNT(*) OVER () AS total,
         ROW_NUMBER() OVER (ORDER BY ${opts.orderBy}) AS _rn
  FROM x WHERE ${STOCK_FILTERS[opts.stock]} AND ${SOLD_FILTERS[opts.sold ?? "any"]}
)
SELECT code, name, nameSl, alias, unit, altUnit, conv, salePrice, wholesalePrice, purchasePrice, loosePrice,
       supplier, supplierCode, stock, stockValue, lastSale, lastPurchase, deactivated, blocked, total
FROM p
WHERE _rn > @offset AND _rn <= @offset + @pageSize
ORDER BY _rn;`;
  const rows = await query<ItemRow>(sql, {
    q: likeText(opts.q),
    qExact: opts.q,
    supplier: opts.supplier,
    pricedOnly: opts.pricedOnly ? 1 : 0,
    hideDeactivated: opts.hideDeactivated ? 1 : 0,
    minPrice: opts.minPrice ?? null,
    maxPrice: opts.maxPrice ?? null,
    offset: opts.offset,
    pageSize: opts.pageSize,
  });
  return {
    rows: rows.map((r) => ({ ...r, deactivated: Boolean(r.deactivated), blocked: Boolean(r.blocked) })),
    total: rows[0]?.total ?? 0,
  };
}

export async function listItemSuppliers() {
  return query<{ code: number; name: string; items: number }>(
    `SELECT s.Code AS code, s.Name AS name, COUNT(*) AS items
     FROM Master1 i JOIN Master1 s ON s.Code = i.CM9 AND s.MasterType = 2
     WHERE i.MasterType = 6 GROUP BY s.Code, s.Name ORDER BY s.Name`,
  );
}

export interface ItemDetail {
  item: {
    code: number;
    name: string;
    nameSl: string | null;
    alias: string;
    printName: string;
    group: string | null;
    unit: string | null;
    altUnit: string | null;
    conv: number;
    salePrice: number;
    wholesalePrice: number;
    purchasePrice: number;
    loosePrice: number;
    /** MRP from BUSY's item extras; usually the same as the list price. */
    mrp: number | null;
    supplier: string | null;
    supplierCode: number | null;
    hsn: string | null;
    createdBy: string | null;
    createdAt: Date | null;
    modifiedBy: string | null;
    modifiedAt: Date | null;
    openingQty: number;
    openingValue: number;
    stockNow: number;
    deactivated: boolean;
    blocked: boolean;
  };
  openingAtFrom: number;
  movements: {
    date: Date;
    vchCode: number;
    vchType: number;
    vchNo: string;
    party: string | null;
    partyCode: number | null;
    /** In the main unit, signed (out is negative). */
    qty: number;
    /** As typed on the bill, in `enteredUnit`; the rate is per this unit. */
    enteredQty: number;
    enteredUnit: string | null;
    loose: boolean;
    rate: number;
    discPerUnit: number;
    amount: number;
  }[];
  totals: { vchType: number; qty: number; amount: number; lines: number }[];
  topCustomers: { code: number; name: string; qty: number; amount: number; bills: number }[];
  /** Sales in the period split by the unit they were sold in (bags vs loose kg). */
  salesByUnit: { unit: string | null; loose: boolean; enteredQty: number; mainQty: number; lines: number; amount: number; avgRate: number }[];
  /** Every loose line ever (any voucher): main units BUSY moved vs quantity typed, to catch wrong conversions. */
  looseCheck: { recorded: number; entered: number; lines: number };
}

export const MOVEMENT_LIMIT = 3000;

/**
 * Net sales of one item per month, YYYY-MM (sales less sales returns, line amounts), for the month strip on the item
 * page. Sales lines carry a negative amount and returns a positive one, so the net is minus their sum.
 */
export async function itemMonthlySales(code: number): Promise<Record<string, number>> {
  const rows = await query<{ m: string; v: number }>(
    `SELECT CONVERT(char(7), Date, 126) AS m, SUM(-Value3) AS v
     FROM Tran2 WHERE RecType = 2 AND VchType IN (3, 9) AND MasterCode1 = @code
     GROUP BY CONVERT(char(7), Date, 126)`,
    { code },
  );
  return Object.fromEntries(rows.map((r) => [r.m, Number(r.v)]));
}

export async function getItem(code: number, from: string, to: string): Promise<ItemDetail | null> {
  const [item, opening, movements, totals, topCustomers, salesByUnit, looseCheck] = await queryMany(
    `
DECLARE @f datetime = CAST(@from AS datetime), @t datetime = CAST(@to AS datetime);

SELECT i.Code AS code, i.Name AS name, NULLIF(LTRIM(RTRIM(ISNULL(i.NameSL, ''))), '') AS nameSl, i.Alias AS alias, i.PrintName AS printName, g.Name AS [group],
       u.Name AS unit, au.Name AS altUnit, i.D1 AS conv, i.D2 AS salePrice, i.D3 AS wholesalePrice, i.D4 AS purchasePrice,
       i.D21 AS loosePrice, (SELECT TOP 1 NULLIF(ms.D1, 0) FROM MasterSupport ms WHERE ms.MasterCode = i.Code AND ms.MasterType = 6 AND ms.I1 = 101) AS mrp,
       sup.Name AS supplier, sup.Code AS supplierCode, NULLIF(i.HSNCode, '') AS hsn,
       NULLIF(i.CreatedBy, '') AS createdBy, i.CreationTime AS createdAt, NULLIF(i.ModifiedBy, '') AS modifiedBy, i.ModificationTime AS modifiedAt,
       ISNULL((SELECT SUM(D1) FROM Tran4 WHERE MasterCode1 = i.Code), 0) AS openingQty,
       ISNULL((SELECT SUM(D3) FROM Tran4 WHERE MasterCode1 = i.Code), 0) AS openingValue,
       ISNULL((SELECT SUM(D1) FROM Tran4 WHERE MasterCode1 = i.Code), 0)
         + ISNULL((SELECT SUM(Value1) FROM Tran2 WHERE RecType = 2 AND MasterCode1 = i.Code), 0) AS stockNow,
       CAST(ISNULL(i.DeactiveMaster, 0) AS bit) AS deactivated,
       CAST(ISNULL(i.BlockedMaster, 0) AS bit) AS blocked
FROM Master1 i
LEFT JOIN Master1 g ON g.Code = i.ParentGrp
LEFT JOIN Master1 u ON u.Code = i.CM1
LEFT JOIN Master1 au ON au.Code = i.CM2 AND i.CM2 <> i.CM1
LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
WHERE i.Code = @code AND i.MasterType = 6;

SELECT ISNULL((SELECT SUM(D1) FROM Tran4 WHERE MasterCode1 = @code), 0)
     + ISNULL((SELECT SUM(Value1) FROM Tran2 WHERE RecType = 2 AND MasterCode1 = @code AND Date < @f), 0) AS q;

SELECT TOP (${MOVEMENT_LIMIT}) l.Date AS date, l.VchCode AS vchCode, l.VchType AS vchType, LTRIM(RTRIM(h.VchNo)) AS vchNo,
       a.Name AS party, a.Code AS partyCode, l.Value1 AS qty, ABS(l.D1) AS enteredQty, eu.Name AS enteredUnit,
       CAST(CASE WHEN l.CM3 <> 0 AND l.CM2 <> 0 AND l.CM3 <> l.CM2 THEN 1 ELSE 0 END AS bit) AS loose,
       l.D2 AS rate, l.D10 AS discPerUnit, ABS(l.Value3) AS amount
FROM Tran2 l
JOIN Tran1 h ON h.VchCode = l.VchCode
LEFT JOIN Master1 a ON a.Code = h.MasterCode1
LEFT JOIN Master1 eu ON eu.Code = l.CM3
WHERE l.RecType = 2 AND l.MasterCode1 = @code AND l.Date BETWEEN @f AND @t
ORDER BY l.Date, l.VchCode, l.SrNo;

SELECT VchType AS vchType, SUM(Value1) AS qty, SUM(ABS(Value3)) AS amount, COUNT(*) AS lines
FROM Tran2 WHERE RecType = 2 AND MasterCode1 = @code AND Date BETWEEN @f AND @t
GROUP BY VchType ORDER BY VchType;

SELECT TOP 10 a.Code AS code, a.Name AS name, SUM(-l.Value1) AS qty, SUM(-l.Value3) AS amount, COUNT(DISTINCT l.VchCode) AS bills
FROM Tran2 l JOIN Tran1 h ON h.VchCode = l.VchCode JOIN Master1 a ON a.Code = h.MasterCode1
WHERE l.RecType = 2 AND l.VchType = 9 AND l.MasterCode1 = @code AND l.Date BETWEEN @f AND @t
GROUP BY a.Code, a.Name ORDER BY amount DESC;

SELECT eu.Name AS unit, CAST(MAX(CASE WHEN l.CM3 <> 0 AND l.CM2 <> 0 AND l.CM3 <> l.CM2 THEN 1 ELSE 0 END) AS bit) AS loose,
       SUM(-l.D1) AS enteredQty, SUM(-l.Value1) AS mainQty, COUNT(*) AS lines, SUM(-l.Value3) AS amount,
       CASE WHEN SUM(-l.D1) <> 0 THEN SUM(-l.Value3) / SUM(-l.D1) ELSE 0 END AS avgRate
FROM Tran2 l LEFT JOIN Master1 eu ON eu.Code = l.CM3
WHERE l.RecType = 2 AND l.VchType = 9 AND l.MasterCode1 = @code AND l.Date BETWEEN @f AND @t
GROUP BY eu.Name ORDER BY SUM(-l.Value3) DESC;

SELECT ISNULL(SUM(l.Value1), 0) AS recorded, ISNULL(SUM(SIGN(l.Value1) * ABS(l.D1)), 0) AS entered, COUNT(*) AS lines
FROM Tran2 l WHERE l.RecType = 2 AND l.MasterCode1 = @code AND l.CM3 <> 0 AND l.CM2 <> 0 AND l.CM3 <> l.CM2;
`,
    { code, from, to },
  );
  if (!item.length) return null;
  return {
    item: item[0] as ItemDetail["item"],
    openingAtFrom: Number(opening[0]?.q ?? 0),
    movements: movements as ItemDetail["movements"],
    totals: totals as ItemDetail["totals"],
    topCustomers: topCustomers as ItemDetail["topCustomers"],
    salesByUnit: salesByUnit as ItemDetail["salesByUnit"],
    looseCheck: (looseCheck[0] ?? { recorded: 0, entered: 0, lines: 0 }) as ItemDetail["looseCheck"],
  };
}
