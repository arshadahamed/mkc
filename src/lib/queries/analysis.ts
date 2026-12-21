import "server-only";
import { queryMany } from "@/lib/db";

/**
 * Data for the Analysis screen: where the profit comes from, how discounts are spent, which customers matter and
 * which are slipping away, money owed, stock health and seasons. Uses the same rules as the dashboard (cost from
 * this year's purchase bills, loose lines costed with the item's own conversion, dealer = the series in Settings),
 * so the two screens agree. Customer and stock parts are "as of" the latest day in BUSY; the rest follow the dates.
 * All arithmetic beyond sums happens in buildAnalysis (TypeScript), where it is easy to read and change.
 */

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

// Same costing rule as the dashboard (see dashboard.ts): loose lines from the item's own conversion, upside-down
// conversions left out of cost rather than counted wrongly.
const COST_QTY = `CASE WHEN l.CM3 <> 0 AND l.CM2 <> 0 AND l.CM3 <> l.CM2 THEN CASE WHEN i.D1 > 1 THEN ABS(l.D1) / i.D1 END ELSE -l.Value1 END`;

const STOCK_NOW = `
  SELECT i.Code, i.Name, i.D4 AS price, i.CM1, i.CM9, ISNULL(o.q, 0) + ISNULL(m.q, 0) AS q, m.lastSale
  FROM Master1 i
  LEFT JOIN (SELECT MasterCode1, SUM(D1) q FROM Tran4 GROUP BY MasterCode1) o ON o.MasterCode1 = i.Code
  LEFT JOIN (SELECT MasterCode1, SUM(Value1) q, MAX(CASE WHEN VchType = 9 THEN Date END) AS lastSale FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1) m ON m.MasterCode1 = i.Code
  WHERE i.MasterType = 6`;

const DEBTOR_GROUPS = `
grp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = 116
  UNION ALL SELECT m.Code FROM Master1 m JOIN grp ON m.ParentGrp = grp.Code WHERE m.MasterType = 1
)`;

export interface RawAnalysis {
  asOf: string;
  days: number;
  head: { k: "cur" | "prev"; sales: number; returns: number; bills: number; customers: number }[];
  lines: {
    k: "cur" | "prev";
    list: number;
    disc: number;
    net: number;
    costedNet: number;
    cost: number;
    dealerList: number;
    dealerDisc: number;
    dealerNet: number;
    dealerCostedNet: number;
    dealerCost: number;
    dealerBills: number;
    counterList: number;
    counterDisc: number;
    counterNet: number;
    counterCostedNet: number;
    counterCost: number;
    counterBills: number;
  }[];
  products: { code: number; name: string; unit: string | null; supplierCode: number | null; supplier: string | null; net: number; qty: number; list: number; disc: number; costedNet: number | null; cost: number | null; bills: number; customers: number }[];
  discMonths: { month: string; dealer: number; list: number; disc: number; net: number }[];
  discBands: { band: number; lines: number; list: number; disc: number }[];
  discCustomers: { code: number; name: string; bills: number; list: number; disc: number; net: number }[];
  rfm: { code: number; name: string; firstBill: Date; lastBill: Date; recency: number; bills365: number; sales365: number; salesPrev365: number; owed: number }[];
  periodCustomers: { walkin: number; code: number; sales: number }[];
  debtors: { code: number; name: string; owed: number; b0: number; b1: number; b2: number; b3: number; oldestDays: number | null; lastPayment: Date | null }[];
  credit90: number;
  stock: { code: number; name: string; unit: string | null; supplierCode: number | null; supplier: string | null; stock: number; price: number; value: number; qty90: number; sales90: number; lastSale: Date | null }[];
  months: { month: string; sales: number; returns: number }[];
  daily: { day: string; sales: number; returns: number; bills: number }[];
  returnedProducts: { code: number; name: string; unit: string | null; amount: number; qty: number; bills: number }[];
}

