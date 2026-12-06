import Link from "next/link";
import type { CSSProperties } from "react";
import { LogIn, Search } from "lucide-react";
import { canAccess, type SessionUser } from "@/lib/auth/session";
import type { BrandView } from "@/lib/branding";
import type { ModuleKey } from "@/lib/store";
import { BrandMark } from "@/components/brand-mark";
import { BackButton, RequestedPath } from "@/components/not-found-bits";
import { SiteFooter } from "@/components/site-footer";

/**
 * The "not found" screen: a shop bill that came back empty, stamped NOT FOUND, beside plain ways back.
 * "full" is the stand-alone page (unknown addresses); "shell" sits inside the app's menu when a record
 * (a customer, bill or item) no longer exists.
 */

const SCREENS: { module: ModuleKey; href: string; label: string }[] = [
  { module: "customers", href: "/customers", label: "Customers" },
  { module: "pricelist", href: "/price-list", label: "Price list" },
  { module: "pricelist", href: "/price-monitor", label: "Price monitor" },
  { module: "dashboard", href: "/dashboard", label: "Dashboard" },
  { module: "sales", href: "/sales", label: "Sales invoices" },
  { module: "items", href: "/items", label: "Items & stock" },
  { module: "accounts", href: "/accounts", label: "Accounts & ledgers" },
  { module: "reports", href: "/reports/customer-discounts", label: "Discounts" },
];

const PAPER = "var(--receipt-paper, #fffdf8)";
const TOOTH = 9; // depth of the torn edge, px

// Torn bottom edge: the paper is masked into small teeth; a drop-shadow on the wrapper follows them.
const torn: CSSProperties = {
  background: PAPER,
  WebkitMask: `conic-gradient(from -45deg at 50% 100%, #000 90deg, #0000 0) 0 100% / 16px ${TOOTH}px repeat-x, linear-gradient(#000 0 0) 0 0 / 100% calc(100% - ${TOOTH - 1}px) no-repeat`,
  mask: `conic-gradient(from -45deg at 50% 100%, #000 90deg, #0000 0) 0 100% / 16px ${TOOTH}px repeat-x, linear-gradient(#000 0 0) 0 0 / 100% calc(100% - ${TOOTH - 1}px) no-repeat`,
  paddingBottom: TOOTH + 18,
};

// A printed barcode: uneven bars from one repeating pattern.
const barcode: CSSProperties = {
  height: 34,
  background:
    "repeating-linear-gradient(90deg, var(--color-ink) 0 2px, transparent 2px 4px, var(--color-ink) 4px 5px, transparent 5px 8px, var(--color-ink) 8px 11px, transparent 11px 12px, var(--color-ink) 12px 13px, transparent 13px 17px)",
};

// The shop's own day (server clock), not UTC: just after midnight in Sri Lanka is still yesterday in UTC.
const todayText = () => new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

function Furrows() {
  // The paddy-field rows from the sign-in page, faint in the corner.
  return (
    <svg aria-hidden className="pointer-events-none absolute -bottom-24 -right-16 h-80 w-[40rem] text-brand/10" viewBox="0 0 560 320" preserveAspectRatio="none">
      {Array.from({ length: 14 }).map((_, i) => (
        <path key={i} d={`M0 ${320 - i * 22} Q 280 ${250 - i * 22} 560 ${300 - i * 24}`} fill="none" stroke="currentColor" strokeWidth={i % 4 === 0 ? 3 : 1.25} />
      ))}
    </svg>
  );
}

