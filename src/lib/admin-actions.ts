"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { clientIp, requireAdmin, requireLiveAdmin, type SessionUser } from "@/lib/auth/session";
import type { FormState } from "@/lib/auth/actions";
import { passwordProblem } from "@/lib/auth/password-policy";
import { confirmSecondFactor } from "@/lib/auth/second-factor";
import { revokeAllQuickPinsForUser, revokeQuickPinsForDeviceId } from "@/lib/auth/quick-pin-store";
import {
  AccountChangedError,
  createUser,
  deleteUser,
  getLiveSettings,
  getUserById,
  listUsers,
  logActivity,
  MODULES,
  newId,
  pruneActivity,
  saveSettings,
  updateSettings,
  updateUser,
  type AppUser,
  type DefaultPeriod,
  type ModuleKey,
  type Role,
  type StartScreen,
} from "@/lib/store";
import { clearQueryCache, resetPerformanceMetrics, trimQueryCache } from "@/lib/db";
import { clearDataRangeCache, getDataRange } from "@/lib/queries/common";
import { planRestore } from "@/lib/settings-restore";
import {
  copySettingsAside,
  CSV_EXPORT_POLICIES,
  HAZARD_ALARM_MODES,
  HIDE_ON_SIGN_IN,
  LIVE_SALES_CHANNELS,
  PRINT_POLICIES,
  SCREEN_WATERMARK_MODES,
  type CsvExportPolicy,
  type HazardAlarmMode,
  type HideOnSignIn,
  type LiveSalesChannel,
  type PrintPolicy,
  type ScreenWatermarkMode,
} from "@/lib/store";
import { parseAllowedIps } from "@/lib/auth/ip-fence";
import { COST_IDLE_DISPLAY, COST_REVEAL_MODES, COST_VIEWER_ACCESS, duplicateCostCodeSymbols, type CostCodeDigits, type CostIdleDisplay, type CostRevealMode, type CostViewerAccess } from "@/lib/cost-code";
import { countEnabledLiveSalesFields, detectLiveSalesPreset, LIVE_SALES_FIELD_KEYS, type LiveSalesPopupFields } from "@/lib/live-sale-math";
import { hoursText, TIME } from "@/lib/auth/hours";
import { clearAllLockouts } from "@/lib/auth/lockouts";
import { accountName, listSalesCustomers, monthlyTotals } from "@/lib/queries/reports";
import { listSeries } from "@/lib/queries/vouchers";
import { listAccountGroups } from "@/lib/queries/accounts";
import { VCH } from "@/lib/busy";
import { deleteDevice, getDevice, getSettings, listDevices, updateDevice } from "@/lib/store";
import { sealSecret } from "@/lib/secrets";
import { deviceCode } from "@/lib/auth/devices";
import { isSuperAdmin, isSuperAdminUsername, superAdminNames } from "@/lib/auth/super-admin";
import { deviceSummary } from "@/lib/device-info";
import { clearDevicePresence, clearUserPresence, renameDevicePresence } from "@/lib/presence";
import { apiKey, checkKey, keyHint } from "@/lib/ai/deepseek";

const moduleKeys = MODULES.map((m) => m.key) as [ModuleKey, ...ModuleKey[]];

function readPermissions(form: FormData): ModuleKey[] {
  return form.getAll("permissions").map(String).filter((p): p is ModuleKey => moduleKeys.includes(p as ModuleKey));
}

const usernameRule = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9._-]{3,32}$/, "Username: 3–32 letters, numbers, dot, dash or underscore.");

const createSchema = z.object({
  displayName: z.string().trim().min(1, "Enter the person's name."),
  username: usernameRule,
  password: z.string(),
  role: z.enum(["admin", "viewer"]),
});

async function activeAdminCount(excludeId?: string) {
  return (await listUsers()).filter((u) => u.role === "admin" && u.active && u.id !== excludeId).length;
}

function devMeta(admin: { device?: { id: string; label?: string } | null }) {
  return admin.device ? { device: admin.device.label, deviceId: admin.device.id } : {};
}

async function isSuperAdminDevice(d: { users: { username: string }[] } | undefined): Promise<boolean> {
  if (!d) return false;
  const names = superAdminNames(await listUsers());
  return d.users.some((u) => names.has(u.username.trim().toLowerCase()));
}

function fullAuthBlock(admin: SessionUser): FormState | null {
  if (admin.authLevel !== "full") {
    return { error: "Confirm your password first before changing settings, users, or security controls.", stepUp: true };
  }
  return null;
}

/**
 * For account changes that could be used to get around two-step sign-in: with a stolen session, someone could remove
 * a second step, set another administrator's password, or make a new administrator without one, and then restore a
 * database as that account. An administrator who uses two-step sign-in confirms these with a current code.
 */
async function secondFactorBlock(admin: SessionUser, form: FormData, what: string): Promise<FormState | null> {
  const r = await confirmSecondFactor(admin.id, form.get("twoStepCode"));
  if (r.ok) return null;
  if (r.reason !== "required") {
    await logActivity({
      username: admin.username,
      action: "Two-step code refused",
      detail: `${what}: ${r.reason === "limited" ? "too many wrong codes" : "wrong code"}`,
      ...devMeta(admin),
      ip: await clientIp(),
    });
  }
  return { error: r.reason === "required" ? undefined : r.error, needsCode: true };
}

/** Saves a change to the account that was just checked, or says so when it was changed in the meantime. */
async function updateCheckedUser(target: AppUser, patch: Parameters<typeof updateUser>[1]): Promise<FormState | null> {
  try {
    await updateUser(target.id, patch, target);
    return null;
  } catch (err) {
    if (err instanceof AccountChangedError) return { error: err.message };
    throw err;
  }
}

export async function createUserAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const parsed = createSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const minLen = (await getSettings()).security.minPasswordLength;
  const weak = passwordProblem(parsed.data.password, parsed.data.username, parsed.data.displayName, minLen);
  if (weak) return { error: weak };
  const permissions = parsed.data.role === "admin" ? moduleKeys : readPermissions(form);
  if (parsed.data.role === "viewer" && permissions.length === 0) {
    return { error: "Pick at least one screen this user can open." };
  }
  // The founder's username carries Super Administrator rights on older installs, so it can't be handed out.
  if (isSuperAdminUsername(parsed.data.username)) return { error: `The username "${parsed.data.username}" is reserved. Pick another.` };
  if (parsed.data.role === "admin") {
    const block = await secondFactorBlock(admin, form, `adding administrator ${parsed.data.username}`);
    if (block) return block;
  }
  try {
    const user = await createUser({
      username: parsed.data.username,
      displayName: parsed.data.displayName,
      passwordHash: await bcrypt.hash(parsed.data.password, 12),
      role: parsed.data.role as Role,
      permissions: [...permissions],
      active: true,
      passwordChangedAt: new Date().toISOString(),
    });
    await logActivity({ username: admin.username, action: "Created user", detail: `${user.username} (${user.role})`, ...devMeta(admin), ip: await clientIp() });
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not create the user." };
  }
  revalidatePath("/admin/users");
  return { ok: `User ${parsed.data.username} created.` };
}

const editSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().trim().min(1, "Enter the person's name."),
  role: z.enum(["admin", "viewer"]),
  active: z.enum(["on"]).optional(),
});

export async function updateUserAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const parsed = editSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const target = await getUserById(parsed.data.id);
  if (!target) return { error: "That user no longer exists." };

  const role = parsed.data.role as Role;
  const active = parsed.data.active === "on";
  const permissions = role === "admin" ? [...moduleKeys] : readPermissions(form);
  if (role === "viewer" && permissions.length === 0) return { error: "Pick at least one screen this user can open." };

  if (isSuperAdmin(target) && !isSuperAdmin(admin)) {
    return { error: "Only the Super Administrator can modify this account." };
  }
  if (isSuperAdmin(target) && (role !== "admin" || !active)) {
    return { error: "The Super Administrator must remain an active administrator." };
  }

  const losesAdmin = target.role === "admin" && target.active && (role !== "admin" || !active);
  if (losesAdmin && (await activeAdminCount(target.id)) === 0) {
    return { error: "Keep at least one active administrator." };
  }
  if (target.id === admin.id && (!active || role !== "admin")) {
    return { error: "You can't disable or demote your own account. Ask another administrator." };
  }

  // Making someone an administrator (even a disabled one), or switching a disabled administrator back on.
  if (role === "admin" && (target.role !== "admin" || (active && !target.active))) {
    const block = await secondFactorBlock(admin, form, `giving ${target.username} administrator access`);
    if (block) return block;
  }

  // Disabling or changing role signs the user out everywhere.
  const bump = target.active !== active || target.role !== role ? 1 : 0;
  const problem = await updateCheckedUser(target, {
    displayName: parsed.data.displayName,
    role,
    active,
    permissions,
    sessionVersion: target.sessionVersion + bump,
  });
  if (problem) return problem;
  if (bump) {
    clearUserPresence(target.id);
    await revokeAllQuickPinsForUser(target.id);
  }
  await logActivity({
    username: admin.username,
    action: "Updated user",
    detail: `${target.username}: ${role}, ${active ? "active" : "disabled"}, screens: ${permissions.join(", ")}`,
    ...devMeta(admin),
    ip: await clientIp(),
  });
  revalidatePath("/admin/users");
  return { ok: `Saved changes to ${target.username}.` };
}

