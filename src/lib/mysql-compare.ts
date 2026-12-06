import "server-only";
import { query, queryMany, withEngine, type Engine } from "@/lib/db";
import { getSettings } from "@/lib/store";
import { readSort } from "@/lib/sort";
import { COPY_TABLES } from "@/lib/mysql-copy";
import { getDashboard } from "@/lib/queries/dashboard";
import { getAnalysisRaw } from "@/lib/queries/analysis";
import { CUSTOMER_SORTS, PRODUCT_SORTS, customerLatestBills, customerProducts, getCustomerCard, listCustomerNames, listCustomers } from "@/lib/queries/customers";
import { ITEM_SORTS, getItem, listItemSuppliers, listItems } from "@/lib/queries/items";
import { ACCOUNT_SORTS, getLedger, listAccountGroups, listAccounts } from "@/lib/queries/accounts";
import { VOUCHER_SORTS, getVoucher, listSeries, listVoucherParties, listVouchers } from "@/lib/queries/vouchers";
import { DISCOUNT_SORTS, customerLastDiscounts, listSalesCustomers, listSalesSeries, monthlyNetSales } from "@/lib/queries/reports";
import { searchBills, searchCustomers, searchProducts } from "@/lib/queries/search";

/*
 * Runs the screens' own queries on SQL Server and on the MySQL copy and compares the answers, so an administrator
 * can see that the copy gives the same figures before switching the screens to it. Nothing is changed anywhere.
 */

export interface CompareRow {
  id: string;
  label: string;
  /** same: identical; order: same rows, but rows with equal sort values came back in another order. */
  status: "same" | "order" | "different" | "error";
  diffs: string[];
  error?: string;
  mssqlMs: number;
  mysqlMs: number;
}

export interface CompareResult {
  at: string;
  by: string;
  rows: CompareRow[];
  same: number;
  different: number;
  errors: number;
}

const g = globalThis as unknown as { __mkcCompare?: CompareResult; __mkcComparing?: boolean };
export const lastCompare = () => g.__mkcCompare ?? null;
export const comparing = () => Boolean(g.__mkcComparing);

// ---------- comparing two answers ----------

const near = (a: number, b: number) => Math.abs(a - b) <= 0.005 + 1e-9 * Math.max(Math.abs(a), Math.abs(b));
const show = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 19) : typeof v === "string" ? JSON.stringify(v.length > 40 ? v.slice(0, 40) + "…" : v) : String(v));

