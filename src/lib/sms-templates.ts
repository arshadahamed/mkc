/**
 * Text.lk SMS Event Catalog, Editable Template Engine, GSM-7 vs Unicode (Sinhala/Tamil/Emoji)
 * Segment Counter, and Sri Lanka Mobile Number Normalizer (`947XXXXXXXX`).
 *
 * Client- and server-safe (zero `fs`, DB, or secret imports).
 */

export const SMS_EVENT_KEYS = [
  "sale_completed",
  "credit_sale_due",
  "payment_received",
  "collection_followup",
  "cheque_status_changed",
  "quote_sent",
  "dispatch_out",
  "dispatch_delivered",
  "po_sent",
  "day_close_saved",
] as const;

export type SmsEventKey = (typeof SMS_EVENT_KEYS)[number];

export interface SmsPlaceholderDef {
  /** Token name without braces, e.g. `"customer_name"` -> `{customer_name}`. */
  key: string;
  label: string;
  sample: string;
}

export interface SmsEventDefinition {
  key: SmsEventKey;
  label: string;
  recipientLabel: string;
  triggerNote: string;
  defaultTemplate: string;
  placeholders: readonly SmsPlaceholderDef[];
}

const COMMON_SHOP_PLACEHOLDERS: readonly SmsPlaceholderDef[] = [
  { key: "company_name", label: "Company name", sample: "M.K.C. Trade Center" },
  { key: "shop_phone", label: "Shop phone", sample: "0372253344" },
];

