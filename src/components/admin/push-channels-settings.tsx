"use client";

import { useState } from "react";
import { BellRing, Check, Loader2, Save, Send, ShieldCheck, Smartphone } from "lucide-react";
import type { OfflinePricePolicy } from "@/lib/store";
import type { PublicPushSettings, PushDeliveryRecord } from "@/lib/push-channels";
import { dateTime } from "@/lib/format";
import { Tag } from "@/components/ui";

export function PushChannelsSettingsCard({
  initialPush,
  initialOfflinePolicy,
  initialLog,
}: {
  initialPush: PublicPushSettings;
  initialOfflinePolicy: OfflinePricePolicy;
  initialLog: PushDeliveryRecord[];
}) {
  const [push, setPush] = useState<PublicPushSettings>(initialPush);
  const [offlinePolicy, setOfflinePolicy] = useState<OfflinePricePolicy>(initialOfflinePolicy);
  const [telegramToken, setTelegramToken] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [log, setLog] = useState<PushDeliveryRecord[]>(initialLog);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sendingDigest, setSendingDigest] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [digestPreview, setDigestPreview] = useState<string | null>(null);

  async function saveConfig(extra?: { clearTelegramToken?: boolean; clearWebhookUrl?: boolean }) {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/push-channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          kind: "save",
          enabled: push.enabled,
          telegramEnabled: push.telegramEnabled,
          telegramBotToken: telegramToken.trim() || undefined,
          telegramChatId: push.telegramChatId,
          webhookEnabled: push.webhookEnabled,
          webhookUrl: webhookUrl.trim() || undefined,
          dailyDigestEnabled: push.dailyDigestEnabled,
          dailyDigestHour: push.dailyDigestHour,
          alertNegativeStock: push.alertNegativeStock,
          alertDeletedVouchers: push.alertDeletedVouchers,
          alertChequeMaturity: push.alertChequeMaturity,
          offlinePriceList: offlinePolicy,
          ...extra,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ tone: "err", text: body.error || "Could not save push settings." });
        return;
      }
      if (body.pushChannels) setPush(body.pushChannels as PublicPushSettings);
      if (body.offlinePriceList) setOfflinePolicy(body.offlinePriceList as OfflinePricePolicy);
      setTelegramToken("");
      setWebhookUrl("");
      setFeedback({ tone: "ok", text: "Saved owner push channels & offline price list policy (tokens encrypted at rest)." });
    } catch {
      setFeedback({ tone: "err", text: "Network error while saving settings." });
    } finally {
      setSaving(false);
    }
  }

  async function runAction(kind: "test" | "digest") {
    if (kind === "test") setTesting(true);
    else setSendingDigest(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/push-channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ kind }),
      });
      const body = await res.json().catch(() => ({}));
      if (Array.isArray(body.log)) setLog(body.log as PushDeliveryRecord[]);
      if (typeof body.preview === "string") setDigestPreview(body.preview);
      if (!res.ok || !body.ok) {
        setFeedback({ tone: "err", text: body.error || "Push delivery failed." });
        return;
      }
      setFeedback({
        tone: "ok",
        text: `${kind === "test" ? "Test alert" : "Daily owner closing digest"} delivered via ${(body.channels as string[]).join(", ")}.`,
      });
    } catch {
      setFeedback({ tone: "err", text: "Network error while sending push notification." });
    } finally {
      setTesting(false);
      setSendingDigest(false);
    }
  }

  return (
    <div className="space-y-5 rounded-2xl border border-rule bg-surface p-5 shadow-2xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <BellRing size={17} className="text-brand" />
            <h3 className="font-display text-base font-bold text-ink">Proactive Owner Push Channels &amp; Offline Price List PWA</h3>
          </div>
          <p className="mt-1 text-xs text-ink-3">
            Send automated 8:00 PM owner closing digests, deleted-bill watchdog alerts, and cheque maturity reminders to Telegram or Slack/Discord webhooks, plus control offline PWA price caching.
          </p>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-rule bg-canvas px-3 py-1.5 text-xs font-semibold text-ink">
          <input
            type="checkbox"
            checked={push.enabled}
            onChange={(e) => setPush((p) => ({ ...p, enabled: e.target.checked }))}
            className="size-4 accent-brand"
          />
          Enable push scheduler
        </label>
      </div>

      {/* Telegram Bot Config */}
      <div className="grid grid-cols-1 gap-4 rounded-xl border border-rule bg-canvas/45 p-4 md:grid-cols-2">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 text-xs font-bold text-ink">
              <input
                type="checkbox"
                checked={push.telegramEnabled}
                onChange={(e) => setPush((p) => ({ ...p, telegramEnabled: e.target.checked }))}
                className="size-4 accent-brand"
              />
              Telegram Bot (Free Mobile Push)
            </label>
            {push.hasTelegramToken && <Tag tone="green">Token encrypted</Tag>}
          </div>
          <div>
            <label className="mb-1 block text-[0.7rem] text-ink-3">Bot Token (from @BotFather)</label>
            <input
              type="password"
              value={telegramToken}
              onChange={(e) => setTelegramToken(e.target.value)}
              placeholder={push.hasTelegramToken ? "•••••••• (leave blank to keep saved)" : "123456:ABC-DEF…"}
              className="field-input h-9 w-full text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-[0.7rem] text-ink-3">Owner Chat ID (numeric ID or channel @id)</label>
            <input
              type="text"
              value={push.telegramChatId}
              onChange={(e) => setPush((p) => ({ ...p, telegramChatId: e.target.value }))}
              placeholder="e.g. 5123456789"
              className="field-input h-9 w-full text-xs"
            />
          </div>
          {push.hasTelegramToken && (
            <button
              type="button"
              onClick={() => void saveConfig({ clearTelegramToken: true })}
              className="text-[0.7rem] font-semibold text-danger hover:underline"
            >
              Remove saved bot token
            </button>
          )}
        </div>

        {/* Generic Webhook Config */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="inline-flex items-center gap-2 text-xs font-bold text-ink">
              <input
                type="checkbox"
                checked={push.webhookEnabled}
                onChange={(e) => setPush((p) => ({ ...p, webhookEnabled: e.target.checked }))}
                className="size-4 accent-brand"
              />
              HTTPS Webhook (Slack / Discord / n8n)
            </label>
            {push.hasWebhookUrl && <Tag tone="green">URL encrypted</Tag>}
          </div>
          <div>
            <label className="mb-1 block text-[0.7rem] text-ink-3">Webhook HTTPS Endpoint</label>
            <input
              type="password"
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder={push.hasWebhookUrl ? "•••••••• (leave blank to keep saved)" : "https://hooks.slack.com/services/…"}
              className="field-input h-9 w-full text-xs"
            />
          </div>
          {push.hasWebhookUrl && (
            <button
              type="button"
              onClick={() => void saveConfig({ clearWebhookUrl: true })}
              className="text-[0.7rem] font-semibold text-danger hover:underline"
            >
              Remove saved webhook URL
            </button>
          )}

          {/* Offline Price List PWA Policy */}
          <div className="border-t border-rule pt-2.5">
            <label className="mb-1 flex items-center gap-1.5 text-xs font-bold text-ink">
              <Smartphone size={13} className="text-brand" />
              Offline Price List PWA Snapshot Policy
            </label>
            <select
              value={offlinePolicy}
              onChange={(e) => setOfflinePolicy(e.target.value as OfflinePricePolicy)}
              className="field-input h-9 w-full text-xs"
            >
              <option value="off">Off (require live connection always)</option>
              <option value="admins">Administrators only (cost-free snapshot)</option>
              <option value="everyone">All Price List users (cost-free snapshot)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Triggers & Schedule */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex items-start gap-2 rounded-xl border border-rule bg-canvas/35 p-3 text-xs">
          <input
            type="checkbox"
            checked={push.dailyDigestEnabled}
            onChange={(e) => setPush((p) => ({ ...p, dailyDigestEnabled: e.target.checked }))}
            className="mt-0.5 size-4 accent-brand"
          />
          <span>
            <strong className="block text-ink">Daily Owner Digest</strong>
            <span className="text-ink-3">Sales, cash, stock &amp; audit summary</span>
          </span>
        </label>

        <div className="rounded-xl border border-rule bg-canvas/35 p-3 text-xs">
          <label className="mb-1 block font-bold text-ink">Daily Digest Hour</label>
          <select
            value={push.dailyDigestHour}
            onChange={(e) => setPush((p) => ({ ...p, dailyDigestHour: Number(e.target.value) }))}
            className="field-input h-8 w-full text-xs"
          >
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {String(h).padStart(2, "0")}:00 local shop time
              </option>
            ))}
          </select>
        </div>

        <label className="flex items-start gap-2 rounded-xl border border-rule bg-canvas/35 p-3 text-xs">
          <input
            type="checkbox"
            checked={push.alertDeletedVouchers}
            onChange={(e) => setPush((p) => ({ ...p, alertDeletedVouchers: e.target.checked }))}
            className="mt-0.5 size-4 accent-brand"
          />
          <span>
            <strong className="block text-ink">Deleted BUSY Bills</strong>
            <span className="text-ink-3">Push immediately on DeletedInfo</span>
          </span>
        </label>

        <label className="flex items-start gap-2 rounded-xl border border-rule bg-canvas/35 p-3 text-xs">
          <input
            type="checkbox"
            checked={push.alertChequeMaturity}
            onChange={(e) => setPush((p) => ({ ...p, alertChequeMaturity: e.target.checked }))}
            className="mt-0.5 size-4 accent-brand"
          />
          <span>
            <strong className="block text-ink">Cheque Maturity (48h)</strong>
            <span className="text-ink-3">Morning alert for due PDCs</span>
          </span>
        </label>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
            feedback.tone === "ok"
              ? "border-brand/35 bg-brand-soft/60 text-brand-strong"
              : "border-danger/35 bg-danger-soft text-danger"
          }`}
        >
          {feedback.tone === "ok" ? <Check size={14} /> : <ShieldCheck size={14} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {digestPreview && (
        <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl border border-rule bg-canvas p-3 font-mono text-[0.72rem] text-ink-2">
          {digestPreview}
        </pre>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => void saveConfig()}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-50"
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          Save push &amp; offline settings
        </button>
        <button
          type="button"
          disabled={testing}
          onClick={() => void runAction("test")}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rule bg-surface px-3.5 text-xs font-semibold text-ink-2 hover:border-brand hover:text-ink disabled:opacity-50"
        >
          {testing ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          Send test push
        </button>
        <button
          type="button"
          disabled={sendingDigest}
          onClick={() => void runAction("digest")}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-brand/40 bg-brand-soft/65 px-3.5 text-xs font-semibold text-brand-strong hover:bg-brand hover:text-white disabled:opacity-50"
        >
          {sendingDigest ? <Loader2 size={14} className="animate-spin" /> : <BellRing size={14} />}
          Send owner digest now
        </button>
      </div>

      {log.length > 0 && (
        <div className="border-t border-rule pt-3">
          <div className="mb-1.5 text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3">Recent Push Deliveries</div>
          <ul className="space-y-1 text-xs">
            {log.slice(0, 6).map((item) => (
              <li key={`${item.key}-${item.sentAt}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rule/80 bg-canvas/40 px-3 py-1.5">
                <div className="flex items-center gap-2">
                  <Tag tone={item.ok ? "green" : "red"}>{item.ok ? item.channels.join("+") : "Failed"}</Tag>
                  <span className="font-medium text-ink">{item.summary}</span>
                  {item.error && <span className="text-danger">({item.error})</span>}
                </div>
                <span className="text-[0.68rem] text-ink-3">{dateTime(item.sentAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
