#!/usr/bin/env node
/**
 * Safe, self-contained Demo Database & Companion JSON Seeder for MKC Trade Center Back Office.
 *
 * SAFETY GUARANTEE:
 *  - Refuses to run unless the target SQL Server database name contains "demo" (case-insensitive)
 *    and does NOT match the live DB_NAME configured in .env.local.
 *  - NEVER connects to, reads from, or modifies the live production BUSY database.
 *
 * Usage:
 *   node scripts/seed-demo-db.mjs                     # Create/recreate & seed BusyComp_Demo_2026 only
 *   node scripts/seed-demo-db.mjs --seed-json         # Also backup data/ and write matching demo JSONs
 *   node scripts/seed-demo-db.mjs --switch            # Also switch data/connection.json to BusyComp_Demo_2026
 *   node scripts/seed-demo-db.mjs --switch --seed-json
 *     --seed-json replaces data/users.json with demo accounts (one-time random passwords, printed once); when real
 *     accounts exist it refuses unless --replace-live-users is also given.
 *   node scripts/seed-demo-db.mjs --add-live-sale     # Insert 1 fresh demo sale (triggers live sale popup!)
 *   node scripts/seed-demo-db.mjs --db BusyComp_Demo_2026
 */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const DATA_DIR = process.env.APP_DATA_DIR || path.join(ROOT, "data");

// ---------- CLI args & .env.local reader (read-only, never logs secrets) ----------

const args = process.argv.slice(2);
const hasFlag = (f) => args.includes(f);
const argVal = (f, fallback) => {
  const i = args.indexOf(f);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};

function readEnvFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  const text = fs.readFileSync(filePath, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    out[k] = v;
  }
  return out;
}

const envLocal = readEnvFile(path.join(ROOT, ".env.local"));
const envGet = (k, fallback = "") => process.env[k] ?? envLocal[k] ?? fallback;

function decryptConnPassword(stored) {
  if (!stored || typeof stored !== "string") return "";
  const [tag, iv, auth, data] = stored.split(":");
  if (tag !== "enc1") return "";
  const secret = envGet("SESSION_SECRET", "");
  if (secret.length < 32) return "";
  try {
    const derived = crypto.scryptSync(secret, "mkc-db-connection", 32);
    const d = crypto.createDecipheriv("aes-256-gcm", derived, Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(auth, "base64"));
    return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
  } catch {
    return "";
  }
}

function readSavedAppConnection() {
  const connPath = path.join(DATA_DIR, "connection.json");
  if (!fs.existsSync(connPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(connPath, "utf8"));
    return {
      ...raw,
      password: raw.password ? decryptConnPassword(raw.password) : "",
    };
  } catch {
    return null;
  }
}

const savedConn = readSavedAppConnection();

const TARGET_DB = argVal("--db", "BusyComp_Demo_2026").trim();
const LIVE_DB = (
  (savedConn?.database && !/demo/i.test(savedConn.database) ? savedConn.database : "") ||
  envGet("DB_NAME", "BusyComp0021_db12026") ||
  ""
).trim();
const DO_SWITCH = hasFlag("--switch");
const DO_JSON = hasFlag("--seed-json");
const ADD_LIVE_SALE = hasFlag("--add-live-sale");
const SANDBOX_ONLY = hasFlag("--sandbox-only");

// ---------- HARD PRODUCTION SAFETY GUARD ----------

if (!/^[A-Za-z0-9_-]{3,64}$/.test(TARGET_DB)) {
  console.error(`REFUSED: Invalid database name "${TARGET_DB}".`);
  process.exit(1);
}
if (!/demo/i.test(TARGET_DB)) {
  console.error(`REFUSED: Target database "${TARGET_DB}" must contain "demo" to protect live data.`);
  process.exit(1);
}
if (LIVE_DB && TARGET_DB.toLowerCase() === LIVE_DB.toLowerCase()) {
  console.error(`REFUSED: Target database "${TARGET_DB}" matches live DB_NAME in .env.local.`);
  process.exit(1);
}
if (TARGET_DB.toLowerCase() === "busycomp0021_db12026") {
  console.error("REFUSED: Will never write to BusyComp0021_db12026.");
  process.exit(1);
}

// ---------- LIVE ACCOUNTS GUARD ----------
// --seed-json replaces data/users.json (the accounts that sign in to this website, including on the public address)
// with two demo accounts. When real accounts are there, that needs an explicit --replace-live-users: they are backed
// up first and come back with `npm run demo:restore-live`, but until then only the demo accounts can sign in.
const REPLACE_LIVE_USERS = hasFlag("--replace-live-users");
function liveAccountCount() {
  try {
    const users = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "users.json"), "utf8"));
    return Array.isArray(users) ? users.filter((u) => u && typeof u.id === "string" && !u.id.startsWith("demo-user-")).length : 0;
  } catch {
    return 0;
  }
}
if (DO_JSON && !SANDBOX_ONLY && !ADD_LIVE_SALE && !REPLACE_LIVE_USERS) {
  const live = liveAccountCount();
  if (live > 0) {
    console.error(
      `REFUSED: data/users.json has ${live} real account${live === 1 ? "" : "s"}. --seed-json would replace them with demo accounts\n` +
        "until `npm run demo:restore-live`. To do that on purpose, add --replace-live-users\n" +
        "(e.g. node scripts/seed-demo-db.mjs --switch --seed-json --replace-live-users).\n" +
        "For Demo Mode inside the live site, use `npm run demo:sandbox` instead: it never touches live accounts.",
    );
    process.exit(1);
  }
}

/** One-time random demo passwords (never written anywhere except as bcrypt hashes; printed once at the end). */
const DEMO_PASSWORDS = {
  admin: crypto.randomBytes(12).toString("base64url"),
  staff: crypto.randomBytes(12).toString("base64url"),
};

// ---------- SQL Server connection helper ----------

function resolveConnectionParams(forceAuth) {
  const adminUser = (process.env.DEMO_ADMIN_USER || "").trim();
  const adminPass = process.env.DEMO_ADMIN_PASSWORD || "";
  const explicitAuth = (process.env.DEMO_ADMIN_AUTH || process.env.DB_AUTH || "").toLowerCase();

  const server = process.env.DB_SERVER || savedConn?.server || envGet("DB_SERVER", "localhost");
  const instance = process.env.DB_INSTANCE ?? savedConn?.instance ?? envGet("DB_INSTANCE", "");
  const rawPort = process.env.DB_PORT ?? (savedConn?.port != null ? String(savedConn.port) : envGet("DB_PORT", ""));
  const driver = process.env.DB_ODBC_DRIVER || savedConn?.odbcDriver || envGet("DB_ODBC_DRIVER", "ODBC Driver 18 for SQL Server");
  const encrypt = (process.env.DB_ENCRYPT ?? (savedConn?.encrypt != null ? String(savedConn.encrypt) : envGet("DB_ENCRYPT", "false"))) === "true";
  const trustCert = (process.env.DB_TRUST_SERVER_CERTIFICATE ?? (savedConn?.trustServerCertificate != null ? String(savedConn.trustServerCertificate) : envGet("DB_TRUST_SERVER_CERTIFICATE", "true"))) !== "false";

  let auth = forceAuth || (adminUser ? "sql" : explicitAuth || savedConn?.auth || (envGet("DB_AUTH", "windows") || "windows").toLowerCase());
  if (auth !== "sql" && auth !== "windows") auth = "windows";
  const user = adminUser || process.env.DB_USER || savedConn?.user || envGet("DB_USER", "");
  const password = adminUser ? adminPass : process.env.DB_PASSWORD || savedConn?.password || envGet("DB_PASSWORD", "");

  return { auth, server, instance, port: rawPort, driver, encrypt, trustCert, user, password };
}

function buildConnection(database, forceAuth) {
  const p = resolveConnectionParams(forceAuth);

  if (p.auth === "windows") {
    const sql = require("mssql/msnodesqlv8");
    const addr = p.instance ? `${p.server}\\${p.instance}` : p.port ? `${p.server},${p.port}` : p.server;
    const cs = `Driver={${p.driver}};Server=${addr};Database=${database};Trusted_Connection=Yes;TrustServerCertificate=${p.trustCert ? "Yes" : "No"};Encrypt=${p.encrypt ? "Yes" : "No"};`;
    return { sql, config: { connectionString: cs, requestTimeout: 120_000 }, authUsed: "windows" };
  }

  const sql = require("mssql");
  return {
    sql,
    authUsed: "sql",
    config: {
      server: p.server,
      database,
      user: p.user,
      password: p.password,
      port: !p.instance && p.port ? Number(p.port) : undefined,
      options: {
        instanceName: p.instance || undefined,
        encrypt: p.encrypt,
        trustServerCertificate: p.trustCert,
      },
      requestTimeout: 120_000,
    },
  };
}

async function openPool(database, forceAuth) {
  const { sql, config } = buildConnection(database, forceAuth);
  return new sql.ConnectionPool(config).connect();
}

/**
 * Automatically grants read-only access (`db_datareader` + explicit write DENY) on the demo database
 * to `mkc_webapp` and any configured read-only web app SQL login so `HAS_DBACCESS` and queries succeed immediately.
 */
async function grantReadOnlyWebAppAccess(demoPool, targetDb) {
  const candidates = new Set(["mkc_webapp"]);
  for (const u of [envGet("DB_USER", ""), savedConn?.user || ""]) {
    const clean = String(u || "").trim();
    if (/^[A-Za-z0-9_.-]{1,64}$/.test(clean) && clean.toLowerCase() !== "sa" && clean.toLowerCase() !== "dbo") {
      candidates.add(clean);
    }
  }

  const meRes = await demoPool.request().query("SELECT SUSER_SNAME() AS loginName;");
  const currentLogin = String(meRes.recordset?.[0]?.loginName || "").trim().toLowerCase();
  const dbEsc = targetDb.replace(/]/g, "]]");

  for (const login of candidates) {
    if (login.toLowerCase() === currentLogin) continue;
    const loginLit = login.replace(/'/g, "''");
    const loginEsc = login.replace(/]/g, "]]");
    try {
      const exists = await demoPool.request().query(
        `SELECT name FROM sys.server_principals WHERE name = N'${loginLit}' AND type IN ('S', 'U') AND is_disabled = 0;`,
      );
      if (!exists.recordset?.length) continue;

      await demoPool.request().query(`
        IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'${loginLit}')
            CREATE USER [${loginEsc}] FOR LOGIN [${loginEsc}];
        EXEC sp_addrolemember N'db_datareader', N'${loginLit}';
        DENY INSERT, UPDATE, DELETE, ALTER, EXECUTE ON DATABASE::[${dbEsc}] TO [${loginEsc}];
      `);
      console.log(`Granted read-only db_datareader access on [${targetDb}] to SQL login [${login}].`);
    } catch (err) {
      console.warn(`Note: Could not auto-grant [${login}] on [${targetDb}]: ${err.message || err}`);
    }
  }
}

// ---------- Deterministic PRNG & date/SQL helpers ----------

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(20261218);
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const randInt = (min, max) => Math.floor(rand() * (max - min + 1)) + min;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatDateIso(d) {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function formatDateTimeSql(d) {
  return `${formatDateIso(d)} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`;
}

function parseIsoUtc(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0));
}

