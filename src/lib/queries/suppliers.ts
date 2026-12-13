import "server-only";
import { query, queryMany } from "@/lib/db";

/**
 * Strictly read-only BUSY SQL Server & MySQL queries powering Feature #4:
 *  - Smart Supplier Hub & Payables Aging (Sundry Creditors Group 117 + Tran3 due-date aging)
 *  - Supplier Detail Card (open bills, recent GRN purchases, payments, supplied items & stock)
 *  - Auto-Reorder Engine (30d/90d sales velocity, current stock, days of cover, last GRN cost)
 */

export interface OpenSupplierBill {
  partyCode: number;
  refCode: number;
  refNo: string;
  vchCode: number | null;
  billDate: string;
  dueDate: string | null;
  pending: number;
  daysOld: number;
  daysUntilDue: number | null;
}

export interface SupplierSummaryRow {
  code: number;
  name: string;
  town: string | null;
  mobile: string | null;
  telNo: string | null;
  /** Positive LKR = payable owed by shop to supplier. */
  balancePayable: number;
  openBillsCount: number;
  creditPending: number;
  overdueAmount: number;
  dueSoonAmount: number;
  notDueAmount: number;
  nextDueDate: string | null;
  purchasesCount: number;
  purchasesTotal: number;
  lastPurchaseDate: string | null;
  lastPaymentDate: string | null;
  lastPaymentAmount: number | null;
  catalogItemsCount: number;
  lowStockItemsCount: number;
  bills: OpenSupplierBill[];
}

export interface SuppliersHubBundle {
  asOfDate: string;
  suppliers: SupplierSummaryRow[];
  summary: {
    totalSuppliers: number;
    owedSuppliersCount: number;
    totalPayable: number;
    openBillsTotal: number;
    overdueTotal: number;
    dueSoonTotal: number;
    notDueTotal: number;
    purchasesTotal: number;
  };
}