export async function resetPasswordAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const id = String(form.get("id") || "");
  const password = String(form.get("password") || "");
  const target = await getUserById(id);
  if (!target) return { error: "That user no longer exists." };
  if (isSuperAdmin(target) && !isSuperAdmin(admin)) {
    return { error: "Only the Super Administrator can reset this account's password." };
  }
  const minLen = (await getSettings()).security.minPasswordLength;
  const weak = passwordProblem(password, target.username, target.displayName, minLen);
  if (weak) return { error: weak };
  const block = await secondFactorBlock(admin, form, `resetting the password of ${target.username}`);
  if (block) return block;
  await updateUser(id, { passwordHash: await bcrypt.hash(password, 12), passwordChangedAt: new Date().toISOString(), sessionVersion: target.sessionVersion + 1 });
  await revokeAllQuickPinsForUser(id);
  clearUserPresence(id);
  await logActivity({ username: admin.username, action: "Reset password", detail: target.username, ...devMeta(admin), ip: await clientIp() });
  revalidatePath("/admin/users");
  return { ok: `Password reset for ${target.username}. They have been signed out and their Quick PINs were cancelled.` };
}

/** Immediately signs a user out of every active browser and phone session without disabling their account. */
export async function signOutUserAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const id = String(form.get("id") || "");
  const target = await getUserById(id);
  if (!target) return { error: "That user no longer exists." };
  if (target.id === admin.id) return { error: "That's your own account. Use Sign out in the menu instead." };
  if (isSuperAdmin(target) && !isSuperAdmin(admin)) {
    return { error: "You cannot sign out the Super Administrator." };
  }
  await updateUser(id, { sessionVersion: target.sessionVersion + 1 });
  await revokeAllQuickPinsForUser(id);
  clearUserPresence(id);
  await logActivity({ username: admin.username, action: "Signed out user", detail: target.username, ...devMeta(admin), ip: await clientIp() });
  revalidatePath("/admin/users");
  return { ok: `Signed out ${target.username} from all devices.` };
}

/** Blocks (disables + signs out everywhere) or unblocks a user account in one click. */
export async function toggleBlockUserAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const id = String(form.get("id") || "");
  const block = String(form.get("block") || "") === "1";
  const target = await getUserById(id);
  if (!target) return { error: "That user no longer exists." };
  if (isSuperAdmin(target)) {
    return { error: "The Super Administrator cannot be blocked or disabled." };
  }
  if (target.id === admin.id && block) {
    return { error: "You can't block your own account. Ask another administrator." };
  }
  if (block && target.role === "admin" && target.active && (await activeAdminCount(target.id)) === 0) {
    return { error: "Keep at least one active administrator." };
  }
  if (block) {
    const problem = await updateCheckedUser(target, { active: false, sessionVersion: target.sessionVersion + 1 });
    if (problem) return problem;
    await revokeAllQuickPinsForUser(id);
    clearUserPresence(id);
    await logActivity({ username: admin.username, action: "Blocked user", detail: target.username, ...devMeta(admin), ip: await clientIp() });
    revalidatePath("/admin/users");
    return { ok: `Blocked ${target.username} and signed them out everywhere.` };
  }
  if (target.role === "admin" && !target.active) {
    // The one-click button has no field for a code; the Edit form does.
    const refused = await secondFactorBlock(admin, form, `unblocking administrator ${target.username}`);
    if (refused) return { error: refused.error ?? 'Unblocking an administrator needs your two-step code. Open Edit, tick "Account is active", then save.' };
  }
  const problem = await updateCheckedUser(target, { active: true });
  if (problem) return problem;
  await logActivity({ username: admin.username, action: "Unblocked user", detail: target.username, ...devMeta(admin), ip: await clientIp() });
  revalidatePath("/admin/users");
  return { ok: `Unblocked ${target.username}. They can sign in again.` };
}

/** For someone who lost their phone: removes their authenticator and recovery codes. */
export async function resetTwoStepAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const id = String(form.get("id") || "");
  const target = await getUserById(id);
  if (!target) return { error: "That user no longer exists." };
  if (isSuperAdmin(target) && !isSuperAdmin(admin)) {
    return { error: "Only the Super Administrator can reset two-step on this account." };
  }
  if (!target.totp) return { error: `${target.username} doesn't use two-step sign-in.` };
  if (target.id === admin.id) return { error: "This is your own account. Change or turn off two-step sign-in under My account." };
  const block = await secondFactorBlock(admin, form, `resetting two-step sign-in of ${target.username}`);
  if (block) return block;
  await updateUser(id, { totp: undefined, totpPending: undefined, recoveryCodes: undefined, sessionVersion: target.sessionVersion + 1 });
  await revokeAllQuickPinsForUser(id);
  clearUserPresence(id);
  await logActivity({ username: admin.username, action: "Reset two-step sign-in", detail: target.username, ...devMeta(admin), ip: await clientIp() });
  revalidatePath("/admin/users");
  return { ok: `Two-step sign-in removed for ${target.username}. They have been signed out and can set it up again.` };
}

export async function deleteUserAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const id = String(form.get("id") || "");
  const target = await getUserById(id);
  if (!target) return { error: "That user no longer exists." };
  if (isSuperAdmin(target)) return { error: "The Super Administrator cannot be deleted." };
  if (target.id === admin.id) return { error: "You can't delete your own account." };
  if (target.role === "admin" && target.active && (await activeAdminCount(target.id)) === 0) {
    return { error: "Keep at least one active administrator." };
  }
  await revokeAllQuickPinsForUser(id);
  await deleteUser(id);
  clearUserPresence(id);
  await logActivity({ username: admin.username, action: "Deleted user", detail: target.username, ...devMeta(admin), ip: await clientIp() });
  revalidatePath("/admin/users");
  return { ok: `Deleted ${target.username}.` };
}

// ---------- settings ----------

const text = (form: FormData, key: string, max: number) => String(form.get(key) ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const intIn = (form: FormData, key: string, min: number, max: number): number | null => {
  const n = Number(String(form.get(key) ?? "").trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};
async function demoSettingsBlock(admin: SessionUser): Promise<FormState | null> {
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  if (!admin.isDemo) return null;
  const live = await getLiveSettings();
  if (!live.demoMode.allowDemoSettingsEdit) {
    return { error: "Demo Settings are currently read-only (controlled by the Super Admin)." };
  }
  return null;
}

async function done(admin: { username: string; isDemo?: boolean; device?: { id: string; label?: string } | null }, action: string, detail: string, everywhere = false) {
  if (!admin.isDemo) {
    await logActivity({ username: admin.username, action, detail, ...devMeta(admin), ip: await clientIp() });
  }
  revalidatePath(everywhere ? "/" : "/admin/settings", everywhere ? "layout" : "page");
}

export async function saveBusinessAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const companyName = text(form, "companyName", 60);
  if (!companyName) return { error: "Enter a company name." };
  const email = text(form, "email", 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "That email address doesn't look right." };
  const business = {
    address: text(form, "address", 160),
    phone: text(form, "phone", 40),
    email,
    priceListNote: text(form, "priceListNote", 200),
  };
  await saveSettings({ companyName, business });
  await done(admin, "Changed settings", `Business details (${companyName})`, true);
  return { ok: "Business details saved." };
}

/** Settings > Branding: the system name, sign-in tagline and footers (the images are uploaded separately). */
export async function saveBrandingAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const systemName = text(form, "systemName", 40);
  if (!systemName) return { error: "Enter a system name, e.g. Back Office." };
  const next = {
    systemName,
    tagline: text(form, "tagline", 120),
    footer: text(form, "footer", 200),
    loginFooter: text(form, "loginFooter", 200),
    printFooter: text(form, "printFooter", 200),
  };
  await updateSettings((s) => ({ ...s, branding: { ...s.branding, ...next } }));
  await done(admin, "Changed settings", `Branding (${systemName})`, true);
  return { ok: "Branding saved. Open another page to see it everywhere." };
}

export async function savePricingAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const priceLabels = {
    list: text(form, "list", 40),
    counter: text(form, "counter", 40),
    loose: text(form, "loose", 40),
    purchase: text(form, "purchase", 40),
  };
  const mode = String(form.get("dealerMode") ?? "auto");
  let dealerSeries: number[] | null = null;
  if (mode === "chosen") {
    dealerSeries = [...new Set(form.getAll("dealerSeries").map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))];
    if (!dealerSeries.length) return { error: "Tick at least one series as dealer sales, or choose the automatic option." };
  }
  await saveSettings({ priceLabels, dealerSeries });
  await done(admin, "Changed settings", `Price names and dealer series (${dealerSeries ? dealerSeries.length + " chosen" : "automatic"})`, true);
  return { ok: "Saved. Pages use the new names straight away." };
}

