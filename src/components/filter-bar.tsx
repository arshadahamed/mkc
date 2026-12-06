"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";

/**
 * GET form for list filters (keeps pages server-rendered and URLs shareable).
 * `primary` (usually the search box) is always visible. The other filters fold behind a
 * "Filters" button on phones and sit inline from md up.
 */
export function FilterBar({
  children,
  primary,
  resetHref,
  activeCount = 0,
  extra,
}: {
  children?: ReactNode;
  primary?: ReactNode;
  resetHref: string;
  /** How many secondary filters differ from their defaults, shown on the phone toggle. */
  activeCount?: number;
  /** Always-visible content under the form row (e.g. quick date presets). */
  extra?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const hasSecondary = Boolean(children);

  return (
    <form method="get" className="no-print mb-4 rounded-xl border border-rule bg-surface p-3 md:px-4">
      <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
        {primary && <div className="min-w-0 md:min-w-64 md:flex-1">{primary}</div>}

        {hasSecondary && (
          <div className={`${open ? "flex" : "hidden"} min-w-0 flex-col gap-3 md:flex md:flex-row md:flex-wrap md:items-end`}>{children}</div>
        )}

        <div className="flex flex-wrap items-center gap-2 md:flex-nowrap md:items-end">
          {hasSecondary && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-rule bg-surface px-4 text-sm font-medium text-ink-2 md:hidden"
            >
              <SlidersHorizontal size={16} />
              {open ? "Hide filters" : "Filters"}
              {!open && activeCount > 0 && (
                <span className="tnum grid h-5 min-w-5 place-items-center rounded-full bg-coconut px-1 text-xs font-semibold text-white">{activeCount}</span>
              )}
            </button>
          )}
          <button
            type="submit"
            className="h-11 flex-1 rounded-lg bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-strong md:h-9 md:flex-none md:rounded-md md:px-4 md:text-[0.8125rem]"
          >
            Apply
          </button>
          <Link
            href={resetHref}
            className="inline-flex h-11 shrink-0 items-center justify-center rounded-lg border border-rule bg-surface px-3 text-sm font-medium text-ink-2 hover:border-ink-3/50 hover:text-ink md:h-9 md:border-0 md:bg-transparent md:px-2 md:text-[0.8125rem] md:font-normal md:text-ink-3 md:hover:text-ink"
          >
            Reset
          </Link>
        </div>
      </div>
      {extra && <div className="mt-3">{extra}</div>}
    </form>
  );
}
