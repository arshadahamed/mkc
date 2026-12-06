"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Bookmark, BookmarkCheck, Check, Loader2, MessageSquarePlus, RefreshCw, Search, Trash2, X } from "lucide-react";

/**
 * One-click "Scan BUSY now" button for the Price Monitor hero banner.
 * Diffs live BUSY Master1 prices immediately and refreshes the Server Component view.
 */
export function ScanNowButton({ variant = "hero" }: { variant?: "hero" | "plain" }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "change" | "err"; text: string } | null>(null);

  const runScan = async () => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/price-monitor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "scan" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Scan failed (${res.status})`);
      if (data.baselineInitialized) {
        setFeedback({
          tone: "ok",
          text: `Baseline captured for ${Number(data.trackedItemsCount).toLocaleString("en-LK")} products (${data.durationMs}ms).`,
        });
      } else if (data.changesDetected > 0) {
        setFeedback({
          tone: "change",
          text: `Detected ${data.changesDetected} new price change${data.changesDetected === 1 ? "" : "s"} (${data.durationMs}ms).`,
        });
      } else {
        setFeedback({
          tone: "ok",
          text: `All ${Number(data.trackedItemsCount).toLocaleString("en-LK")} prices up to date — no new edits (${data.durationMs}ms).`,
        });
      }
      router.refresh();
    } catch (err) {
      setFeedback({ tone: "err", text: err instanceof Error ? err.message : "Could not scan BUSY." });
    } finally {
      setBusy(false);
    }
  };

  const btnCls =
    variant === "hero"
      ? "inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-strong disabled:opacity-60"
      : "inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-brand bg-brand px-3.5 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-60";

  return (
    <div className="flex flex-col items-stretch gap-2 sm:items-end">
      <button type="button" onClick={runScan} disabled={busy} className={btnCls}>
        <RefreshCw size={15} className={busy ? "animate-spin" : ""} aria-hidden />
        <span>{busy ? "Scanning BUSY…" : "Scan BUSY now"}</span>
      </button>
      {feedback && (
        <div
          role="status"
          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
            feedback.tone === "err"
              ? "bg-danger-soft text-danger"
              : feedback.tone === "change"
                ? "bg-coconut-soft text-coconut-ink"
                : variant === "hero"
                  ? "bg-white/12 text-white/90"
                  : "bg-brand-soft text-brand-strong"
          }`}
        >
          {feedback.text}
        </div>
      )}
    </div>
  );
}

/**
 * Compact pin/unpin button for any product (used on `/items/[code]` and Price Monitor tables).
 */
export function WatchToggleButton({
  code,
  initialWatched,
  compact = false,
}: {
  code: number;
  initialWatched: boolean;
  compact?: boolean;
}) {
  const router = useRouter();
  const [watched, setWatched] = useState(initialWatched);
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    const next = !watched;
    try {
      const res = await fetch("/api/price-monitor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: next ? "watch" : "unwatch", code }),
      });
      if (res.ok) {
        setWatched(next);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      aria-pressed={watched}
      title={watched ? "Remove from Price Monitor watchlist" : "Pin to Price Monitor watchlist"}
      className={`inline-flex items-center justify-center gap-1.5 rounded-md border font-medium transition-colors disabled:opacity-60 ${
        compact ? "h-7 px-2 text-xs" : "h-11 px-3 text-[0.8125rem] md:h-9"
      } ${
        watched
          ? "border-coconut/60 bg-coconut-soft text-coconut-ink hover:border-coconut"
          : "border-rule bg-surface text-ink-2 hover:border-brand hover:text-brand-strong"
      }`}
    >
      {busy ? (
        <Loader2 size={14} className="animate-spin" aria-hidden />
      ) : watched ? (
        <BookmarkCheck size={14} aria-hidden />
      ) : (
        <Bookmark size={14} aria-hidden />
      )}
      <span>{watched ? "Watching" : "Watch"}</span>
    </button>
  );
}

/**
 * Inline admin note editor for attaching an audit reason to any recorded Master Price Change event.
 */
export function EventNoteEditor({
  eventId,
  initialNote,
}: {
  eventId: string;
  initialNote?: string;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(initialNote ?? "");
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch("/api/price-monitor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "note", eventId, note: value }),
      });
      if (res.ok) {
        setEditing(false);
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="inline-flex h-7 items-center gap-1 rounded-md border border-rule bg-surface px-2 text-xs text-ink-3 hover:border-brand hover:text-ink"
        title={initialNote ? "Edit reason note" : "Add a reason note for this price change"}
      >
        <MessageSquarePlus size={12.5} aria-hidden />
        <span>{initialNote ? "Edit note" : "Add note"}</span>
      </button>
    );
  }

  return (
    <div className="mt-1.5 flex w-52 items-center gap-1.5 sm:w-60">
      <input
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        maxLength={300}
        placeholder="Reason (e.g. Supplier revised price list)"
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
          if (e.key === "Escape") setEditing(false);
        }}
        className="h-7 min-w-0 flex-1 rounded-md border border-brand bg-surface px-2 text-xs text-ink focus:outline-none"
        autoFocus
      />
      <button
        type="button"
        onClick={save}
        disabled={saving}
        aria-label="Save note"
        className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-brand text-white hover:bg-brand-strong disabled:opacity-60"
      >
        {saving ? <Loader2 size={12} className="animate-spin" /> : <Check size={13} />}
      </button>
      <button
        type="button"
        onClick={() => {
          setValue(initialNote ?? "");
          setEditing(false);
        }}
        aria-label="Cancel"
        className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-rule bg-surface text-ink-3 hover:text-ink"
      >
        <X size={13} />
      </button>
    </div>
  );
}

