"use client";

import { useEffect, useRef, type ReactNode } from "react";
import gsap from "gsap";

/**
 * Lightweight creative-CSS & GSAP wrapper shared by Activity log and Settings:
 * - Tracks pointer coordinates (--mx / --my) on [data-admin-spot] cards
 * - Runs a crisp staggered entrance on [data-admin-hero-item] and [data-admin-reveal]
 *   while strictly respecting prefers-reduced-motion.
 */
export function AdminSurfaceMotion({ className = "", children }: { className?: string; children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const spotEls = Array.from(root.querySelectorAll<HTMLElement>("[data-admin-spot]"));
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

      const heroItems = root.querySelectorAll("[data-admin-hero-item]");
      if (heroItems.length) {
        gsap.from(heroItems, {
          y: 11,
          opacity: 0,
          duration: 0.44,
          stagger: 0.045,
          ease: "power3.out",
          clearProps: "transform,opacity",
        });
      }

      const reveals = root.querySelectorAll("[data-admin-reveal]");
      if (reveals.length) {
        gsap.from(reveals, {
          y: 10,
          opacity: 0,
          duration: 0.4,
          delay: 0.08,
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
    <div ref={rootRef} className={className}>
      {children}
    </div>
  );
}
