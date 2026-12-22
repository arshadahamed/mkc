"use server";

import bcrypt from "bcryptjs";
import QRCode from "qrcode";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDevice, getSettings, getUserById, getUserByUsername, logActivity, MODULES, saveSuperAdmin, setupState, updateDevice, updateUser, type AppUser } from "@/lib/store";
import { openSecret, sealSecret } from "@/lib/secrets";
import { passwordProblem } from "./password-policy";
import { matchRecoveryCode, newRecoveryCodes, newTotpSecret, otpauthUri, verifyTotp } from "./totp";
import { confirmSecondFactor } from "./second-factor";
import { authAppName, isAuthApp, type AuthApp } from "./auth-apps";
import { clientIp, endPending, endSession, getCurrentUser, readPending, revokeBrowserQuickPin, startPath, startPending, startSession, twoStepRequired, type SessionUser } from "./session";
import { QUICK_PIN_IDLE_MINUTES } from "./quick-pin-policy";
import { revokeAllQuickPinsForUser } from "./quick-pin-store";
import { hoursText, withinHours } from "./hours";
import { ipMatchesAllowlist } from "./ip-fence";
import { currentDevice, deviceCode, endDeviceWait, knownDeviceFor, readDeviceWait, registerSignIn, startDeviceWait } from "./devices";
import { deviceSummary, readClientHints, type ClientHints } from "@/lib/device-info";
import { clearUserPresence, leavePresence, touchPresence } from "@/lib/presence";
import { clearLockoutFor, deviceLockKey, lockedFor, recordFailureCount } from "./lockouts";
import { firstSetupAllowedHere } from "./setup-guard";
import { throttleAddress } from "./client-address";
import { localAppUrl, safeNextPath } from "@/lib/app-url";

export interface FormState {
  error?: string;
  ok?: string;
  /** "code": password accepted, ask for the authenticator / recovery code. "device": waiting for an administrator to approve this device. */
  step?: "code" | "device";
  /** Recovery codes to show once (after turning two-step sign-in on or making new ones). */
  codes?: string[];
  /** The waiting device's short code and description, shown so the right device gets approved. */
  device?: { code: string; summary: string };
  /** At the code step: which authenticator app the account uses, so the prompt can name it. */
  app?: AuthApp;
  /** True when a limited `quick` PIN session tried a protected action and must confirm the password first. */
  stepUp?: boolean;
  /** True when the action replaces data and the account must confirm it with a current two-step code. */
  needsCode?: boolean;
}

// ---------- throttling ----------
// Backed by src/lib/auth/lockouts.ts. Each attempt counts against two limits:
// - the account: per username (changing IP or headers can't reset it) for browsers this account has never signed in
//   on, or per device for one it has (knownDeviceFor). A stranger can't earn a known device without the password, so
//   however long they lock the username, the owner's own devices keep their separate limit and can still sign in;
// - per visitor address, across all usernames (stops one address guessing many accounts), only when the address is a
//   real one: "direct"/"unknown" and loopback are shared, so limiting them would lock everyone out together.
// Each repeat lockout of the same key doubles its lock time, up to 24 hours.

/** Failed attempts allowed and lock time, from Settings > Security (kept within safe bounds). */
async function lockPolicy() {
  const { security } = await getSettings();
  return {
    maxFails: Math.min(20, Math.max(3, Math.round(security.lockAttempts) || 5)),
    lockMs: Math.min(24 * 60, Math.max(1, Math.round(security.lockMinutes) || 5)) * 60_000,
  };
}

/** The account's throttling key: this device's own when the account has signed in on it before, else the username. */
async function accountLockKey(username: string): Promise<string> {
  const device = await knownDeviceFor(username);
  return device ? deviceLockKey(device.id, username) : username.toLowerCase();
}

const ADDRESS_MIN_FAILS = 20;
const ADDRESS_MIN_LOCK_MS = 15 * 60_000;
const addressKey = (ip: string) => {
  const addr = throttleAddress(ip);
  return addr ? `ip:${addr}` : null;
};

