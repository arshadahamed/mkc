import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { openSecret, sealSecret } from "@/lib/secrets";
import { getSettings, logActivity, type PushChannelSettings } from "@/lib/store";
import { localDay } from "@/lib/format";

/**
 * Proactive Owner Push Alerts & Daily Closing Digest Engine (Feature #10).
 * Supports Telegram Bot API (zero-cost mobile alerts) and generic HTTPS Webhooks (Slack / Discord / n8n).
 * Bot tokens and webhook URLs are encrypted at rest with AES-256-GCM via `src/lib/secrets.ts`.
 * Deduplication log is stored atomically at `data/push-sent.json`.
 */

const TELEGRAM_PURPOSE = "push-telegram-token";
const WEBHOOK_PURPOSE = "push-webhook-url";

export interface PublicPushSettings {
  enabled: boolean;
  telegramEnabled: boolean;
  hasTelegramToken: boolean;
  telegramChatId: string;
  webhookEnabled: boolean;
  hasWebhookUrl: boolean;
  dailyDigestEnabled: boolean;
  dailyDigestHour: number;
  alertNegativeStock: boolean;
  alertDeletedVouchers: boolean;
  alertChequeMaturity: boolean;
}

export interface PushDeliveryRecord {
  key: string;
  kind: "test" | "digest" | "deleted_voucher" | "negative_stock" | "cheque_maturity";
  channels: string[];
  ok: boolean;
  summary: string;
  error?: string;
  sentAt: string;
}

export function toPublicPushSettings(p: PushChannelSettings): PublicPushSettings {
  return {
    enabled: Boolean(p.enabled),
    telegramEnabled: Boolean(p.telegramEnabled),
    hasTelegramToken: Boolean(p.telegramBotTokenSealed),
    telegramChatId: p.telegramChatId || "",
    webhookEnabled: Boolean(p.webhookEnabled),
    hasWebhookUrl: Boolean(p.webhookUrlSealed),
    dailyDigestEnabled: Boolean(p.dailyDigestEnabled),
    dailyDigestHour: p.dailyDigestHour,
    alertNegativeStock: Boolean(p.alertNegativeStock),
    alertDeletedVouchers: Boolean(p.alertDeletedVouchers),
    alertChequeMaturity: Boolean(p.alertChequeMaturity),
  };
}

export function sealTelegramToken(raw: string): string {
  return sealSecret(raw.trim(), TELEGRAM_PURPOSE);
}

export function openTelegramToken(sealed?: string): string | null {
  return sealed ? openSecret(sealed, TELEGRAM_PURPOSE) : null;
}

export function sealWebhookUrl(raw: string): string {
  return sealSecret(raw.trim(), WEBHOOK_PURPOSE);
}

export function openWebhookUrl(sealed?: string): string | null {
  return sealed ? openSecret(sealed, WEBHOOK_PURPOSE) : null;
}

/** Checks whether a hostname resolves structurally to loopback, link-local, RFC1918 private LAN, or IPv6 private space. */
function isPrivateOrLoopbackHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "::1" ||
    host === "::" ||
    host === "0.0.0.0" ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd")
  ) {
    return true;
  }
  // IPv6-mapped IPv4 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (host.startsWith("::ffff:")) {
    const tail = host.slice(7);
    if (tail.includes(":")) return true;
    return isPrivateOrLoopbackHost(tail);
  }
  // Single integer / hex / octal IP representations (e.g. 2130706433, 0x7f000001)
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) return true;

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  }
  return false;
}

/** Rejects non-HTTPS, loopback, link-local, cloud metadata, and private LAN addresses to prevent SSRF. */
export function validateWebhookUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return "Enter a webhook URL.";
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return "Webhook URL is not valid.";
  }
  if (u.protocol !== "https:") {
    return "Webhook URL must start with https://.";
  }
  if (u.username || u.password) {
    return "Webhook URL cannot contain embedded credentials.";
  }
  if (isPrivateOrLoopbackHost(u.hostname)) {
    return "Webhook URL cannot target localhost, private LAN, or link-local metadata addresses.";
  }
  return null;
}

/* ---------- Atomic Push Deduplication Ledger (`data/push-sent.json`) ---------- */

function dataDir() {
  return process.env.APP_DATA_DIR || path.join(process.cwd(), "data");
}

