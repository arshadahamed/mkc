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
 * A small signed "head" record (data/activity-head.json) remembers the newest entry and, after old activity is
 * deleted under Settings > Maintenance, where the log now starts. Cutting entries off either end therefore shows too.
 * If the head ever disagrees with the log when a new entry is written (the head was deleted, or the end of the log
 * was cut), the head keeps a permanent alarm, so writing new entries can't hide it.
 *
 * Lines written before this existed have no hash and count as "before checking began". Changing SESSION_SECRET
 * makes every existing check mark fail, the same way it signs everyone out.
 */

export interface ChainHead {
  s: number;
  h: string;
  at: string;
  /** Sequence number of the first entry still in the log after old activity was deleted. */
  from?: number;
  /** Set once, and kept, when the log and this record disagreed at write time. */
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
  problem?: { line: number; at?: string; reason: string };
}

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

export function lineHash(key: Buffer, prev: string, payload: string): string {
  return createHmac("sha256", key).update(prev).update("\n").update(payload).digest("base64url").slice(0, 32);
}

function headMac(key: Buffer, head: Omit<ChainHead, "mac">): string {
  const parts = ["mkc-activity-head", head.s, head.h, head.at, head.from ?? null, head.alarm?.at ?? null, head.alarm?.reason ?? null];
  return createHmac("sha256", key).update(JSON.stringify(parts)).digest("base64url").slice(0, 32);
}

export function signHead(key: Buffer, head: Omit<ChainHead, "mac">): ChainHead {
  const clean: Omit<ChainHead, "mac"> = { s: head.s, h: head.h, at: head.at };
  if (head.from !== undefined) clean.from = head.from;
  if (head.alarm) clean.alarm = { at: head.alarm.at, reason: head.alarm.reason };
  return { ...clean, mac: headMac(key, clean) };
}