/** Records a failure for the account key and the visitor's address, and slows the reply down a little more each time (up to 2.5 s). */
async function recordFailure(key: string, ip: string) {
  const { maxFails, lockMs } = await lockPolicy();
  const count = recordFailureCount(key, maxFails, lockMs);
  const byAddress = addressKey(ip);
  if (byAddress) recordFailureCount(byAddress, Math.max(ADDRESS_MIN_FAILS, maxFails * 2), Math.max(ADDRESS_MIN_LOCK_MS, lockMs));
  await new Promise((r) => setTimeout(r, Math.min(400 * count, 2500)));
}

/** How long sign-in is locked for this account key or this visitor's address (0 when not locked). */
function lockedForSignIn(key: string, ip: string): number {
  const byAddress = addressKey(ip);
  return Math.max(lockedFor(key), byAddress ? lockedFor(byAddress) : 0);
}

const lockMessage = (ms: number) => {
  const mins = Math.ceil(ms / 60_000);
  const span = mins >= 120 ? `${Math.ceil(mins / 60)} hours` : `${mins} minute${mins > 1 ? "s" : ""}`;
  return `Too many failed attempts. Try again in ${span}.`;
};

// Compared against when the username doesn't exist, so both cases take the same time
// (otherwise response time reveals which usernames exist).
let dummyHash: string | null = null;
const getDummyHash = () => (dummyHash ??= bcrypt.hashSync(`no-such-user-${Math.random()}`, 12));

/** Only same-site paths, never /login or /setup (blocks open redirects and loops). */
const safeNext = safeNextPath;

/**
 * Password (and code) are right: now the device decides. Blocked or expired devices are refused, new devices that
 * need approval wait (the browser checks back), and approved ones get a session tied to the device.
 */
async function finishSignIn(user: AppUser, next: string, how: string, ip: string, hints: ClientHints): Promise<FormState> {
  const { decision, device } = await registerSignIn(user, hints, ip);
  const summary = deviceSummary(device.info);
  if (decision === "blocked") {
    await logActivity({
      username: user.username,
      action: "Login blocked (device blocked)",
      detail: `${device.label ?? summary}, code ${deviceCode(device.id)}`,
      device: device.label ?? summary,
      deviceId: device.id,
      ip,
    });
    return { error: "This device has been blocked by an administrator, so it can't be used to sign in." };
  }
  if (decision === "expired") {
    await logActivity({
      username: user.username,
      action: "Login blocked (device access ended)",
      detail: `${device.label ?? summary}, ended ${device.expiresAt}`,
      device: device.label ?? summary,
      deviceId: device.id,
      ip,
    });
    return { error: `Access from this device ended on ${device.expiresAt}. Ask an administrator to extend it.` };
  }
  if (decision === "pending") {
    await startDeviceWait(user, device, next);
    return { step: "device", device: { code: deviceCode(device.id), summary } };
  }
  const { security } = await getSettings();
  // Settings > Security > Single-session enforcement: signing in on a new browser signs out earlier sessions.
  const activeUser = security.singleSession
    ? await updateUser(user.id, { lastLoginAt: new Date().toISOString(), sessionVersion: user.sessionVersion + 1 })
    : await updateUser(user.id, { lastLoginAt: new Date().toISOString() });
  if (security.singleSession) clearUserPresence(user.id, device.id);
  // Settings > Security > "Hide figures when someone signs in": the screens open with figures hidden, as if
  // Ctrl+Shift+H had been pressed, and the password shows them. Otherwise signing in (which proves the password)
  // shows figures hidden earlier on this device.
  const hide = security.hideOnSignIn === "everyone" || (security.hideOnSignIn === "viewers" && user.role !== "admin");
  if (hide) await updateDevice(device.id, (d) => ({ ...d, hiddenSince: new Date().toISOString() }));
  else if (device.hiddenSince) await updateDevice(device.id, (d) => ({ ...d, hiddenSince: undefined }));
  await startSession(activeUser, device);
  touchPresence({ userId: user.id, username: user.username, deviceId: device.id, deviceLabel: device.label ?? summary });
  await logActivity({
    username: user.username,
    action: "Signed in",
    detail: `${how}, ${device.label ?? summary}${security.singleSession ? " (other sessions ended)" : ""}`,
    device: device.label ?? summary,
    deviceId: device.id,
    ip,
  });
  redirect(next || (await startPath({ ...activeUser, device: { id: device.id, permissions: device.permissions, allowAdmin: device.allowAdmin, hidden: hide } })));
}

