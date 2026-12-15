"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import gsap from "gsap";
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  Check,
  EyeOff,
  Layers,
  Monitor,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import type { LiveSaleNotification } from "@/app/api/sales/live/route";
import { money } from "@/lib/format";
import { claimUnseenSaleIds, computeSaleBalance } from "@/lib/live-sale-math";
import { FIGURES_HIDDEN, useFiguresHidden } from "@/components/privacy";

export const TEST_LIVE_SALE_EVENT = "mkc:test-live-sale";

const SESSION_WATERMARK_KEY = "mkc_live_sale_watermark";
const SHARED_WATERMARK_KEY = "mkc_live_sale_watermark_shared_v1";
const LEDGER_STORAGE_KEY = "mkc_live_sale_ledger_v1";
const LEASE_STORAGE_KEY = "mkc_live_sale_lease_v1";
const FOCUS_STORAGE_KEY = "mkc_live_sale_focus_v1";
const BROADCAST_CHANNEL_NAME = "mkc_live_sales_bus_v1";

/** Reuse watermark across refreshes/reconnects within 90s; cold app launches re-baseline to avoid old-sale spam. */
const WATERMARK_FRESH_MS = 90_000;
const FOCUS_FRESH_MS = 4_500;
const MAX_VISIBLE = 3;
const AUTO_DISMISS_MS = 8_000;

interface ToastItem extends LiveSaleNotification {
  uid: string;
}

interface ToastQueueState {
  /** At most 3 items, ordered newest first (index 0 = top card). */
  visible: ToastItem[];
  /** Overflow FIFO queue waiting for a visible slot to open. */
  queue: ToastItem[];
}

type BroadcastPayload =
  | { type: "sales-claimed"; tabId: string; sales: LiveSaleNotification[]; latestCode: number }
  | { type: "watermark"; tabId: string; latestCode: number };

function formatInvoiceTag(invoiceNo: string): string {
  const clean = invoiceNo.trim();
  if (!clean) return "#—";
  return clean.startsWith("#") ? clean : `#${clean}`;
}

/**
 * Synthesizes a subtle two-note POS chime via Web Audio API (no external audio assets).
 * Only called when the user explicitly turns Sound ON in Settings.
 */
