import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { chainEntry, chainKey, lastLine, logLines, pruneHeads, readyHead, settleHead, verifyChain, withFileLock, type ChainHead, type ChainReport } from "@/lib/activity-chain";
import type { AuthApp } from "@/lib/auth/auth-apps";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { DEFAULT_COST_CODE, normalizeCostCodeDigits, type CostCodeSettings } from "@/lib/cost-code";
import {
  DEFAULT_LIVE_SALES_FIELDS,
  normalizeLiveSalesFields,
  type LiveSalesFieldKey,
  type LiveSalesPopupFields,
} from "@/lib/live-sale-math";
import {
  DEFAULT_SMS_EVENTS,
  DEFAULT_SMS_TEMPLATES,
  SMS_EVENT_KEYS,
  SMS_MAX_PER_DAY_DEFAULT,
  normalizeSmsMaxPerDay,
  type SmsEventKey,
} from "@/lib/sms-templates";
import { DEFAULT_DEMO_MODE_SETTINGS, normalizeDemoModeSettings, type DemoModeSettings } from "@/lib/demo-mode";
import { activeSandboxDataDir } from "@/lib/demo-context";
import { writeQueue } from "@/lib/write-queue";

/**
 * Small file-based store for the web app's own data (users, settings, activity log).
 * The BUSY database is never written to. Swap this module for a SQL-backed one later
 * without touching the rest of the app: everything goes through these functions.
 */

export const MODULES = [
  { key: "customers", label: "Customers (balance & last discounts)" },
  { key: "pricelist", label: "Price list" },
  { key: "dashboard", label: "Dashboard" },
  { key: "sales", label: "Sales" },
  { key: "vouchers", label: "Purchases, returns & receipts" },
  { key: "items", label: "Items & stock" },
  { key: "accounts", label: "Accounts & ledgers" },
  { key: "reports", label: "Reports" },
  { key: "analysis", label: "Analysis (margins, discounts, customers, stock)" },
  { key: "history", label: "Previous financial years (view older years' data)" },
] as const;

export type ModuleKey = (typeof MODULES)[number]["key"];
export type Role = "admin" | "viewer";

export interface AppUser {
  id: string;
  username: string;
  displayName: string;
  passwordHash: string;
  role: Role;
  permissions: ModuleKey[];
  active: boolean;
  sessionVersion: number;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
  /** Two-step sign-in (authenticator app). Secret encrypted at rest; lastStep blocks code reuse. */
  totp?: { secret: string; enabledAt: string; lastStep?: number; app?: AuthApp };
  /** Secret being set up (not active until a code from the app confirms it). */
  totpPending?: { secret: string; createdAt: string; app?: AuthApp };
  /** One-time recovery codes for two-step sign-in, stored as SHA-256 hashes. */
  recoveryCodes?: { hash: string; usedAt?: string }[];
  /** Password changed at (for "change your password" prompts on weak/old passwords). */
  passwordChangedAt?: string;
  /** Personal view choices, e.g. which table columns to show (and in what order) per screen. */
  prefs?: UserPrefs;
  /** The Super Administrator, created by first-time setup. Never set from the Users screen. */
  superAdmin?: boolean;
}

export interface UserPrefs {
  /** Screen key -> visible column keys in display order. Missing = the screen's default. */
  columns?: Record<string, string[]>;
  /** Screen key -> the column version that choice was saved under (lib/columns.ts). Missing = 1. */
  columnsVersion?: Record<string, number>;
  /** Figures hidden (for sessions without a device record); showing them again needs the password. */
  hiddenSince?: string;
  /** Hide the "Notices & System Alerts" section and counts inside the Notifications modal. */
  hideSystemNotifications?: boolean;
}

export type NoticeTone = "info" | "warning" | "urgent";
export type TwoStepRule = "none" | "admins" | "everyone";

/** A monthly sales target; the dashboard shows progress and pace against it. */
export interface SalesTarget {
  id: string;
  /** YYYY-MM */
  month: string;
  amount: number;
  note?: string;
  updatedAt: string;
  by: string;
}

/** Highest discount allowed: for one customer, or for everyone when partyCode is null. */
export interface DiscountRule {
  id: string;
  partyCode: number | null;
  partyName?: string;
  maxPct: number;
  note?: string;
  updatedAt: string;
  by: string;
}

/** A message shown across the top of every page between two dates. */
export interface AppNotice {
  id: string;
  message: string;
  tone: NoticeTone;
  audience: "everyone" | "admins";
  /** YYYY-MM-DD, inclusive */
  from: string;
  to: string;
  active: boolean;
  updatedAt: string;
  by: string;
}

export interface Settings {
  companyName: string;
  business: { address: string; phone: string; email: string; priceListNote: string };
  /** Shop's own names for the price levels; empty means the built-in name. */
  priceLabels: { list: string; counter: string; loose: string; purchase: string };
  /** Secret 0–9 cost code cipher & hold-to-reveal display policy. */
  costCode: CostCodeSettings;
  /** BUSY voucher series (Master1 codes) that count as dealer sales; null = any series named like "WHOLE". */
  dealerSeries: number[] | null;
  thresholds: {
    restockDays: number;
    slowDays: number;
    /** Gross margin % below which products trigger thin-margin risk warnings (default 8). */
    minMarginPct: number;
    /** Days unpaid before receivables trigger overdue alerts (default 90). */
    overdueAlertDays: number;
    /** Optional per-customer receivable watch limit in LKR (0 = disabled). */
    creditExposureLimit: number;
    /** Price or supplier cost shift >= this % triggers highlight alerts in Price Monitor (default 5). */
    priceChangeAlertPct: number;
  };
  security: SecuritySettings;
  targets: SalesTarget[];
  discountRules: DiscountRule[];
  notices: AppNotice[];
  ai: AiSettings;
  devices: DevicePolicy;
  branding: Branding;
  defaults: ScreenDefaults;
  maintenance: MaintenanceSettings;
  liveSales: LiveSalesSettings;
  negativeStockAlerts: NegativeStockAlertSettings;
  pushChannels: PushChannelSettings;
  sms: SmsSettings;
  performance: PerformanceSettings;
  demoMode: DemoModeSettings;
}

