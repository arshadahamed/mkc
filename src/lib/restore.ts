import "server-only";
import { spawn } from "node:child_process";
import { promises as fs, existsSync } from "node:fs";
import path from "node:path";
import { resetPool } from "@/lib/db";
import { clearDataRangeCache } from "@/lib/queries/common";

/**
 * Bridge between the admin panel and the PowerShell scripts in ../sync.
 * The scripts do the actual work (verify, trial restore, live restore) so the scheduled
 * cloud sync and the admin's upload share one tested code path.
 * They run as the same Windows account as this web app, which needs sysadmin on SQL Server.
 */

export const SYNC_DIR = process.env.SYNC_DIR || path.resolve(process.cwd(), "..", "sync");
export const SYNC_CONFIG = process.env.SYNC_CONFIG || path.join(SYNC_DIR, "viewer.config.json");
export const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_MB || 2048) * 1024 * 1024;
export const UPLOAD_EXTENSIONS = [".bak", ".zip", ".7z"];

interface ViewerConfig {
  WorkDir: string;
  StatusFile?: string;
  SourceMode?: string;
  SourceFolder?: string;
  RcloneConfig?: string;
}

/** PowerShell 5.1 writes UTF-8 with a BOM; JSON.parse doesn't accept it. */
async function readJsonFile<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse((await fs.readFile(file, "utf8")).replace(/^﻿/, "")) as T;
  } catch {
    return null;
  }
}

export async function readViewerConfig(): Promise<ViewerConfig | null> {
  return readJsonFile<ViewerConfig>(SYNC_CONFIG);
}

