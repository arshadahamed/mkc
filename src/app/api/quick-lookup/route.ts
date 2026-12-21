import type { NextRequest } from "next/server";
import { canAccess, figuresHidden, requireApiUser } from "@/lib/auth/session";
import { encodeCostCode, resolveUserCostPolicy } from "@/lib/cost-code";
import { getPriceLevels } from "@/lib/price-levels";
import { listItemSuppliers } from "@/lib/queries/items";
import { getQuickCustomerSummary, queryQuickProducts, type QuickLookupScope } from "@/lib/queries/quick-lookup";
import { listSalesCustomers } from "@/lib/queries/reports";
import { getSettings, type DiscountRule } from "@/lib/store";

export const dynamic = "force-dynamic";

function limitForCustomer(rules: DiscountRule[], partyCode: number): number | null {
  if (!rules.length) return null;
  if (partyCode > 0) {
    const specific = rules.find((r) => r.partyCode === partyCode);
    if (specific) return specific.maxPct;
  }
  const global = rules.find((r) => r.partyCode === null);
  return global ? global.maxPct : null;
}

/**
 * Fast JSON backend for the Quick Product, MRP, Hold-to-Reveal Cost & Customer Discount Lookup Modal.
 * - Encodes 0–9 cost codes SERVER-SIDE so viewers never receive the raw cipher key.
 * - Enforces role-based purchase price visibility and Ctrl+Shift+H figures-hidden protection.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser();
  if ("error" in auth) return auth.error;
  const user = auth.user;

  // canAccess lets administrators in already, while still applying this device's screen limits.
  const allowed =
    canAccess(user, "pricelist") ||
    canAccess(user, "items") ||
    canAccess(user, "customers") ||
    canAccess(user, "reports");
  if (!allowed) {
    return Response.json({ error: "You don't have access to product prices or customer discounts." }, { status: 403 });
  }

  if (figuresHidden(user)) {
    return Response.json(
      { locked: true, error: "Figures are hidden on this device. Unlock them with your password first." },
      { status: 423, headers: { "Cache-Control": "no-store" } },
    );
  }

  const sp = request.nextUrl.searchParams;
  const mode = sp.get("mode") || "search";
  const settings = await getSettings();
  const baseCostPolicy = resolveUserCostPolicy(settings.costCode, user.role);
  const costLockedByQuickPin = user.authLevel !== "full" && (baseCostPolicy.canRevealPrice || baseCostPolicy.canRevealCode);
  const costPolicy =
    user.authLevel === "full"
      ? baseCostPolicy
      : { ...baseCostPolicy, canRevealCode: false, canRevealPrice: false, idleDisplay: "masked" as const };

  if (mode === "init") {
    const canSeeCustomers = canAccess(user, "customers") || canAccess(user, "reports") || canAccess(user, "sales");
    const [customers, suppliers, levels] = await Promise.all([
      canSeeCustomers ? listSalesCustomers(false).catch(() => []) : Promise.resolve([]),
      listItemSuppliers().catch(() => []),
      getPriceLevels(),
    ]);

    return Response.json(
      {
        customers: customers.map((c) => ({ code: c.code, name: c.name, town: c.town?.replace(/[\s,]+$/, "") || null })),
        suppliers,
        priceLabels: {
          list: levels.list.label,
          counter: levels.counter.label,
          loose: levels.loose.label,
          purchase: levels.purchase.label,
        },
        costPolicy,
        costLockedByQuickPin,
        canSeeCustomers,
        canOpenItems: canAccess(user, "items"),
        canOpenSales: canAccess(user, "sales"),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const q = (sp.get("q") ?? "").trim().slice(0, 80);
  const canSeeCustomers = canAccess(user, "customers") || canAccess(user, "reports") || canAccess(user, "sales");
  const party = canSeeCustomers ? Math.max(0, Math.floor(Number(sp.get("party") || 0) || 0)) : 0;
  const supplier = Math.max(0, Math.floor(Number(sp.get("supplier") || 0) || 0));
  const inStock = sp.get("inStock") === "1";
  const rawScope = sp.get("scope") || "all";
  const scope: QuickLookupScope = rawScope === "bought" || rawScope === "discounted" ? rawScope : "all";
  const limit = Math.min(100, Math.max(10, Math.floor(Number(sp.get("limit") || 60) || 60)));

  const [result, customerSummary] = await Promise.all([
    queryQuickProducts({ q, party, supplier, inStock, scope, limit }),
    party > 0 ? getQuickCustomerSummary(party) : Promise.resolve(null),
  ]);

  const customerLimitPct = limitForCustomer(settings.discountRules, party);

  const items = result.rows.map((r) => {
    const costCode = costPolicy.canRevealCode ? encodeCostCode(r.purchasePrice, settings.costCode.digits) || null : null;
    const purchasePrice = costPolicy.canRevealPrice ? r.purchasePrice : null;
    const hasDiscount = r.lastDiscPerUnit !== null && Math.abs(r.lastDiscPerUnit) >= 0.005;
    const overLimit = Boolean(
      hasDiscount && customerLimitPct !== null && r.lastDiscPct !== null && r.lastDiscPct > customerLimitPct + 0.005,
    );

    return {
      code: r.code,
      name: r.name,
      nameSl: r.nameSl,
      alias: r.alias,
      unit: r.unit,
      altUnit: r.altUnit,
      conv: r.conv,
      salePrice: r.salePrice,
      wholesalePrice: r.wholesalePrice,
      loosePrice: r.loosePrice,
      supplier: r.supplier,
      stock: r.stock,
      deactivated: r.deactivated,
      blocked: r.blocked,
      belowCost: Boolean(
        costPolicy.canRevealPrice &&
          r.purchasePrice > 0 &&
          ((r.wholesalePrice > 0 && r.wholesalePrice < r.purchasePrice - 0.005) ||
            (r.salePrice > 0 && r.salePrice < r.purchasePrice - 0.005)),
      ),
      costCode,
      purchasePrice,
      lastDate: r.lastDate ? r.lastDate.toISOString() : null,
      lastVchCode: r.lastVchCode,
      lastVchNo: r.lastVchNo,
      lastListPrice: r.lastListPrice,
      lastDiscPerUnit: r.lastDiscPerUnit,
      lastDiscPct: r.lastDiscPct,
      lastRate: r.lastRate,
      lastQty: r.lastQty,
      timesBought: r.timesBought,
      overLimit,
    };
  });

  return Response.json(
    {
      items,
      total: result.total,
      customerLimitPct,
      customerSummary,
      costPolicy,
      costLockedByQuickPin,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
