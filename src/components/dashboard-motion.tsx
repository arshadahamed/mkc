"use client";

import { useEffect, useRef, type ReactNode } from "react";
import gsap from "gsap";

/**
 * Interactive creative-CSS & GSAP wrapper for the executive Dashboard:
 * - Tracks pointer coordinates (--mx / --my) on [data-dash-spot] spotlight cards
 * - Runs a crisp, low-latency staggered entrance on hero pills, KPI cards, and top panels
 *   while strictly respecting prefers-reduced-motion and keeping SSR content visible.
 */
export function DashboardMotion({ children }: { children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const spotEls = Array.from(root.querySelectorAll<HTMLElement>("[data-dash-spot]"));
    const cleanups: Array<() => void> = [];

    for (const el of spotEls) {
      const onMove = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        el.style.setProperty("--mx", `${e.clientX - r.left}px`);
        el.style.setProperty("--my", `${e.clientY - r.top}px`);
      };
      const onLeave = () => {
        el.style.removeProperty("--mx");
        el.style.removeProperty("--my");
      };
      el.addEventListener("pointermove", onMove, { passive: true });
      el.addEventListener("pointerleave", onLeave, { passive: true });
      cleanups.push(() => {
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerleave", onLeave);
      });
    }

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ctx = gsap.context(() => {
      if (reduced) return;

      const kpis = root.querySelectorAll("[data-dash-kpi]");
      if (kpis.length) {
        gsap.from(kpis, {
          y: 12,
          opacity: 0,
          duration: 0.44,
          stagger: 0.04,
          ease: "power3.out",
          clearProps: "transform,opacity",
        });
      }

      const cards = root.querySelectorAll("[data-dash-card]");
      if (cards.length) {
        gsap.from(cards, {
          y: 12,
          opacity: 0,
          duration: 0.42,
          delay: 0.08,
          stagger: 0.035,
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
    <div ref={rootRef} className="dash-page">
      {children}
    </div>
  );
}
