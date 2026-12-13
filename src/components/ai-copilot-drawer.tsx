"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bot,
  Check,
  Copy,
  Loader2,
  Lock,
  MessageSquarePlus,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import type { CopilotLang, CopilotThread } from "@/lib/ai/chat";

const OPEN_EVENT = "mkc:open-ai-copilot";

export function openAiCopilot() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OPEN_EVENT));
}

export function AiCopilotTrigger({ variant = "header" }: { variant?: "header" | "mobile" }) {
  if (variant === "mobile") {
    return (
      <button
        type="button"
        onClick={openAiCopilot}
        aria-label="Ask BusyPos AI Copilot"
        title="Ask BusyPos AI (Admin)"
        className="grid h-10 w-10 place-items-center rounded-xl border border-white/12 bg-white/[0.08] text-[#fde68a] transition-all hover:bg-white/15 active:scale-95"
      >
        <Sparkles size={17} strokeWidth={2} aria-hidden />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={openAiCopilot}
      title="Ask BusyPos AI Copilot (Alt+A)"
      aria-label="Ask BusyPos AI Copilot"
      className="qlm-header-btn"
    >
      <Sparkles size={14} className="text-coconut" aria-hidden />
      <span className="hidden xl:inline">Ask AI</span>
      <kbd className="hidden rounded border border-rule bg-surface px-1.5 py-0.25 font-mono text-[0.65rem] font-semibold text-ink-3 2xl:inline-block">
        Alt+A
      </kbd>
    </button>
  );
}

const STARTERS: Array<{ label: string; prompt: string }> = [
  { label: "Overdue >90d customers", prompt: "Who are our top overdue customers over 90 days, and how much is in CHQ IN HAND?" },
  { label: "Urgent negative stock", prompt: "List the most urgent negative stock and stockout SKUs we need to reorder first." },
  { label: "POS audit & deletions", prompt: "Summarize any deleted BUSY vouchers or bills edited more than 24 hours after creation." },
  { label: "Latest day close", prompt: "Give me a quick breakdown of the latest business day's counter sales and expected cash drawer." },
  { label: "Supplier payables due", prompt: "Which suppliers have the largest overdue bills or bills due within 7 days?" },
  { label: "Sinhala reminder draft", prompt: "Draft a polite Sinhala WhatsApp payment reminder for our highest overdue customer." },
];

export function AiCopilotDrawer() {
  const [open, setOpen] = useState(false);
  const [loadingInit, setLoadingInit] = useState(false);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [lockedMsg, setLockedMsg] = useState<string | null>(null);
  const [includeCustomerNames, setIncludeCustomerNames] = useState(false);
  const [language, setLanguage] = useState<CopilotLang>("en");

  const [threads, setThreads] = useState<CopilotThread[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_EVENT, onOpen);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const raf = window.requestAnimationFrame(() => inputRef.current?.focus());
    fetch("/api/ai/chat", { cache: "no-store", credentials: "same-origin" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!active) return;
        if (res.status === 423 || body.locked) {
          setLockedMsg(body.error || "Figures are hidden on this device.");
          setLoadingInit(false);
          return;
        }
        if (!res.ok) {
          setError(body.error || "Could not load Ask BusyPos AI.");
          setLoadingInit(false);
          return;
        }
        setError(null);
        setLockedMsg(null);
        setConfigured(Boolean(body.configured));
        setIncludeCustomerNames(Boolean(body.includeCustomerNames));
        if (body.language === "en" || body.language === "si" || body.language === "ta") {
          setLanguage(body.language);
        }
        setThreads(Array.isArray(body.threads) ? (body.threads as CopilotThread[]) : []);
        setLoadingInit(false);
      })
      .catch(() => {
        if (!active) return;
        setError("Could not reach the server.");
        setLoadingInit(false);
      });
    return () => {
      active = false;
      window.cancelAnimationFrame(raf);
    };
  }, [open]);

  const activeThread = useMemo(
    () => (activeThreadId ? threads.find((t) => t.id === activeThreadId) ?? null : null),
    [threads, activeThreadId],
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [activeThread?.messages.length, sending]);

  async function sendQuestion(questionText?: string) {
    const q = (questionText ?? input).trim();
    if (!q || sending) return;
    setSending(true);
    setError(null);
    if (!questionText) setInput("");

    try {
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          threadId: activeThreadId,
          message: q,
          language,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 423 || body.locked) {
        setLockedMsg(body.error || "Figures are hidden on this device.");
        return;
      }
      if (!res.ok) {
        setError(body.error || "BusyPos AI could not answer.");
        if (!questionText) setInput(q);
        return;
      }
      const updated = body.thread as CopilotThread;
      setActiveThreadId(updated.id);
      setThreads((prev) => [updated, ...prev.filter((t) => t.id !== updated.id)]);
    } catch {
      setError("Network error while contacting BusyPos AI.");
      if (!questionText) setInput(q);
    } finally {
      setSending(false);
    }
  }

  async function removeThread(threadId: string) {
    const res = await fetch(`/api/ai/chat?threadId=${encodeURIComponent(threadId)}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    if (res.ok) {
      setThreads((prev) => prev.filter((t) => t.id !== threadId));
      if (activeThreadId === threadId) setActiveThreadId(null);
    }
  }

  async function copyReply(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1600);
    } catch {
      // ignore clipboard errors
    }
  }

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ask BusyPos AI Copilot"
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-rule bg-surface shadow-2xl">
        {/* Header */}
        <header className="qlm-header relative shrink-0 px-4 py-3.5 sm:px-5">
          <div className="qlm-rim-beam" aria-hidden />
          <div className="relative z-10 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#fde68a]/35 bg-[#7a4b0b]/40 px-2.5 py-0.5 text-[0.66rem] font-bold uppercase tracking-wider text-[#fde68a]">
                  <Sparkles size={11} />
                  Ask BusyPos AI
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.07] px-2 py-0.5 text-[0.66rem] text-[#d7ebe0]">
                  <ShieldCheck size={11} className="text-[#7fe0a5]" />
                  {includeCustomerNames ? "Read-only tools" : "Customer names anonymized"}
                </span>
              </div>
              <h2 className="mt-1 font-display text-lg font-bold text-white">Executive Business Copilot</h2>
            </div>

            <div className="flex items-center gap-1.5">
              <select
                aria-label="Copilot reply language"
                value={language}
                onChange={(e) => setLanguage(e.target.value as CopilotLang)}
                className="h-8 rounded-lg border border-white/20 bg-white/10 px-2 text-xs font-semibold text-white focus:outline-none"
              >
                <option value="en" className="text-ink">English</option>
                <option value="si" className="text-ink">සිංහල</option>
                <option value="ta" className="text-ink">தமிழ்</option>
              </select>
              <button
                type="button"
                onClick={() => setActiveThreadId(null)}
                title="New conversation"
                className="grid size-8 place-items-center rounded-lg border border-white/15 bg-white/[0.08] text-white/85 hover:bg-white/[0.16]"
              >
                <MessageSquarePlus size={15} />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Ask BusyPos AI"
                className="grid size-8 place-items-center rounded-lg border border-white/15 bg-white/[0.08] text-white/85 hover:bg-white/[0.16]"
              >
                <X size={16} />
              </button>
            </div>
          </div>
        </header>

        {/* Thread Switcher Bar */}
        {threads.length > 0 && !lockedMsg && (
          <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-rule bg-canvas/60 px-4 py-2 [scrollbar-width:none]">
            <button
              type="button"
              onClick={() => setActiveThreadId(null)}
              className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[0.7rem] font-semibold ${
                activeThreadId === null ? "border-brand bg-brand text-white" : "border-rule bg-surface text-ink-2 hover:text-ink"
              }`}
            >
              + New chat
            </button>
            {threads.slice(0, 8).map((t) => (
              <div key={t.id} className="inline-flex shrink-0 items-center">
                <button
                  type="button"
                  onClick={() => setActiveThreadId(t.id)}
                  className={`max-w-44 truncate rounded-l-full border py-0.5 pl-2.5 pr-1.5 text-[0.7rem] font-medium ${
                    activeThreadId === t.id ? "border-brand bg-brand-soft font-semibold text-brand-strong" : "border-rule bg-surface text-ink-2 hover:text-ink"
                  }`}
                >
                  {t.title}
                </button>
                <button
                  type="button"
                  onClick={() => void removeThread(t.id)}
                  aria-label={`Delete thread ${t.title}`}
                  className="rounded-r-full border border-l-0 border-rule bg-surface px-1.5 py-0.5 text-ink-3 hover:bg-danger-soft hover:text-danger"
                >
                  <Trash2 size={10} />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Body */}
        {lockedMsg ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-coconut-soft text-coconut-ink">
              <Lock size={22} />
            </span>
            <p className="font-display text-base font-bold text-ink">Figures are hidden on this device</p>
            <p className="mt-1 max-w-sm text-sm text-ink-3">{lockedMsg}</p>
          </div>
        ) : configured === false ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-brand-soft text-brand-strong">
              <Bot size={24} />
            </span>
            <p className="font-display text-base font-bold text-ink">Connect DeepSeek API Key to Enable Copilot</p>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-ink-3">
              Ask BusyPos AI uses read-only allowlisted BUSY business tools (sales, overdue collections, negative stock, supplier payables, and POS audit) to answer owner questions in English, Sinhala, or Tamil with zero raw SQL access.
            </p>
            <Link
              href="/admin/settings?tab=ai"
              onClick={() => setOpen(false)}
              className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong"
            >
              <Settings size={14} />
              Open Settings → AI Insights
            </Link>
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-canvas/45 p-4">
              {loadingInit && !activeThread && (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-ink-3">
                  <Loader2 size={15} className="animate-spin text-brand" />
                  Loading copilot…
                </div>
              )}

              {!activeThread && !loadingInit && (
                <div className="space-y-4 py-4">
                  <div className="rounded-2xl border border-rule bg-surface p-4">
                    <div className="flex items-center gap-2 text-sm font-bold text-ink">
                      <Bot size={17} className="text-brand" />
                      Ask anything about M.K.C. Trade Center
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-ink-3">
                      Every answer pulls live read-only figures from your verified BUSY tools (Sales, Collections, Stock/Reorder, Supplier Payables, Daily Close, Data Health, and POS Audit).
                    </p>
                  </div>

                  <div>
                    <div className="mb-2 text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3">Quick Starter Questions</div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {STARTERS.map((s) => (
                        <button
                          key={s.label}
                          type="button"
                          disabled={sending}
                          onClick={() => void sendQuestion(s.prompt)}
                          className="rounded-xl border border-rule bg-surface p-3 text-left transition-colors hover:border-brand hover:bg-brand-soft/30 disabled:opacity-50"
                        >
                          <div className="text-xs font-semibold text-ink">{s.label}</div>
                          <div className="mt-0.5 line-clamp-2 text-[0.7rem] text-ink-3">{s.prompt}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {activeThread?.messages.map((m) => (
                <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[90%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      m.role === "user"
                        ? "bg-brand text-white"
                        : "border border-rule bg-surface text-ink shadow-2xs"
                    }`}
                  >
                    {m.role === "assistant" && m.toolsUsed && m.toolsUsed.length > 0 && (
                      <div className="mb-2 flex flex-wrap items-center gap-1 border-b border-rule/70 pb-1.5">
                        <Wrench size={11} className="text-brand" />
                        {m.toolsUsed.map((tool) => (
                          <span
                            key={tool}
                            className="rounded-full bg-brand-soft/75 px-2 py-0.25 text-[0.65rem] font-semibold text-brand-strong"
                          >
                            {tool}
                          </span>
                        ))}
                      </div>
                    )}
                    <div data-sensitive={m.role === "assistant" ? true : undefined} className="whitespace-pre-wrap break-words text-[0.84rem]">
                      {m.content}
                    </div>
                    {m.role === "assistant" && (
                      <div className="mt-2 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => void copyReply(m.id, m.content)}
                          className="inline-flex items-center gap-1 text-[0.68rem] font-medium text-ink-3 hover:text-brand-strong"
                        >
                          {copiedId === m.id ? <Check size={11} /> : <Copy size={11} />}
                          {copiedId === m.id ? "Copied" : "Copy"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {sending && (
                <div className="flex items-center gap-2 rounded-2xl border border-rule bg-surface px-4 py-3 text-xs text-ink-2">
                  <Loader2 size={14} className="animate-spin text-brand" />
                  Querying read-only BUSY tools &amp; drafting answer…
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger">
                  {error}
                </div>
              )}
              <div ref={endRef} />
            </div>

            {/* Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendQuestion();
              }}
              className="shrink-0 border-t border-rule bg-surface p-3"
            >
              <div className="flex items-end gap-2">
                <textarea
                  ref={inputRef}
                  rows={2}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void sendQuestion();
                    }
                  }}
                  placeholder="Ask in English, සිංහල, or தமிழ்… (Enter to send)"
                  className="field-input max-h-28 min-h-10 flex-1 resize-none py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-45"
                >
                  {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                  Ask
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
