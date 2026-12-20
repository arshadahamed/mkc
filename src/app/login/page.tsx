import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Wrench } from "lucide-react";
import { getCurrentUser, startPath } from "@/lib/auth/session";
import { getLoginQuickPinContext } from "@/lib/auth/quick-pin-actions";
import { safeNextPath } from "@/lib/app-url";
import { getLiveSettings, setupState } from "@/lib/store";
import { readActiveDemoWait } from "@/lib/demo-actions";
import { getBrand } from "@/lib/branding";
import { AuthShell } from "@/components/auth-shell";
import { LoginForm } from "@/components/login-form";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

/** Why someone was sent back here (shown above the form). */
const REASONS: Record<string, string> = {
  idle: "You were signed out because the app wasn't used for a while. Sign in again to continue.",
  "quick-idle": "Your Quick PIN session locked after 15 minutes of inactivity. Enter your PIN or password to continue.",
  hours: "Viewer accounts can only use the app during the shop's sign-in hours.",
  network: "Viewer accounts can only access the system from approved shop network IP addresses.",
  signedout: "You were signed out by an administrator. Sign in again to continue.",
  blocked: "This account has been blocked by an administrator.",
  setup: "This system has no Super Administrator yet. Sign in as an administrator to create one.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reason?: string }> }) {
  const { next, reason } = await searchParams;
  const safeNext = safeNextPath(next) || undefined;
  const setupHref = safeNext ? `/setup?next=${encodeURIComponent(safeNext)}` : "/setup";
  const [setup, user, settings, brand, activeDemoWait, quickPinContext] = await Promise.all([
    setupState(),
    getCurrentUser(),
    getLiveSettings(),
    getBrand(),
    readActiveDemoWait(),
    getLoginQuickPinContext(),
  ]);
  if (setup === "open") redirect(setupHref);
  const maintenanceOn = Boolean(settings.maintenance.mode.enabled);
  if (user) {
    if (maintenanceOn && user.role !== "admin") redirect("/maintenance");
    redirect(setup === "admin" ? setupHref : await startPath(user));
  }

  return (
    <AuthShell brand={brand} title="Welcome back" lead="Sign in with the username and password your administrator gave you.">
      {maintenanceOn && (
        <div role="status" className="mb-4 flex items-start gap-2.5 rounded-xl border border-coconut/45 bg-coconut-soft/80 px-3.5 py-2.5 text-xs leading-relaxed text-coconut-ink">
          <Wrench size={15} className="mt-0.5 shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">System maintenance mode is active.</p>
            <p className="mt-0.5">
              Only administrators can sign in until maintenance finishes.{" "}
              <Link href="/maintenance" className="font-semibold underline">
                View status
              </Link>
            </p>
          </div>
        </div>
      )}
      <LoginForm
        next={safeNext}
        initialNotice={setup === "admin" ? REASONS.setup : typeof reason === "string" ? REASONS[reason] : undefined}
        demoRequestEnabled={Boolean(settings.demoMode?.active && settings.demoMode?.showLoginButton)}
        initialDemoWait={settings.demoMode?.active ? activeDemoWait : null}
        quickPinContext={setup === "admin" ? null : quickPinContext}
      />
      <p className="mt-6 text-center text-xs text-ink-3">Forgot your password? Ask an administrator to reset it under Users &amp; access.</p>
    </AuthShell>
  );
}
