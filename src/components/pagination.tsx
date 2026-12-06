import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { hrefWith } from "@/lib/url";
import type { SearchParams } from "@/lib/queries/common";
import { int } from "@/lib/format";

/**
 * Page numbers to show: always the first and last page and a window around the current one. Gaps become
 * "gap" (an ellipsis), except a gap of exactly one page, which shows that page instead.
 */
export function pageWindow(page: number, pages: number, around = 2): (number | "gap")[] {
  const keep = new Set([1, pages]);
  for (let p = page - around; p <= page + around; p++) if (p >= 1 && p <= pages) keep.add(p);
  const sorted = [...keep].sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (prev !== undefined && p - prev === 2) out.push(prev + 1);
    else if (prev !== undefined && p - prev > 2) out.push("gap");
    out.push(p);
  });
  return out;
}

// One joined strip of square cells, like the page strip under a printed ledger.
const cell = "tnum inline-flex h-9 min-w-9 items-center justify-center border-r border-rule px-2.5 text-[0.8125rem] last:border-r-0";
const live = `${cell} text-ink-2 hover:bg-brand-soft/60 hover:text-ink focus-visible:relative focus-visible:z-10 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-brand-soft`;
const dead = `${cell} cursor-default text-ink-3/50`;
const phoneBtn = "inline-flex h-11 flex-1 items-center justify-center gap-1 rounded-lg border border-rule bg-surface px-3 text-sm font-medium";

function Step({ href, label, rel, children }: { href: string | null; label: string; rel?: string; children: ReactNode }) {
  return href ? (
    <Link href={href} aria-label={label} rel={rel} className={live} prefetch={false}>
      {children}
    </Link>
  ) : (
    <span aria-hidden className={dead}>
      {children}
    </span>
  );
}

/**
 * Classic numbered paging: First, Previous, 1 … 4 5 [6] 7 8 … 19, Next, Last, and "Go to page" on long
 * lists. Phones get large Previous / Next buttons around "Page 6 of 19". Stays readable in private view.
 */
export function Pagination({ base, sp, page, pageSize, total }: { base: string; sp: SearchParams; page: number; pageSize: number; total: number }) {
  if (total === 0) return null;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const from = Math.min(total, (current - 1) * pageSize + 1);
  const to = Math.min(total, current * pageSize);
  const href = (p: number) => (p >= 1 && p <= pages && p !== current ? hrefWith(base, sp, { page: p === 1 ? null : p }) : null);
  const keep = Object.entries(sp).filter(([k, v]) => k !== "page" && v !== undefined && v !== "");
  const prev = href(current - 1);
  const next = href(current + 1);
  const strip = pageWindow(current, pages);
  // "Go to page" only when the strip skips pages.
  const canJump = strip.includes("gap");

  return (
    <nav data-public className="no-print border-t border-rule px-4 py-3 text-xs text-ink-3" aria-label="Pages">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <span className="text-center md:text-left">
          Showing{" "}
          <span className="tnum font-medium text-ink-2">
            {int(from)}–{int(to)}
          </span>{" "}
          of <span className="tnum font-medium text-ink-2">{int(total)}</span>
        </span>

        {pages > 1 && (
          <>
            {/* Phones: big targets and where you are. */}
            <div className="flex items-center gap-2 sm:hidden">
              {prev ? (
                <Link href={prev} rel="prev" className={phoneBtn}>
                  <ChevronLeft size={16} /> Previous
                </Link>
              ) : (
                <span aria-disabled className={`${phoneBtn} opacity-40`}>
                  <ChevronLeft size={16} /> Previous
                </span>
              )}
              <span className="tnum shrink-0 px-1 text-center text-sm text-ink-2">
                Page <b className="text-ink">{current}</b> of {pages}
              </span>
              {next ? (
                <Link href={next} rel="next" className={phoneBtn}>
                  Next <ChevronRight size={16} />
                </Link>
              ) : (
                <span aria-disabled className={`${phoneBtn} opacity-40`}>
                  Next <ChevronRight size={16} />
                </span>
              )}
            </div>

            {/* Tablets and up: the numbered strip. */}
            <div className="hidden flex-wrap items-center justify-center gap-3 sm:flex md:justify-end">
              <div className="inline-flex overflow-hidden rounded-lg border border-rule bg-surface shadow-[0_1px_0_rgba(23,32,27,0.04)]">
                <Step href={href(1)} label="First page">
                  <ChevronsLeft size={15} />
                </Step>
                <Step href={prev} label="Previous page" rel="prev">
                  <ChevronLeft size={15} />
                  <span className="ml-0.5 hidden lg:inline">Prev</span>
                </Step>
                {strip.map((p, i) =>
                  p === "gap" ? (
                    <span key={`gap-${i}`} aria-hidden className={`${cell} text-ink-3`}>
                      …
                    </span>
                  ) : p === current ? (
                    <span key={p} aria-current="page" className={`${cell} bg-brand font-semibold text-white`}>
                      {p}
                    </span>
                  ) : (
                    <Link key={p} href={href(p)!} aria-label={`Page ${p}`} className={live} prefetch={false}>
                      {p}
                    </Link>
                  ),
                )}
                <Step href={next} label="Next page" rel="next">
                  <span className="mr-0.5 hidden lg:inline">Next</span>
                  <ChevronRight size={15} />
                </Step>
                <Step href={href(pages)} label="Last page">
                  <ChevronsRight size={15} />
                </Step>
              </div>
              {canJump && (
                <form action={base} method="get" className="flex items-center gap-1.5">
                  {keep.map(([k, v]) => (
                    <input key={k} type="hidden" name={k} value={Array.isArray(v) ? v[0] : v} />
                  ))}
                  <label className="flex items-center gap-1.5 whitespace-nowrap">
                    Go to page
                    <input
                      name="page"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={pages}
                      required
                      placeholder={String(current)}
                      className="tnum h-9 w-16 rounded-lg border border-rule bg-surface px-2 text-center text-[0.8125rem] text-ink focus:border-brand focus:outline-none focus:ring-3 focus:ring-brand-soft"
                    />
                  </label>
                  <button type="submit" className="h-9 rounded-lg border border-rule bg-surface px-3 text-[0.8125rem] font-medium text-ink-2 hover:border-brand hover:text-ink">
                    Go
                  </button>
                </form>
              )}
            </div>
          </>
        )}
      </div>
    </nav>
  );
}
