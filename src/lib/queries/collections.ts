import "server-only";
import { queryMany } from "@/lib/db";
import { parseChequeNarration } from "@/lib/whatsapp";

/**
 * Strictly read-only BUSY SQL Server & MySQL queries powering:
 *  1. Credit Collections Workbench (`Tran3` open bill aging, customer balances, unadjusted credits)
 *  2. `CHQ IN HAND` Cheque & PDC Register (`Tran2` entries into cheque holding accounts + narration parsing)
 */

export interface OpenCustomerBill {
  partyCode: number;
  refCode: number;
  refNo: string;
  vchCode: number | null;
  billDate: string;
  dueDate: string | null;
  pending: number;
  daysOld: number;
}

export interface CollectionCustomerRow {
  code: number;
  name: string;
  town: string | null;
  mobile: string | null;
  telNo: string | null;
  /** Positive amount owed by customer (LKR). */
  balanceOwed: number;
  openBillsCount: number;
  debitPending: number;
  unadjustedCredit: number;
  band0_30: number;
  band31_60: number;
  band61_90: number;
  band90Plus: number;
  oldestBillDate: string | null;
  maxDaysOld: number;
  lastPaymentDate: string | null;
  lastPaymentAmount: number | null;
  bills: OpenCustomerBill[];
}

export interface ChequeEntryRow {
  entryKey: string;
  vchCode: number;
  srNo: number;
  vchType: number;
  dateIso: string;
  vchNo: string;
  accountCode: number;
  accountName: string;
  partyCode: number | null;
  partyName: string | null;
  partyPhone: string | null;
  /** Positive = received into CHQ IN HAND; Negative = deposited/cleared out. */
  direction: "received" | "cleared_out";
  amount: number;
  narration: string;
  parsedBank: string | null;
  parsedChequeNo: string | null;
  parsedMaturityDate: string | null;
}

export interface CollectionsDataBundle {
  asOfDate: string;
  customers: CollectionCustomerRow[];
  cheques: ChequeEntryRow[];
  chequeAccountBalance: number;
  summary: {
    totalReceivable: number;
    owingCustomersCount: number;
    openBillsTotal: number;
    unadjustedCreditsTotal: number;
    band0_30: number;
    band31_60: number;
    band61_90: number;
    band90Plus: number;
    chequesReceivedCount: number;
    chequesReceivedAmount: number;
  };
}

