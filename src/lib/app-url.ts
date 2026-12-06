/**
 * Application URL, port, dashboard route, and safe redirect helpers.
 * Pure functions (no Node-only imports) so both Next.js Proxy (`src/proxy.ts`)
 * and Server Components / Actions / Route Handlers can share one source of truth.
 */

const DEFAULT_PORT = 3002;
const DEFAULT_DASHBOARD_PATH = "/dashboard";
const DEFAULT_PUBLIC_URL = "https://busy.mkctc.cc";

function stripTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function normalizePath(raw: string | undefined, fallback: string): string {
  const s = (raw || "").trim();
  if (!s || !s.startsWith("/") || s.startsWith("//") || /[\\\x00-\x1f]/.test(s)) return fallback;
  const cleaned = s.replace(/\/+$/, "");
  return cleaned || "/";
}

/** Canonical dashboard path (`/dashboard` by default). */
export function dashboardPath(): string {
  return normalizePath(process.env.APP_DASHBOARD_PATH, DEFAULT_DASHBOARD_PATH);
}

/** Configured local listening port (`APP_PORT` -> `PORT` -> 3002). */
export function appPort(): number {
  const raw = process.env.APP_PORT || process.env.PORT || "";
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : DEFAULT_PORT;
}

/** Local base URL (`http://localhost:3002` by default). */
export function localAppUrl(): string {
  const raw = process.env.LOCAL_APP_URL?.trim();
  if (raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === "http:" || u.protocol === "https:") return stripTrailingSlash(u.origin);
    } catch {
      // fall back to default
    }
  }
  return `http://localhost:${appPort()}`;
}

/** Public production base URL (`https://busy.mkctc.cc` by default). */
export function publicAppUrl(): string {
  const raw = process.env.PUBLIC_APP_URL?.trim();
  if (raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === "http:" || u.protocol === "https:") return stripTrailingSlash(u.origin);
    } catch {
      // fall back to default
    }
  }
  return DEFAULT_PUBLIC_URL;
}

/** Hostname of `PUBLIC_APP_URL` (e.g. `busy.mkctc.cc`), or null if invalid. */
export function publicAppHost(): string | null {
  try {
    return new URL(publicAppUrl()).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Sanitizes a post-login `next` redirect target:
 * - Same-origin relative paths only (rejects `//evil.com`, `/\evil.com`, control chars, full URLs).
 * - Blocks `/login` and `/setup` to prevent redirect loops.
 */
export function safeNextPath(next: unknown): string {
  const s = typeof next === "string" ? next.trim() : "";
  if (!s || s.length > 500 || !s.startsWith("/") || s.startsWith("//") || /[\\\x00-\x1f]/.test(s)) return "";
  let u: URL;
  try {
    u = new URL(s, "http://local.invalid");
  } catch {
    return "";
  }
  if (u.origin !== "http://local.invalid") return "";
  if (u.pathname === "/login" || u.pathname.startsWith("/login/")) return "";
  if (u.pathname === "/setup" || u.pathname.startsWith("/setup/")) return "";
  return u.pathname + u.search + u.hash;
}

const VALID_HOST = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;

/**
 * Resolves the external origin (`scheme://host`) for redirects in `src/proxy.ts`.
 * When `TRUST_PROXY=true` (e.g., behind Cloudflare Tunnel), respects validated
 * `X-Forwarded-Proto` and `X-Forwarded-Host` so HTTPS users are never bounced to `http://`
 * or `localhost`.
 */
export function resolveRequestOrigin(
  request: { url: string; headers: Pick<Headers, "get"> },
  trustProxy = process.env.TRUST_PROXY === "true",
): string {
  const fallback = new URL(request.url);
  if (!trustProxy) return fallback.origin;

  const rawProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const proto = rawProto === "https" || rawProto === "http" ? rawProto : fallback.protocol.replace(":", "");

  const rawHost =
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host")?.trim() ||
    fallback.host;

  if (!rawHost || !VALID_HOST.test(rawHost)) return fallback.origin;
  return `${proto}://${rawHost}`;
}
