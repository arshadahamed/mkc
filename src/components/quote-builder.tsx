"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  FilePlus2,
  Loader2,
  MessageCircle,
  Package,
  Plus,
  Printer,
  Save,
  Search,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import type { QuoteLineItem, QuoteRecord, QuoteStatus } from "@/lib/quotes-store";

const QUOTE_STATUSES: readonly QuoteStatus[] = ["draft", "sent", "converted", "expired"];
import { buildQuoteWhatsAppMessage, buildWhatsAppUrl, type ReminderLang } from "@/lib/whatsapp";
import { date, dateTime, int, money, qty } from "@/lib/format";
import { Panel, Tag } from "@/components/ui";

export interface QuoteCustomerOption {
  code: number;
  name: string;
  town: string | null;
  mobile: string | null;
  balance: number;
}

interface LookupResultItem {
  code: number;
  name: string;
  nameSl?: string | null;
  alias: string;
  unit: string | null;
  altUnit: string | null;
  conv: number;
  salePrice: number;
  wholesalePrice: number;
  loosePrice: number;
  supplier: string | null;
  stock: number;
  deactivated?: boolean;
  blocked?: boolean;
  lastDiscPct: number | null;
  lastRate: number | null;
}

interface DraftLine extends QuoteLineItem {
  key: string;
  mainUnit: string;
  altUnit: string | null;
  mainPrice: number;
  loosePrice: number;
  deactivated?: boolean;
  blocked?: boolean;
}

