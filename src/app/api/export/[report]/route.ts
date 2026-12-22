import type { NextRequest } from "next/server";
import { adminAllowedHere, canAccess, clientIp, figuresHidden, requireApiFullUser, type SessionUser } from "@/lib/auth/session";
import { viewingYear } from "@/lib/fy";
import { csvCell } from "@/lib/csv";
import { listMasterPriceEvents } from "@/lib/price-monitor";
import { getCostDriftAlerts, type DriftSeverity } from "@/lib/queries/price-monitor";
import { PRODUCT_SORTS, customerProducts, getCustomerCard } from "@/lib/queries/customers";
import { numFilter, oneOf, readSort } from "@/lib/sort";
import { getSettings, logActivity, type ModuleKey } from "@/lib/store";
import { limitSql } from "@/lib/discount-limits";
import { dateRange, num, str, type SearchParams } from "@/lib/queries/common";
import { ITEM_SORTS, SOLD_FILTERS, STOCK_FILTERS, UNIT_FILTERS, getItem, listItems, type SoldFilter, type StockFilter, type UnitFilter } from "@/lib/queries/items";
import { discountAmount, discountPerTyped, filterMoves, readMoveFilters, readMoveSort, sortMoves, withRunning } from "@/lib/item-moves";
import { VCH, vchName } from "@/lib/busy";
import { PAY_FILTERS, VOUCHER_SORTS, listVouchers } from "@/lib/queries/vouchers";
import { PAYMENT_FLOW_FILTERS, PAYMENT_SORTS, listPaymentsAndReceipts } from "@/lib/queries/payments";
import { hasAltUnit, inAltUnits } from "@/lib/units";
import { getPriceLevels } from "@/lib/price-levels";
import { ACCOUNT_SORTS, SIDE_FILTERS, listAccounts } from "@/lib/queries/accounts";
import { DISCOUNT_SORTS, customerLastDiscounts } from "@/lib/queries/reports";
import { isoDay, localDay } from "@/lib/format";
import { columnsFor } from "@/lib/columns";

export const dynamic = "force-dynamic";

const MAX_ROWS = 100_000;

type Cell = string | number | Date | null | undefined;

