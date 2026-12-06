import "server-only";
import { query } from "@/lib/db";
import { getConnectionSettings } from "@/lib/connection";
import { listYears, type YearDb } from "@/lib/store";
import { fyLabel, fyOfDate, yearFromName } from "@/lib/fy";

/*
 * Financial-year databases: the active one (from the connection settings) and previous years found on the same
 * SQL Server. Everything here is read-only: catalog views and SELECTs on Tran1, through the same guard as every
 * other query. Nothing is created, attached or changed on the server.
 */

const NAME = /^[A-Za-z0-9_-]{1,128}$/;
const q = (name: string) => `[${name.replace(/]/g, "]]")}]`;

export interface YearStats {
  database: string;
  label: string;
  startYear: number;
  fyStart: string;
  fyEnd: string;
  firstVoucher: string | null;
  lastVoucher: string | null;
  vouchers: number;
}

/** The financial year of a database: from its vouchers (first bill), else from the year at the end of its name. */
function yearOf(database: string, first: string | null): number {
  const byName = yearFromName(database);
  if (first) {
    const byData = fyOfDate(first);
    // Opening entries can be dated 31 March; trust the name when it is one year later than that.
    return byName !== null && byName === byData + 1 && first.slice(5) === "03-31" ? byName : byData;
  }
  return byName ?? new Date().getFullYear();
}

function stats(database: string, first: string | null, last: string | null, vouchers: number): YearStats {
  const y = yearOf(database, first);
  return { database, label: fyLabel(y), startYear: y, fyStart: `${y}-04-01`, fyEnd: `${y + 1}-03-31`, firstVoucher: first, lastVoucher: last, vouchers };
}

/** Vouchers and date span of one BUSY database on the server (read with three-part names, no new connection). */
export async function describeDatabase(database: string): Promise<YearStats | null> {
  if (!NAME.test(database)) return null;
  const rows = await query<{ first: string | null; last: string | null; vouchers: number }>(
    `SELECT CONVERT(char(10), MIN(Date), 23) AS first, CONVERT(char(10), MAX(Date), 23) AS last, COUNT(*) AS vouchers
     FROM ${q(database)}.dbo.Tran1 WITH (NOLOCK) WHERE VchType <> 61`,
    {},
    { fresh: true, database: null, engine: "mssql" },
  );
  const r = rows[0];
  return r ? stats(database, r.first, r.last, Number(r.vouchers) || 0) : null;
}

const activeYearStore = globalThis as unknown as { __mkcActiveYear?: { db: string; at: number; value: YearStats & { active: true } } };

/** Forget the cached active financial year (call after restoring or switching databases). */
export function clearActiveYearCache(): void {
  activeYearStore.__mkcActiveYear = undefined;
}

/** The active year: the database in the connection settings (cached 5 minutes so layouts don't rescan Tran1). */
export async function activeYear(): Promise<YearStats & { active: true }> {
  const s = await getConnectionSettings();
  const cached = activeYearStore.__mkcActiveYear;
  if (cached && cached.db === s.database.toLowerCase() && Date.now() - cached.at < 5 * 60_000) {
    return cached.value;
  }
  const rows = await query<{ db: string; first: string | null; last: string | null; vouchers: number }>(
    `SELECT DB_NAME() AS db, CONVERT(char(10), MIN(Date), 23) AS first, CONVERT(char(10), MAX(Date), 23) AS last, COUNT(*) AS vouchers FROM Tran1 WITH (NOLOCK) WHERE VchType <> 61`,
    {},
    { database: null, engine: "mssql" },
  );
  const r = rows[0];
  const value: YearStats & { active: true } = { ...stats(r?.db || s.database, r?.first ?? null, r?.last ?? null, Number(r?.vouchers) || 0), active: true };
  activeYearStore.__mkcActiveYear = { db: s.database.toLowerCase(), at: Date.now(), value };
  return value;
}

export interface Candidate extends YearStats {
  online: boolean;
  linked: boolean;
  active: boolean;
}

/**
 * BUSY company databases on the same SQL Server (the ones that have BUSY's voucher and master tables), with the
 * financial year each holds. The active year and already-listed years are marked.
 */
export async function scanServer(): Promise<Candidate[]> {
  const [dbs, active, listed] = await Promise.all([
    query<{ name: string; state: string; busy: number }>(
      `SELECT name, state_desc AS state,
              CASE WHEN HAS_DBACCESS(name) = 1 AND state_desc = 'ONLINE' AND OBJECT_ID(QUOTENAME(name) + '.dbo.Tran1') IS NOT NULL
                    AND OBJECT_ID(QUOTENAME(name) + '.dbo.Master1') IS NOT NULL THEN 1 ELSE 0 END AS busy
       FROM sys.databases WHERE database_id > 4 AND name NOT LIKE '%__sync_check' ORDER BY name`,
      {},
      { fresh: true, database: null, engine: "mssql" },
    ),
    activeYear(),
    listYears(),
  ]);
  const out: Candidate[] = [];
  for (const d of dbs.filter((x) => x.busy === 1 && NAME.test(x.name))) {
    const isActive = d.name.toLowerCase() === active.database.toLowerCase();
    const s = isActive ? active : await describeDatabase(d.name).catch(() => null);
    if (!s) continue;
    out.push({ ...s, online: d.state === "ONLINE", linked: listed.some((y) => y.database.toLowerCase() === d.name.toLowerCase()), active: isActive });
  }
  return out.sort((a, b) => b.startYear - a.startYear || a.database.localeCompare(b.database));
}

/** A register entry for a database, from fresh figures. */
export function toYearDb(s: YearStats, source: YearDb["source"], by: string, previous?: YearDb): YearDb {
  return {
    database: s.database,
    label: s.label,
    fyStart: s.fyStart,
    fyEnd: s.fyEnd,
    firstVoucher: s.firstVoucher,
    lastVoucher: s.lastVoucher,
    vouchers: s.vouchers,
    source: previous?.source ?? source,
    addedAt: previous?.addedAt ?? new Date().toISOString(),
    addedBy: previous?.addedBy ?? by,
    checkedAt: new Date().toISOString(),
  };
}
