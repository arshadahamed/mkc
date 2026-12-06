"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Loader2, LockKeyhole } from "lucide-react";
import { hideFiguresAction, showFiguresAction } from "@/lib/privacy-actions";
import { logoutAction } from "@/lib/auth/actions";
import { PasswordInput } from "@/components/password-input";

/**
 * Private view: blurs amounts, quantities, balances, phone numbers, charts and AI insights so people
 * nearby can't read them, while names and the layout stay usable. Ctrl+Shift+H (or the eye button) hides
 * at once; showing the figures again asks for the signed-in user's password. The hidden state is kept on
 * the server, so the page is rendered already hidden (no flash on reload) and stays hidden until the
 * password is entered. Printing and CSV exports are blocked while hidden.
 */

export const PRIVACY_SHORTCUT = "Ctrl + Shift + H";
/** Window events fired when figures are hidden or shown again (after the password). */
export const FIGURES_HIDDEN = "mkc:figures-hidden";
export const FIGURES_SHOWN = "mkc:figures-shown";

// What counts as sensitive: table figures (td.num), every tabular figure (.tnum), anything marked
// data-sensitive, phone links and charts. Anything inside [data-public] (paging, column picker) stays clear.
// [data-figure] is added while hidden to any other text that reads like money (see tagFigures).
const SENSITIVE = `:is(td.num, .tnum, [data-sensitive], [data-figure], a[href^="tel:"], .recharts-wrapper):not([data-public], [data-public] *)`;

// Safety net for figures nobody marked: comma-grouped amounts, 2-decimal values, 12.5M / 300K totals and
// percentages. Dates and times are removed first; links, headings, table headers, labels and buttons are
// left alone so names and controls stay readable.
const DATES = /\b\d{1,2}\s(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s\d{4}\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}:\d{2}\b/g;
const FIGURE = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+\.\d{2}\b|\b\d+(?:\.\d+)?\s?[KMB]\b|\d+(?:\.\d+)?\s?%/;
const SKIP = "[data-public], a, h1, h2, h3, th, label, legend, button, option, select, script, style, header";
// Already hidden by the CSS rules: never touched, so React's own markup stays as the server sent it.
const COVERED = "td.num, .tnum, [data-sensitive], .recharts-wrapper";

/** React marks each element it has taken over (hydrated or rendered) with an own "__reactFiber$…" property. */
const isReactOwned = (el: Element) => Object.keys(el).some((k) => k.startsWith("__reactFiber"));

function tagFigures(root: Element) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement;
    if (!el || el.hasAttribute("data-figure") || el.closest(SKIP) || el.closest(COVERED)) continue;
    // Server markup React hasn't hydrated yet is left for a later pass: changing it now causes hydration warnings.
    if (!isReactOwned(el)) continue;
    if (FIGURE.test((n.nodeValue ?? "").replace(DATES, ""))) el.setAttribute("data-figure", "");
  }
}

// Applies on screen and on paper: printing while hidden prints blurred figures.
const CSS = `
html[data-private] main ${SENSITIVE} {
  filter: blur(0.42em);
  transition: filter 120ms ease-out;
}
html[data-private] main a[href^="tel:"],
html[data-private] main a[href^="/api/export/"] { pointer-events: none; }
html[data-private] main a[href^="/api/export/"] { opacity: 0.45; }
@media (prefers-reduced-motion: reduce) {
  html[data-private] main ${SENSITIVE} { transition: none; }
}
`;

// ---------- state: hidden (mirrored on <html data-private>) and whether the password box is open ----------

type State = { hidden: boolean; asking: boolean };
const SERVER_HIDDEN: State = { hidden: true, asking: false };
const SERVER_SHOWN: State = { hidden: false, asking: false };
let state: State | null = null;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const snapshot = (): State => (state ??= { hidden: document.documentElement.hasAttribute("data-private"), asking: false });
function update(patch: Partial<State>) {
  const was = snapshot().hidden;
  state = { ...snapshot(), ...patch };
  document.documentElement.toggleAttribute("data-private", state.hidden);
  listeners.forEach((l) => l());
  // Parts that load figures themselves (the BusyPos briefing) drop them on hide and reload them on show.
  if (was !== state.hidden) window.dispatchEvent(new Event(state.hidden ? FIGURES_HIDDEN : FIGURES_SHOWN));
}

