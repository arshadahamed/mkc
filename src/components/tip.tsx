"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";

/**
 * Tooltip shown on hover and on keyboard focus (and on tap, for phones). Rendered into <body> so tables that
 * scroll sideways can't clip it; placed above the target, or below when there's no room. Kept readable in
 * the private view (data-public). Escape closes it.
 */
export function Tip({ text, children, className = "", side = "top" }: { text: ReactNode; children: ReactNode; className?: string; side?: "top" | "bottom" }) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number; below: boolean } | null>(null);

  const show = () => {
    const r = anchor.current?.getBoundingClientRect();
    if (!r) return;
    const below = side === "bottom" || r.top < 90;
    setPos({ x: Math.min(Math.max(r.left + r.width / 2, 140), window.innerWidth - 140), y: below ? r.bottom + 8 : r.top - 8, below });
  };
  const hide = () => setPos(null);

  useEffect(() => {
    if (!pos) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && hide();
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", hide, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", hide, true);
    };
  }, [pos]);

  return (
    <span
      ref={anchor}
      className={`relative ${className}`}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onTouchStart={() => (pos ? hide() : show())}
      aria-describedby={pos ? id : undefined}
    >
      {children}
      {pos &&
        createPortal(
          <span
            id={id}
            role="tooltip"
            data-public
            style={{ left: pos.x, top: pos.y }}
            className={`pointer-events-none fixed z-[60] w-max max-w-[17rem] -translate-x-1/2 rounded-lg bg-slate px-3 py-2 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-white shadow-lg ${pos.below ? "" : "-translate-y-full"}`}
          >
            {text}
          </span>,
          document.body,
        )}
    </span>
  );
}

/** A small (i) that explains a term: for table headings and figure labels. */
export function InfoTip({ text, label = "What does this mean?" }: { text: ReactNode; label?: string }) {
  return (
    <Tip text={text}>
      <button type="button" aria-label={label} className="relative inline-grid h-4 w-4 place-items-center rounded-full align-[-2px] text-ink-3 after:absolute after:-inset-3 hover:text-ink focus-visible:text-ink">
        <Info size={13} aria-hidden />
      </button>
    </Tip>
  );
}
