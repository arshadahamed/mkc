"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import {
  Activity,
  Ban,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock,
  Crown,
  Loader2,
  LogOut,
  Monitor,
  Radio,
  ShieldCheck,
  X,
} from "lucide-react";
import type { UserPresenceSummary } from "@/lib/presence";
import { signOutUserAction, toggleBlockUserAction } from "@/lib/admin-actions";
import { Tag } from "@/components/ui";

const POLL_MS = 10_000;

interface PresenceContextValue {
  online: Record<string, UserPresenceSummary>;
  meId: string;
  refreshNow: () => Promise<void>;
  markOfflineLocal: (userId: string) => void;
}

const PresenceContext = createContext<PresenceContextValue | null>(null);

function usePresence(): PresenceContextValue {
  const ctx = useContext(PresenceContext);
  if (!ctx) throw new Error("UserPresenceProvider is missing.");
  return ctx;
}

function screenLabel(path?: string): string | null {
  if (!path) return null;
  const p = path.split("?")[0];
  if (p === "/") return "Dashboard";
  if (p.startsWith("/sales")) return "Sales";
  if (p.startsWith("/payments")) return "Payments & receipts";
  if (p.startsWith("/customers")) return "Customers";
  if (p.startsWith("/price-list")) return "Price list";
  if (p.startsWith("/items")) return "Items & stock";
  if (p.startsWith("/accounts")) return "Accounts & ledgers";
  if (p.startsWith("/vouchers")) return "Purchases & returns";
  if (p.startsWith("/reports/customer-discounts")) return "Discounts report";
  if (p.startsWith("/reports")) return "Reports";
  if (p.startsWith("/analysis")) return "Analysis";
  if (p.startsWith("/years")) return "Financial years";
  if (p.startsWith("/search")) return "Search";
  if (p.startsWith("/account")) return "My account";
  if (/^\/admin\/users\/[^/]+\/activity/.test(p)) return "User activity dossier";
  if (p.startsWith("/admin/users")) return "Users & access";
  if (p.startsWith("/admin/devices")) return "Devices";
  if (p.startsWith("/admin/activity")) return "Activity log";
  if (p.startsWith("/admin/system")) return "Database & data";
  if (p.startsWith("/admin/settings")) return "Settings";
  return null;
}

function seenAgo(ts: number, now: number): string {
  const secs = Math.max(0, Math.round((now - ts) / 1000));
  if (secs < 10) return "just now";
  if (secs < 60) return `${secs}s ago`;
  return `${Math.round(secs / 60)}m ago`;
}

