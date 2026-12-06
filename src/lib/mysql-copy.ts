import "server-only";
import mysql from "mysql2/promise";
import type sql from "mssql";
import { getPool, query } from "@/lib/db";
import { assertReadOnly } from "@/lib/sql-guard";
import { getConnectionSettings, serverAddress } from "@/lib/connection";
import { getMysqlSettings } from "@/lib/mysql-settings";
import { COPY_INFO, SESSION_SQL, latestCopy, mysqlConfig } from "@/lib/mysql";
import { jobRunning } from "@/lib/restore";
import { logActivity } from "@/lib/store";
import { clearDataRangeCache } from "@/lib/queries/common";

/*
 * Copies BUSY's tables from SQL Server into the MySQL copy, as they are (same table and column names), so the
 * screens' queries only need their SQL dialect translated.
 *
 * SQL Server is only read: every SELECT goes through the read-only guard, under READ UNCOMMITTED like the screens,
 * so BUSY is never blocked while it posts vouchers. Each table is loaded into a new table (_mkcnew_…) with BUSY's
 * indexes, and only when every table has loaded are they all swapped in with one RENAME, so the screens never see
 * half a copy. A failed or cancelled copy leaves the previous copy in place.
 */

/** The BUSY tables the screens read. */
export const COPY_TABLES = ["Master1", "Tran1", "Tran2", "Tran3", "Tran4", "Folio1", "POSDet", "VchOtherInfo", "MasterAddressInfo", "MasterSupport", "CheckList"] as const;

const NEW = "_mkcnew_";
const OLD = "_mkcold_";
const BATCH_ROWS = 2000;

export interface CopyJob {
  id: string;
  by: string;
  reason: "manual" | "schedule" | "restore";
  state: "running" | "done" | "failed" | "cancelled";
  startedAt: string;
  finishedAt?: string;
  /** Table being copied now. */
  table?: string;
  step?: "reading" | "indexing" | "swapping";
  rowsDone: number;
  rowsTotal: number;
  done: { name: string; rows: number; seconds: number }[];
  error?: string;
}

const g = globalThis as unknown as { __mkcCopyJob?: CopyJob; __mkcCopyCancel?: boolean; __mkcCopyTimer?: ReturnType<typeof setInterval>; __mkcCopyTried?: number };

export function currentCopy(): CopyJob | null {
  return g.__mkcCopyJob ?? null;
}

export function copyRunning(): boolean {
  return g.__mkcCopyJob?.state === "running";
}

export function cancelCopy(): boolean {
  if (!copyRunning()) return false;
  g.__mkcCopyCancel = true;
  return true;
}

class Cancelled extends Error {}

/** Starts a copy in the background; the admin page follows it with currentCopy(). */
export async function startCopy(by: string, reason: CopyJob["reason"]): Promise<CopyJob> {
  if (copyRunning()) throw new Error("A copy is already running.");
  if (jobRunning()) throw new Error("A backup is being restored into SQL Server. Copy again when it has finished.");
  const s = await getMysqlSettings();
  if (!s.configured) throw new Error("Set up the MySQL connection first.");
  const job: CopyJob = { id: Date.now().toString(36), by, reason, state: "running", startedAt: new Date().toISOString(), rowsDone: 0, rowsTotal: 0, done: [] };
  g.__mkcCopyJob = job;
  g.__mkcCopyCancel = false;
  g.__mkcCopyTried = Date.now();
  void runCopy(job).catch(() => undefined);
  return job;
}

// ---------- SQL Server side (read only) ----------

interface Column {
  name: string;
  type: string;
  maxLength: number;
  precision: number;
  scale: number;
  nullable: boolean;
}

const q = (name: string) => `[${name.replace(/]/g, "]]")}]`;
const mq = (name: string) => `\`${name.replace(/`/g, "``")}\``;

async function columnsOf(table: string): Promise<Column[]> {
  return query<Column>(
    `SELECT c.name, TYPE_NAME(c.system_type_id) AS type, c.max_length AS maxLength, c.precision, c.scale, CAST(c.is_nullable AS int) AS nullable
     FROM sys.columns c WHERE c.object_id = OBJECT_ID(@t) ORDER BY c.column_id`,
    { t: `dbo.${table}` },
    { engine: "mssql", database: null, fresh: true },
  );
}

