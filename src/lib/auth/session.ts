import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDevice, getSettings, getUserById, hasSuperAdmin, type AppUser, type DeviceRecord, type ModuleKey, type TwoStepRule } from "@/lib/store";
import {
  demoSessionCookieName,
  demoWaitCookieName,
  deviceCookieName,
  pendingCookieName,
  pinDeviceCookieName,
  sessionCookieName,
  sessionHours,
  signDemoSession,
  signPending,
  signSession,
  verifyPending,
  verifySession,
  type AuthLevel,
} from "./token";
import { QUICK_PIN_STEP_UP_MINUTES } from "./quick-pin-policy";
import {
  findQuickPinByToken,
  isQuickPinFullLoginExpired,
  revokeQuickPinByToken,
  syncQuickPinOnFullLogin,
  validateAndTouchQuickSession,
} from "./quick-pin-store";
import { getActiveDemoContext, type ActiveDemoContext } from "@/lib/demo-context";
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
export type SessionUser = Omit<AppUser, "passwordHash" | "totp" | "totpPending" | "recoveryCodes"> & {
  twoFactor: boolean;
  device: SessionDevice | null;
  /** Effective authentication level right now ("full" after password login or 10m password confirmation; "quick" after PIN login). */
  authLevel: AuthLevel;
  /** Base authentication level of the login ("full" vs "quick"), even while temporarily elevated. */
  baseAuthLevel: AuthLevel;
  /** ISO timestamp until which a 10-minute password confirmation keeps this quick session at "full". */
  elevatedUntil?: string;
  /** Internal Quick PIN record id when baseAuthLevel === "quick". */
  pinRecordId?: string;
  /** True when this browser has an active Quick PIN configured for this user (enables the "Lock" button). */
  hasQuickPin?: boolean;
  /** True when this browser is running inside a Super-Admin-approved isolated Demo Mode sandbox. */
  isDemo?: boolean;
  demoRequestId?: string;
  demoCode?: string;
  demoDatabase?: string;
  demoExpiresAt?: string;
};

export const STEP_UP_ERROR_CODE = "STEP_UP_REQUIRED";

const DEMO_MODULES: ModuleKey[] = [
  "customers",
  "pricelist",
  "dashboard",
  "sales",
  "vouchers",
  "items",
  "accounts",
  "reports",
  "analysis",
];

export async function startSession(
  user: AppUser,
  device?: Pick<DeviceRecord, "id" | "sessionEpoch">,
  opts?: { authLevel?: AuthLevel; elevatedUntilSec?: number; pinRecordId?: string },
) {
  const { security } = await getSettings();
  const hours = Math.min(168, Math.max(1, Number(security.sessionHours) || sessionHours()));
  const baseLevel: AuthLevel = opts?.authLevel === "quick" ? "quick" : "full";
  const jar = await cookies();

  if (baseLevel === "full") {
    const rawPinToken = jar.get(pinDeviceCookieName())?.value;
    if (rawPinToken) {
      const syncResult = await syncQuickPinOnFullLogin(rawPinToken, user.id, device?.id);
      if (syncResult === "revoked_other_user") {
        jar.delete(pinDeviceCookieName());
      }
    }
  }

  const token = await signSession(
    {
      sub: user.id,
      v: user.sessionVersion,
      al: baseLevel,
      ...(device ? { did: device.id, de: device.sessionEpoch } : {}),
      ...(baseLevel === "quick" && opts?.pinRecordId ? { pid: opts.pinRecordId } : {}),
      ...(baseLevel === "quick" && typeof opts?.elevatedUntilSec === "number" ? { eu: opts.elevatedUntilSec } : {}),
    },
    hours,
  );
  jar.delete(demoSessionCookieName());
  jar.delete(demoWaitCookieName());
  jar.set(sessionCookieName(), token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: hours * 3600,
  });
}

/**
 * Elevates an active `quick` session to `full` for 10 minutes after password confirmation.
 * Automatically drops back to `quick` once `elevatedUntil` passes on the server.
 */