export const SQL_SUPPLIERS_LIST = `
DECLARE @ref datetime = (SELECT ISNULL(MAX(Date), GETDATE()) FROM Tran1 WHERE VchType <> 61);

SELECT CONVERT(char(10), @ref, 126) AS asOfDate;

WITH supGrp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = 117
  UNION ALL
  SELECT m.Code FROM Master1 m JOIN supGrp ON m.ParentGrp = supGrp.Code WHERE m.MasterType = 1
),
bal AS (
  SELECT MasterCode1 AS code, SUM(Value1) AS net
  FROM Tran2
  WHERE RecType = 1
  GROUP BY MasterCode1
),
pur AS (
  SELECT MasterCode1 AS code,
         COUNT(*) AS purchasesCount,
         SUM(VchAmtBaseCur) AS purchasesTotal,
         MAX(Date) AS lastPurchaseDate
  FROM Tran1
  WHERE VchType = 2
  GROUP BY MasterCode1
),
lastPay AS (
  SELECT MasterCode1 AS code,
         Date AS payDate,
         -Value1 AS payAmt,
         ROW_NUMBER() OVER (PARTITION BY MasterCode1 ORDER BY Date DESC, VchCode DESC) AS rn
  FROM Tran2
  WHERE RecType = 1 AND VchType = 19 AND Value1 < 0
),
refs AS (
  SELECT r.MasterCode1 AS code,
         r.RefCode,
         SUM(r.Value1) AS pending,
         MIN(CASE WHEN r.Method = 1 THEN r.Date END) AS billDate,
         MAX(CASE WHEN r.Method = 1 THEN r.DueDate END) AS dueDate
  FROM Tran3 r
  GROUP BY r.MasterCode1, r.RefCode
  HAVING SUM(r.Value1) >= 0.005
),
refAge AS (
  SELECT code,
         COUNT(*) AS openBillsCount,
         SUM(pending) AS creditPending,
         SUM(CASE WHEN dueDate IS NOT NULL AND dueDate > '1950-01-01' AND dueDate < @ref THEN pending
                  WHEN (dueDate IS NULL OR dueDate <= '1950-01-01') AND DATEDIFF(day, ISNULL(billDate, @ref), @ref) > 30 THEN pending
                  ELSE 0 END) AS overdueAmount,
         SUM(CASE WHEN dueDate IS NOT NULL AND dueDate > '1950-01-01' AND dueDate >= @ref AND DATEDIFF(day, @ref, dueDate) <= 7 THEN pending
                  ELSE 0 END) AS dueSoonAmount,
         SUM(CASE WHEN dueDate IS NOT NULL AND dueDate > '1950-01-01' AND DATEDIFF(day, @ref, dueDate) > 7 THEN pending
                  WHEN (dueDate IS NULL OR dueDate <= '1950-01-01') AND DATEDIFF(day, ISNULL(billDate, @ref), @ref) <= 30 THEN pending
                  ELSE 0 END) AS notDueAmount,
         MIN(CASE WHEN dueDate IS NOT NULL AND dueDate > '1950-01-01' THEN dueDate END) AS nextDueDate
  FROM refs
  GROUP BY code
),
opStock AS (
  SELECT MasterCode1 AS code, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1
),
mvStock AS (
  SELECT MasterCode1 AS code, SUM(Value1) AS q FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1
),
catStats AS (
  SELECT i.CM9 AS supplierCode,
         COUNT(*) AS catalogItemsCount,
         SUM(CASE WHEN ISNULL(opStock.q, 0) + ISNULL(mvStock.q, 0) <= 5 THEN 1 ELSE 0 END) AS lowStockItemsCount
  FROM Master1 i
  LEFT JOIN opStock ON opStock.code = i.Code
  LEFT JOIN mvStock ON mvStock.code = i.Code
  WHERE i.MasterType = 6
    AND i.CM9 > 0
    AND ISNULL(i.DeactiveMaster, 0) = 0
    AND ISNULL(i.BlockedMaster, 0) = 0
  GROUP BY i.CM9
)
SELECT a.Code AS code,
       a.Name AS name,
       NULLIF(LTRIM(RTRIM(ISNULL(ad.Address1, ''))), '') AS town,
       NULLIF(LTRIM(RTRIM(ISNULL(ad.Mobile, ''))), '') AS mobile,
       NULLIF(LTRIM(RTRIM(ISNULL(ad.TelNo, ''))), '') AS telNo,
       ISNULL(f.D1, 0) + ISNULL(bal.net, 0) AS balancePayable,
       ISNULL(ra.openBillsCount, 0) AS openBillsCount,
       ISNULL(ra.creditPending, 0) AS creditPending,
       ISNULL(ra.overdueAmount, 0) AS overdueAmount,
       ISNULL(ra.dueSoonAmount, 0) AS dueSoonAmount,
       ISNULL(ra.notDueAmount, 0) AS notDueAmount,
       CASE WHEN ra.nextDueDate IS NOT NULL THEN CONVERT(char(10), ra.nextDueDate, 126) ELSE NULL END AS nextDueDate,
       ISNULL(p.purchasesCount, 0) AS purchasesCount,
       ISNULL(p.purchasesTotal, 0) AS purchasesTotal,
       CASE WHEN p.lastPurchaseDate IS NOT NULL THEN CONVERT(char(10), p.lastPurchaseDate, 126) ELSE NULL END AS lastPurchaseDate,
       CASE WHEN lp.payDate IS NOT NULL THEN CONVERT(char(10), lp.payDate, 126) ELSE NULL END AS lastPaymentDate,
       lp.payAmt AS lastPaymentAmount,
       ISNULL(cs.catalogItemsCount, 0) AS catalogItemsCount,
       ISNULL(cs.lowStockItemsCount, 0) AS lowStockItemsCount
FROM Master1 a
LEFT JOIN Folio1 f ON f.MasterCode = a.Code
LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
LEFT JOIN bal ON bal.code = a.Code
LEFT JOIN pur p ON p.code = a.Code
LEFT JOIN lastPay lp ON lp.code = a.Code AND lp.rn = 1
LEFT JOIN refAge ra ON ra.code = a.Code
LEFT JOIN catStats cs ON cs.supplierCode = a.Code
WHERE a.MasterType = 2
  AND a.ParentGrp IN (SELECT Code FROM supGrp)
ORDER BY ISNULL(ra.overdueAmount, 0) DESC, (ISNULL(f.D1, 0) + ISNULL(bal.net, 0)) DESC, a.Name ASC;

WITH supGrp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = 117
  UNION ALL
  SELECT m.Code FROM Master1 m JOIN supGrp ON m.ParentGrp = supGrp.Code WHERE m.MasterType = 1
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
  WHERE a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM supGrp)
  GROUP BY r.MasterCode1, r.RefCode
  HAVING SUM(r.Value1) >= 0.005
)
SELECT partyCode,
       refCode,
       ISNULL(NULLIF(refNo, ''), CAST(refCode AS varchar(20))) AS refNo,
       vchCode,
       CONVERT(char(10), ISNULL(billDate, @ref), 126) AS billDate,
       CASE WHEN dueDate IS NOT NULL AND dueDate > '1950-01-01' THEN CONVERT(char(10), dueDate, 126) ELSE NULL END AS dueDate,
       pending,
       DATEDIFF(day, ISNULL(billDate, @ref), @ref) AS daysOld,
       CASE WHEN dueDate IS NOT NULL AND dueDate > '1950-01-01' THEN DATEDIFF(day, @ref, dueDate) ELSE NULL END AS daysUntilDue
FROM refs
ORDER BY partyCode ASC, ISNULL(dueDate, billDate) ASC;
`;

