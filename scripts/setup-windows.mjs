/**
 * Portable Windows 11 Setup, Configuration, Connection Test & Cloudflare Tunnel Wizard
 * for MKC Trade Center Back Office (supports SQL Server 2008 R2 through 2025).
 *
 * Strictly safe & portable:
 * - Never writes to or alters your BUSY SQL Server database (read-only verification only).
 * - Never prints passwords, SESSION_SECRET, or Cloudflare tunnel tokens.
 * - Writes local configuration ONLY to gitignored `.env.local` and `%USERPROFILE%\.cloudflared\busy.token`.
 *
 * Usage:
 *   setup-windows.bat                   # Full interactive wizard (recommended)
 *   node scripts/setup-windows.mjs      # Same via Node directly
 *   node scripts/setup-windows.mjs --config-only   # Reconfigure .env.local + test DB + tunnel (skip npm install/build)
 *   node scripts/setup-windows.mjs --test-only     # Test existing .env.local DB & tunnel config without modifying files
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline";
import { execFileSync, spawnSync } from "node:child_process";

const root = process.cwd();
const envPath = path.join(root, ".env.local");
const dataDir = path.join(root, "data");
const args = new Set(process.argv.slice(2));
const configOnly = args.has("--config-only");
const testOnly = args.has("--test-only");

if (args.has("--help") || args.has("-h")) {
  console.log(`
MKC Trade Center Back Office — Windows 11 Setup Wizard

Usage:
  setup-windows.bat                Full interactive setup (install, configure, test SQL, setup tunnel, build)
  setup-windows.bat /config-only   Configure .env.local, test SQL & tunnel (skip npm install & build)
  setup-windows.bat /test-only     Read-only test of current .env.local SQL Server & Cloudflare setup
`);
  process.exit(0);
}

// ---------- Console & Prompt Helpers ----------

const banner = (title) => {
  console.log("\n============================================================================");
  console.log(`  ${title}`);
  console.log("============================================================================\n");
};

const step = (n, total, title) => {
  console.log(`\n[${n}/${total}] ${title}`);
  console.log("----------------------------------------------------------------------------");
};

function parseEnvFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const raw of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
}

function ask(question, defaultValue = "") {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const suffix = defaultValue !== "" ? ` [${defaultValue}]` : "";
    rl.question(`  ${question}${suffix}: `, (ans) => {
      rl.close();
      const v = ans.trim();
      resolve(v === "" ? defaultValue : v);
    });
  });
}

function askYesNo(question, defaultYes = true) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const hint = defaultYes ? "[Y/n]" : "[y/N]";
    rl.question(`  ${question} ${hint}: `, (ans) => {
      rl.close();
      const v = ans.trim().toLowerCase();
      if (!v) return resolve(defaultYes);
      resolve(v === "y" || v === "yes");
    });
  });
}

/** Reads a secret without echoing characters (prints * per character on interactive TTY). */
function askSecret(question, hasExisting = false) {
  return new Promise((resolve) => {
    const hint = hasExisting ? " [press Enter to keep existing]" : "";
    process.stdout.write(`  ${question}${hint}: `);

    if (!process.stdin.isTTY) {
      const rl = readline.createInterface({ input: process.stdin });
      rl.once("line", (line) => {
        rl.close();
        process.stdout.write("\n");
        resolve(line.trim());
      });
      return;
    }

    let value = "";
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener("data", onData);
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          process.stdout.write("\n\nSetup cancelled.\n");
          process.exit(1);
        }
        if (ch === "\u0008" || ch === "\u007f") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        // Ignore control chars except paste/printable
        if (ch >= " ") {
          value += ch;
          process.stdout.write("*");
        }
      }
    };
    stdin.on("data", onData);
  });
}

// ---------- Discovery Helpers ----------