async function indexesOf(table: string): Promise<{ name: string; unique: boolean; cols: string[] }[]> {
  const rows = await query<{ name: string; isUnique: number; col: string }>(
    `SELECT i.name, CAST(i.is_unique AS int) AS isUnique, c.name AS col
     FROM sys.indexes i
     JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 0
     JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
     WHERE i.object_id = OBJECT_ID(@t) AND i.type > 0 AND i.is_hypothetical = 0
     ORDER BY i.name, ic.key_ordinal`,
    { t: `dbo.${table}` },
    { engine: "mssql", database: null, fresh: true },
  );
  const out = new Map<string, { name: string; unique: boolean; cols: string[] }>();
  for (const r of rows) {
    const ix = out.get(r.name) ?? { name: r.name, unique: r.isUnique === 1, cols: [] };
    ix.cols.push(r.col);
    out.set(r.name, ix);
  }
  return [...out.values()];
}

async function rowCounts(): Promise<Map<string, number>> {
  const rows = await query<{ name: string; n: number }>(
    `SELECT t.name, SUM(p.rows) AS n FROM sys.tables t JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
     WHERE t.name IN (${COPY_TABLES.map((t) => `'${t}'`).join(",")}) GROUP BY t.name`,
    {},
    { engine: "mssql", database: null, fresh: true },
  );
  return new Map(rows.map((r) => [r.name.toLowerCase(), Number(r.n) || 0]));
}

// ---------- MySQL side ----------

/** SQL Server column type → MySQL column type. Dates keep whole seconds; text keeps every character (utf8mb4). */
function mysqlType(c: Column): string {
  const chars = c.maxLength === -1 ? -1 : c.type.startsWith("n") ? c.maxLength / 2 : c.maxLength;
  switch (c.type) {
    case "int":
      return "INT";
    case "bigint":
      return "BIGINT";
    case "smallint":
      return "SMALLINT";
    case "tinyint":
      return "TINYINT UNSIGNED";
    case "bit":
      return "TINYINT(1)";
    case "float":
      return "DOUBLE";
    case "real":
      return "FLOAT";
    case "decimal":
    case "numeric":
      return `DECIMAL(${c.precision},${c.scale})`;
    case "money":
      return "DECIMAL(19,4)";
    case "smallmoney":
      return "DECIMAL(10,4)";
    case "datetime":
    case "smalldatetime":
    case "datetime2":
    case "datetimeoffset":
      return "DATETIME";
    case "date":
      return "DATE";
    case "time":
      return "TIME";
    case "char":
    case "nchar":
    case "varchar":
    case "nvarchar":
      return chars === -1 || chars > 4000 ? "LONGTEXT" : `VARCHAR(${Math.max(1, chars)})`;
    case "text":
    case "ntext":
    case "xml":
    case "sql_variant":
      return "LONGTEXT";
    case "uniqueidentifier":
      return "CHAR(36)";
    case "binary":
    case "varbinary":
    case "image":
    case "timestamp":
      return c.maxLength === -1 || c.type === "image" ? "LONGBLOB" : `VARBINARY(${Math.max(1, c.maxLength)})`;
    default:
      return "LONGTEXT";
  }
}

const indexable = (t: string) => !/TEXT|BLOB/.test(t);

function convert(v: unknown): unknown {
  if (v instanceof Date) return new Date(Math.floor(v.getTime() / 1000) * 1000); // whole seconds, never rounded up a day
  if (typeof v === "boolean") return v ? 1 : 0;
  return v;
}

/** Generous size of a value written into an INSERT statement (UTF-8 text, escapes, long decimals). */
function size(v: unknown): number {
  if (v === null || v === undefined) return 5;
  if (typeof v === "string") return v.length * 3 + 4;
  if (v instanceof Date) return 24;
  if (v && typeof v === "object" && "length" in (v as object)) return Number((v as { length: number }).length) * 2 + 6;
  return 22;
}