export async function getSuppliersHub(): Promise<SuppliersHubBundle> {
  const sets = await queryMany(SQL_SUPPLIERS_LIST);
  const meta = ((sets[0] ?? [])[0] ?? {}) as { asOfDate?: string };
  const asOfDate = String(meta.asOfDate ?? new Date().toISOString().slice(0, 10)).slice(0, 10);

  const rawSuppliers = (sets[1] ?? []) as Record<string, unknown>[];
  const rawBills = (sets[2] ?? []) as Record<string, unknown>[];

  const billsByParty = new Map<number, OpenSupplierBill[]>();
  for (const b of rawBills) {
    const partyCode = Number(b.partyCode);
    const list = billsByParty.get(partyCode) ?? [];
    list.push({
      partyCode,
      refCode: Number(b.refCode),
      refNo: String(b.refNo ?? ""),
      vchCode: b.vchCode ? Number(b.vchCode) : null,
      billDate: String(b.billDate ?? asOfDate).slice(0, 10),
      dueDate: b.dueDate ? String(b.dueDate).slice(0, 10) : null,
      pending: Number(b.pending ?? 0),
      daysOld: Math.max(0, Number(b.daysOld ?? 0)),
      daysUntilDue: b.daysUntilDue !== null && b.daysUntilDue !== undefined ? Number(b.daysUntilDue) : null,
    });
    billsByParty.set(partyCode, list);
  }

  let owedSuppliersCount = 0;
  let totalPayable = 0;
  let openBillsTotal = 0;
  let overdueTotal = 0;
  let dueSoonTotal = 0;
  let notDueTotal = 0;
  let purchasesTotal = 0;

  const suppliers: SupplierSummaryRow[] = rawSuppliers.map((r) => {
    const code = Number(r.code);
    const balancePayable = Number(r.balancePayable ?? 0);
    const creditPending = Number(r.creditPending ?? 0);
    const overdueAmount = Number(r.overdueAmount ?? 0);
    const dueSoonAmount = Number(r.dueSoonAmount ?? 0);
    const notDueAmount = Number(r.notDueAmount ?? 0);
    const pTotal = Number(r.purchasesTotal ?? 0);

    if (balancePayable >= 1) {
      owedSuppliersCount += 1;
      totalPayable += balancePayable;
    }
    openBillsTotal += creditPending;
    overdueTotal += overdueAmount;
    dueSoonTotal += dueSoonAmount;
    notDueTotal += notDueAmount;
    purchasesTotal += pTotal;

    return {
      code,
      name: String(r.name ?? ""),
      town: r.town ? String(r.town) : null,
      mobile: r.mobile ? String(r.mobile) : null,
      telNo: r.telNo ? String(r.telNo) : null,
      balancePayable,
      openBillsCount: Number(r.openBillsCount ?? 0),
      creditPending,
      overdueAmount,
      dueSoonAmount,
      notDueAmount,
      nextDueDate: r.nextDueDate ? String(r.nextDueDate).slice(0, 10) : null,
      purchasesCount: Number(r.purchasesCount ?? 0),
      purchasesTotal: pTotal,
      lastPurchaseDate: r.lastPurchaseDate ? String(r.lastPurchaseDate).slice(0, 10) : null,
      lastPaymentDate: r.lastPaymentDate ? String(r.lastPaymentDate).slice(0, 10) : null,
      lastPaymentAmount: r.lastPaymentAmount !== null && r.lastPaymentAmount !== undefined ? Number(r.lastPaymentAmount) : null,
      catalogItemsCount: Number(r.catalogItemsCount ?? 0),
      lowStockItemsCount: Number(r.lowStockItemsCount ?? 0),
      bills: billsByParty.get(code) ?? [],
    };
  });

  return {
    asOfDate,
    suppliers,
    summary: {
      totalSuppliers: suppliers.length,
      owedSuppliersCount,
      totalPayable,
      openBillsTotal,
      overdueTotal,
      dueSoonTotal,
      notDueTotal,
      purchasesTotal,
    },
  };
}

