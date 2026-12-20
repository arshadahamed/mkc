import Link from "next/link";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import {
  Calendar,
  Check as CheckIcon,
  ChevronDown,
  Clock,
  Code2,
  Cpu,
  EyeOff,
  Fingerprint,
  Globe,
  HardDrive,
  HelpCircle,
  History,
  KeyRound,
  Languages,
  Monitor,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Smartphone,
  Tablet,
  Tag as TagIcon,
  Users,
  Wifi,
  X,
} from "lucide-react";
import { requireLiveAdmin } from "@/lib/auth/session";
import { deviceCode, deviceExpired } from "@/lib/auth/devices";
import { deviceSummary } from "@/lib/device-info";
import { getSettings, listDevices, MODULES, type DeviceRecord, type DeviceStatus } from "@/lib/store";
import { forgetDeviceAction, saveDeviceAction, saveDevicePolicyAction, setDeviceStatusAction, signOutDeviceAction } from "@/lib/admin-actions";
import { Tag } from "@/components/ui";
import { ActionForm } from "@/components/forms";
import { CopyCodeButton, DevicesMotion } from "@/components/admin/devices-motion";
import { DeviceNicknameEditor } from "@/components/admin/device-nickname-editor";
import { appTime } from "@/lib/format";
import { hrefWith } from "@/lib/url";
import { str, type SearchParams } from "@/lib/queries/common";

export const metadata: Metadata = { title: "Devices" };

const TYPE_ICON = { desktop: Monitor, mobile: Smartphone, tablet: Tablet, unknown: HelpCircle } as const;

const STATUS: Record<DeviceStatus, { label: string; tone: "amber" | "green" | "red" }> = {
  pending: { label: "Waiting for approval", tone: "amber" },
  approved: { label: "Approved", tone: "green" },
  blocked: { label: "Blocked", tone: "red" },
};

const TABS = [
  { key: "pending", label: "Waiting" },
  { key: "approved", label: "Approved" },
  { key: "blocked", label: "Blocked" },
  { key: "all", label: "All" },
] as const;

const RULES = [
  {
    v: "off",
    title: "Off",
    badge: "Open",
    badgeClass: "bg-sunken text-ink-2 border-rule",
    iconClass: "bg-sunken text-ink-2",
    Icon: ShieldOff,
    text: "New devices are allowed straight away. Every device is still listed here and can be blocked.",
  },
  {
    v: "viewers",
    title: "Viewers",
    badge: "Balanced",
    badgeClass: "bg-brand-soft text-brand-strong border-brand/25",
    iconClass: "bg-brand-soft text-brand-strong",
    Icon: ShieldCheck,
    text: "A viewer's new device waits for approval. Administrators' devices are allowed and listed.",
  },
  {
    v: "everyone",
    title: "Everyone",
    badge: "Strict",
    badgeClass: "bg-coconut-soft text-coconut-ink border-coconut/30",
    iconClass: "bg-coconut-soft text-coconut-ink",
    Icon: ShieldAlert,
    text: "Every new device waits, including administrators' (an administrator with no approved device is let in once).",
  },
] as const;