/** Restarts this browser's session after a change that signs out other devices, keeping it tied to this device. */
async function restartSession(user: AppUser) {
  const device = await currentDevice();
  await startSession(user, device && device.status === "approved" ? device : undefined);
  clearUserPresence(user.id, device?.id);
}

// ---------- waiting for device approval ----------

/** Called by the sign-in page every few seconds while a new device waits for an administrator. */
export async function checkDeviceApprovalAction(): Promise<FormState> {
  const wait = await readDeviceWait();
  if (!wait) return { error: "The wait has expired. Sign in again." };
  const user = await getUserById(wait.sub);
  const device = await getDevice(wait.did);
  if (!user || !user.active || user.sessionVersion !== wait.v || !device) {
    await endDeviceWait();
    return { error: "Sign in again." };
  }
  const summary = deviceSummary(device.info);
  if (device.status === "blocked") {
    await endDeviceWait();
    return { error: "An administrator blocked this device." };
  }
  if (device.status === "pending") return { step: "device", device: { code: deviceCode(device.id), summary } };
  await endDeviceWait();
  const ip = await clientIp();
  return finishSignIn(user, wait.next, "after device approval", ip, {});
}

export async function cancelDeviceWaitAction(): Promise<FormState> {
  await endDeviceWait();
  return {};
}

// ---------- sign in ----------

export async function loginAction(_prev: FormState, form: FormData): Promise<FormState> {
  const username = String(form.get("username") || "").trim().slice(0, 64);
  const password = String(form.get("password") || "").slice(0, 200);
  if (!username || !password) return { error: "Enter your username and password." };

  const ip = await clientIp();
  const key = await accountLockKey(username);
  const locked = lockedForSignIn(key, ip);
  if (locked) return { error: lockMessage(locked) };

  const user = await getUserByUsername(username);
  const ok = await bcrypt.compare(password, user?.passwordHash ?? getDummyHash());
  if (!user || !ok) {
    await recordFailure(key, ip);
    await logActivity({ username, action: "Login failed", detail: "wrong username or password", ip });
    const nowLocked = lockedForSignIn(key, ip);
    return { error: nowLocked ? lockMessage(nowLocked) : "That username and password don't match." };
  }
  if (!user.active) {
    await logActivity({ username: user.username, action: "Login blocked (account disabled)", ip });
    return { error: "This account is disabled. Ask an administrator to enable it." };
  }

  // On a known device this clears only that device's count: the username's lock (strangers' guesses) stays.
  clearLockoutFor(key);
  // Settings > Maintenance Mode & Sign-in hours (viewers only; administrators can always sign in).
  if (user.role !== "admin") {
    const { security, maintenance } = await getSettings();
    if (maintenance.mode.enabled) {
      await logActivity({ username: user.username, action: "Login blocked (maintenance mode)", ip });
      const eta = maintenance.mode.expectedBack ? ` Expected back: ${maintenance.mode.expectedBack}.` : "";
      return { error: `The system is currently in maintenance mode. Only administrators can sign in until maintenance finishes.${eta}` };
    }
    if (security.ipAllowlistEnabled && security.allowedIps.length > 0 && !ipMatchesAllowlist(ip, security.allowedIps)) {
      await logActivity({ username: user.username, action: "Login blocked (network IP fence)", detail: `Blocked IP ${ip}`, ip });
      return { error: "Viewer accounts can only sign in from approved shop network addresses. Ask an administrator if you are on a new connection." };
    }
    if (!withinHours(security.viewerHours)) {
      await logActivity({ username: user.username, action: "Login blocked (outside sign-in hours)", detail: hoursText(security.viewerHours), ip });
      return { error: `Viewer accounts can sign in ${hoursText(security.viewerHours)}. Ask an administrator if you need access now.` };
    }
  }
  const next = safeNext(form.get("next"));
  if (user.totp) {
    await startPending(user, next);
    await logActivity({ username: user.username, action: "Password accepted, waiting for code", ip });
    return { step: "code", app: user.totp.app };
  }
  return finishSignIn(user, next, "password", ip, readClientHints(form.get("client")));
}

