"use client";

import { Printer } from "lucide-react";

export function PrintButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      aria-label="Print"
      title="Print"
      className="inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg border border-rule bg-surface px-3 text-[0.8125rem] font-medium text-ink-2 hover:border-brand md:h-9 md:rounded-md"
    >
      <Printer size={16} />
      <span className="hidden sm:inline">Print</span>
    </button>
  );
}
