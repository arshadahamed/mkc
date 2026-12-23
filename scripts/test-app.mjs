/**
 * Automated unit, security, routing, isolated-CRUD, and optional live-HTTP test suite
 * for MKC Trade Center Back Office.
 *
 * Strictly safe for production environments:
 * - Uses an isolated temporary APP_DATA_DIR for store CRUD tests (never touches ./data).
 * - Never writes to SQL Server or modifies production configuration.
 *
 * Usage:
 *   npm test                                      # run all unit, security & isolated CRUD tests
 *   npm test -- --live http://localhost:3002      # also run live HTTP routing, header & proxy checks
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import ts from "typescript";

const root = process.cwd();
const srcRoot = path.join(root, "src");
const nodeRequire = createRequire(import.meta.url);

// Isolated temp data directory so store CRUD tests never touch ./data
const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "mkc-test-data-"));
process.env.APP_DATA_DIR = tempDataDir;
process.env.SESSION_SECRET = "test-only-session-secret-0123456789abcdef0123456789abcdef";
process.env.COOKIE_SECURE = "false";

const moduleCache = new Map();

function resolveTsFile(fromDir, spec) {
  let base;
  if (spec.startsWith("@/")) base = path.join(srcRoot, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(fromDir, spec);
  else return null;
  for (const cand of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return path.normalize(cand);
  }
  return null;
}

function loadTs(relFromSrc) {
  const abs = path.normalize(path.join(srcRoot, relFromSrc));
  return loadTsAbs(abs);
}

function loadTsAbs(absPath) {
  if (moduleCache.has(absPath)) return moduleCache.get(absPath).exports;
  const source = fs.readFileSync(absPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: absPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      moduleResolution: ts.ModuleResolutionKind.Node10,
    },
  });
  const mod = { exports: {} };
  moduleCache.set(absPath, mod);
  const dir = path.dirname(absPath);

  const localRequire = (spec) => {
    if (spec === "server-only") return {};
    const resolved = resolveTsFile(dir, spec);
    if (resolved) return loadTsAbs(resolved);
    return nodeRequire(spec);
  };

  const fn = vm.runInThisContext(`(function(exports, require, module, __filename, __dirname){${outputText}\n})`, {
    filename: absPath,
  });
  fn(mod.exports, localRequire, mod, absPath, dir);
  return mod.exports;
}

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${name}`);
    console.error(`         ${err instanceof Error ? err.message : String(err)}`);
  }
}

console.log("\n======================================================================");
console.log("  MKC Trade Center Back Office — Automated Verification Suite");
console.log("======================================================================\n");

try {
  // ---- 1. SQL Read-Only Guard ----
  const { assertReadOnly, ReadOnlyViolation } = loadTs("lib/sql-guard.ts");

  await runTest("sql-guard allows SELECT, CTEs, and table-variable INSERT", () => {
    assertReadOnly("SELECT TOP 10 Code, Name FROM Master1 WHERE Name LIKE '%DELETE%' -- UPDATE comment");
    assertReadOnly("DECLARE @tmp TABLE (Code int); INSERT INTO @tmp SELECT Code FROM Master1; SELECT * FROM @tmp;");
    assertReadOnly("WITH cte AS (SELECT 1 AS a) SELECT * FROM cte");
  });

  await runTest("sql-guard refuses destructive SQL & stored procedures", () => {
    const blocked = [
      "UPDATE Master1 SET Name = 'x'",
      "DELETE FROM Tran1 WHERE 1=1",
      "DROP TABLE Tran1",
      "TRUNCATE TABLE Tran1",
      "ALTER TABLE Tran1 ADD x int",
      "EXEC xp_cmdshell 'whoami'",
      "INSERT INTO Tran1 (VchCode) VALUES (1)",
      "SELECT * INTO #evil FROM Tran1",
      "RESTORE DATABASE BusyComp0021_db12026 FROM DISK='x'",
    ];
    for (const sql of blocked) {
      assert.throws(() => assertReadOnly(sql), ReadOnlyViolation, `Should block: ${sql}`);
    }
  });

  // ---- 2. App URL, Port & Safe Redirects ----
  const appUrl = loadTs("lib/app-url.ts");

  await runTest("app-url resolves default port 3002 and /dashboard path", () => {
    const prevPort = process.env.APP_PORT;
    const prevDash = process.env.APP_DASHBOARD_PATH;
    delete process.env.APP_PORT;
    delete process.env.APP_DASHBOARD_PATH;
    try {
      assert.equal(appUrl.appPort(), 3002);
      assert.equal(appUrl.dashboardPath(), "/dashboard");
      assert.equal(appUrl.localAppUrl(), "http://localhost:3002");
      assert.equal(appUrl.publicAppUrl(), "https://busy.mkctc.cc");
    } finally {
      if (prevPort !== undefined) process.env.APP_PORT = prevPort;
      if (prevDash !== undefined) process.env.APP_DASHBOARD_PATH = prevDash;
    }
  });

  await runTest("safeNextPath allows deep links and blocks open redirects / auth loops", () => {
    assert.equal(appUrl.safeNextPath("/dashboard"), "/dashboard");
    assert.equal(appUrl.safeNextPath("/dashboard?from=2026-04-01&to=2026-12-06"), "/dashboard?from=2026-04-01&to=2026-12-06");
    assert.equal(appUrl.safeNextPath("/customers/1024"), "/customers/1024");
    assert.equal(appUrl.safeNextPath("//evil.example/steal"), "");
    assert.equal(appUrl.safeNextPath("/\\evil.example"), "");
    assert.equal(appUrl.safeNextPath("https://evil.example/dashboard"), "");
    assert.equal(appUrl.safeNextPath("/login"), "");
    assert.equal(appUrl.safeNextPath("/login?next=/dashboard"), "");
    assert.equal(appUrl.safeNextPath("/setup"), "");
    assert.equal(appUrl.safeNextPath("/dashboard\r\nSet-Cookie: a=1"), "");
  });

  await runTest("resolveRequestOrigin handles localhost and Cloudflare Tunnel HTTPS headers safely", () => {
    const hTunnel = new Headers({ host: "busy.mkctc.cc", "x-forwarded-proto": "https" });
    assert.equal(appUrl.resolveRequestOrigin({ url: "http://busy.mkctc.cc/dashboard", headers: hTunnel }, true), "https://busy.mkctc.cc");
    assert.equal(appUrl.resolveRequestOrigin({ url: "http://busy.mkctc.cc/dashboard", headers: hTunnel }, false), "http://busy.mkctc.cc");

    const hLocal = new Headers({ host: "localhost:3002" });
    assert.equal(appUrl.resolveRequestOrigin({ url: "http://localhost:3002/dashboard", headers: hLocal }, true), "http://localhost:3002");

    const hBadHost = new Headers({ "x-forwarded-host": "evil.com/path", "x-forwarded-proto": "https" });
    assert.equal(appUrl.resolveRequestOrigin({ url: "http://localhost:3002/dashboard", headers: hBadHost }, true), "http://localhost:3002");
  });

  // ---- 3. Auth Tokens, Password Policy, TOTP, Secrets, Lockouts, Super Admin ----
  const token = loadTs("lib/auth/token.ts");
  const pwPolicy = loadTs("lib/auth/password-policy.ts");
  const totp = loadTs("lib/auth/totp.ts");
  const secrets = loadTs("lib/secrets.ts");
  const lockouts = loadTs("lib/auth/lockouts.ts");
  const superAdmin = loadTs("lib/auth/super-admin.ts");

  await runTest("JWT session tokens verify cleanly and reject 2FA/devwait/tampered tokens", async () => {
    const jwt = await token.signSession({ sub: "u1", v: 2, did: "d1", de: 0 }, 4);
    const verified = await token.verifySession(jwt);
    assert.deepEqual(verified, { sub: "u1", v: 2, did: "d1", de: 0, al: "full" });
    assert.equal(await token.verifySession(jwt + "x"), null);

    const pending = await token.signPending({ sub: "u1", v: 2, next: "/dashboard" });
    assert.equal(await token.verifySession(pending), null);

    const wait = await token.signDeviceWait({ sub: "u1", v: 2, did: "d1", next: "/dashboard" });
    assert.equal(await token.verifySession(wait), null);
  });

  await runTest("Password policy blocks weak/common/username passwords and accepts strong ones", () => {
    assert.ok(pwPolicy.passwordProblem("short", "arshad", "Arshad"));
    assert.ok(pwPolicy.passwordProblem("password123", "arshad", "Arshad"));
    assert.ok(pwPolicy.passwordProblem("arshad-shop-2026", "arshad", "Arshad"));
    assert.ok(pwPolicy.passwordProblem("aaaaaaaaaaaa", "u1", "User"));
    assert.equal(pwPolicy.passwordProblem("green paddy after monsoon rain", "arshad", "Arshad"), null);
  });

  await runTest("TOTP verifies current code, prevents code replay, and supports recovery codes", () => {
    const sec = totp.newTotpSecret();
    const now = Date.now();
    const step = totp.currentStep(now);
    const code = totp.totpAt(sec, step);
    assert.equal(totp.verifyTotp(sec, code, -1, now), step);
    assert.equal(totp.verifyTotp(sec, code, step, now), null, "Replayed TOTP step must be rejected");
    assert.equal(totp.verifyTotp(sec, "000000", -1, now) === step, false);

    const { codes, stored } = totp.newRecoveryCodes(4);
    assert.equal(codes.length, 4);
    assert.equal(totp.matchRecoveryCode(codes[2], stored), 2);
  });

  await runTest("AES-256-GCM secret sealing round-trips and rejects tampering or wrong purpose", () => {
    const sealed = secrets.sealSecret("sk-test-1234567890", "ai-key");
    assert.ok(sealed.startsWith("enc1:"));
    assert.equal(secrets.openSecret(sealed, "ai-key"), "sk-test-1234567890");
    assert.equal(secrets.openSecret(sealed, "totp"), null);
    assert.equal(secrets.openSecret(sealed.slice(0, -2) + "AA", "ai-key"), null);
  });

  await runTest("Login lockouts enforce threshold and clear properly", () => {
    lockouts.clearAllLockouts();
    assert.equal(lockouts.lockedFor("tester"), 0);
    lockouts.recordFailureCount("tester", 3, 60_000);
    lockouts.recordFailureCount("tester", 3, 60_000);
    assert.equal(lockouts.lockedFor("tester"), 0);
    lockouts.recordFailureCount("tester", 3, 60_000);
    assert.ok(lockouts.lockedFor("tester") > 0);
    assert.equal(lockouts.listActiveLockouts().length, 1);
    lockouts.clearLockoutFor("tester");
    assert.equal(lockouts.lockedFor("tester"), 0);
  });

  await runTest("Login lockouts double on repeat and keep known devices separate from the username", () => {
    lockouts.clearAllLockouts();
    const live = globalThis.__mkcLoginFails;
    for (let i = 0; i < 3; i++) lockouts.recordFailureCount("owner", 3, 60_000);
    assert.ok(lockouts.lockedFor("owner") <= 60_000);
    live.get("owner").until = Date.now() - 1;
    for (let i = 0; i < 3; i++) lockouts.recordFailureCount("owner", 3, 60_000);
    assert.ok(lockouts.lockedFor("owner") > 119_000, "second username lock doubles");
    const dev = lockouts.deviceLockKey("11111111-2222-3333-4444-555555555555", "Owner");
    assert.equal(dev, "dev:11111111-2222-3333-4444-555555555555:owner");
    assert.equal(lockouts.lockedFor(dev), 0, "a locked username leaves its known devices unlocked");
    for (let i = 0; i < 3; i++) lockouts.recordFailureCount(dev, 3, 60_000);
    const shown = lockouts.listActiveLockouts().find((l) => l.key === dev);
    assert.match(shown?.username ?? "", /^owner on device [A-Z2-9]{4}-[A-Z2-9]{4}$/);
    lockouts.clearAllLockouts();
  });

  await runTest("Server files never import plain helpers from \"use client\" files", () => {
    // A server component that calls a function exported from a "use client" file gets a client
    // reference instead, and the call throws: the whole screen fails to load. Components
    // (capitalised names) and types are fine to import; lower-case functions and ALL_CAPS
    // constants are not.
    const files = [];
    (function walk(dir) {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(tsx?|jsx?)$/.test(e.name)) files.push(path.normalize(p));
      }
    })(srcRoot);
    const text = new Map(files.map((f) => [f, fs.readFileSync(f, "utf8")]));
    const isClient = (t) => /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(t);
    const clientValues = new Map();
    for (const [f, t] of text) {
      if (!isClient(t)) continue;
      const names = new Set();
      for (const m of t.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) {
        if (/^[a-z_$]/.test(m[1]) || /^[A-Z0-9_]+$/.test(m[1])) names.add(m[1]);
      }
      if (names.size) clientValues.set(f, names);
    }
    const offenders = [];
    for (const [f, t] of text) {
      if (isClient(t)) continue;
      for (const m of t.matchAll(/import\s+(?!type\b)\{([^}]*)\}\s+from\s+["']([^"']+)["']/g)) {
        const target = resolveTsFile(path.dirname(f), m[2]);
        const values = target && clientValues.get(target);
        if (!values) continue;
        for (const spec of m[1].split(",")) {
          const name = spec.trim().replace(/^type\s+.*/, "").split(/\s+as\s+/)[0].trim();
          if (name && values.has(name)) offenders.push(`${path.relative(root, f)} -> ${name}`);
        }
      }
    }
    assert.deepEqual(offenders, [], `move these helpers out of their "use client" file: ${offenders.join("; ")}`);
  });

  await runTest("Price list shows stock by default, once, even for people with an older saved column choice", () => {
    const columns = loadTs("lib/columns.ts");
    assert.ok(columns.defaultColumns("price-list", false).includes("stock"), "stock is a default column");
    // A choice saved before stock became default (no version stored) gets it added at its spot.
    const legacy = columns.columnsFor({ role: "admin", prefs: { columns: { "price-list": ["code", "name", "unit", "list", "purchase"] } } }, "price-list");
    assert.deepEqual(legacy, ["code", "name", "unit", "list", "purchase", "stock"]);
    // After the person saves under the current version, hiding stock sticks.
    const v = columns.columnsVersion("price-list");
    const hidden = columns.columnsFor(
      { role: "admin", prefs: { columns: { "price-list": ["code", "name", "list"] }, columnsVersion: { "price-list": v } } },
      "price-list",
    );
    assert.deepEqual(hidden, ["code", "name", "list"]);
    // Other screens are unchanged by the price-list version.
    assert.deepEqual(columns.columnsFor({ role: "admin", prefs: { columns: { customers: ["name", "town"] } } }, "customers"), ["name", "town"]);
  });

  await runTest("Customer page-size reader accepts the menu choices and falls back to 10", () => {
    const { parseCustomerPageSize } = loadTs("lib/customer-page-size.ts");
    assert.deepEqual(parseCustomerPageSize("25"), { key: "25", size: 25 });
    assert.deepEqual(parseCustomerPageSize("all"), { key: "all", size: 5000 });
    assert.deepEqual(parseCustomerPageSize("7"), { key: "10", size: 10 });
    assert.deepEqual(parseCustomerPageSize("toString"), { key: "10", size: 10 }, "inherited names are not page sizes");
  });

  await runTest("Super Admin governance protects founder and superAdmin accounts", () => {
    assert.equal(superAdmin.isSuperAdmin({ username: "mkctc", role: "admin" }), true);
    assert.equal(superAdmin.isSuperAdmin({ username: "other", role: "admin", superAdmin: true }), true);
    assert.equal(superAdmin.isSuperAdmin({ username: "staff", role: "admin" }), false);
    assert.equal(superAdmin.canInspectUserActivity({ username: "staff", role: "admin" }, "mkctc"), false);
    assert.equal(superAdmin.canInspectUserActivity({ username: "mkctc", role: "admin" }, "staff"), true);
  });

  // ---- 4. Connection Security & Credential Redaction ----
  const conn = loadTs("lib/connection.ts");

  await runTest("Connection string redaction hides Password/Pwd and encrypts at rest", async () => {
    const rawCs = "Server=ERP-PC,1433;Database=BusyComp0021_db12026;User Id=mkc_webapp;Password=SuperSecret#99;Encrypt=false;";
    const redacted = conn.redactConnectionString(rawCs);
    assert.ok(!redacted.includes("SuperSecret#99"));
    assert.ok(redacted.includes("Password=********"));
    assert.ok(redacted.includes("Server=ERP-PC,1433"));

    const cur = {
      source: "app",
      server: "ERP-PC",
      instance: "",
      port: 1433,
      database: "BusyComp0021_db12026",
      auth: "sql",
      user: "mkc_webapp",
      password: "pw1",
      odbcDriver: "ODBC Driver 18 for SQL Server",
      encrypt: false,
      trustServerCertificate: true,
      legacyTls: false,
      connectionString: rawCs,
    };
    const pub = conn.toPublic(cur);
    assert.equal("password" in pub, false);
    assert.ok(!pub.connectionString.includes("SuperSecret#99"));

    // Submitting redacted connectionString back with keepPassword=true preserves original secret
    const cleaned = conn.cleanSettings({ ...pub, connectionString: pub.connectionString }, cur, true);
    assert.equal(cleaned.error, undefined);
    assert.equal(cleaned.settings.connectionString, rawCs);

    // Save to isolated temp data dir and confirm file on disk does not contain plaintext password
    await conn.saveConnectionSettings(cur, "tester");
    const diskText = fs.readFileSync(path.join(tempDataDir, "connection.json"), "utf8");
    assert.ok(!diskText.includes("SuperSecret#99"), "Connection string password must be encrypted on disk");
    assert.ok(!diskText.includes('"pw1"'), "SQL password must be encrypted on disk");
    const loaded = await conn.getConnectionSettings();
    assert.equal(loaded.connectionString, rawCs);
    await conn.clearConnectionSettings();
  });

  // ---- 5. Isolated Store CRUD (Temp Directory) ----
  const store = loadTs("lib/store.ts");

  await runTest("Isolated store CRUD (SuperAdmin, User, Settings, Device, Activity) works safely", async () => {
    assert.equal(await store.setupState(), "open");
    const sa = await store.saveSuperAdmin({
      username: "boss",
      displayName: "Shop Owner",
      passwordHash: "hash-sa",
      permissions: store.MODULES.map((m) => m.key),
    });
    assert.equal(sa.superAdmin, true);
    assert.equal(await store.setupState(), "done");

    const viewer = await store.createUser({
      username: "counter1",
      displayName: "Counter Staff",
      passwordHash: "hash-v",
      role: "viewer",
      permissions: ["customers", "pricelist"],
      active: true,
    });
    assert.equal((await store.getUserByUsername("counter1"))?.id, viewer.id);

    const updated = await store.updateUser(viewer.id, {
      displayName: "Counter Staff 1",
      prefs: { hideSystemNotifications: true },
    });
    assert.equal(updated.displayName, "Counter Staff 1");
    assert.equal(updated.prefs?.hideSystemNotifications, true);

    const unhidden = await store.updateUser(viewer.id, {
      prefs: { ...updated.prefs, hideSystemNotifications: false },
    });
    assert.equal(unhidden.prefs?.hideSystemNotifications, false);

    const settings = await store.saveSettings({ companyName: "MKC Test" });
    assert.equal(settings.companyName, "MKC Test");
    assert.equal(settings.maintenance.mode.enabled, false);
    assert.equal(settings.negativeStockAlerts.enabled, true);
    assert.equal(settings.negativeStockAlerts.alarmMode, "siren");
    assert.equal(settings.negativeStockAlerts.showDashboardHazard, true);
    assert.equal(settings.negativeStockAlerts.hazardWindowDays, 7);
    assert.equal(settings.negativeStockAlerts.audience, "admins");
    assert.equal(settings.negativeStockAlerts.minDeficit, 0);

    const negUpdated = await store.updateSettings((s) => ({
      ...s,
      negativeStockAlerts: {
        ...s.negativeStockAlerts,
        alarmMode: "pulse",
        hazardWindowDays: 30,
        minDeficit: 5,
        browserNotification: true,
        sticky: false,
        audience: "everyone",
      },
    }));
    assert.equal(negUpdated.negativeStockAlerts.alarmMode, "pulse");
    assert.equal(negUpdated.negativeStockAlerts.hazardWindowDays, 30);
    assert.equal(negUpdated.negativeStockAlerts.minDeficit, 5);
    assert.equal(negUpdated.negativeStockAlerts.browserNotification, true);
    assert.equal(negUpdated.negativeStockAlerts.sticky, false);
    assert.equal(negUpdated.negativeStockAlerts.audience, "everyone");

    const maintOn = await store.updateSettings((s) => ({
      ...s,
      maintenance: {
        ...s.maintenance,
        mode: { ...s.maintenance.mode, enabled: true, title: "Nightly Upgrade", expectedBack: "11:00 PM" },
      },
    }));
    assert.equal(maintOn.maintenance.mode.enabled, true);
    assert.equal(maintOn.maintenance.mode.title, "Nightly Upgrade");
    assert.equal(maintOn.maintenance.mode.expectedBack, "11:00 PM");

    await store.logActivity({ username: "boss", action: "Test action", detail: "isolated" });
    const acts = await store.readActivity(10);
    assert.equal(acts.length, 1);
    assert.equal(acts[0].action, "Test action");

    await store.deleteUser(viewer.id);
    assert.equal(await store.getUserById(viewer.id), undefined);
  });

  // ---- 6. CSV Formula Guard & T-SQL Translator ----
  const { csvCell } = loadTs("lib/csv.ts");
  const { toMySql } = loadTs("lib/tsql-mysql.ts");

  await runTest("CSV export neutralizes spreadsheet formula injection", () => {
    assert.ok(csvCell("=CMD|' /C calc'!A0").startsWith("'="));
    assert.ok(csvCell("+1+1").startsWith("'+"));
    assert.ok(csvCell("@SUM(A1:A2)").startsWith("'@"));
    assert.equal(csvCell("Normal Customer"), "Normal Customer");
  });

  await runTest("T-SQL to MySQL translator handles parameters & ISNULL/TOP safely", () => {
    const out = toMySql("SELECT TOP (5) ISNULL(Name, '') AS name FROM Master1 WHERE Name LIKE '%' + @q + '%'", {
      q: "O'Brien",
    });
    assert.ok(out.sql.includes("IFNULL("));
    assert.ok(out.sql.includes("LIMIT 5"));
    assert.ok(out.sql.includes("O''Brien"));
  });

  await runTest("CSRF isSameOrigin enforces Origin, Sec-Fetch-Site, and trusted proxy headers", () => {
    const prevTrust = process.env.TRUST_PROXY;
    try {
      const makeReq = (hdrs) => new Request("http://localhost:3002/api/presence", { method: "POST", headers: hdrs });
      // Load isSameOrigin logic directly via lightweight module shim for next/headers & next/navigation
      const sessionSrc = fs.readFileSync(path.join(srcRoot, "lib", "auth", "session.ts"), "utf8");
      const match = sessionSrc.match(/export function isSameOrigin[\s\S]*?\n\}/);
      assert.ok(match, "isSameOrigin must exist in session.ts");
      const js = ts.transpileModule(match[0], { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
      const m = { exports: {} };
      vm.runInThisContext(`(function(exports){${js}})`)(m.exports);
      const { isSameOrigin } = m.exports;

      process.env.TRUST_PROXY = "false";
      assert.equal(isSameOrigin(makeReq({ host: "localhost:3002", origin: "http://localhost:3002" })), true);
      assert.equal(isSameOrigin(makeReq({ host: "localhost:3002", origin: "https://evil.example" })), false);
      assert.equal(isSameOrigin(makeReq({ host: "localhost:3002", origin: "null" })), false);
      assert.equal(isSameOrigin(makeReq({ host: "localhost:3002", "sec-fetch-site": "cross-site" })), false);
      assert.equal(isSameOrigin(makeReq({ host: "localhost:3002", "x-forwarded-host": "busy.mkctc.cc", origin: "https://busy.mkctc.cc" })), false);

      process.env.TRUST_PROXY = "true";
      assert.equal(isSameOrigin(makeReq({ host: "localhost:3002", "x-forwarded-host": "busy.mkctc.cc", origin: "https://busy.mkctc.cc" })), true);
    } finally {
      if (prevTrust === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = prevTrust;
    }
  });

  // ---- 6b. Price Monitor Diff Engine, Viewer Redaction, Persistence & SQL Compatibility ----
  const pmCore = loadTs("lib/price-monitor-core.ts");

  await runTest("Price Monitor diffPriceSnapshots detects edits, margins, stock impact, and risk flags", () => {
    const prev = {
      "1264": {
        code: 1264,
        name: "UREA BAUR - 50KG",
        alias: "1264",
        unit: "BAG",
        altUnit: "KG",
        conv: 50,
        supplier: "BAUR",
        supplierCode: 10,
        salePrice: 13500,
        wholesalePrice: 10800,
        purchasePrice: 10500,
        loosePrice: 220,
        stock: 40,
        modifiedBy: "MKC",
        modifiedAt: "2026-12-01T10:00:00",
      },
      "2000": {
        code: 2000,
        name: "COST ONLY ITEM",
        alias: "2000",
        unit: "BTL",
        altUnit: null,
        conv: 0,
        supplier: "LANKEM",
        supplierCode: 20,
        salePrice: 1000,
        wholesalePrice: 900,
        purchasePrice: 700,
        loosePrice: 0,
        stock: 10,
        modifiedBy: "MKC",
        modifiedAt: "2026-12-01T10:00:00",
      },
      "3000": {
        code: 3000,
        name: "UNCHANGED ITEM",
        alias: "3000",
        unit: "PKT",
        altUnit: null,
        conv: 0,
        supplier: null,
        supplierCode: null,
        salePrice: 500,
        wholesalePrice: 450,
        purchasePrice: 400,
        loosePrice: 0,
        stock: 5,
        modifiedBy: null,
        modifiedAt: null,
      },
    };

    const next = [
      // Purchase cost jumped above counter price -> below_cost + cost_spike + price_increase
      {
        ...prev["1264"],
        salePrice: 14000,
        purchasePrice: 11200,
        loosePrice: 230,
        modifiedAt: "2026-12-06T09:00:00",
      },
      // Purchase cost only change
      {
        ...prev["2000"],
        purchasePrice: 750,
        modifiedAt: "2026-12-06T08:00:00",
      },
      // Tiny noise < 0.005 must be ignored
      {
        ...prev["3000"],
        salePrice: 500.001,
      },
      // Brand new item (not a price change event)
      {
        code: 4000,
        name: "NEW PRODUCT",
        alias: "4000",
        unit: "BTL",
        altUnit: null,
        conv: 0,
        supplier: null,
        supplierCode: null,
        salePrice: 250,
        wholesalePrice: 220,
        purchasePrice: 180,
        loosePrice: 0,
        stock: 0,
        modifiedBy: "MKC",
        modifiedAt: "2026-12-06T09:30:00",
      },
    ];

    let seq = 0;
    const diff = pmCore.diffPriceSnapshots(prev, next, {
      detectedAt: "2026-12-06T10:00:00.000Z",
      trigger: "manual",
      makeId: () => `ev-${++seq}`,
    });

    assert.equal(diff.newEvents.length, 2);
    assert.equal(diff.newItemsCount, 1);
    assert.equal(diff.removedItemsCount, 0);

    const urea = diff.newEvents.find((e) => e.code === 1264);
    assert.ok(urea);
    assert.equal(urea.changes.length, 3); // list, purchase, loose
    assert.equal(urea.stockCostImpact, 28000); // 40 * +700
    assert.ok(urea.flags.includes("below_cost"));
    assert.ok(urea.flags.includes("cost_spike"));
    assert.ok(urea.flags.includes("price_increase"));

    // Viewer redaction must hide purchase change & margins on UREA and return null for cost-only edit
    const ureaViewer = pmCore.redactEventForViewer(urea);
    assert.ok(ureaViewer);
    assert.equal(ureaViewer.changes.some((c) => c.field === "purchase"), false);
    assert.equal(ureaViewer.before.purchase, 0);
    assert.equal(ureaViewer.after.purchase, 0);
    assert.equal(ureaViewer.marginAfter.counter, null);
    assert.equal(ureaViewer.stockCostImpact, null);
    assert.equal(ureaViewer.flags.includes("below_cost"), false);
    assert.equal(ureaViewer.flags.includes("cost_spike"), false);

    const costOnly = diff.newEvents.find((e) => e.code === 2000);
    assert.ok(costOnly);
    assert.equal(pmCore.redactEventForViewer(costOnly), null, "Cost-only edit must be completely hidden from viewers");

    const sanitizedWatch = pmCore.sanitizeWatchlistForViewer({
      code: 1264,
      addedAt: "2026-12-06T10:00:00.000Z",
      addedBy: "boss",
      minMarginPct: 8,
      maxCost: 11000,
      note: "Core fertilizer",
    });
    assert.equal(sanitizedWatch.minMarginPct, null);
    assert.equal(sanitizedWatch.maxCost, null);
    assert.equal(sanitizedWatch.note, "Core fertilizer");
  });

  await runTest("Price Monitor SQL queries pass read-only guard and T-SQL -> MySQL translation", () => {
    const sampleQueries = [
      `SELECT DB_NAME() AS dbName, COUNT(*) AS cnt, CONVERT(varchar(23), MAX(ModificationTime), 121) AS maxMod FROM Master1 WHERE MasterType = 6`,
      `WITH op AS (SELECT MasterCode1 AS code, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1),
       grn AS (SELECT t.MasterCode1 AS code, t.D2 AS rate, t.Date AS dt, ROW_NUMBER() OVER (PARTITION BY t.MasterCode1 ORDER BY t.Date DESC, t.VchCode DESC, t.SrNo DESC) AS rn FROM Tran2 t WHERE t.RecType = 2 AND t.VchType = 2 AND t.D2 > 0.005 AND (t.CM3 = 0 OR t.CM2 = 0 OR t.CM3 = t.CM2))
       SELECT i.Code AS code, NULLIF(LTRIM(RTRIM(ISNULL(i.ModifiedBy, ''))), '') AS modifiedBy, CASE WHEN i.ModificationTime IS NOT NULL AND i.ModificationTime >= '1901-01-01' THEN CONVERT(varchar(23), i.ModificationTime, 126) ELSE NULL END AS modifiedAt FROM Master1 i LEFT JOIN op ON op.code = i.Code LEFT JOIN grn ON grn.code = i.Code AND grn.rn = 1 WHERE i.MasterType = 6`,
      `SELECT TOP 15 i.Code AS code, i.Name AS name FROM Master1 i WHERE i.MasterType = 6 AND (i.Name LIKE '%' + @q + '%' OR i.Alias LIKE '%' + @q + '%') ORDER BY CASE WHEN i.Alias = @qExact THEN 0 WHEN i.Name LIKE @q + '%' THEN 1 ELSE 2 END, i.Name ASC`,
    ];
    for (const q of sampleQueries) {
      assertReadOnly(q);
      const translated = toMySql(q, { q: "UREA", qExact: "UREA" });
      assert.ok(translated.sql.length > 20);
    }
  });

  await runTest("Application SemVer metadata stays in sync across package.json, version.ts, and CHANGELOG.md", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    assert.match(String(pkg.version), /^\d+\.\d+\.\d+$/, "package.json version must be valid SemVer x.y.z");
    const verMod = loadTs("lib/version.ts");
    assert.ok(Array.isArray(verMod.RELEASE_HISTORY) && verMod.RELEASE_HISTORY.length >= 1);
    assert.equal(verMod.RELEASE_HISTORY[0].version, pkg.version, "Top RELEASE_HISTORY entry should match package.json version");
    const changelog = fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
    assert.ok(changelog.includes(`## [${pkg.version}]`), `CHANGELOG.md must document ## [${pkg.version}]`);
  });

  await runTest("Strategic Analysis engine computes health scorecard, GMROI, channels, and playbook", () => {
    const { buildAnalysis } = loadTs("lib/analysis.ts");
    const res = buildAnalysis(
      {
        asOf: "2026-12-06",
        days: 90,
        head: [
          { k: "cur", sales: 12_000_000, returns: 300_000, bills: 420, customers: 85 },
          { k: "prev", sales: 10_500_000, returns: 150_000, bills: 390, customers: 80 },
        ],
        lines: [
          {
            k: "cur",
            list: 13_500_000,
            disc: 1_500_000,
            net: 12_000_000,
            costedNet: 11_400_000,
            cost: 9_800_000,
            dealerList: 9_000_000,
            dealerDisc: 1_260_000,
            dealerNet: 7_740_000,
            dealerCostedNet: 7_400_000,
            dealerCost: 6_600_000,
            dealerBills: 120,
            counterList: 4_500_000,
            counterDisc: 240_000,
            counterNet: 4_260_000,
            counterCostedNet: 4_000_000,
            counterCost: 3_200_000,
            counterBills: 300,
          },
          {
            k: "prev",
            list: 11_500_000,
            disc: 1_000_000,
            net: 10_500_000,
            costedNet: 10_000_000,
            cost: 8_500_000,
            dealerList: 7_500_000,
            dealerDisc: 900_000,
            dealerNet: 6_600_000,
            dealerCostedNet: 6_300_000,
            dealerCost: 5_500_000,
            dealerBills: 110,
            counterList: 4_000_000,
            counterDisc: 100_000,
            counterNet: 3_900_000,
            counterCostedNet: 3_700_000,
            counterCost: 3_000_000,
            counterBills: 280,
          },
        ],
        products: [
          { code: 1, name: "UREA 50KG", unit: "BAG", supplierCode: 10, supplier: "BAUR", net: 7_000_000, qty: 600, list: 7_700_000, disc: 700_000, costedNet: 7_000_000, cost: 6_580_000, bills: 180, customers: 40 },
          { code: 2, name: "FOLIAR BOOST", unit: "BTL", supplierCode: 20, supplier: "LANKEM", net: 2_500_000, qty: 900, list: 2_800_000, disc: 300_000, costedNet: 2_500_000, cost: 1_900_000, bills: 120, customers: 35 },
          { code: 3, name: "SEED PACK", unit: "PKT", supplierCode: 20, supplier: "LANKEM", net: 500_000, qty: 500, list: 550_000, disc: 50_000, costedNet: 500_000, cost: 350_000, bills: 45, customers: 18 },
        ],
        discMonths: [{ month: "2026-11", dealer: 1, list: 3_000_000, disc: 420_000, net: 2_580_000 }],
        discBands: [
          { band: 2, lines: 120, list: 8_000_000, disc: 640_000 },
          { band: 5, lines: 45, list: 3_500_000, disc: 860_000 },
        ],
        discCustomers: [
          { code: 101, name: "ALPHA AGRO", bills: 12, list: 2_500_000, disc: 350_000, net: 2_150_000 },
          { code: 102, name: "SMALL BUYER", bills: 4, list: 600_000, disc: 132_000, net: 468_000 },
        ],
        rfm: [
          { code: 101, name: "ALPHA AGRO", firstBill: new Date("2024-01-10"), lastBill: new Date("2026-12-01"), recency: 5, bills365: 40, sales365: 6_000_000, salesPrev365: 5_000_000, owed: 900_000 },
          { code: 103, name: "SLIPPING DEALER", firstBill: new Date("2024-03-01"), lastBill: new Date("2026-09-01"), recency: 96, bills365: 15, sales365: 3_000_000, salesPrev365: 3_200_000, owed: 450_000 },
        ],
        periodCustomers: [
          { walkin: 0, code: 101, sales: 7_000_000 },
          { walkin: 1, code: 999, sales: 4_700_000 },
        ],
        debtors: [
          { code: 101, name: "ALPHA AGRO", owed: 1_500_000, b0: 500_000, b1: 300_000, b2: 200_000, b3: 500_000, oldestDays: 120, lastPayment: new Date("2026-10-15") },
        ],
        credit90: 7_500_000,
        stock: [
          { code: 1, name: "UREA 50KG", unit: "BAG", supplierCode: 10, supplier: "BAUR", stock: 30, price: 10_000, value: 300_000, qty90: 600, sales90: 7_000_000, lastSale: new Date("2026-12-05") },
          { code: 4, name: "OLD HERBICIDE", unit: "BTL", supplierCode: 10, supplier: "BAUR", stock: 200, price: 2_500, value: 500_000, qty90: 0, sales90: 0, lastSale: new Date("2025-11-01") },
        ],
        months: [{ month: "2026-11", sales: 4_000_000, returns: 100_000 }],
        daily: [
          { day: "2026-11-30", sales: 650_000, returns: 0, bills: 24 },
          { day: "2026-12-01", sales: 420_000, returns: 10_000, bills: 18 },
          { day: "2026-12-02", sales: 210_000, returns: 0, bills: 9 },
        ],
        returnedProducts: [{ code: 1, name: "UREA 50KG", unit: "BAG", amount: 220_000, qty: 20, bills: 3 }],
      },
      { restockDays: 14, slowDays: 90 },
    );
    assert.ok(res.health.score >= 15 && res.health.score <= 100);
    assert.equal(res.health.pillars.length, 5);
    assert.equal(res.levers.length, 4);
    assert.ok(res.strategies.length >= 5, "Should generate multiple prioritized strategies");
    assert.ok(res.capital.gmroi !== null && res.capital.gmroi > 0);
    assert.ok(res.channels.counter.marginPct > res.channels.dealer.marginPct);
    assert.equal(res.rhythm.tradingDays, 3);
    assert.equal(res.returns.topItems.length, 1);

    // Also verify new Analysis SQL sections pass read-only guard & MySQL translator
    const newAnalysisQueries = [
      `SELECT CONVERT(char(10), t.Date, 23) AS day, ISNULL(SUM(CASE WHEN t.VchType = 9 THEN t.VchAmtBaseCur END), 0) AS sales, ISNULL(SUM(CASE WHEN t.VchType = 3 THEN t.VchAmtBaseCur END), 0) AS returns, ISNULL(SUM(CASE WHEN t.VchType = 9 THEN 1 END), 0) AS bills FROM Tran1 t WHERE t.VchType IN (3, 9) AND t.Date BETWEEN @from AND @to GROUP BY CONVERT(char(10), t.Date, 23) ORDER BY day`,
      `SELECT TOP 10 i.Code AS code, i.Name AS name, u.Name AS unit, SUM(ABS(l.Value3)) AS amount, SUM(ABS(l.Value1)) AS qty, COUNT(DISTINCT l.VchCode) AS bills FROM Tran2 l JOIN Master1 i ON i.Code = l.MasterCode1 LEFT JOIN Master1 u ON u.Code = i.CM1 WHERE l.RecType = 2 AND l.VchType = 3 AND l.Date BETWEEN @from AND @to GROUP BY i.Code, i.Name, u.Name HAVING SUM(ABS(l.Value3)) > 0.5 ORDER BY SUM(ABS(l.Value3)) DESC`,
    ];
    for (const q of newAnalysisQueries) {
      assertReadOnly(q);
      const translated = toMySql(q, { from: "2026-04-01", to: "2026-12-06" });
      assert.ok(translated.sql.length > 20);
    }
  });

  await runTest("Viewer IP allowlist fence and quiet-hours matcher enforce rules accurately", () => {
    const { ipMatchesAllowlist, parseAllowedIps, isQuietHoursNow } = loadTs("lib/auth/ip-fence.ts");
    const parsed = parseAllowedIps("127.0.0.1, 192.168.1.*, 203.94.10.25\ninvalid ip!@#\n192.168.1.*");
    assert.deepEqual(parsed, ["127.0.0.1", "192.168.1.", "203.94.10.25"]);
    assert.equal(ipMatchesAllowlist("192.168.1.44", parsed), true);
    assert.equal(ipMatchesAllowlist("::ffff:192.168.1.99", parsed), true);
    assert.equal(ipMatchesAllowlist("::1", parsed), true);
    assert.equal(ipMatchesAllowlist("direct", parsed), true);
    assert.equal(ipMatchesAllowlist("203.94.10.25", parsed), true);
    assert.equal(ipMatchesAllowlist("10.0.0.8", parsed), false);
    assert.equal(ipMatchesAllowlist("192.168.2.1", parsed), false);

    // Asia/Colombo is UTC+05:30: 16:30 UTC = 22:00 Colombo (inside 20:00 -> 07:00), 06:30 UTC = 12:00 Colombo (outside)
    assert.equal(isQuietHoursNow("20:00", "07:00", new Date("2026-12-06T16:30:00Z")), true);
    assert.equal(isQuietHoursNow("20:00", "07:00", new Date("2026-12-06T06:30:00Z")), false);
  });

  await runTest("Negative stock alert SQL queries pass read-only guard and MySQL translation", () => {
    const negSrc = fs.readFileSync(path.join(srcRoot, "lib", "queries", "negative-stock.ts"), "utf8");
    const extract = (name) => {
      const m = negSrc.match(new RegExp(`export const ${name} = \`([\\s\\S]*?)\`;`));
      assert.ok(m, `${name} must exist in negative-stock.ts`);
      return m[1].replace(/\$\{VCH\.SALES\}/g, "9");
    };
    const qAfter = extract("SQL_NEGATIVE_STOCK_SALES_AFTER");
    const qSummary = extract("SQL_NEGATIVE_STOCK_SUMMARY");
    const qRecent = extract("SQL_RECENT_NEGATIVE_STOCK_SALES");
    const qDash = extract("SQL_DASHBOARD_HAZARD_SALES");
    const qBatch = extract("SQL_DASHBOARD_HAZARD_BATCH");

    assertReadOnly(qAfter);
    assertReadOnly(qSummary);
    assertReadOnly(qRecent);
    assertReadOnly(qDash);
    assertReadOnly(qBatch);

    const tAfter = toMySql(qAfter, { after: 1000, cutoff: -0.0005 });
    assert.ok(tAfter.sql.includes("IFNULL(") && tAfter.sql.includes("LIMIT 12"), "after query must translate cleanly");
    const tSummary = toMySql(qSummary, { cutoff: -5.0005 });
    assert.ok(tSummary.sql.includes("IFNULL("), "summary query must translate cleanly");
    const tRecent = toMySql(qRecent, { cutoff: -0.0005 });
    assert.ok(tRecent.sql.includes("IFNULL(") && tRecent.sql.includes("LIMIT 12"), "recent query must translate cleanly");
    const tDash = toMySql(qDash, { cutoff: -0.0005, fromDate: "2026-12-01" });
    assert.ok(tDash.sql.includes("IFNULL(") && tDash.sql.includes("LIMIT 20"), "dashboard hazard query must translate cleanly");
    const tDashAll = toMySql(qDash, { cutoff: -0.0005, fromDate: null });
    assert.ok(tDashAll.sql.includes("NULL IS NULL"), "dashboard hazard query must support null fromDate");
    const tBatch = toMySql(qBatch, { cutoff: -0.0005, fromDate: "2026-12-01" });
    assert.ok(tBatch.sql.includes("CREATE TEMPORARY TABLE") && tBatch.sql.includes("LIMIT 20"), "dashboard hazard batch must translate cleanly");
  });

  await runTest("Apriori Market Basket engine computes exact Support, Confidence, Lift, L2 pairs & L3 triplets", () => {
    const { runApriori } = loadTs("lib/apriori.ts");
    const catalog = new Map([
      [1, { code: 1, name: "UREA 50KG", unit: "BAG", bills: 6, sales: 60000 }],
      [2, { code: 2, name: "MOP 50KG", unit: "BAG", bills: 5, sales: 50000 }],
      [3, { code: 3, name: "TSP 50KG", unit: "BAG", bills: 4, sales: 40000 }],
      [4, { code: 4, name: "SPRAYER", unit: "PCS", bills: 2, sales: 12000 }],
    ]);
    // 10 total sales bills: 4 buy {1, 2, 3}, 1 buys {1, 2}, 1 buys {1, 4}, 1 buys {4}, 3 single-item unrelated bills
    const txs = [
      { vchCode: 101, items: [1, 2, 3], amount: 30000 },
      { vchCode: 102, items: [1, 2, 3], amount: 32000 },
      { vchCode: 103, items: [1, 2, 3], amount: 28000 },
      { vchCode: 104, items: [1, 2, 3], amount: 31000 },
      { vchCode: 105, items: [1, 2], amount: 21000 },
      { vchCode: 106, items: [1, 4], amount: 18000 },
      { vchCode: 107, items: [4], amount: 6000 },
    ];
    const res = runApriori(txs, 10, catalog, { minSupport: 0.3, minCount: 3, minConfidence: 0.5, minLift: 1.1, maxItemsetSize: 3 });
    assert.equal(res.totalTransactions, 10);
    assert.equal(res.multiItemTransactions, 6);
    assert.equal(res.stats.l1Count, 3, "Items 1, 2, 3 meet minCount=3; item 4 pruned");
    assert.equal(res.stats.l2Count, 3, "All 3 pairs among {1,2,3} are frequent");
    assert.equal(res.stats.l3Count, 1, "Triplet {1,2,3} appears 4 times >= 3");
    // Rule 2 -> 1: count(1,2)=5, count(2)=5 => conf=1.0, support=0.5, P(1)=0.6 => lift=1.0/0.6=1.6667
    const r2to1 = res.rules.find((r) => r.id === "2=>1");
    assert.ok(r2to1, "Rule 2=>1 must be discovered");
    assert.ok(Math.abs(r2to1.support - 0.5) < 0.001);
    assert.ok(Math.abs(r2to1.confidence - 1.0) < 0.001);
    assert.ok(Math.abs(r2to1.lift - 1 / 0.6) < 0.01);
    // 2-to-1 rule {1,2} -> 3: count=4, count(1,2)=5 => conf=0.8, P(3)=0.4 => lift=2.0
    const r12to3 = res.rules.find((r) => r.id === "1+2=>3");
    assert.ok(r12to3, "Triplet rule {1,2}=>3 must be discovered");
    assert.ok(Math.abs(r12to3.confidence - 0.8) < 0.001);
    assert.ok(Math.abs(r12to3.lift - 2.0) < 0.01);

    // Verify Market Basket SQL passes read-only guard and MySQL translation
    const { buildMarketBasketSql } = loadTs("lib/queries/market-basket.ts");
    for (const ch of ["all", "dealer", "counter"]) {
      const q = buildMarketBasketSql({ channel: ch, dealerSeries: [10, 11] });
      assertReadOnly(q);
      const t = toMySql(q, { from: "2026-04-01", to: "2026-12-07" });
      assert.ok(t.sql.includes("IFNULL(") && t.statements === 3, `Market basket SQL (${ch}) must translate cleanly`);
    }
  });

  await runTest("Google Maps coordinate parser, round-trip route optimizer, and URL builders work accurately", () => {
    const geo = loadTs("lib/route-geo.ts");
    // Plain coordinates
    assert.deepEqual(geo.parseGoogleMapsInput("7.4863, 80.3623"), { lat: 7.4863, lng: 80.3623 });
    // Exact pin !3d/!4d takes priority over viewport @lat,lng
    assert.deepEqual(
      geo.parseGoogleMapsInput("https://www.google.com/maps/place/MKC/@7.4800,80.3600,17z/data=!3m1!4b1!4m6!3m5!1s0x0!8m2!3d7.491234!4d80.365678"),
      { lat: 7.491234, lng: 80.365678 },
    );
    // Viewport @lat,lng & ?q=lat,lng
    assert.deepEqual(geo.parseGoogleMapsInput("https://www.google.com/maps/@7.55,80.42,15z"), { lat: 7.55, lng: 80.42 });
    assert.deepEqual(geo.parseGoogleMapsInput("https://maps.google.com/?q=7.8731,80.7718"), { lat: 7.8731, lng: 80.7718 });
    assert.equal(geo.parseGoogleMapsInput("0, 0"), null);
    assert.equal(geo.parseGoogleMapsInput("not a coordinate"), null);

    const shop = { lat: 7.4863, lng: 80.3623 };
    const stops = [
      { id: "far", lat: 8.1, lng: 80.7 },
      { id: "near", lat: 7.55, lng: 80.4 },
      { id: "mid", lat: 7.85, lng: 80.65 },
      { id: "west", lat: 7.52, lng: 80.25 },
    ];
    const before = geo.estimateRouteMetrics(shop, stops, true);
    const opt = geo.optimizeStopOrder(shop, stops, true);
    const after = geo.estimateRouteMetrics(shop, opt, true);
    assert.equal(opt.length, stops.length);
    assert.ok(after.totalRoadKm <= before.totalRoadKm, `Optimized ${after.totalRoadKm} should be <= ${before.totalRoadKm}`);

    const dirUrl = geo.buildGoogleMapsDirectionsUrl(shop, opt, true);
    assert.ok(dirUrl.includes("origin=7.4863%2C80.3623"), "Origin must be shop");
    assert.ok(dirUrl.includes("destination=7.4863%2C80.3623"), "Destination must return to shop");
    assert.ok(dirUrl.includes("waypoints="), "Must include customer waypoints");

    const embedUrl = geo.buildGoogleMapsRouteEmbedUrl(shop, opt, true);
    assert.ok(embedUrl.includes("saddr=7.4863%2C80.3623") && embedUrl.includes("+to:") && embedUrl.includes("output=embed"));

    // Short Google Maps URL allowlist (SSRF safety)
    assert.equal(geo.isShortGoogleMapsUrl("https://maps.app.goo.gl/AbCdEf12345"), true);
    assert.equal(geo.isShortGoogleMapsUrl("https://goo.gl/maps/XyZ987"), true);
    assert.equal(geo.isShortGoogleMapsUrl("http://maps.app.goo.gl/AbCdEf12345"), false);
    assert.equal(geo.isShortGoogleMapsUrl("https://127.0.0.1/maps"), false);
    assert.equal(geo.isShortGoogleMapsUrl("https://evil.example/maps.app.goo.gl/x"), false);

    // 10+ stops: directions URL switches to multi-stop slash path, embed safely caps at MAX_EMBED_STOPS
    const manyStops = Array.from({ length: 12 }, (_, i) => ({ lat: 7.5 + i * 0.04, lng: 80.35 + i * 0.02 }));
    const manyDir = geo.buildGoogleMapsDirectionsUrl(shop, manyStops, true);
    assert.ok(manyDir.startsWith("https://www.google.com/maps/dir/7.4863%2C80.3623/"), "10+ stops must use slash path");
    assert.ok(manyDir.endsWith("/7.4863%2C80.3623"), "10+ stops round-trip must end at shop");
    const manyEmbed = geo.buildGoogleMapsRouteEmbedUrl(shop, manyStops, true);
    const toCount = (manyEmbed.match(/\+to:/g) || []).length;
    assert.equal(toCount, geo.MAX_EMBED_STOPS, "Embed preview must cap at MAX_EMBED_STOPS waypoints + return leg");

    // Verify listCustomersForRouting SQL passes read-only guard and MySQL translation
    const custSrc = fs.readFileSync(path.join(srcRoot, "lib", "queries", "customers.ts"), "utf8");
    const rm = custSrc.match(/export async function listCustomersForRouting[\s\S]*?`([\s\S]*?)`/);
    assert.ok(rm, "listCustomersForRouting SQL must exist");
    const rSql = rm[1].replace(
      /\$\{CUSTOMER_GROUPS\}/g,
      "grp AS (SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = 116 UNION ALL SELECT m.Code FROM Master1 m JOIN grp ON m.ParentGrp = grp.Code WHERE m.MasterType = 1)",
    );
    assertReadOnly(rSql);
    assert.ok(toMySql(rSql, {}).sql.includes("IFNULL("));
  });

  await runTest("Customer locations & delivery routes JSON store CRUD works in isolated data dir", async () => {
    const rStore = loadTs("lib/routes-store.ts");
    const shop = await rStore.saveShopLocation(
      { name: "MKC HQ", address: "Kurunegala", lat: 7.4863, lng: 80.3623 },
      "boss",
    );
    assert.equal(shop.name, "MKC HQ");

    const loc1 = await rStore.upsertCustomerLocation(
      { partyCode: 501, partyName: "Gunathilaka Agro", town: "Kekirawa", lat: 8.0398, lng: 80.5973, phone: "0771234567" },
      "boss",
    );
    assert.equal(loc1.partyCode, 501);
    assert.equal((await rStore.getCustomerLocation(501))?.town, "Kekirawa");

    const loc2 = await rStore.upsertCustomerLocation(
      { partyCode: 502, partyName: "Dambulla Traders", town: "Dambulla", lat: 7.8742, lng: 80.6511 },
      "boss",
    );
    assert.equal(loc2.partyCode, 502);

    const created = await rStore.createDeliveryRoute(
      {
        name: "Monday North Run",
        code: "RT-01",
        dayOfWeek: "Monday",
        driver: "Kamal",
        returnToShop: true,
        stops: [{ partyCode: 502, note: "Drop 10 bags" }, { partyCode: 501 }],
      },
      "boss",
    );
    assert.equal(created.stops.length, 2);
    assert.equal(created.returnToShop, true);

    const updated = await rStore.updateDeliveryRoute(
      created.id,
      { name: "Monday North Run Updated", returnToShop: true, stops: [{ partyCode: 501 }] },
      "boss",
    );
    assert.equal(updated?.name, "Monday North Run Updated");
    assert.equal(updated?.stops.length, 1);

    assert.equal(await rStore.deleteDeliveryRoute(created.id), true);
    assert.equal((await rStore.listDeliveryRoutes()).length, 0);

    assert.equal(await rStore.deleteCustomerLocation(501), true);
    assert.equal(await rStore.getCustomerLocation(501), null);
  });

  await runTest("WhatsApp Sri Lanka phone normalizer, EN/SI reminders & BUSY cheque parser work accurately", async () => {
    const wa = loadTs("lib/whatsapp.ts");
    assert.equal(wa.normalizeSriLankaPhone("077 123 4567"), "94771234567");
    assert.equal(wa.normalizeSriLankaPhone("+94 37-222-3344"), "94372223344");
    assert.equal(wa.normalizeSriLankaPhone("771234567"), "94771234567");
    assert.equal(wa.normalizeSriLankaPhone("123"), null);

    const url = wa.buildWhatsAppUrl("0771234567", "Hello MKC");
    assert.ok(url.startsWith("https://wa.me/94771234567?text="));

    const msgEn = wa.buildPaymentReminderMessage({
      companyName: "M.K.C. Trade Center",
      customerName: "Lalith Agro",
      totalOwed: 150000,
      lang: "en",
      bills: [{ refNo: "W-1509", dateIso: "2026-10-01", pending: 150000, daysOld: 65 }],
    });
    assert.ok(msgEn.includes("Lalith Agro") && msgEn.includes("W-1509"));

    const msgSi = wa.buildPaymentReminderMessage({
      companyName: "M.K.C. Trade Center",
      customerName: "Lalith Agro",
      totalOwed: 150000,
      lang: "si",
    });
    assert.ok(msgSi.includes("ආයුබෝවන්"));

    const p1 = wa.parseChequeNarration("COM-047999-05122026");
    assert.equal(p1.bank, "Commercial Bank");
    assert.equal(p1.chequeNo, "047999");
    assert.equal(p1.maturityDate, "2026-12-05");

    const p2 = wa.parseChequeNarration("047998-com b");
    assert.equal(p2.bank, "Commercial Bank");
    assert.equal(p2.chequeNo, "047998");

    const p3 = wa.parseChequeNarration("Boc");
    assert.equal(p3.bank, "Bank of Ceylon (BOC)");

    const p4 = wa.parseChequeNarration("sampath 123456 20/12/2026");
    assert.equal(p4.bank, "Sampath Bank");
    assert.equal(p4.chequeNo, "123456");
    assert.equal(p4.maturityDate, "2026-12-20");
  });

  await runTest("Collections CRM & Cheque Tracker JSON stores CRUD cleanly in isolated data dir", async () => {
    const cStore = loadTs("lib/collections-store.ts");
    const f = await cStore.addCollectionFollowUp(
      {
        partyCode: 701,
        partyName: "Lalith Agro Center",
        outcome: "promised",
        note: "Promised cheque on Friday",
        promisedAmount: 250000,
        promisedDate: "2026-12-18",
      },
      "boss",
    );
    assert.equal(f.partyCode, 701);
    assert.equal(f.promisedAmount, 250000);

    await cStore.saveCustomerPhoneOverride(701, "077 555 8899");
    const crm = await cStore.getCollectionsCrm();
    assert.equal(crm.followUps.length, 1);
    assert.equal(crm.phoneOverrides["701"], "077 555 8899");

    const rec = await cStore.upsertChequeTrack(
      {
        entryKey: "9001:1",
        vchCode: 9001,
        status: "deposited",
        bankOverride: "Commercial Bank",
        chequeNoOverride: "047999",
        maturityDateOverride: "2026-12-05",
      },
      "boss",
    );
    assert.equal(rec.status, "deposited");
    assert.equal((await cStore.getChequeTracker()).records["9001:1"]?.chequeNoOverride, "047999");

    assert.equal(await cStore.deleteCollectionFollowUp(f.id), true);
    assert.equal((await cStore.getCollectionsCrm()).followUps.length, 0);
  });

  await runTest("Phase 1 SQL queries (Data Health, BUSY Audit, Collections & Cheques) pass read-only guard and MySQL translation", async () => {
    const dh = loadTs("lib/queries/data-health.ts");
    const audit = loadTs("lib/queries/busy-audit.ts");
    const col = loadTs("lib/queries/collections.ts");

    for (const sqlBatch of [
      dh.SQL_DATA_HEALTH_ITEMS,
      dh.SQL_DATA_HEALTH_CREDITS,
      audit.SQL_BUSY_AUDIT_CHECKLIST,
      audit.SQL_BUSY_AUDIT_DELETIONS,
      col.SQL_COLLECTIONS_QUEUE,
      col.SQL_CHEQUE_REGISTER,
    ]) {
      assertReadOnly(sqlBatch);
      const translated = toMySql(sqlBatch, {});
      assert.ok(translated.sql.length > 40);
    }

    const parsedId = audit.parseDeletedIdentity("WHOLE SALE\u00ffW-0254\u00ff17-05-2026");
    assert.equal(parsedId.series, "WHOLE SALE");
    assert.equal(parsedId.vchNo, "W-0254");
    assert.equal(parsedId.vchDateLabel, "17-05-2026");
  });

  // ---- 6e. Phase 2: Day Close Z-Report, Bilingual Quotes, Suppliers/POs & Route Dispatch ----
  await runTest("Phase 2 WhatsApp builders format Z-Report, bilingual EN/SI Quote, and Supplier PO cleanly", () => {
    const wa = loadTs("lib/whatsapp.ts");
    const zMsg = wa.buildDayCloseSummaryMessage({
      companyName: "M.K.C. Trade Center",
      dateLabel: "13 Dec 2026",
      netSales: 485000,
      billsCount: 92,
      returnsTotal: 5000,
      cashAtTill: 210000,
      cardTotal: 45000,
      chequeTotal: 80000,
      creditSales: 150000,
      customerReceiptsCash: 60000,
      cashPaidOut: 15000,
      expectedDrawerCash: 255000,
      countedCash: 254500,
      variance: -500,
      counters: [{ name: "09RETAIL 1", bills: 70, sales: 210000 }],
    });
    assert.ok(zMsg.includes("Daily Z-Report") && zMsg.includes("Short") && zMsg.includes("09RETAIL 1"));

    const qEn = wa.buildQuoteWhatsAppMessage({
      companyName: "M.K.C. Trade Center",
      quoteNo: "QT-2026-0001",
      customerName: "Lalith Agro",
      items: [{ name: "VOVO LANKEM - 1KG", nameSl: "වොවෝ කිලෝ - 1", qtyLabel: "5 PKT", rate: 1200, discPct: 5, amount: 5700 }],
      subtotal: 6000,
      discountTotal: 300,
      grandTotal: 5700,
      lang: "en",
    });
    assert.ok(qEn.includes("QT-2026-0001") && qEn.includes("VOVO LANKEM"));

    const qSi = wa.buildQuoteWhatsAppMessage({
      companyName: "M.K.C. Trade Center",
      quoteNo: "QT-2026-0001",
      customerName: "Lalith Agro",
      items: [{ name: "VOVO LANKEM - 1KG", nameSl: "වොවෝ කිලෝ - 1", qtyLabel: "5 PKT", rate: 1200, discPct: 5, amount: 5700 }],
      subtotal: 6000,
      discountTotal: 300,
      grandTotal: 5700,
      lang: "si",
    });
    assert.ok(qSi.includes("මිල ඇස්තමේන්තුව") && qSi.includes("වොවෝ කිලෝ - 1"));

    const poMsg = wa.buildSupplierPoWhatsAppMessage({
      companyName: "M.K.C. Trade Center",
      poNo: "PO-2026-0001",
      supplierName: "Lankem Ceylon",
      items: [{ name: "VOVO LANKEM - 1KG", alias: "3059", qty: 20, unit: "PKT", estCost: 20000 }],
      totalEst: 20000,
      note: "Urgent delivery",
    });
    assert.ok(poMsg.includes("PO-2026-0001") && poMsg.includes("Lankem Ceylon") && poMsg.includes("20 PKT"));
  });

  await runTest("Phase 2 JSON stores (Day Close, Quotes, Suppliers/POs, Route Dispatches) CRUD cleanly in isolated dir", async () => {
    const dcStore = loadTs("lib/day-close-store.ts");
    const qStore = loadTs("lib/quotes-store.ts");
    const pStore = loadTs("lib/procurement-store.ts");
    const dStore = loadTs("lib/dispatch-store.ts");

    // 1. Day Close
    assert.equal(dcStore.computeCountedCash({ "5000": 10, "1000": 5, "500": 2, "100": 3 }, 75), 56375);
    const savedClose = await dcStore.saveDayClose(
      {
        date: "2026-12-13",
        openingFloat: 10000,
        expectedCash: 56000,
        notes: { "5000": 11, "1000": 1 },
        coinsAmount: 0,
        netSalesSnapshot: 120000,
        billsSnapshot: 24,
        note: "Balanced",
      },
      "boss",
    );
    assert.equal(savedClose.countedCash, 56000);
    assert.equal(savedClose.variance, 0);
    assert.equal((await dcStore.listDayCloses()).length, 1);
    assert.equal(await dcStore.deleteDayClose("2026-12-13"), true);

    // 2. Quotations
    const qt = await qStore.createQuote(
      {
        partyCode: 701,
        customerName: "Lalith Agro",
        customerPhone: "0771234567",
        items: [
          {
            itemCode: 4225,
            name: "VOVO LANKEM - 1KG",
            nameSl: "වොවෝ කිලෝ - 1",
            unit: "PKT",
            isLoose: false,
            qty: 5,
            listPrice: 1200,
            discPct: 10,
            netRate: 1080,
            amount: 5400,
          },
        ],
      },
      "boss",
    );
    assert.ok(qt.quoteNo.startsWith("QT-"));
    assert.equal(qt.subtotal, 6000);
    assert.equal(qt.discountTotal, 600);
    assert.equal(qt.grandTotal, 5400);
    const qtSent = await qStore.updateQuoteStatus(qt.id, "sent", "boss");
    assert.equal(qtSent?.status, "sent");
    assert.equal(await qStore.deleteQuote(qt.id), true);

    // 3. Supplier Contacts & Purchase Orders
    const contact = await pStore.upsertSupplierContact(
      { supplierCode: 501, supplierName: "Lankem Ceylon", repName: "Nimal", phone: "0779998888", leadTimeDays: 4 },
      "boss",
    );
    assert.equal(contact.repName, "Nimal");
    assert.equal((await pStore.listSupplierContacts())[501]?.phone, "0779998888");
    const po = await pStore.createPurchaseOrder(
      {
        supplierCode: 501,
        supplierName: "Lankem Ceylon",
        items: [{ itemCode: 4225, name: "VOVO LANKEM - 1KG", unit: "PKT", qty: 25, estUnitCost: 950, estTotal: 23750 }],
      },
      "boss",
    );
    assert.ok(po.poNo.startsWith("PO-"));
    assert.equal(po.totalEst, 23750);
    assert.equal((await pStore.updatePurchaseOrderStatus(po.id, "sent", "boss"))?.status, "sent");
    assert.equal(await pStore.deletePurchaseOrder(po.id), true);

    // 4. Route Dispatches & Stop POD Check-In
    const disp = await dStore.createDispatch(
      {
        routeId: "rt-1",
        routeName: "Galgamuwa North Run",
        dispatchDate: "2026-12-13",
        invoiceFrom: "2026-12-13",
        invoiceTo: "2026-12-13",
        driver: "Saman",
        vehicleNo: "WP-LG-4421",
        stops: [
          {
            partyCode: 701,
            partyName: "Lalith Agro",
            order: 1,
            invoicesCount: 2,
            invoiceTotal: 85000,
            invoiceNos: ["W-1510", "W-1511"],
            balanceOwed: 120000,
          },
        ],
        loadItems: [{ itemCode: 4225, name: "VOVO LANKEM - 1KG", unit: "PKT", totalQty: 10, billCount: 2, totalAmount: 12000 }],
        totalInvoiceValue: 85000,
      },
      "boss",
    );
    assert.ok(disp.dispatchNo.startsWith("DSP-"));
    const checked = await dStore.updateDispatchStop(
      disp.id,
      701,
      { status: "delivered", cashCollected: 30000, chequeCollected: 55000, chequeNote: "COM-049999", podNote: "Signed by owner" },
      "boss",
    );
    assert.equal(checked?.totalCashCollected, 30000);
    assert.equal(checked?.totalChequeCollected, 55000);
    assert.equal(checked?.stops[0]?.status, "delivered");
    assert.equal((await dStore.updateDispatchStatus(disp.id, "completed", "boss"))?.status, "completed");
    assert.equal(await dStore.deleteDispatch(disp.id), true);
  });

  await runTest("Phase 2 SQL queries (Day Close, Suppliers, Reorder, Dispatch) pass read-only guard and MySQL translation", () => {
    const dc = loadTs("lib/queries/day-close.ts");
    const sup = loadTs("lib/queries/suppliers.ts");
    const dsp = loadTs("lib/queries/dispatch.ts");

    for (const [label, sqlBatch, params] of [
      ["SQL_DAY_CLOSE", dc.SQL_DAY_CLOSE, { day: "2026-12-13" }],
      ["SQL_SUPPLIERS_LIST", sup.SQL_SUPPLIERS_LIST, {}],
      ["SQL_SUPPLIER_DETAIL", sup.SQL_SUPPLIER_DETAIL, { code: 501 }],
      ["SQL_REORDER_PLAN", sup.SQL_REORDER_PLAN, {}],
      ["SQL_DISPATCH_MANIFEST", dsp.SQL_DISPATCH_MANIFEST, { p0: 701, from: "2026-12-13", to: "2026-12-13" }],
    ]) {
      assertReadOnly(sqlBatch);
      const translated = toMySql(sqlBatch, params);
      assert.ok(translated.sql.length > 40, `${label} MySQL translation unexpectedly empty`);
    }
  });

  // ---- 6f. Phase 3: Ask BusyPos AI, Yala/Maha Seasonal Planner, Push Channels & Offline Prices ----
  await runTest("Phase 3 Ask BusyPos AI anonymizer & read-only tool registry work safely", () => {
    const aiTools = loadTs("lib/ai/tools.ts");
    assert.ok(Array.isArray(aiTools.AI_COPILOT_TOOLS) && aiTools.AI_COPILOT_TOOLS.length >= 8);

    const masked = aiTools.createNameMasker(false);
    const c1 = masked.mask("Lalith Agro Center");
    const c2 = masked.mask("Galgamuwa Farm Shop");
    assert.equal(c1, "CUST_01");
    assert.equal(c2, "CUST_02");
    assert.equal(masked.mask("Lalith Agro Center"), "CUST_01");
    const restored = masked.restore("Top debtors are CUST_01 (Rs. 200,000) and CUST_02 (Rs. 150,000).");
    assert.ok(restored.includes("Lalith Agro Center") && restored.includes("Galgamuwa Farm Shop"));

    const plain = aiTools.createNameMasker(true);
    assert.equal(plain.mask("Lalith Agro Center"), "Lalith Agro Center");
  });

  await runTest("Phase 3 Yala/Maha Seasonal Planner queries pass read-only guard, MySQL translation & season classifier", () => {
    const seasonal = loadTs("lib/queries/seasonal.ts");
    assert.equal(seasonal.agroSeasonOfMonth(5), "yala");
    assert.equal(seasonal.agroSeasonOfMonth(11), "maha");
    assert.equal(seasonal.agroSeasonOfMonth(1), "maha");
    assert.equal(seasonal.agroSeasonOfMonth(3), "inter");
    assert.equal(seasonal.agroSeasonOfMonth(9), "inter");

    for (const [label, sqlBatch, params] of [
      ["SQL_SEASONAL_OVERVIEW", seasonal.SQL_SEASONAL_OVERVIEW, {}],
      ["SQL_SEASONAL_WINDOW", seasonal.SQL_SEASONAL_WINDOW, { winFrom: "2025-12-01", winTo: "2026-01-15" }],
    ]) {
      assertReadOnly(sqlBatch);
      const translated = toMySql(sqlBatch, params);
      assert.ok(translated.sql.length > 40, `${label} MySQL translation unexpectedly empty`);
    }
  });

  await runTest("Phase 3 Push Channels encryption, SSRF webhook guard, ledger CRUD & Offline Price search work accurately", async () => {
    const push = loadTs("lib/push-channels.ts");
    const offline = loadTs("lib/offline-prices.ts");

    // Encryption round-trip & redaction
    const sealedTok = push.sealTelegramToken("123456:TEST-BOT-TOKEN");
    assert.ok(!sealedTok.includes("TEST-BOT-TOKEN"));
    assert.equal(push.openTelegramToken(sealedTok), "123456:TEST-BOT-TOKEN");

    const sealedUrl = push.sealWebhookUrl("https://hooks.slack.com/services/T00/B00/XXX");
    assert.ok(!sealedUrl.includes("hooks.slack.com"));
    assert.equal(push.openWebhookUrl(sealedUrl), "https://hooks.slack.com/services/T00/B00/XXX");

    const pub = push.toPublicPushSettings({
      enabled: true,
      telegramEnabled: true,
      telegramBotTokenSealed: sealedTok,
      telegramChatId: "998877",
      webhookEnabled: true,
      webhookUrlSealed: sealedUrl,
      dailyDigestEnabled: true,
      dailyDigestHour: 20,
      alertNegativeStock: true,
      alertDeletedVouchers: true,
      alertChequeMaturity: true,
    });
    assert.equal(pub.hasTelegramToken, true);
    assert.equal(pub.hasWebhookUrl, true);
    assert.equal("telegramBotTokenSealed" in pub, false);

    // SSRF guard
    assert.equal(push.validateWebhookUrl("https://hooks.slack.com/services/T00/B00/XXX"), null);
    assert.ok(push.validateWebhookUrl("http://127.0.0.1:8080/hook") !== null);
    assert.ok(push.validateWebhookUrl("http://169.254.169.254/latest/meta-data") !== null);
    assert.ok(push.validateWebhookUrl("file:///etc/passwd") !== null);

    // Push deduplication log CRUD
    await push.recordPushEvent({
      key: "digest:2026-12-13",
      kind: "digest",
      channels: ["Telegram"],
      ok: true,
      summary: "Daily Owner Digest",
      sentAt: new Date().toISOString(),
    });
    assert.equal(await push.wasPushSent("digest:2026-12-13"), true);
    assert.equal(await push.wasPushSent("digest:2026-12-14"), false);

    // Offline Price List bilingual search
    const sampleItems = [
      { code: 4225, alias: "3059", name: "VOVO LANKEM - 1KG", nameSl: "වොවෝ කිලෝ - 1", unit: "PKT", altUnit: null, conv: 0, salePrice: 1200, wholesalePrice: 1100, loosePrice: 0, supplier: "Lankem", stock: 12 },
      { code: 1264, alias: "1264", name: "UREA BAUR - 50KG", nameSl: "යූරියා 50KG", unit: "BAG", altUnit: "KG", conv: 50, salePrice: 9500, wholesalePrice: 9200, loosePrice: 200, supplier: "Baur", stock: 40 },
    ];
    assert.equal(offline.filterOfflineSnapshot(sampleItems, "වොවෝ").length, 1);
    assert.equal(offline.filterOfflineSnapshot(sampleItems, "3059")[0]?.code, 4225);
    assert.equal(offline.filterOfflineSnapshot(sampleItems, "baur urea")[0]?.code, 1264);
  });

  await runTest("Live New Sale alert math (exact, overpayment, balance due), dedup ledger, defaults, and SQL", async () => {
    const {
      computeBusyTendered,
      computeSaleBalance,
      formatBusySaleTime,
      claimUnseenSaleIds,
      DEFAULT_LIVE_SALES_FIELDS,
      LIVE_SALES_FIELD_PRESETS,
      normalizeLiveSalesFields,
      countEnabledLiveSalesFields,
      detectLiveSalesPreset,
    } = loadTs("lib/live-sale-math.ts");
    const { money } = loadTs("lib/format.ts");
    const store = loadTs("lib/store.ts");

    // 1. Exact payment -> "Balance" 0.00
    const exact = computeSaleBalance({ total: 1850, tendered: 1850 });
    assert.equal(exact.balanceLabel, "Balance");
    assert.equal(exact.isBalanceDue, false);
    assert.equal(exact.balanceDisplay, 0);
    assert.equal(money(exact.balanceDisplay), "0.00");

    // 2. Overpayment -> "Balance" 150.00
    const over = computeSaleBalance({ total: 1850, tendered: 2000 });
    assert.equal(over.balanceLabel, "Balance");
    assert.equal(over.isBalanceDue, false);
    assert.equal(over.balanceDisplay, 150);
    assert.equal(money(over.total), "1,850.00");
    assert.equal(money(over.tendered), "2,000.00");
    assert.equal(money(over.balanceDisplay), "150.00");

    // 3. Underpayment & pure credit -> "Balance due" as positive amount
    const under = computeSaleBalance({ total: 1850, tendered: 1000 });
    assert.equal(under.balanceLabel, "Balance due");
    assert.equal(under.isBalanceDue, true);
    assert.equal(under.balanceSigned, -850);
    assert.equal(under.balanceDisplay, 850);
    assert.equal(money(under.balanceDisplay), "850.00");

    const credit = computeSaleBalance({ total: 13870, tendered: 0 });
    assert.equal(credit.balanceLabel, "Balance due");
    assert.equal(credit.isBalanceDue, true);
    assert.equal(credit.balanceDisplay, 13870);

    // 4. Floating-point cent precision + savedBalance override
    const floatCase = computeSaleBalance({ total: 1850.05, tendered: 2000 });
    assert.equal(floatCase.balanceDisplay, 149.95);
    assert.equal(money(floatCase.balanceDisplay), "149.95");
    const sumFloat = computeSaleBalance({ total: 0.1 + 0.2, tendered: 0.3 });
    assert.equal(sumFloat.balanceDisplay, 0);
    assert.equal(sumFloat.isBalanceDue, false);
    const savedOverride = computeSaleBalance({ total: 500, tendered: 500, savedBalance: -42.5 });
    assert.equal(savedOverride.balanceLabel, "Balance due");
    assert.equal(savedOverride.balanceDisplay, 42.5);

    // 5. BUSY POSDet CashRecdAmt + Card + Cheque derivation & CreationTime formatting
    assert.equal(computeBusyTendered({ cash: 1850, cashRecd: 2000, card: 0, cheque: 0 }), 2000);
    assert.equal(computeBusyTendered({ cash: 500, cashRecd: 0, card: 300.25, cheque: 0 }), 800.25);
    assert.equal(computeBusyTendered({ cash: 0, cashRecd: null, card: 0, cheque: 0 }), 0);
    assert.equal(formatBusySaleTime("1899-12-30T14:45:12.000Z"), "2:45 PM");
    assert.equal(formatBusySaleTime("1899-12-30T09:05:00.000Z"), "9:05 AM");

    // 6. Five quick sales deduplication across tabs / refreshes / reconnects
    const burst = claimUnseenSaleIds([1041, 1042, 1043, 1044, 1045], []);
    assert.deepEqual(burst.claimed, [1041, 1042, 1043, 1044, 1045]);
    const replay = claimUnseenSaleIds([1043, 1044, 1045, 1046], burst.updatedLedger);
    assert.deepEqual(replay.claimed, [1046], "Previously alerted sale IDs must never re-alert");

    // 7. Settings defaults: Windows notifications ON, sound OFF, minimal 4 popup details by default
    const freshDefaults = store.DEFAULT_SETTINGS ?? (await store.getSettings());
    assert.equal(freshDefaults.liveSales.windowsNotifications, true);
    assert.equal(freshDefaults.liveSales.sound, false);
    assert.deepEqual(freshDefaults.liveSales.fields, DEFAULT_LIVE_SALES_FIELDS);
    assert.equal(freshDefaults.liveSales.fields.counter, true);
    assert.equal(freshDefaults.liveSales.fields.customer, true);
    assert.equal(freshDefaults.liveSales.fields.invoiceNo, true);
    assert.equal(freshDefaults.liveSales.fields.amount, true);
    assert.equal(freshDefaults.liveSales.fields.payment, false);
    assert.equal(freshDefaults.liveSales.fields.settlement, false);
    assert.equal(freshDefaults.liveSales.fields.items, false);
    assert.equal(freshDefaults.liveSales.fields.discount, false);
    assert.equal(freshDefaults.liveSales.fields.meta, false);
    assert.equal(countEnabledLiveSalesFields(freshDefaults.liveSales.fields), 4);
    assert.equal(detectLiveSalesPreset(freshDefaults.liveSales.fields), "minimal");

    // Custom popup details normalization, preset detection, empty-guard fallback & persistence
    const customFields = normalizeLiveSalesFields({
      counter: true,
      customer: false,
      invoiceNo: true,
      amount: true,
      payment: true,
    });
    assert.equal(customFields.customer, false);
    assert.equal(customFields.payment, true);
    assert.equal(countEnabledLiveSalesFields(customFields), 4);
    assert.equal(detectLiveSalesPreset(customFields), "custom");
    assert.equal(detectLiveSalesPreset(LIVE_SALES_FIELD_PRESETS.standard.fields), "standard");
    assert.equal(detectLiveSalesPreset(LIVE_SALES_FIELD_PRESETS.detailed.fields), "detailed");

    const allOffFallback = normalizeLiveSalesFields({
      counter: false,
      customer: false,
      invoiceNo: false,
      amount: false,
      payment: false,
      settlement: false,
      items: false,
      discount: false,
      meta: false,
    });
    assert.deepEqual(allOffFallback, DEFAULT_LIVE_SALES_FIELDS, "All-off fields must fall back to minimal defaults");

    const savedLive = await store.updateSettings((s) => ({
      ...s,
      liveSales: { ...s.liveSales, fields: customFields },
    }));
    assert.deepEqual(savedLive.liveSales.fields, customFields);

    // 8. Live sales SQL passes read-only guard and T-SQL -> MySQL translation
    const vouchersSrc = fs.readFileSync(path.join(srcRoot, "lib", "queries", "vouchers.ts"), "utf8");
    const liveMatch = vouchersSrc.match(/export async function getNewSalesAfter[\s\S]*?queryMany\(\s*`([\s\S]*?)`/);
    assert.ok(liveMatch, "getNewSalesAfter SQL must exist in vouchers.ts");
    const liveSql = liveMatch[1]
      .replace(/\$\{VCH\.SALES\}/g, "9")
      .replace(/\$\{GROUP\.CUSTOMERS\}/g, "116")
      .replace(/\$\{GROUP\.CASH_IN_HAND\}/g, "111");
    assertReadOnly(liveSql);
    const translated = toMySql(liveSql, { after: 54000 });
    assert.ok(
      translated.sql.includes("CashRecdAmt") && translated.sql.includes("CreatedBy") && translated.sql.includes("LIMIT 20"),
      "Live sales SQL must include CashRecdAmt, CreatedBy, and translate TOP 20 -> LIMIT 20",
    );

    const linesMatch = vouchersSrc.match(/const \[lineRows, auditRows\] = await queryMany\(\s*`([\s\S]*?)`/);
    assert.ok(linesMatch, "getNewSalesAfter line-items & CheckList SQL must exist in vouchers.ts");
    const linesSql = linesMatch[1].replace(/\$\{vchCodes\.join\(","\)\}/g, "54227,54228");
    assertReadOnly(linesSql);
    const linesTranslated = toMySql(linesSql, {});
    assert.ok(
      linesTranslated.sql.includes("IFNULL(") && linesTranslated.sql.includes("Tran2") && linesTranslated.sql.includes("CheckList"),
      "Line items & CheckList SQL must translate cleanly",
    );
  });

  // ---- 6h. Text.lk v3 SMS Gateway (Strictly Mocked — Never Sends Real SMS) ----
  await runTest("Text.lk SMS template engine, GSM-7 vs Sinhala/Tamil/Emoji part calculator, and Sri Lanka phone normalizer", () => {
    const tpl = loadTs("lib/sms-templates.ts");

    // 1. All automatic SMS switches default to OFF
    assert.equal(Object.values(tpl.DEFAULT_SMS_EVENTS).every((v) => v === false), true);
    assert.equal(tpl.SMS_EVENTS.length, 10);

    // 2. Sri Lanka phone normalization (local 07x, +94, 0094, 9-digit, multi-number with landline)
    assert.deepEqual(tpl.normalizeSriLankaSmsPhone("0771234567"), { ok: true, phone: "94771234567" });
    assert.deepEqual(tpl.normalizeSriLankaSmsPhone("+94 77-123-4567"), { ok: true, phone: "94771234567" });
    assert.deepEqual(tpl.normalizeSriLankaSmsPhone("0094 71 987 6543"), { ok: true, phone: "94719876543" });
    assert.deepEqual(tpl.normalizeSriLankaSmsPhone("761112233"), { ok: true, phone: "94761112233" });
    assert.deepEqual(tpl.normalizeSriLankaSmsPhone("0372223344 / 0771234567"), { ok: true, phone: "94771234567" });

    // Invalid, missing & landline rejection with explicit reason
    const missing = tpl.normalizeSriLankaSmsPhone("   ");
    assert.equal(missing.ok, false);
    assert.match(missing.reason, /missing/i);

    const landline = tpl.normalizeSriLankaSmsPhone("037 222 3344");
    assert.equal(landline.ok, false);
    assert.match(landline.reason, /landline/i);

    const bad = tpl.normalizeSriLankaSmsPhone("12345");
    assert.equal(bad.ok, false);
    assert.match(bad.reason, /invalid/i);

    // 3. GSM-7 (160 single / 153 multi) vs Unicode Sinhala, Tamil & Emoji (70 single / 67 multi)
    const gsmSingle = tpl.measureSms("A".repeat(160));
    assert.equal(gsmSingle.encoding, "gsm7");
    assert.equal(gsmSingle.parts, 1);
    assert.equal(gsmSingle.isMultiPart, false);

    const gsmMulti = tpl.measureSms("A".repeat(161));
    assert.equal(gsmMulti.encoding, "gsm7");
    assert.equal(gsmMulti.parts, 2);
    assert.equal(gsmMulti.isMultiPart, true);

    const sinhala = tpl.measureSms("ආයුබෝවන් M.K.C. Trade Center වෙතින් ඔබගේ බිල්පත ලැබුණි.");
    assert.equal(sinhala.encoding, "unicode");
    assert.equal(sinhala.singleLimit, 70);
    assert.equal(sinhala.parts, 1);

    const tamilMulti = tpl.measureSms("வணக்கம் ".repeat(12)); // 96 UTF-16 code units -> 2 Unicode parts (67/part)
    assert.equal(tamilMulti.encoding, "unicode");
    assert.equal(tamilMulti.parts, 2);
    assert.equal(tamilMulti.isMultiPart, true);

    // 4. Template validation blocks empty, unknown placeholder, or unclosed braces
    assert.equal(tpl.validateSmsTemplate("sale_completed", "   ").ok, false);
    const unknownPh = tpl.validateSmsTemplate("sale_completed", "Hello {customer_name}, secret {api_token}");
    assert.equal(unknownPh.ok, false);
    assert.match(unknownPh.error, /Unknown placeholder "\{api_token\}"/);
    assert.equal(tpl.validateSmsTemplate("sale_completed", "Broken {customer_name").ok, false);

    // 5. Rendering blocks any unfilled placeholder
    const unfilled = tpl.renderSmsTemplate(
      "sale_completed",
      "Bill #{invoice_no} for {customer_name}: Rs.{total}",
      { invoice_no: "A-100", customer_name: "", total: "1,500.00" },
    );
    assert.equal(unfilled.ok, false);
    assert.match(unfilled.error, /\{customer_name\}/);
  });

  await runTest("Text.lk v3 SMS service: mocked connection test, both response formats, 10 events, dedup, template edit/reset, outage resilience, manual resend & token secrecy", async () => {
    const store = loadTs("lib/store.ts");
    const tpl = loadTs("lib/sms-templates.ts");
    const sms = loadTs("lib/sms-service.ts");

    const prevToken = process.env.TEXTLK_API_TOKEN;
    const prevSender = process.env.TEXTLK_SENDER_ID;
    const prevBase = process.env.TEXTLK_BASE_URL;

    const FAKE_TOKEN = "TLK_FAKE_UNIT_TEST_SECRET_9988776655";
    process.env.TEXTLK_API_TOKEN = FAKE_TOKEN;
    process.env.TEXTLK_SENDER_ID = "MKCTC";
    process.env.TEXTLK_BASE_URL = "https://app.text.lk/api/v3";

    const calls = [];
    let mockHandler = async () => new Response(JSON.stringify({ status: "success", data: { uid: "tlk_default" } }), { status: 200 });

    sms.setSmsFetchForTests(async (url, init) => {
      calls.push({ url: String(url), init });
      return mockHandler(String(url), init);
    });
    sms.resetSmsTestStateForTests();

    try {
      // 0. Default settings must have automatic SMS turned OFF
      const initialSettings = await store.getSettings();
      assert.equal(initialSettings.sms.enabled, false);
      for (const k of tpl.SMS_EVENT_KEYS) {
        assert.equal(initialSettings.sms.events[k], false, `Event ${k} must start OFF`);
      }

      // Block legacy /api/http/ endpoint
      assert.ok(sms.validateTextLkBaseUrl("https://app.text.lk/api/http") !== null);
      assert.ok(sms.validateTextLkBaseUrl("http://app.text.lk/api/v3") !== null);
      assert.equal(sms.validateTextLkBaseUrl("https://app.text.lk/api/v3"), null);

      // Public connection info never leaks token
      const connInfo = sms.getPublicSmsConnectionInfo();
      assert.equal(connInfo.configured, true);
      assert.equal(connInfo.senderId, "MKCTC");
      assert.equal(JSON.stringify(connInfo).includes(FAKE_TOKEN), false);

      // 1. Test SMS with valid token (Format A: status="success", data.uid) + wrong token error + token redaction
      mockHandler = async (url, init) => {
        assert.equal(url, "https://app.text.lk/api/v3/sms/send");
        assert.equal(init.method, "POST");
        assert.equal(init.headers.Authorization, `Bearer ${FAKE_TOKEN}`);
        assert.equal(init.headers.Accept, "application/json");
        const body = JSON.parse(init.body);
        assert.equal(body.type, "plain");
        assert.equal(body.sender_id, "MKCTC");
        assert.equal(body.recipient, "94771234567");
        return new Response(JSON.stringify({ status: "success", data: { uid: "uid_test_101", status: "queued" } }), { status: 200 });
      };
      const testOk = await sms.sendTestSms({ rawPhone: "077 123 4567", triggeredBy: "admin" });
      assert.equal(testOk.ok, true);
      assert.equal(testOk.entry?.status, "sent", "Accepted SMS must be 'sent', not 'delivered' until confirmed");
      assert.equal(testOk.entry?.providerId, "uid_test_101");

      // Rapid repeat test click hits server cooldown without calling Text.lk again
      const countBeforeCooldown = calls.length;
      const cooldownRes = await sms.sendTestSms({ rawPhone: "0771234567", triggeredBy: "admin" });
      assert.equal(cooldownRes.ok, false);
      assert.ok(cooldownRes.cooldownSeconds >= 1);
      assert.equal(calls.length, countBeforeCooldown);

      // Wrong token / 401 response that accidentally echoes the secret token must be redacted everywhere
      sms.resetSmsTestStateForTests();
      mockHandler = async () =>
        new Response(
          JSON.stringify({ status: "error", message: `Unauthenticated token ${FAKE_TOKEN} (Bearer ${FAKE_TOKEN})` }),
          { status: 401 },
        );
      const testBadTok = await sms.sendTestSms({ rawPhone: "+94771234567", triggeredBy: "admin" });
      assert.equal(testBadTok.ok, false);
      assert.match(testBadTok.error, /HTTP 401/);
      assert.equal(testBadTok.error.includes(FAKE_TOKEN), false, "Error must never contain raw token");
      assert.equal(testBadTok.entry?.error?.includes(FAKE_TOKEN), false, "Logged error must never contain raw token");

      // Also verify Format B (status: true, data: { sms_id: "90881" })
      mockHandler = async () =>
        new Response(JSON.stringify({ status: true, data: { sms_id: 90881 } }), { status: 200 });

      // Enable master + all 10 events for isolated event verification
      await store.updateSettings((s) => ({
        ...s,
        companyName: "M.K.C. Trade Center",
        business: { ...s.business, phone: "0372253344" },
        sms: {
          ...s.sms,
          enabled: true,
          ownerPhone: "0770001122",
          events: Object.fromEntries(tpl.SMS_EVENT_KEYS.map((k) => [k, true])),
        },
      }));

      // 2. All 10 events render real values and deduplicate once per (event, recordKey) even on concurrent double-trigger
      const eventPayloads = [
        ["sale_completed", "vch:5001", "0771112233", { customer_name: "Lalith Agro", invoice_no: "A-5001", total: "1,850.00", paid: "2,000.00", balance: "150.00", date: "16 Dec 2026" }],
        ["credit_sale_due", "vch:5002", "+94772223344", { customer_name: "Lalith Agro", invoice_no: "W-5002", total: "13,870.00", paid: "0.00", balance_due: "13,870.00", date: "16 Dec 2026" }],
        ["payment_received", "rec:6001", "0713334455", { customer_name: "Lalith Agro", receipt_no: "R-6001", amount: "25,000.00", payment_mode: "Cash", date: "16 Dec 2026" }],
        ["collection_followup", "fu:1", "0774445566", { customer_name: "Lalith Agro", promised_amount: "50,000.00", promised_date: "20 Dec 2026", date: "16 Dec 2026" }],
        ["cheque_status_changed", "chq:1:bounced", "0775556677", { customer_name: "Lalith Agro", cheque_no: "482910", bank: "BOC", amount: "45,000.00", status: "BOUNCED", date: "16 Dec 2026" }],
        ["quote_sent", "qt:1", "0776667788", { customer_name: "Rathnayake Farms", quote_no: "QT-2026-0001", item_count: "4", total: "18,450.00", valid_until: "23 Dec 2026" }],
        ["dispatch_out", "dsp:1:stop:701", "0777778899", { customer_name: "Rathnayake Farms", dispatch_no: "DSP-2026-0001", invoice_nos: "W-1520", total: "13,870.00", driver: "Kamal (WP LB-4521)", date: "16 Dec 2026" }],
        ["dispatch_delivered", "dsp:1:pod:701:delivered", "0778889900", { customer_name: "Rathnayake Farms", dispatch_no: "DSP-2026-0001", status: "DELIVERED", collected: "13,870.00", date: "16 Dec 2026" }],
        ["po_sent", "po:1", "0769990011", { supplier_name: "Lankem Ceylon", rep_name: "Nimal", po_no: "PO-2026-0001", item_count: "6", total: "145,000.00", date: "16 Dec 2026" }],
        ["day_close_saved", "day:2026-12-16", "0770001122", { date: "16 Dec 2026", net_sales: "482,500.00", bills_count: "94", counted_cash: "215,400.00", expected_cash: "215,400.00", variance: "0.00", closed_by: "admin" }],
      ];

      for (const [ev, key, phone, values] of eventPayloads) {
        const before = calls.length;
        const [first, second] = await Promise.all([
          sms.sendEventSms({ event: ev, recordKey: key, rawPhone: phone, values, triggeredBy: "test" }),
          sms.sendEventSms({ event: ev, recordKey: key, rawPhone: phone, values, triggeredBy: "test" }),
        ]);
        const actions = [first.action, second.action].sort();
        assert.deepEqual(actions, ["duplicate", "sent"], `Event ${ev} must send once and deduplicate concurrent call`);
        assert.equal(calls.length, before + 1, `Event ${ev} must call Text.lk exactly once`);
        const winner = first.action === "sent" ? first : second;
        assert.equal(winner.entry.providerId, "90881");
        assert.equal(tpl.hasUnfilledPlaceholders(winner.entry.message), false);
      }

      // 3. Invalid / landline / missing phone skipped and logged without calling Text.lk
      const beforeSkip = calls.length;
      const skipRes = await sms.sendEventSms({
        event: "sale_completed",
        recordKey: "vch:landline-only",
        rawPhone: "0372223344",
        values: { customer_name: "Town Hardware", invoice_no: "A-5099", total: "500.00", paid: "500.00", balance: "0.00", date: "16 Dec 2026" },
      });
      assert.equal(skipRes.action, "skipped");
      assert.equal(skipRes.entry.status, "skipped");
      assert.match(skipRes.entry.error, /landline/i);
      assert.equal(calls.length, beforeSkip);

      // 4. Edited template (including Sinhala Unicode) is used for next SMS, and reset restores default
      await store.updateSettings((s) => ({
        ...s,
        sms: {
          ...s.sms,
          templates: {
            ...s.sms.templates,
            quote_sent: "මිල ගණන් {quote_no}: {customer_name} සඳහා Rs.{total} ({valid_until} දක්වා).",
          },
        },
      }));
      const customRes = await sms.sendEventSms({
        event: "quote_sent",
        recordKey: "qt:sinhala-2",
        rawPhone: "+94771234567",
        values: { customer_name: "සමන්", quote_no: "QT-2026-0002", item_count: "2", total: "4,200.00", valid_until: "25 Dec 2026" },
      });
      assert.equal(customRes.action, "sent");
      assert.ok(customRes.entry.message.includes("මිල ගණන් QT-2026-0002: සමන් සඳහා Rs.4,200.00"));
      assert.equal(customRes.entry.encoding, "unicode");

      // Reset template to default and verify next SMS uses default template
      await store.updateSettings((s) => ({
        ...s,
        sms: {
          ...s.sms,
          templates: {
            ...s.sms.templates,
            quote_sent: tpl.DEFAULT_SMS_TEMPLATES.quote_sent,
          },
        },
      }));
      const resetRes = await sms.sendEventSms({
        event: "quote_sent",
        recordKey: "qt:default-3",
        rawPhone: "0771234567",
        values: { customer_name: "Rathnayake Farms", quote_no: "QT-2026-0003", item_count: "3", total: "9,100.00", valid_until: "28 Dec 2026" },
      });
      assert.equal(resetRes.action, "sent");
      assert.ok(resetRes.entry.message.startsWith("Dear Rathnayake Farms, quotation QT-2026-0003"));

      // 5. Text.lk outage / timeout never throws, never auto-retries, logs failed, and manual Resend + Delivery Check work
      mockHandler = async () => {
        const err = new Error("The operation was aborted due to timeout");
        err.name = "TimeoutError";
        throw err;
      };
      const beforeOutage = calls.length;
      const outageRes = await sms.sendEventSms({
        event: "payment_received",
        recordKey: "rec:outage-1",
        rawPhone: "0771234567",
        values: { customer_name: "Lalith Agro", receipt_no: "R-7777", amount: "10,000.00", payment_mode: "Cash", date: "16 Dec 2026" },
      });
      assert.equal(outageRes.action, "failed");
      assert.equal(calls.length, beforeOutage + 1, "Must NOT auto-retry on timeout");
      assert.match(outageRes.entry.error, /timed out/i);

      // Gateway recovers -> manual Resend succeeds, then Check status upgrades 'sent' -> 'delivered'
      mockHandler = async (url) => {
        if (url.endsWith("/sms/uid_recovered_77")) {
          return new Response(JSON.stringify({ status: "success", data: { uid: "uid_recovered_77", status: "delivered" } }), { status: 200 });
        }
        return new Response(JSON.stringify({ status: "success", data: { uid: "uid_recovered_77" } }), { status: 200 });
      };
      const resent = await sms.resendFailedSms(outageRes.entry.id, "admin");
      assert.equal(resent.ok, true);
      assert.equal(resent.entry?.status, "sent");
      assert.equal(resent.entry?.providerId, "uid_recovered_77");
      assert.equal(resent.entry?.resendCount, 1);

      const delivered = await sms.refreshSmsDeliveryStatus(outageRes.entry.id);
      assert.equal(delivered.ok, true);
      assert.equal(delivered.entry?.status, "delivered");

      // 6. Token secrecy audit across disk logs, .env.example, and SQL read-only/MySQL compatibility
      const historyOnDisk = fs.readFileSync(path.join(tempDataDir, "sms-history.json"), "utf8");
      const activityOnDisk = fs.readFileSync(path.join(tempDataDir, "activity.jsonl"), "utf8");
      const envExample = fs.readFileSync(path.join(root, ".env.example"), "utf8");
      assert.equal(historyOnDisk.includes(FAKE_TOKEN), false, "sms-history.json must never contain token");
      assert.equal(activityOnDisk.includes(FAKE_TOKEN), false, "activity.jsonl must never contain token");
      assert.ok(envExample.includes("TEXTLK_API_TOKEN=") && !envExample.includes(FAKE_TOKEN));

      for (const [label, sqlText, params] of [
        ["SQL_PARTY_PHONE", sms.SQL_PARTY_PHONE, { code: 501 }],
        ["SQL_LATEST_RECEIPT_CODE", sms.SQL_LATEST_RECEIPT_CODE, {}],
        ["SQL_NEW_RECEIPTS_AFTER", sms.SQL_NEW_RECEIPTS_AFTER, { after: 40000 }],
      ]) {
        assertReadOnly(sqlText);
        const tr = toMySql(sqlText, params);
        assert.ok(tr.sql.length > 25, `${label} must translate cleanly to MySQL`);
      }
    } finally {
      sms.setSmsFetchForTests(null);
      sms.resetSmsTestStateForTests();
      if (prevToken === undefined) delete process.env.TEXTLK_API_TOKEN;
      else process.env.TEXTLK_API_TOKEN = prevToken;
      if (prevSender === undefined) delete process.env.TEXTLK_SENDER_ID;
      else process.env.TEXTLK_SENDER_ID = prevSender;
      if (prevBase === undefined) delete process.env.TEXTLK_BASE_URL;
      else process.env.TEXTLK_BASE_URL = prevBase;
    }
  });

  // ---- 6i. Security Audit Hardening Regression Tests ----
  await runTest("Security audit regressions: lockout flood resistance, SSRF private-IP guard, prototype key guard, AI multi-turn masking, viewer watchlist preservation, SMS brace safety & WAITFOR block", async () => {
    const lockouts = loadTs("lib/auth/lockouts.ts");
    const push = loadTs("lib/push-channels.ts");
    const sms = loadTs("lib/sms-service.ts");
    const tpl = loadTs("lib/sms-templates.ts");
    const colStore = loadTs("lib/collections-store.ts");
    const aiTools = loadTs("lib/ai/tools.ts");
    const pm = loadTs("lib/price-monitor.ts");

    // 1. SQL guard refuses WAITFOR timing probes
    assert.throws(() => assertReadOnly("SELECT 1; WAITFOR DELAY '0:0:5'"), ReadOnlyViolation);

    // 2. Lockout flood resistance: 550 random usernames must NOT wipe admin's 4/5 failure counter
    lockouts.clearAllLockouts();
    for (let i = 0; i < 4; i++) lockouts.recordFailureCount("admin", 5, 60_000);
    for (let i = 0; i < 550; i++) lockouts.recordFailureCount(`flood_${i}`, 5, 60_000);
    const fifth = lockouts.recordFailureCount("admin", 5, 60_000);
    assert.equal(fifth, 5, "Flooding unknown usernames must not reset admin's failure counter");
    assert.ok(lockouts.lockedFor("admin") > 0, "admin must be locked on 5th failure despite flood");
    lockouts.clearAllLockouts();

    // 3. Strict SSRF guards on webhook URLs and Text.lk base URLs
    const ssrfTargets = [
      "http://hooks.slack.com/services/T/B/X",
      "https://10.0.0.5/hook",
      "https://192.168.1.20/hook",
      "https://172.16.0.10/hook",
      "https://169.254.169.254/latest/meta-data",
      "https://[::ffff:127.0.0.1]/hook",
      "https://2130706433/hook",
      "https://user:pass@hooks.slack.com/services/T/B/X",
    ];
    for (const u of ssrfTargets) {
      assert.ok(push.validateWebhookUrl(u) !== null, `Webhook SSRF guard must reject ${u}`);
      assert.ok(sms.validateTextLkBaseUrl(u) !== null, `Text.lk SSRF guard must reject ${u}`);
    }

    // 4. Cheque tracker rejects prototype pollution keys
    await assert.rejects(
      () => colStore.upsertChequeTrack({ entryKey: "__proto__", vchCode: 9001, status: "deposited" }, "admin"),
      /Invalid cheque entry identifier/,
    );
    await assert.rejects(
      () => colStore.upsertChequeTrack({ entryKey: "constructor", vchCode: 9001, status: "deposited" }, "admin"),
      /Invalid cheque entry identifier/,
    );

    // 5. AI multi-turn name anonymizer preserves mapping & scrubs restored names before sending next turn
    const turn1 = aiTools.createNameMasker(false);
    assert.equal(turn1.mask("Lalith Agro Center"), "CUST_01");
    const turn2 = aiTools.createNameMasker(false, turn1.map);
    assert.equal(turn2.mask("Lalith Agro Center"), "CUST_01");
    assert.equal(turn2.mask("Galgamuwa Traders"), "CUST_02");
    const scrubbed = turn2.scrubKnownNames("Follow up with Lalith Agro Center and Galgamuwa Traders");
    assert.equal(scrubbed.includes("Lalith Agro Center"), false);
    assert.ok(scrubbed.includes("CUST_01") && scrubbed.includes("CUST_02"));

    // 6. Viewer pinning/updating note on a watched item preserves existing admin cost/margin thresholds
    await pm.upsertWatchlistItem({ code: 4225, addedBy: "admin", minMarginPct: 12.5, maxCost: 1100, note: "Admin note" });
    const afterViewer = await pm.upsertWatchlistItem({ code: 4225, addedBy: "viewer", minMarginPct: undefined, maxCost: undefined, note: "Viewer note" });
    assert.equal(afterViewer.minMarginPct, 12.5, "Viewer update must preserve admin minMarginPct");
    assert.equal(afterViewer.maxCost, 1100, "Viewer update must preserve admin maxCost");
    assert.equal(afterViewer.note, "Viewer note");

    // 7. SMS template rendering handles braces inside real BUSY customer names without failing
    const braceRender = tpl.renderSmsTemplate(
      "sale_completed",
      "Dear {customer_name}, bill #{invoice_no}: Rs.{total}",
      { customer_name: "Kandy Agro {Branch 2}", invoice_no: "A-900", total: "1,200.00" },
    );
    assert.equal(braceRender.ok, true);
    assert.ok(braceRender.message.includes("Kandy Agro (Branch 2)"));
  });

  // ---- 6j. Demo Mode Super Admin Request Governance, DB Safety Guard & Token Isolation ----
  await runTest("Demo Mode requests: DB safety guard, IP rate limit, Super Admin approve/reject/extend/revoke & JWT token isolation", async () => {
    const demo = loadTs("lib/demo-mode.ts");
    const tokens = loadTs("lib/auth/token.ts");

    // 1. Database safety guard blocks live/non-demo database names
    assert.equal(demo.isSafeDemoDatabase("BusyComp_Demo_2026", "BusyComp0021_db12026"), true);
    assert.equal(demo.isSafeDemoDatabase("BusyComp0021_db12026", "BusyComp0021_db12026"), false);
    assert.equal(demo.isSafeDemoDatabase("BusyComp_Demo_2026", "BusyComp_Demo_2026"), false, "Cannot match live DB even if named demo");
    assert.equal(demo.isSafeDemoDatabase("ProductionPOS_2026"), false);
    assert.equal(demo.isSafeDemoDatabase("demo; DROP DATABASE x"), false);

    // 2. Request creation, approval, extension, and revocation lifecycle
    const c1 = await demo.createDemoRequest({
      requesterName: "Kamal Perera",
      company: "Evaluation Team",
      purpose: "Walkthrough",
      ip: "203.94.10.21",
      deviceSummary: "Chrome on Windows 11",
    });
    assert.equal(c1.ok, true);
    assert.equal(c1.request.status, "pending");
    assert.match(c1.request.code, /^DM-[A-Z0-9]{3}-[A-Z0-9]{3}$/);

    // Refuses approving against live database name
    const badApprove = await demo.approveDemoRequest({
      id: c1.request.id,
      by: "mkctc",
      grantRole: "admin",
      database: "BusyComp0021_db12026",
      durationMinutes: 120,
      liveDbName: "BusyComp0021_db12026",
    });
    assert.equal(badApprove.ok, false);

    // Approves cleanly against isolated demo database
    const approved = await demo.approveDemoRequest({
      id: c1.request.id,
      by: "mkctc",
      grantRole: "admin",
      database: "BusyComp_Demo_2026",
      durationMinutes: 60,
      liveDbName: "BusyComp0021_db12026",
    });
    assert.equal(approved.ok, true);
    assert.equal(approved.request.status, "approved");
    assert.equal(approved.request.database, "BusyComp_Demo_2026");

    const extended = await demo.extendDemoSession({ id: c1.request.id, addMinutes: 60, by: "mkctc" });
    assert.equal(extended.ok, true);
    assert.ok(Date.parse(extended.request.expiresAt) > Date.parse(approved.request.expiresAt));

    const revoked = await demo.revokeDemoSession({ id: c1.request.id, by: "mkctc" });
    assert.equal(revoked.ok, true);
    assert.equal(revoked.request.status, "revoked");

    // 3. Rejection & Per-IP rate limit (max 5 within 15m window)
    const c2 = await demo.createDemoRequest({ requesterName: "Nimal", ip: "203.94.10.99", deviceSummary: "Edge" });
    assert.equal(c2.ok, true);
    const rej = await demo.rejectDemoRequest({ id: c2.request.id, by: "mkctc", note: "Try tomorrow" });
    assert.equal(rej.ok, true);
    assert.equal(rej.request.status, "rejected");

    for (let i = 0; i < 4; i++) {
      const r = await demo.createDemoRequest({ requesterName: `Visitor ${i}`, ip: "203.94.10.99", deviceSummary: "Edge" });
      assert.equal(r.ok, true);
    }
    const rateBlocked = await demo.createDemoRequest({ requesterName: "Flooder", ip: "203.94.10.99", deviceSummary: "Edge" });
    assert.equal(rateBlocked.ok, false);
    assert.match(rateBlocked.error, /too many/i);

    // 4. JWT token isolation: demo & demowait tokens NEVER validate as live sessions, and vice versa
    const waitTok = await tokens.signDemoWait({ rid: c1.request.id, code: c1.request.code });
    const demoTok = await tokens.signDemoSession(
      { rid: c1.request.id, code: c1.request.code, role: "admin", db: "BusyComp_Demo_2026", name: "Kamal Perera" },
      60,
    );
    const liveTok = await tokens.signSession({ sub: "live-user-1", v: 1 }, 5);

    assert.equal(await tokens.verifySession(waitTok), null, "demowait token must never validate as live session");
    assert.equal(await tokens.verifySession(demoTok), null, "demo session token must never validate as live session");
    assert.equal(await tokens.verifyDemoSession(liveTok), null, "live session token must never validate as demo session");
    assert.equal(await tokens.verifyDemoSession(waitTok), null, "demowait token must never validate as demo session");
    const parsedDemo = await tokens.verifyDemoSession(demoTok);
    assert.equal(parsedDemo?.db, "BusyComp_Demo_2026");
    assert.equal(parsedDemo?.role, "admin");

    // 5. Master Demo Mode active switch & Login Button show/hide flags normalize and persist cleanly
    const store = loadTs("lib/store.ts");
    const defFlags = demo.normalizeDemoModeSettings({});
    assert.equal(defFlags.active, true);
    assert.equal(defFlags.showLoginButton, true);

    await store.updateLiveSettings((s) => ({
      ...s,
      demoMode: demo.normalizeDemoModeSettings({ ...s.demoMode, active: true, showLoginButton: false }),
    }));
    demo.clearLiveDemoFlagsCache();
    const hiddenBtn = await demo.readLiveDemoModeFlags();
    assert.equal(hiddenBtn.active, true);
    assert.equal(hiddenBtn.showLoginButton, false);
    assert.equal(hiddenBtn.enabled, false);

    await store.updateLiveSettings((s) => ({
      ...s,
      demoMode: demo.normalizeDemoModeSettings({ ...s.demoMode, active: false, showLoginButton: true }),
    }));
    demo.clearLiveDemoFlagsCache();
    const deactivated = await demo.readLiveDemoModeFlags();
    assert.equal(deactivated.active, false);
    assert.equal(deactivated.showLoginButton, true);
  });

  // ---- 6b. 4-Digit Quick PIN Security, Shuffled Keypad, Device Binding & Limited Session ----
  const pinPolicy = loadTs("lib/auth/quick-pin-policy.ts");
  const pinStore = loadTs("lib/auth/quick-pin-store.ts");
  const pinTokens = loadTs("lib/auth/token.ts");

  await runTest("Quick PIN policy blocks repeated digits, ascending/descending sequences, and non-4-digit values", () => {
    for (const bad of [
      "",
      "123",
      "12345",
      "12a4",
      "0000",
      "1111",
      "5555",
      "9999",
      "0123",
      "1234",
      "2345",
      "3456",
      "4567",
      "5678",
      "6789",
      "9876",
      "8765",
      "7654",
      "6543",
      "5432",
      "4321",
      "3210",
      "7890",
      "0987",
    ]) {
      assert.ok(pinPolicy.quickPinProblem(bad), `Expected weak/invalid PIN "${bad}" to be rejected`);
    }
    for (const good of ["2580", "7391", "4826", "0492", "9173"]) {
      assert.equal(pinPolicy.quickPinProblem(good), null, `Expected strong PIN "${good}" to pass`);
    }
  });

  await runTest("Shuffled keypad uses crypto.getRandomValues + Fisher-Yates and changes layout across opens/attempts", () => {
    const orders = new Set();
    for (let i = 0; i < 12; i++) {
      const digits = pinPolicy.shuffleKeypadDigits();
      assert.equal(digits.length, 10);
      assert.deepEqual([...digits].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      orders.add(digits.join(""));
    }
    assert.ok(orders.size >= 10, `Expected high entropy across 12 keypad shuffles, got ${orders.size} distinct layouts`);
  });

  await runTest("Quick PIN store persists ONLY SHA-256 tokenHash and bcrypt pinHash (never plain-text PIN or raw token)", async () => {
    const secretPin = "7391";
    const { record, rawToken } = await pinStore.saveQuickPinForDevice({
      userId: "user-pin-1",
      deviceId: "dev-1",
      pin: secretPin,
    });
    assert.ok(rawToken.length >= 40);
    assert.notEqual(record.tokenHash, rawToken);
    assert.notEqual(record.pinHash, secretPin);
    assert.ok(record.pinHash.startsWith("$2"), "pinHash must be a bcrypt hash");

    const diskRaw = fs.readFileSync(path.join(tempDataDir, "quick-pins.json"), "utf8");
    assert.ok(!diskRaw.includes(`"${secretPin}"`), "Plain-text PIN must never appear in quick-pins.json");
    assert.ok(!diskRaw.includes(rawToken), "Raw device token must never appear in quick-pins.json");

    // Another browser / device (missing or different token) cannot use the PIN
    const missingTokenRes = await pinStore.verifyQuickPinAttempt(undefined, secretPin);
    assert.equal(missingTokenRes.status, "missing");
    const otherDeviceRes = await pinStore.verifyQuickPinAttempt(pinStore.newPinDeviceToken(), secretPin);
    assert.equal(otherDeviceRes.status, "missing");

    // Correct device token + correct PIN succeeds
    const okRes = await pinStore.verifyQuickPinAttempt(rawToken, secretPin);
    assert.equal(okRes.status, "ok");
    assert.equal(okRes.record.userId, "user-pin-1");
  });

  await runTest("Quick PIN locks out and deletes device PIN record on the 5th wrong attempt", async () => {
    const { rawToken } = await pinStore.saveQuickPinForDevice({
      userId: "user-pin-lockout",
      pin: "4826",
    });

    for (let attempt = 1; attempt <= 4; attempt++) {
      const r = await pinStore.verifyQuickPinAttempt(rawToken, "9042");
      assert.equal(r.status, "wrong");
      assert.equal(r.attemptsLeft, 5 - attempt);
    }

    // 5th wrong attempt turns off Quick PIN on that device immediately
    const fifth = await pinStore.verifyQuickPinAttempt(rawToken, "9042");
    assert.equal(fifth.status, "locked");

    // Even entering the right PIN afterwards fails because the device PIN was disabled
    const afterLock = await pinStore.verifyQuickPinAttempt(rawToken, "4826");
    assert.equal(afterLock.status, "missing");
  });

  await runTest("Quick PIN enforces 30-day full-login expiry, 15-minute quick idle expiry, and logout/password-change revocations", async () => {
    // 1. 30-day full login expiry
    const thirtyOneDaysAgo = new Date(Date.now() - 31 * 86_400_000).toISOString();
    const expiredSetup = await pinStore.saveQuickPinForDevice({
      userId: "user-pin-exp",
      pin: "5927",
      lastFullLoginAt: thirtyOneDaysAgo,
    });
    const expCheck = await pinStore.verifyQuickPinAttempt(expiredSetup.rawToken, "5927");
    assert.equal(expCheck.status, "expired");

    // 2. Active quick session + 15-minute idle check
    const activeSetup = await pinStore.saveQuickPinForDevice({
      userId: "user-pin-idle",
      pin: "5927",
    });
    const loginOk = await pinStore.verifyQuickPinAttempt(activeSetup.rawToken, "5927");
    assert.equal(loginOk.status, "ok");

    const touchOk = await pinStore.validateAndTouchQuickSession({
      pinRecordId: loginOk.record.id,
      rawToken: activeSetup.rawToken,
      userId: "user-pin-idle",
    });
    assert.equal(touchOk, "ok");

    // Wrong browser token with valid pinRecordId is rejected
    const wrongBrowser = await pinStore.validateAndTouchQuickSession({
      pinRecordId: loginOk.record.id,
      rawToken: pinStore.newPinDeviceToken(),
      userId: "user-pin-idle",
    });
    assert.equal(wrongBrowser, "invalid");

    // Simulate >15m idle
    assert.equal(
      pinStore.isQuickSessionIdleExpired(
        { id: "synthetic-idle", quickLastActiveAt: new Date(Date.now() - 16 * 60_000).toISOString() },
        Date.now(),
      ),
      true,
    );

    // 3. Logout revokes single device token; password change / sign-out-all revokes all devices for user
    const devA = await pinStore.saveQuickPinForDevice({ userId: "user-multi", pin: "8264" });
    const devB = await pinStore.saveQuickPinForDevice({ userId: "user-multi", pin: "3951" });

    await pinStore.revokeQuickPinByToken(devA.rawToken);
    assert.equal(await pinStore.findQuickPinByToken(devA.rawToken), null, "Logged-out device PIN must be deleted");
    assert.ok(await pinStore.findQuickPinByToken(devB.rawToken), "Other device PIN remains until password change");

    const wiped = await pinStore.revokeAllQuickPinsForUser("user-multi");
    assert.equal(wiped, 1);
    assert.equal(await pinStore.findQuickPinByToken(devB.rawToken), null, "Password change / sign-out-all must wipe all devices");
  });

  await runTest("Session JWT carries tamper-proof auth_level ('full' vs 'quick') and 10-minute step-up elevation timestamp", async () => {
    const fullJwt = await pinTokens.signSession({ sub: "u1", v: 2, al: "full" }, 12);
    const parsedFull = await pinTokens.verifySession(fullJwt);
    assert.equal(parsedFull?.al, "full");
    assert.equal(parsedFull?.eu, undefined);

    const elevSec = Math.floor(Date.now() / 1000) + 600;
    const quickJwt = await pinTokens.signSession({ sub: "u1", v: 2, al: "quick", pid: "pin-rec-1", eu: elevSec }, 12);
    const parsedQuick = await pinTokens.verifySession(quickJwt);
    assert.equal(parsedQuick?.al, "quick");
    assert.equal(parsedQuick?.pid, "pin-rec-1");
    assert.equal(parsedQuick?.eu, elevSec);
  });

  await runTest("Customer page per-page combo box & customerBillsPage SQL pass read-only guard and MySQL translation", () => {
    const custSqlSource = fs.readFileSync(path.join(srcRoot, "lib", "queries", "customers.ts"), "utf8");
    assert.ok(custSqlSource.includes("export async function customerBillsPage"), "customerBillsPage must exist");
    const dialect = loadTs("lib/sql-dialect.ts");
    const sampleSql = `
WITH paged AS (
  SELECT t.VchCode, t.Date, t.VchNo, t.VchSeriesCode, t.VchAmtBaseCur,
         COUNT(*) OVER () AS total,
         ROW_NUMBER() OVER (ORDER BY t.Date DESC, t.VchCode DESC) AS _rn
  FROM Tran1 t
  WHERE t.VchType = 9 AND t.MasterCode1 = @code
)
SELECT paged.VchCode AS vchCode, paged.Date AS date, LTRIM(RTRIM(paged.VchNo)) AS vchNo, s.Name AS series,
       ISNULL(li.lines, 0) AS lines, ISNULL(li.listValue, 0) AS listValue, ISNULL(li.discount, 0) AS lineDiscount,
       ISNULL(bs.discount, 0) AS billDiscount, paged.VchAmtBaseCur AS amount,
       p.CashAmt AS cash, p.CCAmt1 + p.CCAmt2 + p.CCAmt3 AS card, p.ChequeAmt AS cheque,
       paged.total
FROM paged
LEFT JOIN Master1 s ON s.Code = paged.VchSeriesCode
LEFT JOIN POSDet p ON p.VchCode = paged.VchCode
${dialect.alt(
  `OUTER APPLY (SELECT COUNT(*) AS lines, SUM(l.D4 * ABS(l.D1)) AS listValue, SUM(l.D10 * ABS(l.D1)) AS discount FROM Tran2 l WHERE l.VchCode = paged.VchCode AND l.RecType = 2) li
   OUTER APPLY (SELECT SUM(b2.Value3) AS discount FROM Tran2 b2 JOIN Master1 m ON m.Code = b2.MasterCode1 WHERE b2.VchCode = paged.VchCode AND b2.RecType = 3 AND m.Name LIKE '%Discount%') bs`,
  `LEFT JOIN (SELECT l.VchCode, COUNT(*) AS lines, SUM(l.D4 * ABS(l.D1)) AS listValue, SUM(l.D10 * ABS(l.D1)) AS discount FROM Tran2 l JOIN Tran1 h ON h.VchCode = l.VchCode WHERE l.RecType = 2 AND h.VchType = 9 AND h.MasterCode1 = @code GROUP BY l.VchCode) li ON li.VchCode = paged.VchCode
   LEFT JOIN (SELECT b2.VchCode, SUM(b2.Value3) AS discount FROM Tran2 b2 JOIN Master1 m ON m.Code = b2.MasterCode1 JOIN Tran1 h ON h.VchCode = b2.VchCode WHERE b2.RecType = 3 AND m.Name LIKE '%Discount%' AND h.VchType = 9 AND h.MasterCode1 = @code GROUP BY b2.VchCode) bs ON bs.VchCode = paged.VchCode`,
)}
WHERE paged._rn > @offset AND paged._rn <= @offset + @pageSize
ORDER BY paged._rn;`;
    assertReadOnly(dialect.forEngine(sampleSql, "mssql"));
    const mysqlBranch = dialect.forEngine(sampleSql, "mysql");
    assertReadOnly(mysqlBranch);
    const mysqlTranslated = toMySql(mysqlBranch, { code: 1, offset: 0, pageSize: 10 });
    assert.ok(!mysqlTranslated.sql.includes("ISNULL(") && !mysqlTranslated.sql.includes("OUTER APPLY"));
  });

  await runTest("Quick PIN background polling (touchActivity: false) enforces 15-min idle timeout without resetting clock", async () => {
    const setup = await pinStore.saveQuickPinForDevice({ userId: "user-poll-idle", pin: "7391" });
    const login = await pinStore.verifyQuickPinAttempt(setup.rawToken, "7391");
    assert.equal(login.status, "ok");

    // Rewind activity timestamp to 14 minutes ago (both in-memory activeMsMap and quick-pins.json)
    const fourteenMinAgoMs = Date.now() - 14 * 60_000;
    const fourteenMinAgoIso = new Date(fourteenMinAgoMs).toISOString();
    globalThis.__mkcQuickPinActiveMs?.set(login.record.id, fourteenMinAgoMs);
    const qFile = path.join(tempDataDir, "quick-pins.json");
    const qJson = JSON.parse(fs.readFileSync(qFile, "utf8"));
    const targetRec = qJson.pins.find((p) => p.id === login.record.id);
    targetRec.quickLastActiveAt = fourteenMinAgoIso;
    targetRec.lastUsedAt = fourteenMinAgoIso;
    fs.writeFileSync(qFile, JSON.stringify(qJson, null, 2), "utf8");

    // Background poll (touchActivity: false) succeeds at 14m WITHOUT refreshing activeMsMap
    const pollAt14m = await pinStore.validateAndTouchQuickSession({
      pinRecordId: login.record.id,
      rawToken: setup.rawToken,
      userId: "user-poll-idle",
      touchActivity: false,
    });
    assert.equal(pollAt14m, "ok");
    assert.equal(globalThis.__mkcQuickPinActiveMs?.get(login.record.id), fourteenMinAgoMs, "Background poll must not refresh activeMsMap");

    // Rewind 2 more minutes -> 16m idle -> background poll now detects idle_expired
    const sixteenMinAgoMs = Date.now() - 16 * 60_000;
    const sixteenMinAgoIso = new Date(sixteenMinAgoMs).toISOString();
    globalThis.__mkcQuickPinActiveMs?.set(login.record.id, sixteenMinAgoMs);
    targetRec.quickLastActiveAt = sixteenMinAgoIso;
    targetRec.lastUsedAt = sixteenMinAgoIso;
    fs.writeFileSync(qFile, JSON.stringify(qJson, null, 2), "utf8");

    const pollAt16m = await pinStore.validateAndTouchQuickSession({
      pinRecordId: login.record.id,
      rawToken: setup.rawToken,
      userId: "user-poll-idle",
      touchActivity: false,
    });
    assert.equal(pollAt16m, "idle_expired");
  });

  await runTest("Optimized Dashboard & Analysis SQL batches pass read-only guard & MySQL translation, and .gitignore excludes local launcher scripts", () => {
    // 1. Verify .gitignore excludes all 4 local Windows launcher/tunnel files
    const gitignore = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
    for (const launcher of ["/setup-windows.bat", "/start-app.ps1", "/start-busy-tunnel.bat", "/stop-busy-tunnel.bat"]) {
      assert.ok(gitignore.includes(launcher), `.gitignore must ignore ${launcher}`);
    }

    // 2. Verify optimized @pc EXISTS filter, @st table variable, and grouped FIFO ageing SQL translate cleanly to MySQL
    const sampleCostAndStockBatch = `
SET NOCOUNT ON;
DECLARE @f datetime = CAST(@from AS datetime), @t datetime = CAST(@to AS datetime);
DECLARE @pf datetime = CAST(@prevFrom AS datetime), @pt datetime = CAST(@prevTo AS datetime);
DECLARE @asof datetime = (SELECT MAX(Date) FROM Tran1 WHERE VchType <> 61);
DECLARE @pc TABLE (code int PRIMARY KEY, rate float);
INSERT @pc SELECT l.MasterCode1, SUM(ABS(l.Value3)) / NULLIF(SUM(l.Value1), 0)
  FROM Tran2 l
  WHERE l.RecType = 2 AND l.VchType = 2 AND l.Value1 > 0
    AND EXISTS (
      SELECT 1 FROM Tran2 s
      WHERE s.MasterCode1 = l.MasterCode1 AND s.RecType = 2 AND s.VchType = 9 AND s.Date BETWEEN @pf AND @t
    )
  GROUP BY l.MasterCode1;
DECLARE @st TABLE (Code int PRIMARY KEY, price float, CM1 int, q float, lastSale datetime);
INSERT @st SELECT i.Code, i.D4 AS price, i.CM1, ISNULL(o.q, 0) + ISNULL(m.q, 0) AS q, m.lastSale
  FROM Master1 i
  LEFT JOIN (SELECT MasterCode1, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1) o ON o.MasterCode1 = i.Code
  LEFT JOIN (SELECT MasterCode1, SUM(Value1) AS q, MAX(CASE WHEN VchType = 9 THEN Date END) AS lastSale FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1) m ON m.MasterCode1 = i.Code
  WHERE i.MasterType = 6;
SELECT COUNT(*) AS items,
  ISNULL(SUM(CASE WHEN q > 0.0005 AND (lastSale IS NULL OR lastSale < DATEADD(day, -@slowDays, @asof)) THEN q * price END), 0) AS slowValue
FROM @st s;
WITH grp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = 116
  UNION ALL SELECT m.Code FROM Master1 m JOIN grp ON m.ParentGrp = grp.Code WHERE m.MasterType = 1
),
t2agg AS (
  SELECT MasterCode1 AS c, SUM(Value1) AS net, SUM(CASE WHEN Value1 < 0 THEN -Value1 ELSE 0 END) AS totalDr
  FROM Tran2 WHERE RecType = 1 GROUP BY MasterCode1
),
bal AS (
  SELECT a.Code AS c, -(ISNULL(f.D1, 0) + ISNULL(t2.net, 0)) AS owed, ISNULL(t2.totalDr, 0) AS totalDr
  FROM Master1 a LEFT JOIN Folio1 f ON f.MasterCode = a.Code LEFT JOIN t2agg t2 ON t2.c = a.Code
  WHERE a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM grp)
),
owing AS (
  SELECT c, owed, totalDr FROM bal WHERE owed > 0.005
),
debits AS (
  SELECT l.MasterCode1 AS c,
         CASE
           WHEN DATEDIFF(day, l.Date, @asof) <= 30 THEN 15
           WHEN DATEDIFF(day, l.Date, @asof) <= 60 THEN 45
           WHEN DATEDIFF(day, l.Date, @asof) <= 90 THEN 75
           ELSE 120
         END AS age,
         SUM(-l.Value1) AS amt
  FROM Tran2 l
  JOIN owing o ON o.c = l.MasterCode1
  WHERE l.RecType = 1 AND l.Value1 < 0
  GROUP BY l.MasterCode1,
           CASE
             WHEN DATEDIFF(day, l.Date, @asof) <= 30 THEN 15
             WHEN DATEDIFF(day, l.Date, @asof) <= 60 THEN 45
             WHEN DATEDIFF(day, l.Date, @asof) <= 90 THEN 75
             ELSE 120
           END
)
SELECT o.c, o.owed, o.totalDr, d.age, d.amt
FROM owing o
LEFT JOIN debits d ON d.c = o.c
ORDER BY o.c, d.age ASC;
`;
    assertReadOnly(sampleCostAndStockBatch);
    const tr = toMySql(sampleCostAndStockBatch, {
      from: "2026-12-01",
      to: "2026-12-04",
      prevFrom: "2026-11-27",
      prevTo: "2026-11-30",
      slowDays: 90,
    });
    assert.ok(tr.sql.includes("CREATE TEMPORARY TABLE _tv_pc"), "MySQL translation must create _tv_pc");
    assert.ok(tr.sql.includes("CREATE TEMPORARY TABLE _tv_st"), "MySQL translation must create _tv_st");
    assert.ok(tr.sql.includes("WITH RECURSIVE grp"), "MySQL translation must add RECURSIVE to grp CTE");
    assert.ok(!tr.sql.includes("ISNULL("), "MySQL translation must convert ISNULL to IFNULL");
  });

  // ---- 6k. Second factor for restores, tamper-evident activity log, encrypted app-data backups ----
  await runTest("Restore confirmation asks two-step accounts for a code, rejects wrong and replayed codes, and pauses after 5 wrong tries", async () => {
    const store = loadTs("lib/store.ts");
    const sf = loadTs("lib/auth/second-factor.ts");
    const totpMod = loadTs("lib/auth/totp.ts");
    const sec = loadTs("lib/secrets.ts");
    const plain = await store.createUser({ username: "sf_plain", displayName: "No two-step", passwordHash: "h", role: "admin", permissions: [], active: true });
    assert.deepEqual(await sf.confirmSecondFactor(plain.id, undefined), { ok: true }, "Accounts without two-step pass");

    const secret = totpMod.newTotpSecret();
    const mk = async (name) => {
      const u = await store.createUser({ username: name, displayName: name, passwordHash: "h", role: "admin", permissions: [], active: true });
      await store.updateUser(u.id, { totp: { secret: sec.sealSecret(secret, "totp"), enabledAt: new Date().toISOString(), lastStep: -1 } });
      return u;
    };
    const a = await mk("sf_two");
    const missing = await sf.confirmSecondFactor(a.id, "");
    assert.equal(missing.ok, false);
    assert.equal(missing.reason, "required");
    const code = totpMod.totpAt(secret, totpMod.currentStep());
    assert.deepEqual(await sf.confirmSecondFactor(a.id, code), { ok: true });
    const replay = await sf.confirmSecondFactor(a.id, code);
    assert.equal(replay.ok, false, "The same code can't be used twice");
    assert.equal(replay.reason, "wrong");

    const b = await mk("sf_limit");
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) assert.equal((await sf.confirmSecondFactor(b.id, wrong)).reason, "wrong");
    const limited = await sf.confirmSecondFactor(b.id, totpMod.totpAt(secret, totpMod.currentStep()));
    assert.equal(limited.reason, "limited", "After 5 wrong codes even a right one waits");
    assert.equal(limited.status, 429);
    const later = await sf.confirmSecondFactor(b.id, totpMod.totpAt(secret, totpMod.currentStep()), Date.now() + 16 * 60_000);
    assert.equal(later.ok, true, "The pause ends after 15 minutes");

    const c = await mk("sf_parallel");
    const burst = await Promise.all(Array.from({ length: 12 }, () => sf.confirmSecondFactor(c.id, wrong)));
    assert.equal(burst.filter((r) => r.reason === "wrong").length, 5, "Codes sent all at once don't get past the limit");
    assert.equal(sf.checkSecondFactor, undefined, "The check without a limit can't be called from elsewhere");
  });

  await runTest("An account changed since it was checked isn't overwritten, so two requests at once can't add up", async () => {
    const store = loadTs("lib/store.ts");
    const u = await store.createUser({ username: "race_viewer", displayName: "Race", passwordHash: "h", role: "viewer", permissions: ["items"], active: false });
    const seen = await store.getUserById(u.id);
    // Two changes decided from the same reading: only the first is saved.
    const both = await Promise.allSettled([
      store.updateUser(u.id, { role: "admin" }, seen),
      store.updateUser(u.id, { active: true }, seen),
    ]);
    assert.deepEqual(both.map((r) => r.status), ["fulfilled", "rejected"]);
    assert.ok(both[1].reason instanceof store.AccountChangedError);
    const now = await store.getUserById(u.id);
    assert.deepEqual([now.role, now.active], ["admin", false], "Never an active administrator");
    // A stale save can't undo a sign-out either.
    await store.updateUser(u.id, { sessionVersion: now.sessionVersion + 1 });
    await assert.rejects(store.updateUser(u.id, { displayName: "Old form", sessionVersion: now.sessionVersion }, now), store.AccountChangedError);
    await store.updateUser(u.id, { displayName: "New form" }, await store.getUserById(u.id));
    assert.equal((await store.getUserById(u.id)).displayName, "New form");
    await store.deleteUser(u.id);
  });

  await runTest("A slow read can't bring back old accounts, and saves from two copies of the app's code don't overwrite each other", async () => {
    const store = loadTs("lib/store.ts");
    const mk = (n) => store.createUser({ username: n, displayName: "start", passwordHash: "old", role: "viewer", permissions: ["items"], active: true });
    const u = await mk("slow_read");
    // A page read that has the old file content in hand while a password change is saved, and finishes just after it.
    const realRead = fs.promises.readFile;
    let release;
    let holding;
    const held = new Promise((r) => (holding = r));
    fs.promises.readFile = async (...args) => {
      const text = await realRead(...args);
      fs.promises.readFile = realRead;
      holding();
      await new Promise((r) => (release = r));
      return text;
    };
    const slow = store.listUsers();
    await held;
    await store.updateUser(u.id, { passwordHash: "new" });
    release();
    await slow;
    assert.equal((await store.getUserById(u.id)).passwordHash, "new", "Pages see the saved change");
    await store.updateUser(u.id, { displayName: "next" });
    const after = await store.getUserById(u.id);
    assert.deepEqual([after.passwordHash, after.displayName], ["new", "next"], "The next save keeps it");

    // Next.js can load the module more than once; every copy must use the same queue.
    const file = path.normalize(path.join(srcRoot, "lib/store.ts"));
    const kept = moduleCache.get(file);
    moduleCache.delete(file);
    const second = loadTs("lib/store.ts");
    moduleCache.set(file, kept);
    assert.notEqual(second.updateUser, store.updateUser, "Two separate copies");
    const many = [];
    for (let i = 0; i < 12; i++) many.push(await mk(`copy_${i}`));
    await Promise.all(many.map((m, i) => (i % 2 ? store : second).updateUser(m.id, { displayName: `saved ${i}` })));
    const saved = await store.listUsers();
    assert.deepEqual(many.map((m) => saved.find((x) => x.id === m.id).displayName), many.map((_, i) => `saved ${i}`), "No change is lost");
    for (const m of [u, ...many]) await store.deleteUser(m.id);
  });

  await runTest("Every BUSY query fixes the date order first, so dates are read the same whatever language the SQL login uses", async () => {
    const db = loadTs("lib/db.ts");
    const before = globalThis.__busyPool;
    const sent = [];
    const answer = { recordset: [], recordsets: [[]] };
    globalThis.__busyPool = Promise.resolve({ connected: true, request: () => ({ input() {}, query: async (text) => (sent.push(text), answer) }) });
    try {
      const opts = { database: null, engine: "mssql" };
      const text = "SELECT CAST(@day AS datetime) AS d";
      await db.query(text, { day: "2026-12-23" }, { ...opts, fresh: true });
      await db.queryMany(text, { day: "2026-12-23" }, { ...opts, fresh: true });
      await db.query(text, { day: "2026-12-24" }, opts); // also asks whether the data changed
    } finally {
      globalThis.__busyPool = before;
    }
    assert.ok(sent.length >= 3);
    for (const text of sent) assert.match(text, /^(SET [^;]+;\s*)*SET DATEFORMAT ymd;/, `British English would read 2026-12-23 as month 23: ${text.slice(0, 90)}`);
  });

  await runTest("Activity chain spots edited, removed, inserted and cut-off entries, and allows deleting old activity", () => {
    const chain = loadTs("lib/activity-chain.ts");
    const key = chain.chainKey("activity-chain-test-secret-0123456789abcdef");
    const other = chain.chainKey("another-secret-for-the-chain-0123456789abcd");
    assert.equal(chain.chainKey("short"), null, "No key without a proper secret");
    const text = (ls) => ls.join("\n") + "\n";
    const at = (i) => new Date(Date.UTC(2026, 1, 1 + i)).toISOString();
    const unmarked = (i, action = "Plain") => JSON.stringify({ at: at(i), username: "x", action });
    // Writes the way the store does: settle the head from the whole log only when it can't be used as it is.
    const add = (i, ls, stored) => {
      const hd = chain.readyHead(key, stored) ?? chain.settleHead(key, stored, ls, at(i));
      const r = chain.chainEntry(key, hd, { at: at(i), username: "u", action: `A${i}`, detail: i % 2 ? undefined : "d" }, ls.at(-1) ?? null);
      return { lines: [...ls, r.line.trimEnd()], head: r.head };
    };
    const check = (ls, hd, k = key) => chain.verifyChain(ls.length ? text(ls) : "", k, hd);
    const broken = (ls, hd, reason, why) => {
      const r = check(ls, hd);
      assert.equal(r.state, "broken", why ?? `Expected broken: ${reason}`);
      assert.match(r.problem.reason, reason, why);
      return r;
    };

    let lines = [unmarked(-3, "Old 1"), unmarked(-2, "Old 2")];
    let head = null;
    for (let i = 0; i < 6; i++) ({ lines, head } = add(i, lines, head));
    const ok = check(lines, head);
    assert.equal(ok.state, "intact");
    assert.equal(ok.checked, 6);
    assert.equal(ok.before, 2, "Lines from before the check are counted, not failed");
    assert.equal(ok.since, at(0), "The report says when checking began");
    assert.equal(check(lines, head, other).state, "broken", "A different secret fails");

    // Changes to marked entries.
    const swap = (ls, i, a, b) => ls.map((l, j) => (j === i ? l.replace(a, b) : l));
    assert.equal(broken(swap(lines, 4, '"A2"', '"A2 changed"'), head, /changed/).problem.line, 5);
    broken(lines.filter((_, i) => i !== 4), head, /missing/);
    broken(lines.slice(0, -2), head, /end of the log/);
    broken([...lines.slice(0, 5), unmarked(2), ...lines.slice(5)], head, /without a check mark/, "A fake unmarked line inside the chain shows");
    broken([...lines, unmarked(20)], head, /without a check mark/, "A fake unmarked line at the end shows");
    broken(lines, { ...head, s: head.s - 2 }, /edited/, "An edited head record is caught");
    assert.equal(check(lines, null).state, "warning", "A missing head record is reported");

    // Changes to the entries from before checking began.
    broken(swap(lines, 0, "Old 1", "Old X"), head, /oldest entries/, "Editing an old entry shows");
    broken(lines.slice(1), head, /oldest entries/, "Removing an old entry shows");
    broken([unmarked(-9), ...lines], head, /oldest entries/, "Adding an old entry shows");
    broken(lines.slice(0, 2), head, /end of the log/, "Removing every marked entry shows");
    broken([], head, /emptied/);

    // Stripping check marks is not a way to start over.
    const strip = (l) => {
      const rest = JSON.parse(l);
      delete rest.s;
      delete rest.h;
      return JSON.stringify(rest);
    };
    broken(lines.map(strip), head, /oldest entries/, "Removing every check mark shows");
    broken(lines.map((l, i) => (i < 4 ? strip(l) : l)), head, /oldest entries/, "Removing the first check marks shows");
    assert.equal(check(lines.map(strip), null).state, "warning", "A log without any check mark or head is never called intact");
    // Entries cut off and a plain line put last: the next real entry must not start a new, clean chain.
    let next = add(30, [...lines.slice(0, 4), unmarked(20)], head);
    next = add(31, next.lines, next.head);
    broken(next.lines, next.head, /without a check mark/, "The alarm stays after new entries");
    assert.equal(JSON.parse(next.lines.at(-1)).s, 8, "Numbering continues, so the removed entries leave a gap");

    // Removing the head and cutting the end can't be hidden by writing new entries: the alarm stays.
    next = add(20, lines.slice(0, -2), null);
    next = add(21, next.lines, next.head);
    broken(next.lines, next.head, /missing/);
    next = add(22, lines.slice(0, -1), head);
    broken(next.lines, next.head, /end of the log/);
    next = add(23, lines, { ...head, h: "x" });
    broken(next.lines, next.head, /edited/);

    // The app stopping between writing an entry and its head is fine.
    const ahead = add(6, lines, head);
    assert.equal(check(ahead.lines, head).state, "intact", "A head one entry behind is allowed");
    next = add(7, ahead.lines, head);
    assert.equal(check(next.lines, next.head).state, "intact");

    // Deleting old activity: some old lines, all old lines, into the marked ones, and everything.
    for (const drop of [1, 2, 5, 8]) {
      const kept = lines.slice(drop);
      const { during, after } = chain.pruneHeads(key, head, lines, drop, at(40));
      const good = kept.length ? "intact" : "empty";
      assert.equal(check(lines, during).state, "intact", `Stopped before the log was rewritten (${drop})`);
      assert.equal(check(kept, during).state, good, `Stopped before the head was finished (${drop})`);
      assert.equal(check(kept, after).state, good, `Finished (${drop})`);
      assert.equal(check(kept, head).state, "broken", `Cutting the start without the head moving shows (${drop})`);
      assert.equal(check(lines, after).state, "broken", `Putting deleted entries back shows (${drop})`);
      for (const [ls, hd] of [[kept, after], [kept, during], [lines, during]]) {
        const w = add(9, ls, hd);
        assert.equal(check(w.lines, w.head).state, "intact", `Writing continues after a deletion (${drop})`);
        assert.equal(w.head.next, undefined);
      }
    }
    const { after } = chain.pruneHeads(key, head, lines, 5, at(40));
    const kept = lines.slice(5);
    broken(swap(kept, 0, '"A3"', '"A3 changed"'), after, /changed/, "The first entry left after a deletion is checked too");
    broken(kept.slice(1), after, /start of the log/, "Removing more than was deleted shows");
    broken([unmarked(1), ...kept], after, /oldest entries/, "Adding a plain line in front of it shows");
    // Deleting old activity can't delete the signs of tampering with it.
    const edited = swap(lines, 3, '"A1"', '"A1 changed"');
    const pr = chain.pruneHeads(key, head, edited, 5, at(40));
    broken(edited.slice(5), pr.after, /changed/, "Tampering found while deleting is kept as an alarm");

    // The first version of the head record is taken over, and still catches a cut or an edit.
    const { createHmac } = nodeRequire("node:crypto");
    const oldHead = (s, h, alarm) => {
      const b = { s, h, at: at(5), ...(alarm ? { alarm } : {}) };
      const parts = ["mkc-activity-head", b.s, b.h, b.at, null, alarm?.at ?? null, alarm?.reason ?? null];
      return { ...b, mac: createHmac("sha256", key).update(JSON.stringify(parts)).digest("base64url").slice(0, 32) };
    };
    const v1 = oldHead(6, JSON.parse(lines.at(-1)).h);
    assert.equal(check(lines, v1).state, "intact");
    next = add(6, lines, v1);
    assert.equal(next.head.v, 2);
    const up = check(next.lines, next.head);
    assert.deepEqual([up.state, up.checked, up.before, up.since], ["intact", 7, 2, at(0)]);
    broken(lines.slice(0, -1), v1, /end of the log/);
    next = add(6, lines.slice(0, -1), v1);
    broken(next.lines, next.head, /end of the log/);
    broken(lines, { ...v1, s: 5 }, /edited/);
    broken(lines, oldHead(6, v1.h, { at: at(5), reason: "Earlier alarm." }), /Earlier alarm/, "An alarm is carried over");
  });

  await runTest("Store signs new activity lines and the check catches an edit on disk", async () => {
    const store = loadTs("lib/store.ts");
    await store.logActivity({ username: "boss", action: "Chain test 1" });
    await store.logActivity({ username: "boss", action: "Chain test 2", detail: "x" });
    const before = await store.verifyActivityLog();
    assert.equal(before.state, "intact", before.problem?.reason);
    assert.ok(before.checked >= 2);
    const file = path.join(tempDataDir, "activity.jsonl");
    const textOnDisk = fs.readFileSync(file, "utf8");
    assert.ok(/"h":"/.test(textOnDisk.trim().split("\n").at(-1)), "New lines carry a check mark");
    fs.writeFileSync(file, textOnDisk.replace('"Chain test 1"', '"Chain test X"'));
    assert.equal((await store.verifyActivityLog()).state, "broken");
    fs.writeFileSync(file, textOnDisk);
    assert.equal((await store.verifyActivityLog()).state, "intact");
    // Many entries and checks at the same moment.
    const states = await Promise.all(
      Array.from({ length: 20 }, async (_, i) => {
        await store.logActivity({ username: "boss", action: `Busy ${i}` });
        return (await store.verifyActivityLog()).state;
      }),
    );
    assert.deepEqual([...new Set(states)], ["intact"]);

    // Deleting old activity through the store, with entries old enough to go.
    const headFile = path.join(tempDataDir, "activity-head.json");
    const saved = [fs.readFileSync(file, "utf8"), fs.readFileSync(headFile, "utf8")];
    fs.rmSync(headFile);
    const plain = saved[0].trim().split("\n").map((l) => { const e = JSON.parse(l); delete e.s; delete e.h; return JSON.stringify(e); });
    fs.writeFileSync(file, [JSON.stringify({ at: "2020-01-01T00:00:00.000Z", username: "x", action: "Ancient" }), ...plain].join("\n") + "\n");
    await store.logActivity({ username: "boss", action: "Checking begins" });
    const began = await store.verifyActivityLog();
    assert.deepEqual([began.state, began.checked, began.before], ["intact", 1, plain.length + 1]);
    assert.equal(await store.pruneActivity(365), 1);
    const pruned = await store.verifyActivityLog();
    assert.deepEqual([pruned.state, pruned.checked, pruned.before], ["intact", 1, plain.length]);
    fs.writeFileSync(file, saved[0]);
    fs.writeFileSync(headFile, saved[1]);
    assert.equal((await store.verifyActivityLog()).state, "intact");
  });

  await runTest("App-data backups are encrypted, open only with the right key, and unpack the data files", async () => {
    const backup = loadTs("lib/data-backup.ts");
    const { pathToFileURL } = await import("node:url");
    const opener = await import(pathToFileURL(path.join(root, "scripts", "restore-data-backup.mjs")).href);
    const sealedBuf = backup.sealBackup(Buffer.from(JSON.stringify({ hello: "world" })), "correct horse battery staple");
    assert.equal(sealedBuf.subarray(0, 8).toString("ascii"), "MKCDATA1");
    assert.equal(sealedBuf.includes(Buffer.from("world")), false, "Contents are not readable in the file");
    assert.deepEqual(opener.openBackup(sealedBuf, "correct horse battery staple"), { hello: "world" });
    assert.throws(() => opener.openBackup(sealedBuf, "wrong passphrase 123456"), /key/);
    const tampered = Buffer.from(sealedBuf);
    tampered[tampered.length - 1] ^= 1;
    assert.throws(() => opener.openBackup(tampered, "correct horse battery staple"), /changed/);

    const r = await backup.makeDataBackup("test");
    assert.ok(fs.existsSync(r.file));
    assert.ok(r.file.startsWith(path.join(tempDataDir, "backups")));
    const bundle = opener.openBackup(fs.readFileSync(r.file), process.env.SESSION_SECRET);
    const names = bundle.files.map((f) => f.path);
    assert.ok(names.includes("users.json"), "users.json is in the backup");
    assert.equal(names.some((n) => n.startsWith("backups/")), false, "Backups don't include older backups");
    const st = await backup.backupStatus();
    assert.equal(st.count, 1);
    assert.equal(st.keyFrom, "SESSION_SECRET");
    assert.equal(st.onSameDisk, true);
  });

  await runTest("Unpacking a backup refuses the backup and live data folders, and gives a private folder", async () => {
    const { spawnSync } = await import("node:child_process");
    const dir = path.join(tempDataDir, "backups", "daily");
    const name = fs.readdirSync(dir).find((n) => n.endsWith(".mkcbak"));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "mkc-test-unpack-"));
    const env = { ...process.env, BACKUP_DIR: dir, BACKUP_PASSPHRASE: "" };
    const run = (...args) => spawnSync(process.execPath, [path.join(root, "scripts", "restore-data-backup.mjs"), path.join(dir, name), ...args], { env, encoding: "utf8" });
    try {
      const intoBackups = run(path.join(dir, "out"));
      assert.equal(intoBackups.status, 1);
      assert.match(intoBackups.stderr, /backup folder/);
      assert.equal(fs.existsSync(path.join(dir, "out")), false, "Nothing is left behind after a refusal");
      const intoData = run(path.join(tempDataDir, "out"));
      assert.equal(intoData.status, 1);
      assert.match(intoData.stderr, /live data folder/);

      const target = path.join(outside, "unpacked");
      const ok = run(target);
      assert.equal(ok.status, 0, ok.stderr);
      assert.ok(fs.existsSync(path.join(target, "users.json")));
      if (process.platform === "win32") {
        const acl = spawnSync("icacls", [target], { encoding: "utf8" }).stdout;
        assert.equal(/\(I\)/.test(acl), false, "No access is inherited from the parent folder");
        assert.equal((acl.match(/:\(/g) || []).length, 3, "Only this user, SYSTEM and administrators have access");
      } else {
        assert.equal(fs.statSync(target).mode & 0o077, 0);
        assert.equal(fs.statSync(path.join(target, "users.json")).mode & 0o077, 0);
      }
      assert.equal(run(target).status, 1, "A folder that already has files is refused");
      const empty = path.join(outside, "empty");
      fs.mkdirSync(empty);
      const intoEmpty = run(empty);
      assert.equal(intoEmpty.status, 1, "An existing empty folder is refused: it may already let other people in");
      assert.match(intoEmpty.stderr, /already exists/);
      assert.deepEqual(fs.readdirSync(empty), []);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  // ---- 7. Optional Live HTTP Checks (--live <baseUrl>) ----
  const liveIdx = process.argv.indexOf("--live");
  if (liveIdx >= 0) {
    const baseUrl = (process.argv[liveIdx + 1] || "http://localhost:3002").replace(/\/+$/, "");
    console.log(`\n  Running live HTTP checks against ${baseUrl}...\n`);

    await runTest(`LIVE GET ${baseUrl}/api/health returns 200 ready JSON`, async () => {
      const res = await fetch(`${baseUrl}/api/health`, { redirect: "manual" });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(body.status, "ready");
      assert.equal(body.maintenance, false);
      const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
      assert.equal(body.version, pkg.version, "/api/health version must match package.json");
      assert.equal(res.headers.get("x-powered-by"), null, "X-Powered-By must be disabled");
      assert.equal(res.headers.get("x-frame-options"), "DENY");
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    });

    await runTest(`LIVE GET ${baseUrl}/maintenance recovers cleanly when maintenance mode is off`, async () => {
      const res = await fetch(`${baseUrl}/maintenance`, { redirect: "manual" });
      assert.equal(res.status, 307);
      const loc = res.headers.get("location") || "";
      assert.ok(loc.endsWith("/login") || loc.endsWith("/dashboard"), `Unexpected Location: ${loc}`);
    });

    await runTest(`LIVE GET ${baseUrl}/dashboard unauthenticated redirects to /login?next=%2Fdashboard`, async () => {
      const res = await fetch(`${baseUrl}/dashboard`, { redirect: "manual" });
      assert.equal(res.status, 307);
      const loc = res.headers.get("location") || "";
      assert.ok(loc.endsWith("/login?next=%2Fdashboard"), `Unexpected Location: ${loc}`);
    });

    await runTest(`LIVE GET ${baseUrl}/dashboard?from=2026-11-01&to=2026-11-30 preserves deep-link query`, async () => {
      const res = await fetch(`${baseUrl}/dashboard?from=2026-11-01&to=2026-11-30`, { redirect: "manual" });
      assert.equal(res.status, 307);
      const loc = res.headers.get("location") || "";
      assert.ok(loc.includes("/login?next=%2Fdashboard%3Ffrom%3D2026-11-01%26to%3D2026-11-30"), `Unexpected Location: ${loc}`);
    });

    await runTest(`LIVE GET ${baseUrl}/ unauthenticated redirects cleanly to /login`, async () => {
      const res = await fetch(`${baseUrl}/`, { redirect: "manual" });
      assert.equal(res.status, 307);
      const loc = res.headers.get("location") || "";
      assert.ok(loc.endsWith("/login"), `Unexpected Location: ${loc}`);
    });

    await runTest(`LIVE GET ${baseUrl}/login returns 200 HTML with security headers`, async () => {
      const res = await fetch(`${baseUrl}/login`, { redirect: "manual" });
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes("Welcome back") || html.includes("Super Administrator"));
      assert.ok((res.headers.get("content-security-policy") || "").includes("frame-ancestors 'none'"));
    });

    await runTest(`LIVE GET ${baseUrl}/manifest.webmanifest points start_url to /dashboard`, async () => {
      const res = await fetch(`${baseUrl}/manifest.webmanifest`, { redirect: "manual" });
      assert.equal(res.status, 200);
      const manifest = await res.json();
      assert.equal(manifest.start_url, "/dashboard");
    });

    await runTest(`LIVE GET ${baseUrl}/sw.js serves Service Worker with notificationclick sale navigation`, async () => {
      const res = await fetch(`${baseUrl}/sw.js`, { redirect: "manual" });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("service-worker-allowed"), "/");
      assert.ok((res.headers.get("cache-control") || "").includes("no-store"));
      const swCode = await res.text();
      assert.ok(swCode.includes("notificationclick") && swCode.includes("mkc:open-sale"));
    });

    await runTest(`LIVE GET ${baseUrl}/api/sales/live unauthenticated returns 401 JSON (no HTML redirect)`, async () => {
      const res = await fetch(`${baseUrl}/api/sales/live`, { redirect: "manual" });
      assert.equal(res.status, 401);
      const body = await res.json();
      assert.ok(typeof body.error === "string");
    });

    await runTest(`LIVE GET ${baseUrl}/api/alerts/negative-stock unauthenticated returns 401 JSON (no HTML redirect)`, async () => {
      const res = await fetch(`${baseUrl}/api/alerts/negative-stock`, { redirect: "manual" });
      assert.equal(res.status, 401);
      const body = await res.json();
      assert.ok(typeof body.error === "string");
    });

    await runTest(`LIVE GET ${baseUrl}/api/notifications unauthenticated returns 401 JSON (no HTML redirect)`, async () => {
      const res = await fetch(`${baseUrl}/api/notifications`, { redirect: "manual" });
      assert.equal(res.status, 401);
      const body = await res.json();
      assert.ok(typeof body.error === "string");
    });

    await runTest(`LIVE GET ${baseUrl}/api/analysis/market-basket unauthenticated returns 401 JSON`, async () => {
      const res = await fetch(`${baseUrl}/api/analysis/market-basket`, { redirect: "manual" });
      assert.equal(res.status, 401);
      const body = await res.json();
      assert.ok(typeof body.error === "string");
    });

    await runTest(`LIVE GET ${baseUrl}/routes unauthenticated redirects to /login?next=%2Froutes`, async () => {
      const res = await fetch(`${baseUrl}/routes`, { redirect: "manual" });
      assert.equal(res.status, 307);
      const loc = res.headers.get("location") || "";
      assert.ok(loc.endsWith("/login?next=%2Froutes"), `Unexpected Location: ${loc}`);
    });

    await runTest(`LIVE GET ${baseUrl}/collections, /admin/audit, /admin/data-health, /close-day, /quotes, /suppliers, /suppliers/reorder redirect cleanly when unauthenticated`, async () => {
      for (const route of ["/collections", "/admin/audit", "/admin/data-health", "/close-day", "/quotes", "/suppliers", "/suppliers/reorder"]) {
        const res = await fetch(`${baseUrl}${route}`, { redirect: "manual" });
        assert.equal(res.status, 307, `${route} must redirect`);
        const loc = res.headers.get("location") || "";
        assert.ok(loc.includes(`/login?next=${encodeURIComponent(route)}`), `Unexpected Location for ${route}: ${loc}`);
      }
    });

    await runTest(`LIVE GET/POST Phase 2 APIs (/api/close-day, /api/quotes, /api/purchase-orders, /api/routes/dispatches) enforce auth & CSRF`, async () => {
      for (const ep of ["/api/close-day", "/api/quotes", "/api/purchase-orders", "/api/routes/dispatches"]) {
        const getRes = await fetch(`${baseUrl}${ep}`, { redirect: "manual" });
        assert.equal(getRes.status, 401, `GET ${ep} must return 401`);
        const postRes = await fetch(`${baseUrl}${ep}`, {
          method: "POST",
          redirect: "manual",
          headers: { "content-type": "application/json", origin: "https://evil.example", "sec-fetch-site": "cross-site" },
          body: JSON.stringify({}),
        });
        assert.ok(postRes.status === 401 || postRes.status === 403, `POST ${ep} expected 401/403, got ${postRes.status}`);
      }
    });

    await runTest(`LIVE Phase 3 APIs (/api/ai/chat, /api/admin/push-channels, /api/price-list/offline-snapshot) enforce auth & CSRF`, async () => {
      for (const ep of ["/api/ai/chat", "/api/admin/push-channels", "/api/admin/sms", "/api/price-list/offline-snapshot"]) {
        const getRes = await fetch(`${baseUrl}${ep}`, { redirect: "manual" });
        assert.equal(getRes.status, 401, `GET ${ep} must return 401`);
      }
      for (const ep of ["/api/ai/chat", "/api/admin/push-channels", "/api/admin/sms"]) {
        const postRes = await fetch(`${baseUrl}${ep}`, {
          method: "POST",
          redirect: "manual",
          headers: { "content-type": "application/json", origin: "https://evil.example", "sec-fetch-site": "cross-site" },
          body: JSON.stringify({}),
        });
        assert.ok(postRes.status === 401 || postRes.status === 403, `POST ${ep} expected 401/403, got ${postRes.status}`);
      }
    });

    await runTest(`LIVE GET/POST ${baseUrl}/api/collections block unauthenticated and cross-origin calls`, async () => {
      const getRes = await fetch(`${baseUrl}/api/collections`, { redirect: "manual" });
      assert.equal(getRes.status, 401);
      const postRes = await fetch(`${baseUrl}/api/collections`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/json", origin: "https://evil.example", "sec-fetch-site": "cross-site" },
        body: JSON.stringify({ kind: "phone", partyCode: 1, phone: "0771234567" }),
      });
      assert.ok(postRes.status === 401 || postRes.status === 403, `Expected 401/403, got ${postRes.status}`);
    });

    await runTest(`LIVE GET ${baseUrl}/api/locations and /api/routes unauthenticated return 401 JSON`, async () => {
      for (const ep of ["/api/locations", "/api/routes"]) {
        const res = await fetch(`${baseUrl}${ep}`, { redirect: "manual" });
        assert.equal(res.status, 401, `${ep} must return 401`);
        const body = await res.json();
        assert.ok(typeof body.error === "string");
      }
    });

    await runTest(`LIVE POST ${baseUrl}/api/locations and /api/routes block cross-origin / unauthenticated calls`, async () => {
      for (const ep of ["/api/locations", "/api/routes"]) {
        const res = await fetch(`${baseUrl}${ep}`, {
          method: "POST",
          redirect: "manual",
          headers: { "content-type": "application/json", origin: "https://evil.example", "sec-fetch-site": "cross-site" },
          body: JSON.stringify({ kind: "resolve", mapsUrl: "https://127.0.0.1/" }),
        });
        assert.ok(res.status === 401 || res.status === 403, `${ep} POST must return 401/403, got ${res.status}`);
      }
    });

    await runTest(`LIVE GET ${baseUrl}/price-monitor unauthenticated redirects to /login?next=%2Fprice-monitor`, async () => {
      const res = await fetch(`${baseUrl}/price-monitor`, { redirect: "manual" });
      assert.equal(res.status, 307);
      const loc = res.headers.get("location") || "";
      assert.ok(loc.endsWith("/login?next=%2Fprice-monitor"), `Unexpected Location: ${loc}`);
    });

    await runTest(`LIVE GET ${baseUrl}/api/price-monitor unauthenticated returns 401`, async () => {
      const res = await fetch(`${baseUrl}/api/price-monitor`, { redirect: "manual" });
      assert.equal(res.status, 401);
    });

    await runTest(`LIVE POST ${baseUrl}/api/price-monitor blocks unauthenticated/cross-origin calls (401/403)`, async () => {
      const res = await fetch(`${baseUrl}/api/price-monitor`, {
        method: "POST",
        redirect: "manual",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example",
          "sec-fetch-site": "cross-site",
        },
        body: JSON.stringify({ action: "scan" }),
      });
      assert.ok(res.status === 401 || res.status === 403, `Expected 401 or 403, got ${res.status}`);
    });

    await runTest(`LIVE Cloudflare Tunnel header simulation preserves https://busy.mkctc.cc on redirect`, async () => {
      const res = await fetch(`${baseUrl}/dashboard`, {
        redirect: "manual",
        headers: {
          "x-forwarded-host": "busy.mkctc.cc",
          "x-forwarded-proto": "https",
        },
      });
      assert.equal(res.status, 307);
      assert.equal(res.headers.get("location"), "https://busy.mkctc.cc/login?next=%2Fdashboard");
    });
  }
} finally {
  fs.rmSync(tempDataDir, { recursive: true, force: true });
}

console.log("\n----------------------------------------------------------------------");
console.log(`  Tests complete: ${passed} passed, ${failed} failed`);
console.log("----------------------------------------------------------------------\n");

process.exit(failed > 0 ? 1 : 0);