export const SMS_EVENTS: readonly SmsEventDefinition[] = [
  {
    key: "sale_completed",
    label: "Sale completed (paid in full)",
    recipientLabel: "Customer",
    triggerNote: "Fires when a settled Sales invoice (VchType = 9) is saved in BUSY for a customer with a mobile number.",
    defaultTemplate:
      "Dear {customer_name}, thank you for shopping at {company_name}. Bill #{invoice_no} ({date}): Total Rs.{total}, Paid Rs.{paid}, Balance Rs.{balance}.",
    placeholders: [
      { key: "customer_name", label: "Customer name", sample: "Gunathilaka Agro" },
      { key: "invoice_no", label: "Invoice #", sample: "A-30900" },
      { key: "total", label: "Total", sample: "1,850.00" },
      { key: "paid", label: "Paid / Tendered", sample: "2,000.00" },
      { key: "balance", label: "Change balance", sample: "150.00" },
      { key: "date", label: "Date", sample: "16 Dec 2026" },
      ...COMMON_SHOP_PLACEHOLDERS,
    ],
  },
  {
    key: "credit_sale_due",
    label: "Credit sale / Balance due",
    recipientLabel: "Customer",
    triggerNote: "Fires when a new BUSY Sales invoice leaves an unpaid credit balance (paid < total).",
    defaultTemplate:
      "Dear {customer_name}, credit bill #{invoice_no} ({date}) at {company_name}: Total Rs.{total}, Paid Rs.{paid}, Balance due Rs.{balance_due}.",
    placeholders: [
      { key: "customer_name", label: "Customer name", sample: "Gunathilaka Agro" },
      { key: "invoice_no", label: "Invoice #", sample: "W-1520" },
      { key: "total", label: "Total", sample: "13,870.00" },
      { key: "paid", label: "Paid", sample: "0.00" },
      { key: "balance_due", label: "Balance due", sample: "13,870.00" },
      { key: "date", label: "Date", sample: "16 Dec 2026" },
      ...COMMON_SHOP_PLACEHOLDERS,
    ],
  },
  {
    key: "payment_received",
    label: "Payment received (BUSY Receipt)",
    recipientLabel: "Customer",
    triggerNote: "Fires when a customer Receipt voucher (VchType = 14) is saved in BUSY.",
    defaultTemplate:
      "Dear {customer_name}, payment of Rs.{amount} ({payment_mode}) received on {date} (Receipt #{receipt_no}). Thank you - {company_name}.",
    placeholders: [
      { key: "customer_name", label: "Customer name", sample: "Gunathilaka Agro" },
      { key: "receipt_no", label: "Receipt #", sample: "R-0842" },
      { key: "amount", label: "Amount", sample: "25,000.00" },
      { key: "payment_mode", label: "Payment mode", sample: "Cash" },
      { key: "date", label: "Date", sample: "16 Dec 2026" },
      ...COMMON_SHOP_PLACEHOLDERS,
    ],
  },
  {
    key: "collection_followup",
    label: "Promise-to-pay logged (Collections)",
    recipientLabel: "Customer",
    triggerNote: "Fires when a Promise-to-pay follow-up with promised amount & date is saved on Collections.",
    defaultTemplate:
      "Dear {customer_name}, confirmation from {company_name}: promised payment of Rs.{promised_amount} due on {promised_date}. Thank you.",
    placeholders: [
      { key: "customer_name", label: "Customer name", sample: "Gunathilaka Agro" },
      { key: "promised_amount", label: "Promised amount", sample: "50,000.00" },
      { key: "promised_date", label: "Promised date", sample: "20 Dec 2026" },
      { key: "date", label: "Logged date", sample: "16 Dec 2026" },
      ...COMMON_SHOP_PLACEHOLDERS,
    ],
  },
  {
    key: "cheque_status_changed",
    label: "Cheque bounced / cleared",
    recipientLabel: "Customer",
    triggerNote: "Fires when a tracked customer cheque status changes to Bounced or Cleared on Collections.",
    defaultTemplate:
      "Dear {customer_name}, your {bank} cheque #{cheque_no} for Rs.{amount} was marked {status} on {date}. Contact {company_name}: {shop_phone}.",
    placeholders: [
      { key: "customer_name", label: "Customer name", sample: "Gunathilaka Agro" },
      { key: "cheque_no", label: "Cheque #", sample: "482910" },
      { key: "bank", label: "Bank", sample: "BOC" },
      { key: "amount", label: "Amount", sample: "45,000.00" },
      { key: "status", label: "Status", sample: "BOUNCED" },
      { key: "date", label: "Date", sample: "16 Dec 2026" },
      ...COMMON_SHOP_PLACEHOLDERS,
    ],
  },
  {
    key: "quote_sent",
    label: "Quotation marked Sent",
    recipientLabel: "Customer",
    triggerNote: "Fires when a counter Quotation (/quotes) is created or updated with status Sent.",
    defaultTemplate:
      "Dear {customer_name}, quotation {quote_no} ({item_count} items, Total Rs.{total}) from {company_name} is valid until {valid_until}.",
    placeholders: [
      { key: "customer_name", label: "Customer name", sample: "Rathnayake Farms" },
      { key: "quote_no", label: "Quote #", sample: "QT-2026-0014" },
      { key: "item_count", label: "Item count", sample: "4" },
      { key: "total", label: "Total", sample: "18,450.00" },
      { key: "valid_until", label: "Valid until", sample: "23 Dec 2026" },
      ...COMMON_SHOP_PLACEHOLDERS,
    ],
  },
  {
    key: "dispatch_out",
    label: "Delivery van dispatched",
    recipientLabel: "Route Stop Customers",
    triggerNote: "Fires when a Route Dispatch run (/routes) changes status to Dispatched.",
    defaultTemplate:
      "Dear {customer_name}, your {company_name} order ({invoice_nos}, Rs.{total}) is out for delivery ({dispatch_no}, {driver}).",
    placeholders: [
      { key: "customer_name", label: "Customer name", sample: "Rathnayake Farms" },
      { key: "dispatch_no", label: "Dispatch #", sample: "DSP-2026-0008" },
      { key: "invoice_nos", label: "Invoices", sample: "W-1520" },
      { key: "total", label: "Invoice total", sample: "13,870.00" },
      { key: "driver", label: "Driver / Vehicle", sample: "Kamal (WP LB-4521)" },
      { key: "date", label: "Date", sample: "16 Dec 2026" },
      ...COMMON_SHOP_PLACEHOLDERS,
    ],
  },
  {
    key: "dispatch_delivered",
    label: "Delivery stop POD checked in",
    recipientLabel: "Stop Customer",
    triggerNote: "Fires when a delivery stop is marked Delivered or Partial on Routes & Dispatch.",
    defaultTemplate:
      "Dear {customer_name}, delivery {dispatch_no} marked {status} on {date}. Collected by driver: Rs.{collected}. Thank you - {company_name}.",
    placeholders: [
      { key: "customer_name", label: "Customer name", sample: "Rathnayake Farms" },
      { key: "dispatch_no", label: "Dispatch #", sample: "DSP-2026-0008" },
      { key: "status", label: "Delivery status", sample: "DELIVERED" },
      { key: "collected", label: "Amount collected", sample: "13,870.00" },
      { key: "date", label: "Date", sample: "16 Dec 2026" },
      ...COMMON_SHOP_PLACEHOLDERS,
    ],
  },
  {
    key: "po_sent",
    label: "Supplier Purchase Order marked Sent",
    recipientLabel: "Supplier Sales Rep",
    triggerNote: "Fires when a Purchase Order (/suppliers/reorder) is created or updated with status Sent.",
    defaultTemplate:
      "Hi {rep_name}, {company_name} sent Purchase Order {po_no} ({item_count} items, Est. Rs.{total}) for {supplier_name}.",
    placeholders: [
      { key: "supplier_name", label: "Supplier name", sample: "LANKEM CEYLON PLC" },
      { key: "rep_name", label: "Rep name", sample: "Nimal" },
      { key: "po_no", label: "PO #", sample: "PO-2026-0005" },
      { key: "item_count", label: "Item count", sample: "6" },
      { key: "total", label: "Estimated total", sample: "145,000.00" },
      { key: "date", label: "Date", sample: "16 Dec 2026" },
      ...COMMON_SHOP_PLACEHOLDERS,
    ],
  },
  {
    key: "day_close_saved",
    label: "End-of-Day Z-Report signed off",
    recipientLabel: "Shop Owner",
    triggerNote: "Fires when the daily cash drawer count (/close-day) is saved; sends summary to Owner mobile.",
    defaultTemplate:
      "{company_name} Day Close ({date}): Sales Rs.{net_sales} ({bills_count} bills). Cash Rs.{counted_cash} vs Exp Rs.{expected_cash} (Var Rs.{variance}).",
    placeholders: [
      { key: "date", label: "Business date", sample: "16 Dec 2026" },
      { key: "net_sales", label: "Net sales", sample: "482,500.00" },
      { key: "bills_count", label: "Bills count", sample: "94" },
      { key: "counted_cash", label: "Counted cash", sample: "215,400.00" },
      { key: "expected_cash", label: "Expected cash", sample: "215,400.00" },
      { key: "variance", label: "Variance", sample: "0.00" },
      { key: "closed_by", label: "Closed by", sample: "admin" },
      ...COMMON_SHOP_PLACEHOLDERS,
    ],
  },
] as const;

