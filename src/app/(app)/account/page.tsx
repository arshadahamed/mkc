import type { Metadata } from "next";
import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Crown, KeyRound, LogOut, Palette, ShieldCheck, ShieldOff, UserRound } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { changeOwnPasswordAction, signOutOtherDevicesAction, updateOwnProfileAction } from "@/lib/auth/actions";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { getSettings, getUserById, MODULES, readActivity } from "@/lib/store";
import { Notice, PageHeader, Panel, Tag } from "@/components/ui";
import { ActionForm } from "@/components/forms";
import { NewPasswordFields, PasswordInput } from "@/components/password-input";
import { TwoStepPanel } from "@/components/two-step-panel";
import { QuickPinSettingsCard } from "@/components/quick-pin-settings";
import { ThemeToggle } from "@/components/theme-toggle";
import { DemoModeBanner } from "@/components/demo-mode-banner";
import { appTime } from "@/lib/format";
import { authAppName } from "@/lib/auth/auth-apps";
import { getBrand } from "@/lib/branding";
import type { SearchParams } from "@/lib/queries/common";
import { currentDevice, deviceCode } from "@/lib/auth/devices";
import { deviceSummary } from "@/lib/device-info";

export const metadata: Metadata = { title: "My account" };

const DAY = 86_400_000;
const PASSWORD_OLD_DAYS = 180;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

const daysSince = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / DAY);

function ago(iso?: string): string {
  if (!iso) return "";
  const days = Math.floor((Date.now() - Date.parse(iso)) / DAY);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 60) return `${days} days ago`;
  const months = Math.round(days / 30);
  return months < 24 ? `${months} months ago` : `${Math.round(days / 365)} years ago`;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-3">{label}</dt>
      <dd className="mt-0.5 truncate text-sm font-medium text-ink">{children}</dd>
    </div>
  );
}

/** One line of the security check: icon + status carry the meaning together, never colour alone. */
function Check({ ok, title, detail, href }: { ok: boolean; title: string; detail: ReactNode; href?: string }) {
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      {ok ? <CircleCheck size={20} className="mt-0.5 shrink-0 text-brand" aria-label="Done" /> : <CircleAlert size={20} className="mt-0.5 shrink-0 text-coconut" aria-label="Needs attention" />}
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-ink">{title}</div>
        <div className="text-xs text-ink-3">{detail}</div>
      </div>
      {!ok && href && (
        <a href={href} className="relative shrink-0 self-center text-xs font-semibold text-brand-strong after:absolute after:-inset-3 hover:underline">
          Fix
        </a>
      )}
    </li>
  );
}

