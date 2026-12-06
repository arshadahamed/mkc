"use client";

import { useEffect, useRef, type ReactNode } from "react";
import gsap from "gsap";

const MOTES: Array<{ left: string; bottom: string; size: number; delay: number; dur: number; drift: number }> = [
  { left: "12%", bottom: "18%", size: 3.5, delay: 0.2, dur: 6.4, drift: 18 },
  { left: "24%", bottom: "12%", size: 2.5, delay: 1.4, dur: 7.2, drift: -14 },
  { left: "38%", bottom: "26%", size: 4, delay: 0.8, dur: 5.8, drift: 22 },
  { left: "52%", bottom: "15%", size: 3, delay: 2.1, dur: 6.8, drift: -18 },
  { left: "66%", bottom: "22%", size: 3.5, delay: 0.5, dur: 6.1, drift: 16 },
  { left: "78%", bottom: "30%", size: 4.5, delay: 1.7, dur: 5.5, drift: -20 },
  { left: "86%", bottom: "16%", size: 2.5, delay: 2.6, dur: 7.4, drift: 12 },
  { left: "44%", bottom: "34%", size: 2.5, delay: 3.0, dur: 6.6, drift: 15 },
];

/**
 * Interactive GSAP stage wrapper for AuthShell:
 * - Coordinates the editorial reveal right as the fullscreen brand intro lifts (never shifting #nav-brand-svg).
 * - Adds smooth desktop pointer parallax (gsap.quickTo) on the dawn paddy photograph & golden horizon glow.
 * - Floats delicate morning-dew light motes over the terraces and powers spotlight hover on bento cards.
 * - Completely bypasses motion when prefers-reduced-motion: reduce is active.
 */
