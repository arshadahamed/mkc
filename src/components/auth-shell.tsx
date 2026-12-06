import type { ReactNode } from "react";
import { LockKeyhole, MapPin, Phone, ShieldCheck, Sprout, Wheat } from "lucide-react";
import { LottieIcon } from "@/components/lottie/lottie-icon";
import { BrandMark } from "@/components/brand-mark";
import { AuthFeatures } from "@/components/auth-features";
import { AuthAtmosphereMotes, AuthShowcaseButton, AuthShowcasePlaque, AuthStageMotion } from "@/components/auth-motion";
import { ThemeToggle } from "@/components/theme-toggle";
import { SiteFooter } from "@/components/site-footer";
import type { BrandView } from "@/lib/branding";

/**
 * Editorial split-stage authentication shell for sign-in and first-run setup.
 *
 * Desktop (lg+): Sculpted architectural dawn-paddy photography stage on the left with interactive
 * GSAP parallax, morning-dew light motes, frosted spotlight capability bento cards, and our exact
 * #nav-brand-svg docking pill; warm botanical-contour auth sanctuary with an iridescent-rimmed card
 * on the right.
 *
 * Mobile (<lg): Atmospheric dawn-paddy header banner with crisp brand pill at top-left, smoothly
 * handing off into an overlapping sculpted sign-in sheet so the primary action stays above the fold.
 */
