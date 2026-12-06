import "server-only";
import { query, queryMany } from "@/lib/db";
import { alt } from "@/lib/sql-dialect";
import { likeText } from "./common";

/** All groups below (and including) @grp. 0 means every account. */
const GROUP_TREE = `
grp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = @grp
  UNION ALL
  SELECT m.Code FROM Master1 m JOIN grp ON m.ParentGrp = grp.Code WHERE m.MasterType = 1
)`;

export interface AccountRow {
  code: number;
  name: string;
  groupName: string | null;
  mobile: string | null;
  telNo: string | null;
  address: string | null;
  opening: number;
  debit: number;
  credit: number;
  balance: number;
  lastDate: Date | null;
  total: number;
}

/** Sort whitelist. Balance ascending = largest debit (Dr is negative) first. */
export const ACCOUNT_SORTS = {
  name: { sql: "x.name", dir: "asc", label: "Account" },
  group: { sql: "x.groupName", dir: "asc", label: "Group", tie: "x.name ASC" },
  opening: { sql: "x.opening", dir: "asc", label: "Opening", tie: "x.name ASC" },
  debit: { sql: "x.debit", dir: "desc", label: "Debits", tie: "x.name ASC" },
  credit: { sql: "x.credit", dir: "desc", label: "Credits", tie: "x.name ASC" },
  balance: { sql: "x.balance", dir: "asc", label: "Balance", tie: "x.name ASC" },
  lastDate: { sql: "x.lastDate", dir: "desc", label: "Last entry", tie: "x.name ASC" },
  // older links
  balanceDr: { sql: "x.balance", dir: "asc", label: "Largest debit", tie: "x.name ASC" },
  balanceCr: { sql: "x.balance", dir: "desc", label: "Largest credit", tie: "x.name ASC" },
} as const satisfies Record<string, import("@/lib/sort").SortOption>;

export const SIDE_FILTERS = ["all", "dr", "cr", "zero", "nonzero"] as const;
export type SideFilter = (typeof SIDE_FILTERS)[number];
const SIDE_SQL: Record<SideFilter, string> = {
  all: "1 = 1",
  dr: "x.balance <= -0.005",
  cr: "x.balance >= 0.005",
  zero: "ABS(x.balance) < 0.005",
  nonzero: "ABS(x.balance) >= 0.005",
};

export async function listAccounts(opts: {
  grp: number;
  q: string;
  orderBy: string;
  side: SideFilter;
  /** Balance size (absolute value) range. */
  minBalance?: number | null;
  maxBalance?: number | null;
  offset: number;
  pageSize: number;
}) {
  const rows = await query<AccountRow>(
    `
WITH ${GROUP_TREE},
mv AS (
  SELECT MasterCode1 AS code,
         SUM(CASE WHEN Value1 < 0 THEN -Value1 ELSE 0 END) AS debit,
         SUM(CASE WHEN Value1 > 0 THEN Value1 ELSE 0 END) AS credit,
         SUM(Value1) AS net, MAX(Date) AS lastDate
  FROM Tran2 WHERE RecType = 1 GROUP BY MasterCode1
),
x AS (
  SELECT a.Code AS code, a.Name AS name, g.Name AS groupName,
         NULLIF(ad.Mobile, '') AS mobile, NULLIF(ad.TelNo, '') AS telNo,
         NULLIF(LTRIM(RTRIM(ISNULL(ad.Address1, '') + ' ' + ISNULL(ad.Address2, ''))), '') AS address,
         ISNULL(f.D1, 0) AS opening, ISNULL(mv.debit, 0) AS debit, ISNULL(mv.credit, 0) AS credit,
         ISNULL(f.D1, 0) + ISNULL(mv.net, 0) AS balance, mv.lastDate
  FROM Master1 a
  LEFT JOIN Master1 g ON g.Code = a.ParentGrp
  LEFT JOIN Folio1 f ON f.MasterCode = a.Code
  LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
  LEFT JOIN mv ON mv.code = a.Code
  WHERE a.MasterType = 2
    AND (@grp = 0 OR a.ParentGrp IN (SELECT Code FROM grp))
    AND (@q = '' OR a.Name LIKE '%' + @q + '%' OR ad.Mobile LIKE '%' + @q + '%' OR ad.Address1 LIKE '%' + @q + '%')
),
p AS (
  SELECT x.*, COUNT(*) OVER () AS total,
         ROW_NUMBER() OVER (ORDER BY ${opts.orderBy}) AS _rn
  FROM x
  WHERE ${SIDE_SQL[opts.side]}
    AND (@minBal IS NULL OR ABS(x.balance) >= @minBal)
    AND (@maxBal IS NULL OR ABS(x.balance) <= @maxBal)
)
SELECT code, name, groupName, mobile, telNo, address, opening, debit, credit, balance, lastDate, total
FROM p
WHERE _rn > @offset AND _rn <= @offset + @pageSize
ORDER BY _rn;`,
    { grp: opts.grp, q: likeText(opts.q), minBal: opts.minBalance ?? null, maxBal: opts.maxBalance ?? null, offset: opts.offset, pageSize: opts.pageSize },
  );
  return { rows, total: rows[0]?.total ?? 0 };
}

