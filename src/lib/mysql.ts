import "server-only";
import mysql from "mysql2/promise";
import type { ConnectionOptions, Pool } from "mysql2/promise";
import { getMysqlSettings, type MysqlSettings } from "@/lib/mysql-settings";
import { fixBitColumns, toMySql, type ParamValue } from "@/lib/tsql-mysql";

/**
 * The MySQL copy of BUSY: connection pool for the screens, and the checks shown on Database & data. The screens'
 * T-SQL is translated by tsql-mysql.ts; the copy itself is made by mysql-copy.ts.
 */

/**
 * Every connection: no ONLY_FULL_GROUP_BY (the T-SQL already groups correctly), backslash escapes and plain quotes
 * as the translator writes them, and UTC so dates read back exactly as SQL Server gives them (useUTC).
 */
export const SESSION_SQL = "SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_ENGINE_SUBSTITUTION', time_zone = '+00:00'";

/** Table in the copy that records each finished copy (newest last). */
export const COPY_INFO = "_mkc_copy_info";

export function mysqlConfig(s: MysqlSettings, extra: Partial<ConnectionOptions> = {}): ConnectionOptions {
  return {
    host: s.host,
    port: s.port,
    user: s.user,
    password: s.password,
    database: s.database,
    charset: "utf8mb4",
    timezone: "Z",
    dateStrings: false,
    decimalNumbers: true,
    connectTimeout: 15_000,
    // Certificates are checked unless the administrator ticked "Trust the server's certificate" (a self-signed one on
    // the shop network), the same choice the SQL Server connection offers.
    ssl: s.ssl ? (s.trustServerCertificate ? { rejectUnauthorized: false } : {}) : undefined,
    // BUSY's bit columns are copied as TINYINT(1): give them back as true/false, as SQL Server does.
    typeCast: (field, next) => {
      if (field.type === "TINY" && field.length === 1) {
        const v = field.string();
        return v === null ? null : v === "1";
      }
      return next();
    },
    ...extra,
  };
}

type PoolHolder = { key: string; pool: Pool };
const gp = globalThis as unknown as { __mkcMysqlPool?: PoolHolder };

export async function getMysqlPool(): Promise<Pool> {
  const s = await getMysqlSettings();
  if (!s.configured) throw new Error("The MySQL copy isn't set up yet (Database & data > MySQL copy).");
  const key = JSON.stringify([s.host, s.port, s.user, s.password, s.database, s.ssl, s.trustServerCertificate]);
  if (gp.__mkcMysqlPool?.key === key) return gp.__mkcMysqlPool.pool;
  const old = gp.__mkcMysqlPool;
  const pool = mysql.createPool({ ...mysqlConfig(s), multipleStatements: true, connectionLimit: 12, maxIdle: 4, idleTimeout: 120_000, waitForConnections: true, enableKeepAlive: true });
  pool.on("connection", (c) => {
    (c as unknown as { query: (sql: string, cb: () => void) => void }).query(SESSION_SQL, () => undefined);
  });
  gp.__mkcMysqlPool = { key, pool };
  old?.pool.end().catch(() => undefined);
  return pool;
}

export async function resetMysqlPool(): Promise<void> {
  const old = gp.__mkcMysqlPool;
  gp.__mkcMysqlPool = undefined;
  await old?.pool.end().catch(() => undefined);
}

/** Runs a (T-SQL) batch on the MySQL copy and returns each SELECT's rows, like SQL Server's recordsets. */
export async function runMysql(tsql: string, params: Record<string, ParamValue>): Promise<Record<string, unknown>[][]> {
  const { sql, statements } = toMySql(tsql, params);
  const pool = await getMysqlPool();
  const [res] = await pool.query({ sql, timeout: 120_000 });
  const results = statements > 1 ? (res as unknown[]) : [res];
  // Plain objects (not driver row objects), so pages can pass them to client components.
  return results.filter(Array.isArray).map((rows) => fixBitColumns((rows as Record<string, unknown>[]).map((r) => ({ ...r }))));
}

/** Changes whenever a new copy has been swapped in: the query cache uses it to drop old results. */
export async function mysqlCopyVersion(): Promise<string> {
  const pool = await getMysqlPool();
  const [rows] = await pool.query(`SELECT MAX(id) AS v FROM ${COPY_INFO}`);
  return `mysql:${(rows as { v: number | null }[])[0]?.v ?? 0}`;
}

export interface CopyInfo {
  id: number;
  copiedAt: Date;
  finishedAt: Date;
  sourceServer: string;
  sourceDatabase: string;
  totalRows: number;
  seconds: number;
  by: string;
  tables: { name: string; rows: number; seconds: number }[];
}

