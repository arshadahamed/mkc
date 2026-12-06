import "server-only";
import type { RawAnalysis } from "@/lib/queries/analysis";

/*
 * Turns the Analysis sums into decisions. Every rule is written out here in plain arithmetic:
 *  - ABC: products sorted by sales; A = the ones that make the first 80 % of sales, B = the next 15 %, C = the rest.
 *  - Margin = net sales minus cost, over the lines that can be costed (cost from this year's purchase bills).
 *  - Customer groups (last 365 days, as of the latest day in BUSY): see segmentOf().
 *  - Stock health: days of cover = stock ÷ average daily sales over the last 90 days.
 */

export type Abc = "A" | "B" | "C";
export type Segment = "best" | "loyal" | "new" | "slipping" | "quiet" | "occasional";
export type StockState = "dead" | "over" | "healthy" | "low" | "out";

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

const pct = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0);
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

export function buildAnalysis(raw: RawAnalysis, opts: { restockDays: number; slowDays: number }) {
  const asOfMs = Date.parse(`${raw.asOf}T00:00:00Z`);
  const daysSince = (d: Date | string | null) => (d ? Math.max(0, Math.round((asOfMs - new Date(d).getTime()) / 86_400_000)) : null);

  // ---------- summary ----------
  const head = (k: "cur" | "prev") => raw.head.find((h) => h.k === k) ?? { sales: 0, returns: 0, bills: 0, customers: 0 };
  const line = (k: "cur" | "prev") =>
    raw.lines.find((l) => l.k === k) ?? { list: 0, disc: 0, net: 0, costedNet: 0, cost: 0, dealerList: 0, dealerDisc: 0, counterList: 0, counterDisc: 0 };
  const period = (k: "cur" | "prev") => {
    const h = head(k);
    const l = line(k);
    const margin = l.costedNet - l.cost;
    return {
      sales: h.sales,
      returns: h.returns,
      net: h.sales - h.returns,
      bills: h.bills,
      customers: h.customers,
      avgBill: h.bills ? h.sales / h.bills : 0,
      list: l.list,
      disc: l.disc,
      discPct: pct(l.disc, l.list),
      dealerDiscPct: pct(l.dealerDisc, l.dealerList),
      counterDiscPct: pct(l.counterDisc, l.counterList),
      margin,
      marginPct: pct(margin, l.costedNet),
      costedShare: pct(l.costedNet, l.net),
    };
  };
  const cur = period("cur");
  const prev = period("prev");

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
    const n = Math.max(1, Math.round(products.length * 0.2));
    return pct(products.slice(0, n).reduce((s, p) => s + Math.max(0, p.net), 0), totalNet);
  })();
  const lowMarginStars = products.filter((p) => p.abc === "A" && p.marginPct !== null && p.marginPct < 8).slice(0, 8);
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
    .map((s) => ({ ...s, share: pct(s.net, totalNet), marginPct: s.costedNet ? pct(s.margin, s.costedNet) : null }))
    .sort((a, b) => b.net - a.net);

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
    return { key: k, ...SEGMENTS[k], count: rows.length, share: pct(rows.reduce((s, c) => s + c.sales365, 0), sales365All) };
  });
  const listOf = (k: Segment, by: (c: (typeof withSeg)[number]) => number, n = 10) =>
    withSeg
      .filter((c) => c.segment === k)
      .sort((a, b) => by(b) - by(a))
      .slice(0, n);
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

  // ---------- findings ----------
  const findings: Finding[] = [];
  const change = (a: number, b: number) => (b ? ((a - b) / Math.abs(b)) * 100 : null);
  const salesChange = change(cur.net, prev.net);
  if (salesChange !== null && Math.abs(salesChange) >= 3)
    findings.push({ tone: salesChange > 0 ? "good" : "watch", text: `Net sales ${salesChange > 0 ? "rose" : "fell"} ${Math.abs(salesChange).toFixed(1)}% against the same length of time before.`, href: "#summary" });
  if (products.length >= 10)
    findings.push({ tone: "good", text: `${n(abcSummary[0].items, "product", "products")} (${abcSummary[0].itemShare.toFixed(0)}% of those sold) bring in ${abcSummary[0].share.toFixed(0)}% of sales: never let these run out.`, href: "#products" });
  if (lowMarginStars.length) findings.push({ tone: "act", text: `${lowMarginStars.length === 1 ? "One best seller earns" : `${lowMarginStars.length} of the best sellers earn`} under 8% margin, led by ${lowMarginStars[0].name}. Check the price and discount.`, href: "#products" });
  const discMove = cur.dealerDiscPct - prev.dealerDiscPct;
  if (prev.dealerDiscPct && Math.abs(discMove) >= 0.5)
    findings.push({ tone: discMove > 0 ? "act" : "good", text: `Dealer discount averaged ${cur.dealerDiscPct.toFixed(1)}%, ${Math.abs(discMove).toFixed(1)} points ${discMove > 0 ? "more" : "less"} than before.`, href: "#discounts" });
  const generous = discCustomers.filter((c) => c.generous);
  if (generous.length) findings.push({ tone: "watch", text: `${n(generous.length, "customer gets", "customers get")} above-average discounts while buying less than most, e.g. ${generous[0].name}.`, href: "#discounts" });
  const slipSeg = segments.find((s) => s.key === "slipping");
  if (slipSeg && slipSeg.count) findings.push({ tone: "act", text: `${n(slipSeg.count, "good customer has", "good customers have")} not bought for 2 to 6 months. Call ${slipping[0]?.name ?? "them"} first.`, href: "#customers" });
  if (buckets[3] > 0.5) findings.push({ tone: "act", text: `${buckets[3] >= 1e6 ? (buckets[3] / 1e6).toFixed(1) + "M" : Math.round(buckets[3]).toLocaleString("en-LK")} is owed for more than 90 days by ${n(over90Count, "customer", "customers")}.`, href: "#owed" });
  if (dso !== null) findings.push({ tone: dso > 60 ? "act" : dso > 30 ? "watch" : "good", text: `Customers take about ${Math.round(dso)} days to pay on average.`, href: "#owed" });
  const dead = stockStates.find((s) => s.key === "dead");
  if (dead && dead.value > 0) findings.push({ tone: "watch", text: `${dead.value >= 1e6 ? (dead.value / 1e6).toFixed(1) + "M" : Math.round(dead.value).toLocaleString("en-LK")} is tied up in ${n(dead.count, "item that has", "items that have")} not sold for over ${opts.slowDays} days.`, href: "#stock" });
  const low = stockStates.filter((s) => s.key === "low" || s.key === "out").reduce((s, x) => s + x.count, 0);
  if (low) findings.push({ tone: "act", text: `${n(low, "item that sells is", "items that sell are")} out of stock or under ${opts.restockDays} days of cover.`, href: "#stock" });
  const yoy = change(sameMonthsCur, sameMonthsPrev);
  if (yoy !== null && sameMonthsPrev > 0) findings.push({ tone: yoy >= 0 ? "good" : "watch", text: `This financial year so far is ${Math.abs(yoy).toFixed(1)}% ${yoy >= 0 ? "ahead of" : "behind"} the same months last year.`, href: "#seasons" });

  return {
    asOf: raw.asOf,
    cur,
    prev,
    products,
    productCount: products.length,
    costCheckCount,
    abcSummary,
    curve,
    top20Share,
    lowMarginStars,
    pushThese,
    suppliers,
    discTrend,
    discBands,
    discCustomers,
    segments,
    slipping,
    quietBig,
    best,
    concentration,
    owed: { total: owedTotal, buckets, dso, chase, over90Count, debtors: raw.debtors.length },
    stock: { value: stockValue, states: stockStates, deadList, overList, reorderList },
    seasons: { fyLabel, months: fyMonths, sameMonthsCur, sameMonthsPrev, yoy, bestMonths },
    findings,
  };
}

export type Analysis = ReturnType<typeof buildAnalysis>;