function logFile() {
  return path.join(dataDir(), "push-sent.json");
}

let writeChain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => undefined);
  return next;
}

async function renameSafe(src: string, dest: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await fs.rename(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if ((code === "EPERM" || code === "EBUSY" || code === "EACCES") && attempt < 3) {
        await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
        continue;
      }
      await fs.rm(src, { force: true }).catch(() => undefined);
      throw err;
    }
  }
}

export async function readPushLog(): Promise<PushDeliveryRecord[]> {
  try {
    const raw = await fs.readFile(logFile(), "utf8");
    if (!raw.trim()) return [];
    const parsed = JSON.parse(raw) as { entries?: PushDeliveryRecord[] };
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

export async function recordPushEvent(entry: PushDeliveryRecord): Promise<void> {
  await serial(async () => {
    const existing = await readPushLog();
    const next = [entry, ...existing.filter((e) => e.key !== entry.key)].slice(0, 200);
    await fs.mkdir(dataDir(), { recursive: true });
    const tmp = `${logFile()}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ entries: next }, null, 2), "utf8");
    await renameSafe(tmp, logFile());
  });
}

export async function wasPushSent(key: string): Promise<boolean> {
  const list = await readPushLog();
  return list.some((e) => e.key === key && e.ok);
}

/* ---------- Transports ---------- */

function redactTelegramError(err: unknown, botToken: string): string {
  let msg = (err instanceof Error ? err.message : String(err || "Telegram connection failed")).slice(0, 300);
  msg = msg.replace(/bot[0-9]+:[A-Za-z0-9_-]+/gi, "bot[REDACTED]");
  if (botToken && botToken.length >= 4) {
    msg = msg.split(botToken).join("[REDACTED]");
    const enc = encodeURIComponent(botToken);
    if (enc !== botToken) msg = msg.split(enc).join("[REDACTED]");
  }
  return msg;
}

async function sendTelegram(botToken: string, chatId: string, text: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      body: JSON.stringify({
        chat_id: chatId.trim(),
        text,
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { description?: string };
      return { ok: false, error: redactTelegramError(body.description || `Telegram HTTP ${res.status}`, botToken) };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: redactTelegramError(err, botToken) };
  }
}

async function sendWebhook(url: string, title: string, text: string, kind: PushDeliveryRecord["kind"]): Promise<{ ok: boolean; error?: string }> {
  const errMsg = validateWebhookUrl(url);
  if (errMsg) return { ok: false, error: errMsg };
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // Block redirects so a public endpoint cannot 302-redirect into localhost/internal services.
      redirect: "error",
      // Compatible with Slack (`text`), Discord (`content`), and generic JSON webhooks
      body: JSON.stringify({
        title,
        kind,
        text,
        content: text.slice(0, 1950),
        sentAt: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return { ok: false, error: `Webhook HTTP ${res.status}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message || "Webhook request failed" };
  }
}

export async function dispatchPushMessage(opts: {
  key: string;
  kind: PushDeliveryRecord["kind"];
  title: string;
  text: string;
  force?: boolean;
}): Promise<{ ok: boolean; channels: string[]; error?: string }> {
  const settings = await getSettings();
  const cfg = settings.pushChannels;

  if (!opts.force && !cfg.enabled) {
    return { ok: false, channels: [], error: "Push channels are disabled in Settings." };
  }

  const channels: string[] = [];
  const errors: string[] = [];

  if (cfg.telegramEnabled) {
    const token = openTelegramToken(cfg.telegramBotTokenSealed);
    if (token && cfg.telegramChatId.trim()) {
      const r = await sendTelegram(token, cfg.telegramChatId, `${opts.title}\n\n${opts.text}`);
      if (r.ok) channels.push("Telegram");
      else errors.push(`Telegram: ${r.error}`);
    } else {
      errors.push("Telegram: missing bot token or chat ID");
    }
  }

  if (cfg.webhookEnabled) {
    const url = openWebhookUrl(cfg.webhookUrlSealed);
    if (url) {
      const r = await sendWebhook(url, opts.title, opts.text, opts.kind);
      if (r.ok) channels.push("Webhook");
      else errors.push(`Webhook: ${r.error}`);
    } else {
      errors.push("Webhook: missing URL");
    }
  }

  if (channels.length === 0 && errors.length === 0) {
    errors.push("Enable Telegram or Webhook and save credentials first.");
  }

  const ok = channels.length > 0;
  const error = errors.length > 0 ? errors.join(" | ") : undefined;
  await recordPushEvent({
    key: opts.key,
    kind: opts.kind,
    channels,
    ok,
    summary: opts.title.slice(0, 140),
    error,
    sentAt: new Date().toISOString(),
  });
  return { ok, channels, error };
}

/* ---------- Daily Owner Closing Digest Builder ---------- */

function fmtRs(n: number): string {
  return `Rs. ${Math.round(Math.abs(n)).toLocaleString("en-LK")}`;
}

export async function buildDailyOwnerDigest(): Promise<{ dayIso: string; title: string; text: string }> {
  const [settings, { getDataRange }, { getDayCloseReport }, { getBusyDataHealth }, { getBusyAuditReport }, { getCollectionsData }] = await Promise.all([
    getSettings(),
    import("@/lib/queries/common"),
    import("@/lib/queries/day-close"),
    import("@/lib/queries/data-health"),
    import("@/lib/queries/busy-audit"),
    import("@/lib/queries/collections"),
  ]);

  const range = await getDataRange().catch(() => null);
  const latestDay = range?.last ?? localDay();

  const [close, health, audit, col] = await Promise.all([
    getDayCloseReport(latestDay, latestDay).catch(() => null),
    getBusyDataHealth().catch(() => null),
    getBusyAuditReport().catch(() => null),
    getCollectionsData().catch(() => null),
  ]);

  const dayIso = close?.dayIso ?? localDay();
  const title = `${settings.companyName} — Daily Owner Closing Digest (${dayIso})`;
  const lines: string[] = [];

  if (close) {
    lines.push(
      `NET SALES: ${fmtRs(close.summary.netSales)} (${close.summary.billsCount} bills)`,
      `Tenders: Cash ${fmtRs(close.summary.cashAtTill)} | Card ${fmtRs(close.summary.cardTotal)} | Chq ${fmtRs(close.summary.chequeTotal)} | Credit ${fmtRs(close.summary.creditSales)}`,
      `Cashbook: Receipts +${fmtRs(close.summary.receiptsCash)} | Payouts -${fmtRs(close.summary.paymentsCash)} | Expected Drawer Net ${fmtRs(close.summary.expectedNetCashFlow)}`,
    );
    if (close.counters.length > 0) {
      lines.push(
        `Counters: ${close.counters.map((c) => `${c.seriesName} ${fmtRs(c.grossSales)} (${c.bills})`).join(" · ")}`,
      );
    }
  } else {
    lines.push("Sales data unavailable at digest time.");
  }

  if (health) {
    lines.push(
      ``,
      `INVENTORY & DATA HEALTH: Score ${health.score}/100 (Grade ${health.grade})`,
      `• Negative stock SKUs: ${health.summary.negativeStockCount} | Deactivated: ${health.summary.deactivatedCount} | Below cost: ${health.summary.belowCostCount}`,
    );
  }

  if (audit && (audit.summary.deletedVouchersCount > 0 || audit.summary.lateEditedCount > 0)) {
    lines.push(
      `POS INTEGRITY WATCHDOG: ${audit.summary.deletedVouchersCount} deleted vouchers · ${audit.summary.lateEditedCount} bills edited >24h late`,
    );
  }

  if (col) {
    lines.push(
      `RECEIVABLES & CHEQUES: Owed ${fmtRs(col.summary.totalReceivable)} (90+d: ${fmtRs(col.summary.band90Plus)}) | CHQ IN HAND: ${fmtRs(col.chequeAccountBalance)}`,
    );
  }

  return { dayIso, title, text: lines.join("\n") };
}

/* ---------- Background Scheduler (Called from instrumentation.ts) ---------- */

const schedHolder = globalThis as unknown as { __mkcPushTimer?: ReturnType<typeof setInterval>; __mkcPushBusy?: boolean };

export async function runScheduledPushTick(): Promise<void> {
  if (schedHolder.__mkcPushBusy) return;
  schedHolder.__mkcPushBusy = true;
  try {
    const settings = await getSettings();
    const cfg = settings.pushChannels;
    if (!cfg.enabled || (!cfg.telegramEnabled && !cfg.webhookEnabled)) return;

    const today = localDay();
    const nowHour = new Date().getHours();

    // 1. Scheduled Daily Owner Closing Digest (once per local day at/after dailyDigestHour)
    if (cfg.dailyDigestEnabled && nowHour >= cfg.dailyDigestHour) {
      const digestKey = `digest:${today}`;
      if (!(await wasPushSent(digestKey))) {
        const digest = await buildDailyOwnerDigest();
        const res = await dispatchPushMessage({
          key: digestKey,
          kind: "digest",
          title: digest.title,
          text: digest.text,
        });
        if (res.ok) {
          await logActivity({
            username: "system",
            action: "Sent scheduled daily owner digest",
            detail: `${digest.dayIso} via ${res.channels.join(", ")}`,
            path: "/admin/settings",
          });
        }
      }
    }

    // 2. Deleted BUSY Voucher Watchdog Alert (deduplicated per voucher identity)
    if (cfg.alertDeletedVouchers) {
      const { getBusyAuditReport } = await import("@/lib/queries/busy-audit");
      const audit = await getBusyAuditReport().catch(() => null);
      const recentCutoffMs = Date.now() - 24 * 3_600_000;
      const freshDeletes = (audit?.deletedVouchers ?? []).filter((d) => {
        if (!d.deletionTime) return false;
        const ms = d.deletionTime.getTime();
        return Number.isFinite(ms) && ms >= recentCutoffMs;
      });
      for (const d of freshDeletes.slice(0, 3)) {
        const delIso = d.deletionTime ? d.deletionTime.toISOString() : "unknown";
        const key = `del:${d.vchType}:${d.vchNo}:${delIso}`;
        if (!(await wasPushSent(key))) {
          await dispatchPushMessage({
            key,
            kind: "deleted_voucher",
            title: `[ALERT] BUSY Voucher Deleted — ${d.vchTypeName} ${d.vchNo}`,
            text: `Amount: ${fmtRs(d.originalAmount)}\nDeleted By: ${d.deletedBy || "unknown"} on PC ${d.computerName || "unknown"}\nTime: ${delIso}`,
          });
        }
      }
    }

    // 3. Morning Cheque Maturity Reminder (once per day after 8 AM)
    if (cfg.alertChequeMaturity && nowHour >= 8) {
      const chqKey = `cheques:${today}`;
      if (!(await wasPushSent(chqKey))) {
        const { getCollectionsData } = await import("@/lib/queries/collections");
        const col = await getCollectionsData().catch(() => null);
        const todayMs = Date.parse(`${today}T00:00:00Z`);
        const dueSoon = (col?.cheques ?? []).filter((c) => {
          if (c.direction !== "received" || !c.parsedMaturityDate) return false;
          const ms = Date.parse(`${c.parsedMaturityDate}T00:00:00Z`);
          const diffDays = Math.round((ms - todayMs) / 86_400_000);
          return diffDays >= 0 && diffDays <= 2;
        });
        if (dueSoon.length > 0) {
          const total = dueSoon.reduce((s, c) => s + c.amount, 0);
          const body = dueSoon
            .slice(0, 8)
            .map((c) => `• ${c.parsedMaturityDate} — ${c.partyName || "Party"} | ${c.parsedBank || "Bank"} #${c.parsedChequeNo || "?"} (${fmtRs(c.amount)})`)
            .join("\n");
          await dispatchPushMessage({
            key: chqKey,
            kind: "cheque_maturity",
            title: `Cheque Maturity Alert — ${dueSoon.length} PDCs (${fmtRs(total)}) due within 48h`,
            text: body,
          });
        }
      }
    }
  } catch {
    // Background scheduler must never crash the server process
  } finally {
    schedHolder.__mkcPushBusy = false;
  }
}

export function ensurePushSchedule(): void {
  if (schedHolder.__mkcPushTimer) return;
  schedHolder.__mkcPushTimer = setInterval(() => {
    void runScheduledPushTick();
  }, 15 * 60_000);
  if (typeof schedHolder.__mkcPushTimer.unref === "function") {
    schedHolder.__mkcPushTimer.unref();
  }
}
