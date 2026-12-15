"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import gsap from "gsap";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  MonitorCheck,
  MonitorOff,
  Package,
  Pin,
  Receipt,
  ShieldAlert,
  Siren,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { NegativeStockNotification } from "@/app/api/alerts/negative-stock/route";
import { FIGURES_HIDDEN } from "@/components/privacy";
import type { HazardAlarmMode } from "@/lib/store";
import { money, qty } from "@/lib/format";

export const TEST_NEG_STOCK_EVENT = "mkc:test-negative-stock-alert";
export const LIVE_NEG_STOCK_HAZARD_EVENT = "mkc:live-negative-stock-hazard";

const WATERMARK_KEY = "mkc_neg_stock_watermark";
const MAX_VISIBLE_TOASTS = 3;
const AUTO_DISMISS_MS = 15_000;
const SIREN_INTERVAL_MS = 2400;
const SIREN_MAX_CYCLES = 18; // Safety cap (~43s) if shop PC is unattended

interface ToastItem extends NegativeStockNotification {
  uid: string;
  sticky: boolean;
}

interface PollResponse {
  enabled: boolean;
  sound?: boolean;
  alarmMode?: HazardAlarmMode;
  browserNotification?: boolean;
  sticky?: boolean;
  intervalSeconds?: number;
  latestCode?: number;
  offline?: boolean;
  alerts?: NegativeStockNotification[];
}

/** Active Web Audio contexts tracked so clicking Silence stops sound instantaneously (0ms). */
const activeAudioContexts = new Set<AudioContext>();

function closeAllHazardAudio() {
  for (const ctx of activeAudioContexts) {
    activeAudioContexts.delete(ctx);
    ctx.close().catch(() => undefined);
  }
}

/**
 * Industrial two-tone hazard warning klaxon synthesized via Web Audio API.
 * Uses a low-pass filtered dual-oscillator sweep (680Hz <-> 960Hz) so it cuts through shop noise
 * cleanly without speaker harshness, clearly distinct from the gentle POS Live Sales chime.
 */
function playHazardKlaxon(mode: "siren" | "pulse") {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    activeAudioContexts.add(ctx);
    const now = ctx.currentTime;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(1950, now);
    filter.connect(ctx.destination);

    const horn = (freqA: number, freqB: number, start: number, duration: number, peak: number) => {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      osc1.type = "sawtooth";
      osc2.type = "triangle";

      osc1.frequency.setValueAtTime(freqA, start);
      osc1.frequency.linearRampToValueAtTime(freqB, start + duration * 0.55);
      osc1.frequency.linearRampToValueAtTime(freqA, start + duration);

      osc2.frequency.setValueAtTime(freqA * 1.5, start);
      osc2.frequency.linearRampToValueAtTime(freqB * 1.5, start + duration * 0.55);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.025);
      gain.gain.setValueAtTime(peak * 0.88, start + duration * 0.72);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(filter);

      osc1.start(start);
      osc2.start(start);
      osc1.stop(start + duration + 0.03);
      osc2.stop(start + duration + 0.03);
    };

    if (mode === "siren") {
      // Two unmistakable rising-falling industrial warning sweeps per siren cycle
      horn(680, 960, now, 0.52, 0.075);
      horn(680, 960, now + 0.66, 0.52, 0.075);
      window.setTimeout(() => {
        activeAudioContexts.delete(ctx);
        ctx.close().catch(() => undefined);
      }, 1450);
    } else {
      // Crisp 3-pulse hazard klaxon burst
      horn(880, 988, now, 0.16, 0.075);
      horn(659, 740, now + 0.2, 0.16, 0.07);
      horn(880, 1046, now + 0.42, 0.3, 0.08);
      window.setTimeout(() => {
        activeAudioContexts.delete(ctx);
        ctx.close().catch(() => undefined);
      }, 950);
    }
  } catch {
    // Ignore browser autoplay restrictions before first user gesture.
  }
}

