#!/usr/bin/env node
/**
 * Semantic Version bump utility for MKC Trade Center POS System.
 *
 * Usage:
 *   node scripts/bump-version.mjs patch|minor|major|<x.y.z> [--note "Release summary"]
 *
 * Updates:
 *   1. package.json ("version")
 *   2. package-lock.json (top-level "version" and packages[""].version, if present)
 *   3. CHANGELOG.md (prepends a new dated release entry)
 *
 * The application footer and /api/health pick up the updated version automatically
 * on the next `npm run build` via next.config.ts.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkgPath = path.join(root, "package.json");
const lockPath = path.join(root, "package-lock.json");
const changelogPath = path.join(root, "CHANGELOG.md");

const args = process.argv.slice(2);
const target = args[0];
const noteIdx = args.indexOf("--note");
const note = noteIdx !== -1 && args[noteIdx + 1] ? args[noteIdx + 1].trim() : "";

if (!target) {
  console.error("Usage: node scripts/bump-version.mjs <patch|minor|major|x.y.z> [--note \"Summary\"]");
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const current = String(pkg.version || "1.0.0").trim();
const match = current.match(/^(\d+)\.(\d+)\.(\d+)$/);
if (!match) {
  console.error(`Current package.json version "${current}" is not valid SemVer (x.y.z).`);
  process.exit(1);
}

let [major, minor, patch] = match.slice(1).map(Number);
let next;

if (target === "major") {
  next = `${major + 1}.0.0`;
} else if (target === "minor") {
  next = `${major}.${minor + 1}.0`;
} else if (target === "patch") {
  next = `${major}.${minor}.${patch + 1}`;
} else if (/^\d+\.\d+\.\d+$/.test(target)) {
  next = target;
} else {
  console.error(`Invalid version argument "${target}". Use patch, minor, major, or x.y.z.`);
  process.exit(1);
}

if (next === current) {
  console.log(`Version is already ${current}.`);
  process.exit(0);
}

// 1. Update package.json
pkg.version = next;
fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, "utf8");

// 2. Sync package-lock.json if present
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  lock.version = next;
  if (lock.packages && lock.packages[""]) {
    lock.packages[""].version = next;
  }
  fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`, "utf8");
}

// 3. Prepend release section to CHANGELOG.md
const today = new Date().toISOString().slice(0, 10);
if (fs.existsSync(changelogPath)) {
  const raw = fs.readFileSync(changelogPath, "utf8");
  const entry = [
    `## [${next}] - ${today}`,
    "",
    "### Changed",
    `- ${note || "Maintenance update."}`,
    "",
    "---",
    "",
  ].join("\n");

  const marker = raw.indexOf("\n## [");
  const updated =
    marker !== -1
      ? `${raw.slice(0, marker + 1)}${entry}${raw.slice(marker + 1)}`
      : `${raw.trimEnd()}\n\n${entry}`;
  fs.writeFileSync(changelogPath, updated, "utf8");
}

console.log(`\n  Version bumped: v${current} -> v${next}`);
console.log("  Updated: package.json" + (fs.existsSync(lockPath) ? ", package-lock.json" : "") + (fs.existsSync(changelogPath) ? ", CHANGELOG.md" : ""));
console.log("\n  Next steps:");
console.log("    1. Add release highlights to CHANGELOG.md & src/lib/version.ts (RELEASE_HISTORY).");
console.log("    2. Run `npm run build` so the footer and /api/health bake the new version.\n");
