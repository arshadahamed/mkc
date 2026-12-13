/**
 * Sri Lankan WhatsApp URL / message builders (English & Sinhala) and
 * BUSY `CHQ IN HAND` narration parser (Bank, Cheque No., Post-Dated Maturity Date).
 * Pure client/server-safe module with zero DB or FS dependencies.
 */

export type ReminderLang = "en" | "si";

/**
 * Normalizes Sri Lankan phone numbers to international WhatsApp digits (`94XXXXXXXXX`).
 * Accepts formats like "077 123 4567", "+94 77-123-4567", "94771234567", "771234567", "0372223344".
 */
export function normalizeSriLankaPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const firstSegment = raw.split(/[/,;]/)[0] ?? raw;
  let digits = firstSegment.replace(/[^\d]/g, "");
  if (!digits) return null;
  if (digits.startsWith("0094")) digits = digits.slice(2);
  else if (digits.startsWith("0") && digits.length === 10) digits = `94${digits.slice(1)}`;
  else if (digits.length === 9 && /^[1-9]/.test(digits)) digits = `94${digits}`;
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

/** Builds a zero-cost `https://wa.me/...` link pre-filled with a UTF-8 encoded message. */
export function buildWhatsAppUrl(phone: string | null | undefined, message: string): string {
  const digits = normalizeSriLankaPhone(phone);
  const text = encodeURIComponent(message.trim());
  return digits ? `https://wa.me/${digits}?text=${text}` : `https://wa.me/?text=${text}`;
}

function fmtLkr(amount: number): string {
  return `Rs. ${Math.round(Math.abs(amount)).toLocaleString("en-LK")}`;
}

export interface ReminderBillLine {
  refNo: string;
  dateIso: string;
  pending: number;
  daysOld: number;
}

export function buildPaymentReminderMessage(opts: {
  companyName: string;
  shopPhone?: string;
  customerName: string;
  totalOwed: number;
  overdueAmount?: number;
  oldestDays?: number;
  bills?: ReminderBillLine[];
  lang?: ReminderLang;
}): string {
  const lang = opts.lang ?? "en";
  const topBills = (opts.bills ?? []).slice(0, 6);
  const extraCount = Math.max(0, (opts.bills?.length ?? 0) - topBills.length);

  if (lang === "si") {
    const lines = [
      `ආයුබෝවන් *${opts.customerName}*,`,
      ``,
      `*${opts.companyName}* වෙතින් කාරුණික මතක් කිරීමකි.`,
      `ඔබගේ ගිණුමේ දැනට පවතින මුළු හිඟ ශේෂය: *${fmtLkr(opts.totalOwed)}*`,
    ];
    if (opts.overdueAmount && opts.overdueAmount > 0 && opts.oldestDays) {
      lines.push(`කල් ඉකුත් වූ මුදල: *${fmtLkr(opts.overdueAmount)}* (පැරණිතම බිල්පත දින ${opts.oldestDays})`);
    }
    if (topBills.length > 0) {
      lines.push(``, `පියවිය යුතු ප්‍රධාන බිල්පත්:`);
      for (const b of topBills) {
        lines.push(`• ${b.refNo} (${b.dateIso}) — ${fmtLkr(b.pending)} (${b.daysOld}d)`);
      }
      if (extraCount > 0) lines.push(`• සහ තවත් බිල්පත් ${extraCount}ක්`);
    }
    lines.push(
      ``,
      `කරුණාකර මෙම මුදල හැකි ඉක්මනින් පියවීමට කටයුතු කරන්න. දැනටමත් ගෙවා ඇත්නම් මෙම පණිවිඩය නොසලකා හරින්න.`,
      `ස්තුතියි — *${opts.companyName}*${opts.shopPhone ? ` (${opts.shopPhone})` : ""}`,
    );
    return lines.join("\n");
  }

  const lines = [
    `Dear *${opts.customerName}*,`,
    ``,
    `Friendly payment reminder from *${opts.companyName}*.`,
    `Current outstanding balance: *${fmtLkr(opts.totalOwed)}*`,
  ];
  if (opts.overdueAmount && opts.overdueAmount > 0 && opts.oldestDays) {
    lines.push(`Overdue portion: *${fmtLkr(opts.overdueAmount)}* (oldest unpaid bill: ${opts.oldestDays} days)`);
  }
  if (topBills.length > 0) {
    lines.push(``, `Pending invoice breakdown:`);
    for (const b of topBills) {
      lines.push(`• ${b.refNo} (${b.dateIso}) — ${fmtLkr(b.pending)} (${b.daysOld}d)`);
    }
    if (extraCount > 0) lines.push(`• + ${extraCount} more open invoice${extraCount === 1 ? "" : "s"}`);
  }
  lines.push(
    ``,
    `Kindly arrange settlement at your earliest convenience. Please ignore if already paid.`,
    `Thank you — *${opts.companyName}*${opts.shopPhone ? ` · Tel: ${opts.shopPhone}` : ""}`,
  );
  return lines.join("\n");
}

