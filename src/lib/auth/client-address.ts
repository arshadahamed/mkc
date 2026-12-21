import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { isIpLiteral, isLoopbackIp, isPrivateIp } from "@/lib/net/private-address";

/**
 * Header a Cloudflare Transform Rule adds to every request that comes through the tunnel, holding EDGE_SHARED_SECRET.
 * Its presence proves the request really passed Cloudflare, so Cloudflare's CF-Connecting-IP can be believed.
 */
export const EDGE_HEADER = "x-mkc-edge";

function sameSecret(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * The visitor's address, from the request headers.
 *
 * - TRUST_PROXY not "true": forwarding headers are ignored ("direct").
 * - TRUST_PROXY=true and EDGE_SHARED_SECRET set: CF-Connecting-IP is believed only on requests carrying the matching
 *   X-MKC-Edge header. Anything else reached the app directly (LAN, or someone forging headers), so only a
 *   private/loopback address is accepted from it; a forged public address becomes "direct".
 * - TRUST_PROXY=true without EDGE_SHARED_SECRET: CF-Connecting-IP, then the last X-Forwarded-For hop (as before).
 */
export function clientAddressFrom(h: Pick<Headers, "get">): string {
  if (process.env.TRUST_PROXY !== "true") return "direct";
  const edge = h.get("cf-connecting-ip")?.trim() || "";
  const forwarded = h.get("x-forwarded-for")?.split(",").at(-1)?.trim() || h.get("x-real-ip")?.trim() || "";
  const secret = process.env.EDGE_SHARED_SECRET?.trim() || "";
  if (!secret) return edge || forwarded || "unknown";
  if (sameSecret(h.get(EDGE_HEADER)?.trim() || "", secret)) return edge || forwarded || "unknown";
  return forwarded && isIpLiteral(forwarded) && isPrivateIp(forwarded) ? forwarded : "direct";
}

/**
 * The address to count failed sign-ins against, or null when there isn't a real per-visitor one
 * ("direct"/"unknown" are shared by everyone, and loopback is the server PC itself or the tunnel).
 */
export function throttleAddress(ip: string): string | null {
  if (!ip || !isIpLiteral(ip) || isLoopbackIp(ip)) return null;
  return ip;
}