export const HIDE_ON_SIGN_IN = ["everyone", "viewers", "off"] as const;
export type HideOnSignIn = (typeof HIDE_ON_SIGN_IN)[number];
export const CSV_EXPORT_POLICIES = ["everyone", "admins", "disabled"] as const;
export type CsvExportPolicy = (typeof CSV_EXPORT_POLICIES)[number];
export const PRINT_POLICIES = ["everyone", "admins", "disabled"] as const;
export type PrintPolicy = (typeof PRINT_POLICIES)[number];
export const OFFLINE_PRICE_POLICIES = ["off", "admins", "everyone"] as const;
export type OfflinePricePolicy = (typeof OFFLINE_PRICE_POLICIES)[number];
export const SCREEN_WATERMARK_MODES = ["off", "viewers", "everyone"] as const;
export type ScreenWatermarkMode = (typeof SCREEN_WATERMARK_MODES)[number];
export const LIVE_SALES_CHANNELS = ["all", "dealer", "counter"] as const;
export type LiveSalesChannel = (typeof LIVE_SALES_CHANNELS)[number];
export const HAZARD_ALARM_MODES = ["siren", "pulse", "off"] as const;
export type HazardAlarmMode = (typeof HAZARD_ALARM_MODES)[number];

export interface SecuritySettings {
  sessionHours: number;
  requireTwoStep: TwoStepRule;
  lockAttempts: number;
  lockMinutes: number;
  /** Hide figures (as Ctrl+Shift+H) straight after signing in: for everyone, only viewers, or nobody. */
  hideOnSignIn: HideOnSignIn;
  /** Hide figures (as Ctrl+Shift+H) after this many minutes without use; 0 = never. */
  idleHideMinutes: number;
  /** Sign out after this many minutes without use; 0 = never (the session length still applies). */
  idleSignOutMinutes: number;
  /** When viewers may sign in and use the app (shop time). Administrators are never limited. */
  viewerHours: { enabled: boolean; from: string; to: string; days: number[] };
  /** Who is allowed to download bulk CSV reports from screens. */
  csvExports: CsvExportPolicy;
  /** Who is allowed to print reports, customer ledgers, and price lists. */
  printPolicy: PrintPolicy;
  /** Subtle diagonal @username watermark across screens to deter unauthorized screenshots/photos. */
  screenWatermark: ScreenWatermarkMode;
  /** Signing in on a new device automatically signs out that user's earlier sessions. */
  singleSession: boolean;
  /** Minimum password length enforced for new accounts, changes and resets (10 to 24). */
  minPasswordLength: number;
  /** Remind/flag users whose password is older than this many days (0 = never). */
  passwordMaxAgeDays: number;
  /** Restrict viewer sign-ins & sessions to approved shop IP addresses/prefixes (admins always bypass). */
  ipAllowlistEnabled: boolean;
  /** Allowed client IP addresses or prefixes (e.g. "192.168.1.", "203.94.x.x"). */
  allowedIps: string[];
  /** Who may save a read-only offline price list snapshot (without purchase cost) into browser IndexedDB. */
  offlinePriceList: OfflinePricePolicy;
}

/** Proactive owner push notifications (Telegram Bot, Webhook, and scheduled daily owner closing digest). */
export interface PushChannelSettings {
  enabled: boolean;
  telegramEnabled: boolean;
  /** AES-256-GCM sealed Telegram Bot token (never exposed back to browser). */
  telegramBotTokenSealed?: string;
  telegramChatId: string;
  webhookEnabled: boolean;
  /** AES-256-GCM sealed Webhook HTTPS URL (Slack, Discord, n8n, or custom). */
  webhookUrlSealed?: string;
  /** Automatically send the daily owner closing digest via instrumentation scheduler. */
  dailyDigestEnabled: boolean;
  /** Local shop hour (0–23) to send the daily owner digest (default 20 = 8:00 PM). */
  dailyDigestHour: number;
  /** Push critical alerts when negative-stock sales are detected. */
  alertNegativeStock: boolean;
  /** Push critical alerts when BUSY vouchers are deleted (DeletedInfo). */
  alertDeletedVouchers: boolean;
  /** Push morning reminders for post-dated cheques maturing within 2 days. */
  alertChequeMaturity: boolean;
}

/** Query cache tuning and slow-query diagnostics (Settings > Performance). */
export interface PerformanceSettings {
  /** Reuse recent read-only BUSY query results until BUSY changes. */
  cacheEnabled: boolean;
  /** How often BUSY is checked for newly posted vouchers (seconds). */
  versionCheckSeconds: number;
  /** Serve warm cached results immediately while revalidating BUSY in the background (seconds). */
  staleWhileRevalidateSeconds: number;
  /** Maximum lifetime of any cached query result (minutes). */
  maxAgeMinutes: number;
  /** Maximum distinct query results kept in memory (LRU eviction). */
  maxEntries: number;
  /** Queries slower than this threshold (ms) are recorded in the slow-query watchdog. */
  slowQueryMs: number;
}

/** A screen people can be sent to after signing in; "auto" = the first screen they may open. */
export type StartScreen = "auto" | ModuleKey;
export type DefaultPeriod = "fy" | "month" | "30d" | "7d" | "day";

/** Settings > Screens & defaults. */
export interface ScreenDefaults {
  startAdmin: StartScreen;
  startViewer: StartScreen;
  /** Date range screens open with when no dates are chosen (dashboard, sales, purchases, discounts…). */
  period: DefaultPeriod;
}

