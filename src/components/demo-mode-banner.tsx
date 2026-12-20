"use client";

import { useEffect, useState, useTransition } from "react";
import { FlaskConical, LogOut, ShieldCheck } from "lucide-react";
import { exitDemoModeAction } from "@/lib/demo-actions";

function formatRemaining(expiresAt: string, nowMs: number): string {
  const diff = Math.max(0, Date.parse(expiresAt) - nowMs);
  const mins = Math.ceil(diff / 60_000);
  if (mins <= 1) return "expires in <1 min";
  if (mins < 60) return `${mins} min left`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m left` : `${h}h left`;
}

export function DemoModeBanner({
  database,
  code,
  expiresAt,
  role,
}: {
  database: string;
  code?: string;
  expiresAt?: string;
  role: "admin" | "viewer";
}) {
  const [pending, startTransition] = useTransition();
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!expiresAt) return;
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [expiresAt]);

  return (
    <div
      role="status"
      className="no-print mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-brand/35 bg-brand-soft/85 px-3.5 py-2.5 text-sm text-brand-strong shadow-xs"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand text-white shadow-xs">
          <FlaskConical size={16} aria-hidden />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold tracking-tight">Demo Mode Sandbox</span>
            <span className="rounded-md bg-brand/15 px-1.5 py-0.5 font-mono text-[0.72rem] font-semibold">
              {database}
            </span>
            {code && (
              <span className="hidden rounded-md border border-brand/25 px-1.5 py-0.5 font-mono text-[0.7rem] sm:inline">
                {code}
              </span>
            )}
            <span className="inline-flex items-center gap-1 rounded-md bg-surface/80 px-1.5 py-0.5 text-[0.7rem] font-medium text-ink-2">
              <ShieldCheck size={12} className="text-brand" aria-hidden />
              {role === "admin" ? "Demo Admin (isolated settings)" : "Demo Viewer"}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-ink-2">
            Viewing isolated sample data &amp; demo settings — live shop POS data is completely untouched.
            {expiresAt ? ` Session ${formatRemaining(expiresAt, nowMs)}.` : ""}
          </p>
        </div>
      </div>

      <button
        type="button"
        disabled={pending}
        onClick={() => startTransition(() => { void exitDemoModeAction(); })}
        className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-brand/35 bg-surface px-3 text-xs font-semibold text-brand-strong transition-colors hover:bg-brand hover:text-white disabled:opacity-60"
      >
        <LogOut size={13} aria-hidden />
        <span>{pending ? "Exiting..." : "Exit Demo"}</span>
      </button>
    </div>
  );
}