export const SMS_EVENT_MAP: Readonly<Record<SmsEventKey, SmsEventDefinition>> = Object.fromEntries(
  SMS_EVENTS.map((e) => [e.key, e]),
) as Record<SmsEventKey, SmsEventDefinition>;

/** Daily spend cap for automatic SMS (Settings > SMS). Test messages and manual resends are not counted. */
export const SMS_MAX_PER_DAY_DEFAULT = 200;
export const SMS_MAX_PER_DAY_MIN = 1;
export const SMS_MAX_PER_DAY_MAX = 5000;

export function normalizeSmsMaxPerDay(raw: unknown): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return SMS_MAX_PER_DAY_DEFAULT;
  return Math.min(SMS_MAX_PER_DAY_MAX, Math.max(SMS_MAX_PER_DAY_MIN, n));
}

export const DEFAULT_SMS_EVENTS: Record<SmsEventKey, boolean> = {
  sale_completed: false,
  credit_sale_due: false,
  payment_received: false,
  collection_followup: false,
  cheque_status_changed: false,
  quote_sent: false,
  dispatch_out: false,
  dispatch_delivered: false,
  po_sent: false,
  day_close_saved: false,
};

export const DEFAULT_SMS_TEMPLATES: Record<SmsEventKey, string> = {
  sale_completed: SMS_EVENT_MAP.sale_completed.defaultTemplate,
  credit_sale_due: SMS_EVENT_MAP.credit_sale_due.defaultTemplate,
  payment_received: SMS_EVENT_MAP.payment_received.defaultTemplate,
  collection_followup: SMS_EVENT_MAP.collection_followup.defaultTemplate,
  cheque_status_changed: SMS_EVENT_MAP.cheque_status_changed.defaultTemplate,
  quote_sent: SMS_EVENT_MAP.quote_sent.defaultTemplate,
  dispatch_out: SMS_EVENT_MAP.dispatch_out.defaultTemplate,
  dispatch_delivered: SMS_EVENT_MAP.dispatch_delivered.defaultTemplate,
  po_sent: SMS_EVENT_MAP.po_sent.defaultTemplate,
  day_close_saved: SMS_EVENT_MAP.day_close_saved.defaultTemplate,
};

