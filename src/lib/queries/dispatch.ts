import "server-only";
import { queryMany } from "@/lib/db";

/**
 * Strictly read-only BUSY SQL Server & MySQL query for Feature #6:
 * Live Delivery Dispatch Execution, Van Load Manifest & Driver Collection Reconciliation.
 *
 * Uses parameterized `@p0, @p1, ...` placeholders for the route's customer codes so it works
 * identically on SQL Server 2008 R2–2025 and MySQL 8 via `toMySql()`.
 */

export interface DispatchInvoiceRow {
  vchCode: number;
  vchNo: string;
  dateIso: string;
  partyCode: number;
  partyName: string;
  amount: number;
  paidAtTill: number;
  creditAmount: number;
  itemCount: number;
}

export interface DispatchVanLoadItem {
  itemCode: number;
  name: string;
  nameSl: string | null;
  alias: string;
  unit: string;
  totalQty: number;
  billCount: number;
  totalAmount: number;
}

export interface DispatchPartyFinance {
  partyCode: number;
  balanceOwed: number;
  receiptsPosted: number;
  receiptsCount: number;
}

export interface RouteDispatchManifest {
  fromIso: string;
  toIso: string;
  invoices: DispatchInvoiceRow[];
  loadItems: DispatchVanLoadItem[];
  partyFinances: Record<number, DispatchPartyFinance>;
  totalInvoiceValue: number;
  totalReceiptsPosted: number;
}

function buildManifestSql(paramNames: string[]): string {
  const inList = paramNames.join(", ");
  return `
WITH posPay AS (
  SELECT VchCode, SUM(ISNULL(CashAmt, 0) + ISNULL(CCAmt1, 0) + ISNULL(CCAmt2, 0) + ISNULL(CCAmt3, 0) + ISNULL(ChequeAmt, 0)) AS paid
  FROM POSDet
  GROUP BY VchCode
),
lineCnt AS (
  SELECT VchCode, COUNT(*) AS cnt
  FROM Tran2
  WHERE RecType = 2
  GROUP BY VchCode
)
SELECT t.VchCode AS vchCode,
       LTRIM(RTRIM(ISNULL(t.VchNo, ''))) AS vchNo,
       CONVERT(char(10), t.Date, 126) AS dateIso,
       t.MasterCode1 AS partyCode,
       ISNULL(p.Name, '') AS partyName,
       ISNULL(t.VchAmtBaseCur, 0) AS amount,
       ISNULL(pp.paid, 0) AS paidAtTill,
       CASE WHEN ISNULL(t.VchAmtBaseCur, 0) - ISNULL(pp.paid, 0) > 0 THEN ISNULL(t.VchAmtBaseCur, 0) - ISNULL(pp.paid, 0) ELSE 0 END AS creditAmount,
       ISNULL(lc.cnt, 0) AS itemCount
FROM Tran1 t
LEFT JOIN Master1 p ON p.Code = t.MasterCode1
LEFT JOIN posPay pp ON pp.VchCode = t.VchCode
LEFT JOIN lineCnt lc ON lc.VchCode = t.VchCode
WHERE t.VchType = 9
  AND t.MasterCode1 IN (${inList})
  AND t.Date >= @from
  AND t.Date < DATEADD(day, 1, @to)
ORDER BY t.Date DESC, t.VchCode DESC;

SELECT t2.MasterCode1 AS itemCode,
       ISNULL(i.Name, 'Item') AS name,
       NULLIF(LTRIM(RTRIM(ISNULL(i.NameSL, ''))), '') AS nameSl,
       ISNULL(i.Alias, '') AS alias,
       ISNULL(u.Name, 'Unit') AS unit,
       SUM(-t2.Value1) AS totalQty,
       COUNT(DISTINCT t2.VchCode) AS billCount,
       SUM(-t2.Value3) AS totalAmount
FROM Tran2 t2
JOIN Tran1 t1 ON t1.VchCode = t2.VchCode
LEFT JOIN Master1 i ON i.Code = t2.MasterCode1
LEFT JOIN Master1 u ON u.Code = i.CM1
WHERE t2.RecType = 2
  AND t1.VchType = 9
  AND t1.MasterCode1 IN (${inList})
  AND t1.Date >= @from
  AND t1.Date < DATEADD(day, 1, @to)
  AND t2.Value1 < 0
GROUP BY t2.MasterCode1, i.Name, i.NameSL, i.Alias, u.Name
ORDER BY i.Name ASC;

WITH bal AS (
  SELECT MasterCode1 AS code, SUM(Value1) AS net
  FROM Tran2
  WHERE RecType = 1 AND MasterCode1 IN (${inList})
  GROUP BY MasterCode1
),
rec AS (
  SELECT MasterCode1 AS code,
         SUM(Value1) AS receiptsPosted,
         COUNT(DISTINCT VchCode) AS receiptsCount
  FROM Tran2
  WHERE RecType = 1
    AND VchType = 14
    AND Value1 > 0
    AND MasterCode1 IN (${inList})
    AND Date >= @from
    AND Date < DATEADD(day, 1, @to)
  GROUP BY MasterCode1
)
SELECT a.Code AS partyCode,
       CASE WHEN -(ISNULL(f.D1, 0) + ISNULL(bal.net, 0)) > 0 THEN -(ISNULL(f.D1, 0) + ISNULL(bal.net, 0)) ELSE 0 END AS balanceOwed,
       ISNULL(rec.receiptsPosted, 0) AS receiptsPosted,
       ISNULL(rec.receiptsCount, 0) AS receiptsCount
FROM Master1 a
LEFT JOIN Folio1 f ON f.MasterCode = a.Code
LEFT JOIN bal ON bal.code = a.Code
LEFT JOIN rec ON rec.code = a.Code
WHERE a.MasterType = 2 AND a.Code IN (${inList});
`;
}

