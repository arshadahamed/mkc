import "server-only";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCipheriv, randomBytes, scryptSync } from "node:crypto";
import { gzipSync } from "node:zlib";
import { dataPath, logActivity } from "@/lib/store";

/**
 * Daily encrypted backup of the app's own data folder (users, devices, settings, CRM, quotes, logs, branding).
 * BUSY's database has its own backups; this covers what only this app holds.
 *
 * File: "MKCDATA1" | salt (16) | iv (12) | auth tag (16) | AES-256-GCM of gzip(JSON bundle). The key is scrypt of
 * BACKUP_PASSPHRASE (or SESSION_SECRET when that isn't set) with the file's own salt. Restore with
 * `npm run backup:restore -- <file>`, which unpacks into a new folder and never overwrites live data.
 *
 * Settings, all optional, in .env.local:
 *   BACKUP_DIR         where backups go (best: another drive or a synced cloud folder). Default data/backups/daily.
 *   BACKUP_PASSPHRASE  16+ characters, kept in a password manager. Default: SESSION_SECRET.
 *   BACKUP_KEEP        how many to keep (default 14).
 *   DATA_BACKUP=off    turns the daily backup off.
 */

export const BACKUP_MAGIC = "MKCDATA1";
export const BACKUP_EXT = ".mkcbak";
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const NAME = /^mkc-data-\d{4}-\d{2}-\d{2}-\d{4}(-\d+)?\.mkcbak$/;

export interface BackupStatus {
  dir: string;
  /** The folder is inside the app's data folder, so a disk failure would take both. */
  onSameDisk: boolean;
  keyFrom: "BACKUP_PASSPHRASE" | "SESSION_SECRET" | null;
  enabled: boolean;
  keep: number;
  latest: { file: string; at: string; bytes: number } | null;
  count: number;
}

export function backupDir(): string {
  const custom = process.env.BACKUP_DIR?.trim();
  return custom ? path.resolve(custom) : dataPath("backups", "daily");
}

function passphrase(): { pass: string; from: BackupStatus["keyFrom"] } {
  const own = process.env.BACKUP_PASSPHRASE?.trim() || "";
  if (own.length >= 16) return { pass: own, from: "BACKUP_PASSPHRASE" };
  const session = process.env.SESSION_SECRET || "";
  if (session.length >= 32) return { pass: session, from: "SESSION_SECRET" };
  return { pass: "", from: null };
}

const keepCount = () => {
  const n = Number(process.env.BACKUP_KEEP);
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : 14;
};

/** Encrypts a backup bundle. Exported for the restore script's test. */
export function sealBackup(plain: Buffer, pass: string): Buffer {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = scryptSync(pass, salt, 32, SCRYPT);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([c.update(gzipSync(plain)), c.final()]);
  return Buffer.concat([Buffer.from(BACKUP_MAGIC, "ascii"), salt, iv, c.getAuthTag(), body]);
}

async function collect(root: string, skip: string): Promise<{ files: { path: string; size: number; mtime: string; data: string }[]; skipped: string[] }> {
  const files: { path: string; size: number; mtime: string; data: string }[] = [];
  const skipped: string[] = [];
  async function walk(dir: string) {
    // In name order, so activity-head.json is copied before activity.jsonl: an entry written in between then only
    // leaves the head one behind, which the tamper check allows.
    const entries = (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      const full = path.join(dir, e.name);
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (e.isDirectory()) {
        if (rel === "backups" || path.resolve(full) === skip) continue;
        await walk(full);
      } else if (e.isFile()) {
        if (e.name.endsWith(".tmp") || e.name.endsWith(".lock")) continue;
        const st = await fs.stat(full);
        if (st.size > MAX_FILE_BYTES) {
          skipped.push(rel);
          continue;
        }
        files.push({ path: rel, size: st.size, mtime: st.mtime.toISOString(), data: (await fs.readFile(full)).toString("base64") });
      }
    }
  }
  await walk(root);
  return { files, skipped };
}

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

