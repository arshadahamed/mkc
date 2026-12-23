import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import sql from "mssql";
import { buildPoolConfig, connectionHint, getConnectionSettings, sqlVersionName, type ConnectionSettings } from "@/lib/connection";
import { assertReadOnly } from "./sql-guard";
import { requestDatabase } from "./fy";
import { forEngine, type Engine } from "./sql-dialect";
import { getMysqlSettings } from "./mysql-settings";
import { mysqlCopyVersion, runMysql } from "./mysql";
import { getSettings, type PerformanceSettings } from "./store";
import { activeDemoDatabase } from "./demo-context";

/**
 * Read-only access to the BUSY company database.
 * Every batch runs under READ UNCOMMITTED so long reports never block the
 * BUSY desktop application while it is posting vouchers.
 *
 * The screens normally read SQL Server. When an administrator switches them to the MySQL copy (Database & data >
 * MySQL copy), the current year's queries go there instead, translated from T-SQL (tsql-mysql.ts); previous years,
 * backups and the admin pages' own checks always stay on SQL Server.
 */

export type { Engine } from "./sql-dialect";

type Scope = { engine?: Engine; fresh?: boolean; database?: string | null };
const scopeHolder = globalThis as unknown as { __mkcDbScope?: AsyncLocalStorage<Scope> };
const scope = (scopeHolder.__mkcDbScope ??= new AsyncLocalStorage<Scope>());

/**
 * Runs `fn` with every query on one engine, e.g. to compare the MySQL copy with SQL Server. `fresh` skips the
 * cache; `database: null` pins the current year whatever year the person is viewing.
 */
export function withEngine<T>(engine: Engine, fn: () => Promise<T>, opts: { fresh?: boolean; database?: string | null } = {}): Promise<T> {
  return scope.run({ engine, ...opts }, fn);
}

/** Which engine the screens read: the MySQL copy when an administrator switched to it, otherwise SQL Server. */
export async function screenEngine(): Promise<Engine> {
  if (await activeDemoDatabase()) return "mssql";
  const s = await getMysqlSettings();
  return s.configured && s.use ? "mysql" : "mssql";
}

/** The database the screens read right now: null = the current year, or a previous year's database. */
export async function currentDatabase(): Promise<string | null> {
  const sc = scope.getStore();
  return sc && sc.database !== undefined ? sc.database : requestDatabase();
}

/** Previous years exist only on SQL Server; otherwise an explicit choice, the scope, then the screens' setting. */
export async function engineFor(database: string | null, explicit?: Engine): Promise<Engine> {
  if (database) return "mssql";
  return explicit ?? scope.getStore()?.engine ?? (await screenEngine());
}

type Param = string | number | boolean | Date | null;
export type Params = Record<string, Param>;

const globalForDb = globalThis as unknown as { __busyPool?: Promise<sql.ConnectionPool>; __yearPools?: Map<string, Promise<sql.ConnectionPool>> };
/** Read-only pools for previous financial years' databases, opened on first use (same server and sign-in as the active one). */
const yearPools = (globalForDb.__yearPools ??= new Map());

/**
 * Connection settings come from the admin page (data/connection.json) or .env.local:
 * "windows" logs in as the Windows account running the app (native msnodesqlv8 + ODBC driver),
 * "sql" uses a SQL Server login (pure-JS tedious driver). See src/lib/connection.ts.
 */
async function openPool(s: ConnectionSettings, databaseOverride?: string): Promise<sql.ConnectionPool> {
  const { driver, config } = buildPoolConfig(s, databaseOverride);
  let pool: sql.ConnectionPool;
  if (driver === "msnodesqlv8") {
    // Loaded only when needed so SQL-login installs never touch the native module.
    const v8 = (await import("mssql/msnodesqlv8")).default as unknown as typeof sql;
    pool = await new v8.ConnectionPool(config as sql.config).connect();
  } else {
    pool = await (typeof config === "string" ? new sql.ConnectionPool(config).connect() : new sql.ConnectionPool(config).connect());
  }
  // Never leave an unhandled error event or permanently poisoned pool when SQL Server restarts.
  pool.on("error", () => {
    if (databaseOverride) yearPools.delete(databaseOverride.toLowerCase());
    else globalForDb.__busyPool = undefined;
  });
  return pool;
}

