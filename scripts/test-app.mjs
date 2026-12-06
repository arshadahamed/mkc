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
    assert.deepEqual(verified, { sub: "u1", v: 2, did: "d1", de: 0 });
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

    const updated = await store.updateUser(viewer.id, { displayName: "Counter Staff 1" });
    assert.equal(updated.displayName, "Counter Staff 1");

    const settings = await store.saveSettings({ companyName: "MKC Test" });
    assert.equal(settings.companyName, "MKC Test");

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
      assert.equal(res.headers.get("x-powered-by"), null, "X-Powered-By must be disabled");
      assert.equal(res.headers.get("x-frame-options"), "DENY");
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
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

    await runTest(`LIVE GET ${baseUrl}/api/sales/live unauthenticated returns 401 JSON (no HTML redirect)`, async () => {
      const res = await fetch(`${baseUrl}/api/sales/live`, { redirect: "manual" });
      assert.equal(res.status, 401);
      const body = await res.json();
      assert.ok(typeof body.error === "string");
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
