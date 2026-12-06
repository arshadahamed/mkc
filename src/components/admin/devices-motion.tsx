"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import gsap from "gsap";
import { Check, Copy } from "lucide-react";

/**
 * Interactive creative-CSS & GSAP wrapper for the Devices fleet page:
 * - Drives cursor-tracking radial spotlights (--mx / --my) on hero stat cards & policy cards
 * - Runs a crisp, low-latency GSAP staggered entrance that strictly respects prefers-reduced-motion
 *   and never hides server-rendered content before hydration.
 */
export function DevicesMotion({ children }: { children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const spotCards = Array.from(root.querySelectorAll<HTMLElement>("[data-dev-spot]"));
    const cleanups: Array<() => void> = [];

    for (const card of spotCards) {
      const onMove = (e: PointerEvent) => {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${e.clientX - r.left}px`);
        card.style.setProperty("--my", `${e.clientY - r.top}px`);
      };
      const onLeave = () => {
        card.style.removeProperty("--mx");
        card.style.removeProperty("--my");
      };
      card.addEventListener("pointermove", onMove, { passive: true });
      card.addEventListener("pointerleave", onLeave, { passive: true });
      cleanups.push(() => {
        card.removeEventListener("pointermove", onMove);
        card.removeEventListener("pointerleave", onLeave);
      });
    }

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ctx = gsap.context(() => {
      if (reduced) return;

      const heroItems = root.querySelectorAll("[data-dev-hero-item]");
      if (heroItems.length) {
        gsap.from(heroItems, {
          y: 12,
          opacity: 0,
          duration: 0.48,
          stagger: 0.05,
          ease: "power3.out",
          clearProps: "transform,opacity",
        });
      }

      const policyItems = root.querySelectorAll("[data-dev-policy-card]");
      if (policyItems.length) {
        gsap.from(policyItems, {
          y: 10,
          opacity: 0,
          duration: 0.42,
          delay: 0.08,
          stagger: 0.045,
          ease: "power2.out",
          clearProps: "transform,opacity",
        });
      }

      const deviceCards = root.querySelectorAll("[data-dev-card]");
      if (deviceCards.length) {
        gsap.from(deviceCards, {
          y: 12,
          opacity: 0,
          duration: 0.42,
          delay: 0.12,
          stagger: 0.04,
          ease: "power2.out",
          clearProps: "transform,opacity",
        });
      }
    }, root);

    return () => {
      ctx.revert();
      for (const fn of cleanups) fn();
    };
  }, []);

  return (
    <div ref={rootRef} className="dev-page">
      {children}
    </div>
  );
}

/**
 * Click-to-copy hardware code chip (`XXXX-XXXX`).
 * Prevents bubbling so clicking it inside a <summary> copies cleanly without toggling <details>.
 */
export function CopyCodeButton({ code, size = "sm" }: { code: string; size?: "sm" | "lg" }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = code;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1800);
  };

  const handleKeyGuard = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === " " || e.key === "Enter") {
      e.stopPropagation();
    }
  };

  if (size === "lg") {
    return (
      <button
        type="button"
        data-public
        onClick={handleCopy}
        onKeyUp={handleKeyGuard}
        aria-label={copied ? `Copied device code ${code}` : `Copy device code ${code}`}
        title="Click to copy verification code"
        className={`dev-code-ticket group/copy inline-flex items-center gap-2.5 rounded-xl border px-3.5 py-2 font-mono text-base font-bold tracking-[0.16em] transition-all sm:text-lg ${
          copied
            ? "border-brand/50 bg-brand-soft/80 text-brand-strong"
            : "border-coconut/45 bg-white/90 text-ink shadow-xs hover:border-coconut hover:bg-white dark:bg-surface/95 dark:hover:bg-sunken"
        }`}
      >
        <span className="tnum">{code}</span>
        <span
          className={`grid size-7 place-items-center rounded-lg transition-colors ${
            copied ? "bg-brand text-white" : "bg-coconut-soft text-coconut-ink group-hover/copy:bg-coconut group-hover/copy:text-white"
          }`}
          aria-hidden
        >
          {copied ? <Check size={14} strokeWidth={2.5} /> : <Copy size={13} />}
        </span>
        <span className="sr-only" aria-live="polite">
          {copied ? "Copied to clipboard" : ""}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      data-public
      onClick={handleCopy}
      onKeyUp={handleKeyGuard}
      aria-label={copied ? `Copied device code ${code}` : `Copy device code ${code}`}
      title="Copy device code"
      className={`dev-code-chip inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[0.72rem] font-semibold tracking-[0.1em] transition-all ${
        copied
          ? "border-brand/45 bg-brand-soft text-brand-strong"
          : "border-dashed border-ink-3/30 bg-sunken/80 text-ink-2 hover:border-brand/50 hover:bg-brand-soft/45 hover:text-brand-strong"
      }`}
    >
      <span className="tnum">{code}</span>
      {copied ? <Check size={11} strokeWidth={2.6} aria-hidden /> : <Copy size={10.5} className="opacity-60" aria-hidden />}
      <span className="sr-only" aria-live="polite">
        {copied ? "Copied" : ""}
      </span>
    </button>
  );
}
