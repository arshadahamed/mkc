"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Eye, EyeOff, MapPin, Phone } from "lucide-react";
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

interface ShowcaseCtx {
  showcase: boolean;
  toggle: () => void;
}

const ShowcaseContext = createContext<ShowcaseCtx>({ showcase: false, toggle: () => {} });

/**
 * Interactive GSAP stage wrapper for AuthShell:
 * - Coordinates the editorial reveal + cinematic aperture focus-in on the MKC shopfront photo
 *   right as the fullscreen brand intro lifts (never shifting #nav-brand-svg).
 * - Powers synchronized desktop pointer parallax + an interactive cursor-tracking daylight
 *   spotlight lens that reveals the full-color shopfront beneath the editorial scrim.
 * - Provides a one-click "Storefront" showcase mode to admire the unobstructed shop photo.
 * - Completely bypasses motion when prefers-reduced-motion: reduce is active.
 */
export function AuthStageMotion({ children, className }: { children: ReactNode; className?: string }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [showcase, setShowcase] = useState(false);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;

    let playedReveal = false;
    let observer: MutationObserver | null = null;
    const cleanups: Array<() => void> = [];

    const ctx = gsap.context(() => {
      // Synchronized living Ken Burns motion across both base photo and daylight spotlight layer
      const heroImgs = root.querySelectorAll<HTMLElement>(".auth-hero-img");
      if (heroImgs.length) {
        gsap.fromTo(
          heroImgs,
          { scale: 1.13, filter: "blur(5px)" },
          {
            scale: 1.04,
            filter: "blur(0px)",
            duration: 1.35,
            ease: "power3.out",
            onComplete: () => {
              gsap.to(heroImgs, {
                scale: 1.095,
                duration: 20,
                ease: "sine.inOut",
                yoyo: true,
                repeat: -1,
              });
            },
          },
        );
      }

      // Subtle breathing warm golden horizon bloom
      const sunGlow = root.querySelector<HTMLElement>(".auth-horizon-glow");
      if (sunGlow) {
        gsap.to(sunGlow, { opacity: 0.9, scale: 1.08, duration: 5.5, ease: "sine.inOut", yoyo: true, repeat: -1 });
      }

      // Floating warm golden motes rising softly over the stage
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
              { opacity: 0.68, scale: 1, duration: cfg.dur * 0.35 },
              { opacity: 0.4, scale: 0.9, duration: cfg.dur * 0.35 },
              { opacity: 0, scale: 0.5, duration: cfg.dur * 0.3 },
            ],
            duration: cfg.dur,
            delay: cfg.delay,
            ease: "sine.inOut",
            repeat: -1,
          },
        );
      });

      // Desktop pointer depth parallax + smooth cursor-tracking daylight spotlight lens
      const finePointer = window.matchMedia("(pointer: fine) and (min-width: 1024px)").matches;
      const heroSection = root.querySelector<HTMLElement>(".auth-hero-stage");
      const lensLayer = root.querySelector<HTMLElement>(".auth-spotlight-photo");
      if (finePointer && heroSection && heroImgs.length) {
        const xImg = gsap.quickTo(heroImgs, "x", { duration: 0.9, ease: "power3.out" });
        const yImg = gsap.quickTo(heroImgs, "y", { duration: 0.9, ease: "power3.out" });
        const xGlow = sunGlow ? gsap.quickTo(sunGlow, "x", { duration: 1.1, ease: "power3.out" }) : null;
        const yGlow = sunGlow ? gsap.quickTo(sunGlow, "y", { duration: 1.1, ease: "power3.out" }) : null;

        const lensPos = { x: 50, y: 40, op: 0 };
        const updateLensVars = () => {
          if (!lensLayer) return;
          lensLayer.style.setProperty("--lens-x", `${lensPos.x.toFixed(1)}px`);
          lensLayer.style.setProperty("--lens-y", `${lensPos.y.toFixed(1)}px`);
          lensLayer.style.opacity = String(lensPos.op);
        };
        const qLensX = gsap.quickTo(lensPos, "x", { duration: 0.45, ease: "power3.out", onUpdate: updateLensVars });
        const qLensY = gsap.quickTo(lensPos, "y", { duration: 0.45, ease: "power3.out", onUpdate: updateLensVars });
        const qLensOp = gsap.quickTo(lensPos, "op", { duration: 0.35, ease: "power2.out", onUpdate: updateLensVars });

        const onEnter = (e: PointerEvent) => {
          const rect = heroSection.getBoundingClientRect();
          lensPos.x = e.clientX - rect.left;
          lensPos.y = e.clientY - rect.top;
          updateLensVars();
          qLensOp(1);
        };

        const onMove = (e: PointerEvent) => {
          const rect = heroSection.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const px = e.clientX - rect.left;
          const py = e.clientY - rect.top;
          const nx = px / rect.width - 0.5;
          const ny = py / rect.height - 0.5;
          xImg(-nx * 18);
          yImg(-ny * 14);
          xGlow?.(nx * 24);
          yGlow?.(ny * 18);
          qLensX(px);
          qLensY(py);
          qLensOp(1);
        };

        const onLeave = () => {
          xImg(0);
          yImg(0);
          xGlow?.(0);
          yGlow?.(0);
          qLensOp(0);
        };

        heroSection.addEventListener("pointerenter", onEnter);
        heroSection.addEventListener("pointermove", onMove);
        heroSection.addEventListener("pointerleave", onLeave);
        cleanups.push(() => {
          heroSection.removeEventListener("pointerenter", onEnter);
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
        gsap.set(revealEls, { opacity: 0, y: 20 });
        if (cardEl) gsap.set(cardEl, { opacity: 0, y: 18, scale: 0.985 });

        observer = new MutationObserver(() => {
          if (document.body.classList.contains("is-intro-docking") || !document.body.classList.contains("is-intro-active")) {
            runReveal(0.18);
          }
        });
        observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });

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

  // Allow Escape key to exit clear-photo showcase mode cleanly
  useEffect(() => {
    if (!showcase) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowcase(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showcase]);

  return (
    <ShowcaseContext.Provider value={{ showcase, toggle: () => setShowcase((v) => !v) }}>
      <div ref={rootRef} data-showcase={showcase ? "true" : undefined} className={className}>
        {children}
      </div>
    </ShowcaseContext.Provider>
  );
}

/** Frosted pill button on the login photo stage to toggle unobstructed full-photo showcase mode. */
export function AuthShowcaseButton() {
  const { showcase, toggle } = useContext(ShowcaseContext);
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={showcase}
      title={showcase ? "Return to editorial view" : "View full shopfront photograph"}
      className="auth-reveal hidden shrink-0 items-center gap-1.5 rounded-full border border-white/20 bg-[#091714]/60 px-3 py-1.5 text-[0.72rem] font-medium text-white/90 backdrop-blur-md transition-all hover:border-[#ffd58a]/50 hover:bg-[#091714]/80 hover:text-white active:scale-95 lg:inline-flex"
    >
      {showcase ? <EyeOff size={13} className="text-[#ffd58a]" aria-hidden /> : <Eye size={13} className="text-[#8fd15f]" aria-hidden />}
      <span>{showcase ? "Show info" : "View shop"}</span>
    </button>
  );
}

