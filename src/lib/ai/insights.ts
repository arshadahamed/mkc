import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDashboard } from "@/lib/queries/dashboard";
import { getDataRange } from "@/lib/queries/common";
import { getSettings, logActivity, type AiSettings } from "@/lib/store";
import { AiError, chat } from "./deepseek";

/* ---------- what the AI must send back ---------- */

const AREAS = ["sales", "margin", "cash", "stock", "customers", "pricing", "operations"] as const;
const clip = (n: number) => z.string().trim().transform((s) => s.slice(0, n));

const InsightSchema = z.object({
  headline: clip(220),
  summary: clip(700),
  health: z
    .object({ label: z.enum(["Healthy", "Watch", "Act now"]).catch("Watch"), reason: clip(240).catch("") })
    .catch({ label: "Watch", reason: "" }),
  insights: z
    .array(
      z.object({
        title: clip(120),
        area: z.enum(AREAS).catch("operations"),
        priority: z.enum(["high", "medium", "low"]).catch("medium"),
        finding: clip(500),
        action: clip(400),
        impact: clip(240).optional().catch(undefined),
      }),
    )
    .max(8)
    .catch([]),
  risks: z.array(clip(260)).max(4).catch([]),
  opportunities: z.array(clip(260)).max(4).catch([]),
  this_week: z.array(clip(220)).max(6).catch([]),
});
export type InsightPayload = z.infer<typeof InsightSchema>;

export interface AiEntry {
  id: string;
  /** Local calendar day this belongs to (YYYY-MM-DD). */
  date: string;
  generatedAt: string;
  by: string;
  trigger: "auto" | "manual";
  model: string;
  language: AiSettings["language"];
  period: { from: string; to: string };
  durationMs: number;
  usage: { prompt: number; completion: number };
  insights: InsightPayload;
  /** Code -> real customer name, kept on this computer only (never sent to the AI). */
  names?: Record<string, string>;
}

/* ---------- storage (data/ai-insights.json, newest first, last 60 kept) ---------- */

const FILE = path.join(process.env.APP_DATA_DIR || path.join(process.cwd(), "data"), "ai-insights.json");

