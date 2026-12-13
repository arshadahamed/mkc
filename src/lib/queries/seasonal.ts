import "server-only";
import { queryMany, withEngine } from "@/lib/db";
import { listYears } from "@/lib/store";
import { activeYear } from "@/lib/years";

/**
 * Strictly read-only queries for Feature #9:
 * Multi-Year Yala (Apr–Aug) / Maha (Oct–Feb) Agricultural Seasonal Planner & Cross-FY YoY Radar.
 *
 * - When a prior FY BUSY database is linked under `/years`, compares Current FY vs Prior FY
 *   side by side and runs an Upcoming 45-Day Seasonal Stock-Up Radar + Lost-Season Dealer Rescue.
 * - When only 1 FY database is attached, gracefully falls back to an Intra-Year Yala vs Maha
 *   seasonal breakdown + active seasonal stockout risk & season-switcher dealer rescue.
 */

export type AgroSeason = "yala" | "maha" | "inter";

export interface SeasonScoreRow {
  season: AgroSeason;
  bills: number;
  activeCustomers: number;
  sales: number;
  cogs: number;
  grossMarginPct: number | null;
  avgBill: number;
}

export interface SeasonalMonthRow {
  year: number;
  month: number;
  label: string;
  season: AgroSeason;
  bills: number;
  sales: number;
  cogs: number;
}

export interface SeasonalStockRadarItem {
  code: number;
  alias: string;
  name: string;
  nameSl: string | null;
  unit: string;
  supplierName: string;
  referenceQty: number;
  referenceSales: number;
  currentStock: number;
  shortfallQty: number;
  coverRatioPct: number;
  basisLabel: string;
}

export interface LostSeasonDealerRow {
  code: number;
  name: string;
  town: string | null;
  priorSeasonSales: number;
  currentSeasonSales: number;
  dropPct: number;
  lastBillDate: string | null;
}

export interface SeasonalPlannerBundle {
  mode: "cross-fy" | "single-fy";
  asOfDate: string;
  currentSeason: AgroSeason;
  currentFyLabel: string;
  priorFyLabel: string | null;
  upcomingWindowLabel: string;
  currentSeasons: Record<AgroSeason, SeasonScoreRow>;
  priorSeasons: Record<AgroSeason, SeasonScoreRow> | null;
  monthly: SeasonalMonthRow[];
  stockUpRadar: SeasonalStockRadarItem[];
  lostDealers: LostSeasonDealerRow[];
}

export function agroSeasonOfMonth(month1To12: number): AgroSeason {
  if (month1To12 >= 4 && month1To12 <= 8) return "yala";
  if (month1To12 >= 10 || month1To12 <= 2) return "maha";
  return "inter";
}