export interface SupplierDetailBundle {
  asOfDate: string;
  supplier: {
    code: number;
    name: string;
    groupName: string | null;
    address: string | null;
    mobile: string | null;
    telNo: string | null;
    balancePayable: number;
    opening: number;
  };
  openBills: OpenSupplierBill[];
  recentPurchases: {
    vchCode: number;
    vchNo: string;
    dateIso: string;
    vchType: number;
    amount: number;
    itemCount: number;
  }[];
  recentPayments: {
    vchCode: number;
    vchNo: string;
    dateIso: string;
    amount: number;
    narration: string;
  }[];
  items: {
    code: number;
    name: string;
    nameSl: string | null;
    alias: string;
    unit: string | null;
    purchasePrice: number;
    salePrice: number;
    stock: number;
    sold30: number;
    sold90: number;
    lastGrnDate: string | null;
    lastGrnRate: number | null;
  }[];
}

export const SQL_SUPPLIER_DETAIL = `
DECLARE @ref datetime = (SELECT ISNULL(MAX(Date), GETDATE()) FROM Tran1 WHERE VchType <> 61);

SELECT CONVERT(char(10), @ref, 126) AS asOfDate;

WITH bal AS (
  SELECT MasterCode1 AS code, SUM(Value1) AS net
  FROM Tran2
  WHERE RecType = 1 AND MasterCode1 = @code
  GROUP BY MasterCode1
)
SELECT a.Code AS code,
       a.Name AS name,
       g.Name AS groupName,
       NULLIF(LTRIM(RTRIM(ISNULL(ad.Address1, '') + ' ' + ISNULL(ad.Address2, ''))), '') AS address,
       NULLIF(LTRIM(RTRIM(ISNULL(ad.Mobile, ''))), '') AS mobile,
       NULLIF(LTRIM(RTRIM(ISNULL(ad.TelNo, ''))), '') AS telNo,
       ISNULL(f.D1, 0) AS opening,
       ISNULL(f.D1, 0) + ISNULL(bal.net, 0) AS balancePayable
FROM Master1 a
LEFT JOIN Master1 g ON g.Code = a.ParentGrp
LEFT JOIN Folio1 f ON f.MasterCode = a.Code
LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
LEFT JOIN bal ON bal.code = a.Code
WHERE a.MasterType = 2 AND a.Code = @code;

WITH refs AS (
  SELECT r.MasterCode1 AS partyCode,
         r.RefCode AS refCode,
         MAX(CASE WHEN r.Method = 1 THEN LTRIM(RTRIM(ISNULL(r.No, ''))) END) AS refNo,
         MIN(CASE WHEN r.Method = 1 THEN r.VchCode END) AS vchCode,
         MIN(CASE WHEN r.Method = 1 THEN r.Date END) AS billDate,
         MAX(CASE WHEN r.Method = 1 THEN r.DueDate END) AS dueDate,
         SUM(r.Value1) AS pending
  FROM Tran3 r
  WHERE r.MasterCode1 = @code
  GROUP BY r.MasterCode1, r.RefCode
  HAVING SUM(r.Value1) >= 0.005
)
SELECT partyCode,
       refCode,
       ISNULL(NULLIF(refNo, ''), CAST(refCode AS varchar(20))) AS refNo,
       vchCode,
       CONVERT(char(10), ISNULL(billDate, @ref), 126) AS billDate,
       CASE WHEN dueDate IS NOT NULL AND dueDate > '1950-01-01' THEN CONVERT(char(10), dueDate, 126) ELSE NULL END AS dueDate,
       pending,
       DATEDIFF(day, ISNULL(billDate, @ref), @ref) AS daysOld,
       CASE WHEN dueDate IS NOT NULL AND dueDate > '1950-01-01' THEN DATEDIFF(day, @ref, dueDate) ELSE NULL END AS daysUntilDue
FROM refs
ORDER BY ISNULL(dueDate, billDate) ASC;

SELECT TOP (40)
       t.VchCode AS vchCode,
       LTRIM(RTRIM(ISNULL(t.VchNo, ''))) AS vchNo,
       CONVERT(char(10), t.Date, 126) AS dateIso,
       t.VchType AS vchType,
       ISNULL(t.VchAmtBaseCur, 0) AS amount,
       ISNULL(ln.cnt, 0) AS itemCount
FROM Tran1 t
LEFT JOIN (
  SELECT VchCode, COUNT(*) AS cnt FROM Tran2 WHERE RecType = 2 GROUP BY VchCode
) ln ON ln.VchCode = t.VchCode
WHERE t.MasterCode1 = @code AND t.VchType IN (2, 3)
ORDER BY t.Date DESC, t.VchCode DESC;

SELECT TOP (40)
       t.VchCode AS vchCode,
       LTRIM(RTRIM(ISNULL(t.VchNo, ''))) AS vchNo,
       CONVERT(char(10), t.Date, 126) AS dateIso,
       -t2.Value1 AS amount,
       LTRIM(RTRIM(ISNULL(NULLIF(t2.ShortNar, ''), ISNULL(voi.Narration1, '')))) AS narration
FROM Tran2 t2
JOIN Tran1 t ON t.VchCode = t2.VchCode
LEFT JOIN VchOtherInfo voi ON voi.VchCode = t.VchCode
WHERE t2.RecType = 1 AND t2.MasterCode1 = @code AND t2.VchType = 19 AND t2.Value1 < 0
ORDER BY t.Date DESC, t.VchCode DESC;

WITH op AS (
  SELECT MasterCode1 AS code, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1
),
mv AS (
  SELECT MasterCode1 AS code, SUM(Value1) AS q FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1
),
sal AS (
  SELECT MasterCode1 AS code,
         SUM(CASE WHEN Date >= DATEADD(day, -30, @ref) THEN -Value1 ELSE 0 END) AS sold30,
         SUM(CASE WHEN Date >= DATEADD(day, -90, @ref) THEN -Value1 ELSE 0 END) AS sold90
  FROM Tran2
  WHERE RecType = 2 AND VchType = 9 AND Date >= DATEADD(day, -90, @ref)
  GROUP BY MasterCode1
),
grn AS (
  SELECT t2.MasterCode1 AS code,
         t2.Date AS grnDate,
         CASE WHEN ABS(t2.Value1) > 0.0001 THEN ABS(t2.Value3) / ABS(t2.Value1) ELSE ISNULL(t2.D4, 0) END AS grnRate,
         ROW_NUMBER() OVER (PARTITION BY t2.MasterCode1 ORDER BY t2.Date DESC, t2.VchCode DESC) AS rn
  FROM Tran2 t2
  WHERE t2.RecType = 2 AND t2.VchType = 2 AND t2.Value1 > 0
)
SELECT i.Code AS code,
       i.Name AS name,
       NULLIF(LTRIM(RTRIM(ISNULL(i.NameSL, ''))), '') AS nameSl,
       ISNULL(i.Alias, '') AS alias,
       u.Name AS unit,
       ISNULL(i.D4, 0) AS purchasePrice,
       ISNULL(i.D2, 0) AS salePrice,
       ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock,
       ISNULL(sal.sold30, 0) AS sold30,
       ISNULL(sal.sold90, 0) AS sold90,
       CASE WHEN g.grnDate IS NOT NULL THEN CONVERT(char(10), g.grnDate, 126) ELSE NULL END AS lastGrnDate,
       g.grnRate AS lastGrnRate
FROM Master1 i
LEFT JOIN Master1 u ON u.Code = i.CM1
LEFT JOIN op ON op.code = i.Code
LEFT JOIN mv ON mv.code = i.Code
LEFT JOIN sal ON sal.code = i.Code
LEFT JOIN grn g ON g.code = i.Code AND g.rn = 1
WHERE i.MasterType = 6
  AND i.CM9 = @code
  AND ISNULL(i.DeactiveMaster, 0) = 0
  AND ISNULL(i.BlockedMaster, 0) = 0
ORDER BY (ISNULL(op.q, 0) + ISNULL(mv.q, 0)) ASC, ISNULL(sal.sold30, 0) DESC, i.Name ASC;
`;

