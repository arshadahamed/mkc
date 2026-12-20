import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  Calendar,
  ChevronDown,
  Clock,
  Crown,
  Download,
  ExternalLink,
  Globe,
  Laptop,
  Monitor,
  Radio,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tablet,
  Users,
  X,
} from "lucide-react";
import { requireLiveAdmin } from "@/lib/auth/session";
import { canInspectUserActivity, isSuperAdmin } from "@/lib/auth/super-admin";
import { deviceCode } from "@/lib/auth/devices";
import { deviceSummary } from "@/lib/device-info";
import { getOnlineState, screenNameForPath } from "@/lib/presence";
import { listDevices, listUsers, readActivity, type ActivityEntry } from "@/lib/store";
import { page, str, type SearchParams } from "@/lib/queries/common";
import { oneOf, readSort, sortRows, type SortOption } from "@/lib/sort";
import { DesktopTable, Field, NoCell, NoHead, Pagination, Tag } from "@/components/ui";
import { SortHeader, SortSelect } from "@/components/sort";
import { PrintButton } from "@/components/print-button";
import { AdminSurfaceMotion } from "@/components/admin/admin-surface-motion";
import { appTime, int, isDay } from "@/lib/format";
import { hrefWith } from "@/lib/url";

export const metadata: Metadata = { title: "User activity & logs" };

const KINDS = {
  all: { label: "All activity", short: "All", test: () => true },
  screens: { label: "Screens visited", short: "Screens", test: (a: string) => /^opened screen$/i.test(a) },
  signin: { label: "Sign-ins & sign-outs", short: "Sign-ins", test: (a: string) => /signed in|signed out|password accepted|new device/i.test(a) },
  failed: { label: "Failed or blocked", short: "Failed / blocked", test: (a: string) => /failed|blocked|wrong password/i.test(a) },
  security: { label: "Passwords & two-step", short: "Security", test: (a: string) => /password|two-step|recovery code|hidden figures|lockout/i.test(a) },
  exports: { label: "Exports", short: "Exports", test: (a: string) => /export/i.test(a) },
  admin: {
    label: "Admin & system changes",
    short: "Admin & changes",
    test: (a: string) => /user|device|settings|restore|sync|backup|connection|financial year|notice|cache|activity/i.test(a) && !/signed|opened screen/i.test(a),
  },
} as const;
type Kind = keyof typeof KINDS;

const SORTS = {
  at: { sql: "at", dir: "desc", label: "When" },
  action: { sql: "action", dir: "asc", label: "Event" },
  device: { sql: "device", dir: "asc", label: "Device" },
} as const satisfies Record<string, SortOption>;

function tone(action: string) {
  if (/failed|blocked|deleted|wrong password/i.test(action)) return "red" as const;
  if (/signed in|created|turned on|restore finished|approved/i.test(action)) return "green" as const;
  if (/opened screen/i.test(action)) return "teal" as const;
  if (/export|reset|changed|updated|turned off|started|renamed/i.test(action)) return "amber" as const;
  return "grey" as const;
}

function dotTone(action: string) {
  const t = tone(action);
  if (t === "red") return "bg-danger";
  if (t === "green") return "bg-brand";
  if (t === "teal") return "bg-credit";
  if (t === "amber") return "bg-coconut";
  return "bg-slate-2";
}

