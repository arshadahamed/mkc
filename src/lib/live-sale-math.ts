/**
 * Exact integer-cent arithmetic, BUSY POS tender/balance derivation, time formatting,
 * and cross-tab deduplication helpers for Live "New Sale" alerts.
 *
 * Kept free of `server-only` imports so both `/api/sales/live`, client popup/notification
 * components, and automated unit tests share the exact same rules.
 */

export interface BusyTenderFields {
  cash: number;
  /** Physical cash handed over by the customer (`POSDet.CashRecdAmt`). */
  cashRecd?: number | null;
  card: number;
  cheque: number;
}

export interface SaleAmountBreakdown {
  /** Bill total in currency units, rounded to exact cents. */
  total: number;
  /** Amount tendered by the customer across Cash/Card/Cheque, rounded to exact cents. */
  tendered: number;
  /** Signed balance (`tendered - total`) in currency units. */
  balanceSigned: number;
  /** Non-negative amount to display (`Math.abs(balanceSigned)`), rounded to exact cents. */
  balanceDisplay: number;
  /** `"Balance"` when `>= 0` (change to give customer); `"Balance due"` when `< 0`. */
  balanceLabel: "Balance" | "Balance due";
  /** True strictly when `tendered - total < 0` (underpayment / credit sale). */
  isBalanceDue: boolean;
}

