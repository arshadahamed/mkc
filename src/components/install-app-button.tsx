"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Info,
  Loader2,
  Monitor,
  MonitorSmartphone,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";
import { BrandLogoSvg } from "@/components/brand-logo-svg";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  prompt: () => Promise<void>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

type InstallStatus = "checking" | "ready" | "installing" | "installed" | "manual";

interface PwaSnapshot {
  status: InstallStatus;
  justInstalled: boolean;
  isStandalone: boolean;
  isInsecureLan: boolean;
}

type GuideTab = "desktop" | "ios" | "safari";

const SERVER_SNAPSHOT: PwaSnapshot = {
  status: "checking",
  justInstalled: false,
  isStandalone: false,
  isInsecureLan: false,
};

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let snapshotState: PwaSnapshot = SERVER_SNAPSHOT;
let initialized = false;
const listeners = new Set<() => void>();

function emit(patch: Partial<PwaSnapshot>) {
  snapshotState = { ...snapshotState, ...patch };
  listeners.forEach((cb) => cb());
}

function detectStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return window.matchMedia("(display-mode: standalone)").matches || nav.standalone === true;
}

function detectInsecureLan(): boolean {
  if (typeof window === "undefined") return false;
  const host = window.location.hostname;
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost");
  return window.location.protocol !== "https:" && !local;
}

function detectInitialTab(): GuideTab {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/i.test(ua)) return "safari";
  return "desktop";
}

function initPwaStore() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  const standalone = detectStandalone();
  const insecureLan = detectInsecureLan();

  snapshotState = {
    status: standalone ? "installed" : deferredPrompt ? "ready" : "manual",
    justInstalled: false,
    isStandalone: standalone,
    isInsecureLan: insecureLan,
  };

  // Register lightweight network-only SW so Chromium browsers enable native one-click PWA install.
  if ("serviceWorker" in navigator && !insecureLan) {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
  }

  const onBeforeInstall = (ev: Event) => {
    ev.preventDefault();
    deferredPrompt = ev as BeforeInstallPromptEvent;
    emit({ status: "ready" });
  };

  const onAppInstalled = () => {
    deferredPrompt = null;
    emit({ status: "installed", justInstalled: true, isStandalone: detectStandalone() });
  };

  const mq = window.matchMedia("(display-mode: standalone)");
  const onDisplayChange = () => {
    const isSt = detectStandalone();
    if (isSt) emit({ status: "installed", isStandalone: true });
  };

  window.addEventListener("beforeinstallprompt", onBeforeInstall);
  window.addEventListener("appinstalled", onAppInstalled);
  if (typeof mq.addEventListener === "function") mq.addEventListener("change", onDisplayChange);
  else mq.addListener(onDisplayChange);
}

function subscribe(cb: () => void) {
  initPwaStore();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getClientSnapshot(): PwaSnapshot {
  initPwaStore();
  return snapshotState;
}

function getServerSnapshot(): PwaSnapshot {
  return SERVER_SNAPSHOT;
}

async function triggerNativeInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  if (!deferredPrompt) return "unavailable";
  const promptEvent = deferredPrompt;
  emit({ status: "installing" });
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === "accepted") {
      deferredPrompt = null;
      emit({ status: "installed", justInstalled: true });
      return "accepted";
    }
    emit({ status: "ready" });
    return "dismissed";
  } catch {
    emit({ status: deferredPrompt ? "ready" : "manual" });
    return "unavailable";
  }
}

/* ---------------- Guided Install Modal ---------------- */

