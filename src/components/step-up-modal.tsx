"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Clock, KeyRound, Loader2, LockKeyhole, ShieldCheck } from "lucide-react";
import { PasswordInput } from "@/components/password-input";
import { confirmPasswordStepUpAction } from "@/lib/auth/quick-pin-actions";
import { QUICK_PIN_STEP_UP_MINUTES, STEP_UP_ERROR_CODE } from "@/lib/auth/quick-pin-policy";
import type { AuthLevel } from "@/lib/auth/token";

export const STEP_UP_REQUEST_EVENT = "mkc:request-step-up";
export const STEP_UP_CONFIRMED_EVENT = "mkc:step-up-confirmed";

export interface StepUpRequestDetail {
  reason?: string;
  onConfirmed?: () => void;
}

/** Opens the global "Confirm your password" modal from any client component. */
export function requestPasswordStepUp(detail?: StepUpRequestDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<StepUpRequestDetail>(STEP_UP_REQUEST_EVENT, { detail }));
}

function isProtectedDownloadAnchor(anchor: HTMLAnchorElement): boolean {
  if (anchor.hasAttribute("download")) return true;
  const href = anchor.getAttribute("href") ?? "";
  return (
    href.startsWith("/api/export/") ||
    href.startsWith("/api/admin/activity-export") ||
    href.startsWith("/api/admin/settings-export") ||
    href.startsWith("/api/price-list/offline-snapshot")
  );
}

/**
 * Inline responsive Quick PIN session banner rendered at the top of `<main>` so it never collides
 * with the mobile bottom tab bar, floating privacy pill, or collapsed desktop sidebar.
 */
export function QuickSessionBanner({
  baseAuthLevel,
  initialElevatedUntil,
}: {
  baseAuthLevel: AuthLevel;
  initialElevatedUntil?: string;
}) {
  const router = useRouter();
  const [elevatedUntilIso, setElevatedUntilIso] = useState<string | null>(initialElevatedUntil ?? null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setElevatedUntilIso(initialElevatedUntil ?? null);
    }, 0);
    return () => window.clearTimeout(id);
  }, [initialElevatedUntil]);

  useEffect(() => {
    if (baseAuthLevel !== "quick") return;
    const onConfirmed = (e: Event) => {
      const iso = (e as CustomEvent<{ elevatedUntil?: string } | undefined>).detail?.elevatedUntil;
      if (iso) setElevatedUntilIso(iso);
    };
    window.addEventListener(STEP_UP_CONFIRMED_EVENT, onConfirmed);
    return () => window.removeEventListener(STEP_UP_CONFIRMED_EVENT, onConfirmed);
  }, [baseAuthLevel]);

  useEffect(() => {
    if (baseAuthLevel !== "quick" || !elevatedUntilIso) {
      const id = window.setTimeout(() => setSecondsLeft(0), 0);
      return () => window.clearTimeout(id);
    }
    const targetMs = Date.parse(elevatedUntilIso);
    if (!Number.isFinite(targetMs)) return;

    const tick = () => {
      const remSec = Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
      setSecondsLeft(remSec);
      if (remSec <= 0) {
        setElevatedUntilIso(null);
        router.refresh();
      }
    };
    const initTimer = window.setTimeout(tick, 0);
    const interval = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
    };
  }, [baseAuthLevel, elevatedUntilIso, router]);

  if (baseAuthLevel !== "quick") return null;

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;

  return (
    <div
      data-public
      role="status"
      className={`no-print mb-4 flex flex-col gap-2 rounded-xl border px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between ${
        secondsLeft > 0
          ? "border-brand/35 bg-brand-soft/60 text-brand-strong"
          : "border-coconut/40 bg-coconut-soft/65 text-coconut-ink"
      }`}
    >
      {secondsLeft > 0 ? (
        <>
          <div className="flex min-w-0 items-center gap-2">
            <ShieldCheck size={15} className="shrink-0" aria-hidden />
            <p className="min-w-0">
              <b>Full access unlocked</b> — sensitive figures, exports, and settings are open temporarily and will return to Quick PIN mode automatically.
            </p>
          </div>
          <span className="tnum inline-flex h-7 shrink-0 items-center self-start rounded-full border border-brand/30 bg-surface px-2.5 text-xs font-bold text-brand-strong sm:self-center">
            {mins}:{String(secs).padStart(2, "0")} left
          </span>
        </>
      ) : (
        <>
          <div className="flex min-w-0 items-center gap-2">
            <Clock size={15} className="shrink-0" aria-hidden />
            <p className="min-w-0">
              <b>Quick PIN session</b> — exports, raw costs, and security settings stay locked until you confirm your password.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              requestPasswordStepUp({
                reason: "Confirm your password to unlock exports, hidden data, and settings for 10 minutes.",
              })
            }
            className="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 self-start rounded-lg border border-coconut/45 bg-surface px-3 text-xs font-semibold text-coconut-ink transition-colors hover:border-coconut hover:bg-coconut-soft/55 sm:self-center"
          >
            <KeyRound size={13} aria-hidden />
            <span>Unlock full ({QUICK_PIN_STEP_UP_MINUTES}m)</span>
          </button>
        </>
      )}
    </div>
  );
}

