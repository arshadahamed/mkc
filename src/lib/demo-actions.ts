"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { demoWaitCookieName, signDemoWait, verifyDemoWait } from "@/lib/auth/token";
import { clientIp, endDemoSession, startDemoSession } from "@/lib/auth/session";
import { describeDevice, deviceSummary, readClientHints } from "@/lib/device-info";
import { getLiveSettings, logActivity } from "@/lib/store";
import {
  cancelDemoRequest,
  createDemoRequest,
  getDemoRequest,
  isSafeDemoDatabase,
} from "@/lib/demo-mode";

export interface DemoWaitInfo {
  code: string;
  requesterName: string;
  company?: string;
  deviceSummary: string;
}

export interface DemoRequestFormState {
  step?: "form" | "waiting";
  error?: string;
  demo?: DemoWaitInfo;
}

const secureCookie = () => process.env.COOKIE_SECURE === "true";

/** Reads any active pending demo request cookie so refreshing /login keeps the waiting screen intact. */
export async function readActiveDemoWait(): Promise<DemoWaitInfo | null> {
  const raw = (await cookies()).get(demoWaitCookieName())?.value;
  const payload = await verifyDemoWait(raw);
  if (!payload) return null;
  const liveSettings = await getLiveSettings();
  if (!liveSettings.demoMode.active) return null;

  const req = await getDemoRequest(payload.rid);
  if (!req || req.status !== "pending") return null;
  return {
    code: req.code,
    requesterName: req.requesterName,
    company: req.company,
    deviceSummary: req.deviceSummary,
  };
}

/** Public Server Action called from /login when someone requests Demo Mode access from the Super Admin. */
export async function requestDemoModeAction(
  _prev: DemoRequestFormState,
  form: FormData,
): Promise<DemoRequestFormState> {
  const liveSettings = await getLiveSettings();
  if (!liveSettings.demoMode.active) {
    return { step: "form", error: "Demo Mode is currently deactivated by the Super Administrator." };
  }
  if (!liveSettings.demoMode.showLoginButton) {
    return { step: "form", error: "Demo Mode requests on the sign-in screen are currently turned off by the Super Administrator." };
  }

  const requesterName = String(form.get("requesterName") ?? "").trim();
  const company = String(form.get("company") ?? "").trim();
  const purpose = String(form.get("purpose") ?? "").trim();
  const ip = await clientIp();
  const ua = (await headers()).get("user-agent") ?? "";
  const hints = readClientHints(form.get("client"));
  const summary = deviceSummary(describeDevice(ua, hints));

  const created = await createDemoRequest({
    requesterName,
    company,
    purpose,
    ip,
    deviceSummary: summary,
  });
  if (!created.ok) {
    return { step: "form", error: created.error };
  }

  const token = await signDemoWait({ rid: created.request.id, code: created.request.code });
  (await cookies()).set(demoWaitCookieName(), token, {
    httpOnly: true,
    sameSite: "lax",
    secure: secureCookie(),
    path: "/",
    maxAge: 30 * 60,
  });

  await logActivity({
    username: "guest",
    action: "Requested Demo Mode",
    detail: `${created.request.requesterName}${created.request.company ? ` (${created.request.company})` : ""}, code ${created.request.code}, ${summary}`,
    ip,
  });

  return {
    step: "waiting",
    demo: {
      code: created.request.code,
      requesterName: created.request.requesterName,
      company: created.request.company,
      deviceSummary: created.request.deviceSummary,
    },
  };
}

/** Polled every few seconds by the /login Demo waiting screen until the Super Admin approves or declines. */
export async function checkDemoApprovalAction(): Promise<DemoRequestFormState> {
  const jar = await cookies();
  const payload = await verifyDemoWait(jar.get(demoWaitCookieName())?.value);
  if (!payload) {
    return { error: "Your Demo Mode request expired. You can submit a new request." };
  }

  const liveSettings = await getLiveSettings();
  if (!liveSettings.demoMode.active) {
    jar.delete(demoWaitCookieName());
    return { error: "Demo Mode was deactivated by the Super Administrator." };
  }

  const req = await getDemoRequest(payload.rid);
  if (!req) {
    jar.delete(demoWaitCookieName());
    return { error: "This Demo Mode request could not be found. Submit a new request if needed." };
  }

  if (req.status === "pending") {
    return {
      step: "waiting",
      demo: {
        code: req.code,
        requesterName: req.requesterName,
        company: req.company,
        deviceSummary: req.deviceSummary,
      },
    };
  }

  if (req.status === "approved" && req.database && req.expiresAt && isSafeDemoDatabase(req.database)) {
    if (Date.parse(req.expiresAt) <= Date.now()) {
      jar.delete(demoWaitCookieName());
      return { error: "That Demo Mode approval has already expired. Please submit a new request." };
    }
    await startDemoSession({
      requestId: req.id,
      code: req.code,
      requesterName: req.requesterName,
      grantRole: req.grantRole ?? "admin",
      database: req.database,
      expiresAt: req.expiresAt,
    });
    const ip = await clientIp();
    await logActivity({
      username: "demo",
      action: "Entered Demo Mode",
      detail: `${req.requesterName}, code ${req.code}, DB ${req.database}, role ${req.grantRole ?? "admin"}, approved by ${req.decidedBy ?? "Super Admin"}`,
      ip,
    });
    redirect("/dashboard");
  }

  jar.delete(demoWaitCookieName());
  if (req.status === "rejected") {
    return {
      error: req.decisionNote
        ? `Your Demo Mode request was declined by the Super Admin: ${req.decisionNote}`
        : "Your Demo Mode request was declined by the Super Administrator.",
    };
  }
  if (req.status === "revoked") {
    return { error: "This Demo Mode session was revoked by the Super Administrator." };
  }
  return { error: "This Demo Mode request has expired. Submit a new request if you still need demo access." };
}

/** Cancels a pending Demo Mode request from the /login waiting screen. */
export async function cancelDemoRequestAction(): Promise<void> {
  const jar = await cookies();
  const payload = await verifyDemoWait(jar.get(demoWaitCookieName())?.value);
  if (payload) {
    await cancelDemoRequest(payload.rid);
  }
  jar.delete(demoWaitCookieName());
}

/** Exits an active Demo Mode sandbox session and returns to /login. */
export async function exitDemoModeAction(): Promise<void> {
  await endDemoSession();
  redirect("/login");
}
