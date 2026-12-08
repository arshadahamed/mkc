import "server-only";
import { currentDatabase, engineFor, onQueryCacheChange, queryMany } from "@/lib/db";
import { VCH } from "@/lib/busy";
import { runApriori, type AprioriOptions, type AprioriResult, type BasketItemMeta, type BasketTransaction } from "@/lib/apriori";

export type BasketChannel = "all" | "dealer" | "counter";

interface CachedBasketSnapshot {
  at: number;
  totalBills: number;
  basketSizeCounts: { one: number; two: number; threeFour: number; fivePlus: number; totalLines: number; maxSize: number };
  catalog: Map<number, BasketItemMeta>;
  transactions: BasketTransaction[];
}

const basketCacheHolder = globalThis as unknown as { __mkcBasketCache?: Map<string, CachedBasketSnapshot> };
const basketCache = (basketCacheHolder.__mkcBasketCache ??= new Map());
onQueryCacheChange("marketBasket", () => basketCache.clear());

/**
 * Strictly read-only, SQL Server 2008 R2 & MySQL compatible query builder for
 * Apriori Market Basket Analysis.
 *
 * Returns 3 result sets in one cached round-trip:
 *  0. Basket size summary (total bills, 1-item, 2-item, 3-4 item, 5+ item counts, total distinct lines, max basket size)
 *  1. Item catalog frequency (true bill count across ALL bills, including single-item bills, for exact Support/Lift)
 *  2. Distinct (VchCode, MasterCode1, billAmount) pairs ONLY for multi-item invoices (>= 2 items) whose items
 *     appear in >= 2 bills (pushing Apriori L1 noise pruning into SQL so payload stays compact and fast!)
 */
export function buildMarketBasketSql(opts: { dealerSeries?: number[] | null; channel?: BasketChannel } = {}): string {
  const codes = (opts.dealerSeries ?? []).filter((n) => Number.isInteger(n) && n > 0);
  const dealerExpr = codes.length ? `s.Code IN (${codes.join(",")})` : `s.Name LIKE '%WHOLE%'`;
  const channel = opts.channel ?? "all";
  const channelJoin = channel === "all" ? "" : "LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode";
  const channelWhere =
    channel === "dealer" ? `AND (${dealerExpr})` : channel === "counter" ? `AND NOT (${dealerExpr})` : "";

  return `
-- 0. Basket size distribution across all sales invoices in the date range
WITH per_bill AS (
  SELECT l.VchCode AS vchCode, COUNT(DISTINCT l.MasterCode1) AS items
  FROM Tran2 l
  JOIN Tran1 t ON t.VchCode = l.VchCode
  ${channelJoin}
  WHERE l.RecType = 2 AND t.VchType = ${VCH.SALES} AND l.Value1 < 0
    AND t.Date >= CAST(@from AS datetime) AND t.Date <= CAST(@to AS datetime)
    ${channelWhere}
  GROUP BY l.VchCode
)
SELECT COUNT(*) AS totalBills,
       ISNULL(SUM(CASE WHEN items = 1 THEN 1 ELSE 0 END), 0) AS oneItem,
       ISNULL(SUM(CASE WHEN items = 2 THEN 1 ELSE 0 END), 0) AS twoItems,
       ISNULL(SUM(CASE WHEN items >= 3 AND items <= 4 THEN 1 ELSE 0 END), 0) AS threeFour,
       ISNULL(SUM(CASE WHEN items >= 5 THEN 1 ELSE 0 END), 0) AS fivePlus,
       ISNULL(SUM(items), 0) AS totalLines,
       ISNULL(MAX(items), 0) AS maxSize
FROM per_bill;

-- 1. True item bill frequency & metadata across ALL sales invoices in the period
SELECT l.MasterCode1 AS code,
       i.Name AS name,
       u.Name AS unit,
       COUNT(DISTINCT l.VchCode) AS bills,
       ISNULL(SUM(ABS(l.Value3)), 0) AS sales
FROM Tran2 l
JOIN Tran1 t ON t.VchCode = l.VchCode
JOIN Master1 i ON i.Code = l.MasterCode1 AND i.MasterType = 6
LEFT JOIN Master1 u ON u.Code = i.CM1
${channelJoin}
WHERE l.RecType = 2 AND t.VchType = ${VCH.SALES} AND l.Value1 < 0
  AND t.Date >= CAST(@from AS datetime) AND t.Date <= CAST(@to AS datetime)
  ${channelWhere}
GROUP BY l.MasterCode1, i.Name, u.Name;

-- 2. Distinct (VchCode, MasterCode1) lines for multi-item baskets (>= 2 distinct products)
WITH multi AS (
  SELECT l.VchCode AS vchCode, MAX(t.VchAmtBaseCur) AS amount
  FROM Tran2 l
  JOIN Tran1 t ON t.VchCode = l.VchCode
  ${channelJoin}
  WHERE l.RecType = 2 AND t.VchType = ${VCH.SALES} AND l.Value1 < 0
    AND t.Date >= CAST(@from AS datetime) AND t.Date <= CAST(@to AS datetime)
    ${channelWhere}
  GROUP BY l.VchCode
  HAVING COUNT(DISTINCT l.MasterCode1) >= 2
)
SELECT l.VchCode AS vchCode,
       l.MasterCode1 AS itemCode,
       m.amount AS amount
FROM Tran2 l
JOIN multi m ON m.vchCode = l.VchCode
WHERE l.RecType = 2 AND l.VchType = ${VCH.SALES} AND l.Value1 < 0
GROUP BY l.VchCode, l.MasterCode1, m.amount;
`;
}