export interface MaintenanceModeSettings {
  /** Master switch: puts the entire system into maintenance mode for everyone except administrators. */
  enabled: boolean;
  /** Headline shown on the maintenance screen. */
  title: string;
  /** Message shown to staff and visitors while maintenance is active. */
  message: string;
  /** Optional expected return time (e.g. "Today at 10:30 PM"). */
  expectedBack: string;
  /** ISO timestamp when maintenance mode was turned on. */
  enabledAt?: string;
  /** Username of the administrator who enabled maintenance mode. */
  enabledBy?: string;
}

export interface MaintenanceSettings {
  /** Delete activity older than this many days automatically; 0 = keep everything. */
  activityKeepDays: number;
  /** Whole-system maintenance mode (administrators retain access so they can never be locked out). */
  mode: MaintenanceModeSettings;
}

export type { LiveSalesFieldKey, LiveSalesPopupFields };

/** Live popup notifications whenever a new sales invoice is added to BUSY Tran1 (VchType = 9). */
export interface LiveSalesSettings {
  enabled: boolean;
  /** Show a Windows / OS browser notification when the app is minimized, hidden, or unfocused. */
  windowsNotifications: boolean;
  /** Play a POS chime on new sales (off by default). */
  sound: boolean;
  /** How often open screens check for newly posted sales (seconds). */
  intervalSeconds: number;
  /** Everyone allowed to open Sales, or administrators only. */
  audience: "everyone" | "admins";
  /** Only alert for bills at or above this LKR amount (0 = every bill). */
  minAmount: number;
  /** Channel scope for live sales popups. */
  channelFilter: LiveSalesChannel;
  /** Highlight bills at or above this LKR amount with a VIP badge & distinct chime (0 = off). */
  highValueThreshold: number;
  /** Mute audio chimes automatically during quiet hours (popups still appear silently). */
  quietHoursEnabled: boolean;
  quietFrom: string;
  quietTo: string;
  /** Which details appear on the live sales popup card and OS desktop notification. */
  fields: LiveSalesPopupFields;
}

/** Real-time hazard warning alarm whenever a sales invoice sells a product under/into negative stock. */
export interface NegativeStockAlertSettings {
  /** Master switch: watch new BUSY sales invoices (VchType = 9) for negative-stock lines. */
  enabled: boolean;
  /** Legacy flag kept in sync with alarmMode !== "off" for older callers. */
  sound: boolean;
  /** Audio alarm mode: "siren" (continuous hazard klaxon until silenced), "pulse" (single triple-burst), or "off". */
  alarmMode: HazardAlarmMode;
  /** Display the dedicated Negative Stock Hazard Zone section prominently on the Dashboard. */
  showDashboardHazard: boolean;
  /** Days of recent negative-stock sales highlighted in the Dashboard Hazard Zone (1, 7, 30, or 0 = entire FY). */
  hazardWindowDays: number;
  /** Also push native OS / browser desktop notifications when permission has been granted. */
  browserNotification: boolean;
  /** Keep warning toasts pinned on screen until manually dismissed (false = auto-dismiss after 15s). */
  sticky: boolean;
  /** How often open screens check BUSY for negative-stock sales (seconds: 10, 15, 30, 60). */
  intervalSeconds: number;
  /** Administrators only (recommended), or everyone with Sales or Items & stock access. */
  audience: "admins" | "everyone";
  /** Trigger when resulting stock falls below -minDeficit (0 = any negative stock < -0.0005). */
  minDeficit: number;
  /** Record each detected negative-stock sale in the Activity audit log. */
  logToActivity: boolean;
  /** Mute audio chimes automatically during quiet hours (visual hazard banner still appears). */
  respectQuietHours: boolean;
}

/** An uploaded image kept in data/branding/ (served at /brand/<kind>). */
export interface BrandAsset {
  file: string;
  type: string;
  bytes: number;
  updatedAt: string;
  by: string;
}

/** How the app names and marks itself: Settings > Branding. */
export interface Branding {
  /** Shown after the company name, e.g. "MKC" + "Back Office". */
  systemName: string;
  /** Short line under the name on the sign-in page; empty = none. */
  tagline: string;
  /** Footer under every screen; empty = none. */
  footer: string;
  /** Footer on the sign-in page; empty = none. */
  loginFooter: string;
  /** Footer on printed pages (price list, customer statement, bills); empty = none. */
  printFooter: string;
  /** Logo, company name and contact details at the top of every printed page. */
  printHeader?: boolean;
  /** "Printed by … on …" line on printouts. */
  printStamp?: boolean;
  logo?: BrandAsset;
  favicon?: BrandAsset;
}

/** BusyPos AI insights (DeepSeek). */
export interface AiSettings {
  enabled: boolean;
  model: "deepseek-chat" | "deepseek-reasoner";
  language: "en" | "si" | "ta";
  /** Make the day's insights automatically the first time someone opens the dashboard each day. */
  autoDaily: boolean;
  /** Send real customer names to the AI. Off: they are replaced with codes and put back only on screen. */
  includeCustomerNames: boolean;
  /** Regenerations allowed per day, for everyone together (cost control). */
  maxPerDay: number;
  /** API key set from Settings, encrypted (AES-256-GCM). Empty: DEEPSEEK_API_KEY from .env.local is used. */
  apiKeySealed?: string;
}

/** Who needs an administrator's approval before signing in from a new device. */
export interface DevicePolicy {
  approval: "off" | "viewers" | "everyone";
}

