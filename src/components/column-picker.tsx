"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Columns3, Loader2, Lock } from "lucide-react";
import { saveColumnsAction } from "@/lib/prefs-actions";
import type { ColumnDef, ColumnScreen } from "@/lib/columns";

/**
 * "Columns" button for a table: tick the columns to show and move them up or down. Saved on the
 * person's own account, so the same choice appears on every device they use.
 */
export function ColumnPicker({
  screen,
  choices,
  visible,
  defaults,
  note,
  at = "md",
}: {
  screen: ColumnScreen;
  /** Columns this person may pick from, in the screen's default order. */
  choices: ColumnDef[];
  /** Currently shown, in display order. */
  visible: string[];
  defaults: string[];
  note: string;
  /** Hidden below this width, where the table becomes a phone list. */
  at?: "md" | "lg";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const byKey = new Map(choices.map((c) => [c.key, c]));

  // Shown columns first (in their order), then the hidden ones in the screen's order.
  const startFrom = (keys: string[]) => {
    setOrder([...keys, ...choices.map((c) => c.key).filter((k) => !keys.includes(k))]);
    setShown(new Set(keys));
    setError(null);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const move = (i: number, by: -1 | 1) =>
    setOrder((o) => {
      const j = i + by;
      if (j < 0 || j >= o.length) return o;
      const next = [...o];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const save = (keys: string[] | null) =>
    startSaving(async () => {
      const r = await saveColumnsAction(screen, keys);
      if ("error" in r) {
        setError(r.error);
        return;
      }
      setOpen(false);
      router.refresh();
    });

  const isDefault = visible.length === defaults.length && visible.every((k, i) => defaults[i] === k);
  const count = order.filter((k) => shown.has(k)).length;

  return (
    <div ref={box} data-public className={`no-print relative ${at === "lg" ? "hidden lg:block" : "hidden md:block"}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          if (!open) startFrom(visible);
          setOpen((v) => !v);
        }}
        className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors ${
          open ? "border-brand bg-brand-soft/50 text-brand-strong" : "border-rule bg-surface text-ink-2 hover:border-brand hover:text-ink"
        }`}
      >
        <Columns3 size={14} aria-hidden /> Columns
        {!isDefault && <span className="tnum rounded bg-brand-soft px-1 text-xs font-semibold text-brand-strong">{visible.length}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label="Choose columns" className="absolute right-0 top-full z-30 mt-1.5 w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-rule bg-surface text-left shadow-lg">
          <div className="border-b border-rule px-3 py-2.5">
            <p className="text-sm font-semibold text-ink">Columns</p>
            <p className="text-xs text-ink-3">
              {count} of {choices.length} shown. {note}
            </p>
          </div>
          <ul className="max-h-[min(20rem,50dvh)] overflow-y-auto py-1">
            {order.map((k, i) => {
              const c = byKey.get(k);
              if (!c) return null;
              const on = shown.has(k);
              return (
                <li key={k} className="group flex items-center gap-2 px-3 py-1 hover:bg-sunken/60">
                  <label className={`flex min-h-8 flex-1 items-center gap-2 text-sm ${c.locked ? "text-ink-2" : "cursor-pointer text-ink"}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={c.locked}
                      onChange={(e) =>
                        setShown((s) => {
                          const next = new Set(s);
                          if (e.target.checked) next.add(k);
                          else next.delete(k);
                          return next;
                        })
                      }
                      className="h-4 w-4 accent-brand"
                    />
                    <span className={on ? undefined : "text-ink-3"}>{c.label}</span>
                    {c.locked && <Lock size={11} className="text-ink-3" aria-label="always shown" />}
                    {c.adminOnly && <span className="rounded bg-sunken px-1 text-xs font-medium text-ink-3">admins</span>}
                  </label>
                  <span className="flex opacity-60 group-hover:opacity-100">
                    <button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${c.label} up`} className="grid h-7 w-7 place-items-center rounded text-ink-3 hover:bg-surface hover:text-ink disabled:opacity-30">
                      <ArrowUp size={13} />
                    </button>
                    <button type="button" disabled={i === order.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${c.label} down`} className="grid h-7 w-7 place-items-center rounded text-ink-3 hover:bg-surface hover:text-ink disabled:opacity-30">
                      <ArrowDown size={13} />
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
          {error && <p className="px-3 pb-1 text-xs text-danger">{error}</p>}
          <div className="flex items-center gap-2 border-t border-rule px-3 py-2.5">
            <button type="button" disabled={saving} onClick={() => save(null)} className="text-xs font-medium text-ink-3 hover:text-ink">
              Reset to default
            </button>
            <button type="button" onClick={() => setOpen(false)} className="ml-auto h-8 px-2 text-xs text-ink-3 hover:text-ink">
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => save(order.filter((k) => shown.has(k)))}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-brand px-3 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-60"
            >
              {saving && <Loader2 size={13} className="animate-spin" />} Save
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