function InstallGuideModal({
  onClose,
  appName,
  state,
  onNativeInstall,
}: {
  onClose: () => void;
  appName: string;
  state: PwaSnapshot;
  onNativeInstall: () => void;
}) {
  const [tab, setTab] = useState<GuideTab>(detectInitialTab);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = window.location.origin;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const steps: Record<GuideTab, { icon: typeof Download; title: string; detail: string }[]> = {
    desktop: [
      {
        icon: MoreVertical,
        title: "Open the browser menu (or address-bar icon)",
        detail: "In Chrome or Microsoft Edge, look for the install icon inside the right side of the address bar, or open the top-right ⋮ / ⋯ menu.",
      },
      {
        icon: Download,
        title: "Choose “Install page as app…”",
        detail: "In Chrome: Cast, save, and share → Install page as app. In Edge: Apps → Install this site as an app.",
      },
      {
        icon: Monitor,
        title: "Pin to Taskbar or Start Menu",
        detail: `Confirm “Install” to launch ${appName} in its own clean window without browser tabs — ideal for shop counter PCs.`,
      },
    ],
    ios: [
      {
        icon: Share,
        title: "Tap the Share button in Safari",
        detail: "Open this page in Safari on your iPhone or iPad, then tap the Share square-with-arrow icon at the bottom bar.",
      },
      {
        icon: PlusSquare,
        title: "Tap “Add to Home Screen”",
        detail: "Scroll down the share sheet and select Add to Home Screen, then confirm the app name.",
      },
      {
        icon: Smartphone,
        title: "Launch full-screen from Home Screen",
        detail: `Tap “Add” to place the ${appName} icon on your home screen for one-tap full-screen access.`,
      },
    ],
    safari: [
      {
        icon: Share,
        title: "Open Safari’s File or Share menu",
        detail: "On macOS Sonoma or later, click File in the top menu bar (or the Share button in the Safari toolbar).",
      },
      {
        icon: PlusSquare,
        title: "Click “Add to Dock…”",
        detail: `Confirm the title and icon to create a standalone ${appName} app right in your macOS Dock.`,
      },
      {
        icon: Monitor,
        title: "Launch anytime from your Dock",
        detail: "Opens in a dedicated window with separate sign-in cookies and live notifications.",
      },
    ],
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-install-title"
      data-public
      className="no-print fixed inset-0 z-[80] flex items-center justify-center p-4"
    >
      {/* Frosted backdrop */}
      <button
        type="button"
        aria-label="Close install dialog"
        onClick={onClose}
        className="pwa-modal-backdrop absolute inset-0 bg-[#091416]/65 backdrop-blur-xs"
      />

      {/* Sculpted Monsoon Slate Modal */}
      <div className="pwa-modal-card relative z-10 w-full max-w-[31rem] overflow-hidden rounded-2xl border border-rule bg-surface shadow-[0_32px_72px_-20px_rgba(9,24,20,0.62)]">
        <div className="pwa-rim-beam" aria-hidden />

        {/* Header hero band */}
        <div className="pwa-modal-hero relative overflow-hidden px-5 pb-5 pt-5 text-white">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3.5">
              <div className="grid size-13 shrink-0 place-items-center rounded-2xl border border-white/15 bg-white p-1.5 shadow-[0_12px_26px_-10px_rgba(0,0,0,0.6)]">
                <BrandLogoSvg className="block h-full w-full" />
              </div>
              <div className="min-w-0">
                <div className="mb-1 inline-flex items-center gap-1.5 rounded-full border border-[#7fe0a5]/30 bg-[#1f6b47]/35 px-2.5 py-0.5 text-[0.66rem] font-semibold uppercase tracking-[0.11em] text-[#bbf7d0]">
                  <Sparkles size={11} aria-hidden /> Standalone App
                </div>
                <h2 id="pwa-install-title" className="truncate font-display text-lg font-bold leading-tight text-white">
                  Install {appName}
                </h2>
                <p className="mt-0.5 text-xs text-[#bcd1c9]">Run as a dedicated desktop or mobile app window</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="-mr-1 -mt-1 grid size-8 shrink-0 place-items-center rounded-lg text-white/65 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X size={17} />
            </button>
          </div>

          {/* Capability chips */}
          <div className="mt-4 flex flex-wrap gap-1.5 text-[0.7rem] text-[#d6eae2]">
            <span className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-0.5">
              <Check size={11} className="text-[#7fe0a5]" aria-hidden /> Distraction-free window
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-0.5">
              <Check size={11} className="text-[#7fe0a5]" aria-hidden /> Taskbar &amp; Home icon
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-0.5">
              <Check size={11} className="text-[#ffd07a]" aria-hidden /> Always live BUSY data
            </span>
          </div>
        </div>

        {/* Body */}
        <div className="space-y-4 p-5">
          {state.status === "installed" ? (
            <div className="flex items-start gap-3 rounded-xl border border-brand/30 bg-brand-soft/65 px-3.5 py-3 text-sm text-brand-strong">
              <CheckCircle2 size={18} className="mt-0.5 shrink-0" aria-hidden />
              <div>
                <div className="font-semibold">
                  {state.isStandalone ? "Running in standalone app mode" : "Installed on this device"}
                </div>
                <p className="mt-0.5 text-xs text-ink-2">
                  You can open {appName} directly from your desktop shortcut, taskbar, or home screen anytime.
                </p>
              </div>
            </div>
          ) : state.status === "ready" ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/30 bg-brand-soft/55 px-4 py-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-ink">One-click install is ready</div>
                <p className="text-xs text-ink-3">Your browser supports direct standalone installation.</p>
              </div>
              <button
                type="button"
                onClick={onNativeInstall}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-brand px-4 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-strong"
              >
                <Download size={14} aria-hidden /> Install now
              </button>
            </div>
          ) : state.isInsecureLan ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-coconut/40 bg-coconut-soft/75 px-3.5 py-2.5 text-xs leading-relaxed text-coconut-ink">
              <Info size={15} className="mt-0.5 shrink-0" aria-hidden />
              <div>
                Browsers enable automatic one-click PWA prompts on <strong className="font-semibold">HTTPS</strong> or{" "}
                <strong className="font-semibold">localhost</strong>. On a local shop IP address, use the browser menu steps below to install this page as an app.
              </div>
            </div>
          ) : null}

          {/* Platform selector tabs */}
          <div>
            <div role="tablist" aria-label="Install instructions by device" className="grid grid-cols-3 gap-1 rounded-xl border border-rule bg-sunken p-1 text-xs">
              {(
                [
                  { id: "desktop", label: "Chrome / Edge" },
                  { id: "ios", label: "iPhone / iPad" },
                  { id: "safari", label: "Mac Safari" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`h-8 rounded-lg font-semibold transition-all ${
                    tab === t.id ? "bg-surface text-ink shadow-xs" : "text-ink-3 hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <ol className="mt-3 space-y-2.5">
              {steps[tab].map((s, idx) => {
                const Icon = s.icon;
                return (
                  <li key={idx} className="flex items-start gap-3 rounded-xl border border-rule/80 bg-canvas/70 px-3.5 py-2.5">
                    <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-strong">
                      <Icon size={14} aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[0.8125rem] font-semibold text-ink">
                        <span className="mr-1.5 text-xs font-bold text-brand-strong">{idx + 1}.</span>
                        {s.title}
                      </div>
                      <p className="mt-0.5 text-xs leading-relaxed text-ink-3">{s.detail}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>

          {/* Footer actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-3">
            <button
              type="button"
              onClick={copyUrl}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rule bg-surface px-3 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:text-ink"
            >
              {copied ? <Check size={13} className="text-brand-strong" aria-hidden /> : <Copy size={13} aria-hidden />}
              {copied ? "App link copied" : "Copy app link"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-xs font-semibold text-white transition-colors hover:bg-brand-strong"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ---------------- Public Install App Button Component ---------------- */

export function InstallAppButton({
  variant = "rail",
  collapsed = false,
  appName = "MKC Back Office",
  className = "",
}: {
  variant?: "rail" | "hero" | "sheet" | "card";
  collapsed?: boolean;
  appName?: string;
  className?: string;
}) {
  const state = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
  const [guideOpen, setGuideOpen] = useState(false);

  const handleAction = async () => {
    if (state.status === "installing") return;
    if (state.status === "ready") {
      const outcome = await triggerNativeInstall();
      if (outcome === "unavailable") setGuideOpen(true);
      return;
    }
    setGuideOpen(true);
  };

  const isReady = state.status === "ready";
  const isInstalling = state.status === "installing";
  const isInstalled = state.status === "installed";

  const modal = guideOpen ? (
    <InstallGuideModal
      onClose={() => setGuideOpen(false)}
      appName={appName}
      state={state}
      onNativeInstall={() => void handleAction()}
    />
  ) : null;

  // 1. Desktop Admin Sidebar Rail (expanded glowing card / collapsed icon button)
  if (variant === "rail") {
    if (collapsed) {
      return (
        <>
          <button
            type="button"
            data-public
            onClick={() => void handleAction()}
            title={isInstalled ? `${appName} installed` : isReady ? "Install page as app (ready)" : "Install page as app"}
            aria-label={isInstalled ? `${appName} installed` : "Install page as app"}
            className={`pwa-rail-mini relative mx-auto mt-2 grid size-10 place-items-center rounded-xl text-white transition-all ${className}`}
          >
            {isInstalling ? (
              <Loader2 size={17} className="animate-spin text-[#7fe0a5]" aria-hidden />
            ) : isInstalled ? (
              <CheckCircle2 size={17} className="text-[#7fe0a5]" aria-hidden />
            ) : (
              <MonitorSmartphone size={17} className="text-[#a9d986]" aria-hidden />
            )}
            {isReady && (
              <span
                aria-hidden
                className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full bg-[#7fe0a5] ring-2 ring-slate"
              />
            )}
          </button>
          {modal}
        </>
      );
    }

    return (
      <>
        <button
          type="button"
          data-public
          onClick={() => void handleAction()}
          disabled={isInstalling}
          className={`pwa-rail-card group mt-2.5 flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2.5 text-left text-white disabled:opacity-70 ${className}`}
        >
          <span className="pwa-rail-icon grid size-9 shrink-0 place-items-center rounded-lg">
            {isInstalling ? (
              <Loader2 size={17} className="animate-spin text-[#7fe0a5]" aria-hidden />
            ) : isInstalled ? (
              <CheckCircle2 size={17} className="text-[#7fe0a5]" aria-hidden />
            ) : (
              <MonitorSmartphone size={17} className="text-[#a9d986] transition-transform duration-200 group-hover:scale-110" aria-hidden />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-[0.8rem] font-semibold leading-tight text-white">
              <span className="truncate">{isInstalled ? "App Installed" : "Install as App"}</span>
              {isReady && <span className="dev-beacon shrink-0 text-[#7fe0a5]" aria-hidden />}
            </span>
            <span className="mt-0.5 block truncate text-[0.68rem] text-[#b4cbc3]">
              {isInstalling
                ? "Opening prompt…"
                : isInstalled
                  ? state.isStandalone
                    ? "Standalone app mode"
                    : "Installed on device"
                  : isReady
                    ? "One-click install ready"
                    : "Desktop & mobile window"}
            </span>
          </span>
          <span
            aria-hidden
            className="grid size-6 shrink-0 place-items-center rounded-md bg-white/[0.08] text-white/75 transition-all duration-200 group-hover:bg-[#1f6b47] group-hover:text-white"
          >
            {isInstalled ? <Check size={12} /> : <Download size={12} />}
          </span>
        </button>
        {modal}
      </>
    );
  }

  // 2. Admin Settings Hero Posture Action Pill
  if (variant === "hero") {
    return (
      <>
        <button
          type="button"
          data-public
          data-admin-spot
          data-admin-hero-item
          onClick={() => void handleAction()}
          disabled={isInstalling}
          className={`pwa-hero-btn ${isInstalled ? "is-installed" : ""} ${className}`}
        >
          {isInstalling ? (
            <Loader2 size={14} className="animate-spin text-[#a9d986]" aria-hidden />
          ) : isInstalled ? (
            <CheckCircle2 size={14} className="text-[#7fe0a5]" aria-hidden />
          ) : isReady ? (
            <span className="dev-beacon text-[#7fe0a5]" aria-hidden />
          ) : (
            <MonitorSmartphone size={14} className="text-[#ffd07a]" aria-hidden />
          )}
          <span className="font-semibold text-white">
            {isInstalling ? "Installing…" : isInstalled ? "App installed" : "Install as App"}
          </span>
          {!isInstalled && !isInstalling && (
            <Download size={12} className="text-[#a9d986] opacity-90" aria-hidden />
          )}
        </button>
        {modal}
      </>
    );
  }

  // 3. Mobile "More" Drawer Row
  if (variant === "sheet") {
    return (
      <>
        <button
          type="button"
          data-public
          onClick={() => void handleAction()}
          disabled={isInstalling}
          className={`flex w-full items-center gap-3 rounded-xl border border-brand/25 bg-brand-soft/45 px-3 py-2.5 text-left transition-colors hover:bg-brand-soft/75 ${className}`}
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand text-white shadow-xs">
            {isInstalling ? (
              <Loader2 size={17} className="animate-spin" aria-hidden />
            ) : isInstalled ? (
              <CheckCircle2 size={17} aria-hidden />
            ) : (
              <MonitorSmartphone size={17} aria-hidden />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-ink">
              {isInstalled ? "App installed" : "Install page as app"}
            </span>
            <span className="block text-xs text-ink-3">
              {isInstalled ? "Tap for standalone tips" : isReady ? "Ready for one-tap install" : "Add standalone icon to home screen"}
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand px-2.5 py-1 text-[0.7rem] font-semibold text-white">
            {isInstalled ? "Open guide" : "Install"}
          </span>
        </button>
        {modal}
      </>
    );
  }

  // 4. Showcase Card (Settings > Branding / Screens & defaults)
  return (
    <>
      <div
        data-public
        className={`pwa-showcase-card relative overflow-hidden rounded-2xl border border-rule bg-surface p-4 sm:p-5 ${className}`}
      >
        <div className="pwa-rim-beam" aria-hidden />
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="grid size-13 shrink-0 place-items-center rounded-2xl border border-rule bg-white p-1.5 shadow-sm">
              <BrandLogoSvg className="block h-full w-full" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-bold text-ink">Install {appName} as an App</h3>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.68rem] font-semibold ${
                    isInstalled
                      ? "bg-brand-soft text-brand-strong"
                      : isReady
                        ? "bg-brand-soft text-brand-strong"
                        : "bg-sunken text-ink-2"
                  }`}
                >
                  {isReady && <span className="dev-beacon text-brand" aria-hidden />}
                  {isInstalled ? "Installed" : isReady ? "One-click ready" : "Desktop & Mobile"}
                </span>
              </div>
              <p className="mt-1 max-w-[54ch] text-xs leading-relaxed text-ink-3">
                Pin the back office to a shop counter PC taskbar, desktop, or phone home screen. Runs in a focused standalone window with live BUSY data and real-time sales alerts.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleAction()}
              disabled={isInstalling}
              className="pwa-cta-btn inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-xs font-semibold text-white disabled:opacity-60"
            >
              {isInstalling ? (
                <Loader2 size={15} className="animate-spin" aria-hidden />
              ) : isInstalled ? (
                <CheckCircle2 size={15} aria-hidden />
              ) : (
                <Download size={15} aria-hidden />
              )}
              {isInstalling ? "Installing…" : isInstalled ? "Installed — View tips" : "Install as App"}
            </button>
            {isReady && (
              <button
                type="button"
                onClick={() => setGuideOpen(true)}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-rule bg-surface px-3 text-xs font-medium text-ink-2 transition-colors hover:border-brand hover:text-ink"
              >
                <ExternalLink size={13} aria-hidden /> Other devices
              </button>
            )}
          </div>
        </div>
      </div>
      {modal}
    </>
  );
}
