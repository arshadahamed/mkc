"use client";

import { useSyncExternalStore } from "react";
import { Info, Megaphone, TriangleAlert, X } from "lucide-react";
import type { NoticeTone } from "@/lib/store";

type Notice = { id: string; message: string; tone: NoticeTone; updatedAt: string };

const KEY = "mkc_dismissed_notices";
const listeners = new Set<() => void>();
const read = () => (typeof window === "undefined" ? "" : window.localStorage.getItem(KEY) ?? "");
function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const STYLE: Record<NoticeTone, { box: string; Icon: typeof Info }> = {
  info: { box: "border-credit/30 bg-credit-soft text-ink", Icon: Info },
  warning: { box: "border-coconut/40 bg-coconut-soft text-ink", Icon: Megaphone },
  urgent: { box: "border-danger/30 bg-danger-soft text-ink", Icon: TriangleAlert },
};

/**
 * Notices an administrator posted in Settings. Each can be hidden by the person reading it (remembered in this
 * browser); editing a notice shows it again, because the dismissal is keyed on its last-changed time.
 */
export function NoticeBanners({ notices }: { notices: Notice[] }) {
  const raw = useSyncExternalStore(subscribe, read, () => "");
  const dismissed = new Set(raw.split("|").filter(Boolean));
  const visible = notices.filter((n) => !dismissed.has(`${n.id}@${n.updatedAt}`));
  if (!visible.length) return null;
  const hide = (n: Notice) => {
    const next = [...dismissed, `${n.id}@${n.updatedAt}`].slice(-50);
    window.localStorage.setItem(KEY, next.join("|"));
    listeners.forEach((l) => l());
  };
  return (
    <div className="no-print mb-4 flex flex-col gap-2">
      {visible.map((n) => {
        const { box, Icon } = STYLE[n.tone] ?? STYLE.info;
        return (
          <div key={n.id} role={n.tone === "urgent" ? "alert" : "status"} className={`flex items-start gap-3 rounded-lg border px-3.5 py-2.5 text-sm ${box}`}>
            <Icon size={17} className="mt-0.5 shrink-0" aria-hidden />
            <p className="min-w-0 flex-1 whitespace-pre-line">{n.message}</p>
            <button type="button" onClick={() => hide(n)} aria-label="Hide this notice" className="-my-1 -mr-1.5 grid size-8 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-black/5 hover:text-ink dark:hover:bg-white/10">
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
