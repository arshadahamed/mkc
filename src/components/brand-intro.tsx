"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import gsap from "gsap";
import { BrandLogoSvg } from "@/components/brand-logo-svg";
import { INTRO_SEEN_KEY } from "@/lib/theme";

const emptySubscribe = () => () => {};
const getClientTrue = () => true;
const getServerFalse = () => false;

function isIntroSkippedNow(): boolean {
  if (typeof window === "undefined") return false;
  if (document.documentElement.dataset.introSkip === "1") return true;
  try {
    if (window.sessionStorage.getItem(INTRO_SEEN_KEY) === "1") return true;
  } catch {
    // Ignore private-mode storage errors.
  }
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

const FONT_TIMEOUT_MS = 650;
const DOCK_DURATION_MS = 680;
const DOCK_FALLBACK_MS = 920;
const SHEEN_DURATION_MS = 850;

type IntroPhase = "constructing" | "docking" | "done";

function findVisibleNavLogo(): Element | null {
  const byId = document.getElementById("nav-brand-svg");
  if (byId) {
    const r = byId.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return byId;
  }
  const candidates = document.querySelectorAll('[data-nav-brand-svg="true"]');
  for (const el of candidates) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

const BUTTERFLY_FLIGHT: Array<{ sel: string; delay: number; x: number; y: number; rot: number }> = [
  { sel: ".il-bf-1", delay: 0.84, x: 6, y: 12, rot: -18 },
  { sel: ".il-bf-2", delay: 0.91, x: -3, y: 14, rot: 14 },
  { sel: ".il-bf-3", delay: 0.98, x: -7, y: 12, rot: 18 },
  { sel: ".il-bf-4", delay: 1.05, x: -5, y: 15, rot: -14 },
  { sel: ".il-bf-5", delay: 1.12, x: 4, y: 16, rot: 12 },
];

export function BrandIntro({ company, system, tagline }: { company: string; system: string; tagline: string }) {
  const isClient = useSyncExternalStore(emptySubscribe, getClientTrue, getServerFalse);
  const [phase, setPhase] = useState<IntroPhase>("constructing");
  const [constructed, setConstructed] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const logoRef = useRef<SVGSVGElement>(null);
  const shouldShowLogo = isClient && !isIntroSkippedNow();

  const masterTlRef = useRef<gsap.core.Timeline | null>(null);
  const ambientTlRef = useRef<gsap.core.Timeline | null>(null);
  const dockingStartedRef = useRef(false);
  const finishedRef = useRef(false);
  const timersRef = useRef<{
    font?: number;
    fallback?: number;
    sheen?: number;
    raf1?: number;
    raf2?: number;
  }>({});
  const transitionCleanupRef = useRef<(() => void) | null>(null);

  const clearScheduled = useCallback(() => {
    const t = timersRef.current;
    if (t.font !== undefined) window.clearTimeout(t.font);
    if (t.fallback !== undefined) window.clearTimeout(t.fallback);
    if (t.raf1 !== undefined) window.cancelAnimationFrame(t.raf1);
    if (t.raf2 !== undefined) window.cancelAnimationFrame(t.raf2);
    timersRef.current = { sheen: t.sheen };
    transitionCleanupRef.current?.();
    transitionCleanupRef.current = null;
  }, []);

  const completeHandoff = useCallback(
    (withSheen: boolean) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      clearScheduled();
      masterTlRef.current?.kill();
      ambientTlRef.current?.kill();

      // Hide overlay and reveal #nav-brand-svg in the same synchronous tick: zero jump, zero double logo.
      try {
        window.sessionStorage.setItem(INTRO_SEEN_KEY, "1");
      } catch {
        // Ignore private-mode storage errors.
      }
      document.documentElement.dataset.introSkip = "1";
      if (overlayRef.current) {
        overlayRef.current.style.visibility = "hidden";
      }
      document.body.classList.remove("is-intro-active", "is-intro-docking");

      if (withSheen) {
        document.body.classList.add("is-intro-sheen");
        if (timersRef.current.sheen !== undefined) window.clearTimeout(timersRef.current.sheen);
        timersRef.current.sheen = window.setTimeout(() => {
          document.body.classList.remove("is-intro-sheen");
          timersRef.current.sheen = undefined;
        }, SHEEN_DURATION_MS);
      }

      setPhase("done");
    },
    [clearScheduled],
  );

  const startDockFlight = useCallback(
    (skipped: boolean) => {
      if (dockingStartedRef.current || finishedRef.current) return;
      dockingStartedRef.current = true;
      clearScheduled();

      const introSvg = logoRef.current;
      const overlayEl = overlayRef.current;
      if (!introSvg || !overlayEl) {
        completeHandoff(false);
        return;
      }

      // Lock SVG into its exact 100% completed resting geometry before flying so it never stalls mid-dock.
      if (skipped) {
        masterTlRef.current?.progress(1, true);
      }
      introSvg.classList.add("is-constructed");
      setConstructed(true);
      masterTlRef.current?.kill();
      ambientTlRef.current?.kill();

      const fadeStageChrome = () => {
        // Fade backdrop, ambient glow, dashed rings & caption via opacity ONLY (never display: none).
        const backdrop = overlayEl.querySelector(".intro-backdrop");
        const glow = overlayEl.querySelector(".intro-ambient-glow");
        const ring = overlayEl.querySelector(".intro-dashed-ring");
        const caption = overlayEl.querySelector(".intro-caption");
        if (backdrop) gsap.to(backdrop, { opacity: 0, duration: 0.52, ease: "power2.inOut", overwrite: "auto" });
        if (glow) gsap.to(glow, { opacity: 0, duration: 0.36, ease: "power2.out", overwrite: "auto" });
        if (ring) gsap.to(ring, { opacity: 0, duration: 0.32, ease: "power2.out", overwrite: "auto" });
        if (caption) gsap.to(caption, { opacity: 0, duration: 0.26, ease: "power2.out", overwrite: "auto" });
      };

      const dstEl = findVisibleNavLogo();
      if (!dstEl) {
        setPhase("docking");
        overlayEl.classList.add("is-docking");
        document.body.classList.add("is-intro-docking");
        fadeStageChrome();
        gsap.to(introSvg, {
          opacity: 0,
          scale: 0.88,
          duration: 0.34,
          ease: "power2.out",
          onComplete: () => completeHandoff(false),
        });
        timersRef.current.fallback = window.setTimeout(() => completeHandoff(false), 450);
        return;
      }

      // Measure live rects before applying flight transform so FLIP math lands dead-center.
      introSvg.style.transition = "none";
      introSvg.style.transform = "none";
      const src = introSvg.getBoundingClientRect();
      const dst = dstEl.getBoundingClientRect();

      if (src.width <= 0 || dst.width <= 0) {
        completeHandoff(false);
        return;
      }

      const dx = dst.left + dst.width / 2 - (src.left + src.width / 2);
      const dy = dst.top + dst.height / 2 - (src.top + src.height / 2);
      const scale = dst.width / src.width;

      // Simultaneously fade stage chrome out and navbar container in (keeping #nav-brand-svg at opacity: 0).
      setPhase("docking");
      overlayEl.classList.add("is-docking");
      document.body.classList.add("is-intro-docking");
      fadeStageChrome();

      const onTransitionEnd = (e: TransitionEvent) => {
        if (e.target === introSvg && e.propertyName === "transform") {
          completeHandoff(true);
        }
      };
      introSvg.addEventListener("transitionend", onTransitionEnd);
      transitionCleanupRef.current = () => introSvg.removeEventListener("transitionend", onTransitionEnd);

      // Double requestAnimationFrame guarantees starting frame commits before the 900ms FLIP flight begins.
      timersRef.current.raf1 = window.requestAnimationFrame(() => {
        introSvg.style.willChange = "transform";
        introSvg.style.transition = `transform ${DOCK_DURATION_MS}ms cubic-bezier(0.76, 0, 0.24, 1), filter 420ms ease-out`;
        timersRef.current.raf2 = window.requestAnimationFrame(() => {
          if (finishedRef.current) return;
          introSvg.style.filter = "drop-shadow(0 0 0 rgba(0, 0, 0, 0))";
          introSvg.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;
        });
      });

      timersRef.current.fallback = window.setTimeout(() => {
        completeHandoff(true);
      }, DOCK_FALLBACK_MS);
    },
    [clearScheduled, completeHandoff],
  );

  useEffect(() => {
    if (!isClient || finishedRef.current) return;
    dockingStartedRef.current = false;

    // Immediate bypass for prefers-reduced-motion: reduce or reloads in the same browser session.
    if (isIntroSkippedNow()) {
      document.body.classList.remove("is-intro-active", "is-intro-docking", "is-intro-sheen");
      finishedRef.current = true;
      queueMicrotask(() => setPhase("done"));
      return;
    }

    const overlayEl = overlayRef.current;
    const logoEl = logoRef.current;
    if (!overlayEl || !logoEl) return;

    let cancelled = false;

    const waitForFonts = (): Promise<void> => {
      if (!document.fonts?.ready) return Promise.resolve();
      return Promise.race([
        document.fonts.ready.then(() => undefined, () => undefined),
        new Promise<void>((resolve) => {
          timersRef.current.font = window.setTimeout(resolve, FONT_TIMEOUT_MS);
        }),
      ]);
    };

    const ctx = gsap.context(() => {
      // Ambient orbital rings & subtle breathing glow (separate from finite construction timeline).
      const ambient = gsap.timeline();
      ambient.to(".intro-ring-outer", { rotation: 360, svgOrigin: "180 180", duration: 28, ease: "none", repeat: -1 }, 0);
      ambient.to(".intro-ring-inner", { rotation: -360, svgOrigin: "180 180", duration: 22, ease: "none", repeat: -1 }, 0);
      ambient.to(".intro-ambient-glow", { scale: 1.07, duration: 1.6, ease: "sine.inOut", yoyo: true, repeat: -1 }, 0.85);
      ambientTlRef.current = ambient;

      // Master ~2.0s choreographed SVG construction timeline.
      const tl = gsap.timeline({
        onComplete: () => {
          if (cancelled || dockingStartedRef.current || finishedRef.current) return;
          void waitForFonts().then(() => {
            if (cancelled || dockingStartedRef.current || finishedRef.current) return;
            startDockFlight(false);
          });
        },
      });
      masterTlRef.current = tl;

      // Stage 0: Ambient glow & dual dashed framing rings awaken
      tl.fromTo(".intro-ambient-glow", { opacity: 0, scale: 0.72 }, { opacity: 0.92, scale: 1, duration: 0.82, ease: "power2.out" }, 0.02);
      tl.fromTo(".intro-dashed-ring", { opacity: 0, scale: 0.88 }, { opacity: 1, scale: 1, duration: 0.68, ease: "power3.out" }, 0.06);

      // Stage 1: Outer gradient ring draws 360° with glowing emerald trail & medallion blooms
      tl.fromTo(".il-ring", { strokeDashoffset: 100 }, { strokeDashoffset: 0, duration: 0.72, ease: "power2.inOut" }, 0.04);
      tl.fromTo(".il-ring-glow", { strokeDashoffset: 100, opacity: 0.85 }, { strokeDashoffset: 0, duration: 0.72, ease: "power2.inOut" }, 0.04);
      tl.to(".il-ring-glow", { opacity: 0, duration: 0.34, ease: "power2.out" }, 0.54);
      tl.fromTo(".il-disc", { opacity: 0, scale: 0.86, svgOrigin: "90 90" }, { opacity: 1, scale: 1, duration: 0.5, ease: "power3.out" }, 0.14);

      // Stage 1b: Calligraphic M stroke trace + botanical C stem, arch & leaf contour strokes (pathLength="100")
      tl.fromTo(".il-m-stroke", { strokeDashoffset: 100, opacity: 1 }, { strokeDashoffset: 0, duration: 0.54, ease: "power2.inOut" }, 0.22);
      tl.fromTo(".il-m-fill", { opacity: 0, scale: 0.93, transformOrigin: "50% 55%" }, { opacity: 1, scale: 1, duration: 0.38, ease: "back.out(1.5)" }, 0.5);
      tl.to(".il-m-stroke", { opacity: 0, duration: 0.22, ease: "power1.out" }, 0.64);

      tl.fromTo([".il-wm-m", ".il-wm-k", ".il-wm-c"], { opacity: 0, y: 4 }, { opacity: 1, y: 0, duration: 0.42, stagger: 0.06, ease: "power2.out" }, 0.44);

      tl.fromTo(".il-c-stem", { strokeDashoffset: 100 }, { strokeDashoffset: 0, duration: 0.24, ease: "power2.out" }, 0.36);
      tl.fromTo(".il-c-arch", { strokeDashoffset: 100 }, { strokeDashoffset: 0, duration: 0.4, ease: "power2.inOut" }, 0.44);
      tl.fromTo(".il-leaf-stroke-top", { strokeDashoffset: 100 }, { strokeDashoffset: 0, duration: 0.4, ease: "power2.inOut" }, 0.52);
      tl.fromTo(".il-leaf-stroke-bot", { strokeDashoffset: 100 }, { strokeDashoffset: 0, duration: 0.36, ease: "power2.inOut" }, 0.58);

      // Stage 2: Architectural 3-piece K locks together along its natural geometric axes
      tl.fromTo(".il-k-navy", { opacity: 0, y: -12, scaleY: 0.35, transformOrigin: "50% 0%" }, { opacity: 1, y: 0, scaleY: 1, duration: 0.4, ease: "back.out(1.8)" }, 0.56);
      tl.fromTo(".il-k-brown", { opacity: 0, x: 12, y: -12, scale: 0.72, transformOrigin: "50% 50%" }, { opacity: 1, x: 0, y: 0, scale: 1, duration: 0.42, ease: "expo.out" }, 0.65);
      tl.fromTo(".il-k-gold", { opacity: 0, x: -8, y: -8, scale: 0.55, transformOrigin: "0% 0%" }, { opacity: 1, x: 0, y: 0, scale: 1, duration: 0.42, ease: "back.out(2.0)" }, 0.74);

      // Stage 2b: Two-tone green leaf unfurls organically from the stem hinge
      tl.fromTo(
        ".il-leaf-fill",
        { opacity: 0, scale: 0.16, rotation: -14, svgOrigin: "116 91" },
        { opacity: 1, scale: 1, rotation: 0, duration: 0.52, ease: "elastic.out(1, 0.62)" },
        0.78,
      );

      // Stage 2c: Water droplet + mini-Earth forms at leaf tip and lands with concentric ripple
      tl.fromTo(
        ".il-droplet",
        { opacity: 0, y: -6, scaleX: 0.55, scaleY: 0.25, svgOrigin: "156.1 111.5" },
        { opacity: 1, y: 0, scaleX: 1, scaleY: 1, duration: 0.46, ease: "elastic.out(1, 0.52)" },
        0.94,
      );
      tl.fromTo(
        ".il-droplet-ripple",
        { opacity: 0.85, scale: 0.4, svgOrigin: "156.1 115.2" },
        { opacity: 0, scale: 2.7, duration: 0.48, ease: "power2.out" },
        1.04,
      );

      // Stage 2d: Five butterflies lift upward into the sky with delicate fluttering settle
      for (const bf of BUTTERFLY_FLIGHT) {
        tl.fromTo(
          bf.sel,
          { opacity: 0, x: bf.x, y: bf.y, rotation: bf.rot, scale: 0.2, transformOrigin: "50% 50%" },
          { opacity: 1, x: 0, y: 0, rotation: 0, scale: 1, duration: 0.48, ease: "back.out(1.65)" },
          bf.delay,
        );
        tl.to(bf.sel, { scaleX: 0.72, transformOrigin: "50% 50%", duration: 0.1, ease: "sine.inOut", yoyo: true, repeat: 1 }, bf.delay + 0.34);
      }

      // Stage 3: Brand typography unveils cleanly (English + Sinhala outlines + tagline)
      tl.fromTo(".il-text-main", { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.36, ease: "power3.out" }, 1.06);
      tl.fromTo(".il-text-si", { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.36, ease: "power3.out" }, 1.16);
      tl.fromTo([".il-text-sub-1", ".il-text-sub-2"], { opacity: 0, y: 4 }, { opacity: 1, y: 0, duration: 0.32, stagger: 0.08, ease: "power2.out" }, 1.26);

      // Stage 3b: Glossy specular sheen sweeps diagonally across the completed medallion
      tl.fromTo(".il-medallion-sheen", { x: -135, opacity: 0 }, { x: 135, duration: 0.56, ease: "power2.inOut" }, 1.36);
      tl.to(".il-medallion-sheen", { opacity: 0.85, duration: 0.22, ease: "power1.out" }, 1.38);
      tl.to(".il-medallion-sheen", { opacity: 0, duration: 0.28, ease: "power1.in" }, 1.62);

      // Stage 4: Thin accent rule & brand tagline sweep cleanly underneath with poised pause until ~2.02s
      tl.fromTo(".intro-accent-rule", { scaleX: 0, opacity: 0, transformOrigin: "50% 50%" }, { scaleX: 1, opacity: 1, duration: 0.42, ease: "expo.out" }, 1.36);
      tl.fromTo([".intro-brand-title", ".intro-brand-tagline"], { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.38, stagger: 0.08, ease: "power3.out" }, 1.46);
      tl.fromTo(".intro-skip-hint", { opacity: 0 }, { opacity: 1, duration: 0.36, ease: "power1.out" }, 0.72);

      // Poised hold before FLIP dock flight starts (~1.48s total at 1.32x tempo)
      tl.add(() => {}, 1.95);
      tl.timeScale(1.32);
    }, overlayEl);

    const onKeyDown = (e: KeyboardEvent) => {
      if (dockingStartedRef.current || finishedRef.current) return;
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        startDockFlight(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      cancelled = true;
      window.removeEventListener("keydown", onKeyDown);
      clearScheduled();
      ctx.revert();
    };
  }, [isClient, shouldShowLogo, clearScheduled, startDockFlight]);

  if (phase === "done") return null;

  const isDocking = phase === "docking";
  const subtitle = tagline.trim() || "Improving Agriculture · Improving Lives";

  return (
    <div
      ref={overlayRef}
      id="brand-intro-overlay"
      className={isDocking ? "brand-intro-overlay is-docking" : "brand-intro-overlay"}
      onClick={() => {
        if (!isDocking) startDockFlight(true);
      }}
      role="presentation"
      aria-label="Brand loading animation. Click or tap to skip."
    >
      {/* Dark brand-colored radial backdrop (fades opacity only — never display: none) */}
      <div aria-hidden="true" className="intro-backdrop" />

      {/* Ambient emerald & warm coconut radial glow behind the centered logo */}
      <div aria-hidden="true" className="intro-ambient-glow" />

      {/* Dual counter-rotating dashed orbital framing rings */}
      <svg aria-hidden="true" className="intro-dashed-ring" viewBox="0 0 360 360" fill="none">
        <circle
          className="intro-ring-outer"
          cx="180"
          cy="180"
          r="168"
          stroke="rgba(123, 183, 82, 0.38)"
          strokeWidth="1.25"
          strokeDasharray="4 8"
          strokeLinecap="round"
        />
        <circle
          className="intro-ring-inner"
          cx="180"
          cy="180"
          r="154"
          stroke="rgba(224, 123, 18, 0.22)"
          strokeWidth="1"
          strokeDasharray="1.5 9"
          strokeLinecap="round"
        />
      </svg>

      {/* Oversized centered brand logo — mounted on client only when intro plays so 74 KB of SVG paths aren't duplicated into SSR HTML */}
      {shouldShowLogo && (
        <BrandLogoSvg
          svgRef={logoRef}
          id="intro-logo-svg"
          animated
          ariaLabel={company}
          className={constructed ? "intro-logo-svg is-constructed" : "intro-logo-svg"}
        />
      )}

      {/* Poised thin accent rule + brand tagline underneath (positioned independently so opacity fade never shifts logo center) */}
      <div aria-hidden="true" className="intro-caption">
        <div className="intro-accent-rule" />
        <p className="intro-brand-title">
          {company}
          {system ? <span className="intro-brand-system"> · {system}</span> : null}
        </p>
        <p className="intro-brand-tagline">{subtitle}</p>
        <p className="intro-skip-hint">Tap anywhere to skip</p>
      </div>
    </div>
  );
}
