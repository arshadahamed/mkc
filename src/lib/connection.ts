import "server-only";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import type sql from "mssql";

/**
 * Where the website's BUSY data comes from. Settings saved on the admin page (data/connection.json)
 * win; otherwise .env.local is used. The password is stored encrypted with a key derived from
 * SESSION_SECRET and is never sent to the browser.
 */

export interface ConnectionSettings {
  source: "env" | "app";
  server: string; // PC name, IP address or localhost
  instance: string; // named instance, "" for the default instance
  port: number | null; // fixed TCP port; wins over the instance name
  database: string;
  auth: "windows" | "sql";
  user: string;
  password: string;
  odbcDriver: string; // Windows authentication only
  encrypt: boolean;
  trustServerCertificate: boolean;
  legacyTls: boolean; // allow TLS 1.0 for SQL Server 2005/2008/2008 R2
  connectionString: string; // advanced: replaces the fields above when set
  updatedAt?: string;
  updatedBy?: string;
}

export type PublicConnectionSettings = Omit<ConnectionSettings, "password"> & { hasPassword: boolean };

const DATA_DIR = process.env.APP_DATA_DIR || path.join(process.cwd(), "data");
const FILE = path.join(DATA_DIR, "connection.json");

function fromEnv(): ConnectionSettings {
  const user = process.env.DB_USER || "";
  const a = (process.env.DB_AUTH || "").toLowerCase();
  return {
    source: "env",
    server: process.env.DB_SERVER || "localhost",
    instance: process.env.DB_INSTANCE || "",
    port: process.env.DB_PORT ? Number(process.env.DB_PORT) : null,
    database: process.env.DB_NAME || "BusyComp0021_db12026",
    auth: a === "sql" || a === "windows" ? a : user ? "sql" : "windows",
    user,
    password: process.env.DB_PASSWORD || "",
    odbcDriver: process.env.DB_ODBC_DRIVER || "ODBC Driver 18 for SQL Server",
    encrypt: process.env.DB_ENCRYPT === "true",
    trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== "false",
    legacyTls: process.env.DB_LEGACY_TLS === "true",
    connectionString: "",
  };
}

// ---------- password encryption at rest ----------

let cachedDbKey: { secret: string; key: Buffer } | null = null;

function key(): Buffer {
  const secret = process.env.SESSION_SECRET || "";
  if (secret.length < 32) throw new Error("SESSION_SECRET must be set (32+ characters) to store a database password.");
  if (cachedDbKey && cachedDbKey.secret === secret) return cachedDbKey.key;
  const derived = scryptSync(secret, "mkc-db-connection", 32);
  cachedDbKey = { secret, key: derived };
  return derived;
}

/** Masks embedded Password=/Pwd= secrets before a custom connection string is sent to a browser or log. */
export function redactConnectionString(cs: string): string {
  if (!cs) return "";
  return cs.replace(/((?:^|;)\s*(?:Password|Pwd)\s*=\s*)[^;]*/gi, "$1********");
}

