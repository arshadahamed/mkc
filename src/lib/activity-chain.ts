import "server-only";
import { createHmac, scryptSync } from "node:crypto";
import { promises as fs } from "node:fs";

/**
 * Tamper evidence for the activity log (data/activity.jsonl).
 *
 * Every new line gets a sequence number `s` and a keyed hash `h` over the previous line's hash and this line. The key
 * comes from SESSION_SECRET, which is not in the data folder, so someone who can edit the file but doesn't have the
 * secret can't change, insert or remove an entry without the check failing from that point on.
 *
 * A small signed "head" record (data/activity-head.json) says how the log must begin and end:
 * - its end: the newest entry's number and hash, so entries cut off the end show.
 * - its start: how many lines without a check mark come first (written before checking began) and a keyed digest of
 *   them, then the number of the first marked entry and the hash of the entry before it. So the oldest entries can't
 *   be edited, and after old activity is deleted (Settings > Maintenance) the first entry left can still be checked.
 *
 * If the head disagrees with the log when a new entry is written (the head was deleted or edited, the end of the log
 * was cut, or a line without a check mark was added), the head keeps a permanent alarm, so writing new entries can't
 * hide it. Once checking has begun, every later line must carry a check mark.
 *
 * What this can't show: someone who deletes the head AND removes every check mark makes the log look like one from
 * before checking existed, and someone who puts back an older copy of both files makes it look like that earlier day.
 * The Activity screen therefore says when checking began, the server's own log (web/logs) notes each time it begins,
 * and the daily encrypted backups hold earlier copies to compare with. Changing SESSION_SECRET makes every existing
 * check mark fail, the same way it signs everyone out.
 */

/** How the log must begin. */
export interface ChainStart {
  /** Lines without a check mark before the first marked one, and a keyed digest of them ("" when there are none). */
  n: number;
  d: string;
  /** Sequence number of the first marked line, and the hash of the entry before it ("" when it is entry 1). */
  s: number;
  p: string;
}

export interface ChainHead {
  v: 2;
  /** The newest entry (0 and "" while no entry has been marked yet). */
  s: number;
  h: string;
  /** When checking began. */
  since: string;
  start: ChainStart;
  /** Set only while old activity is being deleted: how the log begins once that finishes. */
  next?: ChainStart;
  /** Set once, and kept, when the log and this record disagreed at write time. */
  alarm?: { at: string; reason: string };
  mac: string;
}

/** The first version of the head record (22 December 2026): it didn't describe the start of the log. */
interface OldHead {
  s: number;
  h: string;
  at: string;
  from?: number;
  alarm?: { at: string; reason: string };
  mac: string;
}

export interface ChainReport {
  /**
   * intact: every marked line matches. warning: something can't be verified (see problem).
   * broken: see problem. off: no SESSION_SECRET to check with. empty: no log yet.
   */
  state: "intact" | "warning" | "broken" | "off" | "empty";
  /** Lines carrying a check mark that were verified. */
  checked: number;
  /** Older lines written before checking began. */
  before: number;
  /** When checking began. */
  since?: string;
  problem?: { line: number; at?: string; reason: string };
}

const REASON = {
  headEdited: "The record of the newest entry was edited.",
  headMissing: "The record of the newest entry was missing.",
  emptied: "The activity log was emptied or deleted.",
  endCut: "The newest entries were removed from the end of the log.",
  endChanged: "The newest entry was changed or replaced.",
  startCut: "Older entries were removed from the start of the log.",
  oldest: "The oldest entries, from before checking began, were added to, changed or removed.",
  unmarked: "An entry without a check mark was added after checking began, by hand or by an older copy of the app.",
  gap: "Entries are missing or out of place just before this one.",
  changed: "This entry was changed after it was written.",
};

const keys = new Map<string, Buffer>();

/** The key for the chain, or null when SESSION_SECRET isn't set (then lines are written without a check mark). */
export function chainKey(secret = process.env.SESSION_SECRET || ""): Buffer | null {
  if (secret.length < 32) return null;
  let k = keys.get(secret);
  if (!k) {
    k = scryptSync(secret, "mkc-activity-chain", 32);
    keys.set(secret, k);
  }
  return k;
}

const keyed = (key: Buffer, text: string) => createHmac("sha256", key).update(text).digest("base64url").slice(0, 32);

export function lineHash(key: Buffer, prev: string, payload: string): string {
  return keyed(key, `${prev}\n${payload}`);
}

/** The log's lines, the same way for every function here. */
export function logLines(text: string): string[] {
  return text.split("\n").filter((l) => l.trim());
}

