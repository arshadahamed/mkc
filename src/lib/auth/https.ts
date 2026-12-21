/**
 * Whether the browser reached the app over HTTPS. No Node-only imports so the proxy can use it too.
 *
 * - COOKIE_SECURE=true: the whole deployment is HTTPS-only, so always yes.
 * - TRUST_PROXY=true (e.g. behind Cloudflare Tunnel): yes when the proxy says the visitor used https
 *   (X-Forwarded-Proto). Plain-HTTP LAN visits (http://192.168.x.x:3002) stay "no", so cookies keep working there.
 *
 * A forged "X-Forwarded-Proto: https" on a plain-HTTP connection only makes that browser refuse its own
 * Secure cookies (and ignore HSTS), so it can't be used against anyone else.
 */
export function isHttpsRequest(h: Pick<Headers, "get">): boolean {
  if (process.env.COOKIE_SECURE === "true") return true;
  if (process.env.TRUST_PROXY !== "true") return false;
  return h.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase() === "https";
}

/** HSTS value sent on HTTPS responses: one year, this host only (other mkctc.cc sub-domains are not affected). */
export const HSTS_VALUE = "max-age=31536000";