export async function getAnalysisRaw(from: string, to: string, opts: { dealerSeries?: number[] | null } = {}): Promise<RawAnalysis & { prevFrom: string; prevTo: string }> {
  // Series codes are integers from Settings, checked here, so they are safe to place in the SQL text.
  const codes = (opts.dealerSeries ?? []).filter((n) => Number.isInteger(n) && n > 0);
  const dealer = codes.length ? `s.Code IN (${codes.join(",")})` : `s.Name LIKE '%WHOLE%'`;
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

-- 1. Bills and sales per period (this one and the one before, same length).
SELECT CASE WHEN t.Date >= @f THEN 'cur' ELSE 'prev' END AS k,
  ISNULL(SUM(CASE WHEN t.VchType = 9 THEN t.VchAmtBaseCur END), 0) AS sales,
  ISNULL(SUM(CASE WHEN t.VchType = 3 THEN t.VchAmtBaseCur END), 0) AS returns,
  ISNULL(SUM(CASE WHEN t.VchType = 9 THEN 1 END), 0) AS bills,
  COUNT(DISTINCT CASE WHEN t.VchType = 9 AND a.ParentGrp NOT IN (111, 112) THEN t.MasterCode1 END) AS customers
FROM Tran1 t LEFT JOIN Master1 a ON a.Code = t.MasterCode1
WHERE t.VchType IN (3, 9) AND t.Date BETWEEN @pf AND @t
GROUP BY CASE WHEN t.Date >= @f THEN 'cur' ELSE 'prev' END;

-- 2. Line totals per period: list value, discount, net, cost; dealer and counter economics.
WITH x AS (
  SELECT CASE WHEN l.Date >= @f THEN 'cur' ELSE 'prev' END AS k, l.VchCode AS vch, l.D4 * ABS(l.D1) AS list, l.D10 * ABS(l.D1) AS disc, -l.Value3 AS net,
         (${COST_QTY}) * COALESCE(pc.rate, NULLIF(i.D4, 0)) AS cost, CASE WHEN ${dealer} THEN 1 ELSE 0 END AS dealer
  FROM Tran2 l JOIN Master1 i ON i.Code = l.MasterCode1 JOIN Tran1 h ON h.VchCode = l.VchCode
  LEFT JOIN Master1 s ON s.Code = h.VchSeriesCode LEFT JOIN @pc pc ON pc.code = l.MasterCode1
  WHERE l.RecType = 2 AND l.VchType = 9 AND l.Date BETWEEN @pf AND @t
)
SELECT k, ISNULL(SUM(list), 0) AS list, ISNULL(SUM(disc), 0) AS disc, ISNULL(SUM(net), 0) AS net,
  ISNULL(SUM(CASE WHEN cost IS NOT NULL THEN net END), 0) AS costedNet, ISNULL(SUM(cost), 0) AS cost,
  ISNULL(SUM(CASE WHEN dealer = 1 THEN list END), 0) AS dealerList, ISNULL(SUM(CASE WHEN dealer = 1 THEN disc END), 0) AS dealerDisc,
  ISNULL(SUM(CASE WHEN dealer = 1 THEN net END), 0) AS dealerNet,
  ISNULL(SUM(CASE WHEN dealer = 1 AND cost IS NOT NULL THEN net END), 0) AS dealerCostedNet,
  ISNULL(SUM(CASE WHEN dealer = 1 THEN cost END), 0) AS dealerCost,
  COUNT(DISTINCT CASE WHEN dealer = 1 THEN vch END) AS dealerBills,
  ISNULL(SUM(CASE WHEN dealer = 0 THEN list END), 0) AS counterList, ISNULL(SUM(CASE WHEN dealer = 0 THEN disc END), 0) AS counterDisc,
  ISNULL(SUM(CASE WHEN dealer = 0 THEN net END), 0) AS counterNet,
  ISNULL(SUM(CASE WHEN dealer = 0 AND cost IS NOT NULL THEN net END), 0) AS counterCostedNet,
  ISNULL(SUM(CASE WHEN dealer = 0 THEN cost END), 0) AS counterCost,
  COUNT(DISTINCT CASE WHEN dealer = 0 THEN vch END) AS counterBills
FROM x GROUP BY k;

-- 3. Every product sold in the period: sales, quantity, discount, cost (costable lines), bills and customers.
WITH x AS (
  SELECT l.MasterCode1 AS code, l.VchCode AS vch, l.CM1 AS party, -l.Value3 AS net, l.D4 * ABS(l.D1) AS list, l.D10 * ABS(l.D1) AS disc,
         ${COST_QTY} AS mq, -l.Value1 AS recorded, COALESCE(pc.rate, NULLIF(i.D4, 0)) AS rate
  FROM Tran2 l JOIN Master1 i ON i.Code = l.MasterCode1 LEFT JOIN @pc pc ON pc.code = l.MasterCode1
  WHERE l.RecType = 2 AND l.VchType = 9 AND l.Date BETWEEN @f AND @t
)
SELECT x.code, i.Name AS name, u.Name AS unit, sup.Code AS supplierCode, sup.Name AS supplier,
  SUM(x.net) AS net, SUM(COALESCE(x.mq, x.recorded)) AS qty, SUM(x.list) AS list, SUM(x.disc) AS disc,
  SUM(CASE WHEN x.mq IS NOT NULL AND x.rate IS NOT NULL THEN x.net END) AS costedNet, SUM(x.mq * x.rate) AS cost,
  COUNT(DISTINCT x.vch) AS bills, COUNT(DISTINCT x.party) AS customers
FROM x JOIN Master1 i ON i.Code = x.code LEFT JOIN Master1 u ON u.Code = i.CM1 LEFT JOIN Master1 sup ON sup.Code = i.CM9
GROUP BY x.code, i.Name, u.Name, sup.Code, sup.Name
HAVING SUM(x.net) <> 0
ORDER BY SUM(x.net) DESC;

-- 4. Discount per month for the 12 months to the end date, dealer and counter.
SELECT CONVERT(char(7), l.Date, 23) AS month, CASE WHEN ${dealer} THEN 1 ELSE 0 END AS dealer,
  SUM(l.D4 * ABS(l.D1)) AS list, SUM(l.D10 * ABS(l.D1)) AS disc, SUM(-l.Value3) AS net
FROM Tran2 l JOIN Tran1 h ON h.VchCode = l.VchCode LEFT JOIN Master1 s ON s.Code = h.VchSeriesCode
WHERE l.RecType = 2 AND l.VchType = 9 AND l.Date >= DATEADD(month, -11, CAST(CONVERT(char(7), @t, 23) + '-01' AS datetime)) AND l.Date <= @t
GROUP BY CONVERT(char(7), l.Date, 23), CASE WHEN ${dealer} THEN 1 ELSE 0 END
ORDER BY month;

-- 5. How big discounts are: sales lines in the period by discount band (0 = none … 7 = over 30 %).
WITH x AS (
  SELECT l.D4 * ABS(l.D1) AS list, l.D10 * ABS(l.D1) AS disc, l.D10 * 100.0 / l.D4 AS pct
  FROM Tran2 l WHERE l.RecType = 2 AND l.VchType = 9 AND l.Date BETWEEN @f AND @t AND l.D4 > 0
)
SELECT CASE WHEN pct < 0.005 THEN 0 WHEN pct <= 5 THEN 1 WHEN pct <= 10 THEN 2 WHEN pct <= 15 THEN 3 WHEN pct <= 20 THEN 4 WHEN pct <= 25 THEN 5 WHEN pct <= 30 THEN 6 ELSE 7 END AS band,
  COUNT(*) AS lines, SUM(list) AS list, SUM(disc) AS disc
FROM x
GROUP BY CASE WHEN pct < 0.005 THEN 0 WHEN pct <= 5 THEN 1 WHEN pct <= 10 THEN 2 WHEN pct <= 15 THEN 3 WHEN pct <= 20 THEN 4 WHEN pct <= 25 THEN 5 WHEN pct <= 30 THEN 6 ELSE 7 END
ORDER BY band;

-- 6. Customers given the most discount in the period (walk-in cash and card accounts left out).
SELECT TOP 40 a.Code AS code, a.Name AS name, COUNT(DISTINCT l.VchCode) AS bills,
  SUM(l.D4 * ABS(l.D1)) AS list, SUM(l.D10 * ABS(l.D1)) AS disc, SUM(-l.Value3) AS net
FROM Tran2 l JOIN Master1 a ON a.Code = l.CM1
WHERE l.RecType = 2 AND l.VchType = 9 AND l.Date BETWEEN @f AND @t AND a.ParentGrp NOT IN (111, 112)
GROUP BY a.Code, a.Name
HAVING SUM(l.D10 * ABS(l.D1)) > 0
ORDER BY SUM(l.D10 * ABS(l.D1)) DESC;

-- 7. Every customer who bought in the last two years: recency, bills and sales over the last 365 days, the 365 before, what they owe.
WITH c AS (
  SELECT t.MasterCode1 AS code, MIN(t.Date) AS firstBill, MAX(t.Date) AS lastBill,
    SUM(CASE WHEN t.Date > DATEADD(day, -365, @asof) THEN 1 ELSE 0 END) AS bills365,
    SUM(CASE WHEN t.Date > DATEADD(day, -365, @asof) THEN t.VchAmtBaseCur ELSE 0 END) AS sales365,
    SUM(CASE WHEN t.Date <= DATEADD(day, -365, @asof) AND t.Date > DATEADD(day, -730, @asof) THEN t.VchAmtBaseCur ELSE 0 END) AS salesPrev365
  FROM Tran1 t WHERE t.VchType = 9 GROUP BY t.MasterCode1
)
SELECT a.Code AS code, a.Name AS name, c.firstBill, c.lastBill, DATEDIFF(day, c.lastBill, @asof) AS recency,
  c.bills365, c.sales365, c.salesPrev365, -(ISNULL(f.D1, 0) + ISNULL(b.v, 0)) AS owed
FROM c JOIN Master1 a ON a.Code = c.code
LEFT JOIN Folio1 f ON f.MasterCode = a.Code
LEFT JOIN (SELECT MasterCode1, SUM(Value1) AS v FROM Tran2 WHERE RecType = 1 GROUP BY MasterCode1) b ON b.MasterCode1 = a.Code
WHERE a.ParentGrp NOT IN (111, 112) AND c.lastBill > DATEADD(day, -730, @asof);

-- 8. Sales per customer in the period (walk-in flagged), for how concentrated sales are.
SELECT CASE WHEN a.ParentGrp IN (111, 112) THEN 1 ELSE 0 END AS walkin, t.MasterCode1 AS code, SUM(t.VchAmtBaseCur) AS sales
FROM Tran1 t LEFT JOIN Master1 a ON a.Code = t.MasterCode1
WHERE t.VchType = 9 AND t.Date BETWEEN @f AND @t
GROUP BY CASE WHEN a.ParentGrp IN (111, 112) THEN 1 ELSE 0 END, t.MasterCode1;

-- 9. Money owed now per customer, aged first-in-first-out like the dashboard (receipts are mostly on account).
--    Grouping debits per customer and day-age preserves exact oldest-unpaid-day math while reducing row transfer.
WITH ${DEBTOR_GROUPS},
t2agg AS (
  SELECT MasterCode1 AS c, SUM(Value1) AS net,
         SUM(CASE WHEN Value1 < 0 THEN -Value1 ELSE 0 END) AS totalDr,
         MAX(CASE WHEN Value1 > 0 THEN Date END) AS lastPayment
  FROM Tran2 WHERE RecType = 1 GROUP BY MasterCode1
),
bal AS (
  SELECT a.Code AS c, -(ISNULL(f.D1, 0) + ISNULL(t2.net, 0)) AS owed, ISNULL(t2.totalDr, 0) AS totalDr, t2.lastPayment
  FROM Master1 a LEFT JOIN Folio1 f ON f.MasterCode = a.Code LEFT JOIN t2agg t2 ON t2.c = a.Code
  WHERE a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM grp)
),
owing AS (
  SELECT c, owed, totalDr, lastPayment FROM bal WHERE owed > 0.005
),
debits AS (
  SELECT l.MasterCode1 AS c,
         DATEDIFF(day, l.Date, @asof) AS age,
         SUM(-l.Value1) AS amt
  FROM Tran2 l
  JOIN owing o ON o.c = l.MasterCode1
  WHERE l.RecType = 1 AND l.Value1 < 0
  GROUP BY l.MasterCode1, DATEDIFF(day, l.Date, @asof)
)
SELECT o.c AS code, a.Name AS name, o.owed, o.totalDr, o.lastPayment, d.age, d.amt
FROM owing o
JOIN Master1 a ON a.Code = o.c
LEFT JOIN debits d ON d.c = o.c
ORDER BY o.c, d.age ASC;