export const SQL_COLLECTIONS_QUEUE = `
DECLARE @ref datetime = (SELECT ISNULL(MAX(Date), GETDATE()) FROM Tran1 WHERE VchType <> 61);

SELECT CONVERT(char(10), @ref, 126) AS asOfDate;

WITH grp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = 116
  UNION ALL
  SELECT m.Code FROM Master1 m JOIN grp ON m.ParentGrp = grp.Code WHERE m.MasterType = 1
),
bal AS (
  SELECT MasterCode1 AS code, SUM(Value1) AS net
  FROM Tran2
  WHERE RecType = 1
  GROUP BY MasterCode1
),
lastPay AS (
  SELECT MasterCode1 AS code,
         Date AS payDate,
         Value1 AS payAmt,
         ROW_NUMBER() OVER (PARTITION BY MasterCode1 ORDER BY Date DESC, VchCode DESC) AS rn
  FROM Tran2
  WHERE RecType = 1 AND VchType = 14 AND Value1 > 0
),
refs AS (
  SELECT r.MasterCode1 AS code,
         r.RefCode,
         SUM(r.Value1) AS pending,
         MIN(CASE WHEN r.Method = 1 THEN r.Date END) AS billDate
  FROM Tran3 r
  GROUP BY r.MasterCode1, r.RefCode
  HAVING ABS(SUM(r.Value1)) >= 0.005
),
ageAgg AS (
  SELECT code,
         ISNULL(SUM(CASE WHEN pending < 0 THEN 1 ELSE 0 END), 0) AS openBillsCount,
         ISNULL(SUM(CASE WHEN pending < 0 THEN -pending ELSE 0 END), 0) AS debitPending,
         ISNULL(SUM(CASE WHEN pending > 0 THEN pending ELSE 0 END), 0) AS unadjustedCredit,
         ISNULL(SUM(CASE WHEN pending < 0 AND DATEDIFF(day, ISNULL(billDate, @ref), @ref) <= 30 THEN -pending ELSE 0 END), 0) AS band0_30,
         ISNULL(SUM(CASE WHEN pending < 0 AND DATEDIFF(day, ISNULL(billDate, @ref), @ref) BETWEEN 31 AND 60 THEN -pending ELSE 0 END), 0) AS band31_60,
         ISNULL(SUM(CASE WHEN pending < 0 AND DATEDIFF(day, ISNULL(billDate, @ref), @ref) BETWEEN 61 AND 90 THEN -pending ELSE 0 END), 0) AS band61_90,
         ISNULL(SUM(CASE WHEN pending < 0 AND DATEDIFF(day, ISNULL(billDate, @ref), @ref) > 90 THEN -pending ELSE 0 END), 0) AS band90Plus,
         MIN(CASE WHEN pending < 0 THEN billDate END) AS oldestBillDate,
         MAX(CASE WHEN pending < 0 THEN DATEDIFF(day, ISNULL(billDate, @ref), @ref) ELSE 0 END) AS maxDaysOld
  FROM refs
  GROUP BY code
)
SELECT a.Code AS code,
       a.Name AS name,
       NULLIF(LTRIM(RTRIM(ISNULL(ad.Address1, ''))), '') AS town,
       NULLIF(LTRIM(RTRIM(ISNULL(ad.Mobile, ''))), '') AS mobile,
       NULLIF(LTRIM(RTRIM(ISNULL(ad.TelNo, ''))), '') AS telNo,
       -(ISNULL(f.D1, 0) + ISNULL(bal.net, 0)) AS balanceOwed,
       ISNULL(ag.openBillsCount, 0) AS openBillsCount,
       ISNULL(ag.debitPending, 0) AS debitPending,
       ISNULL(ag.unadjustedCredit, 0) AS unadjustedCredit,
       ISNULL(ag.band0_30, 0) AS band0_30,
       ISNULL(ag.band31_60, 0) AS band31_60,
       ISNULL(ag.band61_90, 0) AS band61_90,
       ISNULL(ag.band90Plus, 0) AS band90Plus,
       ag.oldestBillDate,
       ISNULL(ag.maxDaysOld, 0) AS maxDaysOld,
       lp.payDate AS lastPaymentDate,
       lp.payAmt AS lastPaymentAmount
FROM Master1 a
LEFT JOIN Folio1 f ON f.MasterCode = a.Code
LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
LEFT JOIN bal ON bal.code = a.Code
LEFT JOIN ageAgg ag ON ag.code = a.Code
LEFT JOIN lastPay lp ON lp.code = a.Code AND lp.rn = 1
WHERE a.MasterType = 2
  AND a.ParentGrp IN (SELECT Code FROM grp)
  AND (-(ISNULL(f.D1, 0) + ISNULL(bal.net, 0)) >= 1 OR ISNULL(ag.debitPending, 0) >= 1)
ORDER BY ISNULL(ag.band90Plus, 0) DESC, -(ISNULL(f.D1, 0) + ISNULL(bal.net, 0)) DESC;

WITH grp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = 116
  UNION ALL
  SELECT m.Code FROM Master1 m JOIN grp ON m.ParentGrp = grp.Code WHERE m.MasterType = 1
),
refs AS (
  SELECT r.MasterCode1 AS partyCode,
         r.RefCode AS refCode,
         MAX(CASE WHEN r.Method = 1 THEN LTRIM(RTRIM(ISNULL(r.No, ''))) END) AS refNo,
         MIN(CASE WHEN r.Method = 1 THEN r.VchCode END) AS vchCode,
         MIN(CASE WHEN r.Method = 1 THEN r.Date END) AS billDate,
         MAX(CASE WHEN r.Method = 1 THEN r.DueDate END) AS dueDate,
         SUM(r.Value1) AS pending
  FROM Tran3 r
  JOIN Master1 a ON a.Code = r.MasterCode1
  WHERE a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM grp)
  GROUP BY r.MasterCode1, r.RefCode
  HAVING SUM(r.Value1) <= -0.005
)
SELECT partyCode,
       refCode,
       ISNULL(NULLIF(refNo, ''), CAST(refCode AS varchar(20))) AS refNo,
       vchCode,
       CONVERT(char(10), ISNULL(billDate, @ref), 126) AS billDate,
       CASE WHEN dueDate IS NOT NULL AND dueDate > '1950-01-01' THEN CONVERT(char(10), dueDate, 126) ELSE NULL END AS dueDate,
       -pending AS pending,
       DATEDIFF(day, ISNULL(billDate, @ref), @ref) AS daysOld
FROM refs
ORDER BY partyCode ASC, billDate ASC;
`;

