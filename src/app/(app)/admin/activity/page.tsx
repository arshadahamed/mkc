import Link from "next/link";
import type { Metadata } from "next";
import { Activity, ArrowRight, ArrowUpRight, Clock, Crown, Download, Globe, Monitor, Search, ShieldAlert, ShieldCheck, Users, X } from "lucide-react";
import { requireLiveAdmin } from "@/lib/auth/session";
import { canInspectUserActivity, isSuperAdmin, superAdminNames } from "@/lib/auth/super-admin";
import { deviceSummary } from "@/lib/device-info";
import { getOnlineState } from "@/lib/presence";
import { listDevices, listUsers, readActivity, verifyActivityLog, type ActivityEntry } from "@/lib/store";
import { page, str, type SearchParams } from "@/lib/queries/common";
import { oneOf, readSort, sortRows, type SortOption } from "@/lib/sort";
import { DesktopTable, Field, NoCell, NoHead, Pagination, Tag } from "@/components/ui";
import { SortHeader, SortSelect } from "@/components/sort";
import { AdminSurfaceMotion } from "@/components/admin/admin-surface-motion";
import { appTime, int, isDay } from "@/lib/format";
import { hrefWith } from "@/lib/url";

export const metadata: Metadata = { title: "Activity log" };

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

/** Groups of events for the "What happened" filter. */
const KINDS = {
  all: { label: "Everything", short: "All", test: () => true },
  screens: { label: "Screens visited", short: "Screens", test: (a: string) => /^opened screen$/i.test(a) },
  signin: { label: "Sign-ins and sign-outs", short: "Sign-ins", test: (a: string) => /signed in|signed out|password accepted/i.test(a) },
  failed: { label: "Failed or blocked sign-ins", short: "Failed / blocked", test: (a: string) => /login failed|blocked|wrong password/i.test(a) },
  security: { label: "Passwords and two-step", short: "Security", test: (a: string) => /password|two-step|recovery code|lockout|hidden figures/i.test(a) },
  users: { label: "Users and access changes", short: "Users", test: (a: string) => /user|administrator/i.test(a) && !/signed/i.test(a) },
  exports: { label: "Exports", short: "Exports", test: (a: string) => /export/i.test(a) },
  data: { label: "Restores, sync and database", short: "Database", test: (a: string) => /restore|sync|backup|connection/i.test(a) },
  settings: { label: "Settings", short: "Settings", test: (a: string) => /settings/i.test(a) },
} as const;
type Kind = keyof typeof KINDS;

const SORTS = {
  at: { sql: "at", dir: "desc", label: "When" },
  username: { sql: "username", dir: "asc", label: "User" },
  action: { sql: "action", dir: "asc", label: "What happened" },
} as const satisfies Record<string, SortOption>;