-- 10. Credit sales (to customer accounts) in the last 90 days, to work out days to get paid.
WITH ${DEBTOR_GROUPS}
SELECT ISNULL(SUM(t.VchAmtBaseCur), 0) AS credit90
FROM Tran1 t JOIN Master1 a ON a.Code = t.MasterCode1
WHERE t.VchType = 9 AND t.Date > DATEADD(day, -90, @asof) AND t.Date <= @asof AND a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM grp);

-- 11. Stock now with the last 90 days of sales: value, cover and last sale per item.
WITH st AS (${STOCK_NOW}),
v AS (
  SELECT l.MasterCode1 AS code, SUM(-l.Value1) AS qty90, SUM(-l.Value3) AS sales90
  FROM Tran2 l WHERE l.RecType = 2 AND l.VchType = 9 AND l.Date > DATEADD(day, -90, @asof) GROUP BY l.MasterCode1
)
SELECT st.Code AS code, st.Name AS name, u.Name AS unit, sup.Code AS supplierCode, sup.Name AS supplier, st.q AS stock, st.price,
  CASE WHEN st.q > 0 THEN st.q * st.price ELSE 0 END AS value, ISNULL(v.qty90, 0) AS qty90, ISNULL(v.sales90, 0) AS sales90, st.lastSale