function addDaysIso(iso, days) {
  const d = parseIsoUtc(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return formatDateIso(d);
}

function atTime(iso, hour, min, sec = 0) {
  const d = parseIsoUtc(iso);
  d.setUTCHours(hour, min, sec, 0);
  return formatDateTimeSql(d);
}

function sqlVal(v) {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "0";
  if (v instanceof Date) return `'${formatDateTimeSql(v)}'`;
  const s = String(v).replace(/'/g, "''");
  return `N'${s}'`;
}

async function batchInsert(pool, table, columns, rows, chunkSize = 120) {
  if (!rows.length) return;
  const colSql = columns.map((c) => `[${c}]`).join(", ");
  for (let i = 0; i < rows.length; i += chunkSize) {
    const slice = rows.slice(i, i + chunkSize);
    const valuesSql = slice
      .map((r) => `(${columns.map((c) => sqlVal(r[c])).join(", ")})`)
      .join(",\n");
    await pool.request().query(`INSERT INTO dbo.[${table}] (${colSql}) VALUES\n${valuesSql};`);
  }
}

// ---------- Date Span (FY 2026-27 up to Today) ----------

const TODAY_DATE = new Date();
const TODAY_ISO = `${TODAY_DATE.getFullYear()}-${pad2(TODAY_DATE.getMonth() + 1)}-${pad2(TODAY_DATE.getDate())}`;
// Financial year starts April 1 of current FY
const FY_START_YEAR = TODAY_DATE.getMonth() + 1 >= 4 ? TODAY_DATE.getFullYear() : TODAY_DATE.getFullYear() - 1;
const FY_START_ISO = `${FY_START_YEAR}-04-01`;

function listDaysBetween(startIso, endIso) {
  const days = [];
  let cur = startIso;
  while (cur <= endIso) {
    days.push(cur);
    cur = addDaysIso(cur, 1);
  }
  return days;
}

// ---------- BUSY v21 Schema DDL (All 14 tables used by the app + indexes) ----------

const SCHEMA_DDL = `
CREATE TABLE dbo.Master1 (
  Code int NOT NULL PRIMARY KEY,
  MasterType smallint NOT NULL DEFAULT (0),
  Name nvarchar(100) NOT NULL DEFAULT (''),
  Alias nvarchar(60) NOT NULL DEFAULT (''),
  PrintName nvarchar(100) NOT NULL DEFAULT (''),
  ParentGrp int NOT NULL DEFAULT (0),
  CM1 int NOT NULL DEFAULT (0),
  CM2 int NOT NULL DEFAULT (0),
  CM3 int NOT NULL DEFAULT (0),
  CM9 int NOT NULL DEFAULT (0),
  D1 float NOT NULL DEFAULT (0),
  D2 float NOT NULL DEFAULT (0),
  D3 float NOT NULL DEFAULT (0),
  D4 float NOT NULL DEFAULT (0),
  D5 float NOT NULL DEFAULT (0),
  D9 float NOT NULL DEFAULT (0),
  D10 float NOT NULL DEFAULT (0),
  D18 float NOT NULL DEFAULT (0),
  D21 float NOT NULL DEFAULT (0),
  I1 smallint NOT NULL DEFAULT (0),
  [Level] smallint NOT NULL DEFAULT (0),
  SrNo smallint NOT NULL DEFAULT (0),
  B1 bit NOT NULL DEFAULT (0),
  B2 bit NOT NULL DEFAULT (0),
  B3 bit NOT NULL DEFAULT (0),
  L1 int NOT NULL DEFAULT (0),
  L2 int NOT NULL DEFAULT (0),
  CreatedBy nvarchar(50) NOT NULL DEFAULT (''),
  CreationTime datetime NOT NULL DEFAULT ('1900-01-01'),
  ModifiedBy nvarchar(50) NOT NULL DEFAULT (''),
  ModificationTime datetime NOT NULL DEFAULT ('1900-01-01'),
  SyncStatus smallint NOT NULL DEFAULT (0),
  Source smallint NOT NULL DEFAULT (0),
  BlockedMaster bit NOT NULL DEFAULT (0),
  DeactiveMaster bit NOT NULL DEFAULT (0),
  C1 nvarchar(50) NOT NULL DEFAULT (''),
  C2 nvarchar(50) NOT NULL DEFAULT (''),
  C3 nvarchar(50) NOT NULL DEFAULT (''),
  HSNCode nvarchar(30) NOT NULL DEFAULT (''),
  M1 ntext NOT NULL DEFAULT (''),
  NameSL nvarchar(120) NOT NULL DEFAULT ('')
);
CREATE INDEX IX_Master1_Type ON dbo.Master1 (MasterType, ParentGrp, Code);
CREATE INDEX IX_Master1_Alias ON dbo.Master1 (MasterType, Alias);
CREATE INDEX IX_Master1_Supplier ON dbo.Master1 (MasterType, CM9);

CREATE TABLE dbo.MasterAddressInfo (
  MasterCode int NOT NULL PRIMARY KEY,
  Address1 nvarchar(120) NOT NULL DEFAULT (''),
  Address2 nvarchar(120) NOT NULL DEFAULT (''),
  Address3 nvarchar(120) NOT NULL DEFAULT (''),
  Address4 nvarchar(120) NOT NULL DEFAULT (''),
  TelNo nvarchar(50) NOT NULL DEFAULT (''),
  Email nvarchar(80) NOT NULL DEFAULT (''),
  Mobile nvarchar(50) NOT NULL DEFAULT (''),
  TINNo nvarchar(50) NOT NULL DEFAULT (''),
  Contact nvarchar(80) NOT NULL DEFAULT (''),
  [Range] nvarchar(50) NOT NULL DEFAULT (''),
  Transport nvarchar(80) NOT NULL DEFAULT (''),
  Station nvarchar(80) NOT NULL DEFAULT (''),
  WhatsAppNo nvarchar(50) NOT NULL DEFAULT (''),
  C1 nvarchar(50) NOT NULL DEFAULT (''),
  C2 nvarchar(50) NOT NULL DEFAULT (''),
  C3 nvarchar(50) NOT NULL DEFAULT (''),
  M1 ntext NOT NULL DEFAULT ('')
);

CREATE TABLE dbo.MasterSupport (
  MasterCode int NOT NULL DEFAULT (0),
  MasterType smallint NOT NULL DEFAULT (0),
  RecType smallint NOT NULL DEFAULT (0),
  SrNo smallint NOT NULL DEFAULT (0),
  CM1 int NOT NULL DEFAULT (0),
  CM2 int NOT NULL DEFAULT (0),
  CM3 int NOT NULL DEFAULT (0),
  D1 float NOT NULL DEFAULT (0),
  D2 float NOT NULL DEFAULT (0),
  D3 float NOT NULL DEFAULT (0),
  D4 float NOT NULL DEFAULT (0),
  D5 float NOT NULL DEFAULT (0),
  D9 float NOT NULL DEFAULT (0),
  D10 float NOT NULL DEFAULT (0),
  I1 smallint NOT NULL DEFAULT (0),
  B1 bit NOT NULL DEFAULT (0),
  B2 bit NOT NULL DEFAULT (0),
  B3 bit NOT NULL DEFAULT (0),
  C1 nvarchar(60) NOT NULL DEFAULT (''),
  C2 nvarchar(60) NOT NULL DEFAULT (''),
  C3 nvarchar(60) NOT NULL DEFAULT (''),
  [Date] datetime NOT NULL DEFAULT ('1900-01-01'),
  M1 ntext NOT NULL DEFAULT ('')
);
CREATE INDEX IX_MasterSupport_Code ON dbo.MasterSupport (MasterCode, RecType);

CREATE TABLE dbo.Folio1 (
  MasterCode int NOT NULL PRIMARY KEY,
  MasterType smallint NOT NULL DEFAULT (0),
  D1 float NOT NULL DEFAULT (0),
  D2 float NOT NULL DEFAULT (0),
  D3 float NOT NULL DEFAULT (0),
  D4 float NOT NULL DEFAULT (0),
  D5 float NOT NULL DEFAULT (0),
  D9 float NOT NULL DEFAULT (0),
  D10 float NOT NULL DEFAULT (0),
  D18 float NOT NULL DEFAULT (0),
  D21 float NOT NULL DEFAULT (0),
  B1 bit NOT NULL DEFAULT (0),
  B2 bit NOT NULL DEFAULT (0),
  B3 bit NOT NULL DEFAULT (0)
);

CREATE TABLE dbo.Tran1 (
  VchCode int NOT NULL PRIMARY KEY,
  VchType smallint NOT NULL DEFAULT (0),
  [Date] datetime NOT NULL DEFAULT ('1900-01-01'),
  Status smallint NOT NULL DEFAULT (0),
  VchNo nvarchar(40) NOT NULL DEFAULT (''),
  VchSeriesCode int NOT NULL DEFAULT (0),
  MasterCode1 int NOT NULL DEFAULT (0),
  MasterCode2 int NOT NULL DEFAULT (0),
  CM1 int NOT NULL DEFAULT (0),
  CM2 int NOT NULL DEFAULT (0),
  CM3 int NOT NULL DEFAULT (0),
  VchAmtBaseCur float NOT NULL DEFAULT (0),
  OrgVchAmtBaseCur float NOT NULL DEFAULT (0),
  CreatedBy nvarchar(50) NOT NULL DEFAULT (''),
  CreationTime datetime NOT NULL DEFAULT ('1900-01-01'),
  ModifiedBy nvarchar(50) NOT NULL DEFAULT (''),
  ModificationTime datetime NOT NULL DEFAULT ('1900-01-01'),
  Cancelled bit NOT NULL DEFAULT (0),
  D1 float NOT NULL DEFAULT (0),
  SyncStatus smallint NOT NULL DEFAULT (0),
  Source smallint NOT NULL DEFAULT (0),
  I1 smallint NOT NULL DEFAULT (0),
  B1 bit NOT NULL DEFAULT (0),
  L1 int NOT NULL DEFAULT (0)
);
CREATE INDEX IX_Tran1_TypeDate ON dbo.Tran1 (VchType, [Date], VchCode);
CREATE INDEX IX_Tran1_Master1 ON dbo.Tran1 (MasterCode1, VchType, [Date]);
CREATE INDEX IX_Tran1_Series ON dbo.Tran1 (VchSeriesCode, [Date]);

CREATE TABLE dbo.Tran2 (
  RecType smallint NOT NULL DEFAULT (0),
  VchCode int NOT NULL DEFAULT (0),
  MasterCode1 int NOT NULL DEFAULT (0),
  MasterCode2 int NOT NULL DEFAULT (0),
  SrNo smallint NOT NULL DEFAULT (0),
  VchType smallint NOT NULL DEFAULT (0),
  [Date] datetime NOT NULL DEFAULT ('1900-01-01'),
  VchNo nvarchar(40) NOT NULL DEFAULT (''),
  VchSeriesCode int NOT NULL DEFAULT (0),
  Value1 float NOT NULL DEFAULT (0),
  Value2 float NOT NULL DEFAULT (0),
  Value3 float NOT NULL DEFAULT (0),
  ShortNar nvarchar(160) NOT NULL DEFAULT (''),
  D1 float NOT NULL DEFAULT (0),
  D2 float NOT NULL DEFAULT (0),
  D3 float NOT NULL DEFAULT (0),
  D4 float NOT NULL DEFAULT (0),
  D5 float NOT NULL DEFAULT (0),
  D9 float NOT NULL DEFAULT (0),
  D10 float NOT NULL DEFAULT (0),
  D18 float NOT NULL DEFAULT (0),
  D21 float NOT NULL DEFAULT (0),
  I1 smallint NOT NULL DEFAULT (0),
  CM1 int NOT NULL DEFAULT (0),
  CM2 int NOT NULL DEFAULT (0),
  CM3 int NOT NULL DEFAULT (0),
  CM9 int NOT NULL DEFAULT (0),
  B1 bit NOT NULL DEFAULT (0),
  B2 bit NOT NULL DEFAULT (0),
  B3 bit NOT NULL DEFAULT (0),
  C1 nvarchar(50) NOT NULL DEFAULT (''),
  C2 nvarchar(50) NOT NULL DEFAULT (''),
  C3 nvarchar(50) NOT NULL DEFAULT ('')
);
CREATE INDEX IX_Tran2_VchRec ON dbo.Tran2 (VchCode, RecType, SrNo);
CREATE INDEX IX_Tran2_RecMasterDate ON dbo.Tran2 (RecType, MasterCode1, [Date]);
CREATE INDEX IX_Tran2_RecTypeDate ON dbo.Tran2 (RecType, VchType, [Date]);
CREATE INDEX IX_Tran2_PartyItem ON dbo.Tran2 (RecType, VchType, CM1, MasterCode1, [Date]);

CREATE TABLE dbo.Tran3 (
  RefCode int NOT NULL DEFAULT (0),
  RecType smallint NOT NULL DEFAULT (0),
  Method smallint NOT NULL DEFAULT (0),
  VchCode int NOT NULL DEFAULT (0),
  VchType smallint NOT NULL DEFAULT (0),
  MasterCode1 int NOT NULL DEFAULT (0),
  MasterCode2 int NOT NULL DEFAULT (0),
  SrNo smallint NOT NULL DEFAULT (0),
  [Date] datetime NOT NULL DEFAULT ('1900-01-01'),
  DueDate datetime NOT NULL DEFAULT ('1900-01-01'),
  [No] nvarchar(40) NOT NULL DEFAULT (''),
  Status smallint NOT NULL DEFAULT (0),
  [Type] smallint NOT NULL DEFAULT (0),
  Value1 float NOT NULL DEFAULT (0),
  Value2 float NOT NULL DEFAULT (0),
  Value3 float NOT NULL DEFAULT (0),
  CM1 int NOT NULL DEFAULT (0),
  CM2 int NOT NULL DEFAULT (0),
  CM3 int NOT NULL DEFAULT (0),
  Narration nvarchar(160) NOT NULL DEFAULT ('')
);
CREATE INDEX IX_Tran3_PartyRef ON dbo.Tran3 (MasterCode1, RefCode);
CREATE INDEX IX_Tran3_Vch ON dbo.Tran3 (VchCode, SrNo);

CREATE TABLE dbo.Tran4 (
  SrNo int NOT NULL DEFAULT (0),
  MasterCode1 int NOT NULL DEFAULT (0),
  MasterCode2 int NOT NULL DEFAULT (0),
  D1 float NOT NULL DEFAULT (0),
  D2 float NOT NULL DEFAULT (0),
  D3 float NOT NULL DEFAULT (0),
  BranchCode int NOT NULL DEFAULT (0),
  RecType smallint NOT NULL DEFAULT (0)
);
CREATE INDEX IX_Tran4_Item ON dbo.Tran4 (MasterCode1);

CREATE TABLE dbo.POSDet (
  VchCode int NOT NULL PRIMARY KEY,
  CashAmt float NOT NULL DEFAULT (0),
  ChequeAmt float NOT NULL DEFAULT (0),
  CCAmt1 float NOT NULL DEFAULT (0),
  CCAmt2 float NOT NULL DEFAULT (0),
  CCAmt3 float NOT NULL DEFAULT (0),
  CashNarr nvarchar(100) NOT NULL DEFAULT (''),
  ChequeNarr nvarchar(100) NOT NULL DEFAULT (''),
  CCNarr1 nvarchar(100) NOT NULL DEFAULT (''),
  CCNarr2 nvarchar(100) NOT NULL DEFAULT (''),
  CCNarr3 nvarchar(100) NOT NULL DEFAULT (''),
  CashRecdAmt float NOT NULL DEFAULT (0),
  CashAccCode int NOT NULL DEFAULT (0),
  CCAccCode1 int NOT NULL DEFAULT (0),
  CCAccCode2 int NOT NULL DEFAULT (0),
  CCAccCode3 int NOT NULL DEFAULT (0),
  ChequeAccCode int NOT NULL DEFAULT (0)
);

CREATE TABLE dbo.VchOtherInfo (
  VchCode int NOT NULL PRIMARY KEY,
  Transport nvarchar(80) NOT NULL DEFAULT (''),
  VehicleNo nvarchar(40) NOT NULL DEFAULT (''),
  TotalQty nvarchar(40) NOT NULL DEFAULT (''),
  Narration1 nvarchar(160) NOT NULL DEFAULT (''),
  Narration2 nvarchar(160) NOT NULL DEFAULT (''),
  VchNotes ntext NOT NULL DEFAULT (''),
  I1 smallint NOT NULL DEFAULT (0)
);

CREATE TABLE dbo.CheckList (
  [Type] smallint NOT NULL DEFAULT (0),
  Code int NOT NULL DEFAULT (0),
  [Action] smallint NOT NULL DEFAULT (0),
  ActionTime datetime NOT NULL DEFAULT ('1900-01-01'),
  UserName nvarchar(50) NOT NULL DEFAULT (''),
  D1 float NOT NULL DEFAULT (0),
  D2 float NOT NULL DEFAULT (0),
  D3 float NOT NULL DEFAULT (0),
  D4 float NOT NULL DEFAULT (0),
  D5 float NOT NULL DEFAULT (0),
  Notes ntext NOT NULL DEFAULT (''),
  ComputerName nvarchar(60) NOT NULL DEFAULT ('')
);
CREATE INDEX IX_CheckList_TypeCode ON dbo.CheckList ([Type], Code, [Action], ActionTime);

CREATE TABLE dbo.DeletedInfo (
  [Type] smallint NOT NULL DEFAULT (0),
  VchMastType smallint NOT NULL DEFAULT (0),
  [Identity] nvarchar(200) NOT NULL DEFAULT (''),
  DeletedBy nvarchar(50) NOT NULL DEFAULT (''),
  DeletionTime datetime NOT NULL DEFAULT ('1900-01-01'),
  OrgVchAmtBaseCur float NOT NULL DEFAULT (0),
  ModVchAmtBaseCur float NOT NULL DEFAULT (0),
  ComputerName nvarchar(60) NOT NULL DEFAULT ('')
);

CREATE TABLE dbo.DeletedMasters (
  MasterType smallint NOT NULL DEFAULT (0),
  Name nvarchar(120) NOT NULL DEFAULT ('')
);

CREATE TABLE dbo.EventLog (
  UID int NOT NULL PRIMARY KEY,
  UserName nvarchar(50) NOT NULL DEFAULT (''),
  [Date] datetime NOT NULL DEFAULT ('1900-01-01'),
  WorkedOn smallint NOT NULL DEFAULT (0),
  Description ntext NOT NULL DEFAULT (''),
  ComputerName nvarchar(60) NOT NULL DEFAULT (''),
  VersionNo nvarchar(30) NOT NULL DEFAULT (''),
  S1 nvarchar(80) NOT NULL DEFAULT (''),
  SessionId int NOT NULL DEFAULT (0)
);
CREATE INDEX IX_EventLog_Date ON dbo.EventLog ([Date] DESC, UID DESC);
`;

// ---------- Fictional Sri Lankan Agro & Hardware Demo Catalog ----------

const UNIT = {
  PCS: 1318,
  KG: 1091,
  GM: 1092,
  METRE: 1093,
  DOZEN: 1094,
  BAG: 1139,
  ML: 1293,
  L: 1297,
  PKT: 1551,
  NOS: 1933,
};

const SERIES = {
  PURCHASE: 251,
  SALES_RETURN: 252,
  STOCK_JRN: 257,
  RETAIL_1: 258,
  RETAIL_2: 4261,
  RETAIL_3: 4262,
  WHOLESALE: 4263,
  VAN: 4276,
  PURCHASE_RETURN: 259,
  RECEIPT: 263,
  CONTRA: 264,
  PAYMENT: 268,
};

const ACC = {
  CASH_1: 1001,
  CASH_2: 1002,
  BANK_COM: 1003,
  BANK_BOC: 1004,
  CARD: 1005,
  CHQ_HAND: 4264,
  SALES: 1010,
  PURCHASE: 1011,
  EXP_UTIL: 1012,
  EXP_FUEL: 1013,
  EXP_STAFF: 1014,
  CAPITAL: 1015,
};

const SUPPLIERS = [
  { code: 2101, name: "Ceylon Fertilizer Imports (Pvt) Ltd", town: "Kelaniya", addr: "No. 42, Biyagama Road, Kelaniya", phone: "0110002101", rep: "Nalin Jayawardena", repPhone: "0770002101", email: "sales@ceylonfert-demo.lk", lead: 4, terms: "30 days credit" },
  { code: 2102, name: "Lanka Crop Protection Ltd", town: "Colombo 10", addr: "No. 118, Deans Road, Colombo 10", phone: "0110002102", rep: "Chaminda Perera", repPhone: "0770002102", email: "orders@lankacrop-demo.lk", lead: 3, terms: "45 days credit" },
  { code: 2103, name: "Ruhunu Hybrid Seeds (Pvt) Ltd", town: "Dambulla", addr: "No. 15, Kandy Road, Dambulla", phone: "0660002103", rep: "Prasanna Bandara", repPhone: "0770002103", email: "seeds@ruhunuseeds-demo.lk", lead: 2, terms: "30 days credit" },
  { code: 2104, name: "Wayamba Irrigation & Pipes", town: "Kurunegala", addr: "No. 204, Colombo Road, Kurunegala", phone: "0370002104", rep: "Roshan Senanayake", repPhone: "0770002104", email: "dispatch@wayambapipes-demo.lk", lead: 2, terms: "30 days credit" },
  { code: 2105, name: "Serendib Farm Machinery Ltd", town: "Pannala", addr: "Industrial Zone, Makandura, Pannala", phone: "0370002105", rep: "Sujith Wijesinghe", repPhone: "0770002105", email: "dealer@serendibmach-demo.lk", lead: 5, terms: "30 days credit" },
  { code: 2106, name: "North Western Feeds (Pvt) Ltd", town: "Kuliyapitiya", addr: "No. 88, Madampe Road, Kuliyapitiya", phone: "0370002106", rep: "Dinesh Ratnayake", repPhone: "0770002106", email: "feed@nwfeeds-demo.lk", lead: 2, terms: "21 days credit" },
  { code: 2107, name: "Kandyan Agro Nutrition Ltd", town: "Peradeniya", addr: "No. 64, Gampola Road, Peradeniya", phone: "0810002107", rep: "Malith Dissanayake", repPhone: "0770002107", email: "orders@kandyanagro-demo.lk", lead: 4, terms: "30 days credit" },
  { code: 2108, name: "Island Hardware Distributors", town: "Kadawatha", addr: "No. 310, Kandy Road, Kadawatha", phone: "0110002108", rep: "Anura Fernando", repPhone: "0770002108", email: "wholesale@islandhw-demo.lk", lead: 3, terms: "30 days credit" },
];

// 30 Fictional Sri Lankan customers around Galgamuwa / Kurunegala / Anuradhapura / Dambulla
// Safe fictional phone numbers (0770001001..0770001030) + real Sri Lankan town GPS coordinates for Routes!
const CUSTOMERS = [
  { code: 2201, name: "Rajarata Agro Center", wholesale: true, town: "Tambuttegama", addr: "Main Street, Tambuttegama", phone: "0770001001", lat: 8.1518, lng: 80.2994, seasonDrop: false },
  { code: 2202, name: "Maho Valley Farm Supply", wholesale: true, town: "Maho", addr: "Station Road, Maho", phone: "0770001002", lat: 7.8235, lng: 80.2782, seasonDrop: false },
  { code: 2203, name: "Wayamba Crop Care Dealers", wholesale: true, town: "Nikaweratiya", addr: "Puttalam Road, Nikaweratiya", phone: "0770001003", lat: 7.7469, lng: 80.1144, seasonDrop: true },
  { code: 2204, name: "Kalawewa Agro Stores", wholesale: true, town: "Eppawala", addr: "Talawa Road, Eppawala", phone: "0770001004", lat: 8.1449, lng: 80.4055, seasonDrop: false },
  { code: 2205, name: "Sath Korale Fertilizers", wholesale: true, town: "Kurunegala", addr: "Dambulla Road, Kurunegala", phone: "0770001005", lat: 7.4863, lng: 80.3623, seasonDrop: false },
  { code: 2206, name: "Wanni Growers Co-operative", wholesale: true, town: "Anuradhapura", addr: "New Town Bazaar, Anuradhapura", phone: "0770001006", lat: 8.3114, lng: 80.4037, seasonDrop: true },
  { code: 2207, name: "Yapahuwa Krushi Traders", wholesale: true, town: "Yapahuwa", addr: "Maho-Galgamuwa Rd, Yapahuwa", phone: "0770001007", lat: 7.8321, lng: 80.3125, seasonDrop: false },
  { code: 2208, name: "Dambulla Green Harvest", wholesale: true, town: "Dambulla", addr: "Economic Centre Road, Dambulla", phone: "0770001008", lat: 7.8742, lng: 80.6511, seasonDrop: true },
  { code: 2209, name: "Kekirawa Seed & Agro Mart", wholesale: true, town: "Kekirawa", addr: "Anuradhapura Rd, Kekirawa", phone: "0770001009", lat: 8.0402, lng: 80.5947, seasonDrop: false },
  { code: 2210, name: "Wariyapola Agro House", wholesale: true, town: "Wariyapola", addr: "Chilaw Road, Wariyapola", phone: "0770001010", lat: 7.6267, lng: 80.2454, seasonDrop: true },
  { code: 2211, name: "Giribawa Paddy Estates", wholesale: true, town: "Giribawa", addr: "Solepura Junction, Giribawa", phone: "0770001011", lat: 8.0596, lng: 80.1932, seasonDrop: false },
  { code: 2212, name: "Ambanpola Farm Hub", wholesale: true, town: "Ambanpola", addr: "Kurunegala Rd, Ambanpola", phone: "0770001012", lat: 7.9168, lng: 80.2584, seasonDrop: false },
  { code: 2213, name: "Bandara Agro Traders", wholesale: false, town: "Galgamuwa", addr: "Anuradhapura Rd, Galgamuwa", phone: "0770001013", lat: 7.9975, lng: 80.2741, seasonDrop: false },
  { code: 2214, name: "Meegalewa Krushi Center", wholesale: false, town: "Meegalewa", addr: "Town Center, Meegalewa", phone: "0770001014", lat: 8.0411, lng: 80.3372, seasonDrop: false },
  { code: 2215, name: "H.M. Ratnayake Farm", wholesale: false, town: "Galgamuwa", addr: "Usgala Siyambalangamuwa", phone: "0770001015", lat: 8.0195, lng: 80.2288, seasonDrop: false },
  { code: 2216, name: "Senavirathna Poultry Farm", wholesale: false, town: "Ambanpola", addr: "Kumbukwewa Rd, Ambanpola", phone: "0770001016", lat: 7.9022, lng: 80.2412, seasonDrop: false },
  { code: 2217, name: "Rajanganaya Vegetable Growers", wholesale: false, town: "Rajanganaya", addr: "Track 05, Rajanganaya", phone: "0770001017", lat: 8.1489, lng: 80.2238, seasonDrop: false },
  { code: 2218, name: "Ehetuwewa Agro Supply", wholesale: false, town: "Ehetuwewa", addr: "Main Bazaar, Ehetuwewa", phone: "0770001018", lat: 7.9212, lng: 80.3249, seasonDrop: false },
  { code: 2219, name: "W.M. Herath & Sons", wholesale: false, town: "Galgamuwa", addr: "Kallanchiya Rd, Galgamuwa", phone: "0770001019", lat: null, lng: null, seasonDrop: false },
  { code: 2220, name: "N.G. Karunaratne Estates", wholesale: false, town: "Maho", addr: "Polpitigama Rd, Maho", phone: "0770001020", lat: null, lng: null, seasonDrop: false },
  { code: 2221, name: "Lanka Coconut & Spice Farm", wholesale: false, town: "Nikaweratiya", addr: "Kobeigane Rd, Nikaweratiya", phone: "0770001021", lat: null, lng: null, seasonDrop: false },
  { code: 2222, name: "K.B. Wijekoon Paddy Mill", wholesale: false, town: "Tambuttegama", addr: "Track 02, Tambuttegama", phone: "0770001022", lat: null, lng: null, seasonDrop: false },
  { code: 2223, name: "Samanala Livestock Farm", wholesale: false, town: "Wariyapola", addr: "Padeniya Junction", phone: "0770001023", lat: null, lng: null, seasonDrop: false },
  { code: 2224, name: "P.M. Jayasinghe Agro", wholesale: false, town: "Galgamuwa", addr: "Palukadawala, Galgamuwa", phone: "0770001024", lat: null, lng: null, seasonDrop: false },
  { code: 2225, name: "R.M. Gunasekara Growers", wholesale: false, town: "Giribawa", addr: "Thambutta, Giribawa", phone: "0770001025", lat: null, lng: null, seasonDrop: false },
  { code: 2226, name: "D.M. Samarasinghe Hardware", wholesale: false, town: "Eppawala", addr: "Main Road, Eppawala", phone: "0770001026", lat: null, lng: null, seasonDrop: false },
  { code: 2227, name: "U.G. Premaratne Farms", wholesale: false, town: "Ambanpola", addr: "Wadugama, Ambanpola", phone: "0770001027", lat: null, lng: null, seasonDrop: false },
  // 3 New customers (only bought in the last 18 days — lights up Dashboard "New customers"!)
  { code: 2228, name: "Nawa Rajarata Agro Mart", wholesale: false, town: "Tambuttegama", addr: "New Market, Tambuttegama", phone: "0770001028", lat: null, lng: null, isNew: true },
  { code: 2229, name: "Hiru Organic Farms", wholesale: false, town: "Galgamuwa", addr: "Nanneriya, Galgamuwa", phone: "0770001029", lat: null, lng: null, isNew: true },
  { code: 2230, name: "Greenfield Chilli Growers", wholesale: false, town: "Ehetuwewa", addr: "Thimbiriyawa, Ehetuwewa", phone: "0770001030", lat: null, lng: null, isNew: true },
];

// 48 Fictional Agro-Inputs & Hardware Items
// D2 = salePrice (List/MRP), D3 = wholesalePrice (Counter), D4 = purchasePrice (Cost), D21 = loosePrice (per alt unit)
const ITEMS = [
  // --- Fertilizers (3001 - 3010) ---
  { code: 3001, alias: "AG01", name: "UREA GRANULAR FERTILIZER - 50KG", sl: "යූරියා කැට පොහොර 50KG", u: UNIT.BAG, au: UNIT.KG, conv: 50, list: 9400, ctr: 9100, cost: 8150, loose: 195, sup: 2101, open: 140, grnDrift: 1.09, cat: "fert" },
  { code: 3002, alias: "AG02", name: "TSP TRIPLE SUPER PHOSPHATE - 50KG", sl: "මඩ පොහොර (TSP) 50KG", u: UNIT.BAG, au: UNIT.KG, conv: 50, list: 11200, ctr: 10850, cost: 9700, loose: 230, sup: 2101, open: 95, grnDrift: 1.11, cat: "fert" },
  { code: 3003, alias: "AG03", name: "MOP MURIATE OF POTASH - 50KG", sl: "බණ්ඩි පොහොර (MOP) 50KG", u: UNIT.BAG, au: UNIT.KG, conv: 50, list: 10600, ctr: 10200, cost: 9100, loose: 218, sup: 2101, open: 85, grnDrift: 1.06, cat: "fert" },
  { code: 3004, alias: "AG04", name: "NPK 15-15-15 BLUE COMPLEX - 25KG", sl: "නිල් කැට පොහොර 25KG", u: UNIT.BAG, au: UNIT.KG, conv: 25, list: 8900, ctr: 8500, cost: 7400, loose: 360, sup: 2107, open: 70, grnDrift: 1.14, cat: "fert" },
  { code: 3005, alias: "AG05", name: "DOLOMITE SOIL CONDITIONER - 50KG", sl: "ඩොලමයිට් 50KG", u: UNIT.BAG, au: UNIT.KG, conv: 50, list: 1450, ctr: 1350, cost: 1020, loose: 32, sup: 2101, open: 160, grnDrift: 1.00, cat: "fert" },
  { code: 3006, alias: "AG06", name: "KIESERITE MAGNESIUM FERTILIZER - 25KG", sl: "මැග්නීසියම් පොහොර 25KG", u: UNIT.BAG, au: UNIT.KG, conv: 25, list: 4600, ctr: 4350, cost: 3650, loose: 190, sup: 2107, open: 42, grnDrift: 0.91, cat: "fert" },
  { code: 3007, alias: "AG07", name: "CALCIUM NITRATE WATER SOLUBLE - 25KG", sl: "කැල්සියම් නයිට්‍රේට් 25KG", u: UNIT.BAG, au: UNIT.KG, conv: 25, list: 7800, ctr: 7450, cost: 6400, loose: 320, sup: 2107, open: 35, grnDrift: 1.08, cat: "fert" },
  { code: 3008, alias: "AG08", name: "ORGANIC PELLET COMPOST - 25KG", sl: "කාබනික කැට කොම්පෝස්ට් 25KG", u: UNIT.BAG, au: UNIT.KG, conv: 25, list: 1850, ctr: 1700, cost: 1300, loose: 78, sup: 2101, open: 110, grnDrift: 1.00, cat: "fert" },
  { code: 3009, alias: "AG09", name: "FOLIAR MICRONUTRIENT LIQUID - 1L", sl: "පත්‍ර පෝෂක දියර 1L", u: UNIT.L, au: UNIT.ML, conv: 1000, list: 2650, ctr: 2480, cost: 1950, loose: 0, sup: 2107, open: 65, grnDrift: 1.05, cat: "fert" },
  { code: 3010, alias: "AG10", name: "ZINC SULPHATE PADDY BOOSTER - 1KG", sl: "සින්ක් සල්ෆේට් 1KG", u: UNIT.KG, au: UNIT.KG, conv: 1, list: 1150, ctr: 1080, cost: 820, loose: 0, sup: 2107, open: 90, grnDrift: 1.00, cat: "fert" },

  // --- Crop Protection / Agrochemicals (3011 - 3022) ---
  { code: 3011, alias: "AG11", name: "GLYPHOSATE 360 WEEDICIDE - 4L", sl: "ග්ලයිෆොසේට් වල්නාශක 4L", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 9800, ctr: 9350, cost: 8100, loose: 0, sup: 2102, open: 55, grnDrift: 1.16, cat: "chem" }, // Cost spike + thin margin!
  { code: 3012, alias: "AG12", name: "MCPA 600 HERBICIDE - 1L", sl: "MCPA වල්නාශක 1L", u: UNIT.L, au: UNIT.L, conv: 1, list: 2950, ctr: 2780, cost: 2250, loose: 0, sup: 2102, open: 75, grnDrift: 1.04, cat: "chem" },
  { code: 3013, alias: "AG13", name: "BISPYRIBAC SODIUM PADDY HERB - 100ML", sl: "බිස්පයිරිබැක් වල්නාශක 100ML", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 2450, ctr: 2300, cost: 1850, loose: 0, sup: 2102, open: 120, grnDrift: 1.03, cat: "chem" },
  { code: 3014, alias: "AG14", name: "CHLORANTRANILIPROLE INSECTICIDE - 100ML", sl: "කෘමිනාශක 100ML", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 3650, ctr: 3450, cost: 2800, loose: 0, sup: 2102, open: 80, grnDrift: 1.19, cat: "chem" }, // Cost spike!
  { code: 3015, alias: "AG15", name: "MANCOZEB 80% WP FUNGICIDE - 1KG", sl: "මැන්කොසෙබ් දිලීරනාශක 1KG", u: UNIT.KG, au: UNIT.KG, conv: 1, list: 2850, ctr: 2680, cost: 2150, loose: 0, sup: 2102, open: 85, grnDrift: 1.05, cat: "chem" },
  { code: 3016, alias: "AG16", name: "ABAMECTIN MITE CONTROL - 250ML", sl: "ඇබමෙක්ටින් 250ML", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 2250, ctr: 2120, cost: 1680, loose: 0, sup: 2102, open: 60, grnDrift: 1.00, cat: "chem" },
  { code: 3017, alias: "AG17", name: "SURFACTANT SPREADER STICKER - 500ML", sl: "සර්ෆැක්ටන්ට් ස්ටිකර් 500ML", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 980, ctr: 920, cost: 680, loose: 0, sup: 2102, open: 110, grnDrift: 0.89, cat: "chem" }, // Cost down!
  { code: 3018, alias: "AG18", name: "CARBOSULFAN GRANULES - 5KG", sl: "කාබොසල්ෆාන් කැට 5KG", u: UNIT.PKT, au: UNIT.PKT, conv: 1, list: 4200, ctr: 3980, cost: 3350, loose: 0, sup: 2102, open: 45, grnDrift: 1.02, cat: "chem" },
  { code: 3019, alias: "AG19", name: "COPPER OXYCHLORIDE FUNGICIDE - 500G", sl: "කොපර් දිලීරනාශක 500G", u: UNIT.PKT, au: UNIT.PKT, conv: 1, list: 1650, ctr: 1550, cost: 1220, loose: 0, sup: 2102, open: 55, grnDrift: 1.00, cat: "chem" },
  { code: 3020, alias: "AG20", name: "IMIDACLOPRID SYSTEMIC - 250ML", sl: "ඉමිඩැක්ලොප්‍රිඩ් 250ML", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 2750, ctr: 2580, cost: 2100, loose: 0, sup: 2102, open: 5, grnDrift: 1.04, negStock: true, cat: "chem" }, // Deliberate negative stock!
  { code: 3021, alias: "AG21", name: "TEBUCONAZOLE RICE BLAST - 250ML", sl: "කොළ පාළු දිලීරනාශක 250ML", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 3100, ctr: 2920, cost: 2400, loose: 0, sup: 2102, open: 40, grnDrift: 1.24, cat: "chem" }, // Below cost after GRN spike!
  { code: 3022, alias: "AG22", name: "NEEM OIL BOTANICAL SPRAY - 1L", sl: "කොහොඹ තෙල් කෘමිනාශක 1L", u: UNIT.L, au: UNIT.L, conv: 1, list: 1950, ctr: 1820, cost: 1380, loose: 0, sup: 2107, open: 38, grnDrift: 1.00, cat: "chem" },

  // --- Seeds (3023 - 3030) ---
  { code: 3023, alias: "AG23", name: "CERTIFIED PADDY SEED BG-352 - 20KG", sl: "බිත්තර වී BG-352 20KG", u: UNIT.BAG, au: UNIT.BAG, conv: 1, list: 4600, ctr: 4400, cost: 3750, loose: 0, sup: 2103, open: 75, grnDrift: 1.04, cat: "seed" },
  { code: 3024, alias: "AG24", name: "HYBRID CHILLI SEEDS MICH-1 - 50G", sl: "දෙමුහුන් මිරිස් බීජ 50G", u: UNIT.PKT, au: UNIT.PKT, conv: 1, list: 3400, ctr: 3250, cost: 2650, loose: 0, sup: 2103, open: 90, grnDrift: 1.07, cat: "seed" },
  { code: 3025, alias: "AG25", name: "HYBRID MAIZE PACIFIC SEEDS - 5KG", sl: "බඩඉරිඟු බීජ 5KG", u: UNIT.PKT, au: UNIT.PKT, conv: 1, list: 6800, ctr: 6500, cost: 5500, loose: 0, sup: 2103, open: 50, grnDrift: 1.05, cat: "seed" },
  { code: 3026, alias: "AG26", name: "BIG ONION D-90 SEEDS - 100G", sl: "ලොකු ළූණු බීජ 100G", u: UNIT.PKT, au: UNIT.PKT, conv: 1, list: 4900, ctr: 4650, cost: 3900, loose: 0, sup: 2103, open: 45, grnDrift: 1.00, cat: "seed" },
  { code: 3027, alias: "AG27", name: "HYBRID TOMATO T-245 SEEDS - 10G", sl: "තක්කාලි බීජ 10G", u: UNIT.PKT, au: UNIT.PKT, conv: 1, list: 1650, ctr: 1550, cost: 1180, loose: 0, sup: 2103, open: 60, grnDrift: 1.00, cat: "seed" },
  { code: 3028, alias: "AG28", name: "GREEN GRAM MI-6 SEEDS - 2KG", sl: "මුං ඇට බීජ 2KG", u: UNIT.PKT, au: UNIT.PKT, conv: 1, list: 2150, ctr: 2050, cost: 1680, loose: 0, sup: 2103, open: 40, grnDrift: 1.00, cat: "seed" },
  { code: 3029, alias: "AG29", name: "BLACK GRAM SEEDS - 2KG", sl: "උඳු බීජ 2KG", u: UNIT.PKT, au: UNIT.PKT, conv: 1, list: 2350, ctr: 2220, cost: 1800, loose: 0, sup: 2103, open: 35, grnDrift: 1.00, cat: "seed" },
  { code: 3030, alias: "AG30", name: "PUMPKIN ANJANA HYBRID SEEDS - 50G", sl: "වට්ටක්කා බීජ 50G", u: UNIT.PKT, au: UNIT.PKT, conv: 1, list: 1950, ctr: 1850, cost: 1450, loose: 0, sup: 2103, open: 28, grnDrift: 1.00, cat: "seed" },

  // --- Sprayers, Irrigation & Equipment (3031 - 3038) ---
  { code: 3031, alias: "AG31", name: "BATTERY KNAPSACK SPRAYER - 16L", sl: "බැටරි ඉසින යන්ත්‍රය 16L", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 14500, ctr: 13800, cost: 11200, loose: 0, sup: 2105, open: 26, grnDrift: 1.06, cat: "equip" },
  { code: 3032, alias: "AG32", name: "MANUAL KNAPSACK SPRAYER - 16L", sl: "අතින් ක්‍රියාකරන ඉසින යන්ත්‍රය 16L", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 8900, ctr: 8400, cost: 6850, loose: 0, sup: 2105, open: 22, grnDrift: 1.00, cat: "equip" },
  { code: 3033, alias: "AG33", name: "BRASS SPRAY NOZZLE SET (HEAVY)", sl: "පිත්තල ඉසින නොසල් කට්ටලය", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 750, ctr: 680, cost: 450, loose: 0, sup: 2105, open: 85, grnDrift: 1.00, cat: "equip" },
  { code: 3034, alias: "AG34", name: "DRIP IRRIGATION TAPE ROLL - 500M", sl: "බිංදු ජල සම්පාදන බට රෝල 500M", u: UNIT.NOS, au: UNIT.NOS, conv: 1, list: 7600, ctr: 7200, cost: 5900, loose: 0, sup: 2104, open: 4, grnDrift: 1.05, negStock: true, cat: "equip" }, // Deliberate negative stock!
  { code: 3035, alias: "AG35", name: "PVC PRESSURE PIPE 2 INCH (4M)", sl: "PVC පීඩන බට අඟල් 2", u: UNIT.NOS, au: UNIT.NOS, conv: 1, list: 2450, ctr: 2320, cost: 1880, loose: 0, sup: 2104, open: 90, grnDrift: 1.00, cat: "equip" },
  { code: 3036, alias: "AG36", name: "WATER PUMP DELIVERY HOSE 2\" - 50M", sl: "වතුර පොම්ප හෝස් 50M", u: UNIT.NOS, au: UNIT.NOS, conv: 1, list: 11800, ctr: 11200, cost: 9100, loose: 0, sup: 2104, open: 18, grnDrift: 1.03, cat: "equip" },
  { code: 3037, alias: "AG37", name: "AGRO SHADE NET 70% GREEN - 50M", sl: "කෘෂි දැල් 70% කොළ 50M", u: UNIT.NOS, au: UNIT.METRE, conv: 50, list: 18500, ctr: 17500, cost: 14200, loose: 380, sup: 2108, open: 14, grnDrift: 1.00, cat: "equip" },
  { code: 3038, alias: "AG38", name: "GALVANIZED BARBED WIRE ROLL - 25KG", sl: "කටු කම්බි රෝල 25KG", u: UNIT.NOS, au: UNIT.NOS, conv: 1, list: 12400, ctr: 11800, cost: 9900, loose: 0, sup: 2108, open: 20, grnDrift: 1.08, cat: "equip" },

  // --- Livestock Feed & General Hardware (3039 - 3042) ---
  { code: 3039, alias: "AG39", name: "POULTRY LAYER MASH FEED - 50KG", sl: "කුකුළු ආහාර ලේයර් 50KG", u: UNIT.BAG, au: UNIT.KG, conv: 50, list: 11400, ctr: 11050, cost: 9950, loose: 235, sup: 2106, open: 6, grnDrift: 1.04, negStock: true, cat: "feed" }, // Deliberate negative stock!
  { code: 3040, alias: "AG40", name: "POULTRY VITAMIN PREMIX - 1KG", sl: "කුකුළු විටමින් 1KG", u: UNIT.KG, au: UNIT.KG, conv: 1, list: 1950, ctr: 1820, cost: 1420, loose: 0, sup: 2106, open: 65, grnDrift: 1.00, cat: "feed" },
  { code: 3041, alias: "AG41", name: "SHELL CALCIUM GRIT - 25KG", sl: "කැල්සියම් කැබලි 25KG", u: UNIT.BAG, au: UNIT.KG, conv: 25, list: 2250, ctr: 2100, cost: 1620, loose: 95, sup: 2106, open: 55, grnDrift: 1.00, cat: "feed" },
  { code: 3042, alias: "AG42", name: "HEAVY DUTY MAMMOTY BLADE (CH)", sl: "උදළු තලය", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 3450, ctr: 3250, cost: 2620, loose: 0, sup: 2108, open: 48, grnDrift: 1.00, cat: "equip" },

  // --- Deliberate Data Health Edge-Case Items (3043 - 3048) ---
  { code: 3043, alias: "AG43", name: "BORON SOIL BOOSTER - 5KG (PROMO)", sl: "බෝරෝන් 5KG", u: UNIT.PKT, au: UNIT.PKT, conv: 1, list: 2950, ctr: 2700, cost: 2880, loose: 0, sup: 2107, open: 30, grnDrift: 1.00, cat: "fert" }, // Below-cost counter price!
  { code: 3044, alias: "AG44", name: "GARDEN PRUNING SHEARS 8 INCH", sl: "අතු කපන කතුර", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 1850, ctr: 1700, cost: 0, loose: 0, sup: 2108, open: 22, grnDrift: 1.00, cat: "equip" }, // Missing purchase cost!
  { code: 3045, alias: "AG45", name: "SILICON OIL SPREADER - 100ML", sl: "සිලිකන් ස්ප්‍රෙඩර් 100ML", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 1250, ctr: 1150, cost: 850, loose: 0, sup: 0, open: 25, grnDrift: 1.00, cat: "chem" }, // Missing supplier!
  { code: 3046, alias: "AG46", name: "SULPHUR POWDER AGRICULTURAL - 25KG", sl: "ගෙන්දගම් කුඩු 25KG", u: UNIT.BAG, au: UNIT.KG, conv: 0.04, list: 5200, ctr: 4950, cost: 4100, loose: 215, sup: 2101, open: 18, grnDrift: 1.00, cat: "fert" }, // Inverted unit conversion (< 1)!
  { code: 3047, alias: "AG47", name: "OLD FORMULA CARBOFURAN - 1KG (DISC)", sl: "පැරණි කාබොෆියුරාන් 1KG", u: UNIT.KG, au: UNIT.KG, conv: 1, list: 1650, ctr: 1550, cost: 1250, loose: 0, sup: 2102, open: 0, deactivated: true, cat: "chem" }, // Deactivated!
  { code: 3048, alias: "AG48", name: "LEGACY WEED MASTER 1L (BLOCKED)", sl: "වීඩ් මාස්ටර් 1L", u: UNIT.L, au: UNIT.L, conv: 1, list: 2400, ctr: 2250, cost: 1800, loose: 0, sup: 2102, open: 0, blocked: true, cat: "chem" }, // Blocked!
  { code: 3049, alias: "AG49", name: "NEW SEEDLING TRAY 104-CELL", sl: "පැළ තවාන් තැටිය", u: UNIT.PCS, au: UNIT.PCS, conv: 1, list: 0, ctr: 0, cost: 240, loose: 0, sup: 2108, open: 45, grnDrift: 1.00, cat: "equip" }, // Zero-price active!
  { code: 3050, alias: "AG50", name: "POLYTHENE MULCH FILM 4FT (DISC)", sl: "මල්චින් පොලිතින්", u: UNIT.NOS, au: UNIT.NOS, conv: 1, list: 9200, ctr: 8800, cost: 7400, loose: 0, sup: 2108, open: 0, deactivated: true, cat: "equip" }, // Deactivated!
];

const ITEM_BY_CODE = new Map(ITEMS.map((i) => [i.code, i]));
const ACTIVE_ITEMS = ITEMS.filter((i) => !i.deactivated && !i.blocked && i.list > 0);

// Co-occurring Sri Lankan farming baskets (produces crisp Apriori Market Basket Lift & Confidence rules!)
const BASKETS = [
  { weight: 22, items: [3001, 3002, 3003] }, // Paddy Base Fertilizer Trio (Urea + TSP + MOP)
  { weight: 16, items: [3001, 3003, 3010] }, // Top-Dressing Paddy Pack (Urea + MOP + Zinc)
  { weight: 15, items: [3011, 3017, 3033] }, // Land Prep Weed Kit (Glyphosate + Sticker + Brass Nozzle)
  { weight: 14, items: [3013, 3014, 3009] }, // Paddy Pest & Foliar Bundle
  { weight: 12, items: [3024, 3004, 3015] }, // Chilli Farmer Bundle (Chilli Seed + NPK Blue + Mancozeb)
  { weight: 10, items: [3024, 3004, 3034, 3007] }, // Commercial Chilli Drip Kit
  { weight: 11, items: [3039, 3040, 3041] }, // Poultry Layer Bundle (Feed + Vitamin + Calcium)
  { weight: 9, items: [3023, 3002, 3012] }, // Paddy Sowing Pack (BG-352 + TSP + MCPA)
  { weight: 8, items: [3031, 3011, 3017] }, // New Sprayer + Weedicide Combo
  { weight: 7, items: [3025, 3001, 3018] }, // Maize Season Pack (Maize Seed + Urea + Carbosulfan)
  { weight: 6, items: [3026, 3004, 3015, 3016] }, // Big Onion Care Pack
  { weight: 6, items: [3035, 3036, 3034] }, // Irrigation Pipe & Hose Pack
  { weight: 5, items: [3021, 3014, 3009] }, // Blast & Pest Protection Pack
  { weight: 5, items: [3020, 3016, 3017] }, // Sucking Pest Control Pack
];

function pickBasket() {
  const total = BASKETS.reduce((s, b) => s + b.weight, 0);
  let r = rand() * total;
  for (const b of BASKETS) {
    r -= b.weight;
    if (r <= 0) return b.items;
  }
  return BASKETS[0].items;
}

const CASHIERS = [
  { user: "KASUN", pc: "COUNTER-PC1" },
  { user: "NIMESHA", pc: "COUNTER-PC2" },
  { user: "THARAKA", pc: "COUNTER-PC1" },
  { user: "ADMIN", pc: "OFFICE-ADMIN" },
];

// ---------- Build full deterministic dataset in memory ----------

function buildDemoDataset() {
  const master1 = [];
  const addressInfo = [];
  const folio1 = [];
  const tran1 = [];
  const tran2 = [];
  const tran3 = [];
  const tran4 = [];
  const posDet = [];
  const vchOtherInfo = [];
  const checkList = [];
  const deletedInfo = [];
  const deletedMasters = [];
  const eventLog = [];

  // 1. Account Groups (MasterType = 1)
  const accountGroups = [
    [101, 0, "Capital Account"],
    [102, 0, "Current Assets"],
    [103, 0, "Current Liabilities"],
    [104, 0, "Fixed Assets"],
    [105, 0, "Investments"],
    [106, 0, "Loans (Liability)"],
    [107, 0, "Pre-Operative Expenses"],
    [108, 0, "Profit & Loss"],
    [109, 0, "Revenue Accounts"],
    [110, 0, "Suspense Account"],
    [111, 102, "Cash-in-hand"],
    [112, 102, "Bank Accounts"],
    [113, 102, "Securities & Deposits (Asset)"],
    [114, 102, "Loans & Advances (Asset)"],
    [115, 102, "Stock-in-hand"],
    [116, 102, "1.CUSTOMERS"],
    [117, 103, "2.SUPPLIERS"],
    [118, 103, "Duties & Taxes"],
    [119, 103, "Provisions/Expenses Payable"],
    [120, 106, "Secured Loans"],
    [121, 106, "Unsecured Loans"],
    [122, 109, "Purchase"],
    [123, 109, "Sale"],
    [124, 109, "Expenses (Direct/Mfg.)"],
    [125, 109, "Expenses (Indirect/Admn.)"],
    [126, 109, "Income (Direct/Opr.)"],
    [127, 109, "Income (Indirect)"],
    [128, 106, "Bank O/D Account"],
    [129, 101, "Reserves & Surplus"],
    [4272, 116, "WHOLESALE CUSTOMER"],
  ];
  for (const [Code, ParentGrp, Name] of accountGroups) {
    master1.push({ Code, MasterType: 1, Name, PrintName: Name, ParentGrp });
  }

  // Item Group (MasterType = 5), Material Centre (11), Units (8), Bill Sundries (9), Voucher Series (21)
  master1.push({ Code: 301, MasterType: 5, Name: "General", PrintName: "General", ParentGrp: 0 });
  master1.push({ Code: 201, MasterType: 11, Name: "Main Store", PrintName: "Main Store", ParentGrp: 0 });

  const units = [
    [451, "Units"], [455, "N.A."], [1090, "Pcs."], [1091, "Kgs."], [1092, "Gms."],
    [1093, "Metre"], [1094, "Dozen"], [1095, "Tonne"], [1139, "BAG"],
    [1293, "ML"], [1297, "L"], [1318, "PCS"], [1551, "PKT"], [1933, "NOS"],
  ];
  for (const [Code, Name] of units) {
    master1.push({ Code, MasterType: 8, Name, PrintName: Name });
  }

  const sundries = [
    [1099, "Rounded Off (+)"],
    [1100, "Rounded Off (-)"],
    [1101, "Freight & Forwarding Charges"],
    [1102, "Discount"],
  ];
  for (const [Code, Name] of sundries) {
    master1.push({ Code, MasterType: 9, Name, PrintName: Name });
  }

  const series = [
    [SERIES.PURCHASE, "02Main"],
    [SERIES.SALES_RETURN, "03Main"],
    [SERIES.STOCK_JRN, "08Main"],
    [SERIES.RETAIL_1, "09RETAIL 1"],
    [SERIES.RETAIL_2, "09RETAIL 2"],
    [SERIES.RETAIL_3, "09RETAIL 3"],
    [SERIES.WHOLESALE, "09WHOLE SALE"],
    [SERIES.VAN, "09VAN"],
    [SERIES.PURCHASE_RETURN, "10Main"],
    [SERIES.RECEIPT, "14Main"],
    [SERIES.CONTRA, "15Main"],
    [SERIES.PAYMENT, "19Main"],
  ];
  for (const [Code, Name] of series) {
    master1.push({ Code, MasterType: 21, Name, PrintName: Name });
  }

  // System Accounts (MasterType = 2)
  const sysAccounts = [
    [ACC.CASH_1, 111, "Cash", -245000],
    [ACC.CASH_2, 111, "CASH-2", -85000],
    [ACC.BANK_COM, 112, "Commercial Bank - Galgamuwa", -1420000],
    [ACC.BANK_BOC, 112, "BOC - Kurunegala", -780000],
    [ACC.CARD, 112, "CARD", 0],
    [ACC.CHQ_HAND, 112, "CHQ IN HAND", 0],
    [ACC.SALES, 123, "Sales A/C", 0],
    [ACC.PURCHASE, 122, "Purchase A/C", 0],
    [ACC.EXP_UTIL, 125, "Electricity & Water", 0],
    [ACC.EXP_FUEL, 124, "Fuel & Delivery Van", 0],
    [ACC.EXP_STAFF, 125, "Staff Salaries & Welfare", 0],
    [ACC.CAPITAL, 101, "Capital Account", 2530000],
  ];
  for (const [Code, ParentGrp, Name, opening] of sysAccounts) {
    master1.push({ Code, MasterType: 2, Name, PrintName: Name, ParentGrp, CreatedBy: "ADMIN", CreationTime: atTime(FY_START_ISO, 8, 0) });
    if (opening !== 0) folio1.push({ MasterCode: Code, MasterType: 2, D1: opening });
  }

  // Suppliers (MasterType = 2, ParentGrp = 117)
  for (const s of SUPPLIERS) {
    master1.push({
      Code: s.code,
      MasterType: 2,
      Name: s.name,
      PrintName: s.name,
      ParentGrp: 117,
      CreatedBy: "ADMIN",
      CreationTime: atTime(FY_START_ISO, 8, 15),
    });
    addressInfo.push({
      MasterCode: s.code,
      Address1: s.town,
      Address2: s.addr,
      Mobile: s.repPhone,
      TelNo: s.phone,
      Email: s.email,
      Contact: s.rep,
    });
  }

  // Customers (MasterType = 2, ParentGrp = 116 or 4272)
  for (const c of CUSTOMERS) {
    master1.push({
      Code: c.code,
      MasterType: 2,
      Name: c.name,
      PrintName: c.name,
      ParentGrp: c.wholesale ? 4272 : 116,
      CreatedBy: "ADMIN",
      CreationTime: atTime(FY_START_ISO, 8, 30),
    });
    addressInfo.push({
      MasterCode: c.code,
      Address1: c.town,
      Address2: c.addr,
      Mobile: c.phone,
      TelNo: c.phone,
      WhatsAppNo: c.phone,
    });
  }

  // Items (MasterType = 6) + Opening Stock (Tran4)
  let t4Sr = 1;
  for (const it of ITEMS) {
    const modDay = addDaysIso(TODAY_ISO, -randInt(2, 40));
    master1.push({
      Code: it.code,
      MasterType: 6,
      Name: it.name,
      NameSL: it.sl,
      Alias: it.alias,
      PrintName: it.name,
      ParentGrp: 301,
      CM1: it.u,
      CM2: it.au,
      CM9: it.sup,
      D1: it.conv,
      D2: it.list,
      D3: it.ctr,
      D4: it.cost,
      D21: it.loose,
      DeactiveMaster: Boolean(it.deactivated),
      BlockedMaster: Boolean(it.blocked),
      CreatedBy: "ADMIN",
      CreationTime: atTime(FY_START_ISO, 9, 0),
      ModifiedBy: pick(["ADMIN", "KASUN"]),
      ModificationTime: atTime(modDay, randInt(9, 17), randInt(0, 59)),
    });
    if (it.open > 0) {
      tran4.push({
        SrNo: t4Sr++,
        MasterCode1: it.code,
        MasterCode2: 201,
        D1: it.open,
        D2: it.cost,
        D3: round2(it.open * it.cost),
        RecType: 1,
      });
    }
  }

  // Track running stock in memory so normal items stay positive while the 3 deliberate negStock items go negative!
  const stockMap = new Map(ITEMS.map((i) => [i.code, i.open]));

  let nextVch = 10001;
  let nextRef = 50001;
  const openCustomerRefs = []; // { refCode, partyCode, vchCode, vchNo, dateIso, dueDateIso, pending }
  const openSupplierRefs = []; // { refCode, supCode, vchCode, vchNo, dateIso, dueDateIso, pending }
  const salesVouchers = []; // keep list for returns & audit edits

  // Opening Stock voucher header (VchType = 61)
  tran1.push({
    VchCode: nextVch++,
    VchType: 61,
    Date: atTime(FY_START_ISO, 0, 0),
    VchNo: "OP-001",
    VchSeriesCode: SERIES.STOCK_JRN,
    MasterCode1: 0,
    MasterCode2: 201,
    VchAmtBaseCur: 0,
    CreatedBy: "ADMIN",
    CreationTime: atTime(FY_START_ISO, 8, 0),
  });

  // Helper to post a Purchase GRN (VchType = 2)
  let grnSeq = 1;
  function postPurchase(dateIso, sup, lineSpecs, isLatePhase) {
    const vchCode = nextVch++;
    const vchNo = `GRN-${String(grnSeq++).padStart(4, "0")}`;
    const createdAt = atTime(dateIso, randInt(9, 16), randInt(0, 59));
    let total = 0;
    let sr = 1;
    for (const sp of lineSpecs) {
      const it = ITEM_BY_CODE.get(sp.code);
      const baseCost = it.cost > 0 ? it.cost : 1200;
      const driftFactor = isLatePhase && it.grnDrift ? it.grnDrift : 1.0 + (rand() * 0.03 - 0.015);
      const unitCost = round2(baseCost * driftFactor);
      const amt = round2(unitCost * sp.qty);
      total = round2(total + amt);
      stockMap.set(it.code, round2((stockMap.get(it.code) || 0) + sp.qty));
      tran2.push({
        RecType: 2,
        VchCode: vchCode,
        MasterCode1: it.code,
        MasterCode2: 201,
        SrNo: sr++,
        VchType: 2,
        Date: atTime(dateIso, 0, 0),
        VchNo: vchNo,
        VchSeriesCode: SERIES.PURCHASE,
        Value1: sp.qty,
        Value3: amt,
        D1: sp.qty,
        D2: unitCost,
        D4: unitCost,
        D5: amt,
        D18: it.list,
        CM1: sup.code,
        CM2: it.u,
        CM3: it.u,
      });
    }
    tran1.push({
      VchCode: vchCode,
      VchType: 2,
      Date: atTime(dateIso, 0, 0),
      VchNo: vchNo,
      VchSeriesCode: SERIES.PURCHASE,
      MasterCode1: sup.code,
      MasterCode2: 201,
      VchAmtBaseCur: total,
      OrgVchAmtBaseCur: total,
      CreatedBy: "ADMIN",
      CreationTime: createdAt,
    });
    // Double-entry: Purchase Dr (-total), Supplier Cr (+total)
    tran2.push(
      { RecType: 1, VchCode: vchCode, MasterCode1: ACC.PURCHASE, SrNo: 1, VchType: 2, Date: atTime(dateIso, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.PURCHASE, Value1: -total },
      { RecType: 1, VchCode: vchCode, MasterCode1: sup.code, SrNo: 2, VchType: 2, Date: atTime(dateIso, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.PURCHASE, Value1: total },
    );
    const refCode = nextRef++;
    const dueDateIso = addDaysIso(dateIso, 30);
    tran3.push({
      RefCode: refCode,
      RecType: 1,
      Method: 1,
      VchCode: vchCode,
      VchType: 2,
      MasterCode1: sup.code,
      SrNo: 1,
      Date: atTime(dateIso, 0, 0),
      DueDate: atTime(dueDateIso, 0, 0),
      No: vchNo,
      Value1: total, // Cr positive = payable owed to supplier
    });
    openSupplierRefs.push({ refCode, supCode: sup.code, vchCode, vchNo, dateIso, dueDateIso, pending: total });
  }

  // Helper to post a Sales Invoice (VchType = 9)
  const seriesCounters = {
    [SERIES.RETAIL_1]: 1,
    [SERIES.RETAIL_2]: 1,
    [SERIES.RETAIL_3]: 1,
    [SERIES.WHOLESALE]: 1,
    [SERIES.VAN]: 1,
  };
  const seriesPrefix = {
    [SERIES.RETAIL_1]: "R1-",
    [SERIES.RETAIL_2]: "R2-",
    [SERIES.RETAIL_3]: "R3-",
    [SERIES.WHOLESALE]: "W-",
    [SERIES.VAN]: "V-",
  };

  function postSale(dateIso, opts = {}) {
    const isWholesale = opts.isWholesale ?? rand() < 0.22;
    const isVan = !isWholesale && (opts.isVan ?? rand() < 0.08);
    const seriesCode = isWholesale
      ? SERIES.WHOLESALE
      : isVan
        ? SERIES.VAN
        : pick([SERIES.RETAIL_1, SERIES.RETAIL_1, SERIES.RETAIL_2, SERIES.RETAIL_2, SERIES.RETAIL_3]);

    // Pick customer or walk-in cash/card
    const dayOffsetFromToday = Math.round((parseIsoUtc(TODAY_ISO) - parseIsoUtc(dateIso)) / 86_400_000);
    const month = Number(dateIso.slice(5, 7));
    const isMaha = month >= 10 || month <= 2;

    let partyCode;
    let isWalkIn = false;
    let customerObj = null;

    if (opts.customer) {
      customerObj = opts.customer;
      partyCode = customerObj.code;
    } else if (isWholesale) {
      const wsPool = CUSTOMERS.filter((c) => c.wholesale && !(c.seasonDrop && isMaha && rand() < 0.85));
      customerObj = pick(wsPool.length ? wsPool : CUSTOMERS.filter((c) => c.wholesale));
      partyCode = customerObj.code;
    } else if (rand() < 0.52) {
      isWalkIn = true;
      partyCode = rand() < 0.85 ? (seriesCode === SERIES.RETAIL_2 ? ACC.CASH_2 : ACC.CASH_1) : ACC.CARD;
    } else {
      const retailPool = CUSTOMERS.filter((c) => !c.wholesale && (!c.isNew || dayOffsetFromToday <= 20));
      customerObj = pick(retailPool);
      partyCode = customerObj.code;
    }

    // Choose items (using Apriori basket templates ~68% of the time so association rules are super rich!)
    let chosenCodes = opts.itemCodes ? [...opts.itemCodes] : [];
    if (!chosenCodes.length) {
      if (rand() < 0.68) {
        const tmpl = pickBasket();
        chosenCodes = [...tmpl];
        if (rand() < 0.30) {
          const extra = pick(ACTIVE_ITEMS).code;
          if (!chosenCodes.includes(extra)) chosenCodes.push(extra);
        }
      } else {
        const count = rand() < 0.55 ? 1 : randInt(2, 4);
        while (chosenCodes.length < count) {
          const c = pick(ACTIVE_ITEMS).code;
          if (!chosenCodes.includes(c)) chosenCodes.push(c);
        }
      }
    }

    const vchCode = nextVch++;
    const vchNo = `${seriesPrefix[seriesCode]}${String(seriesCounters[seriesCode]++).padStart(4, "0")}`;
    const hr = opts.hour ?? randInt(8, 18);
    const mn = opts.min ?? randInt(0, 59);
    const createdAt = atTime(dateIso, hr, mn, randInt(0, 59));
    const op = pick(CASHIERS);

    let billTotal = 0;
    let sr = 1;
    const itemLines = [];

    for (const code of chosenCodes) {
      const it = ITEM_BY_CODE.get(code);
      if (!it || it.list <= 0) continue;

      // Decide loose vs whole unit (only for counter sales on items with alt unit & loose price > 0)
      const canLoose = !isWholesale && it.au !== it.u && it.conv > 1 && it.loose > 0 && rand() < 0.25;
      let enteredQty;
      let mainQty;
      let unitCode;
      let listRate;
      let discPct;

      if (canLoose) {
        enteredQty = pick([2, 5, 10, 15]);
        mainQty = round2(enteredQty / it.conv);
        unitCode = it.au;
        listRate = it.loose;
        discPct = rand() < 0.25 ? pick([2, 3, 5]) : 0;
      } else {
        enteredQty = isWholesale ? randInt(2, 12) : randInt(1, 3);
        mainQty = enteredQty;
        unitCode = it.u;
        listRate = it.list;
        // Dealer gets 6-16% discount off list; Counter pays around counter price (3-8% off list)
        if (isWholesale) {
          discPct = pick([6, 8, 10, 12, 15]);
        } else {
          const baseDisc = it.list > 0 ? round2(((it.list - it.ctr) / it.list) * 100) : 0;
          discPct = Math.max(0, round2(baseDisc + (rand() < 0.35 ? pick([0, 2, 4, 6]) : 0)));
        }
      }

  // Guard stock for normal items (don't let non-negStock items accidentally go negative,
      // and keep the 3 deliberate negStock items gently negative around -3 to -18 units!)
      const curStock = stockMap.get(it.code) || 0;
      const minFloor = it.negStock ? (dayOffsetFromToday <= 10 ? -15 : 2) : 2;
      if (curStock - mainQty < minFloor) {
        if (dateIso > addDaysIso(FY_START_ISO, 3) && it.sup > 0) {
          const supObj = SUPPLIERS.find((s) => s.code === it.sup) || SUPPLIERS[0];
          const restockQty = it.negStock ? Math.max(8, Math.ceil(mainQty * 2)) : Math.max(25, Math.ceil(mainQty * 4));
          postPurchase(addDaysIso(dateIso, -2), supObj, [{ code: it.code, qty: restockQty }], dayOffsetFromToday <= 65);
        }
      }

      const discPerUnit = round2((listRate * discPct) / 100);
      const netRate = round2(listRate - discPerUnit);
      const lineAmt = round2(netRate * enteredQty);
      billTotal = round2(billTotal + lineAmt);
      stockMap.set(it.code, round2((stockMap.get(it.code) || 0) - mainQty));

      itemLines.push({
        RecType: 2,
        VchCode: vchCode,
        MasterCode1: it.code,
        MasterCode2: 201,
        SrNo: sr++,
        VchType: 9,
        Date: atTime(dateIso, 0, 0),
        VchNo: vchNo,
        VchSeriesCode: seriesCode,
        Value1: -mainQty,
        Value3: -lineAmt,
        D1: -enteredQty,
        D2: netRate,
        D4: listRate,
        D5: lineAmt,
        D9: discPct,
        D10: discPerUnit,
        D18: it.list,
        CM1: partyCode,
        CM2: it.u,
        CM3: unitCode,
      });
    }

    if (billTotal <= 0 || !itemLines.length) return null;
    tran2.push(...itemLines);

    tran1.push({
      VchCode: vchCode,
      VchType: 9,
      Date: atTime(dateIso, 0, 0),
      VchNo: vchNo,
      VchSeriesCode: seriesCode,
      MasterCode1: partyCode,
      MasterCode2: 201,
      VchAmtBaseCur: billTotal,
      OrgVchAmtBaseCur: billTotal,
      CreatedBy: op.user,
      CreationTime: createdAt,
    });

    // Payment mode & POSDet + Double-Entry Tran2 RecType=1
    let cashAmt = 0;
    let cashRecd = 0;
    let cardAmt = 0;
    let chqAmt = 0;
    let creditAmt = 0;
    let mode = opts.payMode;

    if (!mode) {
      if (isWalkIn) {
        mode = partyCode === ACC.CARD ? "card" : rand() < 0.82 ? "cash" : "split";
      } else if (isWholesale) {
        mode = rand() < 0.62 ? "credit" : rand() < 0.5 ? "partial" : "cash";
      } else {
        const r = rand();
        mode = r < 0.45 ? "cash" : r < 0.62 ? "card" : r < 0.85 ? "credit" : "partial";
      }
    }

    if (mode === "cash") {
      cashAmt = billTotal;
      const step = billTotal >= 5000 ? 1000 : 500;
      cashRecd = Math.ceil(billTotal / step) * step;
      if (cashRecd === billTotal && rand() < 0.4) cashRecd += step;
    } else if (mode === "card") {
      cardAmt = billTotal;
    } else if (mode === "split") {
      cashAmt = round2(Math.floor(billTotal * 0.4 / 100) * 100);
      cashRecd = cashAmt;
      cardAmt = round2(billTotal - cashAmt);
    } else if (mode === "partial" && !isWalkIn) {
      cashAmt = round2(Math.floor(billTotal * 0.45 / 100) * 100);
      cashRecd = cashAmt;
      creditAmt = round2(billTotal - cashAmt);
    } else if (mode === "cheque" && !isWalkIn) {
      chqAmt = billTotal;
    } else {
      creditAmt = billTotal;
    }

    const cashAcc = seriesCode === SERIES.RETAIL_2 ? ACC.CASH_2 : ACC.CASH_1;
    let accSr = 1;
    // Double-entry lines sum to 0:
    // Credits = Sales A/C (+billTotal)
    // Debits = Cash (-cashAmt), Card (-cardAmt), Cheque (-chqAmt), Customer (-creditAmt)
    if (cashAmt > 0) {
      tran2.push({ RecType: 1, VchCode: vchCode, MasterCode1: cashAcc, SrNo: accSr++, VchType: 9, Date: atTime(dateIso, 0, 0), VchNo: vchNo, VchSeriesCode: seriesCode, Value1: -cashAmt });
    }
    if (cardAmt > 0) {
      tran2.push({ RecType: 1, VchCode: vchCode, MasterCode1: ACC.CARD, SrNo: accSr++, VchType: 9, Date: atTime(dateIso, 0, 0), VchNo: vchNo, VchSeriesCode: seriesCode, Value1: -cardAmt });
    }
    if (chqAmt > 0) {
      tran2.push({ RecType: 1, VchCode: vchCode, MasterCode1: ACC.CHQ_HAND, SrNo: accSr++, VchType: 9, Date: atTime(dateIso, 0, 0), VchNo: vchNo, VchSeriesCode: seriesCode, Value1: -chqAmt, ShortNar: `COM-${randInt(410000, 499999)}-${addDaysIso(dateIso, 14).split("-").reverse().join("")}` });
    }
    if (creditAmt > 0) {
      tran2.push({ RecType: 1, VchCode: vchCode, MasterCode1: partyCode, SrNo: accSr++, VchType: 9, Date: atTime(dateIso, 0, 0), VchNo: vchNo, VchSeriesCode: seriesCode, Value1: -creditAmt });
      const refCode = nextRef++;
      const dueDateIso = addDaysIso(dateIso, isWholesale ? 30 : 21);
      tran3.push({
        RefCode: refCode,
        RecType: 1,
        Method: 1,
        VchCode: vchCode,
        VchType: 9,
        MasterCode1: partyCode,
        SrNo: 1,
        Date: atTime(dateIso, 0, 0),
        DueDate: atTime(dueDateIso, 0, 0),
        No: vchNo,
        Value1: -creditAmt, // Dr negative = customer owes us
      });
      openCustomerRefs.push({ refCode, partyCode, vchCode, vchNo, dateIso, dueDateIso, pending: creditAmt });
    }
    tran2.push({ RecType: 1, VchCode: vchCode, MasterCode1: ACC.SALES, SrNo: accSr++, VchType: 9, Date: atTime(dateIso, 0, 0), VchNo: vchNo, VchSeriesCode: seriesCode, Value1: billTotal });

    if (cashAmt > 0 || cardAmt > 0 || chqAmt > 0) {
      posDet.push({
        VchCode: vchCode,
        CashAmt: cashAmt,
        CashRecdAmt: cashRecd,
        CCAmt1: cardAmt,
        ChequeAmt: chqAmt,
        CashNarr: cashAmt > 0 ? "Counter cash" : "",
        CCNarr1: cardAmt > 0 ? "POS Visa/Master" : "",
        ChequeNarr: chqAmt > 0 ? "Counter cheque" : "",
        CashAccCode: cashAmt > 0 ? cashAcc : 0,
        CCAccCode1: cardAmt > 0 ? ACC.CARD : 0,
        ChequeAccCode: chqAmt > 0 ? ACC.CHQ_HAND : 0,
      });
    }

    // Record CheckList creation for recent vouchers (last 60 days)
    if (dayOffsetFromToday <= 60) {
      checkList.push({
        Type: 2,
        Code: vchCode,
        Action: 1,
        ActionTime: createdAt,
        UserName: op.user,
        ComputerName: op.pc,
      });
    }

    const rec = { vchCode, vchNo, seriesCode, dateIso, partyCode, billTotal, isWholesale, createdAt, op, itemLines };
    salesVouchers.push(rec);
    return rec;
  }

  // ---------- Phase 1: Baseline GRNs in April & Late-Phase GRNs (creates Cost Drift alerts!) ----------
  const allDays = listDaysBetween(FY_START_ISO, TODAY_ISO);

  // Initial supplier GRNs across April-May
  for (const sup of SUPPLIERS) {
    const supItems = ACTIVE_ITEMS.filter((i) => i.sup === sup.code && !i.negStock);
    if (!supItems.length) continue;
    postPurchase(addDaysIso(FY_START_ISO, randInt(2, 12)), sup, supItems.map((i) => ({ code: i.code, qty: randInt(25, 65) })), false);
  }

  // ---------- Phase 2: Daily Sales, Periodic Purchases, Receipts & Payments across FY ----------
  let rcptSeq = 1;
  let paySeq = 1;
  let srRetSeq = 1;

  for (const dayIso of allDays) {
    if (dayIso === FY_START_ISO) continue;
    const dObj = parseIsoUtc(dayIso);
    const dow = dObj.getUTCDay(); // 0=Sun
    const month = dObj.getUTCMonth() + 1;
    const daysAgo = Math.round((parseIsoUtc(TODAY_ISO) - dObj) / 86_400_000);

    // Closed every other Sunday
    if (dow === 0 && dObj.getUTCDate() % 2 === 0 && dayIso !== TODAY_ISO) continue;

    // Seasonal volume multiplier (Yala Apr-Aug strong, Sep inter-season quieter, Maha Oct-Dec peak!)
    let seasonalMult = 1.0;
    if (month >= 4 && month <= 7) seasonalMult = 1.15;
    else if (month === 8) seasonalMult = 0.95;
    else if (month === 9) seasonalMult = 0.65;
    else if (month === 10) seasonalMult = 1.15;
    else if (month >= 11) seasonalMult = 1.35;
    if (dow === 6) seasonalMult *= 1.2; // Saturday farmer market day!
    if (dow === 0) seasonalMult *= 0.55;

    const billsToday = dayIso === TODAY_ISO
      ? 14
      : Math.max(2, Math.round((4 + rand() * 5) * seasonalMult));

    for (let b = 0; b < billsToday; b++) {
      postSale(dayIso);
    }

    // Periodic GRN restocks every ~10 days
    if (daysAgo > 5 && daysAgo % 11 === 0) {
      const sup = pick(SUPPLIERS);
      const supItems = ACTIVE_ITEMS.filter((i) => i.sup === sup.code && !i.negStock);
      if (supItems.length) {
        const subset = supItems.filter(() => rand() < 0.65);
        const chosen = subset.length ? subset : [supItems[0]];
        postPurchase(dayIso, sup, chosen.map((i) => ({ code: i.code, qty: randInt(15, 45) })), daysAgo <= 60);
      }
    }

    // Periodic customer receipts (keep realistic ~Rs. 5-9M receivables spread across all 4 aging bands!)
    if (daysAgo > 2 && daysAgo % 2 === 0 && openCustomerRefs.length > 0) {
      for (let settle = 0; settle < 3; settle++) {
        const eligible = openCustomerRefs.filter((r) => r.pending >= 500 && r.dateIso < addDaysIso(dayIso, -8));
        if (eligible.length <= 28) break;
        const target = eligible[Math.floor(rand() * Math.min(eligible.length, 16))];
        const payAll = rand() < 0.78;
        const payAmt = payAll ? target.pending : round2(Math.floor((target.pending * 0.55) / 100) * 100);
        if (payAmt > 0) {
          target.pending = round2(target.pending - payAmt);
          const vchCode = nextVch++;
          const vchNo = `RC-${String(rcptSeq++).padStart(4, "0")}`;
          const payAcc = rand() < 0.62 ? ACC.CASH_1 : ACC.BANK_COM;
          tran1.push({
            VchCode: vchCode,
            VchType: 14,
            Date: atTime(dayIso, 0, 0),
            VchNo: vchNo,
            VchSeriesCode: SERIES.RECEIPT,
            MasterCode1: payAcc,
            VchAmtBaseCur: payAmt,
            OrgVchAmtBaseCur: payAmt,
            CreatedBy: "ADMIN",
            CreationTime: atTime(dayIso, randInt(10, 16), randInt(0, 59)),
          });
          tran2.push(
            { RecType: 1, VchCode: vchCode, MasterCode1: payAcc, SrNo: 1, VchType: 14, Date: atTime(dayIso, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.RECEIPT, Value1: -payAmt, ShortNar: `Receipt against ${target.vchNo}` },
            { RecType: 1, VchCode: vchCode, MasterCode1: target.partyCode, SrNo: 2, VchType: 14, Date: atTime(dayIso, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.RECEIPT, Value1: payAmt, ShortNar: `Against ${target.vchNo}` },
          );
          tran3.push({
            RefCode: target.refCode,
            RecType: 1,
            Method: 2,
            VchCode: vchCode,
            VchType: 14,
            MasterCode1: target.partyCode,
            SrNo: 1,
            Date: atTime(dayIso, 0, 0),
            DueDate: atTime(target.dueDateIso, 0, 0),
            No: target.vchNo,
            Value1: payAmt, // Cr positive reduces debit receivable
          });
        }
      }
    }

    // Periodic supplier payments (keep ~20-30 open supplier bills across overdue, due soon, not due!)
    if (daysAgo > 2 && daysAgo % 2 === 0 && openSupplierRefs.length > 0) {
      for (let settle = 0; settle < 4; settle++) {
        const eligible = openSupplierRefs.filter((r) => r.pending >= 1000 && r.dateIso < addDaysIso(dayIso, -12));
        if (eligible.length <= 18) break;
        const target = eligible[0];
        const payAmt = target.pending;
        target.pending = 0;
        const vchCode = nextVch++;
        const vchNo = `PV-${String(paySeq++).padStart(4, "0")}`;
        const payAcc = rand() < 0.72 ? ACC.BANK_COM : ACC.CASH_1;
        tran1.push({
          VchCode: vchCode,
          VchType: 19,
          Date: atTime(dayIso, 0, 0),
          VchNo: vchNo,
          VchSeriesCode: SERIES.PAYMENT,
          MasterCode1: payAcc,
          VchAmtBaseCur: payAmt,
          OrgVchAmtBaseCur: payAmt,
          CreatedBy: "ADMIN",
          CreationTime: atTime(dayIso, randInt(11, 15), randInt(0, 59)),
        });
        tran2.push(
          { RecType: 1, VchCode: vchCode, MasterCode1: target.supCode, SrNo: 1, VchType: 19, Date: atTime(dayIso, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.PAYMENT, Value1: -payAmt, ShortNar: `Payment for ${target.vchNo}` },
          { RecType: 1, VchCode: vchCode, MasterCode1: payAcc, SrNo: 2, VchType: 19, Date: atTime(dayIso, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.PAYMENT, Value1: payAmt, ShortNar: `Bank transfer ${target.vchNo}` },
        );
        tran3.push({
          RefCode: target.refCode,
          RecType: 1,
          Method: 2,
          VchCode: vchCode,
          VchType: 19,
          MasterCode1: target.supCode,
          SrNo: 1,
          Date: atTime(dayIso, 0, 0),
          DueDate: atTime(target.dueDateIso, 0, 0),
          No: target.vchNo,
          Value1: -payAmt, // Dr negative reduces credit payable
        });
      }
    }

    // Monthly operating expense payments (Fuel, Electricity, Salaries)
    if (dObj.getUTCDate() === 25 && dayIso < TODAY_ISO) {
      for (const [accCode, amt, narr] of [
        [ACC.EXP_STAFF, 185000, "Monthly counter & store staff salaries"],
        [ACC.EXP_UTIL, 24500, "CEB Electricity & Water bill"],
        [ACC.EXP_FUEL, 42000, "Delivery van diesel & maintenance"],
      ]) {
        const vchCode = nextVch++;
        const vchNo = `PV-${String(paySeq++).padStart(4, "0")}`;
        tran1.push({
          VchCode: vchCode,
          VchType: 19,
          Date: atTime(dayIso, 0, 0),
          VchNo: vchNo,
          VchSeriesCode: SERIES.PAYMENT,
          MasterCode1: ACC.CASH_1,
          VchAmtBaseCur: amt,
          OrgVchAmtBaseCur: amt,
          CreatedBy: "ADMIN",
          CreationTime: atTime(dayIso, 16, 30),
        });
        tran2.push(
          { RecType: 1, VchCode: vchCode, MasterCode1: accCode, SrNo: 1, VchType: 19, Date: atTime(dayIso, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.PAYMENT, Value1: -amt, ShortNar: narr },
          { RecType: 1, VchCode: vchCode, MasterCode1: ACC.CASH_1, SrNo: 2, VchType: 19, Date: atTime(dayIso, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.PAYMENT, Value1: amt, ShortNar: narr },
        );
      }
    }
  }

  // ---------- Phase 3: Guaranteed Feature-Rich Edge Cases ----------

  // A. Recent Cost-Drift GRNs (so Price Monitor shows crisp Cost Up, Below Cost, Thin Margin, Cost Down!)
  postPurchase(addDaysIso(TODAY_ISO, -6), SUPPLIERS[1], [
    { code: 3011, qty: 20 }, // Glyphosate +16%
    { code: 3014, qty: 30 }, // Chlorantraniliprole +19%
    { code: 3021, qty: 25 }, // Tebuconazole +24% -> below cost!
    { code: 3017, qty: 40 }, // Surfactant -11% -> cost down!
  ], true);
  postPurchase(addDaysIso(TODAY_ISO, -4), SUPPLIERS[0], [
    { code: 3001, qty: 45 }, // Urea +9%
    { code: 3002, qty: 35 }, // TSP +11%
  ], true);
  postPurchase(addDaysIso(TODAY_ISO, -3), SUPPLIERS[6], [
    { code: 3004, qty: 30 }, // NPK Blue +14%
    { code: 3006, qty: 25 }, // Kieserite -9% -> cost down!
  ], true);

  // B. Recent Negative-Stock Sales (ensures Hazard Zone has fresh red incidents in the last 7 days!)
  for (const negCode of [3020, 3034, 3039]) {
    // Push below zero if not already
    const cur = stockMap.get(negCode) || 0;
    if (cur > -3) {
      postSale(addDaysIso(TODAY_ISO, -4), { customer: CUSTOMERS[0], isWholesale: true, itemCodes: [negCode], payMode: "credit" });
      postSale(addDaysIso(TODAY_ISO, -2), { customer: CUSTOMERS[1], isWholesale: true, itemCodes: [negCode], payMode: "cash" });
    }
    postSale(addDaysIso(TODAY_ISO, -1), { customer: CUSTOMERS[3], isWholesale: false, itemCodes: [negCode, 3001], payMode: "cash" });
  }

  // C. Sales Returns (~24 returns across the year + 1 today for Day Close & Audit Watchdog!)
  const returnCandidates = salesVouchers.filter((s) => s.itemLines.length > 0);
  for (let i = 0; i < 24 && returnCandidates.length > 0; i++) {
    const src = i === 0
      ? salesVouchers[salesVouchers.length - 3]
      : returnCandidates[Math.floor((i * returnCandidates.length) / 24)];
    const retDate = i === 0 ? TODAY_ISO : addDaysIso(src.dateIso, randInt(1, 5)) <= TODAY_ISO ? addDaysIso(src.dateIso, randInt(1, 5)) : src.dateIso;
    const line = src.itemLines[0];
    const retQty = Math.min(Math.abs(line.D1), 2);
    const retMainQty = line.CM3 !== line.CM2 ? round2(retQty / (ITEM_BY_CODE.get(line.MasterCode1)?.conv || 1)) : retQty;
    const retAmt = round2(retQty * line.D2);
    if (retAmt <= 0) continue;

    const vchCode = nextVch++;
    const vchNo = `SR-${String(srRetSeq++).padStart(4, "0")}`;
    const op = pick(CASHIERS);
    tran1.push({
      VchCode: vchCode,
      VchType: 3,
      Date: atTime(retDate, 0, 0),
      VchNo: vchNo,
      VchSeriesCode: SERIES.SALES_RETURN,
      MasterCode1: src.partyCode,
      MasterCode2: 201,
      VchAmtBaseCur: retAmt,
      OrgVchAmtBaseCur: retAmt,
      CreatedBy: op.user,
      CreationTime: atTime(retDate, randInt(11, 16), randInt(0, 59)),
    });
    tran2.push({
      RecType: 2,
      VchCode: vchCode,
      MasterCode1: line.MasterCode1,
      MasterCode2: 201,
      SrNo: 1,
      VchType: 3,
      Date: atTime(retDate, 0, 0),
      VchNo: vchNo,
      VchSeriesCode: SERIES.SALES_RETURN,
      Value1: retMainQty,
      Value3: retAmt,
      D1: retQty,
      D2: line.D2,
      D4: line.D4,
      D5: retAmt,
      CM1: src.partyCode,
      CM2: line.CM2,
      CM3: line.CM3,
    });
    tran2.push(
      { RecType: 1, VchCode: vchCode, MasterCode1: ACC.SALES, SrNo: 1, VchType: 3, Date: atTime(retDate, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.SALES_RETURN, Value1: -retAmt },
      { RecType: 1, VchCode: vchCode, MasterCode1: src.partyCode, SrNo: 2, VchType: 3, Date: atTime(retDate, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.SALES_RETURN, Value1: retAmt },
    );
    checkList.push({
      Type: 2,
      Code: vchCode,
      Action: 1,
      ActionTime: atTime(retDate, randInt(11, 16), randInt(0, 59)),
      UserName: op.user,
      ComputerName: op.pc,
    });
  }

  // D. 10 Post-Dated & Hand Cheques in `CHQ IN HAND` (Code 4264) + 3 Cleared Out Contras!
  const seededCheques = [];
  const chqTemplates = [
    { cust: CUSTOMERS[0], amt: 145000, bank: "COM", no: "482104", daysFromNow: -3, receivedAgo: 18, cleared: true },
    { cust: CUSTOMERS[1], amt: 98500, bank: "BOC", no: "719230", daysFromNow: -1, receivedAgo: 14, cleared: false },
    { cust: CUSTOMERS[3], amt: 122000, bank: "SAM", no: "330918", daysFromNow: 0, receivedAgo: 12, cleared: false },
    { cust: CUSTOMERS[4], amt: 215000, bank: "HNB", no: "551042", daysFromNow: 2, receivedAgo: 10, cleared: false },
    { cust: CUSTOMERS[6], amt: 84000, bank: "PEO", no: "884120", daysFromNow: 5, receivedAgo: 8, cleared: false },
    { cust: CUSTOMERS[8], amt: 168000, bank: "COM", no: "482519", daysFromNow: 9, receivedAgo: 6, cleared: false },
    { cust: CUSTOMERS[10], amt: 76500, bank: "NSB", no: "210944", daysFromNow: 14, receivedAgo: 4, cleared: false },
    { cust: CUSTOMERS[11], amt: 112000, bank: "SEYLAN", no: "604318", daysFromNow: 21, receivedAgo: 2, cleared: false },
    { cust: CUSTOMERS[2], amt: 64000, bank: "BOC", no: "718902", daysFromNow: -8, receivedAgo: 25, cleared: true },
    { cust: CUSTOMERS[5], amt: 95000, bank: "SAM", no: "330112", daysFromNow: -12, receivedAgo: 32, cleared: true },
  ];
  for (const chq of chqTemplates) {
    const recDate = addDaysIso(TODAY_ISO, -chq.receivedAgo);
    const matDate = addDaysIso(TODAY_ISO, chq.daysFromNow);
    const ddmmyyyy = matDate.split("-").reverse().join("");
    const narr = `${chq.bank}-${chq.no}-${ddmmyyyy}`;
    const vchCode = nextVch++;
    const vchNo = `RC-${String(rcptSeq++).padStart(4, "0")}`;

    tran1.push({
      VchCode: vchCode,
      VchType: 14,
      Date: atTime(recDate, 0, 0),
      VchNo: vchNo,
      VchSeriesCode: SERIES.RECEIPT,
      MasterCode1: ACC.CHQ_HAND,
      VchAmtBaseCur: chq.amt,
      OrgVchAmtBaseCur: chq.amt,
      CreatedBy: "ADMIN",
      CreationTime: atTime(recDate, 14, 20),
    });
    tran2.push(
      { RecType: 1, VchCode: vchCode, MasterCode1: ACC.CHQ_HAND, SrNo: 1, VchType: 14, Date: atTime(recDate, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.RECEIPT, Value1: -chq.amt, ShortNar: narr },
      { RecType: 1, VchCode: vchCode, MasterCode1: chq.cust.code, SrNo: 2, VchType: 14, Date: atTime(recDate, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.RECEIPT, Value1: chq.amt, ShortNar: narr },
    );
    vchOtherInfo.push({ VchCode: vchCode, Narration1: narr });
    seededCheques.push({ vchCode, srNo: 1, ...chq, matDate, narr });

    // Adjust oldest open ref for this customer if one exists
    const openRef = openCustomerRefs.find((r) => r.partyCode === chq.cust.code && r.pending >= 1000);
    if (openRef) {
      const adj = Math.min(openRef.pending, chq.amt);
      openRef.pending = round2(openRef.pending - adj);
      tran3.push({
        RefCode: openRef.refCode,
        RecType: 1,
        Method: 2,
        VchCode: vchCode,
        VchType: 14,
        MasterCode1: chq.cust.code,
        SrNo: 1,
        Date: atTime(recDate, 0, 0),
        DueDate: atTime(openRef.dueDateIso, 0, 0),
        No: openRef.vchNo,
        Value1: adj,
      });
    }

    if (chq.cleared) {
      const depDate = addDaysIso(matDate, 1) <= TODAY_ISO ? addDaysIso(matDate, 1) : TODAY_ISO;
      const cCode = nextVch++;
      const cNo = `CN-${String(cCode).slice(-4)}`;
      tran1.push({
        VchCode: cCode,
        VchType: 15,
        Date: atTime(depDate, 0, 0),
        VchNo: cNo,
        VchSeriesCode: SERIES.CONTRA,
        MasterCode1: ACC.BANK_COM,
        VchAmtBaseCur: chq.amt,
        OrgVchAmtBaseCur: chq.amt,
        CreatedBy: "ADMIN",
        CreationTime: atTime(depDate, 10, 15),
      });
      tran2.push(
        { RecType: 1, VchCode: cCode, MasterCode1: ACC.BANK_COM, SrNo: 1, VchType: 15, Date: atTime(depDate, 0, 0), VchNo: cNo, VchSeriesCode: SERIES.CONTRA, Value1: -chq.amt, ShortNar: `Deposited ${narr}` },
        { RecType: 1, VchCode: cCode, MasterCode1: ACC.CHQ_HAND, SrNo: 2, VchType: 15, Date: atTime(depDate, 0, 0), VchNo: cNo, VchSeriesCode: SERIES.CONTRA, Value1: chq.amt, ShortNar: `Cleared ${narr}` },
      );
    }
  }

  // E. Today's Receipts & Cash Payouts (so Day Close Z-Report looks super complete!)
  for (const [cust, acc, amt, narr] of [
    [CUSTOMERS[0], ACC.CASH_1, 45000, "Cash receipt on account"],
    [CUSTOMERS[4], ACC.CASH_1, 32500, "Part settlement of wholesale bill"],
    [CUSTOMERS[6], ACC.BANK_COM, 58000, "Online bank transfer - ComBank"],
  ]) {
    const vchCode = nextVch++;
    const vchNo = `RC-${String(rcptSeq++).padStart(4, "0")}`;
    tran1.push({
      VchCode: vchCode,
      VchType: 14,
      Date: atTime(TODAY_ISO, 0, 0),
      VchNo: vchNo,
      VchSeriesCode: SERIES.RECEIPT,
      MasterCode1: acc,
      VchAmtBaseCur: amt,
      OrgVchAmtBaseCur: amt,
      CreatedBy: "KASUN",
      CreationTime: atTime(TODAY_ISO, randInt(10, 15), randInt(10, 50)),
    });
    tran2.push(
      { RecType: 1, VchCode: vchCode, MasterCode1: acc, SrNo: 1, VchType: 14, Date: atTime(TODAY_ISO, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.RECEIPT, Value1: -amt, ShortNar: narr },
      { RecType: 1, VchCode: vchCode, MasterCode1: cust.code, SrNo: 2, VchType: 14, Date: atTime(TODAY_ISO, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.RECEIPT, Value1: amt, ShortNar: narr },
    );
  }
  for (const [expAcc, amt, narr] of [
    [ACC.EXP_FUEL, 12500, "Lorry diesel refill for Tambuttegama run"],
    [ACC.EXP_STAFF, 4500, "Staff lunch & tea expenses"],
  ]) {
    const vchCode = nextVch++;
    const vchNo = `PV-${String(paySeq++).padStart(4, "0")}`;
    tran1.push({
      VchCode: vchCode,
      VchType: 19,
      Date: atTime(TODAY_ISO, 0, 0),
      VchNo: vchNo,
      VchSeriesCode: SERIES.PAYMENT,
      MasterCode1: ACC.CASH_1,
      VchAmtBaseCur: amt,
      OrgVchAmtBaseCur: amt,
      CreatedBy: "ADMIN",
      CreationTime: atTime(TODAY_ISO, 13, 30),
    });
    tran2.push(
      { RecType: 1, VchCode: vchCode, MasterCode1: expAcc, SrNo: 1, VchType: 19, Date: atTime(TODAY_ISO, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.PAYMENT, Value1: -amt, ShortNar: narr },
      { RecType: 1, VchCode: vchCode, MasterCode1: ACC.CASH_1, SrNo: 2, VchType: 19, Date: atTime(TODAY_ISO, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.PAYMENT, Value1: amt, ShortNar: narr },
    );
  }

  // F. 2 Unadjusted Customer Credit Advances in Tran3 (lights up Data Health Unadjusted Credits!)
  for (const [cust, advAmt] of [[CUSTOMERS[7], 18500], [CUSTOMERS[9], 12000]]) {
    const vchCode = nextVch++;
    const vchNo = `RC-${String(rcptSeq++).padStart(4, "0")}`;
    const dIso = addDaysIso(TODAY_ISO, -15);
    tran1.push({
      VchCode: vchCode,
      VchType: 14,
      Date: atTime(dIso, 0, 0),
      VchNo: vchNo,
      VchSeriesCode: SERIES.RECEIPT,
      MasterCode1: ACC.CASH_1,
      VchAmtBaseCur: advAmt,
      OrgVchAmtBaseCur: advAmt,
      CreatedBy: "ADMIN",
      CreationTime: atTime(dIso, 11, 0),
    });
    tran2.push(
      { RecType: 1, VchCode: vchCode, MasterCode1: ACC.CASH_1, SrNo: 1, VchType: 14, Date: atTime(dIso, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.RECEIPT, Value1: -advAmt, ShortNar: "Unadjusted advance" },
      { RecType: 1, VchCode: vchCode, MasterCode1: cust.code, SrNo: 2, VchType: 14, Date: atTime(dIso, 0, 0), VchNo: vchNo, VchSeriesCode: SERIES.RECEIPT, Value1: advAmt, ShortNar: "Advance on account" },
    );
    tran3.push({
      RefCode: nextRef++,
      RecType: 1,
      Method: 1,
      VchCode: vchCode,
      VchType: 14,
      MasterCode1: cust.code,
      SrNo: 1,
      Date: atTime(dIso, 0, 0),
      DueDate: atTime(dIso, 0, 0),
      No: `ADV-${vchNo}`,
      Value1: advAmt, // Positive = unadjusted credit!
    });
  }

  // G. POS Audit Watchdog: Post-Edits (Late + Repeated), Deleted Vouchers, Deleted Masters, Event Log
  const recentSales = salesVouchers.slice(-45);
  for (let i = 0; i < 10 && i < recentSales.length; i++) {
    const s = recentSales[i * 3] || recentSales[i];
    const isLate = i < 5;
    const isRepeated = i < 2;
    const baseDt = new Date(s.createdAt.replace(" ", "T") + "Z");
    const editCount = isRepeated ? 3 : 1;
    for (let e = 1; e <= editCount; e++) {
      const editDt = new Date(baseDt.getTime() + (isLate ? (36 + e * 18) : (2 + e)) * 3600_000);
      const cappedDt = editDt > TODAY_DATE ? TODAY_DATE : editDt;
      checkList.push({
        Type: 2,
        Code: s.vchCode,
        Action: 2,
        ActionTime: formatDateTimeSql(cappedDt),
        UserName: i % 2 === 0 ? "KASUN" : "THARAKA",
        ComputerName: i % 2 === 0 ? "COUNTER-PC1" : "COUNTER-PC2",
      });
    }
  }

  const delSamples = [
    [9, "09RETAIL 1", "R1-0842", -2, 18400, "THARAKA", "COUNTER-PC1"],
    [9, "09WHOLE SALE", "W-0219", -4, 74500, "KASUN", "COUNTER-PC2"],
    [9, "09RETAIL 2", "R2-0611", -6, 9200, "NIMESHA", "COUNTER-PC2"],
    [14, "14Main", "RC-0091", -9, 35000, "ADMIN", "OFFICE-ADMIN"],
    [9, "09RETAIL 1", "R1-0795", -12, 26800, "KASUN", "COUNTER-PC1"],
    [3, "03Main", "SR-0014", -16, 11400, "ADMIN", "OFFICE-ADMIN"],
  ];
  for (const [vchType, ser, vno, daysAgo, amt, by, pc] of delSamples) {
    const dIso = addDaysIso(TODAY_ISO, daysAgo);
    const dmy = dIso.split("-").reverse().join("-");
    deletedInfo.push({
      Type: 2,
      VchMastType: vchType,
      Identity: `${ser}\u00ff${vno}\u00ff${dmy}`,
      DeletedBy: by,
      DeletionTime: atTime(dIso, randInt(14, 18), randInt(0, 59)),
      OrgVchAmtBaseCur: amt,
      ModVchAmtBaseCur: amt,
      ComputerName: pc,
    });
  }

  deletedMasters.push(
    { MasterType: 6, Name: "TEST DUPLICATE FERTILIZER 50KG" },
    { MasterType: 2, Name: "WALK-IN TEMP ACCOUNT 02" },
    { MasterType: 6, Name: "OLD SEASONAL SPRAY NOZZLE" },
  );

  const eventTemplates = [
    ["ADMIN", "Login", "User ADMIN logged into company MKC Trade Center (Demo)", "OFFICE-ADMIN"],
    ["KASUN", "Login", "Counter 1 shift started on BUSY 21", "COUNTER-PC1"],
    ["NIMESHA", "Login", "Counter 2 shift started on BUSY 21", "COUNTER-PC2"],
    ["ADMIN", "Backup", "Scheduled daily BUSY company backup completed", "OFFICE-ADMIN"],
    ["ADMIN", "Master Edit", "Updated Item Master sale/purchase rates for Urea & Glyphosate", "OFFICE-ADMIN"],
    ["THARAKA", "Login", "Operator THARAKA logged into Counter 1", "COUNTER-PC1"],
    ["ADMIN", "Voucher Audit", "Reviewed daily counter cash reconciliation", "OFFICE-ADMIN"],
    ["KASUN", "Logout", "Counter 1 end-of-day logout", "COUNTER-PC1"],
  ];
  let uid = 1;
  for (let d = 14; d >= 0; d -= 2) {
    const dIso = addDaysIso(TODAY_ISO, -d);
    for (const [user, cat, desc, pc] of eventTemplates.slice(0, d === 0 ? 4 : 2)) {
      eventLog.push({
        UID: uid++,
        UserName: user,
        Date: atTime(dIso, randInt(8, 17), randInt(0, 59)),
        WorkedOn: 1,
        Description: desc,
        ComputerName: pc,
        VersionNo: "21.14",
        S1: cat,
        SessionId: uid,
      });
    }
  }

  return {
    master1,
    addressInfo,
    folio1,
    tran1,
    tran2,
    tran3,
    tran4,
    posDet,
    vchOtherInfo,
    checkList,
    deletedInfo,
    deletedMasters,
    eventLog,
    seededCheques,
    salesVouchers,
    stockMap,
  };
}

// ---------- Companion Local JSON Seeders (backed up before overwrite!) ----------

function backupExistingDataDir() {
  const filesToBackup = [
    "connection.json",
    "users.json",
    "devices.json",
    "settings.json",
    "customer-locations.json",
    "delivery-routes.json",
    "route-dispatches.json",
    "quotes.json",
    "collections-crm.json",
    "cheque-tracker.json",
    "supplier-contacts.json",
    "purchase-orders.json",
    "day-closes.json",
    "price-monitor.json",
    "ai-insights.json",
    "sms-history.json",
    "activity.jsonl",
    "last-sync.json",
  ];

  // Never overwrite the original live pre-demo backup if we are already running in demo mode!
  try {
    const syncPath = path.join(DATA_DIR, "last-sync.json");
    const latestMeta = path.join(DATA_DIR, "backups", "latest-pre-demo.json");
    if (fs.existsSync(syncPath) && fs.existsSync(latestMeta)) {
      const syncObj = JSON.parse(fs.readFileSync(syncPath, "utf8"));
      if (syncObj?.mode === "demo") {
        const existing = JSON.parse(fs.readFileSync(latestMeta, "utf8"));
        const existingDir = existing.backupDir;
        // Back up newly managed live files (e.g. users.json / devices.json / settings.json) if not yet in backupDir
        if (existingDir && fs.existsSync(existingDir)) {
          const added = [];
          for (const name of ["users.json", "devices.json", "settings.json"]) {
            const src = path.join(DATA_DIR, name);
            const dest = path.join(existingDir, name);
            if (fs.existsSync(src) && !fs.existsSync(dest)) {
              const raw = fs.readFileSync(src, "utf8");
              if (!raw.includes("demo-user-admin") && !raw.includes("(Demo)")) {
                fs.copyFileSync(src, dest);
                added.push(name);
              }
            }
          }
          if (added.length) {
            const mPath = path.join(existingDir, "_manifest.json");
            const m = fs.existsSync(mPath) ? JSON.parse(fs.readFileSync(mPath, "utf8")) : {};
            m.backedUpFiles = [...new Set([...(m.backedUpFiles || []), ...added])];
            fs.writeFileSync(mPath, JSON.stringify(m, null, 2), "utf8");
            fs.writeFileSync(latestMeta, JSON.stringify({ ...existing, backedUpFiles: m.backedUpFiles }, null, 2), "utf8");
          }
        }
        return { backupDir: existingDir, backedUp: [], skippedAlreadyDemo: true };
      }
    }
  } catch {
    // fall through and create backup
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const backupDir = path.join(DATA_DIR, "backups", `pre-demo-${stamp}`);
  fs.mkdirSync(backupDir, { recursive: true });

  const backedUp = [];
  for (const name of filesToBackup) {
    const src = path.join(DATA_DIR, name);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(backupDir, name));
      backedUp.push(name);
    }
  }
  const manifest = {
    createdAt: new Date().toISOString(),
    liveDatabase: LIVE_DB,
    demoDatabase: TARGET_DB,
    hadConnectionJson: fs.existsSync(path.join(DATA_DIR, "connection.json")),
    backedUpFiles: backedUp,
  };
  fs.writeFileSync(path.join(backupDir, "_manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  fs.writeFileSync(path.join(DATA_DIR, "backups", "latest-pre-demo.json"), JSON.stringify({ backupDir, ...manifest }, null, 2), "utf8");
  return { backupDir, backedUp };
}

function writeJsonAtomic(fileName, data, dir = DATA_DIR) {
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, fileName);
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, dest);
}

function seedCompanionJsonFiles(ds, { dir = DATA_DIR, isSandbox = false } = {}) {
  const write = (fileName, data) => writeJsonAtomic(fileName, data, dir);
  const nowIso = new Date().toISOString();
  const bcrypt = require("bcryptjs");

  // 0. Demo Users (`admin` + `staff`, one-time random passwords printed at the end), clean Devices & Demo-friendly Settings
  if (!isSandbox) {
    const allModules = [
      "customers", "pricelist", "dashboard", "sales", "vouchers",
      "items", "accounts", "reports", "analysis", "history",
    ];
    const demoUsers = [
      {
        id: "demo-user-admin",
        username: "admin",
        displayName: "Demo Admin",
        passwordHash: bcrypt.hashSync(DEMO_PASSWORDS.admin, 10),
        role: "admin",
        superAdmin: true,
        permissions: allModules,
        active: true,
        sessionVersion: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        passwordChangedAt: nowIso,
      },
      {
        id: "demo-user-staff",
        username: "staff",
        displayName: "Counter Staff (Demo)",
        passwordHash: bcrypt.hashSync(DEMO_PASSWORDS.staff, 10),
        role: "viewer",
        permissions: ["customers", "pricelist", "dashboard", "sales", "items"],
        active: true,
        sessionVersion: 1,
        createdAt: nowIso,
        updatedAt: nowIso,
        passwordChangedAt: nowIso,
      },
    ];
    write("users.json", demoUsers);
    write("devices.json", []);
  }

  // Clone existing live settings (if present) so branding/theme/shop-GPS remain intact, while making demo sign-in frictionless
  let baseSettings = {};
  try {
    const sPath = path.join(DATA_DIR, "settings.json");
    if (fs.existsSync(sPath)) baseSettings = JSON.parse(fs.readFileSync(sPath, "utf8"));
  } catch {
    baseSettings = {};
  }
  const demoSettings = {
    ...baseSettings,
    companyName: "M.K.C. Trade Center (Demo)",
    security: {
      ...(baseSettings.security || {}),
      requireTwoStep: "none",
      hideOnSignIn: "none",
      singleSession: false,
      ipAllowlistEnabled: false,
    },
    devices: {
      ...(baseSettings.devices || {}),
      approval: "off",
    },
    maintenance: {
      ...(baseSettings.maintenance || {}),
      mode: {
        ...((baseSettings.maintenance && baseSettings.maintenance.mode) || {}),
        enabled: false,
      },
    },
    sms: {
      ...(baseSettings.sms || {}),
      enabled: false,
    },
    notices: isSandbox
      ? []
      : [
          {
            id: "demo-mode-banner",
            message: "Demo Mode active — viewing isolated sample database BusyComp_Demo_2026. Your live BUSY POS data is untouched.",
            tone: "info",
            audience: "everyone",
            from: FY_START_ISO,
            to: `${FY_START_YEAR + 2}-12-31`,
            active: true,
            updatedAt: nowIso,
            by: "demo-seed",
          },
        ],
  };
  write("settings.json", demoSettings);

  // 1. Customer GPS Locations (Shop HQ + 18 pinned demo customers around Galgamuwa / Kurunegala / Anuradhapura)
  const pinnedCustomers = CUSTOMERS.filter((c) => typeof c.lat === "number" && typeof c.lng === "number").map((c) => ({
    partyCode: c.code,
    partyName: c.name,
    town: c.town,
    address: c.addr,
    lat: c.lat,
    lng: c.lng,
    phone: c.phone,
    notes: c.wholesale ? "Wholesale agro-dealer unloading bay" : "Retail agro counter delivery",
    updatedAt: nowIso,
    updatedBy: "demo-seed",
  }));
  write("customer-locations.json", {
    shop: {
      name: "M.K.C. Trade Center (Our Shop)",
      address: "No. 69, Kurunegala Road, Galgamuwa",
      lat: 7.991188,
      lng: 80.268813,
      updatedAt: nowIso,
      updatedBy: "demo-seed",
    },
    customers: pinnedCustomers,
  });

  // 2. Delivery Routes (all starting & ending at our shop!)
  const routes = [
    {
      id: "demo-route-tambuttegama",
      name: "Tambuttegama & Eppawala Agro Run",
      code: "RT-01",
      dayOfWeek: "Monday",
      driver: "Saman Kumara",
      vehicleNo: "WP LQ-4821",
      status: "active",
      returnToShop: true,
      stops: [
        { partyCode: 2214, order: 1, note: "Drop fertilizer bags early" },
        { partyCode: 2201, order: 2, note: "Collect PDC cheque + unload wholesale order" },
        { partyCode: 2217, order: 3, note: "Track 05 growers pickup" },
        { partyCode: 2204, order: 4, note: "Main bazaar agro unloading" },
        { partyCode: 2206, order: 5, note: "New Town co-op store" },
      ],
      notes: "High-volume North agro belt delivery loop returning to Galgamuwa HQ.",
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: "admin",
      updatedBy: "admin",
    },
    {
      id: "demo-route-maho-nika",
      name: "Ambanpola, Maho & Nikaweratiya Loop",
      code: "RT-02",
      dayOfWeek: "Wednesday",
      driver: "Ruwan Bandara",
      vehicleNo: "NW PE-7310",
      status: "active",
      returnToShop: true,
      stops: [
        { partyCode: 2212, order: 1, note: "Morning drop" },
        { partyCode: 2216, order: 2, note: "Poultry feed pallets" },
        { partyCode: 2202, order: 3, note: "Wholesale counter" },
        { partyCode: 2207, order: 4, note: "Yapahuwa junction" },
        { partyCode: 2203, order: 5, note: "Collect overdue settlement" },
      ],
      notes: "Mid-week Kurunegala-West wholesale & poultry feed delivery route.",
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: "admin",
      updatedBy: "admin",
    },
    {
      id: "demo-route-kurunegala",
      name: "Wariyapola, Kurunegala & Dambulla Wholesale",
      code: "RT-03",
      dayOfWeek: "Friday",
      driver: "Saman Kumara",
      vehicleNo: "WP LQ-4821",
      status: "active",
      returnToShop: true,
      stops: [
        { partyCode: 2210, order: 1, note: "Check Maha re-order" },
        { partyCode: 2205, order: 2, note: "Major wholesale dealer" },
        { partyCode: 2208, order: 3, note: "Economic centre drop" },
        { partyCode: 2209, order: 4, note: "Return leg via Kekirawa" },
      ],
      notes: "Friday wholesale dealer trunk route with return leg via Kekirawa.",
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: "admin",
      updatedBy: "admin",
    },
    {
      id: "demo-route-giribawa",
      name: "Galgamuwa Local & Giribawa Express",
      code: "RT-04",
      dayOfWeek: "Saturday",
      driver: "Chathura Silva",
      vehicleNo: "NW DAC-1924",
      status: "draft",
      returnToShop: true,
      stops: [
        { partyCode: 2213, order: 1 },
        { partyCode: 2215, order: 2 },
        { partyCode: 2211, order: 3 },
        { partyCode: 2218, order: 4 },
      ],
      notes: "Short local tractor/van run around Galgamuwa & Giribawa.",
      createdAt: nowIso,
      updatedAt: nowIso,
      createdBy: "admin",
      updatedBy: "admin",
    },
  ];
  write("delivery-routes.json", routes);

  // 3. Route Dispatches (1 completed yesterday, 1 active today)
  const yesterdayIso = addDaysIso(TODAY_ISO, -1);
  write("route-dispatches.json", {
    dispatches: [
      {
        id: "demo-disp-today",
        dispatchNo: `DSP-${FY_START_YEAR}-0042`,
        routeId: "demo-route-tambuttegama",
        routeName: "Tambuttegama & Eppawala Agro Run",
        dispatchDate: TODAY_ISO,
        invoiceFrom: yesterdayIso,
        invoiceTo: TODAY_ISO,
        driver: "Saman Kumara",
        vehicleNo: "WP LQ-4821",
        status: "dispatched",
        stops: [
          { partyCode: 2214, partyName: "Meegalewa Krushi Center", order: 1, town: "Meegalewa", phone: "0770001014", invoicesCount: 1, invoiceTotal: 42500, invoiceNos: ["W-0291"], balanceOwed: 42500, status: "delivered", cashCollected: 25000, chequeCollected: 0, podNote: "Signed by storekeeper", checkedInAt: nowIso, checkedInBy: "admin" },
          { partyCode: 2201, partyName: "Rajarata Agro Center", order: 2, town: "Tambuttegama", phone: "0770001001", invoicesCount: 2, invoiceTotal: 168400, invoiceNos: ["W-0294", "W-0298"], balanceOwed: 195000, status: "delivered", cashCollected: 45000, chequeCollected: 95000, chequeNote: "COM 482901 due next week", podNote: "Full delivery unloaded", checkedInAt: nowIso, checkedInBy: "admin" },
          { partyCode: 2204, partyName: "Kalawewa Agro Stores", order: 3, town: "Eppawala", phone: "0770001004", invoicesCount: 1, invoiceTotal: 89200, invoiceNos: ["W-0299"], balanceOwed: 112000, status: "pending", cashCollected: 0, chequeCollected: 0 },
        ],
        loadItems: [
          { itemCode: 3001, name: "UREA GRANULAR FERTILIZER - 50KG", nameSl: "යූරියා කැට පොහොර 50KG", alias: "AG01", unit: "BAG", totalQty: 18, billCount: 3, totalAmount: 152460 },
          { itemCode: 3002, name: "TSP TRIPLE SUPER PHOSPHATE - 50KG", nameSl: "මඩ පොහොර (TSP) 50KG", alias: "AG02", unit: "BAG", totalQty: 10, billCount: 2, totalAmount: 100800 },
          { itemCode: 3011, name: "GLYPHOSATE 360 WEEDICIDE - 4L", nameSl: "ග්ලයිෆොසේට් වල්නාශක 4L", alias: "AG11", unit: "PCS", totalQty: 6, billCount: 2, totalAmount: 52920 },
        ],
        totalInvoiceValue: 300100,
        totalCashCollected: 70000,
        totalChequeCollected: 95000,
        notes: "Departed Galgamuwa HQ at 07:45 AM.",
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: "admin",
        updatedBy: "admin",
      },
      {
        id: "demo-disp-prev",
        dispatchNo: `DSP-${FY_START_YEAR}-0041`,
        routeId: "demo-route-maho-nika",
        routeName: "Ambanpola, Maho & Nikaweratiya Loop",
        dispatchDate: yesterdayIso,
        invoiceFrom: addDaysIso(TODAY_ISO, -2),
        invoiceTo: yesterdayIso,
        driver: "Ruwan Bandara",
        vehicleNo: "NW PE-7310",
        status: "completed",
        stops: [
          { partyCode: 2212, partyName: "Ambanpola Farm Hub", order: 1, town: "Ambanpola", phone: "0770001012", invoicesCount: 1, invoiceTotal: 64200, invoiceNos: ["W-0285"], balanceOwed: 64200, status: "delivered", cashCollected: 64200, chequeCollected: 0, podNote: "Paid in full cash", checkedInAt: `${yesterdayIso}T09:15:00.000Z`, checkedInBy: "admin" },
          { partyCode: 2202, partyName: "Maho Valley Farm Supply", order: 2, town: "Maho", phone: "0770001002", invoicesCount: 1, invoiceTotal: 118500, invoiceNos: ["W-0288"], balanceOwed: 145000, status: "delivered", cashCollected: 35000, chequeCollected: 83500, podNote: "Cheque handed over to driver", checkedInAt: `${yesterdayIso}T11:40:00.000Z`, checkedInBy: "admin" },
        ],
        loadItems: [
          { itemCode: 3039, name: "POULTRY LAYER MASH FEED - 50KG", nameSl: "කුකුළු ආහාර ලේයර් 50KG", alias: "AG39", unit: "BAG", totalQty: 12, billCount: 2, totalAmount: 124800 },
          { itemCode: 3004, name: "NPK 15-15-15 BLUE COMPLEX - 25KG", nameSl: "නිල් කැට පොහොර 25KG", alias: "AG04", unit: "BAG", totalQty: 8, billCount: 1, totalAmount: 64080 },
        ],
        totalInvoiceValue: 182700,
        totalCashCollected: 99200,
        totalChequeCollected: 83500,
        notes: "Completed and returned to shop at 15:20.",
        createdAt: `${yesterdayIso}T07:30:00.000Z`,
        updatedAt: `${yesterdayIso}T15:30:00.000Z`,
        createdBy: "admin",
        updatedBy: "admin",
      },
    ],
  });

  // 4. Quotations (`quotes.json`)
  write("quotes.json", {
    quotes: [
      {
        id: "demo-qt-1",
        quoteNo: `QT-${FY_START_YEAR}-0012`,
        partyCode: 2201,
        customerName: "Rajarata Agro Center",
        customerPhone: "0770001001",
        validUntil: addDaysIso(TODAY_ISO, 7),
        status: "sent",
        items: [
          { itemCode: 3001, name: "UREA GRANULAR FERTILIZER - 50KG", nameSl: "යූරියා කැට පොහොර 50KG", alias: "AG01", unit: "BAG", isLoose: false, qty: 25, listPrice: 9400, discPct: 8, netRate: 8648, amount: 216200, stockSnapshot: 68 },
          { itemCode: 3002, name: "TSP TRIPLE SUPER PHOSPHATE - 50KG", nameSl: "මඩ පොහොර (TSP) 50KG", alias: "AG02", unit: "BAG", isLoose: false, qty: 15, listPrice: 11200, discPct: 8, netRate: 10304, amount: 154560, stockSnapshot: 44 },
          { itemCode: 3003, name: "MOP MURIATE OF POTASH - 50KG", nameSl: "බණ්ඩි පොහොර (MOP) 50KG", alias: "AG03", unit: "BAG", isLoose: false, qty: 15, listPrice: 10600, discPct: 8, netRate: 9752, amount: 146280, stockSnapshot: 39 },
        ],
        subtotal: 562000,
        discountTotal: 44960,
        grandTotal: 517040,
        note: "Maha paddy bulk package — free lorry delivery included.",
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: "admin",
        updatedBy: "admin",
      },
      {
        id: "demo-qt-2",
        quoteNo: `QT-${FY_START_YEAR}-0011`,
        partyCode: 2217,
        customerName: "Rajanganaya Vegetable Growers",
        customerPhone: "0770001017",
        validUntil: addDaysIso(TODAY_ISO, 5),
        status: "draft",
        items: [
          { itemCode: 3024, name: "HYBRID CHILLI SEEDS MICH-1 - 50G", nameSl: "දෙමුහුන් මිරිස් බීජ 50G", alias: "AG24", unit: "PKT", isLoose: false, qty: 10, listPrice: 3400, discPct: 5, netRate: 3230, amount: 32300 },
          { itemCode: 3034, name: "DRIP IRRIGATION TAPE ROLL - 500M", nameSl: "බිංදු ජල සම්පාදන බට රෝල 500M", alias: "AG34", unit: "NOS", isLoose: false, qty: 4, listPrice: 7600, discPct: 6, netRate: 7144, amount: 28576 },
          { itemCode: 3004, name: "NPK 15-15-15 BLUE COMPLEX - 25KG", nameSl: "නිල් කැට පොහොර 25KG", alias: "AG04", unit: "BAG", isLoose: false, qty: 8, listPrice: 8900, discPct: 5, netRate: 8455, amount: 67640 },
        ],
        subtotal: 135600,
        discountTotal: 7084,
        grandTotal: 128516,
        note: "Chilli season drip irrigation starter pack.",
        createdAt: `${yesterdayIso}T10:20:00.000Z`,
        updatedAt: `${yesterdayIso}T10:20:00.000Z`,
        createdBy: "admin",
        updatedBy: "admin",
      },
      {
        id: "demo-qt-3",
        quoteNo: `QT-${FY_START_YEAR}-0010`,
        partyCode: 2205,
        customerName: "Sath Korale Fertilizers",
        customerPhone: "0770001005",
        validUntil: addDaysIso(TODAY_ISO, 2),
        status: "converted",
        items: [
          { itemCode: 3031, name: "BATTERY KNAPSACK SPRAYER - 16L", nameSl: "බැටරි ඉසින යන්ත්‍රය 16L", alias: "AG31", unit: "PCS", isLoose: false, qty: 6, listPrice: 14500, discPct: 10, netRate: 13050, amount: 78300 },
          { itemCode: 3011, name: "GLYPHOSATE 360 WEEDICIDE - 4L", nameSl: "ග්ලයිෆොසේට් වල්නාශක 4L", alias: "AG11", unit: "PCS", isLoose: false, qty: 12, listPrice: 9800, discPct: 7, netRate: 9114, amount: 109368 },
        ],
        subtotal: 204600,
        discountTotal: 16932,
        grandTotal: 187668,
        note: "Converted to wholesale invoice.",
        createdAt: `${addDaysIso(TODAY_ISO, -4)}T09:00:00.000Z`,
        updatedAt: `${addDaysIso(TODAY_ISO, -3)}T14:15:00.000Z`,
        createdBy: "admin",
        updatedBy: "admin",
      },
    ],
  });

  // 5. Collections CRM (`collections-crm.json`) & Cheque Tracker (`cheque-tracker.json`)
  write("collections-crm.json", {
    followUps: [
      { id: "demo-fu-1", partyCode: 2203, partyName: "Wayamba Crop Care Dealers", outcome: "promised", note: "Spoke with Mr. Wijeratne — promised Rs. 75,000 bank transfer before Friday.", promisedAmount: 75000, promisedDate: addDaysIso(TODAY_ISO, 2), nextFollowUpDate: addDaysIso(TODAY_ISO, 2), createdAt: `${yesterdayIso}T11:30:00.000Z`, by: "admin" },
      { id: "demo-fu-2", partyCode: 2206, partyName: "Wanni Growers Co-operative", outcome: "whatsapp", note: "Sent Sinhala statement & pending bill breakdown via WhatsApp.", promisedAmount: null, promisedDate: null, nextFollowUpDate: addDaysIso(TODAY_ISO, 3), createdAt: `${addDaysIso(TODAY_ISO, -2)}T15:10:00.000Z`, by: "admin" },
      { id: "demo-fu-3", partyCode: 2208, partyName: "Dambulla Green Harvest", outcome: "called", note: "Owner requested 7 days after onion auction settlement.", promisedAmount: 120000, promisedDate: addDaysIso(TODAY_ISO, 6), nextFollowUpDate: addDaysIso(TODAY_ISO, 5), createdAt: `${addDaysIso(TODAY_ISO, -3)}T09:45:00.000Z`, by: "admin" },
      { id: "demo-fu-4", partyCode: 2201, partyName: "Rajarata Agro Center", outcome: "visited", note: "Driver collected Rs. 45,000 cash + PDC cheque during Monday run.", promisedAmount: 45000, promisedDate: TODAY_ISO, nextFollowUpDate: addDaysIso(TODAY_ISO, 7), createdAt: nowIso, by: "admin" },
    ],
    phoneOverrides: {},
  });

  const chqRecords = {};
  for (const chq of ds.seededCheques) {
    const key = `${chq.vchCode}:${chq.srNo}`;
    let status = "in_hand";
    if (chq.cleared) status = "cleared";
    else if (chq.daysFromNow < 0) status = "deposited";
    chqRecords[key] = {
      entryKey: key,
      vchCode: chq.vchCode,
      status,
      depositBank: status === "deposited" || status === "cleared" ? "Commercial Bank - Galgamuwa" : undefined,
      note: status === "deposited" ? "Sent for clearing at Galgamuwa branch" : status === "cleared" ? "Realized in ComBank statement" : "Held in shop safe until maturity date",
      updatedAt: nowIso,
      updatedBy: "admin",
    };
  }
  write("cheque-tracker.json", { records: chqRecords });

  // 6. Supplier Contacts (`supplier-contacts.json`) & Purchase Orders (`purchase-orders.json`)
  const contacts = {};
  for (const s of SUPPLIERS) {
    contacts[String(s.code)] = {
      supplierCode: s.code,
      supplierName: s.name,
      repName: s.rep,
      phone: s.repPhone,
      email: s.email,
      leadTimeDays: s.lead,
      paymentTerms: s.terms,
      note: `Demo supplier contact (${s.town})`,
      updatedAt: nowIso,
      updatedBy: "admin",
    };
  }
  write("supplier-contacts.json", { contacts });

  write("purchase-orders.json", {
    orders: [
      {
        id: "demo-po-1",
        poNo: `PO-${FY_START_YEAR}-0004`,
        supplierCode: 2102,
        supplierName: "Lanka Crop Protection Ltd",
        supplierPhone: "0770002102",
        repName: "Chaminda Perera",
        expectedDate: addDaysIso(TODAY_ISO, 3),
        status: "sent",
        items: [
          { itemCode: 3020, name: "IMIDACLOPRID SYSTEMIC - 250ML", alias: "AG20", unit: "PCS", qty: 50, estUnitCost: 2180, estTotal: 109000, stockAtOrder: -4 },
          { itemCode: 3011, name: "GLYPHOSATE 360 WEEDICIDE - 4L", alias: "AG11", unit: "PCS", qty: 30, estUnitCost: 9390, estTotal: 281700, stockAtOrder: 14 },
        ],
        totalEst: 390700,
        note: "Urgent Maha replenishment — confirm updated dealer rate before dispatch.",
        createdAt: `${yesterdayIso}T14:00:00.000Z`,
        updatedAt: `${yesterdayIso}T14:30:00.000Z`,
        createdBy: "admin",
        updatedBy: "admin",
      },
      {
        id: "demo-po-2",
        poNo: `PO-${FY_START_YEAR}-0003`,
        supplierCode: 2106,
        supplierName: "North Western Feeds (Pvt) Ltd",
        supplierPhone: "0770002106",
        repName: "Dinesh Ratnayake",
        expectedDate: addDaysIso(TODAY_ISO, 2),
        status: "draft",
        items: [
          { itemCode: 3039, name: "POULTRY LAYER MASH FEED - 50KG", alias: "AG39", unit: "BAG", qty: 40, estUnitCost: 10348, estTotal: 413920, stockAtOrder: -6 },
          { itemCode: 3040, name: "POULTRY VITAMIN PREMIX - 1KG", alias: "AG40", unit: "KG", qty: 25, estUnitCost: 1420, estTotal: 35500, stockAtOrder: 18 },
        ],
        totalEst: 449420,
        note: "Urgent poultry feed restock for Ambanpola & Maho farms.",
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: "admin",
        updatedBy: "admin",
      },
      {
        id: "demo-po-3",
        poNo: `PO-${FY_START_YEAR}-0002`,
        supplierCode: 2104,
        supplierName: "Wayamba Irrigation & Pipes",
        supplierPhone: "0770002104",
        repName: "Roshan Senanayake",
        expectedDate: addDaysIso(TODAY_ISO, 1),
        status: "sent",
        items: [
          { itemCode: 3034, name: "DRIP IRRIGATION TAPE ROLL - 500M", alias: "AG34", unit: "NOS", qty: 20, estUnitCost: 6195, estTotal: 123900, stockAtOrder: -3 },
        ],
        totalEst: 123900,
        note: "Deliver with Friday Kurunegala lorry.",
        createdAt: `${addDaysIso(TODAY_ISO, -3)}T11:00:00.000Z`,
        updatedAt: `${addDaysIso(TODAY_ISO, -2)}T09:10:00.000Z`,
        createdBy: "admin",
        updatedBy: "admin",
      },
    ],
  });

  // 7. Day Closes (`day-closes.json` — past 5 closed days)
  const closes = [];
  for (let back = 1; back <= 5; back++) {
    const dIso = addDaysIso(TODAY_ISO, -back);
    const n5000 = 18 + (back % 4) * 3;
    const n2000 = 14 + (back % 3) * 2;
    const n1000 = 22 + back * 2;
    const n500 = 16;
    const n100 = 18;
    const n50 = 10;
    const n20 = 10;
    const n10 = 10;
    const coins = 350;
    const counted = n5000 * 5000 + n2000 * 2000 + n1000 * 1000 + n500 * 500 + n100 * 100 + n50 * 50 + n20 * 20 + n10 * 10 + coins;
    const variance = back === 2 ? -250 : back === 4 ? 100 : 0;
    closes.push({
      date: dIso,
      openingFloat: 15000,
      notes: { "5000": n5000, "2000": n2000, "1000": n1000, "500": n500, "100": n100, "50": n50, "20": n20, "10": n10 },
      coinsAmount: coins,
      countedCash: counted,
      expectedCash: counted - variance,
      variance,
      netSalesSnapshot: counted + 95000 + back * 12000,
      billsSnapshot: 9 + (back % 5),
      note: variance === 0 ? "Drawer balanced cleanly at closing." : variance < 0 ? "Minor petty cash slip pending." : "Small rounding surplus.",
      closedAt: `${dIso}T19:15:00.000Z`,
      closedBy: "admin",
    });
  }
  write("day-closes.json", { closes });

  // 8. Price Monitor (`price-monitor.json` — matching demo items, zero production leaks!)
  const baseline = {};
  for (const it of ITEMS) {
    baseline[String(it.code)] = {
      code: it.code,
      name: it.name,
      alias: it.alias,
      unit: it.u === UNIT.BAG ? "BAG" : it.u === UNIT.L ? "L" : it.u === UNIT.KG ? "Kgs." : it.u === UNIT.PKT ? "PKT" : it.u === UNIT.NOS ? "NOS" : "PCS",
      altUnit: it.au !== it.u ? (it.au === UNIT.KG ? "Kgs." : it.au === UNIT.ML ? "ML" : "Metre") : null,
      conv: it.conv,
      salePrice: it.list,
      wholesalePrice: it.ctr,
      purchasePrice: it.cost,
      loosePrice: it.loose,
      supplier: SUPPLIERS.find((s) => s.code === it.sup)?.name ?? null,
      supplierCode: it.sup || null,
      stock: ds.stockMap.get(it.code) ?? it.open,
      modifiedBy: "ADMIN",
      modifiedAt: nowIso.slice(0, 19),
    };
  }
  const priceEvents = [
    {
      id: crypto.randomUUID(),
      detectedAt: `${yesterdayIso}T10:15:00.000Z`,
      busyModifiedAt: `${yesterdayIso}T10:10:00`,
      busyModifiedBy: "ADMIN",
      trigger: "auto",
      code: 3001,
      name: "UREA GRANULAR FERTILIZER - 50KG",
      alias: "AG01",
      unit: "BAG",
      altUnit: "Kgs.",
      supplier: "Ceylon Fertilizer Imports (Pvt) Ltd",
      supplierCode: 2101,
      stockAtChange: ds.stockMap.get(3001) ?? 60,
      before: { list: 8900, counter: 8650, purchase: 7800, loose: 185 },
      after: { list: 9400, counter: 9100, purchase: 8150, loose: 195 },
      changes: [
        { field: "list", oldValue: 8900, newValue: 9400, delta: 500, pctChange: 5.62 },
        { field: "counter", oldValue: 8650, newValue: 9100, delta: 450, pctChange: 5.20 },
        { field: "purchase", oldValue: 7800, newValue: 8150, delta: 350, pctChange: 4.49 },
      ],
      marginBeforePct: 9.83,
      marginAfterPct: 10.44,
      stockImpact: 21000,
      flags: ["price_increase", "cost_spike"],
      acknowledged: false,
    },
    {
      id: crypto.randomUUID(),
      detectedAt: `${addDaysIso(TODAY_ISO, -3)}T15:40:00.000Z`,
      busyModifiedAt: `${addDaysIso(TODAY_ISO, -3)}T15:35:00`,
      busyModifiedBy: "KASUN",
      trigger: "auto",
      code: 3011,
      name: "GLYPHOSATE 360 WEEDICIDE - 4L",
      alias: "AG11",
      unit: "PCS",
      altUnit: null,
      supplier: "Lanka Crop Protection Ltd",
      supplierCode: 2102,
      stockAtChange: ds.stockMap.get(3011) ?? 35,
      before: { list: 9400, counter: 9000, purchase: 7600, loose: 0 },
      after: { list: 9800, counter: 9350, purchase: 8100, loose: 0 },
      changes: [
        { field: "list", oldValue: 9400, newValue: 9800, delta: 400, pctChange: 4.26 },
        { field: "purchase", oldValue: 7600, newValue: 8100, delta: 500, pctChange: 6.58 },
      ],
      marginBeforePct: 15.56,
      marginAfterPct: 13.37,
      stockImpact: 17500,
      flags: ["cost_spike", "price_increase"],
      acknowledged: false,
    },
    {
      id: crypto.randomUUID(),
      detectedAt: `${addDaysIso(TODAY_ISO, -5)}T11:20:00.000Z`,
      busyModifiedAt: `${addDaysIso(TODAY_ISO, -5)}T11:18:00`,
      busyModifiedBy: "ADMIN",
      trigger: "manual",
      code: 3043,
      name: "BORON SOIL BOOSTER - 5KG (PROMO)",
      alias: "AG43",
      unit: "PKT",
      altUnit: null,
      supplier: "Kandyan Agro Nutrition Ltd",
      supplierCode: 2107,
      stockAtChange: 24,
      before: { list: 3250, counter: 3050, purchase: 2880, loose: 0 },
      after: { list: 2950, counter: 2700, purchase: 2880, loose: 0 },
      changes: [
        { field: "counter", oldValue: 3050, newValue: 2700, delta: -350, pctChange: -11.48 },
        { field: "list", oldValue: 3250, newValue: 2950, delta: -300, pctChange: -9.23 },
      ],
      marginBeforePct: 5.57,
      marginAfterPct: -6.67,
      stockImpact: 0,
      flags: ["below_cost", "price_drop"],
      acknowledged: false,
    },
  ];
  write("price-monitor.json", {
    version: 1,
    database: TARGET_DB,
    lastScanAt: nowIso,
    lastBusyModifiedAt: nowIso.slice(0, 19),
    baselineCount: ITEMS.length,
    baseline,
    events: priceEvents,
    watchlist: [
      { code: 3001, name: "UREA GRANULAR FERTILIZER - 50KG", alias: "AG01", minMarginPct: 10, maxCostJumpPct: 5, note: "Key Maha subsidy/retail benchmark", addedAt: nowIso, addedBy: "admin" },
      { code: 3011, name: "GLYPHOSATE 360 WEEDICIDE - 4L", alias: "AG11", minMarginPct: 12, maxCostJumpPct: 8, note: "Watch distributor rate hikes", addedAt: nowIso, addedBy: "admin" },
      { code: 3039, name: "POULTRY LAYER MASH FEED - 50KG", alias: "AG39", minMarginPct: 8, maxCostJumpPct: 5, note: "High-turnover feed bag", addedAt: nowIso, addedBy: "admin" },
    ],
  });

  // 9. Clean Demo AI Insights, SMS History (exact SmsHistoryStoreFile schema + watermarks!), Activity & Sync metadata
  const maxSaleCode = ds.tran1.filter((t) => t.VchType === 9).reduce((m, t) => Math.max(m, t.VchCode), 0);
  const maxReceiptCode = ds.tran1.filter((t) => t.VchType === 14).reduce((m, t) => Math.max(m, t.VchCode), 0);
  write("ai-insights.json", { entries: [] });
  write("sms-history.json", {
    entries: [
      {
        id: "demo-sms-1",
        createdAt: nowIso,
        updatedAt: nowIso,
        event: "sale_completed",
        eventLabel: "Sale completed",
        recordKey: "sale:demo-1",
        dedupKey: "sale_completed:sale:demo-1",
        partyCode: 2201,
        partyName: "Rajarata Agro Center",
        rawPhone: "0770001001",
        recipient: "94770001001",
        senderId: "MKCTC",
        message: "Thank you Rajarata Agro Center! Invoice #W-0298 for Rs. 84,200.00 saved. Paid Rs. 45,000.00, Balance due Rs. 39,200.00. - MKCTC",
        encoding: "gsm7",
        length: 127,
        parts: 1,
        status: "sent",
        providerId: "DEMO-TX-9001",
        providerStatus: "Accepted",
        error: null,
        triggeredBy: "demo-seed",
        resendCount: 0,
      },
      {
        id: "demo-sms-2",
        createdAt: `${yesterdayIso}T14:22:00.000Z`,
        updatedAt: `${yesterdayIso}T14:25:00.000Z`,
        event: "payment_received",
        eventLabel: "Payment received",
        recordKey: "rcpt:demo-2",
        dedupKey: "payment_received:rcpt:demo-2",
        partyCode: 2205,
        partyName: "Sath Korale Fertilizers",
        rawPhone: "0770001005",
        recipient: "94770001005",
        senderId: "MKCTC",
        message: "Payment of Rs. 32,500.00 received from Sath Korale Fertilizers (Ref RC-0118). Thank you! - MKCTC",
        encoding: "gsm7",
        length: 96,
        parts: 1,
        status: "delivered",
        providerId: "DEMO-TX-9002",
        providerStatus: "Delivered",
        error: null,
        triggeredBy: "demo-seed",
        resendCount: 0,
      },
    ],
    dedupKeys: {
      "sale_completed:sale:demo-1": nowIso,
      "payment_received:rcpt:demo-2": `${yesterdayIso}T14:22:00.000Z`,
    },
    watermarks: {
      saleVchCode: maxSaleCode,
      receiptVchCode: maxReceiptCode,
    },
  });
  if (!isSandbox) {
    write("last-sync.json", {
      at: nowIso,
      database: TARGET_DB,
      mode: "demo",
    });
  }
}

function seedIsolatedSandboxFolders(ds) {
  const sandboxDir = path.join(DATA_DIR, "demo");
  const baselineDir = path.join(sandboxDir, ".baseline");
  seedCompanionJsonFiles(ds, { dir: sandboxDir, isSandbox: true });
  seedCompanionJsonFiles(ds, { dir: baselineDir, isSandbox: true });
  return sandboxDir;
}

function switchConnectionToDemo() {
  const conn = {
    server: envGet("DB_SERVER", "localhost"),
    instance: envGet("DB_INSTANCE", ""),
    port: envGet("DB_PORT", "") ? Number(envGet("DB_PORT", "")) : null,
    database: TARGET_DB,
    auth: (envGet("DB_AUTH", "windows") || "windows").toLowerCase() === "sql" ? "sql" : "windows",
    user: envGet("DB_USER", ""),
    password: "",
    odbcDriver: envGet("DB_ODBC_DRIVER", "ODBC Driver 18 for SQL Server"),
    encrypt: envGet("DB_ENCRYPT", "false") === "true",
    trustServerCertificate: envGet("DB_TRUST_SERVER_CERTIFICATE", "true") !== "false",
    legacyTls: envGet("DB_LEGACY_TLS", "false") === "true",
    connectionString: "",
    updatedAt: new Date().toISOString(),
    updatedBy: "seed-demo-db",
  };
  writeJsonAtomic("connection.json", conn);
}

// ---------- Mode: Add 1 Live Sale (for live popup & Windows notification demo!) ----------

async function addOneLiveDemoSale() {
  const pool = await openPool(TARGET_DB);
  try {
    const r = await pool.request().query(`
      SELECT ISNULL(MAX(VchCode), 20000) AS maxVch,
             (SELECT COUNT(*) FROM dbo.Tran1 WHERE VchType = 9 AND VchSeriesCode = ${SERIES.RETAIL_1}) AS r1Cnt
      FROM dbo.Tran1;
    `);
    const vchCode = Number(r.recordset[0].maxVch) + 1;
    const vchNo = `R1-${String(Number(r.recordset[0].r1Cnt) + 1).padStart(4, "0")}`;
    const now = new Date();
    const dateOnly = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} 00:00:00`;
    const nowSql = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;

    const cust = CUSTOMERS[Math.floor(Math.random() * 12)];
    const bundle = BASKETS[Math.floor(Math.random() * BASKETS.length)].items.slice(0, 2);
    const items = bundle.map((c) => ITEM_BY_CODE.get(c)).filter(Boolean);
    let total = 0;
    const t2Lines = [];
    let sr = 1;
    for (const it of items) {
      const qty = 1 + Math.floor(Math.random() * 2);
      const disc = round2(it.list - it.ctr);
      const amt = round2(it.ctr * qty);
      total = round2(total + amt);
      t2Lines.push({
        RecType: 2, VchCode: vchCode, MasterCode1: it.code, MasterCode2: 201, SrNo: sr++,
        VchType: 9, Date: dateOnly, VchNo: vchNo, VchSeriesCode: SERIES.RETAIL_1,
        Value1: -qty, Value3: -amt, D1: -qty, D2: it.ctr, D4: it.list, D5: amt,
        D9: round2((disc / it.list) * 100), D10: disc, D18: it.list,
        CM1: cust.code, CM2: it.u, CM3: it.u,
      });
    }
    const tendered = Math.ceil(total / 1000) * 1000 + 1000;
    await batchInsert(pool, "Tran1", ["VchCode", "VchType", "Date", "VchNo", "VchSeriesCode", "MasterCode1", "MasterCode2", "VchAmtBaseCur", "OrgVchAmtBaseCur", "CreatedBy", "CreationTime"], [{
      VchCode: vchCode, VchType: 9, Date: dateOnly, VchNo: vchNo, VchSeriesCode: SERIES.RETAIL_1,
      MasterCode1: cust.code, MasterCode2: 201, VchAmtBaseCur: total, OrgVchAmtBaseCur: total,
      CreatedBy: "KASUN", CreationTime: nowSql,
    }]);
    await batchInsert(pool, "Tran2", ["RecType", "VchCode", "MasterCode1", "MasterCode2", "SrNo", "VchType", "Date", "VchNo", "VchSeriesCode", "Value1", "Value3", "D1", "D2", "D4", "D5", "D9", "D10", "D18", "CM1", "CM2", "CM3"], t2Lines);
    await batchInsert(pool, "Tran2", ["RecType", "VchCode", "MasterCode1", "SrNo", "VchType", "Date", "VchNo", "VchSeriesCode", "Value1"], [
      { RecType: 1, VchCode: vchCode, MasterCode1: ACC.CASH_1, SrNo: 1, VchType: 9, Date: dateOnly, VchNo: vchNo, VchSeriesCode: SERIES.RETAIL_1, Value1: -total },
      { RecType: 1, VchCode: vchCode, MasterCode1: ACC.SALES, SrNo: 2, VchType: 9, Date: dateOnly, VchNo: vchNo, VchSeriesCode: SERIES.RETAIL_1, Value1: total },
    ]);
    await batchInsert(pool, "POSDet", ["VchCode", "CashAmt", "CashRecdAmt", "CashNarr", "CashAccCode"], [{
      VchCode: vchCode, CashAmt: total, CashRecdAmt: tendered, CashNarr: "Demo counter cash", CashAccCode: ACC.CASH_1,
    }]);
    await batchInsert(pool, "CheckList", ["Type", "Code", "Action", "ActionTime", "UserName", "ComputerName"], [{
      Type: 2, Code: vchCode, Action: 1, ActionTime: nowSql, UserName: "KASUN", ComputerName: "COUNTER-PC1",
    }]);
    console.log(`Added live demo sale ${vchNo} (VchCode ${vchCode}) for ${cust.name}: Total Rs. ${total.toLocaleString()}, Tendered Rs. ${tendered.toLocaleString()}, Balance Rs. ${(tendered - total).toLocaleString()}`);
  } finally {
    await pool.close();
  }
}

// ---------- Main Execution ----------

async function main() {
  if (ADD_LIVE_SALE) {
    await addOneLiveDemoSale();
    return;
  }
  if (SANDBOX_ONLY) {
    const ds = buildDemoDataset();
    const dir = seedIsolatedSandboxFolders(ds);
    console.log(`Populated isolated Demo Mode sandbox & baseline fixtures in:\n  ${dir}`);
    return;
  }

  console.log(`\n=== MKC Back Office Demo Seeder ===`);
  console.log(`Target Demo DB : ${TARGET_DB}`);
  console.log(`Protected Live : ${LIVE_DB} (100% untouched)`);
  console.log(`Date Span      : ${FY_START_ISO} -> ${TODAY_ISO}\n`);

  // Step 1: Create fresh isolated demo database via master (auto-falls back to Windows Auth if read-only SQL login lacks CREATE DATABASE)
  let effectiveForceAuth;
  const recreateDemoDb = async (pool) => {
    const dbEsc = TARGET_DB.replace(/]/g, "]]");
    const dbLit = TARGET_DB.replace(/'/g, "''");
    const existsRes = await pool.request().query(`SELECT database_id FROM sys.databases WHERE name = N'${dbLit}'`);
    if (existsRes.recordset.length > 0) {
      console.log(`Recreating existing demo database [${TARGET_DB}]...`);
      await pool.request().query(`
        ALTER DATABASE [${dbEsc}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
        DROP DATABASE [${dbEsc}];
      `);
    }
    console.log(`Creating isolated SQL Server database [${TARGET_DB}]...`);
    await pool.request().query(`CREATE DATABASE [${dbEsc}];`);
  };

  let masterPool;
  try {
    masterPool = await openPool("master");
    await recreateDemoDb(masterPool);
  } catch (err) {
    await masterPool?.close().catch(() => {});
    masterPool = null;
    const msg = String(err?.message || err);
    const configured = resolveConnectionParams();
    if (configured.auth === "sql" && process.platform === "win32" && /permission denied|Login failed|cannot open database/i.test(msg)) {
      console.log(`Configured SQL login (${configured.user || "read-only"}) lacks CREATE DATABASE rights — retrying with local Windows Authentication...`);
      effectiveForceAuth = "windows";
      masterPool = await openPool("master", "windows");
      await recreateDemoDb(masterPool);
    } else if (/permission denied/i.test(msg)) {
      console.error(
        `\nSQL login "${configured.user}" is read-only and cannot create databases.\nRun with an admin SQL login:\n  $env:DEMO_ADMIN_USER="sa"; $env:DEMO_ADMIN_PASSWORD="<sa-password>"; npm run demo:sandbox\nOr run "npm run demo:sandbox" directly on the Windows SQL Server PC.\n`,
      );
      throw err;
    } else {
      throw err;
    }
  } finally {
    await masterPool?.close().catch(() => {});
  }

  // Step 2: Create BUSY v21 schema + insert all demo data
  const demoPool = await openPool(TARGET_DB, effectiveForceAuth);
  try {
    console.log("Creating BUSY v21 tables & indexes...");
    await demoPool.request().query(SCHEMA_DDL);

    console.log("Generating realistic Sri Lankan agro-inputs & hardware dataset...");
    const ds = buildDemoDataset();

    console.log(`Inserting Master1 (${ds.master1.length}), MasterAddressInfo (${ds.addressInfo.length}), Folio1 (${ds.folio1.length}), Tran4 (${ds.tran4.length})...`);
    await batchInsert(demoPool, "Master1", ["Code", "MasterType", "Name", "NameSL", "Alias", "PrintName", "ParentGrp", "CM1", "CM2", "CM9", "D1", "D2", "D3", "D4", "D21", "DeactiveMaster", "BlockedMaster", "CreatedBy", "CreationTime", "ModifiedBy", "ModificationTime"], ds.master1.map((r) => ({
      NameSL: "", Alias: "", PrintName: r.Name, ParentGrp: 0, CM1: 0, CM2: 0, CM9: 0,
      D1: 0, D2: 0, D3: 0, D4: 0, D21: 0, DeactiveMaster: false, BlockedMaster: false,
      CreatedBy: "ADMIN", CreationTime: atTime(FY_START_ISO, 8, 0), ModifiedBy: "", ModificationTime: "1900-01-01 00:00:00",
      ...r,
    })));
    await batchInsert(demoPool, "MasterAddressInfo", ["MasterCode", "Address1", "Address2", "Mobile", "TelNo", "Email", "Contact", "WhatsAppNo"], ds.addressInfo.map((r) => ({
      Address1: "", Address2: "", Mobile: "", TelNo: "", Email: "", Contact: "", WhatsAppNo: "",
      ...r,
    })));
    await batchInsert(demoPool, "Folio1", ["MasterCode", "MasterType", "D1"], ds.folio1);
    await batchInsert(demoPool, "Tran4", ["SrNo", "MasterCode1", "MasterCode2", "D1", "D2", "D3", "RecType"], ds.tran4);

    console.log(`Inserting Tran1 (${ds.tran1.length}), Tran2 (${ds.tran2.length}), Tran3 (${ds.tran3.length}), POSDet (${ds.posDet.length})...`);
    await batchInsert(demoPool, "Tran1", ["VchCode", "VchType", "Date", "VchNo", "VchSeriesCode", "MasterCode1", "MasterCode2", "VchAmtBaseCur", "OrgVchAmtBaseCur", "CreatedBy", "CreationTime"], ds.tran1.map((r) => ({
      MasterCode2: 201, OrgVchAmtBaseCur: r.VchAmtBaseCur, CreatedBy: "ADMIN", CreationTime: r.Date,
      ...r,
    })));
    await batchInsert(demoPool, "Tran2", ["RecType", "VchCode", "MasterCode1", "MasterCode2", "SrNo", "VchType", "Date", "VchNo", "VchSeriesCode", "Value1", "Value2", "Value3", "ShortNar", "D1", "D2", "D4", "D5", "D9", "D10", "D18", "CM1", "CM2", "CM3"], ds.tran2.map((r) => ({
      MasterCode2: 0, Value2: 0, Value3: 0, ShortNar: "", D1: 0, D2: 0, D4: 0, D5: 0, D9: 0, D10: 0, D18: 0, CM1: 0, CM2: 0, CM3: 0,
      ...r,
    })));
    await batchInsert(demoPool, "Tran3", ["RefCode", "RecType", "Method", "VchCode", "VchType", "MasterCode1", "SrNo", "Date", "DueDate", "No", "Value1"], ds.tran3);
    await batchInsert(demoPool, "POSDet", ["VchCode", "CashAmt", "CashRecdAmt", "CCAmt1", "ChequeAmt", "CashNarr", "CCNarr1", "ChequeNarr", "CashAccCode", "CCAccCode1", "ChequeAccCode"], ds.posDet);

    console.log(`Inserting VchOtherInfo (${ds.vchOtherInfo.length}), CheckList (${ds.checkList.length}), DeletedInfo (${ds.deletedInfo.length}), DeletedMasters (${ds.deletedMasters.length}), EventLog (${ds.eventLog.length})...`);
    await batchInsert(demoPool, "VchOtherInfo", ["VchCode", "Narration1"], ds.vchOtherInfo);
    await batchInsert(demoPool, "CheckList", ["Type", "Code", "Action", "ActionTime", "UserName", "ComputerName"], ds.checkList);
    await batchInsert(demoPool, "DeletedInfo", ["Type", "VchMastType", "Identity", "DeletedBy", "DeletionTime", "OrgVchAmtBaseCur", "ModVchAmtBaseCur", "ComputerName"], ds.deletedInfo);
    await batchInsert(demoPool, "DeletedMasters", ["MasterType", "Name"], ds.deletedMasters);
    await batchInsert(demoPool, "EventLog", ["UID", "UserName", "Date", "WorkedOn", "Description", "ComputerName", "VersionNo", "S1", "SessionId"], ds.eventLog);

    // Quick double-entry sanity check
    const checkRes = await demoPool.request().query(`
      SELECT COUNT(*) AS unbalanced
      FROM (
        SELECT VchCode, ABS(SUM(Value1)) AS diff
        FROM dbo.Tran2 WHERE RecType = 1 GROUP BY VchCode HAVING ABS(SUM(Value1)) > 0.05
      ) x;
    `);
    console.log(`Double-entry check: ${checkRes.recordset[0].unbalanced} unbalanced vouchers (expected 0).`);

    // Auto-grant read-only access to mkc_webapp / configured web app SQL login so the web server can read BusyComp_Demo_2026
    await grantReadOnlyWebAppAccess(demoPool, TARGET_DB);

    // Always keep data/demo/ and data/demo/.baseline/ populated for per-session Super Admin Demo Mode approvals
    const sandboxDir = seedIsolatedSandboxFolders(ds);
    console.log(`Populated isolated Demo Mode sandbox & baseline fixtures in:\n  ${sandboxDir}`);

    // Step 3: Companion JSONs & Connection Switch
    if (DO_JSON || DO_SWITCH) {
      const { backupDir, backedUp, skippedAlreadyDemo } = backupExistingDataDir();
      if (skippedAlreadyDemo) {
        console.log(`\nAlready in demo mode — preserved original live backup at:\n  ${backupDir}`);
      } else {
        console.log(`\nBacked up ${backedUp.length} existing data/ files to:\n  ${backupDir}`);
      }
    }
    if (DO_JSON) {
      seedCompanionJsonFiles(ds);
      console.log("Seeded companion demo JSON files (demo logins, locations, routes, dispatches, quotes, CRM, cheques, POs, day-closes, price-monitor).");
      console.log(
        "\nDemo sign-in (shown once, saved nowhere; run the seeder again for new ones):\n" +
          `  admin  /  ${DEMO_PASSWORDS.admin}   (Super Administrator)\n` +
          `  staff  /  ${DEMO_PASSWORDS.staff}   (viewer)`,
      );
    }
    if (DO_SWITCH) {
      switchConnectionToDemo();
      console.log(`Switched active app connection (data/connection.json) to [${TARGET_DB}].`);
    }

    console.log(`\nDone! Demo database [${TARGET_DB}] is ready.`);
  } finally {
    await demoPool.close();
  }
}

main().catch((err) => {
  console.error("Demo seed failed:", err);
  process.exit(1);
});
