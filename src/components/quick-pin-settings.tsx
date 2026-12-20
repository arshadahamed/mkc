"use client";

import { useState } from "react";
import { KeyRound, Laptop, Lock, ShieldAlert, ShieldCheck, ShieldOff } from "lucide-react";
import { ActionForm } from "@/components/forms";
import { PasswordInput } from "@/components/password-input";
import { requestPasswordStepUp } from "@/components/step-up-modal";
import { Tag } from "@/components/ui";
import { disableQuickPinAction, enableQuickPinAction } from "@/lib/auth/quick-pin-actions";
import {
  QUICK_PIN_FULL_LOGIN_MAX_DAYS,
  QUICK_PIN_IDLE_MINUTES,
  QUICK_PIN_MAX_ATTEMPTS,
  quickPinProblem,
} from "@/lib/auth/quick-pin-policy";
import type { AuthLevel } from "@/lib/auth/token";

export function QuickPinSettingsCard({
  hasQuickPin,
  authLevel,
  baseAuthLevel,
  deviceName,
}: {
  hasQuickPin: boolean;
  authLevel: AuthLevel;
  baseAuthLevel: AuthLevel;
  deviceName?: string;
}) {
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [showChange, setShowChange] = useState(!hasQuickPin);

  const liveProblem = pin.length === 4 ? quickPinProblem(pin) : null;
  const mismatch = confirmPin.length === 4 && pin.length === 4 && pin !== confirmPin;

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-rule bg-canvas/70 px-3.5 py-3">
        <div className="flex items-start gap-3">
          <span
            className={`grid size-10 shrink-0 place-items-center rounded-xl ${
              hasQuickPin ? "bg-brand-soft text-brand-strong" : "bg-sunken text-ink-3"
            }`}
          >
            {hasQuickPin ? <ShieldCheck size={20} aria-hidden /> : <Lock size={20} aria-hidden />}
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display text-sm font-bold text-ink">
                {hasQuickPin ? "Quick PIN is enabled on this device" : "Enable Quick PIN (this device only)"}
              </span>
              <Tag tone={hasQuickPin ? "green" : "grey"}>{hasQuickPin ? "On · This device" : "Off"}</Tag>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-ink-3">
              {deviceName ? (
                <>
                  Bound to <strong className="font-medium text-ink-2">{deviceName}</strong>.{" "}
                </>
              ) : null}
              Log back in quickly with a 4-digit shuffled keypad. Quick PIN sessions auto-lock after{" "}
              <strong className="font-medium text-ink-2">{QUICK_PIN_IDLE_MINUTES} minutes</strong> of inactivity, disable after{" "}
              <strong className="font-medium text-ink-2">{QUICK_PIN_MAX_ATTEMPTS} wrong attempts</strong>, require a full password sign-in every{" "}
              <strong className="font-medium text-ink-2">{QUICK_PIN_FULL_LOGIN_MAX_DAYS} days</strong>, and{" "}
              <strong className="font-medium text-ink-2">never unlock hidden figures, exports, or security settings</strong>.
            </p>
          </div>
        </div>
      </div>

      {baseAuthLevel !== "full" ? (
        <div className="flex flex-col gap-3 rounded-xl border border-coconut/45 bg-coconut-soft/65 p-3.5 text-xs text-coconut-ink">
          <div className="flex items-start gap-2.5">
            <ShieldAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
            <div>
              <p className="font-semibold text-ink">Signed in with Quick PIN</p>
              <p className="mt-0.5 leading-relaxed">
                Setting or changing a Quick PIN is only available after a normal full password sign-in.
                {hasQuickPin ? " You can still turn Quick PIN off below after confirming your password." : ""}
              </p>
            </div>
          </div>
          {hasQuickPin && authLevel !== "full" && (
            <div>
              <button
                type="button"
                onClick={() => requestPasswordStepUp({ reason: "Confirm your password to turn off Quick PIN on this device." })}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-brand px-3.5 text-xs font-semibold text-white hover:bg-brand-strong"
              >
                <KeyRound size={14} aria-hidden />
                <span>Confirm password to turn off PIN</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {hasQuickPin && !showChange ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowChange(true)}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-rule bg-surface px-3.5 text-xs font-semibold text-ink hover:border-brand"
              >
                <KeyRound size={14} aria-hidden />
                <span>Change 4-digit PIN</span>
              </button>
            </div>
          ) : (
            <ActionForm
              action={enableQuickPinAction}
              submit={hasQuickPin ? "Save new Quick PIN" : "Enable Quick PIN"}
              resetOnSuccess
              className="grid gap-3.5 rounded-xl border border-rule bg-surface p-4 md:grid-cols-2"
            >
              <div className="md:col-span-2 md:max-w-[calc(50%-0.5rem)]">
                <PasswordInput
                  name="password"
                  label="Confirm your current password"
                  required
                  autoComplete="current-password"
                  inputClassName="md:w-full"
                />
              </div>

              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                <span>New 4-digit PIN</span>
                <input
                  name="pin"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  required
                  autoComplete="off"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="••••"
                  className="field-input tnum tracking-[0.35em] md:w-full"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                <span>Confirm 4-digit PIN</span>
                <input
                  name="confirmPin"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  required
                  autoComplete="off"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="••••"
                  className="field-input tnum tracking-[0.35em] md:w-full"
                />
              </label>

              {(liveProblem || mismatch) && (
                <p role="alert" className="text-xs font-medium text-danger md:col-span-2">
                  {liveProblem || "The two 4-digit PINs don't match."}
                </p>
              )}

              <p className="flex items-start gap-2 text-xs text-ink-3 md:col-span-2">
                <Laptop size={14} className="mt-0.5 shrink-0" aria-hidden />
                <span>
                  Repeated digits (0000, 1111…) and sequences (1234, 4321, 0123, 9876…) are blocked. Every browser or phone needs its own Quick PIN setup. Use <b>Lock</b> in the menu to keep Quick PIN active, or <b>Sign out</b> to remove it.
                </span>
              </p>
            </ActionForm>
          )}
        </>
      )}

      {hasQuickPin && authLevel === "full" && (
        <ActionForm
          action={disableQuickPinAction}
          submit={
            <span className="inline-flex items-center gap-1.5">
              <ShieldOff size={14} aria-hidden />
              <span>Turn off Quick PIN</span>
            </span>
          }
          tone="danger"
          resetOnSuccess
          confirm="Turn off Quick PIN on this device? You will need your full password on the next sign-in."
          className="grid gap-3 rounded-xl border border-danger/25 bg-danger-soft/30 p-4 md:grid-cols-2"
        >
          <div className="md:col-span-2 md:max-w-[calc(50%-0.5rem)]">
            <PasswordInput
              name="password"
              label="Re-enter your password to turn off Quick PIN"
              required
              autoComplete="current-password"
              inputClassName="md:w-full"
            />
          </div>
        </ActionForm>
      )}
    </div>
  );
}
