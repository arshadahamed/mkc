"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  MessageSquareText,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { SmsSettings } from "@/lib/store";
import type { PublicSmsConnectionInfo, SmsHistoryEntry, SmsHistoryStatus } from "@/lib/sms-service";
import {
  DEFAULT_SMS_TEMPLATES,
  SMS_EVENTS,
  SMS_EVENT_MAP,
  SMS_MAX_PER_DAY_DEFAULT,
  SMS_MAX_PER_DAY_MAX,
  SMS_MAX_PER_DAY_MIN,
  measureSms,
  previewSmsTemplate,
  validateSmsTemplate,
  type SmsEventKey,
} from "@/lib/sms-templates";
import { appTime } from "@/lib/format";
import { Empty, Panel, Tag } from "@/components/ui";

interface SmsCounts {
  total: number;
  sent: number;
  delivered: number;
  failed: number;
  skipped: number;
}

export function SmsSettingsPanel({
  initialConnection,
  initialSms,
  initialHistory,
  initialCounts,
  shopName,
  shopPhone,
}: {
  initialConnection: PublicSmsConnectionInfo;
  initialSms: SmsSettings;
  initialHistory: SmsHistoryEntry[];
  initialCounts: SmsCounts;
  shopName: string;
  shopPhone: string;
}) {
  const [connection] = useState<PublicSmsConnectionInfo>(initialConnection);
  const [savedSms, setSavedSms] = useState<SmsSettings>(initialSms);

  // Master & per-event switches draft state
  const [enabled, setEnabled] = useState<boolean>(initialSms.enabled);
  const [ownerPhone, setOwnerPhone] = useState<string>(initialSms.ownerPhone);
  const [maxPerDay, setMaxPerDay] = useState<string>(String(initialSms.maxPerDay ?? SMS_MAX_PER_DAY_DEFAULT));
  const [events, setEvents] = useState<Record<SmsEventKey, boolean>>(initialSms.events);
  const [savingSwitches, setSavingSwitches] = useState(false);
  const [switchesNotice, setSwitchesNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  // Connection Test SMS state
  const [testPhone, setTestPhone] = useState<string>(initialSms.ownerPhone || "");
  const [testing, setTesting] = useState(false);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [testNotice, setTestNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  // Editable Template Studio state
  const [selectedEvent, setSelectedEvent] = useState<SmsEventKey>("sale_completed");
  const [draftTemplates, setDraftTemplates] = useState<Record<SmsEventKey, string>>(initialSms.templates);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [resettingTemplate, setResettingTemplate] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // SMS History & Filter state
  const [history, setHistory] = useState<SmsHistoryEntry[]>(initialHistory);
  const [counts, setCounts] = useState<SmsCounts>(initialCounts);
  const [filterEvent, setFilterEvent] = useState<string>("all");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [historyNotice, setHistoryNotice] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = setTimeout(() => {
      setCooldownSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearTimeout(timer);
  }, [cooldownSec]);

  const activeDef = SMS_EVENT_MAP[selectedEvent];
  const currentDraft = draftTemplates[selectedEvent] ?? activeDef.defaultTemplate;
  const templateValidation = useMemo(
    () => validateSmsTemplate(selectedEvent, currentDraft),
    [selectedEvent, currentDraft],
  );
  const samplePreview = useMemo(
    () =>
      previewSmsTemplate(selectedEvent, currentDraft, {
        company_name: shopName || "M.K.C. Trade Center",
        shop_phone: shopPhone || "0372253344",
      }),
    [selectedEvent, currentDraft, shopName, shopPhone],
  );
  const previewMetrics = useMemo(() => measureSms(samplePreview), [samplePreview]);
  const isTemplateDirty = currentDraft.trim() !== (savedSms.templates[selectedEvent] ?? "").trim();
  const isTemplateDefault = currentDraft.trim() === DEFAULT_SMS_TEMPLATES[selectedEvent].trim();

  const visibleHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return history.filter((e) => {
      if (filterEvent !== "all" && e.event !== filterEvent) return false;
      if (filterStatus !== "all" && e.status !== filterStatus) return false;
      if (q) {
        const hay = `${e.recipient ?? ""} ${e.rawPhone ?? ""} ${e.partyName ?? ""} ${e.message} ${e.providerId ?? ""} ${e.error ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [history, filterEvent, filterStatus, searchQuery]);

  const enabledEventCount = useMemo(
    () => SMS_EVENTS.filter((e) => events[e.key]).length,
    [events],
  );

  async function handleSendTest() {
    if (!testPhone.trim() || testing || cooldownSec > 0) return;
    setTesting(true);
    setTestNotice(null);
    try {
      const res = await fetch("/api/admin/sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ kind: "test", phone: testPhone.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        cooldownSeconds?: number;
        entry?: SmsHistoryEntry;
        history?: SmsHistoryEntry[];
        counts?: SmsCounts;
      };
      if (Array.isArray(data.history)) setHistory(data.history);
      if (data.counts) setCounts(data.counts);
      if (typeof data.cooldownSeconds === "number" && data.cooldownSeconds > 0) {
        setCooldownSec(data.cooldownSeconds);
      } else if (res.status !== 400) {
        setCooldownSec(5);
      }

      if (!res.ok || !data.ok) {
        setTestNotice({
          tone: "err",
          text: data.error || "Text.lk test SMS failed.",
        });
        return;
      }
      setTestNotice({
        tone: "ok",
        text: `Test SMS accepted by Text.lk (Recipient ${data.entry?.recipient ?? testPhone.trim()} · ID ${data.entry?.providerId ?? "OK"}).`,
      });
    } catch {
      setTestNotice({ tone: "err", text: "Network error while contacting server." });
    } finally {
      setTesting(false);
    }
  }

  async function handleSaveSwitches() {
    setSavingSwitches(true);
    setSwitchesNotice(null);
    try {
      const res = await fetch("/api/admin/sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          kind: "save-settings",
          enabled,
          ownerPhone: ownerPhone.trim(),
          maxPerDay: Number(maxPerDay),
          events,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        sms?: SmsSettings;
      };
      if (!res.ok || !data.ok || !data.sms) {
        setSwitchesNotice({ tone: "err", text: data.error || "Could not save SMS switches." });
        return;
      }
      setSavedSms(data.sms);
      setEnabled(data.sms.enabled);
      setOwnerPhone(data.sms.ownerPhone);
      setMaxPerDay(String(data.sms.maxPerDay));
      setEvents(data.sms.events);
      setSwitchesNotice({
        tone: "ok",
        text: `Saved SMS switches (Master ${data.sms.enabled ? "ON" : "OFF"} · ${SMS_EVENTS.filter((e) => data.sms!.events[e.key]).length} event(s) active · at most ${data.sms.maxPerDay} per day).`,
      });
    } catch {
      setSwitchesNotice({ tone: "err", text: "Network error while saving SMS switches." });
    } finally {
      setSavingSwitches(false);
    }
  }

  function insertPlaceholder(tokenKey: string) {
    const token = `{${tokenKey}}`;
    const el = textareaRef.current;
    const existing = draftTemplates[selectedEvent] ?? "";
    if (!el) {
      setDraftTemplates((prev) => ({ ...prev, [selectedEvent]: `${existing}${token}` }));
      return;
    }
    const start = el.selectionStart ?? existing.length;
    const end = el.selectionEnd ?? existing.length;
    const next = `${existing.slice(0, start)}${token}${existing.slice(end)}`;
    setDraftTemplates((prev) => ({ ...prev, [selectedEvent]: next }));
    setTemplateNotice(null);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  }

  async function handleSaveTemplate() {
    if (!templateValidation.ok || savingTemplate) return;
    setSavingTemplate(true);
    setTemplateNotice(null);
    try {
      const res = await fetch("/api/admin/sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          kind: "save-template",
          event: selectedEvent,
          template: currentDraft,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        sms?: SmsSettings;
        template?: string;
      };
      if (!res.ok || !data.ok || !data.sms) {
        setTemplateNotice({ tone: "err", text: data.error || "Could not save SMS template." });
        return;
      }
      setSavedSms(data.sms);
      setDraftTemplates((prev) => ({
        ...prev,
        [selectedEvent]: data.template ?? data.sms!.templates[selectedEvent],
      }));
      setTemplateNotice({
        tone: "ok",
        text: `Saved template for "${activeDef.label}". Future SMS for this event will use the updated wording.`,
      });
    } catch {
      setTemplateNotice({ tone: "err", text: "Network error while saving template." });
    } finally {
      setSavingTemplate(false);
    }
  }

  async function handleResetTemplate() {
    if (resettingTemplate) return;
    setResettingTemplate(true);
    setTemplateNotice(null);
    try {
      const res = await fetch("/api/admin/sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          kind: "reset-template",
          event: selectedEvent,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        sms?: SmsSettings;
        template?: string;
      };
      if (!res.ok || !data.ok || !data.sms) {
        setTemplateNotice({ tone: "err", text: data.error || "Could not reset template." });
        return;
      }
      setSavedSms(data.sms);
      setDraftTemplates((prev) => ({
        ...prev,
        [selectedEvent]: data.template ?? DEFAULT_SMS_TEMPLATES[selectedEvent],
      }));
      setTemplateNotice({
        tone: "ok",
        text: `Reset "${activeDef.label}" template to default.`,
      });
    } catch {
      setTemplateNotice({ tone: "err", text: "Network error while resetting template." });
    } finally {
      setResettingTemplate(false);
    }
  }

  async function refreshHistory() {
    setLoadingHistory(true);
    setHistoryNotice(null);
    try {
      const res = await fetch("/api/admin/sms?limit=200", { credentials: "same-origin" });
      const data = (await res.json().catch(() => ({}))) as {
        history?: SmsHistoryEntry[];
        counts?: SmsCounts;
        error?: string;
      };
      if (!res.ok) {
        setHistoryNotice({ tone: "err", text: data.error || "Could not refresh SMS history." });
        return;
      }
      if (Array.isArray(data.history)) setHistory(data.history);
      if (data.counts) setCounts(data.counts);
    } catch {
      setHistoryNotice({ tone: "err", text: "Network error while refreshing history." });
    } finally {
      setLoadingHistory(false);
    }
  }

  async function handleRowAction(id: string, kind: "resend" | "check-status") {
    if (busyRowId) return;
    setBusyRowId(id);
    setHistoryNotice(null);
    try {
      const res = await fetch("/api/admin/sms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ kind, id }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        entry?: SmsHistoryEntry;
        history?: SmsHistoryEntry[];
        counts?: SmsCounts;
      };
      if (Array.isArray(data.history)) setHistory(data.history);
      if (data.counts) setCounts(data.counts);

      if (!res.ok || !data.ok) {
        setHistoryNotice({
          tone: "err",
          text: data.error || (kind === "resend" ? "Resend failed." : "Status check failed."),
        });
        return;
      }
      setHistoryNotice({
        tone: "ok",
        text:
          kind === "resend"
            ? `SMS resent via Text.lk (ID ${data.entry?.providerId ?? "OK"}).`
            : `Text.lk status checked: ${(data.entry?.status ?? "sent").toUpperCase()}${data.entry?.providerStatus ? ` (${data.entry.providerStatus})` : ""}.`,
      });
    } catch {
      setHistoryNotice({ tone: "err", text: "Network error while contacting server." });
    } finally {
      setBusyRowId(null);
    }
  }

  function renderStatusTag(status: SmsHistoryStatus) {
    if (status === "delivered") return <Tag tone="green">Delivered</Tag>;
    if (status === "sent") return <Tag tone="teal">Sent</Tag>;
    if (status === "failed") return <Tag tone="red">Failed</Tag>;
    return <Tag tone="grey">Skipped</Tag>;
  }

  return (
    <div className="flex flex-col gap-5">
      {/* 1. Connection & Test SMS */}
      <Panel
        title="Text.lk v3 Gateway Connection"
        aside={
          connection.configured ? (
            <Tag tone="green">Token set</Tag>
          ) : (
            <Tag tone="amber">Token not set</Tag>
          )
        }
      >
        <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <div className="space-y-3 rounded-xl border border-rule bg-canvas/45 p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink">
              <ShieldCheck size={15} className="text-brand" aria-hidden />
              Server-side API v3 credentials (.env.local)
            </div>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-xs">
              <dt className="text-ink-3">API Token</dt>
              <dd className="font-medium text-ink">
                {connection.configured ? (
                  <span className="inline-flex items-center gap-1.5 text-brand-strong">
                    <CheckCircle2 size={13} aria-hidden /> Configured on server (hidden)
                  </span>
                ) : (
                  <span className="text-coconut-ink">
                    Not set — add <code className="rounded bg-sunken px-1 py-0.5">TEXTLK_API_TOKEN</code> in{" "}
                    <code className="rounded bg-sunken px-1 py-0.5">.env.local</code>
                  </span>
                )}
              </dd>
              <dt className="text-ink-3">Sender ID</dt>
              <dd>
                <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-xs font-semibold text-ink">
                  {connection.senderId}
                </code>
              </dd>
              <dt className="text-ink-3">v3 Endpoint</dt>
              <dd className="truncate font-mono text-[0.72rem] text-ink-2" title={`${connection.baseUrl}/sms/send`}>
                POST {connection.baseUrl}/sms/send
              </dd>
            </dl>
            {connection.baseUrlError && (
              <div className="rounded-lg border border-danger/35 bg-danger-soft px-3 py-2 text-xs font-medium text-danger">
                {connection.baseUrlError}
              </div>
            )}
            <p className="text-[0.72rem] leading-relaxed text-ink-3">
              Bearer token stays strictly on the server and is never sent to browsers, logs, or Git. Supports English
              (GSM-7) as well as Sinhala and Tamil Unicode via <code className="rounded bg-sunken px-1">type: &quot;plain&quot;</code>.
            </p>
          </div>

          <div className="space-y-3 rounded-xl border border-rule bg-canvas/45 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink">Send connection test SMS</span>
              <span className="inline-flex items-center gap-1 rounded-md bg-coconut-soft px-2 py-0.5 text-[0.68rem] font-semibold text-coconut-ink">
                <AlertTriangle size={12} aria-hidden /> Uses real SMS credit
              </span>
            </div>
            <p className="text-xs text-ink-3">
              Enter a Sri Lankan mobile number (<code className="rounded bg-sunken px-1">0771234567</code> or{" "}
              <code className="rounded bg-sunken px-1">+94771234567</code>). Clicking send dispatches a live SMS through
              Text.lk and deducts 1 SMS credit from your Text.lk balance.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="tel"
                inputMode="tel"
                value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)}
                placeholder="077 123 4567 or +94 77 123 4567"
                aria-label="Test SMS mobile number"
                className="field-input h-9 flex-1 text-xs"
              />
              <button
                type="button"
                disabled={testing || cooldownSec > 0 || !testPhone.trim()}
                onClick={() => void handleSendTest()}
                className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-50"
              >
                {testing ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                {testing
                  ? "Sending…"
                  : cooldownSec > 0
                    ? `Wait ${cooldownSec}s`
                    : "Send test SMS"}
              </button>
            </div>
            {testNotice && (
              <div
                role="status"
                className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
                  testNotice.tone === "ok"
                    ? "border-brand/35 bg-brand-soft/65 text-brand-strong"
                    : "border-danger/35 bg-danger-soft text-danger"
                }`}
              >
                {testNotice.tone === "ok" ? (
                  <Check size={14} className="mt-0.5 shrink-0" />
                ) : (
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                )}
                <span className="break-words">{testNotice.text}</span>
              </div>
            )}
          </div>
        </div>
      </Panel>

      {/* 2. Master Switch & Per-Event Automatic SMS Switches */}
      <Panel
        title="Automatic SMS Triggers"
        aside={
          <span>
            Master <strong>{enabled ? "ON" : "OFF"}</strong> · {enabledEventCount}/{SMS_EVENTS.length} events enabled
          </span>
        }
      >
        <div className="space-y-4 p-4">
          <div className="grid gap-3 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-brand/30 bg-brand-soft/35 p-3.5">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="mt-0.5 size-4 accent-brand"
              />
              <span className="min-w-0 flex-1 text-xs">
                <strong className="block text-sm font-semibold text-ink">
                  Enable automatic Text.lk SMS notifications
                </strong>
                <span className="mt-0.5 block text-ink-2">
                  All automatic SMS start switched off. Even when turned on, only the checked events below will send,
                  after the record saves, at most once per record.
                </span>
              </span>
            </label>

            <div className="rounded-xl border border-rule bg-canvas/45 p-3.5 text-xs">
              <label className="block font-semibold text-ink" htmlFor="sms-owner-phone">
                Owner mobile number (for End-of-Day Z-Report SMS)
              </label>
              <input
                id="sms-owner-phone"
                type="tel"
                inputMode="tel"
                value={ownerPhone}
                onChange={(e) => setOwnerPhone(e.target.value)}
                placeholder={shopPhone || "077 123 4567"}
                className="field-input mt-1.5 h-9 w-full text-xs"
              />
              <span className="mt-1 block text-[0.7rem] text-ink-3">
                Used when &ldquo;End-of-Day Z-Report signed off&rdquo; is enabled. Falls back to Business Phone if blank.
              </span>

              <label className="mt-3 block font-semibold text-ink" htmlFor="sms-max-per-day">
                Daily limit for automatic SMS
              </label>
              <input
                id="sms-max-per-day"
                type="number"
                inputMode="numeric"
                min={SMS_MAX_PER_DAY_MIN}
                max={SMS_MAX_PER_DAY_MAX}
                step={1}
                value={maxPerDay}
                onChange={(e) => setMaxPerDay(e.target.value)}
                className="field-input mt-1.5 h-9 w-full text-xs"
              />
              <span className="mt-1 block text-[0.7rem] text-ink-3">
                Once this many automatic messages have gone out today, the rest wait in SMS history as failed (send them by hand
                with Resend). Test messages and resends don&rsquo;t count.
              </span>
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2">
            {SMS_EVENTS.map((ev) => {
              const checked = Boolean(events[ev.key]);
              return (
                <label
                  key={ev.key}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition-colors ${
                    checked
                      ? "border-brand/40 bg-brand-soft/30"
                      : "border-rule bg-canvas/35 hover:bg-canvas/70"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setEvents((prev) => ({
                        ...prev,
                        [ev.key]: e.target.checked,
                      }))
                    }
                    className="mt-0.5 size-4 accent-brand"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center justify-between gap-1.5">
                      <strong className="font-semibold text-ink">{ev.label}</strong>
                      <Tag tone={checked && enabled ? "green" : "grey"}>{ev.recipientLabel}</Tag>
                    </span>
                    <span className="mt-1 block text-[0.72rem] leading-snug text-ink-3">{ev.triggerNote}</span>
                  </span>
                </label>
              );
            })}
          </div>

          {switchesNotice && (
            <div
              role="status"
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                switchesNotice.tone === "ok"
                  ? "border-brand/35 bg-brand-soft/65 text-brand-strong"
                  : "border-danger/35 bg-danger-soft text-danger"
              }`}
            >
              {switchesNotice.tone === "ok" ? <Check size={14} /> : <AlertTriangle size={14} />}
              <span>{switchesNotice.text}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={savingSwitches}
              onClick={() => void handleSaveSwitches()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-50"
            >
              {savingSwitches ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              Save SMS switches
            </button>
          </div>
        </div>
      </Panel>

      {/* 3. Editable SMS Templates Studio */}
      <Panel
        title="Editable SMS Templates"
        aside="160 chars standard GSM-7 · 70 chars Sinhala / Tamil / Emoji"
      >
        <div className="grid gap-4 p-4 xl:grid-cols-[16rem_minmax(0,1fr)]">
          {/* Event selector rail */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 xl:flex-col xl:overflow-visible xl:pb-0">
            {SMS_EVENTS.map((ev) => {
              const active = ev.key === selectedEvent;
              const customized =
                (savedSms.templates[ev.key] ?? "").trim() !== DEFAULT_SMS_TEMPLATES[ev.key].trim();
              return (
                <button
                  key={ev.key}
                  type="button"
                  onClick={() => {
                    setSelectedEvent(ev.key);
                    setTemplateNotice(null);
                  }}
                  className={`flex shrink-0 items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                    active
                      ? "border-brand/40 bg-brand-soft/65 font-semibold text-brand-strong"
                      : "border-rule bg-canvas/40 text-ink-2 hover:bg-canvas hover:text-ink"
                  }`}
                >
                  <span className="truncate">{ev.label}</span>
                  {customized && (
                    <span className="shrink-0 rounded-full bg-coconut-soft px-1.5 py-0.5 text-[0.62rem] font-bold text-coconut-ink">
                      Edited
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Template editor + click-to-insert chips + live preview */}
          <div className="min-w-0 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-ink">{activeDef.label}</h3>
                <p className="text-xs text-ink-3">
                  Recipient: <strong className="text-ink-2">{activeDef.recipientLabel}</strong> · Click any placeholder
                  chip below to insert it at the cursor.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Tag tone={previewMetrics.encoding === "unicode" ? "amber" : "teal"}>
                  {previewMetrics.encoding === "unicode"
                    ? "Unicode (Sinhala/Tamil/Emoji · 70/part)"
                    : "Standard GSM-7 (160/part)"}
                </Tag>
                <Tag tone={previewMetrics.isMultiPart ? "amber" : "green"}>
                  {previewMetrics.length} chars · {previewMetrics.parts} SMS{" "}
                  {previewMetrics.parts === 1 ? "part" : "parts"}
                </Tag>
              </div>
            </div>

            {/* Click-to-insert placeholder chips */}
            <div className="flex flex-wrap items-center gap-1.5">
              {activeDef.placeholders.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => insertPlaceholder(p.key)}
                  title={`${p.label} — sample: ${p.sample}`}
                  className="inline-flex items-center gap-1 rounded-lg border border-rule bg-surface px-2 py-1 font-mono text-[0.72rem] font-medium text-ink-2 transition-colors hover:border-brand hover:bg-brand-soft/45 hover:text-brand-strong"
                >
                  <span>{`{${p.key}}`}</span>
                </button>
              ))}
            </div>

            <div>
              <label className="sr-only" htmlFor="sms-template-editor">
                SMS template for {activeDef.label}
              </label>
              <textarea
                id="sms-template-editor"
                ref={textareaRef}
                rows={4}
                value={currentDraft}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraftTemplates((prev) => ({ ...prev, [selectedEvent]: val }));
                  setTemplateNotice(null);
                }}
                placeholder="Write your SMS template using {placeholders} above…"
                className="field-input w-full resize-y py-2.5 font-mono text-xs leading-relaxed"
              />
            </div>

            {!templateValidation.ok && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
              >
                <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                <span>{templateValidation.error}</span>
              </div>
            )}

            {previewMetrics.isMultiPart && (
              <div className="flex items-start gap-2 rounded-xl border border-coconut/35 bg-coconut-soft/75 px-3.5 py-2.5 text-xs font-medium text-coconut-ink">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                <span>
                  Multi-part SMS warning: sample message uses <strong>{previewMetrics.length}</strong>{" "}
                  {previewMetrics.encoding === "unicode" ? "Unicode characters" : "GSM-7 septets"} (
                  <strong>{previewMetrics.parts} SMS parts</strong>; single limit is {previewMetrics.singleLimit},{" "}
                  concatenated parts hold {previewMetrics.multiLimit} each). Each part is charged by Text.lk.
                </span>
              </div>
            )}

            {/* Live sample preview card */}
            <div className="rounded-xl border border-dashed border-rule bg-canvas/60 p-3.5">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3">
                <span className="inline-flex items-center gap-1">
                  <Sparkles size={12} className="text-brand" aria-hidden /> Live preview with sample data
                </span>
                <span className="tnum">
                  {previewMetrics.remainingInPart} chars left in part #{Math.max(1, previewMetrics.parts)}
                </span>
              </div>
              <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-ink">
                {samplePreview || <span className="italic text-ink-3">Template is empty</span>}
              </p>
            </div>

            {templateNotice && (
              <div
                role="status"
                className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                  templateNotice.tone === "ok"
                    ? "border-brand/35 bg-brand-soft/65 text-brand-strong"
                    : "border-danger/35 bg-danger-soft text-danger"
                }`}
              >
                {templateNotice.tone === "ok" ? <Check size={14} /> : <AlertTriangle size={14} />}
                <span>{templateNotice.text}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!templateValidation.ok || savingTemplate}
                onClick={() => void handleSaveTemplate()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-50"
              >
                {savingTemplate ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                {isTemplateDirty ? "Save template" : "Save template"}
              </button>
              <button
                type="button"
                disabled={resettingTemplate || (isTemplateDefault && !isTemplateDirty)}
                onClick={() => void handleResetTemplate()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rule bg-surface px-3.5 text-xs font-semibold text-ink-2 hover:border-brand hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                {resettingTemplate ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
                Reset to default
              </button>
            </div>
          </div>
        </div>
      </Panel>

      {/* 4. SMS History & Manual Resend */}
      <Panel
        title="SMS Delivery History"
        aside={
          <span className="tnum">
            {counts.total} logged · {counts.sent} sent · {counts.delivered} delivered · {counts.failed} failed ·{" "}
            {counts.skipped} skipped
          </span>
        }
      >
        <div className="space-y-3 p-4">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: "all", label: `All (${counts.total})` },
                  { key: "sent", label: `Sent (${counts.sent})` },
                  { key: "delivered", label: `Delivered (${counts.delivered})` },
                  { key: "failed", label: `Failed (${counts.failed})` },
                  { key: "skipped", label: `Skipped (${counts.skipped})` },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => setFilterStatus(pill.key)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                    filterStatus === pill.key
                      ? "border-brand bg-brand text-white"
                      : "border-rule bg-canvas/45 text-ink-2 hover:bg-canvas hover:text-ink"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={filterEvent}
                onChange={(e) => setFilterEvent(e.target.value)}
                aria-label="Filter SMS history by event"
                className="field-input h-9 text-xs"
              >
                <option value="all">All events</option>
                <option value="test">Connection test</option>
                {SMS_EVENTS.map((ev) => (
                  <option key={ev.key} value={ev.key}>
                    {ev.label}
                  </option>
                ))}
              </select>

              <div className="relative min-w-[min(100%,13rem)] flex-1 sm:flex-initial">
                <Search
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3"
                  aria-hidden
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search phone, party, message, ID…"
                  aria-label="Search SMS history"
                  className="field-input h-9 w-full pl-8 text-xs"
                />
              </div>

              <button
                type="button"
                disabled={loadingHistory}
                onClick={() => void refreshHistory()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rule bg-surface px-3 text-xs font-semibold text-ink-2 hover:border-brand hover:text-ink disabled:opacity-50"
              >
                <RefreshCw size={13} className={loadingHistory ? "animate-spin" : ""} />
                Refresh
              </button>
            </div>
          </div>

          {historyNotice && (
            <div
              role="status"
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                historyNotice.tone === "ok"
                  ? "border-brand/35 bg-brand-soft/65 text-brand-strong"
                  : "border-danger/35 bg-danger-soft text-danger"
              }`}
            >
              {historyNotice.tone === "ok" ? <Check size={14} /> : <AlertTriangle size={14} />}
              <span>{historyNotice.text}</span>
            </div>
          )}

          {visibleHistory.length === 0 ? (
            <Empty>
              <div className="inline-flex flex-col items-center gap-1">
                <MessageSquareText size={20} className="text-ink-3/70" aria-hidden />
                <span>No SMS records match the selected filters.</span>
              </div>
            </Empty>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-rule">
              <table className="w-full min-w-[54rem] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-rule bg-canvas/60 text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3">
                    <th className="px-3 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Recipient</th>
                    <th className="px-3 py-2.5">Event</th>
                    <th className="px-3 py-2.5">Final message</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Text.lk ID</th>
                    <th className="px-3 py-2.5">Error / Note</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule">
                  {visibleHistory.map((row) => {
                    const rowBusy = busyRowId === row.id;
                    return (
                      <tr key={row.id} className="align-top hover:bg-canvas/35">
                        <td className="tnum whitespace-nowrap px-3 py-2.5 text-ink-2">
                          <div>{appTime(row.createdAt)}</div>
                          {row.resendCount > 0 && (
                            <div className="text-[0.68rem] text-ink-3">Resent ×{row.resendCount}</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-mono font-semibold text-ink">
                            {row.recipient ?? row.rawPhone ?? "—"}
                          </div>
                          {row.partyName && (
                            <div className="max-w-[11rem] truncate text-[0.7rem] text-ink-3" title={row.partyName}>
                              {row.partyName}
                            </div>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink-2">
                          {row.eventLabel}
                        </td>
                        <td className="max-w-[22rem] px-3 py-2.5">
                          <div className="whitespace-pre-wrap break-words text-ink">{row.message}</div>
                          <div className="mt-0.5 text-[0.68rem] text-ink-3">
                            {row.encoding === "unicode" ? "Unicode" : "GSM-7"} · {row.length} chars · {row.parts}{" "}
                            {row.parts === 1 ? "part" : "parts"}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">{renderStatusTag(row.status)}</td>
                        <td className="px-3 py-2.5 font-mono text-[0.72rem] text-ink-2">
                          {row.providerId ? (
                            <span className="break-all">{row.providerId}</span>
                          ) : (
                            <span className="text-ink-3">—</span>
                          )}
                        </td>
                        <td className="max-w-[14rem] px-3 py-2.5 text-[0.72rem]">
                          {row.error ? (
                            <span className={row.status === "skipped" ? "text-ink-3" : "text-danger"}>
                              {row.error}
                            </span>
                          ) : (
                            <span className="text-ink-3">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {row.status === "failed" && (
                              <button
                                type="button"
                                disabled={Boolean(busyRowId)}
                                onClick={() => void handleRowAction(row.id, "resend")}
                                className="inline-flex h-7 items-center gap-1 rounded-lg border border-brand/40 bg-brand-soft/60 px-2.5 text-[0.7rem] font-semibold text-brand-strong hover:bg-brand hover:text-white disabled:opacity-50"
                              >
                                {rowBusy ? <Loader2 size={11} className="animate-spin" /> : <Send size={11} />}
                                Resend
                              </button>
                            )}
                            {row.status === "sent" && row.providerId && (
                              <button
                                type="button"
                                disabled={Boolean(busyRowId)}
                                onClick={() => void handleRowAction(row.id, "check-status")}
                                className="inline-flex h-7 items-center gap-1 rounded-lg border border-rule bg-surface px-2.5 text-[0.7rem] font-semibold text-ink-2 hover:border-brand hover:text-ink disabled:opacity-50"
                              >
                                {rowBusy ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
                                Check status
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}