function ago(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "recently";
  const mins = Math.max(0, Math.round((Date.now() - parsed) / 60_000));
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

function historyDotClass(action: string): string {
  const lower = action.toLowerCase();
  if (lower.startsWith("approved")) return "bg-brand";
  if (lower.startsWith("nickname")) return "bg-brand";
  if (lower.startsWith("blocked")) return "bg-danger";
  if (lower.includes("waiting")) return "bg-coconut";
  if (lower.startsWith("settings")) return "bg-credit";
  return "bg-slate-2";
}

function SpecTile({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="dev-spec-tile min-w-0">
      <dt className="flex items-center gap-1.5 text-[0.6875rem] font-medium tracking-wide text-ink-3">
        <span className="shrink-0 opacity-75" aria-hidden>
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </dt>
      <dd className="mt-1 break-words text-[0.8125rem] font-medium leading-snug text-ink">
        {children || <span className="font-normal text-ink-3">Not known</span>}
      </dd>
    </div>
  );
}

function StatusButton({ id, status, label, tone }: { id: string; status: DeviceStatus; label: string; tone: "primary" | "danger" | "plain" }) {
  return (
    <ActionForm
      action={setDeviceStatusAction}
      submit={label}
      tone={tone}
      confirm={status === "blocked" ? "Block this device? Anyone using it is signed out and can't sign in from it." : undefined}
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={status} />
    </ActionForm>
  );
}

function DeviceRow({ d, current }: { d: DeviceRecord; current: boolean }) {
  const Icon = TYPE_ICON[d.info.deviceType] ?? HelpCircle;
  const st = STATUS[d.status];
  const expired = d.status === "approved" && deviceExpired(d);
  const code = deviceCode(d.id);
  const i = d.info;

  const iconTone =
    d.status === "pending"
      ? "bg-coconut-soft text-coconut-ink"
      : d.status === "blocked" || expired
        ? "bg-danger-soft text-danger"
        : current
          ? "bg-credit-soft text-credit"
          : "bg-brand-soft/70 text-brand-strong";

  const hasNeutralActions = (d.status !== "approved" && d.status !== "pending") || (d.status === "approved" && !current);
  const hasDangerActions = !current;

  return (
    <details
      className="dev-card group"
      data-dev-card
      data-status={d.status}
      data-current={current ? "true" : undefined}
      data-expired={expired ? "true" : undefined}
      open={d.status === "pending"}
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 py-3.5 pl-5 pr-4 transition-colors hover:bg-[#f9fbf8] dark:hover:bg-sunken/50 sm:gap-4 sm:py-4 sm:pl-6 sm:pr-5">
        <span className="flex min-w-[min(100%,15rem)] flex-1 items-start gap-3.5 sm:items-center">
          <span className={`dev-icon-badge ${iconTone}`}>
            <Icon size={20} aria-hidden />
            {d.status === "pending" ? (
              <span className="dev-beacon absolute -right-1 -top-1 text-coconut" aria-hidden />
            ) : current ? (
              <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-surface bg-credit" aria-hidden />
            ) : d.status === "approved" && !expired ? (
              <span className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-surface bg-brand" aria-hidden />
            ) : null}
          </span>

          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <DeviceNicknameEditor
                id={d.id}
                initialLabel={d.label}
                hardwareSummary={deviceSummary(i)}
                code={code}
                deviceType={i.deviceType}
              />
              <CopyCodeButton code={code} />
              {current && <Tag tone="teal">This device</Tag>}
              {d.hiddenSince && (
                <span className="inline-flex items-center gap-1 rounded-full border border-rule bg-sunken px-2 py-0.5 text-[0.7rem] font-medium text-ink-3">
                  <EyeOff size={11} aria-hidden /> Figures hidden
                </span>
              )}
            </span>

            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
              {d.label && <span className="text-ink-2">{deviceSummary(i)}</span>}
              <span className="inline-flex items-center gap-1">
                <Users size={12} className="opacity-70" aria-hidden />
                {d.users.length ? d.users.map((u) => u.username).join(", ") : "No sign-ins yet"}
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock size={12} className="opacity-70" aria-hidden />
                Last seen {ago(d.lastSeenAt)}
              </span>
              {d.note && <span className="max-w-[28ch] truncate italic text-ink-3/90">&ldquo;{d.note}&rdquo;</span>}
            </span>
          </span>
        </span>

        <span className="flex flex-wrap items-center justify-between gap-2 pl-[3.6rem] sm:ml-auto sm:justify-end sm:pl-0">
          <span className="flex flex-wrap items-center gap-1.5">
            <Tag tone={expired ? "red" : st.tone}>{expired ? `Ended ${d.expiresAt}` : st.label}</Tag>
            {d.permissions && <Tag>{d.permissions.length} screens</Tag>}
            {!d.allowAdmin && <Tag>No admin</Tag>}
            {d.expiresAt && !expired && <Tag>Until {d.expiresAt}</Tag>}
          </span>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-canvas px-2.5 py-1 text-xs font-semibold text-ink-2 transition-colors group-hover:border-brand/40 group-hover:bg-brand-soft/50 group-hover:text-brand-strong">
            <span className="group-open:hidden">Manage</span>
            <span className="hidden group-open:inline">Close</span>
            <ChevronDown size={14} className="transition-transform duration-200 group-open:rotate-180" aria-hidden />
          </span>
        </span>
      </summary>

      <div className="dev-inspector flex flex-col gap-4 border-t border-rule/80 bg-[#f4f7f3] px-4 py-4 dark:bg-canvas/75 sm:gap-5 sm:px-6 sm:py-5">
        {d.status === "pending" && (
          <div className="dev-pending-ticket flex flex-col gap-4 p-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 flex-1">
              <div className="mb-1 inline-flex items-center gap-2 text-[0.6875rem] font-bold uppercase tracking-[0.12em] text-coconut-ink">
                <span className="dev-beacon text-coconut" aria-hidden />
                Verification required
              </div>
              <p className="text-sm leading-relaxed text-ink-2">
                <span className="font-semibold text-ink">{d.lastUser}</span> is trying to sign in from this device. Check the code matches the one on their screen before approving.
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center md:border-l md:border-dashed md:border-coconut/40 md:pl-5">
              <CopyCodeButton code={code} size="lg" />
              <div className="dev-inline-actions flex flex-wrap items-center gap-2">
                <ActionForm action={setDeviceStatusAction} submit="Approve" tone="primary" className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={d.id} />
                  <input type="hidden" name="status" value="approved" />
                  <input
                    type="text"
                    name="label"
                    defaultValue={d.label ?? ""}
                    maxLength={60}
                    aria-label="Optional device nickname"
                    placeholder="Nickname (optional)"
                    className="field-input h-9 w-44 text-xs"
                  />
                </ActionForm>
                <StatusButton id={d.id} status="blocked" label="Block" tone="danger" />
              </div>
            </div>
          </div>
        )}

        {/* Telemetry + Accounts/Audit 2-column workspace */}
        <div className="grid gap-4 lg:grid-cols-12">
          <section className="rounded-xl border border-rule bg-surface p-4 lg:col-span-7">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
                <span className="grid size-6 place-items-center rounded-md bg-sunken text-ink-2">
                  <Cpu size={14} aria-hidden />
                </span>
                Device &amp; connection details
              </h3>
              {d.ip && (
                <span className="tnum inline-flex items-center gap-1.5 rounded-full border border-rule bg-canvas px-2.5 py-0.5 font-mono text-[0.7rem] text-ink-2">
                  <Wifi size={11} className="text-brand" aria-hidden />
                  {d.ip}
                </span>
              )}
            </div>

            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <SpecTile icon={<Globe size={12} />} label="Browser">
                {[i.browser, i.browserVersion].filter(Boolean).join(" ")}
              </SpecTile>
              <SpecTile icon={<Monitor size={12} />} label="System">
                {[i.os, i.osVersion].filter(Boolean).join(" ")}
              </SpecTile>
              <SpecTile icon={<Smartphone size={12} />} label="Type">
                {i.model ? `${i.deviceType}, ${i.model}` : i.deviceType}
              </SpecTile>
              <SpecTile icon={<Monitor size={12} />} label="Screen">
                {i.screen}
              </SpecTile>
              <SpecTile icon={<Cpu size={12} />} label="Processor cores">
                {i.cores ? String(i.cores) : ""}
              </SpecTile>
              <SpecTile icon={<HardDrive size={12} />} label="Memory">
                {i.memoryGb ? `${i.memoryGb} GB or more` : ""}
              </SpecTile>
              <SpecTile icon={<Fingerprint size={12} />} label="Touch screen">
                {i.touch === undefined ? "" : i.touch ? "Yes" : "No"}
              </SpecTile>
              <SpecTile icon={<Clock size={12} />} label="Time zone">
                {i.timezone}
              </SpecTile>
              <SpecTile icon={<Languages size={12} />} label="Language">
                {i.language}
              </SpecTile>
              <SpecTile icon={<Wifi size={12} />} label="Network address">
                {d.ip ?? "Not recorded (direct connection)"}
              </SpecTile>
              <SpecTile icon={<Calendar size={12} />} label="First seen">
                {appTime(d.createdAt)}
              </SpecTile>
              <SpecTile icon={<Clock size={12} />} label="Last seen">
                {appTime(d.lastSeenAt)}
              </SpecTile>
            </dl>

            <details className="group/ua mt-3 rounded-lg border border-rule/80 bg-canvas/80">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-ink-3 hover:text-ink">
                <span className="inline-flex items-center gap-1.5">
                  <Code2 size={13} aria-hidden />
                  Browser user-agent string
                </span>
                <ChevronDown size={13} className="transition-transform duration-150 group-open/ua:rotate-180" aria-hidden />
              </summary>
              <p className="break-all border-t border-rule/70 px-3 py-2 font-mono text-[0.72rem] leading-relaxed text-ink-2">
                {i.userAgent || "No browser details"}
              </p>
            </details>
          </section>

          <div className="flex flex-col gap-4 lg:col-span-5">
            <section className="rounded-xl border border-rule bg-surface p-4">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
                  <span className="grid size-6 place-items-center rounded-md bg-brand-soft/80 text-brand-strong">
                    <Users size={14} aria-hidden />
                  </span>
                  Signed in by
                </h3>
                <span className="tnum text-xs text-ink-3">
                  {d.users.length} account{d.users.length === 1 ? "" : "s"}
                </span>
              </div>

              {d.users.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {d.users.map((u) => (
                    <li
                      key={u.username}
                      className="flex items-center justify-between gap-2.5 rounded-lg border border-rule/75 bg-[#fafcf9] px-3 py-2 dark:bg-surface"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-bold uppercase text-brand-strong">
                          {u.username.slice(0, 1)}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-[0.8125rem] font-semibold text-ink">{u.username}</div>
                          <div className="text-[0.7rem] text-ink-3">Last {appTime(u.lastAt).split(",")[0]}</div>
                        </div>
                      </div>
                      <span className="tnum shrink-0 rounded-full border border-rule bg-surface px-2.5 py-0.5 text-[0.72rem] font-semibold text-ink-2">
                        {u.signIns} sign-in{u.signIns === 1 ? "" : "s"}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-3">No recorded sign-ins yet.</p>
              )}
            </section>

            {d.history.length > 0 && (
              <section className="flex-1 rounded-xl border border-rule bg-surface p-4">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
                    <span className="grid size-6 place-items-center rounded-md bg-sunken text-ink-2">
                      <History size={14} aria-hidden />
                    </span>
                    History
                  </h3>
                  <span className="tnum text-xs text-ink-3">{d.history.length} events</span>
                </div>
                <ol className="dev-timeline flex max-h-56 flex-col gap-3 overflow-y-auto pr-1 text-xs">
                  {[...d.history].reverse().map((h, k) => (
                    <li key={k} className="dev-timeline-item">
                      <span className={`dev-timeline-dot ${historyDotClass(h.action)}`} aria-hidden />
                      <div className="leading-snug text-ink">
                        <span className="font-medium">{h.action}</span>
                        {h.by !== "system" && (
                          <span className="ml-1.5 inline-block rounded bg-sunken px-1.5 py-0.5 text-[0.68rem] font-medium text-ink-2">
                            {h.by}
                          </span>
                        )}
                      </div>
                      <div className="tnum mt-0.5 text-[0.7rem] text-ink-3">{appTime(h.at)}</div>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        </div>

        {/* Settings & Per-Device Screen Permissions Studio */}
        <section className="rounded-xl border border-rule bg-surface p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-rule/75 pb-3">
            <h3 className="flex items-center gap-2 font-display text-sm font-semibold text-ink">
              <span className="grid size-6 place-items-center rounded-md bg-brand-soft text-brand-strong">
                <SlidersHorizontal size={14} aria-hidden />
              </span>
              Device settings &amp; screen access
            </h3>
            <span className="text-xs text-ink-3">
              {d.permissions ? `Restricted to ${d.permissions.length} screen${d.permissions.length === 1 ? "" : "s"}` : "Follows signed-in person's access"}
            </span>
          </div>

          <ActionForm action={saveDeviceAction} submit="Save device settings" className="flex flex-col gap-5">
            <input type="hidden" name="id" value={d.id} />

            <div className="grid gap-3 md:grid-cols-3">
              <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-3">
                Device nickname
                <input
                  key={d.label ?? ""}
                  name="label"
                  defaultValue={d.label ?? ""}
                  maxLength={60}
                  placeholder="e.g. Counter PC 1 or Manager's Phone"
                  className="field-input md:w-full"
                />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-3">
                Access until (optional)
                <input type="date" name="expiresAt" defaultValue={d.expiresAt ?? ""} className="field-input md:w-full" />
              </label>
              <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-3">
                Note
                <input
                  name="note"
                  defaultValue={d.note ?? ""}
                  maxLength={200}
                  placeholder="e.g. Shop manager's phone"
                  className="field-input md:w-full"
                />
              </label>
            </div>

            <fieldset className="dev-scope-fieldset flex flex-col gap-3">
              <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-ink-3">Screens on this device</legend>

              <div className="grid gap-2.5 md:grid-cols-2">
                <label className="dev-scope-option">
                  <input type="radio" name="scope" value="user" defaultChecked={!d.permissions} className="sr-only" />
                  <span className="dev-radio-ring mt-0.5" aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink">Whatever the signed-in person may open</span>
                    <span className="mt-0.5 block text-xs text-ink-3">Follows each account&rsquo;s own role and screen permissions.</span>
                  </span>
                </label>

                <label className="dev-scope-option">
                  <input type="radio" name="scope" value="custom" defaultChecked={Boolean(d.permissions)} className="sr-only" />
                  <span className="dev-radio-ring mt-0.5" aria-hidden />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink">Only the screens ticked below</span>
                    <span className="mt-0.5 block text-xs text-ink-3">And only if the signed-in person may open them too.</span>
                  </span>
                </label>
              </div>

              <div className="dev-module-grid-wrap">
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="dev-scope-hint-user text-ink-3">
                    Currently using each person&rsquo;s own permissions. Choose &ldquo;Only the screens ticked below&rdquo; above to enforce this checklist.
                  </span>
                  <span className="dev-scope-hint-custom items-center gap-1.5 font-semibold text-brand-strong">
                    <CheckIcon size={13} aria-hidden />
                    Custom device screen checklist active
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {MODULES.map((m) => (
                    <label key={m.key} className="dev-module-pill">
                      <input
                        type="checkbox"
                        name="permissions"
                        value={m.key}
                        defaultChecked={d.permissions ? d.permissions.includes(m.key) : true}
                        className="h-4 w-4 shrink-0 rounded accent-brand"
                      />
                      <span className="leading-snug">{m.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </fieldset>

            <label className="dev-switch-card">
              <input type="checkbox" name="allowAdmin" value="on" defaultChecked={d.allowAdmin} className="sr-only" />
              <span className="flex min-w-0 items-start gap-3">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft/75 text-brand-strong">
                  <Shield size={16} aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ink">Allow administration screens on this device</span>
                  <span className="mt-0.5 block text-xs text-ink-3">
                    Users, devices, settings, and database tools can be opened when an administrator signs in here.
                  </span>
                </span>
              </span>
              <span className="dev-switch-track" aria-hidden>
                <span className="dev-switch-thumb" />
              </span>
            </label>
          </ActionForm>
        </section>

        {/* Lifecycle & Danger Action Deck */}
        <section className="flex flex-col gap-3 rounded-xl border border-rule bg-surface px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          {!hasNeutralActions && !hasDangerActions ? (
            <p className="flex items-center gap-2 text-xs text-ink-3">
              <ShieldCheck size={15} className="shrink-0 text-credit" aria-hidden />
              This is the device you&rsquo;re currently using. Use Sign out in the menu, or block/remove it from another approved device.
            </p>
          ) : (
            <>
              <div className="dev-inline-actions flex flex-wrap items-center gap-2.5">
                {d.status !== "approved" && d.status !== "pending" && <StatusButton id={d.id} status="approved" label="Approve" tone="primary" />}
                {!current && d.status === "approved" && (
                  <ActionForm action={signOutDeviceAction} submit="Sign out this device" tone="plain">
                    <input type="hidden" name="id" value={d.id} />
                  </ActionForm>
                )}
                {d.status === "approved" && !current && <StatusButton id={d.id} status="pending" label="Ask for approval again" tone="plain" />}
              </div>

              {hasDangerActions && (
                <div className="dev-inline-actions flex flex-wrap items-center gap-2.5 border-t border-danger/15 pt-3 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
                  {d.status !== "blocked" && d.status !== "pending" && <StatusButton id={d.id} status="blocked" label="Block" tone="danger" />}
                  <ActionForm
                    action={forgetDeviceAction}
                    submit="Remove from the list"
                    tone="danger"
                    confirm="Remove this device? Its next sign-in counts as a new device."
                  >
                    <input type="hidden" name="id" value={d.id} />
                  </ActionForm>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </details>
  );
}

export default async function DevicesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const admin = await requireLiveAdmin();
  const sp = await searchParams;
  const all = (await listDevices()).sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  const { devices: policy } = await getSettings();

  const counts = { pending: 0, approved: 0, blocked: 0, all: all.length } as Record<string, number>;
  let desktops = 0;
  let mobiles = 0;
  let tablets = 0;
  let namedCount = 0;
  for (const d of all) {
    counts[d.status] += 1;
    if (d.label?.trim()) namedCount += 1;
    if (d.info.deviceType === "desktop") desktops += 1;
    else if (d.info.deviceType === "mobile") mobiles += 1;
    else if (d.info.deviceType === "tablet") tablets += 1;
  }
  const unnamedCount = all.length - namedCount;

  const tabParam = str(sp, "status");
  const tab = (TABS.find((t) => t.key === tabParam)?.key ?? (counts.pending ? "pending" : "all")) as (typeof TABS)[number]["key"];
  const unnamedOnly = str(sp, "unnamed") === "1";
  const rawQuery = str(sp, "q");
  const q = rawQuery.toLowerCase();

  const rows = all.filter(
    (d) =>
      (tab === "all" || d.status === tab) &&
      (!unnamedOnly || !d.label?.trim()) &&
      (!q ||
        [d.label, deviceSummary(d.info), deviceCode(d.id), d.note, d.ip, ...d.users.map((u) => u.username)]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(q)),
  );

  const activeRule = RULES.find((r) => r.v === policy.approval) ?? RULES[1];
  const ActiveRuleIcon = activeRule.Icon;

  const fleetMix = [
    desktops ? `${desktops} desktop` : null,
    mobiles ? `${mobiles} mobile` : null,
    tablets ? `${tablets} tablet` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const HERO_STATS = [
    {
      key: "all",
      label: "All devices",
      value: counts.all,
      note: fleetMix || "Registered browsers",
      tone: "neutral",
      dotClass: "bg-[#8ad7a9]",
    },
    {
      key: "pending",
      label: "Waiting",
      value: counts.pending,
      note: counts.pending > 0 ? "Needs your check" : "Queue is clear",
      tone: "amber",
      dotClass: "bg-[#ffbe6b]",
    },
    {
      key: "approved",
      label: "Approved",
      value: counts.approved,
      note: "Allowed to sign in",
      tone: "green",
      dotClass: "bg-[#7fe0a5]",
    },
    {
      key: "blocked",
      label: "Blocked",
      value: counts.blocked,
      note: "Access revoked",
      tone: "red",
      dotClass: "bg-[#fca5a5]",
    },
  ] as const;

  const activeTabLabel = TABS.find((t) => t.key === tab)!.label;

  return (
    <DevicesMotion>
      {/* Monsoon Slate Fleet Control Hero */}
      <header className="dev-hero mb-5 p-5 sm:p-6 lg:p-7">
        <div className="dev-rim-beam" aria-hidden />
        <div className="dev-hero-grid" aria-hidden />
        <div className="dev-hero-radar" aria-hidden />

        <div className="relative z-10 flex flex-col gap-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <div className="mb-2.5 inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1 text-[0.72rem] font-medium text-[#d7ebe0] backdrop-blur-xs">
                <span className={`dev-beacon ${counts.pending > 0 ? "text-[#ffbe6b]" : "text-[#7fe0a5]"}`} aria-hidden />
                {counts.pending > 0
                  ? `${counts.pending} device${counts.pending === 1 ? "" : "s"} waiting for approval`
                  : "All signed-in devices verified"}
              </div>
              <h1 className="font-display text-[1.7rem] font-bold leading-tight tracking-tight text-white md:text-[2rem]">Devices</h1>
              <p className="mt-1.5 max-w-[66ch] text-sm leading-relaxed text-[#bdd0c9]">
                Every computer and phone that has signed in. Give each device a clear nickname, approve new ones, block lost ones, and limit what each can open.
              </p>
            </div>

            <div className="no-print flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1.5 text-xs font-medium text-[#e7f3ec]">
                <ActiveRuleIcon size={14} className="text-[#a9d986]" aria-hidden />
                Approval gate: <strong className="font-semibold text-white">{activeRule.title}</strong>
              </span>
              {all.length > 0 && (
                <span className="tnum inline-flex items-center gap-1.5 rounded-full border border-[#7fe0a5]/25 bg-[#1f6b47]/28 px-3 py-1.5 text-xs font-medium text-[#ccf5dc]">
                  <TagIcon size={12.5} className="text-[#7fe0a5]" aria-hidden />
                  {namedCount === all.length ? "All nicknamed" : `${namedCount}/${all.length} nicknamed`}
                </span>
              )}
              {fleetMix && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-black/20 px-3 py-1.5 text-xs text-[#b8cbc5]">
                  <Monitor size={13} className="opacity-80" aria-hidden />
                  {fleetMix}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            {HERO_STATS.map((s) => {
              const active = tab === s.key;
              return (
                <Link
                  key={s.key}
                  href={hrefWith("/admin/devices", sp, { status: s.key })}
                  data-dev-spot
                  data-dev-hero-item
                  data-tone={s.tone}
                  data-active={active ? "true" : undefined}
                  className="dev-stat-card group/stat"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">{s.label}</span>
                    {s.key === "pending" && s.value > 0 ? (
                      <span className="dev-beacon text-[#ffbe6b]" aria-hidden />
                    ) : (
                      <span className={`size-2 rounded-full ${s.dotClass} opacity-85`} aria-hidden />
                    )}
                  </div>
                  <div className="tnum mt-2 font-display text-2xl font-bold leading-none tracking-tight text-white sm:text-[1.75rem]">
                    {s.value}
                  </div>
                  <div className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">{s.note}</div>
                </Link>
              );
            })}
          </div>
        </div>
      </header>

      {/* Approval Gate Policy Deck */}
      <section className="dev-policy-deck no-print mb-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule/80 px-4 py-3.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-strong">
              <ShieldCheck size={17} aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-[0.95rem] font-semibold leading-tight text-ink">Who needs approval for a new device</h2>
              <p className="text-xs text-ink-3">Choose how strict the sign-in gate is for unfamiliar browsers and phones.</p>
            </div>
          </div>
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${activeRule.badgeClass}`}>
            Saved: {activeRule.title}
          </span>
        </div>

        <ActionForm action={saveDevicePolicyAction} submit="Save policy" className="p-4 sm:p-5">
          <div className="grid gap-3 xl:grid-cols-3">
            {RULES.map((r) => {
              const TierIcon = r.Icon;
              return (
                <label key={r.v} data-tier={r.v} data-dev-spot data-dev-policy-card className="dev-policy-card">
                  <input type="radio" name="approval" value={r.v} defaultChecked={policy.approval === r.v} className="sr-only" />
                  <span className="flex items-start justify-between gap-2">
                    <span className="flex items-center gap-2.5">
                      <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${r.iconClass}`}>
                        <TierIcon size={16} aria-hidden />
                      </span>
                      <span>
                        <span className="block font-display text-sm font-semibold leading-tight text-ink">{r.title}</span>
                        <span className={`mt-1 inline-block rounded-full border px-2 py-0.25 text-[0.65rem] font-semibold ${r.badgeClass}`}>
                          {r.badge}
                        </span>
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="dev-policy-selected-pill rounded-full bg-slate px-2 py-0.5 text-[0.65rem] font-semibold text-white">
                        Selected
                      </span>
                      <span className="dev-radio-ring" aria-hidden />
                    </span>
                  </span>
                  <span className="block text-xs leading-relaxed text-ink-3">{r.text}</span>
                </label>
              );
            })}
          </div>
        </ActionForm>
      </section>

      {/* Unified Status Tabs & Search Command Toolbar */}
      <div className="dev-toolbar no-print mb-5 flex flex-col gap-3 p-3 sm:p-3.5 xl:flex-row xl:items-center xl:justify-between">
        <nav
          aria-label="Device status"
          className="flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden xl:pb-0"
        >
          {TABS.map((t) => {
            const active = tab === t.key;
            return (
              <Link
                key={t.key}
                href={hrefWith("/admin/devices", sp, { status: t.key })}
                aria-current={active ? "page" : undefined}
                className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border px-3.5 text-sm font-medium transition-all md:h-9 md:text-xs ${
                  active
                    ? "border-slate bg-slate font-semibold text-white shadow-xs"
                    : "border-transparent bg-canvas/85 text-ink-2 hover:border-rule hover:bg-surface hover:text-ink"
                }`}
              >
                {t.key === "pending" && counts.pending > 0 && (
                  <span className={`size-2 rounded-full ${active ? "bg-[#ffbe6b]" : "bg-coconut"}`} aria-hidden />
                )}
                <span>{t.label}</span>
                <span
                  className={`tnum rounded-full px-1.5 py-0.25 text-[0.7rem] font-semibold ${
                    active ? "bg-white/15 text-white" : "bg-surface text-ink-3"
                  }`}
                >
                  {counts[t.key]}
                </span>
              </Link>
            );
          })}
          {(unnamedCount > 0 || unnamedOnly) && (
            <Link
              href={hrefWith("/admin/devices", sp, { unnamed: unnamedOnly ? null : "1" })}
              aria-pressed={unnamedOnly}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-all md:h-9 md:text-xs ${
                unnamedOnly
                  ? "border-brand bg-brand-soft font-semibold text-brand-strong shadow-xs"
                  : "border-dashed border-brand/40 bg-canvas/85 text-brand-strong hover:border-brand hover:bg-brand-soft/60"
              }`}
            >
              <TagIcon size={12.5} aria-hidden />
              <span>Needs nickname</span>
              <span className={`tnum rounded-full px-1.5 py-0.25 text-[0.7rem] font-semibold ${unnamedOnly ? "bg-brand/15 text-brand-strong" : "bg-surface text-ink-3"}`}>
                {unnamedCount}
              </span>
            </Link>
          )}
        </nav>

        <form method="get" className="flex flex-col gap-2 sm:flex-row sm:items-center xl:w-full xl:max-w-md">
          <input type="hidden" name="status" value={tab} />
          {unnamedOnly && <input type="hidden" name="unnamed" value="1" />}
          <label className="dev-search-wrap min-w-0 flex-1">
            <span className="sr-only">Find a device</span>
            <Search size={15} className="pointer-events-none absolute left-3 text-ink-3" aria-hidden />
            <input
              name="q"
              type="search"
              defaultValue={rawQuery}
              placeholder="Find by nickname, person, browser, code"
              className="dev-search-input"
            />
          </label>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              className="h-10 flex-1 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition-all hover:bg-brand-strong sm:flex-none md:h-9 md:rounded-lg md:text-xs"
            >
              Apply
            </button>
            {(rawQuery || tabParam || unnamedOnly) && (
              <Link
                href="/admin/devices"
                className="inline-flex h-10 items-center gap-1 rounded-xl border border-rule bg-surface px-3 text-sm font-medium text-ink-2 transition-colors hover:border-ink-3/50 hover:text-ink md:h-9 md:rounded-lg md:text-xs"
              >
                <X size={13} aria-hidden />
                Reset
              </Link>
            )}
          </div>
        </form>
      </div>

      {/* Fleet Listing Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-display text-base font-semibold text-ink">
            {tab === "all" ? "All devices" : activeTabLabel}
          </h2>
          <span className="tnum rounded-full border border-rule bg-surface px-2.5 py-0.5 text-xs font-semibold text-ink-2">
            {rows.length} device{rows.length === 1 ? "" : "s"}
          </span>
          {unnamedOnly && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-brand-soft/60 px-2.5 py-0.5 text-xs font-medium text-brand-strong">
              Unnamed only
              <Link href={hrefWith("/admin/devices", sp, { unnamed: null })} aria-label="Show named and unnamed devices" className="hover:opacity-70">
                <X size={12} />
              </Link>
            </span>
          )}
          {rawQuery && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-brand-soft/60 px-2.5 py-0.5 text-xs font-medium text-brand-strong">
              Matching &ldquo;{rawQuery}&rdquo;
              <Link href={hrefWith("/admin/devices", sp, { q: null })} aria-label="Clear search" className="hover:opacity-70">
                <X size={12} />
              </Link>
            </span>
          )}
        </div>
        <span className="text-xs text-ink-3">Sorted by most recently active</span>
      </div>

      {/* Device Cards Fleet */}
      {rows.length > 0 ? (
        <div className="flex flex-col gap-3">
          {rows.map((d) => (
            <DeviceRow key={d.id} d={d} current={admin.device?.id === d.id} />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-rule bg-surface px-6 py-12 text-center">
          <span
            className={`mb-3 grid size-12 place-items-center rounded-2xl ${
              tab === "pending" ? "bg-brand-soft text-brand-strong" : "bg-sunken text-ink-3"
            }`}
          >
            {tab === "pending" ? <CheckIcon size={22} aria-hidden /> : <Monitor size={22} aria-hidden />}
          </span>
          <p className="font-display text-base font-semibold text-ink">
            {tab === "pending" ? "No device is waiting for approval" : "No devices match"}
          </p>
          <p className="mt-1 max-w-[44ch] text-xs leading-relaxed text-ink-3">
            {tab === "pending" && !unnamedOnly
              ? "Every unfamiliar browser or phone has already been reviewed."
              : unnamedOnly
                ? "Every device in this view already has a nickname."
                : rawQuery
                  ? `Nothing in "${activeTabLabel}" matched "${rawQuery}". Try another nickname, person, or 8-character code.`
                  : `There are currently no devices in the "${activeTabLabel}" list.`}
          </p>
          {(rawQuery || tab !== "all" || unnamedOnly) && (
            <Link
              href="/admin/devices?status=all"
              className="mt-4 inline-flex h-9 items-center rounded-lg border border-rule bg-canvas px-3.5 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:bg-brand-soft/40 hover:text-brand-strong"
            >
              Show all devices
            </Link>
          )}
        </div>
      )}

      {/* Cryptographic Device Key Info Strip */}
      <aside className="mt-5 flex items-start gap-3 rounded-xl border border-rule/80 bg-surface/80 px-4 py-3 text-xs leading-relaxed text-ink-3">
        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-sunken text-ink-2">
          <KeyRound size={14} aria-hidden />
        </span>
        <p>
          Each browser gets its own random device key when it signs in. Only a fingerprint of that key is stored, so the list can&rsquo;t be used to pretend to be a device. Clearing a browser&rsquo;s cookies makes it a new device.
        </p>
      </aside>
    </DevicesMotion>
  );
}
