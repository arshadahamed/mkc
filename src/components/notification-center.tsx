"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  BellRing,
  CheckCheck,
  Eye,
  EyeOff,
  Loader2,
  Megaphone,
  Package,
  Receipt,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Sparkles,
  Store,
  Truck,
  X,
} from "lucide-react";
import type { LiveSaleNotification } from "@/app/api/sales/live/route";
import type { NegativeStockNotification } from "@/app/api/alerts/negative-stock/route";
import type {
  NotificationCenterPayload,
  NotificationHazardItem,
  NotificationNoticeItem,
  NotificationSystemItem,
} from "@/app/api/notifications/route";
import { LIVE_NEG_STOCK_HAZARD_EVENT, NegativeStockPreviewButton } from "@/components/negative-stock-notifier";
import { FIGURES_HIDDEN } from "@/components/privacy";
import { date, int, money, qty } from "@/lib/format";
import { saveNotificationPrefsAction } from "@/lib/prefs-actions";

export const OPEN_NOTIFICATIONS_EVENT = "mkc:open-notifications";
export const LIVE_SALE_ARRIVED_EVENT = "mkc:live-sale-arrived";

const SEEN_STORAGE_PREFIX = "mkc_notif_seen_v1";
const HIDE_SYSTEM_STORAGE_PREFIX = "mkc_notif_hide_system_v1";

type TabKey = "all" | "hazards" | "sales" | "system";

interface LiveSaleFeedItem extends LiveSaleNotification {
  id: string;
}

interface NotificationStoreState {
  open: boolean;
  loading: boolean;
  loadedOnce: boolean;
  error: boolean;
  hideSystem: boolean;
  payload: NotificationCenterPayload | null;
  liveHazards: NotificationHazardItem[];
  liveSales: LiveSaleFeedItem[];
  seenIds: Set<string>;
}

function emptyState(): NotificationStoreState {
  return {
    open: false,
    loading: false,
    loadedOnce: false,
    error: false,
    hideSystem: false,
    payload: null,
    liveHazards: [],
    liveSales: [],
    seenIds: new Set<string>(),
  };
}

const listeners = new Set<() => void>();
let state: NotificationStoreState = emptyState();
let activeUserKey = "";
let inflight: Promise<void> | null = null;

function seenStorageKey(userKey: string) {
  return userKey ? `${SEEN_STORAGE_PREFIX}:${userKey}` : SEEN_STORAGE_PREFIX;
}

function hideSystemStorageKey(userKey: string) {
  return userKey ? `${HIDE_SYSTEM_STORAGE_PREFIX}:${userKey}` : HIDE_SYSTEM_STORAGE_PREFIX;
}

function emit() {
  for (const l of listeners) l();
}

function readSeenForUser(userKey: string): Set<string> {
  if (typeof window === "undefined") return new Set<string>();
  try {
    const raw = window.localStorage.getItem(seenStorageKey(userKey));
    if (!raw) return new Set<string>();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((x): x is string => typeof x === "string").slice(-250));
    }
  } catch {
    // ignore storage errors
  }
  return new Set<string>();
}

function readHideSystemForUser(userKey: string, fallback: boolean): boolean {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(hideSystemStorageKey(userKey));
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
    // ignore storage errors
  }
  return fallback;
}

function persistHideSystem(hide: boolean) {
  try {
    window.localStorage.setItem(hideSystemStorageKey(activeUserKey), hide ? "1" : "0");
  } catch {
    // ignore
  }
}

function syncUserScope(userKey: string, initialHideSystem = false) {
  if (activeUserKey === userKey) return;
  activeUserKey = userKey;
  inflight = null;
  state = {
    ...emptyState(),
    seenIds: readSeenForUser(userKey),
    hideSystem: readHideSystemForUser(userKey, initialHideSystem),
  };
  emit();
}

function setHideSystemNotifications(hide: boolean) {
  if (state.hideSystem === hide) return;
  persistHideSystem(hide);
  state = { ...state, hideSystem: hide };
  emit();
  void saveNotificationPrefsAction(hide).catch(() => undefined);
}

function resetNotificationStore() {
  activeUserKey = "";
  inflight = null;
  state = emptyState();
  emit();
}