/** True when `head` is a head record signed with this key. */
export function headValid(key: Buffer, head: unknown): head is ChainHead {
  if (!head || typeof head !== "object") return false;
  const h = head as ChainHead;
  if (!Number.isInteger(h.s) || typeof h.h !== "string" || typeof h.at !== "string" || typeof h.mac !== "string") return false;
  if (h.from !== undefined && !Number.isInteger(h.from)) return false;
  if (h.alarm !== undefined && (typeof h.alarm?.at !== "string" || typeof h.alarm?.reason !== "string")) return false;
  return headMac(key, h) === h.mac;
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

/** The hash and sequence number a line hands on to the next one ("" and 0 for old or unreadable lines). */
function linkOf(obj: Record<string, unknown> | null): { h: string; s: number } {
  const h = obj && typeof obj.h === "string" ? obj.h : "";
  const s = h && Number.isInteger(obj!.s) ? (obj!.s as number) : 0;
  return { h, s };
}

/** What a stored head says about the log's end, compared with the log's actual last line. */
function headProblem(key: Buffer, stored: unknown, prevLine: string | null): string | null {
  const prev = linkOf(parse(prevLine));
  if (stored === null || stored === undefined) return prev.h ? "The record of the newest entry was missing." : null;
  if (!headValid(key, stored)) return "The record of the newest entry was edited.";
  if (prevLine === null) return stored.from === stored.s + 1 ? null : "The activity log was emptied or deleted.";
  if (!prev.h) return null; // an older copy of the app wrote the last line; the check reports those lines itself
  if (stored.s > prev.s) return "Entries were removed from the end of the log.";
  if (stored.s === prev.s && stored.h !== prev.h) return "The newest entry was changed or replaced.";
  return null;
}

/**
 * Turns a new entry into a chained line, following the file's current last line, and the head to save after it.
 * `stored` is the head record as read from disk (anything, or null when there is none).
 */
export function chainEntry(
  entry: Record<string, unknown>,
  prevLine: string | null,
  key: Buffer | null,
  stored: unknown = null,
): { line: string; head: ChainHead | null } {
  if (!key) return { line: JSON.stringify(entry) + "\n", head: null };
  const at = String(entry.at ?? "");
  const old = headValid(key, stored) ? stored : null;
  const problem = old?.alarm ? null : headProblem(key, stored, prevLine);
  const alarm = old?.alarm ?? (problem ? { at, reason: problem } : undefined);
  const prev = linkOf(parse(prevLine));
  const body = { ...entry, s: prev.s + 1 };
  const h = lineHash(key, prev.h, JSON.stringify(body));
  return {
    line: JSON.stringify({ ...body, h }) + "\n",
    head: signHead(key, { s: body.s, h, at, from: prevLine === null ? undefined : old?.from, alarm }),
  };
}

/**
 * The head to save when old activity is deleted (`keptLines` is the end of `allLines`): the log now starts at the
 * first kept line. Saved before the log file is rewritten, so an interrupted deletion leaves the head ahead, which
 * the check allows.
 */
export function prunedHead(key: Buffer, allLines: string[], keptLines: string[], stored: unknown): ChainHead | null {
  const old = headValid(key, stored) ? stored : null;
  const lastKept = keptLines.length ? keptLines[keptLines.length - 1] : null;
  const problem = old?.alarm ? null : headProblem(key, stored, allLines.length ? allLines[allLines.length - 1] : null);
  const firstMarked = keptLines.map((l) => linkOf(parse(l))).find((l) => l.h);
  const last = linkOf(parse(lastKept));
  const base = last.h ? { s: last.s, h: last.h } : old ? { s: old.s, h: old.h } : null;
  if (!base) return null;
  const at = new Date().toISOString();
  return signHead(key, {
    ...base,
    at: old?.at ?? at,
    from: firstMarked ? firstMarked.s : base.s + 1,
    alarm: old?.alarm ?? (problem ? { at, reason: problem } : undefined),
  });
}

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

/** Checks the whole log against its chain and the head record. */
export function verifyChain(text: string, key: Buffer | null, stored: unknown): ChainReport {
  const lines = text.split("\n").filter((l) => l.trim());
  if (!key) return { state: lines.length ? "off" : "empty", checked: 0, before: lines.length };

  let checked = 0;
  let before = 0;
  let unmarked = 0;
  let firstUnmarked: { i: number; obj: Record<string, unknown> | null } | null = null;
  let prev = { h: "", s: 0 };
  let last = { h: "", s: 0 };
  let started = false;
  const when = (obj: Record<string, unknown> | null) => (typeof obj?.at === "string" ? obj.at : undefined);
  const broken = (i: number, obj: Record<string, unknown> | null, reason: string, at = when(obj)): ChainReport => ({
    state: "broken",
    checked,
    before,
    problem: { line: i + 1, at, reason },
  });

  const head = stored === null || stored === undefined ? null : headValid(key, stored) ? stored : "bad";
  if (head === "bad") return broken(lines.length, null, "The record of the newest entry was edited.");
  if (head?.alarm) return broken(lines.length, null, head.alarm.reason, head.alarm.at);
  if (!lines.length) {
    if (!head || head.from === head.s + 1) return { state: "empty", checked: 0, before: 0 };
    return broken(0, null, "The activity log was emptied or deleted.");
  }

  for (let i = 0; i < lines.length; i++) {
    const obj = parse(lines[i]);
    const link = linkOf(obj);
    if (!link.h) {
      // No check mark: an older copy of the app wrote it, or it was added by hand. The writer starts a new chain
      // after such a line, so the next marked line must start again at 1.
      if (started) {
        unmarked++;
        firstUnmarked ??= { i, obj };
      } else before++;
      prev = { h: "", s: 0 };
      continue;
    }
    const rest = { ...obj! };
    delete rest.h;
    const payload = JSON.stringify(rest);
    if (!started && link.s > 1 && prev.s === 0) {
      // The oldest remaining entry after old activity was deleted: its predecessor is gone, so it anchors the chain,
      // as long as the head says the log starts here (or earlier, if a deletion was interrupted).
      if (head && (head.from === undefined || link.s > head.from)) return broken(i, obj, "Older entries were removed from the start of the log.");
      started = true;
      prev = last = link;
      checked++;
      continue;
    }
    if (link.s !== prev.s + 1) return broken(i, obj, "Entries are missing or out of place just before this one.");
    if (lineHash(key, prev.h, payload) !== link.h) return broken(i, obj, "This entry was changed after it was written.");
    started = true;
    prev = last = link;
    checked++;
  }

  const end = lines.length - 1;
  if (head) {
    if (head.s > last.s) return broken(end, parse(lines[end]), "The newest entries were removed from the end of the log.");
    if (head.s === last.s && head.h !== last.h) return broken(end, parse(lines[end]), "The newest entry was changed or replaced.");
  } else if (checked) {
    return {
      state: "warning",
      checked,
      before,
      problem: { line: end + 1, reason: "The record of the newest entry is missing, so entries cut off the end can't be ruled out." },
    };
  }
  if (firstUnmarked) {
    const one = unmarked === 1;
    return {
      state: "warning",
      checked,
      before,
      problem: {
        line: firstUnmarked.i + 1,
        at: when(firstUnmarked.obj),
        reason: `${unmarked} later ${one ? "entry has" : "entries have"} no check mark, so ${one ? "it" : "they"} can't be verified. An older copy of the app may have written ${one ? "it" : "them"}, or ${one ? "it was" : "they were"} added by hand.`,
      },
    };
  }
  return { state: "intact", checked, before };
}