async function createPool(): Promise<sql.ConnectionPool> {
  return openPool(await getConnectionSettings());
}

export interface ProbeResult {
  ok: boolean;
  error?: string;
  hint?: string;
  serverName?: string;
  machine?: string;
  version?: string;
  versionName?: string;
  edition?: string;
  login?: string;
  databases?: { name: string; busy: boolean; online: boolean }[];
  database?: { name: string; exists: boolean; busy: boolean; vouchers: number | null; lastVoucher: string | null };
}

/**
 * Tries settings on a throw-away connection (the live pool is untouched): server version,
 * the databases this login can see (BUSY ones marked) and, if chosen, whether it holds BUSY data.
 */
export async function probeConnection(s: ConnectionSettings): Promise<ProbeResult> {
  let pool: sql.ConnectionPool | null = null;
  try {
    // Open master first so the database list works before a database is chosen.
    pool = await openPool(s, s.connectionString ? undefined : "master");
    const info = await pool.request().query(`SET NOCOUNT ON;
      SELECT @@SERVERNAME AS serverName, CAST(SERVERPROPERTY('MachineName') AS nvarchar(128)) AS machine,
             CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(50)) AS version, CAST(SERVERPROPERTY('Edition') AS nvarchar(128)) AS edition,
             SUSER_SNAME() AS login;
      SELECT name, state_desc AS state,
             CASE WHEN HAS_DBACCESS(name) = 1 AND state_desc = 'ONLINE' AND OBJECT_ID(QUOTENAME(name) + '.dbo.Tran1') IS NOT NULL
                   AND OBJECT_ID(QUOTENAME(name) + '.dbo.Master1') IS NOT NULL THEN 1 ELSE 0 END AS busy
      FROM sys.databases WHERE database_id > 4 AND name NOT LIKE '%__sync_check' ORDER BY name;`);
    const [meta, dbRows] = info.recordsets as unknown as [Record<string, string>[], { name: string; state: string; busy: number }[]];
    const databases = dbRows.map((d) => ({ name: d.name, busy: d.busy === 1, online: d.state === "ONLINE" }));
    const chosen = databases.find((d) => d.name.toLowerCase() === s.database.toLowerCase());
    let database: ProbeResult["database"] = { name: s.database, exists: Boolean(chosen), busy: Boolean(chosen?.busy), vouchers: null, lastVoucher: null };
    if (chosen?.busy) {
      const r = await pool
        .request()
        .query(`SET NOCOUNT ON; SELECT COUNT(*) AS vouchers, CONVERT(char(10), MAX(Date), 23) AS lastVoucher FROM ${"[" + chosen.name.replace(/]/g, "]]") + "]"}.dbo.Tran1 WITH (NOLOCK)`);
      database = { ...database, vouchers: Number(r.recordset[0].vouchers), lastVoucher: r.recordset[0].lastVoucher };
    }
    const m = meta[0];
    return {
      ok: true,
      serverName: m.serverName,
      machine: m.machine,
      version: m.version,
      versionName: sqlVersionName(m.version),
      edition: m.edition,
      login: m.login,
      databases,
      database,
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return { ok: false, error, hint: connectionHint(error, s) };
  } finally {
    await pool?.close().catch(() => undefined);
  }
}

/** The active year's pool, or a previous year's when `database` is given. Auto-recovers if SQL Server restarted. */
export async function getPool(database?: string | null): Promise<sql.ConnectionPool> {
  if (database) {
    const k = database.toLowerCase();
    let p = yearPools.get(k);
    if (p) {
      try {
        const existing = await p;
        if (existing.connected) return existing;
      } catch {
        // fall through to reopen
      }
      yearPools.delete(k);
    }
    p = getConnectionSettings()
      .then((s) => openPool(s, database))
      .catch((err) => {
        yearPools.delete(k);
        throw err;
      });
    yearPools.set(k, p);
    return p;
  }
  if (globalForDb.__busyPool) {
    try {
      const existing = await globalForDb.__busyPool;
      if (existing.connected) return existing;
    } catch {
      // fall through to reopen
    }
    globalForDb.__busyPool = undefined;
  }
  globalForDb.__busyPool = createPool().catch((err) => {
    globalForDb.__busyPool = undefined;
    throw err;
  });
  return globalForDb.__busyPool;
}

/** Drops pooled connections, e.g. after the database was restored (a restore disconnects them). */
export async function resetPool(): Promise<void> {
  const pools = [globalForDb.__busyPool, ...yearPools.values()];
  globalForDb.__busyPool = undefined;
  yearPools.clear();
  clearQueryCache();
  for (const current of pools) {
    if (!current) continue;
    try {
      await (await current).close();
    } catch {
      // already broken: nothing to close
    }
  }
}

function bind(request: sql.Request, params: Params) {
  for (const [name, value] of Object.entries(params)) {
    if (value === null) request.input(name, sql.NVarChar, null);
    else if (typeof value === "number")
      // Whole numbers beyond SQL Server's int (codes or page numbers typed into the address) go as bigint, so they
      // simply match nothing instead of failing with "Arithmetic overflow".
      request.input(name, !Number.isInteger(value) || !Number.isSafeInteger(value) ? sql.Float : Math.abs(value) > 2_147_483_647 ? sql.BigInt : sql.Int, value);
    else if (typeof value === "boolean") request.input(name, sql.Bit, value);
    else if (value instanceof Date) request.input(name, sql.DateTime, value);
    else request.input(name, sql.NVarChar(4000), value);
  }
}

// DATEFORMAT: the app sends days as text like "2026-12-23". A SQL login whose language is, say, British English reads
// that as year-day-month, so days 1 to 12 would quietly show another day's figures and later days would fail.
const PREFIX = "SET NOCOUNT ON; SET DATEFORMAT ymd; SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;\n";

/* Read-only guard: see sql-guard.ts. */
export { assertReadOnly, ReadOnlyViolation } from "./sql-guard";

/* ---------- query cache & performance telemetry ----------
 * BUSY data only changes when someone posts or edits a voucher (or the database is restored), so results are kept
 * and reused until the data changes. Thresholds (version check interval, SWR window, max age, LRU size, slow-query
 * threshold) are configurable live from Settings > Performance.
 */
const MAX_ROWS = 20_000;
const MAX_SLOW_LOG = 12;

export interface SlowQueryEntry {
  at: string;
  ms: number;
  engine: Engine;
  summary: string;
}

interface CacheMetrics {
  hits: number;
  misses: number;
  dbRuns: number;
  totalDbMs: number;
  lastDbMs: number;
  evictions: number;
  slowQueries: SlowQueryEntry[];
}

type Version = { v: string; at: number; pending: Promise<string> | null };
type CacheState = {
  generation: number;
  entries: Map<string, { v: string; at: number; value: unknown }>;
  inflight: Map<string, Promise<unknown>>;
  /** Data version per database ("" = the active year). */
  versions: Map<string, Version>;
  /** Named callbacks invoked when BUSY data changes or caches are explicitly cleared. */
  invalidators?: Map<string, () => void>;
  metrics?: CacheMetrics;
};
const cacheHolder = globalThis as unknown as { __mkcQueryCacheFy?: CacheState };
const cache: CacheState = (cacheHolder.__mkcQueryCacheFy ??= {
  generation: 0,
  entries: new Map(),
  inflight: new Map(),
  versions: new Map(),
  invalidators: new Map(),
});
const invalidators = (cache.invalidators ??= new Map());
const metrics = (cache.metrics ??= {
  hits: 0,
  misses: 0,
  dbRuns: 0,
  totalDbMs: 0,
  lastDbMs: 0,
  evictions: 0,
  slowQueries: [],
});

async function perfConfig(): Promise<PerformanceSettings> {
  try {
    const { performance: p } = await getSettings();
    return {
      cacheEnabled: p.cacheEnabled !== false,
      versionCheckSeconds: Math.min(300, Math.max(10, Math.round(p.versionCheckSeconds) || 20)),
      staleWhileRevalidateSeconds: Math.min(300, Math.max(0, Math.round(p.staleWhileRevalidateSeconds) || 0)),
      maxAgeMinutes: Math.min(60, Math.max(1, Math.round(p.maxAgeMinutes) || 5)),
      maxEntries: Math.min(2000, Math.max(100, Math.round(p.maxEntries) || 500)),
      slowQueryMs: Math.min(5000, Math.max(100, Math.round(p.slowQueryMs) || 800)),
    };
  } catch {
    return {
      cacheEnabled: true,
      versionCheckSeconds: 20,
      staleWhileRevalidateSeconds: 90,
      maxAgeMinutes: 5,
      maxEntries: 500,
      slowQueryMs: 800,
    };
  }
}

function summarizeSql(sqlText: string): string {
  return sqlText
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 110);
}

