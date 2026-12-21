import { createHash } from "node:crypto";

/** Short code shown on the waiting screen and in the admin list, so the right device gets approved. */
export function deviceCode(id: string): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = createHash("sha256").update(id).digest();
  const chars = Array.from(bytes.subarray(0, 8), (b) => alphabet[b % alphabet.length]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}
