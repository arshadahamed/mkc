import "server-only";
import { query, queryMany } from "@/lib/db";
import { GROUP, VCH } from "@/lib/busy";
import { likeText } from "./common";

export interface VoucherRow {
  vchCode: number;
  vchType: number;
  date: Date;
  vchNo: string;
  series: string | null;
  partyCode: number | null;
  party: string | null;
  amount: number;
  cash: number | null;
  card: number | null;
  cheque: number | null;
  lines: number;
  total: number;
}

/** Columns a voucher list can be sorted by (whitelist: only these reach ORDER BY). */
export const VOUCHER_SORTS = {
  date: { sql: ["t.Date", "t.VchCode"], dir: "desc", label: "Date" },
  number: { sql: "LTRIM(RTRIM(t.VchNo))", dir: "asc", label: "Number", tie: "t.Date DESC" },
  party: { sql: "a.Name", dir: "asc", label: "Party", tie: "t.Date DESC" },
  series: { sql: "s.Name", dir: "asc", label: "Series", tie: "t.Date DESC" },
  lines: { sql: "lines", dir: "desc", label: "Lines", tie: "t.Date DESC" },
  amount: { sql: "t.VchAmtBaseCur", dir: "desc", label: "Amount", tie: "t.Date DESC" },
  cash: { sql: "ISNULL(p.CashAmt, 0)", dir: "desc", label: "Cash", tie: "t.Date DESC" },
  card: { sql: "ISNULL(p.CCAmt1 + p.CCAmt2 + p.CCAmt3, 0)", dir: "desc", label: "Card", tie: "t.Date DESC" },
  cheque: { sql: "ISNULL(p.ChequeAmt, 0)", dir: "desc", label: "Cheque", tie: "t.Date DESC" },
} as const satisfies Record<string, import("@/lib/sort").SortOption>;

export const PAY_FILTERS = ["any", "cash", "card", "cheque", "credit"] as const;
export type PayFilter = (typeof PAY_FILTERS)[number];
const PAY_SQL: Record<PayFilter, string> = {
  any: "1 = 1",
  cash: "ISNULL(p.CashAmt, 0) > 0",
  card: "ISNULL(p.CCAmt1 + p.CCAmt2 + p.CCAmt3, 0) > 0",
  cheque: "ISNULL(p.ChequeAmt, 0) > 0",
  // part or all of the bill left on the customer's account
  credit: "ISNULL(p.CashAmt, 0) + ISNULL(p.CCAmt1 + p.CCAmt2 + p.CCAmt3, 0) + ISNULL(p.ChequeAmt, 0) < t.VchAmtBaseCur - 0.005",
};

export interface VoucherFilter {
  types: number[];
  from: string;
  to: string;
  q?: string;
  series?: number;
  party?: number;
  minAmount?: number | null;
  maxAmount?: number | null;
  pay?: PayFilter;
  /** ORDER BY built by readSort() from VOUCHER_SORTS. */
  orderBy?: string;
  offset: number;
  pageSize: number;
}

function typeList(types: number[]): string {
  const clean = types.filter((t) => Number.isInteger(t) && t > 0 && t < 1000);
  return clean.length ? clean.join(",") : "-1";
}