function persistSeen(set: Set<string>) {
  try {
    window.localStorage.setItem(seenStorageKey(activeUserKey), JSON.stringify([...set].slice(-250)));
  } catch {
    // ignore
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getSnapshot() {
  return state;
}

const SERVER_SNAPSHOT: NotificationStoreState = state;
function getServerSnapshot() {
  return SERVER_SNAPSHOT;
}

async function fetchNotifications(silent = false) {
  if (inflight) return inflight;
  if (!silent) {
    state = { ...state, loading: true, error: false };
    emit();
  }
  inflight = (async () => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) {
        state = { ...state, loading: false, loadedOnce: true, error: true };
        emit();
        return;
      }
      const data = (await res.json()) as NotificationCenterPayload;
      state = { ...state, payload: data, loading: false, loadedOnce: true, error: false };
      emit();
    } catch {
      state = { ...state, loading: false, loadedOnce: true, error: true };
      emit();
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

export function openNotificationCenter() {
  state = { ...state, open: true };
  emit();
  void fetchNotifications(state.loadedOnce);
}

export function closeNotificationCenter() {
  if (!state.open) return;
  state = { ...state, open: false };
  emit();
}

function markIdsSeen(ids: string[]) {
  if (!ids.length) return;
  const next = new Set(state.seenIds);
  let changed = false;
  for (const id of ids) {
    if (!next.has(id)) {
      next.add(id);
      changed = true;
    }
  }
  if (!changed) return;
  persistSeen(next);
  state = { ...state, seenIds: next };
  emit();
}

function allCurrentIds(s: NotificationStoreState): string[] {
  const ids: string[] = [];
  const liveHazardKeys = new Set<string>();
  for (const h of s.liveHazards) {
    liveHazardKeys.add(h.id);
    ids.push(h.id);
  }
  for (const h of s.payload?.hazards ?? []) {
    if (!liveHazardKeys.has(h.id)) ids.push(h.id);
  }
  for (const sale of s.liveSales) ids.push(sale.id);
  if (!s.hideSystem) {
    for (const n of s.payload?.notices ?? []) ids.push(n.id);
    for (const sys of s.payload?.systemAlerts ?? []) ids.push(sys.id);
  }
  return ids;
}

function unreadStats(s: NotificationStoreState) {
  let unreadHazards = 0;
  let unreadTotal = 0;
  const liveHazardIds = new Set<string>();

  for (const h of s.liveHazards) {
    liveHazardIds.add(h.id);
    if (!s.seenIds.has(h.id)) {
      unreadHazards += 1;
      unreadTotal += 1;
    }
  }
  for (const h of s.payload?.hazards ?? []) {
    if (!liveHazardIds.has(h.id) && !s.seenIds.has(h.id)) {
      unreadHazards += 1;
      unreadTotal += 1;
    }
  }
  for (const sale of s.liveSales) {
    if (!s.seenIds.has(sale.id)) unreadTotal += 1;
  }
  if (!s.hideSystem) {
    for (const n of s.payload?.notices ?? []) {
      if (!s.seenIds.has(n.id)) unreadTotal += 1;
    }
    for (const sys of s.payload?.systemAlerts ?? []) {
      if (!s.seenIds.has(sys.id)) unreadTotal += 1;
    }
  }
  return { unreadTotal, unreadHazards };
}

/**
 * Clickable Notification Bell trigger placed in the desktop Header, Mobile Top Bar,
 * and Dashboard Hero Header. Displays live unread & hazard warning counts in real time.
 */
export function NotificationCenterTrigger({
  variant = "header",
  initialCount = 0,
}: {
  variant?: "header" | "mobile" | "hero";
  initialCount?: number;
}) {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const { unreadTotal, unreadHazards } = useMemo(() => unreadStats(snap), [snap]);

  const badgeCount =
    snap.loadedOnce || snap.liveHazards.length > 0 || snap.liveSales.length > 0 || snap.hideSystem
      ? unreadTotal
      : initialCount;
  const hasHazard = unreadHazards > 0;
  const Icon = hasHazard ? BellRing : Bell;
  const badgeText = badgeCount > 99 ? "99+" : String(badgeCount);

  if (variant === "mobile") {
    return (
      <button
        type="button"
        onClick={openNotificationCenter}
        aria-label={badgeCount > 0 ? `Notifications (${badgeCount} unread)` : "Notifications"}
        title="Notifications & stock hazard alerts"
        className={`relative grid h-10 w-10 place-items-center rounded-xl border transition-all active:scale-95 ${
          hasHazard
            ? "border-[#f87171]/60 bg-[#b42318]/45 text-[#fef08a] hover:bg-[#b42318]/65"
            : "border-white/12 bg-white/[0.08] text-white/90 hover:bg-white/15"
        }`}
      >
        <Icon size={18} strokeWidth={2} className={hasHazard ? "animate-pulse" : ""} aria-hidden />
        {badgeCount > 0 && (
          <span
            className={`tnum absolute -right-1 -top-1 flex h-[1.15rem] min-w-[1.15rem] items-center justify-center rounded-full px-1 text-[0.62rem] font-extrabold leading-none shadow-sm ${
              hasHazard ? "bg-[#ef4444] text-[#fef08a] ring-2 ring-[#152226]" : "bg-[#f59e0b] text-[#1c1008] ring-2 ring-[#152226]"
            }`}
          >
            {badgeText}
          </span>
        )}
      </button>
    );
  }

  if (variant === "hero") {
    return (
      <button
        type="button"
        onClick={openNotificationCenter}
        aria-label={badgeCount > 0 ? `Open notifications (${badgeCount} unread)` : "Open notifications"}
        title="Notifications & hazard alerts"
        className={`dash-clock relative inline-flex h-[2.25rem] items-center gap-2 px-3 text-xs font-semibold transition-all active:scale-[0.98] ${
          hasHazard
            ? "!border-[#f87171]/60 !bg-[#b42318]/50 text-[#fef08a] hover:!bg-[#b42318]/70"
            : "text-[#d9ebe2] hover:!border-[#7fe0a5]/45 hover:text-white"
        }`}
      >
        <Icon size={15} className={hasHazard ? "animate-pulse text-[#fde047]" : "text-[#ffd07a]"} aria-hidden />
        <span>Alerts</span>
        {badgeCount > 0 ? (
          <span
            className={`tnum inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[0.66rem] font-extrabold leading-none ${
              hasHazard ? "bg-[#fde047] text-[#1c1008]" : "bg-white/20 text-white"
            }`}
          >
            {badgeText}
          </span>
        ) : (
          <span className="size-1.5 rounded-full bg-[#7fe0a5]" aria-hidden />
        )}
      </button>
    );
  }

  // Desktop sticky top header (`HeaderSearch`)
  return (
    <button
      type="button"
      onClick={openNotificationCenter}
      aria-label={badgeCount > 0 ? `Notifications (${badgeCount} unread)` : "Notifications"}
      title="Notifications & stock hazard alerts"
      className={`relative inline-flex h-9 w-9 items-center justify-center rounded-lg border transition-colors ${
        hasHazard
          ? "border-danger/45 bg-danger-soft text-danger hover:bg-danger hover:text-white"
          : "border-rule bg-surface text-ink-2 hover:border-brand/45 hover:bg-brand-soft/45 hover:text-brand-strong"
      }`}
    >
      <Icon size={17} strokeWidth={2} className={hasHazard ? "animate-pulse" : ""} aria-hidden />
      {badgeCount > 0 && (
        <span
          className={`tnum absolute -right-1.5 -top-1.5 flex h-[1.15rem] min-w-[1.15rem] items-center justify-center rounded-full px-1 text-[0.62rem] font-extrabold leading-none shadow-xs ${
            hasHazard ? "bg-danger text-[#fef08a] ring-2 ring-canvas" : "bg-coconut text-white ring-2 ring-canvas"
          }`}
        >
          {badgeText}
        </span>
      )}
    </button>
  );
}

const ALARM_MODE_TEXT = {
  siren: "Continuous siren",
  pulse: "Klaxon burst",
  off: "Visual only",
} as const;

function usePrivacyFlag(initial: boolean): boolean {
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

/**
 * Mounted once inside AppLayout.
 * Hydrates notification counts softly after mount, listens to live BUSY hazard & sales events,
 * and renders the interactive Notification Center modal via portal when opened.
 */
export function NotificationCenterModal({
  initialPrivacyHidden,
  userKey,
  initialHideSystem = false,
}: {
  initialPrivacyHidden: boolean;
  userKey: string;
  initialHideSystem?: boolean;
}) {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const [tab, setTab] = useState<TabKey>("all");
  const privacyHidden = usePrivacyFlag(initialPrivacyHidden);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  // Isolate notification store per signed-in user and clear on unmount (sign-out) so accounts never leak cached data.
  useEffect(() => {
    syncUserScope(userKey, initialHideSystem);
    const t = window.setTimeout(() => {
      void fetchNotifications(true);
    }, 1600);
    return () => {
      window.clearTimeout(t);
      resetNotificationStore();
    };
  }, [userKey, initialHideSystem]);

  // Refresh feed when privacy mode unlocks so newly permitted amounts appear immediately.
  useEffect(() => {
    const onPrivacy = (e: Event) => {
      const hiddenNow = (e as CustomEvent<boolean>).detail;
      if (hiddenNow === false && state.loadedOnce) {
        void fetchNotifications(true);
      }
    };
    window.addEventListener(FIGURES_HIDDEN, onPrivacy);
    return () => window.removeEventListener(FIGURES_HIDDEN, onPrivacy);
  }, []);

  // Listen for global open requests + live BUSY hazard and live-sale events.
  useEffect(() => {
    const onOpen = () => openNotificationCenter();
    const onLiveHazard = (e: Event) => {
      const list = (e as CustomEvent<NegativeStockNotification[]>).detail;
      if (!Array.isArray(list) || !list.length) return;
      const incoming: NotificationHazardItem[] = list.map((n) => ({
        id: `hazard:${n.vchCode}:${n.srNo}:${n.itemCode}`,
        vchCode: n.vchCode,
        srNo: n.srNo,
        invoiceNo: n.invoiceNo,
        counterType: n.counterType,
        party: n.party,
        dateIso: n.detectedAt.slice(0, 10),
        itemCode: n.itemCode,
        itemName: n.itemName,
        alias: n.alias,
        unit: n.unit || "units",
        soldQty: n.soldQty,
        currentStock: n.currentStock,
        stockBefore: n.stockBefore,
        wasAlreadyNegative: n.wasAlreadyNegative,
        lineAmount: n.lineAmount,
        liveNow: true,
      }));
      const seenIncoming = new Set(incoming.map((x) => x.id));
      state = {
        ...state,
        liveHazards: [...incoming, ...state.liveHazards.filter((p) => !seenIncoming.has(p.id))].slice(0, 25),
      };
      emit();
    };
    const onLiveSale = (e: Event) => {
      const list = (e as CustomEvent<LiveSaleNotification[]>).detail;
      if (!Array.isArray(list) || !list.length) return;
      const incoming: LiveSaleFeedItem[] = list
        .filter((s) => !s.preview)
        .map((s) => ({ ...s, id: `sale:${s.vchCode}` }));
      if (!incoming.length) return;
      const seenIncoming = new Set(incoming.map((x) => x.id));
      state = {
        ...state,
        liveSales: [...incoming, ...state.liveSales.filter((p) => !seenIncoming.has(p.id))].slice(0, 25),
      };
      emit();
    };

    window.addEventListener(OPEN_NOTIFICATIONS_EVENT, onOpen);
    window.addEventListener(LIVE_NEG_STOCK_HAZARD_EVENT, onLiveHazard);
    window.addEventListener(LIVE_SALE_ARRIVED_EVENT, onLiveSale);
    return () => {
      window.removeEventListener(OPEN_NOTIFICATIONS_EVENT, onOpen);
      window.removeEventListener(LIVE_NEG_STOCK_HAZARD_EVENT, onLiveHazard);
      window.removeEventListener(LIVE_SALE_ARRIVED_EVENT, onLiveSale);
    };
  }, []);

  // Keyboard Escape + body scroll lock while open.
  useEffect(() => {
    if (!snap.open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtnRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeNotificationCenter();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [snap.open]);

  const hazards = useMemo(() => {
    const liveIds = new Set(snap.liveHazards.map((h) => h.id));
    return [...snap.liveHazards, ...(snap.payload?.hazards ?? []).filter((h) => !liveIds.has(h.id))];
  }, [snap.liveHazards, snap.payload]);

  const notices: NotificationNoticeItem[] = useMemo(() => snap.payload?.notices ?? [], [snap.payload]);
  const systemAlerts: NotificationSystemItem[] = useMemo(() => snap.payload?.systemAlerts ?? [], [snap.payload]);
  const liveSales = snap.liveSales;
  const { unreadTotal, unreadHazards } = useMemo(() => unreadStats(snap), [snap]);

  const handleMarkAllRead = useCallback(() => {
    markIdsSeen(allCurrentIds(snap));
  }, [snap]);

  if (!snap.open || typeof document === "undefined") return null;

  const isAdmin = snap.payload?.isAdmin ?? false;
  const canItems = snap.payload?.canItems ?? false;
  const canSales = snap.payload?.canSales ?? false;
  const alarm = snap.payload?.alarm;
  const hideSystem = snap.hideSystem;
  const systemTotal = notices.length + systemAlerts.length;
  const visibleSystemTotal = hideSystem ? 0 : systemTotal;
  const totalItems = hazards.length + liveSales.length + visibleSystemTotal;
  const effectiveTab: TabKey = hideSystem && tab === "system" ? "all" : tab;

  const showHazards = effectiveTab === "all" || effectiveTab === "hazards";
  const showSales = effectiveTab === "all" || effectiveTab === "sales";
  const showSystem = !hideSystem && (effectiveTab === "all" || effectiveTab === "system");

  const activeEmpty =
    (effectiveTab === "all" && totalItems === 0) ||
    (effectiveTab === "hazards" && hazards.length === 0) ||
    (effectiveTab === "sales" && liveSales.length === 0) ||
    (effectiveTab === "system" && visibleSystemTotal === 0);

  const tabOptions: ReadonlyArray<readonly [TabKey, string, number]> = hideSystem
    ? [
        ["all", "All", totalItems],
        ["hazards", "Stock Hazards", hazards.length],
        ["sales", "Live Sales", liveSales.length],
      ]
    : [
        ["all", "All", totalItems],
        ["hazards", "Stock Hazards", hazards.length],
        ["sales", "Live Sales", liveSales.length],
        ["system", "Notices & System", systemTotal],
      ];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Notifications and stock hazard alerts"
      className="no-print fixed inset-0 z-[75] flex items-end justify-center bg-slate/60 p-0 backdrop-blur-[3px] sm:items-start sm:justify-end sm:p-4 sm:pt-16"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeNotificationCenter();
      }}
    >
      <div className="flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-rule bg-surface shadow-2xl sm:max-h-[calc(100dvh-5.5rem)] sm:max-w-[34rem] sm:rounded-2xl">
        {/* Top caution accent bar when negative-stock hazards exist */}
        {hazards.length > 0 ? (
          <div className="hazard-stripe-bar h-1.5 w-full shrink-0" aria-hidden />
        ) : (
          <div className="h-1 w-full shrink-0 bg-gradient-to-r from-brand via-[#349964] to-credit" aria-hidden />
        )}

        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-rule px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`grid size-9 shrink-0 place-items-center rounded-xl ${
                hazards.length > 0
                  ? "bg-danger text-[#fef08a] shadow-xs"
                  : "bg-brand-soft text-brand-strong"
              }`}
            >
              {hazards.length > 0 ? <Siren size={18} aria-hidden /> : <Bell size={18} aria-hidden />}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-bold leading-tight text-ink">Notifications</h2>
                {unreadTotal > 0 ? (
                  <span
                    className={`tnum rounded-full px-2 py-0.5 text-[0.68rem] font-extrabold ${
                      unreadHazards > 0 ? "bg-danger text-[#fef08a]" : "bg-brand-soft text-brand-strong"
                    }`}
                  >
                    {unreadTotal} unread
                  </span>
                ) : (
                  <span className="rounded-full bg-sunken px-2 py-0.5 text-[0.68rem] font-medium text-ink-3">
                    All caught up
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-xs text-ink-3">
                {hideSystem
                  ? "Negative-stock hazards & live bills · Notices & system hidden"
                  : "Negative-stock hazards, live bills, shop notices & system alerts"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void fetchNotifications(false)}
              disabled={snap.loading}
              aria-label="Refresh notifications"
              title="Refresh now"
              className="grid size-8 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-sunken hover:text-ink disabled:opacity-50"
            >
              <RefreshCw size={15} className={snap.loading ? "animate-spin" : ""} aria-hidden />
            </button>
            {unreadTotal > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                title="Mark all notifications as read"
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-rule bg-canvas px-2 text-xs font-semibold text-ink-2 transition-colors hover:border-brand/45 hover:text-brand-strong"
              >
                <CheckCheck size={14} aria-hidden />
                <span className="hidden xs:inline">Read all</span>
              </button>
            )}
            <button
              ref={closeBtnRef}
              type="button"
              onClick={closeNotificationCenter}
              aria-label="Close notifications"
              className="grid size-8 place-items-center rounded-lg text-ink-3 transition-colors hover:bg-sunken hover:text-ink"
            >
              <X size={17} aria-hidden />
            </button>
          </div>
        </div>

        {/* Category Filter Tabs + Notices & System Visibility Toggle */}
        <div className="flex items-center justify-between gap-2 overflow-x-auto border-b border-rule bg-canvas/70 px-4 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:px-5">
          <div role="tablist" aria-label="Notification categories" className="flex items-center gap-1.5">
            {tabOptions.map(([key, label, count]) => {
              const active = effectiveTab === key;
              const isDangerTab = key === "hazards" && count > 0;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(key)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? isDangerTab
                        ? "border-danger bg-danger text-white shadow-2xs"
                        : "border-slate bg-slate text-white shadow-2xs"
                      : "border-rule bg-surface text-ink-2 hover:border-brand/40 hover:text-ink"
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className={`tnum rounded-full px-1.5 py-0.25 text-[0.65rem] font-bold ${
                      active
                        ? "bg-white/20 text-white"
                        : isDangerTab
                          ? "bg-danger-soft text-danger"
                          : "bg-sunken text-ink-3"
                    }`}
                  >
                    {int(count)}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-pressed={hideSystem}
            onClick={() => setHideSystemNotifications(!hideSystem)}
            title={
              hideSystem
                ? "Make Notices & System Alerts visible in Notifications"
                : "Hide Notices & System Alerts in Notifications"
            }
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${
              hideSystem
                ? "border-brand/40 bg-brand-soft/70 text-brand-strong hover:bg-brand-soft"
                : "border-rule bg-surface text-ink-2 hover:border-brand/40 hover:text-ink"
            }`}
          >
            {hideSystem ? (
              <>
                <Eye size={12.5} aria-hidden />
                <span>Show Notices &amp; System</span>
                {systemTotal > 0 && (
                  <span className="tnum rounded-full bg-brand/15 px-1.5 py-0.25 text-[0.65rem] font-bold text-brand-strong">
                    {int(systemTotal)}
                  </span>
                )}
              </>
            ) : (
              <>
                <EyeOff size={12.5} className="text-ink-3" aria-hidden />
                <span>Hide notices</span>
              </>
            )}
          </button>
        </div>

        {/* Body Feed */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5 sm:px-5">
          {snap.loading && !snap.payload ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-ink-3">
              <Loader2 size={22} className="animate-spin text-brand" aria-hidden />
              Loading live notifications&hellip;
            </div>
          ) : activeEmpty ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <span className="grid size-11 place-items-center rounded-2xl bg-brand-soft/75 text-brand-strong">
                <ShieldCheck size={22} aria-hidden />
              </span>
              <div className="font-display text-sm font-bold text-ink">
                {effectiveTab === "hazards"
                  ? "No negative-stock hazard sales"
                  : effectiveTab === "sales"
                    ? "No live sales received in this tab yet"
                    : effectiveTab === "system"
                      ? "No active notices or system warnings"
                      : "All clear — no active alerts"}
              </div>
              <p className="max-w-[34ch] text-xs text-ink-3">
                {effectiveTab === "sales"
                  ? "New BUSY invoices posted while you keep this app open will stream here automatically."
                  : hideSystem
                    ? "Watching live negative-stock hazards and incoming sales bills."
                    : "When a product is sold under negative stock or an urgent notice is posted, it appears here immediately."}
              </p>
              {hideSystem && effectiveTab === "all" && (
                <button
                  type="button"
                  onClick={() => setHideSystemNotifications(false)}
                  className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-brand/35 bg-brand-soft/60 px-3 py-1 text-xs font-semibold text-brand-strong transition-colors hover:bg-brand-soft"
                >
                  <Eye size={12.5} aria-hidden />
                  <span>
                    {systemTotal > 0
                      ? `Show ${int(systemTotal)} hidden notice${systemTotal === 1 ? "" : "s"} & system alert${systemTotal === 1 ? "" : "s"}`
                      : "Show Notices & System Alerts"}
                  </span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {/* 1. Negative Stock Hazard Sales */}
              {showHazards && hazards.length > 0 && (
                <section aria-label="Negative stock hazard sales">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-1.5 text-[0.7rem] font-extrabold uppercase tracking-[0.12em] text-danger">
                      <Siren size={13} aria-hidden />
                      Negative Stock Hazard Sales ({hazards.length})
                    </h3>
                    <Link
                      href="/dashboard#stock-hazard"
                      onClick={() => {
                        markIdsSeen(hazards.map((h) => h.id));
                        closeNotificationCenter();
                      }}
                      className="inline-flex items-center gap-0.5 text-[0.72rem] font-semibold text-danger hover:underline"
                    >
                      Dashboard zone
                      <ArrowUpRight size={12} aria-hidden />
                    </Link>
                  </div>

                  <ul className="flex flex-col gap-2">
                    {hazards.slice(0, 12).map((h) => {
                      const unread = !snap.seenIds.has(h.id);
                      const hideMoney = privacyHidden || h.lineAmount === null;
                      return (
                        <li
                          key={h.id}
                          onClick={() => markIdsSeen([h.id])}
                          className={`rounded-xl border p-3 transition-colors ${
                            unread
                              ? "border-danger/40 bg-danger-soft/45"
                              : "border-rule bg-canvas/55 hover:border-danger/30"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="mb-1 flex flex-wrap items-center gap-1.5">
                                {unread && <span className="size-2 rounded-full bg-danger" aria-label="Unread" />}
                                <span
                                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.62rem] font-extrabold uppercase tracking-wider ${
                                    h.liveNow
                                      ? "bg-danger text-[#fef08a]"
                                      : h.wasAlreadyNegative
                                        ? "border border-danger/35 bg-danger-soft text-danger"
                                        : "border border-coconut/35 bg-coconut-soft text-coconut-ink"
                                  }`}
                                >
                                  <AlertTriangle size={10} aria-hidden />
                                  {h.liveNow ? "Live now" : h.wasAlreadyNegative ? "Critical" : "Below 0"}
                                </span>
                                <span className="tnum text-[0.68rem] text-ink-3">{date(h.dateIso)}</span>
                              </div>

                              <div className="text-xs font-bold leading-snug text-ink sm:text-[0.82rem]">
                                {h.itemName}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.72rem] text-ink-2">
                                <span className="inline-flex items-center gap-1">
                                  <Receipt size={11} className="text-ink-3" aria-hidden />
                                  <span className="tnum font-mono font-semibold text-ink">{h.invoiceNo}</span>
                                  <span className="text-ink-3">({h.counterType})</span>
                                </span>
                                <span className="truncate text-ink-3">· {h.party || "Walk-in"}</span>
                              </div>
                            </div>

                            <div className="shrink-0 text-right">
                              <div className="tnum rounded-lg border border-danger/35 bg-danger-soft px-2 py-1 text-xs font-extrabold text-danger">
                                {qty(h.currentStock)} {h.unit}
                              </div>
                              <div className="tnum mt-1 text-[0.68rem] text-ink-3">
                                Sold {qty(h.soldQty)}
                                {!hideMoney && h.lineAmount !== null ? ` · Rs ${money(h.lineAmount)}` : ""}
                              </div>
                            </div>
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-rule/70 pt-2 text-[0.72rem]">
                            <span className="tnum text-ink-3">
                              Before: <strong className="font-semibold text-ink-2">{qty(h.stockBefore)} {h.unit}</strong>
                            </span>
                            <div className="flex items-center gap-2">
                              {canItems && (
                                <Link
                                  href={`/items/${h.itemCode}`}
                                  onClick={() => {
                                    markIdsSeen([h.id]);
                                    closeNotificationCenter();
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-danger/35 bg-surface px-2 py-0.5 font-semibold text-danger transition-colors hover:bg-danger hover:text-white"
                                >
                                  <Package size={11} aria-hidden />
                                  Check stock
                                </Link>
                              )}
                              {canSales && (
                                <Link
                                  href={`/sales/${h.vchCode}`}
                                  onClick={() => {
                                    markIdsSeen([h.id]);
                                    closeNotificationCenter();
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-rule bg-surface px-2 py-0.5 font-semibold text-brand-strong transition-colors hover:border-brand"
                                >
                                  Bill
                                  <ArrowUpRight size={11} aria-hidden />
                                </Link>
                              )}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {/* 2. System & Security Alerts + Shop Notices */}
              {showSystem && (systemAlerts.length > 0 || notices.length > 0) && (
                <section aria-label="Shop notices and system alerts">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-1.5 text-[0.7rem] font-extrabold uppercase tracking-[0.12em] text-ink-3">
                      <Megaphone size={13} aria-hidden />
                      Notices &amp; System Alerts ({systemTotal})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setHideSystemNotifications(true)}
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[0.7rem] font-semibold text-ink-3 transition-colors hover:bg-sunken hover:text-ink"
                      title="Hide Notices & System Alerts"
                    >
                      <EyeOff size={11.5} aria-hidden />
                      Hide
                    </button>
                  </div>

                  <ul className="flex flex-col gap-2">
                    {systemAlerts.map((sys) => {
                      const unread = !snap.seenIds.has(sys.id);
                      const toneCls =
                        sys.severity === "danger"
                          ? "border-danger/35 bg-danger-soft/50 text-danger"
                          : sys.severity === "warning"
                            ? "border-coconut/40 bg-coconut-soft/60 text-coconut-ink"
                            : "border-credit/30 bg-credit-soft/50 text-credit";
                      return (
                        <li
                          key={sys.id}
                          className={`flex items-start justify-between gap-3 rounded-xl border p-3 ${toneCls}`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-xs font-bold">
                              {unread && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
                              <ShieldAlert size={13} className="shrink-0" aria-hidden />
                              <span>{sys.title}</span>
                            </div>
                            <p className="mt-0.5 text-xs opacity-90">{sys.detail}</p>
                          </div>
                          <Link
                            href={sys.href}
                            onClick={() => {
                              markIdsSeen([sys.id]);
                              closeNotificationCenter();
                            }}
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-current/30 bg-surface/85 px-2.5 text-[0.7rem] font-semibold text-ink transition-colors hover:bg-surface"
                          >
                            {sys.actionLabel}
                            <ArrowUpRight size={11} aria-hidden />
                          </Link>
                        </li>
                      );
                    })}

                    {notices.map((n) => {
                      const unread = !snap.seenIds.has(n.id);
                      const toneCls =
                        n.tone === "urgent"
                          ? "border-danger/35 bg-danger-soft/45"
                          : n.tone === "warning"
                            ? "border-coconut/40 bg-coconut-soft/50"
                            : "border-credit/30 bg-credit-soft/40";
                      return (
                        <li
                          key={n.id}
                          onClick={() => markIdsSeen([n.id])}
                          className={`rounded-xl border p-3 ${toneCls}`}
                        >
                          <div className="flex items-center justify-between gap-2 text-[0.68rem] font-semibold uppercase tracking-wider text-ink-3">
                            <span className="inline-flex items-center gap-1.5">
                              {unread && <span className="size-1.5 rounded-full bg-brand" aria-hidden />}
                              Shop Notice · {n.tone}
                            </span>
                            <span className="tnum">
                              {date(n.from)} – {date(n.to)}
                            </span>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-ink">{n.message}</p>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {/* 3. Live Sales Arrived in This Session */}
              {showSales && liveSales.length > 0 && (
                <section aria-label="Recent live sales">
                  <h3 className="mb-2 flex items-center gap-1.5 text-[0.7rem] font-extrabold uppercase tracking-[0.12em] text-brand-strong">
                    <Sparkles size={13} aria-hidden />
                    Live Sales This Session ({liveSales.length})
                  </h3>

                  <ul className="flex flex-col gap-2">
                    {liveSales.map((s) => {
                      const unread = !snap.seenIds.has(s.id);
                      const hideMoney = privacyHidden || s.hidden || s.amount === null;
                      const isDealer = s.channel === "dealer";
                      return (
                        <li
                          key={s.id}
                          onClick={() => markIdsSeen([s.id])}
                          className={`flex items-center justify-between gap-3 rounded-xl border p-3 ${
                            unread ? "border-brand/35 bg-brand-soft/35" : "border-rule bg-canvas/55"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {unread && <span className="size-1.5 rounded-full bg-brand" aria-hidden />}
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.64rem] font-semibold ${
                                  isDealer ? "bg-coconut-soft text-coconut-ink" : "bg-brand-soft text-brand-strong"
                                }`}
                              >
                                {isDealer ? <Truck size={10} aria-hidden /> : <Store size={10} aria-hidden />}
                                {s.counterType}
                              </span>
                              <span className="tnum font-mono text-xs font-bold text-ink">{s.invoiceNo}</span>
                            </div>
                            <div className="mt-0.5 truncate text-xs text-ink-3">
                              {s.party || "Walk-in customer"}
                              {s.lines > 0 ? ` · ${s.lines} item${s.lines === 1 ? "" : "s"}` : ""}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2.5">
                            <div className="text-right">
                              {hideMoney ? (
                                <span className="inline-flex items-center gap-1 rounded bg-sunken px-1.5 py-0.5 text-[0.68rem] font-semibold text-ink-3">
                                  <EyeOff size={11} aria-hidden />
                                  Hidden
                                </span>
                              ) : (
                                <div className="tnum text-xs font-bold text-ink">LKR {money(s.amount!)}</div>
                              )}
                              {s.payment && !hideMoney && (
                                <div className="text-[0.66rem] text-ink-3">{s.payment}</div>
                              )}
                            </div>
                            <Link
                              href={`/sales/${s.vchCode}`}
                              onClick={() => {
                                markIdsSeen([s.id]);
                                closeNotificationCenter();
                              }}
                              aria-label={`Open invoice ${s.invoiceNo}`}
                              className="grid size-8 place-items-center rounded-lg border border-rule bg-surface text-ink-2 transition-colors hover:border-brand hover:text-brand-strong"
                            >
                              <ArrowUpRight size={14} aria-hidden />
                            </Link>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {/* Collapsed indicator when Notices & System Alerts are hidden while other feed items are showing */}
              {hideSystem && effectiveTab === "all" && systemTotal > 0 && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-rule bg-canvas/55 px-3 py-2 text-xs text-ink-3">
                  <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                    <EyeOff size={12.5} className="shrink-0" aria-hidden />
                    <span className="truncate">
                      Notices &amp; System Alerts hidden ({int(systemTotal)})
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setHideSystemNotifications(false)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-brand/35 bg-brand-soft/65 px-2 py-0.5 text-[0.7rem] font-semibold text-brand-strong transition-colors hover:bg-brand-soft"
                  >
                    <Eye size={11.5} aria-hidden />
                    Show
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule bg-canvas/80 px-4 py-3 text-xs sm:px-5">
          <div className="flex min-w-0 items-center gap-2 text-ink-3">
            <span
              className={`size-2 shrink-0 rounded-full ${alarm?.enabled ? "bg-danger" : "bg-ink-3/40"}`}
              aria-hidden
            />
            <span className="truncate">
              {alarm
                ? alarm.enabled
                  ? `Hazard alarm: ${ALARM_MODE_TEXT[alarm.alarmMode]} · ${alarm.intervalSeconds}s`
                  : "Live hazard alarm is off"
                : "MKC Notification Center"}
            </span>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {isAdmin && <NegativeStockPreviewButton compact onTriggered={closeNotificationCenter} />}
            {isAdmin && (
              <Link
                href="/admin/settings?tab=alerts#negative-stock-alerts"
                onClick={closeNotificationCenter}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:text-brand-strong"
              >
                <Settings2 size={13} aria-hidden />
                Alert settings
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