export async function getSupplierDetail(code: number): Promise<SupplierDetailBundle | null> {
  const sets = await queryMany(SQL_SUPPLIER_DETAIL, { code });
  const meta = ((sets[0] ?? [])[0] ?? {}) as { asOfDate?: string };
  const asOfDate = String(meta.asOfDate ?? new Date().toISOString().slice(0, 10)).slice(0, 10);
  const sup = ((sets[1] ?? [])[0] ?? null) as Record<string, unknown> | null;
  if (!sup) return null;

  return {
    asOfDate,
    supplier: {
      code: Number(sup.code),
      name: String(sup.name ?? ""),
      groupName: sup.groupName ? String(sup.groupName) : null,
      address: sup.address ? String(sup.address) : null,
      mobile: sup.mobile ? String(sup.mobile) : null,
      telNo: sup.telNo ? String(sup.telNo) : null,
      opening: Number(sup.opening ?? 0),
      balancePayable: Number(sup.balancePayable ?? 0),
    },
    openBills: ((sets[2] ?? []) as Record<string, unknown>[]).map((b) => ({
      partyCode: Number(b.partyCode),
      refCode: Number(b.refCode),
      refNo: String(b.refNo ?? ""),
      vchCode: b.vchCode ? Number(b.vchCode) : null,
      billDate: String(b.billDate ?? asOfDate).slice(0, 10),
      dueDate: b.dueDate ? String(b.dueDate).slice(0, 10) : null,
      pending: Number(b.pending ?? 0),
      daysOld: Math.max(0, Number(b.daysOld ?? 0)),
      daysUntilDue: b.daysUntilDue !== null && b.daysUntilDue !== undefined ? Number(b.daysUntilDue) : null,
    })),
    recentPurchases: ((sets[3] ?? []) as Record<string, unknown>[]).map((p) => ({
      vchCode: Number(p.vchCode),
      vchNo: String(p.vchNo ?? ""),
      dateIso: String(p.dateIso ?? "").slice(0, 10),
      vchType: Number(p.vchType ?? 2),
      amount: Number(p.amount ?? 0),
      itemCount: Number(p.itemCount ?? 0),
    })),
    recentPayments: ((sets[4] ?? []) as Record<string, unknown>[]).map((p) => ({
      vchCode: Number(p.vchCode),
      vchNo: String(p.vchNo ?? ""),
      dateIso: String(p.dateIso ?? "").slice(0, 10),
      amount: Number(p.amount ?? 0),
      narration: String(p.narration ?? ""),
    })),
    items: ((sets[5] ?? []) as Record<string, unknown>[]).map((it) => ({
      code: Number(it.code),
      name: String(it.name ?? ""),
      nameSl: it.nameSl ? String(it.nameSl) : null,
      alias: String(it.alias ?? ""),
      unit: it.unit ? String(it.unit) : null,
      purchasePrice: Number(it.purchasePrice ?? 0),
      salePrice: Number(it.salePrice ?? 0),
      stock: Number(it.stock ?? 0),
      sold30: Number(it.sold30 ?? 0),
      sold90: Number(it.sold90 ?? 0),
      lastGrnDate: it.lastGrnDate ? String(it.lastGrnDate).slice(0, 10) : null,
      lastGrnRate: it.lastGrnRate !== null && it.lastGrnRate !== undefined ? Number(it.lastGrnRate) : null,
    })),
  };
}

