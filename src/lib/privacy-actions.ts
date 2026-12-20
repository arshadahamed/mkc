"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { clientIp, elevateQuickSession, endSession, getCurrentUser } from "@/lib/auth/session";
import { getSettings, getUserById, logActivity, updateDevice, updateUser } from "@/lib/store";

/**
 * Hiding figures (Ctrl+Shift+H) is instant; showing them again needs the signed-in user's password.
 * The hidden state is kept on the server (on this device's record, or on the account when the session has
 * no device record), so editing cookies or reloading doesn't bring the figures back.
 */

async function setHidden(on: boolean): Promise<boolean> {
  const user = await getCurrentUser();
  if (!user || user.isDemo) return false;
  const since = on ? new Date().toISOString() : undefined;
  if (user.device) await updateDevice(user.device.id, (d) => ({ ...d, hiddenSince: on ? (d.hiddenSince ?? since) : undefined }));
  else {
    const full = await getUserById(user.id);
    if (full) await updateUser(full.id, { prefs: { ...full.prefs, hiddenSince: on ? (full.prefs?.hiddenSince ?? since) : undefined } });
  }
  return true;
}

export async function hideFiguresAction(): Promise<{ ok: boolean }> {
  return { ok: await setHidden(true) };
}

// Wrong passwords per user, kept apart from the sign-in counter so guessing here can't lock someone out of
// signing in. Too many in a row signs this browser out (signing in again needs the password and two-step code).
const store = globalThis as unknown as { __mkcShowTries?: Map<string, number> };
const tries = (store.__mkcShowTries ??= new Map<string, number>());

export type ShowResult = { ok: true; elevatedUntil?: string } | { error: string; signedOut?: boolean };

export async function showFiguresAction(password: string): Promise<ShowResult> {
  const user = await getCurrentUser();
  if (!user) return { error: "Your sign-in has ended. Sign in again.", signedOut: true };
  if (user.isDemo) return { ok: true };
  const full = await getUserById(user.id);
  if (!full) return { error: "Your account was not found.", signedOut: true };
  const key = full.username.toLowerCase();
  const { security } = await getSettings();
  const maxTries = Math.min(10, Math.max(3, Math.round(security.lockAttempts) || 5));
  const ip = await clientIp();

  const ok = typeof password === "string" && password.length > 0 && password.length <= 200 && (await bcrypt.compare(password, full.passwordHash));
  if (!ok) {
    const count = (tries.get(key) ?? 0) + 1;
    await new Promise((r) => setTimeout(r, Math.min(400 * count, 2500)));
    if (count >= maxTries) {
      tries.delete(key);
      await logActivity({ username: full.username, action: "Signed out after wrong passwords", detail: `${count} wrong passwords to show hidden figures`, ip });
      await endSession();
      return { error: "Too many wrong passwords. You have been signed out.", signedOut: true };
    }
    tries.set(key, count);
    await logActivity({ username: full.username, action: "Wrong password to show figures", detail: `${count} of ${maxTries}`, ip });
    const left = maxTries - count;
    return { error: `That password isn't right. ${left} more ${left === 1 ? "try" : "tries"} before you are signed out.` };
  }

  tries.delete(key);
  await setHidden(false);
  let elevatedUntil: string | undefined;
  if (user.baseAuthLevel === "quick") {
    elevatedUntil = await elevateQuickSession(user);
    await logActivity({
      username: full.username,
      action: "Password confirmation",
      detail: "Confirmed password to show hidden figures (elevated Quick PIN session for 10 minutes)",
      device: user.device?.label,
      deviceId: user.device?.id,
      ip,
    });
  }
  await logActivity({ username: full.username, action: "Showed hidden figures", ip });
  revalidatePath("/", "layout");
  return { ok: true, ...(elevatedUntil ? { elevatedUntil } : {}) };
}
