"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ChevronDown,
  CircleAlert,
  Eye,
  EyeOff,
  Lightbulb,
  ListChecks,
  Loader2,
  Package,
  Percent,
  RefreshCw,
  Settings2,
  Sparkles,
  Tags,
  TrendingUp,
  TriangleAlert,
  Users,
  Wallet,
} from "lucide-react";
import { FIGURES_HIDDEN, FIGURES_SHOWN } from "@/components/privacy";

type Area = "sales" | "margin" | "cash" | "stock" | "customers" | "pricing" | "operations";
interface Insight {
  title: string;
  area: Area;
  priority: "high" | "medium" | "low";
  finding: string;
  action: string;
  impact?: string;
}
interface Payload {
  headline: string;
  summary: string;
  health: { label: "Healthy" | "Watch" | "Act now"; reason: string };
  insights: Insight[];
  risks: string[];
  opportunities: string[];
  this_week: string[];
}
interface Entry {
  date: string;
  generatedAt: string;
  by: string;
  trigger: "auto" | "manual";
  model: string;
  period: { from: string; to: string };
  usage: { prompt: number; completion: number };
  insights: Payload;
}
interface View {
  entry: Entry | null;
  days: string[];
  manualLeft: number;
  maxPerDay: number;
  generating: boolean;
  enabled: boolean;
  configured: boolean;
  sharesNames: boolean;
}

const AREA: Record<Area, { label: string; Icon: typeof TrendingUp }> = {
  sales: { label: "Sales", Icon: TrendingUp },
  margin: { label: "Margin", Icon: Percent },
  cash: { label: "Cash", Icon: Wallet },
  stock: { label: "Stock", Icon: Package },
  customers: { label: "Customers", Icon: Users },
  pricing: { label: "Pricing", Icon: Tags },
  operations: { label: "Operations", Icon: Settings2 },
};
const PRIORITY = { high: "bg-danger-soft text-danger", medium: "bg-coconut-soft text-coconut-ink", low: "bg-sunken text-ink-2" } as const;
const HEALTH = { Healthy: "bg-brand-soft text-brand-strong", Watch: "bg-coconut-soft text-coconut-ink", "Act now": "bg-danger-soft text-danger" } as const;

async function fetchView(day: string): Promise<{ view?: View; error?: string }> {
  try {
    const res = await fetch(`/api/ai/insights${day ? `?day=${day}` : ""}`, { cache: "no-store" });
    const body = await res.json();
    return res.ok ? { view: body as View } : { error: body.error ?? "Couldn't load the insights." };
  } catch {
    return { error: "Couldn't reach the server. Check the connection and try again." };
  }
}

