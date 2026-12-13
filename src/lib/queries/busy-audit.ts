import "server-only";
import { queryMany, withEngine } from "@/lib/db";
import { vchName } from "@/lib/busy";

/**
 * Strictly read-only BUSY POS Integrity, Deleted-Bill & Post-Edit Fraud Watchdog.
 *
 * Reads BUSY's built-in audit tables:
 *  - `DeletedInfo` & `DeletedMasters` (SQL Server native; queried via withEngine("mssql"))
 *  - `EventLog` (SQL Server native; BUSY logins, FY switches & config changes)
 *  - `CheckList` (both SQL Server & MySQL copy; voucher creation vs. post-edit timestamps & PC names)
 *  - `Tran1` (`VchType = 3` high-value sales returns)
 */

export interface DeletedVoucherRow {
  type: number;
  vchType: number;
  vchTypeName: string;
  rawIdentity: string;
  series: string;
  vchNo: string;
  vchDateLabel: string;
  deletedBy: string;
  deletionTime: Date | null;
  originalAmount: number;
  modifiedAmount: number;
  computerName: string;
}

export interface DeletedMasterRow {
  masterType: number;
  name: string;
}

export interface EditedVoucherRow {
  vchCode: number;
  vchType: number;
  vchTypeName: string;
  vchNo: string;
  series: string | null;
  date: Date | null;
  partyCode: number | null;
  party: string | null;
  amount: number;
  createdBy: string;
  createdAt: Date | null;
  lastEditedBy: string;
  lastEditedAt: Date | null;
  editCount: number;
  lagHours: number;
  computerName: string;
  lateEdit: boolean;
  repeatedEdit: boolean;
}

export interface HighReturnRow {
  vchCode: number;
  date: Date | null;
  vchNo: string;
  series: string | null;
  partyCode: number | null;
  party: string | null;
  amount: number;
  createdBy: string | null;
  computerName: string | null;
}

export interface BusyEventRow {
  uid: number;
  userName: string;
  date: Date | null;
  category: string;
  description: string;
  computerName: string;
  versionNo: string;
}

export interface OperatorPcRow {
  computerName: string;
  userName: string;
  createdCount: number;
  editedCount: number;
  lastSeen: Date | null;
}

export interface BusyAuditReport {
  mssqlAvailable: boolean;
  summary: {
    deletedVouchersCount: number;
    deletedVouchersAmount: number;
    deletedMastersCount: number;
    editedVouchersCount: number;
    lateEditedCount: number;
    repeatedEditCount: number;
    salesReturnsCount: number;
    salesReturnsAmount: number;
    eventLogCount: number;
    distinctPcs: number;
  };
  deletedVouchers: DeletedVoucherRow[];
  deletedMasters: DeletedMasterRow[];
  editedVouchers: EditedVoucherRow[];
  highReturns: HighReturnRow[];
  events: BusyEventRow[];
  operators: OperatorPcRow[];
}

export interface BusyAuditAlertSummary {
  recentDeletedCount: number;
  recentDeletedAmount: number;
  recentLateEditsCount: number;
}

/** Parse BUSY's 0xFF-delimited DeletedInfo.Identity string (e.g. "WHOLE SALEÿW-0254ÿ17-05-2026"). */
export function parseDeletedIdentity(raw: string): { series: string; vchNo: string; vchDateLabel: string } {
  const parts = String(raw ?? "")
    .split("\u00ff")
    .map((p) => p.trim());
  return {
    series: parts[0] || "Main",
    vchNo: parts[1] || "—",
    vchDateLabel: parts[2] || "",
  };
}