function playSaleChime(channel: "counter" | "dealer") {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;
    const notes = channel === "dealer" ? [587.33, 880] : [659.25, 987.77];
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

function readAlertedLedger(): number[] {
  try {
    const raw = window.localStorage.getItem(LEDGER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0)
      : [];
  } catch {
    return [];
  }
}

function writeAlertedLedger(ids: number[]) {
  try {
    window.localStorage.setItem(LEDGER_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage quota / private mode
  }
}

function readFreshWatermark(): number | null {
  const now = Date.now();
  for (const [storage, key] of [
    [typeof window !== "undefined" ? window.localStorage : null, SHARED_WATERMARK_KEY],
    [typeof window !== "undefined" ? window.sessionStorage : null, SESSION_WATERMARK_KEY],
  ] as const) {
    if (!storage) continue;
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { code?: unknown; at?: unknown };
      if (
        typeof parsed.code === "number" &&
        Number.isSafeInteger(parsed.code) &&
        parsed.code >= 0 &&
        typeof parsed.at === "number" &&
        now - parsed.at <= WATERMARK_FRESH_MS
      ) {
        return parsed.code;
      }
    } catch {
      // ignore malformed storage entry
    }
  }
  return null;
}

function persistWatermark(code: number) {
  const payload = JSON.stringify({ code, at: Date.now() });
  try {
    window.sessionStorage.setItem(SESSION_WATERMARK_KEY, payload);
  } catch {
    // ignore
  }
  try {
    window.localStorage.setItem(SHARED_WATERMARK_KEY, payload);
  } catch {
    // ignore
  }
}

function isThisTabFocused(): boolean {
  if (typeof document === "undefined") return false;
  return !document.hidden && document.hasFocus();
}

function isAnyAppTabFocused(): boolean {
  if (isThisTabFocused()) return true;
  try {
    const raw = window.localStorage.getItem(FOCUS_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { at?: unknown };
    return typeof parsed.at === "number" && Date.now() - parsed.at <= FOCUS_FRESH_MS;
  } catch {
    return false;
  }
}

function claimPollerLease(tabId: string, leaseMs: number): boolean {
  const now = Date.now();
  try {
    const raw = window.localStorage.getItem(LEASE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { tabId?: unknown; expiresAt?: unknown };
      if (
        typeof parsed.tabId === "string" &&
        parsed.tabId !== tabId &&
        typeof parsed.expiresAt === "number" &&
        parsed.expiresAt > now &&
        // A focused tab is allowed to take over from a background tab for responsive polling.
        !isThisTabFocused()
      ) {
        return false;
      }
    }
    window.localStorage.setItem(
      LEASE_STORAGE_KEY,
      JSON.stringify({ tabId, expiresAt: now + leaseMs }),
    );
    return true;
  } catch {
    return true;
  }
}

/**
 * Dispatches a native Windows / OS desktop notification using the Service Worker
 * Notification API (with fallback to the Window Notification constructor).
 */
async function sendWindowsSaleNotification(
  sale: LiveSaleNotification,
  privacyHidden: boolean,
  onNavigate: (href: string) => void,
) {
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;

  const tagNo = formatInvoiceTag(sale.invoiceNo);
  const title = `New sale ${tagNo}`;
  const hideMoney =
    privacyHidden || sale.hidden || sale.total === null || sale.tendered === null || sale.balance === null;
  const body = hideMoney
    ? `${sale.payment || "Sale"} · Click to view sale`
    : `Tendered ${money(sale.tendered)} · ${sale.balanceLabel} ${money(sale.balance)}`;
  const url = sale.preview ? "/sales" : `/sales/${sale.vchCode}`;
  const tag = sale.preview ? `mkc-sale-preview-${sale.vchCode}-${Date.now()}` : `mkc-sale-${sale.vchCode}`;

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration("/");
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, {
          body,
          tag,
          icon: "/icons/icon-192.png",
          badge: "/icons/icon-192.png",
          requireInteraction: sale.isBalanceDue && !sale.preview,
          data: { url, vchCode: sale.vchCode },
        });
        return;
      }
    }
  } catch {
    // Fall back to standard Notification constructor below.
  }

  try {
    const n = new Notification(title, {
      body,
      tag,
      icon: "/icons/icon-192.png",
      requireInteraction: sale.isBalanceDue && !sale.preview,
    });
    n.onclick = () => {
      window.focus();
      onNavigate(url);
      n.close();
    };
  } catch {
    // Ignore environments where Notification constructor is restricted.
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

  // "Balance due" stays open until the user explicitly closes it.
  const sticky = item.isBalanceDue;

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
      x: 18,
      opacity: 0,
      duration: 0.18,
      ease: "power2.in",
      onComplete: () => onDismiss(item.uid),
    });
  }, [item.uid, onDismiss]);

  const startTimer = useCallback(() => {
    if (sticky || hoveredRef.current || focusedRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    startedAtRef.current = Date.now();
    timerRef.current = setTimeout(dismissNow, Math.max(350, remainingRef.current));
  }, [dismissNow, sticky]);

  const pauseTimer = useCallback(() => {
    if (sticky || !timerRef.current) return;
    clearTimeout(timerRef.current);
    timerRef.current = null;
    const elapsed = Date.now() - startedAtRef.current;
    remainingRef.current = Math.max(600, remainingRef.current - elapsed);
  }, [sticky]);

  useEffect(() => {
    const el = cardRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (el && !reduced) {
      gsap.fromTo(
        el,
        { y: 12, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.22, ease: "power2.out", clearProps: "transform" },
      );
    }
    startTimer();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [startTimer]);

  const hideMoney =
    privacyHidden ||
    item.hidden ||
    item.total === null ||
    item.tendered === null ||
    item.balance === null;
  const tagNo = formatInvoiceTag(item.invoiceNo);
  const viewHref = item.preview ? "/sales" : `/sales/${item.vchCode}`;
  const footerMeta = [item.payment || "Cash", item.saleTime].filter(Boolean).join(" · ");

  return (
    <div
      ref={cardRef}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-due={item.isBalanceDue ? "true" : "false"}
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

      <div className="flex flex-col gap-2.5 p-3.5 sm:p-4">
        {/* Header: ✓ New sale   #1042   × */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`grid size-5 shrink-0 place-items-center rounded-full ${
                item.isBalanceDue
                  ? "bg-danger-soft text-danger"
                  : "bg-brand-soft text-brand-strong"
              }`}
              aria-hidden
            >
              {item.isBalanceDue ? <AlertTriangle size={12} strokeWidth={2.4} /> : <Check size={12} strokeWidth={2.6} />}
            </span>
            <span className="truncate text-sm font-bold text-ink">
              {item.preview ? "New sale (preview)" : "New sale"}
            </span>
            {item.highValue && !hideMoney && (
              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-coconut/40 bg-coconut-soft px-1.5 py-0.5 text-[0.62rem] font-bold uppercase tracking-wider text-coconut-ink">
                <Sparkles size={9} aria-hidden />
                VIP
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span className="tnum font-mono text-xs font-bold text-ink-2">{tagNo}</span>
            <button
              type="button"
              onClick={dismissNow}
              aria-label={`Close alert for sale ${tagNo}`}
              className="-mr-1 grid size-7 shrink-0 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        </div>

        {/* Amounts: Total, Tendered, and prominent arm's-length BALANCE / BALANCE DUE */}
        {hideMoney ? (
          <div
            className="lsn-plate flex items-center justify-between rounded-xl px-3 py-2.5 text-xs font-semibold text-ink-2"
            title={privacyHidden ? "Hidden while privacy mode (Ctrl+Shift+H) is active" : undefined}
          >
            <span>{item.balanceLabel}</span>
            <span className="inline-flex items-center gap-1.5">
              <EyeOff size={13} aria-hidden />
              Hidden
            </span>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-3 px-0.5 text-xs">
              <span className="font-medium text-ink-3">Total</span>
              <span className="tnum font-semibold text-ink">{money(item.total)}</span>
            </div>
            <div className="flex items-baseline justify-between gap-3 px-0.5 text-xs">
              <span className="font-medium text-ink-3">Tendered</span>
              <span className="tnum font-semibold text-ink">{money(item.tendered)}</span>
            </div>
            <div className="lsn-plate flex items-baseline justify-between gap-3 rounded-xl px-3 py-2">
              <span
                className={`inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.08em] ${
                  item.isBalanceDue ? "text-danger" : "text-brand-strong"
                }`}
              >
                {item.isBalanceDue && <AlertTriangle size={13} strokeWidth={2.3} aria-hidden />}
                {item.balanceLabel}
              </span>
              <span
                className={`tnum font-display text-[1.45rem] font-extrabold leading-none tracking-tight sm:text-[1.6rem] ${
                  item.isBalanceDue ? "text-danger" : "text-ink"
                }`}
              >
                {money(item.balance)}
              </span>
            </div>
          </div>
        )}

        {/* Footer: Cash · 2:45 PM        View sale */}
        <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
          <span
            className="min-w-0 truncate font-medium text-ink-3"
            title={[item.counterType, item.party].filter(Boolean).join(" · ") || undefined}
          >
            {footerMeta}
            {item.isBalanceDue ? " · Until closed" : ""}
          </span>

          <Link
            href={viewHref}
            onClick={dismissNow}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-rule bg-canvas px-2.5 text-xs font-semibold text-brand-strong transition-colors hover:border-brand hover:bg-brand-soft/55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
          >
            View sale
            <ArrowUpRight size={12} aria-hidden />
          </Link>
        </div>
      </div>

      {/* 8-second auto-dismiss countdown hairline (omitted on sticky Balance due alerts) */}
      {!sticky && (
        <div className="lsn-progress-track" aria-hidden>
          <div className="lsn-progress-bar" style={{ animationDuration: `${AUTO_DISMISS_MS}ms` }} />
        </div>
      )}
    </div>
  );
}

/**
 * Mounted once inside AppLayout.
 * Polls `/api/sales/live` across focused & minimized states, deduplicates across tabs/refreshes,
 * renders up to 3 corner popups (newest on top) with FIFO queueing, and dispatches native
 * Service Worker Windows notifications when the app is minimized or unfocused.
 */
export function LiveSalesNotifier({
  enabled,
  windowsNotifications = true,
  sound = false,
  intervalSeconds,
  initialPrivacyHidden,
}: {
  enabled: boolean;
  windowsNotifications?: boolean;
  sound: boolean;
  intervalSeconds: number;
  initialPrivacyHidden: boolean;
}) {
  const router = useRouter();
  const [stack, setStack] = useState<ToastQueueState>({ visible: [], queue: [] });
  const privacyHidden = useFiguresHidden(initialPrivacyHidden);

  const tabIdRef = useRef<string>("");
  const soundRef = useRef(sound);
  const winNotifRef = useRef(windowsNotifications);
  const privacyRef = useRef(privacyHidden);
  const seenMemRef = useRef<Set<number>>(new Set());
  const watermarkRef = useRef<number | null>(null);

  useEffect(() => {
    if (!tabIdRef.current) {
      tabIdRef.current = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }
  }, []);

  useEffect(() => {
    soundRef.current = sound;
  }, [sound]);

  useEffect(() => {
    winNotifRef.current = windowsNotifications;
  }, [windowsNotifications]);

  useEffect(() => {
    privacyRef.current = privacyHidden;
  }, [privacyHidden]);

  // Register Service Worker on secure origins (HTTPS or localhost) and listen for notification clicks.
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    if (window.isSecureContext) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
    }
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; url?: unknown } | null;
      if (data && data.type === "mkc:open-sale" && typeof data.url === "string" && data.url.startsWith("/")) {
        router.push(data.url);
      }
    };
    navigator.serviceWorker.addEventListener("message", onSwMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onSwMessage);
  }, [router]);

  // Track cross-tab focus heartbeat so a background tab knows whether ANY sibling tab is currently focused.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const writeFocus = () => {
      if (!isThisTabFocused()) return;
      try {
        window.localStorage.setItem(
          FOCUS_STORAGE_KEY,
          JSON.stringify({ tabId: tabIdRef.current, at: Date.now() }),
        );
      } catch {
        // ignore
      }
    };
    const clearOwnFocus = () => {
      try {
        const raw = window.localStorage.getItem(FOCUS_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as { tabId?: unknown };
        if (parsed.tabId === tabIdRef.current) {
          window.localStorage.removeItem(FOCUS_STORAGE_KEY);
        }
      } catch {
        // ignore
      }
    };

    writeFocus();
    const hb = window.setInterval(writeFocus, 2_000);
    const onVisOrFocus = () => {
      if (isThisTabFocused()) writeFocus();
      else clearOwnFocus();
    };
    window.addEventListener("focus", writeFocus);
    window.addEventListener("blur", clearOwnFocus);
    document.addEventListener("visibilitychange", onVisOrFocus);
    return () => {
      window.clearInterval(hb);
      window.removeEventListener("focus", writeFocus);
      window.removeEventListener("blur", clearOwnFocus);
      document.removeEventListener("visibilitychange", onVisOrFocus);
      clearOwnFocus();
    };
  }, []);

  // Immediately scrub numbers from open/queued popups when Ctrl+Shift+H privacy mode turns on.
  useEffect(() => {
    const onHide = () => {
      const scrub = (t: ToastItem): ToastItem => ({
        ...t,
        amount: null,
        total: null,
        tendered: null,
        balance: null,
        hidden: true,
        payment: null,
      });
      setStack((prev) =>
        prev.visible.length || prev.queue.length
          ? { visible: prev.visible.map(scrub), queue: prev.queue.map(scrub) }
          : prev,
      );
    };
    window.addEventListener(FIGURES_HIDDEN, onHide);
    return () => window.removeEventListener(FIGURES_HIDDEN, onHide);
  }, []);

  /**
   * Enqueues incoming sales in chronological order (oldest -> newest):
   * - Shows at most 3 at once, newest on top (index 0).
   * - Queues any extra sales in FIFO order so none overlap or get dropped.
   */
  const enqueuePopupItems = useCallback((items: LiveSaleNotification[]) => {
    if (!items.length) return;
    const stamp = Date.now();
    const incoming: ToastItem[] = items.map((s, idx) => ({
      ...s,
      uid: `${s.vchCode}-${stamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    }));

    setStack((prev) => {
      const nextVisible = [...prev.visible];
      const nextQueue = [...prev.queue];
      for (const toast of incoming) {
        if (nextVisible.length < MAX_VISIBLE) {
          nextVisible.unshift(toast);
        } else {
          nextQueue.push(toast);
        }
      }
      return { visible: nextVisible, queue: nextQueue };
    });
  }, []);

  const dismiss = useCallback((uid: string) => {
    setStack((prev) => {
      const filtered = prev.visible.filter((t) => t.uid !== uid);
      if (filtered.length === prev.visible.length) return prev;
      const nextVisible = [...filtered];
      const nextQueue = [...prev.queue];
      while (nextVisible.length < MAX_VISIBLE && nextQueue.length > 0) {
        const promoted = nextQueue.shift()!;
        nextVisible.unshift(promoted);
      }
      return { visible: nextVisible, queue: nextQueue };
    });
  }, []);

  const alertClaimedSales = useCallback(
    (sales: LiveSaleNotification[], opts: { isLeader: boolean; forceSound?: boolean }) => {
      if (!sales.length) return;
      const appFocused = isAnyAppTabFocused();

      // Focused: popup only. Minimized / unfocused: Windows notification (+ queued card for when restored).
      if (appFocused) {
        enqueuePopupItems(sales);
      } else {
        enqueuePopupItems(sales);
        if (opts.isLeader && winNotifRef.current) {
          for (const sale of sales) {
            void sendWindowsSaleNotification(sale, privacyRef.current, (href) => router.push(href));
          }
        }
      }

      if (opts.isLeader && (opts.forceSound || soundRef.current)) {
        playSaleChime(sales[sales.length - 1].channel);
      }
    },
    [enqueuePopupItems, router],
  );

  // Settings preview / test listener (always active so admins can verify all scenarios instantly).
  useEffect(() => {
    const onTest = (e: Event) => {
      const detail = (e as CustomEvent<LiveSaleNotification | LiveSaleNotification[]>).detail;
      if (!detail) return;
      const batch = (Array.isArray(detail) ? detail : [detail]).map((s) => ({ ...s, preview: true }));
      alertClaimedSales(batch, { isLeader: true });
    };
    window.addEventListener(TEST_LIVE_SALE_EVENT, onTest);
    return () => window.removeEventListener(TEST_LIVE_SALE_EVENT, onTest);
  }, [alertClaimedSales]);

  // Live polling loop + BroadcastChannel sibling sync (continues polling while minimized/backgrounded).
  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const baseMs = Math.max(5, intervalSeconds) * 1000;
    let backoffMs = baseMs;

    const bus =
      typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(BROADCAST_CHANNEL_NAME) : null;

    if (watermarkRef.current === null) {
      watermarkRef.current = readFreshWatermark();
    }
    for (const id of readAlertedLedger()) {
      seenMemRef.current.add(id);
    }

    const updateWatermark = (code: number) => {
      watermarkRef.current = code;
      persistWatermark(code);
    };

    if (bus) {
      bus.onmessage = (ev: MessageEvent<BroadcastPayload>) => {
        if (cancelled || !ev.data) return;
        if (ev.data.tabId === tabIdRef.current) return;
        if (typeof ev.data.latestCode === "number" && Number.isSafeInteger(ev.data.latestCode)) {
          if (watermarkRef.current === null || ev.data.latestCode > watermarkRef.current) {
            updateWatermark(ev.data.latestCode);
          }
        }
        if (ev.data.type === "sales-claimed" && Array.isArray(ev.data.sales)) {
          const unseenHere = ev.data.sales.filter((s) => !seenMemRef.current.has(s.vchCode));
          for (const s of unseenHere) seenMemRef.current.add(s.vchCode);
          if (unseenHere.length > 0) {
            alertClaimedSales(unseenHere, { isLeader: false });
            window.dispatchEvent(
              new CustomEvent<LiveSaleNotification[]>("mkc:live-sale-arrived", { detail: unseenHere }),
            );
          }
        }
      };
    }

    const schedule = (ms: number) => {
      if (cancelled) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(poll, ms);
    };

    const poll = async () => {
      if (cancelled) return;

      // Sync watermark from shared storage in case another tab advanced it.
      const sharedCode = readFreshWatermark();
      if (sharedCode !== null && (watermarkRef.current === null || sharedCode > watermarkRef.current)) {
        watermarkRef.current = sharedCode;
      }

      // Single-leader lease prevents N open tabs from polling SQL Server N times and racing alerts.
      const tabId = tabIdRef.current || "tab-default";
      if (!claimPollerLease(tabId, Math.max(baseMs + 3_500, 8_500))) {
        schedule(baseMs);
        return;
      }

      const after = watermarkRef.current;
      const url = after !== null ? `/api/sales/live?after=${after}` : "/api/sales/live";

      try {
        const res = await fetch(url, { cache: "no-store", credentials: "same-origin", redirect: "manual" });
        if (cancelled) return;

        if (res.type === "opaqueredirect" || res.redirected || res.status === 401 || res.status === 403) return;
        if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) {
          backoffMs = Math.min(60_000, backoffMs * 2);
          schedule(backoffMs);
          return;
        }

        const data = (await res.json()) as {
          enabled?: boolean;
          windowsNotifications?: boolean;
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
        if (typeof data.windowsNotifications === "boolean") winNotifRef.current = data.windowsNotifications;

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
          updateWatermark(data.latestCode);
          bus?.postMessage({
            type: "watermark",
            tabId,
            latestCode: data.latestCode,
          } satisfies BroadcastPayload);
        }

        if (Array.isArray(data.sales) && data.sales.length > 0) {
          const candidates = data.sales.filter((s) => !seenMemRef.current.has(s.vchCode));
          if (candidates.length > 0) {
            const { claimed, updatedLedger } = claimUnseenSaleIds(
              candidates.map((s) => s.vchCode),
              readAlertedLedger(),
            );
            writeAlertedLedger(updatedLedger);
            const claimedSet = new Set(claimed);
            const fresh = candidates.filter((s) => claimedSet.has(s.vchCode));
            for (const s of candidates) seenMemRef.current.add(s.vchCode);
            if (seenMemRef.current.size > 300) {
              seenMemRef.current = new Set([...seenMemRef.current].slice(-150));
            }

            if (fresh.length > 0) {
              alertClaimedSales(fresh, { isLeader: true });
              bus?.postMessage({
                type: "sales-claimed",
                tabId,
                sales: fresh,
                latestCode: data.latestCode ?? fresh[fresh.length - 1].vchCode,
              } satisfies BroadcastPayload);
              window.dispatchEvent(
                new CustomEvent<LiveSaleNotification[]>("mkc:live-sale-arrived", { detail: fresh }),
              );
            }
          }
        }

        schedule(nextIntervalMs);
      } catch {
        backoffMs = Math.min(60_000, backoffMs * 2);
        schedule(backoffMs);
      }
    };

    const onFocusGain = () => {
      if (!document.hidden && !cancelled) {
        schedule(450);
      }
    };

    window.addEventListener("focus", onFocusGain);
    document.addEventListener("visibilitychange", onFocusGain);
    schedule(900);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("focus", onFocusGain);
      document.removeEventListener("visibilitychange", onFocusGain);
      bus?.close();
    };
  }, [enabled, intervalSeconds, alertClaimedSales]);

  if (!stack.visible.length) return null;

  return (
    <div
      data-public
      aria-label="New sale alerts"
      className="no-print pointer-events-none fixed inset-x-3 top-[calc(4rem+env(safe-area-inset-top))] z-50 flex flex-col gap-2.5 sm:left-auto sm:right-4 sm:w-[22.5rem] lg:bottom-5 lg:right-5 lg:top-auto"
    >
      {stack.queue.length > 0 && (
        <div className="pointer-events-auto self-end rounded-full border border-rule bg-surface/95 px-2.5 py-1 text-[0.68rem] font-semibold text-ink-2 shadow-sm">
          <span className="inline-flex items-center gap-1">
            <Layers size={11} className="text-brand-strong" aria-hidden />
            +{stack.queue.length} more sale{stack.queue.length === 1 ? "" : "s"} queued
          </span>
        </div>
      )}
      {stack.visible.map((t) => (
        <LiveSaleCard key={t.uid} item={t} privacyHidden={privacyHidden} onDismiss={dismiss} />
      ))}
    </div>
  );
}

function buildSampleSale(opts: {
  vchCode: number;
  invoiceNo: string;
  total: number;
  tendered: number;
  payment: string;
  channel?: "counter" | "dealer";
  counterType?: string;
  party?: string;
}): LiveSaleNotification {
  const b = computeSaleBalance({ total: opts.total, tendered: opts.tendered });
  const now = new Date();
  const h24 = now.getHours();
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 || 12;
  const saleTime = `${h12}:${String(now.getMinutes()).padStart(2, "0")} ${suffix}`;

  return {
    vchCode: opts.vchCode,
    invoiceNo: opts.invoiceNo,
    counterType: opts.counterType ?? "POS COUNTER 1",
    channel: opts.channel ?? "counter",
    amount: b.total,
    total: b.total,
    tendered: b.tendered,
    balance: b.balanceDisplay,
    balanceLabel: b.balanceLabel,
    isBalanceDue: b.isBalanceDue,
    hidden: false,
    payment: opts.payment,
    saleTime,
    party: opts.party ?? "Walk-in Customer",
    lines: 3,
    detectedAt: now.toISOString(),
    preview: true,
  };
}

/** Interactive preview & verification buttons on Settings > Alerts & limits. */
export function LiveSalePreviewButton() {
  const seqRef = useRef(1041);
  const [countdown, setCountdown] = useState<number | null>(null);

  const fire = (payload: LiveSaleNotification | LiveSaleNotification[]) => {
    window.dispatchEvent(
      new CustomEvent<LiveSaleNotification | LiveSaleNotification[]>(TEST_LIVE_SALE_EVENT, {
        detail: payload,
      }),
    );
  };

  const nextNo = () => {
    const n = seqRef.current;
    seqRef.current += 1;
    return n;
  };

  const fireOverpayment = () => {
    const n = nextNo();
    fire(buildSampleSale({ vchCode: 990000 + n, invoiceNo: `${n}`, total: 1850, tendered: 2000, payment: "Cash" }));
  };

  const fireExact = () => {
    const n = nextNo();
    fire(buildSampleSale({ vchCode: 990000 + n, invoiceNo: `${n}`, total: 1850, tendered: 1850, payment: "Cash" }));
  };

  const fireBalanceDue = () => {
    const n = nextNo();
    fire(
      buildSampleSale({
        vchCode: 990000 + n,
        invoiceNo: `${n}`,
        total: 1850,
        tendered: 1000,
        payment: "Cash + Credit",
        party: "Gunathilaka Agro Stores",
      }),
    );
  };

  const fireFiveQuick = () => {
    const batch: LiveSaleNotification[] = [
      buildSampleSale({ vchCode: 990000 + nextNo(), invoiceNo: `${seqRef.current - 1}`, total: 1200, tendered: 1500, payment: "Cash" }),
      buildSampleSale({ vchCode: 990000 + nextNo(), invoiceNo: `${seqRef.current - 1}`, total: 640, tendered: 640, payment: "Card" }),
      buildSampleSale({ vchCode: 990000 + nextNo(), invoiceNo: `${seqRef.current - 1}`, total: 2750, tendered: 3000, payment: "Cash" }),
      buildSampleSale({ vchCode: 990000 + nextNo(), invoiceNo: `${seqRef.current - 1}`, total: 450, tendered: 500, payment: "Cash" }),
      buildSampleSale({ vchCode: 990000 + nextNo(), invoiceNo: `${seqRef.current - 1}`, total: 3200, tendered: 5000, payment: "Cash" }),
    ];
    fire(batch);
  };

  const fireDelayedBackground = () => {
    if (countdown !== null) return;
    setCountdown(3);
    let left = 3;
    const iv = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        window.clearInterval(iv);
        setCountdown(null);
        const n = nextNo();
        fire(buildSampleSale({ vchCode: 990000 + n, invoiceNo: `${n}`, total: 1850, tendered: 2000, payment: "Cash" }));
      } else {
        setCountdown(left);
      }
    }, 1000);
  };

  const btnCls =
    "inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-rule bg-surface px-3 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:bg-brand-soft/45 hover:text-brand-strong";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={fireOverpayment} className={btnCls}>
        <BellRing size={13} aria-hidden />
        Overpayment (150.00)
      </button>
      <button type="button" onClick={fireExact} className={btnCls}>
        Exact (0.00)
      </button>
      <button
        type="button"
        onClick={fireBalanceDue}
        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-danger/35 bg-danger-soft/55 px-3 text-xs font-semibold text-danger transition-colors hover:bg-danger-soft"
      >
        <AlertTriangle size={13} aria-hidden />
        Balance due (850.00)
      </button>
      <button type="button" onClick={fireFiveQuick} className={btnCls}>
        5 quick sales
      </button>
      <button
        type="button"
        onClick={fireDelayedBackground}
        disabled={countdown !== null}
        title="Click, then minimize or switch away from this window within 3 seconds to test the Windows notification"
        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-brand/35 bg-brand-soft/50 px-3 text-xs font-semibold text-brand-strong transition-colors hover:bg-brand hover:text-white disabled:opacity-65"
      >
        <Monitor size={13} aria-hidden />
        {countdown !== null ? `Minimize window now (${countdown}s)…` : "Test Windows toast (3s)"}
        <Volume2 size={12} className="opacity-65" aria-hidden />
      </button>
    </div>
  );
}