/** Sends a native Windows / browser desktop notification when permission has been granted. */
function sendDesktopNotification(item: NegativeStockNotification, onNavigate?: (href: string) => void) {
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;
  try {
    const unit = item.unit ? ` ${item.unit}` : "";
    const title = item.preview
      ? `HAZARD ALARM TEST — ${item.itemName}`
      : `STOCK HAZARD: Negative Sale — ${item.itemName}`;
    const body = `Sold ${qty(item.soldQty)}${unit} on ${item.invoiceNo} (${item.counterType}) · Stock now ${qty(item.currentStock)}${unit}`;
    const n = new Notification(title, {
      body,
      tag: item.preview ? "mkc-neg-preview" : `mkc-neg-${item.key}`,
      requireInteraction: !item.preview,
    });
    n.onclick = () => {
      window.focus();
      if (!item.preview) {
        onNavigate?.(`/items/${item.itemCode}`);
      }
      n.close();
    };
  } catch {
    // Some browsers disallow Notification constructor inside certain contexts.
  }
}

function useFiguresHidden(initial: boolean): boolean {
  const [override, setOverride] = useState<{ base: boolean; value: boolean } | null>(null);
  useEffect(() => {
    const onToggle = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      if (typeof detail === "boolean") setOverride({ base: initial, value: detail });
    };
    window.addEventListener(FIGURES_HIDDEN, onToggle);
    return () => window.removeEventListener(FIGURES_HIDDEN, onToggle);
  }, [initial]);
  return override && override.base === initial ? override.value : initial;
}

