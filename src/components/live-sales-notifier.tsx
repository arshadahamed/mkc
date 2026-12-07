"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ArrowUpRight, BellRing, Building2, EyeOff, Receipt, Sparkles, Store, Volume2, X } from "lucide-react";
import type { LiveSaleNotification } from "@/app/api/sales/live/route";
import { money } from "@/lib/format";
import { FIGURES_HIDDEN, useFiguresHidden } from "@/components/privacy";

export const TEST_LIVE_SALE_EVENT = "mkc:test-live-sale";

const WATERMARK_KEY = "mkc_live_sale_watermark";
const WATERMARK_MAX_AGE_MS = 2 * 60_000;
const MAX_VISIBLE = 3;
const AUTO_DISMISS_MS = 10_000;

interface ToastItem extends LiveSaleNotification {
  uid: string;
  moreCount?: number;
}

/**
 * Synthesizes a subtle, pleasant two-note POS chime via Web Audio API (no external audio assets).
 * Gracefully no-ops if the browser hasn't unlocked audio or AudioContext is unavailable.
 */
function playSaleChime(channel: "counter" | "dealer") {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;
    const notes = channel === "dealer" ? [587.33, 880] : [659.25, 987.77]; // D5->A5 (warm) or E5->B5 (bright)
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.085);

      gain.gain.setValueAtTime(0.0001, now + idx * 0.085);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.085 + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.085 + 0.32);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.085);
      osc.stop(now + idx * 0.085 + 0.35);
    });
    window.setTimeout(() => {
      ctx.close().catch(() => undefined);
    }, 650);
  } catch {
    // Audio playback is best-effort only.
  }
}

