import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { describeDevice, deviceSummary, type ClientHints } from "@/lib/device-info";
import { getDeviceByTokenHash, getSettings, listDevices, logActivity, newId, saveDevice, updateDevice, type AppUser, type DeviceRecord, type DeviceStatus } from "@/lib/store";
import { deviceCookieName, deviceWaitCookieName, signDeviceWait, verifyDeviceWait } from "./token";
import { secureCookie } from "./cookie-secure";
import { deviceCode } from "./device-code";

export { deviceCode };

const DAY = 86_400_000;

export const hashToken = (value: string) => createHash("sha256").update(value).digest("hex");

export function deviceExpired(d: Pick<DeviceRecord, "expiresAt">, now = new Date()): boolean {
  return Boolean(d.expiresAt && d.expiresAt < now.toLocaleDateString("en-CA"));
}

/** This browser's device cookie, creating it when missing (only possible in a server action or route handler). */
async function ensureDeviceToken(): Promise<string> {
  const jar = await cookies();
  const existing = jar.get(deviceCookieName())?.value;
  if (existing && /^[A-Za-z0-9_-]{32,64}$/.test(existing)) return existing;
  const token = randomBytes(32).toString("base64url");
  jar.set(deviceCookieName(), token, { httpOnly: true, sameSite: "lax", secure: await secureCookie(), path: "/", maxAge: 400 * 24 * 3600 });
  return token;
}

/** The device record of this browser, when it has one. */
export async function currentDevice(): Promise<DeviceRecord | undefined> {
  const value = (await cookies()).get(deviceCookieName())?.value;
  return value ? getDeviceByTokenHash(hashToken(value)) : undefined;
}

/**
 * This browser's device, when it is one this username has already signed in on: approved, not blocked or past
 * its end date, with at least one completed sign-in by that user. Only the right password (and code) earns that,
 * so a stranger can't get one; sign-in throttling gives such a device its own limit (src/lib/auth/actions.ts).
 */
export async function knownDeviceFor(username: string): Promise<DeviceRecord | undefined> {
  const device = await currentDevice();
  if (!device || device.status !== "approved" || deviceExpired(device)) return undefined;
  const name = username.toLowerCase();
  return device.users.some((u) => u.username.toLowerCase() === name && u.signIns > 0) ? device : undefined;
}

function initialStatus(user: AppUser, approval: "off" | "viewers" | "everyone", all: DeviceRecord[]): DeviceStatus {
  if (approval === "off") return "approved";
  if (approval === "viewers") return user.role === "admin" ? "approved" : "pending";
  // "everyone": an administrator with no approved device anywhere is let in, so nobody is locked out for good.
  if (user.role === "admin") {
    const hasApprovedAdminDevice = all.some((d) => d.status === "approved" && d.users.some((u) => u.username.toLowerCase() === user.username.toLowerCase()));
    if (!hasApprovedAdminDevice) return "approved";
  }
  return "pending";
}

export type DeviceDecision = { decision: "allow" | "pending" | "blocked" | "expired"; device: DeviceRecord };

/** Records this sign-in on the browser's device and says whether it may go ahead. */
export async function registerSignIn(user: AppUser, hints: ClientHints, ip: string): Promise<DeviceDecision> {
  const token = await ensureDeviceToken();
  const hash = hashToken(token);
  const now = new Date().toISOString();
  const ua = (await headers()).get("user-agent") ?? "";
  const info = describeDevice(ua, hints);
  const { devices: policy } = await getSettings();
  let device = await getDeviceByTokenHash(hash);

  if (!device) {
    const status = initialStatus(user, policy.approval, await listDevices());
    device = await saveDevice({
      id: newId(),
      tokenHash: hash,
      status,
      createdAt: now,
      lastSeenAt: now,
      lastUser: user.username,
      ip: ip !== "direct" ? ip : undefined,
      users: [{ username: user.username, firstAt: now, lastAt: now, signIns: status === "approved" ? 1 : 0 }],
      info,
      permissions: null,
      allowAdmin: true,
      sessionEpoch: 0,
      history: [{ at: now, by: "system", action: status === "approved" ? `First sign-in by ${user.username}, allowed automatically` : `First sign-in by ${user.username}, waiting for approval` }],
    });
    await logActivity({
      username: user.username,
      action: status === "approved" ? "New device signed in" : "New device waiting for approval",
      detail: `${deviceSummary(info)}, code ${deviceCode(device.id)}`,
      ip,
    });
  } else {
    const known = device.users.find((u) => u.username.toLowerCase() === user.username.toLowerCase());
    const allowedNow = device.status === "approved" && !deviceExpired(device);
    // Details the browser didn't send this time (e.g. finishing sign-in after approval) keep their earlier values.
    const prev = device.info;
    const merged = describeDevice(ua || prev.userAgent, {
      screen: hints.screen ?? prev.screen,
      timezone: hints.timezone ?? prev.timezone,
      language: hints.language ?? prev.language,
      cores: hints.cores ?? prev.cores,
      memoryGb: hints.memoryGb ?? prev.memoryGb,
      touch: hints.touch ?? (prev.touch === undefined ? undefined : prev.touch ? 1 : 0),
      model: hints.model ?? prev.model,
      platformVersion: hints.platformVersion ?? (prev.os === "Windows" && prev.osVersion === "11" ? "13.0.0" : prev.os === "Windows" && prev.osVersion === "10" ? "10.0.0" : undefined),
      mobile: hints.mobile,
    });
    device =
      (await updateDevice(device.id, (d) => ({
        ...d,
        info: merged,
        lastSeenAt: now,
        lastUser: user.username,
        ip: ip !== "direct" ? ip : d.ip,
        users: known
          ? d.users.map((u) => (u === known || u.username === known.username ? { ...u, lastAt: now, signIns: u.signIns + (allowedNow ? 1 : 0) } : u))
          : [...d.users, { username: user.username, firstAt: now, lastAt: now, signIns: allowedNow ? 1 : 0 }],
      }))) ?? device;
  }

  if (device.status === "blocked") return { decision: "blocked", device };
  if (device.status === "pending") return { decision: "pending", device };
  if (deviceExpired(device)) return { decision: "expired", device };
  return { decision: "allow", device };
}

export async function startDeviceWait(user: AppUser, device: DeviceRecord, next: string) {
  const token = await signDeviceWait({ sub: user.id, v: user.sessionVersion, did: device.id, next });
  (await cookies()).set(deviceWaitCookieName(), token, { httpOnly: true, sameSite: "strict", secure: await secureCookie(), path: "/", maxAge: 30 * 60 });
}

export async function readDeviceWait() {
  return verifyDeviceWait((await cookies()).get(deviceWaitCookieName())?.value);
}

export async function endDeviceWait() {
  (await cookies()).delete(deviceWaitCookieName());
}

/** Keeps "last seen" fresh without writing the file on every request (at most every 5 minutes). */
export function touchDevice(device: DeviceRecord) {
  if (Date.now() - Date.parse(device.lastSeenAt) < 5 * 60_000) return;
  void updateDevice(device.id, (d) => ({ ...d, lastSeenAt: new Date().toISOString() })).catch(() => undefined);
}

export { DAY as DEVICE_DAY_MS };