export function UserPresenceProvider({
  initial,
  initialAt,
  meId,
  children,
}: {
  initial: Record<string, UserPresenceSummary>;
  initialAt: number;
  meId: string;
  children: ReactNode;
}) {
  const [polled, setPolled] = useState<{ at: number; online: Record<string, UserPresenceSummary> } | null>(null);
  const [offlineOverrides, setOfflineOverrides] = useState<Record<string, number>>({});

  const refreshNow = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/users/presence", {
        cache: "no-store",
        credentials: "same-origin",
        redirect: "manual",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { now?: number; online?: Record<string, UserPresenceSummary> };
      if (data.online && typeof data.online === "object") {
        setPolled({ at: typeof data.now === "number" ? data.now : Date.now(), online: data.online });
      }
    } catch {
      // ignore transient network glitches
    }
  }, []);

  const markOfflineLocal = useCallback((userId: string) => {
    setOfflineOverrides((prev) => ({ ...prev, [userId]: Date.now() }));
  }, []);

  const online = useMemo(() => {
    const baseAt = polled && polled.at > initialAt ? polled.at : initialAt;
    const base = polled && polled.at > initialAt ? polled.online : initial;
    const entries = Object.entries(base).filter(([id]) => (offlineOverrides[id] ?? 0) < baseAt);
    return entries.length === Object.keys(base).length ? base : Object.fromEntries(entries);
  }, [polled, initial, initialAt, offlineOverrides]);

  useEffect(() => {
    let active = true;
    const poll = () => {
      if (!active || document.hidden) return;
      void refreshNow();
    };
    const timer = window.setInterval(poll, POLL_MS);
    const onVis = () => {
      if (!document.hidden && active) void refreshNow();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [refreshNow]);

  const value = useMemo(
    () => ({ online, meId, refreshNow, markOfflineLocal }),
    [online, meId, refreshNow, markOfflineLocal],
  );

  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
}

/** Live hero header pill summarizing online users (highlights when other people are currently logged in). */
export function OnlineHeroPill({ href, active }: { href: string; active: boolean }) {
  const { online, meId } = usePresence();
  const ids = Object.keys(online);
  const totalOnline = ids.length;
  const othersOnline = ids.filter((id) => id !== meId).length;

  return (
    <Link
      href={href}
      title={othersOnline > 0 ? `${othersOnline} other user${othersOnline === 1 ? "" : "s"} currently signed in` : "Show currently online users"}
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
        active
          ? "border-[#7fe0a5]/65 bg-[#1f6b47]/55 text-white"
          : othersOnline > 0
            ? "border-[#7fe0a5]/45 bg-[#1f6b47]/35 text-[#dcfce7] hover:bg-[#1f6b47]/50"
            : "border-white/15 bg-white/[0.07] text-[#e7f3ec] hover:border-[#7fe0a5]/45 hover:bg-white/[0.12]"
      }`}
    >
      <span className="dev-beacon text-[#7fe0a5]" aria-hidden />
      <strong className="tnum font-semibold text-white">{totalOnline}</strong>
      <span>
        {othersOnline > 0 ? `online (${othersOnline} other${othersOnline === 1 ? "" : "s"})` : "online now"}
      </span>
    </Link>
  );
}

/** Live hero KPI card for currently online accounts (links to ?status=online filter). */
export function OnlineKpiCard({ href, active }: { href: string; active: boolean }) {
  const { online, meId } = usePresence();
  const ids = Object.keys(online);
  const totalOnline = ids.length;
  const othersOnline = ids.filter((id) => id !== meId).length;

  return (
    <Link
      href={href}
      data-usr-spot
      data-usr-hero-item
      data-active={active ? "true" : undefined}
      className="usr-stat-card group/stat col-span-2 sm:col-span-1"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">Online now</span>
        <span className="dev-beacon text-[#7fe0a5]" aria-hidden />
      </div>
      <div className="tnum mt-2 font-display text-2xl font-bold leading-none tracking-tight text-white sm:text-[1.75rem]">
        {totalOnline}
      </div>
      <div className={`mt-1.5 truncate text-[0.72rem] ${othersOnline > 0 ? "font-medium text-[#a9d986]" : "text-[#9bb3ab]"}`}>
        {othersOnline > 0
          ? `${othersOnline} other ${othersOnline === 1 ? "user" : "users"} logged in`
          : "Only you right now"}
      </div>
    </Link>
  );
}

/** Live count pill for the toolbar's "Online" quick filter button. */
export function OnlineToolbarTab({ href, active }: { href: string; active: boolean }) {
  const { online } = usePresence();
  const count = Object.keys(online).length;

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-xl border px-3.5 text-xs font-medium transition-all ${
        active
          ? "border-brand bg-brand font-semibold text-white shadow-xs"
          : "border-brand/25 bg-brand-soft/45 text-brand-strong hover:border-brand/50 hover:bg-brand-soft/80"
      }`}
    >
      <span className={`size-2 rounded-full ${active ? "bg-[#a9d986]" : "bg-brand"}`} aria-hidden />
      <span>Online</span>
      <span
        className={`tnum rounded-full px-1.5 py-0.25 text-[0.7rem] font-semibold ${
          active ? "bg-white/20 text-white" : "bg-surface text-brand-strong"
        }`}
      >
        {count}
      </span>
    </Link>
  );
}

