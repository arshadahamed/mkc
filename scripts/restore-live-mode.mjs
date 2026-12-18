#!/usr/bin/env node
/**
 * Restores the app from Demo Mode back to Live Mode:
 *  - Restores the pre-demo backup of data/*.json files created by scripts/seed-demo-db.mjs
 *  - Removes demo-only data/*.json files that did not exist before switching to demo
 *  - Restores data/connection.json (or removes it so .env.local's live DB_NAME is used again)
 *
 * Usage:
 *   node scripts/restore-live-mode.mjs
 *   node scripts/restore-live-mode.mjs --backup "data/backups/pre-demo-..."
 */

import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const DATA_DIR = process.env.APP_DATA_DIR || path.join(ROOT, "data");
const args = process.argv.slice(2);
const idx = args.indexOf("--backup");
const explicitDir = idx >= 0 && args[idx + 1] ? path.resolve(ROOT, args[idx + 1]) : null;

const latestMetaPath = path.join(DATA_DIR, "backups", "latest-pre-demo.json");

let backupDir = explicitDir;
let manifest = null;

if (!backupDir && fs.existsSync(latestMetaPath)) {
  const meta = JSON.parse(fs.readFileSync(latestMetaPath, "utf8"));
  backupDir = meta.backupDir;
  manifest = meta;
}

if (!backupDir || !fs.existsSync(backupDir)) {
  console.error("No pre-demo backup found. You can still switch back to BusyComp0021_db12026 in Admin -> Database & data (or delete data/connection.json).");
  process.exit(1);
}

const manifestPath = path.join(backupDir, "_manifest.json");
if (!manifest && fs.existsSync(manifestPath)) {
  manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
}

const managedFiles = [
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

let restored = 0;
let removed = 0;

for (const name of managedFiles) {
  const src = path.join(backupDir, name);
  const dest = path.join(DATA_DIR, name);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, dest);
    restored++;
  } else if (fs.existsSync(dest)) {
    fs.rmSync(dest, { force: true });
    removed++;
  }
}

console.log(`\nRestored live mode from: ${backupDir}`);
console.log(`- Restored ${restored} backed-up files`);
console.log(`- Removed ${removed} demo-only files (including demo connection override if none existed before)`);
console.log(`- Live BUSY database (${manifest?.liveDatabase || ".env.local DB_NAME"}) is active again. Restart next dev/start if running.\n`);