function buildVoucherWhere(f: Omit<VoucherFilter, "offset" | "pageSize" | "orderBy">) {
  const hasQ = Boolean(f.q?.trim());
  const pay = f.pay ?? "any";
  // Build clean SARGable predicates (omitting unused catch-all OR clauses so SQL Server seeks indexes).
  const clauses = [
    `t.VchType IN (${typeList(f.types)})`,
    "t.Date BETWEEN CAST(@from AS datetime) AND CAST(@to AS datetime)",
  ];
  const params: Record<string, string | number | null> = {
    from: f.from,
    to: f.to,
  };
  if (f.series) {
    clauses.push("t.VchSeriesCode = @series");
    params.series = f.series;
  }
  if (f.party) {
    clauses.push("t.MasterCode1 = @party");
    params.party = f.party;
  }
  if (f.minAmount !== null && f.minAmount !== undefined) {
    clauses.push("t.VchAmtBaseCur >= @minAmt");
    params.minAmt = f.minAmount;
  }
  if (f.maxAmount !== null && f.maxAmount !== undefined) {
    clauses.push("t.VchAmtBaseCur <= @maxAmt");
    params.maxAmt = f.maxAmount;
  }
  if (pay !== "any") clauses.push(PAY_SQL[pay]);
  if (hasQ) {
    clauses.push("(LTRIM(t.VchNo) LIKE '%' + @q + '%' OR a.Name LIKE '%' + @q + '%')");
    params.q = likeText(f.q!);
  }
  return { where: clauses.join("\n    AND "), params, hasQ, pay };
}

export async function listVouchers(f: VoucherFilter) {
  const orderBy = f.orderBy || "t.Date DESC, t.VchCode DESC";
  const sortByLines = /\blines\b/i.test(orderBy);
  const { where, params: baseParams, hasQ, pay } = buildVoucherWhere(f);
  const params: Record<string, string | number | null> = {
    ...baseParams,
    offset: f.offset,
    pageSize: f.pageSize,
  };

  // When not sorting by line count (almost every view), paginate the matching 50 VchCodes into a table
  // variable first, then join Master1/POSDet and count Tran2 item lines ONLY on those 50 rows (~4.7x faster).
  if (!sortByLines) {
    const needsSeries = /\bs\./i.test(orderBy);
    const needsParty = hasQ || /\ba\./i.test(orderBy);
    const needsPos = pay !== "any" || /\bp\./i.test(orderBy);
    const pageJoins = [
      needsSeries ? "LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode" : "",
      needsParty ? "LEFT JOIN Master1 a ON a.Code = t.MasterCode1" : "",
      needsPos ? "LEFT JOIN POSDet p ON p.VchCode = t.VchCode" : "",
    ]
      .filter(Boolean)
      .join("\n");
    const summaryJoins = [
      hasQ ? "LEFT JOIN Master1 a ON a.Code = t.MasterCode1" : "",
      pay !== "any" ? "LEFT JOIN POSDet p ON p.VchCode = t.VchCode" : "",
    ]
      .filter(Boolean)
      .join("\n");
    const [rows, summary] = await queryMany(
      `
DECLARE @pg TABLE (rn int PRIMARY KEY, vchCode int);
INSERT @pg
SELECT rn, vchCode FROM (
  SELECT ROW_NUMBER() OVER (ORDER BY ${orderBy}) AS rn, t.VchCode AS vchCode
  FROM Tran1 t
  ${pageJoins}
  WHERE ${where}
) p
WHERE p.rn > @offset AND p.rn <= @offset + @pageSize;

SELECT t.VchCode AS vchCode, t.VchType AS vchType, t.Date AS date, LTRIM(RTRIM(t.VchNo)) AS vchNo,
       s.Name AS series, a.Code AS partyCode, a.Name AS party, t.VchAmtBaseCur AS amount,
       p.CashAmt AS cash, p.CCAmt1 + p.CCAmt2 + p.CCAmt3 AS card, p.ChequeAmt AS cheque,
       (SELECT COUNT(*) FROM Tran2 x WHERE x.VchCode = t.VchCode AND x.RecType = 2) AS lines
FROM @pg pg
JOIN Tran1 t ON t.VchCode = pg.vchCode
LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
LEFT JOIN Master1 a ON a.Code = t.MasterCode1
LEFT JOIN POSDet p ON p.VchCode = t.VchCode
ORDER BY pg.rn;

SELECT COUNT(*) AS count, ISNULL(SUM(t.VchAmtBaseCur), 0) AS amount
FROM Tran1 t
${summaryJoins}
WHERE ${where};
`,
      params,
    );
    const count = Number(summary[0]?.count ?? 0);
    return {
      rows: (rows as unknown as VoucherRow[]).map((r) => ({ ...r, total: count })),
      count,
      amount: Number(summary[0]?.amount ?? 0),
    };
  }

  // Sorting explicitly by line count: pre-aggregate Tran2 line counts once instead of a correlated subquery per row.
  const lineOrderBy = orderBy.replace(/\blines\b/g, "ISNULL(ln.lines, 0)");
  const [rows, summary] = await queryMany(
    `
WITH ln AS (
  SELECT VchCode, COUNT(*) AS lines FROM Tran2 WHERE RecType = 2 GROUP BY VchCode
),
p AS (
  SELECT t.VchCode AS vchCode, t.VchType AS vchType, t.Date AS date, LTRIM(RTRIM(t.VchNo)) AS vchNo,
         s.Name AS series, a.Code AS partyCode, a.Name AS party, t.VchAmtBaseCur AS amount,
         p.CashAmt AS cash, p.CCAmt1 + p.CCAmt2 + p.CCAmt3 AS card, p.ChequeAmt AS cheque,
         ISNULL(ln.lines, 0) AS lines,
         COUNT(*) OVER () AS total,
         ROW_NUMBER() OVER (ORDER BY ${lineOrderBy}) AS _rn
  FROM Tran1 t
  LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
  LEFT JOIN Master1 a ON a.Code = t.MasterCode1
  LEFT JOIN POSDet p ON p.VchCode = t.VchCode
  LEFT JOIN ln ON ln.VchCode = t.VchCode
  WHERE ${where}
)
SELECT vchCode, vchType, date, vchNo, series, partyCode, party, amount, cash, card, cheque, lines, total
FROM p
WHERE _rn > @offset AND _rn <= @offset + @pageSize
ORDER BY _rn;

SELECT COUNT(*) AS count, ISNULL(SUM(t.VchAmtBaseCur), 0) AS amount
FROM Tran1 t
LEFT JOIN Master1 a ON a.Code = t.MasterCode1
LEFT JOIN POSDet p ON p.VchCode = t.VchCode
WHERE ${where};
`,
    params,
  );
  return {
    rows: rows as unknown as VoucherRow[],
    count: Number(summary[0]?.count ?? 0),
    amount: Number(summary[0]?.amount ?? 0),
  };
}

