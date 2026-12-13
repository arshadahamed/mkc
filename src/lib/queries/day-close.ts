import "server-only";
import { queryMany } from "@/lib/db";
import { GROUP, VCH } from "@/lib/busy";

/**
 * Strictly read-only End-of-Day Counter Z-Report & Cashbook Reconciliation queries.
 * Aggregates a single business day across all BUSY counter voucher series (`09RETAIL 1`,
 * `09RETAIL 2`, `09RETAIL 3`, `09WHOLE SALE`, `09VAN`), returns, cash/card/cheque/credit split,
 * customer receipts collected, and cash payouts. SQL Server 2008 R2+ & MySQL 8 compatible.
 */

export interface CounterShiftRow {
  seriesCode: number;
  seriesName: string;
  bills: number;
  grossSales: number;
  discounts: number;
  cashAmt: number;
  cardAmt: number;
  chequeAmt: number;
  creditAmt: number;
  firstBill: string | null;
  lastBill: string | null;
}

export interface CashAccountFlowRow {
  accountCode: number;
  accountName: string;
  groupCode: number;
  receiptsIn: number;
  paymentsOut: number;
  salesCashIn: number;
  netDayMovement: number;
}

export interface DayCloseReport {
  dayIso: string;
  latestBusyDate: string;
  counters: CounterShiftRow[];
  accounts: CashAccountFlowRow[];
  summary: {
    billsCount: number;
    grossSales: number;
    discountsTotal: number;
    returnsCount: number;
    returnsTotal: number;
    netSales: number;
    cashAtTill: number;
    cardTotal: number;
    chequeTotal: number;
    creditSales: number;
    receiptsCount: number;
    receiptsTotal: number;
    receiptsCash: number;
    receiptsBankOrCheque: number;
    paymentsCount: number;
    paymentsTotal: number;
    paymentsCash: number;
    paymentsBank: number;
    expectedNetCashFlow: number;
  };
}

