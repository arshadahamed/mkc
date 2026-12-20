import { NextResponse, type NextRequest } from "next/server";
import { demoSessionCookieName, sessionCookieName, verifyDemoSession, verifySession } from "@/lib/auth/token";
import { resolveRequestOrigin, safeNextPath } from "@/lib/app-url";

/**
 * Optimistic check only: bounce unauthenticated requests without a valid session or demo cookie to /login.
 * Pages still call requireUser(), which re-checks the user, role, device, demo approval status, and permissions.
 */
// /brand serves the uploaded logo and favicon, /api/health is the zero-secret readiness check,
// /maintenance is the whole-system maintenance notice screen, and /manifest.webmanifest + /sw.js enable PWA installability.
const PUBLIC = ["/login", "/setup", "/maintenance", "/brand", "/api/health", "/manifest.webmanifest", "/sw.js"];

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p + "/"))) return NextResponse.next();

  const session = await verifySession(request.cookies.get(sessionCookieName())?.value);
  const demo = session ? null : await verifyDemoSession(request.cookies.get(demoSessionCookieName())?.value);
  if (!session && !demo) {
    // API endpoints answer with JSON 401 instead of an HTML redirect so client pollers and scripts behave predictably.
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Sign in first" }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }
    const origin = resolveRequestOrigin(request);
    const url = new URL("/login", origin);
    const next = pathname !== "/" ? safeNextPath(pathname + search) : "";
    if (next) url.searchParams.set("next", next);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // api/admin/restore/upload is excluded: the proxy buffers request bodies (10 MB limit) and the
  // route streams large backup files and checks the administrator session itself.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|api/admin/restore/upload|.*\\.(?:png|jpg|svg|ico|webp)$).*)"],
};