export interface SalesSummary {
  count: number;
  amount: number;
  maxAmount: number;
  distinctCustomers: number;
  cashAmount: number;
  cashCount: number;
  cardAmount: number;
  cardCount: number;
  chequeAmount: number;
  chequeCount: number;
  creditAmount: number;
  creditCount: number;
}

/** Payment-mode and volume breakdown across all matching sales bills (not just the current page). */
export async function getSalesSummary(f: Omit<VoucherFilter, "offset" | "pageSize" | "orderBy">): Promise<SalesSummary> {
  const { where, params, hasQ } = buildVoucherWhere(f);
  const partyJoin = hasQ ? "LEFT JOIN Master1 a ON a.Code = t.MasterCode1" : "";
  const paidExpr = "ISNULL(p.CashAmt, 0) + ISNULL(p.CCAmt1 + p.CCAmt2 + p.CCAmt3, 0) + ISNULL(p.ChequeAmt, 0)";
  const rows = await query<Record<string, number>>(
    `
SELECT
  COUNT(*) AS count,
  ISNULL(SUM(t.VchAmtBaseCur), 0) AS amount,
  ISNULL(MAX(t.VchAmtBaseCur), 0) AS maxAmount,
  COUNT(DISTINCT t.MasterCode1) AS distinctCustomers,
  ISNULL(SUM(ISNULL(p.CashAmt, 0)), 0) AS cashAmount,
  ISNULL(SUM(CASE WHEN ISNULL(p.CashAmt, 0) > 0 THEN 1 ELSE 0 END), 0) AS cashCount,
  ISNULL(SUM(ISNULL(p.CCAmt1 + p.CCAmt2 + p.CCAmt3, 0)), 0) AS cardAmount,
  ISNULL(SUM(CASE WHEN ISNULL(p.CCAmt1 + p.CCAmt2 + p.CCAmt3, 0) > 0 THEN 1 ELSE 0 END), 0) AS cardCount,
  ISNULL(SUM(ISNULL(p.ChequeAmt, 0)), 0) AS chequeAmount,
  ISNULL(SUM(CASE WHEN ISNULL(p.ChequeAmt, 0) > 0 THEN 1 ELSE 0 END), 0) AS chequeCount,
  ISNULL(SUM(CASE WHEN t.VchAmtBaseCur - (${paidExpr}) > 0.005 THEN t.VchAmtBaseCur - (${paidExpr}) ELSE 0 END), 0) AS creditAmount,
  ISNULL(SUM(CASE WHEN ${paidExpr} < t.VchAmtBaseCur - 0.005 THEN 1 ELSE 0 END), 0) AS creditCount
FROM Tran1 t
${partyJoin}
LEFT JOIN POSDet p ON p.VchCode = t.VchCode
WHERE ${where}
`,
    params,
  );
  const r = rows[0] ?? {};
  return {
    count: Number(r.count ?? 0),
    amount: Number(r.amount ?? 0),
    maxAmount: Number(r.maxAmount ?? 0),
    distinctCustomers: Number(r.distinctCustomers ?? 0),
    cashAmount: Number(r.cashAmount ?? 0),
    cashCount: Number(r.cashCount ?? 0),
    cardAmount: Number(r.cardAmount ?? 0),
    cardCount: Number(r.cardCount ?? 0),
    chequeAmount: Number(r.chequeAmount ?? 0),
    chequeCount: Number(r.chequeCount ?? 0),
    creditAmount: Number(r.creditAmount ?? 0),
    creditCount: Number(r.creditCount ?? 0),
  };
}

