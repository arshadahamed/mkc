import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDevice, getSettings, getUserById, hasSuperAdmin, type AppUser, type DeviceRecord, type ModuleKey, type TwoStepRule } from "@/lib/store";
import { deviceCookieName, pendingCookieName, sessionCookieName, sessionHours, signPending, signSession, verifyPending, verifySession } from "./token";
import { deviceExpired, hashToken, touchDevice } from "./devices";
import { withinHours } from "./hours";
import { ipMatchesAllowlist } from "./ip-fence";
import { deviceSummary } from "@/lib/device-info";
import { touchPresence } from "@/lib/presence";
import { isSuperAdmin } from "./super-admin";

/** What a page knows about the device the user is on (from the device approval list). */
export interface SessionDevice {
  id: string;
  label?: string;
  permissions: ModuleKey[] | null;
  allowAdmin: boolean;
  /** Figures are hidden on this device until the user's password is entered. */
  hidden: boolean;
}

/** The signed-in user as pages see it: no password hash, no two-step secret or recovery-code hashes. */
export type SessionUser = Omit<AppUser, "passwordHash" | "totp" | "totpPending" | "recoveryCodes"> & { twoFactor: boolean; device: SessionDevice | null };

export async function startSession(user: AppUser, device?: Pick<DeviceRecord, "id" | "sessionEpoch">) {
  const { security } = await getSettings();
  const hours = Math.min(168, Math.max(1, Number(security.sessionHours) || sessionHours()));
  const token = await signSession({ sub: user.id, v: user.sessionVersion, ...(device ? { did: device.id, de: device.sessionEpoch } : {}) }, hours);
  const jar = await cookies();
  jar.set(sessionCookieName(), token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: hours * 3600,
  });
}

/** Whether Settings > Security makes two-step sign-in compulsory for this user. */
export function twoStepRequired(rule: TwoStepRule, role: AppUser["role"]): boolean {
  return rule === "everyone" || (rule === "admins" && role === "admin");
}

export async function endSession() {
  (await cookies()).delete(sessionCookieName());
}

/** Set during a page render when the session belongs to a viewer blocked by sign-in hours or network IP fence. */
const hoursBlock = cache(() => ({ blocked: false }));
const ipBlock = cache(() => ({ blocked: false }));

/**
 * The signed-in user for this request, re-checked against the user store every time, and against the device list:
 * the session must belong to an approved, unexpired device that hasn't been signed out, and to this browser's
 * device cookie (a copied session cookie alone is not enough).
 */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const jar = await cookies();
  const payload = await verifySession(jar.get(sessionCookieName())?.value);
  if (!payload) return null;
  const user = await getUserById(payload.sub);
  if (!user || !user.active || user.sessionVersion !== payload.v) return null;

  let device: DeviceRecord | undefined;
  if (payload.did) {
    device = await getDevice(payload.did);
    const cookieToken = jar.get(deviceCookieName())?.value;
    if (!device || device.status !== "approved" || deviceExpired(device) || (device.sessionEpoch ?? 0) !== (payload.de ?? 0)) return null;
    if (!cookieToken || hashToken(cookieToken) !== device.tokenHash) return null;
    touchDevice(device);
  } else {
    // Signed in before device approval existed: viewers must sign in again once approval is on.
    const { devices } = await getSettings();
    if (devices.approval !== "off" && user.role !== "admin") return null;
  }

  // Settings > Security > sign-in hours & viewer IP allowlist (administrators are never limited).
  if (user.role !== "admin") {
    const { security } = await getSettings();
    if (!withinHours(security.viewerHours)) {
      hoursBlock().blocked = true;
      return null;
    }
    if (security.ipAllowlistEnabled && security.allowedIps.length > 0) {
      const ip = await clientIp();
      if (!ipMatchesAllowlist(ip, security.allowedIps)) {
        ipBlock().blocked = true;
        return null;
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { passwordHash, totp, totpPending, recoveryCodes, ...safe } = user;
  const deviceLabel = device ? device.label || deviceSummary(device.info) : undefined;
  touchPresence({ userId: user.id, username: user.username, deviceId: device?.id, deviceLabel });
  return {
    ...safe,
    twoFactor: Boolean(totp),
    device: device ? { id: device.id, label: deviceLabel, permissions: device.permissions, allowAdmin: device.allowAdmin !== false, hidden: Boolean(device.hiddenSince) } : null,
  };
});

/** Figures are hidden for this session (Ctrl+Shift+H): on its device, or on the account when there is no device record. */
export function figuresHidden(user: Pick<SessionUser, "device" | "prefs"> | null): boolean {
  if (!user) return false;
  return user.device ? user.device.hidden : Boolean(user.prefs?.hiddenSince);
}

/** Administration screens can be used from this device (an administrator can turn this off per device; Super Admin always has access). */
export function adminAllowedHere(user: Pick<SessionUser, "device" | "username" | "role" | "superAdmin">): boolean {
  if (isSuperAdmin(user)) return true;
  return !user.device || user.device.allowAdmin;
}

// ---------- the step between "password correct" and "authenticator code correct" ----------

export async function startPending(user: AppUser, next: string) {
  const token = await signPending({ sub: user.id, v: user.sessionVersion, next });
  (await cookies()).set(pendingCookieName(), token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: 5 * 60,
  });
}

/** The user who passed the password step in the last 5 minutes (still active, same session version). */
export async function readPending(): Promise<{ user: AppUser; next: string; iat: number } | null> {
  const payload = await verifyPending((await cookies()).get(pendingCookieName())?.value);
  if (!payload) return null;
  const user = await getUserById(payload.sub);
  if (!user || !user.active || user.sessionVersion !== payload.v || !user.totp) return null;
  return { user, next: payload.next, iat: payload.iat };
}

