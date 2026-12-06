"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Check, Loader2, PencilLine, Plus, Sparkles, Tag as TagIcon, Trash2, X } from "lucide-react";
import { renameDeviceAction } from "@/lib/admin-actions";

const PRESETS: Record<"desktop" | "mobile" | "tablet" | "unknown", readonly string[]> = {
  desktop: ["Counter PC 1", "Counter PC 2", "Cashier Desk", "Back Office", "Owner Laptop", "Warehouse PC"],
  mobile: ["Owner Phone", "Manager Phone", "Sales Phone", "Stock Phone", "Delivery Phone"],
  tablet: ["Counter Tablet", "Floor Tablet", "Stock Tablet", "Manager Tablet"],
  unknown: ["Counter PC 1", "Back Office", "Manager Phone", "Warehouse PC"],
};

const PLACEHOLDER: Record<"desktop" | "mobile" | "tablet" | "unknown", string> = {
  desktop: "e.g. Counter PC 1 or Back Office",
  mobile: "e.g. Manager's Phone or Delivery Phone",
  tablet: "e.g. Counter Tablet or Stock Tablet",
  unknown: "e.g. Counter PC 1",
};

interface PopoverCoords {
  top: number;
  left: number;
  width: number;
  placement: "below" | "above";
}

export function DeviceNicknameEditor({
  id,
  initialLabel,
  hardwareSummary,
  code,
  deviceType,
}: {
  id: string;
  initialLabel?: string;
  hardwareSummary: string;
  code: string;
  deviceType: "desktop" | "mobile" | "tablet" | "unknown";
}) {
  const router = useRouter();
  const [prevInitial, setPrevInitial] = useState(initialLabel ?? "");
  const [savedLabel, setSavedLabel] = useState(initialLabel ?? "");
  if ((initialLabel ?? "") !== prevInitial) {
    setPrevInitial(initialLabel ?? "");
    setSavedLabel(initialLabel ?? "");
  }

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(savedLabel);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const [isPending, startTransition] = useTransition();

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, []);

  const computeCoords = (): PopoverCoords | null => {
    const el = triggerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(340, vw - 24);
    const estHeight = Math.min(360, vh - 24);
    const spaceBelow = vh - rect.bottom;
    const placement: "below" | "above" = spaceBelow < estHeight && rect.top > estHeight ? "above" : "below";
    const left = Math.min(Math.max(12, rect.left), vw - width - 12);
    const rawTop = placement === "below" ? rect.bottom + 8 : rect.top - estHeight - 8;
    const top = Math.max(12, Math.min(rawTop, vh - estHeight - 12));
    return { top, left, width, placement };
  };

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onScrollOrResize = () => {
      const next = computeCoords();
      if (next) setCoords(next);
    };

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onScrollOrResize, { passive: true });
    window.addEventListener("scroll", onScrollOrResize, { passive: true, capture: true });

    return () => {
      window.cancelAnimationFrame(focusTimer);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open]);

  const openEditor = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!open) {
      setDraft(savedLabel);
      setError(null);
      setCoords(computeCoords());
      setOpen(true);
    } else {
      setOpen(false);
    }
  };

  const handleKeyGuard = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === " " || e.key === "Enter") {
      e.stopPropagation();
    }
  };

  const commitNickname = (nextValue: string) => {
    setError(null);
    const trimmed = nextValue.replace(/[\r\n\t]+/g, " ").trim().slice(0, 60);
    startTransition(async () => {
      const res = await renameDeviceAction(id, trimmed);
      if (res.error) {
        setError(res.error);
        return;
      }
      setSavedLabel(res.nickname ?? "");
      setOpen(false);
      setJustSaved(true);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => setJustSaved(false), 2000);
      router.refresh();
    });
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    commitNickname(draft);
  };

  const presets = PRESETS[deviceType] ?? PRESETS.unknown;
  const hasNickname = Boolean(savedLabel);

  return (
    <>
      <span className="inline-flex flex-wrap items-center gap-1.5">
        {hasNickname ? (
          <>
            <span className="inline-flex items-center gap-1.5 font-display text-[0.975rem] font-semibold leading-snug text-ink">
              <span className="dev-nick-badge-dot" aria-hidden>
                <TagIcon size={11.5} />
              </span>
              <span>{savedLabel}</span>
            </span>
            <button
              ref={triggerRef}
              type="button"
              onClick={openEditor}
              onKeyUp={handleKeyGuard}
              aria-expanded={open}
              aria-label={`Edit nickname for ${savedLabel}`}
              title="Edit device nickname"
              className="dev-nick-edit-btn"
            >
              <PencilLine size={11.5} aria-hidden />
              <span>Rename</span>
            </button>
          </>
        ) : (
          <>
            <span className="font-display text-[0.975rem] font-semibold leading-snug text-ink">{hardwareSummary}</span>
            <button
              ref={triggerRef}
              type="button"
              onClick={openEditor}
              onKeyUp={handleKeyGuard}
              aria-expanded={open}
              aria-label={`Add nickname for ${hardwareSummary}`}
              title="Give this device an easy-to-recognize nickname"
              className="dev-nick-add-btn"
            >
              <Plus size={11.5} strokeWidth={2.5} aria-hidden />
              <span>Add nickname</span>
            </button>
          </>
        )}

        {justSaved && (
          <span
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand-soft px-2 py-0.5 text-[0.68rem] font-semibold text-brand-strong"
          >
            <Check size={11} strokeWidth={2.6} aria-hidden />
            Saved
          </span>
        )}
      </span>

      {open &&
        coords &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Edit device nickname"
            style={{ position: "fixed", top: coords.top, left: coords.left, width: coords.width }}
            className="dev-nick-popover z-50 max-h-[calc(100dvh-1.5rem)] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2 border-b border-rule/80 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <span className="grid size-6 place-items-center rounded-md bg-brand-soft text-brand-strong">
                  <TagIcon size={13} aria-hidden />
                </span>
                <span className="font-display text-sm font-semibold text-ink">
                  {hasNickname ? "Rename device" : "Give device a nickname"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close nickname editor"
                className="grid size-7 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-sunken hover:text-ink"
              >
                <X size={14} aria-hidden />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2 rounded-lg border border-rule/80 bg-canvas px-2.5 py-1.5 text-[0.72rem] text-ink-3">
                <span className="truncate font-medium text-ink-2">{hardwareSummary}</span>
                <span className="tnum shrink-0 font-mono text-[0.68rem] font-semibold tracking-wider text-ink-3">{code}</span>
              </div>

              <label className="block">
                <span className="mb-1 flex items-center justify-between text-xs font-medium text-ink-2">
                  <span>Nickname</span>
                  <span className="tnum text-[0.68rem] text-ink-3">{draft.length}/60</span>
                </span>
                <div className="relative">
                  <input
                    ref={inputRef}
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    maxLength={60}
                    placeholder={PLACEHOLDER[deviceType] ?? PLACEHOLDER.unknown}
                    disabled={isPending}
                    className="field-input w-full pr-8"
                  />
                  {draft && !isPending && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraft("");
                        inputRef.current?.focus();
                      }}
                      aria-label="Clear text"
                      className="absolute right-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink"
                    >
                      <X size={13} aria-hidden />
                    </button>
                  )}
                </div>
              </label>

              {/* Smart 1-click suggestion chips */}
              <div className="mt-2.5">
                <div className="mb-1.5 flex items-center gap-1 text-[0.68rem] font-semibold uppercase tracking-wider text-ink-3">
                  <Sparkles size={10.5} className="text-brand" aria-hidden />
                  Quick suggestions
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {presets.map((p) => {
                    const active = draft.trim().toLowerCase() === p.toLowerCase();
                    return (
                      <button
                        key={p}
                        type="button"
                        disabled={isPending}
                        onClick={() => {
                          setDraft(p);
                          inputRef.current?.focus();
                        }}
                        data-active={active ? "true" : undefined}
                        className="dev-nick-preset"
                      >
                        {p}
                      </button>
                    );
                  })}
                </div>
              </div>

              {error && (
                <p role="alert" className="mt-2.5 rounded-lg border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs font-medium text-danger">
                  {error}
                </p>
              )}

              <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-rule/80 pt-3">
                {hasNickname ? (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => commitNickname("")}
                    className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-ink-3 transition-colors hover:bg-danger-soft hover:text-danger disabled:opacity-50"
                  >
                    <Trash2 size={12.5} aria-hidden />
                    Remove
                  </button>
                ) : (
                  <span className="text-[0.7rem] text-ink-3">Shown in Users &amp; Logs</span>
                )}

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => setOpen(false)}
                    className="inline-flex h-8 items-center rounded-lg border border-rule bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:bg-sunken hover:text-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isPending}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand px-3 text-xs font-semibold text-white shadow-xs transition-all hover:bg-brand-strong disabled:opacity-60"
                  >
                    {isPending ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Check size={13} strokeWidth={2.5} aria-hidden />}
                    Save
                  </button>
                </div>
              </div>
            </form>
          </div>,
          document.body,
        )}
    </>
  );
}