/** Saves the 0–9 Cost Code cipher and hold-to-reveal display policy (Settings > Prices & channels). */
export async function saveCostCodeAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const enabled = form.get("enabled") === "on";
  const digits = Array.from({ length: 10 }, (_, i) =>
    String(form.get(`d${i}`) ?? "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "")
      .slice(0, 3),
  ) as CostCodeDigits;

  if (enabled) {
    const emptyIdx = digits.findIndex((d) => !d);
    if (emptyIdx >= 0) return { error: `Enter a code letter or symbol for digit ${emptyIdx}.` };
    const dups = duplicateCostCodeSymbols(digits);
    if (dups.length > 0) {
      const first = dups[0]!;
      return { error: `Code "${first.symbol}" is used for more than one digit (${first.digits.join(" and ")}). Use a unique letter for each digit 0–9.` };
    }
  }

  const idleRaw = String(form.get("idleDisplay") ?? "masked");
  const revealRaw = String(form.get("revealMode") ?? "both");
  const viewerRaw = String(form.get("allowViewers") ?? "code");
  if (!COST_IDLE_DISPLAY.includes(idleRaw as CostIdleDisplay)) return { error: "Choose what is shown before holding." };
  if (!COST_REVEAL_MODES.includes(revealRaw as CostRevealMode)) return { error: "Choose what holding reveals." };
  if (!COST_VIEWER_ACCESS.includes(viewerRaw as CostViewerAccess)) return { error: "Choose viewer cost-code access." };

  const cur = (await getSettings()).costCode;
  const finalDigits = digits.map((d, i) => d || cur.digits[i] || String(i)) as CostCodeDigits;
  await saveSettings({
    costCode: {
      enabled,
      digits: finalDigits,
      idleDisplay: idleRaw as CostIdleDisplay,
      revealMode: revealRaw as CostRevealMode,
      allowViewers: viewerRaw as CostViewerAccess,
    },
  });
  await done(
    admin,
    "Changed settings",
    `Cost code (0–9): ${enabled ? "on" : "off"}, default=${idleRaw}, hold=${revealRaw}, viewers=${viewerRaw}`,
    true,
  );
  return {
    ok: enabled
      ? "Cost code (0–9) saved. Press and hold any cost pill in Quick Lookup or Price list to reveal."
      : "Cost code disabled. Exact purchase prices remain admin-only on hold.",
  };
}

export async function saveThresholdsAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const restockDays = intIn(form, "restockDays", 1, 90);
  const slowDays = intIn(form, "slowDays", 7, 730);
  const minMarginRaw = Number(String(form.get("minMarginPct") ?? "8").trim());
  const overdueAlertDays = intIn(form, "overdueAlertDays", 15, 365);
  const creditRaw = Number(String(form.get("creditExposureLimit") ?? "0").replace(/,/g, "").trim() || "0");
  const priceDriftRaw = Number(String(form.get("priceChangeAlertPct") ?? "5").trim());

  if (restockDays === null) return { error: "Restock warning: a whole number of days from 1 to 90." };
  if (slowDays === null) return { error: "Slow stock: a whole number of days from 7 to 730." };
  if (!Number.isFinite(minMarginRaw) || minMarginRaw < 0 || minMarginRaw > 60) return { error: "Minimum margin warning: 0% to 60%." };
  if (overdueAlertDays === null) return { error: "Overdue credit warning: 15 to 365 days." };
  if (!Number.isFinite(creditRaw) || creditRaw < 0 || creditRaw > 1e10) return { error: "Customer credit watch limit: 0 (off) or a valid LKR amount." };
  if (!Number.isFinite(priceDriftRaw) || priceDriftRaw < 0.5 || priceDriftRaw > 50) return { error: "Price/cost change alert: 0.5% to 50%." };

  const minMarginPct = Math.round(minMarginRaw * 10) / 10;
  const creditExposureLimit = Math.round(creditRaw);
  const priceChangeAlertPct = Math.round(priceDriftRaw * 10) / 10;

  await saveSettings({
    thresholds: {
      restockDays,
      slowDays,
      minMarginPct,
      overdueAlertDays,
      creditExposureLimit,
      priceChangeAlertPct,
    },
  });
  await done(
    admin,
    "Changed settings",
    `Risk guardrails: restock <${restockDays}d, slow >${slowDays}d, min margin ${minMarginPct}%, overdue >${overdueAlertDays}d, price drift >=${priceChangeAlertPct}%${creditExposureLimit ? `, credit watch Rs ${creditExposureLimit.toLocaleString("en-LK")}` : ""}`,
    true,
  );
  return { ok: "Stock, margin, credit, and price drift guardrails saved." };
}

const LIVE_SALES_INTERVALS = [5, 10, 15, 30, 60];

/** Settings > Alerts & limits: real-time popup alerts when a new sale appears in BUSY Tran1. */
export async function saveLiveSalesAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const enabled = form.get("enabled") === "on";
  const windowsNotifications = form.get("windowsNotifications") === "on";
  const sound = form.get("sound") === "on";
  const intervalSeconds = Number(form.get("intervalSeconds") ?? 10);
  const audienceRaw = String(form.get("audience") ?? "everyone");
  const channelRaw = String(form.get("channelFilter") ?? "all");
  const minRaw = Number(String(form.get("minAmount") ?? "0").replace(/,/g, "").trim() || "0");
  const highRaw = Number(String(form.get("highValueThreshold") ?? "100000").replace(/,/g, "").trim() || "0");
  const quietHoursEnabled = form.get("quietHoursEnabled") === "on";
  const quietFrom = String(form.get("quietFrom") ?? "20:00").trim();
  const quietTo = String(form.get("quietTo") ?? "07:00").trim();

  const hasFieldInputs = form.get("hasPopupFields") === "1";
  const curFields = (await getSettings()).liveSales.fields;
  const fields: LiveSalesPopupFields = hasFieldInputs
    ? (Object.fromEntries(
        LIVE_SALES_FIELD_KEYS.map((k) => [k, form.get(`field_${k}`) === "on"]),
      ) as LiveSalesPopupFields)
    : curFields;

  if (!LIVE_SALES_INTERVALS.includes(intervalSeconds)) return { error: "Choose one of the listed check intervals." };
  if (audienceRaw !== "everyone" && audienceRaw !== "admins") return { error: "Choose who receives live sales notifications." };
  if (!LIVE_SALES_CHANNELS.includes(channelRaw as LiveSalesChannel)) return { error: "Choose a valid sales channel filter." };
  if (!Number.isFinite(minRaw) || minRaw < 0 || minRaw > 1e9) return { error: "Minimum bill amount must be 0 or a positive LKR value." };
  if (!Number.isFinite(highRaw) || highRaw < 0 || highRaw > 1e9) return { error: "High-value VIP threshold must be 0 (off) or a positive LKR value." };
  if (quietHoursEnabled && (!TIME.test(quietFrom) || !TIME.test(quietTo))) return { error: "Enter quiet hours as HH:MM, e.g. 20:00 and 07:00." };
  if (countEnabledLiveSalesFields(fields) === 0) {
    return { error: "Select at least one detail to display on the live sales popup." };
  }

  const audience = audienceRaw as "everyone" | "admins";
  const channelFilter = channelRaw as LiveSalesChannel;
  const minAmount = Math.round(minRaw);
  const highValueThreshold = Math.round(highRaw);
  const activeFieldNames = LIVE_SALES_FIELD_KEYS.filter((k) => fields[k]);
  const presetName = detectLiveSalesPreset(fields);

  await updateSettings((s) => ({
    ...s,
    liveSales: {
      enabled,
      windowsNotifications,
      sound,
      intervalSeconds,
      audience,
      minAmount,
      channelFilter,
      highValueThreshold,
      quietHoursEnabled,
      quietFrom,
      quietTo,
      fields,
    },
  }));
  await done(
    admin,
    "Changed settings",
    enabled
      ? `Live sales alerts: on (${intervalSeconds}s, ${audience}, details=${presetName}[${activeFieldNames.join(",")}], windows=${windowsNotifications ? "on" : "off"}, sound=${sound ? "on" : "off"}, channel=${channelFilter}, min=Rs ${minAmount.toLocaleString("en-LK")}, VIP>=Rs ${highValueThreshold.toLocaleString("en-LK")}, quiet=${quietHoursEnabled ? `${quietFrom}-${quietTo}` : "off"})`
      : `Live sales notifications: off (details=${presetName}[${activeFieldNames.join(",")}])`,
    true,
  );
  return {
    ok: enabled
      ? `Live sales alerts saved (${activeFieldNames.length} popup detail${activeFieldNames.length === 1 ? "" : "s"} · ${intervalSeconds}s · ${channelFilter} channels${minAmount ? ` · bills ≥ Rs ${minAmount.toLocaleString("en-LK")}` : ""}).`
      : "Live sales notifications turned off (your popup detail choices were saved).",
  };
}