export async function elevateQuickSession(user: SessionUser): Promise<string | undefined> {
  if (user.isDemo || user.baseAuthLevel !== "quick" || !user.pinRecordId) return undefined;
  const full = await getUserById(user.id);
  if (!full || !full.active) return undefined;
  const dev = user.device ? await getDevice(user.device.id) : undefined;
  const elevatedUntilSec = Math.floor(Date.now() / 1000) + QUICK_PIN_STEP_UP_MINUTES * 60;
  await startSession(
    full,
    dev && dev.status === "approved" ? { id: dev.id, sessionEpoch: dev.sessionEpoch } : undefined,
    {
      authLevel: "quick",
      pinRecordId: user.pinRecordId,
      elevatedUntilSec,
    },
  );
  return new Date(elevatedUntilSec * 1000).toISOString();
}

/** Revokes this browser's Quick PIN token on the server AND deletes the httpOnly PIN device cookie. */
export async function revokeBrowserQuickPin() {
  const jar = await cookies();
  const rawToken = jar.get(pinDeviceCookieName())?.value;
  if (rawToken) {
    await revokeQuickPinByToken(rawToken);
  }
  jar.delete(pinDeviceCookieName());
}

export async function startDemoSession(ctx: Pick<ActiveDemoContext, "requestId" | "code" | "requesterName" | "grantRole" | "database" | "expiresAt">) {
  const remainingSec = Math.max(60, Math.floor((Date.parse(ctx.expiresAt) - Date.now()) / 1000));
  const token = await signDemoSession(
    { rid: ctx.requestId, code: ctx.code, role: ctx.grantRole, db: ctx.database, name: ctx.requesterName },
    Math.ceil(remainingSec / 60),
  );
  const jar = await cookies();
  jar.delete(sessionCookieName());
  jar.delete(demoWaitCookieName());
  jar.set(demoSessionCookieName(), token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "true",
    path: "/",
    maxAge: remainingSec,
  });
}

export async function endDemoSession() {
  const jar = await cookies();
  jar.delete(demoSessionCookieName());
  jar.delete(demoWaitCookieName());
}

/** Whether Settings > Security makes two-step sign-in compulsory for this user. */
export function twoStepRequired(rule: TwoStepRule, role: AppUser["role"]): boolean {
  return rule === "everyone" || (rule === "admins" && role === "admin");
}

export async function endSession() {
  const jar = await cookies();
  jar.delete(sessionCookieName());
  jar.delete(demoSessionCookieName());
  jar.delete(demoWaitCookieName());
}

/** Set during a page render when the session belongs to a viewer blocked by sign-in hours, network IP fence, or 15m quick idle. */
const hoursBlock = cache(() => ({ blocked: false }));
const ipBlock = cache(() => ({ blocked: false }));
const quickIdleBlock = cache(() => ({ blocked: false }));

export function wasQuickIdleBlocked(): boolean {
  return quickIdleBlock().blocked;
}

export function wasHoursBlocked(): boolean {
  return hoursBlock().blocked;
}

export function wasIpBlocked(): boolean {
  return ipBlock().blocked;
}