function diff(a: unknown, b: unknown, path: string, out: string[]) {
  if (out.length >= 6) return;
  if (a instanceof Date || b instanceof Date) {
    const ta = a instanceof Date ? a.getTime() : NaN;
    const tb = b instanceof Date ? b.getTime() : NaN;
    if (ta !== tb) out.push(`${path}: ${show(a)} vs ${show(b)}`);
    return;
  }
  if (typeof a === "number" && typeof b === "number") {
    if (!near(a, b)) out.push(`${path}: ${a} vs ${b}`);
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) out.push(`${path}: ${a.length} rows vs ${b.length} rows`);
    for (let i = 0; i < Math.min(a.length, b.length) && out.length < 6; i++) diff(a[i], b[i], `${path}[${i}]`, out);
    return;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      if (!(k in (a as object))) out.push(`${path}.${k}: missing on SQL Server`);
      else if (!(k in (b as object))) out.push(`${path}.${k}: missing on MySQL`);
      else diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`, out);
      if (out.length >= 6) return;
    }
    return;
  }
  if (a !== b) out.push(`${path}: ${show(a)} vs ${show(b)}`);
}

/** A sort key for a row: numbers rounded to whole units, so tiny float differences don't change the order. */
function sortKey(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (typeof x === "number" ? Math.round(x) : x));
}

/** Same rows in another order (ties in ORDER BY): sort both sides the same way, then compare with the usual tolerance. */
function sameIgnoringOrder(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    const sorted = (x: unknown[]) => x.map((r) => [sortKey(r), r] as const).sort((p, q) => (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : 0)).map((p) => p[1]);
    const d: string[] = [];
    diff(sorted(a), sorted(b), "", d);
    return d.length === 0;
  }
  if (a && b && typeof a === "object" && typeof b === "object" && !(a instanceof Date)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].every((k) => {
      const x = (a as Record<string, unknown>)[k];
      const y = (b as Record<string, unknown>)[k];
      const d: string[] = [];
      diff(x, y, "", d);
      return d.length === 0 || sameIgnoringOrder(x, y);
    });
  }
  return false;
}

// ---------- the checks ----------

interface Check {
  id: string;
  label: string;
  run: () => Promise<unknown>;
}

async function timed(engine: Engine, fn: () => Promise<unknown>): Promise<{ value?: unknown; error?: string; ms: number }> {
  const t = Date.now();
  try {
    const value = await withEngine(engine, fn, { fresh: true, database: null });
    return { value, ms: Date.now() - t };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err), ms: Date.now() - t };
  }
}

async function buildChecks(): Promise<Check[]> {
  const settings = await getSettings();
  // Sample codes and the date range come from SQL Server, then both engines answer the same questions.
  const ctx = await withEngine(
    "mssql",
    async () => {
      const [range] = await query<{ first: Date; last: Date }>("SELECT MIN(Date) AS first, MAX(Date) AS last FROM Tran1 WHERE VchType <> 61");
      const [cust] = await query<{ code: number }>(
        `SELECT TOP 1 t.MasterCode1 AS code FROM Tran1 t JOIN Master1 a ON a.Code = t.MasterCode1
         WHERE t.VchType = 9 AND a.ParentGrp NOT IN (111, 112) GROUP BY t.MasterCode1 ORDER BY COUNT(*) DESC`,
      );
      const [item] = await query<{ code: number }>("SELECT TOP 1 MasterCode1 AS code FROM Tran2 WHERE RecType = 2 AND VchType = 9 GROUP BY MasterCode1 ORDER BY COUNT(*) DESC");
      const [vch] = await query<{ code: number }>("SELECT TOP 1 VchCode AS code FROM Tran1 WHERE VchType = 9 ORDER BY Date DESC, VchCode DESC");
      return { range, cust: cust?.code ?? 0, item: item?.code ?? 0, vch: vch?.code ?? 0 };
    },
    { fresh: true, database: null },
  );
  const last = ctx.range?.last ? ctx.range.last.toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  const fyYear = Number(last.slice(0, 4)) - (Number(last.slice(5, 7)) >= 4 ? 0 : 1);
  const from = `${fyYear}-04-01`;
  const sort = <T extends Record<string, import("@/lib/sort").SortOption>>(o: T, k: keyof T & string) => readSort({}, o, k).orderBy;
  const dealer = { dealerSeries: settings.dealerSeries, restockDays: settings.thresholds.restockDays, slowDays: settings.thresholds.slowDays };

  return [
    {
      id: "rows",
      label: "Rows in each BUSY table",
      run: async () => {
        const sets = await queryMany(COPY_TABLES.map((t) => `SELECT COUNT(*) AS n FROM ${t};`).join("\n"));
        return Object.fromEntries(COPY_TABLES.map((t, i) => [t, Number(sets[i]?.[0]?.n ?? 0)]));
      },
    },
    { id: "range", label: "First and last voucher dates", run: () => query("SELECT MIN(Date) AS first, MAX(Date) AS last FROM Tran1 WHERE VchType <> 61") },
    { id: "dashboard", label: `Dashboard, ${from} to ${last}`, run: () => getDashboard(from, last, {}, dealer) },
    { id: "analysis", label: `Analysis, ${from} to ${last}`, run: () => getAnalysisRaw(from, last, { dealerSeries: settings.dealerSeries }) },
    { id: "customers", label: "Customers, first page", run: () => listCustomers({ q: "", orderBy: sort(CUSTOMER_SORTS, "name"), balance: "all", activity: "any", offset: 0, pageSize: 50 }) },
    { id: "customer-search", label: "Customers, searched and owing", run: () => listCustomers({ q: "a", orderBy: sort(CUSTOMER_SORTS, "balance"), balance: "owing", activity: "90", offset: 0, pageSize: 50 }) },
    { id: "customer-names", label: "Customer names (quick switcher)", run: () => listCustomerNames() },
    { id: "customer-card", label: `Customer card (code ${ctx.cust})`, run: () => getCustomerCard(ctx.cust) },
    { id: "customer-products", label: "Customer card: products and last discounts", run: () => customerProducts(ctx.cust, { q: "", orderBy: sort(PRODUCT_SORTS, "recent") }) },
    { id: "customer-bills", label: "Customer card: latest bills", run: () => customerLatestBills(ctx.cust) },
    { id: "items", label: "Items, first page", run: () => listItems({ q: "", stock: "all", orderBy: sort(ITEM_SORTS, "name"), supplier: 0, offset: 0, pageSize: 50 }) },
    { id: "items-filtered", label: "Items in stock, not sold for 30 days", run: () => listItems({ q: "", stock: "inStock", sold: "notSold30", orderBy: sort(ITEM_SORTS, "code"), supplier: 0, offset: 0, pageSize: 50 }) },
    { id: "item", label: `Item page (code ${ctx.item})`, run: () => getItem(ctx.item, from, last) },
    { id: "suppliers", label: "Item suppliers", run: () => listItemSuppliers() },
    { id: "accounts", label: "Accounts, first page", run: () => listAccounts({ grp: 0, q: "", orderBy: sort(ACCOUNT_SORTS, "name"), side: "all", offset: 0, pageSize: 50 }) },
    { id: "account-groups", label: "Account groups", run: () => listAccountGroups() },
    { id: "ledger", label: `Ledger of customer ${ctx.cust}`, run: () => getLedger(ctx.cust, from, last, 0, 100) },
    { id: "sales", label: "Sales bills, first page", run: () => listVouchers({ types: [9], from, to: last, orderBy: sort(VOUCHER_SORTS, "date"), offset: 0, pageSize: 50 }) },
    { id: "purchases", label: "Purchases, first page", run: () => listVouchers({ types: [2], from, to: last, orderBy: sort(VOUCHER_SORTS, "amount"), offset: 0, pageSize: 50 }) },
    { id: "voucher", label: `Bill ${ctx.vch}`, run: () => getVoucher(ctx.vch) },
    { id: "series", label: "Voucher series and parties", run: async () => [await listSeries([9]), await listVoucherParties([2])] },
    {
      id: "discounts",
      label: "Discounts report, first page",
      run: () => customerLastDiscounts({ from, to: last, party: 0, q: "", onlyDiscounted: true, includeWalkIn: false, orderBy: sort(DISCOUNT_SORTS, "party"), offset: 0, pageSize: 50 }),
    },
    { id: "monthly", label: "Net sales per month (targets)", run: () => monthlyNetSales() },
    { id: "sales-series", label: "Sales series (Settings)", run: () => listSalesSeries() },
    { id: "sales-customers", label: "Customers on sales bills", run: () => listSalesCustomers(false) },
    { id: "search", label: "Search: customers, products, bills", run: async () => [await searchCustomers("ka"), await searchProducts("50"), await searchBills("1")] },
  ];
}

/** Runs every check on both engines, one after the other. Takes a little while on a big company. */
export async function runCompare(by: string): Promise<CompareResult> {
  if (g.__mkcComparing) throw new Error("A comparison is already running.");
  g.__mkcComparing = true;
  try {
    const rows: CompareRow[] = [];
    for (const c of await buildChecks()) {
      const a = await timed("mssql", c.run);
      const b = await timed("mysql", c.run);
      const row: CompareRow = { id: c.id, label: c.label, status: "same", diffs: [], mssqlMs: a.ms, mysqlMs: b.ms };
      if (a.error || b.error) {
        row.status = "error";
        row.error = b.error ? `MySQL: ${b.error}` : `SQL Server: ${a.error}`;
      } else {
        diff(a.value, b.value, c.id, row.diffs);
        if (row.diffs.length) row.status = sameIgnoringOrder(a.value, b.value) ? "order" : "different";
      }
      rows.push(row);
    }
    const result: CompareResult = {
      at: new Date().toISOString(),
      by,
      rows,
      same: rows.filter((r) => r.status === "same" || r.status === "order").length,
      different: rows.filter((r) => r.status === "different").length,
      errors: rows.filter((r) => r.status === "error").length,
    };
    g.__mkcCompare = result;
    return result;
  } finally {
    g.__mkcComparing = false;
  }
}
