/**
 * Units and price levels for BUSY items. Safe to import from client components.
 *
 * Checked against the shop's bills (Dec 2026):
 *  - D2 is charged on WHOLE SALE invoices to dealers, before their trade discount (avg ~25%). It matches
 *    the item's MRP on 98% of items, so it is the list price.
 *  - D3 is what the RETAIL 1/2/3 counters charge walk-in customers, with no discount.
 *  - D21 is the price per alternate unit when a bag is opened and sold loose (e.g. 220 per Kgs.).
 *  - D4 is the latest purchase price.
 * Change the labels here and every page, export and filter follows.
 */
export const PRICE_LEVELS = {
  list: { label: "List price (MRP)", short: "List / MRP", help: "Billed to dealers on WHOLE SALE invoices, before their discount" },
  counter: { label: "Counter price", short: "Counter", help: "Charged to walk-in customers at the RETAIL counters" },
  loose: { label: "Loose price", short: "Loose", help: "Per alternate unit, when a bag or pack is opened and sold by weight or volume" },
  purchase: { label: "Purchase price", short: "Cost", help: "Latest purchase price in BUSY" },
} as const;

export interface UnitInfo {
  unit: string | null;
  altUnit: string | null;
  /** Alternate units per main unit (BUSY item D1), e.g. 50 Kgs. per BAG. */
  conv: number;
}

/**
 * BUSY fills the alternate unit on most items with an unused 1:1 pair (Gms./ML and the like).
 * The second unit is real only when it differs from the main unit and converts at something other than 1:1.
 */
export function hasAltUnit(i: UnitInfo): boolean {
  return Boolean(i.altUnit && i.unit && i.altUnit !== i.unit && Number.isFinite(Number(i.conv)) && Number(i.conv) > 0 && Math.abs(Number(i.conv) - 1) > 1e-9);
}

/**
 * A conversion below 1 where the main unit is a bag, piece or box almost always means it was typed the wrong
 * way round (VOVO LANKEM 20KG is set as "1 BAG = 0.05 Kgs."), so every loose unit sold takes 1/conv bags off stock.
 */
export function conversionLooksInverted(i: UnitInfo): boolean {
  return hasAltUnit(i) && Number(i.conv) < 1;
}

const num = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 3 });

/** "1 BAG = 50 Kgs." */
export function conversionText(i: UnitInfo): string {
  return `1 ${i.unit} = ${num.format(Number(i.conv))} ${i.altUnit}`;
}

/** A main-unit price spread over the alternate unit (12,500 a BAG = 250 a Kgs.). */
export function perAltUnit(price: number, conv: number): number {
  return conv > 0 ? Number(price) / Number(conv) : 0;
}

/** Main-unit quantity in alternate units (12.4 BAG = 620 Kgs.). */
export function inAltUnits(qtyMain: number, conv: number): number {
  return Number(qtyMain) * Number(conv);
}

/** Markup of a selling price over cost, as a share of the selling price (gross margin). */
export function marginPct(price: number, cost: number): number | null {
  return price > 0 && cost > 0 ? ((price - cost) / price) * 100 : null;
}
