"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import gsap from "gsap";
import { ArrowLeft, Building2, CircleAlert, Eye, EyeOff, FlaskConical, Laptop, Loader2, LockKeyhole, LogIn, MessageSquare, Smartphone, UserRound } from "lucide-react";
import { cancelDeviceWaitAction, cancelSecondStepAction, checkDeviceApprovalAction, loginAction, secondStepAction, type FormState } from "@/lib/auth/actions";
import {
  cancelDemoRequestAction,
  checkDemoApprovalAction,
  requestDemoModeAction,
  type DemoRequestFormState,
  type DemoWaitInfo,
} from "@/lib/demo-actions";
import { authAppName, type AuthApp } from "@/lib/auth/auth-apps";
import type { LoginQuickPinContext } from "@/lib/auth/quick-pin-actions";
import { ShuffledPinKeypad } from "@/components/shuffled-pin-keypad";
import { LottieIcon } from "@/components/lottie/lottie-icon";

type UAData = { platform?: string; mobile?: boolean; getHighEntropyValues?: (h: string[]) => Promise<{ platformVersion?: string; model?: string }> };

/**
 * Device details for the administrator's device list (screen, time zone, language, processor cores, memory, touch,
 * platform version). Read in the browser and sent with the sign-in form; nothing here is secret.
 */
export function ClientHintsField() {
  const [value, setValue] = useState("");
  useEffect(() => {
    const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: UAData };
    const base = {
      screen: `${screen.width}x${screen.height}@${Math.round((window.devicePixelRatio || 1) * 100) / 100}x`,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      language: nav.language,
      cores: nav.hardwareConcurrency,
      memoryGb: nav.deviceMemory,
      touch: nav.maxTouchPoints,
      platform: nav.userAgentData?.platform,
      mobile: nav.userAgentData?.mobile,
    };
    const set = (extra: object) => setValue(JSON.stringify({ ...base, ...extra }));
    set({});
    nav.userAgentData?.getHighEntropyValues?.(["platformVersion", "model"]).then((h) => set({ platformVersion: h.platformVersion, model: h.model || undefined }), () => undefined);
  }, []);
  return <input type="hidden" name="client" value={value} />;
}

