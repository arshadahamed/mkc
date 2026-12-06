import "server-only";
import { query } from "@/lib/db";
import { GROUP, VCH } from "@/lib/busy";
import { likeText } from "./common";

export const PAYMENT_FLOW_FILTERS = ["all", "receipts", "payments"] as const;
export type PaymentFlowFilter = (typeof PAYMENT_FLOW_FILTERS)[number];

export interface PaymentRow {
  vchCode: number;
  vchType: number;
  date: Date;
  vchNo: string;
  series: string | null;
  amount: number;
  accountCode: number | null;
  accountName: string | null;
  accountGroupCode: number | null;
  accountGroup: string | null;
  partyCode: number | null;
  partyName: string | null;
  partyGroup: string | null;
  partyLines: number;
  narration: string | null;
  billRef: string | null;
  refCount: number;
  total: number;
}

export interface PaymentAccountBreakdown {
  accountCode: number;
  accountName: string;
  accountGroupCode: number | null;
  accountGroup: string | null;
  count: number;
  receiptCount: number;
  paymentCount: number;
  receiptAmount: number;
  paymentAmount: number;
  totalAmount: number;
}

export interface PaymentsSummary {
  count: number;
  receiptCount: number;
  receiptAmount: number;
  paymentCount: number;
  paymentAmount: number;
  maxAmount: number;
  distinctParties: number;
  cashAmount: number;
  bankAmount: number;
  /** Counts across both flows for the active period/search/party/account/range (ignoring `flow`). */
  scopeTotalCount: number;
  scopeReceiptCount: number;
  scopePaymentCount: number;
}

export const PAYMENT_SORTS = {
  date: { sql: ["base.date", "base.vchCode"], dir: "desc", label: "Date" },
  amount: { sql: "base.amount", dir: "desc", label: "Amount", tie: "base.date DESC, base.vchCode DESC" },
  party: { sql: "base.partyName", dir: "asc", label: "Party", tie: "base.date DESC, base.vchCode DESC" },
  account: { sql: "base.accountName", dir: "asc", label: "Cash / Bank", tie: "base.date DESC, base.vchCode DESC" },
  number: { sql: "base.vchNo", dir: "asc", label: "Number", tie: "base.date DESC, base.vchCode DESC" },
  type: { sql: "base.vchType", dir: "asc", label: "Type", tie: "base.date DESC, base.vchCode DESC" },
} as const satisfies Record<string, import("@/lib/sort").SortOption>;

export interface PaymentFilter {
  from: string;
  to: string;
  flow?: PaymentFlowFilter;
  q?: string;
  party?: number;
  account?: number;
  minAmount?: number | null;
  maxAmount?: number | null;
  orderBy?: string;
  offset: number;
  pageSize: number;
}

const CASH_FLOW_TYPES = `${VCH.RECEIPT}, ${VCH.PAYMENT}`;

/**
 * Shared CTE extracting both sides of every BUSY Receipt (14) and Payment (19):
 * - Cash/Bank account (`Tran1.MasterCode1`, e.g. CASH-2, CHQ IN HAND, Cash, CARD)
 * - Primary counterparty (`Tran2` RecType=1 largest opposite line, e.g. customer or supplier)
 * - Narration (`Tran2.ShortNar` / `VchOtherInfo.Narration1`) and Bill/Cheque Ref (`Tran3.No`).
 */