export function isSmsEventKey(raw: string): raw is SmsEventKey {
  return (SMS_EVENT_KEYS as readonly string[]).includes(raw);
}

/* ---------- GSM 03.38 vs Unicode (Sinhala / Tamil / Emoji) Segment Measurement ---------- */

const GSM7_BASIC = new Set(
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà",
);
const GSM7_EXT = new Set("^{}\\[~]|€\f");

export interface SmsMeasureResult {
  encoding: "gsm7" | "unicode";
  /** GSM-7 septets or UTF-16 UCS-2 code units. */
  length: number;
  /** Limit for a single-part SMS (160 for GSM-7, 70 for Unicode). */
  singleLimit: number;
  /** Per-part limit once message exceeds 1 part (153 for GSM-7, 67 for Unicode). */
  multiLimit: number;
  /** Number of billed SMS segments (0 when empty). */
  parts: number;
  isMultiPart: boolean;
  /** Characters/units remaining in the current SMS segment. */
  remainingInPart: number;
}

export function measureSms(text: string): SmsMeasureResult {
  if (!text) {
    return {
      encoding: "gsm7",
      length: 0,
      singleLimit: 160,
      multiLimit: 153,
      parts: 0,
      isMultiPart: false,
      remainingInPart: 160,
    };
  }

  let isGsm = true;
  let septets = 0;
  for (const ch of text) {
    if (GSM7_BASIC.has(ch)) {
      septets += 1;
    } else if (GSM7_EXT.has(ch)) {
      septets += 2;
    } else {
      isGsm = false;
      break;
    }
  }

  if (isGsm) {
    const parts = septets <= 160 ? 1 : Math.ceil(septets / 153);
    const cap = parts === 1 ? 160 : parts * 153;
    return {
      encoding: "gsm7",
      length: septets,
      singleLimit: 160,
      multiLimit: 153,
      parts,
      isMultiPart: parts > 1,
      remainingInPart: cap - septets,
    };
  }

  // UCS-2 / UTF-16 code units (Sinhala/Tamil BMP chars = 1 unit each; astral emoji = 2 units)
  const units = text.length;
  const parts = units <= 70 ? 1 : Math.ceil(units / 67);
  const cap = parts === 1 ? 70 : parts * 67;
  return {
    encoding: "unicode",
    length: units,
    singleLimit: 70,
    multiLimit: 67,
    parts,
    isMultiPart: parts > 1,
    remainingInPart: cap - units,
  };
}

/* ---------- Template Validation & Safe Placeholder Rendering ---------- */

export function validateSmsTemplate(
  event: SmsEventKey,
  template: string,
): { ok: true; cleaned: string } | { ok: false; error: string } {
  const cleaned = template.replace(/\r\n/g, "\n").trim();
  if (!cleaned) {
    return { ok: false, error: "Template cannot be empty." };
  }
  if (cleaned.length > 1000) {
    return { ok: false, error: "Template must be 1,000 characters or fewer." };
  }

  const def = SMS_EVENT_MAP[event];
  const allowed = new Set(def.placeholders.map((p) => p.key));

  let i = 0;
  while (i < cleaned.length) {
    const ch = cleaned[i];
    if (ch === "{") {
      const close = cleaned.indexOf("}", i + 1);
      if (close === -1) {
        return { ok: false, error: "Unclosed '{' brace in template." };
      }
      const token = cleaned.slice(i + 1, close).trim();
      if (!token || !/^[a-z0-9_]+$/.test(token)) {
        return { ok: false, error: `Invalid placeholder syntax "{${cleaned.slice(i + 1, close)}}".` };
      }
      if (!allowed.has(token)) {
        const list = def.placeholders.map((p) => `{${p.key}}`).join(", ");
        return { ok: false, error: `Unknown placeholder "{${token}}". Allowed for ${def.label}: ${list}` };
      }
      i = close + 1;
      continue;
    }
    if (ch === "}") {
      return { ok: false, error: "Unmatched '}' brace in template." };
    }
    i += 1;
  }

  return { ok: true, cleaned };
}

