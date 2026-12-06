import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { ArrowLeft, Clock, LogIn, LogOut, Mail, Phone, ShieldCheck, Wrench } from "lucide-react";
import { getCurrentUser } from "@/lib/auth/session";
import { logoutAction } from "@/lib/auth/actions";
import { getSettings } from "@/lib/store";
import { getBrand } from "@/lib/branding";
import { appTime } from "@/lib/format";
import { BrandMark } from "@/components/brand-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { SiteFooter } from "@/components/site-footer";
import { MaintenanceReloadButton } from "@/components/maintenance-reload-button";

export const metadata: Metadata = { title: "System Maintenance" };
export const dynamic = "force-dynamic";

export default async function MaintenancePage({ searchParams }: { searchParams: Promise<{ preview?: string }> }) {
  const sp = await searchParams;
  const [settings, brand, user] = await Promise.all([getSettings(), getBrand(), getCurrentUser()]);
  const mode = settings.maintenance.mode;
  const isAdmin = user?.role === "admin";
  const isPreview = sp.preview === "1" && isAdmin;

  // Automatically recover when maintenance finishes (unless an admin explicitly requested preview mode).
  if (!mode.enabled && !isPreview) {
    redirect(user ? "/dashboard" : "/login");
  }

  return (
    <div className="auth-contour-bg relative flex min-h-screen flex-col justify-between bg-canvas px-4 py-6 sm:px-6 sm:py-10">
      {/* Top bar: Brand + Theme switch */}
      <header className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandMark logo={brand.logo} size={38} rounded="rounded-xl" />
          <div className="min-w-0">
            <div className="truncate font-display text-base font-bold leading-tight text-ink">{brand.company}</div>
            {brand.system && <div className="truncate text-xs text-ink-3">{brand.system}</div>}
          </div>
        </div>
        <div className="shrink-0">
          <ThemeToggle variant="pill" />
        </div>
      </header>

      {/* Main Maintenance Card */}
      <main className="mx-auto my-8 w-full max-w-xl">
        {isPreview && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-brand/35 bg-brand-soft/70 px-4 py-3 text-xs text-brand-strong">
            <span className="inline-flex items-center gap-2 font-semibold">
              <ShieldCheck size={15} aria-hidden />
              Admin Preview — {mode.enabled ? "Maintenance mode is currently ON" : "Maintenance mode is currently OFF"}
            </span>
            <Link
              href="/admin/settings?tab=maintenance"
              className="inline-flex items-center gap-1 rounded-lg bg-brand px-3 py-1.5 font-semibold text-white hover:bg-brand-strong"
            >
              <ArrowLeft size={13} aria-hidden />
              Back to Settings
            </Link>
          </div>
        )}

        <section className="relative overflow-hidden rounded-[1.5rem] border border-rule bg-surface shadow-[0_28px_64px_-28px_rgba(14,34,27,0.3)] dark:shadow-[0_32px_70px_-24px_rgba(0,0,0,0.75)]">
          <div aria-hidden className="auth-rim-beam h-1 w-full" />

          <div className="p-6 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="inline-flex items-center gap-2 rounded-full border border-coconut/35 bg-coconut-soft px-3 py-1 text-xs font-semibold text-coconut-ink">
                <span className="relative flex size-2" aria-hidden>
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-coconut opacity-75 motion-reduce:animate-none" />
                  <span className="relative inline-flex size-2 rounded-full bg-coconut" />
                </span>
                Maintenance in progress
              </span>

              <span className="grid size-11 shrink-0 place-items-center rounded-2xl border border-coconut/30 bg-coconut-soft/65 text-coconut-ink">
                <Wrench size={20} aria-hidden />
              </span>
            </div>

            <h1 className="mt-5 font-display text-2xl font-extrabold leading-tight tracking-tight text-ink sm:text-[1.85rem]">
              {mode.title || "Scheduled System Maintenance"}
            </h1>

            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-ink-2 sm:text-[0.94rem]">
              {mode.message ||
                "MKC Trade Center POS System is currently undergoing scheduled maintenance to keep your data fast and reliable. Please check back shortly."}
            </p>

            {/* ETA & Status metadata pills */}
            {(mode.expectedBack || mode.enabledAt) && (
              <div className="mt-5 flex flex-wrap gap-2">
                {mode.expectedBack && (
                  <div className="inline-flex items-center gap-2 rounded-xl border border-brand/25 bg-brand-soft/55 px-3.5 py-2 text-xs font-semibold text-brand-strong">
                    <Clock size={14} aria-hidden />
                    <span>Expected back: {mode.expectedBack}</span>
                  </div>
                )}
                {mode.enabledAt && (
                  <div className="tnum inline-flex items-center gap-1.5 rounded-xl border border-rule bg-canvas px-3 py-2 text-xs text-ink-3">
                    Started {appTime(mode.enabledAt)}
                  </div>
                )}
              </div>
            )}

            {/* Primary & Account Actions */}
            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
              <MaintenanceReloadButton />

              {isAdmin ? (
                <Link
                  href="/admin/settings?tab=maintenance"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-rule bg-canvas px-4 text-sm font-semibold text-ink hover:border-brand hover:text-brand-strong"
                >
                  <ShieldCheck size={15} aria-hidden />
                  Manage Maintenance Mode
                </Link>
              ) : user ? (
                <form action={logoutAction} className="contents">
                  <button
                    type="submit"
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-rule bg-canvas px-4 text-sm font-semibold text-ink-2 hover:border-danger hover:text-danger"
                  >
                    <LogOut size={15} aria-hidden />
                    Sign out ({user.username})
                  </button>
                </form>
              ) : (
                <Link
                  href="/login"
                  className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-rule bg-canvas px-4 text-sm font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
                >
                  <LogIn size={15} aria-hidden />
                  Administrator sign-in
                </Link>
              )}
            </div>
          </div>

          {/* Shop Contact & Safety Reassurance Footer Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule/80 bg-canvas/75 px-6 py-3.5 text-xs text-ink-3 sm:px-8">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck size={13} className="text-brand-strong" aria-hidden />
              BUSY billing data remains safe &amp; untouched.
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {settings.business.phone && (
                <a href={`tel:${settings.business.phone}`} className="inline-flex items-center gap-1 font-medium text-ink-2 hover:text-brand-strong">
                  <Phone size={12} aria-hidden />
                  {settings.business.phone}
                </a>
              )}
              {settings.business.email && (
                <a href={`mailto:${settings.business.email}`} className="inline-flex items-center gap-1 font-medium text-ink-2 hover:text-brand-strong">
                  <Mail size={12} aria-hidden />
                  {settings.business.email}
                </a>
              )}
            </div>
          </div>
        </section>
      </main>

      <SiteFooter note={brand.footer} variant="standalone" />
    </div>
  );
}