const notifyInvalidators = () => {
  for (const fn of invalidators.values()) {
    try {
      fn();
    } catch {
      // invalidator is best-effort
    }
  }
};

/** Register a named cache invalidator (deduped by key across HMR) to run whenever BUSY data changes. */
export function onQueryCacheChange(key: string, fn: () => void): void {
  invalidators.set(key, fn);
}
const versionOf = (db: string) => {
  let v = cache.versions.get(db);
  if (!v) cache.versions.set(db, (v = { v: "", at: 0, pending: null }));
  return v;
};

/** For Settings > Maintenance: how many results are kept and when BUSY was last checked for changes. */
export function queryCacheStats(): { entries: number; checkedAt: number | null } {
  return { entries: cache.entries.size, checkedAt: cache.versions.get("")?.at || null };
}

export interface PerformanceMetricsSnapshot {
  entries: number;
  maxEntries: number;
  inflight: number;
  hits: number;
  misses: number;
  hitRatePct: number;
  dbRuns: number;
  avgDbMs: number;
  lastDbMs: number;
  evictions: number;
  checkedAt: number | null;
  slowQueryMs: number;
  slowQueries: SlowQueryEntry[];
  engine: Engine;
  cacheEnabled: boolean;
  heapUsedMb: number;
  rssMb: number;
  uptimeSeconds: number;
}