function localDayOf(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function buildRecentDayBuckets() {
  const now = Date.now();
  const todayKey = localDayOf(new Date(now).toISOString());
  const dayBuckets = Array.from({ length: 7 }, (_, idx) => {
    const d = new Date(now - (6 - idx) * 86_400_000);
    return { key: localDayOf(d.toISOString()), count: 0 };
  });
  return { todayKey, dayBuckets };
}

export default async function ActivityPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const viewer = await requireLiveAdmin();
  const viewerIsSuper = isSuperAdmin(viewer);
  const sp = await searchParams;
  const user = str(sp, "user").toLowerCase();
  const rawQuery = str(sp, "q");
  const text = rawQuery.toLowerCase();
  const kind = oneOf(sp, "kind", Object.keys(KINDS) as Kind[]);
  const from = isDay(str(sp, "from")) ? str(sp, "from") : "";
  const to = isDay(str(sp, "to")) ? str(sp, "to") : "";
  const { key: sortKey, dir } = readSort(sp, SORTS, "at");
  const pg = page(sp, 100);

  const [rawLogs, allUsers, allDevices, logCheck] = await Promise.all([readActivity(5000), listUsers(), listDevices(), verifyActivityLog()]);
  const superNames = superAdminNames(allUsers);
  const isSuperName = (name: string) => superNames.has(name.trim().toLowerCase());
  const all = viewerIsSuper ? rawLogs : rawLogs.filter((e) => !isSuperName(e.username));
  const userByName = new Map(allUsers.map((u) => [u.username.toLowerCase(), u]));
  const deviceById = new Map(allDevices.map((d) => [d.id, d]));
  const { online } = getOnlineState();
  const countByUser = new Map<string, number>();
  for (const e of all) {
    const k = e.username.toLowerCase();
    countByUser.set(k, (countByUser.get(k) ?? 0) + 1);
  }
  const inspectablePeople = allUsers
    .filter((u) => canInspectUserActivity(viewer, u))
    .sort((a, b) => {
      if (isSuperAdmin(a) !== isSuperAdmin(b)) return isSuperAdmin(a) ? -1 : 1;
      const aOn = a.active && Boolean(online[a.id]?.online);
      const bOn = b.active && Boolean(online[b.id]?.online);
      if (aOn !== bOn) return aOn ? -1 : 1;
      return (countByUser.get(b.username.toLowerCase()) ?? 0) - (countByUser.get(a.username.toLowerCase()) ?? 0);
    });
  const resolveDevice = (e: ActivityEntry): string => {
    if (e.deviceId) {
      const rec = deviceById.get(e.deviceId);
      if (rec) return rec.label || deviceSummary(rec.info);
    }
    return e.device || "";
  };
  const users = [...new Set(all.map((e) => e.username))].sort((a, b) => a.localeCompare(b));

  const { todayKey, dayBuckets } = buildRecentDayBuckets();
  const bucketMap = new Map(dayBuckets.map((b) => [b.key, b]));

  const kindCounts = Object.fromEntries((Object.keys(KINDS) as Kind[]).map((k) => [k, 0])) as Record<Kind, number>;
  let todayCount = 0;
  let adminOpsCount = 0;

  for (const e of all) {
    const dk = localDayOf(e.at);
    if (dk === todayKey) todayCount += 1;
    const bucket = bucketMap.get(dk);
    if (bucket) bucket.count += 1;
    for (const k of Object.keys(KINDS) as Kind[]) {
      if (KINDS[k].test(e.action)) kindCounts[k] += 1;
    }
    if (KINDS.settings.test(e.action) || KINDS.exports.test(e.action) || KINDS.data.test(e.action) || KINDS.users.test(e.action)) {
      adminOpsCount += 1;
    }
  }
  const maxDayBucket = Math.max(1, ...dayBuckets.map((b) => b.count));

  const filtered = all.filter(
    (e: ActivityEntry) =>
      (!user || e.username.toLowerCase() === user) &&
      KINDS[kind].test(e.action) &&
      (!text || `${e.action} ${e.detail ?? ""} ${e.path ?? ""} ${resolveDevice(e)} ${e.ip ?? ""}`.toLowerCase().includes(text)) &&
      (!from || localDayOf(e.at) >= from) &&
      (!to || localDayOf(e.at) <= to),
  );
  const sorted = sortRows(filtered, (e) => (sortKey === "at" ? e.at : sortKey === "username" ? e.username.toLowerCase() : e.action.toLowerCase()), dir);
  const entries = sorted.slice(pg.offset, pg.offset + pg.pageSize);
  const sort = { key: sortKey, dir };
  const H = { sort, base: "/admin/activity", sp };
  const hasFilters = Boolean(rawQuery || user || kind !== "all" || from || to || !(sortKey === "at" && dir === "desc"));

  return (
    <AdminSurfaceMotion className="act-page">
      {/* Monsoon Slate Security Audit Hero */}
      <header className="act-hero mb-5 p-5 sm:p-6 lg:p-7">
        <div className="act-rim-beam" aria-hidden />
        <div className="act-hero-lines" aria-hidden />

        <div className="relative z-10 flex flex-col gap-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              {kindCounts.failed > 0 ? (
                <Link
                  href={hrefWith("/admin/activity", sp, { kind: "failed", page: null })}
                  className="mb-2.5 inline-flex items-center gap-2 rounded-full border border-[#fca5a5]/35 bg-[#b42318]/25 px-3 py-1 text-[0.72rem] font-medium text-[#fecaca] backdrop-blur-xs transition-colors hover:bg-[#b42318]/35"
                >
                  <span className="dev-beacon text-[#fca5a5]" aria-hidden />
                  {int(kindCounts.failed)} failed or blocked sign-in event{kindCounts.failed === 1 ? "" : "s"} recorded
                  <ArrowRight size={12} aria-hidden />
                </Link>
              ) : (
                <div className="mb-2.5 inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1 text-[0.72rem] font-medium text-[#d7ebe0] backdrop-blur-xs">
                  <span className="dev-beacon text-[#7fe0a5]" aria-hidden />
                  Audit trail active &middot; No blocked sign-ins
                </div>
              )}

              <h1 className="font-display text-[1.7rem] font-bold leading-tight tracking-tight text-white md:text-[2rem]">
                Activity log
              </h1>
              <p className="mt-1.5 max-w-[68ch] text-sm leading-relaxed text-[#bdd0c9]">
                Sign-ins, failed attempts, user changes, exports and restores in this web app. BUSY&rsquo;s own audit trail is shown on each voucher.
              </p>
              {logCheck.state !== "empty" && (
                <p
                  role={logCheck.state === "broken" ? "alert" : undefined}
                  className={`mt-2 flex max-w-[78ch] items-start gap-2 text-[0.8rem] leading-relaxed ${
                    logCheck.state === "broken" ? "text-[#fecaca]" : logCheck.state === "intact" ? "text-[#bfe9cf]" : "text-[#fde68a]"
                  }`}
                >
                  {logCheck.state === "intact" ? (
                    <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[#7fe0a5]" aria-hidden />
                  ) : (
                    <ShieldAlert size={15} className={`mt-0.5 shrink-0 ${logCheck.state === "broken" ? "text-[#fca5a5]" : "text-[#fcd34d]"}`} aria-hidden />
                  )}
                  <span>
                    {logCheck.state === "intact" &&
                      `Tamper check: ${int(logCheck.checked)} entr${logCheck.checked === 1 ? "y" : "ies"} verified, none changed or removed${
                        logCheck.before ? `. ${int(logCheck.before)} older entr${logCheck.before === 1 ? "y was" : "ies were"} written before checking began${logCheck.since ? ` on ${appTime(logCheck.since)}` : ""}.` : "."
                      }`}
                    {logCheck.state === "off" && "Tamper check is off: SESSION_SECRET isn\u2019t set, so new entries can\u2019t be signed."}
                    {(logCheck.state === "broken" || logCheck.state === "warning") &&
                      `${logCheck.state === "broken" ? "Tamper check failed" : "Tamper check"} at entry ${int(logCheck.problem?.line ?? 0)}${
                        logCheck.problem?.at ? ` (${appTime(logCheck.problem.at)})` : ""
                      }: ${logCheck.problem?.reason ?? ""}`}
                  </span>
                </p>
              )}
            </div>

            <div className="no-print flex flex-wrap items-center gap-2">
              <a
                href="/api/admin/activity-export"
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-white/15 bg-white/[0.08] px-4 text-xs font-semibold text-white backdrop-blur-xs transition-colors hover:border-[#7fe0a5]/45 hover:bg-white/[0.14] md:h-9"
              >
                <Download size={14} className="text-[#a9d986]" aria-hidden />
                Download full log (CSV)
              </a>
            </div>
          </div>

          {/* 4 Interactive Glassmorphic Telemetry Cards */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            <Link
              href="/admin/activity"
              data-admin-spot
              data-admin-hero-item
              data-active={kind === "all" && !user && !from && !to ? "true" : undefined}
              className="act-stat-card group/stat"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">Logged events</span>
                <Activity size={13} className="text-[#8ad7a9]" aria-hidden />
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none tracking-tight text-white sm:text-[1.7rem]">
                {int(all.length)}
              </div>
              <div className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">{int(todayCount)} recorded today</div>
            </Link>

            <Link
              href={hrefWith("/admin/activity", sp, { kind: "signin", page: null })}
              data-admin-spot
              data-admin-hero-item
              data-active={kind === "signin" ? "true" : undefined}
              className="act-stat-card group/stat"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">Sign-ins</span>
                <Users size={13} className="text-[#5eead4]" aria-hidden />
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none tracking-tight text-white sm:text-[1.7rem]">
                {int(kindCounts.signin)}
              </div>
              <div className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                {int(users.length)} distinct account{users.length === 1 ? "" : "s"}
              </div>
            </Link>

            <Link
              href={hrefWith("/admin/activity", sp, { kind: "failed", page: null })}
              data-admin-spot
              data-admin-hero-item
              data-tone="red"
              data-active={kind === "failed" ? "true" : undefined}
              className="act-stat-card group/stat"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">Failed / blocked</span>
                {kindCounts.failed > 0 ? (
                  <ShieldAlert size={13} className="text-[#fca5a5]" aria-hidden />
                ) : (
                  <ShieldCheck size={13} className="text-[#7fe0a5]" aria-hidden />
                )}
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none tracking-tight text-white sm:text-[1.7rem]">
                {int(kindCounts.failed)}
              </div>
              <div className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                {kindCounts.failed > 0 ? "Click to inspect" : "No security alerts"}
              </div>
            </Link>

            <Link
              href={hrefWith("/admin/activity", sp, { kind: "settings", page: null })}
              data-admin-spot
              data-admin-hero-item
              data-active={kind === "settings" ? "true" : undefined}
              className="act-stat-card group/stat"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">7-day cadence</span>
                <span className="tnum text-[0.7rem] font-semibold text-[#a9d986]">{int(adminOpsCount)} admin</span>
              </div>
              <div className="mt-2.5 flex h-8 items-end gap-1" aria-hidden>
                {dayBuckets.map((b) => (
                  <span
                    key={b.key}
                    title={`${b.key}: ${b.count} events`}
                    className="flex-1 rounded-t-sm bg-gradient-to-t from-[#1f6b47] to-[#a9d986]/90 transition-all"
                    style={{ height: `${Math.max(16, Math.round((b.count / maxDayBucket) * 100))}%` }}
                  />
                ))}
              </div>
              <div className="mt-1.5 truncate text-[0.7rem] text-[#9bb3ab]">Recent daily event volume</div>
            </Link>
          </div>
        </div>
      </header>

      {/* Individual User Activity Dossier Quick-Jump Strip */}
      {inspectablePeople.length > 0 && (
        <section aria-label="Inspect individual user logs" className="no-print uact-switcher-bar mb-5 p-3 sm:px-4" data-admin-reveal>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3">
              <Users size={12.5} aria-hidden />
              Inspect person
            </span>
            <div className="-mx-3 flex flex-1 items-center gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
              {inspectablePeople.map((u) => {
                const uOn = u.active && Boolean(online[u.id]?.online);
                const uCount = countByUser.get(u.username.toLowerCase()) ?? 0;
                const uSuper = isSuperAdmin(u);
                return (
                  <Link
                    key={u.id}
                    href={`/admin/users/${u.id}/activity`}
                    className="uact-switcher-pill"
                    title={`Open full individual activity & log dossier for ${u.displayName} (@${u.username})`}
                  >
                    <span className="relative grid size-5 place-items-center rounded-full bg-brand-soft text-[0.62rem] font-bold uppercase text-brand-strong">
                      {u.displayName.slice(0, 1)}
                      {uOn && <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full border border-surface bg-[#22c55e]" aria-hidden />}
                    </span>
                    <span className="truncate">{u.displayName}</span>
                    {uSuper && <Crown size={11.5} className="text-coconut" aria-hidden />}
                    <span className="tnum rounded-full bg-surface px-1.5 py-0.25 text-[0.65rem] font-semibold text-ink-3">
                      {int(uCount)}
                    </span>
                    <ArrowUpRight size={11} className="opacity-55" aria-hidden />
                  </Link>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Unified Category Pills, Search & Filter Bar */}
      <div className="act-toolbar no-print mb-5 flex flex-col gap-3.5 p-3.5 sm:p-4" data-admin-reveal>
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
                  href={hrefWith("/admin/activity", sp, { kind: k === "all" ? null : k, page: null })}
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
              href="/admin/activity"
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
              <span className="sr-only">Find in details</span>
              <Search size={15} className="pointer-events-none absolute left-3 text-ink-3" aria-hidden />
              <input
                name="q"
                type="search"
                defaultValue={rawQuery}
                placeholder="Search details, invoice codes, IP addresses…"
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
            <Field label="User">
              <select name="user" defaultValue={user} className="field-input">
                <option value="">Everyone</option>
                {users.map((u) => (
                  <option key={u} value={u.toLowerCase()}>
                    {u}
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
                ["username", "asc", "User A–Z"],
                ["action", "asc", "Event A–Z"],
              ]}
            />
          </div>
        </form>

        {(rawQuery || user || from || to) && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-rule/60 pt-2.5 text-xs">
            <span className="text-ink-3">Active filters:</span>
            {rawQuery && (
              <Link
                href={hrefWith("/admin/activity", sp, { q: null, page: null })}
                className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand-soft/60 px-2.5 py-0.5 font-medium text-brand-strong"
              >
                &ldquo;{rawQuery}&rdquo; <X size={11} aria-hidden />
              </Link>
            )}
            {user && (
              <Link
                href={hrefWith("/admin/activity", sp, { user: null, page: null })}
                className="inline-flex items-center gap-1 rounded-full border border-rule bg-canvas px-2.5 py-0.5 font-medium text-ink-2"
              >
                User: @{user} <X size={11} aria-hidden />
              </Link>
            )}
            {(from || to) && (
              <Link
                href={hrefWith("/admin/activity", sp, { from: null, to: null, page: null })}
                className="inline-flex items-center gap-1 rounded-full border border-rule bg-canvas px-2.5 py-0.5 font-medium text-ink-2"
              >
                Dates: {from || "…"} → {to || "…"} <X size={11} aria-hidden />
              </Link>
            )}
          </div>
        )}
      </div>

      {/* Audit Trail Panel */}
      <section className="sys-panel" data-admin-reveal>
        <div className="sys-panel-header">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-strong">
              <Clock size={16} aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold leading-tight text-ink">
                {kind === "all" ? "Audit trail" : KINDS[kind].label}
              </h2>
              <p className="text-xs text-ink-3">Showing latest up to 5,000 entries stored in the web app log.</p>
            </div>
          </div>
          <span className="tnum rounded-full border border-rule bg-surface px-3 py-1 text-xs font-semibold text-ink-2">
            {int(filtered.length)} event{filtered.length === 1 ? "" : "s"}
          </span>
        </div>

        {entries.length ? (
          <>
            {/* Mobile Vertical Connected Timeline */}
            <div className="print-hide p-4 lg:hidden">
              <ol className="dev-timeline flex flex-col gap-3.5">
                {entries.map((e, i) => {
                  const uRec = userByName.get(e.username.toLowerCase());
                  const devName = resolveDevice(e);
                  const uHref = uRec && canInspectUserActivity(viewer, uRec) ? `/admin/users/${uRec.id}/activity` : hrefWith("/admin/activity", sp, { user: e.username.toLowerCase(), page: null });
                  return (
                    <li key={`${e.at}-${i}`} className="dev-timeline-item rounded-xl border border-rule/80 bg-[#fafcf9] p-3 dark:bg-sunken/45">
                      <span className={`dev-timeline-dot ${dotTone(e.action)}`} aria-hidden />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Tag tone={tone(e.action)}>{e.action}</Tag>
                        <span data-public className="tnum text-[0.7rem] text-ink-3">{appTime(e.at)}</span>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                        <Link href={uHref} className="inline-flex items-center gap-1.5 font-semibold text-ink hover:text-brand-strong hover:underline">
                          <span className="grid size-5 place-items-center rounded-full bg-brand-soft text-[0.65rem] font-bold uppercase text-brand-strong">
                            {e.username.slice(0, 1)}
                          </span>
                          <span>{uRec?.displayName ?? e.username}</span>
                          {isSuperName(e.username) && <Crown size={11} className="text-coconut" aria-hidden />}
                        </Link>
                        {devName && (
                          <span className="inline-flex items-center gap-1 rounded border border-rule bg-surface px-1.5 py-0.5 text-[0.68rem] font-medium text-ink-2">
                            <Monitor size={10} aria-hidden />
                            {devName}
                          </span>
                        )}
                        {e.ip && (
                          <span className="inline-flex items-center gap-1 rounded bg-sunken px-1.5 py-0.5 font-mono text-[0.68rem] text-ink-3">
                            <Globe size={10} aria-hidden />
                            {e.ip}
                          </span>
                        )}
                      </div>
                      {e.detail && <p className="mt-1.5 break-words text-xs leading-relaxed text-ink-2">{e.detail}</p>}
                    </li>
                  );
                })}
              </ol>
            </div>

            {/* Desktop Ledger */}
            <DesktopTable at="lg">
              <table className="ledger">
                <thead>
                  <tr>
                    <NoHead />
                    <SortHeader label="When" k="at" dir="desc" {...H} />
                    <SortHeader label="User" k="username" dir="asc" {...H} />
                    <SortHeader label="What happened" k="action" dir="asc" {...H} />
                    <th>Details</th>
                    <th>Device</th>
                    <th>From</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e, i) => {
                    const uRec = userByName.get(e.username.toLowerCase());
                    const devName = resolveDevice(e);
                    const uHref = uRec && canInspectUserActivity(viewer, uRec) ? `/admin/users/${uRec.id}/activity` : hrefWith("/admin/activity", sp, { user: e.username.toLowerCase(), page: null });
                    return (
                      <tr key={`${e.at}-${i}`}>
                        <NoCell n={pg.offset + i + 1} />
                        <td data-public className="tnum whitespace-nowrap text-ink-2">
                          <span className="inline-flex items-center gap-2">
                            <span className={`size-2 shrink-0 rounded-full ${dotTone(e.action)}`} aria-hidden />
                            {appTime(e.at)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap">
                          <Link
                            href={uHref}
                            title={`Inspect full logs for @${e.username}`}
                            className="inline-flex items-center gap-2 font-medium text-ink hover:text-brand-strong hover:underline"
                          >
                            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-sunken text-[0.68rem] font-bold uppercase text-ink-2">
                              {e.username.slice(0, 1)}
                            </span>
                            <span>{e.username}</span>
                            {isSuperName(e.username) && <Crown size={11.5} className="text-coconut" aria-hidden />}
                          </Link>
                        </td>
                        <td className="whitespace-nowrap">
                          <Tag tone={tone(e.action)}>{e.action}</Tag>
                        </td>
                        <td className="max-w-[40ch] break-words text-ink-2">{e.detail}</td>
                        <td className="whitespace-nowrap">
                          {devName ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-rule bg-canvas px-2 py-0.5 text-xs text-ink-2">
                              <Monitor size={11} className="text-brand" aria-hidden />
                              <span className="max-w-[10rem] truncate">{devName}</span>
                            </span>
                          ) : (
                            <span className="text-xs text-ink-3/45">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap">
                          {e.ip && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-rule/80 bg-canvas px-2 py-0.5 font-mono text-[0.7rem] text-ink-3">
                              {e.ip}
                            </span>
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
              {all.length ? "No events match these filters" : "Nothing recorded yet"}
            </p>
            {all.length > 0 && (
              <Link
                href="/admin/activity"
                className="mt-3 inline-flex h-9 items-center rounded-lg border border-rule bg-canvas px-3.5 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
              >
                Clear filters
              </Link>
            )}
          </div>
        )}

        <Pagination base="/admin/activity" sp={sp} page={pg.page} pageSize={pg.pageSize} total={filtered.length} />
      </section>
    </AdminSurfaceMotion>
  );
}
