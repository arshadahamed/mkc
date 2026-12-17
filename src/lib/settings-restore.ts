import "server-only";
import { z } from "zod";
import { LIVE_SALES_CHANNELS, MODULES, type Settings } from "@/lib/store";
import { COST_IDLE_DISPLAY, COST_REVEAL_MODES, COST_VIEWER_ACCESS, normalizeCostCodeDigits } from "@/lib/cost-code";
import { normalizeLiveSalesFields } from "@/lib/live-sale-math";
import { TIME } from "@/lib/auth/hours";

/**
 * Checks a settings backup (Settings > Maintenance > Download settings) before it is restored. Every value is
 * checked on its own: anything missing, of the wrong kind or out of range is left out, so the current value
 * stays. List entries (targets, discount limits, notices) that don't check out are dropped one by one.
 */

const text = (max: number) => z.string().max(max);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const keep = <T extends z.ZodTypeAny>(schema: T) => schema.optional().catch(undefined);
const list = <T extends z.ZodTypeAny>(item: T) =>
  z
    .array(z.unknown())
    .max(2000)
    .optional()
    .catch(undefined)
    .transform((a) => (a ? a.flatMap((x) => { const r = item.safeParse(x); return r.success ? [r.data as z.infer<T>] : []; }) : undefined));

const target = z.object({ id: text(64), month: z.string().regex(/^\d{4}-\d{2}$/), amount: z.number().positive().max(1e13), note: keep(text(200)), updatedAt: text(40), by: text(64) });
const rule = z.object({ id: text(64), partyCode: z.number().int().nullable(), partyName: keep(text(120)), maxPct: z.number().min(0).max(100), note: keep(text(200)), updatedAt: text(40), by: text(64) });
const notice = z.object({
  id: text(64),
  message: z.string().min(1).max(500),
  tone: z.enum(["info", "warning", "urgent"]),
  audience: z.enum(["everyone", "admins"]),
  from: day,
  to: day,
  active: z.boolean(),
  updatedAt: text(40),
  by: text(64),
});
const screens = z.enum(["auto", ...MODULES.map((m) => m.key)] as [string, ...string[]]);

const schema = z.object({
  companyName: keep(z.string().trim().min(1).max(60)),
  business: keep(z.object({ address: keep(text(160)), phone: keep(text(40)), email: keep(text(120)), priceListNote: keep(text(200)) })),
  priceLabels: keep(z.object({ list: keep(text(40)), counter: keep(text(40)), loose: keep(text(40)), purchase: keep(text(40)) })),
  costCode: keep(
    z.object({
      enabled: keep(z.boolean()),
      digits: keep(z.array(z.string().max(3)).length(10)),
      idleDisplay: keep(z.enum(COST_IDLE_DISPLAY)),
      revealMode: keep(z.enum(COST_REVEAL_MODES)),
      allowViewers: keep(z.enum(COST_VIEWER_ACCESS)),
    }),
  ),
  dealerSeries: keep(z.array(z.number().int()).max(200).nullable()),
  thresholds: keep(z.object({ restockDays: keep(z.number().int().min(1).max(365)), slowDays: keep(z.number().int().min(7).max(3650)) })),
  security: keep(
    z.object({
      sessionHours: keep(z.number().int().min(1).max(168)),
      requireTwoStep: keep(z.enum(["none", "admins", "everyone"])),
      lockAttempts: keep(z.number().int().min(3).max(20)),
      lockMinutes: keep(z.number().int().min(1).max(1440)),
      hideOnSignIn: keep(z.enum(["everyone", "viewers", "off"])),
      idleHideMinutes: keep(z.number().int().min(0).max(240)),
      idleSignOutMinutes: keep(z.number().int().min(0).max(240)),
      viewerHours: keep(z.object({ enabled: z.boolean(), from: z.string().regex(TIME), to: z.string().regex(TIME), days: z.array(z.number().int().min(0).max(6)).max(7) })),
      csvExports: keep(z.enum(["everyone", "admins", "disabled"])),
      singleSession: keep(z.boolean()),
      minPasswordLength: keep(z.number().int().min(10).max(24)),
    }),
  ),
  targets: list(target),
  discountRules: list(rule),
  notices: list(notice),
  ai: keep(
    z.object({
      enabled: keep(z.boolean()),
      model: keep(z.enum(["deepseek-chat", "deepseek-reasoner"])),
      language: keep(z.enum(["en", "si", "ta"])),
      autoDaily: keep(z.boolean()),
      includeCustomerNames: keep(z.boolean()),
      maxPerDay: keep(z.number().int().min(1).max(100)),
    }),
  ),
  devices: keep(z.object({ approval: keep(z.enum(["off", "viewers", "everyone"])) })),
  branding: keep(
    z.object({
      systemName: keep(z.string().trim().min(1).max(40)),
      tagline: keep(text(120)),
      footer: keep(text(200)),
      loginFooter: keep(text(200)),
      printFooter: keep(text(200)),
      printHeader: keep(z.boolean()),
      printStamp: keep(z.boolean()),
    }),
  ),
  defaults: keep(z.object({ startAdmin: keep(screens), startViewer: keep(screens), period: keep(z.enum(["fy", "month", "30d", "7d", "day"])) })),
  maintenance: keep(z.object({ activityKeepDays: keep(z.number().int().min(0).max(3650)) })),
  liveSales: keep(
    z.object({
      enabled: keep(z.boolean()),
      windowsNotifications: keep(z.boolean()),
      sound: keep(z.boolean()),
      intervalSeconds: keep(z.number().int().min(5).max(60)),
      audience: keep(z.enum(["everyone", "admins"])),
      minAmount: keep(z.number().min(0).max(1e9)),
      channelFilter: keep(z.enum(LIVE_SALES_CHANNELS)),
      highValueThreshold: keep(z.number().min(0).max(1e9)),
      quietHoursEnabled: keep(z.boolean()),
      quietFrom: keep(z.string().regex(TIME)),
      quietTo: keep(z.string().regex(TIME)),
      fields: keep(
        z.object({
          counter: keep(z.boolean()),
          customer: keep(z.boolean()),
          invoiceNo: keep(z.boolean()),
          amount: keep(z.boolean()),
          payment: keep(z.boolean()),
          settlement: keep(z.boolean()),
          items: keep(z.boolean()),
          discount: keep(z.boolean()),
          meta: keep(z.boolean()),
        }),
      ),
    }),
  ),
  negativeStockAlerts: keep(
    z.object({
      enabled: keep(z.boolean()),
      sound: keep(z.boolean()),
      alarmMode: keep(z.enum(["siren", "pulse", "off"])),
      showDashboardHazard: keep(z.boolean()),
      hazardWindowDays: keep(z.number().int().min(0).max(365)),
      browserNotification: keep(z.boolean()),
      sticky: keep(z.boolean()),
      intervalSeconds: keep(z.number().int().min(10).max(60)),
      audience: keep(z.enum(["everyone", "admins"])),
      minDeficit: keep(z.number().min(0).max(100000)),
      logToActivity: keep(z.boolean()),
      respectQuietHours: keep(z.boolean()),
    }),
  ),
  performance: keep(
    z.object({
      cacheEnabled: keep(z.boolean()),
      versionCheckSeconds: keep(z.number().int().min(10).max(300)),
      staleWhileRevalidateSeconds: keep(z.number().int().min(0).max(300)),
      maxAgeMinutes: keep(z.number().int().min(1).max(60)),
      maxEntries: keep(z.number().int().min(100).max(2000)),
      slowQueryMs: keep(z.number().int().min(100).max(5000)),
    }),
  ),
});