export interface ReorderItemRow {
  code: number;
  name: string;
  nameSl: string | null;
  alias: string;
  unit: string;
  supplierCode: number;
  supplierName: string;
  stock: number;
  sold30: number;
  sold90: number;
  dailyVelocity: number;
  daysCover: number | null;
  purchasePrice: number;
  lastGrnRate: number | null;
  lastGrnDate: string | null;
  salePrice: number;
  urgency: "negative" | "stockout" | "critical" | "low" | "ok";
}

export interface ReorderPlanBundle {
  asOfDate: string;
  items: ReorderItemRow[];
  suppliers: { code: number; name: string; count: number; urgentCount: number }[];
}

export const SQL_REORDER_PLAN = `
DECLARE @ref datetime = (SELECT ISNULL(MAX(Date), GETDATE()) FROM Tran1 WHERE VchType <> 61);

WITH op AS (
  SELECT MasterCode1 AS code, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1
),
mv AS (
  SELECT MasterCode1 AS code, SUM(Value1) AS q FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1
),
sal AS (
  SELECT MasterCode1 AS code,
         SUM(CASE WHEN Date >= DATEADD(day, -30, @ref) THEN -Value1 ELSE 0 END) AS sold30,
         SUM(CASE WHEN Date >= DATEADD(day, -90, @ref) THEN -Value1 ELSE 0 END) AS sold90
  FROM Tran2
  WHERE RecType = 2 AND VchType = 9 AND Date >= DATEADD(day, -90, @ref)
  GROUP BY MasterCode1
),
grn AS (
  SELECT t2.MasterCode1 AS code,
         t1.MasterCode1 AS grnPartyCode,
         t2.Date AS grnDate,
         CASE WHEN ABS(t2.Value1) > 0.0001 THEN ABS(t2.Value3) / ABS(t2.Value1) ELSE ISNULL(t2.D4, 0) END AS grnRate,
         ROW_NUMBER() OVER (PARTITION BY t2.MasterCode1 ORDER BY t2.Date DESC, t2.VchCode DESC) AS rn
  FROM Tran2 t2
  JOIN Tran1 t1 ON t1.VchCode = t2.VchCode
  WHERE t2.RecType = 2 AND t2.VchType = 2 AND t2.Value1 > 0
)
SELECT CONVERT(char(10), @ref, 126) AS asOfDate,
       i.Code AS code,
       i.Name AS name,
       NULLIF(LTRIM(RTRIM(ISNULL(i.NameSL, ''))), '') AS nameSl,
       ISNULL(i.Alias, '') AS alias,
       ISNULL(u.Name, 'Unit') AS unit,
       CASE WHEN ISNULL(i.CM9, 0) > 0 THEN i.CM9 ELSE ISNULL(g.grnPartyCode, 0) END AS supplierCode,
       ISNULL(sup.Name, ISNULL(gsup.Name, 'Unassigned Supplier')) AS supplierName,
       ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS stock,
       ISNULL(sal.sold30, 0) AS sold30,
       ISNULL(sal.sold90, 0) AS sold90,
       ISNULL(i.D4, 0) AS purchasePrice,
       g.grnRate AS lastGrnRate,
       CASE WHEN g.grnDate IS NOT NULL THEN CONVERT(char(10), g.grnDate, 126) ELSE NULL END AS lastGrnDate,
       ISNULL(i.D2, 0) AS salePrice
FROM Master1 i
LEFT JOIN Master1 u ON u.Code = i.CM1
LEFT JOIN op ON op.code = i.Code
LEFT JOIN mv ON mv.code = i.Code
LEFT JOIN sal ON sal.code = i.Code
LEFT JOIN grn g ON g.code = i.Code AND g.rn = 1
LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
LEFT JOIN Master1 gsup ON gsup.Code = g.grnPartyCode AND gsup.MasterType = 2
WHERE i.MasterType = 6
  AND ISNULL(i.DeactiveMaster, 0) = 0
  AND ISNULL(i.BlockedMaster, 0) = 0
  AND (
    ISNULL(op.q, 0) + ISNULL(mv.q, 0) < -0.0005
    OR ISNULL(sal.sold90, 0) > 0.0005
  )
ORDER BY ISNULL(sal.sold30, 0) DESC, (ISNULL(op.q, 0) + ISNULL(mv.q, 0)) ASC;
`;

