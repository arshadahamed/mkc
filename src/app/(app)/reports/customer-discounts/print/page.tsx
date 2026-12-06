import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/session";
import { dateRange, num, str, type SearchParams } from "@/lib/queries/common";
import { DISCOUNT_SORTS, customerLastDiscounts, listSalesCustomers } from "@/lib/queries/reports";
import { getCustomerCard } from "@/lib/queries/customers";
import { numFilter, readSort } from "@/lib/sort";
import { getSettings } from "@/lib/store";
import { getBrand } from "@/lib/branding";
import { limitFor, limitSql } from "@/lib/discount-limits";
import { hrefWith } from "@/lib/url";
import type { A4CustomerDossier, A4DiscountRow } from "@/components/discounts-a4-sheet";
import { DiscountsPrintStudio } from "@/components/discounts-print-studio";

export const metadata: Metadata = { title: "Print A4 — Customer discounts" };

function buildScopeLabel(opts: {
  onlyDiscounted: boolean;
  overLimit: boolean;
  minDiscPct: number | null;
  maxDiscPct: number | null;
  includeWalkIn: boolean;
  q: string;
}): string {
  const parts: string[] = [];
  if (opts.overLimit) parts.push("Over policy limit");
  else if (opts.onlyDiscounted) parts.push("Discounted items only");
  else parts.push("All products (incl. full-price)");
  if (opts.minDiscPct !== null && opts.maxDiscPct !== null) parts.push(`${opts.minDiscPct}%–${opts.maxDiscPct}%`);
  else if (opts.minDiscPct !== null) parts.push(`≥ ${opts.minDiscPct}%`);
  else if (opts.maxDiscPct !== null) parts.push(`≤ ${opts.maxDiscPct}%`);
  if (opts.includeWalkIn) parts.push("Walk-in included");
  if (opts.q) parts.push(`Match "${opts.q}"`);
  return parts.join(" · ");
}

export default async function CustomerDiscountsPrintPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser("reports");
  const sp = await searchParams;
  const [{ from, to }, settings, brand] = await Promise.all([dateRange(sp), getSettings(), getBrand()]);

  const party = num(sp, "party");
  const q = str(sp, "q");
  const submitted = str(sp, "f") === "1";
  const onlyDiscounted = submitted ? str(sp, "disc") === "1" : true;
  const limitExpr = limitSql(settings.discountRules, "x.partyCode");
  const overLimit = Boolean(limitExpr) && str(sp, "over") === "1";
  const includeWalkIn = str(sp, "walkin") === "1";
  const minDiscPct = numFilter(sp, "minpct");
  const maxDiscPct = numFilter(sp, "maxpct");
  const sort = readSort(sp, DISCOUNT_SORTS, "party");
  const grouped = sort.key === "party";

  // When a particular customer is selected, load up to 2,000 products so their entire discount schedule prints intact.
  const printLimit = party ? 2000 : 500;

  const [{ rows, total, summary }, customers, card] = await Promise.all([
    customerLastDiscounts({
      from,
      to,
      party,
      q,
      onlyDiscounted,
      includeWalkIn,
      minDiscPct,
      maxDiscPct,
      orderBy: sort.orderBy,
      limitSql: limitExpr,
      overLimit,
      offset: 0,
      pageSize: printLimit,
    }),
    listSalesCustomers(includeWalkIn),
    party ? getCustomerCard(party).catch(() => null) : Promise.resolve(null),
  ]);

  const fallbackCustomer = party ? customers.find((c) => c.code === party) : undefined;
  const custLimit = party ? limitFor(settings.discountRules, party) : null;

  let selectedCustomer: A4CustomerDossier | null = null;
  if (card) {
    const c = card.customer;
    const avgDisc = card.sales.listValue > 0 ? (card.sales.discount / card.sales.listValue) * 100 : 0;
    selectedCustomer = {
      code: c.code,
      name: c.name,
      groupName: c.groupName,
      address: [c.address1, c.address2].filter(Boolean).join(", "),
      phone: [c.mobile, c.telNo].filter(Boolean).join(" · "),
      balance: Number(c.balance ?? 0),
      bills: Number(card.sales.bills ?? 0),
      totalBought: Number(card.sales.amount ?? 0),
      lastBill: card.sales.lastBill ? new Date(card.sales.lastBill).toISOString() : null,
      avgDiscPct: avgDisc,
      pendingCount: Number(card.pending.count ?? 0),
      pendingAmount: Number(card.pending.amount ?? 0),
      discountLimit: custLimit,
    };
  } else if (fallbackCustomer) {
    selectedCustomer = {
      code: fallbackCustomer.code,
      name: fallbackCustomer.name,
      groupName: null,
      address: fallbackCustomer.town?.replace(/[\s,]+$/, "") ?? "",
      phone: "",
      balance: 0,
      bills: 0,
      totalBought: rows.reduce((s, r) => s + Number(r.amount), 0),
      lastBill: rows[0]?.date ? new Date(rows[0].date).toISOString() : null,
      avgDiscPct: summary.totalListValue > 0 ? (summary.totalDiscAmount / summary.totalListValue) * 100 : 0,
      pendingCount: 0,
      pendingAmount: 0,
      discountLimit: custLimit,
    };
  }

  const serialRows: A4DiscountRow[] = rows.map((r) => ({
    partyCode: Number(r.partyCode),
    party: r.party,
    itemCode: Number(r.itemCode),
    item: r.item,
    alias: r.alias,
    date: r.date instanceof Date ? r.date.toISOString() : String(r.date),
    vchNo: r.vchNo,
    qty: Number(r.qty),
    unit: r.unit,
    listPrice: Number(r.listPrice),
    discPerUnit: Number(r.discPerUnit),
    discPct: Number(r.discPct),
    discAmount: Number(r.discAmount),
    discLimit: r.discLimit === null ? null : Number(r.discLimit),
    rate: Number(r.rate),
    amount: Number(r.amount),
    times: Number(r.times),
    totalQty: Number(r.totalQty),
  }));

  const sharedParams: Record<string, string> = {};
  if (str(sp, "from")) sharedParams.from = str(sp, "from");
  if (str(sp, "to")) sharedParams.to = str(sp, "to");
  if (q) sharedParams.q = q;
  sharedParams.f = "1";
  sharedParams.disc = onlyDiscounted ? "1" : "0";
  if (includeWalkIn) sharedParams.walkin = "1";
  if (minDiscPct !== null) sharedParams.minpct = String(minDiscPct);
  if (maxDiscPct !== null) sharedParams.maxpct = String(maxDiscPct);
  if (overLimit) sharedParams.over = "1";
  if (!sort.isDefault) sharedParams.sort = `${sort.key}:${sort.dir}`;

  const backHref = hrefWith("/reports/customer-discounts", {
    ...sharedParams,
    party: party ? String(party) : undefined,
  });
  const exportHref = hrefWith("/api/export/customer-discounts", {
    from,
    to,
    party: party ? String(party) : "",
    q,
    disc: onlyDiscounted ? "1" : "0",
    walkin: includeWalkIn ? "1" : "0",
    minpct: minDiscPct === null ? "" : String(minDiscPct),
    maxpct: maxDiscPct === null ? "" : String(maxDiscPct),
    over: overLimit ? "1" : "",
    sort: `${sort.key}:${sort.dir}`,
  });

  const scopeLabel = buildScopeLabel({ onlyDiscounted, overLimit, minDiscPct, maxDiscPct, includeWalkIn, q });

  return (
    <DiscountsPrintStudio
      backHref={backHref}
      exportHref={exportHref}
      customers={customers}
      selectedParty={party}
      baseParams={sharedParams}
      sheetProps={{
        brand: {
          company: brand.company,
          system: brand.system,
          tagline: brand.tagline,
          logo: brand.logo,
          printFooter: brand.printFooter,
          address: settings.business.address,
          phone: settings.business.phone,
          email: settings.business.email,
        },
        preparedBy: user.displayName,
        from,
        to,
        scopeLabel,
        selectedCustomer,
        rows: serialRows,
        total,
        summary,
        grouped,
      }}
    />
  );
}