/** Live query cache, latency, slow-query watchdog, and Node runtime snapshot for Settings > Performance. */
export async function performanceMetrics(): Promise<PerformanceMetricsSnapshot> {
  const [cfg, engine] = await Promise.all([perfConfig(), screenEngine()]);
  const totalLookups = metrics.hits + metrics.misses;
  const mem = process.memoryUsage();
  return {
    entries: cache.entries.size,
    maxEntries: cfg.maxEntries,
    inflight: cache.inflight.size,
    hits: metrics.hits,
    misses: metrics.misses,
    hitRatePct: totalLookups > 0 ? Math.round((metrics.hits / totalLookups) * 1000) / 10 : 0,
    dbRuns: metrics.dbRuns,
    avgDbMs: metrics.dbRuns > 0 ? Math.round(metrics.totalDbMs / metrics.dbRuns) : 0,
    lastDbMs: Math.round(metrics.lastDbMs),
    evictions: metrics.evictions,
    checkedAt: cache.versions.get(engine === "mysql" ? "mysql:" : "")?.at || null,
    slowQueryMs: cfg.slowQueryMs,
    slowQueries: [...metrics.slowQueries],
    engine,
    cacheEnabled: cfg.cacheEnabled,
    heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
    rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
    uptimeSeconds: Math.round(process.uptime()),
  };
}

export function resetPerformanceMetrics(): void {
  metrics.hits = 0;
  metrics.misses = 0;
  metrics.dbRuns = 0;
  metrics.totalDbMs = 0;
  metrics.lastDbMs = 0;
  metrics.evictions = 0;
  metrics.slowQueries = [];
}

export function trimQueryCache(maxEntries: number): void {
  const cap = Math.min(2000, Math.max(100, Math.round(maxEntries) || 500));
  while (cache.entries.size > cap) {
    cache.entries.delete(cache.entries.keys().next().value!);
    metrics.evictions += 1;
  }
}

export function clearQueryCache(): void {
  cache.generation += 1;
  cache.entries.clear();
  cache.inflight.clear();
  cache.versions.clear();
  notifyInvalidators();
}

/** Cache key of a database on an engine: "" = SQL Server's current year, "mysql:" = the MySQL copy. */
const dbKey = (database: string | null, engine: Engine) => (engine === "mysql" ? "mysql:" : (database ?? "").toLowerCase());

