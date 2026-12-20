"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import gsap from "gsap";
import { CircleAlert, Delete, KeyRound, Loader2, RotateCcw, ShieldCheck } from "lucide-react";
import { QUICK_PIN_LENGTH, shuffleKeypadDigits } from "@/lib/auth/quick-pin-policy";
import {
  forgotQuickPinAction,
  quickPinLoginAction,
  type LoginQuickPinContext,
} from "@/lib/auth/quick-pin-actions";

function initialsOf(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}

export interface ShuffledPinKeypadProps {
  context: LoginQuickPinContext;
  next?: string;
  initialNotice?: string | null;
  onUsePasswordInstead: () => void;
  onRequirePassword: (message: string) => void;
}

/**
 * Shuffled 3×4 on-screen Quick PIN keypad.
 * - Uses `crypto.getRandomValues` + unbiased Fisher–Yates shuffle on every open and after every wrong attempt.
 * - Displays 4 masked dots only (never digits, no "show PIN" toggle).
 * - Blocks physical keyboard digit entry, paste, and autocomplete so the shuffle cannot be bypassed.
 * - Submits automatically on the 4th digit in a single server request.
 */
export function ShuffledPinKeypad({
  context,
  next,
  initialNotice,
  onUsePasswordInstead,
  onRequirePassword,
}: ShuffledPinKeypadProps) {
  const router = useRouter();
  const [digits, setDigits] = useState<number[] | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialNotice ?? null);
  const [keyboardHint, setKeyboardHint] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  // Shuffle on open (scheduled via macrotask to keep SSR hydration deterministic and satisfy React Compiler purity).
  useEffect(() => {
    const id = window.setTimeout(() => {
      setDigits(shuffleKeypadDigits());
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  const triggerShake = useCallback(() => {
    if (!cardRef.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    gsap.fromTo(
      cardRef.current,
      { x: -7 },
      { x: 0, duration: 0.44, ease: "elastic.out(1.25, 0.28)", clearProps: "x" },
    );
  }, []);

  // Block physical keyboard digit keys, Backspace shortcut, and paste events so the shuffled keypad cannot be bypassed.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isDigitKey =
        (e.key >= "0" && e.key <= "9") ||
        (e.code >= "Digit0" && e.code <= "Digit9") ||
        (e.code >= "Numpad0" && e.code <= "Numpad9");
      if (isDigitKey || e.key === "Backspace" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v")) {
        e.preventDefault();
        e.stopPropagation();
        setKeyboardHint(true);
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setKeyboardHint(true);
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("paste", onPaste, { capture: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("paste", onPaste, { capture: true });
    };
  }, []);

  const submitFullPin = useCallback(
    async (fullPin: string) => {
      setBusy(true);
      setError(null);
      setKeyboardHint(false);
      try {
        const res = await quickPinLoginAction(fullPin, next);
        if (res.status === "ok") {
          router.replace(res.redirectTo);
          router.refresh();
          return;
        }
        if (res.status === "locked" || res.status === "reset") {
          setPin("");
          setBusy(false);
          onRequirePassword(res.error);
          return;
        }
        // Wrong PIN: clear dots, re-shuffle digit positions immediately, and show generic remaining-attempts error.
        setPin("");
        setDigits(shuffleKeypadDigits());
        setError(res.error);
        setBusy(false);
        triggerShake();
      } catch {
        setPin("");
        setDigits(shuffleKeypadDigits());
        setError("Could not verify your PIN. Check your connection and try again.");
        setBusy(false);
      }
    },
    [next, onRequirePassword, router, triggerShake],
  );

  const handleDigitPress = useCallback(
    (digit: number) => {
      if (busy || !digits || pin.length >= QUICK_PIN_LENGTH) return;
      setError(null);
      setKeyboardHint(false);
      const nextPin = `${pin}${digit}`;
      setPin(nextPin);
      if (nextPin.length === QUICK_PIN_LENGTH) {
        void submitFullPin(nextPin);
      }
    },
    [busy, digits, pin, submitFullPin],
  );

  const handleBackspace = useCallback(() => {
    if (busy || pin.length === 0) return;
    setPin((prev) => prev.slice(0, -1));
  }, [busy, pin.length]);

  const handleClear = useCallback(() => {
    if (busy || pin.length === 0) return;
    setPin("");
  }, [busy, pin.length]);

  const handleForgotPin = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      await forgotQuickPinAction();
    } catch {
      /* proceed to password login regardless */
    }
    setBusy(false);
    onRequirePassword("Quick PIN cleared on this device. Sign in with your password to set a new Quick PIN.");
  }, [busy, onRequirePassword]);

  return (
    <div
      ref={cardRef}
      className="flex select-none flex-col gap-4"
      autoCapitalize="off"
      onCopy={(e) => e.preventDefault()}
      onPaste={(e) => e.preventDefault()}
    >
      {/* Identity card with avatar & limited-session notice */}
      <div className="flex items-center gap-3.5 rounded-2xl border border-rule bg-surface/90 px-4 py-3 shadow-2xs dark:border-white/10 dark:bg-white/[0.03]">
        <span
          aria-hidden
          className="grid size-12 shrink-0 place-items-center rounded-2xl bg-brand font-display text-base font-bold text-white shadow-xs ring-3 ring-brand-soft"
        >
          {initialsOf(context.displayName)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-base font-bold leading-tight text-ink">{context.displayName}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
            <span className="truncate font-mono">@{context.username}</span>
            <span aria-hidden className="opacity-45">·</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[0.68rem] font-semibold text-brand-strong">
              <ShieldCheck size={11} aria-hidden />
              Quick PIN
            </span>
          </div>
        </div>
      </div>

      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-soft px-3 py-2.5 text-sm text-danger"
        >
          <CircleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      )}

      {/* 4 masked dots indicator (never renders digits, no reveal button) */}
      <div className="flex flex-col items-center gap-2 py-1">
        <div className="text-xs font-semibold tracking-wide text-ink-2">
          {busy ? "Verifying Quick PIN…" : "Tap your 4-digit Quick PIN"}
        </div>
        <div
          role="status"
          aria-live="polite"
          aria-label={`${pin.length} of ${QUICK_PIN_LENGTH} PIN digits entered`}
          className="flex items-center justify-center gap-3.5 py-1.5"
        >
          {Array.from({ length: QUICK_PIN_LENGTH }, (_, idx) => {
            const filled = idx < pin.length;
            return (
              <span
                key={idx}
                data-pin-dot={filled ? "filled" : "empty"}
                className={`block size-4 rounded-full border-2 transition-all duration-150 motion-reduce:transition-none ${
                  filled
                    ? "scale-110 border-brand bg-brand shadow-[0_0_0_4px_rgba(31,107,71,0.16)] dark:border-[#6be2a3] dark:bg-[#6be2a3]"
                    : "border-ink-3/45 bg-transparent"
                }`}
              />
            );
          })}
          {busy && <Loader2 size={16} className="ml-1 animate-spin text-brand" aria-hidden />}
        </div>
        {keyboardHint && (
          <p role="status" className="text-center text-[0.72rem] font-medium text-coconut-ink">
            Physical keyboard input is disabled — tap the shuffled keypad buttons below.
          </p>
        )}
      </div>

      {/* Shuffled 3×4 keypad grid */}
      <div
        role="group"
        aria-label="Shuffled Quick PIN keypad"
        data-testid="shuffled-pin-keypad"
        data-order={digits ? digits.join("") : "loading"}
        className="grid grid-cols-3 gap-2.5"
      >
        {(digits ?? [null, null, null, null, null, null, null, null, null]).slice(0, 9).map((d, slotIdx) => (
          <button
            key={`slot-${slotIdx}`}
            type="button"
            disabled={busy || d === null}
            onClick={() => d !== null && handleDigitPress(d)}
            aria-label={d !== null ? `Digit ${d}` : "Loading keypad"}
            className="tnum flex min-h-14 cursor-pointer items-center justify-center rounded-2xl border border-rule bg-surface font-display text-xl font-bold text-ink shadow-2xs transition-all hover:border-brand/50 hover:bg-brand-soft/35 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-55 dark:border-white/12 dark:bg-[#101f23] dark:hover:border-[#6be2a3]/45 dark:hover:bg-[#162b30]"
          >
            {d !== null ? d : "·"}
          </button>
        ))}

        <button
          type="button"
          disabled={busy || pin.length === 0}
          onClick={handleClear}
          aria-label="Clear entered PIN"
          className="flex min-h-14 cursor-pointer items-center justify-center gap-1.5 rounded-2xl border border-rule bg-canvas px-2 text-xs font-semibold text-ink-2 transition-all hover:border-brand/40 hover:text-ink active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-45 dark:border-white/10 dark:bg-white/[0.04]"
        >
          <RotateCcw size={15} aria-hidden />
          <span>Clear</span>
        </button>

        <button
          type="button"
          disabled={busy || !digits}
          onClick={() => digits && handleDigitPress(digits[9]!)}
          aria-label={digits ? `Digit ${digits[9]}` : "Loading keypad"}
          className="tnum flex min-h-14 cursor-pointer items-center justify-center rounded-2xl border border-rule bg-surface font-display text-xl font-bold text-ink shadow-2xs transition-all hover:border-brand/50 hover:bg-brand-soft/35 active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-55 dark:border-white/12 dark:bg-[#101f23] dark:hover:border-[#6be2a3]/45 dark:hover:bg-[#162b30]"
        >
          {digits ? digits[9] : "·"}
        </button>

        <button
          type="button"
          disabled={busy || pin.length === 0}
          onClick={handleBackspace}
          aria-label="Backspace last digit"
          className="flex min-h-14 cursor-pointer items-center justify-center gap-1.5 rounded-2xl border border-rule bg-canvas px-2 text-xs font-semibold text-ink-2 transition-all hover:border-brand/40 hover:text-ink active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-45 dark:border-white/10 dark:bg-white/[0.04]"
        >
          <Delete size={16} aria-hidden />
          <span>Back</span>
        </button>
      </div>

      {/* Switch to password or Forgot PIN */}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-rule/80 pt-3 text-xs">
        <button
          type="button"
          disabled={busy}
          onClick={onUsePasswordInstead}
          className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-brand-strong hover:underline disabled:opacity-50"
        >
          <KeyRound size={13.5} aria-hidden />
          <span>Use password instead</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={handleForgotPin}
          className="cursor-pointer font-medium text-ink-3 hover:text-ink hover:underline disabled:opacity-50"
        >
          Forgot PIN?
        </button>
      </div>

      <p className="text-center text-[0.7rem] leading-relaxed text-ink-3">
        Quick PIN opens a read-mostly session (15-min idle lock). Hidden data, exports, and security changes still require your password.
      </p>
    </div>
  );
}
