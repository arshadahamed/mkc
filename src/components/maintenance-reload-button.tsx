"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";

export function MaintenanceReloadButton() {
  const [checking, setChecking] = useState(false);

  return (
    <button
      type="button"
      disabled={checking}
      onClick={() => {
        setChecking(true);
        window.location.reload();
      }}
      className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-brand-strong disabled:opacity-65"
    >
      <RefreshCw size={15} className={checking ? "animate-spin" : undefined} aria-hidden />
      {checking ? "Checking status…" : "Check if back online"}
    </button>
  );
}
