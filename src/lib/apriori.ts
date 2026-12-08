/**
 * Pure Apriori Algorithm implementation for Market Basket Analysis (Association Rule Mining).
 *
 * Implements multi-pass Apriori (L1 -> C2 -> L2 -> C3 -> L3 with downward-closure subset pruning)
 * and computes exact Support, Confidence, Lift, Leverage, and Conviction metrics for every rule.
 *
 * Pure TypeScript (no server-only/Node imports) so it is fast, deterministic, and directly testable.
 */

export interface BasketItemMeta {
  code: number;
  name: string;
  unit: string | null;
  bills: number;
  sales: number;
}

export interface BasketTransaction {
  vchCode: number;
  items: number[];
  amount: number;
}

export interface AprioriOptions {
  /** Minimum support fraction (0..1), e.g. 0.005 = 0.5% of all sales invoices. */
  minSupport?: number;
  /** Hard minimum invoice co-occurrence floor regardless of small period size (default 3). */
  minCount?: number;
  /** Minimum rule confidence fraction (0..1), e.g. 0.20 = 20%. */
  minConfidence?: number;
  /** Minimum rule lift (default 1.2 — strictly stronger than random independence). */
  minLift?: number;
  /** Maximum itemset length to mine: 2 (pairs) or 3 (pairs + triplets). Default 3. */
  maxItemsetSize?: 2 | 3;
  /** Cap frequent L1 items to keep worst-case C3 combinatorics sub-50ms. Default 200. */
  maxL1Items?: number;
  /** Maximum rules returned after sorting. Default 80. */
  maxRules?: number;
}

export interface FrequentItemset {
  items: { code: number; name: string; unit: string | null }[];
  count: number;
  support: number;
  avgBasketAmount: number;
}

export interface AssociationRule {
  id: string;
  antecedent: { code: number; name: string; unit: string | null }[];
  consequent: { code: number; name: string; unit: string | null }[];
  /** Number of invoices containing antecedent ∪ consequent. */
  count: number;
  /** Number of invoices containing antecedent. */
  antecedentCount: number;
  /** Number of invoices containing consequent. */
  consequentCount: number;
  /** P(A ∪ B) = count / totalTransactions */
  support: number;
  /** P(B | A) = count(A ∪ B) / count(A) */
  confidence: number;
  /** Confidence / P(B) — > 1 means genuine positive purchase affinity */
  lift: number;
  /** P(A ∪ B) - P(A) * P(B) */
  leverage: number;
  /** (1 - P(B)) / (1 - Confidence), capped at 99.9 when Confidence = 100% */
  conviction: number;
  /** Average total bill amount across invoices that included this combo. */
  avgBasketAmount: number;
  /** Human-readable merchandising strength bucket. */
  strength: "strong" | "moderate" | "mild";
}

export interface BasketSizeBucket {
  label: string;
  bills: number;
  sharePct: number;
}

export interface AprioriResult {
  totalTransactions: number;
  multiItemTransactions: number;
  multiItemPct: number;
  avgItemsPerBill: number;
  maxBasketSize: number;
  basketSizes: BasketSizeBucket[];
  params: {
    minSupport: number;
    minCount: number;
    minConfidence: number;
    minLift: number;
    maxItemsetSize: 2 | 3;
  };
  stats: {
    l1Count: number;
    l2Count: number;
    l3Count: number;
    rulesGenerated: number;
    executionMs: number;
  };
  frequentPairs: FrequentItemset[];
  frequentTriplets: FrequentItemset[];
  rules: AssociationRule[];
  /** Distinct products appearing as rule antecedents (for the interactive Recommender). */
  recommendableItems: { code: number; name: string; unit: string | null; ruleCount: number; topLift: number }[];
}

const pairKey = (a: number, b: number) => `${a}:${b}`;
const tripleKey = (a: number, b: number, c: number) => `${a}:${b}:${c}`;

