import { SignJWT, jwtVerify } from "jose";

/** Session token helpers. No Node-only imports so the proxy can use them too. */

const secure = () => process.env.COOKIE_SECURE === "true";

/**
 * Over HTTPS the cookie gets the "__Host-" prefix: the browser then only accepts it when it is
 * Secure, has Path=/ and no Domain, so another site or sub-domain can't plant or overwrite it.
 */
export function sessionCookieName(): string {
  return secure() ? "__Host-mkc_session" : "mkc_session";
}
/** Short-lived cookie between "password correct" and "authenticator code correct". */
export function pendingCookieName(): string {
  return secure() ? "__Host-mkc_2fa" : "mkc_2fa";
}

/** Long-lived random id for this browser (only its hash is stored); identifies the device for approval. */
export function deviceCookieName(): string {
  return secure() ? "__Host-mkc_device" : "mkc_device";
}
/** Between "password correct" and "an administrator approved this new device" (30 minutes). */
export function deviceWaitCookieName(): string {
  return secure() ? "__Host-mkc_devwait" : "mkc_devwait";
}
/** Short-lived cookie while a visitor on /login waits for Super Admin Demo Mode approval (30 minutes). */
export function demoWaitCookieName(): string {
  return secure() ? "__Host-mkc_demowait" : "mkc_demowait";
}
/** Signed time-limited cookie for an approved isolated Demo Mode sandbox session. */
export function demoSessionCookieName(): string {
  return secure() ? "__Host-mkc_demo" : "mkc_demo";
}
/** Long-lived httpOnly random device token binding a 4-digit Quick PIN to one browser only (only SHA-256 stored on server). */
export function pinDeviceCookieName(): string {
  return secure() ? "__Host-mkc_pin_device" : "mkc_pin_device";
}

export type AuthLevel = "full" | "quick";

export interface SessionPayload {
  sub: string; // user id
  v: number; // user's sessionVersion when the token was issued
  /** Device id the session belongs to, and that device's sign-out counter when issued. */
  did?: string;
  de?: number;
  /** Base authentication level: "full" (password / password+2FA) or "quick" (4-digit Quick PIN). Defaults to "full". */
  al?: AuthLevel;
  /** Epoch seconds until which a "quick" session has been elevated to "full" after confirming the password (10 min). */
  eu?: number;
  /** Quick PIN device record id (verifies PIN record still exists & enforces 15-min server-side inactivity). */
  pid?: string;
}

function key(): Uint8Array {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET is missing or shorter than 32 characters. Set it in .env.local.");
  }
  return new TextEncoder().encode(secret);
}

export function sessionHours(): number {
  const h = Number(process.env.SESSION_HOURS || 12);
  return Number.isFinite(h) && h > 0 ? h : 12;
}

/** `hours` comes from Settings > Security when signing in; the env value is only the fallback. */
export async function signSession(payload: SessionPayload, hours = sessionHours()): Promise<string> {
  const al: AuthLevel = payload.al === "quick" ? "quick" : "full";
  const expSec = Math.floor(Date.now() / 1000) + Math.max(60, Math.round(hours * 3600));
  return new SignJWT({
    v: payload.v,
    typ: "session",
    al,
    ...(payload.did ? { did: payload.did, de: payload.de ?? 0 } : {}),
    ...(typeof payload.eu === "number" && Number.isFinite(payload.eu) ? { eu: Math.floor(payload.eu) } : {}),
    ...(payload.pid ? { pid: payload.pid } : {}),
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime(expSec)
    .sign(key());
}

export async function verifySession(token: string | undefined): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    // A half-finished (password-only) sign-in token must never count as a session.
    if (payload.typ !== undefined && payload.typ !== "session") return null;
    if (typeof payload.sub !== "string" || typeof payload.v !== "number") return null;
    const al: AuthLevel = payload.al === "quick" ? "quick" : "full";
    return {
      sub: payload.sub,
      v: payload.v,
      did: typeof payload.did === "string" ? payload.did : undefined,
      de: typeof payload.de === "number" ? payload.de : undefined,
      al,
      ...(typeof payload.eu === "number" && Number.isFinite(payload.eu) ? { eu: payload.eu } : {}),
      ...(typeof payload.pid === "string" ? { pid: payload.pid } : {}),
    };
  } catch {
    return null;
  }
}

/** Password (and code) were right, but the device waits for an administrator. Valid 30 minutes. */
export async function signDeviceWait(payload: { sub: string; v: number; did: string; next?: string }): Promise<string> {
  return new SignJWT({ v: payload.v, typ: "devwait", did: payload.did, next: payload.next ?? "" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime("30m")
    .sign(key());
}

export async function verifyDeviceWait(token: string | undefined): Promise<{ sub: string; v: number; did: string; next: string } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    if (payload.typ !== "devwait" || typeof payload.sub !== "string" || typeof payload.v !== "number" || typeof payload.did !== "string") return null;
    return { sub: payload.sub, v: payload.v, did: payload.did, next: typeof payload.next === "string" ? payload.next : "" };
  } catch {
    return null;
  }
}

/** Proof that the password was right, valid for 5 minutes, only for the code step. */
export async function signPending(payload: SessionPayload & { next?: string }): Promise<string> {
  return new SignJWT({ v: payload.v, typ: "2fa", next: payload.next ?? "" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(key());
}

export async function verifyPending(token: string | undefined): Promise<(SessionPayload & { next: string; iat: number }) | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    if (payload.typ !== "2fa" || typeof payload.sub !== "string" || typeof payload.v !== "number") return null;
    return { sub: payload.sub, v: payload.v, next: typeof payload.next === "string" ? payload.next : "", iat: payload.iat ?? 0 };
  } catch {
    return null;
  }
}

export interface DemoWaitPayload {
  rid: string;
  code: string;
}

/** Cookie proving this browser submitted demo request `rid` and may poll/claim it once Super Admin approves. */
export async function signDemoWait(payload: DemoWaitPayload): Promise<string> {
  return new SignJWT({ typ: "demowait", rid: payload.rid, code: payload.code })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("30m")
    .sign(key());
}

export async function verifyDemoWait(token: string | undefined): Promise<DemoWaitPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    if (payload.typ !== "demowait" || typeof payload.rid !== "string" || typeof payload.code !== "string") return null;
    return { rid: payload.rid, code: payload.code };
  } catch {
    return null;
  }
}

export interface DemoSessionPayload {
  rid: string;
  code: string;
  role: "admin" | "viewer";
  db: string;
  name: string;
}

/** Signed session token for an approved isolated Demo Mode sandbox (never counts as a live session). */
export async function signDemoSession(payload: DemoSessionPayload, durationMinutes: number): Promise<string> {
  const mins = Math.min(1440, Math.max(15, Math.round(durationMinutes) || 120));
  return new SignJWT({
    typ: "demo",
    rid: payload.rid,
    code: payload.code,
    role: payload.role,
    db: payload.db,
    name: payload.name,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(`demo:${payload.rid}`)
    .setIssuedAt()
    .setExpirationTime(`${mins}m`)
    .sign(key());
}

export async function verifyDemoSession(token: string | undefined): Promise<DemoSessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    if (
      payload.typ !== "demo" ||
      typeof payload.rid !== "string" ||
      typeof payload.code !== "string" ||
      (payload.role !== "admin" && payload.role !== "viewer") ||
      typeof payload.db !== "string" ||
      typeof payload.name !== "string"
    ) {
      return null;
    }
    return {
      rid: payload.rid,
      code: payload.code,
      role: payload.role,
      db: payload.db,
      name: payload.name,
    };
  } catch {
    return null;
  }
}