export async function getMarketBasketAnalysis(
  from: string,
  to: string,
  opts: AprioriOptions & { dealerSeries?: number[] | null; channel?: BasketChannel } = {},
): Promise<AprioriResult & { channel: BasketChannel; from: string; to: string }> {
  const channel: BasketChannel =
    opts.channel === "dealer" || opts.channel === "counter" ? opts.channel : "all";
  const db = await currentDatabase();
  const engine = await engineFor(db);
  const seriesKey = (opts.dealerSeries ?? []).join(",");
  const cacheKey = `${engine}|${(db ?? "").toLowerCase()}|${from}|${to}|${channel}|${seriesKey}`;

  let snap = basketCache.get(cacheKey);
  if (!snap || Date.now() - snap.at > 5 * 60_000) {
    const sql = buildMarketBasketSql({ dealerSeries: opts.dealerSeries, channel });
    const [sizeRows, catalogRows, lineRows] = await queryMany(sql, { from, to });

    const sz = (sizeRows[0] ?? {}) as Record<string, number>;
    const totalBills = Number(sz.totalBills ?? 0);
    const basketSizeCounts = {
      one: Number(sz.oneItem ?? 0),
      two: Number(sz.twoItems ?? 0),
      threeFour: Number(sz.threeFour ?? 0),
      fivePlus: Number(sz.fivePlus ?? 0),
      totalLines: Number(sz.totalLines ?? 0),
      maxSize: Number(sz.maxSize ?? 0),
    };

    const catalog = new Map<number, BasketItemMeta>();
    for (const r of catalogRows) {
      const code = Number(r.code);
      catalog.set(code, {
        code,
        name: String(r.name ?? "").trim() || `Item #${code}`,
        unit: r.unit ? String(r.unit).trim() : null,
        bills: Number(r.bills ?? 0),
        sales: Number(r.sales ?? 0),
      });
    }

    const byBill = new Map<number, BasketTransaction>();
    for (const r of lineRows) {
      const vchCode = Number(r.vchCode);
      const itemCode = Number(r.itemCode);
      let tx = byBill.get(vchCode);
      if (!tx) {
        tx = { vchCode, items: [], amount: Number(r.amount ?? 0) };
        byBill.set(vchCode, tx);
      }
      tx.items.push(itemCode);
    }

    snap = {
      at: Date.now(),
      totalBills,
      basketSizeCounts,
      catalog,
      transactions: [...byBill.values()],
    };
    basketCache.set(cacheKey, snap);
    while (basketCache.size > 8) {
      basketCache.delete(basketCache.keys().next().value!);
    }
  }

  const result = runApriori(snap.transactions, snap.totalBills, snap.catalog, opts, snap.basketSizeCounts);
  return { ...result, channel, from, to };
}
