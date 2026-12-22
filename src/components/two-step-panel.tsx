"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, Check, Copy, Download, ExternalLink, Loader2, ShieldCheck, ShieldOff, Smartphone } from "lucide-react";
import { AUTH_APPS, type AuthApp } from "@/lib/auth/auth-apps";
import {
  beginTwoStepSetupAction,
  confirmTwoStepAction,
  disableTwoStepAction,
  newRecoveryCodesAction,
  type FormState,
  type TwoStepSetup,
} from "@/lib/auth/actions";
import { ActionForm } from "@/components/forms";
import { PasswordInput } from "@/components/password-input";
import { LottieIcon } from "@/components/lottie/lottie-icon";

const label = "flex flex-col gap-1 text-xs font-medium text-ink-3";
const codeInput = "field-input tnum text-center text-lg font-semibold tracking-[0.3em] md:w-full";

function RecoveryCodes({ codes, username, product, onDone }: { codes: string[]; username: string; product: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = `Recovery codes for ${username} (${product})\nEach code works once. Keep them somewhere safe.\n\n${codes.join("\n")}\n`;
  return (
    <div className="rounded-lg border border-coconut/40 bg-coconut-soft/60 p-4">
      <p className="text-sm font-semibold text-coconut-ink">Save these recovery codes now. They are shown only once.</p>
      <p className="mt-1 text-xs text-ink-2">If you lose your phone, each code lets you sign in once. Print them or keep them in a password manager, not on the phone itself.</p>
      <ol data-public className="tnum mt-3 grid grid-cols-2 gap-2 font-display text-base font-semibold tracking-wider text-ink">
        {codes.map((c) => (
          <li key={c} className="rounded-md bg-surface px-3 py-1.5 text-center">
            {c}
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
          }}
          className="inline-flex h-10 items-center gap-2 rounded-md border border-rule bg-surface px-3 text-sm font-medium hover:border-brand md:h-9"
        >
          {copied ? <Check size={15} className="text-brand" /> : <Copy size={15} />} {copied ? "Copied" : "Copy"}
        </button>
        <button
          type="button"
          onClick={() => {
            const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
            const a = Object.assign(document.createElement("a"), { href: url, download: `mkc-recovery-codes-${username}.txt` });
            a.click();
            URL.revokeObjectURL(url);
          }}
          className="inline-flex h-10 items-center gap-2 rounded-md border border-rule bg-surface px-3 text-sm font-medium hover:border-brand md:h-9"
        >
          <Download size={15} /> Download
        </button>
        <button type="button" onClick={onDone} className="ml-auto inline-flex h-10 items-center rounded-md bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong md:h-9">
          I&rsquo;ve saved them
        </button>
      </div>
    </div>
  );
}

/** A small square mark for each app (initial on a tint), so the two choices are easy to tell apart. */
function AppMark({ app, size = 40 }: { app: AuthApp; size?: number }) {
  const tone = app === "google" ? "bg-sky-100 text-sky-800" : "bg-indigo-100 text-indigo-800";
  return (
    <span aria-hidden style={{ width: size, height: size }} className={`grid shrink-0 place-items-center rounded-xl font-display text-lg font-bold ${tone}`}>
      {app === "google" ? "G" : "M"}
    </span>
  );
}

function StoreLinks({ app }: { app: AuthApp }) {
  const info = AUTH_APPS[app];
  const link = "inline-flex items-center gap-1 rounded-md border border-rule bg-surface px-2 py-1 text-xs font-medium text-ink-2 hover:border-brand hover:text-ink";
  return (
    <span className="flex flex-wrap gap-1.5">
      <a href={info.android} target="_blank" rel="noopener noreferrer" className={link} onClick={(e) => e.stopPropagation()}>
        Android <ExternalLink size={11} />
      </a>
      <a href={info.ios} target="_blank" rel="noopener noreferrer" className={link} onClick={(e) => e.stopPropagation()}>
        iPhone <ExternalLink size={11} />
      </a>
    </span>
  );
}

/**
 * Choose Google or Microsoft Authenticator, scan, confirm. Turning two-step sign-in on refreshes the page
 * (the account is now "on"), which would unmount this flow, so the recovery codes are handed up to
 * TwoStepPanel through onCodes before that. With `current` set, this moves an account that already uses
 * two-step sign-in to another app or phone (the current app must confirm).
 */
function SetupFlow({ current, onCancel, onCodes, onMoved }: { current?: AuthApp | "other"; onCancel: () => void; onCodes: (codes: string[]) => void; onMoved: (message: string) => void }) {
  const moving = Boolean(current);
  const [choice, setChoice] = useState<AuthApp>(current === "google" ? "microsoft" : "google");
  const [setup, setSetup] = useState<TwoStepSetup | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [state, setState] = useState<FormState>({});

  if (!setup) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-ink-2">
          {moving
            ? "Pick the app on your new phone (or the other app). Your current app keeps working until the new one is confirmed."
            : "Pick the free app you’ll use on your phone. After this, signing in asks for your password and the 6-digit code the app shows."}
        </p>
        <div role="radiogroup" aria-label="Authenticator app" className="grid gap-3 sm:grid-cols-2">
          {(Object.keys(AUTH_APPS) as AuthApp[]).map((id) => {
            const info = AUTH_APPS[id];
            const on = choice === id;
            return (
              <div
                key={id}
                role="radio"
                aria-checked={on}
                tabIndex={0}
                onClick={() => setChoice(id)}
                onKeyDown={(e) => {
                  if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    setChoice(id);
                  }
                }}
                className={`flex cursor-pointer flex-col gap-3 rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand-soft ${
                  on ? "border-brand bg-brand-soft/40" : "border-rule hover:border-ink-3"
                }`}
              >
                <span className="flex items-center gap-3">
                  <AppMark app={id} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">{info.name}</span>
                    <span className="block text-xs text-ink-3">
                      by {info.maker}
                      {current === id ? " · in use now" : ""}
                    </span>
                  </span>
                  <span aria-hidden className={`grid h-5 w-5 place-items-center rounded-full border-2 ${on ? "border-brand bg-brand text-white" : "border-rule"}`}>
                    {on && <Check size={12} strokeWidth={3} />}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
                  Don&rsquo;t have it yet? <StoreLinks app={id} />
                </span>
              </div>
            );
          })}
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={async () => {
              setLoading(true);
              setError(null);
              const r = await beginTwoStepSetupAction(choice);
              setLoading(false);
              if ("error" in r) setError(r.error);
              else setSetup(r);
            }}
            className="inline-flex h-11 items-center gap-2 rounded-md bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong md:h-9"
          >
            {loading && <Loader2 size={15} className="animate-spin" />} Continue with {AUTH_APPS[choice].name}
          </button>
          <button type="button" onClick={onCancel} className="h-11 px-3 text-sm text-ink-3 hover:text-ink md:h-9">
            Cancel
          </button>
        </div>
      </div>
    );
  }

  const info = AUTH_APPS[setup.app];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <AppMark app={setup.app} size={34} />
        <p className="text-sm">
          <span className="font-semibold text-ink">{info.name}</span>
          <button type="button" onClick={() => setSetup(null)} className="ml-2 text-xs font-medium text-brand-strong hover:underline">
            Use the other app
          </button>
        </p>
      </div>
      <div className="grid gap-5 md:grid-cols-[auto_minmax(0,1fr)]">
        <div className="flex flex-col items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.qr} alt={`QR code to add this account to ${info.name}`} width={200} height={200} className="rounded-lg border border-rule bg-white p-1.5" />
          <p className="max-w-[200px] text-center text-xs text-ink-3">
            Shows as <span className="font-medium text-ink-2">{setup.issuer}</span> ({setup.account})
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-2">
            {info.scan.map((s) => (
              <li key={s}>{s}</li>
            ))}
            <li>
              Can&rsquo;t scan? {info.manual} <span data-public className="tnum select-all break-all rounded bg-sunken px-1.5 py-0.5 font-semibold text-ink">{setup.secret}</span>
            </li>
            <li>Type your password and the 6-digit code {info.name} shows for this account.</li>
          </ol>
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (pending) return;
              setPending(true);
              const r = await confirmTwoStepAction({}, new FormData(e.currentTarget));
              setPending(false);
              if (r.codes) onCodes(r.codes);
              else if (r.ok) onMoved(r.ok);
              else setState(r);
            }}
          >
            <PasswordInput name="password" label="Your password" required autoComplete="current-password" inputClassName="md:w-full" />
            <label className={label}>
              6-digit code from {info.name}
              <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required placeholder="000000" data-public className={codeInput} />
            </label>
            {moving && (
              <label className={`${label} sm:col-span-2`}>
                Code from the app you use now (or a recovery code)
                <input name="current" autoComplete="off" required data-public className={codeInput} />
              </label>
            )}
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
              <button type="submit" disabled={pending} className="inline-flex h-11 items-center gap-2 rounded-md bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong disabled:opacity-60 md:h-9">
                {pending && <Loader2 size={15} className="animate-spin" />} {moving ? `Switch to ${info.name}` : "Turn on two-step sign-in"}
              </button>
              <button type="button" onClick={onCancel} className="text-sm text-ink-3 hover:text-ink">
                Cancel
              </button>
              {state.error && (
                <p role="alert" className="w-full text-sm text-danger">
                  {state.error}
                </p>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

function CodesOnSuccess({ action, username, product, children, submit, tone }: { action: typeof newRecoveryCodesAction; username: string; product: string; children: React.ReactNode; submit: string; tone?: "danger" | "plain" }) {
  const router = useRouter();
  const [codes, setCodes] = useState<string[] | null>(null);
  if (codes) return <RecoveryCodes codes={codes} username={username} product={product} onDone={() => setCodes(null)} />;
  return (
    <ActionForm
      action={async (prev, form) => {
        const r = await action(prev, form);
        if (r.codes) setCodes(r.codes);
        if (r.ok && !r.codes) router.refresh();
        return r;
      }}
      submit={submit}
      tone={tone}
      resetOnSuccess
      className="flex flex-col gap-3"
    >
      {children}
    </ActionForm>
  );
}

/** "Two-step sign-in" area of the account page. */
export function TwoStepPanel({ enabled, enabledAt, codesLeft, username, app, product }: { enabled: boolean; enabledAt?: string; codesLeft: number; username: string; app?: AuthApp; product: string }) {
  const router = useRouter();
  const [settingUp, setSettingUp] = useState(false);
  const [moving, setMoving] = useState(false);
  const [moved, setMoved] = useState<string | null>(null);
  // Lives here (not in SetupFlow) so it survives the page refresh that follows turning it on.
  const [freshCodes, setFreshCodes] = useState<string[] | null>(null);

  if (freshCodes) {
    return (
      <div className="flex flex-col gap-4">
        <p className="flex items-center gap-2 font-semibold text-brand-strong">
          <ShieldCheck size={18} /> Two-step sign-in is on.
        </p>
        <RecoveryCodes
          codes={freshCodes}
          username={username}
          product={product}
          onDone={() => {
            setFreshCodes(null);
            setSettingUp(false);
            router.refresh();
          }}
        />
      </div>
    );
  }

  if (!enabled) {
    return (
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-coconut-soft text-coconut-ink">
            <ShieldOff size={20} />
          </span>
          <div>
            <p className="font-semibold">Two-step sign-in is off</p>
            <p className="text-sm text-ink-3">Anyone who learns your password can sign in. Turn it on so a code from your phone is needed as well.</p>
          </div>
        </div>
        {settingUp ? (
          <SetupFlow onCancel={() => setSettingUp(false)} onCodes={setFreshCodes} onMoved={() => router.refresh()} />
        ) : (
          <button type="button" onClick={() => setSettingUp(true)} className="inline-flex h-11 w-fit items-center gap-2 rounded-md bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong md:h-9">
            <Smartphone size={16} /> Turn on two-step sign-in
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-strong">
          <LottieIcon name="shield" size={22} autoplay fallback={<ShieldCheck size={22} />} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold">Two-step sign-in is on</p>
          <p className="text-sm text-ink-3">
            Since {enabledAt ? new Date(enabledAt).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "earlier"}. {codesLeft} recovery code{codesLeft === 1 ? "" : "s"} left
            {codesLeft <= 2 ? ": make new ones soon." : "."}
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-3 rounded-lg border border-rule p-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {app ? <AppMark app={app} size={36} /> : <Smartphone size={22} className="shrink-0 text-ink-3" />}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{app ? AUTH_APPS[app].name : "Authenticator app"}</p>
            <p className="text-xs text-ink-3">{app ? "Codes come from this app on your phone." : "Set up before the app choice was added. Switch to record which app you use."}</p>
          </div>
        </div>
        {!moving && (
          <button
            type="button"
            onClick={() => {
              setMoved(null);
              setMoving(true);
            }}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-md border border-rule bg-surface px-3 text-sm font-medium hover:border-brand md:h-9"
          >
            <ArrowLeftRight size={15} /> Change app or phone
          </button>
        )}
      </div>
      {moved && (
        <p role="status" className="flex items-center gap-2 rounded-md bg-brand-soft/60 px-3 py-2 text-sm text-brand-strong">
          <Check size={15} /> {moved}
        </p>
      )}
      {moving && (
        <div className="rounded-lg border border-brand/40 p-4">
          <SetupFlow
            current={app ?? "other"}
            onCancel={() => setMoving(false)}
            onCodes={setFreshCodes}
            onMoved={(message) => {
              setMoving(false);
              setMoved(message);
              router.refresh();
            }}
          />
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-lg border border-rule p-4">
          <p className="mb-3 text-sm font-semibold">Make new recovery codes</p>
          <CodesOnSuccess action={newRecoveryCodesAction} username={username} product={product} submit="Make new codes">
            <PasswordInput name="password" label="Your password" required autoComplete="current-password" inputClassName="md:w-full" />
            <label className={label}>
              Current code from the app (or a recovery code)
              <input name="code" autoComplete="one-time-code" required data-public className={codeInput} />
            </label>
          </CodesOnSuccess>
        </div>
        <div className="rounded-lg border border-danger/25 p-4">
          <p className="mb-3 text-sm font-semibold">Turn off two-step sign-in</p>
          <CodesOnSuccess action={disableTwoStepAction} username={username} product={product} submit="Turn off" tone="danger">
            <PasswordInput name="password" label="Your password" required autoComplete="current-password" inputClassName="md:w-full" />
            <label className={label}>
              Current code from the app (or a recovery code)
              <input name="code" autoComplete="one-time-code" required data-public className={codeInput} />
            </label>
          </CodesOnSuccess>
        </div>
      </div>
    </div>
  );
}