export const SQL_DAY_CLOSE = `
DECLARE @d datetime = CAST(@day AS datetime);

WITH disc AS (
  SELECT l.VchCode, SUM(ISNULL(l.D10, 0) * ABS(ISNULL(l.D1, 0))) AS discAmt
  FROM Tran2 l
  JOIN Tran1 t ON t.VchCode = l.VchCode
  WHERE t.VchType = ${VCH.SALES} AND t.Date = @d AND l.RecType = 2
  GROUP BY l.VchCode
)
SELECT ISNULL(t.VchSeriesCode, 0) AS seriesCode,
       ISNULL(s.Name, 'Main') AS seriesName,
       COUNT(*) AS bills,
       ISNULL(SUM(t.VchAmtBaseCur), 0) AS grossSales,
       ISNULL(SUM(ISNULL(dc.discAmt, 0)), 0) AS discounts,
       ISNULL(SUM(ISNULL(p.CashAmt, 0)), 0) AS cashAmt,
       ISNULL(SUM(ISNULL(p.CCAmt1, 0) + ISNULL(p.CCAmt2, 0) + ISNULL(p.CCAmt3, 0)), 0) AS cardAmt,
       ISNULL(SUM(ISNULL(p.ChequeAmt, 0)), 0) AS chequeAmt,
       ISNULL(SUM(CASE WHEN t.VchAmtBaseCur - (ISNULL(p.CashAmt, 0) + ISNULL(p.CCAmt1, 0) + ISNULL(p.CCAmt2, 0) + ISNULL(p.CCAmt3, 0) + ISNULL(p.ChequeAmt, 0)) > 0.005
                       THEN t.VchAmtBaseCur - (ISNULL(p.CashAmt, 0) + ISNULL(p.CCAmt1, 0) + ISNULL(p.CCAmt2, 0) + ISNULL(p.CCAmt3, 0) + ISNULL(p.ChequeAmt, 0))
                       ELSE 0 END), 0) AS creditAmt,
       MIN(NULLIF(LTRIM(RTRIM(t.VchNo)), '')) AS firstBill,
       MAX(NULLIF(LTRIM(RTRIM(t.VchNo)), '')) AS lastBill
FROM Tran1 t
LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
LEFT JOIN POSDet p ON p.VchCode = t.VchCode
LEFT JOIN disc dc ON dc.VchCode = t.VchCode
WHERE t.VchType = ${VCH.SALES} AND t.Date = @d
GROUP BY ISNULL(t.VchSeriesCode, 0), ISNULL(s.Name, 'Main')
ORDER BY grossSales DESC;

SELECT COUNT(*) AS returnsCount,
       ISNULL(SUM(VchAmtBaseCur), 0) AS returnsTotal
FROM Tran1
WHERE VchType = ${VCH.SALES_RETURN} AND Date = @d;

SELECT
  ISNULL(SUM(CASE WHEN t.VchType = ${VCH.RECEIPT} THEN 1 ELSE 0 END), 0) AS receiptsCount,
  ISNULL(SUM(CASE WHEN t.VchType = ${VCH.RECEIPT} THEN t.VchAmtBaseCur ELSE 0 END), 0) AS receiptsTotal,
  ISNULL(SUM(CASE WHEN t.VchType = ${VCH.RECEIPT} AND acc.ParentGrp = ${GROUP.CASH_IN_HAND} THEN t.VchAmtBaseCur ELSE 0 END), 0) AS receiptsCash,
  ISNULL(SUM(CASE WHEN t.VchType = ${VCH.RECEIPT} AND acc.ParentGrp <> ${GROUP.CASH_IN_HAND} THEN t.VchAmtBaseCur ELSE 0 END), 0) AS receiptsBankOrCheque,
  ISNULL(SUM(CASE WHEN t.VchType = ${VCH.PAYMENT} THEN 1 ELSE 0 END), 0) AS paymentsCount,
  ISNULL(SUM(CASE WHEN t.VchType = ${VCH.PAYMENT} THEN t.VchAmtBaseCur ELSE 0 END), 0) AS paymentsTotal,
  ISNULL(SUM(CASE WHEN t.VchType = ${VCH.PAYMENT} AND acc.ParentGrp = ${GROUP.CASH_IN_HAND} THEN t.VchAmtBaseCur ELSE 0 END), 0) AS paymentsCash,
  ISNULL(SUM(CASE WHEN t.VchType = ${VCH.PAYMENT} AND acc.ParentGrp <> ${GROUP.CASH_IN_HAND} THEN t.VchAmtBaseCur ELSE 0 END), 0) AS paymentsBank
FROM Tran1 t
LEFT JOIN Master1 acc ON acc.Code = t.MasterCode1
WHERE t.VchType IN (${VCH.RECEIPT}, ${VCH.PAYMENT}) AND t.Date = @d;

WITH cbGrp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code IN (${GROUP.CASH_IN_HAND}, ${GROUP.BANK_ACCOUNTS})
  UNION ALL
  SELECT m.Code FROM Master1 m JOIN cbGrp ON m.ParentGrp = cbGrp.Code WHERE m.MasterType = 1
)
SELECT a.Code AS accountCode,
       a.Name AS accountName,
       a.ParentGrp AS groupCode,
       ISNULL(SUM(CASE WHEN l.VchType = ${VCH.RECEIPT} AND l.Value1 < 0 THEN -l.Value1 ELSE 0 END), 0) AS receiptsIn,
       ISNULL(SUM(CASE WHEN l.VchType = ${VCH.PAYMENT} AND l.Value1 > 0 THEN l.Value1 ELSE 0 END), 0) AS paymentsOut,
       ISNULL(SUM(CASE WHEN l.VchType = ${VCH.SALES} AND l.Value1 < 0 THEN -l.Value1 ELSE 0 END), 0) AS salesCashIn,
       ISNULL(SUM(-l.Value1), 0) AS netDayMovement
FROM Master1 a
LEFT JOIN Tran2 l ON l.MasterCode1 = a.Code AND l.RecType = 1 AND l.Date = @d
WHERE a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM cbGrp)
GROUP BY a.Code, a.Name, a.ParentGrp
HAVING COUNT(l.VchCode) > 0
ORDER BY ABS(ISNULL(SUM(-l.Value1), 0)) DESC;
`;