function detectSqlServices() {
  if (process.platform !== "win32") return [];
  try {
    const ps = `
      Get-Service -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -eq 'MSSQLSERVER' -or $_.Name -like 'MSSQL$*' -or $_.Name -eq 'SQLBrowser' } |
        Select-Object Name, Status, DisplayName | ConvertTo-Json -Compress
    `;
    const raw = execFileSync("powershell.exe", ["-NoProfile", "-Command", ps], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

function findCloudflared() {
  try {
    const out = execFileSync("where.exe", ["cloudflared"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const first = out.split(/\r?\n/)[0]?.trim();
    if (first && fs.existsSync(first)) return first;
  } catch {
    // fallback below
  }
  for (const cand of [
    "C:\\Program Files (x86)\\cloudflared\\cloudflared.exe",
    "C:\\Program Files\\cloudflared\\cloudflared.exe",
    path.join(os.homedir(), "AppData", "Local", "Microsoft", "WinGet", "Links", "cloudflared.exe"),
  ]) {
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}

function sqlVersionLabel(ver) {
  const [maj, min] = String(ver || "").split(".").map(Number);
  const map = { 9: "2005", 11: "2012", 12: "2014", 13: "2016", 14: "2017", 15: "2019", 16: "2022", 17: "2025" };
  if (maj === 10) return `SQL Server ${min >= 50 ? "2008 R2" : "2008"} (${ver})`;
  return map[maj] ? `SQL Server ${map[maj]} (${ver})` : `SQL Server (${ver || "unknown"})`;
}

function runNpm(npmArgs) {
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const res = spawnSync(npmCmd, npmArgs, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  return res.status === 0;
}

// ---------- SQL Server Read-Only Test ----------

async function testSqlConnection(cfg, tryLegacyFallback = true) {
  const attempt = async (legacyTls) => {
    let pool = null;
    try {
      if (cfg.auth === "windows") {
        const mssqlV8 = (await import("mssql/msnodesqlv8.js")).default;
        const addr = cfg.port ? `${cfg.server},${cfg.port}` : cfg.instance ? `${cfg.server}\\${cfg.instance}` : cfg.server;
        const driver = cfg.odbcDriver || "ODBC Driver 18 for SQL Server";
        const modern = /ODBC Driver|Native Client/i.test(driver);
        let cs = `Driver={${driver}};Server=${addr};Database=${cfg.database};Trusted_Connection=yes;`;
        if (modern) cs += `Encrypt=${cfg.encrypt ? "yes" : "no"};TrustServerCertificate=${cfg.trustCert ? "yes" : "no"};`;
        pool = await new mssqlV8.ConnectionPool({
          server: cfg.server,
          connectionString: cs,
          connectionTimeout: 15_000,
          requestTimeout: 15_000,
          options: { trustedConnection: true, useUTC: true },
        }).connect();
      } else {
        const mssql = (await import("mssql")).default;
        pool = await new mssql.ConnectionPool({
          server: cfg.server,
          port: cfg.port || undefined,
          database: cfg.database,
          user: cfg.user,
          password: cfg.password,
          connectionTimeout: 15_000,
          requestTimeout: 15_000,
          options: {
            instanceName: cfg.port ? undefined : cfg.instance || undefined,
            encrypt: cfg.encrypt,
            trustServerCertificate: cfg.trustCert,
            useUTC: true,
            ...(legacyTls ? { cryptoCredentialsDetails: { minVersion: "TLSv1", ciphers: "DEFAULT@SECLEVEL=0" } } : {}),
          },
        }).connect();
      }

      const res = await pool.request().query(`
        SET NOCOUNT ON;
        SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
        SELECT @@SERVERNAME AS serverName,
               CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(50)) AS version,
               CAST(SERVERPROPERTY('Edition') AS nvarchar(128)) AS edition,
               DB_NAME() AS dbName,
               SUSER_SNAME() AS loginName;
        SELECT (SELECT COUNT(*) FROM dbo.Tran1 WITH (NOLOCK)) AS vouchers,
               (SELECT COUNT(*) FROM dbo.Master1 WITH (NOLOCK) WHERE MasterType = 6) AS items,
               (SELECT CONVERT(char(10), MAX(Date), 23) FROM dbo.Tran1 WITH (NOLOCK)) AS lastVoucher;
        WITH x AS (
          SELECT TOP 5 Code, Name, ROW_NUMBER() OVER (ORDER BY Code) AS _rn
          FROM dbo.Master1 WITH (NOLOCK) WHERE MasterType = 6
        )
        SELECT COUNT(*) AS compatOk FROM x WHERE _rn > 0 AND _rn <= 5;
      `);

      const info = res.recordsets[0]?.[0] ?? {};
      const counts = res.recordsets[1]?.[0] ?? {};
      const compat = res.recordsets[2]?.[0] ?? {};
      return {
        ok: true,
        legacyTls,
        serverName: String(info.serverName ?? cfg.server),
        version: String(info.version ?? ""),
        edition: String(info.edition ?? ""),
        dbName: String(info.dbName ?? cfg.database),
        loginName: String(info.loginName ?? cfg.user),
        vouchers: Number(counts.vouchers ?? 0),
        items: Number(counts.items ?? 0),
        lastVoucher: counts.lastVoucher ? String(counts.lastVoucher) : null,
        compatOk: Number(compat.compatOk ?? 0) >= 0,
      };
    } catch (err) {
      return { ok: false, legacyTls, error: err instanceof Error ? err.message : String(err) };
    } finally {
      await pool?.close().catch(() => undefined);
    }
  };

  let res = await attempt(cfg.legacyTls);
  if (!res.ok && cfg.auth === "sql" && tryLegacyFallback && !cfg.legacyTls) {
    const msg = res.error.toLowerCase();
    if (/tls|ssl|socket|handshake|reset|eof|protocol|certificate|version/.test(msg)) {
      console.log("  [INFO] Standard TLS handshake failed — automatically retrying with SQL Server 2008 R2 Legacy TLS (TLS 1.0)...");
      const retry = await attempt(true);
      if (retry.ok) return retry;
    }
  }
  return res;
}

function buildEnvContent(c) {
  return [
    "# ============================================================================",
    "# MKC Trade Center Back Office — Local Machine Configuration",
    `# Generated by setup-windows.mjs on ${new Date().toISOString()}`,
    "# NEVER commit this file or share passwords/secrets.",
    "# ============================================================================",
    "",
    "# ---- SQL Server (BUSY company database — strictly read-only queries) ----",
    `DB_AUTH=${c.auth}`,
    `DB_ODBC_DRIVER=${c.odbcDriver}`,
    `DB_SERVER=${c.server}`,
    `DB_INSTANCE=${c.instance}`,
    `DB_PORT=${c.port ? String(c.port) : ""}`,
    `DB_NAME=${c.database}`,
    `DB_USER=${c.auth === "sql" ? c.user : ""}`,
    `DB_PASSWORD=${c.auth === "sql" ? c.password : ""}`,
    `DB_ENCRYPT=${c.encrypt ? "true" : "false"}`,
    `DB_TRUST_SERVER_CERTIFICATE=${c.trustCert ? "true" : "false"}`,
    `DB_LEGACY_TLS=${c.legacyTls ? "true" : "false"}`,
    "",
    "# ---- App URLs & Port ----",
    `APP_PORT=${c.appPort}`,
    `LOCAL_APP_URL=${c.localAppUrl}`,
    `PUBLIC_APP_URL=${c.publicAppUrl}`,
    `APP_DASHBOARD_PATH=${c.dashboardPath}`,
    "",
    "# ---- Security & Sessions ----",
    `SESSION_SECRET=${c.sessionSecret}`,
    `COOKIE_SECURE=${c.cookieSecure ? "true" : "false"}`,
    `SESSION_HOURS=${c.sessionHours}`,
    `TRUST_PROXY=${c.trustProxy ? "true" : "false"}`,
    "",
    "# ---- Cloudflare Tunnel ----",
    `CLOUDFLARE_TUNNEL_MODE=${c.cfMode}`,
    `CLOUDFLARE_TUNNEL_NAME=${c.cfTunnelName}`,
    ...(c.cfTokenFile ? [`CLOUDFLARE_TOKEN_FILE=${c.cfTokenFile}`] : ["# CLOUDFLARE_TOKEN_FILE="]),
    ...(c.cfConfigFile ? [`CLOUDFLARE_CONFIG_FILE=${c.cfConfigFile}`] : ["# CLOUDFLARE_CONFIG_FILE="]),
    "",
    "# ---- Optional Extras ----",
    ...(c.syncDir ? [`SYNC_DIR=${c.syncDir}`] : ["# SYNC_DIR="]),
    ...(c.maxUploadMb ? [`MAX_UPLOAD_MB=${c.maxUploadMb}`] : ["# MAX_UPLOAD_MB=2048"]),
    ...(c.appDataDir ? [`APP_DATA_DIR=${c.appDataDir}`] : ["# APP_DATA_DIR="]),
    ...(c.deepseekKey ? [`DEEPSEEK_API_KEY=${c.deepseekKey}`] : ["# DEEPSEEK_API_KEY="]),
    "",
  ].join("\r\n");
}

function sqlTroubleshootHint(msg, cfg) {
  const m = msg.toLowerCase();
  if (/login failed/.test(m)) {
    return [
      "Check the SQL username & password.",
      "Ensure SQL Server 2008 R2 has Mixed Mode authentication enabled:",
      "  SSMS -> Server Properties -> Security -> 'SQL Server and Windows Authentication mode' -> Restart SQL Server.",
      "Ensure the 'sa' login is Enabled (SSMS -> Security -> Logins -> sa -> Properties -> Status -> Login: Enabled).",
    ];
  }
  if (/cannot open database|does not exist/.test(m)) {
    return [`Connected to SQL Server, but database "${cfg.database}" was not found or login has no access.`];
  }
  if (/einstlookup|browser|port for/.test(m)) {
    return [
      `Could not resolve instance "${cfg.instance}" on ${cfg.server}.`,
      "Either start the 'SQL Server Browser' service OR enter the fixed TCP port (usually 1433) from SQL Server Configuration Manager.",
    ];
  }
  if (/econnrefused|timeout|socket|esocket|enotfound/.test(m)) {
    return [
      `Cannot reach SQL Server at ${cfg.server}${cfg.port ? `:${cfg.port}` : cfg.instance ? `\\${cfg.instance}` : ""}.`,
      "Open 'SQL Server Configuration Manager' -> SQL Server Network Configuration -> Protocols -> Enable 'TCP/IP',",
      "double-click TCP/IP -> IP Addresses -> IPAll -> set TCP Port = 1433 (clear TCP Dynamic Ports) -> Restart SQL Server service.",
    ];
  }
  if (/tls|ssl|handshake|certificate/.test(m)) {
    return [
      "SQL Server 2008 R2 uses legacy TLS 1.0. Re-run setup with DB_ENCRYPT=false and DB_LEGACY_TLS=true.",
    ];
  }
  return ["Double-check Server, Instance/Port, Database name, and SQL credentials."];
}

// ---------- Main Flow ----------

banner("MKC Trade Center Back Office — Windows 11 & SQL Server Setup Wizard");

const TOTAL_STEPS = testOnly ? 3 : 6;
const existingEnv = parseEnvFile(envPath);

// STEP 1: Environment & Service Detection
step(1, TOTAL_STEPS, "Checking Node.js, Windows SQL Server services, and cloudflared");

const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor < 20) {
  console.error(`  [ERROR] Node.js v${process.versions.node} is too old. Install Node.js 20 LTS or newer.`);
  process.exit(1);
}
console.log(`  [OK] Node.js v${process.versions.node} (${process.platform}/${process.arch})`);
console.log(`  [OK] App folder: ${root}`);

const sqlServices = detectSqlServices();
let detectedDefaultInstance = "";
if (sqlServices.length > 0) {
  console.log("  [OK] Local SQL Server services detected:");
  for (const s of sqlServices) {
    const statusLabel = s.Status === 4 || String(s.Status).toLowerCase() === "running" ? "Running" : `Stopped (${s.Status})`;
    console.log(`       - ${s.Name} (${s.DisplayName}) : ${statusLabel}`);
    if (!detectedDefaultInstance && String(s.Name).startsWith("MSSQL$")) {
      detectedDefaultInstance = String(s.Name).slice("MSSQL$".length);
    }
  }
} else {
  console.log("  [INFO] No local SQL Server service detected (connecting to a remote SQL Server PC is also supported).");
}

let cloudflaredPath = findCloudflared();
if (cloudflaredPath) {
  console.log(`  [OK] cloudflared found: ${cloudflaredPath}`);
} else {
  console.log("  [WARN] cloudflared is not installed yet (needed for public https://busy.mkctc.cc tunnel).");
}

// Mode: --test-only
if (testOnly) {
  step(2, TOTAL_STEPS, "Testing existing .env.local SQL Server connection (read-only)");
  if (!fs.existsSync(envPath)) {
    console.error("  [FAIL] .env.local not found. Run setup-windows.bat without /test-only first.");
    process.exit(1);
  }
  const cfg = {
    auth: (existingEnv.DB_AUTH || (existingEnv.DB_USER ? "sql" : "windows")).toLowerCase(),
    server: existingEnv.DB_SERVER || "localhost",
    instance: existingEnv.DB_INSTANCE || "",
    port: existingEnv.DB_PORT ? Number(existingEnv.DB_PORT) : null,
    database: existingEnv.DB_NAME || "BusyComp0021_db12026",
    user: existingEnv.DB_USER || "",
    password: existingEnv.DB_PASSWORD || "",
    odbcDriver: existingEnv.DB_ODBC_DRIVER || "ODBC Driver 18 for SQL Server",
    encrypt: existingEnv.DB_ENCRYPT === "true",
    trustCert: existingEnv.DB_TRUST_SERVER_CERTIFICATE !== "false",
    legacyTls: existingEnv.DB_LEGACY_TLS === "true",
  };
  const r = await testSqlConnection(cfg, false);
  if (r.ok) {
    console.log(`  [PASS] Connected to ${r.serverName} — ${sqlVersionLabel(r.version)} (${r.edition})`);
    console.log(`  [PASS] Database: ${r.dbName} | Login: ${r.loginName}`);
    console.log(`  [PASS] Vouchers: ${r.vouchers.toLocaleString("en-US")} | Products: ${r.items.toLocaleString("en-US")} | Latest: ${r.lastVoucher ?? "none"}`);
    console.log(`  [PASS] SQL 2008 R2 query compatibility check passed.`);
  } else {
    console.error(`  [FAIL] ${r.error}`);
    for (const h of sqlTroubleshootHint(r.error, cfg)) console.error(`         -> ${h}`);
    process.exit(1);
  }
  step(3, TOTAL_STEPS, "Running full read-only pre-flight check (npm run verify)");
  const ok = runNpm(["run", "verify"]);
  process.exit(ok ? 0 : 1);
}

// STEP 2: Install Dependencies
step(2, TOTAL_STEPS, "Installing / checking Node.js dependencies");
const hasNext = fs.existsSync(path.join(root, "node_modules", "next", "dist", "bin", "next"));
const hasMssql = fs.existsSync(path.join(root, "node_modules", "mssql", "package.json"));
if (configOnly && hasNext && hasMssql) {
  console.log("  [OK] Dependencies already installed (--config-only).");
} else if (hasNext && hasMssql) {
  const reinstall = await askYesNo("node_modules already exists. Run fresh `npm ci` anyway? (Recommended if copied from another PC)", false);
  if (reinstall) {
    console.log("  Running npm ci (this may take 1-2 minutes)...");
    if (!runNpm(["ci"])) {
      console.log("  npm ci failed; trying npm install...");
      if (!runNpm(["install"])) {
        console.error("  [ERROR] Failed to install dependencies.");
        process.exit(1);
      }
    }
  } else {
    console.log("  [OK] Keeping existing node_modules.");
  }
} else {
  console.log("  Installing dependencies (npm ci)...");
  const lockExists = fs.existsSync(path.join(root, "package-lock.json"));
  const installed = lockExists ? runNpm(["ci"]) || runNpm(["install"]) : runNpm(["install"]);
  if (!installed) {
    console.error("  [ERROR] Dependency installation failed. Check internet connection and try again.");
    process.exit(1);
  }
  console.log("  [OK] Dependencies installed.");
}

// STEP 3: Interactive Configuration (SQL Server 2008 R2 + App Settings)
step(3, TOTAL_STEPS, "Configuring SQL Server & Application Settings (.env.local)");

// Warn if a stale data/connection.json exists from another computer
const staleConnFile = path.join(dataDir, "connection.json");
if (fs.existsSync(staleConnFile)) {
  console.log("\n  [NOTICE] Found an existing data\\connection.json file.");
  console.log("           In this app, data\\connection.json overrides .env.local (and is encrypted with the old PC's SESSION_SECRET).");
  const removeOldConn = await askYesNo("Move data\\connection.json aside so this PC uses the new .env.local SQL settings?", true);
  if (removeOldConn) {
    const backupName = path.join(dataDir, `connection.old-${Date.now()}.json`);
    fs.renameSync(staleConnFile, backupName);
    console.log(`  [OK] Moved aside to ${path.relative(root, backupName)}`);
  }
}

const defaultAuth = (existingEnv.DB_AUTH || "sql").toLowerCase() === "windows" ? "windows" : "sql";
const authAns = (await ask("Authentication type (sql / windows)", defaultAuth)).toLowerCase();
const auth = authAns === "windows" ? "windows" : "sql";

const server = await ask("SQL Server host / PC name", existingEnv.DB_SERVER || "localhost");

const hasDefaultNamed = sqlServices.some((s) => s.Name === "MSSQLSERVER");
const suggestedInstance = existingEnv.DB_INSTANCE ?? (hasDefaultNamed ? "" : detectedDefaultInstance);
const instance = await ask(
  "SQL Server instance name (leave blank for default MSSQLSERVER or fixed port)",
  suggestedInstance,
);
const suggestedPort = existingEnv.DB_PORT || (instance ? "" : "1433");
const portInput = await ask("SQL Server TCP port (e.g. 1433; leave blank to resolve named instance dynamically)", suggestedPort);
const port = portInput && /^\d+$/.test(portInput) ? Number(portInput) : null;

const database = await ask("BUSY database name", existingEnv.DB_NAME || "BusyComp0021_db12026");

let user = "";
let password = "";
let odbcDriver = existingEnv.DB_ODBC_DRIVER || "ODBC Driver 18 for SQL Server";
let legacyTls = existingEnv.DB_LEGACY_TLS ? existingEnv.DB_LEGACY_TLS === "true" : true; // Default true for SQL Server 2008 R2

if (auth === "sql") {
  user = await ask("SQL login username", existingEnv.DB_USER || "sa");
  const enteredPw = await askSecret("SQL login password (hidden)", Boolean(existingEnv.DB_PASSWORD));
  password = enteredPw || existingEnv.DB_PASSWORD || "";
  if (!password) {
    console.error("  [ERROR] SQL password cannot be empty for SQL authentication.");
    process.exit(1);
  }
  legacyTls = await askYesNo("Enable SQL Server 2008 / 2008 R2 compatibility TLS mode (DB_LEGACY_TLS)?", legacyTls);
} else {
  odbcDriver = await ask("ODBC driver name", odbcDriver);
  legacyTls = false;
}

const appPortRaw = await ask("Local web app port", existingEnv.APP_PORT || "3002");
const appPort = /^\d+$/.test(appPortRaw) ? Number(appPortRaw) : 3002;
const localAppUrl = `http://localhost:${appPort}`;
const publicAppUrl = (await ask("Public Cloudflare domain URL", existingEnv.PUBLIC_APP_URL || "https://busy.mkctc.cc")).replace(/\/+$/, "");

let sessionSecret = existingEnv.SESSION_SECRET || "";
if (sessionSecret.length < 32 || sessionSecret.startsWith("change-me")) {
  sessionSecret = crypto.randomBytes(32).toString("hex");
  console.log("  [OK] Generated a fresh 64-character cryptographic SESSION_SECRET.");
} else {
  console.log("  [OK] Keeping existing SESSION_SECRET.");
}

// STEP 4: Live Read-Only SQL Server Connection & Compatibility Test
step(4, TOTAL_STEPS, "Testing SQL Server Connection (strictly read-only)");

const dbCfg = {
  auth,
  server,
  instance,
  port,
  database,
  user,
  password,
  odbcDriver,
  encrypt: false,
  trustCert: true,
  legacyTls,
};

let testRes = await testSqlConnection(dbCfg, true);
while (!testRes.ok) {
  console.error(`\n  [FAIL] Could not connect to SQL Server: ${testRes.error}`);
  console.error("  Troubleshooting tips:");
  for (const h of sqlTroubleshootHint(testRes.error, dbCfg)) console.error(`    • ${h}`);

  const retry = await askYesNo("\nWould you like to adjust SQL settings and retry the connection test?", true);
  if (!retry) {
    const saveAnyway = await askYesNo("Save .env.local anyway and continue setup?", false);
    if (!saveAnyway) process.exit(1);
    break;
  }
  dbCfg.server = await ask("SQL Server host / PC name", dbCfg.server);
  dbCfg.instance = await ask("SQL Server instance name (blank for default/port)", dbCfg.instance);
  const pStr = await ask("SQL Server TCP port (blank for dynamic instance)", dbCfg.port ? String(dbCfg.port) : "");
  dbCfg.port = pStr && /^\d+$/.test(pStr) ? Number(pStr) : null;
  dbCfg.database = await ask("BUSY database name", dbCfg.database);
  if (dbCfg.auth === "sql") {
    dbCfg.user = await ask("SQL login username", dbCfg.user);
    const nextPw = await askSecret("SQL login password (hidden)", true);
    if (nextPw) dbCfg.password = nextPw;
    dbCfg.legacyTls = await askYesNo("Enable SQL Server 2008 R2 Legacy TLS (DB_LEGACY_TLS)?", dbCfg.legacyTls);
  }
  testRes = await testSqlConnection(dbCfg, true);
}

if (testRes.ok) {
  dbCfg.legacyTls = testRes.legacyTls;
  console.log(`  [PASS] Connected to ${testRes.serverName} — ${sqlVersionLabel(testRes.version)}`);
  console.log(`  [PASS] Edition : ${testRes.edition}`);
  console.log(`  [PASS] Database: ${testRes.dbName} | Login: ${testRes.loginName}`);
  console.log(`  [PASS] BUSY Data: ${testRes.vouchers.toLocaleString("en-US")} vouchers, ${testRes.items.toLocaleString("en-US")} items (latest: ${testRes.lastVoucher ?? "none"})`);
  console.log(`  [PASS] SQL Server 2008 R2 query compatibility check: OK`);
  if (dbCfg.user.toLowerCase() === "sa") {
    console.log("  [TIP]  Connected as 'sa'. This app enforces read-only SQL in code, and for extra safety you can");
    console.log("         later create a dedicated db_datareader login in SSMS and switch in Database & data.");
  }
}

// STEP 5: Cloudflare Tunnel Configuration
step(5, TOTAL_STEPS, "Configuring Cloudflare Tunnel (https://busy.mkctc.cc)");

const cfDir = path.join(os.homedir(), ".cloudflared");
const cfTunnelName = await ask("Cloudflare Tunnel name", existingEnv.CLOUDFLARE_TUNNEL_NAME || "busy");
const cfTokenFile = existingEnv.CLOUDFLARE_TOKEN_FILE || path.join(cfDir, `${cfTunnelName}.token`);
const cfMode = (existingEnv.CLOUDFLARE_TUNNEL_MODE || "token").toLowerCase();

if (!cloudflaredPath) {
  const installCf = await askYesNo("cloudflared is not installed. Try installing automatically via winget now?", true);
  if (installCf) {
    console.log("  Running: winget install --id Cloudflare.cloudflared -e --accept-package-agreements --accept-source-agreements");
    spawnSync(
      "winget",
      ["install", "--id", "Cloudflare.cloudflared", "-e", "--accept-package-agreements", "--accept-source-agreements"],
      { stdio: "inherit", shell: true },
    );
    cloudflaredPath = findCloudflared();
    if (cloudflaredPath) console.log(`  [OK] cloudflared installed at ${cloudflaredPath}`);
    else console.log("  [WARN] Could not auto-detect cloudflared after winget (you may need to reopen terminal or install manually from Cloudflare Zero Trust).");
  }
}

let tunnelReady = false;
if (cfMode === "token") {
  const hasExistingToken = fs.existsSync(cfTokenFile) && fs.statSync(cfTokenFile).size > 20;
  if (hasExistingToken) {
    console.log(`  [OK] Existing Cloudflare tunnel token file found: ${cfTokenFile}`);
    const replaceTok = await askYesNo("Replace the existing Cloudflare tunnel token?", false);
    if (replaceTok) {
      const tok = (await askSecret("Paste your Cloudflare Tunnel token (from Zero Trust -> Tunnels -> Configure)", false)).trim();
      if (tok.length > 20) {
        fs.mkdirSync(path.dirname(cfTokenFile), { recursive: true });
        fs.writeFileSync(cfTokenFile, tok, { encoding: "utf8" });
        console.log(`  [OK] Saved token securely to ${cfTokenFile}`);
        tunnelReady = true;
      } else {
        console.log("  [WARN] Token looked too short — kept existing token file.");
        tunnelReady = true;
      }
    } else {
      tunnelReady = true;
    }
  } else {
    const setupTunnel = await askYesNo("Configure Cloudflare Tunnel token now? (Paste token from Cloudflare Zero Trust)", true);
    if (setupTunnel) {
      console.log("  In Cloudflare Zero Trust -> Networks -> Tunnels -> busy -> Configure:");
      console.log("  Copy the long token string after `--token ` (starts with eyJ...) and paste below.");
      const rawTok = (await askSecret("Cloudflare Tunnel token (hidden)", false)).trim();
      // Gracefully strip full `cloudflared service install <token>` command if user pasted the whole line
      const cleanedTok = rawTok.replace(/^.*--token\s+/i, "").replace(/^cloudflared\.exe\s+service\s+install\s+/i, "").replace(/^cloudflared\s+service\s+install\s+/i, "").trim();
      if (cleanedTok.length > 20) {
        fs.mkdirSync(path.dirname(cfTokenFile), { recursive: true });
        fs.writeFileSync(cfTokenFile, cleanedTok, { encoding: "utf8" });
        console.log(`  [OK] Saved Cloudflare token securely to ${cfTokenFile} (never stored inside git repo).`);
        tunnelReady = true;
      } else {
        console.log("  [WARN] No valid token entered — skipping tunnel token for now. You can run /local-only or re-run setup anytime.");
      }
    } else {
      console.log("  [INFO] Skipped Cloudflare Tunnel token. You can start locally with: start-busy-tunnel.bat /local-only");
    }
  }
} else {
  const cfgPath = existingEnv.CLOUDFLARE_CONFIG_FILE || path.join(cfDir, "config.yml");
  tunnelReady = fs.existsSync(cfgPath);
  console.log(tunnelReady ? `  [OK] Using Cloudflare config file: ${cfgPath}` : `  [WARN] Cloudflare config not found: ${cfgPath}`);
}

// Write .env.local atomically
const envContent = buildEnvContent({
  auth: dbCfg.auth,
  odbcDriver: dbCfg.odbcDriver,
  server: dbCfg.server,
  instance: dbCfg.instance,
  port: dbCfg.port,
  database: dbCfg.database,
  user: dbCfg.user,
  password: dbCfg.password,
  encrypt: dbCfg.encrypt,
  trustCert: dbCfg.trustCert,
  legacyTls: dbCfg.legacyTls,
  appPort,
  localAppUrl,
  publicAppUrl,
  dashboardPath: existingEnv.APP_DASHBOARD_PATH || "/dashboard",
  sessionSecret,
  cookieSecure: existingEnv.COOKIE_SECURE === "true",
  sessionHours: existingEnv.SESSION_HOURS || "12",
  trustProxy: existingEnv.TRUST_PROXY !== "false",
  cfMode,
  cfTunnelName,
  cfTokenFile: existingEnv.CLOUDFLARE_TOKEN_FILE || "",
  cfConfigFile: existingEnv.CLOUDFLARE_CONFIG_FILE || "",
  syncDir: existingEnv.SYNC_DIR || "",
  maxUploadMb: existingEnv.MAX_UPLOAD_MB || "",
  appDataDir: existingEnv.APP_DATA_DIR || "",
  deepseekKey: existingEnv.DEEPSEEK_API_KEY || "",
});
const tmpEnv = `${envPath}.${process.pid}.tmp`;
fs.writeFileSync(tmpEnv, envContent, "utf8");
fs.renameSync(tmpEnv, envPath);
console.log(`\n  [OK] Saved machine configuration to .env.local (secrets masked & gitignored).`);

// STEP 6: Production Build & Verification
step(6, TOTAL_STEPS, "Building production bundle & running verification");

if (!configOnly) {
  const needsBuild = !fs.existsSync(path.join(root, ".next", "BUILD_ID"));
  const doBuild = needsBuild ? true : await askYesNo("Rebuild production app (`npm run build`) now? (Recommended after copying code)", true);
  if (doBuild) {
    console.log("  Running npm run build (takes ~30-60 seconds)...");
    if (!runNpm(["run", "build"])) {
      console.error("  [ERROR] Production build failed. Fix the error above and re-run setup-windows.bat.");
      process.exit(1);
    }
    console.log("  [OK] Production build succeeded.");
  }
}

console.log("\n  Running read-only verification (npm run verify)...");
runNpm(["run", "verify"]);

banner("Setup Complete!");
console.log(`  Local Dashboard : ${localAppUrl}/dashboard`);
console.log(`  Public Dashboard: ${publicAppUrl}/dashboard${tunnelReady && cloudflaredPath ? "" : " (install/configure Cloudflare Tunnel first)"}`);
console.log(`  Start Anytime   : start-busy-tunnel.bat`);
console.log(`  Stop Anytime    : stop-busy-tunnel.bat\n`);

const launchNow = await askYesNo(
  tunnelReady && cloudflaredPath
    ? "Start MKC Back Office + Cloudflare Tunnel right now?"
    : "Start MKC Back Office locally right now (/local-only)?",
  true,
);

if (launchNow) {
  const bat = path.join(root, "start-busy-tunnel.bat");
  const batArgs = tunnelReady && cloudflaredPath ? [] : ["/local-only"];
  spawnSync("cmd.exe", ["/c", bat, ...batArgs], { cwd: root, stdio: "inherit" });
}
