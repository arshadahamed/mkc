import Link from "next/link";
import type { Metadata } from "next";
import {
  Activity,
  ArrowRight,
  Calendar,
  Check as CheckIcon,
  Crown,
  Eye,
  KeyRound,
  Lock,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { requireLiveAdmin } from "@/lib/auth/session";
import { canInspectUserActivity, isSuperAdmin } from "@/lib/auth/super-admin";
import { getSettings, listUsers, MODULES, readActivity, type ActivityEntry, type AppUser, type Role } from "@/lib/store";
import { createUserAction, deleteUserAction, resetPasswordAction, resetTwoStepAction, updateUserAction } from "@/lib/admin-actions";
import { getOnlineState } from "@/lib/presence";
import {
  OnlineHeroPill,
  OnlineKpiCard,
  OnlineToolbarTab,
  UserCardShell,
  UserLiveSessionPanel,
  UserPresenceProvider,
} from "@/components/admin/users-presence-client";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { Field, Tag } from "@/components/ui";
import { SortSelect } from "@/components/sort";
import { oneOf, readSort, sortRows, type SortOption } from "@/lib/sort";
import { str, type SearchParams } from "@/lib/queries/common";
import { ActionForm } from "@/components/forms";
import { NewPasswordFields, PasswordInput } from "@/components/password-input";
import { UsersMotion } from "@/components/admin/users-motion";
import { appTime } from "@/lib/format";
import { AUTH_APPS, authAppName } from "@/lib/auth/auth-apps";
import { hrefWith } from "@/lib/url";

export const metadata: Metadata = { title: "Users & access" };

const fieldLabel = "flex flex-col gap-1.5 text-xs font-medium text-ink-3";

const USER_SORTS = {
  name: { sql: "displayName", dir: "asc", label: "Name" },
  username: { sql: "username", dir: "asc", label: "Username" },
  lastLogin: { sql: "lastLoginAt", dir: "desc", label: "Last sign-in" },
  created: { sql: "createdAt", dir: "desc", label: "Created" },
  online: { sql: "online", dir: "desc", label: "Online first" },
} as const satisfies Record<string, SortOption>;

function initials(displayName: string, username: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  const base = parts[0] || username || "?";
  return base.slice(0, 2).toUpperCase();
}

function RoleCards({ defaultRole, compact = false }: { defaultRole: Role; compact?: boolean }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-3">Role</legend>
      <div className="grid grid-cols-1 gap-2.5 xs:grid-cols-2">
        <label className="usr-role-card" data-role-opt="viewer" data-usr-spot>
          <input type="radio" name="role" value="viewer" defaultChecked={defaultRole === "viewer"} className="sr-only" />
          <span className="dev-radio-ring mt-0.5" aria-hidden />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-semibold leading-tight text-ink">
              <Eye size={14} className="shrink-0 text-ink-2" aria-hidden />
              Viewer
            </span>
            {!compact && <span className="mt-0.5 block text-xs text-ink-3">Opens only ticked screens.</span>}
            {compact && <span className="mt-0.5 block text-[0.7rem] text-ink-3">Selected screens</span>}
          </span>
        </label>

        <label className="usr-role-card" data-role-opt="admin" data-usr-spot>
          <input type="radio" name="role" value="admin" defaultChecked={defaultRole === "admin"} className="sr-only" />
          <span className="dev-radio-ring mt-0.5" aria-hidden />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-sm font-semibold leading-tight text-ink">
              <Shield size={14} className="shrink-0 text-brand-strong" aria-hidden />
              Admin
            </span>
            {!compact && <span className="mt-0.5 block text-xs text-ink-3">All screens &amp; settings.</span>}
            {compact && <span className="mt-0.5 block text-[0.7rem] text-ink-3">Full access</span>}
          </span>
        </label>
      </div>
    </fieldset>
  );
}

