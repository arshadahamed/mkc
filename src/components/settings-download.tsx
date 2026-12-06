"use client";

import { Download, LockKeyhole } from "lucide-react";
import { askToShowFigures, useFiguresHidden } from "@/components/privacy";

/**
 * Settings > Maintenance > "Download settings". The backup holds sales targets and discount limits, so the server
 * refuses it while figures are hidden (Ctrl+Shift+H, or straight after signing in). Instead of a link that would
 * open that refusal as a bare page, the button then asks for the password first.
 */
export function SettingsDownload({ hiddenAtStart }: { hiddenAtStart: boolean }) {
  const hidden = useFiguresHidden(hiddenAtStart);
  const look = "inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border px-4 text-sm font-semibold sm:w-fit md:h-9 md:rounded-md md:text-[0.8125rem]";
  if (hidden)
    return (
      <div data-public className="flex flex-col gap-1.5">
        <button type="button" onClick={askToShowFigures} className={`${look} border-slate bg-slate text-white hover:bg-slate-2`}>
          <LockKeyhole size={15} className="text-coconut" aria-hidden /> Show figures to download
        </button>
        <p className="text-xs text-ink-3">Figures are hidden on this device. The backup holds sales targets and discount limits, so enter your password first.</p>
      </div>
    );
  return (
    <a href="/api/admin/settings-export" className={`${look} border-rule bg-surface text-ink-2 hover:border-brand`}>
      <Download size={15} aria-hidden /> Download settings (JSON)
    </a>
  );
}
