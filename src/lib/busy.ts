/**
 * Codes used by BUSY Accounting v21 (inferred from the data, see docs/DATABASE_ANALYSIS.md).
 */

export const VCH = {
  PURCHASE: 2,
  SALES_RETURN: 3,
  STOCK_JOURNAL: 8,
  SALES: 9,
  PURCHASE_RETURN: 10,
  RECEIPT: 14,
  CONTRA: 15,
  JOURNAL: 16,
  PAYMENT: 19,
  OPENING_STOCK: 61,
} as const;

export const VCH_NAMES: Record<number, string> = {
  1: "Opening balance",
  2: "Purchase",
  3: "Sales return",
  8: "Stock journal",
  9: "Sales",
  10: "Purchase return",
  14: "Receipt",
  15: "Contra",
  16: "Journal",
  19: "Payment",
  61: "Opening stock",
};

export function vchName(type: number): string {
  return VCH_NAMES[type] ?? `Voucher type ${type}`;
}

export const MASTER = {
  ACCOUNT_GROUP: 1,
  ACCOUNT: 2,
  ITEM_GROUP: 5,
  ITEM: 6,
  UNIT: 8,
  BILL_SUNDRY: 9,
  MATERIAL_CENTRE: 11,
  VOUCHER_SERIES: 21,
  PRICE_CATEGORY: 51,
} as const;

/** Reserved BUSY account group codes. */
export const GROUP = {
  CASH_IN_HAND: 111,
  BANK_ACCOUNTS: 112,
  CUSTOMERS: 116,
  SUPPLIERS: 117,
} as const;

/** Voucher types shown on the "Vouchers" page, in tab order. */
export const VOUCHER_TABS = [
  { type: VCH.PURCHASE, label: "Purchases", slug: "purchases" },
  { type: VCH.SALES_RETURN, label: "Sales returns", slug: "sales-returns" },
  { type: VCH.PURCHASE_RETURN, label: "Purchase returns", slug: "purchase-returns" },
  { type: VCH.RECEIPT, label: "Receipts", slug: "receipts" },
  { type: VCH.STOCK_JOURNAL, label: "Stock journals", slug: "stock-journals" },
] as const;
