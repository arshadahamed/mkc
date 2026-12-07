"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AnimationItem } from "lottie-web";
import { LOTTIE_ICONS, type LottieIconName } from "./icons.generated";

type LottiePlayer = typeof import("lottie-web").default;
let player: Promise<LottiePlayer> | null = null;
/** The "light" SVG-only build (no expressions, no eval), loaded once, only in the browser. */
function loadPlayer() {
  player ??= import("lottie-web/build/player/lottie_light").then((m) => m.default as LottiePlayer);
  return player;
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface LottieIconProps {
  name: LottieIconName | (string & {});
  size?: number;
  /** Change this value (e.g. a counter, or true when hovered) to replay the drawing animation. */
  play?: number | boolean;
  /** Draw once when the icon first appears. */
  autoplay?: boolean;
  loop?: boolean;
  speed?: number;
  strokeWidth?: number;
  /** Shown until the animation has loaded (normally the same icon from lucide-react). */
  fallback?: ReactNode;
  label?: string;
  className?: string;
}

/**
 * Animated icon. The Lottie files are generated from the Lucide shapes used elsewhere in the app,
 * so animated and static icons match. Colour follows `currentColor`; the icon rests on its last
 * (fully drawn) frame and replays when `play` changes. Respects "reduce motion".
 */
export function LottieIcon({ name, size = 20, play, autoplay = false, loop = false, speed = 1, strokeWidth = 2, fallback, label, className = "" }: LottieIconProps) {
  const box = useRef<HTMLSpanElement>(null);
  const anim = useRef<AnimationItem | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const iconData = Object.prototype.hasOwnProperty.call(LOTTIE_ICONS, name)
      ? LOTTIE_ICONS[name as LottieIconName]
      : undefined;
    if (!iconData) return;
    let cancelled = false;
    loadPlayer().then((lottie) => {
      if (cancelled || !box.current) return;
      const a = lottie.loadAnimation({
        container: box.current,
        renderer: "svg",
        loop,
        autoplay: false,
        // lottie-web mutates the data it is given, so every icon gets its own copy.
        animationData: structuredClone(iconData),
        rendererSettings: { progressiveLoad: false },
      });
      a.setSpeed(speed);
      a.addEventListener("DOMLoaded", () => {
        // Follow the surrounding text colour (Lottie bakes in fixed RGB colours).
        box.current?.querySelectorAll("path").forEach((p) => {
          if (p.hasAttribute("stroke")) p.setAttribute("stroke", "currentColor");
          if (p.hasAttribute("fill") && p.getAttribute("fill-opacity") !== "0") p.setAttribute("fill", "currentColor");
        });
        if (autoplay && !reducedMotion()) a.goToAndPlay(0, true);
        else a.goToAndStop(a.totalFrames - 1, true);
        if (!cancelled) setReady(true);
      });
      anim.current = a;
    });
    return () => {
      cancelled = true;
      anim.current?.destroy();
      anim.current = null;
      setReady(false);
    };
  }, [name, loop, autoplay, speed]);

  useEffect(() => {
    if (!play || !anim.current || reducedMotion()) return;
    anim.current.goToAndPlay(0, true);
  }, [play]);

  // Line weight follows the prop (e.g. bolder for the current page).
  useEffect(() => {
    if (!ready) return;
    box.current?.querySelectorAll("path[stroke]").forEach((p) => p.setAttribute("stroke-width", String(strokeWidth)));
  }, [strokeWidth, ready]);

  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`lottie-icon relative inline-block shrink-0 ${className}`}
      style={{ width: size, height: size, ["--lottie-sw" as string]: strokeWidth }}
    >
      <span ref={box} className={`absolute inset-0 ${ready ? "" : "opacity-0"}`} />
      {!ready && fallback ? <span className="absolute inset-0 grid place-items-center">{fallback}</span> : null}
    </span>
  );
}

/** Hover helper: returns a counter that increases on pointer enter, for `play`. */
export function useHoverPlay() {
  const [n, setN] = useState(0);
  return { play: n, bind: { onMouseEnter: () => setN((v) => v + 1), onFocus: () => setN((v) => v + 1) } };
}
