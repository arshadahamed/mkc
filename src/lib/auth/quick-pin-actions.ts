"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/app-url";
import { deviceSummary } from "@/lib/device-info";
import { leavePresence, touchPresence } from "@/lib/presence";
import {
  getDevice,
  getSettings,
  getUserById,
  logActivity,
  updateDevice,
  updateUser,
} from "@/lib/store";
import type { FormState } from "./actions";
import { currentDevice, deviceExpired } from "./devices";
import { secureCookie } from "./cookie-secure";
import { hoursText, withinHours } from "./hours";
import { ipMatchesAllowlist } from "./ip-fence";
import {
  QUICK_PIN_FULL_LOGIN_MAX_DAYS,
  QUICK_PIN_MAX_ATTEMPTS,
  QUICK_PIN_STEP_UP_MINUTES,
  quickPinProblem,
} from "./quick-pin-policy";
import {
  findQuickPinByToken,
  isQuickPinFullLoginExpired,
  revokeQuickPinByToken,
  saveQuickPinForDevice,
  verifyQuickPinAttempt,
} from "./quick-pin-store";
import {
  clientIp,
  elevateQuickSession,
  endSession,
  getCurrentUser,
  startPath,
  startSession,
} from "./session";
import { pinDeviceCookieName } from "./token";

const PIN_COOKIE_MAX_AGE = QUICK_PIN_FULL_LOGIN_MAX_DAYS * 86_400;

/** Separate wrong-password counter for in-session password confirmation so brute-forcing signs out the quick session. */
const globalStepUp = globalThis as unknown as { __mkcStepUpTries?: Map<string, number> };
const stepUpTries = (globalStepUp.__mkcStepUpTries ??= new Map<string, number>());

export interface LoginQuickPinContext {
  displayName: string;
  username: string;
  attemptsLeft: number;
}

/**
 * Inspects this browser's `mkc_pin_device` cookie on the server when `/login` loads.
 * Returns minimal display info (name + username + attempts left) ONLY if a valid, non-expired
 * Quick PIN exists on this specific browser for an active user.
 */
export async function getLoginQuickPinContext(): Promise<LoginQuickPinContext | null> {
  const jar = await cookies();
  const rawToken = jar.get(pinDeviceCookieName())?.value;
  if (!rawToken) return null;

  const rec = await findQuickPinByToken(rawToken);
  if (!rec || isQuickPinFullLoginExpired(rec)) return null;

  const user = await getUserById(rec.userId);
  if (!user || !user.active) return null;

  const { devices } = await getSettings();
  if (devices.approval !== "off") {
    const here = await currentDevice();
    if (!here || here.status !== "approved" || deviceExpired(here)) {
      return null;
    }
  }

  return {
    displayName: user.displayName,
    username: user.username,
    attemptsLeft: Math.max(1, QUICK_PIN_MAX_ATTEMPTS - rec.failedAttempts),
  };
}

/**
 * Enables or changes the 4-digit Quick PIN on THIS browser/device only.
 * Only available during a `full` session, and requires re-entering the account password + entering the PIN twice.
 */
export async function enableQuickPinAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.isDemo) return { error: "Quick PIN is not available in Demo Mode." };
  if (user.baseAuthLevel !== "full" || user.authLevel !== "full") {
    return {
      error: "Sign in with your full password (not Quick PIN) to turn on or change your Quick PIN.",
      stepUp: user.authLevel !== "full",
    };
  }

  const password = String(form.get("password") ?? "");
  const pin = String(form.get("pin") ?? "").trim();
  const confirmPin = String(form.get("confirmPin") ?? "").trim();

  if (!password) return { error: "Re-enter your current password to continue." };
  const problem = quickPinProblem(pin);
  if (problem) return { error: problem };
  if (pin !== confirmPin) return { error: "The two 4-digit PINs don't match." };

  const full = await getUserById(user.id);
  if (!full || !full.active) redirect("/login");

  const ip = await clientIp();
  if (!(await bcrypt.compare(password, full.passwordHash))) {
    await logActivity({
      username: full.username,
      action: "Quick PIN setup failed",
      detail: "wrong account password",
      device: user.device?.label,
      deviceId: user.device?.id,
      ip,
    });
    return { error: "Your password is not correct." };
  }

  const jar = await cookies();
  const existingToken = jar.get(pinDeviceCookieName())?.value;
  const replacing = Boolean(user.hasQuickPin);
  const { rawToken } = await saveQuickPinForDevice({
    existingToken,
    userId: full.id,
    deviceId: user.device?.id,
    pin,
    lastFullLoginAt: new Date().toISOString(),
  });

  jar.set(pinDeviceCookieName(), rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: await secureCookie(),
    path: "/",
    maxAge: PIN_COOKIE_MAX_AGE,
  });

  await logActivity({
    username: full.username,
    action: "PIN enabled",
    detail: replacing ? "Quick PIN changed on this device" : "Quick PIN enabled on this device",
    device: user.device?.label,
    deviceId: user.device?.id,
    ip,
  });

  revalidatePath("/account");
  revalidatePath("/admin/settings");
  revalidatePath("/", "layout");
  return { ok: replacing ? "Quick PIN updated for this device." : "Quick PIN is now active on this device." };
}

