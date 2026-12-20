"use server";

import { getCurrentUser } from "@/lib/auth/session";
import { getUserById, updateUser } from "@/lib/store";
import { columnChoices, isColumnScreen, resolveColumns } from "@/lib/columns";

/**
 * Saves which columns the signed-in person sees on one screen (in order). `keys` null = back to the
 * screen's default. Only the person's own account is changed; nothing is logged (it's a view choice).
 */
export async function saveColumnsAction(screen: string, keys: string[] | null): Promise<{ ok: true; columns: string[] } | { error: string }> {
  const user = await getCurrentUser();
  if (!user) return { error: "Your sign-in has ended. Sign in again." };
  if (!isColumnScreen(screen)) return { error: "Unknown table." };
  if (user.isDemo) {
    const isAdmin = user.role === "admin";
    const allowed = new Set(columnChoices(screen, isAdmin).map((c) => c.key));
    const chosen = keys === null ? undefined : (Array.isArray(keys) ? keys.filter((k) => typeof k === "string" && allowed.has(k)) : undefined);
    return { ok: true, columns: resolveColumns(screen, chosen, isAdmin) };
  }
  const full = await getUserById(user.id);
  if (!full) return { error: "Your account was not found." };
  const isAdmin = full.role === "admin";
  const columns = { ...full.prefs?.columns };
  if (keys === null) {
    delete columns[screen];
  } else {
    if (!Array.isArray(keys) || keys.length > 40 || !keys.every((k) => typeof k === "string" && k.length <= 40)) return { error: "That column list isn't valid." };
    const allowed = new Set(columnChoices(screen, isAdmin).map((c) => c.key));
    columns[screen] = resolveColumns(screen, keys.filter((k) => allowed.has(k)), isAdmin);
  }
  await updateUser(full.id, { prefs: { ...full.prefs, columns } });
  return { ok: true, columns: resolveColumns(screen, columns[screen], isAdmin) };
}

/**
 * Saves whether the signed-in user hides or shows "Notices & System Alerts" inside the Notifications modal.
 */
export async function saveNotificationPrefsAction(
  hideSystemNotifications: boolean,
): Promise<{ ok: true; hideSystemNotifications: boolean } | { error: string }> {
  const user = await getCurrentUser();
  if (!user) return { error: "Your sign-in has ended. Sign in again." };
  if (user.isDemo) return { ok: true, hideSystemNotifications: Boolean(hideSystemNotifications) };
  const full = await getUserById(user.id);
  if (!full) return { error: "Your account was not found." };
  const nextVal = Boolean(hideSystemNotifications);
  await updateUser(full.id, {
    prefs: {
      ...full.prefs,
      hideSystemNotifications: nextVal,
    },
  });
  return { ok: true, hideSystemNotifications: nextVal };
}