async function readEntries(): Promise<AiEntry[]> {
  try {
    return (JSON.parse(await fs.readFile(FILE, "utf8")) as { entries: AiEntry[] }).entries ?? [];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

let chain: Promise<unknown> = Promise.resolve();
async function saveEntry(entry: AiEntry) {
  const next = chain.then(async () => {
    const entries = [entry, ...(await readEntries())].slice(0, 60);
    await fs.mkdir(path.dirname(FILE), { recursive: true });
    const tmp = `${FILE}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ entries }, null, 2), "utf8");
    await fs.rename(tmp, FILE);
  });
  chain = next.catch(() => undefined);
  await next;
}

export const localDay = (d = new Date()) => d.toLocaleDateString("en-CA"); // YYYY-MM-DD in this computer's time zone

/* ---------- the snapshot sent to the AI ---------- */

const r0 = (n: number) => Math.round(Number(n) || 0);
const r1 = (n: number) => Math.round((Number(n) || 0) * 10) / 10;
const pct = (a: number, b: number) => (b ? r1((a / b) * 100) : null);
const change = (cur: number, prev: number) => (prev ? r1(((cur - prev) / Math.abs(prev)) * 100) : null);
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

async function buildSnapshot(ai: AiSettings) {
  const settings = await getSettings();
  const range = await getDataRange();
  const to = range.last;
  const from = new Date(Date.parse(to) - 29 * 86_400_000).toISOString().slice(0, 10);
  const d = await getDashboard(from, to, {}, { dealerSeries: settings.dealerSeries, restockDays: settings.thresholds.restockDays, slowDays: settings.thresholds.slowDays });
  const { cur, prev } = d;

  // Customer names stay on this computer unless an administrator allowed sending them.
  const names: Record<string, string> = {};
  let n = 0;
  const who = (name: string) => {
    if (ai.includeCustomerNames) return name;
    const found = Object.entries(names).find(([, v]) => v === name);
    if (found) return found[0];
    const code = `CUST_${String(++n).padStart(2, "0")}`;
    names[code] = name;
    return code;
  };

  const counter = d.trend.reduce((s, x) => s + x.counter, 0);
  const dealer = d.trend.reduce((s, x) => s + x.dealer, 0);
  const owed = d.ageing.reduce((s, a) => s + a.amount, 0);
  const paid = d.payments.cash + d.payments.card + d.payments.cheque;
  const credit = Math.max(0, cur.sales - paid);
  const month = to.slice(0, 7);
  const target = settings.targets.find((t) => t.month === month);

  const snapshot = {
    business: "Fertiliser, seed and agro-chemical shop in Sri Lanka. Walk-in customers buy at retail counters (cash); dealer shops buy on credit at list price less a trade discount.",
    currency: "LKR",
    period: { from, to, days: 30, compared_with: { from: d.prevFrom, to: d.prevTo } },
    sales: {
      net_sales: r0(cur.sales - cur.salesReturns),
      previous_net_sales: r0(prev.sales - prev.salesReturns),
      change_pct: change(cur.sales - cur.salesReturns, prev.sales - prev.salesReturns),
      bills: cur.bills,
      previous_bills: prev.bills,
      average_bill: r0(cur.bills ? cur.sales / cur.bills : 0),
      returns: r0(cur.salesReturns),
      counter_sales: r0(counter),
      dealer_sales: r0(dealer),
      dealer_share_pct: pct(dealer, counter + dealer),
      sold_loose_by_weight: r0(cur.looseValue),
      trading_days: cur.tradingDays,
    },
    margin_estimate: {
      overall_pct: pct(cur.costedValue - cur.cost, cur.costedValue),
      previous_pct: pct(prev.costedValue - prev.cost, prev.costedValue),
      counter_pct: pct(cur.counterCostedValue - cur.counterCost, cur.counterCostedValue),
      dealer_pct: pct(cur.dealerCostedValue - cur.dealerCost, cur.dealerCostedValue),
      basis: "average purchase cost from purchase bills; supplier rebates are not recorded, so real margin is likely higher",
    },
    dealer_discounts: { amount: r0(cur.dealerDiscount), average_pct_off_list: pct(cur.dealerDiscount, cur.dealerListValue), previous_average_pct: pct(prev.dealerDiscount, prev.dealerListValue) },
    cash: {
      collected_from_customers: r0(cur.receipts),
      previous_collected: r0(prev.receipts),
      sold_on_credit: r0(credit),
      collection_vs_credit_pct: pct(cur.receipts, credit),
      owed_by_customers_now: r0(owed),
      owed_by_age: Object.fromEntries(["0-30 days", "31-60 days", "61-90 days", "over 90 days"].map((k, i) => [k, r0(d.ageing.find((a) => a.band === i)?.amount ?? 0)])),
      paid_at_till: { cash: r0(d.payments.cash), card: r0(d.payments.card), cheque: r0(d.payments.cheque) },
    },
    average_sales_by_weekday: Object.fromEntries(d.weekdays.filter((w) => w.days).map((w) => [DOW[w.dow], r0(w.avgSales)])),
    top_products: d.topItems.map((i) => ({ name: i.name, unit: i.unit, qty: r1(i.qty), sales: r0(i.amount), margin_pct: i.cost && i.costedAmount ? pct(i.costedAmount - i.cost, i.costedAmount) : null })),
    rising_products: d.movers.filter((m) => m.delta > 0).map((m) => ({ name: m.name, previous: r0(m.prev), now: r0(m.cur) })),
    falling_products: d.movers.filter((m) => m.delta < 0).map((m) => ({ name: m.name, previous: r0(m.prev), now: r0(m.cur) })),
    sold_below_cost: {
      products: d.belowCost[0]?.items ?? 0,
      total_short: r0(d.belowCost[0]?.totalLoss ?? 0),
      worst: d.belowCost.map((b) => ({ name: b.name, sales: r0(b.sales), cost: r0(b.cost) })),
    },
    restock_soon: d.restock.map((x) => ({ name: x.name, unit: x.unit, stock: r1(x.stock), sold_last_30_days: r1(x.qty30), days_left: r1(x.daysLeft) })),
    stock: { value_at_purchase_price: r0(d.stock.stockValue), slow_stock_value: r0(d.stock.slowValue), slow_items: d.stock.slowItems, slow_after_days: d.slowDays, out_of_stock_items: d.stock.zero, below_zero_items: d.stock.negative },
    stock_record_errors: d.stockChecks.map((s) => ({ product: s.name, issue: s.stockError !== null ? `stock in BUSY off by ${r1(s.stockError)} ${s.unit}` : "unit conversion entered upside down" })),
    customers: {
      bought_this_period: cur.customers,
      bought_previous_period: prev.customers,
      first_time: d.newCustomers,
      top: d.topCustomers.map((c) => ({ customer: who(c.name), sales: r0(c.amount), bills: c.bills })),
      gone_quiet: d.quiet.map((c) => ({ customer: who(c.name), bought_previous_period: r0(c.prev), last_bill: c.lastBill ? new Date(c.lastBill).toISOString().slice(0, 10) : null, owes: r0(Math.max(0, -c.balance)) })),
    },
    monthly_target: target ? { month, target: r0(target.amount) } : null,
  };
  return { snapshot, names: ai.includeCustomerNames ? undefined : names, period: { from, to } };
}

/* ---------- prompt ---------- */

const LANG = { en: "English", si: "Sinhala (සිංහල)", ta: "Tamil (தமிழ்)" } as const;

function messages(snapshot: unknown, ai: AiSettings) {
  const system = [
    "You are BusyPos, a strategic management adviser for the owner of a fertiliser, seed and agro-chemical business in Sri Lanka.",
    "You receive a JSON snapshot of the last 30 days from the shop's accounting system. Amounts are Sri Lankan rupees.",
    "Give the owner a short, practical daily briefing: what changed, why it matters, and exactly what to do.",
    "Rules: use only figures that are in the snapshot and quote them (round sensibly, e.g. 4.2M); never invent numbers, products or customers;",
    "refer to customers exactly as written in the snapshot (codes like CUST_01 stay as they are); prefer a few strong points over many weak ones;",
    "think like a business strategist (cash flow, margin, stock risk, customer retention, pricing, seasonality), not a reporter.",
    `Write every text value in ${LANG[ai.language]}. Keep JSON keys and enum values in English.`,
    "Reply with one JSON object only, no markdown, shaped exactly like this:",
    JSON.stringify({
      headline: "the single most important thing today, one sentence",
      summary: "two or three sentences on the overall position",
      health: { label: "Healthy | Watch | Act now", reason: "one sentence" },
      insights: [{ title: "short title", area: AREAS.join(" | "), priority: "high | medium | low", finding: "what the numbers show, with figures", action: "what to do, specific", impact: "expected effect (optional)" }],
      risks: ["up to 3"],
      opportunities: ["up to 3"],
      this_week: ["3 to 5 concrete tasks for this week"],
    }),
    "Give 4 to 7 insights, most important first.",
  ].join("\n");
  return [
    { role: "system" as const, content: system },
    { role: "user" as const, content: `Snapshot (json):\n${JSON.stringify(snapshot)}` },
  ];
}

function parseReply(text: string): InsightPayload {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new AiError("DeepSeek's answer wasn't in the expected format. Try again.", "bad_reply");
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new AiError("DeepSeek's answer wasn't valid JSON. Try again.", "bad_reply");
  }
  const parsed = InsightSchema.safeParse(raw);
  if (!parsed.success || !parsed.data.headline) throw new AiError("DeepSeek's answer was missing parts. Try again.", "bad_reply");
  return parsed.data;
}

/* ---------- public API ---------- */

const holder = globalThis as unknown as { __mkcAiInflight?: Promise<AiEntry> | null };

/**
 * Makes a new set of insights. Only one runs at a time; a second caller waits for the same result, and the run is
 * logged once (by the job itself, not by each request that waited for it).
 */
export async function generateInsights(by: string, trigger: "auto" | "manual", ip = "direct"): Promise<AiEntry> {
  if (holder.__mkcAiInflight) return holder.__mkcAiInflight;
  const job = (async () => {
    const { ai } = await getSettings();
    if (!ai.enabled) throw new AiError("AI insights are turned off in Settings.", "not_configured");
    const today = localDay();
    if (trigger === "manual") {
      const usedToday = (await readEntries()).filter((e) => e.date === today && e.trigger === "manual").length;
      if (usedToday >= ai.maxPerDay) throw new AiError(`Today's limit of ${ai.maxPerDay} regenerations has been reached. It resets tomorrow.`, "rate");
    }
    const started = Date.now();
    const { snapshot, names, period } = await buildSnapshot(ai);
    const msgs = messages(snapshot, ai);
    const opts = { model: ai.model, json: true, maxTokens: 2200, timeoutMs: ai.model === "deepseek-reasoner" ? 240_000 : 120_000 };
    let reply = await chat(msgs, opts);
    let insights: InsightPayload;
    try {
      insights = parseReply(reply.content);
    } catch {
      // One retry with a firm reminder about the format.
      reply = await chat([...msgs, { role: "user", content: "Your last reply was not valid JSON in the required shape. Reply again with the JSON object only." }], opts);
      insights = parseReply(reply.content);
    }
    const entry: AiEntry = {
      id: randomUUID(),
      date: today,
      generatedAt: new Date().toISOString(),
      by,
      trigger,
      model: reply.model,
      language: ai.language,
      period,
      durationMs: Date.now() - started,
      usage: reply.usage,
      insights,
      names,
    };
    await saveEntry(entry);
    await logActivity({
      username: by,
      action: "Generated AI insights",
      detail: `${trigger === "auto" ? "daily" : "regenerated"}, ${entry.model}, ${entry.usage.prompt + entry.usage.completion} tokens, ${Math.round(entry.durationMs / 1000)} s`,
      ip,
    });
    return entry;
  })();
  holder.__mkcAiInflight = job;
  try {
    return await job;
  } finally {
    holder.__mkcAiInflight = null;
  }
}

export function generating(): boolean {
  return Boolean(holder.__mkcAiInflight);
}

/** Puts real customer names back in place of the codes (on this computer only). */
function withNames(entry: AiEntry): AiEntry {
  const names = entry.names;
  if (!names || !Object.keys(names).length) return entry;
  const swap = (s: string) => s.replace(/CUST_\d{2}/g, (code) => names[code] ?? code);
  const i = entry.insights;
  return {
    ...entry,
    names: undefined,
    insights: {
      ...i,
      headline: swap(i.headline),
      summary: swap(i.summary),
      health: { ...i.health, reason: swap(i.health.reason) },
      insights: i.insights.map((x) => ({ ...x, title: swap(x.title), finding: swap(x.finding), action: swap(x.action), impact: x.impact ? swap(x.impact) : x.impact })),
      risks: i.risks.map(swap),
      opportunities: i.opportunities.map(swap),
      this_week: i.this_week.map(swap),
    },
  };
}

export interface InsightsView {
  entry: AiEntry | null;
  days: string[];
  manualLeft: number;
  maxPerDay: number;
  generating: boolean;
}

/** The latest insights for a day (today by default), with names restored, plus the days that have insights. */
export async function readInsights(day?: string): Promise<InsightsView> {
  const { ai } = await getSettings();
  const entries = await readEntries();
  const today = localDay();
  const date = day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : today;
  const found = entries.find((e) => e.date === date) ?? null;
  const usedToday = entries.filter((e) => e.date === today && e.trigger === "manual").length;
  return {
    entry: found ? withNames(found) : null,
    days: [...new Set(entries.map((e) => e.date))].slice(0, 30),
    manualLeft: Math.max(0, ai.maxPerDay - usedToday),
    maxPerDay: ai.maxPerDay,
    generating: generating(),
  };
}
