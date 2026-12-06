"use client";

import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { BrandLogoSvg } from "@/components/brand-logo-svg";

/**
 * Compact GSAP-animated MKC brand loading emblem used on route transition loading screens.
 * Orbits a dual emerald-and-coconut progress arc around the inline vector logo and reveals a subtle
 * live elapsed-time pill if a cold database query takes more than 0.6s. Automatically stays static
 * when prefers-reduced-motion: reduce is set.
 */
export function LoadingBrandBadge({ label = "Loading records" }: { label?: string }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    const start = performance.now();
    const timer = window.setInterval(() => {
      setElapsedMs(performance.now() - start);
    }, 200);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ctx = gsap.context(() => {
      gsap.to(".lb-orbit-primary", { rotation: 360, svgOrigin: "26 26", duration: 1.65, ease: "none", repeat: -1 });
      gsap.to(".lb-orbit-accent", { rotation: -360, svgOrigin: "26 26", duration: 2.6, ease: "none", repeat: -1 });
      gsap.to(".lb-logo", { scale: 1.045, duration: 1.0, ease: "sine.inOut", yoyo: true, repeat: -1 });
      gsap.fromTo(".lb-dot", { opacity: 0.25, y: 0 }, { opacity: 1, y: -2, duration: 0.42, stagger: 0.13, ease: "sine.inOut", yoyo: true, repeat: -1 });
    }, el);

    return () => ctx.revert();
  }, []);

  const cleanLabel = label.replace(/…|\.\.\.$/, "");
  const activeLabel = elapsedMs >= 4200 ? "Almost ready" : elapsedMs >= 1600 ? "Reading BUSY figures" : cleanLabel;
  const showElapsed = elapsedMs >= 650;

  return (
    <div
      ref={rootRef}
      data-public
      className="mb-5 inline-flex items-center gap-3 rounded-full border border-rule bg-surface py-1.5 pl-1.5 pr-4 shadow-[0_8px_22px_-16px_rgba(17,41,31,0.38)] dark:shadow-[0_12px_28px_-14px_rgba(0,0,0,0.72)]"
    >
      <span className="relative grid h-10 w-10 shrink-0 place-items-center">
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 52 52" fill="none">
          <circle cx="26" cy="26" r="24" stroke="var(--color-rule)" strokeWidth="1.5" />
          <circle
            className="lb-orbit-primary"
            cx="26"
            cy="26"
            r="24"
            stroke="var(--color-brand-strong)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeDasharray="44 108"
          />
          <circle
            className="lb-orbit-accent"
            cx="26"
            cy="26"
            r="21"
            stroke="var(--color-coconut)"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeDasharray="16 116"
            opacity="0.72"
          />
        </svg>
        <BrandLogoSvg className="lb-logo block h-8 w-8" />
      </span>
      <span className="flex items-center gap-1.5 text-sm font-medium text-ink-2">
        <span>{activeLabel}</span>
        <span aria-hidden="true" className="inline-flex gap-0.5 text-brand-strong">
          <span className="lb-dot inline-block h-1 w-1 rounded-full bg-current" />
          <span className="lb-dot inline-block h-1 w-1 rounded-full bg-current" />
          <span className="lb-dot inline-block h-1 w-1 rounded-full bg-current" />
        </span>
      </span>
      {showElapsed && (
        <span className="tnum rounded-full bg-sunken px-2 py-0.5 text-[0.68rem] font-semibold text-ink-3">
          {(elapsedMs / 1000).toFixed(1)}s
        </span>
      )}
    </div>
  );
}
