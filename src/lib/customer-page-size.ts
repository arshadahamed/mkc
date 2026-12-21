/**
 * Rows-per-page choices for the tables on a customer's page.
 *
 * Kept out of the "use client" PerPageSelect file on purpose: the server page reads
 * the URL with parseCustomerPageSize, and a server component can't call a plain
 * function exported from a client module (Next.js turns it into a client reference
 * and the call throws, so the whole page fails to load).
 */
export const CUSTOMER_PAGE_SIZES = {
  "10": 10,
  "25": 25,
  "50": 50,
  "100": 100,
  all: 5000,
} as const;

export type CustomerPageSizeKey = keyof typeof CUSTOMER_PAGE_SIZES;

/** Reads a page-size choice from the URL; anything unknown falls back to 10 rows. */
export function parseCustomerPageSize(raw: string): { key: CustomerPageSizeKey; size: number } {
  const k = (Object.hasOwn(CUSTOMER_PAGE_SIZES, raw) ? raw : "10") as CustomerPageSizeKey;
  return { key: k, size: CUSTOMER_PAGE_SIZES[k] };
}