const norm = (s: string) =>
  s
    .toLocaleLowerCase()
    .replace(/[.,'"()/&-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function addDaysIso(dayIso: string, days: number): string {
  const ms = Date.parse(`${dayIso}T00:00:00Z`);
  if (!Number.isFinite(ms)) return dayIso;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

function statusTone(s: QuoteStatus): "grey" | "amber" | "green" | "red" {
  if (s === "converted") return "green";
  if (s === "sent") return "amber";
  if (s === "expired") return "red";
  return "grey";
}

function recalcLine(line: DraftLine): DraftLine {
  const q = Math.max(0.01, Number(line.qty) || 0);
  const lp = Math.max(0, Number(line.listPrice) || 0);
  const dp = Math.max(0, Math.min(100, Number(line.discPct) || 0));
  const netRate = Math.round(lp * (1 - dp / 100) * 100) / 100;
  const amount = Math.round(netRate * q * 100) / 100;
  return { ...line, netRate, amount };
}

export function QuoteBuilder({
  companyName,
  shopPhone,
  shopAddress,
  todayIso,
  initialPartyCode,
  customers,
  initialQuotes,
  priceListNote,
}: {
  companyName: string;
  shopPhone: string;
  shopAddress: string;
  todayIso: string;
  initialPartyCode: number;
  customers: QuoteCustomerOption[];
  initialQuotes: QuoteRecord[];
  priceListNote: string;
}) {
  const initialCustomer = useMemo(
    () => (initialPartyCode > 0 ? customers.find((c) => c.code === initialPartyCode) ?? null : null),
    [customers, initialPartyCode],
  );

  const [quotes, setQuotes] = useState<QuoteRecord[]>(initialQuotes);
  const [activeQuoteNo, setActiveQuoteNo] = useState<string>("DRAFT");
  const [partyCode, setPartyCode] = useState<number>(initialCustomer?.code ?? 0);
  const [customerName, setCustomerName] = useState<string>(initialCustomer?.name ?? "Walk-in Customer");
  const [customerPhone, setCustomerPhone] = useState<string>(initialCustomer?.mobile ?? "");
  const [validUntil, setValidUntil] = useState<string>(() => addDaysIso(todayIso, 7));
  const [note, setNote] = useState<string>(priceListNote || "");
  const [lines, setLines] = useState<DraftLine[]>([]);

  // Customer dropdown state
  const [custMenuOpen, setCustMenuOpen] = useState(false);
  const [custQuery, setCustQuery] = useState("");
  const custBoxRef = useRef<HTMLDivElement>(null);

  // Live bilingual product search
  const [searchQ, setSearchQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<LookupResultItem[]>([]);
  const [customerLimitPct, setCustomerLimitPct] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Status filter & feedback
  const [statusFilter, setStatusFilter] = useState<"all" | QuoteStatus>("all");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (!custMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (custBoxRef.current && !custBoxRef.current.contains(e.target as Node)) {
        setCustMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [custMenuOpen]);

  const runSearch = useCallback(async (qText: string, party: number) => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setSearching(true);
    try {
      const qs = new URLSearchParams();
      if (qText.trim()) qs.set("q", qText.trim());
      if (party > 0) qs.set("party", String(party));
      qs.set("limit", "25");
      const res = await fetch(`/api/quick-lookup?${qs.toString()}`, {
        cache: "no-store",
        credentials: "same-origin",
        signal: ac.signal,
      });
      const body = await res.json().catch(() => ({}));
      if (ac.signal.aborted) return;
      if (res.ok) {
        setResults(Array.isArray(body.items) ? (body.items as LookupResultItem[]) : []);
        setCustomerLimitPct(typeof body.customerLimitPct === "number" ? body.customerLimitPct : null);
      }
    } catch {
      // Ignore abort / network blips during typing
    } finally {
      if (!ac.signal.aborted) setSearching(false);
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      void runSearch(searchQ, partyCode);
    }, searchQ ? 170 : 30);
    return () => window.clearTimeout(t);
  }, [searchQ, partyCode, runSearch]);

  const customerMatches = useMemo(() => {
    const words = norm(custQuery).split(" ").filter(Boolean);
    if (!words.length) return customers.slice(0, 50);
    const whole = norm(custQuery);
    return customers
      .filter((c) => {
        const hay = norm(`${c.name} ${c.town ?? ""} ${c.mobile ?? ""}`);
        return words.every((w) => hay.includes(w));
      })
      .sort((a, b) => Number(!norm(a.name).startsWith(whole)) - Number(!norm(b.name).startsWith(whole)))
      .slice(0, 50);
  }, [customers, custQuery]);

  const totals = useMemo(() => {
    let subtotal = 0;
    let grandTotal = 0;
    for (const l of lines) {
      subtotal += l.listPrice * l.qty;
      grandTotal += l.amount;
    }
    subtotal = Math.round(subtotal * 100) / 100;
    grandTotal = Math.round(grandTotal * 100) / 100;
    const discountTotal = Math.max(0, Math.round((subtotal - grandTotal) * 100) / 100);
    return { subtotal, discountTotal, grandTotal };
  }, [lines]);

  function selectCustomer(c: QuoteCustomerOption | null) {
    if (!c) {
      setPartyCode(0);
      setCustomerName("Walk-in Customer");
      setCustomerPhone("");
      setCustomerLimitPct(null);
    } else {
      setPartyCode(c.code);
      setCustomerName(c.name);
      setCustomerPhone(c.mobile ?? "");
    }
    setCustQuery("");
    setCustMenuOpen(false);
  }

  function addItem(item: LookupResultItem, loose = false) {
    const useLoose = Boolean(loose && item.altUnit && item.loosePrice > 0);
    const basePrice = useLoose ? item.loosePrice : item.salePrice > 0 ? item.salePrice : item.wholesalePrice;
    const unit = useLoose ? item.altUnit || "Loose" : item.unit || "Unit";
    const discPct = !useLoose && item.lastDiscPct !== null && item.lastDiscPct > 0 ? Math.round(item.lastDiscPct * 10) / 10 : 0;

    setLines((prev) => {
      const existingIdx = prev.findIndex((l) => l.itemCode === item.code && l.isLoose === useLoose);
      if (existingIdx >= 0) {
        const next = [...prev];
        const cur = next[existingIdx]!;
        next[existingIdx] = recalcLine({ ...cur, qty: Math.round((cur.qty + 1) * 1000) / 1000 });
        return next;
      }
      const line: DraftLine = recalcLine({
        key: `${item.code}-${useLoose ? "loose" : "main"}-${Date.now()}`,
        itemCode: item.code,
        name: item.name,
        nameSl: item.nameSl ?? null,
        alias: item.alias || undefined,
        unit,
        isLoose: useLoose,
        qty: 1,
        listPrice: basePrice,
        discPct,
        netRate: basePrice,
        amount: basePrice,
        stockSnapshot: item.stock,
        mainUnit: item.unit || "Unit",
        altUnit: item.altUnit,
        mainPrice: item.salePrice > 0 ? item.salePrice : item.wholesalePrice,
        loosePrice: item.loosePrice,
        deactivated: item.deactivated,
        blocked: item.blocked,
      });
      return [...prev, line];
    });
    setFeedback(null);
  }

  function updateLine(key: string, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l) => (l.key === key ? recalcLine({ ...l, ...patch }) : l)));
  }

  function toggleLineUnit(key: string) {
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key || !l.altUnit || l.loosePrice <= 0) return l;
        const nextLoose = !l.isLoose;
        return recalcLine({
          ...l,
          isLoose: nextLoose,
          unit: nextLoose ? l.altUnit : l.mainUnit,
          listPrice: nextLoose ? l.loosePrice : l.mainPrice,
          discPct: nextLoose ? 0 : l.discPct,
        });
      }),
    );
  }

  function removeLine(key: string) {
    setLines((prev) => prev.filter((l) => l.key !== key));
  }

  function clearDraft() {
    setActiveQuoteNo("DRAFT");
    setLines([]);
    setValidUntil(addDaysIso(todayIso, 7));
    setNote(priceListNote || "");
    setFeedback(null);
  }

  function loadSavedQuote(q: QuoteRecord) {
    setActiveQuoteNo(q.quoteNo);
    setPartyCode(q.partyCode ?? 0);
    setCustomerName(q.customerName);
    setCustomerPhone(q.customerPhone ?? "");
    setValidUntil(q.validUntil);
    setNote(q.note ?? "");
    setLines(
      q.items.map((it, idx) => ({
        ...it,
        key: `${q.id}-${idx}`,
        mainUnit: it.unit,
        altUnit: null,
        mainPrice: it.listPrice,
        loosePrice: 0,
      })),
    );
    setFeedback({ tone: "ok", text: `Loaded ${q.quoteNo} into editor & print preview.` });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function saveQuote(status: QuoteStatus = "draft") {
    if (lines.length === 0) {
      setFeedback({ tone: "err", text: "Add at least one product before saving." });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          partyCode: partyCode > 0 ? partyCode : null,
          customerName: customerName.trim() || "Walk-in Customer",
          customerPhone: customerPhone.trim() || undefined,
          validUntil,
          status,
          note: note.trim() || undefined,
          items: lines.map((l) => ({
            itemCode: l.itemCode,
            name: l.name,
            nameSl: l.nameSl ?? null,
            alias: l.alias,
            unit: l.unit,
            isLoose: l.isLoose,
            qty: l.qty,
            listPrice: l.listPrice,
            discPct: l.discPct,
            netRate: l.netRate,
            amount: l.amount,
            stockSnapshot: l.stockSnapshot,
          })),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ tone: "err", text: body.error || "Could not save quotation." });
        return;
      }
      const saved = body.quote as QuoteRecord;
      setActiveQuoteNo(saved.quoteNo);
      setQuotes((prev) => [saved, ...prev.filter((x) => x.id !== saved.id)]);
      setFeedback({ tone: "ok", text: `Saved quotation ${saved.quoteNo} (${money(saved.grandTotal)}).` });
    } catch {
      setFeedback({ tone: "err", text: "Network error while saving quotation." });
    } finally {
      setSaving(false);
    }
  }

  async function changeQuoteStatus(id: string, status: QuoteStatus) {
    setBusyId(id);
    try {
      const res = await fetch("/api/quotes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ kind: "status", id, status }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.quote) {
        setQuotes((prev) => prev.map((q) => (q.id === id ? (body.quote as QuoteRecord) : q)));
      }
    } finally {
      setBusyId(null);
    }
  }

  async function removeSavedQuote(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/quotes?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (res.ok) {
        setQuotes((prev) => prev.filter((q) => q.id !== id));
      }
    } finally {
      setBusyId(null);
    }
  }

  function openWhatsApp(lang: ReminderLang, quoteObj?: QuoteRecord) {
    const qNo = quoteObj?.quoteNo ?? activeQuoteNo;
    const cName = quoteObj?.customerName ?? customerName;
    const cPhone = quoteObj?.customerPhone ?? customerPhone;
    const vUntil = quoteObj?.validUntil ?? validUntil;
    const srcItems = quoteObj ? quoteObj.items : lines;
    if (srcItems.length === 0) return;

    const msg = buildQuoteWhatsAppMessage({
      companyName,
      shopPhone: shopPhone || undefined,
      quoteNo: qNo,
      customerName: cName,
      validUntil: vUntil,
      items: srcItems.map((it) => ({
        name: it.name,
        nameSl: it.nameSl ?? null,
        qtyLabel: `${qty(it.qty)} ${it.unit}`,
        rate: it.listPrice,
        discPct: it.discPct,
        amount: it.amount,
      })),
      subtotal: quoteObj ? quoteObj.subtotal : totals.subtotal,
      discountTotal: quoteObj ? quoteObj.discountTotal : totals.discountTotal,
      grandTotal: quoteObj ? quoteObj.grandTotal : totals.grandTotal,
      lang,
    });
    window.open(buildWhatsAppUrl(cPhone, msg), "_blank", "noopener,noreferrer");
  }

  const filteredQuotes = useMemo(
    () => (statusFilter === "all" ? quotes : quotes.filter((q) => q.status === statusFilter)),
    [quotes, statusFilter],
  );

  return (
    <div className="space-y-6">
      {/* Branded A4 Printable Quotation (Print-Only) */}
      <div className="hidden print:block">
        <div className="border-b-2 border-ink pb-3">
          <div className="flex items-start justify-between">
            <div>
              <h1 className="font-display text-2xl font-bold">{companyName}</h1>
              {shopAddress && <p className="text-xs text-ink-2">{shopAddress}</p>}
              {shopPhone && <p className="text-xs text-ink-2">Tel: {shopPhone}</p>}
            </div>
            <div className="text-right">
              <div className="font-display text-xl font-bold uppercase tracking-wider">Quotation</div>
              <div className="font-mono text-sm font-semibold">{activeQuoteNo}</div>
              <div className="text-xs text-ink-2">Date: {date(todayIso)}</div>
              <div className="text-xs text-ink-2">Valid until: {date(validUntil)}</div>
            </div>
          </div>
          <div className="mt-3 text-sm">
            <strong>To:</strong> {customerName}
            {customerPhone ? ` · Tel: ${customerPhone}` : ""}
          </div>
        </div>

        <table className="mt-4 w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-ink text-left">
              <th className="py-1.5 pr-2">#</th>
              <th className="py-1.5 pr-2">Product</th>
              <th className="py-1.5 pr-2 text-right">Qty</th>
              <th className="py-1.5 pr-2 text-right">Rate</th>
              <th className="py-1.5 pr-2 text-right">Disc %</th>
              <th className="py-1.5 text-right">Amount (LKR)</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, idx) => (
              <tr key={l.key} className="border-b border-rule">
                <td className="py-1.5 pr-2">{idx + 1}</td>
                <td className="py-1.5 pr-2">
                  <div className="font-medium">{l.name}</div>
                  {l.nameSl && l.nameSl !== l.name && <div className="text-[11px] text-ink-2">{l.nameSl}</div>}
                </td>
                <td className="py-1.5 pr-2 text-right">
                  {qty(l.qty)} {l.unit}
                </td>
                <td className="py-1.5 pr-2 text-right">{money(l.listPrice)}</td>
                <td className="py-1.5 pr-2 text-right">{l.discPct > 0 ? `${l.discPct.toFixed(1)}%` : "—"}</td>
                <td className="py-1.5 text-right font-semibold">{money(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-4 flex justify-end">
          <div className="w-64 space-y-1 text-sm">
            <div className="flex justify-between">
              <span>List Subtotal</span>
              <span>{money(totals.subtotal)}</span>
            </div>
            {totals.discountTotal > 0.01 && (
              <div className="flex justify-between">
                <span>Discount</span>
                <span>−{money(totals.discountTotal)}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-ink pt-1 font-display text-base font-bold">
              <span>Net Total</span>
              <span>{money(totals.grandTotal)}</span>
            </div>
          </div>
        </div>
        {note && <p className="mt-4 text-xs text-ink-2">Note: {note}</p>}
      </div>

      {/* Interactive Builder UI (Hidden on Print) */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 print:hidden">
        {/* Left: Bilingual Product Picker */}
        <Panel
          title="Search products (English / සිංහල)"
          aside={partyCode > 0 ? "Auto-applies customer's last BUSY discount" : "Select a customer to auto-fill discounts"}
          className="xl:col-span-5"
        >
          <div className="space-y-3 p-4">
            <label className="relative block">
              <span className="sr-only">Search products in English or Sinhala</span>
              <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
              <input
                type="search"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="Type English name, සිංහල name, or item code…"
                className="field-input h-10 w-full pl-9 pr-8 text-sm"
              />
              {searching && <Loader2 size={14} className="absolute right-2.5 top-1/2 -translate-y-1/2 animate-spin text-brand" />}
            </label>

            <div className="max-h-[30rem] divide-y divide-rule overflow-y-auto rounded-xl border border-rule bg-canvas/40">
              {results.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-ink-3">
                  {searching ? "Searching catalog…" : "No matching products found."}
                </div>
              ) : (
                results.map((item) => {
                  const hasLoose = Boolean(item.altUnit && item.loosePrice > 0);
                  const displayPrice = item.salePrice > 0 ? item.salePrice : item.wholesalePrice;
                  return (
                    <div key={item.code} className="flex items-start justify-between gap-2.5 px-3 py-2.5 hover:bg-surface">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-ink">{item.name}</span>
                          {item.alias && (
                            <span className="rounded border border-rule bg-surface px-1 py-0.25 font-mono text-[0.65rem] text-ink-3">
                              {item.alias}
                            </span>
                          )}
                          {(item.deactivated || item.blocked) && (
                            <Tag tone="red">{item.deactivated ? "Deactivated" : "Blocked"}</Tag>
                          )}
                        </div>
                        {item.nameSl && item.nameSl !== item.name && (
                          <div className="truncate text-xs text-ink-2">{item.nameSl}</div>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[0.72rem] text-ink-3">
                          <span data-sensitive className="tnum font-semibold text-ink">
                            {money(displayPrice)} / {item.unit || "unit"}
                          </span>
                          <span
                            className={`tnum rounded-full px-1.5 py-0.25 text-[0.68rem] font-semibold ${
                              item.stock <= 0.0005 ? "bg-danger-soft text-danger" : "bg-brand-soft/80 text-brand-strong"
                            }`}
                          >
                            {qty(item.stock)} {item.unit ?? ""}
                          </span>
                          {item.lastDiscPct !== null && item.lastDiscPct > 0.05 && (
                            <span className="tnum rounded-full bg-coconut-soft px-1.5 py-0.25 text-[0.68rem] font-semibold text-coconut-ink">
                              Last {item.lastDiscPct.toFixed(1)}% off
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-col gap-1">
                        <button
                          type="button"
                          onClick={() => addItem(item, false)}
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-brand px-2.5 text-xs font-semibold text-white transition-colors hover:bg-brand-strong"
                        >
                          <Plus size={13} aria-hidden />
                          Add
                        </button>
                        {hasLoose && (
                          <button
                            type="button"
                            onClick={() => addItem(item, true)}
                            className="inline-flex h-7 items-center justify-center rounded-lg border border-rule bg-surface px-2 text-[0.68rem] font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
                          >
                            +{item.altUnit}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </Panel>

        {/* Right: Active Quotation Cart */}
        <Panel
          title={`Quotation Cart (${activeQuoteNo})`}
          aside={
            <div className="flex items-center gap-2">
              {customerLimitPct !== null && <Tag tone="amber">Discount cap {customerLimitPct}%</Tag>}
              <button
                type="button"
                onClick={clearDraft}
                className="inline-flex items-center gap-1 text-xs font-semibold text-ink-3 hover:text-ink"
              >
                <FilePlus2 size={13} aria-hidden />
                New
              </button>
            </div>
          }
          className="xl:col-span-7"
        >
          <div className="space-y-4 p-4">
            {/* Customer & Meta Row */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div ref={custBoxRef} className="relative md:col-span-6">
                <label className="mb-1 block text-xs font-medium text-ink-3">Customer (BUSY account or walk-in)</label>
                <div className="relative">
                  <UserRound size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-brand" aria-hidden />
                  <input
                    type="text"
                    value={custMenuOpen ? custQuery : customerName}
                    onFocus={() => {
                      setCustMenuOpen(true);
                      setCustQuery("");
                    }}
                    onChange={(e) => {
                      setCustMenuOpen(true);
                      setCustQuery(e.target.value);
                      setCustomerName(e.target.value);
                      setPartyCode(0);
                    }}
                    placeholder="Select BUSY customer or type walk-in name…"
                    className="field-input h-10 w-full pl-9 pr-12 text-sm"
                  />
                  <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                    {partyCode > 0 && (
                      <button
                        type="button"
                        onClick={() => selectCustomer(null)}
                        aria-label="Clear customer"
                        className="grid size-6 place-items-center rounded text-ink-3 hover:bg-sunken hover:text-ink"
                      >
                        <X size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCustMenuOpen((v) => !v)}
                      aria-label="Toggle customer list"
                      className="grid size-6 place-items-center rounded text-ink-3 hover:bg-sunken hover:text-ink"
                    >
                      <ChevronDown size={14} />
                    </button>
                  </div>
                </div>
                {custMenuOpen && (
                  <div className="absolute inset-x-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-xl border border-rule bg-surface p-1 shadow-xl">
                    <button
                      type="button"
                      onClick={() => selectCustomer(null)}
                      className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs text-ink-2 hover:bg-sunken"
                    >
                      <span>Walk-in Customer (no BUSY party)</span>
                      {partyCode === 0 && <Check size={13} />}
                    </button>
                    {customerMatches.map((c) => (
                      <button
                        key={c.code}
                        type="button"
                        onClick={() => selectCustomer(c)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-sunken ${
                          partyCode === c.code ? "bg-brand-soft font-semibold text-brand-strong" : "text-ink"
                        }`}
                      >
                        <span className="min-w-0 truncate">
                          <span className="block truncate font-medium">{c.name}</span>
                          {(c.town || c.mobile) && (
                            <span className="block truncate text-[0.68rem] text-ink-3">
                              {[c.town, c.mobile].filter(Boolean).join(" · ")}
                            </span>
                          )}
                        </span>
                        {partyCode === c.code && <Check size={13} className="shrink-0" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="md:col-span-3">
                <label className="mb-1 block text-xs font-medium text-ink-3">WhatsApp Phone</label>
                <input
                  type="text"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="077 XXX XXXX"
                  className="field-input h-10 w-full text-sm"
                />
              </div>

              <div className="md:col-span-3">
                <label className="mb-1 block text-xs font-medium text-ink-3">Valid Until</label>
                <input
                  type="date"
                  value={validUntil}
                  onChange={(e) => setValidUntil(e.target.value)}
                  className="field-input h-10 w-full text-sm"
                />
              </div>
            </div>

            {/* Cart Items Table */}
            {lines.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-rule bg-canvas/40 px-6 py-12 text-center">
                <Package size={26} className="mb-2 text-ink-3" aria-hidden />
                <p className="font-medium text-ink">Your quotation cart is empty</p>
                <p className="mt-1 text-xs text-ink-3">
                  Search in English or සිංහල on the left and click <strong>+ Add</strong> to build an instant counter estimate.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-rule">
                <table className="ledger w-full">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="num">Qty</th>
                      <th className="num">List Price</th>
                      <th className="num">Disc %</th>
                      <th className="num">Net Total</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => {
                      const lowStock = typeof l.stockSnapshot === "number" && !l.isLoose && l.qty > l.stockSnapshot + 0.0005;
                      const overCap = customerLimitPct !== null && l.discPct > customerLimitPct + 0.05;
                      return (
                        <tr key={l.key}>
                          <td className="min-w-[13rem]">
                            <div className="font-medium text-ink">{l.name}</div>
                            {l.nameSl && l.nameSl !== l.name && <div className="text-xs text-ink-2">{l.nameSl}</div>}
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[0.7rem]">
                              {l.altUnit && l.loosePrice > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => toggleLineUnit(l.key)}
                                  className="rounded border border-brand/35 bg-brand-soft/60 px-1.5 py-0.25 font-semibold text-brand-strong hover:bg-brand-soft"
                                >
                                  Unit: {l.unit} (switch)
                                </button>
                              ) : (
                                <span className="text-ink-3">{l.unit}</span>
                              )}
                              {lowStock && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-coconut-soft px-1.5 py-0.25 font-semibold text-coconut-ink">
                                  <AlertTriangle size={10} /> Stock {qty(l.stockSnapshot ?? 0)}
                                </span>
                              )}
                              {overCap && (
                                <span className="inline-flex items-center gap-0.5 rounded bg-danger-soft px-1.5 py-0.25 font-semibold text-danger">
                                  Over {customerLimitPct}% cap
                                </span>
                              )}
                              {(l.deactivated || l.blocked) && (
                                <span className="rounded bg-danger-soft px-1.5 py-0.25 font-semibold text-danger">Inactive in BUSY</span>
                              )}
                            </div>
                          </td>
                          <td className="num">
                            <input
                              type="number"
                              min="0.01"
                              step="any"
                              value={l.qty}
                              onChange={(e) => updateLine(l.key, { qty: Number(e.target.value) })}
                              className="field-input h-8 w-20 text-right text-xs tnum"
                            />
                          </td>
                          <td className="num">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={l.listPrice}
                              onChange={(e) => updateLine(l.key, { listPrice: Number(e.target.value) })}
                              className="field-input h-8 w-24 text-right text-xs tnum"
                            />
                          </td>
                          <td className="num">
                            <input
                              type="number"
                              min="0"
                              max="100"
                              step="0.5"
                              value={l.discPct}
                              onChange={(e) => updateLine(l.key, { discPct: Number(e.target.value) })}
                              className={`field-input h-8 w-16 text-right text-xs tnum ${overCap ? "border-danger text-danger" : ""}`}
                            />
                          </td>
                          <td className="num whitespace-nowrap">
                            <div data-sensitive className="font-display text-sm font-bold text-ink">
                              {money(l.amount)}
                            </div>
                            <div data-sensitive className="text-[0.68rem] text-ink-3">
                              Net {money(l.netRate)}
                            </div>
                          </td>
                          <td className="text-right">
                            <button
                              type="button"
                              onClick={() => removeLine(l.key)}
                              aria-label={`Remove ${l.name}`}
                              className="grid size-7 place-items-center rounded-lg text-ink-3 hover:bg-danger-soft hover:text-danger"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Totals & Note */}
            <div className="grid grid-cols-1 gap-4 rounded-xl border border-rule bg-canvas/55 p-4 md:grid-cols-12">
              <div className="md:col-span-7">
                <label className="mb-1 block text-xs font-medium text-ink-3">Quotation Note / Terms</label>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Prices subject to stock availability. Valid for 7 days."
                  className="field-input w-full py-2 text-xs"
                />
              </div>
              <div className="space-y-1.5 text-sm md:col-span-5">
                <div className="flex justify-between text-ink-2">
                  <span>List Subtotal ({int(lines.length)} lines)</span>
                  <span data-sensitive className="tnum font-medium">
                    {money(totals.subtotal)}
                  </span>
                </div>
                <div className="flex justify-between text-ink-2">
                  <span>Total Discount</span>
                  <span data-sensitive className="tnum font-medium text-coconut-ink">
                    −{money(totals.discountTotal)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-rule pt-2 font-display text-lg font-bold text-ink">
                  <span>Grand Total</span>
                  <span data-sensitive className="tnum text-brand-strong">
                    {money(totals.grandTotal)}
                  </span>
                </div>
              </div>
            </div>

            {feedback && (
              <div
                className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                  feedback.tone === "ok"
                    ? "border-brand/35 bg-brand-soft/60 text-brand-strong"
                    : "border-danger/35 bg-danger-soft text-danger"
                }`}
              >
                {feedback.text}
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving || lines.length === 0}
                onClick={() => void saveQuote("draft")}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-strong disabled:opacity-50"
              >
                {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                Save quotation
              </button>

              <button
                type="button"
                disabled={lines.length === 0}
                onClick={() => openWhatsApp("en")}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#25D366]/45 bg-[#25D366]/12 px-3.5 text-xs font-semibold text-[#157a3c] transition-colors hover:bg-[#25D366]/20 disabled:opacity-45 dark:text-[#6be2a3]"
              >
                <MessageCircle size={15} />
                WhatsApp (EN)
              </button>

              <button
                type="button"
                disabled={lines.length === 0}
                onClick={() => openWhatsApp("si")}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#25D366]/45 bg-[#25D366]/12 px-3.5 text-xs font-semibold text-[#157a3c] transition-colors hover:bg-[#25D366]/20 disabled:opacity-45 dark:text-[#6be2a3]"
              >
                <MessageCircle size={15} />
                WhatsApp (සිංහල)
              </button>

              <button
                type="button"
                disabled={lines.length === 0}
                onClick={() => window.print()}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-rule bg-surface px-3.5 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:text-ink disabled:opacity-45"
              >
                <Printer size={15} />
                Print A4 Quote
              </button>
            </div>
          </div>
        </Panel>
      </div>

      {/* Saved Quotations History */}
      <Panel
        title="Saved quotations"
        aside={
          <div className="flex flex-wrap items-center gap-1.5">
            {(["all", ...QUOTE_STATUSES] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize transition-colors ${
                  statusFilter === st
                    ? "border-brand bg-brand-soft text-brand-strong"
                    : "border-rule text-ink-3 hover:text-ink"
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        }
        className="print:hidden"
      >
        {filteredQuotes.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-ink-3">No saved quotations yet. Build one above and save or send via WhatsApp.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="ledger w-full">
              <thead>
                <tr>
                  <th>Quote #</th>
                  <th>Customer</th>
                  <th className="num">Lines</th>
                  <th className="num">Total (LKR)</th>
                  <th>Valid Until</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredQuotes.map((q) => (
                  <tr key={q.id}>
                    <td className="whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => loadSavedQuote(q)}
                        className="font-mono text-xs font-bold text-brand-strong hover:underline"
                      >
                        {q.quoteNo}
                      </button>
                      <div className="text-[0.68rem] text-ink-3">
                        {dateTime(q.createdAt)} · {q.createdBy}
                      </div>
                    </td>
                    <td>
                      <div className="font-medium text-ink">
                        {q.partyCode ? (
                          <Link href={`/customers/${q.partyCode}`} className="hover:text-brand-strong hover:underline">
                            {q.customerName}
                          </Link>
                        ) : (
                          q.customerName
                        )}
                      </div>
                      {q.customerPhone && <div className="text-xs text-ink-3">{q.customerPhone}</div>}
                    </td>
                    <td className="num tnum">{int(q.items.length)}</td>
                    <td data-sensitive className="num tnum font-semibold">
                      {money(q.grandTotal)}
                      {q.discountTotal > 0.5 && <div className="text-[0.68rem] font-normal text-ink-3">−{money(q.discountTotal)} disc</div>}
                    </td>
                    <td className="whitespace-nowrap text-xs text-ink-2">{date(q.validUntil)}</td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        <Tag tone={statusTone(q.status)}>{q.status}</Tag>
                        <select
                          aria-label={`Change status for ${q.quoteNo}`}
                          disabled={busyId === q.id}
                          value={q.status}
                          onChange={(e) => void changeQuoteStatus(q.id, e.target.value as QuoteStatus)}
                          className="h-7 rounded-md border border-rule bg-canvas px-1.5 text-[0.7rem] font-medium text-ink-2"
                        >
                          {QUOTE_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                    </td>
                    <td className="whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => loadSavedQuote(q)}
                          className="rounded-lg border border-rule px-2 py-1 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => openWhatsApp("en", q)}
                          title="Send English WhatsApp quote"
                          className="rounded-lg border border-[#25D366]/40 bg-[#25D366]/10 px-2 py-1 text-xs font-semibold text-[#157a3c] hover:bg-[#25D366]/20 dark:text-[#6be2a3]"
                        >
                          WA EN
                        </button>
                        <button
                          type="button"
                          onClick={() => openWhatsApp("si", q)}
                          title="Send Sinhala WhatsApp quote"
                          className="rounded-lg border border-[#25D366]/40 bg-[#25D366]/10 px-2 py-1 text-xs font-semibold text-[#157a3c] hover:bg-[#25D366]/20 dark:text-[#6be2a3]"
                        >
                          WA සිං
                        </button>
                        <button
                          type="button"
                          disabled={busyId === q.id}
                          onClick={() => void removeSavedQuote(q.id)}
                          aria-label={`Delete ${q.quoteNo}`}
                          className="grid size-7 place-items-center rounded-lg text-ink-3 hover:bg-danger-soft hover:text-danger"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