function parse(line: string | null): Record<string, unknown> | null {
  if (!line) return null;
  try {
    const v = JSON.parse(line);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

interface Link {
  h: string;
  s: number;
}

/** A line's own check mark, or 0 and "" when it has none (an old, unreadable or hand-written line). */
function linkOf(line: string | null): Link {
  const obj = parse(line);
  const { h, s } = obj ?? {};
  return typeof h === "string" && /^[\w-]{32}$/.test(h) && Number.isInteger(s) && (s as number) > 0 ? { h, s: s as number } : { h: "", s: 0 };
}

/** What a marked line's hash was made over. */
function payloadOf(line: string): string {
  const rest = { ...parse(line)! };
  delete rest.h;
  return JSON.stringify(rest);
}

/** Index of the first marked line, or lines.length when there is none. */
function firstMarked(lines: string[]): number {
  const i = lines.findIndex((l) => linkOf(l).s > 0);
  return i < 0 ? lines.length : i;
}

function lastMarked(lines: string[]): Link | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const link = linkOf(lines[i]);
    if (link.s) return link;
  }
  return null;
}

const olderDigest = (key: Buffer, lines: string[]) => (lines.length ? keyed(key, `mkc-activity-older\n${lines.join("\n")}`) : "");

/** Describes how `lines` begin. `prev` is the entry just before the first marked line (or before the next new entry). */
function describeStart(key: Buffer, lines: string[], prev: Link): ChainStart {
  const n = firstMarked(lines);
  return { n, d: olderDigest(key, lines.slice(0, n)), s: n < lines.length ? linkOf(lines[n]).s : prev.s + 1, p: prev.h };
}

/** True for the start of a log whose first marked entry is still to come. */
const nothingMarkedYet = (start: ChainStart, end: Link) => start.s === end.s + 1;

// ---------- the head record ----------

type HeadBody = Omit<ChainHead, "mac">;

function headMac(key: Buffer, h: HeadBody): string {
  const start = (x?: ChainStart) => (x ? [x.n, x.d, x.s, x.p] : null);
  return keyed(key, JSON.stringify(["mkc-activity-head-2", h.s, h.h, h.since, start(h.start), start(h.next), h.alarm ? [h.alarm.at, h.alarm.reason] : null]));
}

export function signHead(key: Buffer, head: HeadBody): ChainHead {
  const pick = (x: ChainStart): ChainStart => ({ n: x.n, d: x.d, s: x.s, p: x.p });
  const clean: HeadBody = { v: 2, s: head.s, h: head.h, since: head.since, start: pick(head.start) };
  if (head.next) clean.next = pick(head.next);
  if (head.alarm) clean.alarm = { at: head.alarm.at, reason: head.alarm.reason };
  return { ...clean, mac: headMac(key, clean) };
}

const isStart = (x: unknown): x is ChainStart => {
  const v = x as ChainStart | null;
  return !!v && typeof v === "object" && Number.isInteger(v.n) && typeof v.d === "string" && Number.isInteger(v.s) && typeof v.p === "string";
};

type StoredHead = { kind: "none" } | { kind: "bad" } | { kind: "old"; head: OldHead } | { kind: "ok"; head: ChainHead };

/** Reads a stored head record (anything found on disk, or null when there is none) and checks its signature. */
function readHead(key: Buffer, stored: unknown): StoredHead {
  if (stored === null || stored === undefined) return { kind: "none" };
  const bad = { kind: "bad" } as const;
  if (typeof stored !== "object") return bad;
  const h = stored as ChainHead & OldHead;
  if (!Number.isInteger(h.s) || typeof h.h !== "string" || typeof h.mac !== "string") return bad;
  if (h.alarm !== undefined && (typeof h.alarm?.at !== "string" || typeof h.alarm?.reason !== "string")) return bad;
  if (h.v === 2) {
    if (typeof h.since !== "string" || !isStart(h.start) || (h.next !== undefined && !isStart(h.next))) return bad;
    return headMac(key, h) === h.mac ? { kind: "ok", head: h } : bad;
  }
  const parts = ["mkc-activity-head", h.s, h.h, h.at, h.from ?? null, h.alarm?.at ?? null, h.alarm?.reason ?? null];
  return keyed(key, JSON.stringify(parts)) === h.mac ? { kind: "old", head: h } : bad;
}

/** The stored head when it can be used as it is, or null when settleHead has to look at the whole log first. */
export function readyHead(key: Buffer, stored: unknown): ChainHead | null {
  const r = readHead(key, stored);
  return r.kind === "ok" && !r.head.next ? r.head : null;
}