function LiveSaleCard({
  item,
  privacyHidden,
  onDismiss,
}: {
  item: ToastItem;
  privacyHidden: boolean;
  onDismiss: (uid: string) => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAtRef = useRef<number>(0);
  const remainingRef = useRef<number>(AUTO_DISMISS_MS);
  const hoveredRef = useRef(false);
  const focusedRef = useRef(false);
  const dismissingRef = useRef(false);

  const dismissNow = useCallback(() => {
    if (dismissingRef.current) return;
    dismissingRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);

    const el = cardRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!el || reduced) {
      onDismiss(item.uid);
      return;
    }
    gsap.to(el, {
      x: 24,
      opacity: 0,
      scale: 0.96,
      duration: 0.22,
      ease: "power2.in",
      onComplete: () => onDismiss(item.uid),
    });
  }, [item.uid, onDismiss]);

  const startTimer = useCallback(() => {
    if (hoveredRef.current || focusedRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    startedAtRef.current = Date.now();
    timerRef.current = setTimeout(dismissNow, Math.max(400, remainingRef.current));
  }, [dismissNow]);

  const pauseTimer = useCallback(() => {
    if (!timerRef.current) return;
    clearTimeout(timerRef.current);
    timerRef.current = null;
    const elapsed = Date.now() - startedAtRef.current;
    remainingRef.current = Math.max(800, remainingRef.current - elapsed);
  }, []);

  useEffect(() => {
    const el = cardRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (el && !reduced) {
      gsap.fromTo(
        el,
        { y: 18, opacity: 0, scale: 0.95 },
        { y: 0, opacity: 1, scale: 1, duration: 0.44, ease: "back.out(1.25)", clearProps: "transform" },
      );
    }
    startTimer();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [startTimer]);

  const isDealer = item.channel === "dealer";
  const hideMoney = privacyHidden || item.hidden || item.amount === null;
  const ChannelIcon = isDealer ? Building2 : Store;

  return (
    <div
      ref={cardRef}
      role="status"
      aria-live="polite"
      data-channel={item.channel}
      onPointerEnter={() => {
        hoveredRef.current = true;
        pauseTimer();
      }}
      onPointerLeave={() => {
        hoveredRef.current = false;
        startTimer();
      }}
      onFocus={() => {
        focusedRef.current = true;
        pauseTimer();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          focusedRef.current = false;
          startTimer();
        }
      }}
      className="lsn-toast pointer-events-auto"
    >
      <div className="lsn-rim" aria-hidden />
      <div className="lsn-sheen" aria-hidden />

      <div className="relative z-10 flex flex-col gap-3 p-4">
        {/* Top Row: Live beacon + Counter Type pill + Dismiss */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[0.65rem] font-bold uppercase tracking-[0.14em] text-[#a9d986]">
              <span className={`dev-beacon ${isDealer ? "text-[#ffbe6b]" : "text-[#7fe0a5]"}`} aria-hidden />
              {item.preview ? "Live Preview" : "New Sale"}
            </span>
            <span
              className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.72rem] font-semibold ${
                isDealer
                  ? "border-[#ffbe6b]/35 bg-[#e07b12]/20 text-[#ffe0b2]"
                  : "border-[#7fe0a5]/30 bg-[#1f6b47]/35 text-[#dcfce7]"
              }`}
            >
              <ChannelIcon size={12} className="shrink-0" aria-hidden />
              <span className="truncate">{item.counterType}</span>
            </span>
            {item.highValue && !hideMoney && (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#fde68a]/45 bg-[#eab308]/25 px-2 py-0.5 text-[0.65rem] font-bold uppercase tracking-wider text-[#fef08a]">
                <Sparkles size={10} aria-hidden />
                High value
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={dismissNow}
            aria-label="Dismiss sale notification"
            className="-mr-1 -mt-1 grid size-9 shrink-0 place-items-center rounded-lg text-white/55 transition-colors hover:bg-white/10 hover:text-white lg:size-7"
          >
            <X size={14} aria-hidden />
          </button>
        </div>

        {/* Receipt Plate: Invoice Number + Total Amount */}
        <div className="lsn-plate grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-3.5 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-[0.65rem] font-semibold uppercase tracking-[0.11em] text-[#9bb3ab]">
              <Receipt size={11} aria-hidden />
              Invoice No
            </div>
            <div className="tnum mt-0.5 truncate font-mono text-[0.95rem] font-bold tracking-wider text-white">
              {item.invoiceNo}
            </div>
            <div className="mt-0.5 truncate text-[0.7rem] text-[#9bb3ab]">
              {isDealer ? "Dealer / Wholesale" : "POS Counter"}
              {item.lines > 0 ? ` · ${item.lines} item${item.lines === 1 ? "" : "s"}` : ""}
            </div>
          </div>

          <div className="border-l border-dashed border-white/15 pl-3.5 text-right">
            <div className="text-[0.65rem] font-semibold uppercase tracking-[0.11em] text-[#9bb3ab]">Total Amount</div>
            {hideMoney ? (
              <div
                className="mt-1 inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-white/10 px-2 py-0.5 text-xs font-semibold text-[#ffe0b2]"
                title={privacyHidden ? "Hidden while privacy mode (Ctrl+Shift+H) is active" : undefined}
              >
                <EyeOff size={12} aria-hidden />
                Hidden
              </div>
            ) : (
              <div className="tnum mt-0.5 font-display text-[1.15rem] font-bold leading-tight tracking-tight text-white">
                <span className="mr-1 text-[0.72rem] font-semibold text-[#a9d986]">LKR</span>
                {money(item.amount)}
              </div>
            )}
            {item.payment && !hideMoney && (
              <div className="mt-0.5 text-[0.7rem] font-medium text-[#c5dbd3]">{item.payment}</div>
            )}
          </div>
        </div>

        {/* Footer: Customer + Open Bill Action */}
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="min-w-0 truncate text-[#b8cbc5]">
            {item.party || "Walk-in customer"}
            {item.moreCount ? ` · +${item.moreCount} more` : ""}
          </span>

          {item.preview ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-[0.72rem] font-medium text-[#a9d986]">
              <Sparkles size={12} aria-hidden />
              Sample bill
            </span>
          ) : (
            <Link
              href={`/sales/${item.vchCode}`}
              onClick={dismissNow}
              className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-white/15 bg-white/[0.08] px-3 py-1 text-[0.72rem] font-semibold text-white transition-colors hover:border-[#7fe0a5]/45 hover:bg-[#1f6b47]/45 lg:min-h-0 lg:px-2.5"
            >
              View bill
              <ArrowUpRight size={12} aria-hidden />
            </Link>
          )}
        </div>
      </div>

      {/* Auto-dismiss hairline progress bar (pauses on hover/focus via CSS) */}
      <div className="lsn-progress-track" aria-hidden>
        <div className="lsn-progress-bar" style={{ animationDuration: `${AUTO_DISMISS_MS}ms` }} />
      </div>
    </div>
  );
}

/**
 * Mounted once inside AppLayout.
 * Polls `/api/sales/live` when enabled and allowed, and listens for Settings preview tests.
 */
export function LiveSalesNotifier({
  enabled,
  sound,
  intervalSeconds,
  initialPrivacyHidden,
}: {
  enabled: boolean;
  sound: boolean;
  intervalSeconds: number;
  initialPrivacyHidden: boolean;
}) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const privacyHidden = useFiguresHidden(initialPrivacyHidden);
  const soundRef = useRef(sound);
  const seenRef = useRef<Set<number>>(new Set());
  const watermarkRef = useRef<number | null>(null);

  useEffect(() => {
    soundRef.current = sound;
  }, [sound]);

  // If user activates privacy mode (Ctrl+Shift+H), immediately strip numeric amounts from any open toasts.
  useEffect(() => {
    const onHide = () => {
      setToasts((prev) => (prev.length ? prev.map((t) => ({ ...t, amount: null, hidden: true, payment: null })) : prev));
    };
    window.addEventListener(FIGURES_HIDDEN, onHide);
    return () => window.removeEventListener(FIGURES_HIDDEN, onHide);
  }, []);

  const pushToasts = useCallback((items: LiveSaleNotification[], moreCount = 0, playSound = true) => {
    if (!items.length) return;
    const nextItems: ToastItem[] = items.map((s, idx) => ({
      ...s,
      uid: `${s.vchCode}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      moreCount: idx === items.length - 1 && moreCount > 0 ? moreCount : undefined,
    }));
    setToasts((prev) => [...prev, ...nextItems].slice(-MAX_VISIBLE));
    if (playSound && soundRef.current) {
      playSaleChime(items[items.length - 1].channel);
    }
  }, []);

  const dismiss = useCallback((uid: string) => {
    setToasts((prev) => prev.filter((t) => t.uid !== uid));
  }, []);

  // Preview listener (always active so Settings > Preview popup works even while toggled off).
  useEffect(() => {
    const onTest = (e: Event) => {
      const detail = (e as CustomEvent<LiveSaleNotification>).detail;
      if (!detail) return;
      pushToasts([{ ...detail, preview: true }], 0, true);
    };
    window.addEventListener(TEST_LIVE_SALE_EVENT, onTest);
    return () => window.removeEventListener(TEST_LIVE_SALE_EVENT, onTest);
  }, [pushToasts]);

  // Live polling loop against /api/sales/live.
  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let backoffMs = Math.max(5, intervalSeconds) * 1000;
    const baseMs = Math.max(5, intervalSeconds) * 1000;

    // Restore recent tab watermark across in-app navigation (expires after 2 min to avoid replaying stale bills).
    if (watermarkRef.current === null) {
      try {
        const stored = window.sessionStorage.getItem(WATERMARK_KEY);
        if (stored) {
          const parsed = JSON.parse(stored) as { code?: unknown; at?: unknown };
          if (
            typeof parsed.code === "number" &&
            Number.isSafeInteger(parsed.code) &&
            typeof parsed.at === "number" &&
            Date.now() - parsed.at <= WATERMARK_MAX_AGE_MS
          ) {
            watermarkRef.current = parsed.code;
          }
        }
      } catch {
        // sessionStorage unavailable or legacy format
      }
    }

    const saveWatermark = (code: number) => {
      watermarkRef.current = code;
      try {
        window.sessionStorage.setItem(WATERMARK_KEY, JSON.stringify({ code, at: Date.now() }));
      } catch {
        // ignore storage quota/privacy restrictions
      }
    };

    const schedule = (ms: number) => {
      if (cancelled) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(poll, ms);
    };

    const poll = async () => {
      if (cancelled) return;
      if (document.hidden) {
        schedule(baseMs);
        return;
      }

      const after = watermarkRef.current;
      const url = after !== null ? `/api/sales/live?after=${after}` : "/api/sales/live";

      try {
        const res = await fetch(url, { cache: "no-store", credentials: "same-origin", redirect: "manual" });
        if (cancelled) return;

        // Session expired (proxy redirected to /login), permission revoked, or feature turned off — stop quietly.
        if (res.type === "opaqueredirect" || res.redirected || res.status === 401 || res.status === 403) return;
        if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) {
          backoffMs = Math.min(60_000, backoffMs * 2);
          schedule(backoffMs);
          return;
        }

        const data = (await res.json()) as {
          enabled?: boolean;
          sound?: boolean;
          intervalSeconds?: number;
          latestCode?: number;
          moreCount?: number;
          offline?: boolean;
          sales?: LiveSaleNotification[];
        };
        if (cancelled) return;

        if (data.enabled === false) return;
        if (typeof data.sound === "boolean") soundRef.current = data.sound;

        if (data.offline) {
          backoffMs = Math.min(60_000, backoffMs * 2);
          schedule(backoffMs);
          return;
        }

        const nextIntervalMs =
          typeof data.intervalSeconds === "number" && data.intervalSeconds >= 5 && data.intervalSeconds <= 60
            ? data.intervalSeconds * 1000
            : baseMs;
        backoffMs = nextIntervalMs;

        if (typeof data.latestCode === "number" && Number.isSafeInteger(data.latestCode)) {
          // Baseline initialization or DB restore rollback
          if (after === null || data.latestCode < after) {
            saveWatermark(data.latestCode);
          } else if (data.latestCode > after) {
            saveWatermark(data.latestCode);
          }
        }

        if (Array.isArray(data.sales) && data.sales.length > 0) {
          const fresh = data.sales.filter((s) => !seenRef.current.has(s.vchCode));
          for (const s of fresh) seenRef.current.add(s.vchCode);
          if (seenRef.current.size > 200) {
            seenRef.current = new Set([...seenRef.current].slice(-100));
          }
          if (fresh.length > 0) {
            pushToasts(fresh, data.moreCount ?? 0, true);
            window.dispatchEvent(new CustomEvent<LiveSaleNotification[]>("mkc:live-sale-arrived", { detail: fresh }));
          }
        }

        schedule(nextIntervalMs);
      } catch {
        backoffMs = Math.min(60_000, backoffMs * 2);
        schedule(backoffMs);
      }
    };

    const onVisible = () => {
      if (!document.hidden && !cancelled) {
        schedule(450);
      }
    };

    document.addEventListener("visibilitychange", onVisible);
    // Initial check after a short mount settle so initial page render stays uncontended.
    schedule(1200);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, intervalSeconds, pushToasts]);

  if (!toasts.length) return null;

  return (
    <div
      data-public
      aria-label="Live sales notifications"
      className="no-print pointer-events-none fixed inset-x-3 top-[calc(4rem+env(safe-area-inset-top))] z-50 flex max-h-[calc(100dvh-9.75rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] flex-col gap-2.5 overflow-hidden sm:left-auto sm:right-4 sm:w-[23.5rem] lg:bottom-5 lg:right-5 lg:top-auto lg:max-h-none lg:overflow-visible"
    >
      {toasts.map((t) => (
        <LiveSaleCard key={t.uid} item={t} privacyHidden={privacyHidden} onDismiss={dismiss} />
      ))}
    </div>
  );
}