export function AuthShell({ brand, title, lead, children }: { brand: BrandView; title: string; lead: ReactNode; children: ReactNode }) {
  const customTagline = brand.tagline.trim();
  const useDefaultSplit = !customTagline;

  return (
    <AuthStageMotion className="min-h-screen bg-[#eef2ec] dark:bg-canvas lg:grid lg:grid-cols-[1.16fr_1fr] lg:p-4 lg:gap-0">
      {/* ==================== LEFT EDITORIAL SHOPFRONT PHOTOGRAPHY STAGE ==================== */}
      <section
        className="auth-hero-stage relative h-[15rem] overflow-hidden bg-[#0b1815] text-white sm:h-68 lg:sticky lg:top-4 lg:h-[calc(100vh-2rem)] lg:rounded-[1.75rem] lg:ring-1 lg:ring-black/10 lg:shadow-[0_32px_72px_-28px_rgba(9,24,20,0.55)] dark:lg:ring-white/10"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
        aria-label={brand.full}
      >
        {/* Layer 1: Full-bleed MKC Trade Center real shopfront photograph (cinematic aperture reveal + GSAP parallax + Ken Burns) */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/mkc-shopfront.jpg"
          alt=""
          aria-hidden="true"
          className="auth-hero-img auth-hero-base pointer-events-none absolute -inset-5 h-[calc(100%+2.5rem)] w-[calc(100%+2.5rem)] max-w-none object-cover object-[50%_38%] brightness-[0.84] contrast-[1.06] saturate-[1.08] transition-[filter] duration-500 lg:object-[50%_36%]"
        />

        {/* Layer 2: Editorial split-depth atmospheric scrim — keeps top-center shopfront signage vivid while anchoring razor-sharp text below */}
        <div
          aria-hidden="true"
          className="auth-hero-scrim pointer-events-none absolute inset-0 bg-[linear-gradient(180deg,rgba(7,19,17,0.78)_0%,rgba(9,24,20,0.28)_24%,rgba(10,27,23,0.18)_42%,rgba(8,21,18,0.76)_66%,rgba(6,16,14,0.94)_100%)] transition-opacity duration-500 lg:bg-[linear-gradient(180deg,rgba(7,19,17,0.76)_0%,rgba(10,27,24,0.22)_26%,rgba(10,27,24,0.20)_44%,rgba(8,21,18,0.82)_66%,rgba(6,16,14,0.95)_100%)]"
        />
        <div
          aria-hidden="true"
          className="auth-hero-scrim pointer-events-none absolute inset-0 bg-[radial-gradient(80%_55%_at_18%_12%,rgba(8,22,19,0.55),transparent_68%)] transition-opacity duration-500"
        />

        {/* Layer 3: Interactive cursor-tracking daylight spotlight lens — reveals full-vibrancy storefront wherever pointer moves */}
        <div
          aria-hidden="true"
          className="auth-spotlight-photo pointer-events-none absolute inset-0 hidden lg:block"
          style={{ opacity: 0 }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/mkc-shopfront.jpg"
            alt=""
            aria-hidden="true"
            className="auth-hero-img pointer-events-none absolute -inset-5 h-[calc(100%+2.5rem)] w-[calc(100%+2.5rem)] max-w-none object-cover object-[50%_36%] brightness-[1.05] contrast-[1.08] saturate-[1.18]"
          />
        </div>

        {/* Layer 4: Warm sunlight bloom, diagonal glass glint sweep, organic grain & floating motes */}
        <div
          aria-hidden="true"
          className="auth-horizon-glow auth-hero-scrim pointer-events-none absolute -right-16 top-[22%] h-80 w-80 rounded-full bg-[radial-gradient(circle,rgba(255,212,130,0.34)_0%,rgba(224,123,18,0.14)_42%,transparent_72%)] opacity-70 blur-2xl mix-blend-screen transition-opacity duration-500"
        />
        <div aria-hidden="true" className="auth-light-beams auth-hero-scrim pointer-events-none absolute inset-0 opacity-50 transition-opacity duration-500" />
        <div aria-hidden="true" className="auth-glass-glint pointer-events-none absolute inset-0" />
        <div aria-hidden="true" className="auth-film-grain pointer-events-none absolute inset-0" />
        <AuthAtmosphereMotes />

        {/* Subtle architectural inner frame & precision corner ticks on desktop */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 hidden rounded-[1.75rem] ring-1 ring-inset ring-white/15 lg:block" />
        <span aria-hidden="true" className="pointer-events-none absolute left-5 top-5 hidden h-5 w-5 rounded-tl-md border-l border-t border-white/25 lg:block" />
        <span aria-hidden="true" className="pointer-events-none absolute bottom-5 right-5 hidden h-5 w-5 rounded-br-md border-b border-r border-white/25 lg:block" />

        {/* Unobstructed full-photo showcase location plaque */}
        <AuthShowcasePlaque />

        {/* Foreground Editorial Layout */}
        <div className="relative z-10 flex h-full flex-col px-5 pt-5 sm:px-9 sm:pt-7 lg:px-11 lg:py-9">
          {/* Top bar: Exact FLIP dock target (.brand-nav-shell + #nav-brand-svg — zero vertical transform offset) */}
          <div className="flex items-center justify-between gap-3">
            <div className="brand-nav-shell relative inline-flex min-w-0 max-w-full w-fit items-center gap-3 overflow-hidden rounded-2xl bg-[#091714]/65 py-1.5 pl-2 pr-4 ring-1 ring-white/20 backdrop-blur-md">
              <BrandMark logo={brand.logo} size={44} svgId="nav-brand-svg" navTarget />
              <span className="min-w-0 leading-tight">
                <span className="block truncate font-display text-[1.06rem] font-bold tracking-tight text-white">{brand.company}</span>
                {brand.system && <span className="block truncate text-[0.76rem] font-medium text-[#b9e29c]/90">{brand.system}</span>}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <AuthShowcaseButton />
              <span className="auth-reveal hidden shrink-0 items-center gap-2 rounded-full border border-white/18 bg-[#091714]/60 px-3 py-1.5 text-[0.72rem] font-medium tracking-wide text-white/85 backdrop-blur-md sm:inline-flex">
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#7bb752] opacity-75 motion-reduce:animate-none" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-[#8fd15f]" />
                </span>
                BUSY Read-Only Mirror
              </span>
            </div>

            <div className="shrink-0 lg:hidden">
              <ThemeToggle variant="compact" />
            </div>
          </div>

          {/* Mobile subtle location badge pinned cleanly over the shopfront banner */}
          <div className="auth-reveal mt-auto pb-12 sm:pb-16 lg:hidden">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-[#091714]/65 px-3 py-1 text-[0.68rem] font-medium text-[#ffe5ad] backdrop-blur-md">
              <MapPin size={11} className="text-[#8fd15f]" aria-hidden="true" />
              No. 69, Kurunegala Rd, Galgamuwa
            </span>
          </div>

          {/* Desktop editorial stack anchored smoothly in the lower half so the shopfront signage shines clearly above */}
          <div className="auth-showcase-fade mt-auto hidden transition-all duration-500 lg:flex lg:flex-col lg:gap-5">
            <div className="max-w-[34rem]">
              <div className="auth-reveal mb-3 inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-[#091714]/55 px-3 py-1 text-[0.7rem] font-semibold uppercase tracking-[0.15em] text-[#ffd58a]/95 backdrop-blur-md">
                <span className="h-px w-5 bg-gradient-to-r from-[#7bb752] to-[#ffd58a]" aria-hidden="true" />
                Galgamuwa · Improving Agriculture
              </div>

              <h2 className="auth-reveal font-display text-[clamp(2.05rem,3vw,3.05rem)] font-bold leading-[1.04] tracking-[-0.03em] text-balance text-white drop-shadow-[0_4px_24px_rgba(0,0,0,0.55)]">
                {useDefaultSplit ? (
                  <>
                    Every bill, bag and balance from the shop,{" "}
                    <span className="bg-gradient-to-r from-[#ffe5ad] via-[#ffd07a] to-[#a9df85] bg-clip-text text-transparent">
                      in one place.
                    </span>
                  </>
                ) : (
                  customTagline
                )}
              </h2>

              <p className="auth-reveal mt-3 max-w-[46ch] text-[0.9rem] leading-relaxed text-white/80 drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]">
                Live customer balances, invoice net rates, and bag-to-kilo stock figures directly from BUSY — organized for fast counter and back-office lookups.
              </p>
            </div>

            {/* Bottom desktop frosted spotlight bento grid + authentic storefront location strip */}
            <div>
              <div className="[@media(max-height:760px)]:hidden">
                <AuthFeatures />
              </div>
              <div className="auth-reveal mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-white/12 pt-3.5 text-[0.72rem] text-white/65">
                <span className="inline-flex items-center gap-1.5">
                  <MapPin size={13} className="text-[#8fd15f]" aria-hidden="true" />
                  No. 69, Kurunegala Rd, Galgamuwa · 037 225 3023
                </span>
                <span className="inline-flex items-center gap-1.5 text-white/70">
                  <ShieldCheck size={13} className="text-[#ffd58a]" aria-hidden="true" />
                  Zero write access to BUSY
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== RIGHT INTERACTIVE AUTH SANCTUARY ==================== */}
      <main className="auth-contour-bg relative z-10 -mt-11 flex flex-col items-center px-4 pb-10 sm:-mt-16 sm:px-6 lg:mt-0 lg:min-h-[calc(100vh-2rem)] lg:justify-center lg:px-10 lg:pb-8 lg:pt-16">
        {/* Desktop theme switcher floating cleanly in the sanctuary top-right */}
        <div className="absolute right-6 top-5 z-20 hidden lg:block">
          <ThemeToggle variant="auth" />
        </div>

        {/* Soft ambient emerald + warm-coconut backdrop aura behind the card */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 hidden bg-[radial-gradient(58%_48%_at_52%_44%,rgba(31,107,71,0.09),transparent_70%),radial-gradient(38%_34%_at_76%_24%,rgba(224,123,18,0.07),transparent_65%)] lg:block"
        />

        {/* Sculpted elevated auth card with animated emerald-to-coconut top light-beam rim */}
        <div className="auth-card relative w-full max-w-[27rem] overflow-hidden rounded-[1.55rem] border border-[#d6e0d7]/95 bg-white/96 shadow-[0_32px_68px_-26px_rgba(14,34,27,0.28),0_4px_14px_-4px_rgba(14,34,27,0.08)] backdrop-blur-xl dark:border-[#2a4248]/95 dark:bg-[#101d20]/96 dark:shadow-[0_34px_72px_-22px_rgba(0,0,0,0.75),0_4px_16px_-4px_rgba(0,0,0,0.45)]">
          <div aria-hidden="true" className="auth-rim-beam h-[3.5px] w-full" />

          <div className="p-6 sm:p-8">
            {/* Compact header bar: eyebrow badge + wheat Lottie emblem */}
            <div className="mb-5 flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 rounded-full border border-brand/20 bg-brand-soft/70 px-3 py-1 text-[0.7rem] font-semibold uppercase tracking-[0.11em] text-brand-strong">
                <span className="h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />
                Staff Portal
              </span>
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-brand/15 bg-gradient-to-br from-brand-soft via-[#eaf5ee] to-coconut-soft/60 text-brand-strong shadow-xs dark:border-brand/30 dark:via-brand-soft dark:to-coconut-soft/40">
                <LottieIcon name="wheat" size={24} autoplay speed={0.7} strokeWidth={1.8} fallback={<Wheat size={24} strokeWidth={1.8} />} />
              </span>
            </div>

            <h1 className="font-display text-[1.9rem] font-bold leading-[1.12] tracking-[-0.025em] text-ink">{title}</h1>
            <p className="mb-6 mt-1.5 text-[0.875rem] leading-relaxed text-ink-3">{lead}</p>

            {children}
          </div>

          {/* Recessed security posture footer inside card */}
          <div className="flex items-center gap-2.5 border-t border-rule/80 bg-gradient-to-r from-[#f4f7f3] via-[#f8faf7] to-[#fbf7f0] px-6 py-3.5 text-xs text-ink-3 dark:from-[#0c171a] dark:via-[#101e22] dark:to-[#181f1b] sm:px-8">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-soft text-brand-strong">
              <LockKeyhole size={12} aria-hidden="true" />
            </span>
            <span>Sign-ins are rate-limited and logged. Two-step codes &amp; device approval protect accounts.</span>
          </div>
        </div>

        {/* Compact mobile trust pills beneath card */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2 lg:hidden">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-white/85 px-3 py-1 text-[0.72rem] font-medium text-ink-2 shadow-2xs dark:bg-surface/90">
            <Sprout size={12} className="text-brand-strong" aria-hidden="true" /> Read-only BUSY sync
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-white/85 px-3 py-1 text-[0.72rem] font-medium text-ink-2 shadow-2xs dark:bg-surface/90">
            <ShieldCheck size={12} className="text-coconut" aria-hidden="true" /> 2-step protected
          </span>
        </div>

        {/* Support / footer contact pill */}
        {brand.loginFooter && (
          <div className="auth-reveal relative mt-5 inline-flex items-center gap-2 rounded-full border border-rule/80 bg-white/80 px-4 py-1.5 text-xs font-medium text-ink-2 shadow-2xs backdrop-blur-sm dark:bg-surface/85">
            <Phone size={12} className="shrink-0 text-brand-strong" aria-hidden="true" />
            <span>{brand.loginFooter}</span>
          </div>
        )}

        <SiteFooter variant="auth" />
      </main>
    </AuthStageMotion>
  );
}
