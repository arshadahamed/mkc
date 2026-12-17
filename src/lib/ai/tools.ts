import "server-only";
import { getDataRange } from "@/lib/queries/common";
import { getDashboard } from "@/lib/queries/dashboard";
import { getCollectionsData } from "@/lib/queries/collections";
import { getReorderPlan, getSuppliersHub } from "@/lib/queries/suppliers";
import { getBusyAuditReport } from "@/lib/queries/busy-audit";
import { getBusyDataHealth } from "@/lib/queries/data-health";
import { getDayCloseReport } from "@/lib/queries/day-close";
import { queryQuickProducts } from "@/lib/queries/quick-lookup";
import { listCustomers } from "@/lib/queries/customers";
import { getSettings } from "@/lib/store";
import type { ToolDefinition } from "./deepseek";

/**
 * Strictly allowlisted, read-only BUSY business intelligence tool registry for "Ask BusyPos AI".
 * The LLM can NEVER write or execute raw SQL — it may only invoke these typed functions.
 */

export const AI_COPILOT_TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "get_sales_pulse",
      description:
        "Get MKC sales, gross margin %, bill counts, dealer vs counter channel split, cash/card/cheque/credit mix, and top items/customers for the last N days.",
      parameters: {
        type: "object",
        properties: {
          days: { type: "number", description: "Number of recent days ending on the latest BUSY date (default 30, min 1, max 365)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_overdue_collections",
      description:
        "Get top overdue credit customers (with 30/60/90+ day aging buckets and open bill counts), unadjusted credits, and CHQ IN HAND cheque register summary.",
      parameters: {
        type: "object",
        properties: {
          minDays: { type: "number", description: "Optional minimum days overdue filter (e.g. 60 or 90)." },
          limit: { type: "number", description: "Maximum number of customers to return (default 12, max 25)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_stock_and_reorder",
      description:
        "Get urgent stockout, negative stock, and low-cover SKUs with 30d/90d sales velocity, days of cover, supplier name, and latest GRN cost.",
      parameters: {
        type: "object",
        properties: {
          urgency: {
            type: "string",
            enum: ["negative", "stockout", "critical", "all"],
            description: "Filter by urgency bucket (default 'all' returns top urgent items first).",
          },
          limit: { type: "number", description: "Max items to return (default 15, max 30)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_supplier_payables",
      description:
        "Get Sundry Creditor suppliers (BUSY Group 117), total payables owed, overdue supplier bills, due-within-7-days bills, and low-stock SKU counts per supplier.",
      parameters: {
        type: "object",
        properties: {
          onlyOverdue: { type: "boolean", description: "When true, return only suppliers with overdue bills." },
          limit: { type: "number", description: "Max suppliers to return (default 12, max 25)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_pos_integrity_audit",
      description:
        "Get BUSY POS integrity watchdog data: deleted vouchers (DeletedInfo), late edits (>24h after creation in CheckList), repeated edits (3+ times), and high-value sales returns.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_data_health_summary",
      description:
        "Get BUSY Master Data Hygiene Score (0-100) and counts/examples of deactivated items, below-cost priced items, missing-cost items, negative stock, and unadjusted credits.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_day_close_report",
      description:
        "Get End-of-Day Counter Z-Report for a specific date (YYYY-MM-DD) or the latest BUSY sales day: per-counter bills/sales, tender mix, returns, receipts, payouts, and expected drawer cash.",
      parameters: {
        type: "object",
        properties: {
          date: { type: "string", description: "Optional business date YYYY-MM-DD (defaults to latest BUSY sales date)." },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_products_or_customers",
      description:
        "Look up specific products (English, Sinhala NameSL, or item code) with prices/stock/status, or look up specific customers with balance, town, and last bill date.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search term (product name, Sinhala name, item code, or customer name)." },
          kind: { type: "string", enum: ["products", "customers"], description: "Whether to search products or customers (default 'products')." },
        },
        required: ["query"],
      },
    },
  },
];

export const TOOL_LABELS: Record<string, string> = {
  get_sales_pulse: "Sales & Margin Pulse",
  get_overdue_collections: "Collections & Cheques",
  get_stock_and_reorder: "Stock & Auto-Reorder",
  get_supplier_payables: "Supplier Payables",
  get_pos_integrity_audit: "POS Audit Watchdog",
  get_data_health_summary: "BUSY Data Health",
  get_day_close_report: "Daily Close Z-Report",
  search_products_or_customers: "Catalog / Customer Lookup",
};

export interface NameMasker {
  mask: (realName: string) => string;
  restore: (text: string) => string;
  scrubKnownNames: (text: string) => string;
  map: Record<string, string>;
}

/**
 * Creates a reversible anonymizer when `includeCustomerNames === false`.
 * Keeps real customer names off external AI APIs while restoring them locally for the admin.
 */
export function createNameMasker(allowRealNames: boolean, initialMap?: Record<string, string>): NameMasker {
  const realToCode = new Map<string, string>();
  const codeToReal: Record<string, string> = {};
  let seq = 0;

  if (!allowRealNames && initialMap && typeof initialMap === "object") {
    for (const [code, real] of Object.entries(initialMap)) {
      if (!/^CUST_\d+$/.test(code) || typeof real !== "string" || !real.trim()) continue;
      const clean = real.trim();
      codeToReal[code] = clean;
      realToCode.set(clean, code);
      const n = Number(code.slice(5));
      if (Number.isInteger(n) && n > seq) seq = n;
    }
  }

  return {
    map: codeToReal,
    mask(realName: string): string {
      const clean = String(realName || "").trim();
      if (!clean || allowRealNames) return clean;
      const existing = realToCode.get(clean);
      if (existing) return existing;
      const code = `CUST_${String(++seq).padStart(2, "0")}`;
      realToCode.set(clean, code);
      codeToReal[code] = clean;
      return code;
    },
    restore(text: string): string {
      if (allowRealNames || Object.keys(codeToReal).length === 0) return text;
      let out = text;
      // Sort longest codes first so CUST_10 is replaced before CUST_1
      for (const [code, real] of Object.entries(codeToReal).sort((a, b) => b[0].length - a[0].length)) {
        out = out.replaceAll(code, real);
      }
      return out;
    },
    scrubKnownNames(text: string): string {
      if (allowRealNames || realToCode.size === 0) return text;
      let out = text;
      // Sort longest real names first to prevent partial replacements
      for (const [real, code] of [...realToCode.entries()].sort((a, b) => b[0].length - a[0].length)) {
        out = out.replaceAll(real, code);
      }
      return out;
    },
  };
}

const r0 = (n: number) => Math.round(Number(n) || 0);
const r1 = (n: number) => Math.round((Number(n) || 0) * 10) / 10;

export async function executeCopilotTool(
  name: string,
  rawArgs: Record<string, unknown>,
  masker: NameMasker,
): Promise<unknown> {
  switch (name) {
    case "get_sales_pulse": {
      const days = Math.min(365, Math.max(1, Math.floor(Number(rawArgs.days) || 30)));
      const [settings, range] = await Promise.all([getSettings(), getDataRange()]);
      const to = range.last;
      const from = new Date(Date.parse(to) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
      const d = await getDashboard(
        from,
        to,
        { items: "amount", customers: "amount" },
        {
          dealerSeries: settings.dealerSeries,
          restockDays: settings.thresholds.restockDays,
          slowDays: settings.thresholds.slowDays,
        },
      );
      const paidAtTill = d.payments.cash + d.payments.card + d.payments.cheque;
      const grossProfit = d.cur.costedValue - d.cur.cost;
      return {
        period: { from, to, days },
        netSalesLkr: r0(d.cur.sales),
        prevPeriodSalesLkr: r0(d.prev.sales),
        bills: d.cur.bills,
        grossMarginPct: d.cur.costedValue > 0 ? r1((grossProfit / d.cur.costedValue) * 100) : null,
        grossProfitLkr: r0(grossProfit),
        returnsLkr: r0(d.cur.salesReturns),
        tenders: {
          cash: r0(d.payments.cash),
          card: r0(d.payments.card),
          cheque: r0(d.payments.cheque),
          creditLeftOnAccount: r0(Math.max(0, d.cur.sales - paidAtTill)),
        },
        channels: d.bySeries.slice(0, 8).map((s) => ({
          series: s.series,
          dealer: Boolean(s.dealer),
          bills: s.bills,
          salesLkr: r0(s.amount),
        })),
        topItems: d.topItems.slice(0, 8).map((it) => ({
          code: it.code,
          name: it.name,
          salesLkr: r0(it.amount),
          qty: r1(it.qty),
        })),
        topCustomers: d.topCustomers.slice(0, 8).map((c) => ({
          code: c.code,
          name: masker.mask(c.name),
          salesLkr: r0(c.amount),
          bills: c.bills,
        })),
      };
    }

    case "get_overdue_collections": {
      const minDays = Math.max(0, Math.floor(Number(rawArgs.minDays) || 0));
      const limit = Math.min(25, Math.max(1, Math.floor(Number(rawArgs.limit) || 12)));
      const col = await getCollectionsData();
      const filtered = col.customers.filter((c) => c.maxDaysOld >= minDays).slice(0, limit);
      return {
        asOfDate: col.asOfDate,
        summary: {
          totalReceivableLkr: r0(col.summary.totalReceivable),
          owingCustomersCount: col.summary.owingCustomersCount,
          band0_30: r0(col.summary.band0_30),
          band31_60: r0(col.summary.band31_60),
          band61_90: r0(col.summary.band61_90),
          band90Plus: r0(col.summary.band90Plus),
          unadjustedCreditsLkr: r0(col.summary.unadjustedCreditsTotal),
          chequeInHandBalanceLkr: r0(col.chequeAccountBalance),
          chequesCount: col.summary.chequesReceivedCount,
        },
        customers: filtered.map((c) => ({
          code: c.code,
          name: masker.mask(c.name),
          town: c.town,
          balanceOwedLkr: r0(c.balanceOwed),
          band90PlusLkr: r0(c.band90Plus),
          maxDaysOld: c.maxDaysOld,
          openBillsCount: c.openBillsCount,
          lastPaymentDate: c.lastPaymentDate,
          link: `/customers/${c.code}`,
        })),
      };
    }

    case "get_stock_and_reorder": {
      const urgency = typeof rawArgs.urgency === "string" ? rawArgs.urgency : "all";
      const limit = Math.min(30, Math.max(1, Math.floor(Number(rawArgs.limit) || 15)));
      const plan = await getReorderPlan();
      const items = plan.items
        .filter((it) => (urgency === "all" ? it.urgency !== "ok" : it.urgency === urgency))
        .slice(0, limit);
      return {
        asOfDate: plan.asOfDate,
        counts: {
          negative: plan.items.filter((i) => i.urgency === "negative").length,
          stockout: plan.items.filter((i) => i.urgency === "stockout").length,
          critical10d: plan.items.filter((i) => i.urgency === "critical").length,
          low21d: plan.items.filter((i) => i.urgency === "low").length,
        },
        items: items.map((it) => ({
          code: it.code,
          alias: it.alias,
          name: it.name,
          nameSl: it.nameSl,
          urgency: it.urgency,
          stock: r1(it.stock),
          unit: it.unit,
          sold30d: r1(it.sold30),
          daysCover: it.daysCover,
          supplier: it.supplierName,
          estUnitCostLkr: r0(it.lastGrnRate ?? it.purchasePrice),
          link: `/items/${it.code}`,
        })),
      };
    }

    case "get_supplier_payables": {
      const onlyOverdue = Boolean(rawArgs.onlyOverdue);
      const limit = Math.min(25, Math.max(1, Math.floor(Number(rawArgs.limit) || 12)));
      const hub = await getSuppliersHub();
      const list = hub.suppliers
        .filter((s) => (onlyOverdue ? s.overdueAmount >= 1 : s.balancePayable >= 1 || s.openBillsCount > 0))
        .slice(0, limit);
      return {
        asOfDate: hub.asOfDate,
        summary: {
          totalSuppliers: hub.summary.totalSuppliers,
          owedSuppliersCount: hub.summary.owedSuppliersCount,
          totalPayableLkr: r0(hub.summary.totalPayable),
          overdueTotalLkr: r0(hub.summary.overdueTotal),
          dueSoon7dLkr: r0(hub.summary.dueSoonTotal),
        },
        suppliers: list.map((s) => ({
          code: s.code,
          name: s.name,
          balancePayableLkr: r0(s.balancePayable),
          overdueLkr: r0(s.overdueAmount),
          dueSoonLkr: r0(s.dueSoonAmount),
          openBillsCount: s.openBillsCount,
          nextDueDate: s.nextDueDate,
          lowStockItems: s.lowStockItemsCount,
          link: `/suppliers/${s.code}`,
        })),
      };
    }

    case "get_pos_integrity_audit": {
      const audit = await getBusyAuditReport();
      return {
        summary: audit.summary,
        recentDeletedVouchers: audit.deletedVouchers.slice(0, 10).map((d) => ({
          vchType: d.vchTypeName,
          series: d.series,
          vchNo: d.vchNo,
          vchDate: d.vchDateLabel,
          amountLkr: r0(d.originalAmount),
          deletedBy: d.deletedBy,
          computer: d.computerName,
          deletedAt: d.deletionTime ? d.deletionTime.toISOString() : null,
        })),
        lateEditedVouchers: audit.editedVouchers
          .filter((e) => e.lateEdit)
          .slice(0, 10)
          .map((e) => ({
            vchCode: e.vchCode,
            vchNo: e.vchNo,
            vchType: e.vchTypeName,
            party: e.party ? masker.mask(e.party) : null,
            amountLkr: r0(e.amount),
            editCount: e.editCount,
            hoursAfterCreate: e.lagHours,
            lastEditor: e.lastEditedBy,
            link: e.vchType === 9 ? `/sales/${e.vchCode}` : `/vouchers/${e.vchCode}`,
          })),
        screenLink: "/admin/audit",
      };
    }

    case "get_data_health_summary": {
      const health = await getBusyDataHealth();
      return {
        score: health.score,
        grade: health.grade,
        summary: health.summary,
        deactivatedItems: health.deactivated.slice(0, 10).map((x) => ({
          code: x.code,
          alias: x.alias,
          name: x.name,
          stock: r1(x.stock),
          link: `/items/${x.code}`,
        })),
        belowCostItems: health.belowCost.slice(0, 10).map((x) => ({
          code: x.code,
          alias: x.alias,
          name: x.name,
          purchasePrice: r0(x.purchasePrice),
          counterPrice: r0(x.wholesalePrice),
          listPrice: r0(x.salePrice),
          link: `/items/${x.code}`,
        })),
        screenLink: "/admin/data-health",
      };
    }

    case "get_day_close_report": {
      const requestedDate = typeof rawArgs.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawArgs.date) ? rawArgs.date : undefined;
      const range = await getDataRange();
      const report = await getDayCloseReport(requestedDate || range.last, range.last);
      return {
        dayIso: report.dayIso,
        latestBusyDate: report.latestBusyDate,
        summary: {
          billsCount: report.summary.billsCount,
          netSalesLkr: r0(report.summary.netSales),
          returnsLkr: r0(report.summary.returnsTotal),
          cashAtTillLkr: r0(report.summary.cashAtTill),
          cardLkr: r0(report.summary.cardTotal),
          chequeLkr: r0(report.summary.chequeTotal),
          creditSalesLkr: r0(report.summary.creditSales),
          receiptsCashLkr: r0(report.summary.receiptsCash),
          paymentsCashLkr: r0(report.summary.paymentsCash),
          expectedNetCashFlowLkr: r0(report.summary.expectedNetCashFlow),
        },
        counters: report.counters.map((c) => ({
          name: c.seriesName,
          bills: c.bills,
          salesLkr: r0(c.grossSales),
          cashLkr: r0(c.cashAmt),
          creditLkr: r0(c.creditAmt),
        })),
        screenLink: `/close-day?day=${report.dayIso}`,
      };
    }

    case "search_products_or_customers": {
      const q = String(rawArgs.query ?? "").trim().slice(0, 80);
      const kind = rawArgs.kind === "customers" ? "customers" : "products";
      if (!q) return { error: "Provide a search query." };
      if (kind === "customers") {
        const res = await listCustomers({
          q,
          orderBy: "x.balance ASC",
          balance: "all",
          activity: "any",
          offset: 0,
          pageSize: 10,
        });
        return {
          total: res.total,
          customers: res.rows.map((c) => ({
            code: c.code,
            name: masker.mask(c.name),
            town: c.town,
            balanceOwedLkr: r0(-c.balance),
            bills: c.bills,
            totalSalesLkr: r0(c.sales),
            link: `/customers/${c.code}`,
          })),
        };
      }
      const res = await queryQuickProducts({
        q,
        party: 0,
        supplier: 0,
        inStock: false,
        scope: "all",
        limit: 12,
      });
      return {
        total: res.total,
        products: res.rows.map((p) => ({
          code: p.code,
          alias: p.alias,
          name: p.name,
          nameSl: p.nameSl,
          unit: p.unit,
          stock: r1(p.stock),
          listPriceLkr: r0(p.salePrice),
          counterPriceLkr: r0(p.wholesalePrice),
          purchasePriceLkr: r0(p.purchasePrice),
          supplier: p.supplier,
          deactivated: p.deactivated,
          blocked: p.blocked,
          link: `/items/${p.code}`,
        })),
      };
    }

    default:
      return { error: `Unknown tool: ${name}` };
  }
}