/**
 * `initial` (from the server) is used until the page is interactive, and wins again whenever it changes: signing out
 * and back in (for example straight into hidden figures, Settings > Security) doesn't reload the page, so the state
 * remembered from the previous session would otherwise be shown.
 */
function usePrivacy(initial: boolean): State {
  useEffect(() => {
    if (snapshot().hidden !== initial) update({ hidden: initial, asking: false });
  }, [initial]);
  return useSyncExternalStore(subscribe, snapshot, () => (initial ? SERVER_HIDDEN : SERVER_SHOWN));
}

/** Whether figures are hidden on this page right now. */
export const figuresAreHidden = () => snapshot().hidden;

/** Hide now; the server remembers, so a reload or another page stays hidden. */
export function hideFigures() {
  update({ hidden: true, asking: false });
  hideFiguresAction().catch(() => {
    /* still hidden on this page; the next hide or page load tries again */
  });
}

const askToShow = () => update({ asking: true });

/** Opens the password box that shows the figures again (for parts of a page that need them shown first). */
export const askToShowFigures = askToShow;

/**
 * Whether figures are hidden, for parts of a page that change with it. Only reads the state: keeping it in step
 * with the server is the app shell's job (PrivacyShortcut), so a page rendered a moment before a hide can't undo it.
 */
export function useFiguresHidden(initial: boolean): boolean {
  return useSyncExternalStore(
    subscribe,
    () => snapshot().hidden,
    () => initial,
  );
}

// ---------- password box ----------

function ShowDialog({ name, username }: { name: string; username: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") update({ asking: false });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div data-public className="no-print fixed inset-0 z-50 grid place-items-center bg-slate/55 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && update({ asking: false })}>
      <div role="dialog" aria-modal="true" aria-labelledby="show-figures-title" className="w-full max-w-sm rounded-2xl border border-rule bg-surface p-6 shadow-[0_24px_60px_-20px_rgba(23,32,27,0.5)]">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-slate text-coconut">
          <LockKeyhole size={20} aria-hidden />
        </span>
        <h2 id="show-figures-title" className="mt-4 font-display text-xl font-bold tracking-tight text-ink">
          Show hidden figures
        </h2>
        <p className="mt-1 text-sm text-ink-3">
          Enter the password for <span className="font-medium text-ink-2">{name}</span> ({username}) to show amounts, balances and charts again.
        </p>
        <form
          className="mt-5 flex flex-col gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const password = String(new FormData(e.currentTarget).get("password") ?? "");
            if (!password) {
              setError("Enter your password.");
              return;
            }
            setBusy(true);
            setError(null);
            try {
              const r = await showFiguresAction(password);
              if ("ok" in r) update({ hidden: false, asking: false });
              else if (r.signedOut) router.replace("/login");
              else setError(r.error);
            } catch {
              setError("Couldn't check the password. Check the connection and try again.");
            } finally {
              setBusy(false);
            }
          }}
        >
          <PasswordInput name="password" label="Your password" required autoFocus autoComplete="current-password" inputClassName="md:w-full" />
          {error && (
            <p role="alert" className="-mt-1 text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex items-center gap-2">
            <button type="submit" disabled={busy} className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-strong disabled:opacity-60 md:h-10">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Eye size={15} aria-hidden />} Show figures
            </button>
            <button type="button" onClick={() => update({ asking: false })} className="h-11 rounded-lg px-3 text-sm text-ink-3 hover:text-ink md:h-10">
              Keep hidden
            </button>
          </div>
        </form>
        <form action={logoutAction} className="mt-4 border-t border-rule pt-3 text-xs text-ink-3">
          Not {name}?{" "}
          <button type="submit" className="font-medium text-brand-strong hover:underline">
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}

/** Mounted once in the app shell: the shortcut, the blur rules, the "figures hidden" pill and the password box. */
export function PrivacyShortcut({ initial, user }: { initial: boolean; user: { name: string; username: string } }) {
  const { hidden, asking } = usePrivacy(initial);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.code === "KeyH") {
        e.preventDefault();
        const now = snapshot();
        if (!now.hidden) hideFigures();
        else if (!now.asking) askToShow();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // While hidden, tag money-like text in the page, and again whenever the page changes (navigation, paging).
  useEffect(() => {
    if (!hidden) return;
    const main = document.querySelector("main");
    if (!main) return;
    let frame = 0;
    let idle = 0;
    let idleCb = 0;
    const scan = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => tagFigures(main));
    };
    const watch = new MutationObserver(scan);
    // Hydration changes nothing the observer sees, so a few extra passes pick up parts React takes over late.
    let settle = 0;
    const begin = () => {
      scan();
      watch.observe(main, { childList: true, subtree: true, characterData: true });
      let passes = 0;
      settle = window.setInterval(() => {
        scan();
        if (++passes >= 10) window.clearInterval(settle);
      }, 600);
    };
    // The first pass waits until the page has loaded and the browser has nothing else to do, so React has finished
    // hydrating the server's markup (a big dashboard can take a while; changing it earlier causes hydration warnings).
    // Later changes are new client renders.
    const start = () => {
      idle = window.setTimeout(() => {
        if ("requestIdleCallback" in window) idleCb = window.requestIdleCallback(begin, { timeout: 2000 });
        else begin();
      }, 250);
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });
    return () => {
      window.removeEventListener("load", start);
      window.clearTimeout(idle);
      if (idleCb) window.cancelIdleCallback(idleCb);
      window.clearInterval(settle);
      watch.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [hidden]);

  return (
    <>
      <style>{CSS}</style>
      {hidden && !asking && (
        <div
          role="status"
          data-public
          className="no-print fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-full bg-slate py-1.5 pl-3.5 pr-1.5 text-sm text-white shadow-lg lg:bottom-5"
        >
          <EyeOff size={15} className="text-coconut" aria-hidden />
          <span className="whitespace-nowrap">Figures hidden</span>
          <kbd className="hidden whitespace-nowrap rounded border border-white/20 px-1.5 py-0.5 font-sans text-xs text-white/70 md:inline">{PRIVACY_SHORTCUT}</kbd>
          <button type="button" onClick={askToShow} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs font-semibold hover:bg-white/20">
            <LockKeyhole size={12} aria-hidden /> Show
          </button>
        </div>
      )}
      {asking && <ShowDialog name={user.name} username={user.username} />}
    </>
  );
}