export const SQL_BUSY_AUDIT_CHECKLIST = `
WITH c AS (
  SELECT Code AS vchCode,
         MIN(CASE WHEN Action = 1 THEN ActionTime END) AS createdAt,
         MAX(CASE WHEN Action = 2 THEN ActionTime END) AS lastEditedAt,
         SUM(CASE WHEN Action = 2 THEN 1 ELSE 0 END) AS editCount
  FROM CheckList
  WHERE Type = 2
  GROUP BY Code
),
creator AS (
  SELECT Code AS vchCode, UserName,
         ROW_NUMBER() OVER (PARTITION BY Code ORDER BY ActionTime ASC) AS rn
  FROM CheckList
  WHERE Type = 2 AND Action = 1
),
editor AS (
  SELECT Code AS vchCode, UserName, ComputerName,
         ROW_NUMBER() OVER (PARTITION BY Code ORDER BY ActionTime DESC) AS rn
  FROM CheckList
  WHERE Type = 2 AND Action = 2
)
SELECT
  ISNULL(SUM(CASE WHEN c.editCount > 0 THEN 1 ELSE 0 END), 0) AS editedVouchersCount,
  ISNULL(SUM(CASE WHEN c.editCount > 0 AND c.createdAt IS NOT NULL AND c.lastEditedAt IS NOT NULL AND DATEDIFF(hour, c.createdAt, c.lastEditedAt) >= 24 THEN 1 ELSE 0 END), 0) AS lateEditedCount,
  ISNULL(SUM(CASE WHEN c.editCount >= 3 THEN 1 ELSE 0 END), 0) AS repeatedEditCount
FROM c;

WITH c AS (
  SELECT Code AS vchCode,
         MIN(CASE WHEN Action = 1 THEN ActionTime END) AS createdAt,
         MAX(CASE WHEN Action = 2 THEN ActionTime END) AS lastEditedAt,
         SUM(CASE WHEN Action = 2 THEN 1 ELSE 0 END) AS editCount
  FROM CheckList
  WHERE Type = 2
  GROUP BY Code
  HAVING SUM(CASE WHEN Action = 2 THEN 1 ELSE 0 END) > 0
),
creator AS (
  SELECT Code AS vchCode, UserName,
         ROW_NUMBER() OVER (PARTITION BY Code ORDER BY ActionTime ASC) AS rn
  FROM CheckList
  WHERE Type = 2 AND Action = 1
),
editor AS (
  SELECT Code AS vchCode, UserName, ComputerName,
         ROW_NUMBER() OVER (PARTITION BY Code ORDER BY ActionTime DESC) AS rn
  FROM CheckList
  WHERE Type = 2 AND Action = 2
)
SELECT TOP (150)
       c.vchCode,
       ISNULL(t.VchType, 0) AS vchType,
       LTRIM(RTRIM(ISNULL(t.VchNo, ''))) AS vchNo,
       s.Name AS series,
       t.Date AS date,
       t.MasterCode1 AS partyCode,
       a.Name AS party,
       ISNULL(t.VchAmtBaseCur, 0) AS amount,
       ISNULL(cr.UserName, '') AS createdBy,
       c.createdAt,
       ISNULL(ed.UserName, '') AS lastEditedBy,
       c.lastEditedAt,
       c.editCount,
       CASE WHEN c.createdAt IS NOT NULL AND c.lastEditedAt IS NOT NULL
            THEN DATEDIFF(hour, c.createdAt, c.lastEditedAt)
            ELSE 0 END AS lagHours,
       ISNULL(ed.ComputerName, '') AS computerName
FROM c
LEFT JOIN Tran1 t ON t.VchCode = c.vchCode
LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
LEFT JOIN Master1 a ON a.Code = t.MasterCode1
LEFT JOIN creator cr ON cr.vchCode = c.vchCode AND cr.rn = 1
LEFT JOIN editor ed ON ed.vchCode = c.vchCode AND ed.rn = 1
ORDER BY c.lastEditedAt DESC, c.editCount DESC;

SELECT COUNT(*) AS salesReturnsCount, ISNULL(SUM(VchAmtBaseCur), 0) AS salesReturnsAmount
FROM Tran1
WHERE VchType = 3;

SELECT TOP (100)
       t.VchCode AS vchCode,
       t.Date AS date,
       LTRIM(RTRIM(ISNULL(t.VchNo, ''))) AS vchNo,
       s.Name AS series,
       t.MasterCode1 AS partyCode,
       a.Name AS party,
       ISNULL(t.VchAmtBaseCur, 0) AS amount,
       (SELECT TOP 1 UserName FROM CheckList cl WHERE cl.Type = 2 AND cl.Code = t.VchCode AND cl.Action = 1 ORDER BY cl.ActionTime ASC) AS createdBy,
       (SELECT TOP 1 ComputerName FROM CheckList cl WHERE cl.Type = 2 AND cl.Code = t.VchCode AND cl.Action = 1 ORDER BY cl.ActionTime ASC) AS computerName
FROM Tran1 t
LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
LEFT JOIN Master1 a ON a.Code = t.MasterCode1
WHERE t.VchType = 3
ORDER BY t.VchAmtBaseCur DESC, t.Date DESC;

SELECT ISNULL(NULLIF(LTRIM(RTRIM(ComputerName)), ''), 'Unknown PC') AS computerName,
       ISNULL(NULLIF(LTRIM(RTRIM(UserName)), ''), 'Unknown') AS userName,
       ISNULL(SUM(CASE WHEN Action = 1 THEN 1 ELSE 0 END), 0) AS createdCount,
       ISNULL(SUM(CASE WHEN Action = 2 THEN 1 ELSE 0 END), 0) AS editedCount,
       MAX(ActionTime) AS lastSeen
FROM CheckList
WHERE Type = 2
GROUP BY ISNULL(NULLIF(LTRIM(RTRIM(ComputerName)), ''), 'Unknown PC'),
         ISNULL(NULLIF(LTRIM(RTRIM(UserName)), ''), 'Unknown')
ORDER BY createdCount DESC, editedCount DESC;
`;