FROM st LEFT JOIN v ON v.code = st.Code LEFT JOIN Master1 u ON u.Code = st.CM1 LEFT JOIN Master1 sup ON sup.Code = st.CM9
WHERE st.q > 0.0005 OR v.qty90 > 0;

-- 12. Sales and returns per month: this financial year (from April) and the one before.
SELECT CONVERT(char(7), t.Date, 23) AS month,
  ISNULL(SUM(CASE WHEN t.VchType = 9 THEN t.VchAmtBaseCur END), 0) AS sales,
  ISNULL(SUM(CASE WHEN t.VchType = 3 THEN t.VchAmtBaseCur END), 0) AS returns
FROM Tran1 t
WHERE t.VchType IN (3, 9) AND t.Date <= @t
  AND t.Date >= DATEADD(year, -1, CAST(CAST(CASE WHEN MONTH(@t) >= 4 THEN YEAR(@t) ELSE YEAR(@t) - 1 END AS char(4)) + '-04-01' AS datetime))
GROUP BY CONVERT(char(7), t.Date, 23)
ORDER BY month;

-- 13. Daily sales rhythm in the chosen period (used for weekday averages and run-rate).
SELECT CONVERT(char(10), t.Date, 23) AS day,
  ISNULL(SUM(CASE WHEN t.VchType = 9 THEN t.VchAmtBaseCur END), 0) AS sales,
  ISNULL(SUM(CASE WHEN t.VchType = 3 THEN t.VchAmtBaseCur END), 0) AS returns,
  ISNULL(SUM(CASE WHEN t.VchType = 9 THEN 1 END), 0) AS bills