/** Second step: a 6-digit code from the authenticator app, or a one-time recovery code. */
export async function secondStepAction(_prev: FormState, form: FormData): Promise<FormState> {
  const ip = await clientIp();
  const pending = await readPending();
  if (!pending) return { error: "That sign-in has expired. Enter your username and password again." };
  const { user, next } = pending;
  if (user.role !== "admin") {
    const { maintenance } = await getSettings();
    if (maintenance.mode.enabled) {
      await endPending();
      await logActivity({ username: user.username, action: "Login blocked (maintenance mode)", ip });
      return { error: "The system is currently in maintenance mode. Only administrators can sign in until maintenance finishes." };
    }
  }
  const key = await accountLockKey(user.username);
  const locked = lockedForSignIn(key, ip);
  if (locked) {
    await endPending();
    return { error: lockMessage(locked) };
  }

  const mode = form.get("mode") === "recovery" ? "recovery" : "code";
  const input = String(form.get(mode === "recovery" ? "recovery" : "code") || "").trim().slice(0, 20);

  if (mode === "code") {
    const secret = user.totp ? openSecret(user.totp.secret, "totp") : null;
    const step = secret ? verifyTotp(secret, input, user.totp?.lastStep ?? -1) : null;
    if (step !== null) {
      await updateUser(user.id, { totp: { ...user.totp!, lastStep: step } });
      await endPending();
      return finishSignIn(user, next, "password + authenticator code", ip, readClientHints(form.get("client")));
    }
  } else {
    const idx = matchRecoveryCode(input, user.recoveryCodes);
    if (idx >= 0) {
      const codes = (user.recoveryCodes ?? []).map((c, i) => (i === idx ? { ...c, usedAt: new Date().toISOString() } : c));
      await updateUser(user.id, { recoveryCodes: codes });
      await endPending();
      const left = codes.filter((c) => !c.usedAt).length;
      await logActivity({ username: user.username, action: "Used a recovery code", detail: `${left} left`, ip });
      return finishSignIn(user, next, "password + recovery code", ip, readClientHints(form.get("client")));
    }
  }

  await recordFailure(key, ip);
  await logActivity({ username: user.username, action: "Login failed", detail: mode === "code" ? "wrong authenticator code" : "wrong recovery code", ip });
  const nowLocked = lockedForSignIn(key, ip);
  if (nowLocked) {
    await endPending();
    return { error: lockMessage(nowLocked) };
  }
  return {
    step: "code",
    app: user.totp?.app,
    error: mode === "code" ? `That code isn't right or has expired. Enter the newest code from ${authAppName(user.totp?.app)}.` : "That recovery code isn't valid or was already used.",
  };
}

export async function cancelSecondStepAction(): Promise<FormState> {
  await endPending();
  return {};
}

/** Settings > Security: signed out after the chosen minutes without use (the browser asks; the page then goes to sign-in). */
export async function idleSignOutAction(): Promise<void> {
  const user = await getCurrentUser();
  if (user) {
    leavePresence(user.id, undefined, user.device?.id);
    const { security } = await getSettings();
    const idleMins = user.baseAuthLevel === "quick" ? QUICK_PIN_IDLE_MINUTES : security.idleSignOutMinutes;
    await logActivity({
      username: user.username,
      action: "Signed out (not used)",
      detail: `${idleMins} minutes without use${user.baseAuthLevel === "quick" ? " (Quick PIN session locked)" : ""}`,
      device: user.device?.label,
      deviceId: user.device?.id,
      ip: await clientIp(),
    });
  }
  await endSession();
}

export async function logoutAction() {
  const user = await getCurrentUser();
  const ip = await clientIp();
  if (user) {
    leavePresence(user.id, undefined, user.device?.id);
    if (user.hasQuickPin) {
      await logActivity({
        username: user.username,
        action: "PIN disabled",
        detail: "Quick PIN removed on sign-out",
        device: user.device?.label,
        deviceId: user.device?.id,
        ip,
      });
    }
    await logActivity({
      username: user.username,
      action: "Signed out",
      device: user.device?.label,
      deviceId: user.device?.id,
      ip,
    });
  }
  await revokeBrowserQuickPin();
  await endSession();
  redirect("/login");
}

// ---------- first-time setup: the Super Administrator ----------

const setupSchema = z
  .object({
    displayName: z.string().trim().min(1, "Enter your name.").max(80, "That name is too long (80 characters at most)."),
    username: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9._-]{3,32}$/, "Username: 3–32 letters, numbers, dot, dash or underscore."),
    password: z.string(),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: "The two passwords don't match.", path: ["confirm"] });

