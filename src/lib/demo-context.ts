import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { demoSessionCookieName, verifyDemoSession } from "@/lib/auth/token";
import { demoSandboxDir, getDemoRequest, isSafeDemoDatabase, readLiveDemoModeFlags, realDataDir, touchDemoSession, type DemoGrantRole } from "@/lib/demo-mode";

/**
 * Request-scoped Demo Mode context resolver.
 *
 * Reads the signed `mkc_demo` cookie (when running inside an HTTP request) and re-checks the
 * underlying approval record in `data/demo-requests.json` so expiration or Super Admin revocation
 * takes effect on the very next request.
 */

export interface ActiveDemoContext {
  requestId: string;
  code: string;
  requesterName: string;
  grantRole: DemoGrantRole;
  database: string;
  expiresAt: string;
  approvedBy: string;
}

export const getActiveDemoContext = cache(async (): Promise<ActiveDemoContext | null> => {
  let rawCookie: string | undefined;
  try {
    rawCookie = (await cookies()).get(demoSessionCookieName())?.value;
  } catch {
    // Outside an HTTP request (startup warm-up, background scheduler, CLI tests): always live context.
    return null;
  }
  if (!rawCookie) return null;

  const payload = await verifyDemoSession(rawCookie);
  if (!payload) return null;

  // Enforce master Demo Mode switch: deactivating Demo Mode in Settings suspends all demo sessions immediately.
  const flags = await readLiveDemoModeFlags();
  if (!flags.active) return null;

  const req = await getDemoRequest(payload.rid);
  if (!req || req.status !== "approved" || !req.expiresAt || !req.database) return null;
  if (Date.parse(req.expiresAt) <= Date.now()) return null;
  if (!isSafeDemoDatabase(req.database)) return null;

  touchDemoSession(req.id);

  return {
    requestId: req.id,
    code: req.code,
    requesterName: req.requesterName,
    grantRole: req.grantRole ?? payload.role,
    database: req.database,
    expiresAt: req.expiresAt,
    approvedBy: req.decidedBy ?? "Super Admin",
  };
});

/** Target demo SQL database when this request is a verified Demo Session, otherwise null (live DB). */
export async function activeDemoDatabase(): Promise<string | null> {
  const ctx = await getActiveDemoContext();
  return ctx ? ctx.database : null;
}

/**
 * Directory for sandboxable operational & settings JSON stores:
 * returns `data/demo` for verified Demo Sessions, or real `data` for normal live sessions.
 */
export async function activeSandboxDataDir(): Promise<string> {
  const ctx = await getActiveDemoContext();
  return ctx ? demoSandboxDir() : realDataDir();
}
