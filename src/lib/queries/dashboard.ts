import "server-only";
import { queryMany } from "@/lib/db";

/** How the two "top 10" lists are ranked. Only these fixed ORDER BY clauses reach the query. */
export const ITEM_RANKS = { amount: "amount DESC, qty DESC", qty: "qty DESC, amount DESC" } as const;
export const CUSTOMER_RANKS = { amount: "amount DESC, bills DESC", bills: "bills DESC, amount DESC" } as const;
export type ItemRank = keyof typeof ITEM_RANKS;
export type CustomerRank = keyof typeof CUSTOMER_RANKS;

/** Trend buckets: one bar per day for short ranges, per week (from Monday) or per month for longer ones. */
export type Grain = "day" | "week" | "month";
export function grainFor(from: string, to: string): Grain {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  return days <= 45 ? "day" : days <= 180 ? "week" : "month";
}

interface PeriodHeader {
  sales: number;
  bills: number;
  salesReturns: number;
  purchases: number;
  purchaseReturns: number;
  receipts: number;
  customers: number;
  tradingDays: number;
}

interface PeriodLines {
  listValue: number;
  discount: number;
  dealerListValue: number;
  dealerDiscount: number;
  netValue: number;
  costedValue: number;
  cost: number;
  counterCostedValue: number;
  counterCost: number;
  dealerCostedValue: number;
  dealerCost: number;
  looseValue: number;
  dealerValue: number;
  lines: number;
}

