// Settings > Security > "Sign-in hours for viewers". Times are the shop's own clock (the server's time zone).
// Safe to import anywhere (no server-only code).

export interface HoursRule {
  enabled: boolean;
  /** "HH:MM", 24-hour */
  from: string;
  to: string;
  /** 0 = Sunday … 6 = Saturday */
  days: number[];
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * Whether `at` falls inside the allowed hours. A range like 20:00–06:00 runs overnight: the early-morning part
 * belongs to the day it started. The same from and to means the whole day.
 */
export function withinHours(rule: HoursRule, at: Date = new Date()): boolean {
  if (!rule.enabled) return true;
  if (!TIME.test(rule.from) || !TIME.test(rule.to)) return true; // a broken rule never locks people out
  const now = at.getHours() * 60 + at.getMinutes();
  const from = toMinutes(rule.from);
  const to = toMinutes(rule.to);
  const day = at.getDay();
  if (from === to) return rule.days.includes(day);
  if (from < to) return rule.days.includes(day) && now >= from && now < to;
  if (now >= from) return rule.days.includes(day);
  return now < to && rule.days.includes((day + 6) % 7);
}

/** "Mon–Sat" or "Mon, Wed, Fri" (days in week order starting Monday). */
export function daysText(days: number[]): string {
  const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d));
  if (order.length === 7) return "every day";
  if (!order.length) return "no days";
  const pos = order.map((d) => (d + 6) % 7); // Monday = 0
  const consecutive = pos.every((p, i) => i === 0 || p === pos[i - 1] + 1);
  return consecutive && order.length > 2 ? `${DAY_NAMES[order[0]]}–${DAY_NAMES[order[order.length - 1]]}` : order.map((d) => DAY_NAMES[d]).join(", ");
}

/** "07:00–20:00, Mon–Sat" */
export function hoursText(rule: HoursRule): string {
  const time = rule.from === rule.to ? "all day" : `${rule.from}–${rule.to}`;
  return `${time}, ${daysText(rule.days)}`;
}
