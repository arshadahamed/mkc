/**
 * One CSV cell, safe to open in Excel. Text that starts with = + - @ (or a tab / carriage return) would be run as a
 * formula, so it gets a leading apostrophe; usernames typed on the sign-in page reach the activity log as they were
 * typed, so this matters. Real numbers are written as numbers (negative amounts stay numbers).
 */
export function csvCell(value: string | number): string {
  if (typeof value === "number") return String(value);
  let s = value;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