async function listBackups(dir: string): Promise<{ name: string; at: Date; bytes: number }[]> {
  try {
    const names = (await fs.readdir(dir)).filter((n) => NAME.test(n));
    const rows = await Promise.all(
      names.map(async (name) => {
        const st = await fs.stat(path.join(dir, name));
        return { name, at: st.mtime, bytes: st.size };
      }),
    );
    return rows.sort((a, b) => a.at.getTime() - b.at.getTime());
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

export async function backupStatus(): Promise<BackupStatus> {
  const dir = backupDir();
  const rows = await listBackups(dir);
  const last = rows.at(-1);
  const data = path.resolve(dataPath());
  return {
    dir,
    onSameDisk: path.resolve(dir).toLowerCase().startsWith(data.toLowerCase()),
    keyFrom: passphrase().from,
    enabled: process.env.DATA_BACKUP?.trim().toLowerCase() !== "off",
    keep: keepCount(),
    latest: last ? { file: last.name, at: last.at.toISOString(), bytes: last.bytes } : null,
    count: rows.length,
  };
}

let running: Promise<unknown> | null = null;

/** Makes one encrypted backup now and removes the oldest beyond BACKUP_KEEP. */
export async function makeDataBackup(by = "system"): Promise<{ file: string; bytes: number; files: number; skipped: string[] }> {
  if (running) throw new Error("A backup is already being made.");
  const job = (async () => {
    const { pass } = passphrase();
    if (!pass) throw new Error("Set SESSION_SECRET (or BACKUP_PASSPHRASE) in .env.local first, so the backup can be encrypted.");
    const dir = backupDir();
    await fs.mkdir(dir, { recursive: true });
    const root = path.resolve(dataPath());
    const { files, skipped } = await collect(root, path.resolve(dir));
    const bundle = Buffer.from(
      JSON.stringify({ format: "mkc-data-backup", version: 1, madeAt: new Date().toISOString(), by, computer: os.hostname(), files }),
      "utf8",
    );
    const sealed = sealBackup(bundle, pass);
    let name = `mkc-data-${stamp()}${BACKUP_EXT}`;
    for (let i = 2; await fs.stat(path.join(dir, name)).then(() => true, () => false); i++) name = `mkc-data-${stamp()}-${i}${BACKUP_EXT}`;
    const target = path.join(dir, name);
    const tmp = `${target}.${process.pid}.tmp`;
    await fs.writeFile(tmp, sealed);
    await fs.rename(tmp, target);
    const rows = await listBackups(dir);
    for (const old of rows.slice(0, Math.max(0, rows.length - keepCount()))) await fs.rm(path.join(dir, old.name), { force: true });
    return { file: target, bytes: sealed.length, files: files.length, skipped };
  })();
  running = job;
  try {
    const r = await job;
    await logActivity({
      username: by,
      action: "Backed up app data",
      detail: `${r.files} files, ${Math.round(r.bytes / 1024)} KB, ${path.basename(r.file)}${r.skipped.length ? `; skipped (over 50 MB): ${r.skipped.join(", ")}` : ""}`,
    });
    return r;
  } catch (err) {
    await logActivity({ username: by, action: "App data backup failed", detail: err instanceof Error ? err.message : String(err) }).catch(() => undefined);
    throw err;
  } finally {
    running = null;
  }
}

const DAY_MS = 20 * 3_600_000; // a backup counts as today's for 20 hours, so the time drifts with when the PC is on
const timer = globalThis as unknown as { __mkcDataBackupTimer?: ReturnType<typeof setInterval> };

async function backupIfDue() {
  const st = await backupStatus();
  if (!st.enabled || !st.keyFrom) return;
  if (st.latest && Date.now() - Date.parse(st.latest.at) < DAY_MS) return;
  await makeDataBackup("system");
}

/**
 * Started once at server start (instrumentation.ts): checks every 30 minutes and makes a backup when the newest one
 * is more than 20 hours old, so a PC that is switched off at night still gets one each day it runs. The production
 * server only, unless DATA_BACKUP=on, so a development server on the same folder doesn't make extra copies.
 */
export function ensureDataBackupSchedule() {
  if (timer.__mkcDataBackupTimer) return;
  const flag = process.env.DATA_BACKUP?.trim().toLowerCase();
  if (flag === "off") return;
  if (process.env.NODE_ENV !== "production" && flag !== "on") return;
  const tick = () => void backupIfDue().catch(() => undefined);
  setTimeout(tick, 3 * 60_000).unref?.();
  timer.__mkcDataBackupTimer = setInterval(tick, 30 * 60_000);
  timer.__mkcDataBackupTimer.unref?.();
}
