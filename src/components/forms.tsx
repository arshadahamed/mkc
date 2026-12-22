"use client";

import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import type { FormState } from "@/lib/auth/actions";
import { requestPasswordStepUp } from "@/components/step-up-modal";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

function Pending({ children, pending, tone = "primary" }: { children: ReactNode; pending: boolean; tone?: "primary" | "danger" | "plain" }) {
  const cls =
    tone === "danger"
      ? "border-danger text-danger hover:bg-danger-soft"
      : tone === "plain"
        ? "border-rule text-ink-2 hover:border-brand bg-surface"
        : "border-brand bg-brand text-white hover:bg-brand-strong";
  return (
    <button
      type="submit"
      disabled={pending}
      className={`h-11 rounded-lg border px-5 text-sm font-semibold disabled:opacity-60 md:h-9 md:rounded-md md:px-4 md:text-[0.8125rem] ${cls}`}
    >
      {pending ? "Working…" : children}
    </button>
  );
}

/**
 * A server-action form that shows the action's error or success message inline.
 * Submitted through onSubmit (not the form's `action`) so React doesn't clear what was typed
 * when the server reports a mistake. `resetOnSuccess` clears the inputs after a successful submit.
 * When the action answers `needsCode`, a field for the person's own two-step code appears (sent as `twoStepCode`).
 */
export function ActionForm({
  action,
  submit,
  tone,
  children,
  className = "",
  resetOnSuccess = false,
  confirm,
}: {
  action: Action;
  submit: ReactNode;
  tone?: "primary" | "danger" | "plain";
  children?: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  confirm?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok && resetOnSuccess) ref.current?.reset();
    if (state.stepUp) {
      requestPasswordStepUp({ reason: state.error });
    }
  }, [state, resetOnSuccess]);

  return (
    <form
      ref={ref}
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        if (pending) return;
        if (confirm && !state.needsCode && !window.confirm(confirm)) return;
        const data = new FormData(e.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      {children}
      {state.needsCode && (
        <label className="col-span-full mt-3 flex flex-col gap-1 text-xs font-medium text-ink-3">
          Your two-step code to confirm
          <input name="twoStepCode" required autoFocus autoComplete="one-time-code" maxLength={20} className="field-input w-44" />
          <span className="font-normal">From your own authenticator app, or an unused recovery code.</span>
        </label>
      )}
      <div className="col-span-full mt-3 flex flex-wrap items-center gap-3">
        <Pending tone={tone} pending={pending}>
          {submit}
        </Pending>
        <p aria-live="polite" className={`text-[0.8125rem] ${state.error ? "text-danger" : "text-brand-strong"}`}>
          {state.error ?? state.ok}
        </p>
      </div>
    </form>
  );
}