FROM Tran1 t
WHERE t.VchType IN (3, 9) AND t.Date BETWEEN @f AND @t
GROUP BY CONVERT(char(10), t.Date, 23)
ORDER BY day;

-- 14. Top returned products in the chosen period (identifies quality, damage or billing friction).
SELECT TOP 10 i.Code AS code, i.Name AS name, u.Name AS unit,
  SUM(ABS(l.Value3)) AS amount, SUM(ABS(l.Value1)) AS qty, COUNT(DISTINCT l.VchCode) AS bills
FROM Tran2 l JOIN Master1 i ON i.Code = l.MasterCode1 LEFT JOIN Master1 u ON u.Code = i.CM1
WHERE l.RecType = 2 AND l.VchType = 3 AND l.Date BETWEEN @f AND @t
GROUP BY i.Code, i.Name, u.Name
HAVING SUM(ABS(l.Value3)) > 0.5
ORDER BY SUM(ABS(l.Value3)) DESC;
`;
  const params = { from, to, prevFrom, prevTo };

  // Independent parts, run as five batches at once on pooled connections (like the dashboard).
  const [head, ...parts] = full.split(/^-- (\d+)\. /m);
  const section = new Map<number, string>();
  for (let i = 0; i < parts.length; i += 2) section.set(Number(parts[i]), `-- ${parts[i]}. ${parts[i + 1]}`);
  const headNoCost = head.replace(/DECLARE @pc TABLE[\s\S]*?GROUP BY l\.MasterCode1;/, "");
  const GROUPS: { ids: number[]; cost: boolean }[] = [
    { ids: [0, 1, 2, 3], cost: true },
    { ids: [4, 5, 6, 8], cost: false },
    { ids: [7], cost: false },
    { ids: [9, 10], cost: false },
    { ids: [11, 12, 13, 14], cost: false },
  ];
  const results = await Promise.all(GROUPS.map((g) => queryMany((g.cost ? head : headNoCost) + g.ids.map((id) => section.get(id)).join("\n"), params)));
  const byId = new Map<number, Record<string, unknown>[]>();
  GROUPS.forEach((g, gi) => g.ids.forEach((id, i) => byId.set(id, results[gi][i] ?? [])));
  const set = <T>(id: number) => (byId.get(id) ?? []) as unknown as T[];

  // FIFO debtor ageing computed in JS so the query works natively on SQL Server 2008 R2+.
  const rawDebtors = set<{
    code: number;
    name: string;
    owed: number;
    totalDr: number;
    lastPayment: Date | null;
    age: number | null;
    amt: number | null;
  }>(9);
  const debtorGroups = new Map<
    number,
    { code: number; name: string; owed: number; totalDr: number; lastPayment: Date | null; debits: { age: number; amt: number }[] }
  >();
  for (const r of rawDebtors) {
    const code = Number(r.code);
    let g = debtorGroups.get(code);
    if (!g) {
      g = { code, name: String(r.name ?? ""), owed: Number(r.owed ?? 0), totalDr: Number(r.totalDr ?? 0), lastPayment: r.lastPayment ?? null, debits: [] };
      debtorGroups.set(code, g);
    }
    if (r.amt !== null && r.amt !== undefined && r.age !== null && r.age !== undefined) {
      g.debits.push({ age: Number(r.age), amt: Number(r.amt) });
    }
  }
  const debtors: RawAnalysis["debtors"] = [];
  for (const g of debtorGroups.values()) {
    let rem = g.owed;
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let oldest = -1;
    const alloc = (age: number, unpaid: number) => {
      if (unpaid <= 0.005) return;
      if (age <= 30) b0 += unpaid;
      else if (age <= 60) b1 += unpaid;
      else if (age <= 90) b2 += unpaid;
      else b3 += unpaid;
      if (age > oldest) oldest = age;
    };
    for (const d of g.debits) {
      if (rem <= 0.005) break;
      const take = Math.min(rem, d.amt);
      alloc(d.age, take);
      rem -= take;
    }
    if (g.owed - g.totalDr > 0.005) alloc(9999, g.owed - g.totalDr);
    const totalUnpaid = b0 + b1 + b2 + b3;
    if (totalUnpaid > 0.005) {
      debtors.push({
        code: g.code,
        name: g.name,
        owed: totalUnpaid,
        b0,
        b1,
        b2,
        b3,
        oldestDays: oldest >= 9999 || oldest < 0 ? null : oldest,
        lastPayment: g.lastPayment,
      });
    }
  }
  debtors.sort((a, b) => (b.b3 !== a.b3 ? b.b3 - a.b3 : b.owed - a.owed));

  return {
    prevFrom,
    prevTo,
    days: Math.max(1, days),
    asOf: String((set<{ asOf: string }>(0)[0] ?? { asOf: to }).asOf),
    head: set(1),
    lines: set(2),
    products: set(3),
    discMonths: set(4),
    discBands: set(5),
    discCustomers: set(6),
    rfm: set(7),
    periodCustomers: set(8),
    debtors,
    credit90: Number((set<{ credit90: number }>(10)[0] ?? { credit90: 0 }).credit90) || 0,
    stock: set(11),
    months: set(12),
    daily: set(13),
    returnedProducts: set(14),
  };
}