const BASE_CTE = `
WITH cb AS (
  SELECT t.VchCode,
         t.VchType,
         t.Date,
         LTRIM(RTRIM(t.VchNo)) AS vchNo,
         t.VchSeriesCode AS seriesCode,
         t.VchAmtBaseCur AS amount,
         t.MasterCode1 AS accountCode
  FROM Tran1 t
  WHERE t.VchType IN (${CASH_FLOW_TYPES})
    AND t.Date BETWEEN CAST(@from AS datetime) AND CAST(@to AS datetime)
),
plines AS (
  SELECT l.VchCode,
         l.MasterCode1 AS partyCode,
         NULLIF(LTRIM(RTRIM(l.ShortNar)), '') AS shortNar,
         ROW_NUMBER() OVER (PARTITION BY l.VchCode ORDER BY ABS(l.Value1) DESC, l.SrNo ASC) AS rn,
         COUNT(*) OVER (PARTITION BY l.VchCode) AS lineCount
  FROM Tran2 l
  JOIN cb ON cb.VchCode = l.VchCode
  WHERE l.RecType = 1 AND l.MasterCode1 <> cb.accountCode
),
refs AS (
  SELECT r.VchCode,
         MIN(NULLIF(LTRIM(RTRIM(r.No)), '')) AS billRef,
         COUNT(*) AS refCount
  FROM Tran3 r
  JOIN cb ON cb.VchCode = r.VchCode
  GROUP BY r.VchCode
),
base AS (
  SELECT cb.VchCode AS vchCode,
         cb.VchType AS vchType,
         cb.Date AS date,
         cb.vchNo,
         s.Name AS series,
         cb.amount,
         cb.accountCode,
         acc.Name AS accountName,
         acc.ParentGrp AS accountGroupCode,
         ag.Name AS accountGroup,
         pl.partyCode,
         p.Name AS partyName,
         pg.Name AS partyGroup,
         ISNULL(pl.lineCount, 0) AS partyLines,
         NULLIF(LTRIM(RTRIM(ISNULL(NULLIF(pl.shortNar, ''), ISNULL(o.Narration1, '')))), '') AS narration,
         rf.billRef,
         ISNULL(rf.refCount, 0) AS refCount
  FROM cb
  LEFT JOIN Master1 s ON s.Code = cb.seriesCode
  LEFT JOIN Master1 acc ON acc.Code = cb.accountCode
  LEFT JOIN Master1 ag ON ag.Code = acc.ParentGrp
  LEFT JOIN plines pl ON pl.VchCode = cb.VchCode AND pl.rn = 1
  LEFT JOIN Master1 p ON p.Code = pl.partyCode
  LEFT JOIN Master1 pg ON pg.Code = p.ParentGrp
  LEFT JOIN VchOtherInfo o ON o.VchCode = cb.VchCode
  LEFT JOIN refs rf ON rf.VchCode = cb.VchCode
)`;

function buildPredicates(f: Omit<PaymentFilter, "offset" | "pageSize" | "orderBy">, includeFlow: boolean) {
  const clauses: string[] = ["1 = 1"];
  const params: Record<string, string | number | null> = {
    from: f.from,
    to: f.to,
  };
  const flow = f.flow ?? "all";
  if (includeFlow) {
    if (flow === "receipts") clauses.push(`base.vchType = ${VCH.RECEIPT}`);
    else if (flow === "payments") clauses.push(`base.vchType = ${VCH.PAYMENT}`);
  }
  if (f.account) {
    clauses.push("base.accountCode = @account");
    params.account = f.account;
  }
  if (f.party) {
    clauses.push("base.partyCode = @party");
    params.party = f.party;
  }
  if (f.minAmount !== null && f.minAmount !== undefined) {
    clauses.push("base.amount >= @minAmt");
    params.minAmt = f.minAmount;
  }
  if (f.maxAmount !== null && f.maxAmount !== undefined) {
    clauses.push("base.amount <= @maxAmt");
    params.maxAmt = f.maxAmount;
  }
  if (f.q?.trim()) {
    clauses.push(
      "(base.vchNo LIKE '%' + @q + '%' OR ISNULL(base.partyName, '') LIKE '%' + @q + '%' OR ISNULL(base.accountName, '') LIKE '%' + @q + '%' OR ISNULL(base.narration, '') LIKE '%' + @q + '%' OR ISNULL(base.billRef, '') LIKE '%' + @q + '%')",
    );
    params.q = likeText(f.q);
  }
  return { where: clauses.join("\n  AND "), params };
}