export function runApriori(
  transactions: BasketTransaction[],
  totalTransactionsInput: number,
  catalog: Map<number, BasketItemMeta>,
  opts: AprioriOptions = {},
  basketSizeCounts?: { one: number; two: number; threeFour: number; fivePlus: number; totalLines: number; maxSize: number },
): AprioriResult {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();

  const minSupport = Math.max(0.0005, Math.min(0.5, opts.minSupport ?? 0.004));
  const minConfidence = Math.max(0.05, Math.min(1, opts.minConfidence ?? 0.2));
  const minLift = Math.max(0.5, Math.min(50, opts.minLift ?? 1.2));
  const maxItemsetSize: 2 | 3 = opts.maxItemsetSize === 2 ? 2 : 3;
  const maxL1Items = Math.max(20, Math.min(400, opts.maxL1Items ?? 200));
  const maxRules = Math.max(10, Math.min(200, opts.maxRules ?? 80));

  const totalTx = Math.max(totalTransactionsInput, transactions.length);
  const minCount = Math.max(opts.minCount ?? 3, Math.ceil(totalTx * minSupport));

  // Deduplicate & sort item codes inside every multi-item transaction.
  const cleanMulti: { items: number[]; amount: number }[] = [];
  let sumLines = 0;
  let maxSize = basketSizeCounts?.maxSize ?? 0;

  for (const tx of transactions) {
    const uniq = Array.from(new Set(tx.items)).sort((a, b) => a - b);
    sumLines += uniq.length;
    if (uniq.length > maxSize) maxSize = uniq.length;
    if (uniq.length >= 2) {
      cleanMulti.push({ items: uniq, amount: tx.amount });
    }
  }

  const multiCount = cleanMulti.length;
  const singleBills = basketSizeCounts ? basketSizeCounts.one : Math.max(0, totalTx - multiCount);
  let twoBills = basketSizeCounts ? basketSizeCounts.two : 0;
  let threeFourBills = basketSizeCounts ? basketSizeCounts.threeFour : 0;
  let fivePlusBills = basketSizeCounts ? basketSizeCounts.fivePlus : 0;
  if (!basketSizeCounts) {
    for (const tx of cleanMulti) {
      if (tx.items.length === 2) twoBills += 1;
      else if (tx.items.length <= 4) threeFourBills += 1;
      else fivePlusBills += 1;
    }
  }

  const denom = Math.max(1, totalTx);
  const basketSizes: BasketSizeBucket[] = [
    { label: "1 item", bills: singleBills, sharePct: (singleBills / denom) * 100 },
    { label: "2 items", bills: twoBills, sharePct: (twoBills / denom) * 100 },
    { label: "3–4 items", bills: threeFourBills, sharePct: (threeFourBills / denom) * 100 },
    { label: "5+ items", bills: fivePlusBills, sharePct: (fivePlusBills / denom) * 100 },
  ];

  const totalLines = basketSizeCounts ? basketSizeCounts.totalLines : sumLines + singleBills;
  const avgItemsPerBill = totalTx > 0 ? Math.round((totalLines / totalTx) * 100) / 100 : 0;

  // Empty / tiny period guard
  if (totalTx === 0 || cleanMulti.length === 0) {
    return {
      totalTransactions: totalTx,
      multiItemTransactions: 0,
      multiItemPct: 0,
      avgItemsPerBill,
      maxBasketSize: maxSize,
      basketSizes,
      params: { minSupport, minCount, minConfidence, minLift, maxItemsetSize },
      stats: { l1Count: 0, l2Count: 0, l3Count: 0, rulesGenerated: 0, executionMs: 0 },
      frequentPairs: [],
      frequentTriplets: [],
      rules: [],
      recommendableItems: [],
    };
  }

  // ---------- PASS 1: L1 Frequent 1-Itemsets ----------
  // Use true total bill count per item from `catalog` (includes 1-item bills!) when available;
  // otherwise count directly across transactions.
  const itemCounts = new Map<number, number>();
  for (const [code, meta] of catalog) {
    if (meta.bills > 0) itemCounts.set(code, meta.bills);
  }
  if (itemCounts.size === 0) {
    for (const tx of transactions) {
      const uniq = new Set(tx.items);
      for (const c of uniq) itemCounts.set(c, (itemCounts.get(c) ?? 0) + 1);
    }
  }

  // Also count how often each item appears in multi-item baskets (only items appearing >= minCount
  // in multi-item baskets can EVER be part of a frequent pair/triplet — exact Apriori pruning!).
  const multiItemFreq = new Map<number, number>();
  for (const tx of cleanMulti) {
    for (const c of tx.items) {
      multiItemFreq.set(c, (multiItemFreq.get(c) ?? 0) + 1);
    }
  }

  const l1Candidates = [...multiItemFreq.entries()]
    .filter(([, cnt]) => cnt >= minCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxL1Items);
  const l1Set = new Set(l1Candidates.map(([code]) => code));

  // Prune each multi-item transaction down to L1 items only (sorted ascending).
  const prunedTxs: { items: number[]; amount: number }[] = [];
  for (const tx of cleanMulti) {
    const kept = tx.items.filter((c) => l1Set.has(c));
    if (kept.length >= 2) prunedTxs.push({ items: kept, amount: tx.amount });
  }

  // ---------- PASS 2: C2 -> L2 Frequent 2-Itemsets ----------
  const pairStats = new Map<string, { a: number; b: number; count: number; sumAmt: number }>();
  for (const tx of prunedTxs) {
    const arr = tx.items;
    const len = arr.length;
    for (let i = 0; i < len - 1; i++) {
      const a = arr[i];
      for (let j = i + 1; j < len; j++) {
        const b = arr[j];
        const k = pairKey(a, b);
        const rec = pairStats.get(k);
        if (rec) {
          rec.count += 1;
          rec.sumAmt += tx.amount;
        } else {
          pairStats.set(k, { a, b, count: 1, sumAmt: tx.amount });
        }
      }
    }
  }

  const l2Map = new Map<string, { a: number; b: number; count: number; sumAmt: number }>();
  for (const [k, rec] of pairStats) {
    if (rec.count >= minCount) l2Map.set(k, rec);
  }

  // ---------- PASS 3: Apriori Self-Join + Downward-Closure Subset Pruning (C3 -> L3) ----------
  const l3Map = new Map<string, { a: number; b: number; c: number; count: number; sumAmt: number }>();

  if (maxItemsetSize === 3 && l2Map.size >= 3) {
    // Group L2 pairs by prefix `a` to generate candidate 3-itemsets (a, b, c) where (a,b) ∈ L2, (a,c) ∈ L2, AND (b,c) ∈ L2.
    const byFirst = new Map<number, number[]>();
    for (const rec of l2Map.values()) {
      let arr = byFirst.get(rec.a);
      if (!arr) {
        arr = [];
        byFirst.set(rec.a, arr);
      }
      arr.push(rec.b);
    }

    const c3Set = new Map<string, { a: number; b: number; c: number; count: number; sumAmt: number }>();
    for (const [a, seconds] of byFirst) {
      if (seconds.length < 2) continue;
      seconds.sort((x, y) => x - y);
      for (let i = 0; i < seconds.length - 1; i++) {
        const b = seconds[i];
        for (let j = i + 1; j < seconds.length; j++) {
          const c = seconds[j];
          // Apriori downward-closure property: all 2-subsets must be frequent!
          if (!l2Map.has(pairKey(b, c))) continue;
          c3Set.set(tripleKey(a, b, c), { a, b, c, count: 0, sumAmt: 0 });
        }
      }
    }

    if (c3Set.size > 0) {
      for (const tx of prunedTxs) {
        const arr = tx.items;
        const len = arr.length;
        if (len < 3) continue;
        for (let i = 0; i < len - 2; i++) {
          const a = arr[i];
          if (!byFirst.has(a)) continue;
          for (let j = i + 1; j < len - 1; j++) {
            const b = arr[j];
            if (!l2Map.has(pairKey(a, b))) continue;
            for (let k = j + 1; k < len; k++) {
              const rec = c3Set.get(tripleKey(a, b, arr[k]));
              if (rec) {
                rec.count += 1;
                rec.sumAmt += tx.amount;
              }
            }
          }
        }
      }
      for (const [k, rec] of c3Set) {
        if (rec.count >= minCount) l3Map.set(k, rec);
      }
    }
  }

  const metaOf = (code: number) => {
    const m = catalog.get(code);
    return { code, name: m?.name ?? `Item #${code}`, unit: m?.unit ?? null };
  };

  const countOfSingle = (code: number) => Math.max(1, itemCounts.get(code) ?? multiItemFreq.get(code) ?? 1);

  // ---------- ASSOCIATION RULE GENERATION ----------
  const rules: AssociationRule[] = [];

  const pushRule = (
    antCodes: number[],
    conCodes: number[],
    bothCount: number,
    antCount: number,
    conCount: number,
    sumAmt: number,
  ) => {
    if (antCount <= 0 || conCount <= 0) return;
    const support = bothCount / totalTx;
    const confidence = bothCount / antCount;
    const pCon = conCount / totalTx;
    const pAnt = antCount / totalTx;
    const lift = pCon > 0 ? confidence / pCon : 0;
    if (confidence < minConfidence || lift < minLift) return;

    const leverage = support - pAnt * pCon;
    const rawConviction = confidence >= 0.9999 ? 99.9 : (1 - pCon) / Math.max(0.0001, 1 - confidence);
    const conviction = Math.min(99.9, Math.round(rawConviction * 100) / 100);
    const strength: AssociationRule["strength"] =
      lift >= 2.5 && confidence >= 0.35 ? "strong" : lift >= 1.5 ? "moderate" : "mild";

    rules.push({
      id: `${antCodes.join("+")}=>${conCodes.join("+")}`,
      antecedent: antCodes.map(metaOf),
      consequent: conCodes.map(metaOf),
      count: bothCount,
      antecedentCount: antCount,
      consequentCount: conCount,
      support,
      confidence,
      lift,
      leverage,
      conviction,
      avgBasketAmount: bothCount > 0 ? sumAmt / bothCount : 0,
      strength,
    });
  };

  // 1-to-1 rules from L2
  for (const rec of l2Map.values()) {
    const ca = countOfSingle(rec.a);
    const cb = countOfSingle(rec.b);
    pushRule([rec.a], [rec.b], rec.count, ca, cb, rec.sumAmt);
    pushRule([rec.b], [rec.a], rec.count, cb, ca, rec.sumAmt);
  }

  // 2-to-1 combo rules from L3 ({A, B} -> C)
  for (const rec of l3Map.values()) {
    const cab = l2Map.get(pairKey(rec.a, rec.b))?.count ?? 0;
    const cac = l2Map.get(pairKey(rec.a, rec.c))?.count ?? 0;
    const cbc = l2Map.get(pairKey(rec.b, rec.c))?.count ?? 0;
    pushRule([rec.a, rec.b], [rec.c], rec.count, cab, countOfSingle(rec.c), rec.sumAmt);
    pushRule([rec.a, rec.c], [rec.b], rec.count, cac, countOfSingle(rec.b), rec.sumAmt);
    pushRule([rec.b, rec.c], [rec.a], rec.count, cbc, countOfSingle(rec.a), rec.sumAmt);
  }

  // Sort by balanced relevance: strong lift weighted by log co-occurrence so 1-off flukes never outrank proven cross-sells.
  rules.sort((a, b) => {
    const scoreA = a.lift * Math.log2(a.count + 2) * (0.5 + a.confidence);
    const scoreB = b.lift * Math.log2(b.count + 2) * (0.5 + b.confidence);
    return scoreB - scoreA;
  });

  const totalRulesGenerated = rules.length;
  const topRules = rules.slice(0, maxRules);

  const frequentPairs: FrequentItemset[] = [...l2Map.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 24)
    .map((r) => ({
      items: [metaOf(r.a), metaOf(r.b)],
      count: r.count,
      support: r.count / totalTx,
      avgBasketAmount: r.count > 0 ? r.sumAmt / r.count : 0,
    }));

  const frequentTriplets: FrequentItemset[] = [...l3Map.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 15)
    .map((r) => ({
      items: [metaOf(r.a), metaOf(r.b), metaOf(r.c)],
      count: r.count,
      support: r.count / totalTx,
      avgBasketAmount: r.count > 0 ? r.sumAmt / r.count : 0,
    }));

  // Index recommendable single items from all mined rules (even beyond topRules cap) for instant product recommender
  const recMap = new Map<number, { code: number; name: string; unit: string | null; ruleCount: number; topLift: number }>();
  for (const r of topRules) {
    for (const ant of r.antecedent) {
      const prev = recMap.get(ant.code);
      if (prev) {
        prev.ruleCount += 1;
        if (r.lift > prev.topLift) prev.topLift = r.lift;
      } else {
        recMap.set(ant.code, { ...ant, ruleCount: 1, topLift: r.lift });
      }
    }
  }
  const recommendableItems = [...recMap.values()].sort((a, b) => b.ruleCount - a.ruleCount || b.topLift - a.topLift);

  const elapsed = Math.round(((typeof performance !== "undefined" ? performance.now() : Date.now()) - t0) * 10) / 10;

  return {
    totalTransactions: totalTx,
    multiItemTransactions: multiCount,
    multiItemPct: totalTx > 0 ? (multiCount / totalTx) * 100 : 0,
    avgItemsPerBill,
    maxBasketSize: maxSize,
    basketSizes,
    params: { minSupport, minCount, minConfidence, minLift, maxItemsetSize },
    stats: {
      l1Count: l1Set.size,
      l2Count: l2Map.size,
      l3Count: l3Map.size,
      rulesGenerated: totalRulesGenerated,
      executionMs: elapsed,
    },
    frequentPairs,
    frequentTriplets,
    rules: topRules,
    recommendableItems,
  };
}