/**
 * The head to continue from when the stored one can't be used as it is: checking begins now, the record is from the
 * first version, deleting old activity was interrupted, or the record is missing or edited (which raises the alarm).
 */
export function settleHead(key: Buffer, stored: unknown, lines: string[], at: string): ChainHead {
  const r = readHead(key, stored);
  if (r.kind === "ok") {
    const { next, ...head } = r.head;
    return signHead(key, { ...head, start: next && !startProblem(key, lines, next, head) ? next : head.start });
  }
  const first = firstMarked(lines);
  const raise = (reason?: string) => (reason ? { at, reason } : undefined);
  if (r.kind === "old") {
    const { s, h, alarm } = r.head;
    const start = describeStart(key, lines, { s: 0, h: "" });
    const problem = first === lines.length ? REASON.emptied : start.s > 1 ? REASON.startCut : undefined;
    const since = parse(lines[first] ?? null)?.at;
    return signHead(key, { v: 2, s, h, since: typeof since === "string" ? since : at, start, alarm: alarm ?? raise(problem) });
  }
  const last = lastMarked(lines);
  const problem = r.kind === "bad" ? REASON.headEdited : last ? REASON.headMissing : undefined;
  return signHead(key, { v: 2, s: last?.s ?? 0, h: last?.h ?? "", since: at, start: describeStart(key, lines, { s: 0, h: "" }), alarm: raise(problem) });
}

// ---------- writing ----------

/** What the head says about the log's end, compared with the log's actual last line. */
function endProblem(head: ChainHead, prevLine: string | null): string | null {
  const prev = linkOf(prevLine);
  if (prevLine === null) return head.start.n === 0 && nothingMarkedYet(head.start, head) ? null : REASON.emptied;
  if (!prev.s) return head.start.n > 0 && nothingMarkedYet(head.start, head) ? null : REASON.unmarked;
  if (head.s > prev.s) return REASON.endCut;
  if (head.s === prev.s && head.h !== prev.h) return REASON.endChanged;
  return null; // the same entry, or the head is behind because the app stopped between the two writes
}

/**
 * Turns a new entry into a chained line, following the log's current last line, and the head to save after it. The
 * numbering always continues, never restarts, so anything removed leaves a gap.
 */
export function chainEntry(key: Buffer, head: ChainHead, entry: Record<string, unknown>, prevLine: string | null): { line: string; head: ChainHead } {
  const problem = head.alarm ? null : endProblem(head, prevLine);
  const prev = linkOf(prevLine);
  const from: Link = prev.s && prev.s >= head.s ? prev : head;
  const body = { ...entry, s: from.s + 1 };
  const h = lineHash(key, from.h, JSON.stringify(body));
  return {
    line: JSON.stringify({ ...body, h }) + "\n",
    head: signHead(key, { ...head, s: body.s, h, alarm: head.alarm ?? (problem ? { at: String(entry.at ?? ""), reason: problem } : undefined) }),
  };
}

/**
 * The two heads for deleting the first `drop` lines: save `during`, rewrite the log, then save `after`. If the app
 * stops in between, `during` accepts the log both with and without those lines, and nothing else. The whole log is
 * checked first, so deleting old activity can't also delete the signs of tampering.
 */
export function pruneHeads(key: Buffer, stored: unknown, lines: string[], drop: number, at: string): { during: ChainHead; after: ChainHead } {
  const report = verifyChain(lines.join("\n"), key, stored);
  const head = settleHead(key, stored, lines, at);
  const alarm = head.alarm ?? (report.state === "broken" ? { at, reason: report.problem?.reason ?? "" } : undefined);
  const last = lastMarked(lines);
  const end: Link = last && last.s >= head.s ? last : head;
  const kept = lines.slice(drop);
  const first = firstMarked(kept);
  const before = lastMarked(lines.slice(0, drop + first)) ?? { s: head.start.s - 1, h: head.start.p };
  const next = describeStart(key, kept, first < kept.length ? before : end);
  const body: HeadBody = { ...head, s: end.s, h: end.h, alarm };
  return { during: signHead(key, { ...body, next }), after: signHead(key, { ...body, start: next }) };
}

// ---------- files ----------

/**
 * Runs `fn` while holding a lock file, so two copies of the app on the same data folder (the server and a development
 * copy, say) can't both add entry N+1. A lock older than 10 seconds is taken as left over from a crash. After waiting
 * 3 seconds the entry is written anyway: losing an activity entry would be worse than a rare false alarm.
 */