const PREVIEW_SAMPLES: Omit<LiveSaleNotification, "detectedAt">[] = [
  {
    vchCode: 999001,
    invoiceNo: "C1-04821",
    counterType: "POS COUNTER 1",
    channel: "counter",
    amount: 18450,
    hidden: false,
    payment: "Cash",
    party: "Walk-in Customer",
    lines: 5,
    preview: true,
  },
  {
    vchCode: 999002,
    invoiceNo: "W-01294",
    counterType: "WHOLESALE",
    channel: "dealer",
    amount: 142800,
    hidden: false,
    payment: "Credit",
    party: "Gunathilaka Agro Stores",
    lines: 14,
    preview: true,
  },
];

/** Button used on Settings > Alerts & limits so admins can test the live sale popup instantly. */
export function LiveSalePreviewButton() {
  const indexRef = useRef(0);

  const triggerPreview = () => {
    const sample = PREVIEW_SAMPLES[indexRef.current % PREVIEW_SAMPLES.length];
    indexRef.current += 1;
    window.dispatchEvent(
      new CustomEvent<LiveSaleNotification>(TEST_LIVE_SALE_EVENT, {
        detail: { ...sample, detectedAt: new Date().toISOString() },
      }),
    );
  };

  return (
    <button
      type="button"
      onClick={triggerPreview}
      className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-rule bg-surface px-3.5 text-sm font-semibold text-ink-2 transition-colors hover:border-brand hover:bg-brand-soft/45 hover:text-brand-strong sm:w-auto md:h-9 md:rounded-md md:text-xs"
    >
      <BellRing size={14} aria-hidden />
      Preview live popup
      <Volume2 size={13} className="opacity-60" aria-hidden />
    </button>
  );
}