export const SQL_CHEQUE_REGISTER = `
WITH chqAcc AS (
  SELECT Code, Name
  FROM Master1
  WHERE MasterType = 2
    AND (Code = 4264 OR UPPER(Name) LIKE '%CHQ%' OR UPPER(Name) LIKE '%CHEQUE%')
),
accBal AS (
  SELECT ca.Code,
         -(ISNULL(f.D1, 0) + ISNULL((SELECT SUM(Value1) FROM Tran2 t2 WHERE t2.RecType = 1 AND t2.MasterCode1 = ca.Code), 0)) AS bal
  FROM chqAcc ca
  LEFT JOIN Folio1 f ON f.MasterCode = ca.Code
)
SELECT ISNULL(SUM(bal), 0) AS chequeAccountBalance FROM accBal;

WITH chqAcc AS (
  SELECT Code, Name
  FROM Master1
  WHERE MasterType = 2
    AND (Code = 4264 OR UPPER(Name) LIKE '%CHQ%' OR UPPER(Name) LIKE '%CHEQUE%')
),
entries AS (
  SELECT l.VchCode,
         l.SrNo,
         l.MasterCode1 AS accountCode,
         ca.Name AS accountName,
         l.Value1 AS amountSigned,
         NULLIF(LTRIM(RTRIM(ISNULL(l.ShortNar, ''))), '') AS shortNar
  FROM Tran2 l
  JOIN chqAcc ca ON ca.Code = l.MasterCode1
  WHERE l.RecType = 1 AND ABS(l.Value1) >= 0.005
),
opp AS (
  SELECT e.VchCode,
         e.SrNo,
         x.MasterCode1 AS partyCode,
         NULLIF(LTRIM(RTRIM(ISNULL(x.ShortNar, ''))), '') AS oppNar,
         ROW_NUMBER() OVER (PARTITION BY e.VchCode, e.SrNo ORDER BY ABS(x.Value1) DESC, x.SrNo ASC) AS rn
  FROM entries e
  JOIN Tran2 x ON x.VchCode = e.VchCode AND x.RecType = 1 AND x.MasterCode1 <> e.accountCode
)
SELECT TOP (250)
       e.VchCode AS vchCode,
       e.SrNo AS srNo,
       t.VchType AS vchType,
       CONVERT(char(10), t.Date, 126) AS dateIso,
       LTRIM(RTRIM(ISNULL(t.VchNo, ''))) AS vchNo,
       e.accountCode,
       e.accountName,
       CASE WHEN t.MasterCode1 <> e.accountCode AND t.MasterCode1 > 0 THEN t.MasterCode1 ELSE opp.partyCode END AS partyCode,
       p.Name AS partyName,
       NULLIF(LTRIM(RTRIM(ISNULL(NULLIF(ad.Mobile, ''), ISNULL(ad.TelNo, '')))), '') AS partyPhone,
       e.amountSigned,
       ISNULL(e.shortNar, ISNULL(opp.oppNar, ISNULL(NULLIF(LTRIM(RTRIM(ISNULL(o.Narration1, ''))), ''), ''))) AS narration
FROM entries e
JOIN Tran1 t ON t.VchCode = e.VchCode
LEFT JOIN opp ON opp.VchCode = e.VchCode AND opp.SrNo = e.SrNo AND opp.rn = 1
LEFT JOIN Master1 p ON p.Code = (CASE WHEN t.MasterCode1 <> e.accountCode AND t.MasterCode1 > 0 THEN t.MasterCode1 ELSE opp.partyCode END)
LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = p.Code
LEFT JOIN VchOtherInfo o ON o.VchCode = e.VchCode
ORDER BY t.Date DESC, e.VchCode DESC, e.SrNo DESC;
`;

