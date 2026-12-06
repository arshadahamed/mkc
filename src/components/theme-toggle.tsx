"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { parseThemeMode, THEME_COOKIE_NAME, THEME_STORAGE_KEY, type ResolvedTheme, type ThemeMode } from "@/lib/theme";

export type { ResolvedTheme, ThemeMode };

const MODES: readonly { id: ThemeMode; label: string; shortLabel: string; hint: string }[] = [
  { id: "light", label: "Light", shortLabel: "Light", hint: "Light theme — daylight paper surfaces" },
  { id: "system", label: "System", shortLabel: "Auto", hint: "Match your device appearance automatically" },
  { id: "dark", label: "Dark", shortLabel: "Dark", hint: "Dark theme — midnight canopy surfaces" },
] as const;

const listeners = new Set<() => void>();
let switchTimer: number | null = null;
let initialized = false;

function systemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === "dark") return "dark";
  if (mode === "light") return "light";
  return systemPrefersDark() ? "dark" : "light";
}

function readStoredMode(): ThemeMode {
  if (typeof window === "undefined") return "system";
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") return stored;
  } catch {
    // Private browsing or blocked storage — fall back to DOM dataset.
  }
  return parseThemeMode(document.documentElement.dataset.theme);
}

function applyThemeToDom(mode: ThemeMode, animate: boolean) {
  if (typeof document === "undefined") return;
  const resolved = resolveTheme(mode);
  const root = document.documentElement;

  if (animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    root.classList.add("theme-switching");
    if (switchTimer !== null) window.clearTimeout(switchTimer);
    switchTimer = window.setTimeout(() => {
      root.classList.remove("theme-switching");
      switchTimer = null;
    }, 260);
  }

  root.dataset.theme = mode;
  root.dataset.resolvedTheme = resolved;
  root.classList.toggle("dark", resolved === "dark");

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", resolved === "dark" ? "#0b1416" : "#1c2a2e");
  }
}

function persistMode(mode: ThemeMode) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota / disabled storage errors.
  }
  try {
    const secure = window.location.protocol === "https:" ? "; secure" : "";
    document.cookie = `${THEME_COOKIE_NAME}=${mode}; path=/; max-age=31536000; samesite=lax${secure}`;
  } catch {
    // Ignore cookie errors.
  }
}

function notify() {
  listeners.forEach((cb) => cb());
}

export function setThemeMode(mode: ThemeMode) {
  if (typeof window === "undefined") return;
  persistMode(mode);
  applyThemeToDom(mode, true);
  notify();
}

function ensureGlobalWatchers() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const onMediaChange = () => {
    const current = readStoredMode();
    if (current === "system") {
      applyThemeToDom("system", true);
      notify();
    }
  };
  if (typeof mq.addEventListener === "function") mq.addEventListener("change", onMediaChange);
  else mq.addListener(onMediaChange);

  window.addEventListener("storage", (ev) => {
    if (ev.key === THEME_STORAGE_KEY) {
      const next = parseThemeMode(ev.newValue);
      applyThemeToDom(next, true);
      notify();
    }
  });
}

