import "server-only";
import { openSecret } from "@/lib/secrets";
import { getUserById, updateUser, type AppUser } from "@/lib/store";
import { matchRecoveryCode, verifyTotp } from "./totp";

/**
 * Checks a current authenticator code (6 digits) or an unused recovery code for this account, and marks it used,
 * so the same code can't be replayed. Not exported: every caller goes through confirmSecondFactor, which limits tries.
 */
async function checkSecondFactor(full: AppUser, value: string): Promise<boolean> {
  const v = value.trim();
  if (/^\d{6}$/.test(v.replace(/\s/g, ""))) {
    const secret = full.totp ? openSecret(full.totp.secret, "totp") : null;
    const step = secret ? verifyTotp(secret, v, full.totp?.lastStep ?? -1) : null;
    if (step !== null) {
      await updateUser(full.id, { totp: { ...full.totp!, lastStep: step } });
      return true;
    }
    return false;
  }
  const idx = matchRecoveryCode(v, full.recoveryCodes);
  if (idx < 0) return false;
  await updateUser(full.id, { recoveryCodes: (full.recoveryCodes ?? []).map((c, i) => (i === idx ? { ...c, usedAt: new Date().toISOString() } : c)) });
  return true;
}

export type SecondFactorCheck =
  | { ok: true }
  | { ok: false; status: 403 | 429; reason: "required" | "wrong" | "limited"; error: string };

const WINDOW_MS = 15 * 60_000;
const MAX_WRONG = 5;
const store = globalThis as unknown as { __mkcSecondFactorWrong?: Map<string, number[]> };
const wrongTries = (): Map<string, number[]> => (store.__mkcSecondFactorWrong ??= new Map<string, number[]>());

function recentWrong(userId: string, now: number): number[] {
  const list = (wrongTries().get(userId) ?? []).filter((t: number) => now - t < WINDOW_MS);
  wrongTries().set(userId, list);
  return list;
}

/**
 * For actions that replace data (database restore, settings import), change two-step sign-in itself, or could be
 * used to get around it (resetting another account, making an administrator). When the account uses two-step sign-in,
 * it must also give a current code from the authenticator app (or an unused recovery code), even inside a signed-in
 * session, so a stolen session or password alone isn't enough. Accounts without two-step pass: there is no code to
 * ask for. Five wrong codes in 15 minutes, counted across all of these actions, pause them for that account.
 */
export async function confirmSecondFactor(userId: string, value: unknown, now = Date.now()): Promise<SecondFactorCheck> {
  const full = await getUserById(userId);
  if (!full?.totp) return { ok: true };
  if (recentWrong(userId, now).length >= MAX_WRONG) {
    return { ok: false, status: 429, reason: "limited", error: "Too many wrong codes. Wait 15 minutes, then try again." };
  }
  const code = typeof value === "string" ? value.trim().slice(0, 20) : "";
  if (!code) return { ok: false, status: 403, reason: "required", error: "Enter the current code from your authenticator app to confirm." };
  // Counted before it is checked, so many requests sent at once can't all get in under the limit.
  recentWrong(userId, now).push(now);
  if (await checkSecondFactor(full, code)) {
    wrongTries().delete(userId);
    return { ok: true };
  }
  return { ok: false, status: 403, reason: "wrong", error: "That code isn't right or has expired. Enter the newest code from the app, or an unused recovery code." };
}