async function resolveCurrentUser(touchQuickActivity: boolean): Promise<SessionUser | null> {
  const jar = await cookies();
  const payload = await verifySession(jar.get(sessionCookieName())?.value);
  if (!payload) {
    const demo = await getActiveDemoContext();
    if (!demo) return null;
    const nowIso = new Date().toISOString();
    return {
      id: `demo:${demo.requestId}`,
      username: "demo",
      displayName: `${demo.requesterName} (Demo)`,
      role: demo.grantRole,
      superAdmin: false,
      permissions: DEMO_MODULES,
      active: true,
      sessionVersion: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
      twoFactor: false,
      device: null,
      authLevel: "full",
      baseAuthLevel: "full",
      hasQuickPin: false,
      isDemo: true,
      demoRequestId: demo.requestId,
      demoCode: demo.code,
      demoDatabase: demo.database,
      demoExpiresAt: demo.expiresAt,
    };
  }
  const user = await getUserById(payload.sub);
  if (!user || !user.active || user.sessionVersion !== payload.v) return null;

  const baseAuthLevel: AuthLevel = payload.al === "quick" ? "quick" : "full";
  const rawPinToken = jar.get(pinDeviceCookieName())?.value;
  let authLevel: AuthLevel = "full";
  let elevatedUntil: string | undefined;
  let hasQuickPin = false;

  if (baseAuthLevel === "quick") {
    const quickState = await validateAndTouchQuickSession({
      pinRecordId: payload.pid,
      rawToken: rawPinToken,
      userId: user.id,
      touchActivity: touchQuickActivity,
    });
    if (quickState === "idle_expired") {
      quickIdleBlock().blocked = true;
      return null;
    }
    if (quickState !== "ok") return null;
    const nowSec = Math.floor(Date.now() / 1000);
    const isElevated = typeof payload.eu === "number" && payload.eu > nowSec;
    authLevel = isElevated ? "full" : "quick";
    elevatedUntil = isElevated ? new Date(payload.eu! * 1000).toISOString() : undefined;
    hasQuickPin = true;
  } else if (rawPinToken) {
    const pinRec = await findQuickPinByToken(rawPinToken);
    hasQuickPin = Boolean(pinRec && pinRec.userId === user.id && !isQuickPinFullLoginExpired(pinRec));
  }

  let device: DeviceRecord | undefined;
  if (payload.did) {
    device = await getDevice(payload.did);
    const cookieToken = jar.get(deviceCookieName())?.value;
    if (!device || device.status !== "approved" || deviceExpired(device) || (device.sessionEpoch ?? 0) !== (payload.de ?? 0)) return null;
    if (!cookieToken || hashToken(cookieToken) !== device.tokenHash) return null;
    if (touchQuickActivity) touchDevice(device);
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
  if (touchQuickActivity) {
    touchPresence({ userId: user.id, username: user.username, deviceId: device?.id, deviceLabel });
  }
  return {
    ...safe,
    twoFactor: Boolean(totp),
    authLevel,
    baseAuthLevel,
    ...(elevatedUntil ? { elevatedUntil } : {}),
    ...(baseAuthLevel === "quick" && payload.pid ? { pinRecordId: payload.pid } : {}),
    hasQuickPin,
    device: device ? { id: device.id, label: deviceLabel, permissions: device.permissions, allowAdmin: device.allowAdmin !== false, hidden: Boolean(device.hiddenSince) } : null,
  };
}

/**
 * The signed-in user for this request, re-checked against the user store every time, and against the device list:
 * the session must belong to an approved, unexpired device that hasn't been signed out, and to this browser's
 * device cookie (a copied session cookie alone is not enough).
 */
export const getCurrentUser = cache((): Promise<SessionUser | null> => resolveCurrentUser(true));

/**
 * Non-touching session check for automated background polling endpoints so periodic heartbeats
 * never reset the 15-minute Quick PIN inactivity timer.
 */
export const getCurrentUserWithoutTouch = cache((): Promise<SessionUser | null> => resolveCurrentUser(false));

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
export function canAccess(user: Pick<SessionUser, "role" | "permissions" | "isDemo"> & { device?: SessionDevice | null }, module: ModuleKey): boolean {
  // Demo sessions stay strictly locked to the isolated demo database (no switching to live prior-year FY databases).
  if (user.isDemo && module === "history") return false;
  if (user.device?.permissions && !user.device.permissions.includes(module)) return false;
  return user.role === "admin" || user.permissions.includes(module);
}

const MODULE_PATHS: Record<ModuleKey, string> = {
  dashboard: "/dashboard",
  customers: "/customers",
  pricelist: "/price-list",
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
  if (!user) {
    redirect(
      ipBlock().blocked
        ? "/login?reason=network"
        : hoursBlock().blocked
          ? "/login?reason=hours"
          : quickIdleBlock().blocked
            ? "/login?reason=quick-idle"
            : "/login",
    );
  }
  const settings = await getSettings();
  if (!user.isDemo && settings.maintenance.mode.enabled && user.role !== "admin") {
    redirect("/maintenance");
  }
  if (!user.isDemo && !opts.securitySetup && !user.twoFactor) {
    if (twoStepRequired(settings.security.requireTwoStep, user.role)) redirect("/account?twostep=required#two-step");
  }
  if (module && !canAccess(user, module)) redirect("/no-access");
  return user;
}

/**
 * The same checks as requireUser, for route handlers (CSV exports, AI insights, downloads): answers with a
 * 401/403 response instead of redirecting. Use: const auth = await requireApiUser("items"); if ("error" in auth) return auth.error;
 */
export async function requireApiUser(
  module?: ModuleKey | "admin",
  opts: { touchQuickActivity?: boolean } = {},
): Promise<{ user: SessionUser } | { error: Response }> {
  const user = opts.touchQuickActivity === false ? await getCurrentUserWithoutTouch() : await getCurrentUser();
  if (!user) {
    if (wasQuickIdleBlocked()) {
      return {
        error: Response.json(
          { error: "Quick PIN session locked after 15 minutes of inactivity.", reason: "quick-idle" },
          { status: 401, headers: { "Cache-Control": "no-store" } },
        ),
      };
    }
    return { error: new Response("Sign in first", { status: 401 }) };
  }
  const settings = await getSettings();
  if (!user.isDemo && settings.maintenance.mode.enabled && user.role !== "admin") {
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
  if (!user.isDemo && !user.twoFactor) {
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

/** Requires a real, live (non-demo) administrator — blocks Demo Sandbox sessions from live infrastructure pages. */
export async function requireLiveAdmin(): Promise<SessionUser> {
  const user = await requireAdmin();
  if (user.isDemo) redirect("/no-access");
  return user;
}

/** Requires a real, live Super Administrator (never granted to Demo Sandbox sessions). */
export async function requireSuperAdmin(): Promise<SessionUser> {
  const user = await requireLiveAdmin();
  if (!isSuperAdmin(user)) redirect("/no-access");
  return user;
}

/** Standard HTTP 403 JSON response when a `quick` PIN session calls a protected endpoint without password confirmation. */
export function stepUp403Response(message = "Confirm your password to continue."): Response {
  return Response.json(
    { error: message, code: STEP_UP_ERROR_CODE },
    { status: 403, headers: { "Cache-Control": "no-store" } },
  );
}

/** API guard requiring both module access AND `authLevel === "full"` (returns HTTP 403 `STEP_UP_REQUIRED` for quick sessions). */
export async function requireApiFullUser(
  module?: ModuleKey | "admin",
  message?: string,
): Promise<{ user: SessionUser } | { error: Response }> {
  const auth = await requireApiUser(module);
  if ("error" in auth) return auth;
  if (auth.user.authLevel !== "full") {
    return { error: stepUp403Response(message) };
  }
  return auth;
}

/** API guard requiring a real, live (non-demo) administrator. */
export async function requireApiLiveAdmin(): Promise<{ user: SessionUser } | { error: Response }> {
  const auth = await requireApiUser("admin");
  if ("error" in auth) return auth;
  if (auth.user.isDemo) {
    return { error: Response.json({ error: "This action is locked in Demo Mode sandbox." }, { status: 403 }) };
  }
  return auth;
}

/** API guard requiring a real, live administrator with `authLevel === "full"` (returns 403 for quick PIN sessions). */
export async function requireApiFullLiveAdmin(message?: string): Promise<{ user: SessionUser } | { error: Response }> {
  const auth = await requireApiLiveAdmin();
  if ("error" in auth) return auth;
  if (auth.user.authLevel !== "full") {
    return { error: stepUp403Response(message) };
  }
  return auth;
}

/** API guard requiring a real, live Super Administrator (always requires `authLevel === "full"`). */
export async function requireApiSuperAdmin(): Promise<{ user: SessionUser } | { error: Response }> {
  const auth = await requireApiFullLiveAdmin("Confirm your password to manage Super Administrator settings.");
  if ("error" in auth) return auth;
  if (!isSuperAdmin(auth.user)) {
    return { error: Response.json({ error: "Super Administrator access required." }, { status: 403 }) };
  }
  return auth;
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