export const SQL_SEASONAL_OVERVIEW = `
DECLARE @ref datetime = (SELECT ISNULL(MAX(Date), GETDATE()) FROM Tran1 WHERE VchType = 9);

SELECT CONVERT(char(10), @ref, 126) AS asOfDate,
       CONVERT(char(10), ISNULL((SELECT MIN(Date) FROM Tran1 WHERE VchType = 9), @ref), 126) AS firstSaleDate;

WITH lines AS (
  SELECT t1.VchCode,
         t1.MasterCode1 AS partyCode,
         t1.Date,
         CASE
           WHEN MONTH(t1.Date) BETWEEN 4 AND 8 THEN 'yala'
           WHEN MONTH(t1.Date) IN (10, 11, 12, 1, 2) THEN 'maha'
           ELSE 'inter'
         END AS season,
         -t2.Value3 AS sales,
         ABS(t2.Value1) * ISNULL(i.D4, 0) AS cogs
  FROM Tran2 t2
  JOIN Tran1 t1 ON t1.VchCode = t2.VchCode
  LEFT JOIN Master1 i ON i.Code = t2.MasterCode1
  WHERE t2.RecType = 2 AND t1.VchType = 9 AND t2.Value1 < 0
)
SELECT season,
       COUNT(DISTINCT VchCode) AS bills,
       COUNT(DISTINCT partyCode) AS activeCustomers,
       ISNULL(SUM(sales), 0) AS sales,
       ISNULL(SUM(cogs), 0) AS cogs
FROM lines
GROUP BY season;

WITH lines AS (
  SELECT YEAR(t1.Date) AS yr,
         MONTH(t1.Date) AS mo,
         t1.VchCode,
         -t2.Value3 AS sales,
         ABS(t2.Value1) * ISNULL(i.D4, 0) AS cogs
  FROM Tran2 t2
  JOIN Tran1 t1 ON t1.VchCode = t2.VchCode
  LEFT JOIN Master1 i ON i.Code = t2.MasterCode1
  WHERE t2.RecType = 2 AND t1.VchType = 9 AND t2.Value1 < 0
)
SELECT yr,
       mo,
       COUNT(DISTINCT VchCode) AS bills,
       ISNULL(SUM(sales), 0) AS sales,
       ISNULL(SUM(cogs), 0) AS cogs
FROM lines
GROUP BY yr, mo
ORDER BY yr ASC, mo ASC;

WITH op AS (
  SELECT MasterCode1 AS code, SUM(D1) AS q FROM Tran4 GROUP BY MasterCode1
),
mv AS (
  SELECT MasterCode1 AS code, SUM(Value1) AS q FROM Tran2 WHERE RecType = 2 GROUP BY MasterCode1
),
skuSeason AS (
  SELECT t2.MasterCode1 AS code,
         CASE
           WHEN MONTH(t1.Date) BETWEEN 4 AND 8 THEN 'yala'
           WHEN MONTH(t1.Date) IN (10, 11, 12, 1, 2) THEN 'maha'
           ELSE 'inter'
         END AS season,
         SUM(-t2.Value1) AS qtySold,
         SUM(-t2.Value3) AS salesAmt
  FROM Tran2 t2
  JOIN Tran1 t1 ON t1.VchCode = t2.VchCode
  WHERE t2.RecType = 2 AND t1.VchType = 9 AND t2.Value1 < 0
  GROUP BY t2.MasterCode1,
           CASE
             WHEN MONTH(t1.Date) BETWEEN 4 AND 8 THEN 'yala'
             WHEN MONTH(t1.Date) IN (10, 11, 12, 1, 2) THEN 'maha'
             ELSE 'inter'
           END
)
SELECT TOP (180)
       s.code,
       ISNULL(i.Alias, '') AS alias,
       ISNULL(i.Name, 'Item') AS name,
       NULLIF(LTRIM(RTRIM(ISNULL(i.NameSL, ''))), '') AS nameSl,
       ISNULL(u.Name, 'Unit') AS unit,
       ISNULL(sup.Name, 'Unassigned') AS supplierName,
       s.season,
       s.qtySold,
       s.salesAmt,
       ISNULL(op.q, 0) + ISNULL(mv.q, 0) AS currentStock
FROM skuSeason s
JOIN Master1 i ON i.Code = s.code
LEFT JOIN Master1 u ON u.Code = i.CM1
LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
LEFT JOIN op ON op.code = s.code
LEFT JOIN mv ON mv.code = s.code
WHERE ISNULL(i.DeactiveMaster, 0) = 0 AND ISNULL(i.BlockedMaster, 0) = 0
ORDER BY s.salesAmt DESC;

WITH grp AS (
  SELECT Code FROM Master1 WHERE MasterType = 1 AND Code = 116
  UNION ALL
  SELECT m.Code FROM Master1 m JOIN grp ON m.ParentGrp = grp.Code WHERE m.MasterType = 1
),
custSales AS (
  SELECT t1.MasterCode1 AS code,
         SUM(CASE WHEN MONTH(t1.Date) BETWEEN 4 AND 8 THEN ISNULL(t1.VchAmtBaseCur, 0) ELSE 0 END) AS yalaSales,
         SUM(CASE WHEN MONTH(t1.Date) IN (10, 11, 12, 1, 2) THEN ISNULL(t1.VchAmtBaseCur, 0) ELSE 0 END) AS mahaSales,
         MAX(t1.Date) AS lastBillDate
  FROM Tran1 t1
  WHERE t1.VchType = 9
  GROUP BY t1.MasterCode1
)
SELECT TOP (120)
       a.Code AS code,
       a.Name AS name,
       NULLIF(LTRIM(RTRIM(ISNULL(ad.Address1, ''))), '') AS town,
       ISNULL(cs.yalaSales, 0) AS yalaSales,
       ISNULL(cs.mahaSales, 0) AS mahaSales,
       CASE WHEN cs.lastBillDate IS NOT NULL THEN CONVERT(char(10), cs.lastBillDate, 126) ELSE NULL END AS lastBillDate
FROM custSales cs
JOIN Master1 a ON a.Code = cs.code
LEFT JOIN MasterAddressInfo ad ON ad.MasterCode = a.Code
WHERE a.MasterType = 2 AND a.ParentGrp IN (SELECT Code FROM grp)
ORDER BY (ISNULL(cs.yalaSales, 0) + ISNULL(cs.mahaSales, 0)) DESC;
`;

