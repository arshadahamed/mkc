import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { Crown, HardDrive } from "lucide-react";
import { logoutAction, setupAction } from "@/lib/auth/actions";
import { getCurrentUser } from "@/lib/auth/session";
import { localAppUrl, safeNextPath } from "@/lib/app-url";
import { firstSetupAllowedHere } from "@/lib/auth/setup-guard";
import { getSettings, setupState } from "@/lib/store";
import { getBrand } from "@/lib/branding";
import { ActionForm } from "@/components/forms";
import { AuthShell } from "@/components/auth-shell";
import { NewPasswordFields } from "@/components/password-input";
import { ClientHintsField } from "@/components/login-form";

export const metadata: Metadata = { title: "Super Administrator setup" };
export const dynamic = "force-dynamic";

/**
 * Shown while the system has no Super Administrator: asks for a Name, a Username, and a Password and creates it.
 * On a fresh system (or fresh database backup restore with no Super Admin yet) it is open to whoever starts the system.
 * When other administrators already exist, one of them has to sign in first so a stranger can never claim the system.
 */
export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; reason?: string }>;
}) {
  const { next, reason } = await searchParams;
  const safeNext = safeNextPath(next);
  const isRestoreFlow = reason === "restore" || safeNext.startsWith("/admin/system");

  const state = await setupState();
  if (state === "done") redirect(safeNext || "/login");
  const me = state === "admin" ? await getCurrentUser() : null;
  if (state === "admin" && !me) {
    redirect(safeNext ? `/login?reason=setup&next=${encodeURIComponent(safeNext)}` : "/login?reason=setup");
  }
  const brand = await getBrand();

  if (state === "open" && !(await firstSetupAllowedHere())) {
    return (
      <AuthShell
        brand={brand}
        title="Finish setup on the shop PC"
        lead={
          <>
            This system has no administrator yet. For safety, the first account can only be created on the server PC or a
            computer on the shop&rsquo;s network. Open <strong className="font-semibold text-ink-2">{localAppUrl()}/setup</strong> on the
            server PC.
          </>
        }
      >
        <span />
      </AuthShell>
    );
  }

  if (me && me.role !== "admin") {
    return (
      <AuthShell
        brand={brand}
        title="Setup isn't finished"
        lead="This system has no Super Administrator yet. Ask an administrator to sign in and create one; you can use the app again straight after."
      >
        <form action={logoutAction}>
          <button
            type="submit"
            className="inline-flex h-11 w-full items-center justify-center rounded-lg border border-rule bg-surface px-4 text-sm font-medium text-ink-2 hover:border-brand md:h-10"
          >
            Sign out
          </button>
        </form>
      </AuthShell>
    );
  }

  const { security } = await getSettings();
  const input = "field-input md:h-10 md:w-full md:text-sm";
  const label = "flex flex-col gap-1 text-xs font-medium text-ink-3";

  return (
    <AuthShell
      brand={brand}
      title="Create the Super Administrator"
      lead={
        me ? (
          <>
            No Super Administrator exists yet. Enter a Name, Username, and Password to create one—or enter your own username (
            <strong className="font-semibold text-ink-2">{me.username}</strong>) to promote your account.
          </>
        ) : isRestoreFlow ? (
          "No Super Administrator exists yet. Create the Super Administrator account with a Name, Username, and Password before restoring a fresh database backup."
        ) : (
          "Starting fresh—no Super Administrator exists yet. Enter your Name, Username, and Password to initialize the system and unlock database backup restore."
        )
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="super-admin-badge">
          <Crown size={12} aria-hidden />
          Super Administrator Setup
        </span>
        {isRestoreFlow && (
          <span className="inline-flex items-center gap-1 rounded-full border border-brand/25 bg-brand-soft px-2.5 py-0.5 text-[0.7rem] font-semibold text-brand-strong">
            <HardDrive size={11} aria-hidden />
            Required before database restore
          </span>
        )}
      </div>

      <ActionForm action={setupAction} submit="Create Super Administrator" className="flex flex-col gap-3">
        {safeNext && <input type="hidden" name="next" value={safeNext} />}
        <label className={label}>
          Name
          <input
            name="displayName"
            required
            autoFocus
            maxLength={80}
            autoComplete="name"
            placeholder="e.g. Arshad"
            className={input}
          />
        </label>
        <label className={label}>
          Username
          <input
            name="username"
            required
            minLength={3}
            maxLength={32}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="e.g. mkctc"
            className={input}
          />
        </label>
        <NewPasswordFields min={security.minPasswordLength} label="Password" confirmLabel="Repeat password" />

        <label className="mt-1 flex cursor-pointer items-start gap-2.5 rounded-xl border border-rule bg-canvas/85 px-3 py-2.5 text-xs text-ink-2 transition-colors hover:border-brand/45">
          <input
            type="checkbox"
            name="openRestore"
            value="on"
            defaultChecked={isRestoreFlow}
            className="mt-0.5 h-4 w-4 shrink-0 rounded accent-brand"
          />
          <span className="leading-snug">
            <span className="block font-semibold text-ink">Open Database &amp; backup restore right after setup</span>
            <span className="mt-0.5 block text-[0.71rem] text-ink-3">
              Go straight to restoring a fresh BUSY database backup once this Super Administrator account is created.
            </span>
          </span>
        </label>

        <ClientHintsField />
      </ActionForm>
    </AuthShell>
  );
}