function NegativeStockCard({
  item,
  privacyHidden,
  onDismiss,
}: {
  item: ToastItem;
  privacyHidden: boolean;
  onDismiss: (uid: string) => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);
  const remainingRef = useRef(AUTO_DISMISS_MS);
  const startedAtRef = useRef<number>(0);
  const closingRef = useRef(false);

  const dismissNow = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);
    const el = cardRef.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onDismiss(item.uid);
      return;
    }
    gsap.to(el, {
      x: 44,
      opacity: 0,
      scale: 0.96,
      duration: 0.24,
      ease: "power2.in",
      onComplete: () => onDismiss(item.uid),
    });
  }, [item.uid, onDismiss]);

  const startTimer = useCallback(
    (ms: number) => {
      if (item.sticky) return;
      if (timerRef.current) clearTimeout(timerRef.current);
      startedAtRef.current = Date.now();
      timerRef.current = window.setTimeout(dismissNow, ms);
    },
    [dismissNow, item.sticky],
  );

  useEffect(() => {
    const el = cardRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (el && !reduced) {
      gsap.fromTo(
        el,
        { x: 48, y: -12, opacity: 0, scale: 0.94 },
        { x: 0, y: 0, opacity: 1, scale: 1, duration: 0.5, ease: "back.out(1.25)", clearProps: "transform" },
      );
    }
    if (!item.sticky) startTimer(AUTO_DISMISS_MS);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [item.sticky, startTimer]);

  const hideMoney = privacyHidden || item.hidden || item.lineAmount === null;
  const unit = item.unit ? ` ${item.unit}` : "";

  return (
    <div
      ref={cardRef}
      role="alert"
      aria-live="assertive"
      onMouseEnter={() => {
        if (!item.sticky && timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
          remainingRef.current = Math.max(1500, remainingRef.current - (Date.now() - startedAtRef.current));
        }
      }}
      onMouseLeave={() => {
        if (!item.sticky && !closingRef.current) {
          startTimer(remainingRef.current);
        }
      }}
      className="nsn-toast pointer-events-auto"
    >
      <div className="hazard-stripe-bar h-1.5 w-full" aria-hidden />
      <div className="nsn-sheen" aria-hidden />

      <div className="relative z-10 flex flex-col gap-3 p-4">
        {/* Top Row: Hazard beacon + severity status + Dismiss */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[0.65rem] font-extrabold uppercase tracking-[0.14em] text-[#fde047]">
              <span className="dev-beacon text-[#ef4444]" aria-hidden />
              {item.preview ? "Hazard Alarm Test" : "Stock Hazard Alarm"}
            </span>
            <span
              className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[0.67rem] font-bold uppercase tracking-wide ${
                item.wasAlreadyNegative
                  ? "border-[#f87171]/55 bg-[#dc2626]/40 text-[#fee2e2]"
                  : "border-[#fbbf24]/55 bg-[#d97706]/35 text-[#fef3c7]"
              }`}
            >
              <AlertTriangle size={11} className="shrink-0" aria-hidden />
              <span>{item.wasAlreadyNegative ? "Critical · Already Negative" : "Warning · Below Zero"}</span>
            </span>
            {item.sticky && (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.08] px-2 py-0.5 text-[0.64rem] font-medium text-white/75"
                title="Pinned until acknowledged"
              >
                <Pin size={9} aria-hidden />
                Pinned
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={dismissNow}
            aria-label="Acknowledge and close hazard alert"
            className="-mr-1 -mt-1 grid size-9 shrink-0 place-items-center rounded-lg text-white/60 transition-colors hover:bg-white/10 hover:text-white lg:size-7"
          >
            <X size={14} aria-hidden />
          </button>
        </div>

        {/* Product Name & Deficit Plate */}
        <div className="nsn-plate rounded-xl px-3.5 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 text-[0.64rem] font-semibold uppercase tracking-[0.11em] text-[#fde68a]">
                <Package size={11} aria-hidden />
                Sold Under Negative Stock
              </div>
              <div className="mt-0.5 line-clamp-2 text-sm font-bold leading-snug text-white">
                {item.itemName}
              </div>
              {item.alias && (
                <div className="tnum mt-0.5 font-mono text-[0.7rem] text-white/60">Code {item.alias}</div>
              )}
            </div>

            <div className="shrink-0 border-l border-dashed border-white/15 pl-3 text-right">
              <div className="text-[0.62rem] font-bold uppercase tracking-[0.11em] text-[#fca5a5]">
                Stock Now
              </div>
              <div className="tnum mt-0.5 font-display text-[1.2rem] font-extrabold leading-tight text-[#fecaca]">
                {qty(item.currentStock)}
                <span className="ml-1 text-[0.68rem] font-semibold text-[#fca5a5]">{item.unit}</span>
              </div>
              <div className="tnum mt-0.5 text-[0.68rem] font-semibold text-[#fde68a]">
                Sold {qty(item.soldQty)}{unit}
              </div>
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 text-[0.72rem] text-white/80">
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
              <Receipt size={11} className="shrink-0 text-[#fbbf24]" aria-hidden />
              <span className="tnum font-mono font-semibold text-white">{item.invoiceNo}</span>
              <span className="truncate text-white/65">· {item.counterType}</span>
            </span>
            <span className="tnum shrink-0 text-[0.7rem] text-white/75">
              Before: <strong className="font-semibold text-white">{qty(item.stockBefore)}{unit}</strong>
              {!hideMoney && item.lineAmount !== null ? ` · LKR ${money(item.lineAmount)}` : ""}
            </span>
          </div>
        </div>

        {/* Footer: Customer + Quick Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="min-w-0 flex-1 truncate text-[#e5c9c6]">
            {item.party || "Walk-in customer"}
          </span>

          {item.preview ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-[0.72rem] font-semibold text-[#fde047]">
              <Sparkles size={12} aria-hidden />
              Hazard simulation
            </span>
          ) : (
            <div className="flex shrink-0 items-center gap-1.5">
              <Link
                href={`/items/${item.itemCode}`}
                onClick={dismissNow}
                className="inline-flex min-h-8 items-center gap-1 rounded-full border border-[#f87171]/45 bg-[#dc2626]/45 px-2.5 py-1 text-[0.72rem] font-semibold text-white transition-colors hover:bg-[#dc2626]/75"
              >
                Check stock
                <ArrowUpRight size={12} aria-hidden />
              </Link>
              <Link
                href={`/sales/${item.vchCode}`}
                onClick={dismissNow}
                className="inline-flex min-h-8 items-center gap-1 rounded-full border border-white/15 bg-white/[0.08] px-2.5 py-1 text-[0.72rem] font-semibold text-white/90 transition-colors hover:bg-white/15"
              >
                Bill
                <ArrowUpRight size={12} aria-hidden />
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Auto-dismiss hairline when not sticky */}
      {!item.sticky && (
        <div className="nsn-progress-track" aria-hidden>
          <div className="nsn-progress-bar" style={{ animationDuration: `${AUTO_DISMISS_MS}ms` }} />
        </div>
      )}
    </div>
  );
}

/**
 * Mounted once inside AppLayout.
 * Runs the real-time Negative Stock Hazard Warning Alarm System:
 * - Polls `/api/alerts/negative-stock` when enabled and permitted.
 * - Fires an industrial caution banner + continuous repeating siren (or single burst) + OS desktop toast.
 * - Broadcasts live hazard incidents to the Dashboard's Special Hazard Zone for immediate updates.
 */
export function NegativeStockNotifier({
  enabled,
  alarmMode,
  browserNotification,
  sticky,
  intervalSeconds,
  initialPrivacyHidden,
}: {
  enabled: boolean;
  alarmMode: HazardAlarmMode;
  browserNotification: boolean;
  sticky: boolean;
  intervalSeconds: number;
  initialPrivacyHidden: boolean;
}) {
  const router = useRouter();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [sirenRinging, setSirenRinging] = useState(false);
  const privacyHidden = useFiguresHidden(initialPrivacyHidden);
  const alarmModeRef = useRef<HazardAlarmMode>(alarmMode);
  const desktopRef = useRef(browserNotification);
  const stickyRef = useRef(sticky);
  const seenRef = useRef<Set<string>>(new Set());
  const watermarkRef = useRef<number | null>(null);
  const sirenTimerRef = useRef<number | null>(null);
  const sirenCyclesRef = useRef(0);
  const navigateToItem = useCallback((href: string) => router.push(href), [router]);

  useEffect(() => {
    alarmModeRef.current = alarmMode;
    desktopRef.current = browserNotification;
    stickyRef.current = sticky;
  }, [alarmMode, browserNotification, sticky]);

  const stopSiren = useCallback(() => {
    if (sirenTimerRef.current) {
      clearInterval(sirenTimerRef.current);
      sirenTimerRef.current = null;
    }
    sirenCyclesRef.current = 0;
    closeAllHazardAudio();
    setSirenRinging(false);
  }, []);

  const triggerAlarmAudio = useCallback(
    (forcedMode?: HazardAlarmMode) => {
      const mode = forcedMode ?? alarmModeRef.current;
      if (mode === "off") return;
      if (mode === "pulse") {
        playHazardKlaxon("pulse");
        return;
      }
      // Continuous repeating hazard siren until silenced or acknowledged (with safety cycle cap).
      stopSiren();
      playHazardKlaxon("siren");
      sirenCyclesRef.current = 1;
      setSirenRinging(true);
      sirenTimerRef.current = window.setInterval(() => {
        sirenCyclesRef.current += 1;
        if (sirenCyclesRef.current > SIREN_MAX_CYCLES) {
          stopSiren();
          return;
        }
        playHazardKlaxon("siren");
      }, SIREN_INTERVAL_MS);
    },
    [stopSiren],
  );

  // Ensure siren stops automatically when component unmounts or all toasts are dismissed.
  useEffect(() => () => stopSiren(), [stopSiren]);

  const dismiss = useCallback(
    (uid: string) => {
      setToasts((prev) => {
        const next = prev.filter((t) => t.uid !== uid);
        if (next.length === 0) stopSiren();
        return next;
      });
    },
    [stopSiren],
  );

  const dismissAll = useCallback(() => {
    stopSiren();
    setToasts([]);
  }, [stopSiren]);

  const pushToasts = useCallback(
    (alerts: NegativeStockNotification[], playAudio: boolean, pushDesktop: boolean, forceMode?: HazardAlarmMode) => {
      if (!alerts.length) return;
      if (playAudio) triggerAlarmAudio(forceMode);
      if (pushDesktop && desktopRef.current) {
        for (const a of alerts.slice(-2)) sendDesktopNotification(a, navigateToItem);
      }

      const now = Date.now();
      const incoming: ToastItem[] = alerts.map((a, idx) => ({
        ...a,
        uid: `${a.key}-${now}-${idx}`,
        sticky: a.preview ? (forceMode ?? alarmModeRef.current) === "siren" : stickyRef.current,
      }));

      setToasts((prev) => [...prev, ...incoming].slice(-MAX_VISIBLE_TOASTS));
    },
    [navigateToItem, triggerAlarmAudio],
  );

  // Always listen for Settings/Dashboard hazard alarm simulation tests.
  useEffect(() => {
    const onTest = (e: Event) => {
      const sample = (e as CustomEvent<NegativeStockNotification>).detail;
      if (!sample) return;
      const mode: HazardAlarmMode = alarmModeRef.current === "off" ? "pulse" : alarmModeRef.current;
      if (desktopRef.current) sendDesktopNotification(sample, navigateToItem);
      pushToasts([sample], true, false, mode);
    };
    window.addEventListener(TEST_NEG_STOCK_EVENT, onTest);
    return () => window.removeEventListener(TEST_NEG_STOCK_EVENT, onTest);
  }, [navigateToItem, pushToasts]);

  // Live BUSY negative-stock sale polling loop.
  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let timer: number | null = null;
    const baseMs = Math.max(10, Math.min(60, intervalSeconds || 15)) * 1000;
    let backoffMs = baseMs;

    try {
      const stored = window.sessionStorage.getItem(WATERMARK_KEY);
      if (stored && /^\d+$/.test(stored)) {
        watermarkRef.current = Number(stored);
      }
    } catch {
      // sessionStorage may be unavailable in strict privacy modes
    }

    const saveWatermark = (code: number) => {
      watermarkRef.current = code;
      try {
        window.sessionStorage.setItem(WATERMARK_KEY, String(code));
      } catch {
        // ignore
      }
    };

    const schedule = (delayMs: number) => {
      if (cancelled) return;
      if (timer) clearTimeout(timer);
      timer = window.setTimeout(tick, delayMs);
    };

    const tick = async () => {
      if (cancelled) return;
      const canNotifyInBackground =
        desktopRef.current && typeof Notification !== "undefined" && Notification.permission === "granted";
      if (document.hidden && !canNotifyInBackground) {
        schedule(baseMs);
        return;
      }

      try {
        const after = watermarkRef.current;
        const url =
          after !== null ? `/api/alerts/negative-stock?after=${after}` : "/api/alerts/negative-stock";
        const res = await fetch(url, { cache: "no-store", credentials: "same-origin" });

        if (res.status === 401 || res.status === 403 || res.status === 503) {
          schedule(Math.max(baseMs * 3, 45_000));
          return;
        }
        if (!res.ok) {
          backoffMs = Math.min(90_000, backoffMs * 2);
          schedule(backoffMs);
          return;
        }

        const data = (await res.json()) as PollResponse;
        if (!data.enabled) return;

        if (data.alarmMode === "siren" || data.alarmMode === "pulse" || data.alarmMode === "off") {
          alarmModeRef.current = data.alarmMode;
        }
        if (typeof data.browserNotification === "boolean") desktopRef.current = data.browserNotification;
        if (typeof data.sticky === "boolean") stickyRef.current = data.sticky;

        if (data.offline) {
          backoffMs = Math.min(90_000, backoffMs * 2);
          schedule(backoffMs);
          return;
        }

        const nextIntervalMs =
          typeof data.intervalSeconds === "number" && data.intervalSeconds >= 10 && data.intervalSeconds <= 60
            ? data.intervalSeconds * 1000
            : baseMs;
        backoffMs = nextIntervalMs;

        if (typeof data.latestCode === "number" && Number.isSafeInteger(data.latestCode)) {
          if (after === null || data.latestCode !== after) {
            saveWatermark(data.latestCode);
          }
        }

        if (Array.isArray(data.alerts) && data.alerts.length > 0) {
          const fresh = data.alerts.filter((a) => !seenRef.current.has(a.key));
          for (const a of fresh) seenRef.current.add(a.key);
          if (seenRef.current.size > 300) {
            seenRef.current = new Set([...seenRef.current].slice(-150));
          }
          if (fresh.length > 0) {
            pushToasts(fresh, true, true);
            window.dispatchEvent(new CustomEvent<NegativeStockNotification[]>(LIVE_NEG_STOCK_HAZARD_EVENT, { detail: fresh }));
            if (window.location.pathname === "/dashboard") {
              router.refresh();
            }
          }
        }

        schedule(nextIntervalMs);
      } catch {
        backoffMs = Math.min(90_000, backoffMs * 2);
        schedule(backoffMs);
      }
    };

    const onVisible = () => {
      if (!document.hidden && !cancelled) {
        schedule(600);
      }
    };

    document.addEventListener("visibilitychange", onVisible);
    schedule(2400);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, intervalSeconds, pushToasts, router]);

  if (!toasts.length) return null;

  return (
    <div
      data-public
      aria-label="Negative stock hazard alarm"
      className="no-print pointer-events-none fixed inset-x-3 top-[calc(4rem+env(safe-area-inset-top))] z-[60] flex max-h-[calc(100dvh-9.75rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] flex-col gap-2.5 overflow-hidden sm:left-auto sm:right-4 sm:w-[26rem] lg:right-5 lg:top-[4.5rem] lg:max-h-[calc(100dvh-6rem)] lg:overflow-visible"
    >
      {/* Active Industrial Hazard Alarm Command Header */}
      <div className="hazard-alarm-bar pointer-events-auto overflow-hidden rounded-2xl">
        <div className="hazard-stripe-bar h-2 w-full" aria-hidden />
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-[#dc2626] text-[#fef08a] shadow-sm">
              <Siren size={15} className={sirenRinging ? "animate-pulse" : ""} aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="text-[0.68rem] font-extrabold uppercase tracking-[0.14em] text-[#fde047]">
                Hazard Alarm · {toasts.length} active
              </div>
              <div className="truncate text-[0.68rem] text-[#fecaca]">
                {sirenRinging ? "Siren sounding — acknowledge or silence" : "Negative-stock sale detected"}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {sirenRinging && (
              <button
                type="button"
                onClick={stopSiren}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#fde047]/60 bg-[#f59e0b] px-2.5 text-[0.72rem] font-extrabold text-[#1c1008] shadow-xs transition-colors hover:bg-[#fbbf24]"
              >
                <VolumeX size={13} aria-hidden />
                Silence
              </button>
            )}
            <Link
              href="/dashboard#stock-hazard"
              onClick={stopSiren}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 text-[0.72rem] font-semibold text-white transition-colors hover:bg-white/20"
              title="Open Dashboard Stock Hazard Zone"
            >
              <ShieldAlert size={13} aria-hidden />
              Zone
            </Link>
            <button
              type="button"
              onClick={dismissAll}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#f87171]/45 bg-[#b42318]/80 px-2.5 text-[0.72rem] font-semibold text-white transition-colors hover:bg-[#dc2626]"
            >
              <Check size={13} aria-hidden />
              Ack
            </button>
          </div>
        </div>
      </div>

      {toasts.map((t) => (
        <NegativeStockCard key={t.uid} item={t} privacyHidden={privacyHidden} onDismiss={dismiss} />
      ))}
    </div>
  );
}

const PREVIEW_SAMPLES: Omit<NegativeStockNotification, "detectedAt">[] = [
  {
    key: "preview-1",
    vchCode: 999101,
    srNo: 1,
    invoiceNo: "C1-04839",
    counterType: "POS COUNTER 1",
    party: "Walk-in Customer",
    itemCode: 1264,
    itemName: "UREA BAUR - 50KG",
    alias: "1264",
    unit: "BAG",
    soldQty: 5,
    currentStock: -3,
    stockBefore: 2,
    wasAlreadyNegative: false,
    lineAmount: 67500,
    hidden: false,
    preview: true,
  },
  {
    key: "preview-2",
    vchCode: 999102,
    srNo: 2,
    invoiceNo: "W-01308",
    counterType: "WHOLESALE",
    party: "Gunathilaka Agro Stores",
    itemCode: 2045,
    itemName: "ROUNDUP GLYPHOSATE 1L",
    alias: "2045",
    unit: "BTL",
    soldQty: 12,
    currentStock: -18,
    stockBefore: -6,
    wasAlreadyNegative: true,
    lineAmount: 39600,
    hidden: false,
    preview: true,
  },
];

/** Button used on Settings > Alerts & limits and Dashboard Hazard Zone to test the hazard warning alarm live. */
export function NegativeStockPreviewButton({
  compact = false,
  onTriggered,
}: {
  compact?: boolean;
  onTriggered?: () => void;
}) {
  const indexRef = useRef(0);

  const triggerPreview = () => {
    const sample = PREVIEW_SAMPLES[indexRef.current % PREVIEW_SAMPLES.length];
    indexRef.current += 1;
    onTriggered?.();
    window.dispatchEvent(
      new CustomEvent<NegativeStockNotification>(TEST_NEG_STOCK_EVENT, {
        detail: { ...sample, detectedAt: new Date().toISOString() },
      }),
    );
  };

  if (compact) {
    return (
      <button
        type="button"
        onClick={triggerPreview}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-500/25 dark:border-amber-400/35 dark:bg-amber-400/15 dark:text-amber-200 dark:hover:bg-amber-400/25"
      >
        <Siren size={13} aria-hidden />
        Test alarm
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={triggerPreview}
      className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-danger/45 bg-danger-soft/70 px-3.5 text-sm font-semibold text-danger transition-colors hover:border-danger hover:bg-danger hover:text-white sm:w-auto md:h-9 md:rounded-md md:text-xs"
    >
      <Siren size={14} aria-hidden />
      Trigger hazard alarm test
      <Volume2 size={13} className="opacity-75" aria-hidden />
    </button>
  );
}

const NOTIF_PERM_EVENT = "mkc:notif-permission-changed";
type DesktopPermState = "unknown" | "unsupported" | NotificationPermission;

function subscribeNotifPerm(cb: () => void) {
  window.addEventListener(NOTIF_PERM_EVENT, cb);
  window.addEventListener("focus", cb);
  return () => {
    window.removeEventListener(NOTIF_PERM_EVENT, cb);
    window.removeEventListener("focus", cb);
  };
}

function readNotifPerm(): DesktopPermState {
  if (typeof window === "undefined" || typeof Notification === "undefined") return "unsupported";
  if (!window.isSecureContext) return "unsupported";
  return Notification.permission;
}

function readServerNotifPerm(): DesktopPermState {
  return "unknown";
}

/** Interactive helper in Settings to check/request native browser desktop notification permission. */
export function DesktopNotificationPermissionButton() {
  const status = useSyncExternalStore(subscribeNotifPerm, readNotifPerm, readServerNotifPerm);

  const request = async () => {
    if (typeof Notification === "undefined") return;
    try {
      await Notification.requestPermission();
    } catch {
      // Ignore permission dialog cancellation
    } finally {
      window.dispatchEvent(new Event(NOTIF_PERM_EVENT));
    }
  };

  if (status === "unknown") return null;

  if (status === "unsupported") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-canvas px-2.5 py-1.5 text-xs text-ink-3">
        <MonitorOff size={13} className="shrink-0" aria-hidden />
        <span>Windows notifications require HTTPS or localhost (in-app popups still work).</span>
      </span>
    );
  }

  if (status === "granted") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-brand/30 bg-brand-soft/60 px-2.5 py-1.5 text-xs font-semibold text-brand-strong">
        <Check size={13} className="shrink-0" aria-hidden />
        <span>Windows notifications allowed on this browser</span>
      </span>
    );
  }

  if (status === "denied") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-danger/30 bg-danger-soft/60 px-2.5 py-1.5 text-xs font-medium text-danger">
        <MonitorOff size={13} className="shrink-0" aria-hidden />
        <span>
          Notifications blocked — click the lock / tune icon in your browser address bar → Notifications → Allow (in-app popups still work).
        </span>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={request}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rule bg-surface px-3 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:bg-brand-soft/45 hover:text-brand-strong"
    >
      <MonitorCheck size={14} className="shrink-0" aria-hidden />
      Allow Windows notifications on this device
    </button>
  );
}