export const SQL_SEASONAL_WINDOW = `
SELECT TOP (60)
       t2.MasterCode1 AS code,
       ISNULL(i.Alias, '') AS alias,
       ISNULL(i.Name, 'Item') AS name,
       NULLIF(LTRIM(RTRIM(ISNULL(i.NameSL, ''))), '') AS nameSl,
       ISNULL(u.Name, 'Unit') AS unit,
       ISNULL(sup.Name, 'Unassigned') AS supplierName,
       SUM(-t2.Value1) AS qtySold,
       SUM(-t2.Value3) AS salesAmt
FROM Tran2 t2
JOIN Tran1 t1 ON t1.VchCode = t2.VchCode
JOIN Master1 i ON i.Code = t2.MasterCode1
LEFT JOIN Master1 u ON u.Code = i.CM1
LEFT JOIN Master1 sup ON sup.Code = i.CM9 AND sup.MasterType = 2
WHERE t2.RecType = 2
  AND t1.VchType = 9
  AND t2.Value1 < 0
  AND t1.Date >= @winFrom
  AND t1.Date < DATEADD(day, 1, @winTo)
GROUP BY t2.MasterCode1, i.Alias, i.Name, i.NameSL, u.Name, sup.Name
ORDER BY SUM(-t2.Value3) DESC;
`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function emptySeasonMap(): Record<AgroSeason, SeasonScoreRow> {
  return {
    yala: { season: "yala", bills: 0, activeCustomers: 0, sales: 0, cogs: 0, grossMarginPct: null, avgBill: 0 },
    maha: { season: "maha", bills: 0, activeCustomers: 0, sales: 0, cogs: 0, grossMarginPct: null, avgBill: 0 },
    inter: { season: "inter", bills: 0, activeCustomers: 0, sales: 0, cogs: 0, grossMarginPct: null, avgBill: 0 },
  };
}

function parseSeasons(rows: Record<string, unknown>[]): Record<AgroSeason, SeasonScoreRow> {
  const map = emptySeasonMap();
  for (const r of rows) {
    const s = String(r.season ?? "inter") as AgroSeason;
    if (!(s in map)) continue;
    const bills = Number(r.bills ?? 0);
    const sales = Number(r.sales ?? 0);
    const cogs = Number(r.cogs ?? 0);
    map[s] = {
      season: s,
      bills,
      activeCustomers: Number(r.activeCustomers ?? 0),
      sales,
      cogs,
      grossMarginPct: sales > 0 ? Math.round(((sales - cogs) / sales) * 1000) / 10 : null,
      avgBill: bills > 0 ? Math.round(sales / bills) : 0,
    };
  }
  return map;
}

function shiftDateIso(iso: string, yearsDelta: number, daysDelta = 0): string {
  const parts = iso.split("-").map(Number);
  const d = new Date(Date.UTC((parts[0] || 2026) + yearsDelta, (parts[1] || 1) - 1, (parts[2] || 1) + daysDelta));
  return d.toISOString().slice(0, 10);
}