const NEG_STOCK_INTERVALS = [10, 15, 30, 60];
const HAZARD_WINDOW_CHOICES = [0, 1, 7, 30];

/** Settings > Alerts & limits: hazard warning alarm when a product is sold under or into negative stock. */
export async function saveNegativeStockAlertsAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const enabled = form.get("enabled") === "on";
  const alarmModeRaw = String(form.get("alarmMode") ?? (form.get("sound") === "on" ? "siren" : "off"));
  const showDashboardHazard = form.get("showDashboardHazard") === "on";
  const hazardWindowDays = Number(form.get("hazardWindowDays") ?? 7);
  const browserNotification = form.get("browserNotification") === "on";
  const sticky = form.get("sticky") === "on";
  const logToActivity = form.get("logToActivity") === "on";
  const respectQuietHours = form.get("respectQuietHours") === "on";
  const intervalSeconds = Number(form.get("intervalSeconds") ?? 15);
  const audienceRaw = String(form.get("audience") ?? "admins");
  const minDeficitRaw = Number(String(form.get("minDeficit") ?? "0").replace(/,/g, "").trim() || "0");

  if (!HAZARD_ALARM_MODES.includes(alarmModeRaw as HazardAlarmMode)) return { error: "Choose a valid hazard alarm sound mode." };
  if (!HAZARD_WINDOW_CHOICES.includes(hazardWindowDays)) return { error: "Choose one of the listed dashboard hazard lookback windows." };
  if (!NEG_STOCK_INTERVALS.includes(intervalSeconds)) return { error: "Choose one of the listed check intervals." };
  if (audienceRaw !== "admins" && audienceRaw !== "everyone") return { error: "Choose who receives negative stock hazard alerts." };
  if (!Number.isFinite(minDeficitRaw) || minDeficitRaw < 0 || minDeficitRaw > 100000) {
    return { error: "Minimum negative deficit must be 0 (any negative stock) up to 100,000 units." };
  }

  const alarmMode = alarmModeRaw as HazardAlarmMode;
  const sound = alarmMode !== "off";
  const audience = audienceRaw as "admins" | "everyone";
  const minDeficit = Math.round(minDeficitRaw * 100) / 100;

  await updateSettings((s) => ({
    ...s,
    negativeStockAlerts: {
      enabled,
      sound,
      alarmMode,
      showDashboardHazard,
      hazardWindowDays,
      browserNotification,
      sticky,
      intervalSeconds,
      audience,
      minDeficit,
      logToActivity,
      respectQuietHours,
    },
  }));
  await done(
    admin,
    "Changed settings",
    enabled
      ? `Negative stock hazard alarm: on (${alarmMode}, ${intervalSeconds}s, ${audience}, threshold<${minDeficit > 0 ? `-${minDeficit}` : "0"}, dashboard=${showDashboardHazard ? `${hazardWindowDays || "FY"}d` : "off"}, sticky=${sticky ? "yes" : "no"}, desktop=${browserNotification ? "on" : "off"}, audit=${logToActivity ? "on" : "off"})`
      : `Negative stock hazard alarm: off (dashboard hazard=${showDashboardHazard ? "on" : "off"})`,
    true,
  );
  return {
    ok: enabled
      ? `Negative stock hazard alarm saved (${alarmMode === "siren" ? "continuous siren" : alarmMode === "pulse" ? "warning klaxon" : "visual only"} · ${intervalSeconds}s · ${audience === "admins" ? "admins only" : "sales & stock staff"}).`
      : "Live negative stock hazard alarm turned off.",
  };
}

export async function saveSecurityAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const sessionHours = intIn(form, "sessionHours", 1, 168);
  const lockAttempts = intIn(form, "lockAttempts", 3, 20);
  const lockMinutes = intIn(form, "lockMinutes", 1, 1440);
  const rule = String(form.get("requireTwoStep") ?? "none");
  if (sessionHours === null) return { error: "Stay signed in for 1 to 168 hours." };
  if (lockAttempts === null) return { error: "Failed attempts before locking: 3 to 20." };
  if (lockMinutes === null) return { error: "Lock time: 1 to 1440 minutes." };
  if (!["none", "admins", "everyone"].includes(rule)) return { error: "Choose who must use two-step sign-in." };
  const requireTwoStep = rule as "none" | "admins" | "everyone";
  if (requireTwoStep !== "none" && !admin.twoFactor) {
    return { error: "Turn on two-step sign-in for your own account first (My account), so you aren't locked out of this screen." };
  }
  // Merged into the saved security settings, so the idle and sign-in-hours choices (other forms) are kept.
  await updateSettings((s) => ({ ...s, security: { ...s.security, sessionHours, requireTwoStep, lockAttempts, lockMinutes } }));
  await done(admin, "Changed settings", `Security: ${sessionHours} h sessions, two-step for ${requireTwoStep}, lock after ${lockAttempts} tries for ${lockMinutes} min`);
  return { ok: "Security settings saved. New session length applies from each person's next sign-in." };
}

const IDLE_CHOICES = [0, 2, 5, 10, 15, 30, 60, 120, 240];

/**
 * Settings > Security > "Hiding figures and signing out": hide figures straight after signing in, and hide figures
 * and/or sign out after so many idle minutes.
 */
export async function saveIdleAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const hideOnSignIn = String(form.get("hideOnSignIn") || "") as HideOnSignIn;
  if (!HIDE_ON_SIGN_IN.includes(hideOnSignIn)) return { error: "Choose who gets hidden figures after signing in." };
  const idleHideMinutes = Number(form.get("idleHideMinutes"));
  const idleSignOutMinutes = Number(form.get("idleSignOutMinutes"));
  if (!IDLE_CHOICES.includes(idleHideMinutes) || !IDLE_CHOICES.includes(idleSignOutMinutes)) return { error: "Choose one of the listed times." };
  if (idleHideMinutes && idleSignOutMinutes && idleHideMinutes >= idleSignOutMinutes) return { error: "Hide the figures sooner than signing out, or turn one of them off." };
  await updateSettings((s) => ({ ...s, security: { ...s.security, hideOnSignIn, idleHideMinutes, idleSignOutMinutes } }));
  const say = (n: number) => (n ? `${n} min` : "off");
  const onSignIn = hideOnSignIn === "everyone" ? "everyone" : hideOnSignIn === "viewers" ? "viewers only" : "off";
  await done(admin, "Changed settings", `Hide figures after sign-in: ${onSignIn}. Idle: hide figures ${say(idleHideMinutes)}, sign out ${say(idleSignOutMinutes)}`, true);
  return { ok: "Saved. Hiding after sign-in applies from each person's next sign-in; the idle times from the next page they open." };
}

/** Settings > Security > "Sign-in hours for viewers" (administrators are never limited). */
export async function saveViewerHoursAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const enabled = form.get("enabled") === "on";
  const from = String(form.get("from") ?? "");
  const to = String(form.get("to") ?? "");
  const days = [...new Set(form.getAll("days").map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  if (!TIME.test(from) || !TIME.test(to)) return { error: "Enter the times as HH:MM, for example 07:00 and 20:00." };
  if (enabled && !days.length) return { error: "Tick at least one day, or turn sign-in hours off." };
  const viewerHours = { enabled, from, to, days };
  await updateSettings((s) => ({ ...s, security: { ...s.security, viewerHours } }));
  await done(admin, "Changed settings", enabled ? `Viewer sign-in hours: ${hoursText(viewerHours)}` : "Viewer sign-in hours: off");
  return { ok: enabled ? `Viewers can now use the app ${hoursText(viewerHours)} (shop time). Anyone outside those hours is signed out.` : "Sign-in hours are off: viewers can sign in at any time." };
}

const START_CHOICES = ["auto", ...MODULES.map((m) => m.key)] as const;
const PERIODS = ["fy", "month", "30d", "7d", "day"] as const;

/** Settings > Screens & defaults: start screen per role and the default date range. */
export async function saveDefaultsAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const startAdmin = String(form.get("startAdmin"));
  const startViewer = String(form.get("startViewer"));
  const period = String(form.get("period"));
  if (!START_CHOICES.includes(startAdmin as never) || !START_CHOICES.includes(startViewer as never)) return { error: "Choose a start screen from the list." };
  if (!PERIODS.includes(period as never)) return { error: "Choose a default date range from the list." };
  await updateSettings((s) => ({
    ...s,
    defaults: { startAdmin: startAdmin as StartScreen, startViewer: startViewer as StartScreen, period: period as DefaultPeriod },
  }));
  await done(admin, "Changed settings", `Defaults: start ${startAdmin} / ${startViewer}, period ${period}`, true);
  return { ok: "Saved. Start screens apply from each person's next sign-in; the date range applies now." };
}

