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

export interface SessionPayload {
  sub: string; // user id
  v: number; // user's sessionVersion when the token was issued
  /** Device id the session belongs to, and that device's sign-out counter when issued. */
  did?: string;
  de?: number;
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
  return new SignJWT({ v: payload.v, typ: "session", ...(payload.did ? { did: payload.did, de: payload.de ?? 0 } : {}) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime(`${hours}h`)
    .sign(key());
}

export async function verifySession(token: string | undefined): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    // A half-finished (password-only) sign-in token must never count as a session.
    if (payload.typ !== undefined && payload.typ !== "session") return null;
    if (typeof payload.sub !== "string" || typeof payload.v !== "number") return null;
    return {
      sub: payload.sub,
      v: payload.v,
      did: typeof payload.did === "string" ? payload.did : undefined,
      de: typeof payload.de === "number" ? payload.de : undefined,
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
