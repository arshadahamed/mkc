import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import {
  clientIp,
  getCurrentUser,
  getCurrentUserWithoutTouch,
  isSameOrigin,
  wasHoursBlocked,
  wasIpBlocked,
  wasQuickIdleBlocked,
} from "@/lib/auth/session";
import { sessionCookieName, verifySession } from "@/lib/auth/token";
import { getUserById, logActivity } from "@/lib/store";
import { leavePresence, screenNameForPath, shouldLogNavigation, touchPresence } from "@/lib/presence";

export const dynamic = "force-dynamic";

interface PresencePayload {
  tabId?: string;
  path?: string;
  leave?: boolean;
  nav?: boolean;
}

async function readBody(request: NextRequest): Promise<PresencePayload> {
  try {
    const text = await request.text();
    if (!text || text.length > 2048) return {};
    const parsed = JSON.parse(text) as PresencePayload;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Lightweight heartbeat endpoint called every ~25s by open authenticated tabs (and via sendBeacon on tab close).
 * - Keeps the live Online status on Users & access accurate in real time.
 * - Immediately informs an open browser tab when an administrator has blocked or signed out its account.
 */
export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) {
    return Response.json({ ok: false, error: "Cross-site request refused." }, { status: 403 });
  }

  const body = await readBody(request);
  // Periodic background heartbeats (`!body.nav`) verify session state without resetting the 15-minute Quick PIN idle clock.
  const user = body.nav ? await getCurrentUser() : await getCurrentUserWithoutTouch();

  if (!user) {
    let reason: "blocked" | "signedout" | "expired" | "quick-idle" | "hours" | "network" = "expired";
    try {
      const jar = await cookies();
      if (wasQuickIdleBlocked()) {
        reason = "quick-idle";
        jar.delete(sessionCookieName());
      } else if (wasHoursBlocked()) {
        reason = "hours";
      } else if (wasIpBlocked()) {
        reason = "network";
      } else {
        const payload = await verifySession(jar.get(sessionCookieName())?.value);
        if (payload) {
          const account = await getUserById(payload.sub);
          if (!account || !account.active) reason = "blocked";
          else reason = "signedout";
        }
      }
    } catch {
      // fall back to expired
    }
    return Response.json({ ok: false, reason }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }

  if (body.leave) {
    leavePresence(user.id, typeof body.tabId === "string" ? body.tabId : undefined, user.device?.id);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  }

  const tabId = typeof body.tabId === "string" ? body.tabId : undefined;
  const rawPath = typeof body.path === "string" && body.path.startsWith("/") ? body.path.slice(0, 140) : undefined;

  touchPresence({
    userId: user.id,
    username: user.username,
    deviceId: user.device?.id,
    deviceLabel: user.device?.label,
    tabId,
    path: rawPath,
  });

  // Record distinct screen navigation events for individual user audit trails (deduplicated per tab/device).
  if (body.nav && rawPath && shouldLogNavigation(user.id, user.device?.id, tabId, rawPath)) {
    const label = screenNameForPath(rawPath);
    const detail = label && label !== rawPath ? `${label} (${rawPath})` : rawPath;
    void logActivity({
      username: user.username,
      action: "Opened screen",
      detail,
      path: rawPath,
      device: user.device?.label,
      deviceId: user.device?.id,
      ip: await clientIp(),
    }).catch(() => undefined);
  }

  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