/** Static single-party SQL template exported for automated read-only & MySQL translation tests. */
export const SQL_DISPATCH_MANIFEST = buildManifestSql(["@p0"]);

export async function getRouteDispatchManifest(
  partyCodes: number[],
  fromIso: string,
  toIso: string,
): Promise<RouteDispatchManifest> {
  const safeCodes = [...new Set(partyCodes.map((n) => Math.floor(Number(n))).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 50);
  if (safeCodes.length === 0) {
    return {
      fromIso,
      toIso,
      invoices: [],
      loadItems: [],
      partyFinances: {},
      totalInvoiceValue: 0,
      totalReceiptsPosted: 0,
    };
  }

  const paramNames: string[] = [];
  const params: Record<string, string | number> = { from: fromIso, to: toIso };
  safeCodes.forEach((code, idx) => {
    const k = `p${idx}`;
    paramNames.push(`@${k}`);
    params[k] = code;
  });

  const sets = await queryMany(buildManifestSql(paramNames), params);

  const invoices: DispatchInvoiceRow[] = ((sets[0] ?? []) as Record<string, unknown>[]).map((r) => ({
    vchCode: Number(r.vchCode),
    vchNo: String(r.vchNo ?? ""),
    dateIso: String(r.dateIso ?? fromIso).slice(0, 10),
    partyCode: Number(r.partyCode),
    partyName: String(r.partyName ?? ""),
    amount: Number(r.amount ?? 0),
    paidAtTill: Number(r.paidAtTill ?? 0),
    creditAmount: Number(r.creditAmount ?? 0),
    itemCount: Number(r.itemCount ?? 0),
  }));

  const loadItems: DispatchVanLoadItem[] = ((sets[1] ?? []) as Record<string, unknown>[]).map((r) => ({
    itemCode: Number(r.itemCode),
    name: String(r.name ?? "Item"),
    nameSl: r.nameSl ? String(r.nameSl) : null,
    alias: String(r.alias ?? ""),
    unit: String(r.unit ?? "Unit"),
    totalQty: Number(r.totalQty ?? 0),
    billCount: Number(r.billCount ?? 0),
    totalAmount: Number(r.totalAmount ?? 0),
  }));

  const partyFinances: Record<number, DispatchPartyFinance> = {};
  let totalReceiptsPosted = 0;
  for (const r of (sets[2] ?? []) as Record<string, unknown>[]) {
    const code = Number(r.partyCode);
    const receiptsPosted = Number(r.receiptsPosted ?? 0);
    totalReceiptsPosted += receiptsPosted;
    partyFinances[code] = {
      partyCode: code,
      balanceOwed: Number(r.balanceOwed ?? 0),
      receiptsPosted,
      receiptsCount: Number(r.receiptsCount ?? 0),
    };
  }

  const totalInvoiceValue = Math.round(invoices.reduce((s, i) => s + i.amount, 0) * 100) / 100;
  return {
    fromIso,
    toIso,
    invoices,
    loadItems,
    partyFinances,
    totalInvoiceValue,
    totalReceiptsPosted: Math.round(totalReceiptsPosted * 100) / 100,
  };
}