async function copyTable(job: CopyJob, my: mysql.Connection, table: string, batchBytes: number): Promise<number> {
  const cols = await columnsOf(table);
  if (!cols.length) throw new Error(`Table ${table} was not found in SQL Server.`);
  const types = new Map(cols.map((c) => [c.name, mysqlType(c)]));
  const target = NEW + table;
  await my.query(`DROP TABLE IF EXISTS ${mq(target)}`);
  await my.query(
    `CREATE TABLE ${mq(target)} (${cols.map((c) => `${mq(c.name)} ${types.get(c.name)} ${c.nullable ? "NULL" : "NOT NULL"}`).join(", ")}) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC`,
  );

  const names = cols.map((c) => c.name);
  const insertSql = `INSERT INTO ${mq(target)} (${names.map(mq).join(", ")}) VALUES ?`;
  const text = `SET NOCOUNT ON; SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;\nSELECT ${names.map(q).join(", ")} FROM dbo.${q(table)}`;
  assertReadOnly(text);
  const pool = await getPool(null);
  const req: sql.Request = pool.request();
  req.stream = true;

  let rows = 0;
  await new Promise<void>((resolve, reject) => {
    let batch: unknown[][] = [];
    let bytes = 0;
    let pending: Promise<void> = Promise.resolve();
    let failed = false;
    const fail = (err: unknown) => {
      if (failed) return;
      failed = true;
      try {
        req.cancel();
      } catch {
        /* already finished */
      }
      reject(err);
    };
    const insert = async (b: unknown[][]) => {
      await my.query(insertSql, [b]);
      rows += b.length;
      job.rowsDone += b.length;
    };
    req.on("row", (r: Record<string, unknown>) => {
      if (failed) return;
      const values = names.map((n) => convert(r[n]));
      batch.push(values);
      for (const v of values) bytes += size(v);
      if (bytes >= batchBytes || batch.length >= BATCH_ROWS) {
        const b = batch;
        batch = [];
        bytes = 0;
        req.pause();
        pending = insert(b).then(
          () => {
            if (g.__mkcCopyCancel) fail(new Cancelled("Cancelled."));
            else req.resume();
          },
          (err) => fail(err),
        );
      }
    });
    req.on("error", (err) => fail(err));
    req.on("done", () => {
      pending
        .then(async () => {
          if (failed) return;
          if (batch.length) await insert(batch);
          resolve();
        })
        .catch(fail);
    });
    req.query(text);
  });

  // BUSY's indexes, so the screens' joins and filters are as quick as on SQL Server.
  job.step = "indexing";
  const ixs = (await indexesOf(table)).filter((ix) => ix.cols.every((c) => types.has(c) && indexable(types.get(c)!)));
  const name = (ix: { name: string }) => mq(`ix_${ix.name.replace(/[^A-Za-z0-9_]/g, "_")}`.slice(0, 64));
  if (ixs.length) {
    const add = (unique: boolean) =>
      `ALTER TABLE ${mq(target)} ${ixs.map((ix) => `ADD ${unique && ix.unique ? "UNIQUE " : ""}INDEX ${name(ix)} (${ix.cols.map(mq).join(", ")})`).join(", ")}`;
    try {
      await my.query(add(true));
    } catch {
      await my.query(add(false)); // a unique index MySQL's collation sees as duplicated: keep it as a plain index
    }
  }
  // Fresh statistics, so MySQL picks the same good plans SQL Server does.
  await my.query(`ANALYZE TABLE ${mq(target)}`);
  return rows;
}

