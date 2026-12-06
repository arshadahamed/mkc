import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { decrypt, encrypt } from "@/lib/connection";

/**
 * The MySQL copy of BUSY (Database & data > MySQL copy): where it is, whether the screens read it, and how often it
 * is refreshed from SQL Server. Saved in data/mysql.json; the password is encrypted like the SQL Server one and is
 * never sent to the browser.
 */

export interface MysqlSettings {
  /** False until an administrator saves working settings. */
  configured: boolean;
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: boolean;
  /** With SSL: accept a certificate that can't be verified (self-signed). Off = certificates are checked. */
  trustServerCertificate: boolean;
  /** The screens read the MySQL copy instead of SQL Server (current financial year only). */
  use: boolean;
  /** Copy from SQL Server every this many minutes; 0 = only when an administrator clicks "Copy now". */
  autoCopyMinutes: number;
  /** Copy again after a backup has been restored into SQL Server. */
  copyAfterRestore: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export type PublicMysqlSettings = Omit<MysqlSettings, "password"> & { hasPassword: boolean };

export const AUTO_COPY_CHOICES = [0, 15, 30, 60, 180, 720, 1440] as const;

const DATA_DIR = process.env.APP_DATA_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), "data");
const FILE = path.join(DATA_DIR, "mysql.json");

const DEFAULTS: MysqlSettings = {
  configured: false,
  host: "localhost",
  port: 3306,
  user: "",
  password: "",
  database: "busy_copy",
  ssl: false,
  trustServerCertificate: false,
  use: false,
  autoCopyMinutes: 0,
  copyAfterRestore: true,
};

// On globalThis: API routes and pages may load separate copies of this module, and a save in one must be seen by both.
const g = globalThis as unknown as { __mkcMysql?: MysqlSettings | null };

export async function getMysqlSettings(): Promise<MysqlSettings> {
  if (g.__mkcMysql) return g.__mkcMysql;
  let value: MysqlSettings;
  try {
    const raw = JSON.parse(await fs.readFile(FILE, "utf8")) as Partial<MysqlSettings>;
    value = { ...DEFAULTS, ...raw, password: decrypt(String(raw.password || "")) };
  } catch {
    value = { ...DEFAULTS };
  }
  g.__mkcMysql = value;
  return value;
}

export function toPublicMysql(s: MysqlSettings): PublicMysqlSettings {
  const { password, ...rest } = s;
  return { ...rest, hasPassword: Boolean(password) };
}

export async function saveMysqlSettings(s: MysqlSettings, by: string): Promise<MysqlSettings> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const stored = { ...s, password: encrypt(s.password), updatedAt: new Date().toISOString(), updatedBy: by };
  const tmp = `${FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(stored, null, 2), "utf8");
  await fs.rename(tmp, FILE);
  g.__mkcMysql = null;
  return getMysqlSettings();
}

export async function clearMysqlSettings(): Promise<void> {
  await fs.rm(FILE, { force: true });
  g.__mkcMysql = null;
}

const RE = {
  host: /^[A-Za-z0-9._:-]{1,253}$/,
  user: /^[A-Za-z0-9._@$-]{1,80}$/,
  database: /^[A-Za-z0-9_$]{1,64}$/,
};

/** Normalises the connection part an administrator typed. Returns an error for the first bad field. */
export function cleanMysqlSettings(input: Partial<MysqlSettings>, current: MysqlSettings, keepPassword: boolean): { settings?: MysqlSettings; error?: string } {
  const host = String(input.host ?? "").trim() || "localhost";
  const port = input.port === undefined || input.port === null || String(input.port).trim() === "" ? 3306 : Number(input.port);
  const user = String(input.user ?? "").trim();
  const database = String(input.database ?? "").trim();
  if (!RE.host.test(host)) return { error: "Enter the MySQL server's PC name, IP address or localhost." };
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: "The port must be a number from 1 to 65535 (MySQL normally uses 3306)." };
  if (!RE.user.test(user)) return { error: "Enter the MySQL user name." };
  if (!RE.database.test(database)) return { error: "The database name can only use letters, numbers and _ (for example busy_copy)." };
  let password = String(input.password ?? "");
  const sameLogin = current.configured && current.host === host && current.port === port && current.user === user;
  if (!password && keepPassword && sameLogin) password = current.password;
  const sameCopy = sameLogin && current.database === database;
  return {
    settings: {
      ...current,
      configured: true,
      host,
      port,
      user,
      password,
      database,
      ssl: Boolean(input.ssl),
      trustServerCertificate: Boolean(input.ssl) && Boolean(input.trustServerCertificate),
      // Pointing at another server or database: the screens go back to SQL Server until a copy is made there.
      use: sameCopy ? current.use : false,
    },
  };
}
