"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Clock } from "lucide-react";
import { figuresAreHidden, hideFigures } from "@/components/privacy";
import { idleSignOutAction } from "@/lib/auth/actions";

/**
 * Settings > Security > "When nobody is using it": hides figures (like Ctrl+Shift+H) and/or signs out after so
 * many minutes without a key press, click, scroll or touch. Activity in any tab of the app counts (shared through
 * localStorage). A minute before signing out a countdown appears, so someone reading a screen can stay.
 */
const KEY = "mkc_last_active";
const EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"] as const;

export function IdleWatch({
  hideAfter,
  signOutAfter,
  quickSession = false,
}: {
  hideAfter: number;
  signOutAfter: number;
  quickSession?: boolean;
}) {
  const router = useRouter();
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const warning = useRef(false);
  const last = useRef(0);

  useEffect(() => {
    if (!hideAfter && !signOutAfter) return;
    let wrote = 0;
    let leaving = false;
    const now = Date.now();
    last.current = now;
    localStorage.setItem(KEY, String(now));

    const mark = () => {
      const t = Date.now();
      last.current = t;
      if (t - wrote > 5000) {
        wrote = t;
        localStorage.setItem(KEY, String(t));
      }
      if (warning.current) {
        warning.current = false;
        setSecondsLeft(null);
      }
    };

    const tick = () => {
      const shared = Number(localStorage.getItem(KEY)) || 0;
      const idle = Date.now() - Math.max(last.current, shared);
      if (hideAfter && idle >= hideAfter * 60_000 && !figuresAreHidden()) hideFigures();
      if (!signOutAfter || leaving) return;
      const left = signOutAfter * 60_000 - idle;
      if (left <= 0) {
        leaving = true;
        void idleSignOutAction()
          .catch(() => {})
          .finally(() => router.replace(quickSession ? "/login?reason=quick-idle" : "/login?reason=idle"));
      } else if (left <= 60_000) {
        warning.current = true;
        setSecondsLeft(Math.ceil(left / 1000));
      } else if (warning.current) {
        warning.current = false;
        setSecondsLeft(null);
      }
    };

    EVENTS.forEach((e) => window.addEventListener(e, mark, { passive: true, capture: true }));
    const timer = window.setInterval(tick, 1000);
    return () => {
      EVENTS.forEach((e) => window.removeEventListener(e, mark, { capture: true }));
      window.clearInterval(timer);
    };
  }, [hideAfter, signOutAfter, quickSession, router]);

  if (secondsLeft === null) return null;
  return (
    <div role="alertdialog" aria-live="assertive" data-public className="no-print fixed left-1/2 top-4 z-50 flex w-[min(92vw,30rem)] -translate-x-1/2 items-center gap-3 rounded-xl border border-coconut/40 bg-surface px-4 py-3 shadow-lg">
      <Clock size={18} className="shrink-0 text-coconut" aria-hidden />
      <p className="min-w-0 flex-1 text-sm text-ink-2">
        {quickSession ? "Locking Quick PIN session" : "Signing out"} in <b className="tnum text-ink">{secondsLeft} s</b> because the app isn&rsquo;t being used.
      </p>
      <button type="button" className="h-9 shrink-0 rounded-lg bg-brand px-3 text-sm font-semibold text-white hover:bg-brand-strong">
        Stay active
      </button>
    </div>
  );
}