export default async function AccountPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser(undefined, { securitySetup: true });
  if (user.isDemo) {
    return (
      <>
        <PageHeader title="Demo Mode Session" description="Temporary isolated sandbox session approved by the Super Administrator." />
        <DemoModeBanner
          database={user.demoDatabase || "BusyComp_Demo_2026"}
          code={user.demoCode}
          expiresAt={user.demoExpiresAt}
          role={user.role}
        />
        <Panel title="Appearance">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <div>
              <div className="font-medium text-ink">Color theme</div>
              <div className="text-xs text-ink-3">Switch between light and dark themes in this browser.</div>
            </div>
            <ThemeToggle />
          </div>
        </Panel>
      </>
    );
  }
  const sp = await searchParams;
  const [full, settings] = await Promise.all([getUserById(user.id), getSettings()]);
  const minPwLen = Math.max(MIN_PASSWORD_LENGTH, settings.security.minPasswordLength || MIN_PASSWORD_LENGTH);
  const codesLeft = (full?.recoveryCodes ?? []).filter((c) => !c.usedAt).length;
  const passwordDate = full?.passwordChangedAt ?? full?.createdAt;
  const passwordAge = passwordDate ? daysSince(passwordDate) : null;
  const passwordFresh = passwordAge !== null && passwordAge <= PASSWORD_OLD_DAYS;

  const checks = [user.twoFactor, passwordFresh, ...(user.twoFactor ? [codesLeft >= 3] : [])];
  const done = checks.filter(Boolean).length;

  const recent = (await readActivity(3000))
    .filter((e) => e.username.toLowerCase() === user.username.toLowerCase() && /signed in|login|password|two-step|recovery|signed out|PIN |Locked screen/i.test(e.action))
    .slice(0, 8);
  const here = await currentDevice();
  const screens = user.role === "admin" ? ["Every screen, plus administration"] : MODULES.filter((m) => user.permissions.includes(m.key)).map((m) => m.label);

  return (
    <>
      <PageHeader title="My account" description="Your profile, password and how you sign in." />

      {String(sp.twostep ?? "") === "required" && !user.twoFactor && (
        <div className="mb-4">
          <Notice tone="red">An administrator requires two-step sign-in for your account. Turn it on below to keep using the app.</Notice>
        </div>
      )}

      {/* Profile header */}
      <section className="-mx-4 mb-5 border-y border-rule bg-surface sm:mx-0 sm:rounded-xl sm:border">
        <div className="flex flex-col gap-5 p-5 xl:flex-row xl:items-center">
          <div className="flex min-w-0 items-center gap-4">
            <span className="grid size-16 shrink-0 place-items-center rounded-2xl bg-brand font-display text-xl font-bold text-white ring-4 ring-brand-soft">{initials(user.displayName)}</span>
            <div className="min-w-0">
              <h2 className="truncate font-display text-[1.4rem] font-bold leading-tight text-ink">{user.displayName}</h2>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-ink-3">
                <span className="tnum">{user.username}</span>
                {isSuperAdmin(user) ? (
                  <span className="super-admin-badge">
                    <Crown size={11.5} aria-hidden />
                    Super Administrator
                  </span>
                ) : (
                  <Tag tone={user.role === "admin" ? "green" : "grey"}>{user.role === "admin" ? "Administrator" : "Viewer"}</Tag>
                )}
                {user.twoFactor ? <Tag tone="green">Two-step on</Tag> : <Tag tone="amber">Two-step off</Tag>}
              </div>
            </div>
          </div>
          <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3 border-t border-rule pt-4 sm:grid-cols-3 sm:gap-x-6 xl:ml-auto xl:max-w-xl xl:border-l xl:border-t-0 xl:pl-6 xl:pt-0">
            <Fact label="Last sign-in">{user.lastLoginAt ? appTime(user.lastLoginAt) : "Not recorded"}</Fact>
            <Fact label="Password changed">{passwordDate ? ago(passwordDate) : "Not recorded"}</Fact>
            <Fact label="Account created">{full?.createdAt ? appTime(full.createdAt).split(",")[0] : "Not recorded"}</Fact>
          </dl>
        </div>
      </section>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Panel title="Security check" aside={`${done} of ${checks.length} done`}>
            <div className="px-4 pt-3">
              <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${checks.length}, minmax(0, 1fr))` }} aria-hidden>
                {checks.map((ok, i) => (
                  <span key={i} className={`h-1.5 rounded-full ${ok ? "bg-brand" : "bg-coconut-soft"}`} />
                ))}
              </div>
            </div>
            <ul className="divide-y divide-rule">
              <Check
                ok={user.twoFactor}
                title="Two-step sign-in"
                detail={
                  user.twoFactor
                    ? `On with ${authAppName(full?.totp?.app)} since ${full?.totp?.enabledAt ? appTime(full.totp.enabledAt).split(",")[0] : "earlier"}.`
                    : "Off. Anyone with your password could sign in."
                }
                href="#two-step"
              />
              <Check
                ok={passwordFresh}
                title="Password"
                detail={passwordAge === null ? "No change recorded." : passwordFresh ? `Changed ${ago(passwordDate)}.` : `Not changed for ${passwordAge} days. Change it at least twice a year.`}
                href="#password"
              />
              {user.twoFactor && (
                <Check
                  ok={codesLeft >= 3}
                  title="Recovery codes"
                  detail={codesLeft >= 3 ? `${codesLeft} left for when you don't have your phone.` : `Only ${codesLeft} left. Make new ones below.`}
                  href="#two-step"
                />
              )}
            </ul>
          </Panel>

          <section id="password" className="scroll-mt-20">
            <Panel title="Change password">
              <ActionForm action={changeOwnPasswordAction} submit="Change password" resetOnSuccess className="grid gap-4 p-4 md:grid-cols-2">
                <div className="md:col-span-2 md:max-w-[calc(50%-0.5rem)]">
                  <PasswordInput name="current" label="Current password" required autoComplete="current-password" inputClassName="md:w-full" />
                </div>
                <NewPasswordFields min={minPwLen} />
                <p className="flex items-start gap-2 text-xs text-ink-3 md:col-span-2">
                  <KeyRound size={14} className="mt-px shrink-0" aria-hidden /> Changing your password signs you out on every other device. Use the eye button to check what you typed.
                </p>
              </ActionForm>
            </Panel>
          </section>

          <section id="two-step" className="scroll-mt-20">
            <Panel title="Two-step sign-in" aside={user.twoFactor ? <span className="inline-flex items-center gap-1 text-brand-strong"><ShieldCheck size={14} /> On</span> : <span className="inline-flex items-center gap-1 text-coconut-ink"><ShieldOff size={14} /> Off</span>}>
              <div className="p-4">
                <TwoStepPanel enabled={user.twoFactor} enabledAt={full?.totp?.enabledAt} codesLeft={codesLeft} username={user.username} app={full?.totp?.app} product={(await getBrand()).full} />
              </div>
            </Panel>
          </section>

          <section id="quick-pin" className="scroll-mt-20">
            <Panel title="Enable Quick PIN" aside={user.hasQuickPin ? <span className="inline-flex items-center gap-1 text-brand-strong"><ShieldCheck size={14} /> On (this device)</span> : <span className="text-ink-3">This device only</span>}>
              <QuickPinSettingsCard
                hasQuickPin={Boolean(user.hasQuickPin)}
                authLevel={user.authLevel}
                baseAuthLevel={user.baseAuthLevel}
                deviceName={here ? here.label ?? deviceSummary(here.info) : undefined}
              />
            </Panel>
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <Panel title="Appearance" aside={<Palette size={15} aria-hidden />}>
            <div className="flex flex-col gap-2.5 p-4">
              <ThemeToggle variant="labeled" />
              <p className="text-xs leading-relaxed text-ink-3">
                Choose Light, match your device automatically (System), or switch to Dark mode. Saved in this browser across every screen and chart.
              </p>
            </div>
          </Panel>

          <Panel title="Profile" aside={<UserRound size={15} aria-hidden />}>
            <ActionForm action={updateOwnProfileAction} submit="Save name" className="flex flex-col gap-3 p-4">
              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Your name, as shown in the menu and activity log
                <input name="displayName" defaultValue={user.displayName} required maxLength={60} autoComplete="name" className="field-input md:w-full" />
              </label>
              <div className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Username
                <span className="tnum flex h-11 items-center rounded-lg border border-dashed border-rule bg-canvas px-3 text-sm text-ink-2 md:h-9">{user.username}</span>
                <span className="font-normal">Only an administrator can change a username.</span>
              </div>
            </ActionForm>
            <div className="border-t border-rule px-4 py-3">
              <div className="mb-1.5 text-xs font-medium text-ink-3">Screens you can open</div>
              <ul className="flex flex-wrap gap-1.5">
                {screens.map((s) => (
                  <li key={s}>
                    <Tag>{s}</Tag>
                  </li>
                ))}
              </ul>
            </div>
          </Panel>

          <Panel title="Devices">
            <ActionForm
              action={signOutOtherDevicesAction}
              submit={
                <span className="inline-flex items-center gap-1.5">
                  <LogOut size={15} aria-hidden /> Sign out other devices
                </span>
              }
              tone="plain"
              confirm="Sign out every other browser and phone? This one stays signed in."
              className="p-4"
            >
              {here && (
                <div className="mb-3 rounded-lg border border-rule bg-canvas px-3 py-2.5 text-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-ink">This device: {here.label ?? deviceSummary(here.info)}</span>
                    {here.label && <span className="text-xs text-ink-3">({deviceSummary(here.info)})</span>}
                    <span className="tnum rounded bg-surface px-1.5 py-0.5 text-xs font-semibold tracking-wider text-ink-2">{deviceCode(here.id)}</span>
                  </div>
                  <p className="mt-0.5 text-xs text-ink-3">
                    {here.status === "approved" ? "Approved" : here.status === "pending" ? "Waiting for approval" : "Blocked"}
                    {here.expiresAt ? `, until ${here.expiresAt}` : ""}, first used {appTime(here.createdAt).split(",")[0]}
                  </p>
                </div>
              )}
              <p className="text-sm text-ink-2">Signed in on a shared computer, or lost a phone? This signs out everywhere except here.</p>
            </ActionForm>
          </Panel>

          <Panel title="Recent sign-in activity">
            {recent.length ? (
              <ul className="divide-y divide-rule">
                {recent.map((e, i) => {
                  const bad = /failed|blocked/i.test(e.action);
                  return (
                    <li key={`${e.at}-${i}`} className="flex items-start gap-3 px-4 py-2.5">
                      <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${bad ? "bg-danger" : "bg-brand"}`} />
                      <div className="min-w-0 flex-1">
                        <div className={`text-[0.8125rem] font-medium ${bad ? "text-danger" : "text-ink"}`}>{e.action}</div>
                        <div className="truncate text-xs text-ink-3">
                          {appTime(e.at)}
                          {e.detail ? `, ${e.detail}` : ""}
                          {e.ip && e.ip !== "direct" ? `, from ${e.ip}` : ""}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="px-4 py-8 text-center text-sm text-ink-3">Nothing recorded yet.</p>
            )}
            <p className="border-t border-rule px-4 py-2 text-xs text-ink-3">A sign-in you don&rsquo;t recognise? Change your password and sign out other devices.</p>
          </Panel>
        </div>
      </div>
    </>
  );
}