/**
 * Turns off the Quick PIN on THIS browser/device.
 * Requires `authLevel === "full"` AND re-entering the account password.
 */
export async function disableQuickPinAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.isDemo) return { error: "Quick PIN is not available in Demo Mode." };
  if (user.authLevel !== "full") {
    return { error: "Confirm your password first to turn off Quick PIN.", stepUp: true };
  }

  const password = String(form.get("password") ?? "");
  if (!password) return { error: "Re-enter your current password to turn off Quick PIN." };

  const full = await getUserById(user.id);
  if (!full || !full.active) redirect("/login");

  const ip = await clientIp();
  if (!(await bcrypt.compare(password, full.passwordHash))) {
    return { error: "Your password is not correct." };
  }

  const jar = await cookies();
  const existingToken = jar.get(pinDeviceCookieName())?.value;
  await revokeQuickPinByToken(existingToken);
  jar.delete(pinDeviceCookieName());

  // If the user was in an elevated quick session without 2FA, issue a clean full session so removing pid doesn't drop them.
  if (user.baseAuthLevel === "quick" && !full.totp) {
    const dev = user.device ? await getDevice(user.device.id) : undefined;
    await startSession(full, dev && dev.status === "approved" ? dev : undefined, { authLevel: "full" });
  }

  await logActivity({
    username: full.username,
    action: "PIN disabled",
    detail: "Quick PIN turned off on this device",
    device: user.device?.label,
    deviceId: user.device?.id,
    ip,
  });

  revalidatePath("/account");
  revalidatePath("/admin/settings");
  revalidatePath("/", "layout");
  return { ok: "Quick PIN turned off on this device." };
}

export type QuickPinLoginResult =
  | { status: "ok"; redirectTo: string }
  | { status: "wrong"; attemptsLeft: number; error: string }
  | { status: "locked"; error: string }
  | { status: "reset"; error: string };

/**
 * Verifies a 4-digit Quick PIN sent in one request from the shuffled keypad.
 * Requires BOTH a valid `mkc_pin_device` cookie AND the matching PIN hash.
 * Creates a limited `auth_level: "quick"` session that NEVER unlocks hidden or sensitive data.
 */
