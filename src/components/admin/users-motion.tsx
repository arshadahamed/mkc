"use client";

import { useEffect, useRef, type ReactNode } from "react";
import gsap from "gsap";

/**
 * Interactive creative-CSS & GSAP wrapper for the Users & Access page:
 * - Tracks pointer coordinates (--mx / --my) on hero KPI tiles and sculpted role cards
 * - Runs a crisp staggered entrance animation that strictly respects prefers-reduced-motion
 *   and never hides SSR content before hydration.
 */
export function UsersMotion({ children }: { children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const spotEls = Array.from(root.querySelectorAll<HTMLElement>("[data-usr-spot]"));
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

      const heroStats = root.querySelectorAll("[data-usr-hero-item]");
      if (heroStats.length) {
        gsap.from(heroStats, {
          y: 12,
          opacity: 0,
          duration: 0.46,
          stagger: 0.05,
          ease: "power3.out",
          clearProps: "transform,opacity",
        });
      }

      const cards = root.querySelectorAll("[data-usr-card]");
      if (cards.length) {
        gsap.from(cards, {
          y: 11,
          opacity: 0,
          duration: 0.4,
          delay: 0.1,
          stagger: 0.038,
          ease: "power2.out",
          clearProps: "transform,opacity",
        });
      }

      const createCard = root.querySelector("[data-usr-create]");
      if (createCard) {
        gsap.from(createCard, {
          y: 14,
          opacity: 0,
          duration: 0.48,
          delay: 0.14,
          ease: "power3.out",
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
    <div ref={rootRef} className="usr-page">
      {children}
    </div>
  );
}