/** Settings > Branding > Printouts: company heading and "printed by" line on every printed page. */
export async function savePrintingAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const printHeader = form.get("printHeader") === "on";
  const printStamp = form.get("printStamp") === "on";
  await updateSettings((s) => ({ ...s, branding: { ...s.branding, printHeader, printStamp } }));
  await done(admin, "Changed settings", `Printouts: heading ${printHeader ? "on" : "off"}, printed-by line ${printStamp ? "on" : "off"}`, true);
  return { ok: "Printout settings saved." };
}

/** Settings > Maintenance: forget cached results so every screen reads BUSY again. */
export async function refreshDataAction(): Promise<FormState> {
  const admin = await requireAdmin();
  clearQueryCache();
  clearDataRangeCache();
  await done(admin, "Refreshed data", "cleared cached results", true);
  return { ok: "Done. Every screen reads fresh figures from BUSY on its next load." };
}

/** Settings > Maintenance > App data backups: make an encrypted copy of the app's data folder now. */
export async function backupDataNowAction(): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  try {
    const { makeDataBackup } = await import("@/lib/data-backup");
    const r = await makeDataBackup(admin.username);
    revalidatePath("/admin/settings");
    return { ok: `Saved an encrypted copy of ${r.files} files (${Math.max(1, Math.round(r.bytes / 1024))} KB).` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't make the backup." };
  }
}

/** Settings > Maintenance: put back settings from a backup file (the browser reads the file and sends its text). */
export async function restoreSettingsAction(backup: string, code?: string): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  if (typeof backup !== "string" || !backup.trim()) return { error: "Choose a settings backup file first." };
  if (backup.length > 900_000) return { error: "That file is too big to be a settings backup." };
  let json: unknown;
  try {
    json = JSON.parse(backup);
  } catch {
    return { error: "That file isn't a settings backup (it isn't valid JSON)." };
  }
  const plan = planRestore(json);
  if ("error" in plan) return { error: plan.error };
  // Importing replaces the sign-in rules too, so an account with two-step sign-in confirms with a current code.
  const second = await confirmSecondFactor(admin.id, code);
  if (!second.ok) {
    if (second.reason !== "required") {
      await logActivity({
        username: admin.username,
        action: "Settings restore refused",
        detail: second.reason === "limited" ? "too many wrong two-step codes" : "wrong two-step code",
        ip: await clientIp(),
      });
    }
    return { error: second.reason === "required" ? undefined : second.error, needsCode: true };
  }

  const aside = await copySettingsAside();
  let keptTwoStep = false;
  await updateSettings((cur) => {
    const next = plan.apply(cur);
    // Never lock out the administrator doing the restore: compulsory two-step only if they use it themselves.
    if (next.security.requireTwoStep !== "none" && !admin.twoFactor) {
      keptTwoStep = next.security.requireTwoStep !== cur.security.requireTwoStep;
      next.security = { ...next.security, requireTwoStep: cur.security.requireTwoStep };
    }
    return next;
  });
  const from = [plan.madeAt && `made ${plan.madeAt.slice(0, 10)}`, plan.madeBy && `by ${plan.madeBy}`].filter(Boolean).join(" ");
  await done(admin, "Restored settings", `${from || "backup file"}; ${plan.sections.length} sections${aside ? `; previous copy ${aside}` : ""}`, true);
  return {
    ok: `Settings restored${from ? ` from the backup ${from}` : ""}.${keptTwoStep ? " Compulsory two-step sign-in was not turned on, because your own account doesn't use it yet." : ""}${aside ? ` The previous settings were saved as ${aside}.` : ""}`,
  };
}

const KEEP_CHOICES = [0, 30, 90, 180, 365, 730, 1825];

/** Settings > Maintenance: delete activity older than N days automatically (0 = keep everything). */
export async function saveRetentionAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const activityKeepDays = Number(form.get("activityKeepDays"));
  if (!KEEP_CHOICES.includes(activityKeepDays)) return { error: "Choose one of the listed periods." };
  await updateSettings((s) => ({ ...s, maintenance: { ...s.maintenance, activityKeepDays } }));
  const removed = activityKeepDays ? await pruneActivity(activityKeepDays) : 0;
  await done(admin, "Changed settings", activityKeepDays ? `Activity kept for ${activityKeepDays} days (${removed} older entries deleted now)` : "Activity kept forever");
  return {
    ok: activityKeepDays
      ? `Saved. Activity older than ${activityKeepDays} days is deleted automatically${removed ? `; ${removed.toLocaleString("en-LK")} entries were deleted now` : ""}.`
      : "Saved. The activity log keeps everything.",
  };
}

/** Settings > Maintenance: configure and toggle whole-system Maintenance Mode (admins always retain access). */
export async function saveMaintenanceModeAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const enabled = form.get("enabled") === "on";
  const title = text(form, "title", 100) || "Scheduled System Maintenance";
  const message =
    String(form.get("message") ?? "")
      .trim()
      .slice(0, 400) ||
    "MKC Trade Center POS System is currently undergoing scheduled maintenance to keep your data fast and reliable. Please check back shortly.";
  const expectedBack = text(form, "expectedBack", 80);

  let wasEnabled = false;
  await updateSettings((s) => {
    wasEnabled = Boolean(s.maintenance.mode?.enabled);
    return {
      ...s,
      maintenance: {
        ...s.maintenance,
        mode: {
          enabled,
          title,
          message,
          expectedBack,
          enabledAt: enabled ? (wasEnabled && s.maintenance.mode?.enabledAt ? s.maintenance.mode.enabledAt : new Date().toISOString()) : undefined,
          enabledBy: enabled ? (wasEnabled && s.maintenance.mode?.enabledBy ? s.maintenance.mode.enabledBy : admin.username) : undefined,
        },
      },
    };
  });

  const action =
    enabled !== wasEnabled
      ? enabled
        ? "Enabled maintenance mode"
        : "Disabled maintenance mode"
      : "Updated maintenance mode settings";
  const detail = enabled
    ? `${title}${expectedBack ? ` · expected back: ${expectedBack}` : ""}`
    : "System returned to normal live operation";
  await done(admin, action, detail);
  revalidatePath("/", "layout");
  revalidatePath("/maintenance");
  revalidatePath("/login");
  return {
    ok: enabled
      ? "Maintenance mode is ON. Viewers and non-admin API requests now see the maintenance screen; administrators retain full access."
      : "Maintenance mode is OFF. The system is back online for all users.",
  };
}

/** Quick 1-click toggle for whole-system Maintenance Mode while preserving the saved title, message, and ETA. */
export async function toggleMaintenanceModeAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const nextEnabled = String(form.get("next") ?? "") === "on";
  await updateSettings((s) => ({
    ...s,
    maintenance: {
      ...s.maintenance,
      mode: {
        ...s.maintenance.mode,
        enabled: nextEnabled,
        enabledAt: nextEnabled ? new Date().toISOString() : undefined,
        enabledBy: nextEnabled ? admin.username : undefined,
      },
    },
  }));
  await done(
    admin,
    nextEnabled ? "Enabled maintenance mode" : "Disabled maintenance mode",
    nextEnabled ? "Activated whole-system maintenance mode" : "System returned to normal live operation",
  );
  revalidatePath("/", "layout");
  revalidatePath("/maintenance");
  revalidatePath("/login");
  return {
    ok: nextEnabled
      ? "Maintenance mode turned ON. Viewers now see the maintenance screen while administrators keep access."
      : "Maintenance mode turned OFF. The system is back online for everyone.",
  };
}

// Monthly sales targets

export async function saveTargetAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const id = String(form.get("id") ?? "");
  const month = String(form.get("month") ?? "");
  const amount = Number(String(form.get("amount") ?? "").replace(/,/g, ""));
  const note = text(form, "note", 120);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { error: "Pick the month." };
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e12) return { error: "Enter the target in rupees, more than zero." };
  let clash = false;
  await updateSettings((s) => {
    if (s.targets.some((t) => t.month === month && t.id !== id)) {
      clash = true;
      return s;
    }
    const row = { id: id || newId(), month, amount: Math.round(amount * 100) / 100, note: note || undefined, updatedAt: new Date().toISOString(), by: admin.username };
    const targets = id ? s.targets.map((t) => (t.id === id ? row : t)) : [...s.targets, row];
    return { ...s, targets: targets.sort((a, b) => b.month.localeCompare(a.month)) };
  });
  if (clash) return { error: "That month already has a target. Edit it instead." };
  await done(admin, id ? "Updated sales target" : "Added sales target", `${month}: ${amount.toLocaleString("en-LK")}`);
  return { ok: id ? "Target updated." : "Target added." };
}

export async function deleteTargetAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const id = String(form.get("id") ?? "");
  let removed: string | null = null;
  await updateSettings((s) => {
    removed = s.targets.find((t) => t.id === id)?.month ?? null;
    return { ...s, targets: s.targets.filter((t) => t.id !== id) };
  });
  if (!removed) return { error: "That target no longer exists." };
  await done(admin, "Deleted sales target", removed);
  return { ok: "Target deleted." };
}

// Discount limits