/** Text.lk v3 SMS gateway configuration, per-event switches (all off by default), and editable templates. */
export interface SmsSettings {
  /** Master switch for automatic event SMS (starts false). */
  enabled: boolean;
  /** Optional mobile number for owner-facing SMS events such as End-of-Day Z-Report. */
  ownerPhone: string;
  /** Spend cap: at most this many automatic SMS are sent per day (test and manual resends don't count). */
  maxPerDay: number;
  /** Per-event automatic SMS toggles (every event starts false). */
  events: Record<SmsEventKey, boolean>;
  /** Editable SMS template string per event. */
  templates: Record<SmsEventKey, string>;
}

export interface ActivityEntry {
  at: string;
  username: string;
  action: string;
  detail?: string;
  ip?: string;
  /** Device nickname (or browser summary) recorded at the time of the event. */
  device?: string;
  /** Device id for cross-linking with the Devices fleet. */
  deviceId?: string;
  /** Route path opened (for screen navigation audit events). */
  path?: string;
  /** Tamper check: position in the chain and keyed hash (see activity-chain.ts). Absent on lines from before it. */
  s?: number;
  h?: string;
}

const DATA_DIR = process.env.APP_DATA_DIR || path.join(process.cwd(), "data");
/** Absolute path inside the app data folder (for files that are not JSON, e.g. uploaded brand images). */
export const dataPath = (...parts: string[]) => path.join(/*turbopackIgnore: true*/ DATA_DIR, ...parts);
const USERS_FILE = path.join(DATA_DIR, "users.json");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const ACTIVITY_FILE = path.join(DATA_DIR, "activity.jsonl");
/** Signed record of how the activity log begins and ends, so entries cut off either end show up. */
const ACTIVITY_HEAD_FILE = path.join(DATA_DIR, "activity-head.json");
const ACTIVITY_LOCK_FILE = path.join(DATA_DIR, "activity.lock");

// Saves wait for each other. Inside one, readJson always reads the file itself, never the cache, so a change is made
// to what is really saved and not to a copy from a moment ago.
const saving = new AsyncLocalStorage<true>();
const queue = writeQueue("store");
function serial<T>(fn: () => Promise<T>): Promise<T> {
  return queue(() => saving.run(true, fn));
}

// Parsed files are kept until the file changes on disk (every page reads users and settings).
// A brief 250ms stat throttle avoids 15+ redundant NTFS fs.stat calls within a single SSR pass while writeJson clears cache immediately.
// Each save raises the file's number, so a slow read that began before the save can't put the old content back.
const jsonHolder = globalThis as unknown as {
  __mkcJsonCache?: Map<string, { mtimeMs: number; size: number; checkedAt: number; data: unknown }>;
  __mkcJsonSaves?: Map<string, number>;
};
const jsonCache = (jsonHolder.__mkcJsonCache ??= new Map());
const jsonSaves = (jsonHolder.__mkcJsonSaves ??= new Map<string, number>());
const savesOf = (file: string) => jsonSaves.get(file) ?? 0;

async function readJson<T>(file: string, fallback: T): Promise<T> {
  const hit = saving.getStore() ? undefined : jsonCache.get(file);
  const now = Date.now();
  const saves = savesOf(file);
  if (hit && now - hit.checkedAt < 250) return structuredClone(hit.data) as T;
  try {
    const st = await fs.stat(file);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
      hit.checkedAt = now;
      return structuredClone(hit.data) as T;
    }
    const data = JSON.parse(await fs.readFile(file, "utf8"));
    if (savesOf(file) === saves) jsonCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, checkedAt: now, data });
    return structuredClone(data) as T; // callers get their own copy, so nothing can change the cached one
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw err;
  }
}

/** Windows Defender / indexers can momentarily hold a file handle during atomic swap; retry briefly. */
async function renameSafe(src: string, dest: string) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await fs.rename(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if ((code === "EPERM" || code === "EBUSY" || code === "EACCES") && attempt < 3) {
        await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
        continue;
      }
      await fs.rm(src, { force: true }).catch(() => undefined);
      throw err;
    }
  }
}

async function writeJson(file: string, data: unknown) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
  await renameSafe(tmp, file);
  jsonSaves.set(file, savesOf(file) + 1);
  jsonCache.delete(file);
}

// ---------- users ----------

export async function listUsers(): Promise<AppUser[]> {
  return readJson<AppUser[]>(USERS_FILE, []);
}

export async function countUsers(): Promise<number> {
  return (await listUsers()).length;
}

/**
 * What first-time setup (/setup) has to do:
 * - "done": an active Super Administrator exists.
 * - "open": nobody can administer the system (a fresh install, or no active administrator left), so whoever
 *   opens it first creates the Super Administrator.
 * - "admin": active administrators exist but none is the Super Administrator, so one of them must sign in
 *   first. Setup is never open to the public while someone can still administer the system.
 */
export type SetupState = "done" | "open" | "admin";

export async function setupState(): Promise<SetupState> {
  const admins = (await listUsers()).filter((u) => u.role === "admin" && u.active);
  if (admins.some((u) => isSuperAdmin(u))) return "done";
  return admins.length ? "admin" : "open";
}

export async function hasSuperAdmin(): Promise<boolean> {
  return (await setupState()) === "done";
}

export async function getUserById(id: string): Promise<AppUser | undefined> {
  return (await listUsers()).find((u) => u.id === id);
}

export async function getUserByUsername(username: string): Promise<AppUser | undefined> {
  const key = username.trim().toLowerCase();
  return (await listUsers()).find((u) => u.username.toLowerCase() === key);
}

export async function createUser(
  input: Omit<AppUser, "id" | "createdAt" | "updatedAt" | "sessionVersion">,
): Promise<AppUser> {
  return serial(async () => {
    const users = await listUsers();
    if (users.some((u) => u.username.toLowerCase() === input.username.toLowerCase())) {
      throw new Error(`The username "${input.username}" is already taken.`);
    }
    const now = new Date().toISOString();
    const user: AppUser = { ...input, id: randomUUID(), sessionVersion: 1, createdAt: now, updatedAt: now };
    users.push(user);
    await writeJson(USERS_FILE, users);
    return user;
  });
}

