"use client";

import { useState } from "react";
import { Check, Copy, MessageCircle } from "lucide-react";
import {
  buildInvoiceShareMessage,
  buildPaymentReminderMessage,
  buildWhatsAppUrl,
  type ReminderBillLine,
  type ReminderLang,
} from "@/lib/whatsapp";

export function CustomerWhatsAppReminderButton({
  companyName,
  shopPhone,
  customerName,
  customerPhone,
  totalOwed,
  oldestDays,
  bills,
}: {
  companyName: string;
  shopPhone?: string;
  customerName: string;
  customerPhone?: string | null;
  totalOwed: number;
  oldestDays?: number;
  bills?: ReminderBillLine[];
}) {
  const [lang, setLang] = useState<ReminderLang>("en");
  const [copied, setCopied] = useState(false);

  if (totalOwed < 1) return null;

  const message = buildPaymentReminderMessage({
    companyName,
    shopPhone,
    customerName,
    totalOwed,
    oldestDays,
    bills,
    lang,
  });
  const href = buildWhatsAppUrl(customerPhone, message);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(message).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div className="no-print inline-flex flex-wrap items-center gap-1.5">
      <div className="inline-flex overflow-hidden rounded-lg border border-rule bg-surface text-[0.7rem] font-semibold">
        <button
          type="button"
          onClick={() => setLang("en")}
          className={`px-2 py-1.5 transition-colors ${lang === "en" ? "bg-brand text-white" : "text-ink-3 hover:text-ink"}`}
        >
          EN
        </button>
        <button
          type="button"
          onClick={() => setLang("si")}
          className={`px-2 py-1.5 transition-colors ${lang === "si" ? "bg-brand text-white" : "text-ink-3 hover:text-ink"}`}
        >
          සිංහල
        </button>
      </div>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#16a34a] px-3 text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90"
        title={customerPhone ? `Send WhatsApp reminder to ${customerPhone}` : "Open WhatsApp and pick contact"}
      >
        <MessageCircle size={14} aria-hidden />
        WhatsApp reminder
      </a>
      <button
        type="button"
        onClick={handleCopy}
        className="inline-flex h-9 items-center gap-1 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:text-brand-strong"
        title="Copy reminder text"
      >
        {copied ? <Check size={13} className="text-brand-strong" aria-hidden /> : <Copy size={13} aria-hidden />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

export function InvoiceWhatsAppShareButton({
  companyName,
  vchNo,
  dateLabel,
  partyName,
  partyPhone,
  totalAmount,
  paidAmount,
  creditBalance,
  itemCount,
  items,
}: {
  companyName: string;
  vchNo: string;
  dateLabel: string;
  partyName: string;
  partyPhone?: string | null;
  totalAmount: number;
  paidAmount: number;
  creditBalance: number;
  itemCount: number;
  items: { name: string; qtyLabel: string; amount: number }[];
}) {
  const [lang, setLang] = useState<ReminderLang>("en");
  const message = buildInvoiceShareMessage({
    companyName,
    vchNo,
    dateLabel,
    partyName,
    totalAmount,
    paidAmount,
    creditBalance,
    itemCount,
    items,
    lang,
  });
  const href = buildWhatsAppUrl(partyPhone, message);

  return (
    <div className="no-print inline-flex items-center gap-1">
      <button
        type="button"
        onClick={() => setLang((v) => (v === "en" ? "si" : "en"))}
        className="inline-flex h-9 items-center rounded-lg border border-white/20 bg-white/10 px-2 text-[0.7rem] font-semibold text-white transition-colors hover:bg-white/18"
        title="Switch WhatsApp summary language (English / Sinhala)"
      >
        {lang === "en" ? "EN" : "සිං"}
      </button>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#16a34a] px-3 text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90"
        title="Share invoice summary on WhatsApp"
      >
        <MessageCircle size={14} aria-hidden />
        WhatsApp
      </a>
    </div>
  );
}
