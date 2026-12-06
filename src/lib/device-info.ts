/**
 * Reads a browser's user agent (plus the details the sign-in page collects) into a readable description of the
 * device. Pure functions, no dependencies, safe on server and client.
 */

export interface DeviceInfo {
  browser: string;
  browserVersion: string;
  os: string;
  osVersion: string;
  deviceType: "desktop" | "mobile" | "tablet" | "unknown";
  model?: string;
  screen?: string;
  timezone?: string;
  language?: string;
  cores?: number;
  memoryGb?: number;
  touch?: boolean;
  userAgent: string;
}

/** Details the sign-in page reads in the browser (all optional, all checked on the server). */
export interface ClientHints {
  screen?: string;
  timezone?: string;
  language?: string;
  cores?: number;
  memoryGb?: number;
  touch?: number;
  platform?: string;
  platformVersion?: string;
  model?: string;
  mobile?: boolean;
}

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n) : undefined);
const num = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined);

/** Parses the JSON the sign-in form sends, keeping only known fields with sane values. */
export function readClientHints(raw: unknown): ClientHints {
  let o: Record<string, unknown> = {};
  try {
    o = typeof raw === "string" && raw.length < 2000 ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    o = {};
  }
  return {
    screen: clip(o.screen, 30),
    timezone: clip(o.timezone, 60),
    language: clip(o.language, 40),
    cores: num(o.cores, 512),
    memoryGb: num(o.memoryGb, 1024),
    touch: num(o.touch, 64),
    platform: clip(o.platform, 40),
    platformVersion: clip(o.platformVersion, 40),
    model: clip(o.model, 60),
    mobile: typeof o.mobile === "boolean" ? o.mobile : undefined,
  };
}

function match(ua: string, re: RegExp): string | null {
  const m = ua.match(re);
  return m ? m[1] : null;
}

export function describeDevice(userAgent: string, hints: ClientHints = {}): DeviceInfo {
  const ua = (userAgent || "").slice(0, 400);
  let browser = "Unknown browser";
  let browserVersion = "";
  const tests: [string, RegExp][] = [
    ["Edge", /Edg(?:e|A|iOS)?\/([\d.]+)/],
    ["Opera", /(?:OPR|Opera)\/([\d.]+)/],
    ["Samsung Internet", /SamsungBrowser\/([\d.]+)/],
    ["Firefox", /(?:Firefox|FxiOS)\/([\d.]+)/],
    ["Chrome", /(?:Chrome|CriOS)\/([\d.]+)/],
    ["Safari", /Version\/([\d.]+).*Safari/],
  ];
  for (const [name, re] of tests) {
    const v = match(ua, re);
    if (v) {
      browser = name;
      browserVersion = v.split(".").slice(0, 2).join(".");
      break;
    }
  }

  let os = "Unknown system";
  let osVersion = "";
  if (/Windows NT/.test(ua)) {
    os = "Windows";
    const nt = match(ua, /Windows NT ([\d.]+)/);
    // Windows 11 reports NT 10.0 too; the browser's platform version (13+) tells them apart.
    const pv = hints.platformVersion ? Number(hints.platformVersion.split(".")[0]) : NaN;
    osVersion = nt === "10.0" ? (pv >= 13 ? "11" : Number.isFinite(pv) ? "10" : "10 or 11") : nt === "6.3" ? "8.1" : nt === "6.1" ? "7" : nt ?? "";
  } else if (/Android/.test(ua)) {
    os = "Android";
    osVersion = match(ua, /Android ([\d.]+)/) ?? hints.platformVersion ?? "";
  } else if (/iPhone|iPad|iPod/.test(ua)) {
    os = /iPad/.test(ua) ? "iPadOS" : "iOS";
    osVersion = (match(ua, /OS ([\d_]+) like Mac/) ?? "").replace(/_/g, ".");
  } else if (/Mac OS X/.test(ua)) {
    os = "macOS";
    osVersion = (match(ua, /Mac OS X ([\d_.]+)/) ?? "").replace(/_/g, ".");
  } else if (/CrOS/.test(ua)) {
    os = "ChromeOS";
  } else if (/Linux/.test(ua)) {
    os = "Linux";
  }

  let deviceType: DeviceInfo["deviceType"] = "unknown";
  if (/iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))) deviceType = "tablet";
  else if (/Mobi|iPhone|Android/.test(ua) || hints.mobile) deviceType = "mobile";
  else if (os !== "Unknown system") deviceType = "desktop";
  // iPads ask for desktop sites; a Mac with a touch screen is an iPad.
  if (os === "macOS" && (hints.touch ?? 0) > 1) {
    os = "iPadOS";
    deviceType = "tablet";
  }

  const model = hints.model || match(ua, /Android [\d.]+; ([^;)]+?)(?: Build|\))/) || undefined;
  return {
    browser,
    browserVersion,
    os,
    osVersion,
    deviceType,
    model: model && model !== "K" ? model : undefined,
    screen: hints.screen,
    timezone: hints.timezone,
    language: hints.language,
    cores: hints.cores,
    memoryGb: hints.memoryGb,
    touch: hints.touch !== undefined ? hints.touch > 0 : undefined,
    userAgent: ua,
  };
}

/** "Chrome 131 on Windows 11 (desktop)" */
export function deviceSummary(i: Pick<DeviceInfo, "browser" | "browserVersion" | "os" | "osVersion" | "deviceType" | "model">): string {
  const b = [i.browser, i.browserVersion.split(".")[0]].filter(Boolean).join(" ");
  const o = [i.os, i.osVersion].filter(Boolean).join(" ");
  const kind = i.model ? i.model : i.deviceType !== "unknown" ? i.deviceType : "";
  return `${b} on ${o}${kind ? ` (${kind})` : ""}`;
}