function Line({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${strong ? "text-[0.95rem] font-bold text-ink" : ""}`}>
      <span>{label}</span>
      <span className="tnum min-w-0 text-right">{value}</span>
    </div>
  );
}

function Receipt({ brand }: { brand: BrandView }) {
  const rule = "my-3 border-t border-dashed border-ink/25";
  return (
    <figure className="relative mx-auto w-full max-w-[15.5rem] rotate-[-2.5deg] sm:max-w-[19.5rem] lg:max-w-[21.5rem] [filter:drop-shadow(0_22px_28px_rgba(23,32,27,0.16))_drop-shadow(0_2px_3px_rgba(23,32,27,0.08))] motion-safe:transition-transform motion-safe:duration-300 motion-safe:hover:rotate-[-1deg]">
      <div style={torn} className="px-5 pt-5 text-[0.75rem] leading-relaxed text-ink-2 sm:px-6 sm:pt-6 sm:text-[0.8125rem]">
        <div className="flex flex-col items-center gap-2 text-center">
          <BrandMark logo={brand.logo} size={34} rounded="rounded-lg" speed={0.4} />
          <div>
            <div className="font-display text-base font-bold leading-tight text-ink">{brand.company}</div>
            <div className="text-xs text-ink-3">{brand.system}</div>
          </div>
        </div>
        <div className={rule} />
        <Line label="Bill no." value="404" />
        <Line label="Date" value={todayText()} />
        <div className={rule} />
        <div className="text-xs text-ink-3">Page asked for</div>
        <div className="font-medium text-ink">
          <RequestedPath />
        </div>
        <div className="mt-2 flex items-baseline justify-between gap-4 text-xs text-ink-3">
          <span>Found in BUSY</span>
          <span className="tnum">0</span>
        </div>
        <div className={rule} />
        <Line label="Total" value="Nothing" strong />
        {/* The stamp sits in its own band so it never covers a line of the bill. */}
        <div aria-hidden className="relative flex justify-center pb-5 pt-4">
          <span className="rotate-[-9deg] rounded-md border-[3px] border-coconut/85 px-3 py-0.5 font-display text-xl font-extrabold uppercase tracking-[0.16em] text-coconut/90 mix-blend-multiply dark:mix-blend-normal">
            Not found
          </span>
        </div>
        <p className="text-center text-xs text-ink-3">Nothing was changed in BUSY.</p>
        <div className="mx-auto mt-3 w-4/5" style={barcode} aria-hidden />
        <p aria-hidden="true" className="tnum mt-1 text-center text-[0.65rem] tracking-[0.3em] text-ink-3">0000 0404</p>
      </div>
      <figcaption className="sr-only">A shop bill numbered 404, stamped not found.</figcaption>
    </figure>
  );
}

export function NotFoundView({ brand, user, variant }: { brand: BrandView; user: SessionUser | null; variant: "full" | "shell" }) {
  const screens = user ? SCREENS.filter((s) => canAccess(user, s.module)) : [];
  const home = screens[0] ?? (user ? { href: "/account", label: "My account" } : null);
  const primary = "inline-flex h-12 items-center justify-center gap-2 rounded-lg bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-strong md:h-11";
  const secondary = "inline-flex h-12 items-center justify-center gap-2 rounded-lg border border-rule bg-surface px-5 text-sm font-medium text-ink-2 hover:border-brand hover:text-ink md:h-11";

  const body = (
    <div className={`relative mx-auto grid w-full max-w-6xl items-center gap-10 lg:grid-cols-[1.15fr_0.85fr] lg:gap-16 ${variant === "full" ? "min-h-screen px-6 py-12 sm:px-10" : "py-4 lg:py-10"}`}>
      <section className="max-w-xl">
        {variant === "full" && (
          <Link href="/dashboard" className="brand-nav-shell relative mb-10 inline-flex items-center gap-2.5 overflow-hidden rounded-xl py-1 pr-3 font-display text-base font-bold text-ink lg:mb-14">
            <BrandMark logo={brand.logo} size={36} rounded="rounded-lg" svgId="nav-brand-svg" navTarget />
            {brand.full}
          </Link>
        )}
        <h1 className="font-display text-[2.4rem] font-extrabold leading-[1.02] tracking-tight text-balance text-ink sm:text-5xl lg:text-[3.6rem]">This page isn&rsquo;t in the books.</h1>
        <p className="mt-5 max-w-[46ch] text-base leading-relaxed text-ink-2">
          The link may be old or mistyped, or the customer, bill or item was removed or renamed in BUSY. Nothing has been changed.
        </p>

        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          {home ? (
            <Link href={home.href} className={primary}>
              Open {home.label}
            </Link>
          ) : (
            <Link href="/login" className={primary}>
              <LogIn size={16} aria-hidden /> Sign in
            </Link>
          )}
          <BackButton fallback={home?.href ?? "/login"} className={secondary} />
        </div>

        {user && (
          <form action="/search" method="get" role="search" className="mt-8 max-w-md">
            <label htmlFor="nf-search" className="mb-1.5 block text-sm font-medium text-ink-2">
              Looking for something? Search for it
            </label>
            <div className="relative flex gap-2">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
              <input
                id="nf-search"
                name="q"
                type="search"
                required
                placeholder="Customer, product or bill number"
                className="h-12 min-w-0 flex-1 rounded-lg border border-rule bg-surface pl-9 pr-3 text-sm focus:border-brand focus:outline-none focus:ring-3 focus:ring-brand-soft md:h-11"
              />
              <button type="submit" className="h-12 shrink-0 rounded-lg bg-slate px-4 text-sm font-semibold text-white hover:bg-slate-2 md:h-11">
                Search
              </button>
            </div>
          </form>
        )}

        {screens.length > 1 && (
          <nav aria-label="Screens" className="mt-8 border-t border-rule pt-5">
            <p className="mb-2.5 text-sm text-ink-3">Or go straight to</p>
            <ul className="flex flex-wrap gap-2">
              {screens.map((s) => (
                <li key={s.href}>
                  <Link href={s.href} className="inline-flex h-10 items-center rounded-full border border-rule bg-surface px-4 text-sm text-ink-2 hover:border-brand hover:text-brand-strong md:h-9">
                    {s.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </section>

      {/* Phones read the message and buttons first; the bill follows. On wide screens it sits to the right. */}
      <div className="pb-6 lg:pb-0">
        <Receipt brand={brand} />
      </div>
    </div>
  );

  if (variant === "shell") return body;
  return (
    <main className="relative min-h-screen overflow-hidden bg-canvas">
      <Furrows />
      {body}
      <SiteFooter note={brand.footer} variant="standalone" />
    </main>
  );
}