export async function uploadsDir(): Promise<string> {
  const cfg = await readViewerConfig();
  if (!cfg?.WorkDir) throw new Error(`Sync settings not found (${SYNC_CONFIG}).`);
  const dir = path.join(cfg.WorkDir, "uploads");
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

// ---------- status written by the scripts ----------

export interface DbSyncResult {
  ok: boolean;
  source?: string;
  file?: string;
  backupMadeAt?: string;
  restoredAt?: string;
  attemptedAt?: string;
  sourceServer?: string;
  sizeBytes?: number;
  vouchers?: number;
  lastVoucher?: string | null;
  error?: string;
  by?: string;
}

export interface SyncStatus {
  lastRun?: string;
  ok?: boolean;
  message?: string;
  source?: string;
  databases?: Record<string, DbSyncResult>;
}

export async function readSyncStatus(): Promise<SyncStatus | null> {
  const cfg = await readViewerConfig();
  if (!cfg?.StatusFile) return null;
  return readJsonFile<SyncStatus>(cfg.StatusFile);
}

/** True when cloud sync looks set up (folder mode configured, or the encrypted remote exists). */
export async function cloudConfigured(): Promise<boolean> {
  const cfg = await readViewerConfig();
  if (!cfg) return false;
  if ((cfg.SourceMode || "mkc").toLowerCase() === "folder") return Boolean(cfg.SourceFolder);
  const conf = cfg.RcloneConfig || path.join(process.env.APPDATA || "", "rclone", "rclone.conf");
  try {
    return (await fs.readFile(conf, "utf8")).includes("[mkc-crypt]");
  } catch {
    return false;
  }
}

// ---------- uploads ----------

export interface UploadMeta {
  id: string;
  fileName: string;
  ext: string;
  sizeBytes: number;
  uploadedAt: string;
  by: string;
  header?: BackupHeader;
}

export interface BackupHeader {
  database: string;
  backupFinish: string;
  server: string;
  sqlVersion: string;
  sizeBytes: number;
  backupSets: number;
  hasChecksums: boolean;
  existingDatabases: string[];
}

const ID_RE = /^[0-9]{14}-[a-f0-9]{8}$/;

export function isUploadId(id: unknown): id is string {
  return typeof id === "string" && ID_RE.test(id);
}

export async function uploadPaths(id: string) {
  if (!isUploadId(id)) throw new Error("Invalid upload id.");
  const dir = await uploadsDir();
  const meta = await readJsonFile<UploadMeta>(path.join(dir, `${id}.json`));
  return { dir, meta, metaPath: path.join(dir, `${id}.json`), filePath: meta ? path.join(dir, `${id}${meta.ext}`) : null };
}

export async function listUploads(): Promise<UploadMeta[]> {
  const dir = await uploadsDir();
  const names = (await fs.readdir(dir)).filter((n) => n.endsWith(".json"));
  const metas = await Promise.all(names.map((n) => readJsonFile<UploadMeta>(path.join(dir, n))));
  return metas.filter((m): m is UploadMeta => Boolean(m?.header)).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

export async function deleteUpload(id: string) {
  const p = await uploadPaths(id);
  if (p.filePath) await fs.rm(p.filePath, { force: true });
  await fs.rm(p.metaPath, { force: true });
}

/** Removes uploads older than a day so backups of the books don't pile up on disk. */
export async function pruneUploads() {
  const dir = await uploadsDir();
  const cutoff = Date.now() - 24 * 3600_000;
  for (const n of await fs.readdir(dir)) {
    const full = path.join(dir, n);
    const st = await fs.stat(full).catch(() => null);
    if (st && st.isFile() && st.mtimeMs < cutoff) await fs.rm(full, { force: true });
  }
}

// ---------- running the scripts ----------

/** PowerShell would read a value starting with "-" as a parameter name. */
function arg(v: string) {
  return v.replace(/^[-\s]+/, "").replace(/[\r\n"]/g, "");
}

interface ScriptRun {
  ok: boolean;
  result: Record<string, unknown> | null;
  lines: string[];
}

function runScript(script: string, args: string[], onLine?: (l: string) => void): Promise<ScriptRun> {
  const file = path.join(SYNC_DIR, script);
  if (!existsSync(file)) return Promise.resolve({ ok: false, result: { ok: false, error: `Script not found: ${file}` }, lines: [] });
  return new Promise((resolve) => {
    // Let Windows PowerShell 5.1 use its own module path, not one inherited from PowerShell 7.
    const env = { ...process.env };
    delete env.PSModulePath;
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", file, "-ConfigPath", SYNC_CONFIG, ...args],
      { windowsHide: true, cwd: SYNC_DIR, env },
    );
    const lines: string[] = [];
    let result: Record<string, unknown> | null = null;
    let buffer = "";
    const take = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop() ?? "";
      for (const raw of parts) {
        const l = raw.trimEnd();
        if (!l) continue;
        if (l.startsWith("RESULT ")) {
          try {
            result = JSON.parse(l.slice(7));
          } catch {
            /* keep going */
          }
          continue;
        }
        if (/percent processed\.$/.test(l)) continue; // noisy SQL progress
        lines.push(l);
        onLine?.(l);
      }
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("error", (err) => resolve({ ok: false, result: { ok: false, error: err.message }, lines }));
    child.on("close", (code) => {
      if (buffer.trim()) take(Buffer.from("\n"));
      resolve({ ok: code === 0 && (result?.ok ?? true) !== false, result, lines });
    });
  });
}

/** Reads the database name, date and server out of a backup file without changing anything. */
export async function inspectBackup(filePath: string, displayName: string) {
  return runScript("restore-file.ps1", ["-BackupPath", filePath, "-InspectOnly", "-DisplayName", arg(displayName)]);
}

// ---------- one restore job at a time ----------

export interface RestoreJob {
  id: string;
  kind: "upload" | "cloud";
  label: string;
  by: string;
  state: "running" | "done" | "failed";
  startedAt: string;
  finishedAt?: string;
  lines: string[];
  result?: Record<string, unknown> | null;
}

const g = globalThis as unknown as { __restoreJob?: RestoreJob };

export function currentJob(): RestoreJob | null {
  return g.__restoreJob ?? null;
}

export function jobRunning(): boolean {
  return g.__restoreJob?.state === "running";
}

function startJob(kind: RestoreJob["kind"], label: string, by: string, script: string, args: string[], onFinish?: (job: RestoreJob) => void): RestoreJob {
  if (jobRunning()) throw new Error("Another restore is already running. Wait for it to finish.");
  const job: RestoreJob = {
    id: Date.now().toString(36),
    kind,
    label,
    by,
    state: "running",
    startedAt: new Date().toISOString(),
    lines: [],
  };
  g.__restoreJob = job;
  runScript(script, args, (l) => {
    job.lines.push(l);
    if (job.lines.length > 400) job.lines.splice(0, job.lines.length - 400);
  }).then(async (run) => {
    job.result = run.result;
    job.state = run.ok ? "done" : "failed";
    job.finishedAt = new Date().toISOString();
    // The restore disconnected the app's pooled connections and changed the data range.
    await resetPool();
    clearDataRangeCache();
    onFinish?.(job);
    // The MySQL copy (if one is kept) is refreshed from the restored data when that is switched on.
    if (run.ok) void import("@/lib/mysql-copy").then((m) => m.copyAfterRestore(job.by)).catch(() => undefined);
  });
  return job;
}

export function startUploadRestore(opts: { filePath: string; fileName: string; target: string; by: string; onFinish?: (job: RestoreJob) => void }) {
  return startJob(
    "upload",
    `${opts.fileName} into ${opts.target}`,
    opts.by,
    "restore-file.ps1",
    ["-BackupPath", opts.filePath, "-TargetDatabase", arg(opts.target), "-RequestedBy", arg(opts.by), "-DisplayName", arg(opts.fileName)],
    opts.onFinish,
  );
}

export function startCloudSync(opts: { by: string; force: boolean; onFinish?: (job: RestoreJob) => void }) {
  return startJob("cloud", "newest cloud backup", opts.by, "restore-latest.ps1", ["-RequestedBy", arg(opts.by), ...(opts.force ? ["-Force"] : [])], opts.onFinish);
}

/** Same rule as the script: only BUSY company databases, never system databases. */
export function validTarget(name: unknown): name is string {
  return typeof name === "string" && /^BusyComp[A-Za-z0-9_-]*$/.test(name) && !/__sync_check$/.test(name);
}