/**
 * Creates the Super Administrator from a name, a username and a password. Only works while there is none
 * (see setupState): on a fresh system anyone who opens it; when administrators already exist, only one of
 * them, signed in. An administrator who enters their own username turns their own account into it.
 */
export async function setupAction(_prev: FormState, form: FormData): Promise<FormState> {
  const state = await setupState();
  if (state === "done") redirect("/login");
  if (state === "open" && !(await firstSetupAllowedHere())) {
    await logActivity({ username: "guest", action: "Setup refused (not on the shop network)", ip: await clientIp() });
    return { error: `First-time setup only works on the shop PC or the shop network. Open ${localAppUrl()}/setup on the server PC.` };
  }
  const me = state === "admin" ? await getCurrentUser() : null;
  if (state === "admin" && me?.role !== "admin") redirect("/login?reason=setup");

  const parsed = setupSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { displayName, username, password } = parsed.data;
  const weak = passwordProblem(password, username, displayName, (await getSettings()).security.minPasswordLength);
  if (weak) return { error: weak };

  const taken = await getUserByUsername(username);
  const own = Boolean(taken && me && taken.id === me.id);
  if (taken && !own) {
    return { error: `The username "${taken.username}" is already used by another account. Pick a different one${me ? `, or enter your own (${me.username}) to make your account the Super Administrator` : ""}.` };
  }

  let user: AppUser;
  try {
    user = await saveSuperAdmin(
      { username, displayName, passwordHash: await bcrypt.hash(password, 12), permissions: MODULES.map((m) => m.key) },
      own ? taken!.id : undefined,
    );
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not create the Super Administrator." };
  }
  const ip = await clientIp();
  await logActivity({
    username: user.username,
    action: "Created Super Administrator",
    detail: own ? "first-time setup, own account promoted" : me ? `first-time setup, by ${me.username}` : "first-time setup",
    ip,
  });
  // Signed in as the new Super Administrator, on this device (always approved so fresh setup never locks itself out).
  let { device } = await registerSignIn(user, readClientHints(form.get("client")), ip);
  if (device.status !== "approved" || !device.allowAdmin) {
    device =
      (await updateDevice(device.id, (d) => ({
        ...d,
        status: "approved",
        allowAdmin: true,
        history: [...d.history, { at: new Date().toISOString(), by: user.username, action: "Approved during Super Administrator setup" }],
      }))) ?? device;
  }
  await startSession(user, device);

  const openRestore = form.get("openRestore") === "on";
  const safeRedirect = safeNextPath(form.get("next"));
  redirect(openRestore ? "/admin/system#restore" : safeRedirect || "/dashboard");
}

// ---------- own password ----------

const passwordSchema = z
  .object({ current: z.string().min(1, "Enter your current password."), password: z.string(), confirm: z.string() })
  .refine((v) => v.password === v.confirm, { message: "The two new passwords don't match.", path: ["confirm"] });

async function me(): Promise<{ session: SessionUser; full: AppUser }> {
  const s = await getCurrentUser();
  if (!s) redirect("/login");
  const full = await getUserById(s.id);
  if (!full) redirect("/login");
  return { session: s, full };
}

export async function changeOwnPasswordAction(_prev: FormState, form: FormData): Promise<FormState> {
  const { session, full } = await me();
  if (session.authLevel !== "full") {
    return { error: "Confirm your password first before changing your password.", stepUp: true };
  }
  const parsed = passwordSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (!(await bcrypt.compare(parsed.data.current, full.passwordHash))) return { error: "Your current password is not correct." };
  const minLen = (await getSettings()).security.minPasswordLength;
  const weak = passwordProblem(parsed.data.password, full.username, full.displayName, minLen);
  if (weak) return { error: weak };
  if (await bcrypt.compare(parsed.data.password, full.passwordHash)) return { error: "Choose a password different from the current one." };
  const updated = await updateUser(full.id, {
    passwordHash: await bcrypt.hash(parsed.data.password, 12),
    passwordChangedAt: new Date().toISOString(),
    sessionVersion: full.sessionVersion + 1,
  });
  const cancelledPins = await revokeAllQuickPinsForUser(full.id);
  await revokeBrowserQuickPin();
  await restartSession(updated); // keep this browser signed in (as a full session), sign out every other one
  const ip = await clientIp();
  if (cancelledPins > 0) {
    await logActivity({
      username: full.username,
      action: "PIN disabled",
      detail: `Cancelled Quick PIN across ${cancelledPins} device${cancelledPins === 1 ? "" : "s"} after password change`,
      ip,
    });
  }
  await logActivity({ username: full.username, action: "Changed own password", ip });
  return { ok: "Password changed. Other devices have been signed out and Quick PINs were cancelled." };
}