/** Drops undefined values (one level) so they never overwrite current settings. */
function defined<T extends object>(o: T | undefined): Partial<T> {
  return Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export interface RestorePlan {
  /** Apply to the current settings (keeps the AI key and the uploaded logo/icon). */
  apply: (current: Settings) => Settings;
  /** What the backup says about itself. */
  madeAt?: string;
  madeBy?: string;
  /** Top-level sections found in the file. */
  sections: string[];
}

export function planRestore(json: unknown): RestorePlan | { error: string } {
  if (!json || typeof json !== "object") return { error: "That file isn't a settings backup." };
  const wrapper = json as { settings?: unknown; exportedAt?: unknown; by?: unknown };
  const raw = wrapper.settings && typeof wrapper.settings === "object" ? wrapper.settings : json;
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { error: "That file isn't a settings backup." };
  const b = parsed.data;
  const sections = Object.entries(b)
    .filter(([, v]) => v !== undefined)
    .map(([k]) => k);
  if (!sections.length) return { error: "That file has no settings in it." };

  const apply = (cur: Settings): Settings => ({
    ...cur,
    ...(b.companyName ? { companyName: b.companyName } : {}),
    business: { ...cur.business, ...defined(b.business) },
    priceLabels: { ...cur.priceLabels, ...defined(b.priceLabels) },
    costCode: {
      ...cur.costCode,
      ...defined(b.costCode),
      digits: b.costCode?.digits ? normalizeCostCodeDigits(b.costCode.digits) : cur.costCode.digits,
    },
    dealerSeries: b.dealerSeries === undefined ? cur.dealerSeries : b.dealerSeries,
    thresholds: { ...cur.thresholds, ...defined(b.thresholds) },
    security: { ...cur.security, ...defined(b.security) },
    targets: b.targets ?? cur.targets,
    discountRules: b.discountRules ?? cur.discountRules,
    notices: b.notices ?? cur.notices,
    ai: { ...cur.ai, ...defined(b.ai), apiKeySealed: cur.ai.apiKeySealed },
    devices: { ...cur.devices, ...defined(b.devices) },
    branding: { ...cur.branding, ...defined(b.branding), logo: cur.branding.logo, favicon: cur.branding.favicon },
    defaults: { ...cur.defaults, ...(defined(b.defaults) as Partial<Settings["defaults"]>) },
    maintenance: { ...cur.maintenance, ...defined(b.maintenance) },
    liveSales: {
      ...cur.liveSales,
      ...defined(b.liveSales),
      fields: normalizeLiveSalesFields({
        ...cur.liveSales.fields,
        ...defined(b.liveSales?.fields),
      }),
    },
    negativeStockAlerts: { ...cur.negativeStockAlerts, ...defined(b.negativeStockAlerts) },
    performance: { ...cur.performance, ...defined(b.performance) },
  });
  return {
    apply,
    madeAt: typeof wrapper.exportedAt === "string" ? wrapper.exportedAt.slice(0, 40) : undefined,
    madeBy: typeof wrapper.by === "string" ? wrapper.by.slice(0, 64) : undefined,
    sections,
  };
}
