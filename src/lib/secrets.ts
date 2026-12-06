import "server-only";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

/**
 * AES-256-GCM encryption for small secrets stored in data/*.json (two-step sign-in keys, AI API key).
 * Derived keys are memoized per (SESSION_SECRET, purpose) so repeated reads never block the event loop
 * with redundant scrypt derivations, while rotating SESSION_SECRET immediately derives a fresh key.
 */
const keyCache = new Map<string, { secret: string; key: Buffer }>();

function key(purpose: string): Buffer {
  const secret = process.env.SESSION_SECRET || "";
  if (secret.length < 32) throw new Error("SESSION_SECRET must be set (32+ characters).");
  const hit = keyCache.get(purpose);
  if (hit && hit.secret === secret) return hit.key;
  const derived = scryptSync(secret, `mkc-${purpose}`, 32);
  keyCache.set(purpose, { secret, key: derived });
  return derived;
}

export function sealSecret(plain: string, purpose: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(purpose), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["enc1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

export function openSecret(stored: string, purpose: string): string | null {
  const [tag, iv, auth, data] = (stored || "").split(":");
  if (tag !== "enc1" || !iv || !auth || !data) return null;
  try {
    const d = createDecipheriv("aes-256-gcm", key(purpose), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(auth, "base64"));
    return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
