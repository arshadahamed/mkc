#!/usr/bin/env node
/**
 * Opens an encrypted app-data backup (made daily by the server, see src/lib/data-backup.ts) and unpacks it into a
 * NEW folder. It never writes into the live data folder: stop the app, check the unpacked files, then copy the ones
 * you need back into web/data yourself.
 *
 *   npm run backup:restore -- <backup.mkcbak> [output folder]
 *   npm run backup:restore -- --list            (shows the backups in BACKUP_DIR)
 *
 * The key comes from BACKUP_PASSPHRASE, or SESSION_SECRET when that isn't set, read from the environment or
 * web/.env.local, the same way the server reads it. Secrets inside (two-step keys, the AI key) can only be opened
 * by an app with the same SESSION_SECRET, so keep a copy of .env.local somewhere safe as well.
 */
import { createDecipheriv, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const MAGIC = "MKCDATA1";
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadEnvFile() {
  const file = path.join(webDir, ".env.local");
  if (!existsSync(file)) return;
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = raw.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[m[1]] = v;
  }
}

function passphrase() {
  const own = (process.env.BACKUP_PASSPHRASE || "").trim();
  if (own.length >= 16) return own;
  const session = process.env.SESSION_SECRET || "";
  if (session.length >= 32) return session;
  return "";
}

export function openBackup(sealed, pass) {
  if (sealed.length < 52 || sealed.subarray(0, 8).toString("ascii") !== MAGIC) throw new Error("This isn't an MKC app-data backup.");
  const salt = sealed.subarray(8, 24);
  const iv = sealed.subarray(24, 36);
  const tag = sealed.subarray(36, 52);
  const key = scryptSync(pass, salt, 32, SCRYPT);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  let zipped;
  try {
    zipped = Buffer.concat([d.update(sealed.subarray(52)), d.final()]);
  } catch {
    throw new Error("The key doesn't open this backup, or the file was changed. Check BACKUP_PASSPHRASE / SESSION_SECRET.");
  }
  return JSON.parse(gunzipSync(zipped).toString("utf8"));
}

function safeJoin(root, rel) {
  const target = path.resolve(root, rel);
  if (!target.startsWith(path.resolve(root) + path.sep)) throw new Error(`Refusing a path outside the output folder: ${rel}`);
  return target;
}

function main() {
  loadEnvFile();
  const args = process.argv.slice(2);
  const dir = process.env.BACKUP_DIR?.trim() ? path.resolve(process.env.BACKUP_DIR.trim()) : path.join(process.env.APP_DATA_DIR || path.join(webDir, "data"), "backups", "daily");

  if (!args.length || args[0] === "--list") {
    if (!existsSync(dir)) {
      console.log(`No backups yet in ${dir}`);
      return;
    }
    const rows = readdirSync(dir)
      .filter((n) => n.endsWith(".mkcbak"))
      .map((n) => ({ n, st: statSync(path.join(dir, n)) }))
      .sort((a, b) => a.st.mtimeMs - b.st.mtimeMs);
    console.log(`${rows.length} backup(s) in ${dir}`);
    for (const r of rows) console.log(`  ${r.n}  ${Math.round(r.st.size / 1024)} KB  ${r.st.mtime.toLocaleString()}`);
    if (!args.length) console.log("\nUnpack one with: npm run backup:restore -- <file> [output folder]");
    return;
  }

  const file = path.resolve(args[0]);
  const pass = passphrase();
  if (!pass) throw new Error("Set BACKUP_PASSPHRASE or SESSION_SECRET (in the environment or web/.env.local) first.");
  const bundle = openBackup(readFileSync(file), pass);
  if (bundle?.format !== "mkc-data-backup" || !Array.isArray(bundle.files)) throw new Error("The backup opened, but its contents aren't in the expected format.");

  const out = path.resolve(args[1] || path.join(path.dirname(file), `${path.basename(file, ".mkcbak")}-restored`));
  if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} already has files in it. Choose an empty or new folder.`);
  mkdirSync(out, { recursive: true });
  for (const f of bundle.files) {
    const target = safeJoin(out, f.path);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(f.data, "base64"));
  }
  console.log(`Unpacked ${bundle.files.length} files made ${bundle.madeAt} on ${bundle.computer} into:\n  ${out}`);
  console.log("Nothing in the live data folder was changed. Stop the app before copying files back into web/data.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
