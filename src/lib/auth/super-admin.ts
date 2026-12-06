/**
 * Super Administrator governance rules.
 * A Super Administrator is either:
 * - The administrator created by first-time setup (/setup), stored with `superAdmin: true`, OR
 * - The founder account `mkctc` of installs made before that flag existed. That username is reserved: it can't
 *   be given to a new user, so nobody can become a Super Administrator by picking the name.
 *
 * Super Administrators:
 * - Always retain full administrator access on every device.
 * - Cannot be demoted, disabled, blocked, signed out, password-reset, 2FA-reset, or deleted by other admins.
 * - Have sovereign visibility over every user's individual activity logs, and sole authority to prune logs
 *   or inspect/manage Super Administrator accounts and devices.
 */

export const SUPER_ADMIN_USERNAME = "mkctc";

export interface SuperAdminLike {
  username?: string | null;
  role?: string | null;
  superAdmin?: boolean | null;
}

export function isSuperAdminUsername(username?: string | null): boolean {
  return Boolean(username && username.trim().toLowerCase() === SUPER_ADMIN_USERNAME);
}

export function isSuperAdmin(user?: SuperAdminLike | null): boolean {
  if (!user) return false;
  if (user.superAdmin === true) return true;
  return isSuperAdminUsername(user.username);
}

/** Lower-case usernames of every Super Administrator among `users`, for checks that only have a username (log entries, device users). */
export function superAdminNames(users: SuperAdminLike[]): Set<string> {
  const names = new Set<string>([SUPER_ADMIN_USERNAME]);
  for (const u of users) if (u.username && isSuperAdmin(u)) names.add(u.username.trim().toLowerCase());
  return names;
}

/** Whether `viewer` (an administrator) may inspect `target`'s full individual activity & log dossier. */
export function canInspectUserActivity(
  viewer?: SuperAdminLike | null,
  target?: string | SuperAdminLike | null,
): boolean {
  if (!viewer || viewer.role !== "admin") return false;
  if (isSuperAdmin(viewer)) return true;
  if (!target) return true;
  const targetIsSuper = typeof target === "string" ? isSuperAdminUsername(target) : isSuperAdmin(target);
  return !targetIsSuper;
}