/**
 * First-time setup: saves the Super Administrator. A new account, or (with `promoteId`) an existing
 * administrator's own account, which also gets the new name and password and is signed out everywhere else.
 * The "does one exist already" check runs inside the write lock, so two setups at once can't both succeed.
 */
export async function saveSuperAdmin(
  input: Pick<AppUser, "username" | "displayName" | "passwordHash" | "permissions">,
  promoteId?: string,
): Promise<AppUser> {
  return serial(async () => {
    const users = await listUsers();
    if (users.some((u) => u.role === "admin" && u.active && isSuperAdmin(u))) throw new Error("A Super Administrator already exists. Sign in instead.");
    const now = new Date().toISOString();
    const fields = { displayName: input.displayName, passwordHash: input.passwordHash, role: "admin" as Role, permissions: input.permissions, active: true, superAdmin: true, passwordChangedAt: now, updatedAt: now };
    let user: AppUser;
    if (promoteId) {
      const idx = users.findIndex((u) => u.id === promoteId);
      if (idx < 0) throw new Error("That user no longer exists.");
      user = users[idx] = { ...users[idx], ...fields, sessionVersion: users[idx].sessionVersion + 1 };
    } else {
      if (users.some((u) => u.username.toLowerCase() === input.username.toLowerCase())) throw new Error(`The username "${input.username}" is already taken.`);
      user = { ...fields, id: randomUUID(), username: input.username, sessionVersion: 1, createdAt: now };
      users.push(user);
    }
    await writeJson(USERS_FILE, users);
    return user;
  });
}

/** Thrown by updateUser when the account isn't as it was when the caller checked it. */
export class AccountChangedError extends Error {
  constructor() {
    super("This account was changed a moment ago, so nothing was saved. Check it and try again.");
  }
}

/**
 * `expected`: the account as the caller read it before deciding the change is allowed. If its role, active state or
 * session version has changed since, nothing is saved, so two requests at once can't add up to a change that neither
 * was allowed to make.
 */
export async function updateUser(
  id: string,
  patch: Partial<Omit<AppUser, "id" | "createdAt">>,
  expected?: Pick<AppUser, "role" | "active" | "sessionVersion">,
): Promise<AppUser> {
  return serial(async () => {
    const users = await listUsers();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) throw new Error("That user no longer exists.");
    const cur = users[idx];
    if (expected && (cur.role !== expected.role || cur.active !== expected.active || cur.sessionVersion !== expected.sessionVersion)) {
      throw new AccountChangedError();
    }
    if (patch.username && users.some((u) => u.id !== id && u.username.toLowerCase() === patch.username!.toLowerCase())) {
      throw new Error(`The username "${patch.username}" is already taken.`);
    }
    users[idx] = { ...users[idx], ...patch, updatedAt: new Date().toISOString() };
    await writeJson(USERS_FILE, users);
    return users[idx];
  });
}

export async function deleteUser(id: string): Promise<void> {
  await serial(async () => {
    const users = await listUsers();
    await writeJson(
      USERS_FILE,
      users.filter((u) => u.id !== id),
    );
  });
}

// ---------- devices ----------

export type DeviceStatus = "pending" | "approved" | "blocked";

export interface DeviceRecord {
  /** Public id, used in links and inside session tokens. */
  id: string;
  /** SHA-256 of the random device cookie; the cookie value itself is never stored. */
  tokenHash: string;
  status: DeviceStatus;
  /** Name an administrator gave it, e.g. "Counter PC 1". */
  label?: string;
  createdAt: string;
  lastSeenAt: string;
  lastUser?: string;
  ip?: string;
  users: { username: string; firstAt: string; lastAt: string; signIns: number }[];
  info: import("@/lib/device-info").DeviceInfo;
  /** Screens this device may open; null = whatever the signed-in user may open. */
  permissions: ModuleKey[] | null;
  /** Administration screens may be used from this device. */
  allowAdmin: boolean;
  /** Access ends after this day (YYYY-MM-DD), inclusive. */
  expiresAt?: string;
  /** Raised to sign this device out everywhere. */
  sessionEpoch: number;
  /** Figures hidden on this device (Ctrl+Shift+H) since then; showing them again needs the user's password. */
  hiddenSince?: string;
  note?: string;
  history: { at: string; by: string; action: string }[];
}

const DEVICES_FILE = path.join(DATA_DIR, "devices.json");

export async function listDevices(): Promise<DeviceRecord[]> {
  return readJson<DeviceRecord[]>(DEVICES_FILE, []);
}

export async function getDevice(id: string): Promise<DeviceRecord | undefined> {
  return (await listDevices()).find((d) => d.id === id);
}

export async function getDeviceByTokenHash(hash: string): Promise<DeviceRecord | undefined> {
  return (await listDevices()).find((d) => d.tokenHash === hash);
}

export async function saveDevice(device: DeviceRecord): Promise<DeviceRecord> {
  return serial(async () => {
    const all = await listDevices();
    const i = all.findIndex((d) => d.id === device.id);
    const next = { ...device, history: device.history.slice(-30) };
    if (i >= 0) all[i] = next;
    else all.push(next);
    await writeJson(DEVICES_FILE, all);
    return next;
  });
}

export async function updateDevice(id: string, fn: (d: DeviceRecord) => DeviceRecord): Promise<DeviceRecord | null> {
  return serial(async () => {
    const all = await listDevices();
    const i = all.findIndex((d) => d.id === id);
    if (i < 0) return null;
    const changed = fn(all[i]);
    all[i] = { ...changed, history: changed.history.slice(-30) };
    await writeJson(DEVICES_FILE, all);
    return all[i];
  });
}

