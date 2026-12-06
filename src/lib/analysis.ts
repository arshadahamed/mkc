import "server-only";
import type { RawAnalysis } from "@/lib/queries/analysis";

/*
 * Turns the Analysis sums into strategic business decisions. Every rule is written out in plain arithmetic:
 *  - ABC: products sorted by sales; A = first 80% of sales, B = next 15%, C = the rest.
 *  - Margin = net sales minus cost, over the lines that can be costed (cost from this year's purchase bills).
 *  - Customer groups (last 365 days, as of the latest day in BUSY): see segmentOf().
 *  - Stock health: days of cover = stock ÷ average daily sales over the last 90 days.
 *  - Strategic Manager Engine: 5-pillar Executive Health Score (0–100), Channel Economics,
 *    Working Capital & GMROI, What-If Financial Levers, and Prioritized Action Playbook.
 */

export type Abc = "A" | "B" | "C";
export type Segment = "best" | "loyal" | "new" | "slipping" | "quiet" | "occasional";
export type StockState = "dead" | "over" | "healthy" | "low" | "out";
export type StrategyCategory = "margin" | "cash" | "inventory" | "growth";
export type StrategyPriority = "critical" | "high" | "opportunity" | "protect";
export type SupplierTier = "Core Profit Engine" | "Volume Driver" | "Capital Heavy" | "High-Margin Growth" | "Steady Partner";

export const SEGMENTS: Record<Segment, { label: string; text: string; action: string }> = {
  best: { label: "Best customers", text: "Bought in the last 30 days, often, and among the top spenders", action: "Look after them: first call on new stock and fair prices." },
  loyal: { label: "Loyal", text: "Buy regularly and recently", action: "Keep them: they are the steady base." },
  new: { label: "New", text: "First bill in the last 60 days", action: "Follow up so the first order becomes a habit." },
  slipping: { label: "Slipping away", text: "Good buyers whose last bill was 61 to 180 days ago", action: "Call them this week: find out what changed." },
  quiet: { label: "Gone quiet", text: "No bill for more than 180 days", action: "Win back the big ones; let the rest go." },
  occasional: { label: "Occasional", text: "Buy now and then, small amounts", action: "Nothing urgent." },
};

export interface ProductRow {
  code: number;
  name: string;
  unit: string | null;
  supplier: string | null;
  net: number;
  qty: number;
  discPct: number;
  margin: number | null;
  marginPct: number | null;
  share: number;
  abc: Abc;
  bills: number;
  customers: number;
  /** Margin over 70 %: the purchase cost in BUSY is almost certainly missing or wrong, so the margin is not used. */
  costCheck: boolean;
}

/** Above this margin the cost data is not believable for this trade (fertiliser, seeds, agro chemicals). */
const MAX_BELIEVABLE_MARGIN = 70;

export interface Finding {
  tone: "good" | "watch" | "act";
  text: string;
  href: string;
}

export interface HealthPillar {
  key: "profitability" | "pricing" | "cash" | "inventory" | "growth";
  label: string;
  weight: number;
  score: number;
  grade: string;
  tone: "good" | "watch" | "act";
  headline: string;
  topLever: string;
  href: string;
}

export interface StrategicRecommendation {
  id: string;
  priority: StrategyPriority;
  category: StrategyCategory;
  pillar: string;
  title: string;
  impactLabel: string | null;
  impactValue: number | null;
  impactKind: "profit" | "cash" | "revenue" | "risk";
  metric: string;
  diagnosis: string;
  actions: string[];
  href: string;
  ctaLabel: string;
}

export interface FinancialLever {
  id: string;
  label: string;
  kind: "profit" | "cash";
  value: number;
  assumption: string;
  detail: string;
  href: string;
}