// ---------- own profile and devices ----------

/** The name shown in the menu and the activity log. The username can only be changed by an administrator. */
export async function updateOwnProfileAction(_prev: FormState, form: FormData): Promise<FormState> {
  const { session, full } = await me();
  if (session.authLevel !== "full") {
    return { error: "Confirm your password first before changing your profile.", stepUp: true };
  }
  const displayName = String(form.get("displayName") || "").trim().replace(/\s+/g, " ");
  if (!displayName) return { error: "Enter your name." };
  if (displayName.length > 60) return { error: "Keep your name to 60 characters." };
  if (displayName === full.displayName) return { ok: "Nothing to change." };
  await updateUser(full.id, { displayName });
  await logActivity({ username: full.username, action: "Changed own name", detail: `${full.displayName} to ${displayName}`, ip: await clientIp() });
  return { ok: "Name saved." };
}

/** Signs out every other browser and phone; this one stays signed in. Also cancels Quick PIN on every device. */
export async function signOutOtherDevicesAction(): Promise<FormState> {
  const { session, full } = await me();
  if (session.authLevel !== "full") {
    return { error: "Confirm your password first before signing out all devices.", stepUp: true };
  }
  const updated = await updateUser(full.id, { sessionVersion: full.sessionVersion + 1 });
  const cancelledPins = await revokeAllQuickPinsForUser(full.id);
  await revokeBrowserQuickPin();
  await restartSession(updated);
  const ip = await clientIp();
  if (cancelledPins > 0) {
    await logActivity({
      username: full.username,
      action: "PIN disabled",
      detail: `Cancelled Quick PIN across ${cancelledPins} device${cancelledPins === 1 ? "" : "s"}`,
      ip,
    });
  }
  await logActivity({ username: full.username, action: "Signed out other devices", ip });
  return { ok: "Every other device has been signed out and Quick PINs were cancelled." };
}

// ---------- two-step sign-in (authenticator app) ----------

export interface TwoStepSetup {
  secret: string;
  qr: string; // data: URL of the QR code
  app: AuthApp;
  /** How the account is named inside the app. */
  issuer: string;
  account: string;
}

/**
 * Starts setup for the chosen app (Google or Microsoft Authenticator): a new secret kept on the user
 * (encrypted) until a code from the app proves it was scanned. Also used to move to another app or phone
 * while two-step sign-in is on; the current app keeps working until the new one is confirmed.
 */
export async function beginTwoStepSetupAction(app: AuthApp): Promise<TwoStepSetup | { error: string; stepUp?: boolean }> {
  const { session, full } = await me();
  if (session.authLevel !== "full") {
    return { error: "Confirm your password first before changing two-step sign-in.", stepUp: true };
  }
  if (!isAuthApp(app)) return { error: "Choose Google Authenticator or Microsoft Authenticator." };
  const secret = newTotpSecret();
  await updateUser(full.id, { totpPending: { secret: sealSecret(secret, "totp"), createdAt: new Date().toISOString(), app } });
  const { companyName, branding } = await getSettings();
  const issuer = `${companyName} ${branding.systemName}`.trim().slice(0, 60);
  const qr = await QRCode.toDataURL(otpauthUri(secret, full.username, issuer), { margin: 1, width: 220, errorCorrectionLevel: "M" });
  return { secret: secret.replace(/(.{4})/g, "$1 ").trim(), qr, app, issuer, account: full.username };
}

/** Checks the account's own code before its two-step sign-in is changed. Returns the message to show when refused. */
async function ownCodeProblem(full: AppUser, value: unknown, what: string): Promise<string | null> {
  const r = await confirmSecondFactor(full.id, value);
  if (r.ok) return null;
  if (r.reason !== "required") {
    await logActivity({ username: full.username, action: "Two-step code refused", detail: `${what}: ${r.reason === "limited" ? "too many wrong codes" : "wrong code"}`, ip: await clientIp() });
  }
  return r.error;
}