export interface AccountsSummary {
  bookCount: number;
  bookDrCount: number;
  bookCrCount: number;
  bookZeroCount: number;
  bookDrTotal: number;
  bookCrTotal: number;
  count: number;
  drCount: number;
  crCount: number;
  zeroCount: number;
  drTotal: number;
  crTotal: number;
  totalDebit: number;
  totalCredit: number;
  netBalance: number;
}

/** Full-group and filtered balance telemetry (Dr vs Cr counts, totals, FY debit/credit flow). */
export async function getAccountsSummary(opts: {
  grp: number;
  q: string;
  side: SideFilter;
  minBalance?: number | null;
  maxBalance?: number | null;
}): Promise<AccountsSummary> {
  const sideCond = SIDE_SQL[opts.side];
  const rows = await query<Record<string, number>>(
    `
WITH ${GROUP_TREE},
mv AS (
  SELECT MasterCode1 AS code,
         SUM(CASE WHEN Value1 < 0 THEN -Value1 ELSE 0 END) AS debit,
         SUM(CASE WHEN Value1 > 0 THEN Value1 ELSE 0 END) AS credit,
         SUM(Value1) AS net
  FROM Tran2 WHERE RecType = 1 GROUP BY MasterCode1
),
base AS (
  SELECT ISNULL(f.D1, 0) + ISNULL(mv.net, 0) AS balance,
         ISNULL(mv.debit, 0) AS debit,
         ISNULL(mv.credit, 0) AS credit
  FROM Master1 a
  LEFT JOIN Folio1 f ON f.MasterCode = a.Code
  LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
  LEFT JOIN mv ON mv.code = a.Code
  WHERE a.MasterType = 2
    AND (@grp = 0 OR a.ParentGrp IN (SELECT Code FROM grp))
    AND (@q = '' OR a.Name LIKE '%' + @q + '%' OR ad.Mobile LIKE '%' + @q + '%' OR ad.Address1 LIKE '%' + @q + '%')
),
ranged AS (
  SELECT * FROM base
  WHERE (@minBal IS NULL OR ABS(base.balance) >= @minBal)
    AND (@maxBal IS NULL OR ABS(base.balance) <= @maxBal)
)
SELECT
  COUNT(*) AS bookCount,
  ISNULL(SUM(CASE WHEN x.balance <= -0.005 THEN 1 ELSE 0 END), 0) AS bookDrCount,
  ISNULL(SUM(CASE WHEN x.balance >= 0.005 THEN 1 ELSE 0 END), 0) AS bookCrCount,
  ISNULL(SUM(CASE WHEN ABS(x.balance) < 0.005 THEN 1 ELSE 0 END), 0) AS bookZeroCount,
  ISNULL(SUM(CASE WHEN x.balance <= -0.005 THEN -x.balance ELSE 0 END), 0) AS bookDrTotal,
  ISNULL(SUM(CASE WHEN x.balance >= 0.005 THEN x.balance ELSE 0 END), 0) AS bookCrTotal,
  ISNULL(SUM(CASE WHEN ${sideCond} THEN 1 ELSE 0 END), 0) AS count,
  ISNULL(SUM(CASE WHEN ${sideCond} AND x.balance <= -0.005 THEN 1 ELSE 0 END), 0) AS drCount,
  ISNULL(SUM(CASE WHEN ${sideCond} AND x.balance >= 0.005 THEN 1 ELSE 0 END), 0) AS crCount,
  ISNULL(SUM(CASE WHEN ${sideCond} AND ABS(x.balance) < 0.005 THEN 1 ELSE 0 END), 0) AS zeroCount,
  ISNULL(SUM(CASE WHEN ${sideCond} AND x.balance <= -0.005 THEN -x.balance ELSE 0 END), 0) AS drTotal,
  ISNULL(SUM(CASE WHEN ${sideCond} AND x.balance >= 0.005 THEN x.balance ELSE 0 END), 0) AS crTotal,
  ISNULL(SUM(CASE WHEN ${sideCond} THEN x.debit ELSE 0 END), 0) AS totalDebit,
  ISNULL(SUM(CASE WHEN ${sideCond} THEN x.credit ELSE 0 END), 0) AS totalCredit,
  ISNULL(SUM(CASE WHEN ${sideCond} THEN x.balance ELSE 0 END), 0) AS netBalance
FROM ranged x;`,
    { grp: opts.grp, q: likeText(opts.q), minBal: opts.minBalance ?? null, maxBal: opts.maxBalance ?? null },
  );
  const r = rows[0] ?? {};
  return {
    bookCount: Number(r.bookCount ?? 0),
    bookDrCount: Number(r.bookDrCount ?? 0),
    bookCrCount: Number(r.bookCrCount ?? 0),
    bookZeroCount: Number(r.bookZeroCount ?? 0),
    bookDrTotal: Number(r.bookDrTotal ?? 0),
    bookCrTotal: Number(r.bookCrTotal ?? 0),
    count: Number(r.count ?? 0),
    drCount: Number(r.drCount ?? 0),
    crCount: Number(r.crCount ?? 0),
    zeroCount: Number(r.zeroCount ?? 0),
    drTotal: Number(r.drTotal ?? 0),
    crTotal: Number(r.crTotal ?? 0),
    totalDebit: Number(r.totalDebit ?? 0),
    totalCredit: Number(r.totalCredit ?? 0),
    netBalance: Number(r.netBalance ?? 0),
  };
}

