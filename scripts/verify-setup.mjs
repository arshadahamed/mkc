/**
 * Non-destructive, read-only pre-flight verifier for MKC Trade Center Back Office.
 * Usage:
 *   npm run verify              # checks Node, .env.local, deps, build, cloudflared, and read-only DB connectivity
 *   npm run verify -- --no-db   # skips SQL Server check (offline check)
 *
 * Strictly read-only: NEVER writes to SQL Server, NEVER prints passwords, tokens, or SESSION_SECRET.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

const root = process.cwd();
const skipDb = process.argv.includes("--no-db");

let failures = 0;
let warnings = 0;

function pass(label, detail = "") {
  console.log(`  [PASS] ${label}${detail ? ` — ${detail}` : ""}`);
}
function warn(label, detail = "") {
  warnings += 1;
  console.log(`  [WARN] ${label}${detail ? ` — ${detail}` : ""}`);
}
function fail(label, detail = "") {
  failures += 1;
  console.log(`  [FAIL] ${label}${detail ? ` — ${detail}` : ""}`);
}

function parseEnvFile(filePath) {
  const out = {};
  const text = fs.readFileSync(filePath, "utf8");
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim();
    out[k] = v;
  }
  return out;
}

console.log("\n======================================================================");
console.log("  MKC Trade Center Back Office — Production Verification (Read-Only)");
console.log("======================================================================\n");

// 1. Node.js version
const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor >= 20) {
  pass("Node.js runtime", `v${process.versions.node} (${process.platform}/${process.arch})`);
} else {
  fail("Node.js runtime", `v${process.versions.node} is too old — install Node.js 20 LTS or newer.`);
}

// 2. Environment file (.env.local)
const envPath = path.join(root, ".env.local");
let env = {};
if (!fs.existsSync(envPath)) {
  fail(".env.local", "Missing. Copy .env.example to .env.local and configure it.");
} else {
  env = parseEnvFile(envPath);
  pass(".env.local", "Found");

  const secret = env.SESSION_SECRET || "";
  if (secret.length >= 32 && !secret.startsWith("change-me")) {
    pass("SESSION_SECRET", `Configured (${secret.length} chars, value hidden)`);
  } else {
    fail("SESSION_SECRET", "Missing, placeholder, or shorter than 32 characters.");
  }

  const port = Number(env.APP_PORT || 3002);
  if (Number.isInteger(port) && port >= 1 && port <= 65535) {
    pass("APP_PORT", String(port));
  } else {
    fail("APP_PORT", `Invalid port "${env.APP_PORT}"`);
  }

  const localUrl = (env.LOCAL_APP_URL || `http://localhost:${port}`).replace(/\/+$/, "");
  const publicUrl = (env.PUBLIC_APP_URL || "https://busy.mkctc.cc").replace(/\/+$/, "");
  const dashPath = env.APP_DASHBOARD_PATH || "/dashboard";
  pass("Dashboard URLs", `Local: ${localUrl}${dashPath} | Public: ${publicUrl}${dashPath}`);

  if (env.TRUST_PROXY === "true") {
    pass("TRUST_PROXY", "true (Cloudflare Tunnel / reverse-proxy headers respected)");
  } else {
    warn("TRUST_PROXY", "false — set TRUST_PROXY=true when serving behind Cloudflare Tunnel.");
  }

  if (env.COOKIE_SECURE === "true") {
    pass("COOKIE_SECURE", "true (HTTPS-only __Host- cookies)");
  } else {
    warn("COOKIE_SECURE", "false (required if LAN HTTP IPs are used; set true for HTTPS-only deployments)");
  }
}

// 3. Dependencies & Production Build
const nextBin = path.join(root, "node_modules", "next", "dist", "bin", "next");
if (fs.existsSync(nextBin)) {
  pass("Dependencies", "node_modules installed");
} else {
  fail("Dependencies", "Missing node_modules. Run: npm ci");
}

const buildIdPath = path.join(root, ".next", "BUILD_ID");
if (fs.existsSync(buildIdPath)) {
  const buildId = fs.readFileSync(buildIdPath, "utf8").trim();
  const mtime = fs.statSync(buildIdPath).mtime.toISOString();
  pass("Production build (.next)", `BUILD_ID=${buildId} (built ${mtime})`);
} else {
  warn("Production build (.next)", "Not built yet — run `npm run build` (or start-app.ps1 builds automatically).");
}

// 4. Cloudflare Tunnel availability
let cloudflaredPath = null;
try {
  const out = execFileSync("where.exe", ["cloudflared"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  cloudflaredPath = out.split(/\r?\n/)[0]?.trim() || null;
} catch {
  for (const cand of ["C:\\Program Files (x86)\\cloudflared\\cloudflared.exe", "C:\\Program Files\\cloudflared\\cloudflared.exe"]) {
    if (fs.existsSync(cand)) {
      cloudflaredPath = cand;
      break;
    }
  }
}

if (cloudflaredPath) {
  pass("cloudflared binary", cloudflaredPath);
  const mode = (env.CLOUDFLARE_TUNNEL_MODE || "token").toLowerCase();
  const tName = env.CLOUDFLARE_TUNNEL_NAME || "busy";
  const cfDir = path.join(os.homedir(), ".cloudflared");
  if (mode === "config") {
    const cfgFile = env.CLOUDFLARE_CONFIG_FILE || path.join(cfDir, "config.yml");
    if (fs.existsSync(cfgFile)) pass("Cloudflare config", `${cfgFile} (mode=config, tunnel=${tName})`);
    else warn("Cloudflare config", `Missing ${cfgFile} — configure before launching tunnel.`);
  } else {
    const tokFile = env.CLOUDFLARE_TOKEN_FILE || path.join(cfDir, `${tName}.token`);
    if (fs.existsSync(tokFile)) {
      const size = fs.statSync(tokFile).size;
      if (size > 20) pass("Cloudflare token file", `${tokFile} (${size} bytes, contents hidden)`);
      else fail("Cloudflare token file", `${tokFile} looks empty.`);
    } else if (process.env.CLOUDFLARE_BUSY_TOKEN) {
      pass("Cloudflare token", "Provided via CLOUDFLARE_BUSY_TOKEN environment variable (hidden)");
    } else {
      warn("Cloudflare token", `Not found at ${tokFile} (required for public tunnel; /local-only still works).`);
    }
  }
} else {
  warn("cloudflared binary", "Not installed (public tunnel unavailable; local dashboard still works with /local-only).");
}

// 5. Read-only SQL Server connectivity test
if (skipDb) {
  warn("Database check", "Skipped (--no-db)");
} else if (fs.existsSync(envPath) && fs.existsSync(nextBin)) {
  const auth = (env.DB_AUTH || (env.DB_USER ? "sql" : "windows")).toLowerCase();
  const server = env.DB_SERVER || "localhost";
  const instance = env.DB_INSTANCE || "";
  const port = env.DB_PORT ? Number(env.DB_PORT) : null;
  const database = env.DB_NAME || "BusyComp0021_db12026";
  const driver = env.DB_ODBC_DRIVER || "ODBC Driver 18 for SQL Server";
  const encrypt = env.DB_ENCRYPT === "true";
  const trustCert = env.DB_TRUST_SERVER_CERTIFICATE !== "false";
  const legacyTls = env.DB_LEGACY_TLS === "true";

  const customConnFile = path.join(env.APP_DATA_DIR || path.join(root, "data"), "connection.json");
  if (fs.existsSync(customConnFile)) {
    pass("Connection override", "data/connection.json exists (Admin UI override active; verifying .env.local fallback below)");
  }

  let pool = null;
  try {
    if (auth === "windows") {
      const mssqlV8 = (await import("mssql/msnodesqlv8.js")).default;
      const addr = port ? `${server},${port}` : instance ? `${server}\\${instance}` : server;
      const modern = /ODBC Driver|Native Client/i.test(driver);
      let cs = `Driver={${driver}};Server=${addr};Database=${database};Trusted_Connection=yes;`;
      if (modern) cs += `Encrypt=${encrypt ? "yes" : "no"};TrustServerCertificate=${trustCert ? "yes" : "no"};`;
      pool = await new mssqlV8.ConnectionPool({
        server,
        connectionString: cs,
        connectionTimeout: 15_000,
        requestTimeout: 15_000,
        options: { trustedConnection: true, useUTC: true },
      }).connect();
    } else {
      const mssql = (await import("mssql")).default;
      pool = await new mssql.ConnectionPool({
        server,
        port: port ?? undefined,
        database,
        user: env.DB_USER || "",
        password: env.DB_PASSWORD || "",
        connectionTimeout: 15_000,
        requestTimeout: 15_000,
        options: {
          instanceName: port ? undefined : instance || undefined,
          encrypt,
          trustServerCertificate: trustCert,
          useUTC: true,
          ...(legacyTls ? { cryptoCredentialsDetails: { minVersion: "TLSv1", ciphers: "DEFAULT@SECLEVEL=0" } } : {}),
        },
      }).connect();
    }

    const r = await pool
      .request()
      .query(
        "SET NOCOUNT ON; SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; " +
          "SELECT @@SERVERNAME AS srv, DB_NAME() AS db, SUSER_SNAME() AS login, " +
          "(SELECT COUNT(*) FROM dbo.Tran1 WITH (NOLOCK)) AS vouchers, " +
          "(SELECT CONVERT(char(10), MAX(Date), 23) FROM dbo.Tran1 WITH (NOLOCK)) AS lastVoucher;",
      );
    const row = r.recordset?.[0];
    pass(
      "SQL Server read-only check",
      `Connected to ${row.srv} / ${row.db} as ${row.login} (${Number(row.vouchers).toLocaleString("en-US")} vouchers, latest ${row.lastVoucher ?? "none"})`,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    fail("SQL Server read-only check", `${msg} (server=${server}, db=${database}, auth=${auth})`);
  } finally {
    await pool?.close().catch(() => undefined);
  }
}

console.log("\n----------------------------------------------------------------------");
console.log(`  Summary: ${failures} failed, ${warnings} warning(s)`);
console.log("----------------------------------------------------------------------\n");

process.exit(failures > 0 ? 1 : 0);