export async function getDayCloseReport(dayIso: string, latestBusyDate: string): Promise<DayCloseReport> {
  const cleanDay = /^\d{4}-\d{2}-\d{2}$/.test(dayIso) ? dayIso : latestBusyDate;
  const sets = await queryMany(SQL_DAY_CLOSE, { day: cleanDay });

  const counters: CounterShiftRow[] = (sets[0] ?? []).map((raw) => {
    const r = raw as Record<string, unknown>;
    return {
      seriesCode: Number(r.seriesCode ?? 0),
      seriesName: String(r.seriesName ?? "Main").replace(/^\d{2}/, "").trim() || "Main",
      bills: Number(r.bills ?? 0),
      grossSales: Number(r.grossSales ?? 0),
      discounts: Number(r.discounts ?? 0),
      cashAmt: Number(r.cashAmt ?? 0),
      cardAmt: Number(r.cardAmt ?? 0),
      chequeAmt: Number(r.chequeAmt ?? 0),
      creditAmt: Number(r.creditAmt ?? 0),
      firstBill: r.firstBill ? String(r.firstBill) : null,
      lastBill: r.lastBill ? String(r.lastBill) : null,
    };
  });

  const retRow = (sets[1]?.[0] ?? {}) as Record<string, unknown>;
  const rpRow = (sets[2]?.[0] ?? {}) as Record<string, unknown>;
  const accounts: CashAccountFlowRow[] = (sets[3] ?? []).map((raw) => {
    const r = raw as Record<string, unknown>;
    return {
      accountCode: Number(r.accountCode),
      accountName: String(r.accountName ?? ""),
      groupCode: Number(r.groupCode ?? 0),
      receiptsIn: Number(r.receiptsIn ?? 0),
      paymentsOut: Number(r.paymentsOut ?? 0),
      salesCashIn: Number(r.salesCashIn ?? 0),
      netDayMovement: Number(r.netDayMovement ?? 0),
    };
  });

  const billsCount = counters.reduce((s, c) => s + c.bills, 0);
  const grossSales = counters.reduce((s, c) => s + c.grossSales, 0);
  const discountsTotal = counters.reduce((s, c) => s + c.discounts, 0);
  const returnsCount = Number(retRow.returnsCount ?? 0);
  const returnsTotal = Number(retRow.returnsTotal ?? 0);
  const cashAtTill = counters.reduce((s, c) => s + c.cashAmt, 0);
  const cardTotal = counters.reduce((s, c) => s + c.cardAmt, 0);
  const chequeTotal = counters.reduce((s, c) => s + c.chequeAmt, 0);
  const creditSales = counters.reduce((s, c) => s + c.creditAmt, 0);

  const receiptsCount = Number(rpRow.receiptsCount ?? 0);
  const receiptsTotal = Number(rpRow.receiptsTotal ?? 0);
  const receiptsCash = Number(rpRow.receiptsCash ?? 0);
  const receiptsBankOrCheque = Number(rpRow.receiptsBankOrCheque ?? 0);
  const paymentsCount = Number(rpRow.paymentsCount ?? 0);
  const paymentsTotal = Number(rpRow.paymentsTotal ?? 0);
  const paymentsCash = Number(rpRow.paymentsCash ?? 0);
  const paymentsBank = Number(rpRow.paymentsBank ?? 0);

  const expectedNetCashFlow = cashAtTill + receiptsCash - paymentsCash;

  return {
    dayIso: cleanDay,
    latestBusyDate,
    counters,
    accounts,
    summary: {
      billsCount,
      grossSales,
      discountsTotal,
      returnsCount,
      returnsTotal,
      netSales: grossSales - returnsTotal,
      cashAtTill,
      cardTotal,
      chequeTotal,
      creditSales,
      receiptsCount,
      receiptsTotal,
      receiptsCash,
      receiptsBankOrCheque,
      paymentsCount,
      paymentsTotal,
      paymentsCash,
      paymentsBank,
      expectedNetCashFlow,
    },
  };
}