export async function quickPinLoginAction(pin: string, nextPath?: string): Promise<QuickPinLoginResult> {
  const ip = await clientIp();
  const jar = await cookies();
  const rawToken = jar.get(pinDeviceCookieName())?.value;

  const check = await verifyQuickPinAttempt(rawToken, typeof pin === "string" ? pin.trim() : "");

  if (check.status === "missing") {
    jar.delete(pinDeviceCookieName());
    return {
      status: "reset",
      error: "Quick PIN is not set up on this device. Sign in with your password.",
    };
  }

  if (check.status === "expired") {
    jar.delete(pinDeviceCookieName());
    const expiredUser = await getUserById(check.userId);
    if (expiredUser) {
      await logActivity({
        username: expiredUser.username,
        action: "PIN disabled",
        detail: `Last full password login was more than ${QUICK_PIN_FULL_LOGIN_MAX_DAYS} days ago`,
        deviceId: check.deviceId,
        ip,
      });
    }
    return {
      status: "reset",
      error: `Quick PIN expired (${QUICK_PIN_FULL_LOGIN_MAX_DAYS}-day password check). Sign in with your password.`,
    };
  }

  if (check.status === "locked") {
    jar.delete(pinDeviceCookieName());
    const lockedUser = await getUserById(check.userId);
    const dev = check.deviceId ? await getDevice(check.deviceId) : undefined;
    const devLabel = dev ? dev.label || deviceSummary(dev.info) : undefined;
    await logActivity({
      username: lockedUser?.username ?? "unknown",
      action: "PIN lockout",
      detail: `Quick PIN disabled on this device after ${QUICK_PIN_MAX_ATTEMPTS} failed attempts`,
      device: devLabel,
      deviceId: check.deviceId,
      ip,
    });
    return {
      status: "locked",
      error: `Incorrect PIN. Quick PIN has been turned off on this device after ${QUICK_PIN_MAX_ATTEMPTS} wrong attempts. Sign in with your password.`,
    };
  }

  if (check.status === "wrong") {
    const wrongUser = await getUserById(check.userId);
    const dev = check.deviceId ? await getDevice(check.deviceId) : undefined;
    const devLabel = dev ? dev.label || deviceSummary(dev.info) : undefined;
    await logActivity({
      username: wrongUser?.username ?? "unknown",
      action: "PIN failure",
      detail: `${check.attemptsLeft} attempt${check.attemptsLeft === 1 ? "" : "s"} left`,
      device: devLabel,
      deviceId: check.deviceId,
      ip,
    });
    await new Promise((r) => setTimeout(r, 320));
    return {
      status: "wrong",
      attemptsLeft: check.attemptsLeft,
      error: `Incorrect PIN, ${check.attemptsLeft} attempt${check.attemptsLeft === 1 ? "" : "s"} left`,
    };
  }

  // PIN matched! Now verify account status, viewer hours/IP/maintenance rules, and device approval.
  const user = await getUserById(check.record.userId);
  if (!user || !user.active) {
    await revokeQuickPinByToken(rawToken);
    jar.delete(pinDeviceCookieName());
    return {
      status: "reset",
      error: "This account is disabled. Ask an administrator or sign in with another account.",
    };
  }

  const settings = await getSettings();
  if (user.role !== "admin") {
    if (settings.maintenance.mode.enabled) {
      await logActivity({ username: user.username, action: "PIN failure", detail: "blocked by maintenance mode", ip });
      return {
        status: "reset",
        error: "The system is currently in maintenance mode. Only administrators can sign in right now.",
      };
    }
    if (
      settings.security.ipAllowlistEnabled &&
      settings.security.allowedIps.length > 0 &&
      !ipMatchesAllowlist(ip, settings.security.allowedIps)
    ) {
      await logActivity({ username: user.username, action: "PIN failure", detail: `blocked IP ${ip}`, ip });
      return {
        status: "reset",
        error: "Viewer accounts can only sign in from approved shop network addresses.",
      };
    }
    if (!withinHours(settings.security.viewerHours)) {
      await logActivity({
        username: user.username,
        action: "PIN failure",
        detail: `outside viewer hours (${hoursText(settings.security.viewerHours)})`,
        ip,
      });
      return {
        status: "reset",
        error: `Viewer accounts can sign in ${hoursText(settings.security.viewerHours)}.`,
      };
    }
  }

  const here = await currentDevice();
  if (settings.devices.approval !== "off") {
    if (!here || here.status !== "approved" || deviceExpired(here)) {
      return {
        status: "reset",
        error: "This device needs administrator approval. Sign in with your password first.",
      };
    }
  }
  const approvedDevice = here && here.status === "approved" && !deviceExpired(here) ? here : undefined;

  // Single-session enforcement if configured
  const activeUser = settings.security.singleSession
    ? await updateUser(user.id, { lastLoginAt: new Date().toISOString(), sessionVersion: user.sessionVersion + 1 })
    : await updateUser(user.id, { lastLoginAt: new Date().toISOString() });

  // CRITICAL: Quick PIN login MUST NEVER unlock/unhide previously hidden figures!
  // If hideOnSignIn applies, ensure figures are hidden; otherwise keep any existing hiddenSince untouched.
  const forceHide =
    settings.security.hideOnSignIn === "everyone" ||
    (settings.security.hideOnSignIn === "viewers" && user.role !== "admin");
  let isHidden = Boolean(approvedDevice ? approvedDevice.hiddenSince : activeUser.prefs?.hiddenSince);
  if (forceHide && !isHidden) {
    const nowIso = new Date().toISOString();
    if (approvedDevice) {
      await updateDevice(approvedDevice.id, (d) => ({ ...d, hiddenSince: d.hiddenSince ?? nowIso }));
    } else {
      await updateUser(activeUser.id, { prefs: { ...activeUser.prefs, hiddenSince: nowIso } });
    }
    isHidden = true;
  }

  await startSession(activeUser, approvedDevice, {
    authLevel: "quick",
    pinRecordId: check.record.id,
  });

  const devLabel = approvedDevice ? approvedDevice.label || deviceSummary(approvedDevice.info) : undefined;
  touchPresence({
    userId: activeUser.id,
    username: activeUser.username,
    deviceId: approvedDevice?.id,
    deviceLabel: devLabel,
  });

  await logActivity({
    username: activeUser.username,
    action: "PIN success",
    detail: `Quick PIN login (limited quick session)${devLabel ? `, ${devLabel}` : ""}`,
    device: devLabel,
    deviceId: approvedDevice?.id,
    ip,
  });

  const destination =
    safeNextPath(nextPath) ||
    (await startPath({
      ...activeUser,
      device: approvedDevice
        ? {
            id: approvedDevice.id,
            permissions: approvedDevice.permissions,
            allowAdmin: approvedDevice.allowAdmin !== false,
            hidden: isHidden,
          }
        : null,
    }));

  return { status: "ok", redirectTo: destination };
}

