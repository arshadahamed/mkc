"use client";

import { useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CalendarRange, Check, Loader2, RefreshCw, Trash2, Undo2 } from "lucide-react";
import { linkYearAction, recheckYearAction, switchYearAction, unlinkYearAction } from "@/lib/year-actions";

/*
 * Choosing which financial year the screens show. Bills (and other vouchers) belong to the year they were made
 * in, so a bill page sends you to the bills list of the other year; customers, items and accounts keep their codes
 * from year to year in BUSY, so those pages stay where they are. Any dates in the address are dropped, so each
 * screen opens on the new year's own dates.
 */

function landing(pathname: string): string {
  if (/^\/(sales|vouchers)\/.+/.test(pathname)) return `/${pathname.split("/")[1]}`;
  return pathname;
}

function useSwitch() {
  const router = useRouter();
  const pathname = usePathname();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const go = (database: string) =>
    start(async () => {
      setError(null);
      const r = await switchYearAction(database);
      if ("error" in r) {
        setError(r.error);
        return;
      }
      router.replace(landing(pathname));
      router.refresh();
    });
  return { go, busy, error };
}

/** Header control: the year on screen; pick another to view it. */
export function YearSwitcher({ years, currentLabel, selected }: { years: { database: string; label: string }[]; currentLabel: string; selected: string | null }) {
  const { go, busy, error } = useSwitch();
  const history = Boolean(selected);
  return (
    <label
      title={error ?? (history ? "Viewing a previous financial year" : "Financial year on screen")}
      className={`relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border pl-2.5 pr-1 text-xs font-medium ${
        history ? "border-coconut bg-coconut-soft text-coconut-ink" : "border-rule bg-surface text-ink-2"
      }`}
    >
      {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <CalendarRange size={13} aria-hidden />}
      <span className="sr-only">Financial year</span>
      <select
        value={selected ?? ""}
        disabled={busy}
        onChange={(e) => go(e.target.value)}
        className="h-7 cursor-pointer appearance-none bg-transparent pr-5 font-semibold focus:outline-none"
        style={{ backgroundImage: "linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%)", backgroundPosition: "right 6px center, right 2px center", backgroundSize: "4px 4px", backgroundRepeat: "no-repeat" }}
      >
        <option value="">FY {currentLabel} (current)</option>
        {years.map((y) => (
          <option key={y.database} value={y.database}>
            FY {y.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** "Back to the current year" on the history banner. */
export function BackToCurrentYear({ label }: { label: string }) {
  const { go, busy } = useSwitch();
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => go("")}
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-coconut-ink px-3 text-xs font-semibold text-white hover:bg-coconut-ink/90 disabled:opacity-60 dark:bg-[#b85e06] dark:hover:bg-[#cf6b09]"
    >
      {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Undo2 size={14} aria-hidden />} Back to {label}
    </button>
  );
}

/** "View this year" on the Financial years page. */
export function ViewYearButton({ database, label, viewing }: { database: string; label: string; viewing: boolean }) {
  const { go, busy, error } = useSwitch();
  if (viewing)
    return (
      <span className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-brand-soft px-3 text-sm font-semibold text-brand-strong md:h-9">
        <Check size={15} aria-hidden /> On screen now
      </span>
    );
  return (
    <span className="flex flex-col gap-1">
      <button
        type="button"
        disabled={busy}
        onClick={() => go(database)}
        className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong disabled:opacity-60 md:h-9"
      >
        {busy && <Loader2 size={15} className="animate-spin" aria-hidden />} View {label}
      </button>
      {error && <span className="text-xs text-danger">{error}</span>}
    </span>
  );
}

/** Administrator buttons: add a database found on the server, check a listed year again, or take it off the list. */
export function YearAdminButton({ kind, database, label }: { kind: "link" | "recheck" | "unlink"; database: string; label: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const run = () =>
    start(async () => {
      if (kind === "unlink" && !window.confirm(`Take ${label} off the list? Nobody will be able to pick it until it is added again. The database on the SQL Server is not changed.`)) return;
      const action = kind === "link" ? linkYearAction : kind === "recheck" ? recheckYearAction : unlinkYearAction;
      const r = await action(database);
      setMsg("error" in r ? { error: r.error } : { ok: r.ok });
      if (!("error" in r)) router.refresh();
    });
  const look =
    kind === "link"
      ? "bg-brand px-3 font-semibold text-white hover:bg-brand-strong"
      : kind === "unlink"
        ? "px-2 text-ink-3 hover:bg-danger/10 hover:text-danger"
        : "border border-rule bg-surface px-2.5 text-ink-2 hover:border-brand";
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" disabled={busy} onClick={run} className={`inline-flex h-9 items-center gap-1.5 rounded-lg text-xs disabled:opacity-60 ${look}`}>
        {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : kind === "unlink" ? <Trash2 size={13} aria-hidden /> : kind === "recheck" ? <RefreshCw size={13} aria-hidden /> : null}
        {kind === "link" ? `Add ${label}` : kind === "recheck" ? "Check again" : "Remove from list"}
      </button>
      {msg.error && <span className="max-w-60 text-xs text-danger">{msg.error}</span>}
      {msg.ok && kind === "recheck" && <span className="max-w-60 text-xs text-brand-strong">{msg.ok}</span>}
    </span>
  );
}