export async function confirmTwoStepAction(_prev: FormState, form: FormData): Promise<FormState> {
  const { session, full } = await me();
  if (session.authLevel !== "full") {
    return { error: "Confirm your password first before changing two-step sign-in.", stepUp: true };
  }
  const password = String(form.get("password") || "");
  const code = String(form.get("code") || "");
  if (!(await bcrypt.compare(password, full.passwordHash))) return { error: "Your password is not correct." };
  const pending = full.totpPending;
  if (!pending || Date.now() - Date.parse(pending.createdAt) > 15 * 60_000) return { error: "The setup expired. Start again to get a new QR code." };
  const secret = openSecret(pending.secret, "totp");
  const step = secret ? verifyTotp(secret, code) : null;
  if (step === null) return { error: "That code doesn't match. Check the phone's time is correct and enter the newest code." };
  const app = isAuthApp(pending.app) ? pending.app : undefined;

  if (full.totp) {
    // Moving to another app or phone: the old app (or a recovery code) must agree first, so someone using
    // an unattended signed-in browser can't swap in their own phone. Recovery codes stay as they are.
    const refused = await ownCodeProblem(full, form.get("current"), "moving to another app");
    if (refused) return { error: `Code from the app you use now: ${refused}` };
    await updateUser(full.id, { totp: { secret: pending.secret, enabledAt: new Date().toISOString(), lastStep: step, app }, totpPending: undefined });
    await logActivity({ username: full.username, action: "Moved two-step sign-in to another app", detail: authAppName(app), ip: await clientIp() });
    return { ok: `Two-step sign-in now uses ${authAppName(app)}. The old app no longer works for this account.` };
  }

  const { codes, stored } = newRecoveryCodes();
  const updated = await updateUser(full.id, {
    totp: { secret: pending.secret, enabledAt: new Date().toISOString(), lastStep: step, app },
    totpPending: undefined,
    recoveryCodes: stored,
    sessionVersion: full.sessionVersion + 1, // other browsers signed in without the code are signed out
  });
  await restartSession(updated);
  await logActivity({ username: full.username, action: "Turned on two-step sign-in", detail: authAppName(app), ip: await clientIp() });
  return { ok: "Two-step sign-in is on. Save these recovery codes now.", codes };
}

export async function disableTwoStepAction(_prev: FormState, form: FormData): Promise<FormState> {
  const { session, full } = await me();
  if (session.authLevel !== "full") {
    return { error: "Confirm your password first before turning off two-step sign-in.", stepUp: true };
  }
  if (!full.totp) return { error: "Two-step sign-in is already off." };
  const { security } = await getSettings();
  if (twoStepRequired(security.requireTwoStep, full.role)) return { error: "Two-step sign-in is required for your account by an administrator, so it can't be turned off." };
  if (!(await bcrypt.compare(String(form.get("password") || ""), full.passwordHash))) return { error: "Your password is not correct." };
  const refused = await ownCodeProblem(full, form.get("code"), "turning off two-step");
  if (refused) return { error: refused };
  await updateUser(full.id, { totp: undefined, recoveryCodes: undefined, totpPending: undefined });
  await logActivity({ username: full.username, action: "Turned off two-step sign-in", ip: await clientIp() });
  return { ok: "Two-step sign-in is off." };
}

export async function newRecoveryCodesAction(_prev: FormState, form: FormData): Promise<FormState> {
  const { session, full } = await me();
  if (session.authLevel !== "full") {
    return { error: "Confirm your password first before generating recovery codes.", stepUp: true };
  }
  if (!full.totp) return { error: "Turn on two-step sign-in first." };
  if (!(await bcrypt.compare(String(form.get("password") || ""), full.passwordHash))) return { error: "Your password is not correct." };
  const refused = await ownCodeProblem(full, form.get("code"), "making new recovery codes");
  if (refused) return { error: refused };
  const fresh = await getUserById(full.id);
  const { codes, stored } = newRecoveryCodes();
  await updateUser(fresh!.id, { recoveryCodes: stored });
  await logActivity({ username: full.username, action: "Made new recovery codes", ip: await clientIp() });
  return { ok: "New recovery codes made. The old ones no longer work.", codes };
}