const pct = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const gradeOf = (score: number): string => {
  if (score >= 88) return "A+";
  if (score >= 80) return "A";
  if (score >= 72) return "B+";
  if (score >= 64) return "B";
  if (score >= 54) return "C+";
  if (score >= 44) return "C";
  return "D";
};
const toneOf = (score: number): "good" | "watch" | "act" => (score >= 72 ? "good" : score >= 52 ? "watch" : "act");
const fmtRs = (v: number): string => {
  const a = Math.abs(v);
  if (a >= 1e9) return `Rs ${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `Rs ${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `Rs ${Math.round(v / 1e3).toLocaleString("en-LK")}K`;
  return `Rs ${Math.round(v).toLocaleString("en-LK")}`;
};

/** "1 customer gets" / "3 customers get". */
const n = (count: number, one: string, many: string) => `${count.toLocaleString("en-LK")} ${count === 1 ? one : many}`;
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const quantile = (xs: number[], q: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
};

/** Customer group from recency (days since last bill), bills and sales in the last 365 days. */
function segmentOf(c: { recency: number; bills365: number; sales365: number; firstAge: number }, cut: { bills75: number; sales75: number; billsMed: number; salesMed: number }): Segment {
  if (c.firstAge <= 60) return "new";
  if (c.recency > 180) return "quiet";
  if (c.recency <= 30 && c.bills365 >= cut.bills75 && c.sales365 >= cut.sales75) return "best";
  if (c.recency <= 60 && c.bills365 >= cut.billsMed) return "loyal";
  if (c.recency > 60 && c.sales365 >= cut.salesMed) return "slipping";
  return "occasional";
}

export function buildAnalysis(raw: RawAnalysis, opts: { restockDays: number; slowDays: number; minMarginPct?: number }) {
  const minMarginPct = typeof opts.minMarginPct === "number" && Number.isFinite(opts.minMarginPct) ? opts.minMarginPct : 8;
  const asOfMs = Date.parse(`${raw.asOf}T00:00:00Z`);
  const periodDays = Math.max(1, Number(raw.days) || 1);
  const annualFactor = 365 / periodDays;
  const daysSince = (d: Date | string | null) => (d ? Math.max(0, Math.round((asOfMs - new Date(d).getTime()) / 86_400_000)) : null);

  // ---------- summary ----------
  const head = (k: "cur" | "prev") => raw.head.find((h) => h.k === k) ?? { sales: 0, returns: 0, bills: 0, customers: 0 };
  const emptyLine = {
    list: 0,
    disc: 0,
    net: 0,
    costedNet: 0,
    cost: 0,
    dealerList: 0,
    dealerDisc: 0,
    dealerNet: 0,
    dealerCostedNet: 0,
    dealerCost: 0,
    dealerBills: 0,
    counterList: 0,
    counterDisc: 0,
    counterNet: 0,
    counterCostedNet: 0,
    counterCost: 0,
    counterBills: 0,
  };
  const line = (k: "cur" | "prev") => ({ ...emptyLine, ...(raw.lines.find((l) => l.k === k) ?? {}) });
  const period = (k: "cur" | "prev") => {
    const h = head(k);
    const l = line(k);
    const margin = l.costedNet - l.cost;
    const dealerMargin = l.dealerCostedNet - l.dealerCost;
    const counterMargin = l.counterCostedNet - l.counterCost;
    return {
      sales: h.sales,
      returns: h.returns,
      returnRatePct: pct(h.returns, h.sales),
      net: h.sales - h.returns,
      bills: h.bills,
      customers: h.customers,
      avgBill: h.bills ? h.sales / h.bills : 0,
      list: l.list,
      disc: l.disc,
      discPct: pct(l.disc, l.list),
      dealerDiscPct: pct(l.dealerDisc, l.dealerList),
      counterDiscPct: pct(l.counterDisc, l.counterList),
      cost: l.cost,
      costedNet: l.costedNet,
      margin,
      marginPct: pct(margin, l.costedNet),
      costedShare: pct(l.costedNet, l.net),
      dealer: {
        list: l.dealerList,
        disc: l.dealerDisc,
        discPct: pct(l.dealerDisc, l.dealerList),
        net: l.dealerNet,
        costedNet: l.dealerCostedNet,
        cost: l.dealerCost,
        margin: dealerMargin,
        marginPct: pct(dealerMargin, l.dealerCostedNet),
        bills: l.dealerBills,
        avgBill: l.dealerBills ? l.dealerNet / l.dealerBills : 0,
      },
      counter: {
        list: l.counterList,
        disc: l.counterDisc,
        discPct: pct(l.counterDisc, l.counterList),
        net: l.counterNet,
        costedNet: l.counterCostedNet,
        cost: l.counterCost,
        margin: counterMargin,
        marginPct: pct(counterMargin, l.counterCostedNet),
        bills: l.counterBills,
        avgBill: l.counterBills ? l.counterNet / l.counterBills : 0,
      },
    };
  };
  const cur = period("cur");
  const prev = period("prev");

  // ---------- channel economics (Dealer vs. Counter) ----------
  const chanNetTotal = cur.dealer.net + cur.counter.net || 1;
  const chanMarginTotal = Math.max(0, cur.dealer.margin) + Math.max(0, cur.counter.margin) || 1;
  const channels = {
    dealer: {
      ...cur.dealer,
      salesShare: pct(cur.dealer.net, chanNetTotal),
      profitShare: pct(Math.max(0, cur.dealer.margin), chanMarginTotal),
      prevNet: prev.dealer.net,
      prevMarginPct: prev.dealer.marginPct,
      prevDiscPct: prev.dealer.discPct,
    },
    counter: {
      ...cur.counter,
      salesShare: pct(cur.counter.net, chanNetTotal),
      profitShare: pct(Math.max(0, cur.counter.margin), chanMarginTotal),
      prevNet: prev.counter.net,
      prevMarginPct: prev.counter.marginPct,
      prevDiscPct: prev.counter.discPct,
    },
    marginSpreadPts: cur.counter.marginPct - cur.dealer.marginPct,
  };

  // ---------- products: ABC and margin ----------
  const totalNet = raw.products.reduce((s, p) => s + Math.max(0, p.net), 0) || 1;
  let running = 0;
  const products: ProductRow[] = raw.products.map((p) => {
    running += Math.max(0, p.net);
    const before = (running - Math.max(0, p.net)) / totalNet;
    const abc: Abc = before < 0.8 ? "A" : before < 0.95 ? "B" : "C";
    const rawMargin = p.costedNet !== null && p.cost !== null && p.costedNet > 0 ? p.costedNet - p.cost : null;
    const costCheck = rawMargin !== null && pct(rawMargin, p.costedNet ?? 0) > MAX_BELIEVABLE_MARGIN;
    const margin = costCheck ? null : rawMargin;
    return {
      code: p.code,
      name: p.name,
      unit: p.unit,
      supplier: p.supplier,
      net: p.net,
      qty: p.qty,
      discPct: pct(p.disc, p.list),
      margin,
      marginPct: margin !== null && p.costedNet ? pct(margin, p.costedNet) : null,
      share: pct(Math.max(0, p.net), totalNet),
      abc,
      bills: p.bills,
      customers: p.customers,
      costCheck,
    };
  });
  const productByCode = new Map(products.map((p) => [p.code, p]));
  const costCheckCount = products.filter((p) => p.costCheck).length;
  const abcSummary = (["A", "B", "C"] as Abc[]).map((k) => {
    const rows = products.filter((p) => p.abc === k);
    const net = rows.reduce((s, p) => s + Math.max(0, p.net), 0);
    const costed = rows.filter((p) => p.margin !== null);
    const margin = costed.reduce((s, p) => s + (p.margin ?? 0), 0);
    const costedNet = costed.reduce((s, p) => s + p.net, 0);
    return { abc: k, items: rows.length, share: pct(net, totalNet), itemShare: pct(rows.length, products.length), marginPct: pct(margin, costedNet) };
  });
  // Concentration curve: share of products (x) against share of sales (y), about 40 points.
  const curve: { x: number; y: number }[] = [{ x: 0, y: 0 }];
  {
    let acc = 0;
    const step = Math.max(1, Math.floor(products.length / 40));
    products.forEach((p, i) => {
      acc += Math.max(0, p.net);
      if ((i + 1) % step === 0 || i === products.length - 1) curve.push({ x: pct(i + 1, products.length), y: pct(acc, totalNet) });
    });
  }
  const top20Share = (() => {
    const k = Math.max(1, Math.round(products.length * 0.2));
    return pct(products.slice(0, k).reduce((s, p) => s + Math.max(0, p.net), 0), totalNet);
  })();
  const lowMarginStars = products.filter((p) => p.abc === "A" && p.marginPct !== null && p.marginPct < minMarginPct).slice(0, 8);
  const pushThese = products
    .filter((p) => p.abc !== "A" && p.marginPct !== null && p.marginPct >= 20 && p.bills >= 3)
    .sort((a, b) => (b.margin ?? 0) - (a.margin ?? 0))
    .slice(0, 8);

  // ---------- suppliers ----------
  const supMap = new Map<string, { name: string; net: number; margin: number; costedNet: number; items: number; stockValue: number }>();
  for (const p of raw.products) {
    const key = String(p.supplierCode ?? 0);
    const s = supMap.get(key) ?? { name: p.supplier || "No supplier set", net: 0, margin: 0, costedNet: 0, items: 0, stockValue: 0 };
    s.net += p.net;
    s.items += 1;
    if (p.costedNet !== null && p.cost !== null && p.costedNet > 0 && pct(p.costedNet - p.cost, p.costedNet) <= MAX_BELIEVABLE_MARGIN) {
      s.margin += p.costedNet - p.cost;
      s.costedNet += p.costedNet;
    }
    supMap.set(key, s);
  }
  for (const it of raw.stock) {
    const key = String(it.supplierCode ?? 0);
    const s = supMap.get(key) ?? { name: it.supplier || "No supplier set", net: 0, margin: 0, costedNet: 0, items: 0, stockValue: 0 };
    s.stockValue += it.value;
    supMap.set(key, s);
  }
  const suppliers = [...supMap.values()]
    .filter((s) => s.net > 0)
    .map((s) => {
      const share = pct(s.net, totalNet);
      const marginPct = s.costedNet ? pct(s.margin, s.costedNet) : null;
      const gmroi = s.stockValue > 0 && s.margin > 0 ? (s.margin * annualFactor) / s.stockValue : null;
      const dailySales = s.net / periodDays;
      const stockMonths = s.stockValue > 0 && dailySales > 0 ? s.stockValue / (dailySales * 30) : null;
      let tier: SupplierTier = "Steady Partner";
      if (share >= 10 && (marginPct ?? 0) >= 12) tier = "Core Profit Engine";
      else if (share >= 10 && marginPct !== null && marginPct < 12) tier = "Volume Driver";
      else if (stockMonths !== null && stockMonths >= 4.5 && share < 15) tier = "Capital Heavy";
      else if ((marginPct ?? 0) >= 18) tier = "High-Margin Growth";
      return { ...s, share, marginPct, gmroi, stockMonths, tier };
    })
    .sort((a, b) => b.net - a.net);
  const supplierTop2Share = suppliers.slice(0, 2).reduce((sum, s) => sum + s.share, 0);

  // ---------- discounts ----------
  const months = [...new Set(raw.discMonths.map((m) => m.month))].sort();
  const discTrend = months.map((m) => {
    const d = raw.discMonths.find((r) => r.month === m && r.dealer === 1);
    const c = raw.discMonths.find((r) => r.month === m && r.dealer === 0);
    const list = (d?.list ?? 0) + (c?.list ?? 0);
    const disc = (d?.disc ?? 0) + (c?.disc ?? 0);
    return {
      month: m,
      dealerPct: d && d.list ? pct(d.disc, d.list) : null,
      counterPct: c && c.list ? pct(c.disc, c.list) : null,
      disc,
      allPct: pct(disc, list),
    };
  });
  const BAND_LABELS = ["None", "Up to 5%", "5–10%", "10–15%", "15–20%", "20–25%", "25–30%", "Over 30%"];
  const bandList = raw.discBands.reduce((s, b) => s + b.list, 0) || 1;
  const discBands = BAND_LABELS.map((label, band) => {
    const b = raw.discBands.find((r) => r.band === band);
    return { band, label, share: pct(b?.list ?? 0, bandList), lines: b?.lines ?? 0, disc: b?.disc ?? 0 };
  });
  const deepDiscountShare = discBands.filter((b) => b.band >= 5).reduce((s, b) => s + b.share, 0); // >20% off
  const deepDiscountValue = discBands.filter((b) => b.band >= 5).reduce((s, b) => s + b.disc, 0);
  const dealerAvg = cur.dealerDiscPct || cur.discPct;
  const discNetMedian = median(raw.discCustomers.map((c) => c.net));
  const discCustomers = raw.discCustomers.slice(0, 15).map((c) => {
    const p = pct(c.disc, c.list);
    return { ...c, discPct: p, generous: p > dealerAvg + 3 && c.net < discNetMedian };
  });

  // ---------- customers ----------
  const active = raw.rfm.filter((c) => c.bills365 > 0 || c.recency <= 730);
  const buyers = active.filter((c) => c.bills365 > 0);
  const cut = {
    bills75: quantile(buyers.map((c) => c.bills365), 0.75),
    sales75: quantile(buyers.map((c) => c.sales365), 0.75),
    billsMed: median(buyers.map((c) => c.bills365)),
    salesMed: median(buyers.map((c) => c.sales365)),
  };
  const withSeg = active.map((c) => ({
    ...c,
    segment: segmentOf({ recency: c.recency, bills365: c.bills365, sales365: c.sales365, firstAge: daysSince(c.firstBill) ?? 9999 }, cut),
  }));
  const sales365All = withSeg.reduce((s, c) => s + c.sales365, 0) || 1;
  const segments = (Object.keys(SEGMENTS) as Segment[]).map((k) => {
    const rows = withSeg.filter((c) => c.segment === k);
    return { key: k, ...SEGMENTS[k], count: rows.length, sales365: rows.reduce((s, c) => s + c.sales365, 0), share: pct(rows.reduce((s, c) => s + c.sales365, 0), sales365All) };
  });
  const listOf = (k: Segment, by: (c: (typeof withSeg)[number]) => number, limit = 10) =>
    withSeg
      .filter((c) => c.segment === k)
      .sort((a, b) => by(b) - by(a))
      .slice(0, limit);
  const slipping = listOf("slipping", (c) => c.sales365);
  const quietBig = listOf("quiet", (c) => c.salesPrev365 + c.sales365);
  const best = listOf("best", (c) => c.sales365);
  const periodNamed = raw.periodCustomers.filter((c) => !c.walkin).sort((a, b) => b.sales - a.sales);
  const periodAll = raw.periodCustomers.reduce((s, c) => s + c.sales, 0) || 1;
  const concentration = {
    top10Share: pct(periodNamed.slice(0, 10).reduce((s, c) => s + c.sales, 0), periodAll),
    walkinShare: pct(raw.periodCustomers.filter((c) => c.walkin).reduce((s, c) => s + c.sales, 0), periodAll),
    named: periodNamed.length,
  };

  // ---------- money owed ----------
  const owedTotal = raw.debtors.reduce((s, d) => s + d.owed, 0);
  const buckets = [0, 1, 2, 3].map((b) => raw.debtors.reduce((s, d) => s + Number(d[`b${b}` as "b0"] ?? 0), 0));
  const dso = raw.credit90 > 0 ? owedTotal / (raw.credit90 / 90) : null;
  const chase = raw.debtors.slice(0, 12).map((d) => ({ ...d, sinceLastPayment: daysSince(d.lastPayment) }));
  const over90Count = raw.debtors.filter((d) => d.b3 > 0.5).length;
  const over90Share = pct(buckets[3], owedTotal);

  // ---------- stock ----------
  const items = raw.stock.map((it) => {
    const perDay = it.qty90 > 0 ? it.qty90 / 90 : 0;
    const cover = it.stock > 0 && perDay > 0 ? it.stock / perDay : null;
    const since = daysSince(it.lastSale);
    let state: StockState;
    if (it.stock <= 0.0005) state = "out";
    else if (it.qty90 <= 0 && (since === null || since > opts.slowDays)) state = "dead";
    else if (cover !== null && cover < opts.restockDays) state = "low";
    else if (cover === null || cover > 180) state = "over";
    else state = "healthy";
    return { ...it, cover, since, state };
  });
  const stockValue = items.reduce((s, it) => s + it.value, 0);
  const STATES: { key: StockState; label: string; text: string }[] = [
    { key: "dead", label: "Dead stock", text: `In stock, not sold for over ${opts.slowDays} days` },
    { key: "over", label: "Overstocked", text: "More than 6 months of stock at the recent pace" },
    { key: "healthy", label: "Healthy", text: `Between ${opts.restockDays} days and 6 months of cover` },
    { key: "low", label: "Running low", text: `Under ${opts.restockDays} days of stock left` },
    { key: "out", label: "Out of stock", text: "Sold in the last 90 days, none left" },
  ];
  const stockStates = STATES.map((s) => {
    const rows = items.filter((it) => it.state === s.key);
    return { ...s, count: rows.length, value: rows.reduce((t, it) => t + it.value, 0), sales90: rows.reduce((t, it) => t + it.sales90, 0) };
  });
  const deadState = stockStates.find((s) => s.key === "dead")!;
  const overState = stockStates.find((s) => s.key === "over")!;
  const healthyState = stockStates.find((s) => s.key === "healthy")!;
  const lowState = stockStates.find((s) => s.key === "low")!;
  const outState = stockStates.find((s) => s.key === "out")!;
  const deadList = items.filter((it) => it.state === "dead").sort((a, b) => b.value - a.value).slice(0, 10);
  const overList = items.filter((it) => it.state === "over" && it.qty90 > 0).sort((a, b) => b.value - a.value).slice(0, 10);
  const reorderList = items.filter((it) => it.state === "low" || it.state === "out").sort((a, b) => b.sales90 - a.sales90).slice(0, 10);

  // ---------- seasons (financial year from April) ----------
  const endYear = Number(raw.asOf.slice(0, 4));
  const endMonth = Number(raw.asOf.slice(5, 7));
  const fyStartYear = endMonth >= 4 ? endYear : endYear - 1;
  const fyMonths = Array.from({ length: 12 }, (_, i) => {
    const m = ((3 + i) % 12) + 1;
    const yThis = m >= 4 ? fyStartYear : fyStartYear + 1;
    const key = (y: number) => `${y}-${String(m).padStart(2, "0")}`;
    const row = (y: number) => raw.months.find((r) => r.month === key(y));
    const thisRow = row(yThis);
    const lastRow = row(yThis - 1);
    return {
      label: new Date(Date.UTC(2000, m - 1, 1)).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }),
      month: m,
      current: thisRow ? thisRow.sales - thisRow.returns : null,
      previous: lastRow ? lastRow.sales - lastRow.returns : null,
    };
  });
  const fyLabel = `${fyStartYear}/${String((fyStartYear + 1) % 100).padStart(2, "0")}`;
  const sameMonthsCur = fyMonths.filter((m) => m.current !== null).reduce((s, m) => s + (m.current ?? 0), 0);
  const sameMonthsPrev = fyMonths.filter((m) => m.current !== null).reduce((s, m) => s + (m.previous ?? 0), 0);
  const bestMonths = [...fyMonths].filter((m) => m.previous).sort((a, b) => (b.previous ?? 0) - (a.previous ?? 0)).slice(0, 3);
  const change = (a: number, b: number) => (b ? ((a - b) / Math.abs(b)) * 100 : null);
  const yoy = change(sameMonthsCur, sameMonthsPrev);

  // ---------- trading rhythm (weekday averages & run-rate) ----------
  const DAY_NAMES = [
    { key: "mon", label: "Monday", short: "Mon" },
    { key: "tue", label: "Tuesday", short: "Tue" },
    { key: "wed", label: "Wednesday", short: "Wed" },
    { key: "thu", label: "Thursday", short: "Thu" },
    { key: "fri", label: "Friday", short: "Fri" },
    { key: "sat", label: "Saturday", short: "Sat" },
    { key: "sun", label: "Sunday", short: "Sun" },
  ] as const;
  const wdAcc = DAY_NAMES.map((d) => ({ ...d, totalSales: 0, totalBills: 0, days: 0 }));
  for (const r of raw.daily ?? []) {
    if (!r.day || r.bills <= 0) continue;
    const jsDay = new Date(`${r.day}T00:00:00Z`).getUTCDay(); // 0=Sun..6=Sat
    const idx = (jsDay + 6) % 7; // 0=Mon..6=Sun
    wdAcc[idx].totalSales += Math.max(0, r.sales - r.returns);
    wdAcc[idx].totalBills += r.bills;
    wdAcc[idx].days += 1;
  }
  const activeWeekdays = wdAcc.filter((d) => d.days > 0);
  const maxAvgDay = Math.max(0, ...activeWeekdays.map((d) => d.totalSales / d.days));
  const minAvgDay = activeWeekdays.length > 1 ? Math.min(...activeWeekdays.map((d) => d.totalSales / d.days)) : -1;
  const weekdays = wdAcc.map((d) => {
    const avgSales = d.days > 0 ? d.totalSales / d.days : 0;
    const avgBills = d.days > 0 ? d.totalBills / d.days : 0;
    return {
      key: d.key,
      label: d.label,
      short: d.short,
      days: d.days,
      avgSales,
      avgBills,
      totalSales: d.totalSales,
      isPeak: d.days > 0 && maxAvgDay > 0 && Math.abs(avgSales - maxAvgDay) < 0.01,
      isQuiet: d.days > 0 && minAvgDay >= 0 && Math.abs(avgSales - minAvgDay) < 0.01 && activeWeekdays.length >= 3,
    };
  });
  const tradingDays = (raw.daily ?? []).filter((d) => d.bills > 0).length;
  const peakDay = weekdays.find((d) => d.isPeak) ?? null;
  const quietDay = weekdays.find((d) => d.isQuiet) ?? null;
  const rhythm = {
    periodDays,
    tradingDays,
    avgDailySales: tradingDays > 0 ? cur.net / tradingDays : 0,
    avgDailyBills: tradingDays > 0 ? cur.bills / tradingDays : 0,
    annualSalesRunRate: cur.net * annualFactor,
    annualMarginRunRate: cur.margin * annualFactor,
    weekdays,
    peakDay,
    quietDay,
  };

  // ---------- returns & quality leakage ----------
  const returnedProducts = (raw.returnedProducts ?? []).map((r) => {
    const sold = productByCode.get(r.code);
    const returnPct = sold && sold.net > 0 ? pct(r.amount, sold.net + r.amount) : null;
    return { ...r, returnPct };
  });
  const returns = {
    amount: cur.returns,
    ratePct: cur.returnRatePct,
    prevRatePct: prev.returnRatePct,
    topItems: returnedProducts,
  };

  // ---------- working capital, GMROI & profit waterfall ----------
  const totalWorkingCapital = owedTotal + stockValue;
  const trappedCapital = buckets[3] + deadState.value + overState.value;
  const trappedSharePct = pct(trappedCapital, totalWorkingCapital);
  const dailyCogs = cur.cost > 0 ? cur.cost / periodDays : 0;
  const dio = dailyCogs > 0 ? stockValue / dailyCogs : null;
  const cashCycleDays = dso !== null && dio !== null ? dso + dio : null;
  const annualizedMargin = cur.margin * annualFactor;
  const annualizedCogs = cur.cost * annualFactor;
  const gmroi = stockValue > 0 && annualizedMargin > 0 ? annualizedMargin / stockValue : null;
  const stockTurnover = stockValue > 0 && annualizedCogs > 0 ? annualizedCogs / stockValue : null;

  const capital = {
    totalWorkingCapital,
    trappedCapital,
    trappedSharePct,
    receivablesSharePct: pct(owedTotal, totalWorkingCapital),
    inventorySharePct: pct(stockValue, totalWorkingCapital),
    dio,
    dso,
    cashCycleDays,
    gmroi,
    stockTurnover,
    shortWindow: periodDays < 21,
    waterfall: {
      list: cur.list,
      disc: cur.disc,
      grossSales: cur.sales,
      returns: cur.returns,
      netSales: cur.net,
      cost: cur.cost,
      grossProfit: cur.margin,
      costedShare: cur.costedShare,
    },
  };

  // ---------- executive business health scorecard (5 weighted pillars) ----------
  const salesChange = change(cur.net, prev.net);
  const marginDelta = prev.bills > 0 ? cur.marginPct - prev.marginPct : 0;
  const discMove = prev.dealerDiscPct ? cur.dealerDiscPct - prev.dealerDiscPct : 0;
  const generous = discCustomers.filter((c) => c.generous);
  const slipSeg = segments.find((s) => s.key === "slipping")!;
  const bestLoyalShare =
    (segments.find((s) => s.key === "best")?.share ?? 0) + (segments.find((s) => s.key === "loyal")?.share ?? 0);

  // Pillar 1: Profitability & Margin (25%)
  const profBase =
    cur.marginPct >= 20 ? 94 : cur.marginPct >= 15 ? 84 : cur.marginPct >= 11 ? 72 : cur.marginPct >= 8 ? 58 : cur.marginPct >= 5 ? 42 : 26;
  const profScore = clamp(
    Math.round(
      profBase +
        clamp(marginDelta * 3, -10, 8) -
        Math.min(16, lowMarginStars.length * 4) -
        (cur.returnRatePct > 2.5 ? 8 : cur.returnRatePct > 1.2 ? 3 : 0),
    ),
    15,
    100,
  );

  // Pillar 2: Pricing & Discount Discipline (20%)
  const priceBase =
    cur.discPct <= 5 ? 94 : cur.discPct <= 10 ? 82 : cur.discPct <= 15 ? 70 : cur.discPct <= 20 ? 55 : 38;
  const priceScore = clamp(
    Math.round(
      priceBase -
        (discMove > 0 ? Math.min(15, discMove * 6) : Math.max(-6, discMove * 3)) -
        Math.min(12, generous.length * 3) -
        (deepDiscountShare > 25 ? 12 : deepDiscountShare > 12 ? 6 : 0),
    ),
    15,
    100,
  );

  // Pillar 3: Cash & Receivables Health (20%)
  const dsoBase =
    dso === null ? 75 : dso <= 25 ? 95 : dso <= 40 ? 82 : dso <= 60 ? 68 : dso <= 90 ? 48 : 28;
  const cashScore = clamp(
    Math.round(dsoBase - (over90Share >= 35 ? 22 : over90Share >= 20 ? 14 : over90Share >= 10 ? 7 : 0)),
    15,
    100,
  );

  // Pillar 4: Inventory & Capital Efficiency (20%)
  const healthyStockShare = pct(healthyState.value, stockValue);
  const deadStockShare = pct(deadState.value, stockValue);
  const overStockShare = pct(overState.value, stockValue);
  const stockoutCount = lowState.count + outState.count;
  const invBase = clamp(Math.round(35 + healthyStockShare * 0.65), 25, 95);
  const invScore = clamp(
    Math.round(
      invBase +
        (gmroi !== null ? (gmroi >= 2.2 ? 10 : gmroi >= 1.4 ? 4 : gmroi < 0.8 ? -12 : -4) : 0) -
        (deadStockShare >= 20 ? 16 : deadStockShare >= 10 ? 8 : 0) -
        (overStockShare >= 35 ? 10 : 0) -
        Math.min(12, stockoutCount * 2),
    ),
    15,
    100,
  );

  // Pillar 5: Growth & Customer Resilience (15%)
  const growthSignal = yoy !== null && sameMonthsPrev > 0 ? yoy : (salesChange ?? 0);
  const growthBase = growthSignal >= 15 ? 92 : growthSignal >= 5 ? 82 : growthSignal >= 0 ? 72 : growthSignal >= -10 ? 56 : 38;
  const growthScore = clamp(
    Math.round(
      growthBase +
        (bestLoyalShare >= 55 ? 8 : bestLoyalShare < 30 ? -8 : 0) -
        (concentration.top10Share >= 55 ? 14 : concentration.top10Share >= 40 ? 7 : 0) -
        Math.min(12, slipSeg.count * 2),
    ),
    15,
    100,
  );

  const pillars: HealthPillar[] = [
    {
      key: "profitability",
      label: "Profitability & Margin",
      weight: 25,
      score: profScore,
      grade: gradeOf(profScore),
      tone: toneOf(profScore),
      headline: `${cur.marginPct.toFixed(1)}% gross margin · ${fmtRs(cur.margin)} earned`,
      topLever: lowMarginStars.length
        ? `Reprice ${lowMarginStars.length} thin-margin Class A item${lowMarginStars.length === 1 ? "" : "s"}`
        : pushThese.length
          ? `Grow ${pushThese[0].name} (${pushThese[0].marginPct?.toFixed(0)}% margin)`
          : "Protect Class A margin floor above 10%",
      href: "#products",
    },
    {
      key: "pricing",
      label: "Pricing & Discounts",
      weight: 20,
      score: priceScore,
      grade: gradeOf(priceScore),
      tone: toneOf(priceScore),
      headline: `${cur.discPct.toFixed(1)}% avg discount · ${fmtRs(cur.disc)} given`,
      topLever: generous.length
        ? `Review ${generous.length} over-discounted low-volume account${generous.length === 1 ? "" : "s"}`
        : discMove > 0.5
          ? `Reverse +${discMove.toFixed(1)} pt dealer discount creep`
          : "Maintain current counter & dealer guardrails",
      href: "#discounts",
    },
    {
      key: "cash",
      label: "Cash & Receivables",
      weight: 20,
      score: cashScore,
      grade: gradeOf(cashScore),
      tone: toneOf(cashScore),
      headline: `${dso !== null ? `${Math.round(dso)}d DSO` : "Cash-led"} · ${over90Share.toFixed(0)}% over 90d`,
      topLever:
        buckets[3] > 0.5
          ? `Recover ${fmtRs(buckets[3])} overdue 90+ days (${over90Count} accts)`
          : dso !== null && dso > 45
            ? `Tighten collection cycle from ${Math.round(dso)}d toward 35d`
            : "Collections healthy — keep 30-day credit discipline",
      href: "#owed",
    },
    {
      key: "inventory",
      label: "Inventory & Capital",
      weight: 20,
      score: invScore,
      grade: gradeOf(invScore),
      tone: toneOf(invScore),
      headline: `${gmroi !== null ? `${gmroi.toFixed(2)}× GMROI` : fmtRs(stockValue)} · ${healthyStockShare.toFixed(0)}% healthy`,
      topLever:
        stockoutCount > 0
          ? `Restock ${stockoutCount} fast mover${stockoutCount === 1 ? "" : "s"} before lost sales`
          : deadState.value > 0
            ? `Unlock ${fmtRs(deadState.value)} sitting in dead stock`
            : "Stock balance healthy across fast & slow lines",
      href: "#stock",
    },
    {
      key: "growth",
      label: "Growth & Customers",
      weight: 15,
      score: growthScore,
      grade: gradeOf(growthScore),
      tone: toneOf(growthScore),
      headline:
        yoy !== null && sameMonthsPrev > 0
          ? `${yoy >= 0 ? "+" : ""}${yoy.toFixed(1)}% FY YoY · Top 10 = ${concentration.top10Share.toFixed(0)}%`
          : `${intSimple(cur.customers)} named buyers · Top 10 = ${concentration.top10Share.toFixed(0)}%`,
      topLever:
        slipSeg.count > 0
          ? `Win back ${slipSeg.count} slipping account${slipSeg.count === 1 ? "" : "s"} (${fmtRs(slipSeg.sales365)}/yr)`
          : concentration.top10Share >= 40
            ? "Diversify revenue beyond top 10 accounts"
            : "Convert walk-in & new buyers into repeat dealers",
      href: "#customers",
    },
  ];

  const overallScore = Math.round(pillars.reduce((sum, p) => sum + (p.score * p.weight) / 100, 0));
  const weakestPillar = [...pillars].sort((a, b) => a.score - b.score)[0];
  const strongestPillar = [...pillars].sort((a, b) => b.score - a.score)[0];
  const verdict =
    overallScore >= 80
      ? `Strong commercial footing (${overallScore}/100). Protect ${strongestPillar.label.toLowerCase()} while pushing ${weakestPillar.label.toLowerCase()} higher.`
      : overallScore >= 64
        ? `Solid trading core (${overallScore}/100) with clear margin and cash upside — focus this month on ${weakestPillar.label.toLowerCase()}.`
        : `Immediate management attention needed (${overallScore}/100). ${weakestPillar.label} (${weakestPillar.score}/100) is dragging down profitability and cash flow.`;

  const health = {
    score: overallScore,
    grade: gradeOf(overallScore),
    tone: toneOf(overallScore),
    verdict,
    strongest: strongestPillar,
    weakest: weakestPillar,
    pillars,
  };

  // ---------- quantified what-if financial impact levers ----------
  const discTrimProfit = cur.list * 0.01; // 1 percentage point discount tightening -> straight to gross profit
  const overdueCashUnlock = buckets[3] * 0.5; // collecting 50% of >90d debt
  const thinStarProfitLift = lowMarginStars.reduce((sum, p) => {
    const targetFloor = Math.max(10, minMarginPct + 2) / 100;
    const gap = Math.max(0, targetFloor - (p.marginPct ?? 0) / 100);
    return sum + p.net * gap;
  }, 0);
  const deadClearanceCash = deadState.value * 0.5 * 0.8; // clearing 50% of dead stock at 80% cost

  const levers: FinancialLever[] = [
    {
      id: "disc-trim",
      label: "Trim avg discount by 1.0%",
      kind: "profit",
      value: discTrimProfit,
      assumption: "1 pt of list value retained",
      detail: `Keeping just 1% more of ${fmtRs(cur.list)} list value flows directly to gross profit with zero extra stock or labour.`,
      href: "#discounts",
    },
    {
      id: "overdue-collect",
      label: "Collect 50% of 90+ day debt",
      kind: "cash",
      value: overdueCashUnlock,
      assumption: `Half of ${fmtRs(buckets[3])} overdue`,
      detail: over90Count > 0 ? `Focused recovery calls on ${n(over90Count, "account", "accounts")} immediately strengthens cash liquidity.` : "No 90+ day balances right now — strong collection discipline.",
      href: "#owed",
    },
    {
      id: "star-margin",
      label: "Lift thin Class A items to 10%",
      kind: "profit",
      value: thinStarProfitLift,
      assumption: `${lowMarginStars.length} Class A SKU${lowMarginStars.length === 1 ? "" : "s"} under 8%`,
      detail: lowMarginStars.length
        ? `Tightening dealer caps or updating sale rates on top movers like ${lowMarginStars[0].name} captures immediate profit.`
        : "All Class A best sellers already earn 8%+ margin.",
      href: "#products",
    },
    {
      id: "dead-clear",
      label: "Clear 50% of dead stock",
      kind: "cash",
      value: deadClearanceCash,
      assumption: `50% of ${fmtRs(deadState.value)} at 80% cost`,
      detail: deadState.count > 0 ? `Bundling or discounting idle lines frees shelf space and funds fast-moving Class A reorders.` : "Zero dead stock capital locked up.",
      href: "#stock",
    },
  ];
  const totalProfitUpside = discTrimProfit + thinStarProfitLift;
  const totalCashUnlock = overdueCashUnlock + deadClearanceCash;

  // ---------- strategic manager playbook (prioritized recommendations) ----------
  const strategies: StrategicRecommendation[] = [];

  // 1. Overdue receivables & cash recovery
  if (buckets[3] > 0.5) {
    const topChase = chase.filter((d) => d.b3 > 0.5).slice(0, 3);
    strategies.push({
      id: "cash-overdue-90",
      priority: over90Share >= 20 ? "critical" : "high",
      category: "cash",
      pillar: "Cash Recovery",
      title: `Launch a 14-day recovery sprint on ${n(over90Count, "90+ day account", "90+ day accounts")}`,
      impactLabel: `${fmtRs(buckets[3])} overdue (${fmtRs(overdueCashUnlock)} target)`,
      impactValue: buckets[3],
      impactKind: "cash",
      metric: `${over90Share.toFixed(0)}% of receivables >90d${dso !== null ? ` · ${Math.round(dso)}d DSO` : ""}`,
      diagnosis: `${fmtRs(buckets[3])} has sat unpaid past 90 days across ${n(over90Count, "customer", "customers")}. In agro-wholesale, balances past 90 days sharply lose collectability and force you to finance slow payers instead of fast-moving stock.`,
      actions: [
        topChase.length
          ? `Call top overdue accounts first: ${topChase.map((c) => `${c.name} (${fmtRs(c.b3)} >90d)`).join(", ")}.`
          : "Contact the largest overdue accounts with dated statement reconciliations.",
        "Switch repeat >90d accounts to Cash-on-Delivery (COD) or 50% down + partial settlement of old invoices before releasing fresh credit.",
        "Require manager sign-off before extending credit to any account with zero payments in the last 45 days.",
      ],
      href: "#owed",
      ctaLabel: "Open Chase First list",
    });
  } else if (dso !== null && dso > 45) {
    strategies.push({
      id: "cash-dso-compress",
      priority: "high",
      category: "cash",
      pillar: "Cash Velocity",
      title: `Compress average collection cycle from ${Math.round(dso)} days toward 35 days`,
      impactLabel: `${fmtRs((owedTotal / dso) * Math.max(5, dso - 35))} cash freed`,
      impactValue: (owedTotal / dso) * Math.max(5, dso - 35),
      impactKind: "cash",
      metric: `${Math.round(dso)}d DSO · ${fmtRs(owedTotal)} total owed`,
      diagnosis: `Even with low >90d aging, collecting in ${Math.round(dso)} days slows cash conversion. Every 10 days shaved off DSO frees roughly ${fmtRs((owedTotal / dso) * 10)} in working capital.`,
      actions: [
        "Offer a small 1%–1.5% early-settlement rebate for invoices settled within 14 days instead of giving flat upfront discounts.",
        "Send automated weekly balance reminders on Mondays before dealers plan mid-week payments.",
      ],
      href: "#owed",
      ctaLabel: "Review receivables aging",
    });
  }

  // 2. Class A thin-margin repricing
  if (lowMarginStars.length > 0) {
    strategies.push({
      id: "margin-class-a-thin",
      priority: "critical",
      category: "margin",
      pillar: "Margin Protection",
      title: `Reprice or cap discounts on ${lowMarginStars.length} high-volume Class A item${lowMarginStars.length === 1 ? "" : "s"} under 8% margin`,
      impactLabel: thinStarProfitLift > 500 ? `+${fmtRs(thinStarProfitLift)} profit potential` : null,
      impactValue: thinStarProfitLift,
      impactKind: "profit",
      metric: `Led by ${lowMarginStars[0].name} (${lowMarginStars[0].marginPct?.toFixed(1)}% margin, ${lowMarginStars[0].discPct.toFixed(1)}% avg disc)`,
      diagnosis: `Class A items carry 80% of your revenue velocity. Earning under 8% on them leaves little cushion for transport, spoilage, credit financing, or sudden supplier cost hikes.`,
      actions: [
        `Audit latest supplier GRN cost vs. BUSY list price on: ${lowMarginStars.slice(0, 3).map((p) => p.name).join(", ")}.`,
        "Use Price Monitor to verify whether purchase costs drifted up without a matching list-price update.",
        "Tighten max allowed discount by 2–3 percentage points or require minimum bag/case quantities for wholesale rates.",
      ],
      href: "/price-monitor",
      ctaLabel: "Open Price & Cost Monitor",
    });
  }

  // 3. Discount discipline & generous-for-volume leakage
  if (discMove > 0.5 || generous.length > 0 || deepDiscountShare > 15) {
    const leakageValue = generous.reduce((s, c) => s + Math.max(0, c.list * ((c.discPct - dealerAvg) / 100)), 0);
    strategies.push({
      id: "margin-discount-governance",
      priority: discMove >= 1 || generous.length >= 3 ? "high" : "opportunity",
      category: "margin",
      pillar: "Pricing Discipline",
      title:
        generous.length > 0
          ? `Plug discount leakage across ${n(generous.length, "over-discounted account", "over-discounted accounts")}`
          : `Curb discount creep (${cur.discPct.toFixed(1)}% of list value given away)`,
      impactLabel: `+${fmtRs(Math.max(discTrimProfit, leakageValue))} margin upside`,
      impactValue: Math.max(discTrimProfit, leakageValue),
      impactKind: "profit",
      metric: `Dealer ${cur.dealerDiscPct.toFixed(1)}%${prev.dealerDiscPct ? ` (${discMove >= 0 ? "+" : ""}${discMove.toFixed(1)} pts)` : ""} · >20% band = ${deepDiscountShare.toFixed(0)}% of list`,
      diagnosis:
        generous.length > 0
          ? `${n(generous.length, "customer receives", "customers receive")} discounts >3 pts above your dealer average (${dealerAvg.toFixed(1)}%) despite below-median volume — led by ${generous[0].name} at ${generous[0].discPct.toFixed(1)}%. Every 1% of unchecked discounting directly erodes ${fmtRs(discTrimProfit)} of gross profit.`
          : `Over ${deepDiscountShare.toFixed(0)}% of list sales (${fmtRs(deepDiscountValue)} discounted) occurred above the 20% band. Converting flat front-end discounts into volume tiers protects your realised margin.`,
      actions: [
        generous.length
          ? `Reset discount caps in Settings > Pricing for: ${generous.slice(0, 3).map((c) => `${c.name} (${c.discPct.toFixed(1)}%)`).join(", ")}.`
          : "Enforce per-customer discount ceiling alerts in Settings > Pricing so counter staff cannot exceed approved bands.",
        "Replace ad-hoc 20%+ invoice discounts with monthly turnover rebates earned only when accounts pay within 30 days.",
      ],
      href: "#discounts",
      ctaLabel: "Inspect discount breakdown",
    });
  }

  // 4. Stockouts & reorder risk
  const stockoutSalesAtRisk = lowState.sales90 + outState.sales90;
  if (reorderList.length > 0) {
    strategies.push({
      id: "inv-stockout-protect",
      priority: outState.count > 0 || stockoutSalesAtRisk > cur.net * 0.1 ? "critical" : "high",
      category: "inventory",
      pillar: "Availability & Revenue",
      title: `Issue urgent purchase orders for ${n(reorderList.length, "fast-moving SKU", "fast-moving SKUs")} below ${opts.restockDays}-day cover`,
      impactLabel: `${fmtRs(stockoutSalesAtRisk)} / 90d velocity at risk`,
      impactValue: stockoutSalesAtRisk,
      impactKind: "revenue",
      metric: `${outState.count} out of stock · ${lowState.count} under ${opts.restockDays}d cover`,
      diagnosis: `Running out of active sellers pushes regular dealers straight to competing agro-depots — and once a dealer splits orders, you risk losing their entire basket.`,
      actions: [
        `Prioritise immediate POs for top velocity items: ${reorderList.slice(0, 3).map((i) => `${i.name} (${i.state === "out" ? "OUT" : `${Math.round(i.cover ?? 0)}d left`})`).join(", ")}.`,
        "Set automatic reorder triggers with suppliers 10–14 days ahead of lead time for all Class A SKUs.",
      ],
      href: "#stock",
      ctaLabel: "View Reorder Now table",
    });
  }

  // 5. Dead & overstocked working capital release
  if (deadState.value + overState.value > 0 && (deadStockShare + overStockShare >= 20 || deadState.value >= 100_000)) {
    const trappedInv = deadState.value + overState.value;
    strategies.push({
      id: "inv-capital-release",
      priority: deadStockShare >= 15 ? "high" : "opportunity",
      category: "inventory",
      pillar: "Capital Liberation",
      title: `Release ${fmtRs(trappedInv)} trapped in dead & overstocked inventory`,
      impactLabel: `${fmtRs(deadClearanceCash)} cash unlock (50% dead clearance)`,
      impactValue: trappedInv,
      impactKind: "cash",
      metric: `Dead ${fmtRs(deadState.value)} (${deadStockShare.toFixed(0)}%) · Overstock ${fmtRs(overState.value)} (${overStockShare.toFixed(0)}%)`,
      diagnosis: `${(deadStockShare + overStockShare).toFixed(0)}% of your inventory value sits in items idle >${opts.slowDays} days or carrying 6+ months of cover${gmroi !== null ? ` (current GMROI ${gmroi.toFixed(2)}×)` : ""}. Agro-chemicals and seeds also carry shelf-life and expiry risk.`,
      actions: [
        deadList.length
          ? `Run a 30-day clearance bundle or dealer promo on top dead-stock lines: ${deadList.slice(0, 3).map((i) => `${i.name} (${fmtRs(i.value)})`).join(", ")}.`
          : "Flag all slow-moving SKUs for counter push promos.",
        overList.length
          ? `Freeze new POs immediately on 6+ month overstocks (${overList.slice(0, 2).map((i) => i.name).join(", ")}) and negotiate stock-swap/return credits with suppliers.`
          : "Audit minimum order quantities with slow-turning suppliers.",
      ],
      href: "#stock",
      ctaLabel: "Inspect Dead & Overstocked",
    });
  }

  // 6. Slipping VIP customer win-back
  if (slipping.length > 0) {
    const slipRev = slipSeg.sales365;
    strategies.push({
      id: "growth-slipping-winback",
      priority: slipSeg.share >= 10 || slipping.length >= 5 ? "high" : "opportunity",
      category: "growth",
      pillar: "Customer Retention",
      title: `Win back ${n(slipSeg.count, "slipping buyer", "slipping buyers")} before they churn permanently`,
      impactLabel: `${fmtRs(slipRev)}/yr annual spend at risk`,
      impactValue: slipRev,
      impactKind: "revenue",
      metric: `${slipSeg.count} accounts silent 61–180 days (${slipSeg.share.toFixed(0)}% of annual sales)`,
      diagnosis: `Acquiring a new wholesale dealer costs 5× more than retaining an existing one. These buyers have proven spend but went quiet 2–6 months ago — often due to a price quote, stockout, or competitor credit terms.`,
      actions: [
        `Have management call the top 3 this week: ${slipping.slice(0, 3).map((c) => `${c.name} (${c.recency}d silent, ${fmtRs(c.sales365)}/yr)`).join(", ")}.`,
        "Ask specifically which product line or pricing point caused the pause, and follow up with an updated seasonal price sheet.",
      ],
      href: "#customers",
      ctaLabel: "Open Slipping Away list",
    });
  }

  // 7. High-margin growth stars ("Worth pushing")
  if (pushThese.length > 0) {
    const pushCurrentNet = pushThese.reduce((s, p) => s + p.net, 0);
    const pushAvgMargin = pushThese.reduce((s, p) => s + (p.marginPct ?? 0), 0) / pushThese.length;
    const growthUpside = pushCurrentNet * 0.35 * (pushAvgMargin / 100);
    strategies.push({
      id: "growth-high-margin-push",
      priority: "opportunity",
      category: "growth",
      pillar: "Mix Expansion",
      title: `Scale ${pushThese.length} high-margin B/C winners (${pushAvgMargin.toFixed(0)}% avg margin)`,
      impactLabel: `+${fmtRs(growthUpside)} profit on +35% lift`,
      impactValue: growthUpside,
      impactKind: "profit",
      metric: `Top pick: ${pushThese[0].name} (${pushThese[0].marginPct?.toFixed(1)}% margin, ${pushThese[0].customers} buyers)`,
      diagnosis: `These products already earn 20%+ gross margin with repeat demand, yet reach only a fraction of your active customer base. Shifting basket mix toward them raises overall shop profitability without raising prices.`,
      actions: [
        `Bundle or recommend ${pushThese.slice(0, 3).map((p) => p.name).join(", ")} alongside core Class A fertiliser/seed orders.`,
        "Give counter staff a quick 3-item daily cross-sell list on the POS desk and feature them on your printed price list.",
      ],
      href: "#products",
      ctaLabel: "See Worth Pushing items",
    });
  }

  // 8. Channel mix optimization (Dealer vs Counter)
  if (channels.dealer.net > 0 && channels.counter.net > 0 && Math.abs(channels.marginSpreadPts) >= 2.5) {
    const higher = channels.marginSpreadPts > 0 ? "Counter retail" : "Wholesale dealer";
    const lower = channels.marginSpreadPts > 0 ? "wholesale dealer" : "counter retail";
    const spread = Math.abs(channels.marginSpreadPts);
    strategies.push({
      id: "margin-channel-mix",
      priority: "opportunity",
      category: "margin",
      pillar: "Channel Strategy",
      title: `Optimise Dealer vs. Counter mix (${spread.toFixed(1)} pt margin spread)`,
      impactLabel: `${higher} leads at ${(channels.marginSpreadPts > 0 ? channels.counter.marginPct : channels.dealer.marginPct).toFixed(1)}% margin`,
      impactValue: Math.abs(cur.net * 0.05 * (spread / 100)),
      impactKind: "profit",
      metric: `Dealers ${channels.dealer.salesShare.toFixed(0)}% sales / ${channels.dealer.marginPct.toFixed(1)}% margin · Counter ${channels.counter.salesShare.toFixed(0)}% sales / ${channels.counter.marginPct.toFixed(1)}% margin`,
      diagnosis: `${higher} delivers ${spread.toFixed(1)} percentage points higher gross margin than ${lower}. Shifting even 5% of volume toward higher-margin counter baskets or tightening wholesale discounts meaningfully lifts net earnings.`,
      actions: [
        channels.marginSpreadPts > 0
          ? "Drive higher walk-in & retail counter basket size with ready-to-buy small-pack displays and loyalty bundles."
          : "Grow high-ticket wholesale dealer volume with scheduled weekly delivery runs and tiered volume pricing.",
        "Monitor dealer vs. counter margin spread monthly so wholesale discounts never subsidise retail prices.",
      ],
      href: "#summary",
      ctaLabel: "Review Channel Economics",
    });
  }

  // 9. Concentration risk (Customers or Suppliers)
  if (concentration.top10Share >= 42 || supplierTop2Share >= 50) {
    const both = concentration.top10Share >= 42 && supplierTop2Share >= 50;
    strategies.push({
      id: "growth-concentration-risk",
      priority: concentration.top10Share >= 55 || supplierTop2Share >= 65 ? "high" : "opportunity",
      category: "growth",
      pillar: "Risk Diversification",
      title: both
        ? `Reduce dual concentration risk (Top 10 buyers ${concentration.top10Share.toFixed(0)}%, Top 2 suppliers ${supplierTop2Share.toFixed(0)}%)`
        : concentration.top10Share >= 42
          ? `Diversify beyond top 10 customers (${concentration.top10Share.toFixed(0)}% of sales)`
          : `Hedge supplier dependency (Top 2 brands = ${supplierTop2Share.toFixed(0)}% of sales)`,
      impactLabel: "Structural risk protection",
      impactValue: null,
      impactKind: "risk",
      metric: `Top 10 buyers ${concentration.top10Share.toFixed(0)}% · Top 2 suppliers ${supplierTop2Share.toFixed(0)}%`,
      diagnosis: `Heavy reliance on a narrow cluster of buyers or suppliers increases vulnerability to credit defaults, brand stockouts, or margin squeezes when a single partner changes terms.`,
      actions: [
        concentration.top10Share >= 42
          ? "Run a monthly outbound push targeting mid-tier regional dealers and converting regular walk-ins into named accounts."
          : "Maintain quarterly check-ins with top buyers to lock in loyalty.",
        supplierTop2Share >= 50
          ? `Qualify backup agro-brands alongside ${suppliers.slice(0, 2).map((s) => s.name).join(" & ")} and negotiate volume rebates using your buying share.`
          : "Review supplier GMROI quarterly and reward brands delivering fast turn + strong margin.",
      ],
      href: supplierTop2Share >= 50 ? "#suppliers" : "#customers",
      ctaLabel: supplierTop2Share >= 50 ? "Review Suppliers" : "Review Customers",
    });
  }

  // 10. Returns friction alert
  if (returns.ratePct >= 1.8 && returns.topItems.length > 0) {
    strategies.push({
      id: "margin-returns-control",
      priority: returns.ratePct >= 3.5 ? "high" : "opportunity",
      category: "margin",
      pillar: "Returns & Leakage",
      title: `Investigate elevated sales returns (${returns.ratePct.toFixed(1)}% · ${fmtRs(returns.amount)})`,
      impactLabel: `${fmtRs(returns.amount)} reversed revenue`,
      impactValue: returns.amount,
      impactKind: "risk",
      metric: `Top return: ${returns.topItems[0].name} (${fmtRs(returns.topItems[0].amount)})`,
      diagnosis: `Returns above 1.8% usually indicate either counter billing errors, short-dated/damaged batches, or dealers over-ordering on credit and returning unsold seasonal stock.`,
      actions: [
        `Audit return bills for ${returns.topItems.slice(0, 3).map((r) => r.name).join(", ")} to separate billing corrections from damaged stock.`,
        "Require manager approval and batch-expiry checks on credit returns older than 14 days.",
      ],
      href: "#summary",
      ctaLabel: "Inspect Returned Items",
    });
  }

  // 11. Weekday trading rhythm + Seasonal positioning (Always helpful strategic lever)
  if (peakDay && quietDay && peakDay.avgSales > quietDay.avgSales * 1.25) {
    const ratio = peakDay.avgSales / Math.max(1, quietDay.avgSales);
    strategies.push({
      id: "growth-rhythm-seasons",
      priority: "protect",
      category: "growth",
      pillar: "Operations & Seasonality",
      title: `Align staffing for ${peakDay.label} peaks (${ratio.toFixed(1)}× ${quietDay.label}) & stock ahead of season`,
      impactLabel: bestMonths.length ? `Peak season: ${bestMonths.map((m) => m.label).join(", ")}` : `${fmtRs(rhythm.avgDailySales)}/day pace`,
      impactValue: null,
      impactKind: "revenue",
      metric: `${peakDay.short} avg ${fmtRs(peakDay.avgSales)} vs ${quietDay.short} ${fmtRs(quietDay.avgSales)}`,
      diagnosis: `${peakDay.label} averages ${fmtRs(peakDay.avgSales)} (${Math.round(peakDay.avgBills)} bills) compared to ${quietDay.label}'s ${fmtRs(quietDay.avgSales)}. Using quiet days for proactive dealer outreach and stock staging smooths cash flow and counter speed.`,
      actions: [
        `Schedule slipping-customer calls, statement follow-ups, and shelf restocking on ${quietDay.label}s.`,
        `Pre-stage top Class A bags and counter packs the evening before ${peakDay.label} to prevent queue bottlenecks.`,
        bestMonths.length
          ? `Lock in supplier allocations 30–45 days ahead of peak seasonal months (${bestMonths.map((m) => m.label).join(", ")}).`
          : "Track monthly demand across Yala and Maha seasons to time bulk supplier purchases.",
      ],
      href: "#seasons",
      ctaLabel: "View Seasons & Rhythm",
    });
  }

  // Sort strategies: critical -> high -> opportunity -> protect, then by LKR impact desc
  const priOrder: Record<StrategyPriority, number> = { critical: 0, high: 1, opportunity: 2, protect: 3 };
  strategies.sort((a, b) => priOrder[a.priority] - priOrder[b.priority] || (b.impactValue ?? 0) - (a.impactValue ?? 0));

  // ---------- per-chapter specialist takeaways ----------
  const takeaways = {
    products:
      lowMarginStars.length > 0
        ? `Your top ${abcSummary[0].items} Class A products drive ${abcSummary[0].share.toFixed(0)}% of sales at ${abcSummary[0].marginPct.toFixed(1)}% margin, but ${lowMarginStars.length} earn under 8%. Protecting price integrity on those Class A leaders and cross-selling high-margin B/C items is your fastest profit lever.`
        : `Healthy Pareto shape: ${abcSummary[0].items} Class A products generate ${abcSummary[0].share.toFixed(0)}% of sales at a solid ${abcSummary[0].marginPct.toFixed(1)}% margin. Keep 100% stock availability on Class A while expanding distribution of your 20%+ margin B/C winners.`,
    suppliers:
      suppliers.length >= 2
        ? `Top 2 suppliers (${suppliers[0].name} & ${suppliers[1].name}) represent ${supplierTop2Share.toFixed(0)}% of sales. Use your volume share to negotiate better rebates or credit terms, and watch any "Capital Heavy" supplier holding >4.5 months of slow stock.`
        : "Track supplier GMROI and stock cover quarterly so capital flows to brands that turn quickly with strong gross margin.",
    discounts:
      generous.length > 0
        ? `${fmtRs(cur.disc)} (${cur.discPct.toFixed(1)}% of list) was discounted — every 1% saved adds ${fmtRs(discTrimProfit)} straight to gross profit. Start by reviewing the ${generous.length} low-volume account${generous.length === 1 ? "" : "s"} flagged "generous for volume".`
        : `Discounts averaged ${cur.discPct.toFixed(1)}% of list value (dealers ${cur.dealerDiscPct.toFixed(1)}%, counter ${cur.counterDiscPct.toFixed(1)}%). Keep heavy >20% discounts tightly tied to bulk order thresholds or cash settlement.`,
    customers:
      slipSeg.count > 0
        ? `Top 10 accounts contribute ${concentration.top10Share.toFixed(0)}% of period revenue while ${slipSeg.count} established buyers (${fmtRs(slipSeg.sales365)}/yr) have gone silent for 2–6 months. Prioritise personal outreach to the top slipping buyers this week.`
        : `Strong customer retention with zero high-value buyers slipping past 60 days. Focus on converting new buyers and walk-in repeaters into loyal named accounts to lower top-10 concentration (${concentration.top10Share.toFixed(0)}%).`,
    owed:
      buckets[3] > 0.5
        ? `${fmtRs(buckets[3])} (${over90Share.toFixed(0)}% of receivables) is overdue past 90 days. Enforcing COD on >90d delinquent accounts and collecting even half injects ${fmtRs(overdueCashUnlock)} directly into operating cash.`
        : `Clean receivables book with ${dso !== null ? `${Math.round(dso)}-day DSO` : "minimal aging risk"}. Keep strict 30-day reminders so current invoices never roll into the 61–90+ day buckets.`,
    stock:
      deadState.value + overState.value > 0
        ? `${fmtRs(deadState.value + overState.value)} (${(deadStockShare + overStockShare).toFixed(0)}% of stock value) is tied up in dead or 6+ month overstock${gmroi !== null ? `, yielding ${gmroi.toFixed(2)}× GMROI` : ""}. Reallocate clearance cash toward the ${reorderList.length} fast movers running low.`
        : `Efficient shelf balance with ${healthyStockShare.toFixed(0)}% of inventory in the healthy cover band${gmroi !== null ? ` (${gmroi.toFixed(2)}× GMROI)` : ""}. Stay proactive on the Reorder Now list to avoid missed sales.`,
    seasons:
      bestMonths.length > 0
        ? `Historical demand peaks in ${bestMonths.map((m) => m.label).join(", ")}${yoy !== null && sameMonthsPrev > 0 ? `, with this FY tracking ${Math.abs(yoy).toFixed(1)}% ${yoy >= 0 ? "ahead of" : "behind"} last year` : ""}. Plan supplier credit lines and Class A buffer stock 30–45 days before those peak months.`
        : "As multi-year BUSY history accumulates, use seasonal curves to pre-position agro-inputs ahead of Sri Lanka's Yala and Maha planting cycles.",
  };

  // ---------- findings ----------
  const findings: Finding[] = [];
  if (salesChange !== null && Math.abs(salesChange) >= 3)
    findings.push({ tone: salesChange > 0 ? "good" : "watch", text: `Net sales ${salesChange > 0 ? "rose" : "fell"} ${Math.abs(salesChange).toFixed(1)}% against the same length of time before.`, href: "#summary" });
  if (products.length >= 10)
    findings.push({ tone: "good", text: `${n(abcSummary[0].items, "product", "products")} (${abcSummary[0].itemShare.toFixed(0)}% of those sold) bring in ${abcSummary[0].share.toFixed(0)}% of sales: never let these run out.`, href: "#products" });
  if (lowMarginStars.length) findings.push({ tone: "act", text: `${lowMarginStars.length === 1 ? "One best seller earns" : `${lowMarginStars.length} of the best sellers earn`} under 8% margin, led by ${lowMarginStars[0].name}. Check the price and discount.`, href: "#products" });
  if (prev.dealerDiscPct && Math.abs(discMove) >= 0.5)
    findings.push({ tone: discMove > 0 ? "act" : "good", text: `Dealer discount averaged ${cur.dealerDiscPct.toFixed(1)}%, ${Math.abs(discMove).toFixed(1)} points ${discMove > 0 ? "more" : "less"} than before.`, href: "#discounts" });
  if (generous.length) findings.push({ tone: "watch", text: `${n(generous.length, "customer gets", "customers get")} above-average discounts while buying less than most, e.g. ${generous[0].name}.`, href: "#discounts" });
  if (slipSeg && slipSeg.count) findings.push({ tone: "act", text: `${n(slipSeg.count, "good customer has", "good customers have")} not bought for 2 to 6 months. Call ${slipping[0]?.name ?? "them"} first.`, href: "#customers" });
  if (buckets[3] > 0.5) findings.push({ tone: "act", text: `${buckets[3] >= 1e6 ? (buckets[3] / 1e6).toFixed(1) + "M" : Math.round(buckets[3]).toLocaleString("en-LK")} is owed for more than 90 days by ${n(over90Count, "customer", "customers")}.`, href: "#owed" });
  if (dso !== null) findings.push({ tone: dso > 60 ? "act" : dso > 30 ? "watch" : "good", text: `Customers take about ${Math.round(dso)} days to pay on average.`, href: "#owed" });
  if (deadState.value > 0) findings.push({ tone: "watch", text: `${deadState.value >= 1e6 ? (deadState.value / 1e6).toFixed(1) + "M" : Math.round(deadState.value).toLocaleString("en-LK")} is tied up in ${n(deadState.count, "item that has", "items that have")} not sold for over ${opts.slowDays} days.`, href: "#stock" });
  const low = stockStates.filter((s) => s.key === "low" || s.key === "out").reduce((s, x) => s + x.count, 0);
  if (low) findings.push({ tone: "act", text: `${n(low, "item that sells is", "items that sell are")} out of stock or under ${opts.restockDays} days of cover.`, href: "#stock" });
  if (yoy !== null && sameMonthsPrev > 0) findings.push({ tone: yoy >= 0 ? "good" : "watch", text: `This financial year so far is ${Math.abs(yoy).toFixed(1)}% ${yoy >= 0 ? "ahead of" : "behind"} the same months last year.`, href: "#seasons" });

  return {
    asOf: raw.asOf,
    periodDays,
    cur,
    prev,
    channels,
    rhythm,
    returns,
    capital,
    health,
    levers,
    totalProfitUpside,
    totalCashUnlock,
    strategies,
    takeaways,
    products,
    productCount: products.length,
    costCheckCount,
    abcSummary,
    curve,
    top20Share,
    lowMarginStars,
    pushThese,
    suppliers,
    supplierTop2Share,
    discTrend,
    discBands,
    deepDiscountShare,
    deepDiscountValue,
    discCustomers,
    segments,
    slipping,
    quietBig,
    best,
    concentration,
    owed: { total: owedTotal, buckets, dso, chase, over90Count, over90Share, debtors: raw.debtors.length },
    stock: { value: stockValue, states: stockStates, deadList, overList, reorderList },
    seasons: { fyLabel, months: fyMonths, sameMonthsCur, sameMonthsPrev, yoy, bestMonths },
    findings,
  };
}

function intSimple(v: number): string {
  return Math.round(v).toLocaleString("en-LK");
}

export type Analysis = ReturnType<typeof buildAnalysis>;
