import type { SearchParams } from "@/lib/queries/common";
import type { ItemDetail } from "@/lib/queries/items";
import { numFilter, oneOf, readSort, sortRows, type SortOption } from "@/lib/sort";

/*
 * Filtering, sorting and totals for an item's stock movements (the item page and its CSV export share these, so the
 * file always holds exactly the lines on screen). Quantities are in the item's main unit, signed: in is positive.
 */

export type Move = ItemDetail["movements"][number] & { running: number };

export const MOVE_SORTS = {
  date: { sql: "date", dir: "asc", label: "Date" },
  qty: { sql: "qty", dir: "desc", label: "Quantity" },
  rate: { sql: "rate", dir: "desc", label: "Rate" },
  amount: { sql: "amount", dir: "desc", label: "Amount" },
  disc: { sql: "disc", dir: "desc", label: "Discount" },
  party: { sql: "party", dir: "asc", label: "Party" },
} as const satisfies Record<string, SortOption>;

export const WAYS = ["all", "in", "out"] as const;
export const UNIT_KINDS = ["any", "whole", "loose"] as const;
export const DISC_KINDS = ["any", "yes", "no"] as const;

export interface MoveFilters {
  /** Voucher type, 0 = all. */
  vtype: number;
  way: (typeof WAYS)[number];
  /** Party name or voucher number, lower case. */
  who: string;
  unit: (typeof UNIT_KINDS)[number];
  disc: (typeof DISC_KINDS)[number];
  /** Quantity in main units (size, either direction). */
  minQty: number | null;
  maxQty: number | null;
  /** Rate as on the bill (per the unit it was sold in). */
  minRate: number | null;
  maxRate: number | null;
}

export function readMoveFilters(sp: SearchParams): MoveFilters {
  const raw = sp.vtype;
  const vtype = Number(Array.isArray(raw) ? raw[0] : raw);
  return {
    vtype: Number.isInteger(vtype) && vtype > 0 ? vtype : 0,
    way: oneOf(sp, "way", WAYS),
    who: String((Array.isArray(sp.who) ? sp.who[0] : sp.who) ?? "").trim().toLowerCase().slice(0, 80),
    unit: oneOf(sp, "unit", UNIT_KINDS),
    disc: oneOf(sp, "disc", DISC_KINDS),
    minQty: numFilter(sp, "minqty"),
    maxQty: numFilter(sp, "maxqty"),
    minRate: numFilter(sp, "minrate"),
    maxRate: numFilter(sp, "maxrate"),
  };
}

const hasDiscount = (m: Move) => Math.abs(Number(m.discPerUnit)) >= 0.005;

/**
 * Discount on a line. BUSY's D10 is per main unit (per bag), also on lines typed in the alternate unit (kg): a 100 kg
 * line at 650 against a list of 800 holds 3,750 = 150 a kg x 25 kg a bag. So the amount is D10 x main units, and the
 * discount per unit typed (next to a per-kg rate) is that amount over the quantity typed.
 */
export const discountAmount = (m: Pick<Move, "discPerUnit" | "qty">) => Math.abs(Number(m.discPerUnit)) * Math.abs(Number(m.qty));
export const discountPerTyped = (m: Pick<Move, "discPerUnit" | "qty" | "enteredQty">) =>
  Number(m.enteredQty) ? discountAmount(m) / Math.abs(Number(m.enteredQty)) : Math.abs(Number(m.discPerUnit));

/** Every line matching every filter, in the order given (date order from the query). */
export function filterMoves(moves: Move[], f: MoveFilters, skip?: keyof MoveFilters): Move[] {
  return moves.filter((m) => {
    const q = Math.abs(Number(m.qty));
    const rate = Number(m.rate);
    return (
      (skip === "vtype" || !f.vtype || m.vchType === f.vtype) &&
      (skip === "way" || f.way === "all" || (f.way === "in" ? m.qty > 0 : m.qty < 0)) &&
      (!f.who || `${m.party ?? ""} ${m.vchNo}`.toLowerCase().includes(f.who)) &&
      (f.unit === "any" || (f.unit === "loose" ? m.loose : !m.loose)) &&
      (f.disc === "any" || (f.disc === "yes" ? hasDiscount(m) : !hasDiscount(m))) &&
      (f.minQty === null || q >= f.minQty - 1e-9) &&
      (f.maxQty === null || q <= f.maxQty + 1e-9) &&
      (f.minRate === null || rate >= f.minRate - 1e-9) &&
      (f.maxRate === null || rate <= f.maxRate + 1e-9)
    );
  });
}