export function buildInvoiceShareMessage(opts: {
  companyName: string;
  vchNo: string;
  dateLabel: string;
  partyName: string;
  totalAmount: number;
  paidAmount: number;
  creditBalance: number;
  itemCount: number;
  items?: { name: string; qtyLabel: string; amount: number }[];
  lang?: ReminderLang;
}): string {
  const lang = opts.lang ?? "en";
  const topItems = (opts.items ?? []).slice(0, 8);
  const more = Math.max(0, (opts.items?.length ?? 0) - topItems.length);

  if (lang === "si") {
    const lines = [
      `*${opts.companyName}* — බිල්පත් සාරාංශය`,
      `බිල් අංකය: *${opts.vchNo}* | දිනය: ${opts.dateLabel}`,
      `පාරිභෝගිකයා: ${opts.partyName}`,
    ];
    if (topItems.length > 0) {
      lines.push(``);
      for (const it of topItems) lines.push(`• ${it.name} (${it.qtyLabel}) — ${fmtLkr(it.amount)}`);
      if (more > 0) lines.push(`• + තවත් අයිතම ${more}ක්`);
    }
    lines.push(``, `මුළු මුදල: *${fmtLkr(opts.totalAmount)}*`);
    if (opts.paidAmount > 0.5) lines.push(`ගෙවූ මුදල: ${fmtLkr(opts.paidAmount)}`);
    if (opts.creditBalance > 0.5) lines.push(`ඉතිරි ණය ශේෂය: *${fmtLkr(opts.creditBalance)}*`);
    lines.push(``, `ස්තුතියි — *${opts.companyName}*`);
    return lines.join("\n");
  }

  const lines = [
    `*${opts.companyName}* — Invoice Summary`,
    `Bill No: *${opts.vchNo}* | Date: ${opts.dateLabel}`,
    `Customer: ${opts.partyName} (${opts.itemCount} item${opts.itemCount === 1 ? "" : "s"})`,
  ];
  if (topItems.length > 0) {
    lines.push(``);
    for (const it of topItems) lines.push(`• ${it.name} (${it.qtyLabel}) — ${fmtLkr(it.amount)}`);
    if (more > 0) lines.push(`• + ${more} more item${more === 1 ? "" : "s"}`);
  }
  lines.push(``, `Bill Total: *${fmtLkr(opts.totalAmount)}*`);
  if (opts.paidAmount > 0.5) lines.push(`Paid: ${fmtLkr(opts.paidAmount)}`);
  if (opts.creditBalance > 0.5) lines.push(`Balance on Account: *${fmtLkr(opts.creditBalance)}*`);
  lines.push(``, `Thank you for your business — *${opts.companyName}*`);
  return lines.join("\n");
}

/* ---------- Sri Lankan BUSY CHQ IN HAND narration parser ---------- */

const BANK_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\b(?:commercial|comm?\.?\s*b(?:ank)?|com(?=[-/\s\d]|$)|combank)\b/i, label: "Commercial Bank" },
  { re: /\b(?:boc|bank\s+of\s+ceylon)\b/i, label: "Bank of Ceylon (BOC)" },
  { re: /\b(?:pb|peoples?\s*b(?:ank)?|p\.b\.?)\b/i, label: "People's Bank" },
  { re: /\b(?:sampath|samp)\b/i, label: "Sampath Bank" },
  { re: /\b(?:hnb|hatton\s+national)\b/i, label: "HNB" },
  { re: /\b(?:seylan|sey)\b/i, label: "Seylan Bank" },
  { re: /\b(?:ndb)\b/i, label: "NDB Bank" },
  { re: /\b(?:nsb|national\s+savings)\b/i, label: "NSB" },
  { re: /\b(?:ntb|nations\s+trust)\b/i, label: "Nations Trust (NTB)" },
  { re: /\b(?:dfcc)\b/i, label: "DFCC Bank" },
  { re: /\b(?:pabc|pan\s+asia)\b/i, label: "Pan Asia Bank" },
  { re: /\b(?:cargills|cb)\b/i, label: "Cargills Bank" },
  { re: /\b(?:amana)\b/i, label: "Amana Bank" },
  { re: /\b(?:union\s+bank|ub)\b/i, label: "Union Bank" },
  { re: /\b(?:rdb|regional\s+dev)\b/i, label: "RDB" },
];

function validIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2020 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export interface ParsedChequeInfo {
  bank: string | null;
  chequeNo: string | null;
  maturityDate: string | null;
}

/**
 * Extracts Sri Lankan bank name, 6-digit cheque number, and post-dated cheque date
 * from free-text BUSY `ShortNar` / `Narration1` strings (e.g. "COM-047999-05122026", "commercial 048401", "047998-com b").
 */
export function parseChequeNarration(raw: string | null | undefined): ParsedChequeInfo {
  const text = String(raw ?? "").trim();
  if (!text) return { bank: null, chequeNo: null, maturityDate: null };

  let bank: string | null = null;
  for (const p of BANK_PATTERNS) {
    if (p.re.test(text)) {
      bank = p.label;
      break;
    }
  }

  let maturityDate: string | null = null;
  let remaining = text;

  // 1. ISO date: YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = remaining.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (isoMatch) {
    const parsed = validIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (parsed) {
      maturityDate = parsed;
      remaining = remaining.replace(isoMatch[0], " ");
    }
  }

  // 2. DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY or DD/MM/YY
  if (!maturityDate) {
    const dmyMatch = remaining.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
    if (dmyMatch) {
      const yRaw = Number(dmyMatch[3]);
      const y = yRaw < 100 ? 2000 + yRaw : yRaw;
      const parsed = validIsoDate(y, Number(dmyMatch[2]), Number(dmyMatch[1]));
      if (parsed) {
        maturityDate = parsed;
        remaining = remaining.replace(dmyMatch[0], " ");
      }
    }
  }

  // 3. Compact 8-digit DDMMYYYY (e.g. "COM-047999-05122026")
  if (!maturityDate) {
    const compactMatch = remaining.match(/(?:^|[^\d])(\d{2})(\d{2})(20\d{2})(?:$|[^\d])/);
    if (compactMatch) {
      const parsed = validIsoDate(Number(compactMatch[3]), Number(compactMatch[2]), Number(compactMatch[1]));
      if (parsed) {
        maturityDate = parsed;
        remaining = remaining.replace(`${compactMatch[1]}${compactMatch[2]}${compactMatch[3]}`, " ");
      }
    }
  }

  // Cheque number: Sri Lankan cheques are standard 6 digits (occasionally 5–7 digits)
  let chequeNo: string | null = null;
  const chqMatch = remaining.match(/(?:^|[^\d])(\d{6})(?:$|[^\d])/) ?? remaining.match(/(?:^|[^\d])(\d{5,7})(?:$|[^\d])/);
  if (chqMatch) {
    chequeNo = chqMatch[1] ?? null;
  }

  return { bank, chequeNo, maturityDate };
}

export function buildDayCloseSummaryMessage(opts: {
  companyName: string;
  dateLabel: string;
  netSales: number;
  billsCount: number;
  returnsTotal: number;
  cashAtTill: number;
  cardTotal: number;
  chequeTotal: number;
  creditSales: number;
  customerReceiptsCash: number;
  cashPaidOut: number;
  expectedDrawerCash: number;
  countedCash?: number | null;
  variance?: number | null;
  counters: { name: string; bills: number; sales: number }[];
}): string {
  const lines = [
    `*${opts.companyName}* — Daily Z-Report`,
    `Date: *${opts.dateLabel}*`,
    ``,
    `Net Sales: *${fmtLkr(opts.netSales)}* (${opts.billsCount} bills)`,
    ...(opts.returnsTotal > 0.5 ? [`Sales Returns: ${fmtLkr(opts.returnsTotal)}`] : []),
    `Till Tender: Cash ${fmtLkr(opts.cashAtTill)} | Card ${fmtLkr(opts.cardTotal)} | Chq ${fmtLkr(opts.chequeTotal)}`,
    `Credit Left on Account: ${fmtLkr(opts.creditSales)}`,
    `Cash Receipts Collected: ${fmtLkr(opts.customerReceiptsCash)} | Cash Paid Out: ${fmtLkr(opts.cashPaidOut)}`,
    ``,
    `Expected Cash in Drawer: *${fmtLkr(opts.expectedDrawerCash)}*`,
  ];
  if (typeof opts.countedCash === "number" && Number.isFinite(opts.countedCash)) {
    const v = opts.variance ?? opts.countedCash - opts.expectedDrawerCash;
    const tag = Math.abs(v) < 1 ? "Exact Match" : v > 0 ? `+${fmtLkr(v)} Over` : `-${fmtLkr(Math.abs(v))} Short`;
    lines.push(`Physical Count: *${fmtLkr(opts.countedCash)}* (${tag})`);
  }
  if (opts.counters.length > 0) {
    lines.push(``, `Counter Split:`);
    for (const c of opts.counters) {
      lines.push(`• ${c.name}: ${fmtLkr(c.sales)} (${c.bills} bills)`);
    }
  }
  return lines.join("\n");
}