/** Account groups that contain accounts, for the filter dropdown. */
export async function listAccountGroups() {
  return query<{ code: number; name: string; accounts: number }>(
    `SELECT g.Code AS code, g.Name AS name, COUNT(a.Code) AS accounts
     FROM Master1 g LEFT JOIN Master1 a ON a.ParentGrp = g.Code AND a.MasterType = 2
     WHERE g.MasterType = 1 GROUP BY g.Code, g.Name HAVING COUNT(a.Code) > 0 ORDER BY g.Name`,
  );
}

export interface LedgerDetail {
  account: {
    code: number;
    name: string;
    alias: string;
    groupName: string | null;
    address1: string | null;
    address2: string | null;
    address3: string | null;
    mobile: string | null;
    telNo: string | null;
    email: string | null;
    contact: string | null;
    tinNo: string | null;
    openingFy: number;
    balanceNow: number;
  };
  openingAtFrom: number;
  entries: {
    date: Date;
    vchCode: number;
    vchType: number;
    vchNo: string;
    other: string | null;
    narration: string | null;
    amount: number;
    running: number;
    total: number;
  }[];
  periodTotals: { debit: number; credit: number; count: number };
  outstanding: {
    refCode: number;
    refNo: string;
    date: Date;
    dueDate: Date;
    original: number;
    pending: number;
    vchCode: number | null;
  }[];
}

export interface LedgerFilter {
  /** 0 = every voucher type. */
  vchType?: number;
  side?: "all" | "debit" | "credit";
  q?: string;
  /** Newest first instead of oldest first. */
  newestFirst?: boolean;
}

/**
 * The running balance is worked out over every entry in the period first and only then filtered,
 * so a filtered row still shows the real balance after that entry.
 */