export const SQL_BUSY_AUDIT_DELETIONS = `
SELECT TOP (150)
       Type AS type,
       VchMastType AS vchType,
       ISNULL([Identity], '') AS rawIdentity,
       ISNULL(DeletedBy, '') AS deletedBy,
       DeletionTime AS deletionTime,
       ISNULL(OrgVchAmtBaseCur, 0) AS originalAmount,
       ISNULL(ModVchAmtBaseCur, 0) AS modifiedAmount,
       ISNULL(ComputerName, '') AS computerName
FROM DeletedInfo
ORDER BY DeletionTime DESC;

SELECT TOP (100) MasterType AS masterType, ISNULL(Name, '') AS name
FROM DeletedMasters
ORDER BY MasterType ASC, Name ASC;

SELECT TOP (150)
       UID AS uid,
       ISNULL(UserName, '') AS userName,
       Date AS date,
       ISNULL(S1, '') AS category,
       ISNULL(Description, '') AS description,
       ISNULL(ComputerName, '') AS computerName,
       ISNULL(VersionNo, '') AS versionNo
FROM EventLog
ORDER BY Date DESC, UID DESC;
`;

export async function getBusyAuditReport(): Promise<BusyAuditReport> {
  const [checklistSets, mssqlSets] = await Promise.all([
    queryMany(SQL_BUSY_AUDIT_CHECKLIST),
    withEngine("mssql", () => queryMany(SQL_BUSY_AUDIT_DELETIONS))
      .then((sets) => ({ ok: true as const, sets }))
      .catch(() => ({ ok: false as const, sets: [[], [], []] as Record<string, unknown>[][] })),
  ]);

  const clSum = (checklistSets[0]?.[0] ?? {}) as Record<string, unknown>;
  const editedVouchers: EditedVoucherRow[] = (checklistSets[1] ?? []).map((r) => {
    const row = r as Record<string, unknown>;
    const vchType = Number(row.vchType ?? 0);
    const editCount = Number(row.editCount ?? 0);
    const lagHours = Math.max(0, Number(row.lagHours ?? 0));
    return {
      vchCode: Number(row.vchCode),
      vchType,
      vchTypeName: vchType ? vchName(vchType) : "Voucher",
      vchNo: String(row.vchNo ?? ""),
      series: row.series ? String(row.series).replace(/^\d{2}/, "").trim() : null,
      date: row.date ? new Date(String(row.date)) : null,
      partyCode: row.partyCode ? Number(row.partyCode) : null,
      party: row.party ? String(row.party) : null,
      amount: Number(row.amount ?? 0),
      createdBy: String(row.createdBy ?? ""),
      createdAt: row.createdAt ? new Date(String(row.createdAt)) : null,
      lastEditedBy: String(row.lastEditedBy ?? ""),
      lastEditedAt: row.lastEditedAt ? new Date(String(row.lastEditedAt)) : null,
      editCount,
      lagHours,
      computerName: String(row.computerName ?? ""),
      lateEdit: lagHours >= 24,
      repeatedEdit: editCount >= 3,
    };
  });

  const retSum = (checklistSets[2]?.[0] ?? {}) as Record<string, unknown>;
  const highReturns: HighReturnRow[] = (checklistSets[3] ?? []).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      vchCode: Number(row.vchCode),
      date: row.date ? new Date(String(row.date)) : null,
      vchNo: String(row.vchNo ?? ""),
      series: row.series ? String(row.series).replace(/^\d{2}/, "").trim() : null,
      partyCode: row.partyCode ? Number(row.partyCode) : null,
      party: row.party ? String(row.party) : null,
      amount: Number(row.amount ?? 0),
      createdBy: row.createdBy ? String(row.createdBy) : null,
      computerName: row.computerName ? String(row.computerName) : null,
    };
  });

  const operators: OperatorPcRow[] = (checklistSets[4] ?? []).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      computerName: String(row.computerName ?? "Unknown PC"),
      userName: String(row.userName ?? "Unknown"),
      createdCount: Number(row.createdCount ?? 0),
      editedCount: Number(row.editedCount ?? 0),
      lastSeen: row.lastSeen ? new Date(String(row.lastSeen)) : null,
    };
  });

  const deletedVouchers: DeletedVoucherRow[] = (mssqlSets.sets[0] ?? []).map((r) => {
    const row = r as Record<string, unknown>;
    const vchType = Number(row.vchType ?? 0);
    const rawIdentity = String(row.rawIdentity ?? "");
    const parsed = parseDeletedIdentity(rawIdentity);
    return {
      type: Number(row.type ?? 0),
      vchType,
      vchTypeName: vchName(vchType),
      rawIdentity,
      ...parsed,
      deletedBy: String(row.deletedBy ?? ""),
      deletionTime: row.deletionTime ? new Date(String(row.deletionTime)) : null,
      originalAmount: Number(row.originalAmount ?? 0),
      modifiedAmount: Number(row.modifiedAmount ?? 0),
      computerName: String(row.computerName ?? ""),
    };
  });

  const deletedMasters: DeletedMasterRow[] = (mssqlSets.sets[1] ?? []).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      masterType: Number(row.masterType ?? 0),
      name: String(row.name ?? ""),
    };
  });

  const events: BusyEventRow[] = (mssqlSets.sets[2] ?? []).map((r) => {
    const row = r as Record<string, unknown>;
    return {
      uid: Number(row.uid ?? 0),
      userName: String(row.userName ?? ""),
      date: row.date ? new Date(String(row.date)) : null,
      category: String(row.category ?? ""),
      description: String(row.description ?? ""),
      computerName: String(row.computerName ?? ""),
      versionNo: String(row.versionNo ?? ""),
    };
  });

  const distinctPcs = new Set(operators.map((o) => o.computerName)).size;

  return {
    mssqlAvailable: mssqlSets.ok,
    summary: {
      deletedVouchersCount: deletedVouchers.length,
      deletedVouchersAmount: deletedVouchers.reduce((acc, d) => acc + d.originalAmount, 0),
      deletedMastersCount: deletedMasters.length,
      editedVouchersCount: Number(clSum.editedVouchersCount ?? 0),
      lateEditedCount: Number(clSum.lateEditedCount ?? 0),
      repeatedEditCount: Number(clSum.repeatedEditCount ?? 0),
      salesReturnsCount: Number(retSum.salesReturnsCount ?? 0),
      salesReturnsAmount: Number(retSum.salesReturnsAmount ?? 0),
      eventLogCount: events.length,
      distinctPcs,
    },
    deletedVouchers,
    deletedMasters,
    editedVouchers,
    highReturns,
    events,
    operators,
  };
}