/** Parties that appear on these voucher types (e.g. suppliers on purchases), for a filter. */
export async function listVoucherParties(types: number[]) {
  return query<{ code: number; name: string; vouchers: number }>(
    `SELECT a.Code AS code, a.Name AS name, COUNT(*) AS vouchers
     FROM Tran1 t JOIN Master1 a ON a.Code = t.MasterCode1
     WHERE t.VchType IN (${typeList(types)})
     GROUP BY a.Code, a.Name ORDER BY a.Name`,
  );
}

export async function listSeries(types: number[]) {
  return query<{ code: number; name: string; vouchers: number }>(
    `SELECT s.Code AS code, s.Name AS name, COUNT(*) AS vouchers
     FROM Tran1 t JOIN Master1 s ON s.Code = t.VchSeriesCode
     WHERE t.VchType IN (${typeList(types)})
     GROUP BY s.Code, s.Name ORDER BY s.Name`,
  );
}

export interface VoucherDetail {
  header: {
    vchCode: number;
    vchType: number;
    date: Date;
    vchNo: string;
    series: string | null;
    partyCode: number | null;
    party: string | null;
    partyType: number | null;
    partyGroup: string | null;
    mc: string | null;
    amount: number;
    address1: string | null;
    address2: string | null;
    mobile: string | null;
    telNo: string | null;
    narration1: string | null;
    narration2: string | null;
    notes: string | null;
    transport: string | null;
    vehicleNo: string | null;
    createdBy: string | null;
    modifiedBy: string | null;
  };
  items: {
    srNo: number;
    itemCode: number;
    item: string;
    alias: string;
    mc: string | null;
    qty: number;
    enteredQty: number;
    unit: string | null;
    /** The item's main unit; differs from `unit` when the line was sold loose. */
    mainUnit: string | null;
    loose: boolean;
    listPrice: number;
    discEntered: number;
    discPerUnit: number;
    rate: number;
    amount: number;
    mrp: number;
  }[];
  accounts: { srNo: number; accountCode: number; account: string; amount: number; narration: string }[];
  sundries: { name: string; base: number; amount: number }[];
  payment: {
    cash: number;
    card: number;
    cheque: number;
    tendered: number;
    cashNarr: string;
    cardNarr: string;
    chequeNarr: string;
  } | null;
  audit: { action: number; at: Date; user: string; computer: string }[];
  billRefs: { refNo: string; method: number; date: Date; dueDate: Date; amount: number; party: string }[];
}