/** Eye button for the header (desktop) or the phone top bar. Hiding is instant; showing asks for the password. */
export function PrivacyButton({ initial, variant }: { initial: boolean; variant: "header" | "phone" }) {
  const { hidden } = usePrivacy(initial);
  const label = hidden ? "Show figures" : "Hide figures";
  const Icon = hidden ? EyeOff : Eye;
  const onClick = () => (hidden ? askToShow() : hideFigures());
  if (variant === "phone") {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={hidden}
        aria-label={label}
        className={`grid h-10 w-10 place-items-center rounded-xl border transition-all active:scale-95 ${
          hidden
            ? "border-coconut/50 bg-coconut/20 text-coconut"
            : "border-white/12 bg-white/[0.08] text-white/90 hover:bg-white/15"
        }`}
      >
        <Icon size={18} strokeWidth={2} aria-hidden />
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={hidden}
      aria-keyshortcuts="Control+Shift+H"
      title={hidden ? `Show figures (needs your password)` : `Hide figures (${PRIVACY_SHORTCUT})`}
      className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-full border px-3 text-xs font-medium transition-colors ${
        hidden ? "border-slate bg-slate text-white hover:bg-slate-2" : "border-rule bg-surface text-ink-2 hover:border-brand hover:text-ink"
      }`}
    >
      {hidden ? <LockKeyhole size={13} className="text-coconut" aria-hidden /> : <Icon size={14} aria-hidden />}
      <span className="hidden xl:inline">{label}</span>
      <kbd className={`hidden rounded px-1 font-sans text-xs 2xl:inline ${hidden ? "bg-white/10 text-white/70" : "bg-sunken text-ink-3"}`}>Ctrl Shift H</kbd>
    </button>
  );
}
