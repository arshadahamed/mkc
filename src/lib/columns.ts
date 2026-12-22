// Table columns each person can show, hide and reorder (the "Columns" button on a table).
// Their choice is saved on their own account (AppUser.prefs.columns), so it follows them to any device.
// Safe to import from client components.

export interface ColumnDef {
  key: string;
  label: string;
  /** Always shown (the column that identifies the row). */
  locked?: boolean;
  /** Hidden until the person turns it on. */
  off?: boolean;
  /** Only administrators can turn it on (e.g. purchase price). */
  adminOnly?: boolean;
  /**
   * The screen version in which this column became shown by default. People whose saved choice is
   * older get it added once (at its default spot); after they save again, their choice is kept.
   */
  defaultSince?: number;
}

export interface ScreenColumns {
  title: string;
  /** One line under the list explaining what the choice affects. */
  note: string;
  /** Bumped when a column becomes shown by default (see ColumnDef.defaultSince). Missing = 1. */
  version?: number;
  columns: ColumnDef[];
}

export const SCREEN_COLUMNS = {
  customers: {
    title: "All customers",
    note: "Applies to the table on this screen.",
    columns: [
      { key: "name", label: "Customer", locked: true },
      { key: "code", label: "BUSY code", off: true },
      { key: "town", label: "Town" },
      { key: "phone", label: "Phone" },
      { key: "balance", label: "Balance now" },
      { key: "bills", label: "Bills" },
      { key: "sales", label: "Total bought" },
      { key: "avgBill", label: "Average bill", off: true },
      { key: "lastBill", label: "Last bill" },
      { key: "daysSince", label: "Days since last bill", off: true },
    ],
  },
  "customer-products": {
    title: "Last discount on each product",
    note: "Applies to the product table on every customer card and its printout.",
    columns: [
      { key: "product", label: "Product", locked: true },
      { key: "invoice", label: "Last bill" },
      { key: "qty", label: "Qty" },
      { key: "listPrice", label: "List price" },
      { key: "discount", label: "Discount %" },
      { key: "discUnit", label: "Disc. / unit" },
      { key: "discAmount", label: "Discount amount" },
      { key: "rate", label: "Net rate" },
      { key: "amount", label: "Line amount", off: true },
      { key: "priceNow", label: "Price today" },
      { key: "times", label: "Times" },
    ],
  },
  "customer-discounts": {
    title: "Discounts, all customers",
    note: "Applies to the table on this screen. The CSV export always has every column.",
    columns: [
      { key: "party", label: "Customer", locked: true },
      { key: "item", label: "Product", locked: true },
      { key: "code", label: "Item code", off: true },
      { key: "invoice", label: "Last invoice" },
      { key: "qty", label: "Qty" },
      { key: "listPrice", label: "List price" },
      { key: "discount", label: "Discount %" },
      { key: "discUnit", label: "Disc. / unit" },
      { key: "discAmount", label: "Disc. amount" },
      { key: "rate", label: "Net rate" },
      { key: "amount", label: "Line amount" },
      { key: "times", label: "Times bought" },
      { key: "totalQty", label: "Total qty", off: true },
    ],
  },
  "price-list": {
    title: "Price list",
    note: "Applies to the table, the printout and the CSV export. Stock stays off printouts, since those go to customers.",
    version: 2,
    columns: [
      { key: "code", label: "Code" },
      { key: "name", label: "Product", locked: true },
      { key: "supplier", label: "Supplier", off: true },
      { key: "unit", label: "Unit" },
      { key: "list", label: "List price" },
      { key: "counter", label: "Counter price" },
      { key: "loose", label: "Loose price" },
      { key: "purchase", label: "Purchase price", off: true, adminOnly: true },
      { key: "stock", label: "In stock", defaultSince: 2 },
    ],
  },
} satisfies Record<string, ScreenColumns>;

export type ColumnScreen = keyof typeof SCREEN_COLUMNS;

export const isColumnScreen = (v: unknown): v is ColumnScreen => typeof v === "string" && Object.hasOwn(SCREEN_COLUMNS, v);

/** The columns this person may choose from (admin-only ones left out for viewers). */
export function columnChoices(screen: ColumnScreen, isAdmin: boolean): ColumnDef[] {
  return (SCREEN_COLUMNS[screen].columns as ColumnDef[]).filter((c) => isAdmin || !c.adminOnly);
}

/** Default visible columns, in the screen's own order. */
export function defaultColumns(screen: ColumnScreen, isAdmin: boolean): string[] {
  return columnChoices(screen, isAdmin)
    .filter((c) => !c.off)
    .map((c) => c.key);
}

/** The screen's current column version (saved with a person's choice). */
export function columnsVersion(screen: ColumnScreen): number {
  return (SCREEN_COLUMNS[screen] as ScreenColumns).version ?? 1;
}

/**
 * Visible column keys in display order: the saved choice with unknown or forbidden keys dropped and
 * locked columns put back (at their default spot if missing). No saved choice = the default.
 * `savedVersion` is the screen version the choice was saved under (missing = 1): columns that became
 * default after it are added at their default spot.
 */
export function resolveColumns(screen: ColumnScreen, saved: readonly string[] | undefined, isAdmin: boolean, savedVersion = 1): string[] {
  const choices = columnChoices(screen, isAdmin);
  if (!saved) return defaultColumns(screen, isAdmin);
  const allowed = new Set(choices.map((c) => c.key));
  const out = [...new Set(saved.filter((k) => allowed.has(k)))];
  choices.forEach((c, i) => {
    const added = !c.off && (c.defaultSince ?? 1) > savedVersion;
    if ((c.locked || added) && !out.includes(c.key)) out.splice(Math.min(i, out.length), 0, c.key);
  });
  return out;
}

/** Visible columns for a person, from their session (prefs) and role. */
export function columnsFor(
  user: { role: string; prefs?: { columns?: Record<string, string[]>; columnsVersion?: Record<string, number> } },
  screen: ColumnScreen,
): string[] {
  return resolveColumns(screen, user.prefs?.columns?.[screen], user.role === "admin", user.prefs?.columnsVersion?.[screen]);
}