export async function withFileLock<T>(lockFile: string, fn: () => Promise<T>): Promise<T> {
  const started = Date.now();
  let owned = false;
  while (!owned) {
    try {
      await (await fs.open(lockFile, "wx")).close();
      owned = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") break;
      const st = await fs.stat(lockFile).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 10_000) {
        await fs.rm(lockFile, { force: true }).catch(() => undefined);
        continue;
      }
      if (Date.now() - started > 3_000) break;
      await new Promise((r) => setTimeout(r, 15 + Math.random() * 25));
    }
  }
  try {
    return await fn();
  } finally {
    if (owned) await fs.rm(lockFile, { force: true }).catch(() => undefined);
  }
}

/** The last complete line of a file, read from the end so a long log isn't loaded on every new entry. */
export async function lastLine(file: string): Promise<string | null> {
  let fh: Awaited<ReturnType<typeof fs.open>>;
  try {
    fh = await fs.open(file, "r");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  try {
    const { size } = await fh.stat();
    if (!size) return null;
    let len = Math.min(size, 16_384);
    for (;;) {
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, size - len);
      const text = buf.toString("utf8").replace(/\n+$/, "");
      const i = text.lastIndexOf("\n");
      if (i >= 0 || len === size) return text.slice(i + 1) || null;
      len = Math.min(size, len * 4);
    }
  } finally {
    await fh.close();
  }
}

// ---------- checking ----------

/** Compares how the log begins with one signed description of it. */
function startProblem(key: Buffer, lines: string[], start: ChainStart, end: Link): { i: number; reason: string } | null {
  const n = firstMarked(lines);
  if (!lines.length) return start.n === 0 && nothingMarkedYet(start, end) ? null : { i: -1, reason: REASON.emptied };
  if (n !== start.n || olderDigest(key, lines.slice(0, n)) !== start.d) return { i: 0, reason: REASON.oldest };
  if (n === lines.length) return nothingMarkedYet(start, end) ? null : { i: n - 1, reason: REASON.endCut };
  const link = linkOf(lines[n]);
  if (link.s !== start.s) return { i: n, reason: link.s > start.s ? REASON.startCut : REASON.gap };
  return lineHash(key, start.p, payloadOf(lines[n])) === link.h ? null : { i: n, reason: REASON.changed };
}

/** Checks the whole log against its chain and the head record. */
export function verifyChain(text: string, key: Buffer | null, stored: unknown): ChainReport {
  const lines = logLines(text);
  if (!key) return { state: lines.length ? "off" : "empty", checked: 0, before: lines.length };

  const r = readHead(key, stored);
  const head = r.kind === "ok" ? r.head : r.kind === "old" ? settleHead(key, stored, lines, "") : null;
  const first = firstMarked(lines);
  let checked = 0;
  const report = (state: ChainReport["state"], i?: number, reason = "", at?: string): ChainReport => {
    const when = at ?? parse(lines[i ?? -1] ?? null)?.at;
    return {
      state,
      checked,
      before: first,
      since: head?.since,
      problem: i === undefined ? undefined : { line: i + 1, at: typeof when === "string" && when ? when : undefined, reason },
    };
  };
  const end = lines.length - 1;

  if (r.kind === "bad") return report("broken", end, REASON.headEdited, "");
  if (head?.alarm) return report("broken", end, head.alarm.reason, head.alarm.at);
  if (head) {
    const problem = startProblem(key, lines, head.start, head);
    if (problem && (!head.next || startProblem(key, lines, head.next, head))) return report("broken", problem.i, problem.reason);
  }
  if (!lines.length) return report("empty");

  let prev: Link | null = null;
  let unmarked = -1;
  for (let i = first; i < lines.length; i++) {
    const link = linkOf(lines[i]);
    if (!link.s) {
      if (unmarked < 0) unmarked = i;
      continue;
    }
    if (prev) {
      if (link.s !== prev.s + 1) return report("broken", i, REASON.gap);
      if (lineHash(key, prev.h, payloadOf(lines[i])) !== link.h) return report("broken", i, REASON.changed);
    } else if (link.s === 1 && lineHash(key, "", payloadOf(lines[i])) !== link.h) {
      return report("broken", i, REASON.changed); // with a head, startProblem has checked this line already
    }
    prev = link;
    checked++;
  }

  if (!head) {
    return prev
      ? report("warning", end, "The record of the newest entry is missing, so entries cut off the end can't be ruled out.")
      : report("warning", end, "No entry has a check mark, so none of them can be verified. Checking begins with the next new entry.");
  }
  if (prev && head.s > prev.s) return report("broken", end, REASON.endCut);
  if (prev && head.s === prev.s && head.h !== prev.h) return report("broken", end, REASON.endChanged);
  if (unmarked >= 0) return report("broken", unmarked, REASON.unmarked);
  return report("intact");
}