export function buildQuoteWhatsAppMessage(opts: {
  companyName: string;
  shopPhone?: string;
  quoteNo: string;
  customerName?: string;
  validUntil?: string;
  items: { name: string; nameSl?: string | null; qtyLabel: string; rate: number; discPct: number; amount: number }[];
  subtotal: number;
  discountTotal: number;
  grandTotal: number;
  lang?: ReminderLang;
}): string {
  const lang = opts.lang ?? "en";
  if (lang === "si") {
    const lines = [
      `*${opts.companyName}* — මිල ඇස්තමේන්තුව (${opts.quoteNo})`,
      ...(opts.customerName ? [`පාරිභෝගිකයා: *${opts.customerName}*`] : []),
      ...(opts.validUntil ? [`වලංගු දිනය: ${opts.validUntil}`] : []),
      ``,
    ];
    for (const it of opts.items) {
      const label = it.nameSl ? `${it.nameSl} (${it.name})` : it.name;
      const disc = it.discPct > 0.05 ? ` [-${it.discPct.toFixed(1)}%]` : "";
      lines.push(`• ${label} × ${it.qtyLabel}${disc} = *${fmtLkr(it.amount)}*`);
    }
    lines.push(``);
    if (opts.discountTotal > 0.5) lines.push(`මුළු වට්ටම: ${fmtLkr(opts.discountTotal)}`);
    lines.push(`මුළු මුදල: *${fmtLkr(opts.grandTotal)}*`);
    lines.push(``, `වැඩි විස්තර සඳහා අමතන්න: ${opts.shopPhone || opts.companyName}`);
    return lines.join("\n");
  }

  const lines = [
    `*${opts.companyName}* — Quotation (${opts.quoteNo})`,
    ...(opts.customerName ? [`Customer: *${opts.customerName}*`] : []),
    ...(opts.validUntil ? [`Valid Until: ${opts.validUntil}`] : []),
    ``,
  ];
  for (const it of opts.items) {
    const disc = it.discPct > 0.05 ? ` (-${it.discPct.toFixed(1)}%)` : "";
    lines.push(`• ${it.name} × ${it.qtyLabel} @ ${fmtLkr(it.rate)}${disc} = *${fmtLkr(it.amount)}*`);
  }
  lines.push(``);
  if (opts.discountTotal > 0.5) {
    lines.push(`List Subtotal: ${fmtLkr(opts.subtotal)}`);
    lines.push(`Total Discount: -${fmtLkr(opts.discountTotal)}`);
  }
  lines.push(`Net Total: *${fmtLkr(opts.grandTotal)}*`);
  lines.push(``, `Thank you — *${opts.companyName}*${opts.shopPhone ? ` · Tel: ${opts.shopPhone}` : ""}`);
  return lines.join("\n");
}

export function buildSupplierPoWhatsAppMessage(opts: {
  companyName: string;
  shopPhone?: string;
  poNo: string;
  supplierName: string;
  items: { name: string; alias?: string; qty: number; unit: string; estCost: number }[];
  totalEst: number;
  note?: string;
}): string {
  const lines = [
    `*${opts.companyName}* — Purchase Order (${opts.poNo})`,
    `Supplier: *${opts.supplierName}*`,
    ``,
    `Please arrange supply of the following items:`,
  ];
  for (const it of opts.items) {
    lines.push(`• ${it.name}${it.alias ? ` [${it.alias}]` : ""} — *${it.qty} ${it.unit}*`);
  }
  lines.push(``, `Estimated Order Value: ${fmtLkr(opts.totalEst)}`);
  if (opts.note?.trim()) lines.push(`Note: ${opts.note.trim()}`);
  lines.push(``, `Regards, *${opts.companyName}*${opts.shopPhone ? ` · Tel: ${opts.shopPhone}` : ""}`);
  return lines.join("\n");
}