/** Converts a currency number to integer cents without floating-point drift (e.g. 19.99 -> 1999). */
export function toCents(value: unknown): number {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/** Converts integer cents back to a clean 2-decimal number (never -0 or 149.95000000000005). */
export function fromCents(cents: number): number {
  if (!Number.isFinite(cents) || cents === 0) return 0;
  const rounded = Math.round(cents);
  if (rounded === 0) return 0;
  return Number((rounded / 100).toFixed(2));
}

/**
 * Computes total tendered across all payment modes recorded in BUSY `POSDet`.
 * When `CashRecdAmt > 0` (e.g. customer handed 2,000.00 on a 1,850.00 bill), uses `CashRecdAmt`;
 * otherwise falls back to `CashAmt`, plus Card (`CCAmt1..3`) and Cheque (`ChequeAmt`).
 */
export function computeBusyTendered(p: BusyTenderFields): number {
  const cashRecdCents = Math.max(0, toCents(p.cashRecd ?? 0));
  const cashAmtCents = Math.max(0, toCents(p.cash));
  const cashTenderedCents = cashRecdCents > 0 ? cashRecdCents : cashAmtCents;
  const cardCents = Math.max(0, toCents(p.card));
  const chequeCents = Math.max(0, toCents(p.cheque));
  return fromCents(cashTenderedCents + cardCents + chequeCents);
}

/**
 * Computes Total, Tendered, and Balance / Balance due using integer-cent math:
 * - Uses `savedBalance` if explicitly provided, otherwise `tendered - total`.
 * - `>= 0` -> label `"Balance"` (change to return to customer).
 * - `< 0`  -> label `"Balance due"` with a positive `balanceDisplay` value.
 */
export function computeSaleBalance(opts: {
  total: number;
  tendered: number;
  savedBalance?: number | null;
}): SaleAmountBreakdown {
  const totalCents = Math.max(0, toCents(opts.total));
  const tenderedCents = Math.max(0, toCents(opts.tendered));
  const hasSaved =
    opts.savedBalance !== undefined &&
    opts.savedBalance !== null &&
    Number.isFinite(Number(opts.savedBalance));
  const balanceCents = hasSaved ? toCents(opts.savedBalance) : tenderedCents - totalCents;
  const isBalanceDue = balanceCents < 0;

  return {
    total: fromCents(totalCents),
    tendered: fromCents(tenderedCents),
    balanceSigned: fromCents(balanceCents),
    balanceDisplay: fromCents(Math.abs(balanceCents)),
    balanceLabel: isBalanceDue ? "Balance due" : "Balance",
    isBalanceDue,
  };
}

function format12Hour(hours24: number, minutes: number): string {
  const suffix = hours24 >= 12 ? "PM" : "AM";
  const h12 = hours24 % 12 || 12;
  const mm = String(minutes).padStart(2, "0");
  return `${h12}:${mm} ${suffix}`;
}

/**
 * Formats BUSY's `Tran1.CreationTime` (stored as wall-clock HH:mm:ss on `1899-12-30` UTC)
 * as `"2:45 PM"`. Falls back to `fallbackIso` in local time when `CreationTime` is `00:00:00` or null.
 */
export function formatBusySaleTime(
  creationTime: Date | string | null | undefined,
  fallbackIso?: string,
): string {
  if (creationTime) {
    const d = creationTime instanceof Date ? creationTime : new Date(String(creationTime));
    if (!Number.isNaN(d.getTime())) {
      const uh = d.getUTCHours();
      const um = d.getUTCMinutes();
      const us = d.getUTCSeconds();
      if (uh !== 0 || um !== 0 || us !== 0) {
        return format12Hour(uh, um);
      }
    }
  }
  const fb = fallbackIso ? new Date(fallbackIso) : new Date();
  if (Number.isNaN(fb.getTime())) return "";
  return format12Hour(fb.getHours(), fb.getMinutes());
}

/**
 * Bounded deduplication ledger helper: returns only unseen sale IDs in order and
 * records them into `ledger` (capped to `maxEntries` newest IDs) so each sale ID
 * alerts at most once across tabs, refreshes, and reconnects.
 */
export function claimUnseenSaleIds(
  incomingIds: readonly number[],
  existingIds: readonly number[],
  maxEntries = 300,
): { claimed: number[]; updatedLedger: number[] } {
  const seen = new Set<number>(existingIds.filter((n) => Number.isSafeInteger(n) && n > 0));
  const ledger = [...seen];
  const claimed: number[] = [];

  for (const id of incomingIds) {
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    ledger.push(id);
    claimed.push(id);
  }

  const updatedLedger = ledger.length > maxEntries ? ledger.slice(ledger.length - maxEntries) : ledger;
  return { claimed, updatedLedger };
}

export const LIVE_SALES_FIELD_KEYS = [
  "counter",
  "customer",
  "invoiceNo",
  "amount",
  "payment",
  "settlement",
  "items",
  "discount",
  "meta",
] as const;

export type LiveSalesFieldKey = (typeof LIVE_SALES_FIELD_KEYS)[number];

export type LiveSalesPopupFields = Record<LiveSalesFieldKey, boolean>;

/**
 * Minimal default popup details when a new sale is added:
 * Counter name, Customer name, Invoice number, and Amount.
 */
export const DEFAULT_LIVE_SALES_FIELDS: LiveSalesPopupFields = {
  counter: true,
  customer: true,
  invoiceNo: true,
  amount: true,
  payment: false,
  settlement: false,
  items: false,
  discount: false,
  meta: false,
};

export const LIVE_SALES_FIELD_PRESETS: Record<
  "minimal" | "standard" | "detailed",
  { label: string; description: string; fields: LiveSalesPopupFields }
> = {
  minimal: {
    label: "Minimal",
    description: "Counter, customer, invoice # & amount",
    fields: { ...DEFAULT_LIVE_SALES_FIELDS },
  },
  standard: {
    label: "Standard",
    description: "Minimal + payment mode, time & cashier",
    fields: {
      ...DEFAULT_LIVE_SALES_FIELDS,
      payment: true,
      meta: true,
    },
  },
  detailed: {
    label: "Full breakdown",
    description: "All details including tendered, balance & items",
    fields: {
      counter: true,
      customer: true,
      invoiceNo: true,
      amount: true,
      payment: true,
      settlement: true,
      items: true,
      discount: true,
      meta: true,
    },
  },
};

/**
 * Normalizes partial or untrusted popup field flags over the minimal defaults.
 * Guarantees at least one field is visible so popups never render empty.
 */
export function normalizeLiveSalesFields(
  raw?: Partial<Record<LiveSalesFieldKey, unknown>> | null,
): LiveSalesPopupFields {
  const out: LiveSalesPopupFields = { ...DEFAULT_LIVE_SALES_FIELDS };
  if (raw && typeof raw === "object") {
    for (const key of LIVE_SALES_FIELD_KEYS) {
      if (typeof raw[key] === "boolean") {
        out[key] = raw[key];
      }
    }
  }
  const anyEnabled = LIVE_SALES_FIELD_KEYS.some((k) => out[k]);
  return anyEnabled ? out : { ...DEFAULT_LIVE_SALES_FIELDS };
}

export function countEnabledLiveSalesFields(fields: LiveSalesPopupFields): number {
  return LIVE_SALES_FIELD_KEYS.reduce((n, k) => n + (fields[k] ? 1 : 0), 0);
}

export function detectLiveSalesPreset(
  fields: LiveSalesPopupFields,
): "minimal" | "standard" | "detailed" | "custom" {
  for (const [presetKey, preset] of Object.entries(LIVE_SALES_FIELD_PRESETS) as Array<
    ["minimal" | "standard" | "detailed", (typeof LIVE_SALES_FIELD_PRESETS)["minimal"]]
  >) {
    if (LIVE_SALES_FIELD_KEYS.every((k) => fields[k] === preset.fields[k])) {
      return presetKey;
    }
  }
  return "custom";
}