/** Checks if a rendered SMS message still has any `{...}` placeholder or stray braces. */
export function hasUnfilledPlaceholders(message: string): boolean {
  return /\{[a-zA-Z0-9_]*\}|\{|\}/.test(message);
}

/**
 * Renders an event template with real field values and strictly blocks output
 * if any placeholder was unknown, missing, or empty.
 */
export function renderSmsTemplate(
  event: SmsEventKey,
  template: string,
  values: Record<string, string | number | null | undefined>,
): { ok: true; message: string } | { ok: false; error: string } {
  const valid = validateSmsTemplate(event, template);
  if (!valid.ok) return valid;

  const missing: string[] = [];
  const rendered = valid.cleaned.replace(/\{([a-z0-9_]+)\}/g, (_full, key: string) => {
    const raw = values[key];
    const str = raw === null || raw === undefined ? "" : String(raw).trim();
    if (!str) {
      missing.push(`{${key}}`);
      return `{${key}}`;
    }
    // Neutralize stray braces inside real runtime names (e.g. "Agro {Main}") so they cannot
    // mimic an unfilled placeholder token or trigger false rejection.
    return str.replace(/\{/g, "(").replace(/\}/g, ")");
  });

  if (missing.length > 0) {
    return { ok: false, error: `Unfilled placeholder(s): ${[...new Set(missing)].join(", ")}` };
  }
  if (hasUnfilledPlaceholders(rendered)) {
    return { ok: false, error: "Message still contains an unfilled placeholder." };
  }
  if (!rendered.trim()) {
    return { ok: false, error: "Rendered SMS message is empty." };
  }
  return { ok: true, message: rendered };
}

/** Renders live sample preview text using the event's sample values. */
export function previewSmsTemplate(
  event: SmsEventKey,
  template: string,
  shopOverrides?: { company_name?: string; shop_phone?: string },
): string {
  const def = SMS_EVENT_MAP[event];
  const sampleMap: Record<string, string> = {};
  for (const p of def.placeholders) sampleMap[p.key] = p.sample;
  if (shopOverrides?.company_name) sampleMap.company_name = shopOverrides.company_name;
  if (shopOverrides?.shop_phone) sampleMap.shop_phone = shopOverrides.shop_phone;

  return template.replace(/\{([a-z0-9_]+)\}/g, (full, key: string) => sampleMap[key] ?? full);
}

/* ---------- Sri Lanka Mobile Phone Normalizer (`947XXXXXXXX`) ---------- */

export type NormalizedSmsPhone =
  | { ok: true; phone: string }
  | { ok: false; reason: string };

/**
 * Converts Sri Lankan mobile phone inputs (`0771234567`, `+94 77-123-4567`, `0094771234567`,
 * `771234567`, or multi-number fields like `0372223344 / 0771234567`) to `94771234567`.
 * Rejects empty values, landlines (`011`/`037`/...), and invalid lengths with an explicit reason.
 */
export function normalizeSriLankaSmsPhone(raw: string | null | undefined): NormalizedSmsPhone {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return { ok: false, reason: "Missing phone number" };
  }

  const segments = trimmed
    .split(/[/,;|]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  let sawLandline = false;
  for (const seg of segments) {
    let digits = seg.replace(/[^\d]/g, "");
    if (!digits) continue;

    if (digits.startsWith("0094")) {
      digits = `94${digits.slice(4)}`;
    } else if (digits.startsWith("940") && digits.length === 12) {
      digits = `94${digits.slice(3)}`;
    } else if (digits.startsWith("0") && digits.length === 10) {
      digits = `94${digits.slice(1)}`;
    } else if (digits.length === 9 && digits.startsWith("7")) {
      digits = `94${digits}`;
    }

    // Valid Sri Lanka mobile prefixes: 070, 071, 072, 074, 075, 076, 077, 078
    if (/^947[01245678]\d{7}$/.test(digits)) {
      return { ok: true, phone: digits };
    }

    // Detect 11-digit Sri Lanka landline (94 + 2-digit area code not starting with 7 + 7 digits)
    if (/^94[1-689]\d{8}$/.test(digits)) {
      sawLandline = true;
    }
  }

  if (sawLandline) {
    return { ok: false, reason: "Landline number cannot receive SMS (mobile 07x required)" };
  }
  return { ok: false, reason: "Invalid Sri Lanka mobile number format" };
}