export async function getVoucher(vchCode: number): Promise<VoucherDetail | null> {
  const [header, items, accounts, sundries, payment, audit, billRefs] = await queryMany(
    `
SELECT t.VchCode AS vchCode, t.VchType AS vchType, t.Date AS date, LTRIM(RTRIM(t.VchNo)) AS vchNo,
       s.Name AS series, a.Code AS partyCode, a.Name AS party, a.MasterType AS partyType, g.Name AS partyGroup,
       mc.Name AS mc, t.VchAmtBaseCur AS amount,
       ad.Address1 AS address1, ad.Address2 AS address2, ad.Mobile AS mobile, ad.TelNo AS telNo,
       o.Narration1 AS narration1, o.Narration2 AS narration2, CAST(o.VchNotes AS nvarchar(max)) AS notes,
       o.Transport AS transport, o.VehicleNo AS vehicleNo,
       NULLIF(t.CreatedBy, '') AS createdBy, NULLIF(t.ModifiedBy, '') AS modifiedBy
FROM Tran1 t
LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
LEFT JOIN Master1 a ON a.Code = t.MasterCode1
LEFT JOIN Master1 g ON g.Code = a.ParentGrp
LEFT JOIN Master1 mc ON mc.Code = t.MasterCode2
LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = t.MasterCode1
LEFT JOIN VchOtherInfo o ON o.VchCode = t.VchCode
WHERE t.VchCode = @vchCode;

SELECT l.SrNo AS srNo, i.Code AS itemCode, i.Name AS item, i.Alias AS alias, mc.Name AS mc,
       l.Value1 AS qty, l.D1 AS enteredQty, u.Name AS unit, mu.Name AS mainUnit,
       CAST(CASE WHEN l.CM3 <> 0 AND l.CM2 <> 0 AND l.CM3 <> l.CM2 THEN 1 ELSE 0 END AS bit) AS loose,
       l.D4 AS listPrice, l.D9 AS discEntered,
       l.D10 AS discPerUnit, l.D2 AS rate, l.D5 AS amount, l.D18 AS mrp
FROM Tran2 l
JOIN Master1 i ON i.Code = l.MasterCode1
LEFT JOIN Master1 mc ON mc.Code = l.MasterCode2
LEFT JOIN Master1 u ON u.Code = l.CM3
LEFT JOIN Master1 mu ON mu.Code = l.CM2
WHERE l.VchCode = @vchCode AND l.RecType = 2
ORDER BY l.SrNo;

SELECT l.SrNo AS srNo, a.Code AS accountCode, a.Name AS account, l.Value1 AS amount, l.ShortNar AS narration
FROM Tran2 l JOIN Master1 a ON a.Code = l.MasterCode1
WHERE l.VchCode = @vchCode AND l.RecType = 1
ORDER BY l.SrNo;

SELECT b.Name AS name, l.Value2 AS base, l.Value3 AS amount
FROM Tran2 l JOIN Master1 b ON b.Code = l.MasterCode1
WHERE l.VchCode = @vchCode AND l.RecType = 3
ORDER BY l.SrNo;

SELECT CashAmt AS cash, CCAmt1 + CCAmt2 + CCAmt3 AS card, ChequeAmt AS cheque, CashRecdAmt AS tendered,
       CashNarr AS cashNarr, CCNarr1 AS cardNarr, ChequeNarr AS chequeNarr
FROM POSDet WHERE VchCode = @vchCode;

SELECT Action AS action, ActionTime AS at, UserName AS [user], ComputerName AS computer
FROM CheckList WHERE Type = 2 AND Code = @vchCode ORDER BY ActionTime;

SELECT LTRIM(r.No) AS refNo, r.Method AS method, r.Date AS date, r.DueDate AS dueDate, r.Value1 AS amount, a.Name AS party
FROM Tran3 r LEFT JOIN Master1 a ON a.Code = r.MasterCode1
WHERE r.VchCode = @vchCode ORDER BY r.SrNo;
`,
    { vchCode },
  );
  if (!header.length) return null;
  return {
    header: header[0] as VoucherDetail["header"],
    items: items as VoucherDetail["items"],
    accounts: accounts as VoucherDetail["accounts"],
    sundries: sundries as VoucherDetail["sundries"],
    payment: (payment[0] as VoucherDetail["payment"]) ?? null,
    audit: audit as VoucherDetail["audit"],
    billRefs: billRefs as VoucherDetail["billRefs"],
  };
}

