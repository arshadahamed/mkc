"use client";

import { useEffect, useState } from "react";
import { Calendar, CheckCircle2, GitCommitHorizontal, Sparkles, Tag, X } from "lucide-react";
import { APP_VERSION, RELEASE_HISTORY } from "@/lib/version";

/**
 * Persistent site footer displayed across every authenticated screen,
 * sign-in/setup page, and standalone 404 screen (hidden on paper printouts).
 *
 * Displays SemVer release metadata baked from package.json + build commit.
 * Unauthenticated auth/404 screens show only the clean semantic version label;
 * authenticated screens include an interactive release-info modal.
 */
export function SiteFooter({
  note,
  variant = "app",
}: {
  note?: string | null;
  variant?: "app" | "auth" | "standalone";
}) {
  const [infoOpen, setInfoOpen] = useState(false);

  useEffect(() => {
    if (!infoOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setInfoOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [infoOpen]);

  const credit = (
    <span className="leading-relaxed">
      MKC Trade Center POS System 2026 - Designed By{" "}
      <a
        href="https://arshadahamed.com"
        target="_blank"
        rel="noopener noreferrer"
        className="font-semibold text-ink-2 underline-offset-2 transition-colors hover:text-brand-strong hover:underline"
      >
        ArshaD AhameD
      </a>
    </span>
  );

  if (variant === "auth") {
    return (
      <footer className="auth-reveal no-print relative mt-6 flex max-w-md flex-col items-center gap-1.5 px-4 text-center text-xs text-ink-3">
        <p>{credit}</p>
        <span
          data-public
          className="tnum inline-flex items-center gap-1.5 rounded-full border border-rule/80 bg-surface/80 px-2.5 py-0.5 font-mono text-[0.68rem] font-medium text-ink-3 backdrop-blur-xs"
        >
          <span className="size-1.5 rounded-full bg-brand" aria-hidden />
          {APP_VERSION.label}
        </span>
      </footer>
    );
  }

  if (variant === "standalone") {
    return (
      <footer className="no-print relative flex flex-col items-center gap-1.5 px-4 pb-6 text-center text-xs text-ink-3">
        {note && <p>{note}</p>}
        <p>{credit}</p>
        <span
          data-public
          className="tnum inline-flex items-center gap-1.5 rounded-full border border-rule/80 bg-surface/80 px-2.5 py-0.5 font-mono text-[0.68rem] font-medium text-ink-3"
        >
          <span className="size-1.5 rounded-full bg-brand" aria-hidden />
          {APP_VERSION.label}
        </span>
      </footer>
    );
  }

  return (
    <>
      <footer className="no-print mt-10 border-t border-rule pt-4 text-xs text-ink-3">
        {note && <p className="mb-2 text-center sm:text-left">{note}</p>}
        <div className="flex flex-col items-center justify-between gap-2.5 text-center sm:flex-row sm:text-left">
          <p>{credit}</p>
          <button
            type="button"
            data-public
            onClick={() => setInfoOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={infoOpen}
            title={`MKC POS ${APP_VERSION.full} · ${APP_VERSION.channel} · Built ${APP_VERSION.buildDate} — click for release notes`}
            className="tnum group inline-flex shrink-0 items-center gap-1.5 rounded-full border border-rule bg-surface/85 px-2.5 py-1 font-mono text-[0.69rem] font-medium text-ink-2 transition-colors hover:border-brand/50 hover:bg-brand-soft/40 hover:text-brand-strong"
          >
            <span
              className={`size-1.5 shrink-0 rounded-full ${
                APP_VERSION.channel === "Production" ? "bg-brand" : "bg-coconut"
              }`}
              aria-hidden
            />
            <span className="font-semibold">{APP_VERSION.label}</span>
            {APP_VERSION.build && (
              <>
                <span aria-hidden className="text-ink-3/50">·</span>
                <span className="text-ink-3 group-hover:text-brand-strong/80">{APP_VERSION.build}</span>
              </>
            )}
            <span aria-hidden className="hidden text-ink-3/50 md:inline">·</span>
            <span className="hidden font-sans text-[0.68rem] text-ink-3 md:inline">{APP_VERSION.channel}</span>
          </button>
        </div>
      </footer>

      {infoOpen && (
        <div
          data-public
          role="dialog"
          aria-modal="true"
          aria-labelledby="app-version-title"
          className="no-print fixed inset-0 z-50 flex items-end justify-center bg-slate/55 p-3 backdrop-blur-xs sm:items-center sm:p-4"
          onMouseDown={(e) => e.target === e.currentTarget && setInfoOpen(false)}
        >
          <div className="flex max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-rule bg-surface shadow-[0_24px_64px_-16px_rgba(10,20,18,0.48)]">
            {/* Header */}
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-rule bg-canvas/70 px-5 py-4">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-brand/25 bg-brand-soft/70 px-2.5 py-0.5 text-[0.68rem] font-semibold uppercase tracking-wider text-brand-strong">
                  <Sparkles size={11} aria-hidden />
                  System Version
                </div>
                <h2 id="app-version-title" className="mt-1.5 font-display text-lg font-bold leading-tight text-ink">
                  MKC Trade Center POS System
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setInfoOpen(false)}
                aria-label="Close version information"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-rule bg-surface text-ink-2 transition-colors hover:border-brand/40 hover:text-ink"
              >
                <X size={16} aria-hidden />
              </button>
            </div>

            {/* Build Metadata Strip */}
            <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-rule px-5 py-3 sm:grid-cols-4">
              <div className="rounded-xl border border-rule/80 bg-canvas/60 px-3 py-2">
                <div className="flex items-center gap-1 text-[0.66rem] font-medium uppercase tracking-wider text-ink-3">
                  <Tag size={10} aria-hidden /> Release
                </div>
                <div className="tnum mt-0.5 font-mono text-sm font-bold text-ink">{APP_VERSION.label}</div>
              </div>
              <div className="rounded-xl border border-rule/80 bg-canvas/60 px-3 py-2">
                <div className="flex items-center gap-1 text-[0.66rem] font-medium uppercase tracking-wider text-ink-3">
                  <GitCommitHorizontal size={11} aria-hidden /> Build
                </div>
                <div className="tnum mt-0.5 truncate font-mono text-sm font-semibold text-ink">
                  {APP_VERSION.build ?? "release"}
                </div>
              </div>
              <div className="rounded-xl border border-rule/80 bg-canvas/60 px-3 py-2">
                <div className="flex items-center gap-1 text-[0.66rem] font-medium uppercase tracking-wider text-ink-3">
                  <Calendar size={10} aria-hidden /> Built
                </div>
                <div className="tnum mt-0.5 font-mono text-xs font-semibold text-ink">{APP_VERSION.buildDate}</div>
              </div>
              <div className="rounded-xl border border-rule/80 bg-canvas/60 px-3 py-2">
                <div className="text-[0.66rem] font-medium uppercase tracking-wider text-ink-3">Channel</div>
                <div className="mt-0.5 inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <span
                    className={`size-2 rounded-full ${
                      APP_VERSION.channel === "Production" ? "bg-brand" : "bg-coconut"
                    }`}
                    aria-hidden
                  />
                  {APP_VERSION.channel}
                </div>
              </div>
            </div>

            {/* Release History */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {RELEASE_HISTORY.map((rel, idx) => (
                <section key={rel.version} className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`tnum inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[0.7rem] font-bold ${
                        idx === 0
                          ? "bg-brand text-white"
                          : "border border-rule bg-sunken text-ink-2"
                      }`}
                    >
                      v{rel.version}
                    </span>
                    <span className="font-display text-sm font-semibold text-ink">{rel.title}</span>
                    <span className="tnum ml-auto text-[0.7rem] text-ink-3">{rel.date}</span>
                  </div>
                  <ul className="space-y-1 pl-1 text-xs leading-relaxed text-ink-2">
                    {rel.highlights.map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-brand-strong" aria-hidden />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            {/* Modal Footer */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-rule bg-canvas/65 px-5 py-3 text-xs text-ink-3">
              <p>{credit}</p>
              <span className="font-mono text-[0.68rem]">SemVer 2.0.0</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