function toCopyInfo(r: Record<string, unknown>): CopyInfo {
  let tables: CopyInfo["tables"] = [];
  try {
    tables = JSON.parse(String(r.tables_json || "[]"));
  } catch {
    tables = [];
  }
  return {
    id: Number(r.id),
    copiedAt: r.copied_at as Date,
    finishedAt: r.finished_at as Date,
    sourceServer: String(r.source_server ?? ""),
    sourceDatabase: String(r.source_database ?? ""),
    totalRows: Number(r.total_rows ?? 0),
    seconds: Number(r.seconds ?? 0),
    by: String(r.by_user ?? ""),
    tables,
  };
}

const latestHolder = globalThis as unknown as { __mkcLatestCopy?: { at: number; value: CopyInfo | null } };

/** The newest finished copy in the configured MySQL database, or null (none yet, or MySQL unreachable). Kept 15 seconds. */
export async function latestCopy(opts: { fresh?: boolean } = {}): Promise<CopyInfo | null> {
  const hit = latestHolder.__mkcLatestCopy;
  if (!opts.fresh && hit && Date.now() - hit.at < 15_000) return hit.value;
  let value: CopyInfo | null = null;
  try {
    const pool = await getMysqlPool();
    const [rows] = await pool.query(`SELECT * FROM ${COPY_INFO} ORDER BY id DESC LIMIT 1`);
    const r = (rows as Record<string, unknown>[])[0];
    value = r ? toCopyInfo(r) : null;
  } catch {
    value = null;
  }
  latestHolder.__mkcLatestCopy = { at: Date.now(), value };
  return value;
}

export interface MysqlProbe {
  ok: boolean;
  error?: string;
  hint?: string;
  version?: string;
  product?: string;
  supported?: boolean;
  login?: string;
  databaseExists?: boolean;
  copy?: CopyInfo | null;
}

/** "MySQL 8.0.36" / "MariaDB 10.11.16", and whether the translator's SQL runs on it (MySQL 8+, MariaDB 10.6+). */
export function productOf(version: string): { product: string; supported: boolean } {
  const maria = /mariadb/i.test(version);
  const [maj, min] = version.split(/[.-]/).map((n) => Number(n));
  const supported = maria ? maj > 10 || (maj === 10 && min >= 6) : maj >= 8;
  return { product: `${maria ? "MariaDB" : "MySQL"} ${version.split("-")[0]}`, supported };
}

function mysqlHint(message: string, s: Pick<MysqlSettings, "host" | "port">): string {
  const m = message.toLowerCase();
  if (/access denied/.test(m)) return "The user name or password is wrong, or this user may not sign in from this PC (MySQL users are tied to a host, e.g. 'mkc'@'localhost').";
  if (/econnrefused|etimedout|enotfound|getaddrinfo|connect timeout|ehostunreach/.test(m))
    return `Can't reach MySQL on ${s.host}:${s.port}. Check that the MySQL service is running (in XAMPP: start MySQL) and that the firewall allows port ${s.port}.`;
  if (/ssl|tls|handshake/.test(m)) return "The secure connection could not be set up. For a self-signed certificate tick “Trust the server's certificate”, or untick “Use SSL” for a server on this PC.";
  return "Check the server name, port, user and password.";
}

/** Tries settings on a throw-away connection; the screens' pool is untouched. */
export async function probeMysql(s: MysqlSettings): Promise<MysqlProbe> {
  let conn: mysql.Connection | null = null;
  try {
    conn = await mysql.createConnection(mysqlConfig(s, { database: undefined }));
    const [info] = await conn.query("SELECT VERSION() AS version, CURRENT_USER() AS login");
    const { version, login } = (info as { version: string; login: string }[])[0];
    const [dbs] = await conn.query("SELECT SCHEMA_NAME AS name FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [s.database]);
    const databaseExists = (dbs as unknown[]).length > 0;
    let copy: CopyInfo | null = null;
    if (databaseExists) {
      try {
        const dbIdent = s.database.replace(/`/g, "``");
        const [rows] = await conn.query(`SELECT * FROM \`${dbIdent}\`.${COPY_INFO} ORDER BY id DESC LIMIT 1`);
        const r = (rows as Record<string, unknown>[])[0];
        copy = r ? toCopyInfo(r) : null;
      } catch {
        copy = null; // no copy made in this database yet
      }
    }
    return { ok: true, version, ...productOf(version), login, databaseExists, copy };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return { ok: false, error, hint: mysqlHint(error, s) };
  } finally {
    await conn?.end().catch(() => undefined);
  }
}