/** Floating glass location plaque revealed cleanly at the bottom when inspecting the full shopfront photo. */
export function AuthShowcasePlaque() {
  const { showcase } = useContext(ShowcaseContext);
  return (
    <div
      aria-hidden={!showcase}
      className={`pointer-events-none absolute inset-x-8 bottom-7 z-20 hidden items-center justify-between gap-4 rounded-2xl border border-white/20 bg-[#091714]/72 px-5 py-3.5 text-white shadow-[0_18px_40px_-14px_rgba(0,0,0,0.65)] backdrop-blur-xl transition-all duration-500 lg:flex ${
        showcase ? "translate-y-0 opacity-100" : "translate-y-4 opacity-0"
      }`}
    >
      <div className="min-w-0">
        <div className="font-display text-sm font-bold tracking-tight text-white">M.K.C. Trade Center — Storefront</div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-white/75">
          <span className="inline-flex items-center gap-1">
            <MapPin size={12} className="text-[#8fd15f]" aria-hidden />
            No. 69, Kurunegala Road, Galgamuwa
          </span>
          <span className="inline-flex items-center gap-1">
            <Phone size={12} className="text-[#ffd58a]" aria-hidden />
            037 225 3023 · 071 122 0003
          </span>
        </div>
      </div>
      <span className="shrink-0 rounded-full border border-[#8fd15f]/35 bg-[#1f6b47]/40 px-3 py-1 text-[0.68rem] font-semibold uppercase tracking-wider text-[#d7f9e6]">
        Main Distributor · Lankem · Baurs · DIMO
      </span>
    </div>
  );
}

/** Delicate floating golden-emerald atmospheric motes layered over the storefront stage. */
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