const dayName = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function Card({ i }: { i: Insight }) {
  const { label, Icon } = AREA[i.area] ?? AREA.operations;
  return (
    <article className="flex flex-col gap-2 rounded-lg border border-rule bg-surface p-3.5">
      <header className="flex items-start gap-2.5">
        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-sunken text-ink-2" title={label}>
          <Icon size={15} aria-hidden />
        </span>
        <h3 className="min-w-0 flex-1 text-[0.9rem] font-semibold leading-snug text-ink">{i.title}</h3>
        <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-xs font-semibold ${PRIORITY[i.priority]}`}>{i.priority}</span>
      </header>
      <p className="text-[0.8125rem] leading-relaxed text-ink-2">{i.finding}</p>
      <p className="flex items-start gap-1.5 text-[0.8125rem] font-medium leading-relaxed text-brand-strong">
        <ArrowRight size={14} className="mt-[3px] shrink-0" aria-hidden />
        <span>{i.action}</span>
      </p>
      {i.impact && <p className="text-xs text-ink-3">{i.impact}</p>}
    </article>
  );
}

function List({ title, Icon, items, ordered }: { title: string; Icon: typeof Lightbulb; items: string[]; ordered?: boolean }) {
  if (!items.length) return null;
  const Tag = ordered ? "ol" : "ul";
  return (
    <section>
      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-ink-2">
        <Icon size={14} aria-hidden /> {title}
      </h3>
      <Tag className={`flex flex-col gap-1.5 text-[0.8125rem] leading-snug text-ink-2 ${ordered ? "list-decimal pl-5" : ""}`}>
        {items.map((t, k) => (
          <li key={k} className={ordered ? "" : "border-l-2 border-rule pl-2.5"}>
            {t}
          </li>
        ))}
      </Tag>
    </section>
  );
}

/* Whether this browser has hidden the panel (remembered in localStorage, shared across tabs). */
const HIDE_KEY = "mkc_ai_hidden";
const hideListeners = new Set<() => void>();
function subscribeHidden(cb: () => void) {
  hideListeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    hideListeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}
const readHidden = () => window.localStorage.getItem(HIDE_KEY) === "1";
const noSubscribe = () => () => {};
function setHidden(hide: boolean) {
  if (hide) window.localStorage.setItem(HIDE_KEY, "1");
  else window.localStorage.removeItem(HIDE_KEY);
  hideListeners.forEach((l) => l());
}

/**
 * BusyPos AI briefing on the dashboard. Loads after the page (never slows it down); today's briefing is made once
 * and stored, and anyone with the dashboard can regenerate it within the daily limit. Each person can hide it; while
 * hidden it isn't loaded at all.
 */
export function AiInsights({ isAdmin }: { isAdmin: boolean }) {
  const hidden = useSyncExternalStore(subscribeHidden, readHidden, () => false);
  // False on the server and while the page hydrates (the hidden/shown choice is only known in the browser).
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [view, setView] = useState<View | null>(null);
  const [day, setDay] = useState<string>("");
  const [busy, setBusy] = useState<"load" | "regen" | null>("load");
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const apply = useCallback((r: { view?: View; error?: string }) => {
    // A request that started before figures were hidden must not put the briefing back on the page.
    if (r.view && document.documentElement.hasAttribute("data-private")) r = { error: "Figures are hidden on this device. Show them with your password to see the briefing." };
    if (r.view) setView(r.view);
    setError(r.error ?? null);
    setBusy(null);
  }, []);

  const load = useCallback(
    async (d: string) => {
      setBusy("load");
      setError(null);
      apply(await fetchView(d));
    },
    [apply],
  );

  // First load, only while the panel is shown; state only changes once the request has finished.
  // Reads the saved choice directly: during hydration `hidden` still holds the server's value (shown).
  useEffect(() => {
    if (readHidden() || view) return;
    let alive = true;
    void fetchView("").then((r) => alive && apply(r));
    return () => {
      alive = false;
    };
  }, [hidden, view, apply]);

  // Hidden figures (Ctrl+Shift+H): drop the briefing from the page (the server refuses to send it while hidden)
  // and fetch it again once the password has been entered.
  useEffect(() => {
    const onHidden = () => {
      setOpen(false);
      setView(null);
    };
    const onShown = () => {
      if (!readHidden()) void load(day);
    };
    window.addEventListener(FIGURES_HIDDEN, onHidden);
    window.addEventListener(FIGURES_SHOWN, onShown);
    return () => {
      window.removeEventListener(FIGURES_HIDDEN, onHidden);
      window.removeEventListener(FIGURES_SHOWN, onShown);
    };
  }, [load, day]);

  const regenerate = async () => {
    setBusy("regen");
    setError(null);
    try {
      const res = await fetch("/api/ai/insights", { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn't make new insights.");
      setView(body);
      setDay("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const e = view?.entry;
  const p = e?.insights;
  const shown = p ? (open ? p.insights : p.insights.slice(0, 2)) : [];
  const more = p ? p.insights.length - 2 + (p.risks.length || p.opportunities.length || p.this_week.length ? 1 : 0) : 0;
  const isToday = !day;

  // Until the browser takes over, a neutral header only: no flash of the full panel for people who hid it.
  if (!hydrated) {
    return (
      <section aria-busy="true" className="no-print -mx-4 mb-5 flex items-center gap-3 border-y border-rule bg-surface px-4 py-2.5 sm:mx-0 sm:rounded-xl sm:border">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-slate text-coconut">
          <Sparkles size={14} aria-hidden />
        </span>
        <span className="font-display text-base font-semibold text-ink">BusyPos insights</span>
      </section>
    );
  }

  if (hidden) {
    return (
      <section aria-label="BusyPos insights, hidden" className="no-print -mx-4 mb-5 flex items-center gap-3 border-y border-rule bg-surface px-4 py-2 sm:mx-0 sm:rounded-xl sm:border">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-slate text-coconut">
          <Sparkles size={14} aria-hidden />
        </span>
        <p className="min-w-0 flex-1 text-sm text-ink-3">BusyPos insights are hidden.</p>
        <button
          type="button"
          onClick={() => setHidden(false)}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-rule bg-surface px-3 text-xs font-semibold text-ink-2 hover:border-brand lg:h-8"
        >
          <Eye size={14} aria-hidden /> Show
        </button>
      </section>
    );
  }

  return (
    <section className="-mx-4 mb-5 border-y border-rule bg-surface sm:mx-0 sm:rounded-xl sm:border" aria-labelledby="ai-title">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2.5 border-b border-rule px-4 py-3">
        <div className="flex min-w-0 flex-1 basis-52 items-center gap-3">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-slate text-coconut">
            <Sparkles size={16} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="ai-title" className="font-display text-base font-semibold text-ink">
              BusyPos insights
            </h2>
            <p className="text-xs text-ink-3">{e ? `Last 30 days to ${dayName(e.period.to)}, made ${isToday ? "today" : dayName(e.date)} at ${timeOf(e.generatedAt)}` : "A daily strategic briefing from the last 30 days"}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {view && view.days.length > 1 && (
            <label className="flex items-center gap-1.5 text-xs text-ink-3">
              <span className="sr-only">Show the briefing for</span>
              <select
                value={day}
                onChange={(ev) => {
                  setDay(ev.target.value);
                  void load(ev.target.value);
                }}
                disabled={busy !== null}
                className="h-9 rounded-md border border-rule bg-surface px-2 text-xs text-ink-2 lg:h-8"
              >
                <option value="">Today</option>
                {view.days
                  .filter((d) => d !== new Date().toLocaleDateString("en-CA"))
                  .map((d) => (
                    <option key={d} value={d}>
                      {dayName(d)}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {view?.enabled && view.configured && (
            <button
              type="button"
              onClick={regenerate}
              disabled={busy !== null || view.manualLeft <= 0}
              title={view.manualLeft <= 0 ? "Today's regenerations are used up" : `${view.manualLeft} of ${view.maxPerDay} left today`}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-rule bg-surface px-3 text-xs font-semibold text-ink-2 hover:border-brand disabled:opacity-50 lg:h-8"
            >
              <RefreshCw size={14} className={busy === "regen" ? "animate-spin" : ""} aria-hidden />
              {busy === "regen" ? "Thinking…" : e ? "Regenerate" : "Make insights"}
              {view.manualLeft > 0 && <span className="font-normal text-ink-3">({view.manualLeft} left)</span>}
            </button>
          )}
          <button
            type="button"
            onClick={() => setHidden(true)}
            aria-label="Hide BusyPos insights"
            title="Hide BusyPos insights (you can show them again)"
            className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold text-ink-3 hover:bg-sunken hover:text-ink lg:h-8"
          >
            <EyeOff size={14} aria-hidden /> Hide
          </button>
        </div>
      </header>

      {error && (
        <div className="flex items-start gap-2 border-b border-rule bg-danger-soft/50 px-4 py-2.5 text-sm text-danger" role="alert">
          <CircleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => void load(day)} className="inline-flex min-h-9 shrink-0 items-center px-2 text-xs font-semibold underline lg:min-h-0">
            Try again
          </button>
        </div>
      )}

      {busy === "load" && !view ? (
        <div className="flex flex-col gap-2 px-4 py-5" aria-busy="true">
          <p className="flex items-center gap-2 text-sm text-ink-3">
            <Loader2 size={15} className="animate-spin" aria-hidden /> BusyPos is reading the last 30 days. The first briefing of the day can take up to a minute.
          </p>
          <div className="h-4 w-3/4 animate-pulse rounded bg-sunken" />
          <div className="h-4 w-1/2 animate-pulse rounded bg-sunken" />
        </div>
      ) : view && !view.enabled ? (
        <p className="px-4 py-5 text-sm text-ink-3">
          AI insights are turned off.{" "}
          {isAdmin && (
            <Link href="/admin/settings?tab=ai" className="font-medium text-brand-strong hover:underline">
              Turn them on in Settings
            </Link>
          )}
        </p>
      ) : view && !view.configured ? (
        <p className="px-4 py-5 text-sm text-ink-3">
          No DeepSeek API key is set.{" "}
          {isAdmin ? (
            <Link href="/admin/settings?tab=ai" className="font-medium text-brand-strong hover:underline">
              Add one in Settings
            </Link>
          ) : (
            "Ask an administrator to add one."
          )}
        </p>
      ) : p && e ? (
        <div data-sensitive className={`transition-opacity ${busy ? "opacity-50" : ""}`}>
          <div className="flex flex-col gap-2 px-4 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${HEALTH[p.health.label] ?? HEALTH.Watch}`}>{p.health.label}</span>
              {p.health.reason && <span className="text-xs text-ink-3">{p.health.reason}</span>}
            </div>
            <p className="font-display text-[1.05rem] font-semibold leading-snug text-ink md:text-lg">{p.headline}</p>
            <p className="max-w-[90ch] text-sm leading-relaxed text-ink-2">{p.summary}</p>
          </div>
          <div className="grid gap-3 px-4 pb-4 pt-3 md:grid-cols-2">
            {shown.map((i, k) => (
              <Card key={k} i={i} />
            ))}
          </div>
          {open && (
            <div className="grid gap-5 border-t border-rule px-4 py-4 md:grid-cols-3">
              <List title="Risks" Icon={TriangleAlert} items={p.risks} />
              <List title="Opportunities" Icon={Lightbulb} items={p.opportunities} />
              <List title="This week" Icon={ListChecks} items={p.this_week} ordered />
            </div>
          )}
          <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-rule px-4 py-2.5 text-xs text-ink-3">
            <span>
              Made by {e.by}
              {e.trigger === "auto" ? " (daily)" : ""} with {e.model}, {(e.usage.prompt + e.usage.completion).toLocaleString("en-LK")} tokens.{" "}
              {view?.sharesNames ? "Customer names were included." : "Customer names were not sent to the AI."} Check figures before acting.
            </span>
            {more > 0 && (
              <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="relative inline-flex items-center gap-1 font-semibold text-brand-strong after:absolute after:-inset-x-2 after:-inset-y-3 hover:underline">
                {open ? "Show less" : "Show the full briefing"}
                <ChevronDown size={14} className={open ? "rotate-180" : ""} aria-hidden />
              </button>
            )}
          </footer>
        </div>
      ) : view ? (
        <p className="px-4 py-5 text-sm text-ink-3">{isToday ? "No briefing yet today. Use Make insights to create one." : "No briefing was made that day."}</p>
      ) : null}
    </section>
  );
}