async function runCopy(job: CopyJob) {
  const t0 = Date.now();
  const s = await getMysqlSettings();
  const conn = await getConnectionSettings();
  let my: mysql.Connection | null = null;
  try {
    my = await mysql.createConnection(mysqlConfig(s, { database: undefined }));
    await my.query(SESSION_SQL);
    await my.query("SET SESSION foreign_key_checks = 0, unique_checks = 0");
    await my.query(`CREATE DATABASE IF NOT EXISTS ${mq(s.database)} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await my.query(`USE ${mq(s.database)}`);
    // Each INSERT stays well under the server's packet limit (XAMPP's MariaDB allows only 1 MB).
    const [pk] = await my.query("SELECT @@max_allowed_packet AS p");
    const packet = Number((pk as { p: number }[])[0]?.p) || 1_048_576;
    const batchBytes = Math.max(64_000, Math.min(2_000_000, Math.floor(packet * 0.5)));

    const copiedAt = new Date();
    const counts = await rowCounts();
    job.rowsTotal = COPY_TABLES.reduce((n, t) => n + (counts.get(t.toLowerCase()) ?? 0), 0);

    for (const table of COPY_TABLES) {
      if (g.__mkcCopyCancel) throw new Cancelled("Cancelled.");
      job.table = table;
      job.step = "reading";
      const started = Date.now();
      const rows = await copyTable(job, my, table, batchBytes);
      job.done.push({ name: table, rows, seconds: Math.round((Date.now() - started) / 100) / 10 });
    }

    // Swap every table in at once, then record the copy (which tells the screens' cache to read the new data).
    job.step = "swapping";
    job.table = undefined;
    const [have] = await my.query("SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()");
    const existing = new Set((have as { name: string }[]).map((r) => r.name.toLowerCase()));
    for (const t of COPY_TABLES) if (existing.has((OLD + t).toLowerCase())) await my.query(`DROP TABLE ${mq(OLD + t)}`);
    const renames = COPY_TABLES.flatMap((t) => (existing.has(t.toLowerCase()) ? [`${mq(t)} TO ${mq(OLD + t)}`, `${mq(NEW + t)} TO ${mq(t)}`] : [`${mq(NEW + t)} TO ${mq(t)}`]));
    await my.query(`RENAME TABLE ${renames.join(", ")}`);
    for (const t of COPY_TABLES) if (existing.has(t.toLowerCase())) await my.query(`DROP TABLE IF EXISTS ${mq(OLD + t)}`);

    await my.query(
      `CREATE TABLE IF NOT EXISTS ${COPY_INFO} (id INT AUTO_INCREMENT PRIMARY KEY, copied_at DATETIME NOT NULL, finished_at DATETIME NOT NULL,
        source_server VARCHAR(200) NULL, source_database VARCHAR(128) NULL, total_rows BIGINT NOT NULL DEFAULT 0, seconds DOUBLE NOT NULL DEFAULT 0,
        by_user VARCHAR(100) NULL, tables_json LONGTEXT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    );
    const seconds = Math.round((Date.now() - t0) / 100) / 10;
    await my.query(`INSERT INTO ${COPY_INFO} (copied_at, finished_at, source_server, source_database, total_rows, seconds, by_user, tables_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [
      copiedAt,
      new Date(),
      conn.connectionString ? "custom connection string" : serverAddress(conn),
      conn.database,
      job.done.reduce((n, t) => n + t.rows, 0),
      seconds,
      job.by,
      JSON.stringify(job.done),
    ]);
    // Keep the last 50 records.
    await my.query(`DELETE FROM ${COPY_INFO} WHERE id < (SELECT m FROM (SELECT MAX(id) - 49 AS m FROM ${COPY_INFO}) x)`);
    clearDataRangeCache();
    await latestCopy({ fresh: true });
    job.state = "done";
    await logActivity({ username: job.by, action: "Copied BUSY data to MySQL", detail: `${job.done.reduce((n, t) => n + t.rows, 0).toLocaleString("en-LK")} rows in ${seconds}s (${job.reason})`, ip: "" }).catch(() => undefined);
  } catch (err) {
    job.state = err instanceof Cancelled ? "cancelled" : "failed";
    job.error = err instanceof Error ? err.message : String(err);
    if (my) for (const t of COPY_TABLES) await my.query(`DROP TABLE IF EXISTS ${mq(NEW + t)}`).catch(() => undefined);
    if (job.state === "failed") await logActivity({ username: job.by, action: "MySQL copy failed", detail: job.error.slice(0, 300), ip: "" }).catch(() => undefined);
  } finally {
    job.finishedAt = new Date().toISOString();
    job.step = undefined;
    await my?.end().catch(() => undefined);
  }
}

// ---------- automatic copies ----------

/** After a restore into SQL Server: copy again when that is switched on. */
export async function copyAfterRestore(by: string): Promise<void> {
  const s = await getMysqlSettings();
  if (!s.configured || !s.copyAfterRestore || copyRunning()) return;
  await startCopy(by, "restore").catch(() => undefined);
}

/** Checks every minute whether a scheduled copy is due (Settings: copy every N minutes). Started once per server. */
export function ensureCopySchedule(): void {
  if (g.__mkcCopyTimer) return;
  g.__mkcCopyTimer = setInterval(async () => {
    try {
      const s = await getMysqlSettings();
      if (!s.configured || !s.autoCopyMinutes || copyRunning() || jobRunning()) return;
      const every = s.autoCopyMinutes * 60_000;
      // Don't retry a failing copy more often than the schedule itself.
      if (g.__mkcCopyTried && Date.now() - g.__mkcCopyTried < every) return;
      const last = await latestCopy();
      if (last && Date.now() - new Date(last.finishedAt).getTime() < every) return;
      await startCopy("schedule", "schedule");
    } catch {
      /* try again next minute */
    }
  }, 60_000);
  g.__mkcCopyTimer.unref?.();
}