export async function deleteDevice(id: string): Promise<boolean> {
  return serial(async () => {
    const all = await listDevices();
    const next = all.filter((d) => d.id !== id);
    if (next.length === all.length) return false;
    await writeJson(DEVICES_FILE, next);
    return true;
  });
}

// ---------- financial years ----------

/**
 * A previous financial year's BUSY database (BUSY keeps each year, 1 April to 31 March, in its own database).
 * Listed here so people allowed to can view it. The databases themselves are only ever read; removing one from
 * this list never touches the database.
 */
export interface YearDb {
  /** The database name; also the id used in the year cookie. */
  database: string;
  /** "2025/26" */
  label: string;
  /** YYYY-MM-DD (1 April) */
  fyStart: string;
  /** YYYY-MM-DD (31 March) */
  fyEnd: string;
  firstVoucher: string | null;
  lastVoucher: string | null;
  vouchers: number;
  /** Already on the SQL Server and linked, or restored from a backup file into its own database. */
  source: "linked" | "restored";
  addedAt: string;
  addedBy: string;
  checkedAt?: string;
}

const YEARS_FILE = path.join(DATA_DIR, "years.json");

/** Previous years, newest first. */
export async function listYears(): Promise<YearDb[]> {
  const all = await readJson<YearDb[]>(YEARS_FILE, []);
  return [...all].sort((a, b) => b.fyStart.localeCompare(a.fyStart));
}

export async function saveYear(year: YearDb): Promise<void> {
  await serial(async () => {
    const all = (await readJson<YearDb[]>(YEARS_FILE, [])).filter((y) => y.database.toLowerCase() !== year.database.toLowerCase());
    await writeJson(YEARS_FILE, [...all, year]);
  });
}

export async function removeYear(database: string): Promise<boolean> {
  return serial(async () => {
    const all = await readJson<YearDb[]>(YEARS_FILE, []);
    const next = all.filter((y) => y.database.toLowerCase() !== database.toLowerCase());
    if (next.length === all.length) return false;
    await writeJson(YEARS_FILE, next);
    return true;
  });
}

// ---------- settings ----------

const envHours = Number(process.env.SESSION_HOURS || 12);

export const DEFAULT_SETTINGS: Settings = {
  companyName: "MKC",
  business: { address: "", phone: "", email: "", priceListNote: "Prices are subject to change without notice." },
  priceLabels: { list: "", counter: "", loose: "", purchase: "" },
  costCode: DEFAULT_COST_CODE,
  dealerSeries: null,
  thresholds: {
    restockDays: 10,
    slowDays: 90,
    minMarginPct: 8,
    overdueAlertDays: 90,
    creditExposureLimit: 0,
    priceChangeAlertPct: 5,
  },
  security: {
    sessionHours: Number.isFinite(envHours) && envHours > 0 ? envHours : 12,
    requireTwoStep: "none",
    lockAttempts: 5,
    lockMinutes: 5,
    hideOnSignIn: "everyone",
    idleHideMinutes: 0,
    idleSignOutMinutes: 0,
    viewerHours: { enabled: false, from: "07:00", to: "20:00", days: [1, 2, 3, 4, 5, 6] },
    csvExports: "everyone",
    printPolicy: "everyone",
    screenWatermark: "off",
    singleSession: false,
    minPasswordLength: 10,
    passwordMaxAgeDays: 0,
    ipAllowlistEnabled: false,
    allowedIps: [],
    offlinePriceList: "admins",
  },
  targets: [],
  discountRules: [],
  notices: [],
  ai: { enabled: true, model: "deepseek-chat", language: "en", autoDaily: true, includeCustomerNames: false, maxPerDay: 10 },
  devices: { approval: "viewers" },
  branding: { systemName: "Back Office", tagline: "", footer: "", loginFooter: "", printFooter: "", printHeader: false, printStamp: false },
  defaults: { startAdmin: "dashboard", startViewer: "dashboard", period: "day" },
  maintenance: {
    activityKeepDays: 0,
    mode: {
      enabled: false,
      title: "Scheduled System Maintenance",
      message: "MKC Trade Center POS System is currently undergoing scheduled maintenance to keep your data fast and reliable. Please check back shortly.",
      expectedBack: "",
    },
  },
  liveSales: {
    enabled: true,
    windowsNotifications: true,
    sound: false,
    intervalSeconds: 10,
    audience: "everyone",
    minAmount: 0,
    channelFilter: "all",
    highValueThreshold: 100000,
    quietHoursEnabled: false,
    quietFrom: "20:00",
    quietTo: "07:00",
    fields: { ...DEFAULT_LIVE_SALES_FIELDS },
  },
  negativeStockAlerts: {
    enabled: true,
    sound: true,
    alarmMode: "siren",
    showDashboardHazard: true,
    hazardWindowDays: 7,
    browserNotification: false,
    sticky: true,
    intervalSeconds: 15,
    audience: "admins",
    minDeficit: 0,
    logToActivity: true,
    respectQuietHours: true,
  },
  pushChannels: {
    enabled: false,
    telegramEnabled: false,
    telegramChatId: "",
    webhookEnabled: false,
    dailyDigestEnabled: true,
    dailyDigestHour: 20,
    alertNegativeStock: true,
    alertDeletedVouchers: true,
    alertChequeMaturity: true,
  },
  sms: {
    enabled: false,
    ownerPhone: "",
    maxPerDay: SMS_MAX_PER_DAY_DEFAULT,
    events: { ...DEFAULT_SMS_EVENTS },
    templates: { ...DEFAULT_SMS_TEMPLATES },
  },
  performance: {
    cacheEnabled: true,
    versionCheckSeconds: 20,
    staleWhileRevalidateSeconds: 90,
    maxAgeMinutes: 5,
    maxEntries: 500,
    slowQueryMs: 800,
  },
  demoMode: { ...DEFAULT_DEMO_MODE_SETTINGS },
};