export async function getSeasonalPlanner(): Promise<SeasonalPlannerBundle> {
  const [curSets, years, curYrInfo] = await Promise.all([
    queryMany(SQL_SEASONAL_OVERVIEW),
    listYears().catch(() => []),
    activeYear().catch(() => null),
  ]);

  const meta = ((curSets[0] ?? [])[0] ?? {}) as { asOfDate?: string };
  const asOfDate = String(meta.asOfDate ?? new Date().toISOString().slice(0, 10)).slice(0, 10);
  const refMonth = Number(asOfDate.slice(5, 7)) || 1;
  const currentSeason = agroSeasonOfMonth(refMonth);

  const currentSeasons = parseSeasons((curSets[1] ?? []) as Record<string, unknown>[]);
  const monthly: SeasonalMonthRow[] = ((curSets[2] ?? []) as Record<string, unknown>[]).map((r) => {
    const yr = Number(r.yr ?? 0);
    const mo = Number(r.mo ?? 1);
    return {
      year: yr,
      month: mo,
      label: `${MONTHS[Math.max(0, Math.min(11, mo - 1))]} ${String(yr).slice(-2)}`,
      season: agroSeasonOfMonth(mo),
      bills: Number(r.bills ?? 0),
      sales: Number(r.sales ?? 0),
      cogs: Number(r.cogs ?? 0),
    };
  });

  const curSkus = (curSets[3] ?? []) as Record<string, unknown>[];
  const curCusts = (curSets[4] ?? []) as Record<string, unknown>[];

  const stockByCode = new Map<number, number>();
  const stockByAlias = new Map<string, number>();
  for (const r of curSkus) {
    const code = Number(r.code);
    const stock = Number(r.currentStock ?? 0);
    stockByCode.set(code, stock);
    const al = String(r.alias ?? "").trim();
    if (al) stockByAlias.set(al, stock);
  }

  // Locate most recent linked prior FY database (excluding the currently active DB)
  const activeDbLower = curYrInfo?.database?.toLowerCase() ?? "";
  const priorYear = [...years]
    .filter((y) => y.database.toLowerCase() !== activeDbLower)
    .sort((a, b) => b.fyStart.localeCompare(a.fyStart))[0] ?? null;

  const winEndIso = shiftDateIso(asOfDate, 0, 45);
  const upcomingWindowLabel = `${asOfDate} to ${winEndIso}`;

  if (priorYear) {
    try {
      const priorFrom = shiftDateIso(asOfDate, -1, 0);
      const priorTo = shiftDateIso(asOfDate, -1, 45);
      const [priorSets, priorWinSets] = await withEngine(
        "mssql",
        () =>
          Promise.all([
            queryMany(SQL_SEASONAL_OVERVIEW),
            queryMany(SQL_SEASONAL_WINDOW, { winFrom: priorFrom, winTo: priorTo }),
          ]),
        { database: priorYear.database },
      );

      const priorSeasons = parseSeasons((priorSets[1] ?? []) as Record<string, unknown>[]);
      const priorWinRows = (priorWinSets[0] ?? []) as Record<string, unknown>[];

      const stockUpRadar: SeasonalStockRadarItem[] = priorWinRows
        .map((r) => {
          const code = Number(r.code);
          const alias = String(r.alias ?? "").trim();
          const refQty = Math.max(0, Number(r.qtySold ?? 0));
          const currentStock = stockByCode.get(code) ?? (alias ? stockByAlias.get(alias) : undefined) ?? 0;
          const shortfallQty = Math.max(0, Math.ceil(refQty - currentStock));
          const coverRatioPct = refQty > 0 ? Math.min(200, Math.round((Math.max(0, currentStock) / refQty) * 100)) : 100;
          return {
            code,
            alias,
            name: String(r.name ?? "Item"),
            nameSl: r.nameSl ? String(r.nameSl) : null,
            unit: String(r.unit ?? "Unit"),
            supplierName: String(r.supplierName ?? "Unassigned"),
            referenceQty: Math.round(refQty * 10) / 10,
            referenceSales: Number(r.salesAmt ?? 0),
            currentStock: Math.round(currentStock * 10) / 10,
            shortfallQty,
            coverRatioPct,
            basisLabel: `Sold ${priorFrom} – ${priorTo}`,
          };
        })
        .filter((x) => x.shortfallQty > 0)
        .sort((a, b) => b.referenceSales - a.referenceSales)
        .slice(0, 20);

      // Lost-Season Dealer Rescue (Cross-FY)
      const curCustMap = new Map<string, { yala: number; maha: number; lastBillDate: string | null }>();
      for (const c of curCusts) {
        curCustMap.set(String(c.name ?? "").trim().toLowerCase(), {
          yala: Number(c.yalaSales ?? 0),
          maha: Number(c.mahaSales ?? 0),
          lastBillDate: c.lastBillDate ? String(c.lastBillDate).slice(0, 10) : null,
        });
      }

      const seasonField = currentSeason === "yala" ? "yalaSales" : "mahaSales";
      const lostDealers: LostSeasonDealerRow[] = ((priorSets[4] ?? []) as Record<string, unknown>[])
        .map((p) => {
          const name = String(p.name ?? "");
          const priorAmt = Number(p[seasonField] ?? 0);
          const curHit = curCustMap.get(name.trim().toLowerCase());
          const curAmt = curHit ? (currentSeason === "yala" ? curHit.yala : curHit.maha) : 0;
          const dropPct = priorAmt > 0 ? Math.round(((priorAmt - curAmt) / priorAmt) * 100) : 0;
          return {
            code: Number(p.code),
            name,
            town: p.town ? String(p.town) : null,
            priorSeasonSales: priorAmt,
            currentSeasonSales: curAmt,
            dropPct,
            lastBillDate: curHit?.lastBillDate ?? (p.lastBillDate ? String(p.lastBillDate).slice(0, 10) : null),
          };
        })
        .filter((d) => d.priorSeasonSales >= 50_000 && d.dropPct >= 60)
        .sort((a, b) => b.priorSeasonSales - a.priorSeasonSales)
        .slice(0, 15);

      return {
        mode: "cross-fy",
        asOfDate,
        currentSeason,
        currentFyLabel: curYrInfo?.label || "Current FY",
        priorFyLabel: priorYear.label,
        upcomingWindowLabel,
        currentSeasons,
        priorSeasons,
        monthly,
        stockUpRadar,
        lostDealers,
      };
    } catch {
      // Fall through cleanly to single-FY mode if prior FY DB is offline
    }
  }

  // Graceful Single-FY Fallback: compare active/peak season SKUs against live stock, and Yala vs Maha dealer shifts
  const targetSeason: AgroSeason = currentSeason === "inter" ? "maha" : currentSeason;
  const stockUpRadar: SeasonalStockRadarItem[] = curSkus
    .filter((r) => String(r.season) === targetSeason)
    .map((r) => {
      const seasonQty = Math.max(0, Number(r.qtySold ?? 0));
      // 45-day equivalent share of a 150-day Sri Lankan agro season (~30%)
      const ref45Qty = Math.max(1, Math.round(seasonQty * 0.3 * 10) / 10);
      const currentStock = Number(r.currentStock ?? 0);
      const shortfallQty = Math.max(0, Math.ceil(ref45Qty - currentStock));
      const coverRatioPct = ref45Qty > 0 ? Math.min(200, Math.round((Math.max(0, currentStock) / ref45Qty) * 100)) : 100;
      return {
        code: Number(r.code),
        alias: String(r.alias ?? ""),
        name: String(r.name ?? "Item"),
        nameSl: r.nameSl ? String(r.nameSl) : null,
        unit: String(r.unit ?? "Unit"),
        supplierName: String(r.supplierName ?? "Unassigned"),
        referenceQty: ref45Qty,
        referenceSales: Number(r.salesAmt ?? 0),
        currentStock: Math.round(currentStock * 10) / 10,
        shortfallQty,
        coverRatioPct,
        basisLabel: `${targetSeason === "yala" ? "Yala" : "Maha"} 45d run-rate`,
      };
    })
    .filter((x) => x.shortfallQty > 0)
    .sort((a, b) => b.referenceSales - a.referenceSales)
    .slice(0, 18);

  // Intra-year seasonal dealer drop-off: bought heavily in Yala (or Maha) but quiet in the active season
  const compareFrom = targetSeason === "maha" ? "yalaSales" : "mahaSales";
  const compareTo = targetSeason === "maha" ? "mahaSales" : "yalaSales";
  const lostDealers: LostSeasonDealerRow[] = curCusts
    .map((c) => {
      const prevAmt = Number(c[compareFrom] ?? 0);
      const curAmt = Number(c[compareTo] ?? 0);
      const dropPct = prevAmt > 0 ? Math.round(((prevAmt - curAmt) / prevAmt) * 100) : 0;
      return {
        code: Number(c.code),
        name: String(c.name ?? ""),
        town: c.town ? String(c.town) : null,
        priorSeasonSales: prevAmt,
        currentSeasonSales: curAmt,
        dropPct,
        lastBillDate: c.lastBillDate ? String(c.lastBillDate).slice(0, 10) : null,
      };
    })
    .filter((d) => d.priorSeasonSales >= 50_000 && d.dropPct >= 60)
    .sort((a, b) => b.priorSeasonSales - a.priorSeasonSales)
    .slice(0, 15);

  return {
    mode: "single-fy",
    asOfDate,
    currentSeason,
    currentFyLabel: curYrInfo?.label || "Current FY",
    priorFyLabel: null,
    upcomingWindowLabel,
    currentSeasons,
    priorSeasons: null,
    monthly,
    stockUpRadar,
    lostDealers,
  };
}
