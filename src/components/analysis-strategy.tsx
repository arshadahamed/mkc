"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  CircleAlert,
  Compass,
  Flame,
  Percent,
  ShieldCheck,
  TrendingUp,
  Wallet,
} from "lucide-react";
import type { StrategicRecommendation, StrategyCategory, StrategyPriority } from "@/lib/analysis";

const CATEGORIES: { key: "all" | StrategyCategory; label: string; Icon: typeof Compass }[] = [
  { key: "all", label: "All priorities", Icon: Compass },
  { key: "margin", label: "Margin & pricing", Icon: Percent },
  { key: "cash", label: "Cash & credit", Icon: Wallet },
  { key: "inventory", label: "Inventory", Icon: Boxes },
  { key: "growth", label: "Growth & ops", Icon: TrendingUp },
];

const PRIORITY_META: Record<
  StrategyPriority,
  {
    badge: string;
    pillCls: string;
    borderCls: string;
    barColor: string;
    Icon: typeof CircleAlert;
  }
> = {
  critical: {
    badge: "P1 Critical",
    pillCls: "bg-danger-soft text-danger border border-danger/25",
    borderCls: "border-danger/30 hover:border-danger/55",
    barColor: "var(--color-danger)",
    Icon: CircleAlert,
  },
  high: {
    badge: "P2 High impact",
    pillCls: "bg-coconut-soft text-coconut-ink border border-coconut/30",
    borderCls: "border-coconut/35 hover:border-coconut/60",
    barColor: "var(--color-coconut)",
    Icon: Flame,
  },
  opportunity: {
    badge: "P3 Growth lever",
    pillCls: "bg-brand-soft text-brand-strong border border-brand/25",
    borderCls: "border-brand/25 hover:border-brand/50",
    barColor: "var(--color-brand)",
    Icon: TrendingUp,
  },
  protect: {
    badge: "Protect & scale",
    pillCls: "bg-credit-soft text-credit border border-credit/25",
    borderCls: "border-credit/25 hover:border-credit/50",
    barColor: "var(--color-credit)",
    Icon: ShieldCheck,
  },
};

export function StrategicPlaybook({ items }: { items: StrategicRecommendation[] }) {
  const [filter, setFilter] = useState<"all" | StrategyCategory>("all");

  const visible = filter === "all" ? items : items.filter((i) => i.category === filter);
  const countOf = (k: "all" | StrategyCategory) => (k === "all" ? items.length : items.filter((i) => i.category === k).length);

  if (!items.length) {
    return (
      <div className="rounded-2xl border border-rule bg-surface p-6 text-center text-sm text-ink-3">
        Not enough trading activity in this period to build strategic recommendations. Select a wider date range.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Category filter bar */}
      <div className="no-print flex flex-wrap items-center gap-1.5">
        {CATEGORIES.map(({ key, label, Icon }) => {
          const count = countOf(key);
          if (key !== "all" && count === 0) return null;
          const active = filter === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              aria-pressed={active}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all lg:min-h-8 ${
                active
                  ? "border-slate bg-slate text-white shadow-xs dark:border-brand dark:bg-brand"
                  : "border-rule bg-surface text-ink-2 hover:border-brand/45 hover:text-ink"
              }`}
            >
              <Icon size={13} aria-hidden />
              <span>{label}</span>
              <span
                data-public
                className={`tnum rounded-full px-1.5 py-px text-[0.65rem] font-bold ${
                  active ? "bg-white/20 text-white" : "bg-sunken text-ink-3"
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Playbook cards */}
      <div className="grid gap-3.5 xl:grid-cols-2">
        {visible.map((rec) => {
          const pm = PRIORITY_META[rec.priority];
          const isExternalRoute = rec.href.startsWith("/");
          const ctaCls =
            "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-rule bg-canvas px-3 py-1.5 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:bg-brand-soft/50 hover:text-brand-strong lg:min-h-8";

          return (
            <article
              key={rec.id}
              className={`relative flex min-w-0 flex-col justify-between overflow-hidden rounded-2xl border bg-surface p-4 pl-5 shadow-2xs transition-colors sm:p-5 sm:pl-6 ${pm.borderCls}`}
            >
              {/* Priority left accent bar */}
              <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: pm.barColor }} />

              <div className="min-w-0">
                {/* Badges row */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.66rem] font-bold uppercase tracking-wider ${pm.pillCls}`}>
                      <pm.Icon size={11} aria-hidden />
                      {pm.badge}
                    </span>
                    <span className="rounded-full border border-rule bg-sunken/70 px-2 py-0.5 text-[0.68rem] font-semibold text-ink-2">
                      {rec.pillar}
                    </span>
                  </div>
                  {rec.impactLabel && (
                    <span
                      data-sensitive
                      className={`tnum inline-flex items-center rounded-full px-2.5 py-0.5 text-[0.7rem] font-bold ${
                        rec.impactKind === "profit"
                          ? "bg-brand-soft text-brand-strong"
                          : rec.impactKind === "cash"
                            ? "bg-credit-soft text-credit"
                            : rec.impactKind === "risk"
                              ? "bg-danger-soft text-danger"
                              : "bg-coconut-soft text-coconut-ink"
                      }`}
                    >
                      {rec.impactLabel}
                    </span>
                  )}
                </div>

                {/* Title & evidence metric */}
                <h3 className="mt-2.5 font-display text-[0.98rem] font-bold leading-snug text-ink">{rec.title}</h3>
                <div
                  data-sensitive
                  className="tnum mt-1.5 inline-block max-w-full rounded-lg border border-rule/80 bg-canvas/80 px-2.5 py-1 text-[0.72rem] font-medium text-ink-2"
                >
                  {rec.metric}
                </div>

                {/* Specialist diagnosis */}
                <p data-sensitive className="mt-2.5 text-[0.8125rem] leading-relaxed text-ink-2">
                  {rec.diagnosis}
                </p>

                {/* Recommended tactical actions */}
                <div className="mt-3 rounded-xl border border-rule/75 bg-canvas/55 p-3">
                  <div className="mb-1.5 text-[0.67rem] font-bold uppercase tracking-wider text-ink-3">
                    Recommended manager actions
                  </div>
                  <ul className="space-y-1.5">
                    {rec.actions.map((step, idx) => (
                      <li key={idx} data-sensitive className="flex items-start gap-2 text-xs leading-relaxed text-ink">
                        <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-brand-strong" aria-hidden />
                        <span className="min-w-0 flex-1">{step}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Footer CTA */}
              <div className="no-print mt-3.5 flex items-center justify-end border-t border-rule/70 pt-3">
                {isExternalRoute ? (
                  <Link href={rec.href} className={ctaCls}>
                    {rec.ctaLabel}
                    <ArrowUpRight size={13} aria-hidden />
                  </Link>
                ) : (
                  <a href={rec.href} className={ctaCls}>
                    {rec.ctaLabel}
                    <ArrowUpRight size={13} aria-hidden />
                  </a>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