function csv(header: string[], rows: Cell[][]): string {
  const esc = (v: Cell) => {
    if (v === null || v === undefined) return "";
    if (v instanceof Date) return v.getUTCFullYear() < 1900 ? "" : isoDay(v);
    if (typeof v === "number") return csvCell(Math.round(v * 1000) / 1000);
    return csvCell(v); // names from BUSY could start with = + - @: never let Excel run them as formulas
  };
  // BOM so Excel opens Sinhala/Tamil names and LKR amounts correctly.
  return "﻿" + [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
}

const REPORTS: Record<string, { module: ModuleKey | ModuleKey[] | "admin"; build: (sp: SearchParams, user: SessionUser) => Promise<string> }> = {
  "price-changes": {
    module: ["pricelist", "items"],
    build: async (sp, user) => {
      const levels = await getPriceLevels();
      const isAdmin = user.role === "admin";
      const daysRaw = num(sp, "days");
      const fieldRaw = str(sp, "field");
      const dirRaw = str(sp, "dir");
      const { events } = await listMasterPriceEvents({
        includeCost: isAdmin,
        q: str(sp, "q"),
        supplier: num(sp, "supplier") || undefined,
        field: fieldRaw === "list" || fieldRaw === "counter" || fieldRaw === "purchase" || fieldRaw === "loose" ? fieldRaw : "all",
        direction: dirRaw === "up" || dirRaw === "down" ? dirRaw : "all",
        days: daysRaw > 0 ? daysRaw : null,
        offset: 0,
        pageSize: MAX_ROWS,
      });
      const labelFor = (f: string) =>
        f === "list" ? levels.list.label : f === "counter" ? levels.counter.label : f === "purchase" ? levels.purchase.label : levels.loose.label;
      if (isAdmin) {
        return csv(
          [
            "Detected at",
            "BUSY edited at",
            "BUSY user",
            "Item code",
            "Product",
            "Supplier",
            "Unit",
            "Stock at change",
            "Price level",
            "Old price",
            "New price",
            "Change (LKR)",
            "Change %",
            "Counter margin before %",
            "Counter margin after %",
            "Stock cost impact",
            "Flags",
            "Note",
          ],
          events.flatMap((e) =>
            e.changes.map((c) => [
              e.detectedAt,
              e.busyModifiedAt ?? "",
              e.busyModifiedBy ?? "",
              e.alias,
              e.name,
              e.supplier ?? "",
              e.unit ?? "",
              e.stockAtChange,
              labelFor(c.field),
              c.oldValue,
              c.newValue,
              c.delta,
              c.pctChange ?? "",
              e.marginBefore.counter ?? "",
              e.marginAfter.counter ?? "",
              c.field === "purchase" ? e.stockCostImpact ?? "" : "",
              e.flags.join("; "),
              e.note ?? "",
            ]),
          ),
        );
      }
      return csv(
        ["Detected at", "BUSY edited at", "Item code", "Product", "Supplier", "Unit", "Price level", "Old price", "New price", "Change (LKR)", "Change %"],
        events.flatMap((e) =>
          e.changes.map((c) => [
            e.detectedAt,
            e.busyModifiedAt ?? "",
            e.alias,
            e.name,
            e.supplier ?? "",
            e.unit ?? "",
            labelFor(c.field),
            c.oldValue,
            c.newValue,
            c.delta,
            c.pctChange ?? "",
          ]),
        ),
      );
    },
  },
  "cost-drift": {
    module: "admin",
    build: async (sp) => {
      const levels = await getPriceLevels();
      const sevRaw = str(sp, "sev");
      const severity: "all" | DriftSeverity =
        sevRaw === "loss" || sevRaw === "thin" || sevRaw === "cost_up" || sevRaw === "cost_down" ? sevRaw : "all";
      const data = await getCostDriftAlerts({
        q: str(sp, "q"),
        supplier: num(sp, "supplier") || undefined,
        severity,
        inStockOnly: str(sp, "stock") === "1",
        offset: 0,
        pageSize: MAX_ROWS,
      });
      return csv(
        [
          "Alert level",
          "Item code",
          "Product",
          "Supplier",
          "Unit",
          "Stock now",
          `BUSY ${levels.purchase.label}`,
          "Latest GRN cost",
          "Latest GRN date",
          "Latest GRN voucher",
          "Previous GRN cost",
          "Cost drift (LKR)",
          "Cost drift %",
          levels.list.label,
          levels.counter.label,
          "Counter margin on latest cost %",
          "Stock cost gap (LKR)",
        ],
        data.rows.map((r) => [
          r.severity === "loss" ? "Below cost" : r.severity === "thin" ? "Thin margin (<5%)" : r.severity === "cost_up" ? "GRN cost rose" : "GRN cost dropped",
          r.alias,
          r.name,
          r.supplier ?? "",
          r.unit ?? "",
          r.stock,
          r.masterCost,
          r.latestGrnCost ?? "",
          r.latestGrnDate,
          r.latestGrnVchNo ?? "",
          r.prevGrnCost ?? "",
          r.costDrift,
          r.costDriftPct ?? "",
          r.masterList,
          r.masterCounter,
          r.effectiveMarginPct ?? "",
          r.stockGap || "",
        ]),
      );
    },
  },
  "customer-products": {
    module: "customers",
    build: async (sp) => {
      const code = num(sp, "party");
      const sort = readSort(sp, PRODUCT_SORTS, "recent");
      const card = await getCustomerCard(code);
      const rows = card
        ? await customerProducts(code, { q: str(sp, "q"), orderBy: sort.orderBy, onlyDiscounted: str(sp, "disc") === "1", priceChanged: str(sp, "changed") === "1", minDiscPct: numFilter(sp, "minpct") })
        : [];
      return csv(
        ["Customer", "Balance now (Dr-/Cr+)", "Item code", "Product", "Last bill", "Bill date", "Qty", "Unit", "Sold loose", "List price", "Discount %", "Discount per unit", "Discount amount", "Net rate", "Line amount", "Price today (same unit)", "Counter price today", "Times bought", "Previous discount %"],
        rows.map((r) => [card!.customer.name, card!.customer.balance, r.alias, r.item, r.vchNo, r.date, r.qty, r.unit, r.loose ? "yes" : "", r.listPrice, r.discPct, r.discPerUnit, r.discAmount, r.rate, r.amount, r.priceNow, r.counterNow, r.times, r.prevDiscPct]),
      );
    },
  },
  "price-list": {
    module: "pricelist",
    // Follows the person's column choice on the Price list (same columns, same order); purchase price only for admins.
    build: async (sp, user) => {
      const levels = await getPriceLevels();
      const cols = columnsFor(user, "price-list");
      const showCost = cols.includes("purchase");
      const showStock = cols.includes("stock");
      const { rows } = await listItems({
        q: str(sp, "q"),
        stock: oneOf(sp, "stock", Object.keys(STOCK_FILTERS) as StockFilter[]),
        orderBy: (() => {
          const s = readSort(sp, ITEM_SORTS, "name");
          const allowed = (s.key !== "purchasePrice" || showCost) && (s.key !== "stock" || showStock) && s.key !== "value";
          return allowed ? s.orderBy : readSort({}, ITEM_SORTS, "name").orderBy;
        })(),
        supplier: num(sp, "supplier"),
        units: oneOf(sp, "units", Object.keys(UNIT_FILTERS) as UnitFilter[]),
        minPrice: numFilter(sp, "min"),
        maxPrice: numFilter(sp, "max"),
        pricedOnly: str(sp, "unpriced") !== "1",
        offset: 0,
        pageSize: MAX_ROWS,
      });
      type Row = (typeof rows)[number];
      const alt = (r: Row) => hasAltUnit(r);
      const COLS: Record<string, { head: string[]; cells: (r: Row) => Cell[] }> = {
        code: { head: ["Item code"], cells: (r) => [r.alias] },
        name: { head: ["Product"], cells: (r) => [r.name] },
        supplier: { head: ["Supplier"], cells: (r) => [r.supplier] },
        unit: { head: ["Unit", "Alternate unit", "Alternate units per unit"], cells: (r) => [r.unit, alt(r) ? r.altUnit : "", alt(r) ? r.conv : ""] },
        list: { head: [levels.list.label], cells: (r) => [r.salePrice] },
        counter: { head: [levels.counter.label], cells: (r) => [r.wholesalePrice] },
        loose: { head: [`${levels.loose.label} (per alternate unit)`], cells: (r) => [alt(r) && r.loosePrice > 0 ? r.loosePrice : ""] },
        purchase: { head: [levels.purchase.label], cells: (r) => [r.purchasePrice] },
        stock: { head: ["In stock"], cells: (r) => [r.stock] },
      };
      const used = cols.filter((k) => COLS[k]);
      return csv(
        used.flatMap((k) => COLS[k].head),
        rows.map((r) => used.flatMap((k) => COLS[k].cells(r))),
      );
    },
  },
  items: {
    module: "items",
    build: async (sp) => {
      const levels = await getPriceLevels();
      const { rows } = await listItems({
        q: str(sp, "q"),
        stock: oneOf(sp, "stock", Object.keys(STOCK_FILTERS) as StockFilter[]),
        sold: oneOf(sp, "sold", Object.keys(SOLD_FILTERS) as SoldFilter[]),
        units: oneOf(sp, "units", Object.keys(UNIT_FILTERS) as UnitFilter[]),
        orderBy: readSort(sp, ITEM_SORTS, "name").orderBy,
        supplier: num(sp, "supplier"),
        minPrice: numFilter(sp, "min"),
        maxPrice: numFilter(sp, "max"),
        offset: 0,
        pageSize: MAX_ROWS,
      });
      return csv(
        [
          "Item code", "Item", "Unit", "Alternate unit", "Alternate units per unit", "Supplier",
          levels.list.label, levels.counter.label, `${levels.loose.label} (per alternate unit)`, levels.purchase.label,
          "Stock", "Stock in alternate units", "Stock value", "Last sold", "Last purchased",
        ],
        rows.map((r) => {
          const alt = hasAltUnit(r);
          return [
            r.alias, r.name, r.unit, alt ? r.altUnit : "", alt ? r.conv : "", r.supplier,
            r.salePrice, r.wholesalePrice, alt && r.loosePrice > 0 ? r.loosePrice : "", r.purchasePrice,
            r.stock, alt ? inAltUnits(r.stock, r.conv) : "", r.stockValue, r.lastSale, r.lastPurchase,
          ];
        }),
      );
    },
  },
  // One item's stock movement, exactly as filtered and sorted on its page (same period, same filters).
  "item-movements": {
    module: "items",
    build: async (sp) => {
      const code = num(sp, "code");
      const { from, to } = await dateRange(sp);
      const d = code ? await getItem(code, from, to) : null;
      const unit = d?.item.unit ?? "main unit";
      const header = [
        "Item code", "Item", "Date", "Voucher type", "Voucher no.", "Party", `In (${unit})`, `Out (${unit})`,
        "Qty as entered", "Unit entered", "Loose", "Rate (per unit entered)", "Discount (per unit entered)", "Discount amount", "Amount", `Stock after (${unit})`,
      ];
      if (!d) return csv(header, []);
      const sort = readMoveSort(sp);
      const rows = sortMoves(filterMoves(withRunning(d.movements, d.openingAtFrom), readMoveFilters(sp)), sort.key, sort.dir);
      return csv(
        header,
        rows.map((m) => [
          d.item.alias, d.item.name, m.date, vchName(m.vchType), m.vchNo, m.party, m.qty > 0 ? m.qty : "", m.qty < 0 ? -m.qty : "",
          m.enteredQty, m.enteredUnit, m.loose ? "yes" : "", m.rate, discountPerTyped(m), discountAmount(m), m.amount, m.running,
        ]),
      );
    },
  },
  accounts: {
    module: "accounts",
    build: async (sp) => {
      const { rows } = await listAccounts({
        grp: num(sp, "grp"),
        q: str(sp, "q"),
        orderBy: readSort(sp, ACCOUNT_SORTS, "name").orderBy,
        side: str(sp, "nonzero") === "1" && !str(sp, "side") ? "nonzero" : oneOf(sp, "side", SIDE_FILTERS),
        minBalance: numFilter(sp, "minbal"),
        maxBalance: numFilter(sp, "maxbal"),
        offset: 0,
        pageSize: MAX_ROWS,
      });
      return csv(
        ["Account", "Group", "Mobile", "Phone", "Address", "Opening (Dr-/Cr+)", "Debits", "Credits", "Balance (Dr-/Cr+)", "Balance side", "Last entry"],
        rows.map((r) => [r.name, r.groupName, r.mobile, r.telNo, r.address, r.opening, r.debit, r.credit, r.balance, r.balance < 0 ? "Dr" : r.balance > 0 ? "Cr" : "", r.lastDate]),
      );
    },
  },
  payments: {
    module: "vouchers",
    build: async (sp) => {
      const { from, to } = await dateRange(sp);
      const { rows } = await listPaymentsAndReceipts({
        from,
        to,
        flow: oneOf(sp, "flow", PAYMENT_FLOW_FILTERS),
        q: str(sp, "q"),
        party: num(sp, "party"),
        account: num(sp, "account"),
        minAmount: numFilter(sp, "min"),
        maxAmount: numFilter(sp, "max"),
        orderBy: readSort(sp, PAYMENT_SORTS, "date").orderBy,
        offset: 0,
        pageSize: MAX_ROWS,
      });
      return csv(
        ["Date", "Type", "Voucher No", "Party", "Party Group", "Cash / Bank Account", "Channel", "Bill / Chq Ref", "Narration", "Amount"],
        rows.map((r) => [
          r.date,
          vchName(r.vchType),
          r.vchNo || `#${r.vchCode}`,
          r.partyName,
          r.partyGroup,
          r.accountName,
          r.accountGroup,
          r.billRef,
          r.narration,
          r.amount,
        ]),
      );
    },
  },
  sales: {
    module: "sales",
    build: async (sp) => {
      const { from, to } = await dateRange(sp);
      const { rows } = await listVouchers({
        types: [VCH.SALES],
        from,
        to,
        q: str(sp, "q"),
        series: num(sp, "series"),
        minAmount: numFilter(sp, "min"),
        maxAmount: numFilter(sp, "max"),
        pay: oneOf(sp, "pay", PAY_FILTERS),
        orderBy: readSort(sp, VOUCHER_SORTS, "date").orderBy,
        offset: 0,
        pageSize: MAX_ROWS,
      });
      return csv(
        ["Date", "Bill number", "Customer", "Counter", "Lines", "Cash", "Card", "Cheque", "On account", "Amount"],
        rows.map((r) => {
          const cash = Number(r.cash ?? 0);
          const card = Number(r.card ?? 0);
          const cheque = Number(r.cheque ?? 0);
          const paid = cash + card + cheque;
          const credit = r.amount - paid > 0.005 ? r.amount - paid : 0;
          return [r.date, r.vchNo || `#${r.vchCode}`, r.party, r.series?.replace(/^\d{2}/, "") ?? "", r.lines, cash || "", card || "", cheque || "", credit || "", r.amount];
        }),
      );
    },
  },
  "customer-discounts": {
    module: "reports",
    build: async (sp) => {
      const { from, to } = await dateRange(sp);
      const limitExpr = limitSql((await getSettings()).discountRules, "x.partyCode");
      const { rows } = await customerLastDiscounts({
        from,
        to,
        party: num(sp, "party"),
        q: str(sp, "q"),
        onlyDiscounted: str(sp, "disc") !== "0",
        includeWalkIn: str(sp, "walkin") === "1",
        minDiscPct: numFilter(sp, "minpct"),
        maxDiscPct: numFilter(sp, "maxpct"),
        orderBy: readSort(sp, DISCOUNT_SORTS, "party").orderBy,
        limitSql: limitExpr,
        overLimit: Boolean(limitExpr) && str(sp, "over") === "1",
        offset: 0,
        pageSize: MAX_ROWS,
      });
      return csv(
        ["Customer", "Item code", "Product", "Last invoice", "Invoice date", "Qty", "Unit", "List price", "Discount %", "Discount limit %", "Over limit", "Discount per unit", "Discount amount", "Net rate", "Line amount", "Times bought", "Total qty"],
        rows.map((r) => [
          r.party, r.alias, r.item, r.vchNo, r.date, r.qty, r.unit, r.listPrice, r.discPct, r.discLimit,
          r.discLimit !== null && Math.abs(r.discPerUnit) >= 0.005 && r.discPct > r.discLimit + 0.005 ? "yes" : "",
          r.discPerUnit, r.discAmount, r.rate, r.amount, r.times, r.totalQty,
        ]),
      );
    },
  },
};

export async function GET(request: NextRequest, ctx: { params: Promise<{ report: string }> }) {
  const { report } = await ctx.params;
  const def = REPORTS[report];
  if (!def) return new Response("Unknown report", { status: 404 });
  const auth = await requireApiFullUser(
    Array.isArray(def.module) ? undefined : def.module,
    "Confirm your password before exporting or downloading data.",
  );
  if ("error" in auth) return auth.error;
  const user = auth.user;
  if (Array.isArray(def.module) && !def.module.some((m) => canAccess(user, m))) {
    return new Response("You don't have access to this.", { status: 403 });
  }
  if (def.module === "admin" && !adminAllowedHere(user)) {
    return new Response("You don't have access to this.", { status: 403 });
  }
  // Figures hidden on this device (Ctrl+Shift+H): no exports until the password has been entered.
  if (figuresHidden(user)) return new Response("Figures are hidden on this device. Show them with your password first, then export again.", { status: 423 });
  // Settings > Security > CSV export protection: optionally restrict bulk downloads to administrators or disable completely.
  const { security } = await getSettings();
  if (security.csvExports === "disabled" || (security.csvExports === "admins" && user.role !== "admin")) {
    await logActivity({
      username: user.username,
      action: "CSV export blocked (policy)",
      detail: `${report} (${security.csvExports})`,
      device: user.device?.label,
      deviceId: user.device?.id,
      ip: await clientIp(),
    });
    return new Response(
      security.csvExports === "disabled"
        ? "CSV exports are disabled by an administrator in Settings → Security."
        : "Only administrators are allowed to download CSV files (Settings → Security).",
      { status: 403 },
    );
  }

  const sp: SearchParams = Object.fromEntries(request.nextUrl.searchParams.entries());
  const body = await def.build(sp, user);
  // A previous financial year's export says so in its name (and in the activity log).
  const year = await viewingYear();
  const yearTag = year ? `-fy${year.label.replace("/", "-")}` : "";
  await logActivity({
    username: user.username,
    action: "Exported CSV",
    detail: year ? `${report} (${year.label})` : report,
    device: user.device?.label,
    deviceId: user.device?.id,
    ip: await clientIp(),
  });
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${report}${yearTag}-${localDay()}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