export async function getReorderPlan(): Promise<ReorderPlanBundle> {
  const rows = await query<Record<string, unknown>>(SQL_REORDER_PLAN);
  const asOfDate = rows[0]?.asOfDate ? String(rows[0].asOfDate).slice(0, 10) : new Date().toISOString().slice(0, 10);

  const supMap = new Map<number, { code: number; name: string; count: number; urgentCount: number }>();

  const items: ReorderItemRow[] = rows.map((r) => {
    const stock = Number(r.stock ?? 0);
    const sold30 = Math.max(0, Number(r.sold30 ?? 0));
    const sold90 = Math.max(0, Number(r.sold90 ?? 0));
    const dailyVelocity = Math.max(sold30 / 30, sold90 / 90);
    const daysCover = dailyVelocity > 0.001 ? Math.max(0, stock) / dailyVelocity : null;

    let urgency: ReorderItemRow["urgency"] = "ok";
    if (stock < -0.0005) urgency = "negative";
    else if (stock <= 0.0005 && dailyVelocity > 0) urgency = "stockout";
    else if (daysCover !== null && daysCover <= 10) urgency = "critical";
    else if (daysCover !== null && daysCover <= 21) urgency = "low";

    const supplierCode = Number(r.supplierCode ?? 0);
    const supplierName = String(r.supplierName ?? "Unassigned Supplier");
    const entry = supMap.get(supplierCode) ?? { code: supplierCode, name: supplierName, count: 0, urgentCount: 0 };
    entry.count += 1;
    if (urgency !== "ok") entry.urgentCount += 1;
    supMap.set(supplierCode, entry);

    return {
      code: Number(r.code),
      name: String(r.name ?? ""),
      nameSl: r.nameSl ? String(r.nameSl) : null,
      alias: String(r.alias ?? ""),
      unit: String(r.unit ?? "Unit"),
      supplierCode,
      supplierName,
      stock,
      sold30,
      sold90,
      dailyVelocity: Math.round(dailyVelocity * 1000) / 1000,
      daysCover: daysCover !== null ? Math.round(daysCover * 10) / 10 : null,
      purchasePrice: Number(r.purchasePrice ?? 0),
      lastGrnRate: r.lastGrnRate !== null && r.lastGrnRate !== undefined ? Number(r.lastGrnRate) : null,
      lastGrnDate: r.lastGrnDate ? String(r.lastGrnDate).slice(0, 10) : null,
      salePrice: Number(r.salePrice ?? 0),
      urgency,
    };
  });

  const urgencyRank: Record<ReorderItemRow["urgency"], number> = {
    negative: 0,
    stockout: 1,
    critical: 2,
    low: 3,
    ok: 4,
  };
  items.sort((a, b) => {
    const u = urgencyRank[a.urgency] - urgencyRank[b.urgency];
    if (u !== 0) return u;
    return b.dailyVelocity - a.dailyVelocity;
  });

  const suppliers = [...supMap.values()].sort((a, b) => b.urgentCount - a.urgentCount || a.name.localeCompare(b.name));
  return { asOfDate, items, suppliers };
}