export async function saveDiscountRuleAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const id = String(form.get("id") ?? "");
  const partyRaw = String(form.get("party") ?? "").trim();
  const partyCode = partyRaw ? Number(partyRaw) : null;
  const maxPct = Number(String(form.get("maxPct") ?? "").trim());
  const note = text(form, "note", 120);
  if (partyCode !== null && (!Number.isInteger(partyCode) || partyCode <= 0)) return { error: "Choose a customer, or leave it on all customers." };
  if (!Number.isFinite(maxPct) || maxPct < 0 || maxPct > 100) return { error: "The limit is a percentage from 0 to 100." };
  const partyName = partyCode === null ? undefined : ((await accountName(partyCode)) ?? undefined);
  if (partyCode !== null && !partyName) return { error: "That customer wasn't found in BUSY." };
  let clash = false;
  await updateSettings((s) => {
    if (s.discountRules.some((r) => r.partyCode === partyCode && r.id !== id)) {
      clash = true;
      return s;
    }
    const row = { id: id || newId(), partyCode, partyName, maxPct: Math.round(maxPct * 100) / 100, note: note || undefined, updatedAt: new Date().toISOString(), by: admin.username };
    const rules = id ? s.discountRules.map((r) => (r.id === id ? row : r)) : [...s.discountRules, row];
    return { ...s, discountRules: rules.sort((a, b) => (a.partyCode === null ? -1 : b.partyCode === null ? 1 : (a.partyName ?? "").localeCompare(b.partyName ?? ""))) };
  });
  if (clash) return { error: partyCode === null ? "There is already a limit for all customers. Edit it instead." : `${partyName} already has a limit. Edit it instead.` };
  await done(admin, id ? "Updated discount limit" : "Added discount limit", `${partyName ?? "All customers"}: ${maxPct}%`);
  return { ok: id ? "Limit updated." : "Limit added." };
}

export async function deleteDiscountRuleAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const id = String(form.get("id") ?? "");
  let removed: string | null = null;
  await updateSettings((s) => {
    const r = s.discountRules.find((x) => x.id === id);
    removed = r ? (r.partyName ?? "All customers") : null;
    return { ...s, discountRules: s.discountRules.filter((x) => x.id !== id) };
  });
  if (!removed) return { error: "That limit no longer exists." };
  await done(admin, "Deleted discount limit", removed);
  return { ok: "Limit deleted." };
}

// Notices shown across the app

export async function saveNoticeAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const id = String(form.get("id") ?? "");
  const message = String(form.get("message") ?? "").trim().slice(0, 500);
  const tone = String(form.get("tone") ?? "info");
  const audience = String(form.get("audience") ?? "everyone");
  const from = String(form.get("from") ?? "");
  const to = String(form.get("to") ?? "");
  const active = form.get("active") === "on";
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!message) return { error: "Write the message." };
  if (!["info", "warning", "urgent"].includes(tone)) return { error: "Choose how it looks." };
  if (!["everyone", "admins"].includes(audience)) return { error: "Choose who sees it." };
  if (!day.test(from) || !day.test(to)) return { error: "Pick the first and last day to show it." };
  if (to < from) return { error: "The last day can't be before the first day." };
  await updateSettings((s) => {
    const row = {
      id: id || newId(),
      message,
      tone: tone as "info" | "warning" | "urgent",
      audience: audience as "everyone" | "admins",
      from,
      to,
      active,
      updatedAt: new Date().toISOString(),
      by: admin.username,
    };
    const notices = id ? s.notices.map((n) => (n.id === id ? row : n)) : [row, ...s.notices];
    return { ...s, notices };
  });
  await done(admin, id ? "Updated notice" : "Added notice", `${from} to ${to}: ${message.slice(0, 60)}`, true);
  return { ok: id ? "Notice updated." : "Notice added." };
}

export async function deleteNoticeAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const id = String(form.get("id") ?? "");
  let removed: string | null = null;
  await updateSettings((s) => {
    removed = s.notices.find((n) => n.id === id)?.message ?? null;
    return { ...s, notices: s.notices.filter((n) => n.id !== id) };
  });
  if (!removed) return { error: "That notice no longer exists." };
  await done(admin, "Deleted notice", String(removed).slice(0, 60), true);
  return { ok: "Notice deleted." };
}

// Devices

const STATUS_WORD = { approved: "Approved", blocked: "Blocked", pending: "Set back to waiting" } as const;

export async function setDeviceStatusAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const id = String(form.get("id") ?? "");
  const status = String(form.get("status") ?? "");
  if (status !== "approved" && status !== "blocked" && status !== "pending") return { error: "Choose approve or block." };
  if (status !== "approved" && admin.device?.id === id) return { error: "That's the device you're using now. Block it from another approved device." };
  const existing = await getDevice(id);
  if (status !== "approved" && !isSuperAdmin(admin) && (await isSuperAdminDevice(existing))) {
    return { error: "Only the Super Administrator can block or un-approve a Super Administrator device." };
  }
  const approveLabel = status === "approved" && form.has("label") ? text(form, "label", 60) : "";
  const now = new Date().toISOString();
  const d = await updateDevice(id, (x) => {
    const nextLabel = approveLabel ? approveLabel : x.label;
    const actionText = approveLabel ? `${STATUS_WORD[status]} as “${approveLabel}”` : STATUS_WORD[status];
    return {
      ...x,
      status,
      label: nextLabel,
      // Blocking or un-approving signs the device out straight away.
      sessionEpoch: status === "approved" ? x.sessionEpoch : x.sessionEpoch + 1,
      history: [...x.history, { at: now, by: admin.username, action: actionText }],
    };
  });
  if (!d) return { error: "That device is no longer in the list." };
  if (status !== "approved") {
    clearDevicePresence(id);
    await revokeQuickPinsForDeviceId(id);
  }
  else if (approveLabel) renameDevicePresence(id, d.label ?? deviceSummary(d.info));
  await done(admin, `${STATUS_WORD[status]} device`, `${d.label ?? deviceSummary(d.info)}, code ${deviceCode(d.id)}, last used by ${d.lastUser ?? "nobody"}`);
  revalidatePath("/admin/devices");
  revalidatePath("/admin/users");
  return { ok: status === "approved" ? (approveLabel ? `Approved as “${approveLabel}”. If someone is waiting on that device, they'll be signed in within a few seconds.` : "Approved. If someone is waiting on that device, they'll be signed in within a few seconds.") : status === "blocked" ? "Blocked and signed out." : "Set back to waiting and signed out." };
}

export async function renameDeviceAction(
  id: string,
  rawNickname: string,
): Promise<{ ok?: string; error?: string; nickname?: string | null; stepUp?: boolean }> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const cleanId = String(id ?? "").trim();
  if (!cleanId) return { error: "Device not found." };
  const existing = await getDevice(cleanId);
  if (!isSuperAdmin(admin) && (await isSuperAdminDevice(existing))) {
    return { error: "Only the Super Administrator can rename a Super Administrator device." };
  }
  const clean = String(rawNickname ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, 60);

  let previousLabel: string | undefined;
  let unchanged = false;
  const now = new Date().toISOString();
  const d = await updateDevice(cleanId, (x) => {
    previousLabel = x.label;
    const prev = (x.label ?? "").trim();
    if (prev === clean) {
      unchanged = true;
      return x;
    }
    const actionText = clean
      ? prev
        ? `Nickname changed from “${prev}” to “${clean}”`
        : `Nickname set to “${clean}”`
      : `Nickname cleared (was “${prev}”)`;
    return {
      ...x,
      label: clean || undefined,
      history: [...x.history, { at: now, by: admin.username, action: actionText }],
    };
  });
  if (!d) return { error: "That device is no longer in the list." };
  if (unchanged) return { ok: "Nickname unchanged.", nickname: d.label ?? null };

  const displayLabel = d.label ?? deviceSummary(d.info);
  renameDevicePresence(cleanId, displayLabel);
  await done(
    admin,
    clean ? "Renamed device" : "Cleared device nickname",
    clean
      ? `“${clean}”${previousLabel ? ` (was “${previousLabel}”)` : ""} · ${deviceSummary(d.info)}, code ${deviceCode(d.id)}`
      : `Was “${previousLabel}” · ${deviceSummary(d.info)}, code ${deviceCode(d.id)}`,
  );
  revalidatePath("/admin/devices");
  revalidatePath("/admin/users");
  revalidatePath("/account");
  return {
    ok: clean ? `Saved nickname “${clean}”.` : "Nickname removed.",
    nickname: d.label ?? null,
  };
}

