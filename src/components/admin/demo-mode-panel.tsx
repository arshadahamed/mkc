"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Check,
  Clock,
  Database,
  Eye,
  EyeOff,
  FlaskConical,
  Laptop,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import type { DemoAccessRequest, DemoGrantRole, DemoModeSettings } from "@/lib/demo-mode";

interface DemoDbInfo {
  name: string;
  online: boolean;
  busy: boolean;
  vouchers: number | null;
}

interface DemoSandboxStatus {
  ready: boolean;
  hasBaseline: boolean;
  filesPresent: number;
  totalFiles: number;
}

interface DemoPayload {
  settings: DemoModeSettings;
  liveDatabase: string;
  sandbox: DemoSandboxStatus;
  demoDatabases: DemoDbInfo[];
  requests: DemoAccessRequest[];
}

const DURATIONS = [
  { mins: 30, label: "30 minutes" },
  { mins: 60, label: "1 hour" },
  { mins: 120, label: "2 hours" },
  { mins: 240, label: "4 hours" },
  { mins: 480, label: "8 hours" },
  { mins: 1440, label: "24 hours" },
];

function relTime(iso: string | undefined, nowMs: number): string {
  if (!iso) return "—";
  const diff = nowMs - Date.parse(iso);
  if (diff < 60_000) return "just now";
  const m = Math.floor(diff / 60_000);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function timeLeft(iso: string | undefined, nowMs: number): string {
  if (!iso) return "—";
  const diff = Date.parse(iso) - nowMs;
  if (diff <= 0) return "Expired";
  const m = Math.ceil(diff / 60_000);
  if (m < 60) return `${m} min left`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m left` : `${h}h left`;
}

/** Tactile accessible pill switch (role="switch"). */
function PillSwitch({
  checked,
  disabled,
  busy,
  onToggle,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  busy?: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled || busy}
      onClick={onToggle}
      className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-55 ${
        checked ? "border-brand bg-brand" : "border-rule bg-sunken"
      }`}
    >
      <span
        className={`grid size-5.5 place-items-center rounded-full bg-white shadow-sm transition-transform ${
          checked ? "translate-x-5.5" : "translate-x-0.5"
        }`}
      >
        {busy && <Loader2 size={11} className="animate-spin text-brand" aria-hidden />}
      </span>
    </button>
  );
}

/**
 * Compact 1-row quick toggle bar shown at the top of Settings for the Super Admin,
 * allowing 1-click activation/deactivation of Demo Mode and showing/hiding the Login request button.
 */