export interface DashboardData {
  /** This period and the one just before it, of the same length. */
  cur: PeriodHeader & PeriodLines;
  prev: PeriodHeader & PeriodLines;
  prevFrom: string;
  prevTo: string;
  grain: Grain;
  trend: { bucket: string; counter: number; dealer: number; returns: number; bills: number }[];
  daily: { day: string; sales: number; returns: number; bills: number }[];
  /** 0 = Monday. */
  weekdays: { dow: number; avgSales: number; avgBills: number; days: number }[];
  bySeries: { series: string; dealer: number; bills: number; amount: number }[];
  restockDays: number;
  slowDays: number;
  topItems: { code: number; name: string; unit: string | null; qty: number; amount: number; costedAmount: number | null; cost: number | null }[];
  topCustomers: { code: number; name: string; bills: number; amount: number }[];
  payments: { cash: number; card: number; cheque: number; posTotal: number };
  stock: { items: number; negative: number; zero: number; stockValue: number; slowValue: number; slowItems: number };
  /** Owed by customers now, by age of the bills it comes from: 0 = up to 30 days, 1 = 31–60, 2 = 61–90, 3 = older. */
  ageing: { band: number; amount: number; customers: number }[];
  movers: { code: number; name: string; cur: number; prev: number; delta: number }[];
  restock: { code: number; name: string; unit: string | null; stock: number; qty30: number; amount30: number; daysLeft: number }[];
  quiet: { code: number; name: string; prev: number; prevBills: number; lastBill: Date | null; balance: number }[];
  newCustomers: number;
  belowCost: { code: number; name: string; unit: string | null; qty: number; sales: number; cost: number; loss: number; items: number; totalLoss: number }[];
  /**
   * Items whose stock in BUSY is off because of unit conversion: loose sales taken off stock at the wrong rate
   * (stockError = main units recorded minus what the item's conversion gives; negative means stock shows too low),
   * or a conversion below 1 (conv < 1, stockError null).
   */
  stockChecks: { code: number; name: string; unit: string | null; altUnit: string | null; conv: number; entered: number; recorded: number; stockError: number | null; errorValue: number | null }[];
  /** Latest date with vouchers in BUSY; restock and stock figures are "as of" this day. */
  asOf: string;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Main-unit quantity of a sales line `l` of item `i`, for costing. Loose lines are worked out from the quantity sold
 * and the item's own conversion, because BUSY's per-line conversion is wrong on some items (TSP GOOD EARTH 50KG:
 * 3,375 Kgs. recorded as 854 BAG instead of 67.5). Loose lines on items whose conversion is upside down (below 1)
 * give NULL, so they are left out of cost and margin rather than counted wrongly.
 */
const COST_QTY = `CASE WHEN l.CM3 <> 0 AND l.CM2 <> 0 AND l.CM3 <> l.CM2 THEN CASE WHEN i.D1 > 1 THEN ABS(l.D1) / i.D1 END ELSE -l.Value1 END`;

/**
 * Everything the dashboard shows, in one round trip.
 * Cost is each item's average purchase cost from this year's purchase bills (GRNs), falling back to its purchase
 * price in BUSY. Supplier rebates and credit notes are not on GRNs, so margins here are a floor, not the full picture.
 * Dealer sales are bills on the series chosen in Settings (by default any series named like "WHOLE");
 * everything else is counter sales.
 */
export async function getDashboard(
  from: string,
  to: string,
  rank: { items?: ItemRank; customers?: CustomerRank } = {},
  opts: { dealerSeries?: number[] | null; restockDays?: number; slowDays?: number } = {},
): Promise<DashboardData> {
  const grain = grainFor(from, to);
  // Series codes are integers from Settings, checked here, so they are safe to place in the SQL text.
  const codes = (opts.dealerSeries ?? []).filter((n) => Number.isInteger(n) && n > 0);
  const dealer = codes.length ? `s.Code IN (${codes.join(",")})` : `s.Name LIKE '%WHOLE%'`;
  const restockDays = Math.min(90, Math.max(1, Math.round(opts.restockDays ?? 10)));
  const slowDays = Math.min(730, Math.max(7, Math.round(opts.slowDays ?? 90)));
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  const prevTo = isoDay(new Date(Date.parse(from) - 86_400_000));
  const prevFrom = isoDay(new Date(Date.parse(from) - days * 86_400_000));

  const full = `
SET NOCOUNT ON;
DECLARE @f datetime = CAST(@from AS datetime), @t datetime = CAST(@to AS datetime);
DECLARE @pf datetime = CAST(@prevFrom AS datetime), @pt datetime = CAST(@prevTo AS datetime);
DECLARE @asof datetime = (SELECT MAX(Date) FROM Tran1 WHERE VchType <> 61);
DECLARE @pc TABLE (code int PRIMARY KEY, rate float);
INSERT @pc SELECT l.MasterCode1, SUM(ABS(l.Value3)) / NULLIF(SUM(l.Value1), 0)
  FROM Tran2 l
  WHERE l.RecType = 2 AND l.VchType = 2 AND l.Value1 > 0
    AND EXISTS (
      SELECT 1 FROM Tran2 s
      WHERE s.MasterCode1 = l.MasterCode1 AND s.RecType = 2 AND s.VchType = 9 AND s.Date BETWEEN @pf AND @t
    )
  GROUP BY l.MasterCode1;

-- 0. As-of day.
SELECT CONVERT(char(10), @asof, 23) AS asOf;

-- 1. Header figures per period.
SELECT CASE WHEN t.Date >= @f THEN 'cur' ELSE 'prev' END AS k,
  ISNULL(SUM(CASE WHEN t.VchType = 9  THEN t.VchAmtBaseCur END), 0) AS sales,
  ISNULL(SUM(CASE WHEN t.VchType = 9  THEN 1 END), 0)               AS bills,
  ISNULL(SUM(CASE WHEN t.VchType = 3  THEN t.VchAmtBaseCur END), 0) AS salesReturns,
  ISNULL(SUM(CASE WHEN t.VchType = 2  THEN t.VchAmtBaseCur END), 0) AS purchases,
  ISNULL(SUM(CASE WHEN t.VchType = 10 THEN t.VchAmtBaseCur END), 0) AS purchaseReturns,
  ISNULL(SUM(CASE WHEN t.VchType = 14 THEN t.VchAmtBaseCur END), 0) AS receipts,
  COUNT(DISTINCT CASE WHEN t.VchType = 9 AND a.ParentGrp NOT IN (111, 112) THEN t.MasterCode1 END) AS customers,
  COUNT(DISTINCT CASE WHEN t.VchType = 9 THEN t.Date END) AS tradingDays
FROM Tran1 t LEFT JOIN Master1 a ON a.Code = t.MasterCode1
WHERE t.Date BETWEEN @pf AND @t
GROUP BY CASE WHEN t.Date >= @f THEN 'cur' ELSE 'prev' END;

-- 2. Line figures per period: list value, discounts, cost, loose and dealer/counter split.
WITH x AS (
  SELECT CASE WHEN l.Date >= @f THEN 'cur' ELSE 'prev' END AS k, l.D4 * ABS(l.D1) AS list, l.D10 * ABS(l.D1) AS disc,
         -l.Value3 AS net, (${COST_QTY}) * COALESCE(pc.rate, NULLIF(i.D4, 0)) AS cost,
         CASE WHEN ${dealer} THEN 1 ELSE 0 END AS dealer,
         CASE WHEN l.CM3 <> 0 AND l.CM2 <> 0 AND l.CM3 <> l.CM2 THEN 1 ELSE 0 END AS loose
  FROM Tran2 l
  JOIN Master1 i ON i.Code = l.MasterCode1
  JOIN Tran1 h ON h.VchCode = l.VchCode
  LEFT JOIN Master1 s ON s.Code = h.VchSeriesCode
  LEFT JOIN @pc pc ON pc.code = l.MasterCode1
  WHERE l.RecType = 2 AND l.VchType = 9 AND l.Date BETWEEN @pf AND @t
)
SELECT k,
  ISNULL(SUM(list), 0) AS listValue, ISNULL(SUM(disc), 0) AS discount,
  ISNULL(SUM(CASE WHEN dealer = 1 THEN list END), 0) AS dealerListValue, ISNULL(SUM(CASE WHEN dealer = 1 THEN disc END), 0) AS dealerDiscount,
  ISNULL(SUM(net), 0) AS netValue,
  ISNULL(SUM(CASE WHEN cost IS NOT NULL THEN net END), 0) AS costedValue, ISNULL(SUM(cost), 0) AS cost,
  ISNULL(SUM(CASE WHEN cost IS NOT NULL AND dealer = 0 THEN net END), 0) AS counterCostedValue, ISNULL(SUM(CASE WHEN dealer = 0 THEN cost END), 0) AS counterCost,
  ISNULL(SUM(CASE WHEN cost IS NOT NULL AND dealer = 1 THEN net END), 0) AS dealerCostedValue, ISNULL(SUM(CASE WHEN dealer = 1 THEN cost END), 0) AS dealerCost,
  ISNULL(SUM(CASE WHEN loose = 1 THEN net END), 0) AS looseValue, ISNULL(SUM(CASE WHEN dealer = 1 THEN net END), 0) AS dealerValue,
  COUNT(*) AS lines
FROM x GROUP BY k;

-- 3. Trend: counter vs dealer sales and returns per bucket.
WITH b AS (
  SELECT CASE @grain
           WHEN 0 THEN t.Date
           WHEN 1 THEN DATEADD(day, -((DATEPART(weekday, t.Date) + @@DATEFIRST - 2) % 7), t.Date)
           ELSE CAST(CONVERT(char(7), t.Date, 23) + '-01' AS datetime) END AS bucket,
         t.VchType, t.VchAmtBaseCur AS amt, CASE WHEN ${dealer} THEN 1 ELSE 0 END AS dealer
  FROM Tran1 t LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
  WHERE t.VchType IN (3, 9) AND t.Date BETWEEN @f AND @t
)
SELECT CONVERT(char(10), bucket, 23) AS bucket,
  ISNULL(SUM(CASE WHEN VchType = 9 AND dealer = 0 THEN amt END), 0) AS counter,
  ISNULL(SUM(CASE WHEN VchType = 9 AND dealer = 1 THEN amt END), 0) AS dealer,
  ISNULL(SUM(CASE WHEN VchType = 3 THEN amt END), 0) AS returns,
  ISNULL(SUM(CASE WHEN VchType = 9 THEN 1 END), 0) AS bills
FROM b GROUP BY bucket ORDER BY bucket;

-- 4. Daily sales.
SELECT CONVERT(char(10), Date, 23) AS day,
  ISNULL(SUM(CASE WHEN VchType = 9 THEN VchAmtBaseCur END), 0) AS sales,
  ISNULL(SUM(CASE WHEN VchType = 3 THEN VchAmtBaseCur END), 0) AS returns,
  ISNULL(SUM(CASE WHEN VchType = 9 THEN 1 END), 0) AS bills
FROM Tran1 WHERE VchType IN (3, 9) AND Date BETWEEN @f AND @t
GROUP BY Date ORDER BY Date;

-- 5. Average sales per trading day, by weekday (0 = Monday).
WITH d AS (SELECT Date, SUM(VchAmtBaseCur) AS sales, COUNT(*) AS bills FROM Tran1 WHERE VchType = 9 AND Date BETWEEN @f AND @t GROUP BY Date)
SELECT (DATEPART(weekday, Date) + @@DATEFIRST - 2) % 7 AS dow, AVG(sales) AS avgSales, AVG(CAST(bills AS float)) AS avgBills, COUNT(*) AS days
FROM d GROUP BY (DATEPART(weekday, Date) + @@DATEFIRST - 2) % 7 ORDER BY dow;

-- 6. Sales by counter (voucher series).
SELECT ISNULL(s.Name, 'No series') AS series, MAX(CASE WHEN ${dealer} THEN 1 ELSE 0 END) AS dealer, COUNT(*) AS bills, SUM(t.VchAmtBaseCur) AS amount
FROM Tran1 t LEFT JOIN Master1 s ON s.Code = t.VchSeriesCode
WHERE t.VchType = 9 AND t.Date BETWEEN @f AND @t
GROUP BY s.Name ORDER BY amount DESC;

-- 7. Best-selling items with cost (over the lines that can be costed).
WITH x AS (
  SELECT i.Code AS code, i.Name AS name, u.Name AS unit, -l.Value3 AS net, ${COST_QTY} AS mq, -l.Value1 AS recorded,
         COALESCE(pc.rate, NULLIF(i.D4, 0)) AS rate
  FROM Tran2 l JOIN Master1 i ON i.Code = l.MasterCode1 LEFT JOIN Master1 u ON u.Code = i.CM1 LEFT JOIN @pc pc ON pc.code = i.Code
  WHERE l.RecType = 2 AND l.VchType = 9 AND l.Date BETWEEN @f AND @t
)
SELECT TOP 10 code, name, unit, SUM(COALESCE(mq, recorded)) AS qty, SUM(net) AS amount,
  SUM(CASE WHEN mq IS NOT NULL AND rate IS NOT NULL THEN net END) AS costedAmount, SUM(mq * rate) AS cost
FROM x GROUP BY code, name, unit ORDER BY ${ITEM_RANKS[rank.items ?? "amount"]};

-- 8. Top customers (walk-in cash accounts left out).
SELECT TOP 10 a.Code AS code, a.Name AS name, COUNT(*) AS bills, SUM(t.VchAmtBaseCur) AS amount
FROM Tran1 t JOIN Master1 a ON a.Code = t.MasterCode1
WHERE t.VchType = 9 AND t.Date BETWEEN @f AND @t AND a.ParentGrp NOT IN (111, 112)
GROUP BY a.Code, a.Name ORDER BY ${CUSTOMER_RANKS[rank.customers ?? "amount"]};

-- 9. How POS bills were paid.
SELECT ISNULL(SUM(p.CashAmt), 0) AS cash, ISNULL(SUM(p.CCAmt1 + p.CCAmt2 + p.CCAmt3), 0) AS card,
       ISNULL(SUM(p.ChequeAmt), 0) AS cheque, ISNULL(SUM(t.VchAmtBaseCur), 0) AS posTotal
FROM POSDet p JOIN Tran1 t ON t.VchCode = p.VchCode
WHERE t.VchType = 9 AND t.Date BETWEEN @f AND @t;

-- 10. Stock now: counts, value at purchase price, slow stock (in stock, not sold for 90 days).
SELECT COUNT(*) AS items,
  SUM(CASE WHEN q < -0.0005 THEN 1 ELSE 0 END) AS negative,
  SUM(CASE WHEN ABS(q) <= 0.0005 THEN 1 ELSE 0 END) AS zero,
  ISNULL(SUM(CASE WHEN q > 0.0005 THEN q * price END), 0) AS stockValue,
  ISNULL(SUM(CASE WHEN q > 0.0005 AND (lastSale IS NULL OR lastSale < DATEADD(day, -@slowDays, @asof)) THEN q * price END), 0) AS slowValue,
  SUM(CASE WHEN q > 0.0005 AND (lastSale IS NULL OR lastSale < DATEADD(day, -@slowDays, @asof)) THEN 1 ELSE 0 END) AS slowItems
FROM @st s;

-- 11. Owed by customers now, aged first-in-first-out: each balance is matched to the customer's most recent debits,
--     because most receipts in BUSY are entered on account rather than against a bill.
--     Grouping debits per customer by the 4 FIFO age bands in SQL cuts TDS row transfer by >95% with identical math.
WITH grp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = 116
  UNION ALL SELECT m.Code FROM Master1 m JOIN grp ON m.ParentGrp = grp.Code WHERE m.MasterType = 1
),
t2agg AS (
  SELECT MasterCode1 AS c, SUM(Value1) AS net, SUM(CASE WHEN Value1 < 0 THEN -Value1 ELSE 0 END) AS totalDr
  FROM Tran2 WHERE RecType = 1 GROUP BY MasterCode1
),
bal AS (
  SELECT a.Code AS c, -(ISNULL(f.D1, 0) + ISNULL(t2.net, 0)) AS owed, ISNULL(t2.totalDr, 0) AS totalDr
  FROM Master1 a LEFT JOIN Folio1 f ON f.MasterCode = a.Code LEFT JOIN t2agg t2 ON t2.c = a.Code
  WHERE a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM grp)
),
owing AS (
  SELECT c, owed, totalDr FROM bal WHERE owed > 0.005
),
debits AS (
  SELECT l.MasterCode1 AS c,
         CASE
           WHEN DATEDIFF(day, l.Date, @asof) <= 30 THEN 15
           WHEN DATEDIFF(day, l.Date, @asof) <= 60 THEN 45
           WHEN DATEDIFF(day, l.Date, @asof) <= 90 THEN 75
           ELSE 120
         END AS age,
         SUM(-l.Value1) AS amt
  FROM Tran2 l
  JOIN owing o ON o.c = l.MasterCode1
  WHERE l.RecType = 1 AND l.Value1 < 0
  GROUP BY l.MasterCode1,
           CASE
             WHEN DATEDIFF(day, l.Date, @asof) <= 30 THEN 15
             WHEN DATEDIFF(day, l.Date, @asof) <= 60 THEN 45
             WHEN DATEDIFF(day, l.Date, @asof) <= 90 THEN 75
             ELSE 120
           END
)
SELECT o.c, o.owed, o.totalDr, d.age, d.amt
FROM owing o
LEFT JOIN debits d ON d.c = o.c
ORDER BY o.c, d.age ASC;

-- 12. Items whose sales moved most against the previous period.
WITH m AS (
  SELECT l.MasterCode1 AS code,
         SUM(CASE WHEN l.Date >= @f THEN -l.Value3 ELSE 0 END) AS cur,
         SUM(CASE WHEN l.Date < @f THEN -l.Value3 ELSE 0 END) AS prev
  FROM Tran2 l WHERE l.RecType = 2 AND l.VchType = 9 AND l.Date BETWEEN @pf AND @t
  GROUP BY l.MasterCode1
),
r AS (
  SELECT m.*, m.cur - m.prev AS delta,
         ROW_NUMBER() OVER (ORDER BY m.cur - m.prev DESC) AS up, ROW_NUMBER() OVER (ORDER BY m.cur - m.prev ASC) AS down
  FROM m
)
SELECT r.code, i.Name AS name, r.cur, r.prev, r.delta FROM r JOIN Master1 i ON i.Code = r.code
WHERE (r.up <= 5 AND r.delta > 0) OR (r.down <= 5 AND r.delta < 0)
ORDER BY r.delta DESC;

-- 13. Restock: sold in the last 30 days, but out of stock or under 10 days of cover at that pace.
WITH v AS (
  SELECT l.MasterCode1 AS code, SUM(-l.Value1) AS qty30, SUM(-l.Value3) AS amount30
  FROM Tran2 l WHERE l.RecType = 2 AND l.VchType = 9 AND l.Date > DATEADD(day, -30, @asof)
  GROUP BY l.MasterCode1 HAVING SUM(-l.Value1) > 0
)
SELECT TOP 8 st.Code AS code, i.Name AS name, u.Name AS unit, st.q AS stock, v.qty30, v.amount30,
       CASE WHEN st.q <= 0 THEN 0 ELSE st.q / (v.qty30 / 30.0) END AS daysLeft
FROM @st st
JOIN v ON v.code = st.Code
JOIN Master1 i ON i.Code = st.Code
LEFT JOIN Master1 u ON u.Code = st.CM1
WHERE st.q <= 0.0005 OR st.q / (v.qty30 / 30.0) < @restockDays
ORDER BY v.amount30 DESC;

-- 14. Customers who bought in the previous period but not in this one.
WITH c AS (
  SELECT t.MasterCode1 AS code,
         SUM(CASE WHEN t.Date >= @f THEN t.VchAmtBaseCur ELSE 0 END) AS cur,
         SUM(CASE WHEN t.Date < @f THEN t.VchAmtBaseCur ELSE 0 END) AS prev,
         SUM(CASE WHEN t.Date < @f THEN 1 ELSE 0 END) AS prevBills
  FROM Tran1 t WHERE t.VchType = 9 AND t.Date BETWEEN @pf AND @t
  GROUP BY t.MasterCode1
)
SELECT TOP 6 a.Code AS code, a.Name AS name, c.prev, c.prevBills,
       (SELECT MAX(Date) FROM Tran1 WHERE VchType = 9 AND MasterCode1 = a.Code) AS lastBill,
       ISNULL(f.D1, 0) + ISNULL((SELECT SUM(Value1) FROM Tran2 WHERE RecType = 1 AND MasterCode1 = a.Code), 0) AS balance
FROM c JOIN Master1 a ON a.Code = c.code LEFT JOIN Folio1 f ON f.MasterCode = a.Code
WHERE c.cur = 0 AND c.prev > 0 AND a.ParentGrp NOT IN (111, 112)
ORDER BY c.prev DESC;

-- 15. New customers: first ever bill falls in this period.
SELECT COUNT(*) AS newCustomers FROM (
  SELECT t.MasterCode1 FROM Tran1 t JOIN Master1 a ON a.Code = t.MasterCode1
  WHERE t.VchType = 9 AND a.ParentGrp NOT IN (111, 112)
  GROUP BY t.MasterCode1 HAVING MIN(t.Date) BETWEEN @f AND @t
) n;

-- 16. Items sold below cost in the period (costable lines only).
WITH x AS (
  SELECT l.MasterCode1 AS code, -l.Value3 AS net, ${COST_QTY} AS mq, COALESCE(pc.rate, NULLIF(i.D4, 0)) AS rate
  FROM Tran2 l JOIN Master1 i ON i.Code = l.MasterCode1 LEFT JOIN @pc pc ON pc.code = l.MasterCode1
  WHERE l.RecType = 2 AND l.VchType = 9 AND l.Date BETWEEN @f AND @t
),
y AS (
  SELECT x.code, SUM(mq) AS qty, SUM(net) AS sales, SUM(mq * rate) AS cost
  FROM x WHERE mq IS NOT NULL AND rate IS NOT NULL GROUP BY x.code
)
SELECT TOP 5 y.code, i.Name AS name, u.Name AS unit, y.qty, y.sales, y.cost, y.cost - y.sales AS loss,
       COUNT(*) OVER () AS items, SUM(y.cost - y.sales) OVER () AS totalLoss
FROM y JOIN Master1 i ON i.Code = y.code LEFT JOIN Master1 u ON u.Code = i.CM1
WHERE y.cost - y.sales > 1
ORDER BY loss DESC;

-- 17. Stock records to fix in BUSY: loose sales converted to the main unit wrongly, or an upside-down conversion.
WITH x AS (
  SELECT l.MasterCode1 AS code, SUM(l.Value1) AS recorded, SUM(SIGN(l.Value1) * ABS(l.D1)) AS entered
  FROM Tran2 l WHERE l.RecType = 2 AND l.CM3 <> 0 AND l.CM2 <> 0 AND l.CM3 <> l.CM2
  GROUP BY l.MasterCode1
)
SELECT i.Code AS code, i.Name AS name, mu.Name AS unit, au.Name AS altUnit, i.D1 AS conv, x.entered, x.recorded,
       CASE WHEN i.D1 > 1 THEN x.recorded - x.entered / i.D1 END AS stockError,
       CASE WHEN i.D1 > 1 THEN ABS(x.recorded - x.entered / i.D1) * i.D4 END AS errorValue
FROM x JOIN Master1 i ON i.Code = x.code LEFT JOIN Master1 mu ON mu.Code = i.CM1 LEFT JOIN Master1 au ON au.Code = i.CM2
WHERE (i.D1 > 1 AND ABS(x.recorded - x.entered / i.D1) >= 0.05) OR (i.D1 > 0 AND i.D1 < 1 AND i.CM2 <> i.CM1)
ORDER BY CASE WHEN i.D1 > 1 THEN 0 ELSE 1 END, errorValue DESC, ABS(x.recorded) DESC;
`;
  const params = { from, to, prevFrom, prevTo, grain: grain === "day" ? 0 : grain === "week" ? 1 : 2, restockDays, slowDays };

  // The numbered sections are independent, so they run as seven balanced batches in parallel on separate pooled
  // connections: the dashboard takes as long as its slowest group instead of serialising heavy table scans.
  const [head, ...parts] = full.split(/^-- (\d+)\. /m);
  const section = new Map<number, string>();
  for (let i = 0; i < parts.length; i += 2) section.set(Number(parts[i]), `-- ${parts[i]}. ${parts[i + 1]}`);
  const headNoCost = head.replace(/DECLARE @pc TABLE[\s\S]*?GROUP BY l\.MasterCode1;/, "");
  const stockHead =
    headNoCost +
    `
DECLARE @st TABLE (Code int PRIMARY KEY, price float, CM1 int, q float, lastSale datetime);
INSERT @st SELECT i.Code, i.D4 AS price, i.CM1, ISNULL(o.q, 0) + ISNULL(m.q, 0) AS q, m.lastSale
  FROM Master1 i
  LEFT JOIN (SELECT MasterCode1, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1) o ON o.MasterCode1 = i.Code
  LEFT JOIN (SELECT MasterCode1, SUM(Value1) AS q, MAX(CASE WHEN VchType = 9 THEN Date END) AS lastSale FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1) m ON m.MasterCode1 = i.Code
  WHERE i.MasterType = 6;
`;
  const GROUPS: { ids: number[]; mode: "plain" | "cost" | "stock" }[] = [
    { ids: [0, 1, 3, 4, 5, 6], mode: "plain" },
    { ids: [2, 7, 16], mode: "cost" },
    { ids: [8, 9, 14, 15], mode: "plain" },
    { ids: [11], mode: "plain" },
    { ids: [10, 13], mode: "stock" },
    { ids: [12, 17], mode: "plain" },
  ];
  const results = await Promise.all(
    GROUPS.map((g) =>
      queryMany(
        (g.mode === "cost" ? head : g.mode === "stock" ? stockHead : headNoCost) +
          g.ids.map((id) => section.get(id)).join("\n"),
        params,
      ),
    ),
  );
  const byId = new Map<number, Record<string, unknown>[]>();
  GROUPS.forEach((g, gi) => g.ids.forEach((id, i) => byId.set(id, results[gi][i] ?? [])));
  const sets = Array.from({ length: 18 }, (_, id) => byId.get(id) ?? []);
  const [asOf, header, lines, trend, daily, weekdays, bySeries, topItems, topCustomers, payments, stock, ageingRaw, movers, restock, quiet, fresh, belowCost, stockChecks] = sets;

  // FIFO debt ageing bands computed in JS so the SQL stays 100% SQL Server 2008 R2 compatible.
  const bandTotals = [0, 0, 0, 0];
  const bandCusts = [new Set<number>(), new Set<number>(), new Set<number>(), new Set<number>()];
  const byCust = new Map<number, { owed: number; totalDr: number; debits: { age: number; amt: number }[] }>();
  for (const row of ageingRaw as { c: number; owed: number; totalDr: number; age: number | null; amt: number | null }[]) {
    const code = Number(row.c);
    let rec = byCust.get(code);
    if (!rec) {
      rec = { owed: Number(row.owed ?? 0), totalDr: Number(row.totalDr ?? 0), debits: [] };
      byCust.set(code, rec);
    }
    if (row.amt !== null && row.amt !== undefined && row.age !== null && row.age !== undefined) {
      rec.debits.push({ age: Number(row.age), amt: Number(row.amt) });
    }
  }
  const addBand = (code: number, age: number, unpaid: number) => {
    if (unpaid <= 0.005) return;
    const b = age <= 30 ? 0 : age <= 60 ? 1 : age <= 90 ? 2 : 3;
    bandTotals[b] += unpaid;
    bandCusts[b].add(code);
  };
  for (const [code, rec] of byCust.entries()) {
    let rem = rec.owed;
    for (const d of rec.debits) {
      if (rem <= 0.005) break;
      const take = Math.min(rem, d.amt);
      addBand(code, d.age, take);
      rem -= take;
    }
    if (rec.owed - rec.totalDr > 0.005) {
      addBand(code, 9999, rec.owed - rec.totalDr);
    }
  }
  const ageing: DashboardData["ageing"] = [0, 1, 2, 3]
    .filter((b) => bandTotals[b] > 0.005)
    .map((band) => ({ band, amount: bandTotals[band], customers: bandCusts[band].size }));

  const zeroHeader: PeriodHeader = { sales: 0, bills: 0, salesReturns: 0, purchases: 0, purchaseReturns: 0, receipts: 0, customers: 0, tradingDays: 0 };
  const zeroLines: PeriodLines = {
    listValue: 0, discount: 0, dealerListValue: 0, dealerDiscount: 0, netValue: 0, costedValue: 0, cost: 0,
    counterCostedValue: 0, counterCost: 0, dealerCostedValue: 0, dealerCost: 0, looseValue: 0, dealerValue: 0, lines: 0,
  };
  const pick = (k: "cur" | "prev") => ({
    ...zeroHeader,
    ...((header as unknown as ({ k: string } & PeriodHeader)[]).find((r) => r.k === k) ?? {}),
    ...zeroLines,
    ...((lines as unknown as ({ k: string } & PeriodLines)[]).find((r) => r.k === k) ?? {}),
  });

  return {
    cur: pick("cur"),
    prev: pick("prev"),
    prevFrom,
    prevTo,
    grain,
    trend: trend as DashboardData["trend"],
    daily: daily as DashboardData["daily"],
    weekdays: weekdays as DashboardData["weekdays"],
    bySeries: bySeries as DashboardData["bySeries"],
    restockDays,
    slowDays,
    topItems: topItems as DashboardData["topItems"],
    topCustomers: topCustomers as DashboardData["topCustomers"],
    payments: (payments[0] ?? { cash: 0, card: 0, cheque: 0, posTotal: 0 }) as DashboardData["payments"],
    stock: stock[0] as DashboardData["stock"],
    ageing: ageing as DashboardData["ageing"],
    movers: movers as DashboardData["movers"],
    restock: restock as DashboardData["restock"],
    quiet: quiet as DashboardData["quiet"],
    newCustomers: Number((fresh[0] as { newCustomers?: number } | undefined)?.newCustomers ?? 0),
    belowCost: belowCost as DashboardData["belowCost"],
    stockChecks: stockChecks as DashboardData["stockChecks"],
    asOf: String((asOf[0] as { asOf?: string } | undefined)?.asOf ?? to),
  };
}