function localDayOf(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function initials(displayName: string, username: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[parts.length - 1]![0]}`.toUpperCase();
  return (parts[0] || username || "?").slice(0, 2).toUpperCase();
}

function ago(iso?: string): string {
  if (!iso) return "never";
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "recently";
  const mins = Math.max(0, Math.round((Date.now() - parsed) / 60_000));
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 36) return `${hrs}h ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

function build14DayBuckets() {
  const now = Date.now();
  const todayKey = localDayOf(new Date(now).toISOString());
  const buckets = Array.from({ length: 14 }, (_, idx) => {
    const d = new Date(now - (13 - idx) * 86_400_000);
    return { key: localDayOf(d.toISOString()), count: 0 };
  });
  return { todayKey, buckets };
}

function DeviceTypeIcon({ type }: { type: "desktop" | "mobile" | "tablet" | "unknown" }) {
  if (type === "mobile") return <Smartphone size={14} aria-hidden />;
  if (type === "tablet") return <Tablet size={14} aria-hidden />;
  if (type === "desktop") return <Monitor size={14} aria-hidden />;
  return <Laptop size={14} aria-hidden />;
}

export default async function UserActivityDossierPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const viewer = await requireLiveAdmin();
  const { id } = await params;
  const sp = await searchParams;

  const [allUsers, allDevices, allLogs] = await Promise.all([listUsers(), listDevices(), readActivity(25_000)]);
  const decodedId = decodeURIComponent(id);
  const target =
    allUsers.find((u) => u.id === decodedId) ??
    allUsers.find((u) => u.username.toLowerCase() === decodedId.toLowerCase());
  if (!target) notFound();

  const targetIsSuper = isSuperAdmin(target);
  if (!canInspectUserActivity(viewer, target)) {
    return (
      <div className="mx-auto max-w-2xl py-8">
        <div className="rounded-2xl border border-coconut/35 bg-surface p-6 text-center shadow-sm">
          <span className="mx-auto mb-3 grid size-12 place-items-center rounded-2xl bg-coconut-soft text-coconut-ink">
            <Crown size={24} aria-hidden />
          </span>
          <span className="super-admin-badge mx-auto mb-2">
            <Crown size={12} aria-hidden />
            Super Administrator Protected
          </span>
          <h1 className="font-display text-xl font-bold text-ink">Protected activity dossier</h1>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-2">
            <strong className="font-semibold text-ink">@{target.username}</strong> is the Super Administrator account. Only the Super Administrator can inspect this account&rsquo;s individual activity logs.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <Link
              href="/admin/users"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong"
            >
              <ArrowLeft size={14} aria-hidden />
              Back to Users &amp; access
            </Link>
            <Link
              href="/admin/activity"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rule bg-canvas px-4 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
            >
              Open Activity log
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const basePath = `/admin/users/${target.id}/activity`;
  const { online } = getOnlineState();
  const targetPresence = target.active ? online[target.id] : undefined;
  const isOnline = Boolean(targetPresence?.online);

  const userLogs = allLogs.filter((e) => e.username.toLowerCase() === target.username.toLowerCase());
  const userDevices = allDevices
    .filter((d) => d.users.some((u) => u.username.toLowerCase() === target.username.toLowerCase()))
    .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  const deviceById = new Map(allDevices.map((d) => [d.id, d]));

  const { todayKey, buckets: dayBuckets } = build14DayBuckets();
  const bucketMap = new Map(dayBuckets.map((b) => [b.key, b]));
  const kindCounts = Object.fromEntries((Object.keys(KINDS) as Kind[]).map((k) => [k, 0])) as Record<Kind, number>;

  const screenVisits = new Map<string, { label: string; path: string; count: number; lastAt: string }>();
  const ipStats = new Map<string, { count: number; lastAt: string }>();
  const deviceChoices = new Set<string>();
  let todayCount = 0;

  for (const d of userDevices) {
    deviceChoices.add(d.label || deviceSummary(d.info));
  }

  for (const e of userLogs) {
    const dk = localDayOf(e.at);
    if (dk === todayKey) todayCount += 1;
    const b = bucketMap.get(dk);
    if (b) b.count += 1;
    for (const k of Object.keys(KINDS) as Kind[]) {
      if (KINDS[k].test(e.action)) kindCounts[k] += 1;
    }
    const resolvedDev = (e.deviceId ? deviceById.get(e.deviceId)?.label : undefined) || e.device;
    if (resolvedDev) deviceChoices.add(resolvedDev);

    if (e.ip && e.ip !== "direct") {
      const prev = ipStats.get(e.ip);
      if (!prev) ipStats.set(e.ip, { count: 1, lastAt: e.at });
      else prev.count += 1;
    }

    if (e.path) {
      const cleanPath = e.path.split("?")[0]!;
      const label = screenNameForPath(cleanPath) ?? cleanPath;
      const prev = screenVisits.get(label);
      if (!prev) screenVisits.set(label, { label, path: cleanPath, count: 1, lastAt: e.at });
      else prev.count += 1;
    }
  }

  const maxDayBucket = Math.max(1, ...dayBuckets.map((b) => b.count));
  const topScreens = [...screenVisits.values()].sort((a, b) => b.count - a.count).slice(0, 6);
  const maxScreenHits = Math.max(1, ...topScreens.map((s) => s.count));
  const topIps = [...ipStats.entries()]
    .map(([ip, v]) => ({ ip, ...v }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  // Filters & sorting
  const rawQuery = str(sp, "q");
  const q = rawQuery.toLowerCase();
  const kind = oneOf(sp, "kind", Object.keys(KINDS) as Kind[]);
  const deviceFilter = str(sp, "device");
  const from = isDay(str(sp, "from")) ? str(sp, "from") : "";
  const to = isDay(str(sp, "to")) ? str(sp, "to") : "";
  const { key: sortKey, dir } = readSort(sp, SORTS, "at");
  const pg = page(sp, 75);

  const resolveDeviceName = (e: ActivityEntry): string => {
    if (e.deviceId) {
      const rec = deviceById.get(e.deviceId);
      if (rec) return rec.label || deviceSummary(rec.info);
    }
    return e.device || "";
  };

  const filtered = userLogs.filter((e) => {
    const devName = resolveDeviceName(e);
    if (!KINDS[kind].test(e.action)) return false;
    if (deviceFilter && devName.toLowerCase() !== deviceFilter.toLowerCase()) return false;
    if (from && localDayOf(e.at) < from) return false;
    if (to && localDayOf(e.at) > to) return false;
    if (q) {
      const hay = `${e.action} ${e.detail ?? ""} ${e.path ?? ""} ${devName} ${e.ip ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const sorted = sortRows(
    filtered,
    (e) => (sortKey === "at" ? e.at : sortKey === "action" ? e.action.toLowerCase() : resolveDeviceName(e).toLowerCase()),
    dir,
  );
  const entries = sorted.slice(pg.offset, pg.offset + pg.pageSize);
  const sort = { key: sortKey, dir };
  const H = { sort, base: basePath, sp };
  const hasFilters = Boolean(rawQuery || kind !== "all" || deviceFilter || from || to || !(sortKey === "at" && dir === "desc"));

  // Other inspectable users for 1-click switcher
  const switchableUsers = allUsers
    .filter((u) => canInspectUserActivity(viewer, u))
    .sort((a, b) => {
      if (isSuperAdmin(a) !== isSuperAdmin(b)) return isSuperAdmin(a) ? -1 : 1;
      const aOn = a.active && Boolean(online[a.id]?.online);
      const bOn = b.active && Boolean(online[b.id]?.online);
      if (aOn !== bOn) return aOn ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });

  const sortedDeviceChoices = [...deviceChoices].sort((a, b) => a.localeCompare(b));
  const exportHref = `/api/admin/activity-export?user=${encodeURIComponent(target.username)}`;

  return (
    <AdminSurfaceMotion className="space-y-4">
      {/* Monsoon Slate Individual User Activity Dossier Hero */}
      <header className="uact-hero p-5 sm:p-6">
        <div className="uact-rim-beam" aria-hidden />
        <div className="uact-hero-grid" aria-hidden />

        <div className="relative z-10">
          {/* Top Navigation Breadcrumb + Actions */}
          <div data-admin-hero-item className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/admin/users"
                className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1 text-xs font-semibold text-[#d9ebe2] transition-colors hover:border-[#7fe0a5]/45 hover:bg-white/[0.14] hover:text-white"
              >
                <ArrowLeft size={13} aria-hidden />
                Users &amp; access
              </Link>
              <Link
                href="/admin/activity"
                className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-xs font-medium text-[#b8cbc5] transition-colors hover:border-white/25 hover:text-white"
              >
                <Activity size={12} aria-hidden />
                All activity log
              </Link>
              {isOnline && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#7fe0a5]/40 bg-[#1f6b47]/40 px-2.5 py-1 text-[0.7rem] font-semibold text-[#bbf7d0]">
                  <span className="dev-beacon text-[#7fe0a5]" aria-hidden />
                  Online now
                  {targetPresence?.currentPath ? ` · ${screenNameForPath(targetPresence.currentPath) ?? targetPresence.currentPath}` : ""}
                </span>
              )}
            </div>

            <div className="no-print flex items-center gap-2">
              <a href={exportHref} className="uact-hero-btn" title={`Download full CSV log for @${target.username}`}>
                <Download size={14} className="text-[#a9d986]" aria-hidden />
                <span>Download CSV</span>
              </a>
              <PrintButton />
            </div>
          </div>

          {/* User Identity Header */}
          <div data-admin-hero-item className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3.5">
              <span
                className={`relative grid size-14 shrink-0 place-items-center rounded-2xl font-display text-lg font-bold shadow-md ${
                  targetIsSuper
                    ? "border border-[#fbbf24]/50 bg-gradient-to-br from-[#d97706]/40 to-[#1f6b47]/45 text-[#fef3c7]"
                    : "border border-white/15 bg-white/10 text-white"
                }`}
              >
                {initials(target.displayName, target.username)}
                <span
                  className={`absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full border-2 border-[#122428] ${
                    !target.active ? "bg-danger" : isOnline ? "bg-[#22c55e]" : "bg-[#64748b]"
                  }`}
                  aria-hidden
                />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate font-display text-2xl font-bold tracking-tight text-white sm:text-[1.85rem]">
                    {target.displayName}
                  </h1>
                  <span className="rounded-md border border-white/15 bg-white/8 px-2 py-0.5 font-mono text-xs font-semibold text-[#d3e4dc]">
                    @{target.username}
                  </span>
                  {targetIsSuper ? (
                    <span className="super-admin-badge" data-on-dark="true">
                      <Crown size={12} aria-hidden />
                      Super Administrator
                    </span>
                  ) : (
                    <span className="rounded-full border border-white/15 bg-white/8 px-2.5 py-0.5 text-[0.72rem] font-semibold text-[#d7ebe0]">
                      {target.role === "admin" ? "Administrator" : "Viewer"}
                    </span>
                  )}
                  {!target.active && (
                    <span className="rounded-full border border-[#fca5a5]/40 bg-[#b42318]/35 px-2.5 py-0.5 text-[0.72rem] font-semibold text-[#fecaca]">
                      Blocked
                    </span>
                  )}
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#b5cbc2]">
                  <span className="inline-flex items-center gap-1">
                    <Clock size={12} className="opacity-75" aria-hidden />
                    {target.lastLoginAt ? `Last sign-in ${appTime(target.lastLoginAt)}` : "Never signed in"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Calendar size={12} className="opacity-75" aria-hidden />
                    Created {appTime(target.createdAt).split(",")[0]}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <ShieldCheck size={12} className="opacity-75" aria-hidden />
                    {target.totp ? "Two-step enabled" : "Password only"}
                  </span>
                </p>
              </div>
            </div>
          </div>

          {/* 4 Frosted KPI Telemetry Cards */}
          <div data-admin-hero-item className="mt-5 grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            <div data-admin-spot className="uact-kpi-card">
              <div className="flex items-center justify-between gap-2 text-xs text-[#b8cbc5]">
                <span className="font-medium">Total logged events</span>
                <Activity size={14} className="text-[#8ad7a9]" aria-hidden />
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none text-white">{int(userLogs.length)}</div>
              <div className="mt-1.5 text-[0.72rem] text-[#9bb3ab]">{int(todayCount)} recorded today</div>
            </div>

            <div data-admin-spot data-tone={kindCounts.failed > 0 ? "red" : undefined} className="uact-kpi-card">
              <div className="flex items-center justify-between gap-2 text-xs text-[#b8cbc5]">
                <span className="font-medium">Sign-ins &amp; alerts</span>
                {kindCounts.failed > 0 ? (
                  <ShieldAlert size={14} className="text-[#fca5a5]" aria-hidden />
                ) : (
                  <ShieldCheck size={14} className="text-[#7fe0a5]" aria-hidden />
                )}
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none text-white">{int(kindCounts.signin)}</div>
              <div className={`mt-1.5 text-[0.72rem] ${kindCounts.failed > 0 ? "font-semibold text-[#fecaca]" : "text-[#9bb3ab]"}`}>
                {kindCounts.failed > 0 ? `${int(kindCounts.failed)} failed / blocked attempts` : "No failed attempts"}
              </div>
            </div>

            <div data-admin-spot className="uact-kpi-card">
              <div className="flex items-center justify-between gap-2 text-xs text-[#b8cbc5]">
                <span className="font-medium">Screens &amp; exports</span>
                <ExternalLink size={14} className="text-[#5eead4]" aria-hidden />
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none text-white">{int(kindCounts.screens)}</div>
              <div className="mt-1.5 text-[0.72rem] text-[#9bb3ab]">
                {int(screenVisits.size)} distinct screens · {int(kindCounts.exports)} CSV export{kindCounts.exports === 1 ? "" : "s"}
              </div>
            </div>

            <div data-admin-spot className="uact-kpi-card">
              <div className="flex items-center justify-between gap-2 text-xs text-[#b8cbc5]">
                <span className="font-medium">Devices &amp; network</span>
                <Monitor size={14} className="text-[#fde68a]" aria-hidden />
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none text-white">{int(userDevices.length)}</div>
              <div className="mt-1.5 text-[0.72rem] text-[#9bb3ab]">
                {int(ipStats.size)} distinct IP{ipStats.size === 1 ? "" : "s"} seen
              </div>
            </div>
          </div>

          {/* 14-Day Personal Activity Cadence Strip */}
          <div data-admin-hero-item className="mt-4 rounded-xl border border-white/10 bg-black/20 p-3 backdrop-blur-sm">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[0.72rem]">
              <span className="font-semibold uppercase tracking-wider text-[#b7cdc4]">14-day activity rhythm</span>
              <span className="tnum text-[#96b0a6]">
                {dayBuckets[0]?.key} → {dayBuckets[dayBuckets.length - 1]?.key}
              </span>
            </div>
            <div className="flex h-9 items-end gap-1.5" aria-hidden>
              {dayBuckets.map((b) => (
                <div key={b.key} className="group/bar relative flex h-full flex-1 items-end" title={`${b.key}: ${b.count} events`}>
                  <span
                    className={`w-full rounded-t-sm transition-all ${
                      b.count > 0
                        ? "bg-gradient-to-t from-[#1f6b47] via-[#34d399] to-[#fde68a]/90"
                        : "bg-white/10"
                    }`}
                    style={{ height: `${b.count > 0 ? Math.max(18, Math.round((b.count / maxDayBucket) * 100)) : 10}%` }}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* 1-Click Individual User Switcher */}
      {switchableUsers.length > 1 && (
        <section aria-label="Switch user dossier" className="no-print uact-switcher-bar p-3 sm:px-4">
          <div className="flex items-center gap-2.5">
            <span className="hidden shrink-0 items-center gap-1.5 text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3 sm:inline-flex">
              <Users size={12} aria-hidden />
              Inspect person
            </span>
            <div className="-mx-3 flex flex-1 items-center gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
              {switchableUsers.map((u) => {
                const isThis = u.id === target.id;
                const uOn = u.active && Boolean(online[u.id]?.online);
                const uSuper = isSuperAdmin(u);
                return (
                  <Link
                    key={u.id}
                    href={`/admin/users/${u.id}/activity`}
                    data-active={isThis ? "true" : undefined}
                    className="uact-switcher-pill"
                  >
                    <span
                      className={`relative grid size-5 place-items-center rounded-full text-[0.62rem] font-bold ${
                        isThis ? "bg-white/20 text-white" : "bg-brand-soft text-brand-strong"
                      }`}
                    >
                      {initials(u.displayName, u.username)}
                      {uOn && <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full border border-surface bg-[#22c55e]" aria-hidden />}
                    </span>
                    <span className="truncate">{u.displayName}</span>
                    {uSuper && <Crown size={11.5} className={isThis ? "text-[#fde68a]" : "text-coconut"} aria-hidden />}
                  </Link>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* 2-Column Individual Intelligence Deck: Devices + Visited Screens & IPs */}
      <div className="grid gap-4 xl:grid-cols-12">
        {/* Registered & Active Devices Used by This User */}
        <section className="uact-intel-card xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule/80 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-strong">
                <Monitor size={14} aria-hidden />
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-sm font-semibold text-ink">Devices used by {target.displayName}</h2>
                <p className="text-[0.72rem] text-ink-3">Nicknamed devices, sign-in counts, and live sessions</p>
              </div>
            </div>
            <Link href={`/admin/devices?q=${encodeURIComponent(target.username)}`} className="shrink-0 text-xs font-semibold text-brand-strong hover:underline">
              Manage in Devices →
            </Link>
          </div>

          {userDevices.length > 0 ? (
            <ul className="divide-y divide-rule/75">
              {userDevices.map((d) => {
                const uRec = d.users.find((u) => u.username.toLowerCase() === target.username.toLowerCase());
                const liveDev = targetPresence?.devices.find((ld) => ld.id === d.id);
                const code = deviceCode(d.id);
                const devLabel = d.label || deviceSummary(d.info);
                return (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`relative grid size-9 shrink-0 place-items-center rounded-xl ${
                          liveDev ? "bg-brand-soft text-brand-strong" : "bg-sunken text-ink-2"
                        }`}
                      >
                        <DeviceTypeIcon type={d.info.deviceType} />
                        {liveDev && <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-surface bg-[#22c55e]" aria-hidden />}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-display text-sm font-semibold text-ink">{devLabel}</span>
                          <span className="tnum rounded border border-rule bg-canvas px-1.5 py-0.5 font-mono text-[0.68rem] font-semibold text-ink-2">
                            {code}
                          </span>
                          <Tag tone={d.status === "approved" ? "green" : d.status === "pending" ? "amber" : "red"}>
                            {d.status === "approved" ? "Approved" : d.status === "pending" ? "Waiting" : "Blocked"}
                          </Tag>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-ink-3">
                          {d.label && <span>{deviceSummary(d.info)}</span>}
                          {liveDev ? (
                            <span className="inline-flex items-center gap-1 font-medium text-brand-strong">
                              <Radio size={11} aria-hidden />
                              Online{liveDev.path ? ` · ${screenNameForPath(liveDev.path) ?? liveDev.path}` : ""}
                            </span>
                          ) : (
                            <span>Last seen {ago(uRec?.lastAt ?? d.lastSeenAt)}</span>
                          )}
                          {d.ip && <span className="font-mono text-[0.7rem]">{d.ip}</span>}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="tnum rounded-full border border-rule bg-canvas px-2.5 py-0.5 text-xs font-semibold text-ink-2">
                        {int(uRec?.signIns ?? 0)} sign-in{(uRec?.signIns ?? 0) === 1 ? "" : "s"}
                      </span>
                      <Link
                        href={hrefWith(basePath, sp, { device: devLabel, page: null })}
                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-rule bg-surface px-2 text-[0.7rem] font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
                        title={`Filter logs to ${devLabel}`}
                      >
                        Filter
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="px-4 py-8 text-center text-xs text-ink-3">No registered browser devices recorded for this account yet.</p>
          )}
        </section>

        {/* Most Visited Screens & Network IP Addresses */}
        <section className="uact-intel-card xl:col-span-5">
          <div className="flex items-center justify-between gap-2 border-b border-rule/80 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-credit-soft text-credit">
                <Globe size={14} aria-hidden />
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-sm font-semibold text-ink">Top screens &amp; network IPs</h2>
                <p className="text-[0.72rem] text-ink-3">Where this person spends time &amp; connects from</p>
              </div>
            </div>
          </div>

          <div className="space-y-4 p-4">
            <div>
              <div className="mb-2 text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3">Most visited screens</div>
              {topScreens.length > 0 ? (
                <ul className="space-y-2">
                  {topScreens.map((s) => (
                    <li key={s.label}>
                      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                        <Link href={s.path} className="inline-flex min-w-0 items-center gap-1 truncate font-medium text-ink hover:text-brand-strong hover:underline">
                          <span className="truncate">{s.label}</span>
                          <ArrowUpRight size={11} className="shrink-0 opacity-60" aria-hidden />
                        </Link>
                        <span className="tnum shrink-0 font-semibold text-ink-2">{int(s.count)}</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-sunken">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#1f6b47] to-[#2dd4bf]"
                          style={{ width: `${Math.max(8, Math.round((s.count / maxScreenHits) * 100))}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-3">Screen navigation tracking begins as soon as this user opens pages.</p>
              )}
            </div>

            <div className="border-t border-rule/75 pt-3">
              <div className="mb-2 text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3">Network IP addresses</div>
              {topIps.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {topIps.map((item) => (
                    <Link
                      key={item.ip}
                      href={hrefWith(basePath, sp, { q: item.ip, page: null })}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-canvas px-2.5 py-1 font-mono text-[0.72rem] text-ink-2 transition-colors hover:border-brand hover:text-brand-strong"
                      title={`Last seen ${appTime(item.lastAt)} — click to filter`}
                    >
                      <Globe size={11} className="text-brand" aria-hidden />
                      <span>{item.ip}</span>
                      <span className="tnum rounded bg-sunken px-1 text-[0.65rem] font-semibold text-ink-3">{int(item.count)}</span>
                    </Link>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-ink-3">All recorded activity was on a direct local connection.</p>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* Category Filter Pills, Search, Device & Date Controls */}
      <div className="act-toolbar no-print flex flex-col gap-3.5 p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <nav
            aria-label="Event category"
            className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {(Object.keys(KINDS) as Kind[]).map((k) => {
              const activeKind = kind === k;
              return (
                <Link
                  key={k}
                  href={hrefWith(basePath, sp, { kind: k === "all" ? null : k, page: null })}
                  aria-current={activeKind ? "page" : undefined}
                  className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-all ${
                    activeKind
                      ? "border-slate bg-slate font-semibold text-white shadow-xs"
                      : "border-transparent bg-canvas/90 text-ink-2 hover:border-rule hover:bg-surface hover:text-ink"
                  }`}
                >
                  {k === "failed" && kindCounts.failed > 0 && (
                    <span className={`size-1.5 rounded-full ${activeKind ? "bg-[#fca5a5]" : "bg-danger"}`} aria-hidden />
                  )}
                  <span>{KINDS[k].short}</span>
                  <span
                    className={`tnum rounded-full px-1.5 py-0.25 text-[0.68rem] font-semibold ${
                      activeKind ? "bg-white/15 text-white" : "bg-surface text-ink-3"
                    }`}
                  >
                    {int(kindCounts[k])}
                  </span>
                </Link>
              );
            })}
          </nav>

          {hasFilters && (
            <Link
              href={basePath}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-rule bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:border-ink-3/50 hover:text-ink"
            >
              <X size={12} aria-hidden />
              Reset all
            </Link>
          )}
        </div>

        <form method="get" className="flex flex-col gap-3 border-t border-rule/70 pt-3">
          <input type="hidden" name="kind" value={kind} />

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <label className="dev-search-wrap min-w-0 flex-1">
              <span className="sr-only">Search this user&rsquo;s activity logs</span>
              <Search size={15} className="pointer-events-none absolute left-3 text-ink-3" aria-hidden />
              <input
                name="q"
                type="search"
                defaultValue={rawQuery}
                placeholder={`Search @${target.username}'s actions, screens, devices, or IP…`}
                className="dev-search-input"
              />
            </label>
            <button
              type="submit"
              className="h-10 shrink-0 rounded-xl bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-strong md:h-9 md:rounded-lg md:px-4 md:text-xs"
            >
              Apply
            </button>
          </div>

          <div className="act-filter-grid grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Device">
              <select name="device" defaultValue={deviceFilter} className="field-input">
                <option value="">All devices</option>
                {sortedDeviceChoices.map((dev) => (
                  <option key={dev} value={dev}>
                    {dev}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="From">
              <input type="date" name="from" defaultValue={from} className="field-input" />
            </Field>

            <Field label="To">
              <input type="date" name="to" defaultValue={to} className="field-input" />
            </Field>

            <SortSelect
              sort={sort}
              choices={[
                ["at", "desc", "Newest first"],
                ["at", "asc", "Oldest first"],
                ["action", "asc", "Event A–Z"],
                ["device", "asc", "Device A–Z"],
              ]}
            />
          </div>
        </form>
      </div>

      {/* Full Individual Audit Trail with Expandable Forensic Metadata */}
      <section className="sys-panel">
        <div className="sys-panel-header">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-strong">
              <Clock size={16} aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold leading-tight text-ink">
                Full activity log for {target.displayName} (@{target.username})
              </h2>
              <p className="text-xs text-ink-3">Click &ldquo;Inspect&rdquo; on any event to view complete timestamp, path, device, and IP metadata.</p>
            </div>
          </div>
          <span className="tnum rounded-full border border-rule bg-surface px-3 py-1 text-xs font-semibold text-ink-2">
            {int(filtered.length)} event{filtered.length === 1 ? "" : "s"}
          </span>
        </div>

        {entries.length > 0 ? (
          <>
            {/* Mobile Vertical Timeline */}
            <div className="print-hide p-4 lg:hidden">
              <ol className="dev-timeline flex flex-col gap-3.5">
                {entries.map((e, i) => {
                  const devName = resolveDeviceName(e);
                  return (
                    <li key={`${e.at}-${i}`} className="dev-timeline-item rounded-xl border border-rule/80 bg-[#fafcf9] p-3 dark:bg-sunken/45">
                      <span className={`dev-timeline-dot ${dotTone(e.action)}`} aria-hidden />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Tag tone={tone(e.action)}>{e.action}</Tag>
                        <span data-public className="tnum text-[0.7rem] text-ink-3">
                          {appTime(e.at)}
                        </span>
                      </div>
                      {e.detail && <p className="mt-1.5 break-words text-xs leading-relaxed text-ink">{e.detail}</p>}
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[0.7rem]">
                        {e.path && (
                          <Link
                            href={e.path}
                            className="inline-flex max-w-full items-center gap-1 break-all rounded border border-brand/25 bg-brand-soft/60 px-1.5 py-0.5 font-mono font-medium text-brand-strong"
                          >
                            {e.path}
                            <ArrowUpRight size={10} className="shrink-0" aria-hidden />
                          </Link>
                        )}
                        {devName && (
                          <span className="inline-flex items-center gap-1 rounded border border-rule bg-surface px-1.5 py-0.5 font-medium text-ink-2">
                            <Monitor size={10} aria-hidden />
                            {devName}
                          </span>
                        )}
                        {e.ip && (
                          <span className="inline-flex items-center gap-1 rounded bg-sunken px-1.5 py-0.5 font-mono text-ink-3">
                            <Globe size={10} aria-hidden />
                            {e.ip}
                          </span>
                        )}
                      </div>
                      <details className="mt-2 text-xs">
                        <summary className="cursor-pointer font-medium text-ink-3 hover:text-ink">Full log metadata</summary>
                        <dl className="uact-meta-box grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[0.69rem]">
                          <dt className="text-ink-3">UTC</dt>
                          <dd className="break-all text-ink">{e.at}</dd>
                          <dt className="text-ink-3">User</dt>
                          <dd className="text-ink">@{e.username}</dd>
                          <dt className="text-ink-3">Action</dt>
                          <dd className="text-ink">{e.action}</dd>
                          {e.path && (
                            <>
                              <dt className="text-ink-3">Path</dt>
                              <dd className="break-all text-ink">{e.path}</dd>
                            </>
                          )}
                          {devName && (
                            <>
                              <dt className="text-ink-3">Device</dt>
                              <dd className="text-ink">{devName}</dd>
                            </>
                          )}
                          {e.ip && (
                            <>
                              <dt className="text-ink-3">IP</dt>
                              <dd className="text-ink">{e.ip}</dd>
                            </>
                          )}
                        </dl>
                      </details>
                    </li>
                  );
                })}
              </ol>
            </div>

            {/* Desktop Sculpted Audit Table */}
            <DesktopTable at="lg">
              <table className="ledger">
                <thead>
                  <tr>
                    <NoHead />
                    <SortHeader label="When" k="at" dir="desc" {...H} />
                    <SortHeader label="Event" k="action" dir="asc" {...H} />
                    <th>Full Details</th>
                    <SortHeader label="Device" k="device" dir="asc" {...H} />
                    <th>From IP</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e, i) => {
                    const devName = resolveDeviceName(e);
                    const devRec = e.deviceId ? deviceById.get(e.deviceId) : undefined;
                    return (
                      <tr key={`${e.at}-${i}`}>
                        <NoCell n={pg.offset + i + 1} />
                        <td data-public className="tnum whitespace-nowrap align-top text-ink-2">
                          <div className="inline-flex items-center gap-2">
                            <span className={`size-2 shrink-0 rounded-full ${dotTone(e.action)}`} aria-hidden />
                            <span>{appTime(e.at)}</span>
                          </div>
                          <div className="pl-4 text-[0.69rem] text-ink-3">{ago(e.at)}</div>
                        </td>
                        <td className="whitespace-nowrap align-top">
                          <Tag tone={tone(e.action)}>{e.action}</Tag>
                        </td>
                        <td className="max-w-[34rem] align-top">
                          <div className="break-words text-ink">
                            {e.detail || <span className="text-ink-3">—</span>}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2">
                            {e.path && (
                              <Link
                                href={e.path}
                                className="inline-flex max-w-full items-center gap-1 break-all rounded border border-brand/25 bg-brand-soft/55 px-1.5 py-0.5 font-mono text-[0.69rem] font-medium text-brand-strong hover:bg-brand-soft"
                              >
                                {e.path}
                                <ArrowUpRight size={10} className="shrink-0" aria-hidden />
                              </Link>
                            )}
                            <details className="group/meta inline-block">
                              <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[0.7rem] font-semibold text-ink-3 hover:text-brand-strong">
                                <span>Inspect</span>
                                <ChevronDown size={11} className="transition-transform group-open/meta:rotate-180" aria-hidden />
                              </summary>
                              <dl className="uact-meta-box grid grid-cols-[auto_1fr] gap-x-3.5 gap-y-1 font-mono text-[0.7rem]">
                                <dt className="text-ink-3">UTC ISO</dt>
                                <dd className="break-all text-ink">{e.at}</dd>
                                <dt className="text-ink-3">User</dt>
                                <dd className="text-ink">
                                  {target.displayName} (@{e.username})
                                </dd>
                                <dt className="text-ink-3">Action</dt>
                                <dd className="text-ink">{e.action}</dd>
                                <dt className="text-ink-3">Detail</dt>
                                <dd className="break-words text-ink">{e.detail || "—"}</dd>
                                {e.path && (
                                  <>
                                    <dt className="text-ink-3">Route</dt>
                                    <dd className="break-all text-ink">{e.path}</dd>
                                  </>
                                )}
                                <dt className="text-ink-3">Device</dt>
                                <dd className="text-ink">
                                  {devName ? (
                                    <>
                                      {devName}
                                      {devRec ? ` (${deviceCode(devRec.id)})` : ""}
                                    </>
                                  ) : (
                                    "Not recorded"
                                  )}
                                </dd>
                                <dt className="text-ink-3">Network IP</dt>
                                <dd className="text-ink">{e.ip || "Direct connection"}</dd>
                              </dl>
                            </details>
                          </div>
                        </td>
                        <td className="whitespace-nowrap align-top">
                          {devName ? (
                            devRec ? (
                              <Link
                                href={`/admin/devices?q=${encodeURIComponent(deviceCode(devRec.id))}`}
                                className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-canvas px-2 py-0.5 text-xs font-medium text-ink-2 hover:border-brand hover:text-brand-strong"
                              >
                                <Monitor size={11.5} className="text-brand" aria-hidden />
                                <span className="max-w-[11rem] truncate">{devName}</span>
                              </Link>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-canvas px-2 py-0.5 text-xs font-medium text-ink-2">
                                <Monitor size={11.5} className="opacity-70" aria-hidden />
                                <span className="max-w-[11rem] truncate">{devName}</span>
                              </span>
                            )
                          ) : (
                            <span className="text-xs text-ink-3/55">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap align-top">
                          {e.ip ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-rule/80 bg-canvas px-2 py-0.5 font-mono text-[0.7rem] text-ink-3">
                              {e.ip}
                            </span>
                          ) : (
                            <span className="text-xs text-ink-3/55">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </DesktopTable>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-sunken text-ink-3">
              <Activity size={22} aria-hidden />
            </span>
            <p className="font-display text-base font-semibold text-ink">
              {userLogs.length ? "No events match these filters" : `No activity recorded for @${target.username} yet`}
            </p>
            {hasFilters && (
              <Link
                href={basePath}
                className="mt-3 inline-flex h-9 items-center rounded-lg border border-rule bg-canvas px-3.5 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
              >
                Clear filters
              </Link>
            )}
          </div>
        )}

        <Pagination base={basePath} sp={sp} page={pg.page} pageSize={pg.pageSize} total={filtered.length} />
      </section>
    </AdminSurfaceMotion>
  );
}