export function DemoModeQuickSwitches({
  initialActive,
  initialShowLoginButton,
  database,
  pendingCount = 0,
}: {
  initialActive: boolean;
  initialShowLoginButton: boolean;
  database: string;
  pendingCount?: number;
}) {
  const router = useRouter();
  const [active, setActive] = useState(initialActive);
  const [showBtn, setShowBtn] = useState(initialShowLoginButton);
  const [busyKey, setBusyKey] = useState<"active" | "btn" | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function toggle(which: "active" | "btn", nextVal: boolean) {
    setBusyKey(which);
    setErr(null);
    try {
      const res = await fetch("/api/admin/demo-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: which === "active" ? "toggle_active" : "toggle_login_button",
          next: nextVal,
        }),
      });
      const j = await res.json();
      if (!res.ok) {
        setErr(j.error || "Could not update Demo Mode toggle.");
        return;
      }
      if (j.settings) {
        setActive(Boolean(j.settings.active));
        setShowBtn(Boolean(j.settings.showLoginButton));
      } else if (which === "active") {
        setActive(nextVal);
      } else {
        setShowBtn(nextVal);
      }
      router.refresh();
    } catch {
      setErr("Network error updating Demo Mode toggle.");
    } finally {
      setBusyKey(null);
    }
  }

  const effectiveBtnVisible = active && showBtn;

  return (
    <div className="no-print mb-5 rounded-2xl border border-rule bg-surface p-4 shadow-xs">
      <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`grid size-9 shrink-0 place-items-center rounded-xl ${
              active ? "bg-brand-soft text-brand-strong" : "bg-sunken text-ink-3"
            }`}
          >
            <FlaskConical size={17} aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-ink">Demo Mode Controls</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[0.66rem] font-bold uppercase tracking-wider ${
                  active ? "bg-brand-soft text-brand-strong" : "bg-sunken text-ink-3"
                }`}
              >
                {active ? "Active" : "Deactivated"}
              </span>
              <span className="hidden rounded-md border border-rule px-1.5 py-0.5 font-mono text-[0.7rem] text-ink-3 sm:inline">
                {database}
              </span>
              {pendingCount > 0 && (
                <span className="tnum rounded-full bg-coconut px-2 py-0.5 text-[0.68rem] font-bold text-white">
                  {pendingCount} request{pendingCount === 1 ? "" : "s"} waiting
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-ink-3">
              {active
                ? effectiveBtnVisible
                  ? "Isolated Demo Mode is active and the “Request Demo Mode” button is visible on /login."
                  : "Isolated Demo Mode is active, while the “Request Demo Mode” button is hidden on /login."
                : "Demo Mode is deactivated — demo sessions are paused and the /login request button is hidden."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <div className="flex items-center gap-2.5 rounded-xl border border-rule bg-canvas/75 px-3 py-2">
            <Power size={14} className={active ? "text-brand" : "text-ink-3"} aria-hidden />
            <span className="text-xs font-semibold text-ink">Demo Mode</span>
            <PillSwitch
              checked={active}
              busy={busyKey === "active"}
              onToggle={() => void toggle("active", !active)}
              label="Activate or deactivate Demo Mode"
            />
          </div>

          <div className="flex items-center gap-2.5 rounded-xl border border-rule bg-canvas/75 px-3 py-2">
            {effectiveBtnVisible ? (
              <Eye size={14} className="text-brand" aria-hidden />
            ) : (
              <EyeOff size={14} className="text-ink-3" aria-hidden />
            )}
            <span className="text-xs font-semibold text-ink">Login request button</span>
            <PillSwitch
              checked={showBtn}
              busy={busyKey === "btn"}
              onToggle={() => void toggle("btn", !showBtn)}
              label="Show or hide Demo Mode request button on login page"
            />
          </div>

          <Link
            href="/admin/settings?tab=demo"
            className="inline-flex h-9 items-center gap-1 rounded-xl border border-brand/35 bg-brand-soft/60 px-3 text-xs font-semibold text-brand-strong transition-colors hover:bg-brand hover:text-white"
          >
            <span>Manage</span>
            <ArrowRight size={13} aria-hidden />
          </Link>
        </div>
      </div>
      {err && <p role="alert" className="mt-2 text-xs font-medium text-danger">{err}</p>}
    </div>
  );
}

export function DemoModeAdminPanel() {
  const router = useRouter();
  const [data, setData] = useState<DemoPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Per-pending-request approval draft overrides
  const [draftRole, setDraftRole] = useState<Record<string, DemoGrantRole>>({});
  const [draftDur, setDraftDur] = useState<Record<string, number>>({});
  const [draftNote, setDraftNote] = useState<Record<string, string>>({});

  // Settings form state
  const [demoActive, setDemoActive] = useState(true);
  const [showLoginButton, setShowLoginButton] = useState(true);
  const [database, setDatabase] = useState("BusyComp_Demo_2026");
  const [defaultRole, setDefaultRole] = useState<DemoGrantRole>("admin");
  const [defaultDuration, setDefaultDuration] = useState(120);
  const [allowDemoSettingsEdit, setAllowDemoSettingsEdit] = useState(true);
  const [settingsDirty, setSettingsDirty] = useState(false);

  const syncSettingsFromPayload = useCallback((p: DemoPayload, force = false) => {
    setData(p);
    setNowMs(Date.now());
    setDemoActive(p.settings.active);
    setShowLoginButton(p.settings.showLoginButton);
    if (force || !settingsDirty) {
      setDatabase(p.settings.database);
      setDefaultRole(p.settings.defaultRole);
      setDefaultDuration(p.settings.defaultDurationMinutes);
      setAllowDemoSettingsEdit(p.settings.allowDemoSettingsEdit);
      setSettingsDirty(false);
    }
  }, [settingsDirty]);

  const fetchAll = useCallback(async (forceSettings = false) => {
    try {
      const res = await fetch("/api/admin/demo-requests", { cache: "no-store" });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || `Failed (${res.status})`);
      }
      const j = (await res.json()) as DemoPayload;
      syncSettingsFromPayload(j, forceSettings);
    } catch (err) {
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Could not load Demo Mode state." });
    } finally {
      setLoading(false);
    }
  }, [syncSettingsFromPayload]);

  useEffect(() => {
    const boot = setTimeout(() => {
      void fetchAll(true);
    }, 0);
    const id = setInterval(() => {
      if (!document.hidden) void fetchAll(false);
    }, 6000);
    return () => {
      clearTimeout(boot);
      clearInterval(id);
    };
  }, [fetchAll]);

  async function postAction(payload: Record<string, unknown>, key: string) {
    setBusyId(key);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/demo-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = await res.json();
      if (!res.ok) {
        setFeedback({ kind: "error", text: j.error || "Action failed." });
        return;
      }
      syncSettingsFromPayload(j as DemoPayload, payload.action === "save_settings");
      setFeedback({ kind: "ok", text: j.message || "Updated." });
      if (payload.action === "toggle_active" || payload.action === "toggle_login_button" || payload.action === "save_settings") {
        router.refresh();
      }
    } catch (err) {
      setFeedback({ kind: "error", text: err instanceof Error ? err.message : "Network error." });
    } finally {
      setBusyId(null);
    }
  }

  if (loading && !data) {
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-rule bg-surface p-6 text-sm text-ink-3">
        <Loader2 size={16} className="animate-spin" aria-hidden /> Loading Demo Mode controls…
      </div>
    );
  }

  const requests = data?.requests ?? [];
  const pending = requests.filter((r) => r.status === "pending");
  const active = requests.filter((r) => r.status === "approved" && r.expiresAt && Date.parse(r.expiresAt) > nowMs);
  const history = requests.filter((r) => !pending.includes(r) && !active.includes(r)).slice(0, 20);
  const demoDbs = data?.demoDatabases ?? [];
  const selectedDbInfo = demoDbs.find((d) => d.name.toLowerCase() === database.toLowerCase());

  return (
    <div className="flex flex-col gap-5">
      {feedback && (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
            feedback.kind === "error"
              ? "border-danger/30 bg-danger-soft text-danger"
              : "border-brand/30 bg-brand-soft/80 text-brand-strong"
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="shrink-0 opacity-70 hover:opacity-100" aria-label="Dismiss">
            <X size={15} />
          </button>
        </div>
      )}

      {/* 0. Instant Master Toggle Switches (Activate Demo Mode + Show/Hide Login Button) */}
      <section className="grid gap-4 md:grid-cols-2">
        <div
          className={`flex items-start justify-between gap-4 rounded-2xl border p-5 shadow-xs transition-colors ${
            demoActive ? "border-brand/35 bg-surface" : "border-rule bg-surface"
          }`}
        >
          <div className="flex items-start gap-3.5">
            <span
              className={`grid size-10 shrink-0 place-items-center rounded-xl ${
                demoActive ? "bg-brand text-white" : "bg-sunken text-ink-3"
              }`}
            >
              <Power size={18} aria-hidden />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-ink">Demo Mode</h2>
                <span
                  className={`rounded-full px-2 py-0.5 text-[0.66rem] font-bold uppercase tracking-wider ${
                    demoActive ? "bg-brand-soft text-brand-strong" : "bg-danger-soft text-danger"
                  }`}
                >
                  {demoActive ? "Active" : "Deactivated"}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink-3">
                Master switch to activate or deactivate the isolated Demo Mode sandbox (<code className="text-ink-2">{database}</code>).
                Deactivating immediately pauses active demo sessions and blocks new requests.
              </p>
            </div>
          </div>
          <PillSwitch
            checked={demoActive}
            busy={busyId === "toggle_active"}
            onToggle={() => void postAction({ action: "toggle_active", next: !demoActive }, "toggle_active")}
            label="Activate or deactivate Demo Mode"
          />
        </div>

        <div
          className={`flex items-start justify-between gap-4 rounded-2xl border p-5 shadow-xs transition-colors ${
            demoActive && showLoginButton ? "border-brand/35 bg-surface" : "border-rule bg-surface"
          }`}
        >
          <div className="flex items-start gap-3.5">
            <span
              className={`grid size-10 shrink-0 place-items-center rounded-xl ${
                demoActive && showLoginButton ? "bg-brand text-white" : "bg-sunken text-ink-3"
              }`}
            >
              {demoActive && showLoginButton ? <Eye size={18} aria-hidden /> : <EyeOff size={18} aria-hidden />}
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-ink">Login Page Request Button</h2>
                <span
                  className={`rounded-full px-2 py-0.5 text-[0.66rem] font-bold uppercase tracking-wider ${
                    demoActive && showLoginButton
                      ? "bg-brand-soft text-brand-strong"
                      : !demoActive && showLoginButton
                        ? "bg-coconut-soft text-coconut-ink"
                        : "bg-sunken text-ink-3"
                  }`}
                >
                  {demoActive && showLoginButton
                    ? "Shown on /login"
                    : !demoActive && showLoginButton
                      ? "Paused (Demo Off)"
                      : "Hidden on /login"}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink-3">
                Show or hide the <strong>&ldquo;Request Demo Mode from Super Admin&rdquo;</strong> button on <code>/login</code>.
                Hide it anytime to stop public requests while keeping approved demo sessions running.
              </p>
            </div>
          </div>
          <PillSwitch
            checked={showLoginButton}
            busy={busyId === "toggle_login_button"}
            onToggle={() => void postAction({ action: "toggle_login_button", next: !showLoginButton }, "toggle_login_button")}
            label="Show or hide Demo Mode request button on login page"
          />
        </div>
      </section>

      {/* 1. Pending Requests Queue */}
      <section className="rounded-2xl border border-rule bg-surface shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl bg-coconut-soft text-coconut-ink">
              <FlaskConical size={18} aria-hidden />
            </span>
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
                Pending Demo Mode Requests
                {pending.length > 0 && (
                  <span className="tnum rounded-full bg-coconut px-2 py-0.5 text-xs font-bold text-white">
                    {pending.length}
                  </span>
                )}
              </h2>
              <p className="text-xs text-ink-3">
                Requests sent from the public sign-in page wait here for Super Admin approval (auto-refreshes every 6s).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void fetchAll(false)}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-rule bg-canvas px-3 text-xs font-semibold text-ink-2 hover:border-brand/40 hover:text-ink"
          >
            <RefreshCw size={13} aria-hidden /> Refresh
          </button>
        </div>

        <div className="divide-y divide-rule">
          {pending.length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-ink-3">
              No pending Demo Mode requests right now. Visitors can click <strong className="text-ink-2">Request Demo Mode</strong> on the sign-in screen when enabled below.
            </div>
          ) : (
            pending.map((req) => {
              const rRole = draftRole[req.id] ?? defaultRole;
              const rDur = draftDur[req.id] ?? defaultDuration;
              const rNote = draftNote[req.id] ?? "";
              const isBusy = busyId === req.id;

              return (
                <div key={req.id} className="flex flex-col gap-4 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-strong">
                        <UserRound size={18} aria-hidden />
                      </span>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-ink">{req.requesterName}</span>
                          {req.company && (
                            <span className="rounded-md bg-sunken px-2 py-0.5 text-xs text-ink-2">{req.company}</span>
                          )}
                          <span className="tnum rounded-md border border-coconut/40 bg-coconut-soft/70 px-2 py-0.5 font-mono text-xs font-bold text-coconut-ink">
                            {req.code}
                          </span>
                        </div>
                        {req.purpose && <p className="mt-1 text-sm text-ink-2">&ldquo;{req.purpose}&rdquo;</p>}
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
                          <span className="inline-flex items-center gap-1">
                            <Laptop size={12} aria-hidden /> {req.deviceSummary}
                          </span>
                          <span>IP: {req.ip}</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock size={12} aria-hidden /> Requested {relTime(req.requestedAt, nowMs)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-3 rounded-xl border border-rule bg-canvas/70 p-3.5 sm:grid-cols-3">
                    <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                      Grant Access Level
                      <select
                        value={rRole}
                        onChange={(e) => setDraftRole((m) => ({ ...m, [req.id]: e.target.value as DemoGrantRole }))}
                        className="h-9 rounded-lg border border-rule bg-surface px-2.5 text-sm text-ink"
                      >
                        <option value="admin">Demo Admin (Sandbox + Demo Settings)</option>
                        <option value="viewer">Demo Viewer (Operational Screens Only)</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                      Session Duration
                      <select
                        value={rDur}
                        onChange={(e) => setDraftDur((m) => ({ ...m, [req.id]: Number(e.target.value) }))}
                        className="h-9 rounded-lg border border-rule bg-surface px-2.5 text-sm text-ink"
                      >
                        {DURATIONS.map((d) => (
                          <option key={d.mins} value={d.mins}>{d.label}</option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                      Optional Note (shown if declined)
                      <input
                        type="text"
                        value={rNote}
                        maxLength={140}
                        placeholder="e.g. Client product walkthrough"
                        onChange={(e) => setDraftNote((m) => ({ ...m, [req.id]: e.target.value }))}
                        className="h-9 rounded-lg border border-rule bg-surface px-2.5 text-sm text-ink"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-ink-3">
                      Will isolate session to SQL DB <strong className="font-mono text-ink-2">{database}</strong> &amp; <code className="text-ink-2">data/demo/</code>.
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void postAction({ action: "reject", id: req.id, note: rNote }, req.id)}
                        className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-danger/35 bg-danger-soft/70 px-3.5 text-xs font-semibold text-danger hover:bg-danger hover:text-white disabled:opacity-60"
                      >
                        <X size={14} aria-hidden /> Decline
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void postAction(
                            { action: "approve", id: req.id, grantRole: rRole, durationMinutes: rDur, database, note: rNote },
                            req.id,
                          )
                        }
                        className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-60"
                      >
                        {isBusy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} aria-hidden />}
                        Approve Demo Access
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* 2. Active Demo Sessions */}
      <section className="rounded-2xl border border-rule bg-surface shadow-xs">
        <div className="flex items-center justify-between gap-3 border-b border-rule px-5 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-ink">
              Active Demo Mode Sessions
              <span className="tnum rounded-full bg-brand-soft px-2 py-0.5 text-xs font-bold text-brand-strong">
                {active.length}
              </span>
            </h2>
            <p className="text-xs text-ink-3">
              Revoking a session terminates demo access immediately on the visitor&rsquo;s next request.
            </p>
          </div>
        </div>
        <div className="divide-y divide-rule">
          {active.length === 0 ? (
            <div className="px-5 py-6 text-center text-sm text-ink-3">No active Demo Mode sessions.</div>
          ) : (
            active.map((sess) => {
              const isBusy = busyId === sess.id;
              return (
                <div key={sess.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink">{sess.requesterName}</span>
                      <span className="rounded-md bg-brand-soft px-2 py-0.5 font-mono text-[0.72rem] font-semibold text-brand-strong">
                        {sess.database}
                      </span>
                      <span className="rounded-md border border-rule px-2 py-0.5 text-[0.72rem] font-medium text-ink-2">
                        {sess.grantRole === "admin" ? "Demo Admin" : "Demo Viewer"}
                      </span>
                      <span className="rounded-md bg-coconut-soft/70 px-2 py-0.5 text-[0.72rem] font-semibold text-coconut-ink">
                        {timeLeft(sess.expiresAt, nowMs)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-ink-3">
                      Code {sess.code} &middot; {sess.deviceSummary} &middot; Approved by {sess.decidedBy ?? "Super Admin"}
                      {sess.lastSeenAt ? ` · Active ${relTime(sess.lastSeenAt, nowMs)}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void postAction({ action: "extend", id: sess.id, addMinutes: 60 }, sess.id)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-rule bg-canvas px-2.5 text-xs font-semibold text-ink-2 hover:border-brand/40 hover:text-ink disabled:opacity-60"
                    >
                      <Plus size={13} aria-hidden /> +1h
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void postAction({ action: "revoke", id: sess.id }, sess.id)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-danger/35 bg-danger-soft/70 px-3 text-xs font-semibold text-danger hover:bg-danger hover:text-white disabled:opacity-60"
                    >
                      <X size={13} aria-hidden /> Revoke
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* 3. Demo Mode Configuration & Sandbox Reset */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="rounded-2xl border border-rule bg-surface p-5 shadow-xs">
          <h2 className="text-base font-semibold text-ink">Demo Mode Settings</h2>
          <p className="mt-0.5 text-xs text-ink-3">
            Controls the public login request button, isolated demo database, and what approved demo sessions can edit.
            Your live database (<code className="font-mono text-ink-2">{data?.liveDatabase}</code>) is always protected.
          </p>

          <div className="mt-4 flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Target Isolated Demo Database (SQL Server)
                {demoDbs.length > 0 ? (
                  <select
                    value={database}
                    onChange={(e) => {
                      setDatabase(e.target.value);
                      setSettingsDirty(true);
                    }}
                    className="h-10 rounded-lg border border-rule bg-canvas px-3 font-mono text-sm text-ink"
                  >
                    {demoDbs.map((d) => (
                      <option key={d.name} value={d.name}>
                        {d.name} {d.busy ? `(${(d.vouchers ?? 0).toLocaleString("en-LK")} vouchers)` : "(not seeded)"}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={database}
                    onChange={(e) => {
                      setDatabase(e.target.value);
                      setSettingsDirty(true);
                    }}
                    className="h-10 rounded-lg border border-rule bg-canvas px-3 font-mono text-sm text-ink"
                  />
                )}
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Default Session Duration
                <select
                  value={defaultDuration}
                  onChange={(e) => {
                    setDefaultDuration(Number(e.target.value));
                    setSettingsDirty(true);
                  }}
                  className="h-10 rounded-lg border border-rule bg-canvas px-3 text-sm text-ink"
                >
                  {DURATIONS.map((d) => (
                    <option key={d.mins} value={d.mins}>{d.label}</option>
                  ))}
                </select>
              </label>
            </div>

            <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
              Default Access Level on Approval
              <select
                value={defaultRole}
                onChange={(e) => {
                  setDefaultRole(e.target.value as DemoGrantRole);
                  setSettingsDirty(true);
                }}
                className="h-10 rounded-lg border border-rule bg-canvas px-3 text-sm text-ink"
              >
                <option value="admin">Demo Admin (Sandbox — full screens + isolated Demo Settings)</option>
                <option value="viewer">Demo Viewer (operational screens only, no Settings)</option>
              </select>
            </label>

            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-rule bg-canvas/60 p-3.5">
              <input
                type="checkbox"
                checked={allowDemoSettingsEdit}
                onChange={(e) => {
                  setAllowDemoSettingsEdit(e.target.checked);
                  setSettingsDirty(true);
                }}
                className="mt-0.5 size-4 accent-brand"
              />
              <span>
                <span className="block text-sm font-semibold text-ink">Allow Demo Admin to edit isolated Demo Settings</span>
                <span className="block text-xs text-ink-3">
                  Edits save strictly inside <code>data/demo/settings.json</code>. Live users, devices, DB connections, backups, AI keys, and real SMS/webhooks always remain locked.
                </span>
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busyId === "save_settings"}
                onClick={() =>
                  void postAction(
                    {
                      action: "save_settings",
                      active: demoActive,
                      showLoginButton,
                      enabled: showLoginButton,
                      database,
                      defaultRole,
                      defaultDurationMinutes: defaultDuration,
                      allowDemoSettingsEdit,
                    },
                    "save_settings",
                  )
                }
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong disabled:opacity-60"
              >
                {busyId === "save_settings" ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} aria-hidden />}
                Save Demo Settings
              </button>
            </div>
          </div>
        </section>

        {/* Sandbox Readiness & Reset */}
        <aside className="flex flex-col gap-4 rounded-2xl border border-rule bg-surface p-5 shadow-xs">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Database size={15} className="text-brand" aria-hidden /> Sandbox Health
            </h3>
            <dl className="mt-3 flex flex-col gap-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
                <dt className="text-ink-3">SQL Demo DB</dt>
                <dd className={`font-mono font-semibold ${selectedDbInfo?.busy ? "text-brand-strong" : "text-danger"}`}>
                  {selectedDbInfo?.busy ? "Online" : "Not found"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
                <dt className="text-ink-3">Demo Vouchers</dt>
                <dd className="tnum font-semibold text-ink">
                  {selectedDbInfo?.vouchers != null ? selectedDbInfo.vouchers.toLocaleString("en-LK") : "—"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
                <dt className="text-ink-3">Sandbox JSONs</dt>
                <dd className="tnum font-semibold text-ink">
                  {data?.sandbox.filesPresent ?? 0} / {data?.sandbox.totalFiles ?? 13} ready
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2 rounded-lg bg-canvas px-3 py-2">
                <dt className="text-ink-3">Live DB Shield</dt>
                <dd className="inline-flex items-center gap-1 font-semibold text-brand-strong">
                  <Sparkles size={12} aria-hidden /> Protected
                </dd>
              </div>
            </dl>
            {!loading && !selectedDbInfo?.busy && (
              <p className="mt-3 rounded-xl border border-coconut/40 bg-coconut-soft/65 px-3 py-2 text-[0.72rem] leading-relaxed text-coconut-ink">
                To create &amp; seed <code>{database}</code> without switching your live server, run{" "}
                <code className="font-semibold">npm run demo:sandbox</code> in the project folder.
              </p>
            )}
          </div>

          <div className="mt-auto border-t border-rule pt-4">
            <p className="mb-2.5 text-xs text-ink-3">
              Resetting restores clean sample routes, quotes, CRM notes, Z-reports, and demo settings inside <code>data/demo/</code>.
            </p>
            <button
              type="button"
              disabled={!data?.sandbox.hasBaseline || busyId === "reset_sandbox"}
              onClick={() => void postAction({ action: "reset_sandbox" }, "reset_sandbox")}
              className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-rule bg-canvas px-3 text-xs font-semibold text-ink-2 hover:border-brand/45 hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busyId === "reset_sandbox" ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} aria-hidden />}
              Reset Demo Sandbox Data
            </button>
          </div>
        </aside>
      </div>

      {/* 4. Recent History */}
      {history.length > 0 && (
        <section className="rounded-2xl border border-rule bg-surface shadow-xs">
          <div className="border-b border-rule px-5 py-3.5">
            <h2 className="text-sm font-semibold text-ink">Recent Demo Request History</h2>
          </div>
          <div className="divide-y divide-rule text-xs">
            {history.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-ink">{h.requesterName}</span>
                  <span className="font-mono text-ink-3">{h.code}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[0.68rem] font-semibold uppercase ${
                      h.status === "rejected" || h.status === "revoked"
                        ? "bg-danger-soft text-danger"
                        : "bg-sunken text-ink-3"
                    }`}
                  >
                    {h.status}
                  </span>
                </div>
                <span className="text-ink-3">
                  {relTime(h.revokedAt ?? h.decidedAt ?? h.requestedAt, nowMs)}
                  {h.decidedBy ? ` · by ${h.decidedBy}` : ""}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