/** Starts a deduplicated version check against the database and evicts stale entries if BUSY changed. */
function refreshVersion(database: string | null, engine: Engine): Promise<string> {
  const db = dbKey(database, engine);
  const version = versionOf(db);
  if (version.pending) return version.pending;
  const gen = cache.generation;
  const prevV = version.v;
  const pending = (async () => {
    // The MySQL copy only changes when a new copy is swapped in.
    if (engine === "mysql") return mysqlCopyVersion();
    const pool = await getPool(database);
    const r = await pool.request().query(`${PREFIX}
      SELECT ISNULL(CAST(t1.c AS varchar(30)), '') + ':' +
             ISNULL(CAST(t1.m AS varchar(30)), '') + ':' +
             ISNULL(CAST(CAST(t1.s AS decimal(20, 2)) AS varchar(40)), '') + ':' +
             ISNULL(CAST(t2.c AS varchar(30)), '') + ':' +
             ISNULL(CAST(m1.c AS varchar(30)), '') + ':' +
             ISNULL(CONVERT(varchar(23), m1.m, 121), '') + ':' +
             ISNULL(CAST(CAST(f1.s AS decimal(20, 2)) AS varchar(40)), '') AS v
      FROM (SELECT COUNT_BIG(*) AS c, MAX(VchCode) AS m, SUM(VchAmtBaseCur) AS s FROM Tran1) t1
      CROSS JOIN (SELECT COUNT_BIG(*) AS c FROM Tran2) t2
      CROSS JOIN (SELECT COUNT_BIG(*) AS c, MAX(ModificationTime) AS m FROM Master1) m1
      CROSS JOIN (SELECT SUM(D1) AS s FROM Folio1) f1`);
    return String(r.recordset[0]?.v ?? "");
  })();
  version.pending = pending;
  return pending.then(
    (v) => {
      if (gen === cache.generation) {
        // That database changed: drop its results (entries are keyed "generation|database|query").
        if (prevV && v !== prevV) {
          for (const k of [...cache.entries.keys()]) {
            if (k.split("|")[1] === db) cache.entries.delete(k);
          }
          notifyInvalidators();
        }
        cache.versions.set(db, { v, at: Date.now(), pending: null });
      }
      return v;
    },
    (err) => {
      if (version.pending === pending) version.pending = null;
      throw err;
    },
  );
}

/**
 * Triggers a non-blocking version check on the active database (e.g. when Live Sales detects a new bill),
 * so the query cache drops stale totals before the user navigates.
 */
export function triggerVersionRefresh(): void {
  void screenEngine()
    .then((engine) => refreshVersion(null, engine))
    .catch(() => undefined);
}

async function dataVersion(database: string | null, engine: Engine, cfg: PerformanceSettings): Promise<string> {
  const db = dbKey(database, engine);
  const version = versionOf(db);
  const now = Date.now();
  const age = now - version.at;
  const versionEveryMs = cfg.versionCheckSeconds * 1000;
  const staleMaxMs = Math.max(versionEveryMs, cfg.staleWhileRevalidateSeconds * 1000);
  if (version.v && age < versionEveryMs) return version.v;
  // Stale-while-revalidate: serve immediately from the warm version and refresh in the background so
  // interactive clicks never stall waiting on a full-table version scan.
  if (version.v && cfg.staleWhileRevalidateSeconds > 0 && age < staleMaxMs) {
    if (!version.pending) void refreshVersion(database, engine).catch(() => undefined);
    return version.v;
  }
  return refreshVersion(database, engine);
}