export interface LiveSaleItemPreview {
  name: string;
  qty: number;
  unit: string | null;
}

export interface LiveSaleRow {
  vchCode: number;
  vchNo: string;
  seriesCode: number | null;
  series: string | null;
  partyCode: number | null;
  party: string | null;
  createdBy: string | null;
  amount: number;
  cash: number;
  cashRecd: number;
  card: number;
  cheque: number;
  discountTotal: number;
  lines: number;
  topItems: LiveSaleItemPreview[];
  date: Date;
  createdAt: Date | null;
}

/** Highest Sales voucher code in the active financial year (cheap live watermark). */
export async function getLatestSaleCode(): Promise<number> {
  const rows = await query<{ latestCode: number }>(
    `SELECT ISNULL(MAX(VchCode), 0) AS latestCode FROM Tran1 WHERE VchType = ${VCH.SALES}`,
    {},
    { fresh: true, database: null },
  );
  return Number(rows[0]?.latestCode ?? 0);
}

/**
 * Checks for newly posted Sales vouchers (`Tran1.VchType = 9`) with `VchCode > afterCode`.
 * Fast path: only runs the lightweight MAX(VchCode) check when nothing new has arrived.
 */
export async function getNewSalesAfter(afterCode: number): Promise<{ latestCode: number; moreCount: number; sales: LiveSaleRow[] }> {
  const latestCode = await getLatestSaleCode();
  if (latestCode <= afterCode) return { latestCode, moreCount: 0, sales: [] };

  const [rows, countRows] = await queryMany(
    `
SELECT TOP 20
       t.VchCode AS vchCode,
       LTRIM(RTRIM(t.VchNo)) AS vchNo,
       t.VchSeriesCode AS seriesCode,
       s.Name AS series,
       CASE WHEN a.MasterType = 2 AND ISNULL(a.ParentGrp, 0) = ${GROUP.CUSTOMERS} THEN a.Code ELSE NULL END AS partyCode,
       CASE WHEN a.MasterType = 2 AND ISNULL(a.ParentGrp, 0) <> ${GROUP.CASH_IN_HAND} THEN a.Name ELSE NULL END AS party,
       NULLIF(LTRIM(RTRIM(t.CreatedBy)), '') AS createdBy,
       t.VchAmtBaseCur AS amount,
       ISNULL(p.CashAmt, 0) AS cash,
       ISNULL(p.CashRecdAmt, 0) AS cashRecd,
       ISNULL(p.CCAmt1 + p.CCAmt2 + p.CCAmt3, 0) AS card,
       ISNULL(p.ChequeAmt, 0) AS cheque,
       t.Date AS date,
       t.CreationTime AS createdAt
FROM Tran1 t
LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
LEFT JOIN Master1 a ON a.Code = t.MasterCode1
LEFT JOIN POSDet p ON p.VchCode = t.VchCode
WHERE t.VchType = ${VCH.SALES} AND t.VchCode > @after
ORDER BY t.VchCode DESC;

SELECT COUNT(*) AS newCount
FROM Tran1
WHERE VchType = ${VCH.SALES} AND VchCode > @after;
`,
    { after: afterCode },
    { fresh: true, database: null },
  );

  const rawRows = rows as unknown as Array<Omit<LiveSaleRow, "discountTotal" | "lines" | "topItems">>;
  const vchCodes = rawRows
    .map((r) => Number(r.vchCode))
    .filter((n) => Number.isSafeInteger(n) && n > 0);

  const lineStats = new Map<number, { lines: number; discountTotal: number; topItems: LiveSaleItemPreview[] }>();
  const creatorByCode = new Map<number, string>();
  if (vchCodes.length > 0) {
    const [lineRows, auditRows] = await queryMany(
      `
SELECT l.VchCode AS vchCode,
       i.Name AS itemName,
       ABS(l.D1) AS qty,
       ISNULL(u.Name, mu.Name) AS unit,
       ABS(l.D1) * ISNULL(l.D10, 0) AS discAmt
FROM Tran2 l
LEFT JOIN Master1 i ON i.Code = l.MasterCode1
LEFT JOIN Master1 u ON u.Code = l.CM3
LEFT JOIN Master1 mu ON mu.Code = l.CM2
WHERE l.RecType = 2 AND l.VchCode IN (${vchCodes.join(",")})
ORDER BY l.VchCode, l.SrNo;

SELECT Code AS vchCode, NULLIF(LTRIM(RTRIM(UserName)), '') AS userName
FROM CheckList
WHERE Type = 2 AND Action = 1 AND Code IN (${vchCodes.join(",")})
ORDER BY ActionTime;`,
      {},
      { fresh: true, database: null },
    );

    for (const ar of auditRows as unknown as Array<{ vchCode: number; userName: string | null }>) {
      const code = Number(ar.vchCode);
      if (ar.userName && !creatorByCode.has(code)) {
        creatorByCode.set(code, String(ar.userName).trim());
      }
    }

    for (const lr of lineRows as unknown as Array<{
      vchCode: number;
      itemName: string | null;
      qty: number;
      unit: string | null;
      discAmt: number;
    }>) {
      const code = Number(lr.vchCode);
      let entry = lineStats.get(code);
      if (!entry) {
        entry = { lines: 0, discountTotal: 0, topItems: [] };
        lineStats.set(code, entry);
      }
      entry.lines += 1;
      entry.discountTotal += Number(lr.discAmt ?? 0);
      if (entry.topItems.length < 3 && lr.itemName) {
        entry.topItems.push({
          name: String(lr.itemName).trim(),
          qty: Number(lr.qty ?? 0),
          unit: lr.unit ? String(lr.unit).trim() : null,
        });
      }
    }
  }

  const list: LiveSaleRow[] = rawRows.map((r) => {
    const vchCode = Number(r.vchCode);
    const st = lineStats.get(vchCode);
    return {
      ...r,
      vchCode,
      seriesCode: r.seriesCode === null || r.seriesCode === undefined ? null : Number(r.seriesCode),
      partyCode: r.partyCode === null || r.partyCode === undefined ? null : Number(r.partyCode),
      party: r.party ? String(r.party).trim() : null,
      createdBy: (r.createdBy ? String(r.createdBy).trim() : null) ?? creatorByCode.get(vchCode) ?? null,
      amount: Number(r.amount ?? 0),
      cash: Number(r.cash ?? 0),
      cashRecd: Number(r.cashRecd ?? 0),
      card: Number(r.card ?? 0),
      cheque: Number(r.cheque ?? 0),
      discountTotal: Math.round(Number(st?.discountTotal ?? 0) * 100) / 100,
      lines: st?.lines ?? 0,
      topItems: st?.topItems ?? [],
      createdAt: r.createdAt ?? null,
    };
  });
  // Chronological order so popups stack naturally oldest -> newest.
  list.reverse();
  const totalNew = Number(countRows[0]?.newCount ?? list.length);
  return { latestCode, moreCount: Math.max(0, totalNew - list.length), sales: list };
}
