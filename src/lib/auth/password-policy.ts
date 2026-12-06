/**
 * Password rules (NIST SP 800-63B style): length and a block-list instead of forced symbols.
 * Used for every new password: first administrator, new users, resets and changes.
 */

export const MIN_PASSWORD_LENGTH = 10;

const COMMON = new Set(
  [
    "password", "password1", "password12", "password123", "passw0rd", "p@ssw0rd", "p@ssword", "qwerty", "qwerty123", "qwertyuiop",
    "123456", "1234567", "12345678", "123456789", "1234567890", "0123456789", "987654321", "111111", "000000", "123123",
    "abc123", "abcd1234", "iloveyou", "welcome", "welcome1", "welcome123", "admin", "admin123", "administrator", "letmein",
    "monkey", "dragon", "football", "sunshine", "princess", "master", "superman", "trustno1", "changeme", "changeme123",
    "srilanka", "srilanka123", "colombo", "colombo123", "lanka123", "busy", "busy123", "busy1234", "busysoft", "busyaccounts",
    "mkc", "mkc123", "mkc12345", "mkctradecenter", "tradecenter", "agro123", "fertilizer", "seeds123", "shop1234", "cashier",
  ].map((p) => p.toLowerCase()),
);

export function passwordProblem(password: string, username = "", displayName = "", minLength = MIN_PASSWORD_LENGTH): string | null {
  const min = Math.min(24, Math.max(MIN_PASSWORD_LENGTH, Math.round(minLength) || MIN_PASSWORD_LENGTH));
  if (password.length < min) return `Use at least ${min} characters. A short sentence works well, e.g. "green paddy after rain".`;
  if (password.length > 200) return "That password is too long (200 characters at most).";
  const lower = password.toLowerCase();
  const squashed = lower.replace(/[^a-z0-9]/g, "");
  if (COMMON.has(lower) || COMMON.has(squashed)) return "That password is too common. Choose something less guessable.";
  if (/^(.)\1+$/.test(password)) return "Don't use the same character repeated.";
  if (/^(0123456789|1234567890|abcdefghij|qwertyuiop)/i.test(password)) return "Don't use a simple sequence.";
  const parts = [username, ...displayName.split(/\s+/)].map((p) => p.toLowerCase()).filter((p) => p.length >= 3);
  if (parts.some((p) => lower.includes(p))) return "Don't use your name or username in the password.";
  return null;
}