/**
 * Watchlist product picker + optional admin alert thresholds (min margin %, max cost).
 */
export function AddWatchlistForm({ isAdmin }: { isAdmin: boolean }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<
    { code: number; name: string; alias: string; unit: string | null; supplier: string | null; salePrice: number; wholesalePrice: number }[]
  >([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<{ code: number; name: string; alias: string } | null>(null);
  const [minMarginPct, setMinMarginPct] = useState("");
  const [maxCost, setMaxCost] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (selected) return;
    const clean = query.trim();
    if (clean.length < 2) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/price-monitor?search=${encodeURIComponent(clean)}`, { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        setResults(Array.isArray(data.items) ? data.items : []);
      } finally {
        setSearching(false);
      }
    }, 220);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [query, selected]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || saving) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/price-monitor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "watch",
          code: selected.code,
          minMarginPct: isAdmin && minMarginPct.trim() !== "" ? Number(minMarginPct) : null,
          maxCost: isAdmin && maxCost.trim() !== "" ? Number(maxCost) : null,
          note: note.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save watchlist item.");
      setSelected(null);
      setQuery("");
      setResults([]);
      setMinMarginPct("");
      setMaxCost("");
      setNote("");
      setMsg("Added to watchlist.");
      router.refresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-rule bg-surface p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-sm font-semibold text-ink">Pin a product to watch</h3>
          <p className="text-xs text-ink-3">
            Keep key fast-moving or price-sensitive products pinned here{isAdmin ? " with optional margin floor or max cost alerts." : "."}
          </p>
        </div>
        {msg && <span className="text-xs font-medium text-brand-strong">{msg}</span>}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-12">
        <div className={`relative sm:col-span-2 ${isAdmin ? "xl:col-span-5" : "xl:col-span-6"}`}>
          <label className="mb-1 block text-xs font-medium text-ink-3">Product name or code</label>
          {selected ? (
            <div className="flex h-10 items-center justify-between gap-2 rounded-md border border-brand bg-brand-soft/60 px-3 text-sm font-medium text-ink">
              <span className="truncate">
                {selected.name} {selected.alias ? `(${selected.alias})` : ""}
              </span>
              <button
                type="button"
                onClick={() => {
                  setSelected(null);
                  setQuery("");
                }}
                aria-label="Clear selection"
                className="text-ink-3 hover:text-ink"
              >
                <X size={15} />
              </button>
            </div>
          ) : (
            <>
              <div className="relative">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => {
                    const next = e.target.value;
                    setQuery(next);
                    if (next.trim().length < 2) setResults([]);
                  }}
                  placeholder="Type at least 2 characters, e.g. UREA"
                  className="field-input h-10 w-full pl-8"
                />
                {searching && <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-ink-3" />}
              </div>
              {results.length > 0 && (
                <ul className="absolute left-0 right-0 z-30 mt-1 max-h-60 overflow-auto rounded-lg border border-rule bg-surface shadow-lg">
                  {results.map((r) => (
                    <li key={r.code} className="border-b border-rule/60 last:border-b-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelected({ code: r.code, name: r.name, alias: r.alias });
                          setResults([]);
                        }}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-sunken"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-ink">{r.name}</span>
                          <span className="block truncate text-ink-3">
                            {r.alias ? `Code ${r.alias}` : `#${r.code}`}
                            {r.supplier ? ` · ${r.supplier}` : ""}
                          </span>
                        </span>
                        <span className="tnum shrink-0 font-semibold text-ink-2">
                          {r.salePrice > 0 ? r.salePrice.toLocaleString("en-LK", { minimumFractionDigits: 2 }) : ""}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>

        {isAdmin && (
          <>
            <div className="xl:col-span-2">
              <label className="mb-1 block text-xs font-medium text-ink-3">Min margin %</label>
              <input
                type="number"
                step="0.5"
                min="0"
                max="95"
                value={minMarginPct}
                onChange={(e) => setMinMarginPct(e.target.value)}
                placeholder="e.g. 8"
                className="field-input h-10 w-full"
              />
            </div>
            <div className="xl:col-span-2">
              <label className="mb-1 block text-xs font-medium text-ink-3">Max cost (LKR)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={maxCost}
                onChange={(e) => setMaxCost(e.target.value)}
                placeholder="Optional"
                className="field-input h-10 w-full"
              />
            </div>
          </>
        )}

        <div className={isAdmin ? "xl:col-span-2" : "xl:col-span-4"}>
          <label className="mb-1 block text-xs font-medium text-ink-3">Note</label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={200}
            placeholder="Optional note"
            className="field-input h-10 w-full"
          />
        </div>

        <div className={`flex items-end ${isAdmin ? "xl:col-span-1" : "xl:col-span-2"}`}>
          <button
            type="submit"
            disabled={!selected || saving}
            className="inline-flex h-10 w-full items-center justify-center rounded-md bg-brand px-3 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-50"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : "Pin"}
          </button>
        </div>
      </div>
    </form>
  );
}

/** Remove button on the Watchlist tab. */
export function RemoveWatchButton({ code, name }: { code: number; name: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await fetch("/api/price-monitor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "unwatch", code }),
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={remove}
      disabled={busy}
      title={`Unwatch ${name}`}
      aria-label={`Remove ${name} from watchlist`}
      className="grid h-7 w-7 place-items-center rounded-md border border-rule bg-surface text-ink-3 hover:border-danger hover:text-danger disabled:opacity-50"
    >
      {busy ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
    </button>
  );
}
