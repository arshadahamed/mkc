"use client";

import { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  Boxes,
  CalendarRange,
  Compass,
  Layers,
  Package,
  Percent,
  ShoppingBasket,
  Sparkles,
  Truck,
  Users,
  Wallet,
} from "lucide-react";

export interface AnalysisNavItem {
  id: string;
  label: string;
  badge?: number;
  badgeTone?: "danger" | "amber" | "brand";
}

const ICONS = {
  strategy: Compass,
  findings: Sparkles,
  summary: BarChart3,
  channels: Layers,
  products: Package,
  basket: ShoppingBasket,
  suppliers: Truck,
  discounts: Percent,
  customers: Users,
  owed: Wallet,
  stock: Boxes,
  seasons: CalendarRange,
} as const;

/**
 * Sticky frosted-glass section ribbon with live IntersectionObserver scroll-spy
 * and automatic horizontal pill centering on mobile viewports.
 */
export function AnalysisSectionNav({ items }: { items: AnalysisNavItem[] }) {
  const [activeId, setActiveId] = useState(items[0]?.id ?? "findings");
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const ids = items.map((i) => i.id);
    const elements = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (!elements.length) return;

    const visible = new Map<string, number>();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.set(entry.target.id, entry.boundingClientRect.top);
          else visible.delete(entry.target.id);
        }
        if (visible.size > 0) {
          // Pick the visible section closest to the sticky header line (~120px from top).
          const best = [...visible.entries()].sort((a, b) => Math.abs(a[1] - 120) - Math.abs(b[1] - 120))[0];
          if (best) setActiveId(best[0]);
        }
      },
      { rootMargin: "-15% 0px -65% 0px", threshold: [0, 0.1, 0.35] },
    );

    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [items]);

  // Keep the active pill smoothly centered on horizontally scrollable mobile bars.
  useEffect(() => {
    const nav = navRef.current;
    if (!nav || nav.scrollWidth <= nav.clientWidth + 4) return;
    const pill = nav.querySelector<HTMLElement>(`[data-sec="${activeId}"]`);
    pill?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
  }, [activeId]);

  return (
    <nav
      ref={navRef}
      aria-label="Parts of the analysis"
      className="no-print anl-jump-bar sticky top-14 z-20 -mx-4 mb-5 overflow-x-auto px-4 py-2 sm:mx-0 sm:rounded-2xl sm:px-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <ul className="flex items-center gap-1.5">
        {items.map((item) => {
          const Icon = ICONS[item.id as keyof typeof ICONS] ?? BarChart3;
          const active = activeId === item.id;
          return (
            <li key={item.id} className="shrink-0">
              <a
                href={`#${item.id}`}
                data-sec={item.id}
                data-active={active ? "true" : undefined}
                onClick={() => setActiveId(item.id)}
                className="anl-jump-pill"
              >
                <Icon size={13} className="shrink-0 opacity-85" aria-hidden />
                <span>{item.label}</span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    data-public
                    className={`tnum rounded-full px-1.5 py-px text-[0.64rem] font-bold leading-tight ${
                      active
                        ? "bg-white/20 text-white"
                        : item.badgeTone === "danger"
                          ? "bg-danger-soft text-danger"
                          : item.badgeTone === "amber"
                            ? "bg-coconut-soft text-coconut-ink"
                            : "bg-brand-soft text-brand-strong"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
