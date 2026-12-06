"use client";

import { useId, useState, type InputHTMLAttributes, type KeyboardEvent } from "react";
import { Check, Eye, EyeOff, TriangleAlert, X } from "lucide-react";

type BaseProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "className" | "size"> & {
  name: string;
  /** Visible label above the field. */
  label?: string;
  /** Extra classes for the input (width etc). */
  inputClassName?: string;
};

/**
 * A password field with an eye button to show or hide what was typed, and a Caps Lock warning.
 * The button never submits the form and keeps focus in the field, so it works mid-typing.
 */
export function PasswordInput({ name, label, inputClassName = "", onChange, onKeyUp, onValue, id, ...inputProps }: BaseProps & { onValue?: (v: string) => void }) {
  const auto = useId();
  const fieldId = id ?? `${auto}-pw`;
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const checkCaps = (e: KeyboardEvent<HTMLInputElement>) => setCaps(e.getModifierState?.("CapsLock") ?? false);

  const field = (
    <div className="relative">
      <input
        {...inputProps}
        id={fieldId}
        name={name}
        type={shown ? "text" : "password"}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => {
          onValue?.(e.target.value);
          onChange?.(e);
        }}
        onKeyDown={checkCaps}
        onKeyUp={(e) => {
          checkCaps(e);
          onKeyUp?.(e);
        }}
        onBlur={() => setCaps(false)}
        className={`field-input pr-11 ${inputClassName}`}
      />
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setShown((v) => !v)}
        aria-label={shown ? "Hide password" : "Show password"}
        aria-pressed={shown}
        aria-controls={fieldId}
        title={shown ? "Hide password" : "Show password"}
        className="absolute right-0.5 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-0 md:right-1 md:size-8"
      >
        {shown ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
      </button>
    </div>
  );

  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label htmlFor={fieldId} className="text-xs font-medium text-ink-3">
          {label}
        </label>
      )}
      {field}
      {caps && (
        <p className="flex items-center gap-1 text-xs font-medium text-coconut-ink" role="status">
          <TriangleAlert size={13} aria-hidden /> Caps Lock is on
        </p>
      )}
    </div>
  );
}

/** Rough strength, for guidance only: the server's password policy is what decides. */
function strength(pw: string, min: number): { score: 0 | 1 | 2 | 3 | 4; label: string } {
  if (!pw) return { score: 0, label: "" };
  if (pw.length < min) return { score: 1, label: `Too short: ${min - pw.length} more character${min - pw.length === 1 ? "" : "s"}` };
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  const words = pw.trim().split(/\s+/).length;
  let score = 2;
  if (pw.length >= min + 4 || kinds >= 3 || words >= 3) score = 3;
  if ((pw.length >= min + 6 && kinds >= 2) || words >= 4) score = 4;
  return { score: score as 2 | 3 | 4, label: score === 2 ? "Fair" : score === 3 ? "Strong" : "Very strong" };
}

const BAR = ["bg-sunken", "bg-danger", "bg-coconut", "bg-brand", "bg-brand-strong"];

/**
 * "New password" + "Repeat new password" with a strength meter and a live match check.
 * Field names default to password / confirm, as the server actions expect.
 */
export function NewPasswordFields({
  min,
  name = "password",
  confirmName = "confirm",
  label = "New password",
  confirmLabel = "Repeat new password",
  withConfirm = true,
}: {
  min: number;
  name?: string;
  confirmName?: string;
  label?: string;
  confirmLabel?: string;
  withConfirm?: boolean;
}) {
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const s = strength(pw, min);
  const helpId = useId();
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <PasswordInput name={name} label={label} required minLength={min} autoComplete="new-password" aria-describedby={helpId} onValue={setPw} inputClassName="md:w-full" />
        <div aria-hidden className="grid grid-cols-4 gap-1">
          {[1, 2, 3, 4].map((i) => (
            <span key={i} className={`h-1 rounded-full transition-colors ${s.score >= i ? BAR[s.score] : "bg-sunken"}`} />
          ))}
        </div>
        <p id={helpId} className="text-xs text-ink-3" aria-live="polite">
          {s.label ? <span className={s.score <= 1 ? "font-medium text-danger" : "font-medium text-ink-2"}>{s.label}. </span> : null}
          At least {min} characters. A short sentence is easy to remember and hard to guess.
        </p>
      </div>
      {withConfirm && (
        <div className="flex flex-col gap-1">
          <PasswordInput name={confirmName} label={confirmLabel} required minLength={min} autoComplete="new-password" onValue={setAgain} inputClassName="md:w-full" />
          {again && (
            <p className={`flex items-center gap-1 text-xs font-medium ${again === pw ? "text-brand-strong" : "text-danger"}`} aria-live="polite">
              {again === pw ? <Check size={13} aria-hidden /> : <X size={13} aria-hidden />}
              {again === pw ? "Passwords match" : "Doesn't match yet"}
            </p>
          )}
        </div>
      )}
    </>
  );
}