/**
 * Locks the app: ends the active session cookie (`mkc_session`) while KEEPING the `mkc_pin_device` cookie
 * so `/login` immediately opens the Quick PIN keypad on this device.
 */
export async function lockSessionAction() {
  const user = await getCurrentUser();
  if (user) {
    leavePresence(user.id, undefined, user.device?.id);
    await logActivity({
      username: user.username,
      action: "Locked screen",
      detail: "Quick PIN kept on this device",
      device: user.device?.label,
      deviceId: user.device?.id,
      ip: await clientIp(),
    });
  }
  await endSession();
  redirect("/login");
}

/**
 * "Forgot PIN?" on `/login`: disables Quick PIN on this browser so the user can complete a full password login
 * and set up a new Quick PIN afterwards.
 */
export async function forgotQuickPinAction(): Promise<{ ok: true }> {
  const jar = await cookies();
  const rawToken = jar.get(pinDeviceCookieName())?.value;
  const removed = await revokeQuickPinByToken(rawToken);
  jar.delete(pinDeviceCookieName());
  if (removed) {
    const u = await getUserById(removed.userId);
    await logActivity({
      username: u?.username ?? "unknown",
      action: "PIN disabled",
      detail: "Forgot PIN selected on login screen",
      deviceId: removed.deviceId,
      ip: await clientIp(),
    });
  }
  return { ok: true };
}

export type StepUpResult =
  | { ok: true; elevatedUntil?: string }
  | { error: string; signedOut?: boolean };

/**
 * Confirms the user's full password inside an active `quick` session, raising `authLevel` to `"full"`
 * for 10 minutes (`QUICK_PIN_STEP_UP_MINUTES`), after which it drops back to `"quick"` automatically.
 */
export async function confirmPasswordStepUpAction(password: string): Promise<StepUpResult> {
  const user = await getCurrentUser();
  if (!user) return { error: "Your session has ended. Sign in again.", signedOut: true };
  if (user.isDemo) return { ok: true };

  const full = await getUserById(user.id);
  if (!full || !full.active) {
    await endSession();
    return { error: "Your account is no longer active.", signedOut: true };
  }

  const key = `${full.username.toLowerCase()}:${user.device?.id ?? "browser"}`;
  const { security } = await getSettings();
  const maxTries = Math.min(10, Math.max(3, Math.round(security.lockAttempts) || 5));
  const ip = await clientIp();

  const valid =
    typeof password === "string" &&
    password.length > 0 &&
    password.length <= 200 &&
    (await bcrypt.compare(password, full.passwordHash));

  if (!valid) {
    const count = (stepUpTries.get(key) ?? 0) + 1;
    await new Promise((r) => setTimeout(r, Math.min(400 * count, 2500)));
    if (count >= maxTries) {
      stepUpTries.delete(key);
      await logActivity({
        username: full.username,
        action: "Signed out after wrong passwords",
        detail: `${count} wrong password attempts during Quick PIN step-up`,
        device: user.device?.label,
        deviceId: user.device?.id,
        ip,
      });
      await endSession();
      return { error: "Too many wrong passwords. Your session has been locked.", signedOut: true };
    }
    stepUpTries.set(key, count);
    const left = maxTries - count;
    return {
      error: `That password isn't right. ${left} more ${left === 1 ? "try" : "tries"} before your session locks.`,
    };
  }

  stepUpTries.delete(key);
  const elevatedUntil = await elevateQuickSession(user);
  await logActivity({
    username: full.username,
    action: "Password confirmation",
    detail: `Quick PIN session elevated to full access for ${QUICK_PIN_STEP_UP_MINUTES} minutes`,
    device: user.device?.label,
    deviceId: user.device?.id,
    ip,
  });

  revalidatePath("/", "layout");
  return { ok: true, elevatedUntil };
}