/** Lightweight summary used by /api/notifications to warn admins about deleted bills or late voucher edits. */
export async function getBusyAuditAlertSummary(refDateIso?: string | null, windowDays = 14): Promise<BusyAuditAlertSummary> {
  const days = Math.max(1, Math.min(90, Math.floor(windowDays || 14)));
  const ref = refDateIso && /^\d{4}-\d{2}-\d{2}$/.test(refDateIso) ? refDateIso : null;

  const [delRow, editRow] = await Promise.all([
    withEngine("mssql", () =>
      queryMany(
        `DECLARE @ref datetime = ${ref ? "CAST(@refDate AS datetime)" : "(SELECT ISNULL(MAX(Date), GETDATE()) FROM Tran1 WHERE VchType <> 61)"};
         SELECT COUNT(*) AS cnt, ISNULL(SUM(OrgVchAmtBaseCur), 0) AS amt
         FROM DeletedInfo
         WHERE DeletionTime >= DATEADD(day, -@days, @ref);`,
        ref ? { refDate: ref, days } : { days },
      ),
    )
      .then((sets) => (sets[0]?.[0] ?? {}) as Record<string, unknown>)
      .catch(() => ({}) as Record<string, unknown>),
    queryMany(
      `DECLARE @ref datetime = ${ref ? "CAST(@refDate AS datetime)" : "(SELECT ISNULL(MAX(Date), GETDATE()) FROM Tran1 WHERE VchType <> 61)"};
       WITH c AS (
         SELECT Code,
                MIN(CASE WHEN Action = 1 THEN ActionTime END) AS createdAt,
                MAX(CASE WHEN Action = 2 THEN ActionTime END) AS lastEditedAt
         FROM CheckList
         WHERE Type = 2
         GROUP BY Code
         HAVING MAX(CASE WHEN Action = 2 THEN ActionTime END) >= DATEADD(day, -@days, @ref)
       )
       SELECT COUNT(*) AS lateCnt
       FROM c
       WHERE createdAt IS NOT NULL AND lastEditedAt IS NOT NULL
         AND DATEDIFF(hour, createdAt, lastEditedAt) >= 24;`,
      ref ? { refDate: ref, days } : { days },
    )
      .then((sets) => (sets[0]?.[0] ?? {}) as Record<string, unknown>)
      .catch(() => ({}) as Record<string, unknown>),
  ]);

  return {
    recentDeletedCount: Number(delRow.cnt ?? 0),
    recentDeletedAmount: Number(delRow.amt ?? 0),
    recentLateEditsCount: Number(editRow.lateCnt ?? 0),
  };
}