export async function listPaymentsAndReceipts(f: PaymentFilter): Promise<{ rows: PaymentRow[]; total: number }> {
  const orderBy = f.orderBy || "base.date DESC, base.vchCode DESC";
  const { where, params } = buildPredicates(f, true);
  const rows = await query<PaymentRow>(
    `${BASE_CTE},
p AS (
  SELECT base.*, COUNT(*) OVER () AS total,
         ROW_NUMBER() OVER (ORDER BY ${orderBy}) AS _rn
  FROM base
  WHERE ${where}
)
SELECT vchCode, vchType, date, vchNo, series, amount, accountCode, accountName, accountGroupCode, accountGroup,
       partyCode, partyName, partyGroup, partyLines, narration, billRef, refCount, total
FROM p
WHERE _rn > @offset AND _rn <= @offset + @pageSize
ORDER BY _rn;`,
    { ...params, offset: f.offset, pageSize: f.pageSize },
  );
  return {
    rows: rows.map((r) => ({
      ...r,
      vchCode: Number(r.vchCode),
      vchType: Number(r.vchType),
      amount: Number(r.amount ?? 0),
      accountCode: r.accountCode === null ? null : Number(r.accountCode),
      accountGroupCode: r.accountGroupCode === null ? null : Number(r.accountGroupCode),
      partyCode: r.partyCode === null ? null : Number(r.partyCode),
      partyLines: Number(r.partyLines ?? 0),
      refCount: Number(r.refCount ?? 0),
      total: Number(r.total ?? 0),
    })),
    total: Number(rows[0]?.total ?? 0),
  };
}

export async function getPaymentsSummary(f: Omit<PaymentFilter, "offset" | "pageSize" | "orderBy">): Promise<PaymentsSummary> {
  const { where, params } = buildPredicates(f, false);
  const flow = f.flow ?? "all";
  const flowCond =
    flow === "receipts" ? `base.vchType = ${VCH.RECEIPT}` : flow === "payments" ? `base.vchType = ${VCH.PAYMENT}` : "1 = 1";

  const rows = await query<Record<string, number>>(
    `${BASE_CTE}
SELECT
  COUNT(*) AS scopeTotalCount,
  ISNULL(SUM(CASE WHEN base.vchType = ${VCH.RECEIPT} THEN 1 ELSE 0 END), 0) AS scopeReceiptCount,
  ISNULL(SUM(CASE WHEN base.vchType = ${VCH.PAYMENT} THEN 1 ELSE 0 END), 0) AS scopePaymentCount,
  ISNULL(SUM(CASE WHEN ${flowCond} THEN 1 ELSE 0 END), 0) AS count,
  ISNULL(SUM(CASE WHEN ${flowCond} AND base.vchType = ${VCH.RECEIPT} THEN 1 ELSE 0 END), 0) AS receiptCount,
  ISNULL(SUM(CASE WHEN ${flowCond} AND base.vchType = ${VCH.RECEIPT} THEN base.amount ELSE 0 END), 0) AS receiptAmount,
  ISNULL(SUM(CASE WHEN ${flowCond} AND base.vchType = ${VCH.PAYMENT} THEN 1 ELSE 0 END), 0) AS paymentCount,
  ISNULL(SUM(CASE WHEN ${flowCond} AND base.vchType = ${VCH.PAYMENT} THEN base.amount ELSE 0 END), 0) AS paymentAmount,
  ISNULL(MAX(CASE WHEN ${flowCond} THEN base.amount ELSE 0 END), 0) AS maxAmount,
  COUNT(DISTINCT CASE WHEN ${flowCond} THEN base.partyCode ELSE NULL END) AS distinctParties,
  ISNULL(SUM(CASE WHEN ${flowCond} AND base.accountGroupCode = ${GROUP.CASH_IN_HAND} THEN base.amount ELSE 0 END), 0) AS cashAmount,
  ISNULL(SUM(CASE WHEN ${flowCond} AND base.accountGroupCode <> ${GROUP.CASH_IN_HAND} THEN base.amount ELSE 0 END), 0) AS bankAmount
FROM base
WHERE ${where};`,
    params,
  );

  const r = rows[0] ?? {};
  return {
    count: Number(r.count ?? 0),
    receiptCount: Number(r.receiptCount ?? 0),
    receiptAmount: Number(r.receiptAmount ?? 0),
    paymentCount: Number(r.paymentCount ?? 0),
    paymentAmount: Number(r.paymentAmount ?? 0),
    maxAmount: Number(r.maxAmount ?? 0),
    distinctParties: Number(r.distinctParties ?? 0),
    cashAmount: Number(r.cashAmount ?? 0),
    bankAmount: Number(r.bankAmount ?? 0),
    scopeTotalCount: Number(r.scopeTotalCount ?? 0),
    scopeReceiptCount: Number(r.scopeReceiptCount ?? 0),
    scopePaymentCount: Number(r.scopePaymentCount ?? 0),
  };
}