export async function endPending() {
  (await cookies()).delete(pendingCookieName());
}

/** A screen is open when the user may use it and the device they are on allows it. */
export function canAccess(user: Pick<SessionUser, "role" | "permissions"> & { device?: SessionDevice | null }, module: ModuleKey): boolean {
  if (user.device?.permissions && !user.device.permissions.includes(module)) return false;
  return user.role === "admin" || user.permissions.includes(module);
}

const MODULE_PATHS: Record<ModuleKey, string> = {
  customers: "/customers",
  pricelist: "/price-list",
  dashboard: "/dashboard",
  sales: "/sales",
  vouchers: "/vouchers",
  items: "/items",
  accounts: "/accounts",
  reports: "/reports/customer-discounts",
  analysis: "/analysis",
  history: "/years",
};

/** Where to send a user after sign-in when they can't open the dashboard. */
export function firstAllowedPath(user: Pick<SessionUser, "role" | "permissions"> & { device?: SessionDevice | null }): string {
  const first = (Object.keys(MODULE_PATHS) as ModuleKey[]).find((m) => canAccess(user, m));
  return first ? MODULE_PATHS[first] : "/account";
}

/**
 * Where someone lands after signing in: the start screen chosen for their role in Settings > Screens & defaults,
 * when they may open it; otherwise the first screen they may open.
 */
export async function startPath(user: Pick<SessionUser, "role" | "permissions"> & { device?: SessionDevice | null }): Promise<string> {
  const { defaults } = await getSettings();
  const choice = user.role === "admin" ? defaults.startAdmin : defaults.startViewer;
  if (choice !== "auto" && Object.hasOwn(MODULE_PATHS, choice) && canAccess(user, choice as ModuleKey)) return MODULE_PATHS[choice as ModuleKey];
  return firstAllowedPath(user);
}

/**
 * Use at the top of every protected page. Redirects instead of rendering when not allowed.
 * When two-step sign-in is compulsory for this user and not set up yet, every page except the account page
 * (securitySetup) sends them there first.
 */
export async function requireUser(module?: ModuleKey, opts: { securitySetup?: boolean } = {}): Promise<SessionUser> {
  if (!(await hasSuperAdmin())) redirect("/setup");
  const user = await getCurrentUser();
  if (!user) redirect(ipBlock().blocked ? "/login?reason=network" : hoursBlock().blocked ? "/login?reason=hours" : "/login");
  const settings = await getSettings();
  if (settings.maintenance.mode.enabled && user.role !== "admin") {
    redirect("/maintenance");
  }
  if (!opts.securitySetup && !user.twoFactor) {
    if (twoStepRequired(settings.security.requireTwoStep, user.role)) redirect("/account?twostep=required#two-step");
  }
  if (module && !canAccess(user, module)) redirect("/no-access");
  return user;
}

/**
 * The same checks as requireUser, for route handlers (CSV exports, AI insights, downloads): answers with a
 * 401/403 response instead of redirecting. Use: const auth = await requireApiUser("items"); if ("error" in auth) return auth.error;
 */
export async function requireApiUser(module?: ModuleKey | "admin"): Promise<{ user: SessionUser } | { error: Response }> {
  const user = await getCurrentUser();
  if (!user) return { error: new Response("Sign in first", { status: 401 }) };
  const settings = await getSettings();
  if (settings.maintenance.mode.enabled && user.role !== "admin") {
    return {
      error: Response.json(
        {
          error: settings.maintenance.mode.message || "System is currently in maintenance mode.",
          maintenance: true,
          expectedBack: settings.maintenance.mode.expectedBack || undefined,
        },
        { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "300" } },
      ),
    };
  }
  if (!user.twoFactor) {
    if (twoStepRequired(settings.security.requireTwoStep, user.role)) return { error: new Response("Two-step sign-in must be set up first (My account).", { status: 403 }) };
  }
  if (module === "admin" ? user.role !== "admin" || !adminAllowedHere(user) : module && !canAccess(user, module)) {
    return { error: new Response("You don't have access to this.", { status: 403 }) };
  }
  return { user };
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (user.role !== "admin" || !adminAllowedHere(user)) redirect("/no-access");
  return user;
}

/**
 * Client address for the activity log only (never for security decisions).
 * Forwarding headers can be forged by any client, so they are read only when the app sits
 * behind a reverse proxy you control (TRUST_PROXY=true); then the last hop, which that proxy
 * appended, is used.
 */
export async function clientIp(): Promise<string> {
  if (process.env.TRUST_PROXY !== "true") return "direct";
  const h = await headers();
  return h.get("cf-connecting-ip")?.trim() || h.get("x-forwarded-for")?.split(",").at(-1)?.trim() || h.get("x-real-ip") || "unknown";
}

/**
 * Verifies the browser's Origin / Sec-Fetch-Site headers match this server's host (CSRF guard for state-changing API routes).
 * Safely refuses malformed/opaque origins (e.g. `Origin: null`) instead of throwing a 500 error.
 */
export function isSameOrigin(request: Request): boolean {
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite === "cross-site") return false;

  const origin = request.headers.get("origin");
  if (!origin) return true;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  if (!originHost) return false;
  const host = (request.headers.get("host") || "").toLowerCase();
  if (host && originHost === host) return true;
  if (process.env.TRUST_PROXY === "true") {
    const fwdHost = (request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || "").toLowerCase();
    if (fwdHost && originHost === fwdHost) return true;
  }
  return false;
}