export async function saveDeviceAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const id = String(form.get("id") ?? "");
  const existing = await getDevice(id);
  if (!isSuperAdmin(admin) && (await isSuperAdminDevice(existing))) {
    return { error: "Only the Super Administrator can change settings on a Super Administrator device." };
  }
  const label = text(form, "label", 60);
  const note = text(form, "note", 200);
  const scope = String(form.get("scope") ?? "user");
  const permissions = scope === "custom" ? readPermissions(form) : null;
  if (scope === "custom" && !permissions?.length) return { error: "Tick at least one screen, or choose “whatever the person may open”." };
  const allowAdmin = form.get("allowAdmin") === "on";
  const expiresAt = String(form.get("expiresAt") ?? "").trim();
  if (expiresAt && !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) return { error: "Pick a valid last day, or leave it empty." };
  if (admin.device?.id === id && !allowAdmin) return { error: "That's the device you're using now; keep administration allowed on it." };
  if (admin.device?.id === id && expiresAt && expiresAt < new Date().toLocaleDateString("en-CA")) return { error: "That's the device you're using now; its access can't end in the past." };
  const now = new Date().toISOString();
  const d = await updateDevice(id, (x) => {
    const prevLabel = (x.label ?? "").trim();
    const labelPart =
      prevLabel !== label
        ? label
          ? `, nickname “${label}”`
          : ", nickname cleared"
        : "";
    return {
      ...x,
      label: label || undefined,
      note: note || undefined,
      permissions,
      allowAdmin,
      expiresAt: expiresAt || undefined,
      history: [...x.history, { at: now, by: admin.username, action: `Settings changed${labelPart}${permissions ? `: screens ${permissions.join(", ")}` : ""}${allowAdmin ? "" : ", no administration"}${expiresAt ? `, until ${expiresAt}` : ""}` }],
    };
  });
  if (!d) return { error: "That device is no longer in the list." };
  renameDevicePresence(id, d.label ?? deviceSummary(d.info));
  await done(admin, "Updated device", `${d.label ?? deviceSummary(d.info)}: ${permissions ? permissions.join(", ") : "user's screens"}${allowAdmin ? "" : ", no admin"}${expiresAt ? `, until ${expiresAt}` : ""}`);
  revalidatePath("/admin/devices");
  revalidatePath("/admin/users");
  revalidatePath("/account");
  return { ok: "Device saved." };
}

export async function signOutDeviceAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const id = String(form.get("id") ?? "");
  if (admin.device?.id === id) return { error: "That's the device you're using now. Use Sign out in the menu instead." };
  const existing = await getDevice(id);
  if (!isSuperAdmin(admin) && (await isSuperAdminDevice(existing))) {
    return { error: "Only the Super Administrator can sign out a Super Administrator device." };
  }
  const now = new Date().toISOString();
  const d = await updateDevice(id, (x) => ({ ...x, sessionEpoch: x.sessionEpoch + 1, history: [...x.history, { at: now, by: admin.username, action: "Signed out" }] }));
  if (!d) return { error: "That device is no longer in the list." };
  await revokeQuickPinsForDeviceId(id);
  clearDevicePresence(id);
  await done(admin, "Signed out device", `${d.label ?? deviceSummary(d.info)}, code ${deviceCode(d.id)}`);
  revalidatePath("/admin/devices");
  return { ok: "Signed out. Whoever was using it must sign in again." };
}

export async function forgetDeviceAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const id = String(form.get("id") ?? "");
  if (admin.device?.id === id) return { error: "That's the device you're using now." };
  const d = (await listDevices()).find((x) => x.id === id);
  if (!isSuperAdmin(admin) && (await isSuperAdminDevice(d))) {
    return { error: "Only the Super Administrator can remove a Super Administrator device." };
  }
  if (!d || !(await deleteDevice(id))) return { error: "That device is no longer in the list." };
  await revokeQuickPinsForDeviceId(id);
  clearDevicePresence(id);
  await done(admin, "Removed device", `${d.label ?? deviceSummary(d.info)}, code ${deviceCode(d.id)}`);
  revalidatePath("/admin/devices");
  return { ok: "Removed. If it signs in again it counts as a new device." };
}

export async function saveDevicePolicyAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const approval = String(form.get("approval") ?? "viewers");
  if (approval !== "off" && approval !== "viewers" && approval !== "everyone") return { error: "Choose who needs approval." };
  await saveSettings({ devices: { approval } });
  await done(admin, "Changed settings", `Device approval: ${approval}`);
  revalidatePath("/admin/devices");
  return { ok: "Saved. It applies to the next sign-in from a new device." };
}

// BusyPos AI insights

export async function saveAiAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const model = String(form.get("model") ?? "deepseek-chat");
  const language = String(form.get("language") ?? "en");
  const maxPerDay = intIn(form, "maxPerDay", 1, 50);
  if (model !== "deepseek-chat" && model !== "deepseek-reasoner") return { error: "Choose a model." };
  if (!["en", "si", "ta"].includes(language)) return { error: "Choose a language." };
  if (maxPerDay === null) return { error: "Regenerations per day: 1 to 50." };
  const current = (await getSettings()).ai;
  const ai = {
    ...current,
    enabled: form.get("enabled") === "on",
    autoDaily: form.get("autoDaily") === "on",
    includeCustomerNames: form.get("includeCustomerNames") === "on",
    model: model as "deepseek-chat" | "deepseek-reasoner",
    language: language as "en" | "si" | "ta",
    maxPerDay,
  };
  await saveSettings({ ai });
  await done(admin, "Changed settings", `AI insights: ${ai.enabled ? "on" : "off"}, ${model}, ${language}, names ${ai.includeCustomerNames ? "shared" : "hidden"}`);
  return { ok: "AI settings saved." };
}

export async function saveAiKeyAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const key = String(form.get("apiKey") ?? "").trim();
  if (!/^sk-[A-Za-z0-9_-]{16,200}$/.test(key)) return { error: "That doesn't look like a DeepSeek key (it starts with sk-)." };
  const check = await checkKey(key);
  if (!check.ok) return { error: `${check.error} The key was not saved.` };
  const current = (await getSettings()).ai;
  await saveSettings({ ai: { ...current, apiKeySealed: sealSecret(key, "ai-key") } });
  await done(admin, "Changed settings", `AI insights: new API key saved (${keyHint(key)})`);
  return { ok: `Key checked with DeepSeek and saved encrypted (${keyHint(key)}).` };
}

export async function clearAiKeyAction(): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const current = (await getSettings()).ai;
  await saveSettings({ ai: { ...current, apiKeySealed: undefined } });
  await done(admin, "Changed settings", "AI insights: saved API key removed");
  return { ok: process.env.DEEPSEEK_API_KEY ? "Saved key removed. The key in the server file is used again." : "Saved key removed." };
}

export async function checkAiKeyAction(): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const k = await apiKey();
  if (!k) return { error: "No key is set." };
  const check = await checkKey(k.key);
  return check.ok ? { ok: `DeepSeek accepted the key (${keyHint(k.key)}). Models: ${check.models.join(", ") || "none listed"}.` } : { error: check.error };
}

// Maintenance

export async function pruneActivityAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  if (!isSuperAdmin(admin)) {
    return { error: "Only the Super Administrator can delete activity logs." };
  }
  const days = intIn(form, "days", 30, 3650);
  if (days === null) return { error: "Keep at least the last 30 days." };
  const removed = await pruneActivity(days);
  await done(admin, "Cleared old activity", `older than ${days} days: ${removed} entries`);
  return { ok: removed ? `Deleted ${removed.toLocaleString("en-LK")} entries older than ${days} days.` : `Nothing older than ${days} days.` };
}

// Performance & Caching (Settings > Performance)

export async function savePerformanceAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const blocked = await demoSettingsBlock(admin);
  if (blocked) return blocked;
  const cacheEnabled = form.get("cacheEnabled") === "on";
  const versionCheckSeconds = intIn(form, "versionCheckSeconds", 10, 300);
  const staleWhileRevalidateSeconds = intIn(form, "staleWhileRevalidateSeconds", 0, 300);
  const maxAgeMinutes = intIn(form, "maxAgeMinutes", 1, 60);
  const maxEntries = intIn(form, "maxEntries", 100, 2000);
  const slowQueryMs = intIn(form, "slowQueryMs", 100, 5000);
  if (versionCheckSeconds === null) return { error: "Version check interval must be between 10 and 300 seconds." };
  if (staleWhileRevalidateSeconds === null) return { error: "Background refresh window must be between 0 and 300 seconds." };
  if (maxAgeMinutes === null) return { error: "Cache max age must be between 1 and 60 minutes." };
  if (maxEntries === null) return { error: "Cache capacity must be between 100 and 2,000 entries." };
  if (slowQueryMs === null) return { error: "Slow query threshold must be between 100 and 5,000 ms." };

  await updateSettings((s) => ({
    ...s,
    performance: {
      cacheEnabled,
      versionCheckSeconds,
      staleWhileRevalidateSeconds,
      maxAgeMinutes,
      maxEntries,
      slowQueryMs,
    },
  }));
  if (!cacheEnabled) {
    clearQueryCache();
    clearDataRangeCache();
  } else {
    trimQueryCache(maxEntries);
  }
  await done(
    admin,
    "Changed settings",
    `Performance: cache ${cacheEnabled ? "on" : "off"}, check ${versionCheckSeconds}s, SWR ${staleWhileRevalidateSeconds}s, max ${maxAgeMinutes}m / ${maxEntries} entries, slow >${slowQueryMs}ms`,
  );
  return {
    ok: cacheEnabled
      ? "Performance settings saved and applied immediately."
      : "Query caching disabled and existing cache cleared. Every screen will read directly from the database.",
  };
}

