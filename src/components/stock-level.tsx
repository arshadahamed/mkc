import type { ReactNode } from "react";
import { Tag } from "@/components/ui";
import { qty } from "@/lib/format";
import { hasAltUnit, inAltUnits } from "@/lib/units";

/** What the price list needs to show an item's stock. */
export interface StockInfo {
  stock: number;
  unit: string | null;
  altUnit: string | null;
  conv: number;
}

export type StockState = "in" | "out" | "below";

/** In stock, out of stock (zero), or below zero (BUSY shows more sold than received). */
export function stockState(stock: number): StockState {
  if (stock > 0.0005) return "in";
  if (stock < -0.0005) return "below";
  return "out";
}

const BELOW_ZERO_TIP = "BUSY shows more of this item sold than received. Check its purchase and stock entries in BUSY.";

/** The same stock in the loose unit (1,200 Kgs.), or null when the item has no second unit. */
function looseLine(i: StockInfo): string | null {
  return hasAltUnit(i) && Math.abs(i.stock) >= 0.0005 ? `${qty(inAltUnits(i.stock, i.conv))} ${i.altUnit}` : null;
}

/**
 * Stock for a table cell (right-aligned): the quantity with its unit and the loose-unit amount
 * underneath. Zero shows an "Out of stock" tag; below zero is red and says so, so the colour is
 * never the only signal.
 */
export function StockLevel({ item }: { item: StockInfo }) {
  const state = stockState(item.stock);
  if (state === "out") return <Tag tone="amber">Out of stock</Tag>;
  const loose = looseLine(item);
  const below = state === "below";
  return (
    <span className="inline-flex flex-col items-end leading-tight" title={below ? BELOW_ZERO_TIP : undefined}>
      <span className={`tnum whitespace-nowrap font-semibold ${below ? "text-danger" : "text-ink"}`}>
        {qty(item.stock)}
        {item.unit && <span className={`ml-1 text-xs font-medium ${below ? "text-danger/80" : "text-ink-3"}`}>{item.unit}</span>}
      </span>
      {loose && <span className={`tnum mt-0.5 whitespace-nowrap text-xs ${below ? "text-danger/80" : "text-ink-3"}`}>{loose}</span>}
      {below && <span className="mt-0.5 text-xs font-semibold text-danger">Below zero</span>}
    </span>
  );
}

/** Tag for the top-right of a phone row when the item can't be sold from stock (none or below zero). */
export function StockBadge({ item }: { item: StockInfo }): ReactNode {
  const state = stockState(item.stock);
  if (state === "out") return <Tag tone="amber">Out of stock</Tag>;
  if (state === "below") return <Tag tone="red">Below zero</Tag>;
  return null;
}

/** "In stock 24 BAG · 1,200 Kgs." for the detail line of a phone row (nothing when out of stock: the badge says it). */
export function StockMeta({ item }: { item: StockInfo }): ReactNode {
  const state = stockState(item.stock);
  if (state === "out") return null;
  const loose = looseLine(item);
  const below = state === "below";
  return (
    <span className={below ? "text-danger" : undefined} title={below ? BELOW_ZERO_TIP : undefined}>
      {below ? "Stock" : "In stock"}{" "}
      <span className={`tnum font-semibold ${below ? "text-danger" : "text-ink"}`}>
        {qty(item.stock)}
        {item.unit ? ` ${item.unit}` : ""}
      </span>
      {loose && <span className="tnum"> · {loose}</span>}
    </span>
  );
}