/** Shared Sign Out / Block / Unblock action handler hook for both card quick buttons and expanded inspector. */
function useUserControlActions(userId: string, username: string) {
  const router = useRouter();
  const { markOfflineLocal, refreshNow } = usePresence();
  const [pendingAction, setPendingAction] = useState<"signout" | "block" | "unblock" | null>(null);
  const [, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const runSignOut = useCallback(() => {
    if (pendingAction) return;
    if (!window.confirm(`Sign out @${username} from all devices? They will need to sign in again.`)) return;
    setFeedback(null);
    setPendingAction("signout");
    startTransition(async () => {
      const fd = new FormData();
      fd.set("id", userId);
      try {
        const res = await signOutUserAction({}, fd);
        if (res.error) {
          setFeedback({ kind: "error", text: res.error });
        } else {
          markOfflineLocal(userId);
          setFeedback({ kind: "ok", text: res.ok || `Signed out @${username}.` });
          router.refresh();
          void refreshNow();
        }
      } catch {
        setFeedback({ kind: "error", text: "Could not sign out this user. Try again." });
      } finally {
        setPendingAction(null);
      }
    });
  }, [pendingAction, username, userId, markOfflineLocal, router, refreshNow]);

  const runToggleBlock = useCallback(
    (block: boolean) => {
      if (pendingAction) return;
      const msg = block
        ? `Block @${username}? They will be signed out immediately and won't be able to sign in until unblocked.`
        : `Unblock @${username}? They will be able to sign in again.`;
      if (!window.confirm(msg)) return;
      setFeedback(null);
      setPendingAction(block ? "block" : "unblock");
      startTransition(async () => {
        const fd = new FormData();
        fd.set("id", userId);
        fd.set("block", block ? "1" : "0");
        try {
          const res = await toggleBlockUserAction({}, fd);
          if (res.error) {
            setFeedback({ kind: "error", text: res.error });
          } else {
            if (block) markOfflineLocal(userId);
            setFeedback({ kind: "ok", text: res.ok || (block ? `Blocked @${username}.` : `Unblocked @${username}.`) });
            router.refresh();
            void refreshNow();
          }
        } catch {
          setFeedback({ kind: "error", text: `Could not ${block ? "block" : "unblock"} this user. Try again.` });
        } finally {
          setPendingAction(null);
        }
      });
    },
    [pendingAction, username, userId, markOfflineLocal, router, refreshNow],
  );

  return { pendingAction, feedback, clearFeedback: () => setFeedback(null), runSignOut, runToggleBlock };
}

/**
 * Interactive card shell for each person in the Users & access directory.
 * Displays live Online status (pulsing avatar dot, Online pill, active device & screen)
 * and direct one-click Sign out / Block / Unblock controls cleanly outside the expand toggle.
 */
export function UserCardShell({
  userId,
  username,
  displayName,
  initialsText,
  role,
  active,
  isMe,
  isSuper = false,
  protectedFromMe = false,
  canViewLogs = true,
  activityCount = 0,
  lastLoginText,
  grantedCount,
  totalModules,
  moduleDots,
  twoStepBadge,
  children,
}: {
  userId: string;
  username: string;
  displayName: string;
  initialsText: string;
  role: "admin" | "viewer";
  active: boolean;
  isMe: boolean;
  isSuper?: boolean;
  protectedFromMe?: boolean;
  canViewLogs?: boolean;
  activityCount?: number;
  lastLoginText: string;
  grantedCount: number;
  totalModules: number;
  moduleDots: { key: string; has: boolean }[];
  twoStepBadge: { label: string; tone: "green" | "amber" } | null;
  children: ReactNode;
}) {
  const { online } = usePresence();
  const [open, setOpen] = useState(false);
  const { pendingAction, feedback, clearFeedback, runSignOut, runToggleBlock } = useUserControlActions(userId, username);

  const presence = active ? online[userId] : undefined;
  const isOnline = Boolean(presence?.online);
  const primaryDevice = presence?.devices[0];
  const currentScreen = screenLabel(presence?.currentPath);

  const avatarTone = !active
    ? "bg-danger-soft text-danger"
    : isOnline
      ? "bg-brand-soft text-brand-strong"
      : isMe
        ? "bg-credit-soft text-credit"
        : role === "admin"
          ? "bg-brand-soft/80 text-brand-strong"
          : "bg-sunken text-ink-2";

  const onlineTooltip = presence
    ? [
        primaryDevice?.label,
        currentScreen ? `Viewing ${currentScreen}` : null,
        presence.sessionsCount > 1 ? `${presence.sessionsCount} devices active` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined;

  return (
    <article
      className="usr-card"
      data-usr-card
      data-role={role}
      data-active={String(active)}
      data-me={isMe ? "true" : undefined}
      data-online={isOnline ? "true" : undefined}
      data-open={open ? "true" : undefined}
    >
      {/* Card Header Row (left side toggles inspector; right side holds sibling quick actions + Edit button) */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-3.5 pl-5 pr-4 transition-colors hover:bg-[#f9fbf8] dark:hover:bg-sunken/40 sm:gap-4 sm:py-4 sm:pl-6 sm:pr-5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-w-[min(100%,15rem)] flex-1 cursor-pointer items-start gap-3.5 text-left focus-visible:outline-none sm:items-center"
        >
          <span className={`usr-avatar ${avatarTone}`}>
            {initialsText}
            <span
              className={`absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-surface ${
                !active ? "bg-danger" : isOnline ? "usr-online-dot bg-[#16a34a]" : "bg-ink-3/40"
              }`}
              aria-hidden
            />
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span className={`font-display text-[0.975rem] font-semibold leading-snug ${active ? "text-ink" : "text-ink-3 line-through decoration-danger/45"}`}>
                {displayName}
              </span>
              <span className="rounded-md border border-rule bg-sunken/80 px-1.5 py-0.5 font-mono text-[0.72rem] font-medium text-ink-2">
                @{username}
              </span>
              {isMe && <Tag tone="teal">You</Tag>}
              {isOnline && (
                <span title={onlineTooltip} className="usr-online-pill">
                  <span className="usr-online-pill-dot" aria-hidden />
                  <span>Online</span>
                  {presence && presence.sessionsCount > 1 && (
                    <span className="tnum opacity-80">· {presence.sessionsCount}</span>
                  )}
                </span>
              )}
              {!active && <Tag tone="red">Blocked</Tag>}
            </span>

            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
              {isOnline ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-brand-strong">
                  <Radio size={12} className="shrink-0" aria-hidden />
                  <span>
                    Currently logged in
                    {primaryDevice?.label ? ` · ${primaryDevice.label}` : ""}
                    {currentScreen ? ` · ${currentScreen}` : ""}
                  </span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1">
                  <Clock size={12} className="opacity-70" aria-hidden />
                  {lastLoginText}
                </span>
              )}

              <span className="inline-flex items-center gap-1.5">
                <span className="inline-flex items-center gap-0.5" aria-hidden>
                  {moduleDots.map((m) => (
                    <span
                      key={m.key}
                      className={`h-2 w-1 rounded-full ${m.has ? (active ? "bg-brand/75" : "bg-ink-3/45") : "bg-rule"}`}
                    />
                  ))}
                </span>
                <span className="tnum text-[0.72rem] text-ink-3">
                  {role === "admin" ? "All screens" : `${grantedCount}/${totalModules} screens`}
                </span>
              </span>
            </span>
          </span>
        </button>

        {/* Right: Role / 2FA tags + Logs + Direct Sign out & Block/Unblock actions + Edit toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2 pl-[3.6rem] sm:ml-auto sm:justify-end sm:pl-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {isSuper ? (
              <span className="super-admin-badge">
                <Crown size={11.5} aria-hidden />
                Super Admin
              </span>
            ) : (
              <Tag tone={role === "admin" ? "green" : "grey"}>{role === "admin" ? "Administrator" : "Viewer"}</Tag>
            )}
            {twoStepBadge && <Tag tone={twoStepBadge.tone}>{twoStepBadge.label}</Tag>}
          </div>

          <div className="no-print flex flex-wrap items-center gap-1.5">
            {canViewLogs && (
              <Link
                href={`/admin/users/${userId}/activity`}
                title={`View full activity log and details for @${username}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-brand/30 bg-brand-soft/50 px-2.5 text-xs font-semibold text-brand-strong transition-colors hover:border-brand hover:bg-brand hover:text-white"
              >
                <Activity size={13} aria-hidden />
                <span>Logs</span>
                {activityCount > 0 && (
                  <span className="tnum rounded-full bg-surface/80 px-1.5 py-0.25 text-[0.66rem] font-bold text-ink-2">
                    {activityCount}
                  </span>
                )}
              </Link>
            )}

            {!isMe && !protectedFromMe && (active || isOnline) && (
              <button
                type="button"
                disabled={pendingAction !== null}
                onClick={runSignOut}
                title={`Sign out @${username} from all active devices`}
                className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors disabled:opacity-55 ${
                  isOnline
                    ? "border-coconut/45 bg-coconut-soft/65 text-coconut-ink hover:border-coconut hover:bg-coconut-soft"
                    : "border-rule bg-surface text-ink-2 hover:border-coconut/55 hover:bg-coconut-soft/45 hover:text-coconut-ink"
                }`}
              >
                {pendingAction === "signout" ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden />
                ) : (
                  <LogOut size={13} aria-hidden />
                )}
                <span>Sign out</span>
              </button>
            )}

            {!isMe && !protectedFromMe && active && (
              <button
                type="button"
                disabled={pendingAction !== null}
                onClick={() => runToggleBlock(true)}
                title={`Block @${username} and sign them out everywhere`}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-danger/35 bg-danger-soft/45 px-2.5 text-xs font-semibold text-danger transition-colors hover:border-danger hover:bg-danger hover:text-white disabled:opacity-55"
              >
                {pendingAction === "block" ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden />
                ) : (
                  <Ban size={13} aria-hidden />
                )}
                <span>Block</span>
              </button>
            )}

            {!isMe && !protectedFromMe && !active && (
              <button
                type="button"
                disabled={pendingAction !== null}
                onClick={() => runToggleBlock(false)}
                title={`Unblock @${username} so they can sign in again`}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-brand/35 bg-brand-soft/60 px-2.5 text-xs font-semibold text-brand-strong transition-colors hover:border-brand hover:bg-brand hover:text-white disabled:opacity-55"
              >
                {pendingAction === "unblock" ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden />
                ) : (
                  <ShieldCheck size={13} aria-hidden />
                )}
                <span>Unblock</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full border border-rule bg-canvas px-2.5 text-xs font-semibold text-ink-2 transition-colors hover:border-brand/40 hover:bg-brand-soft/50 hover:text-brand-strong"
            >
              <span>{open ? "Close" : protectedFromMe ? "Details" : "Edit"}</span>
              <ChevronDown size={14} className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`} aria-hidden />
            </button>
          </div>
        </div>
      </div>

      {/* Inline feedback banner after quick Sign out / Block / Unblock */}
      {feedback && (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`flex items-center justify-between gap-2 border-t px-5 py-2 text-xs font-medium ${
            feedback.kind === "error"
              ? "border-danger/25 bg-danger-soft/55 text-danger"
              : "border-brand/25 bg-brand-soft/55 text-brand-strong"
          }`}
        >
          <span className="flex items-center gap-2">
            {feedback.kind === "error" ? (
              <CircleAlert size={14} className="shrink-0" aria-hidden />
            ) : (
              <CheckCircle2 size={14} className="shrink-0" aria-hidden />
            )}
            {feedback.text}
          </span>
          <button
            type="button"
            onClick={clearFeedback}
            aria-label="Dismiss message"
            className="grid size-6 shrink-0 place-items-center rounded-md opacity-70 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Expandable Full Inspector */}
      {open && children}
    </article>
  );
}

/** Live session & access control panel shown inside the expanded user inspector. */
export function UserLiveSessionPanel({
  userId,
  username,
  active,
  isMe,
  protectedFromMe = false,
  canViewLogs = true,
  lastLoginText,
}: {
  userId: string;
  username: string;
  active: boolean;
  isMe: boolean;
  protectedFromMe?: boolean;
  canViewLogs?: boolean;
  lastLoginText: string;
}) {
  const { online } = usePresence();
  const { pendingAction, feedback, runSignOut, runToggleBlock } = useUserControlActions(userId, username);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(t);
  }, []);

  const presence = active ? online[userId] : undefined;
  const isOnline = Boolean(presence?.online);

  return (
    <section
      className={`rounded-xl border p-4 ${
        !active
          ? "border-danger/30 bg-danger-soft/25"
          : isOnline
            ? "border-brand/30 bg-gradient-to-br from-brand-soft/45 via-surface to-surface"
            : "border-rule bg-surface"
      }`}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
          <span
            className={`grid size-6 place-items-center rounded-md ${
              !active
                ? "bg-danger-soft text-danger"
                : isOnline
                  ? "bg-brand-soft text-brand-strong"
                  : "bg-sunken text-ink-2"
            }`}
          >
            {!active ? <Ban size={14} aria-hidden /> : <Radio size={14} aria-hidden />}
          </span>
          Live session &amp; access
        </h3>

        {!active ? (
          <Tag tone="red">Blocked</Tag>
        ) : isOnline ? (
          <span className="usr-online-pill">
            <span className="usr-online-pill-dot" aria-hidden />
            Online now
          </span>
        ) : (
          <Tag tone="grey">Offline</Tag>
        )}
      </div>

      {isOnline && presence ? (
        <ul className="mb-3 space-y-1.5">
          {presence.devices.map((d) => {
            const screen = screenLabel(d.path);
            return (
              <li
                key={d.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-brand/20 bg-surface/85 px-2.5 py-2 text-xs"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Monitor size={13} className="shrink-0 text-brand-strong" aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-ink">{d.label}</span>
                    {screen && <span className="block truncate text-[0.7rem] text-ink-3">Viewing {screen}</span>}
                  </span>
                </span>
                <span className="tnum shrink-0 text-[0.7rem] font-medium text-brand-strong">
                  {seenAgo(d.lastSeenAt, now)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mb-3 text-xs leading-relaxed text-ink-2">
          {!active
            ? "This account is blocked and cannot sign in. Unblock it below whenever you want to restore access."
            : `Not currently online. ${lastLoginText}.`}
        </p>
      )}

      {protectedFromMe ? (
        <p className="text-xs text-ink-3">
          Protected Super Administrator session. Only @{username} can sign out or manage this account.
        </p>
      ) : !isMe ? (
        <div className="flex flex-wrap items-center gap-2">
          {canViewLogs && (
            <Link
              href={`/admin/users/${userId}/activity`}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-brand/35 bg-brand-soft/55 px-3 text-xs font-semibold text-brand-strong transition-colors hover:border-brand hover:bg-brand hover:text-white"
            >
              <Activity size={13} aria-hidden />
              Full activity &amp; logs
            </Link>
          )}
          {active && (
            <button
              type="button"
              disabled={pendingAction !== null}
              onClick={runSignOut}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-rule bg-surface px-3 text-xs font-semibold text-ink-2 transition-colors hover:border-coconut/60 hover:bg-coconut-soft/45 hover:text-coconut-ink disabled:opacity-55"
            >
              {pendingAction === "signout" ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <LogOut size={13} aria-hidden />}
              Sign out everywhere
            </button>
          )}
          <button
            type="button"
            disabled={pendingAction !== null}
            onClick={() => runToggleBlock(active)}
            className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors disabled:opacity-55 ${
              active
                ? "border-danger/40 bg-danger-soft/50 text-danger hover:border-danger hover:bg-danger hover:text-white"
                : "border-brand bg-brand text-white hover:bg-brand-strong"
            }`}
          >
            {pendingAction === "block" || pendingAction === "unblock" ? (
              <Loader2 size={13} className="animate-spin" aria-hidden />
            ) : active ? (
              <Ban size={13} aria-hidden />
            ) : (
              <ShieldCheck size={13} aria-hidden />
            )}
            {active ? "Block account" : "Unblock account"}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-ink-3">This is your active session.</p>
          {canViewLogs && (
            <Link
              href={`/admin/users/${userId}/activity`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-brand/35 bg-brand-soft/55 px-2.5 text-xs font-semibold text-brand-strong hover:bg-brand hover:text-white"
            >
              <Activity size={13} aria-hidden />
              My full logs
            </Link>
          )}
        </div>
      )}

      {feedback && (
        <p
          aria-live="polite"
          className={`mt-2.5 text-xs font-medium ${feedback.kind === "error" ? "text-danger" : "text-brand-strong"}`}
        >
          {feedback.text}
        </p>
      )}
    </section>
  );
}