function subscribe(cb: () => void) {
  ensureGlobalWatchers();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getClientSnapshot(): string {
  const mode = readStoredMode();
  return `${mode}:${resolveTheme(mode)}`;
}

function getServerSnapshot(): string {
  return "system:light";
}

function useThemeState() {
  const raw = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
  const [mode, resolved] = raw.split(":") as [ThemeMode, ResolvedTheme];

  // Ensure cookie stays aligned if localStorage had a preference before cookie existed.
  useEffect(() => {
    ensureGlobalWatchers();
    const stored = readStoredMode();
    applyThemeToDom(stored, false);
  }, []);

  return { mode, resolved, setMode: setThemeMode };
}

function ModeIcon({ id, size }: { id: ThemeMode; size: number }) {
  if (id === "light") return <Sun size={size} strokeWidth={2} className="theme-icon-sun" aria-hidden />;
  if (id === "dark") return <Moon size={size} strokeWidth={2} className="theme-icon-moon" aria-hidden />;
  return <Monitor size={size} strokeWidth={2} className="theme-icon-system" aria-hidden />;
}

/**
 * Tactile 3-mode color theme switcher (Light / System / Dark) with a spring-gliding illuminated
 * indicator thumb driven by CSS (`html[data-theme]`) for zero jump on reload.
 *
 * Variants:
 * - `pill`: Sleek compact icon-segmented control for the desktop top header bar.
 * - `labeled`: Full-width labeled segmented control for the mobile "More" sheet.
 * - `compact`: Single animated circular cycle button for the mobile dark slate top bar.
 * - `auth`: Frosted pill for the login / setup screens (light sanctuary or mobile hero).
 */
export function ThemeToggle({
  variant = "pill",
  className = "",
}: {
  variant?: "pill" | "labeled" | "compact" | "auth";
  className?: string;
}) {
  const { mode, resolved, setMode } = useThemeState();

  const onRadioKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = MODES.findIndex((m) => m.id === mode);
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      setMode(MODES[(idx + 1) % MODES.length].id);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      setMode(MODES[(idx - 1 + MODES.length) % MODES.length].id);
    }
  };

  if (variant === "compact") {
    const nextMode: ThemeMode = mode === "light" ? "dark" : mode === "dark" ? "system" : "light";
    const nextLabel = nextMode === "light" ? "Light" : nextMode === "dark" ? "Dark" : "System";
    const currentLabel = mode === "system" ? `System (${resolved})` : mode === "dark" ? "Dark" : "Light";
    return (
      <button
        type="button"
        data-public
        onClick={() => setMode(nextMode)}
        aria-label={`Color theme: ${currentLabel}. Tap to switch to ${nextLabel}.`}
        title={`Theme: ${currentLabel} — tap for ${nextLabel}`}
        className={`theme-compact-btn relative grid h-11 w-11 place-items-center rounded-full text-white transition-colors hover:bg-white/10 ${className}`}
      >
        <span className="theme-compact-orb grid size-8 place-items-center rounded-full border border-white/15 bg-white/[0.08]">
          <ModeIcon id={mode} size={17} />
        </span>
        <span
          aria-hidden
          className={`pointer-events-none absolute bottom-2 right-2 size-2 rounded-full ring-2 ring-slate ${
            mode === "light" ? "bg-[#ffd07a]" : mode === "dark" ? "bg-[#6be2a3]" : "bg-[#5eead4]"
          }`}
        />
      </button>
    );
  }

  if (variant === "labeled") {
    return (
      <div
        role="radiogroup"
        aria-label="Color theme"
        data-public
        onKeyDown={onRadioKeyDown}
        className={`theme-pill theme-pill--labeled ${className}`}
      >
        <span aria-hidden className="theme-pill-thumb" />
        {MODES.map((m) => {
          const active = mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={active}
              data-theme-opt={m.id}
              onClick={() => setMode(m.id)}
              className="theme-pill-btn"
            >
              <ModeIcon id={m.id} size={15} />
              <span>{m.label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  if (variant === "auth") {
    return (
      <div
        role="radiogroup"
        aria-label="Color theme"
        data-public
        onKeyDown={onRadioKeyDown}
        className={`theme-pill theme-pill--auth ${className}`}
      >
        <span aria-hidden className="theme-pill-thumb" />
        {MODES.map((m) => {
          const active = mode === m.id;
          const title = m.id === "system" ? `${m.hint} (currently ${resolved})` : m.hint;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={m.label}
              title={title}
              data-theme-opt={m.id}
              onClick={() => setMode(m.id)}
              className="theme-pill-btn"
            >
              <ModeIcon id={m.id} size={13} />
              <span className="hidden sm:inline">{m.shortLabel}</span>
            </button>
          );
        })}
      </div>
    );
  }

  // Default: sleek desktop header 3-segment pill
  return (
    <div
      role="radiogroup"
      aria-label="Color theme"
      data-public
      onKeyDown={onRadioKeyDown}
      className={`theme-pill ${className}`}
    >
      <span aria-hidden className="theme-pill-thumb" />
      {MODES.map((m) => {
        const active = mode === m.id;
        const title = m.id === "system" ? `${m.hint} (currently ${resolved})` : m.hint;
        return (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={`${m.label} theme`}
            title={title}
            data-theme-opt={m.id}
            onClick={() => setMode(m.id)}
            className="theme-pill-btn"
          >
            <ModeIcon id={m.id} size={14} />
          </button>
        );
      })}
    </div>
  );
}