/** Saved settings over the defaults, one level deep, so files written by older versions still load. */
function withDefaults(raw: Partial<Settings>): Settings {
  const d = DEFAULT_SETTINGS;
  return {
    ...d,
    ...raw,
    business: { ...d.business, ...raw.business },
    priceLabels: { ...d.priceLabels, ...raw.priceLabels },
    costCode: {
      ...d.costCode,
      ...raw.costCode,
      digits: normalizeCostCodeDigits(raw.costCode?.digits),
    },
    thresholds: { ...d.thresholds, ...raw.thresholds },
    security: {
      ...d.security,
      ...raw.security,
      viewerHours: { ...d.security.viewerHours, ...raw.security?.viewerHours },
      allowedIps: Array.isArray(raw.security?.allowedIps)
        ? raw.security.allowedIps.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        : d.security.allowedIps,
      offlinePriceList:
        raw.security?.offlinePriceList && OFFLINE_PRICE_POLICIES.includes(raw.security.offlinePriceList)
          ? raw.security.offlinePriceList
          : d.security.offlinePriceList,
    },
    dealerSeries: Array.isArray(raw.dealerSeries) ? raw.dealerSeries.filter((n) => Number.isInteger(n)) : null,
    targets: Array.isArray(raw.targets) ? raw.targets : [],
    discountRules: Array.isArray(raw.discountRules) ? raw.discountRules : [],
    notices: Array.isArray(raw.notices) ? raw.notices : [],
    ai: { ...d.ai, ...raw.ai },
    devices: { ...d.devices, ...raw.devices },
    branding: { ...d.branding, ...raw.branding },
    defaults: { ...d.defaults, ...raw.defaults },
    maintenance: {
      ...d.maintenance,
      ...raw.maintenance,
      mode: { ...d.maintenance.mode, ...raw.maintenance?.mode },
    },
    liveSales: {
      ...d.liveSales,
      ...raw.liveSales,
      fields: normalizeLiveSalesFields(raw.liveSales?.fields),
    },
    negativeStockAlerts: {
      ...d.negativeStockAlerts,
      ...raw.negativeStockAlerts,
      alarmMode:
        raw.negativeStockAlerts?.alarmMode && HAZARD_ALARM_MODES.includes(raw.negativeStockAlerts.alarmMode)
          ? raw.negativeStockAlerts.alarmMode
          : raw.negativeStockAlerts?.sound === false
            ? "off"
            : d.negativeStockAlerts.alarmMode,
    },
    pushChannels: {
      ...d.pushChannels,
      ...raw.pushChannels,
      dailyDigestHour: Math.min(23, Math.max(0, Math.floor(Number(raw.pushChannels?.dailyDigestHour ?? d.pushChannels.dailyDigestHour)))),
    },
    sms: {
      enabled: Boolean(raw.sms?.enabled),
      ownerPhone: typeof raw.sms?.ownerPhone === "string" ? raw.sms.ownerPhone.trim().slice(0, 40) : d.sms.ownerPhone,
      maxPerDay: normalizeSmsMaxPerDay(raw.sms?.maxPerDay),
      events: Object.fromEntries(
        SMS_EVENT_KEYS.map((k) => [k, Boolean(raw.sms?.events?.[k])]),
      ) as Record<SmsEventKey, boolean>,
      templates: Object.fromEntries(
        SMS_EVENT_KEYS.map((k) => {
          const saved = raw.sms?.templates?.[k];
          return [k, typeof saved === "string" && saved.trim() ? saved : d.sms.templates[k]];
        }),
      ) as Record<SmsEventKey, string>,
    },
    performance: { ...d.performance, ...raw.performance },
    demoMode: normalizeDemoModeSettings(raw.demoMode),
  };
}

async function activeSettingsFile(): Promise<string> {
  return path.join(await activeSandboxDataDir(), "settings.json");
}

/** Always reads the real live settings file (`data/settings.json`), never the demo sandbox copy. */
export async function getLiveSettings(): Promise<Settings> {
  return withDefaults(await readJson<Partial<Settings>>(SETTINGS_FILE, {}));
}

/** Always updates the real live settings file (`data/settings.json`) — strictly for live Super Admin configuration. */
export async function updateLiveSettings(fn: (s: Settings) => Settings): Promise<Settings> {
  return serial(async () => {
    const next = withDefaults(fn(await getLiveSettings()));
    await writeJson(SETTINGS_FILE, next);
    return next;
  });
}

export async function getSettings(): Promise<Settings> {
  const file = await activeSettingsFile();
  return withDefaults(await readJson<Partial<Settings>>(file, {}));
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const file = await activeSettingsFile();
  return serial(async () => {
    const cur = withDefaults(await readJson<Partial<Settings>>(file, {}));
    const next = withDefaults({ ...cur, ...patch });
    await writeJson(file, next);
    return next;
  });
}