/** Shown when the password was right but this device needs an administrator's approval first. */
function DeviceStep({ initial, onBack }: { initial: FormState; onBack: (message?: string) => void }) {
  const [state, setState] = useState<FormState>(initial);
  const [checks, setChecks] = useState(0);
  useEffect(() => {
    if (state.step !== "device") return;
    const t = setTimeout(async () => {
      try {
        const r = await checkDeviceApprovalAction();
        setState(r);
      } catch {
        // Approved: the action redirected and the page is changing.
      }
      setChecks((n) => n + 1);
    }, 5000);
    return () => clearTimeout(t);
  }, [state, checks]);

  if (state.step !== "device") {
    return (
      <div className="flex flex-col gap-4">
        {state.error && <Alert>{state.error}</Alert>}
        <button type="button" onClick={() => onBack()} className="h-12 rounded-lg bg-brand font-semibold text-white hover:bg-brand-strong">
          Back to sign in
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4" aria-live="polite">
      <div className="flex items-start gap-3 rounded-lg border border-coconut/40 bg-coconut-soft/60 px-3 py-3 text-sm text-ink-2">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface text-coconut-ink">
          <Laptop size={20} aria-hidden />
        </span>
        <span>
          <span className="block font-semibold text-ink">This device needs approval</span>
          Your password is right, but this is a new device. An administrator has been asked to approve it. You&rsquo;ll be signed in here automatically when they do.
        </span>
      </div>
      <div className="rounded-lg border border-rule bg-surface px-4 py-3 text-center">
        <div className="text-xs text-ink-3">Tell the administrator this device code</div>
        <div className="tnum mt-1 font-display text-2xl font-bold tracking-[0.2em] text-ink">{state.device?.code}</div>
        <div className="mt-1 text-xs text-ink-3">{state.device?.summary}</div>
      </div>
      <p className="flex items-center justify-center gap-2 text-xs text-ink-3">
        <Loader2 size={14} className="animate-spin" aria-hidden /> Checking every few seconds
      </p>
      <button
        type="button"
        onClick={async () => {
          await cancelDeviceWaitAction();
          onBack();
        }}
        className="text-sm text-ink-3 hover:text-ink"
      >
        Cancel
      </button>
    </div>
  );
}

function Alert({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-soft px-3 py-2.5 text-sm text-danger">
      <CircleAlert size={16} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

function Submit({ label, busyLabel }: { label: string; busyLabel: string }) {
  const { pending } = useFormStatus();
  const [hover, setHover] = useState(0);
  return (
    <button
      type="submit"
      disabled={pending}
      onMouseEnter={() => setHover((v) => v + 1)}
      className="auth-btn-primary mt-2 inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl text-[0.95rem] font-semibold tracking-[0.01em] text-white disabled:cursor-not-allowed disabled:opacity-70"
    >
      {pending ? <Loader2 size={18} className="animate-spin" /> : <LottieIcon name="signin" size={18} play={hover} fallback={<LogIn size={18} />} />}
      <span>{pending ? busyLabel : label}</span>
    </button>
  );
}

const fieldWrap = "group relative flex items-center";
const fieldIcon = "pointer-events-none absolute left-3.5 text-ink-3 transition-[color,transform] duration-200 group-focus-within:scale-105 group-focus-within:text-brand";
const field =
  "auth-field-input h-12 w-full rounded-xl border border-rule bg-[#f7f9f6] pl-11 pr-3 text-base text-ink placeholder:text-ink-3/65 hover:border-brand/35 hover:bg-surface focus:border-brand focus:bg-surface focus:outline-none dark:border-[#284046] dark:bg-[#0b1518] dark:hover:border-brand/60 dark:hover:bg-[#0e1b1f] dark:focus:bg-[#122226]";
const labelCls = "mb-1.5 flex items-center justify-between text-xs font-semibold tracking-[0.01em] text-ink-2";

function PasswordStep({ state, action, next, notice }: { state: FormState; action: (f: FormData) => void; next?: string; notice?: string | null }) {
  const [username, setUsername] = useState("");
  const [show, setShow] = useState(false);
  const [eyePlay, setEyePlay] = useState(0);
  const [caps, setCaps] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const capsCheck = (e: React.KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState?.("CapsLock") ?? false);

  // Tactile GSAP horizontal shake feedback whenever a sign-in error returns (respects reduced motion)
  useEffect(() => {
    if (!state.error || !formRef.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const tween = gsap.fromTo(formRef.current, { x: -7 }, { x: 0, duration: 0.46, ease: "elastic.out(1.25, 0.28)", clearProps: "x" });
    return () => {
      tween.kill();
    };
  }, [state]);

  return (
    <form ref={formRef} action={action} className="flex flex-col gap-4" noValidate>
      {next && <input type="hidden" name="next" value={next} />}
      <ClientHintsField />
      {(state.error || notice) && <Alert>{state.error || notice}</Alert>}
      <div>
        <label htmlFor="username" className={labelCls}>
          <span>Username</span>
        </label>
        <div className={fieldWrap}>
          <UserRound size={18} className={fieldIcon} aria-hidden />
          <input
            id="username"
            name="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Enter your username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            autoFocus
            className={field}
          />
        </div>
      </div>
      <div>
        <label htmlFor="password" className={labelCls}>
          <span>Password</span>
          {caps && (
            <span className="inline-flex items-center gap-1 rounded-full bg-coconut-soft px-2 py-0.5 text-[0.68rem] font-semibold text-coconut-ink">
              <span className="h-1.5 w-1.5 rounded-full bg-coconut" aria-hidden="true" />
              Caps Lock
            </span>
          )}
        </label>
        <div className={fieldWrap}>
          <LockKeyhole size={18} className={fieldIcon} aria-hidden />
          <input
            id="password"
            name="password"
            type={show ? "text" : "password"}
            placeholder="Enter your password"
            autoComplete="current-password"
            required
            onKeyUp={capsCheck}
            onKeyDown={capsCheck}
            className={`${field} pr-12`}
          />
          <button
            type="button"
            onClick={() => {
              setShow((v) => !v);
              setEyePlay((v) => v + 1);
            }}
            aria-label={show ? "Hide password" : "Show password"}
            aria-pressed={show}
            className="absolute right-1.5 grid h-9 w-9 cursor-pointer place-items-center rounded-lg text-ink-3 transition-colors hover:bg-sunken hover:text-ink"
          >
            <LottieIcon name={show ? "eyeOff" : "eye"} size={18} play={eyePlay} fallback={show ? <EyeOff size={18} /> : <Eye size={18} />} />
          </button>
        </div>
      </div>
      <Submit label="Sign in" busyLabel="Checking…" />
    </form>
  );
}

function CodeStep({ app, onBack }: { app?: AuthApp; onBack: (message?: string) => void }) {
  const [state, action] = useActionState(secondStepAction, {});
  const appName = authAppName(state.app ?? app);
  const [mode, setMode] = useState<"code" | "recovery">("code");
  const formRef = useRef<HTMLFormElement>(null);
  const expired = Boolean(state.error && !state.step);

  if (state.step === "device") return <DeviceStep initial={state} onBack={onBack} />;
  if (expired) {
    return (
      <div className="flex flex-col gap-4">
        <Alert>{state.error}</Alert>
        <button type="button" onClick={() => onBack()} className="h-12 rounded-lg bg-brand font-semibold text-white hover:bg-brand-strong">
          Enter password again
        </button>
      </div>
    );
  }

  return (
    <form ref={formRef} action={action} className="flex flex-col gap-4" noValidate>
      <div className="flex items-center gap-3 rounded-lg bg-brand-soft/60 px-3 py-3 text-sm text-brand-strong">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface">
          <LottieIcon name="phone" size={22} autoplay fallback={<Smartphone size={22} />} />
        </span>
        <span>
          {mode === "code" ? `Password accepted. Open ${appName} on your phone and enter the 6-digit code for this account.` : "Enter one of the recovery codes you saved when you turned on two-step sign-in."}
        </span>
      </div>
      {state.error && <Alert>{state.error}</Alert>}
      <input type="hidden" name="mode" value={mode} />
      <ClientHintsField />
      {mode === "code" ? (
        <div>
          <label htmlFor="code" className={labelCls}>
            6-digit code
          </label>
          <input
            id="code"
            name="code"
            key="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            autoFocus
            placeholder="000000"
            onChange={(e) => {
              e.target.value = e.target.value.replace(/\D/g, "").slice(0, 6);
              if (e.target.value.length === 6) formRef.current?.requestSubmit();
            }}
            className="tnum h-14 w-full rounded-lg border border-rule bg-surface text-center font-display text-3xl font-semibold tracking-[0.45em] text-ink placeholder:text-ink-3/40 focus:border-brand focus:outline-none focus:ring-3 focus:ring-brand-soft"
          />
        </div>
      ) : (
        <div>
          <label htmlFor="recovery" className={labelCls}>
            Recovery code
          </label>
          <input
            id="recovery"
            name="recovery"
            key="recovery"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            autoFocus
            placeholder="XXXX-XXXX"
            className="tnum h-12 w-full rounded-lg border border-rule bg-surface px-3 text-center text-lg font-semibold tracking-widest text-ink focus:border-brand focus:outline-none focus:ring-3 focus:ring-brand-soft"
          />
        </div>
      )}
      <Submit label="Verify and sign in" busyLabel="Verifying…" />
      <div className="flex items-center justify-between text-sm">
        <button
          type="button"
          onClick={async () => {
            await cancelSecondStepAction();
            onBack();
          }}
          className="text-ink-3 hover:text-ink"
        >
          Back
        </button>
        <button type="button" onClick={() => setMode((m) => (m === "code" ? "recovery" : "code"))} className="font-medium text-brand-strong hover:underline">
          {mode === "code" ? "Use a recovery code instead" : "Use the app code instead"}
        </button>
      </div>
    </form>
  );
}

/** Polls every 4s while waiting for the Super Admin to approve or decline a Demo Mode request. */
function DemoWaitStep({ initial, onBack }: { initial: DemoWaitInfo; onBack: (message?: string) => void }) {
  const [state, setState] = useState<DemoRequestFormState>({ step: "waiting", demo: initial });
  const [checks, setChecks] = useState(0);

  useEffect(() => {
    if (state.step !== "waiting") return;
    const t = setTimeout(async () => {
      try {
        const r = await checkDemoApprovalAction();
        setState(r);
      } catch {
        // Approved: Server Action redirected straight into Demo Mode.
      }
      setChecks((n) => n + 1);
    }, 4000);
    return () => clearTimeout(t);
  }, [state, checks]);

  if (state.step !== "waiting") {
    return (
      <div className="flex flex-col gap-4">
        {state.error && <Alert>{state.error}</Alert>}
        <button
          type="button"
          onClick={() => onBack()}
          className="h-12 cursor-pointer rounded-xl bg-brand font-semibold text-white hover:bg-brand-strong"
        >
          Back to sign in
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4" aria-live="polite">
      <div className="flex items-start gap-3 rounded-xl border border-brand/35 bg-brand-soft/65 px-3.5 py-3 text-sm text-ink-2">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-surface text-brand-strong">
          <FlaskConical size={20} aria-hidden />
        </span>
        <span>
          <span className="block font-semibold text-ink">Waiting for Super Admin approval</span>
          Your Demo Mode request has been sent to the Super Administrator. Once approved, this screen will enter the isolated demo database &amp; settings automatically.
        </span>
      </div>
      <div className="rounded-xl border border-rule bg-surface px-4 py-3.5 text-center">
        <div className="text-xs text-ink-3">Share this Demo Request Code with the Super Admin</div>
        <div className="tnum mt-1 font-display text-2xl font-bold tracking-[0.16em] text-ink">{state.demo?.code}</div>
        <div className="mt-1.5 text-xs font-medium text-ink-2">
          {state.demo?.requesterName}
          {state.demo?.company ? ` · ${state.demo.company}` : ""}
        </div>
        <div className="mt-0.5 text-[0.72rem] text-ink-3">{state.demo?.deviceSummary}</div>
      </div>
      <p className="flex items-center justify-center gap-2 text-xs text-ink-3">
        <Loader2 size={14} className="animate-spin text-brand" aria-hidden /> Checking every few seconds…
      </p>
      <button
        type="button"
        onClick={async () => {
          await cancelDemoRequestAction();
          onBack("Demo Mode request cancelled.");
        }}
        className="cursor-pointer text-sm text-ink-3 hover:text-ink"
      >
        Cancel request
      </button>
    </div>
  );
}

/** Inline form on /login to submit a Demo Mode access request to the Super Administrator. */
function DemoRequestStep({
  onBack,
  onWaiting,
}: {
  onBack: () => void;
  onWaiting: (demo: DemoWaitInfo) => void;
}) {
  const [state, action] = useActionState(requestDemoModeAction, { step: "form" });

  useEffect(() => {
    if (state.step === "waiting" && state.demo) {
      onWaiting(state.demo);
    }
  }, [state, onWaiting]);

  return (
    <form action={action} className="flex flex-col gap-3.5" noValidate>
      <ClientHintsField />
      <div className="flex items-start gap-2.5 rounded-xl border border-brand/30 bg-brand-soft/60 px-3 py-2.5 text-xs leading-relaxed text-ink-2">
        <FlaskConical size={16} className="mt-0.5 shrink-0 text-brand-strong" aria-hidden />
        <span>
          <strong className="font-semibold text-ink">Request Demo Mode Access</strong>
          <span className="mt-0.5 block">
            Send a temporary access request to the Super Admin to explore the isolated demo database &amp; demo settings without affecting live shop data.
          </span>
        </span>
      </div>
      {state.error && <Alert>{state.error}</Alert>}
      <div>
        <label htmlFor="demo-requester-name" className={labelCls}>
          <span>Your name</span>
          <span className="font-normal text-ink-3">Required</span>
        </label>
        <div className={fieldWrap}>
          <UserRound size={17} className={fieldIcon} aria-hidden />
          <input
            id="demo-requester-name"
            name="requesterName"
            type="text"
            required
            autoFocus
            maxLength={60}
            placeholder="e.g. Kamal Perera"
            className={field}
          />
        </div>
      </div>
      <div>
        <label htmlFor="demo-company" className={labelCls}>
          <span>Company / Role</span>
          <span className="font-normal text-ink-3">Optional</span>
        </label>
        <div className={fieldWrap}>
          <Building2 size={17} className={fieldIcon} aria-hidden />
          <input
            id="demo-company"
            name="company"
            type="text"
            maxLength={80}
            placeholder="e.g. Client Evaluation / Accountant"
            className={field}
          />
        </div>
      </div>
      <div>
        <label htmlFor="demo-purpose" className={labelCls}>
          <span>Note for Super Admin</span>
          <span className="font-normal text-ink-3">Optional</span>
        </label>
        <div className={fieldWrap}>
          <MessageSquare size={17} className={fieldIcon} aria-hidden />
          <input
            id="demo-purpose"
            name="purpose"
            type="text"
            maxLength={160}
            placeholder="e.g. Testing reports, routes & settings"
            className={field}
          />
        </div>
      </div>
      <Submit label="Send Demo Request to Super Admin" busyLabel="Sending request…" />
      <button
        type="button"
        onClick={onBack}
        className="inline-flex cursor-pointer items-center justify-center gap-1.5 py-1 text-xs font-medium text-ink-3 hover:text-ink"
      >
        <ArrowLeft size={14} aria-hidden /> Back to normal sign in
      </button>
    </form>
  );
}

/** Two-step sign-in form: Quick PIN keypad first when configured on this device, otherwise normal password + 2FA login, plus optional Demo Mode request flow. */
export function LoginForm({
  next,
  initialNotice,
  demoRequestEnabled = false,
  initialDemoWait = null,
  quickPinContext = null,
}: {
  next?: string;
  initialNotice?: string;
  demoRequestEnabled?: boolean;
  initialDemoWait?: DemoWaitInfo | null;
  quickPinContext?: LoginQuickPinContext | null;
}) {
  const [state, action] = useActionState(loginAction, {});
  // The result object that was "backed out of", so the code step closes and the password step shows again.
  const [dismissed, setDismissed] = useState<FormState | null>(null);
  const [notice, setNotice] = useState<string | null>(initialNotice ?? null);
  const [demoView, setDemoView] = useState<"none" | "form" | "waiting">(initialDemoWait ? "waiting" : "none");
  const [demoWait, setDemoWait] = useState<DemoWaitInfo | null>(initialDemoWait);
  const [pinAvailable, setPinAvailable] = useState<boolean>(Boolean(quickPinContext));
  const [usePinScreen, setUsePinScreen] = useState<boolean>(Boolean(quickPinContext && !initialDemoWait));

  const codeStep = state.step === "code" && state !== dismissed;
  const deviceStep = state.step === "device" && state !== dismissed;

  if (demoView === "waiting" && demoWait) {
    return (
      <DemoWaitStep
        initial={demoWait}
        onBack={(message) => {
          setDemoWait(null);
          setDemoView("none");
          if (message) setNotice(message);
        }}
      />
    );
  }

  if (demoView === "form" && demoRequestEnabled) {
    return (
      <DemoRequestStep
        onBack={() => setDemoView("none")}
        onWaiting={(info) => {
          setDemoWait(info);
          setDemoView("waiting");
        }}
      />
    );
  }

  if (usePinScreen && pinAvailable && quickPinContext && !codeStep && !deviceStep) {
    return (
      <ShuffledPinKeypad
        context={quickPinContext}
        next={next}
        initialNotice={notice}
        onUsePasswordInstead={() => {
          setNotice(null);
          setUsePinScreen(false);
        }}
        onRequirePassword={(message) => {
          setPinAvailable(false);
          setUsePinScreen(false);
          setNotice(message);
        }}
      />
    );
  }

  if (deviceStep) {
    return (
      <DeviceStep
        initial={state}
        onBack={(message) => {
          setDismissed(state);
          setNotice(message ?? null);
        }}
      />
    );
  }
  return codeStep ? (
    <CodeStep
      app={state.app}
      onBack={(message) => {
        setDismissed(state);
        setNotice(message ?? null);
      }}
    />
  ) : (
    <div className="flex flex-col gap-4">
      <PasswordStep state={state === dismissed ? {} : state} action={action} next={next} notice={notice} />
      {pinAvailable && quickPinContext && (
        <button
          type="button"
          onClick={() => {
            setNotice(null);
            setUsePinScreen(true);
          }}
          className="cursor-pointer text-center text-xs font-semibold text-brand-strong hover:underline"
        >
          Back to Quick PIN for {quickPinContext.displayName}
        </button>
      )}
      {demoRequestEnabled && (
        <div className="border-t border-rule/80 pt-3.5">
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              setDemoView("form");
            }}
            className="flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-brand/35 bg-brand-soft/45 px-3 text-sm font-semibold text-brand-strong transition-colors hover:border-brand/60 hover:bg-brand-soft/80"
          >
            <FlaskConical size={16} aria-hidden />
            <span>Request Demo Mode from Super Admin</span>
          </button>
          <p className="mt-1.5 text-center text-[0.72rem] leading-snug text-ink-3">
            Explore the isolated demo database &amp; demo settings with Super Admin approval.
          </p>
        </div>
      )}
    </div>
  );
}