/** Per-Cash/Bank account breakdown for the active date range, party, amount range, and flow (ignoring `account`). */
export async function getPaymentAccountBreakdown(
  f: Omit<PaymentFilter, "offset" | "pageSize" | "orderBy" | "account">,
): Promise<PaymentAccountBreakdown[]> {
  const { where, params } = buildPredicates({ ...f, account: 0 }, true);
  const rows = await query<Record<string, unknown>>(
    `${BASE_CTE}
SELECT
  base.accountCode,
  ISNULL(base.accountName, 'Unknown account') AS accountName,
  base.accountGroupCode,
  base.accountGroup,
  COUNT(*) AS count,
  ISNULL(SUM(CASE WHEN base.vchType = ${VCH.RECEIPT} THEN 1 ELSE 0 END), 0) AS receiptCount,
  ISNULL(SUM(CASE WHEN base.vchType = ${VCH.PAYMENT} THEN 1 ELSE 0 END), 0) AS paymentCount,
  ISNULL(SUM(CASE WHEN base.vchType = ${VCH.RECEIPT} THEN base.amount ELSE 0 END), 0) AS receiptAmount,
  ISNULL(SUM(CASE WHEN base.vchType = ${VCH.PAYMENT} THEN base.amount ELSE 0 END), 0) AS paymentAmount,
  ISNULL(SUM(base.amount), 0) AS totalAmount
FROM base
WHERE ${where} AND base.accountCode IS NOT NULL
GROUP BY base.accountCode, base.accountName, base.accountGroupCode, base.accountGroup
ORDER BY totalAmount DESC, accountName ASC;`,
    params,
  );
  return rows.map((r) => ({
    accountCode: Number(r.accountCode),
    accountName: String(r.accountName ?? ""),
    accountGroupCode: r.accountGroupCode === null ? null : Number(r.accountGroupCode),
    accountGroup: r.accountGroup === null ? null : String(r.accountGroup),
    count: Number(r.count ?? 0),
    receiptCount: Number(r.receiptCount ?? 0),
    paymentCount: Number(r.paymentCount ?? 0),
    receiptAmount: Number(r.receiptAmount ?? 0),
    paymentAmount: Number(r.paymentAmount ?? 0),
    totalAmount: Number(r.totalAmount ?? 0),
  }));
}

/** Distinct counterparties appearing on Receipts & Payments across the year (for SearchSelect filter). */
export async function listPaymentParties(): Promise<{ code: number; name: string; groupName: string | null; count: number }[]> {
  const rows = await query<{ code: number; name: string; groupName: string | null; count: number }>(
    `
SELECT p.Code AS code, p.Name AS name, g.Name AS groupName, COUNT(DISTINCT l.VchCode) AS count
FROM Tran1 t
JOIN Tran2 l ON l.VchCode = t.VchCode AND l.RecType = 1 AND l.MasterCode1 <> t.MasterCode1
JOIN Master1 p ON p.Code = l.MasterCode1
LEFT JOIN Master1 g ON g.Code = p.ParentGrp
WHERE t.VchType IN (${CASH_FLOW_TYPES})
GROUP BY p.Code, p.Name, g.Name
ORDER BY p.Name ASC;`,
  );
  return rows.map((r) => ({
    code: Number(r.code),
    name: r.name,
    groupName: r.groupName,
    count: Number(r.count ?? 0),
  }));
}

/** Combined monthly Receipt + Payment volume for the PeriodPicker FY bar strip. */
export async function monthlyPaymentsTotals(flow: PaymentFlowFilter = "all"): Promise<Record<string, number>> {
  const types = flow === "receipts" ? `${VCH.RECEIPT}` : flow === "payments" ? `${VCH.PAYMENT}` : CASH_FLOW_TYPES;
  const rows = await query<{ ym: string; total: number }>(
    `
SELECT LEFT(CONVERT(varchar(10), Date, 23), 7) AS ym, ISNULL(SUM(VchAmtBaseCur), 0) AS total
FROM Tran1
WHERE VchType IN (${types})
GROUP BY LEFT(CONVERT(varchar(10), Date, 23), 7);`,
  );
  const out: Record<string, number> = {};
  for (const r of rows) out[r.ym] = Number(r.total ?? 0);
  return out;
}