/** Copies the current settings file to data/backups/ (before a restore), so it can be put back by hand. */
export async function copySettingsAside(): Promise<string | null> {
  return serial(async () => {
    try {
      const dir = path.join(DATA_DIR, "backups");
      await fs.mkdir(dir, { recursive: true });
      const name = `settings-before-restore-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
      await fs.copyFile(SETTINGS_FILE, path.join(dir, name));
      return `data/backups/${name}`;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null; // nothing saved yet
      throw err;
    }
  });
}

/** Read-modify-write of the active settings file (live or demo sandbox) in one serialised step. */
export async function updateSettings(fn: (s: Settings) => Settings): Promise<Settings> {
  const file = await activeSettingsFile();
  return serial(async () => {
    const cur = withDefaults(await readJson<Partial<Settings>>(file, {}));
    const next = withDefaults(fn(cur));
    await writeJson(file, next);
    return next;
  });
}

export function newId(): string {
  return randomUUID();
}

// ---------- activity log ----------

export async function logActivity(entry: Omit<ActivityEntry, "at" | "s" | "h">): Promise<void> {
  const record = { at: new Date().toISOString(), ...entry };
  await serial(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const key = chainKey();
    if (!key) return fs.appendFile(ACTIVITY_FILE, JSON.stringify(record) + "\n", "utf8");
    await withFileLock(ACTIVITY_LOCK_FILE, async () => {
      const { line, head } = chainEntry(key, await currentHead(key, record.at), record, await lastLine(ACTIVITY_FILE));
      await fs.appendFile(ACTIVITY_FILE, line, "utf8");
      // Written after the line: if the app stops in between, the head is only behind, which the check allows.
      await writeJson(ACTIVITY_HEAD_FILE, head).catch(() => undefined);
    });
  });
  void autoPruneActivity().catch(() => {
    /* cleanup is best-effort; the next entry tries again later */
  });
}

/**
 * The head record to continue the chain from. Normally that is the stored one. When checking begins, or something is
 * wrong with the stored record, the whole log is read once, the new record is saved before any entry relies on it,
 * and the server's own log gets a line about it: that file is outside the data folder.
 */
async function currentHead(key: Buffer, at: string): Promise<ChainHead> {
  const stored = await readActivityHead();
  const ready = readyHead(key, stored);
  if (ready) return ready;
  const lines = await readActivityLines();
  const head = settleHead(key, stored, lines, at);
  await writeJson(ACTIVITY_HEAD_FILE, head).catch(() => undefined);
  if (head.alarm) console.warn(`[activity] Tamper check alarm: ${head.alarm.reason}`);
  else if (stored === null) console.warn(`[activity] Tamper check begins. The log has ${lines.length} older entries without a check mark.`);
  return head;
}

async function readActivityLines(): Promise<string[]> {
  try {
    return logLines(await fs.readFile(ACTIVITY_FILE, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

// Settings > Maintenance > "Delete old activity automatically": checked at most every 6 hours, on a new entry.
const pruneClock = globalThis as unknown as { __mkcAutoPruneAt?: number };
async function autoPruneActivity() {
  const now = Date.now();
  if (pruneClock.__mkcAutoPruneAt && now - pruneClock.__mkcAutoPruneAt < 6 * 3_600_000) return;
  pruneClock.__mkcAutoPruneAt = now;
  const days = Math.round((await getSettings()).maintenance.activityKeepDays);
  if (days >= 30) await pruneActivity(days);
}

/** Size and age of the activity log, for the maintenance screen. */
export async function activityStats(): Promise<{ entries: number; bytes: number; oldest: string | null }> {
  try {
    const [text, stat] = await Promise.all([fs.readFile(ACTIVITY_FILE, "utf8"), fs.stat(ACTIVITY_FILE)]);
    const lines = text.trim().split("\n").filter(Boolean);
    let oldest: string | null = null;
    try {
      oldest = lines.length ? (JSON.parse(lines[0]) as ActivityEntry).at : null;
    } catch {
      oldest = null;
    }
    return { entries: lines.length, bytes: stat.size, oldest };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { entries: 0, bytes: 0, oldest: null };
    throw err;
  }
}

/** Deletes activity entries older than the given number of days. Returns how many were removed. */
export async function pruneActivity(olderThanDays: number): Promise<number> {
  const cutoff = Date.now() - olderThanDays * 86_400_000;
  return serial(() => withFileLock(ACTIVITY_LOCK_FILE, async () => {
    const lines = await readActivityLines();
    // Only a leading run of old lines goes, so the tamper check still links every kept line to the one before it.
    let first = lines.findIndex((l) => {
      try {
        return !(Date.parse((JSON.parse(l) as ActivityEntry).at) < cutoff);
      } catch {
        return true; // never silently drop a line we can't read
      }
    });
    if (first < 0) first = lines.length;
    if (first === 0) return 0;
    const keep = lines.slice(first);
    const key = chainKey();
    const heads = key ? pruneHeads(key, await readActivityHead(), lines, first, new Date().toISOString()) : null;
    if (heads) await writeJson(ACTIVITY_HEAD_FILE, heads.during);
    const tmp = `${ACTIVITY_FILE}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, keep.length ? keep.join("\n") + "\n" : "", "utf8");
    await renameSafe(tmp, ACTIVITY_FILE);
    if (heads) await writeJson(ACTIVITY_HEAD_FILE, heads.after);
    return lines.length - keep.length;
  }));
}

/** Read fresh from disk each time (no cache): another copy of the app may have just written it. */
async function readActivityHead(): Promise<unknown> {
  let text: string;
  try {
    text = await fs.readFile(ACTIVITY_HEAD_FILE, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    return "unreadable";
  }
  try {
    return JSON.parse(text);
  } catch {
    return "unreadable"; // a damaged head record counts as edited
  }
}

/** Checks the activity log for changed, inserted or removed entries (Activity screen). */
export async function verifyActivityLog(): Promise<ChainReport> {
  // Both files are read under the lock, so an entry written in between can't look like tampering.
  const [lines, head] = await serial(() => withFileLock(ACTIVITY_LOCK_FILE, async () => [await readActivityLines(), await readActivityHead()] as const));
  return verifyChain(lines.join("\n"), chainKey(), head);
}

export async function readActivity(limit = 500): Promise<ActivityEntry[]> {
  let text = "";
  try {
    text = await fs.readFile(ACTIVITY_FILE, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const lines = text.trim().split("\n").filter(Boolean);
  return lines
    .slice(-limit)
    .reverse()
    .map((l) => {
      try {
        return JSON.parse(l) as ActivityEntry;
      } catch {
        return { at: "", username: "?", action: "unreadable entry" };
      }
    });
}