export function readMoveSort(sp: SearchParams) {
  return readSort(sp, MOVE_SORTS, "date");
}

export function sortMoves(moves: Move[], key: keyof typeof MOVE_SORTS, dir: "asc" | "desc"): Move[] {
  if (key === "date") return dir === "asc" ? moves : [...moves].reverse();
  return sortRows(
    moves,
    (m) =>
      key === "qty"
        ? Math.abs(Number(m.qty))
        : key === "rate"
          ? Number(m.rate)
          : key === "amount"
            ? Number(m.amount)
            : key === "disc"
              ? discountAmount(m)
              : m.party,
    dir,
  );
}

/** Running stock after each line, over every line in date order (worked out before any filter). */
export function withRunning(moves: ItemDetail["movements"], opening: number): Move[] {
  let running = opening;
  return moves.map((m) => {
    running += Number(m.qty);
    return { ...m, running };
  });
}

export interface MoveSummary {
  lines: number;
  /** Main units in (positive) and out (positive number). */
  inQty: number;
  outQty: number;
  /** Sales lines only: amount, main units, discount given. */
  salesAmount: number;
  salesQty: number;
  discount: number;
  /** Sales lines with a discount. */
  discLines: number;
  /** Purchase lines only. */
  purchaseAmount: number;
  purchaseQty: number;
}

export function moveSummary(moves: Move[]): MoveSummary {
  const s: MoveSummary = { lines: moves.length, inQty: 0, outQty: 0, salesAmount: 0, salesQty: 0, discount: 0, discLines: 0, purchaseAmount: 0, purchaseQty: 0 };
  for (const m of moves) {
    const q = Number(m.qty);
    if (q > 0) s.inQty += q;
    else s.outQty -= q;
    if (m.vchType === 9) {
      s.salesAmount += Number(m.amount);
      s.salesQty -= q;
      s.discount += discountAmount(m);
      if (hasDiscount(m)) s.discLines++;
    } else if (m.vchType === 2) {
      s.purchaseAmount += Number(m.amount);
      s.purchaseQty += q;
    }
  }
  return s;
}

/** How many lines each voucher type has under the other filters (for the type chips). */
export function typeCounts(moves: Move[], f: MoveFilters): Map<number, number> {
  const counts = new Map<number, number>();
  for (const m of filterMoves(moves, f, "vtype")) counts.set(m.vchType, (counts.get(m.vchType) ?? 0) + 1);
  return counts;
}

/** How many lines go in and out under the other filters (for the direction chips). */
export function wayCounts(moves: Move[], f: MoveFilters): Record<(typeof WAYS)[number], number> {
  const list = filterMoves(moves, f, "way");
  const inCount = list.filter((m) => m.qty > 0).length;
  const outCount = list.filter((m) => m.qty < 0).length;
  return { all: list.length, in: inCount, out: outCount };
}

/** The sort choices on the item page, "key:dir" with a label. */
export const MOVE_SORT_CHOICES: [key: keyof typeof MOVE_SORTS, dir: "asc" | "desc", label: string][] = [
  ["date", "asc", "Oldest first"],
  ["date", "desc", "Newest first"],
  ["qty", "desc", "Largest quantity"],
  ["qty", "asc", "Smallest quantity"],
  ["amount", "desc", "Largest amount"],
  ["rate", "desc", "Highest rate"],
  ["rate", "asc", "Lowest rate"],
  ["disc", "desc", "Largest discount"],
  ["party", "asc", "Party A–Z"],
];