/** Pre-warms core BUSY metadata queries so Dashboard, Sales, Accounts and Discounts respond immediately. */
export async function warmCacheAction(): Promise<FormState> {
  const admin = await requireAdmin();
  const t0 = Date.now();
  const results = await Promise.allSettled([
    getDataRange(),
    monthlyTotals(VCH.SALES),
    listSeries([VCH.SALES]),
    listAccountGroups(),
    listSalesCustomers(false),
  ]);
  const okCount = results.filter((r) => r.status === "fulfilled").length;
  const elapsed = Date.now() - t0;
  await done(admin, "Warmed query cache", `${okCount}/${results.length} core datasets in ${elapsed}ms`);
  if (okCount === 0) return { error: "Could not reach BUSY to warm the cache. Check Database & data." };
  return { ok: `Warmed ${okCount} core datasets in ${elapsed.toLocaleString("en-LK")} ms.` };
}

export async function resetPerfStatsAction(): Promise<FormState> {
  const admin = await requireAdmin();
  resetPerformanceMetrics();
  await done(admin, "Reset performance telemetry", "Cleared cache hit/miss and slow-query counters");
  return { ok: "Telemetry counters and slow-query log reset." };
}

// Enhanced Security Controls (Settings > Security)

const PASSWORD_AGE_CHOICES = [0, 90, 180, 365];

export async function saveDataSecurityAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const csvRaw = String(form.get("csvExports") ?? "everyone");
  const printRaw = String(form.get("printPolicy") ?? "everyone");
  const watermarkRaw = String(form.get("screenWatermark") ?? "off");
  if (!CSV_EXPORT_POLICIES.includes(csvRaw as CsvExportPolicy)) return { error: "Choose who may export CSV files." };
  if (!PRINT_POLICIES.includes(printRaw as PrintPolicy)) return { error: "Choose who may print screens and reports." };
  if (!SCREEN_WATERMARK_MODES.includes(watermarkRaw as ScreenWatermarkMode)) return { error: "Choose the screen watermark mode." };
  const csvExports = csvRaw as CsvExportPolicy;
  const printPolicy = printRaw as PrintPolicy;
  const screenWatermark = watermarkRaw as ScreenWatermarkMode;
  const singleSession = form.get("singleSession") === "on";
  const minPasswordLength = intIn(form, "minPasswordLength", 10, 24);
  const passwordMaxAgeDays = Number(form.get("passwordMaxAgeDays") ?? 0);
  if (minPasswordLength === null) return { error: "Minimum password length must be between 10 and 24 characters." };
  if (!PASSWORD_AGE_CHOICES.includes(passwordMaxAgeDays)) return { error: "Choose a valid password rotation period." };

  await updateSettings((s) => ({
    ...s,
    security: {
      ...s.security,
      csvExports,
      printPolicy,
      screenWatermark,
      singleSession,
      minPasswordLength,
      passwordMaxAgeDays,
    },
  }));
  await done(
    admin,
    "Changed settings",
    `Data & DLP hardening: CSV=${csvExports}, print=${printPolicy}, watermark=${screenWatermark}, single-session=${singleSession ? "on" : "off"}, minPwd=${minPasswordLength}, rotate=${passwordMaxAgeDays || "off"}d`,
    true,
  );
  return { ok: "Data protection, watermark, print, and password rules saved." };
}

/** Settings > Security: Viewer IP allowlist fence (administrators always bypass so they can never be locked out). */
export async function saveIpAllowlistAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const ipAllowlistEnabled = form.get("ipAllowlistEnabled") === "on";
  const rawIps = String(form.get("allowedIps") ?? "");
  const allowedIps = parseAllowedIps(rawIps);
  if (ipAllowlistEnabled && allowedIps.length === 0) {
    return { error: "Enter at least one valid IP address or prefix (e.g. 192.168.1. or 127.0.0.1) before enabling the network fence." };
  }
  await updateSettings((s) => ({
    ...s,
    security: { ...s.security, ipAllowlistEnabled, allowedIps },
  }));
  await done(
    admin,
    "Changed settings",
    ipAllowlistEnabled
      ? `Viewer IP allowlist: on (${allowedIps.length} rule${allowedIps.length === 1 ? "" : "s"}: ${allowedIps.slice(0, 4).join(", ")})`
      : "Viewer IP allowlist: off",
  );
  return {
    ok: ipAllowlistEnabled
      ? `Network fence enabled for viewers (${allowedIps.length} allowed IP/prefix rule${allowedIps.length === 1 ? "" : "s"}). Administrators always retain access from any network.`
      : "Viewer network fence turned off.",
  };
}

/** Settings > Security: 1-click security posture presets (never enforces compulsory 2FA unless the active admin has 2FA). */
export async function applySecurityPresetAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const preset = String(form.get("preset") ?? "");
  if (preset !== "balanced" && preset !== "strict" && preset !== "lockdown") {
    return { error: "Choose one of the listed security presets." };
  }
  let skippedTwoStep = false;
  await updateSettings((s) => {
    if (preset === "balanced") {
      return {
        ...s,
        security: {
          ...s.security,
          requireTwoStep: "none",
          sessionHours: 12,
          lockAttempts: 5,
          lockMinutes: 5,
          hideOnSignIn: "viewers",
          idleHideMinutes: 30,
          idleSignOutMinutes: 0,
          csvExports: "everyone",
          printPolicy: "everyone",
          screenWatermark: "off",
          singleSession: false,
          minPasswordLength: 10,
          passwordMaxAgeDays: 0,
        },
      };
    }
    if (preset === "strict") {
      const wantTwoStep = admin.twoFactor ? "admins" : s.security.requireTwoStep;
      if (!admin.twoFactor && s.security.requireTwoStep === "none") skippedTwoStep = true;
      return {
        ...s,
        security: {
          ...s.security,
          requireTwoStep: wantTwoStep,
          sessionHours: 12,
          lockAttempts: 5,
          lockMinutes: 10,
          hideOnSignIn: "viewers",
          idleHideMinutes: 15,
          idleSignOutMinutes: 60,
          csvExports: "admins",
          printPolicy: "everyone",
          screenWatermark: "viewers",
          singleSession: true,
          minPasswordLength: 12,
          passwordMaxAgeDays: 180,
        },
      };
    }
    // lockdown
    const wantTwoStep = admin.twoFactor ? "everyone" : s.security.requireTwoStep;
    if (!admin.twoFactor) skippedTwoStep = true;
    return {
      ...s,
      security: {
        ...s.security,
        requireTwoStep: wantTwoStep,
        sessionHours: 8,
        lockAttempts: 3,
        lockMinutes: 15,
        hideOnSignIn: "everyone",
        idleHideMinutes: 10,
        idleSignOutMinutes: 30,
        csvExports: "disabled",
        printPolicy: "admins",
        screenWatermark: "everyone",
        singleSession: true,
        minPasswordLength: 14,
        passwordMaxAgeDays: 90,
      },
    };
  });

  const label = preset === "balanced" ? "Balanced Shop" : preset === "strict" ? "Strict Counter" : "Maximum Lockdown";
  await done(admin, "Applied security preset", label, true);
  return {
    ok: `Applied "${label}" security profile.${skippedTwoStep ? " Compulsory two-step sign-in was left unchanged until you enable two-step on your own account." : ""}`,
  };
}

export async function clearLockoutsAction(): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const unlocked = clearAllLockouts();
  await done(admin, "Cleared login lockouts", unlocked ? `Unlocked ${unlocked} locked account${unlocked === 1 ? "" : "s"}` : "Cleared failed-attempt counters");
  return {
    ok: unlocked
      ? `Unlocked ${unlocked} locked username${unlocked === 1 ? "" : "s"}. They can try signing in again right away.`
      : "No accounts were locked; cleared temporary attempt counters.",
  };
}

/** Emergency security kill-switch: immediately terminates every active session except the current administrator (and protects Super Admin from regular admins). */
export async function signOutAllUsersAction(): Promise<FormState> {
  const admin = await requireLiveAdmin();
  const stepUp = fullAuthBlock(admin);
  if (stepUp) return stepUp;
  const users = await listUsers();
  let count = 0;
  for (const u of users) {
    if (u.id === admin.id) continue;
    if (!isSuperAdmin(admin) && isSuperAdmin(u)) continue;
    await updateUser(u.id, { sessionVersion: u.sessionVersion + 1 });
    await revokeAllQuickPinsForUser(u.id);
    clearUserPresence(u.id);
    count += 1;
  }
  await done(admin, "Emergency sign-out all users", `Revoked sessions for ${count} other account${count === 1 ? "" : "s"}`);
  revalidatePath("/admin/users");
  return {
    ok: count
      ? `Signed out all ${count} other user account${count === 1 ? "" : "s"} immediately. Your own session remains active.`
      : "No other user accounts to sign out.",
  };
}
