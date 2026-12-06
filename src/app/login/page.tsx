import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getCurrentUser, startPath } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/app-url";
import { setupState } from "@/lib/store";
import { getBrand } from "@/lib/branding";
import { AuthShell } from "@/components/auth-shell";
import { LoginForm } from "@/components/login-form";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

/** Why someone was sent back here (shown above the form). */
const REASONS: Record<string, string> = {
  idle: "You were signed out because the app wasn't used for a while. Sign in again to continue.",
  hours: "Viewer accounts can only use the app during the shop's sign-in hours.",
  signedout: "You were signed out by an administrator. Sign in again to continue.",
  blocked: "This account has been blocked by an administrator.",
  setup: "This system has no Super Administrator yet. Sign in as an administrator to create one.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; reason?: string }> }) {
  const { next, reason } = await searchParams;
  const safeNext = safeNextPath(next) || undefined;
  const setupHref = safeNext ? `/setup?next=${encodeURIComponent(safeNext)}` : "/setup";
  // No Super Administrator: a fresh system goes straight to setup; otherwise an administrator signs in first.
  const setup = await setupState();
  if (setup === "open") redirect(setupHref);
  const user = await getCurrentUser();
  if (user) redirect(setup === "admin" ? setupHref : await startPath(user));

  return (
    <AuthShell brand={await getBrand()} title="Welcome back" lead="Sign in with the username and password your administrator gave you.">
      <LoginForm next={safeNext} initialNotice={setup === "admin" ? REASONS.setup : typeof reason === "string" ? REASONS[reason] : undefined} />
      <p className="mt-6 text-center text-xs text-ink-3">Forgot your password? Ask an administrator to reset it under Users &amp; access.</p>
    </AuthShell>
  );
}