/** Also used for the MySQL copy's password (mysql-settings.ts). */
export function encrypt(plain: string): string {
  if (!plain) return "";
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["enc1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

export function decrypt(stored: string): string {
  if (!stored) return "";
  const [tag, iv, auth, data] = stored.split(":");
  if (tag !== "enc1") return "";
  try {
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(auth, "base64"));
    return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
  } catch {
    return ""; // SESSION_SECRET changed: the password has to be entered again
  }
}

// ---------- load / save ----------

// Kept on globalThis: Next.js may load separate copies of this module for API routes and pages,
// and a save in one must be seen by the other.
const g = globalThis as unknown as { __mkcConnection?: ConnectionSettings | null };

export async function getConnectionSettings(): Promise<ConnectionSettings> {
  if (g.__mkcConnection) return g.__mkcConnection;
  let value: ConnectionSettings;
  try {
    const raw = JSON.parse(await fs.readFile(FILE, "utf8")) as Omit<ConnectionSettings, "password" | "source"> & { password?: string };
    const storedCs = raw.connectionString || "";
    const connectionString = storedCs.startsWith("enc1:") ? decrypt(storedCs) : storedCs;
    value = { ...fromEnv(), ...raw, source: "app", password: decrypt(raw.password || ""), connectionString };
  } catch {
    value = fromEnv();
  }
  g.__mkcConnection = value;
  return value;
}

export function toPublic(s: ConnectionSettings): PublicConnectionSettings {
  const { password, connectionString, ...rest } = s;
  return { ...rest, connectionString: redactConnectionString(connectionString), hasPassword: Boolean(password) };
}

export async function saveConnectionSettings(s: ConnectionSettings, by: string) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { source, password, connectionString, ...rest } = s;
  const stored = {
    ...rest,
    password: s.auth === "sql" ? encrypt(password) : "",
    connectionString: connectionString ? encrypt(connectionString) : "",
    updatedAt: new Date().toISOString(),
    updatedBy: by,
  };
  const tmp = `${FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(stored, null, 2), "utf8");
  await fs.rename(tmp, FILE);
  g.__mkcConnection = null;
}

export async function clearConnectionSettings() {
  await fs.rm(FILE, { force: true });
  g.__mkcConnection = null;
}

// ---------- validation ----------

const RE = {
  server: /^[A-Za-z0-9._-]{1,128}$/,
  instance: /^[A-Za-z0-9_$-]{0,64}$/,
  database: /^[A-Za-z0-9_-]{1,128}$/,
  driver: /^[A-Za-z0-9 .()_-]{1,80}$/,
};

/** Normalises what the admin typed. Returns an error message for the first bad field. */
export function cleanSettings(input: Partial<ConnectionSettings>, current: ConnectionSettings, keepPassword: boolean): { settings?: ConnectionSettings; error?: string } {
  const server = String(input.server ?? "").trim().replace(/^\.$|^\(local\)$/i, "localhost");
  const instance = String(input.instance ?? "").trim();
  const portRaw = input.port === null || input.port === undefined || String(input.port).trim() === "" ? null : Number(input.port);
  const database = String(input.database ?? "").trim();
  const auth = input.auth === "sql" ? "sql" : "windows";
  const user = String(input.user ?? "").trim();
  const odbcDriver = String(input.odbcDriver ?? "").trim() || "ODBC Driver 18 for SQL Server";
  let connectionString = String(input.connectionString ?? "").trim();
  // If the UI resubmitted the redacted placeholder unchanged, keep the already-saved connection string.
  if (keepPassword && connectionString && current.connectionString && connectionString === redactConnectionString(current.connectionString)) {
    connectionString = current.connectionString;
  }

  if (connectionString) {
    if (connectionString.length > 1000 || /[\r\n]/.test(connectionString)) return { error: "The connection string must be one line, at most 1000 characters." };
  } else {
    if (!RE.server.test(server)) return { error: "Enter the PC name, IP address or localhost (letters, numbers, dot, dash)." };
    if (!RE.instance.test(instance)) return { error: "The instance name can only contain letters, numbers, _ and $ (e.g. BUSY2008)." };
  }
  if (portRaw !== null && (!Number.isInteger(portRaw) || portRaw < 1 || portRaw > 65535)) return { error: "The port must be a number from 1 to 65535, or empty." };
  if (!RE.database.test(database)) return { error: "Pick or type the database name (letters, numbers, _ and -)." };
  if (auth === "sql" && !user) return { error: "Enter the SQL Server login name." };
  if (auth === "windows" && !RE.driver.test(odbcDriver)) return { error: "Pick an ODBC driver." };

  let password = String(input.password ?? "");
  if (!password && keepPassword && auth === "sql" && current.auth === "sql" && current.user === user) password = current.password;
  if (auth === "sql" && !password && !connectionString) return { error: "Enter the password for the SQL Server login." };

  return {
    settings: {
      source: "app",
      server: server || "localhost",
      instance,
      port: portRaw,
      database,
      auth,
      user: auth === "sql" ? user : "",
      password: auth === "sql" ? password : "",
      odbcDriver,
      encrypt: Boolean(input.encrypt),
      trustServerCertificate: input.trustServerCertificate !== false,
      legacyTls: Boolean(input.legacyTls),
      connectionString,
    },
  };
}

// ---------- building the driver configuration ----------

const common = {
  requestTimeout: 60_000,
  connectionTimeout: 15_000,
  // Two connections stay open so a page doesn't pay to log in to SQL Server; the dashboard runs up to five batches at once.
  pool: { max: 12, min: 2, idleTimeoutMillis: 120_000 },
};

export function serverAddress(s: Pick<ConnectionSettings, "server" | "instance" | "port">): string {
  if (s.port) return `${s.server},${s.port}`;
  return s.instance ? `${s.server}\\${s.instance}` : s.server;
}

function hasKey(cs: string, ...keys: string[]) {
  return keys.some((k) => new RegExp(`(^|;)\\s*${k}\\s*=`, "i").test(cs));
}

/** The database to open: a connection string's own Database= wins, otherwise the chosen one. */
export function buildPoolConfig(s: ConnectionSettings, databaseOverride?: string): { driver: "msnodesqlv8" | "tedious"; config: sql.config | string } {
  const database = databaseOverride ?? s.database;
  if (s.auth === "windows") {
    let cs = s.connectionString;
    if (!cs) {
      const modern = /ODBC Driver|Native Client/i.test(s.odbcDriver);
      cs = `Driver={${s.odbcDriver}};Server=${serverAddress(s)};Database=${database};Trusted_Connection=yes;`;
      if (modern) cs += `Encrypt=${s.encrypt ? "yes" : "no"};TrustServerCertificate=${s.trustServerCertificate ? "yes" : "no"};`;
    } else if (databaseOverride || !hasKey(cs, "Database", "Initial Catalog")) {
      cs = cs.replace(/;?\s*$/, ";").replace(/(^|;)\s*(Database|Initial Catalog)\s*=[^;]*;/gi, "$1") + `Database=${database};`;
    }
    return {
      driver: "msnodesqlv8",
      config: { ...common, server: s.server || "localhost", connectionString: cs, options: { trustedConnection: true, useUTC: true } } as sql.config,
    };
  }
  if (s.connectionString) {
    let cs = s.connectionString.replace(/;?\s*$/, ";");
    if (databaseOverride || !hasKey(cs, "Database", "Initial Catalog")) cs = cs.replace(/(^|;)\s*(Database|Initial Catalog)\s*=[^;]*;/gi, "$1") + `Database=${database};`;
    if (s.password && !hasKey(cs, "Password", "Pwd")) cs += `Password=${s.password};`;
    return { driver: "tedious", config: cs };
  }
  return {
    driver: "tedious",
    config: {
      ...common,
      server: s.server || "localhost",
      port: s.port ?? undefined,
      database,
      user: s.user,
      password: s.password,
      options: {
        instanceName: s.port ? undefined : s.instance || undefined,
        encrypt: s.encrypt,
        trustServerCertificate: s.trustServerCertificate,
        useUTC: true,
        // SQL Server 2008 R2 without updates only speaks TLS 1.0, which Node refuses by default.
        ...(s.legacyTls ? { cryptoCredentialsDetails: { minVersion: "TLSv1" as const, ciphers: "DEFAULT@SECLEVEL=0" } } : {}),
      },
    },
  };
}

/** True when the settings point at SQL Server on this same computer. */
export function isThisPc(server: string): boolean {
  const s = server.trim().toLowerCase();
  return ["localhost", ".", "(local)", "127.0.0.1", "::1", os.hostname().toLowerCase()].includes(s);
}

export function sqlVersionName(version: string): string {
  const [maj, min] = version.split(".").map((n) => Number(n));
  const names: Record<number, string> = { 9: "2005", 11: "2012", 12: "2014", 13: "2016", 14: "2017", 15: "2019", 16: "2022", 17: "2025" };
  if (maj === 10) return `SQL Server ${min >= 50 ? "2008 R2" : "2008"}`;
  return names[maj] ? `SQL Server ${names[maj]}` : version ? `SQL Server ${version}` : "SQL Server";
}

/** Turns driver errors into what to check, in plain words. */
export function connectionHint(message: string, s: Pick<ConnectionSettings, "server" | "instance" | "auth">): string {
  const m = message.toLowerCase();
  const where = serverAddress({ server: s.server, instance: s.instance, port: null });
  if (/untrusted domain|cannot be used with windows authentication|sspi|login failed for user ''/.test(m))
    return `Windows authentication to another PC only works when both PCs are in the same domain or use the same Windows user name and password. Use a SQL Server login instead, or match the accounts.`;
  if (/login failed/.test(m))
    return s.auth === "windows"
      ? `SQL Server on ${where} doesn't allow this Windows account. Add it under Security > Logins in SSMS on that PC, or use a SQL Server login.`
      : "The login name or password is wrong, or SQL Server only allows Windows authentication (enable \"SQL Server and Windows Authentication mode\" in SSMS > Server properties > Security).";
  if (/cannot open database|database .* does not exist/.test(m)) return "Connected, but that database doesn't exist or this login can't open it. Pick one from the list.";
  // "network-related or instance-specific error": usually the PC or instance can't be reached at all.
  if (/port for .* not found|einstlookup|error locating server\/instance|sql server browser/.test(m) && s.instance)
    return `Instance "${s.instance}" wasn't found on ${s.server}. Start the "SQL Server Browser" service on that PC and allow UDP port 1434 in its firewall, or enter the TCP port instead.`;
  if (/etimeout|timeout|failed to connect|esocket|econnrefused|enotfound|getaddrinfo|could not open a connection|network-related|server was not found|tcp provider|named pipes|server does not exist/.test(m))
    return `Can't reach SQL Server on ${s.server}. Check the PC name and that the PC is on. On that PC: enable TCP/IP (SQL Server Configuration Manager), allow TCP port 1433 (and UDP 1434 for instance names) in Windows Firewall, and turn on "Allow remote connections".`;
  if (/ssl|tls|protocol|handshake|certificate/.test(m))
    return "The secure connection could not be set up. For an unpatched SQL Server 2005/2008 tick \"Allow old TLS 1.0\" under Advanced (SQL login), or try the \"SQL Server\" ODBC driver (Windows authentication).";
  if (/data source name not found|driver/.test(m)) return "That ODBC driver isn't installed on this PC. Pick another one from the list.";
  return "Check the PC name, instance, database and sign-in details.";
}