async function cached<T>(database: string | null, engine: Engine, key: string, run: () => Promise<T>, rowsOf: (value: T) => number): Promise<T> {
  const cfg = await perfConfig();
  if (!cfg.cacheEnabled) {
    metrics.misses += 1;
    return run();
  }
  const v = await dataVersion(database, engine, cfg);
  const k = `${cache.generation}|${dbKey(database, engine)}|${key}`;
  const maxAgeMs = cfg.maxAgeMinutes * 60_000;
  const hit = cache.entries.get(k);
  if (hit && hit.v === v && Date.now() - hit.at < maxAgeMs) {
    metrics.hits += 1;
    cache.entries.delete(k); // keep recently used entries at the end (LRU order)
    cache.entries.set(k, hit);
    return hit.value as T;
  }
  metrics.misses += 1;
  const running = cache.inflight.get(k);
  if (running) return running as Promise<T>;
  const p = run();
  cache.inflight.set(k, p);
  try {
    const value = await p;
    if (rowsOf(value) <= MAX_ROWS) {
      cache.entries.set(k, { v, at: Date.now(), value });
      while (cache.entries.size > cfg.maxEntries) {
        cache.entries.delete(cache.entries.keys().next().value!);
        metrics.evictions += 1;
      }
    }
    return value;
  } finally {
    cache.inflight.delete(k);
  }
}

const keyOf = (text: string, params: Params) => `${text}\u0000${JSON.stringify(params)}`;

export interface QueryOptions {
  /** Skip the cache, e.g. for connection tests that must hit the server. */
  fresh?: boolean;
  /**
   * Which database: null = the active year, a name = that previous year's database. Left out, it follows the
   * year the signed-in person chose (see fy.ts), which is what every screen wants.
   */
  database?: string | null;
  /**
   * Force an engine. "mssql" for SQL Server's own catalog (sys.*, three-part names, DB_NAME()), which the MySQL
   * copy doesn't have. Left out, the screens' choice applies.
   */
  engine?: Engine;
}

/** Every SELECT's rows, in order, from whichever engine the query runs on. */
async function run(text: string, params: Params, database: string | null, engine: Engine): Promise<Record<string, unknown>[][]> {
  const own = forEngine(text, engine);
  assertReadOnly(own);
  const t0 = Date.now();
  let result: Record<string, unknown>[][];
  if (engine === "mysql") {
    result = await runMysql(own, params);
  } else {
    const pool = await getPool(database);
    const request = pool.request();
    bind(request, params);
    result = (await request.query(PREFIX + own)).recordsets as unknown as Record<string, unknown>[][];
  }
  const elapsed = Date.now() - t0;
  metrics.dbRuns += 1;
  metrics.totalDbMs += elapsed;
  metrics.lastDbMs = elapsed;
  const cfg = await perfConfig();
  if (elapsed >= cfg.slowQueryMs) {
    metrics.slowQueries.unshift({
      at: new Date().toISOString(),
      ms: elapsed,
      engine,
      summary: summarizeSql(text),
    });
    if (metrics.slowQueries.length > MAX_SLOW_LOG) metrics.slowQueries.length = MAX_SLOW_LOG;
  }
  return result;
}

const whichDatabase = async (opts: QueryOptions) => {
  const demoDb = await activeDemoDatabase();
  if (demoDb) return demoDb;
  return opts.database !== undefined ? opts.database : await currentDatabase();
};
const skipCache = (opts: QueryOptions) => Boolean(opts.fresh || scope.getStore()?.fresh);

export async function query<T = Record<string, unknown>>(text: string, params: Params = {}, opts: QueryOptions = {}): Promise<T[]> {
  const db = await whichDatabase(opts);
  const engine = await engineFor(db, opts.engine);
  const exec = async () => ((await run(text, params, db, engine))[0] ?? []) as unknown as T[];
  if (skipCache(opts)) return exec();
  return cached(db, engine, keyOf(text, params), exec, (rows) => rows.length);
}

/** Runs a batch with several SELECTs and returns every result set in order. */
export async function queryMany(text: string, params: Params = {}, opts: QueryOptions = {}): Promise<Record<string, unknown>[][]> {
  const db = await whichDatabase(opts);
  const engine = await engineFor(db, opts.engine);
  const exec = () => run(text, params, db, engine);
  if (skipCache(opts)) return exec();
  return cached(db, engine, keyOf(text, params), exec, (sets) => sets.reduce((n, s) => n + s.length, 0));
}

export async function testConnection(): Promise<{ ok: true; version: string; database: string } | { ok: false; error: string }> {
  try {
    const rows = await query<{ version: string; db: string }>("SELECT @@VERSION AS version, DB_NAME() AS db", {}, { fresh: true, database: null, engine: "mssql" });
    return { ok: true, version: rows[0].version, database: rows[0].db };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