function PermissionMatrix({ selected, columns = 2, compact = false }: { selected: string[]; columns?: 1 | 2; compact?: boolean }) {
  return (
    <fieldset className="usr-perm-box flex flex-col gap-2.5">
      <legend className="sr-only">Screens a viewer can open</legend>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="usr-perm-hint-viewer font-medium text-ink-2">
          Screens this viewer can open
        </span>
        <span className="usr-perm-hint-admin items-center gap-1.5 font-semibold text-brand-strong">
          <CheckIcon size={13} aria-hidden />
          Administrators automatically see all {MODULES.length} screens
        </span>
        <span className="tnum text-[0.7rem] text-ink-3">{MODULES.length} screens</span>
      </div>

      <div
        className={`usr-perm-grid grid gap-1.5 ${columns === 2 ? "sm:grid-cols-2" : "grid-cols-1"} ${
          compact ? "max-h-56 overflow-y-auto pr-1" : ""
        }`}
      >
        {MODULES.map((m) => (
          <label key={m.key} className="dev-module-pill">
            <input
              type="checkbox"
              name="permissions"
              value={m.key}
              defaultChecked={selected.includes(m.key)}
              className="h-4 w-4 shrink-0 rounded accent-brand"
            />
            <span className="leading-snug">{m.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function UserCard({
  u,
  isMe,
  viewerIsSuper,
  minPwLen,
  recentLogs,
  activityCount,
}: {
  u: Omit<AppUser, "passwordHash">;
  isMe: boolean;
  viewerIsSuper: boolean;
  minPwLen: number;
  recentLogs: ActivityEntry[];
  activityCount: number;
}) {
  const targetIsSuper = isSuperAdmin(u);
  const protectedFromMe = targetIsSuper && !viewerIsSuper;
  const canViewLogs = viewerIsSuper || !targetIsSuper;
  const grantedCount = u.role === "admin" ? MODULES.length : u.permissions.length;
  const unusedRecovery = u.recoveryCodes?.filter((c) => !c.usedAt).length ?? 0;
  const lastLoginText = u.lastLoginAt ? `Last sign-in ${appTime(u.lastLoginAt)}` : "Never signed in";
  const twoStepBadge = u.totp
    ? { label: `Two-step: ${u.totp.app ? AUTH_APPS[u.totp.app].maker : "on"}`, tone: "green" as const }
    : u.role === "admin"
      ? { label: "No two-step", tone: "amber" as const }
      : null;

  return (
    <UserCardShell
      userId={u.id}
      username={u.username}
      displayName={u.displayName}
      initialsText={initials(u.displayName, u.username)}
      role={u.role}
      active={u.active}
      isMe={isMe}
      isSuper={targetIsSuper}
      protectedFromMe={protectedFromMe}
      canViewLogs={canViewLogs}
      activityCount={activityCount}
      lastLoginText={lastLoginText}
      grantedCount={grantedCount}
      totalModules={MODULES.length}
      moduleDots={MODULES.map((m) => ({ key: m.key, has: u.role === "admin" || u.permissions.includes(m.key) }))}
      twoStepBadge={twoStepBadge}
    >
      <div className="usr-inspector grid gap-4 border-t border-rule/80 bg-[#f4f7f3] p-4 dark:bg-canvas/75 sm:p-5 xl:grid-cols-12">
        {/* Left: Profile, Role, Status & Screen Permissions */}
        <section className="rounded-xl border border-rule bg-surface p-4 sm:p-5 xl:col-span-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-rule/75 pb-3">
            <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
              <span className="grid size-6 place-items-center rounded-md bg-brand-soft text-brand-strong">
                {targetIsSuper ? <Crown size={14} aria-hidden /> : <SlidersHorizontal size={14} aria-hidden />}
              </span>
              Profile &amp; screen permissions
            </h3>
            <span className="inline-flex items-center gap-1 text-xs text-ink-3">
              <Calendar size={12} aria-hidden />
              Created {appTime(u.createdAt).split(",")[0]}
            </span>
          </div>

          {protectedFromMe ? (
            <div className="rounded-xl border border-coconut/35 bg-coconut-soft/35 p-4 text-xs leading-relaxed text-ink-2">
              <div className="mb-1.5 flex items-center gap-2">
                <span className="super-admin-badge">
                  <Crown size={11.5} aria-hidden />
                  Super Administrator
                </span>
              </div>
              <p className="mt-1 text-sm font-semibold text-ink">{u.displayName} (@{u.username})</p>
              <p className="mt-1">
                This is the system&rsquo;s Super Administrator account with permanent full access to all {MODULES.length} screens, administration tools, and audit logs. Other administrators cannot edit, demote, block, reset, or delete this account.
              </p>
            </div>
          ) : (
            <ActionForm action={updateUserAction} submit="Save changes" className="usr-role-scope flex flex-col gap-4">
              <input type="hidden" name="id" value={u.id} />

              <div className="grid gap-3 sm:grid-cols-2">
                <label className={fieldLabel}>
                  Name
                  <input name="displayName" defaultValue={u.displayName} required className="field-input md:w-full" />
                </label>

                <div className="flex flex-col gap-1.5 text-xs font-medium text-ink-3">
                  <span>Username</span>
                  <div className="flex h-11 items-center justify-between rounded-lg border border-rule/80 bg-canvas px-3 font-mono text-sm text-ink-2 md:h-9 md:rounded-md md:text-[0.8125rem]">
                    <span className="truncate">@{u.username}</span>
                    <Lock size={13} className="shrink-0 opacity-50" aria-hidden />
                  </div>
                </div>
              </div>

              {targetIsSuper ? (
                <>
                  <input type="hidden" name="role" value="admin" />
                  <input type="hidden" name="active" value="on" />
                  <div className="flex items-start gap-2.5 rounded-xl border border-coconut/35 bg-coconut-soft/30 p-3.5 text-xs leading-relaxed text-ink-2">
                    <Crown size={15} className="mt-0.5 shrink-0 text-coconut-ink" aria-hidden />
                    <p>
                      <strong className="font-semibold text-ink">Super Administrator:</strong> permanent full access to all {MODULES.length} screens, individual activity dossiers, and audit maintenance. Role and active status are locked to prevent lockout.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <RoleCards defaultRole={u.role} />

                  <label className="dev-switch-card">
                    <input type="checkbox" name="active" value="on" defaultChecked={u.active} className="sr-only" />
                    <span className="flex min-w-0 items-start gap-3">
                      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft/75 text-brand-strong">
                        <UserCheck size={16} aria-hidden />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-ink">Account is active</span>
                        <span className="mt-0.5 block text-xs text-ink-3">
                          Turn off to sign them out everywhere and pause access while keeping their activity history.
                        </span>
                      </span>
                    </span>
                    <span className="dev-switch-track" aria-hidden>
                      <span className="dev-switch-thumb" />
                    </span>
                  </label>

                  <PermissionMatrix selected={u.permissions} columns={2} />
                </>
              )}
            </ActionForm>
          )}
        </section>

        {/* Right: Live session, Recent Activity Preview, Security & Lifecycle Controls */}
        <div className="flex flex-col gap-4 xl:col-span-5">
          <UserLiveSessionPanel
            userId={u.id}
            username={u.username}
            active={u.active}
            isMe={isMe}
            protectedFromMe={protectedFromMe}
            canViewLogs={canViewLogs}
            lastLoginText={lastLoginText}
          />

          {/* Recent Activity & Direct Dossier Link */}
          {canViewLogs && (
            <section className="rounded-xl border border-rule bg-surface p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
                  <span className="grid size-6 place-items-center rounded-md bg-brand-soft text-brand-strong">
                    <Activity size={14} aria-hidden />
                  </span>
                  Recent activity
                </h3>
                <Link
                  href={`/admin/users/${u.id}/activity`}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand-strong hover:underline"
                >
                  Full logs ({activityCount})
                  <ArrowRight size={12} aria-hidden />
                </Link>
              </div>

              {recentLogs.length > 0 ? (
                <ul className="space-y-2">
                  {recentLogs.map((e, idx) => (
                    <li key={`${e.at}-${idx}`} className="rounded-lg border border-rule/75 bg-canvas/75 px-3 py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-ink">{e.action}</span>
                        <span className="tnum shrink-0 text-[0.68rem] text-ink-3">{appTime(e.at)}</span>
                      </div>
                      {e.detail && <div className="mt-0.5 truncate text-[0.72rem] text-ink-2">{e.detail}</div>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-3">No recent activity recorded yet.</p>
              )}
            </section>
          )}

          {/* Password Reset */}
          {!protectedFromMe && (
            <section className="rounded-xl border border-rule bg-surface p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
                  <span className="grid size-6 place-items-center rounded-md bg-sunken text-ink-2">
                    <KeyRound size={14} aria-hidden />
                  </span>
                  Reset password
                </h3>
                {u.passwordChangedAt && (
                  <span className="text-[0.7rem] text-ink-3">Changed {appTime(u.passwordChangedAt).split(",")[0]}</span>
                )}
              </div>

              <ActionForm action={resetPasswordAction} submit="Reset password" tone="plain" resetOnSuccess className="flex flex-col gap-3">
                <input type="hidden" name="id" value={u.id} />
                <PasswordInput
                  name="password"
                  label={`New password for ${u.username}`}
                  minLength={minPwLen}
                  required
                  autoComplete="new-password"
                  inputClassName="md:w-full"
                />
                <p className="text-xs leading-relaxed text-ink-3">
                  At least {minPwLen} characters. They will be signed out and must use the new password.
                </p>
              </ActionForm>
            </section>
          )}

          {/* Two-step Sign-in Status & Reset */}
          <section
            className={`rounded-xl border p-4 ${
              u.totp
                ? "border-brand/25 bg-gradient-to-br from-brand-soft/35 via-surface to-surface"
                : u.role === "admin"
                  ? "border-coconut/35 bg-coconut-soft/30"
                  : "border-rule bg-surface"
            }`}
          >
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
                <span
                  className={`grid size-6 place-items-center rounded-md ${
                    u.totp
                      ? "bg-brand-soft text-brand-strong"
                      : u.role === "admin"
                        ? "bg-coconut-soft text-coconut-ink"
                        : "bg-sunken text-ink-2"
                  }`}
                >
                  {u.totp ? <ShieldCheck size={14} aria-hidden /> : u.role === "admin" ? <ShieldAlert size={14} aria-hidden /> : <Smartphone size={14} aria-hidden />}
                </span>
                Two-step sign-in
              </h3>
              <Tag tone={u.totp ? "green" : u.role === "admin" ? "amber" : "grey"}>
                {u.totp ? "Enabled" : "Not set up"}
              </Tag>
            </div>

            {u.totp ? (
              protectedFromMe ? (
                <p className="text-xs leading-relaxed text-ink-2">
                  Protected with <strong className="font-semibold text-ink">{authAppName(u.totp.app)}</strong>. Only the Super Administrator can modify two-step on this account.
                </p>
              ) : isMe ? (
                <p className="text-xs leading-relaxed text-ink-2">
                  Protected with <strong className="font-semibold text-ink">{authAppName(u.totp.app)}</strong>. Change or turn off your own two-step sign-in under{" "}
                  <Link href="/account" className="font-medium text-brand-strong underline underline-offset-2">
                    My account
                  </Link>
                  .
                </p>
              ) : (
                <ActionForm
                  action={resetTwoStepAction}
                  submit="Reset two-step sign-in"
                  tone="plain"
                  confirm={`Remove ${u.username}'s authenticator? They can sign in with only their password until they set it up again.`}
                  className="flex flex-col gap-2.5"
                >
                  <input type="hidden" name="id" value={u.id} />
                  <p className="text-xs leading-relaxed text-ink-2">
                    Protected with <strong className="font-semibold text-ink">{authAppName(u.totp.app)}</strong> since{" "}
                    {u.totp.enabledAt ? appTime(u.totp.enabledAt) : "earlier"}.
                    {unusedRecovery > 0 && ` ${unusedRecovery} recovery code${unusedRecovery === 1 ? "" : "s"} left.`}
                  </p>
                  <p className="text-xs text-ink-3">Reset it only if they lost their phone and their recovery codes.</p>
                </ActionForm>
              )
            ) : (
              <p className="text-xs leading-relaxed text-ink-2">
                {u.role === "admin"
                  ? "This administrator signs in with only a password. They can turn on an authenticator app from My account."
                  : "This person hasn't turned on an authenticator app yet. They can set one up from My account at any time."}
              </p>
            )}
          </section>

          {/* Delete Account or Safeguard */}
          {!isMe && !targetIsSuper ? (
            <section className="rounded-xl border border-danger/25 bg-danger-soft/20 p-4">
              <div className="mb-2 flex items-center gap-2">
                <span className="grid size-6 place-items-center rounded-md bg-danger-soft text-danger">
                  <Trash2 size={14} aria-hidden />
                </span>
                <h3 className="font-display text-sm font-semibold text-danger">Remove account</h3>
              </div>
              <ActionForm
                action={deleteUserAction}
                submit={`Delete ${u.username}`}
                tone="danger"
                confirm={`Delete ${u.username}? They will no longer be able to sign in.`}
                className="flex flex-col gap-2"
              >
                <input type="hidden" name="id" value={u.id} />
                <p className="text-xs leading-relaxed text-ink-2">
                  Deleting removes the login. To keep their history but stop access, switch off &ldquo;Account is active&rdquo; instead.
                </p>
              </ActionForm>
            </section>
          ) : targetIsSuper ? (
            <section className="flex items-start gap-2.5 rounded-xl border border-coconut/35 bg-coconut-soft/30 p-3.5 text-xs leading-relaxed text-ink-2">
              <Crown size={15} className="mt-0.5 shrink-0 text-coconut-ink" aria-hidden />
              <p>
                <strong className="font-semibold text-ink">@{u.username}</strong> is the immutable Super Administrator and cannot be blocked, demoted, or deleted.
              </p>
            </section>
          ) : (
            <section className="flex items-start gap-2.5 rounded-xl border border-credit/25 bg-credit-soft/35 p-3.5 text-xs leading-relaxed text-ink-2">
              <ShieldCheck size={15} className="mt-0.5 shrink-0 text-credit" aria-hidden />
              <p>
                This is your own administrator account. To avoid locking yourself out, another administrator must disable, demote, or delete it.
              </p>
            </section>
          )}
        </div>
      </div>
    </UserCardShell>
  );
}

export default async function UsersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const me = await requireLiveAdmin();
  const viewerIsSuper = isSuperAdmin(me);
  const sp = await searchParams;
  const [all, settings, recentActivityAll] = await Promise.all([listUsers(), getSettings(), readActivity(10_000)]);
  const minPwLen = Math.max(MIN_PASSWORD_LENGTH, settings.security.minPasswordLength || MIN_PASSWORD_LENGTH);
  const { at: onlineAt, online: onlineSnapshot } = getOnlineState();

  const logsByUser = new Map<string, ActivityEntry[]>();
  for (const e of recentActivityAll) {
    const key = e.username.toLowerCase();
    const bucket = logsByUser.get(key);
    if (!bucket) logsByUser.set(key, [e]);
    else bucket.push(e);
  }

  const rawQuery = str(sp, "q");
  const q = rawQuery.toLowerCase();
  const role = oneOf(sp, "role", ["all", "admin", "viewer"] as const);
  const status = oneOf(sp, "status", ["all", "online", "active", "disabled"] as const);
  const twoStep = oneOf(sp, "twostep", ["all", "on", "off"] as const);
  const { key: sortKey, dir } = readSort(sp, USER_SORTS, "name");

  const users = sortRows(
    all.filter(
      (u) =>
        (!q || `${u.displayName} ${u.username}`.toLowerCase().includes(q)) &&
        (role === "all" || u.role === role) &&
        (status === "all" ||
          (status === "online"
            ? u.active && Boolean(onlineSnapshot[u.id]?.online)
            : status === "active"
              ? u.active
              : !u.active)) &&
        (twoStep === "all" || (twoStep === "on" ? Boolean(u.totp) : !u.totp)),
    ),
    (u) =>
      sortKey === "online"
        ? `${u.active && onlineSnapshot[u.id]?.online ? "1" : "0"}_${u.lastLoginAt ?? ""}_${u.displayName.toLowerCase()}`
        : sortKey === "name"
          ? u.displayName.toLowerCase()
          : sortKey === "username"
            ? u.username.toLowerCase()
            : sortKey === "lastLogin"
              ? (u.lastLoginAt ?? "")
              : u.createdAt,
    dir,
  );

  let adminCount = 0;
  let viewerCount = 0;
  let activeCount = 0;
  let disabledCount = 0;
  let twoStepCount = 0;
  let adminsNoTwoStep = 0;

  for (const u of all) {
    if (u.role === "admin") adminCount += 1;
    else viewerCount += 1;
    if (u.active) activeCount += 1;
    else disabledCount += 1;
    if (u.totp) twoStepCount += 1;
    if (u.role === "admin" && u.active && !u.totp) adminsNoTwoStep += 1;
  }

  const twoStepPct = all.length ? Math.round((twoStepCount / all.length) * 100) : 0;
  const hasAnyFilter = Boolean(rawQuery) || role !== "all" || status !== "all" || twoStep !== "all" || !(sortKey === "name" && dir === "asc");

  const ROLE_TABS = [
    { key: "all", label: "All people", count: all.length },
    { key: "admin", label: "Administrators", count: adminCount },
    { key: "viewer", label: "Viewers", count: viewerCount },
  ] as const;

  return (
    <UserPresenceProvider initial={onlineSnapshot} initialAt={onlineAt} meId={me.id}>
      <UsersMotion>
      {/* Monsoon Slate Access Governance Hero */}
      <header className="usr-hero mb-5 p-5 sm:p-6 lg:p-7">
        <div className="usr-rim-beam" aria-hidden />
        <div className="usr-hero-mesh" aria-hidden />
        <div className="usr-hero-orbit" aria-hidden />

        <div className="relative z-10 flex flex-col gap-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              {adminsNoTwoStep > 0 ? (
                <Link
                  href="/admin/users?role=admin&twostep=off"
                  className="mb-2.5 inline-flex items-center gap-2 rounded-full border border-[#ffbe6b]/35 bg-[#e07b12]/15 px-3 py-1 text-[0.72rem] font-medium text-[#ffe3bc] backdrop-blur-xs transition-colors hover:bg-[#e07b12]/25"
                >
                  <span className="dev-beacon text-[#ffbe6b]" aria-hidden />
                  {adminsNoTwoStep} active administrator{adminsNoTwoStep === 1 ? "" : "s"} without two-step sign-in
                  <ArrowRight size={12} aria-hidden />
                </Link>
              ) : (
                <div className="mb-2.5 inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1 text-[0.72rem] font-medium text-[#d7ebe0] backdrop-blur-xs">
                  <span className="dev-beacon text-[#7fe0a5]" aria-hidden />
                  All active administrators protected by two-step
                </div>
              )}

              <h1 className="font-display text-[1.7rem] font-bold leading-tight tracking-tight text-white md:text-[2rem]">
                Users &amp; access
              </h1>
              <p className="mt-1.5 max-w-[66ch] text-sm leading-relaxed text-[#bdd0c9]">
                Who can sign in, and which screens each person can open. Viewers only see the screens ticked for them.
              </p>
            </div>

            <div className="no-print flex flex-wrap items-center gap-2">
              <OnlineHeroPill
                href={hrefWith("/admin/users", sp, { status: status === "online" ? null : "online" })}
                active={status === "online"}
              />
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1.5 text-xs font-medium text-[#e7f3ec]">
                <Users size={13} className="text-[#8ad7a9]" aria-hidden />
                <strong className="tnum font-semibold text-white">{activeCount}</strong> active
                {disabledCount > 0 && <span className="text-[#fca5a5]">· {disabledCount} blocked</span>}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-black/20 px-3 py-1.5 text-xs text-[#b8cbc5]">
                <ShieldCheck size={13} className="text-[#7fe0a5]" aria-hidden />
                <span className="tnum">{MODULES.length}</span> configurable screens
              </span>
            </div>
          </div>

          {/* 5 Interactive Glassmorphic KPI Cards (Online now + Directory Totals) */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 xl:grid-cols-5">
            <OnlineKpiCard
              href={hrefWith("/admin/users", sp, { status: status === "online" ? null : "online" })}
              active={status === "online"}
            />

            <Link
              href="/admin/users"
              data-usr-spot
              data-usr-hero-item
              data-active={role === "all" && status === "all" && twoStep === "all" ? "true" : undefined}
              className="usr-stat-card group/stat"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">Total people</span>
                <span className="size-2 rounded-full bg-[#8ad7a9] opacity-85" aria-hidden />
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none tracking-tight text-white sm:text-[1.75rem]">
                {all.length}
              </div>
              <div className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                {activeCount} active{disabledCount > 0 ? ` · ${disabledCount} blocked` : ""}
              </div>
            </Link>

            <Link
              href={hrefWith("/admin/users", sp, { role: "admin" })}
              data-usr-spot
              data-usr-hero-item
              data-active={role === "admin" ? "true" : undefined}
              className="usr-stat-card group/stat"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">Administrators</span>
                <span className="size-2 rounded-full bg-[#7fe0a5] opacity-90" aria-hidden />
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none tracking-tight text-white sm:text-[1.75rem]">
                {adminCount}
              </div>
              <div className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">Full access &amp; settings</div>
            </Link>

            <Link
              href={hrefWith("/admin/users", sp, { role: "viewer" })}
              data-usr-spot
              data-usr-hero-item
              data-tone="teal"
              data-active={role === "viewer" ? "true" : undefined}
              className="usr-stat-card group/stat"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">Viewers</span>
                <span className="size-2 rounded-full bg-[#5eead4] opacity-85" aria-hidden />
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none tracking-tight text-white sm:text-[1.75rem]">
                {viewerCount}
              </div>
              <div className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">Screen-scoped logins</div>
            </Link>

            <Link
              href={hrefWith("/admin/users", sp, { twostep: twoStep === "on" ? "all" : "on" })}
              data-usr-spot
              data-usr-hero-item
              data-active={twoStep === "on" ? "true" : undefined}
              className="usr-stat-card group/stat"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">Two-step on</span>
                <span className="tnum text-[0.7rem] font-semibold text-[#8ad7a9]">{twoStepPct}%</span>
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none tracking-tight text-white sm:text-[1.75rem]">
                {twoStepCount}
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10" aria-hidden>
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#0ea59e] via-[#349964] to-[#a9d986] transition-all"
                  style={{ width: `${twoStepPct}%` }}
                />
              </div>
            </Link>
          </div>
        </div>
      </header>

      {/* Main 2-Column Workspace: Directory + Sticky Onboarding Studio */}
      <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_23.5rem]">
        <div className="min-w-0">
          {/* Unified Role Pills, Search & Filter Toolbar */}
          <div className="usr-toolbar no-print mb-4 flex flex-col gap-3.5 p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <nav
                aria-label="Filter by role"
                className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {ROLE_TABS.map((t) => {
                  const activeTab = role === t.key;
                  return (
                    <Link
                      key={t.key}
                      href={hrefWith("/admin/users", sp, { role: t.key === "all" ? null : t.key })}
                      aria-current={activeTab ? "page" : undefined}
                      className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-xl border px-3.5 text-xs font-medium transition-all ${
                        activeTab
                          ? "border-slate bg-slate font-semibold text-white shadow-xs"
                          : "border-transparent bg-canvas/90 text-ink-2 hover:border-rule hover:bg-surface hover:text-ink"
                      }`}
                    >
                      <span>{t.label}</span>
                      <span
                        className={`tnum rounded-full px-1.5 py-0.25 text-[0.7rem] font-semibold ${
                          activeTab ? "bg-white/15 text-white" : "bg-surface text-ink-3"
                        }`}
                      >
                        {t.count}
                      </span>
                    </Link>
                  );
                })}
                <OnlineToolbarTab
                  href={hrefWith("/admin/users", sp, { status: status === "online" ? null : "online" })}
                  active={status === "online"}
                />
              </nav>

              {hasAnyFilter && (
                <Link
                  href="/admin/users"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-rule bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:border-ink-3/50 hover:text-ink"
                >
                  <X size={12} aria-hidden />
                  Reset all
                </Link>
              )}
            </div>

            <form method="get" className="flex flex-col gap-3 border-t border-rule/70 pt-3">
              <input type="hidden" name="role" value={role} />
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <label className="dev-search-wrap min-w-0 flex-1">
                  <span className="sr-only">Name or username</span>
                  <Search size={15} className="pointer-events-none absolute left-3 text-ink-3" aria-hidden />
                  <input
                    name="q"
                    type="search"
                    defaultValue={rawQuery}
                    placeholder="Find by name or username…"
                    className="dev-search-input"
                  />
                </label>
                <button
                  type="submit"
                  className="h-10 shrink-0 rounded-xl bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-strong md:h-9 md:rounded-lg md:px-4 md:text-[0.8125rem]"
                >
                  Apply
                </button>
              </div>

              <div className="usr-filter-grid grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <Field label="Status">
                  <select name="status" defaultValue={status} className="field-input">
                    <option value="all">All statuses</option>
                    <option value="online">Online now</option>
                    <option value="active">Active</option>
                    <option value="disabled">Blocked / disabled</option>
                  </select>
                </Field>

                <Field label="Two-step">
                  <select name="twostep" defaultValue={twoStep} className="field-input">
                    <option value="all">Any</option>
                    <option value="on">Two-step on</option>
                    <option value="off">Two-step off</option>
                  </select>
                </Field>

                <SortSelect
                  sort={{ key: sortKey, dir }}
                  choices={[
                    ["name", "asc", "Name A–Z"],
                    ["online", "desc", "Online first"],
                    ["username", "asc", "Username A–Z"],
                    ["lastLogin", "desc", "Signed in most recently"],
                    ["lastLogin", "asc", "Longest since sign-in"],
                    ["created", "desc", "Newest accounts"],
                  ]}
                />
              </div>
            </form>

            {(rawQuery || status !== "all" || twoStep !== "all") && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-rule/60 pt-2.5 text-xs">
                <span className="text-ink-3">Active filters:</span>
                {rawQuery && (
                  <Link
                    href={hrefWith("/admin/users", sp, { q: null })}
                    className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand-soft/60 px-2.5 py-0.5 font-medium text-brand-strong hover:opacity-80"
                  >
                    &ldquo;{rawQuery}&rdquo; <X size={11} aria-hidden />
                  </Link>
                )}
                {status !== "all" && (
                  <Link
                    href={hrefWith("/admin/users", sp, { status: null })}
                    className="inline-flex items-center gap-1 rounded-full border border-rule bg-canvas px-2.5 py-0.5 font-medium text-ink-2 hover:border-ink-3/50"
                  >
                    Status: {status === "disabled" ? "blocked" : status} <X size={11} aria-hidden />
                  </Link>
                )}
                {twoStep !== "all" && (
                  <Link
                    href={hrefWith("/admin/users", sp, { twostep: null })}
                    className="inline-flex items-center gap-1 rounded-full border border-rule bg-canvas px-2.5 py-0.5 font-medium text-ink-2 hover:border-ink-3/50"
                  >
                    Two-step: {twoStep} <X size={11} aria-hidden />
                  </Link>
                )}
              </div>
            )}
          </div>

          {/* People Directory Header */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-base font-semibold text-ink">People</h2>
              <span className="tnum rounded-full border border-rule bg-surface px-2.5 py-0.5 text-xs font-semibold text-ink-2">
                {users.length === all.length ? `${all.length} accounts` : `${users.length} of ${all.length} accounts`}
              </span>
            </div>
            <span className="text-xs text-ink-3">Live presence updates automatically · Use Sign out, Block, or Edit on any user</span>
          </div>

          {/* Elevated People Cards List */}
          {users.length > 0 ? (
            <div className="flex flex-col gap-3">
              {users.map((u) => {
                // eslint-disable-next-line @typescript-eslint/no-unused-vars
                const { passwordHash, ...safe } = u;
                const uLogs = canInspectUserActivity(me, u) ? (logsByUser.get(u.username.toLowerCase()) ?? []) : [];
                return (
                  <UserCard
                    key={u.id}
                    u={safe}
                    isMe={u.id === me.id}
                    viewerIsSuper={viewerIsSuper}
                    minPwLen={minPwLen}
                    recentLogs={uLogs.slice(0, 5)}
                    activityCount={uLogs.length}
                  />
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-rule bg-surface px-6 py-12 text-center">
              <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-sunken text-ink-3">
                <Users size={22} aria-hidden />
              </span>
              <p className="font-display text-base font-semibold text-ink">No one matches these filters</p>
              <p className="mt-1 max-w-[42ch] text-xs leading-relaxed text-ink-3">
                Try clearing a role, status, or two-step filter, or searching with a different name or username.
              </p>
              <Link
                href="/admin/users"
                className="mt-4 inline-flex h-9 items-center rounded-lg border border-rule bg-canvas px-3.5 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:bg-brand-soft/40 hover:text-brand-strong"
              >
                Show all accounts
              </Link>
            </div>
          )}
        </div>

        {/* Right Column: Sticky "Add a person" Onboarding Studio */}
        <aside className="no-print xl:sticky xl:top-20 xl:self-start">
          <section className="usr-create-card" data-usr-create>
            <div className="flex items-center gap-3 border-b border-rule/80 px-4 py-4 sm:px-5">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-strong">
                <UserPlus size={18} aria-hidden />
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-base font-semibold leading-tight text-ink">Add a person</h2>
                <p className="mt-0.5 text-xs text-ink-3">Create a login and choose their screens.</p>
              </div>
            </div>

            <ActionForm action={createUserAction} submit="Add person" resetOnSuccess className="usr-role-scope flex flex-col gap-4 p-4 sm:p-5">
              <label className={fieldLabel}>
                Name
                <input name="displayName" required placeholder="e.g. Kasun Perera" className="field-input md:w-full" />
              </label>

              <label className={fieldLabel}>
                Username
                <input
                  name="username"
                  required
                  autoComplete="off"
                  placeholder="e.g. kasun.p"
                  className="field-input md:w-full"
                />
                <span className="text-[0.7rem] font-normal text-ink-3">3–32 letters, numbers, dot, dash, or underscore.</span>
              </label>

              <NewPasswordFields min={minPwLen} label="Starting password" withConfirm={false} />

              <RoleCards defaultRole="viewer" compact />

              <PermissionMatrix selected={["dashboard", "sales", "items"]} columns={1} compact />
            </ActionForm>
          </section>
        </aside>
      </div>
    </UsersMotion>
    </UserPresenceProvider>
  );
}
