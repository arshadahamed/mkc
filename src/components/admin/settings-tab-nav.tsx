"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import {
  BellRing,
  Building2,
  FlaskConical,
  Gauge,
  LayoutDashboard,
  Megaphone,
  MessageSquareText,
  Palette,
  ShieldCheck,
  Sparkles,
  Tags,
  Target,
  Wrench,
} from "lucide-react";

export type SettingsTabItem = {
  key: string;
  label: string;
  note: string;
};

const ICONS = {
  business: Building2,
  branding: Palette,
  defaults: LayoutDashboard,
  pricing: Tags,
  targets: Target,
  alerts: BellRing,
  sms: MessageSquareText,
  notices: Megaphone,
  ai: Sparkles,
  performance: Gauge,
  security: ShieldCheck,
  maintenance: Wrench,
  demo: FlaskConical,
} as const;

/**
 * Responsive Settings navigation rail:
 * - On phones/tablets (< lg): horizontally scrollable snap strip that automatically scrolls
 *   the active tab into view so deep tabs (AI, Security, Maintenance) are never hidden off-screen.
 * - On desktop (lg+): sticky vertical studio rail with descriptions.
 */
export function SettingsTabNav({
  tabs,
  activeKey,
  liveSalesEnabled,
  negativeStockEnabled = false,
  smsEnabled = false,
  activeNotices,
  maintenanceModeEnabled = false,
  demoModeActive = false,
  pendingDemoRequests = 0,
}: {
  tabs: readonly SettingsTabItem[];
  activeKey: string;
  liveSalesEnabled: boolean;
  negativeStockEnabled?: boolean;
  smsEnabled?: boolean;
  activeNotices: number;
  maintenanceModeEnabled?: boolean;
  demoModeActive?: boolean;
  pendingDemoRequests?: number;
}) {
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    // Only horizontal-scroll on compact viewports where overflow-x is active.
    if (nav.scrollWidth <= nav.clientWidth + 4) return;
    const current = nav.querySelector<HTMLElement>('[aria-current="page"]');
    current?.scrollIntoView({ inline: "center", block: "nearest", behavior: "instant" });
  }, [activeKey]);

  return (
    <aside className="no-print min-w-0 max-w-full xl:sticky xl:top-20 xl:self-start">
      <nav
        ref={navRef}
        aria-label="Settings sections"
        className="set-nav-shell -mx-4 flex snap-x snap-mandatory gap-1.5 overflow-x-auto rounded-none border-x-0 px-4 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:rounded-2xl sm:border-x sm:px-2 xl:flex-col xl:gap-1 xl:overflow-visible"
      >
        {tabs.map((t) => {
          const on = t.key === activeKey;
          const Icon = ICONS[t.key as keyof typeof ICONS] ?? Wrench;
          return (
            <Link
              key={t.key}
              href={`/admin/settings?tab=${t.key}`}
              aria-current={on ? "page" : undefined}
              className={`group flex shrink-0 snap-center items-center gap-2.5 rounded-xl border px-3 py-2 text-sm transition-all xl:gap-3 ${
                on
                  ? "border-brand/35 bg-brand-soft/65 font-semibold text-brand-strong shadow-[inset_3px_0_0_var(--color-brand)]"
                  : "border-transparent text-ink-2 hover:bg-canvas hover:text-ink"
              }`}
            >
              <span
                className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors ${
                  on ? "bg-brand text-white shadow-xs" : "bg-sunken/85 text-ink-3 group-hover:bg-surface group-hover:text-ink"
                }`}
              >
                <Icon size={15} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2 whitespace-nowrap leading-tight">
                  <span>{t.label}</span>
                  {t.key === "alerts" && (liveSalesEnabled || negativeStockEnabled) && (
                    <span className="flex shrink-0 items-center gap-1" aria-hidden>
                      {liveSalesEnabled && (
                        <span className="size-2 rounded-full bg-brand" title="Live sales notifications on" />
                      )}
                      {negativeStockEnabled && (
                        <span className="size-2 rounded-full bg-danger" title="Negative stock sale alerts on" />
                      )}
                    </span>
                  )}
                  {t.key === "sms" && smsEnabled && (
                    <span className="size-2 shrink-0 rounded-full bg-brand" title="Automatic Text.lk SMS notifications on" aria-hidden />
                  )}
                  {t.key === "notices" && activeNotices > 0 && (
                    <span className="tnum rounded-full bg-coconut-soft px-1.5 py-0.5 text-[0.65rem] font-bold text-coconut-ink">
                      {activeNotices}
                    </span>
                  )}
                  {t.key === "maintenance" && maintenanceModeEnabled && (
                    <span className="rounded-full bg-danger px-1.5 py-0.5 text-[0.6rem] font-bold uppercase tracking-wider text-white">
                      ON
                    </span>
                  )}
                  {t.key === "demo" && (
                    <span className="flex shrink-0 items-center gap-1">
                      {pendingDemoRequests > 0 ? (
                        <span className="tnum rounded-full bg-coconut px-1.5 py-0.5 text-[0.65rem] font-bold text-white">
                          {pendingDemoRequests}
                        </span>
                      ) : (
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[0.58rem] font-bold uppercase tracking-wider ${
                            demoModeActive ? "bg-brand-soft text-brand-strong" : "bg-sunken text-ink-3"
                          }`}
                        >
                          {demoModeActive ? "ON" : "OFF"}
                        </span>
                      )}
                    </span>
                  )}
                </span>
                <span className={`mt-0.5 hidden truncate text-[0.72rem] font-normal xl:block ${on ? "text-brand-strong/80" : "text-ink-3"}`}>
                  {t.note}
                </span>
              </span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