export async function getLedger(
  code: number,
  from: string,
  to: string,
  offset: number,
  pageSize: number,
  filter: LedgerFilter = {},
): Promise<(LedgerDetail & { entriesTotal: number; vchTypes: number[] }) | null> {
  const [account, opening, entries, totals, outstanding, types] = await queryMany(
    `
DECLARE @f datetime = CAST(@from AS datetime), @t datetime = CAST(@to AS datetime);
DECLARE @open float = ISNULL((SELECT D1 FROM Folio1 WHERE MasterCode = @code), 0)
                    + ISNULL((SELECT SUM(Value1) FROM Tran2 WHERE RecType = 1 AND MasterCode1 = @code AND Date < @f), 0);

SELECT a.Code AS code, a.Name AS name, a.Alias AS alias, g.Name AS groupName,
       NULLIF(ad.Address1, '') AS address1, NULLIF(ad.Address2, '') AS address2, NULLIF(ad.Address3, '') AS address3,
       NULLIF(ad.Mobile, '') AS mobile, NULLIF(ad.TelNo, '') AS telNo, NULLIF(ad.Email, '') AS email,
       NULLIF(ad.Contact, '') AS contact, NULLIF(ad.TINNo, '') AS tinNo,
       ISNULL(f.D1, 0) AS openingFy,
       ISNULL(f.D1, 0) + ISNULL((SELECT SUM(Value1) FROM Tran2 WHERE RecType = 1 AND MasterCode1 = a.Code), 0) AS balanceNow
FROM Master1 a
LEFT JOIN Master1 g ON g.Code = a.ParentGrp
LEFT JOIN Folio1 f ON f.MasterCode = a.Code
LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
WHERE a.Code = @code AND a.MasterType = 2;

SELECT @open AS q;

SELECT l.Date AS date, l.VchCode AS vchCode, l.VchType AS vchType, LTRIM(RTRIM(h.VchNo)) AS vchNo,
       oth.Name AS other, NULLIF(LTRIM(ISNULL(NULLIF(l.ShortNar, ''), o.Narration1)), '') AS narration,
       l.Value1 AS amount
FROM Tran2 l
JOIN Tran1 h ON h.VchCode = l.VchCode
LEFT JOIN VchOtherInfo o ON o.VchCode = l.VchCode
${alt(
  `OUTER APPLY (
  SELECT TOP 1 m.Name FROM Tran2 x JOIN Master1 m ON m.Code = x.MasterCode1
  WHERE x.VchCode = l.VchCode AND x.RecType = 1 AND x.MasterCode1 <> l.MasterCode1
  ORDER BY ABS(x.Value1) DESC
) oth`,
  // MySQL: the biggest other account on each of this account's vouchers in the period, picked with ROW_NUMBER.
  `LEFT JOIN (
  SELECT y.VchCode, y.Name FROM (
    SELECT x.VchCode, m.Name, ROW_NUMBER() OVER (PARTITION BY x.VchCode ORDER BY ABS(x.Value1) DESC) AS rn
    FROM Tran2 x JOIN Master1 m ON m.Code = x.MasterCode1
    WHERE x.RecType = 1 AND x.MasterCode1 <> @code
      AND x.VchCode IN (SELECT VchCode FROM Tran2 WHERE RecType = 1 AND MasterCode1 = @code AND Date BETWEEN @f AND @t)
  ) y WHERE y.rn = 1
) oth ON oth.VchCode = l.VchCode`,
)}
WHERE l.RecType = 1 AND l.MasterCode1 = @code AND l.Date BETWEEN @f AND @t
ORDER BY l.Date, l.VchCode, l.SrNo;

SELECT ISNULL(SUM(CASE WHEN Value1 < 0 THEN -Value1 END), 0) AS debit,
       ISNULL(SUM(CASE WHEN Value1 > 0 THEN Value1 END), 0) AS credit, COUNT(*) AS count
FROM Tran2 WHERE RecType = 1 AND MasterCode1 = @code AND Date BETWEEN @f AND @t;

SELECT r.RefCode AS refCode,
       MAX(CASE WHEN r.Method = 1 THEN LTRIM(r.No) END) AS refNo,
       MIN(CASE WHEN r.Method = 1 THEN r.Date END) AS date,
       MIN(CASE WHEN r.Method = 1 THEN r.DueDate END) AS dueDate,
       SUM(CASE WHEN r.Method = 1 THEN r.Value1 ELSE 0 END) AS original,
       SUM(r.Value1) AS pending,
       NULLIF(MAX(CASE WHEN r.Method = 1 THEN r.VchCode END), 0) AS vchCode
FROM Tran3 r
WHERE r.MasterCode1 = @code
GROUP BY r.RefCode
HAVING ABS(SUM(r.Value1)) >= 0.005
ORDER BY MIN(r.Date);

SELECT DISTINCT VchType AS vchType FROM Tran2 WHERE RecType = 1 AND MasterCode1 = @code AND Date BETWEEN @f AND @t ORDER BY VchType;
`,
    {
      code,
      from,
      to,
    },
  );
  if (!account.length) return null;
  const openingAtFrom = Number(opening[0]?.q ?? 0);
  // Compute running balance in chronological order first (SQL Server 2008 R2 compatible), then filter and paginate.
  let running = openingAtFrom;
  const withRun = (entries as unknown as Omit<LedgerDetail["entries"][number], "running" | "total">[]).map((e) => {
    const amount = Number(e.amount ?? 0);
    running += amount;
    return { ...e, amount, running };
  });
  const qLower = (filter.q ?? "").trim().toLowerCase();
  const filtered = withRun.filter((e) => {
    if (filter.vchType && Number(e.vchType) !== filter.vchType) return false;
    if (filter.side === "debit" && e.amount >= 0) return false;
    if (filter.side === "credit" && e.amount <= 0) return false;
    if (qLower) {
      const hitNar = (e.narration ?? "").toLowerCase().includes(qLower);
      const hitOth = (e.other ?? "").toLowerCase().includes(qLower);
      const hitNo = (e.vchNo ?? "").toLowerCase().includes(qLower);
      if (!hitNar && !hitOth && !hitNo) return false;
    }
    return true;
  });
  if (filter.newestFirst) filtered.reverse();
  const entriesTotal = filtered.length;
  const paged = filtered.slice(offset, offset + pageSize).map((e) => ({ ...e, total: entriesTotal }));
  return {
    account: account[0] as LedgerDetail["account"],
    openingAtFrom,
    entries: paged,
    periodTotals: totals[0] as LedgerDetail["periodTotals"],
    outstanding: outstanding as LedgerDetail["outstanding"],
    entriesTotal,
    vchTypes: types.map((t) => Number(t.vchType)),
  };
}