export function AuthStageMotion({ children, className }: { children: ReactNode; className?: string }) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    let playedReveal = false;
    let observer: MutationObserver | null = null;
    const cleanups: Array<() => void> = [];

    const ctx = gsap.context(() => {
      // Gentle living Ken Burns breath on the dawn paddy hero image
      const heroImg = root.querySelector<HTMLElement>(".auth-hero-img");
      if (heroImg) {
        gsap.fromTo(heroImg, { scale: 1.07 }, { scale: 1.12, duration: 18, ease: "sine.inOut", yoyo: true, repeat: -1 });
      }

      // Subtle breathing warm dawn glow on the horizon
      const sunGlow = root.querySelector<HTMLElement>(".auth-horizon-glow");
      if (sunGlow) {
        gsap.to(sunGlow, { opacity: 0.95, scale: 1.08, duration: 5.5, ease: "sine.inOut", yoyo: true, repeat: -1 });
      }

      // Floating morning-dew golden pollen motes rising softly over the paddy mist
      const motes = root.querySelectorAll<HTMLElement>(".auth-mote");
      motes.forEach((m, idx) => {
        const cfg = MOTES[idx];
        if (!cfg) return;
        gsap.fromTo(
          m,
          { y: 12, x: 0, opacity: 0, scale: 0.6 },
          {
            y: -95 - idx * 8,
            x: cfg.drift,
            keyframes: [
              { opacity: 0.72, scale: 1, duration: cfg.dur * 0.35 },
              { opacity: 0.45, scale: 0.9, duration: cfg.dur * 0.35 },
              { opacity: 0, scale: 0.5, duration: cfg.dur * 0.3 },
            ],
            duration: cfg.dur,
            delay: cfg.delay,
            ease: "sine.inOut",
            repeat: -1,
          },
        );
      });

      // Desktop pointer depth parallax (hero photo & horizon flare) + bento spotlight coordinates
      const finePointer = window.matchMedia("(pointer: fine) and (min-width: 1024px)").matches;
      const heroSection = root.querySelector<HTMLElement>(".auth-hero-stage");
      if (finePointer && heroSection && heroImg) {
        const xImg = gsap.quickTo(heroImg, "x", { duration: 0.9, ease: "power3.out" });
        const yImg = gsap.quickTo(heroImg, "y", { duration: 0.9, ease: "power3.out" });
        const xGlow = sunGlow ? gsap.quickTo(sunGlow, "x", { duration: 1.1, ease: "power3.out" }) : null;
        const yGlow = sunGlow ? gsap.quickTo(sunGlow, "y", { duration: 1.1, ease: "power3.out" }) : null;

        const onMove = (e: PointerEvent) => {
          const rect = heroSection.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const nx = (e.clientX - rect.left) / rect.width - 0.5;
          const ny = (e.clientY - rect.top) / rect.height - 0.5;
          xImg(-nx * 18);
          yImg(-ny * 14);
          xGlow?.(nx * 24);
          yGlow?.(ny * 18);
        };
        const onLeave = () => {
          xImg(0);
          yImg(0);
          xGlow?.(0);
          yGlow?.(0);
        };
        heroSection.addEventListener("pointermove", onMove);
        heroSection.addEventListener("pointerleave", onLeave);
        cleanups.push(() => {
          heroSection.removeEventListener("pointermove", onMove);
          heroSection.removeEventListener("pointerleave", onLeave);
        });
      }

      // Cursor-tracking radial spotlight on glass bento feature cards
      const bentoCards = root.querySelectorAll<HTMLElement>(".auth-bento-card");
      bentoCards.forEach((card) => {
        const onCardMove = (e: PointerEvent) => {
          const r = card.getBoundingClientRect();
          card.style.setProperty("--mx", `${e.clientX - r.left}px`);
          card.style.setProperty("--my", `${e.clientY - r.top}px`);
        };
        card.addEventListener("pointermove", onCardMove);
        cleanups.push(() => card.removeEventListener("pointermove", onCardMove));
      });

      // Choreographed editorial reveal synchronized to when the fullscreen brand intro lifts.
      // Notice .brand-nav-shell and #nav-brand-svg are NEVER moved so FLIP docking stays 0px exact.
      const revealEls = root.querySelectorAll<HTMLElement>(".auth-reveal");
      const cardEl = root.querySelector<HTMLElement>(".auth-card");

      const runReveal = (immediateDelay: number) => {
        if (playedReveal) return;
        playedReveal = true;
        observer?.disconnect();
        observer = null;

        const tl = gsap.timeline({ delay: immediateDelay });
        if (revealEls.length) {
          tl.fromTo(
            revealEls,
            { y: 20, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.72, stagger: 0.08, ease: "power3.out", clearProps: "transform" },
            0,
          );
        }
        if (cardEl) {
          tl.fromTo(
            cardEl,
            { y: 18, opacity: 0, scale: 0.985 },
            { y: 0, opacity: 1, scale: 1, duration: 0.74, ease: "power3.out", clearProps: "transform" },
            0.08,
          );
        }
      };

      const bodyClasses = document.body.classList;
      if (bodyClasses.contains("is-intro-active") && !bodyClasses.contains("is-intro-docking")) {
        // Hold softly invisible behind the splash curtain, then unveil smoothly as the logo docks
        gsap.set(revealEls, { opacity: 0, y: 20 });
        if (cardEl) gsap.set(cardEl, { opacity: 0, y: 18, scale: 0.985 });

        observer = new MutationObserver(() => {
          if (document.body.classList.contains("is-intro-docking") || !document.body.classList.contains("is-intro-active")) {
            runReveal(0.18);
          }
        });
        observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });

        // Safety fallback so content is never hidden even if intro finishes unexpectedly
        const safeId = window.setTimeout(() => runReveal(0), 3400);
        cleanups.push(() => window.clearTimeout(safeId));
      } else {
        runReveal(0.04);
      }
    }, root);

    return () => {
      observer?.disconnect();
      cleanups.forEach((fn) => fn());
      ctx.revert();
    };
  }, []);

  return (
    <div ref={rootRef} className={className}>
      {children}
    </div>
  );
}

/** Delicate morning-dew golden pollen motes layered over the dawn paddy stage. */
export function AuthAtmosphereMotes() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      {MOTES.map((m, i) => (
        <span
          key={i}
          className="auth-mote absolute rounded-full"
          style={{
            left: m.left,
            bottom: m.bottom,
            width: m.size,
            height: m.size,
            opacity: 0,
            background: i % 2 === 0 ? "radial-gradient(circle, #ffe4a6 0%, rgba(255,213,138,0) 72%)" : "radial-gradient(circle, #b5e69a 0%, rgba(123,183,82,0) 72%)",
            boxShadow: i % 2 === 0 ? "0 0 10px rgba(255, 213, 138, 0.55)" : "0 0 10px rgba(123, 183, 82, 0.45)",
          }}
        />
      ))}
    </div>
  );
}