export async function getCollectionsData(): Promise<CollectionsDataBundle> {
  const [queueSets, chqSets] = await Promise.all([
    queryMany(SQL_COLLECTIONS_QUEUE),
    queryMany(SQL_CHEQUE_REGISTER),
  ]);

  const asOfDate = String((queueSets[0]?.[0] as Record<string, unknown> | undefined)?.asOfDate ?? new Date().toISOString().slice(0, 10));

  const billsByParty = new Map<number, OpenCustomerBill[]>();
  for (const raw of queueSets[2] ?? []) {
    const r = raw as Record<string, unknown>;
    const partyCode = Number(r.partyCode);
    const list = billsByParty.get(partyCode) ?? [];
    list.push({
      partyCode,
      refCode: Number(r.refCode),
      refNo: String(r.refNo ?? ""),
      vchCode: r.vchCode ? Number(r.vchCode) : null,
      billDate: String(r.billDate ?? asOfDate),
      dueDate: r.dueDate ? String(r.dueDate) : null,
      pending: Number(r.pending ?? 0),
      daysOld: Math.max(0, Number(r.daysOld ?? 0)),
    });
    billsByParty.set(partyCode, list);
  }

  const customers: CollectionCustomerRow[] = (queueSets[1] ?? []).map((raw) => {
    const r = raw as Record<string, unknown>;
    const code = Number(r.code);
    return {
      code,
      name: String(r.name ?? ""),
      town: r.town ? String(r.town) : null,
      mobile: r.mobile ? String(r.mobile) : null,
      telNo: r.telNo ? String(r.telNo) : null,
      balanceOwed: Math.max(0, Number(r.balanceOwed ?? 0)),
      openBillsCount: Number(r.openBillsCount ?? 0),
      debitPending: Number(r.debitPending ?? 0),
      unadjustedCredit: Number(r.unadjustedCredit ?? 0),
      band0_30: Number(r.band0_30 ?? 0),
      band31_60: Number(r.band31_60 ?? 0),
      band61_90: Number(r.band61_90 ?? 0),
      band90Plus: Number(r.band90Plus ?? 0),
      oldestBillDate: r.oldestBillDate ? new Date(String(r.oldestBillDate)).toISOString().slice(0, 10) : null,
      maxDaysOld: Math.max(0, Number(r.maxDaysOld ?? 0)),
      lastPaymentDate: r.lastPaymentDate ? new Date(String(r.lastPaymentDate)).toISOString().slice(0, 10) : null,
      lastPaymentAmount: r.lastPaymentAmount !== null && r.lastPaymentAmount !== undefined ? Number(r.lastPaymentAmount) : null,
      bills: billsByParty.get(code) ?? [],
    };
  });

  const chequeAccountBalance = Number((chqSets[0]?.[0] as Record<string, unknown> | undefined)?.chequeAccountBalance ?? 0);

  const cheques: ChequeEntryRow[] = (chqSets[1] ?? []).map((raw) => {
    const r = raw as Record<string, unknown>;
    const vchCode = Number(r.vchCode);
    const srNo = Number(r.srNo);
    const amountSigned = Number(r.amountSigned ?? 0);
    const narration = String(r.narration ?? "").trim();
    const parsed = parseChequeNarration(narration);
    return {
      entryKey: `${vchCode}:${srNo}`,
      vchCode,
      srNo,
      vchType: Number(r.vchType ?? 0),
      dateIso: String(r.dateIso ?? asOfDate),
      vchNo: String(r.vchNo ?? ""),
      accountCode: Number(r.accountCode),
      accountName: String(r.accountName ?? "CHQ IN HAND"),
      partyCode: r.partyCode ? Number(r.partyCode) : null,
      partyName: r.partyName ? String(r.partyName) : null,
      partyPhone: r.partyPhone ? String(r.partyPhone) : null,
      // In BUSY double-entry, Dr is negative (money entering CHQ IN HAND), Cr is positive (leaving CHQ IN HAND).
      direction: amountSigned < 0 ? "received" : "cleared_out",
      amount: Math.abs(amountSigned),
      narration,
      parsedBank: parsed.bank,
      parsedChequeNo: parsed.chequeNo,
      parsedMaturityDate: parsed.maturityDate,
    };
  });

  const receivedCheques = cheques.filter((c) => c.direction === "received");

  return {
    asOfDate,
    customers,
    cheques,
    chequeAccountBalance,
    summary: {
      totalReceivable: customers.reduce((s, c) => s + c.balanceOwed, 0),
      owingCustomersCount: customers.length,
      openBillsTotal: customers.reduce((s, c) => s + c.openBillsCount, 0),
      unadjustedCreditsTotal: customers.reduce((s, c) => s + c.unadjustedCredit, 0),
      band0_30: customers.reduce((s, c) => s + c.band0_30, 0),
      band31_60: customers.reduce((s, c) => s + c.band31_60, 0),
      band61_90: customers.reduce((s, c) => s + c.band61_90, 0),
      band90Plus: customers.reduce((s, c) => s + c.band90Plus, 0),
      chequesReceivedCount: receivedCheques.length,
      chequesReceivedAmount: receivedCheques.reduce((s, c) => s + c.amount, 0),
    },
  };
}