/**
 * Mounted in the app shell when `baseAuthLevel === "quick"`.
 * - Intercepts protected export/download clicks and 403 `STEP_UP_REQUIRED` API responses.
 * - Shows a "Confirm your password" modal that elevates the session to `full` for 10 minutes,
 *   then automatically drops back to `quick` when the 10-minute window expires.
 */
export function StepUpModal({
  baseAuthLevel,
  initialAuthLevel,
  initialElevatedUntil,
  displayName,
  username,
}: {
  baseAuthLevel: AuthLevel;
  initialAuthLevel: AuthLevel;
  initialElevatedUntil?: string;
  displayName: string;
  username: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [elevatedUntilIso, setElevatedUntilIso] = useState<string | null>(initialElevatedUntil ?? null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const pendingCallbackRef = useRef<(() => void) | undefined>(undefined);
  const openRef = useRef(false);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  // Sync server prop updates after navigation or refresh
  useEffect(() => {
    const id = window.setTimeout(() => {
      setElevatedUntilIso(initialElevatedUntil ?? null);
    }, 0);
    return () => window.clearTimeout(id);
  }, [initialElevatedUntil]);

  // Live countdown for the 10-minute step-up window; automatically drops back to quick when it reaches 0.
  useEffect(() => {
    if (baseAuthLevel !== "quick" || !elevatedUntilIso) {
      const id = window.setTimeout(() => setSecondsLeft(0), 0);
      return () => window.clearTimeout(id);
    }
    const targetMs = Date.parse(elevatedUntilIso);
    if (!Number.isFinite(targetMs)) return;

    const updateRemaining = () => {
      const remSec = Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
      setSecondsLeft(remSec);
      if (remSec <= 0) {
        setElevatedUntilIso(null);
        router.refresh();
      }
    };

    const initTimer = window.setTimeout(updateRemaining, 0);
    const interval = window.setInterval(updateRemaining, 1000);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
    };
  }, [baseAuthLevel, elevatedUntilIso, router]);

  const isCurrentlyFull =
    baseAuthLevel === "full" ||
    (initialAuthLevel === "full" && !elevatedUntilIso && false) ||
    secondsLeft > 0;

  const openModal = useCallback((nextReason?: string, cb?: () => void) => {
    pendingCallbackRef.current = cb;
    setReason(nextReason || null);
    setError(null);
    openRef.current = true;
    setOpen(true);
  }, []);

  // Listen for explicit `requestPasswordStepUp(...)` events
  useEffect(() => {
    if (baseAuthLevel !== "quick") return;
    const onRequest = (e: Event) => {
      const detail = (e as CustomEvent<StepUpRequestDetail | undefined>).detail;
      openModal(detail?.reason, detail?.onConfirmed);
    };
    window.addEventListener(STEP_UP_REQUEST_EVENT, onRequest);
    return () => window.removeEventListener(STEP_UP_REQUEST_EVENT, onRequest);
  }, [baseAuthLevel, openModal]);

  // Intercept protected export/download anchor clicks while in an un-elevated `quick` session
  useEffect(() => {
    if (baseAuthLevel !== "quick" || isCurrentlyFull) return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const target = e.target as Element | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || !isProtectedDownloadAnchor(anchor)) return;
      e.preventDefault();
      e.stopPropagation();
      const href = anchor.href;
      openModal("Confirm your password before exporting or downloading files.", () => {
        window.location.assign(href);
      });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [baseAuthLevel, isCurrentlyFull, openModal]);

  // Watch same-origin `/api/*` responses for HTTP 403 `STEP_UP_REQUIRED` and open the step-up prompt automatically
  useEffect(() => {
    if (baseAuthLevel !== "quick") return;
    const originalFetch = window.fetch;
    const wrappedFetch: typeof window.fetch = async (input, init) => {
      const res = await originalFetch(input, init);
      if (res.status === 403 && !openRef.current) {
        try {
          const cloned = res.clone();
          const data = (await cloned.json()) as { code?: string; error?: string };
          if (data?.code === STEP_UP_ERROR_CODE && !openRef.current) {
            openModal(data.error || "Confirm your password to perform this action.");
          }
        } catch {
          /* non-JSON 403 response */
        }
      }
      return res;
    };
    window.fetch = wrappedFetch;
    return () => {
      if (window.fetch === wrappedFetch) {
        window.fetch = originalFetch;
      }
    };
  }, [baseAuthLevel, openModal]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, open]);

  if (baseAuthLevel !== "quick" || !open) return null;

  return (
    <div
      data-public
      className="no-print fixed inset-0 z-50 grid place-items-center bg-slate/55 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="step-up-modal-title"
        className="w-full max-w-sm rounded-2xl border border-rule bg-surface p-6 shadow-[0_24px_60px_-20px_rgba(23,32,27,0.5)]"
      >
        <span className="grid size-11 place-items-center rounded-xl bg-slate text-coconut">
          <LockKeyhole size={20} aria-hidden />
        </span>
        <h2 id="step-up-modal-title" className="mt-4 font-display text-xl font-bold tracking-tight text-ink">
          Confirm your password
        </h2>
        <p className="mt-1 text-sm text-ink-3">
          {reason || "You signed in with Quick PIN. Confirm your password to perform this protected action."}
        </p>
        <p className="mt-1.5 text-xs text-ink-3">
          Account: <strong className="font-semibold text-ink-2">{displayName}</strong> (@{username}) · Unlocks full access for{" "}
          <strong className="font-semibold text-ink-2">{QUICK_PIN_STEP_UP_MINUTES} minutes</strong>.
        </p>

        <form
          className="mt-5 flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const password = String(new FormData(e.currentTarget).get("password") ?? "");
            if (!password) {
              setError("Enter your password.");
              return;
            }
            setBusy(true);
            setError(null);
            try {
              const res = await confirmPasswordStepUpAction(password);
              if ("ok" in res) {
                if (res.elevatedUntil) {
                  setElevatedUntilIso(res.elevatedUntil);
                  const rem = Math.max(1, Math.ceil((Date.parse(res.elevatedUntil) - Date.now()) / 1000));
                  setSecondsLeft(rem);
                }
                setOpen(false);
                window.dispatchEvent(
                  new CustomEvent(STEP_UP_CONFIRMED_EVENT, {
                    detail: { elevatedUntil: res.elevatedUntil },
                  }),
                );
                router.refresh();
                const cb = pendingCallbackRef.current;
                pendingCallbackRef.current = undefined;
                if (cb) window.setTimeout(cb, 120);
              } else if (res.signedOut) {
                router.replace("/login");
              } else {
                setError(res.error);
              }
            } catch {
              setError("Could not verify your password. Check your connection and try again.");
            } finally {
              setBusy(false);
            }
          }}
        >
          <PasswordInput
            name="password"
            label="Your password"
            required
            autoFocus
            autoComplete="current-password"
            inputClassName="md:w-full"
          />
          {error && (
            <p role="alert" className="-mt-1 text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={busy}
              className="inline-flex h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong disabled:opacity-60 md:h-10"
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} aria-hidden />}
              <span>Confirm password</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setOpen(false)}
              className="h-11 cursor-pointer rounded-lg px-3 text-sm text-ink-3 hover:text-ink md:h-10"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
