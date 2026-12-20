"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  Fingerprint,
  Loader2,
  Lock,
  Package,
  Percent,
  Search,
  Sparkles,
  Tag as TagIcon,
  UserRound,
  X,
} from "lucide-react";
import type { CostIdleDisplay, CostRevealMode } from "@/lib/cost-code";
import type { QuickCustomerSummary, QuickLookupScope } from "@/lib/queries/quick-lookup";
import { HoldToRevealCost } from "@/components/hold-to-reveal-cost";
import { STEP_UP_CONFIRMED_EVENT } from "@/components/step-up-modal";
import { date, int, money, qty } from "@/lib/format";
import { conversionText, hasAltUnit } from "@/lib/units";

const OPEN_EVENT = "mkc:open-quick-lookup";

interface OpenDetail {
  partyCode?: number;
  q?: string;
}

export function openQuickLookup(detail?: OpenDetail) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OpenDetail>(OPEN_EVENT, { detail }));
}

export function QuickLookupTrigger({
  variant = "header",
  partyCode,
  label = "Prices & discounts",
}: {
  variant?: "header" | "mobile" | "page";
  partyCode?: number;
  label?: string;
}) {
  if (variant === "mobile") {
    return (
      <button
        type="button"
        onClick={() => openQuickLookup(partyCode ? { partyCode } : undefined)}
        aria-label="Quick product prices, cost & customer discounts"
        title="Quick product prices & customer discounts"
        className="grid h-10 w-10 place-items-center rounded-xl border border-white/12 bg-white/[0.08] text-white/90 transition-all hover:bg-white/15 active:scale-95"
      >
        <TagIcon size={18} strokeWidth={2} aria-hidden />
      </button>
    );
  }

  if (variant === "page") {
    return (
      <button
        type="button"
        onClick={() => openQuickLookup(partyCode ? { partyCode } : undefined)}
        className="inline-flex h-10 items-center gap-2 rounded-xl border border-brand/35 bg-brand-soft/65 px-3.5 text-sm font-semibold text-brand-strong transition-all hover:border-brand hover:bg-brand hover:text-white md:h-9 md:rounded-lg md:text-xs"
      >
        <Sparkles size={14} aria-hidden />
        <span>{label}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => openQuickLookup(partyCode ? { partyCode } : undefined)}
      title="Quick product prices, hold-to-reveal cost & customer discounts (Alt+P)"
      aria-label={label}
      className="qlm-header-btn"
    >
      <TagIcon size={14} className="text-brand-strong dark:text-[#6be2a3]" aria-hidden />
      <span className="hidden xl:inline">{label}</span>
      <kbd className="hidden rounded border border-rule bg-surface px-1.5 py-0.25 font-mono text-[0.65rem] font-semibold text-ink-3 2xl:inline-block">
        Alt+P
      </kbd>
    </button>
  );
}

interface CustomerOpt {
  code: number;
  name: string;
  town: string | null;
}

interface SupplierOpt {
  code: number;
  name: string;
  items: number;
}

interface CostPolicyClient {
  enabled: boolean;
  canRevealCode: boolean;
  canRevealPrice: boolean;
  idleDisplay: CostIdleDisplay;
  revealMode: CostRevealMode;
}

interface InitPayload {
  customers: CustomerOpt[];
  suppliers: SupplierOpt[];
  priceLabels: { list: string; counter: string; loose: string; purchase: string };
  costPolicy: CostPolicyClient;
  costLockedByQuickPin?: boolean;
  canSeeCustomers: boolean;
  canOpenItems: boolean;
  canOpenSales: boolean;
}

interface LookupItem {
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
  belowCost?: boolean;
  costCode: string | null;
  purchasePrice: number | null;
  lastDate: string | null;
  lastVchCode: number | null;
  lastVchNo: string | null;
  lastListPrice: number | null;
  lastDiscPerUnit: number | null;
  lastDiscPct: number | null;
  lastRate: number | null;
  lastQty: number | null;
  timesBought: number;
  overLimit: boolean;
}

interface SearchPayload {
  items: LookupItem[];
  total: number;
  customerLimitPct: number | null;
  customerSummary: QuickCustomerSummary | null;
  costPolicy: CostPolicyClient;
  costLockedByQuickPin?: boolean;
}

const norm = (s: string) =>
  s
    .toLocaleLowerCase()
    .replace(/[.,'"()/&-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function QuickLookupModal() {
  const [open, setOpen] = useState(false);
  const [init, setInit] = useState<InitPayload | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const [lockedMsg, setLockedMsg] = useState<string | null>(null);
  const [stepUpTick, setStepUpTick] = useState(0);

  const [q, setQ] = useState("");
  const [party, setParty] = useState<number>(0);
  const [customerQuery, setCustomerQuery] = useState("");
  const [custMenuOpen, setCustMenuOpen] = useState(false);
  const [supplier, setSupplier] = useState<number>(0);
  const [inStock, setInStock] = useState(false);
  const [scope, setScope] = useState<QuickLookupScope>("all");

  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [data, setData] = useState<SearchPayload | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const custBoxRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Global event listener + Alt+P shortcut
  useEffect(() => {
    const onOpenEvent = (e: Event) => {
      const detail = (e as CustomEvent<OpenDetail | undefined>).detail;
      if (detail?.partyCode) setParty(detail.partyCode);
      if (typeof detail?.q === "string") setQ(detail.q);
      setOpen(true);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener(OPEN_EVENT, onOpenEvent);
    window.addEventListener("keydown", onKeyDown);
    const onStepUpConfirmed = () => setStepUpTick((n) => n + 1);
    window.addEventListener(STEP_UP_CONFIRMED_EVENT, onStepUpConfirmed);
    return () => {
      window.removeEventListener(OPEN_EVENT, onOpenEvent);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(STEP_UP_CONFIRMED_EVENT, onStepUpConfirmed);
    };
  }, []);

  // Lock body scroll & focus search input when modal opens
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const raf = window.requestAnimationFrame(() => searchInputRef.current?.focus());
    return () => {
      document.body.style.overflow = prevOverflow;
      window.cancelAnimationFrame(raf);
    };
  }, [open]);

  // Close customer autocomplete when clicking outside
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

  // Load customers, suppliers, price labels & cost policy once on open
  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch("/api/quick-lookup?mode=init", { cache: "no-store", credentials: "same-origin" })
      .then(async (res) => {
        if (!active) return;
        const body = await res.json().catch(() => ({}));
        if (res.status === 423 || body.locked) {
          setInitError(null);
          setLockedMsg(body.error || "Figures are hidden on this device.");
          return;
        }
        if (!res.ok) {
          setLockedMsg(null);
          setInitError(body.error || "Could not load catalog details.");
          return;
        }
        setInitError(null);
        setLockedMsg(null);
        setInit(body as InitPayload);
      })
      .catch(() => {
        if (active) setInitError("Could not reach the server. Check your connection.");
      });
    return () => {
      active = false;
    };
  }, [open, stepUpTick]);

  // Debounced live product + customer discount search
  const runSearch = useCallback(
    async (params: { q: string; party: number; supplier: number; inStock: boolean; scope: QuickLookupScope }) => {
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setLoading(true);
      setSearchError(null);

      const qs = new URLSearchParams();
      if (params.q.trim()) qs.set("q", params.q.trim());
      if (params.party > 0) qs.set("party", String(params.party));
      if (params.supplier > 0) qs.set("supplier", String(params.supplier));
      if (params.inStock) qs.set("inStock", "1");
      if (params.party > 0 && params.scope !== "all") qs.set("scope", params.scope);
      qs.set("limit", "60");

      try {
        const res = await fetch(`/api/quick-lookup?${qs.toString()}`, {
          cache: "no-store",
          credentials: "same-origin",
          signal: ac.signal,
        });
        const body = await res.json().catch(() => ({}));
        if (ac.signal.aborted) return;
        if (res.status === 423 || body.locked) {
          setLockedMsg(body.error || "Figures are hidden on this device.");
          setData(null);
          return;
        }
        if (!res.ok) {
          setSearchError(body.error || "Could not search products.");
          return;
        }
        setLockedMsg(null);
        setData(body as SearchPayload);
      } catch (err) {
        if ((err as { name?: string })?.name !== "AbortError") {
          setSearchError("Search failed. Try again.");
        }
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!open || lockedMsg) return;
    const t = window.setTimeout(() => {
      void runSearch({ q, party, supplier, inStock, scope });
    }, q ? 170 : 20);
    return () => window.clearTimeout(t);
  }, [open, lockedMsg, q, party, supplier, inStock, scope, stepUpTick, runSearch]);

  const selectedCustomer = useMemo(
    () => (party > 0 ? init?.customers.find((c) => c.code === party) ?? null : null),
    [init, party],
  );

  const customerMatches = useMemo(() => {
    const list = init?.customers ?? [];
    const words = norm(customerQuery).split(" ").filter(Boolean);
    if (!words.length) return list.slice(0, 60);
    const whole = norm(customerQuery);
    return list
      .filter((c) => {
        const hay = norm(`${c.name} ${c.town ?? ""}`);
        return words.every((w) => hay.includes(w));
      })
      .sort((a, b) => Number(!norm(a.name).startsWith(whole)) - Number(!norm(b.name).startsWith(whole)))
      .slice(0, 60);
  }, [init, customerQuery]);

  if (!open || typeof document === "undefined") return null;

  const costPolicy = data?.costPolicy ?? init?.costPolicy;
  const costLockedByQuickPin = Boolean(data?.costLockedByQuickPin ?? init?.costLockedByQuickPin);
  const showCostCol = Boolean(costPolicy && (costPolicy.canRevealCode || costPolicy.canRevealPrice || costLockedByQuickPin));
  const labels = init?.priceLabels ?? { list: "List price (MRP)", counter: "Counter price", loose: "Loose price", purchase: "Purchase price" };
  const items = data?.items ?? [];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quick product prices, cost and customer discounts"
      className="qlm-backdrop fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="qlm-shell flex h-[93dvh] w-full max-w-5xl flex-col overflow-hidden sm:h-[86dvh] sm:max-h-[820px]">
        {/* Monsoon Slate Studio Header */}
        <header className="qlm-header relative shrink-0 px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="qlm-rim-beam" aria-hidden />
          <div className="relative z-10 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#7fe0a5]/30 bg-[#1f6b47]/35 px-2.5 py-0.5 text-[0.66rem] font-bold uppercase tracking-wider text-[#a7f3d0]">
                  <Sparkles size={11} aria-hidden />
                  Quick Counter Lookup
                </span>
                {showCostCol && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.07] px-2.5 py-0.5 text-[0.68rem] font-medium text-[#d7ebe0]">
                    <Fingerprint size={11} className="text-[#fde68a]" aria-hidden />
                    Hold cost pill to reveal
                  </span>
                )}
              </div>
              <h2 className="mt-1.5 font-display text-lg font-bold tracking-tight text-white sm:text-xl">
                Product list, MRP, cost &amp; customer discounts
              </h2>
            </div>

            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close quick lookup"
              className="grid size-9 shrink-0 place-items-center rounded-xl border border-white/15 bg-white/[0.08] text-white/85 transition-colors hover:border-white/30 hover:bg-white/[0.16] hover:text-white"
            >
              <X size={18} aria-hidden />
            </button>
          </div>
        </header>

        {/* Locked privacy state (Ctrl+Shift+H) */}
        {lockedMsg ? (
          <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
            <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-coconut-soft text-coconut-ink">
              <Lock size={22} aria-hidden />
            </span>
            <p className="font-display text-base font-bold text-ink">Figures are hidden on this device</p>
            <p className="mt-1 max-w-sm text-sm text-ink-3">{lockedMsg}</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="mt-4 inline-flex h-9 items-center rounded-lg bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong"
            >
              Close
            </button>
          </div>
        ) : (
          <>
            {/* Command Deck: Customer Picker + Product Search + Filter Chips */}
            <div className="shrink-0 border-b border-rule bg-surface px-4 py-3 sm:px-5">
              <div className="grid gap-2.5 md:grid-cols-12">
                {/* Product Search */}
                <div className={init?.canSeeCustomers === false ? "md:col-span-12" : "md:col-span-7"}>
                  <label className="relative block">
                    <span className="sr-only">Search products</span>
                    <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
                    <input
                      ref={searchInputRef}
                      type="search"
                      value={q}
                      onChange={(e) => setQ(e.target.value)}
                      placeholder="Search product (English or Sinhala), item code, or brand…"
                      className="field-input h-10 w-full pl-9 pr-8 text-sm md:h-10"
                    />
                    {q && (
                      <button
                        type="button"
                        onClick={() => {
                          setQ("");
                          searchInputRef.current?.focus();
                        }}
                        aria-label="Clear search"
                        className="absolute right-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink"
                      >
                        <X size={13} aria-hidden />
                      </button>
                    )}
                  </label>
                </div>

                {/* Searchable Customer Autocomplete */}
                {init?.canSeeCustomers !== false && (
                  <div ref={custBoxRef} className="relative md:col-span-5">
                    <div className="relative">
                      <UserRound size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-brand" aria-hidden />
                      <input
                        type="text"
                        value={custMenuOpen ? customerQuery : selectedCustomer?.name ?? ""}
                        onFocus={() => {
                          setCustMenuOpen(true);
                          setCustomerQuery("");
                        }}
                        onChange={(e) => {
                          setCustMenuOpen(true);
                          setCustomerQuery(e.target.value);
                        }}
                        placeholder="Select customer for last discounts…"
                        aria-label="Select customer for discounts"
                        className={`field-input h-10 w-full pl-9 pr-14 text-sm md:h-10 ${
                          selectedCustomer ? "border-brand/50 bg-brand-soft/30 font-semibold text-ink" : ""
                        }`}
                      />
                      <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
                        {party > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setParty(0);
                              setScope("all");
                              setCustomerQuery("");
                              setCustMenuOpen(false);
                            }}
                            aria-label="Clear selected customer"
                            className="grid size-6 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink"
                          >
                            <X size={13} aria-hidden />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setCustMenuOpen((v) => !v)}
                          aria-label="Toggle customer list"
                          className="grid size-6 place-items-center rounded-md text-ink-3 hover:bg-sunken hover:text-ink"
                        >
                          <ChevronDown size={14} className={`transition-transform ${custMenuOpen ? "rotate-180" : ""}`} aria-hidden />
                        </button>
                      </div>
                    </div>

                    {custMenuOpen && (
                      <div className="qlm-cust-dropdown absolute inset-x-0 top-full z-30 mt-1.5 max-h-[min(16rem,38dvh)] overflow-y-auto rounded-xl border border-rule bg-surface p-1 shadow-xl">
                        <button
                          type="button"
                          onClick={() => {
                            setParty(0);
                            setScope("all");
                            setCustomerQuery("");
                            setCustMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                            party === 0 ? "bg-brand-soft font-semibold text-brand-strong" : "text-ink-2 hover:bg-sunken"
                          }`}
                        >
                          <span>All catalog (no customer selected)</span>
                          {party === 0 && <Check size={13} aria-hidden />}
                        </button>
                        {customerMatches.length > 0 ? (
                          customerMatches.map((c) => {
                            const active = party === c.code;
                            return (
                              <button
                                key={c.code}
                                type="button"
                                onClick={() => {
                                  setParty(c.code);
                                  setCustomerQuery("");
                                  setCustMenuOpen(false);
                                }}
                                className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                                  active ? "bg-brand-soft font-semibold text-brand-strong" : "text-ink hover:bg-sunken"
                                }`}
                              >
                                <span className="min-w-0 truncate">
                                  <span className="block truncate font-medium">{c.name}</span>
                                  {c.town && <span className="block truncate text-[0.68rem] text-ink-3">{c.town}</span>}
                                </span>
                                {active && <Check size={13} className="shrink-0" aria-hidden />}
                              </button>
                            );
                          })
                        ) : (
                          <div className="px-3 py-4 text-center text-xs text-ink-3">No matching customers</div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Filter Chips & Selected Customer Summary Bar */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {init && init.suppliers.length > 0 && (
                    <select
                      aria-label="Filter by supplier or brand"
                      value={supplier || ""}
                      onChange={(e) => setSupplier(Number(e.target.value) || 0)}
                      className="h-8 w-full max-w-full rounded-lg border border-rule bg-canvas px-2.5 text-xs font-medium text-ink-2 focus:border-brand focus:outline-none sm:w-auto sm:max-w-56"
                    >
                      <option value="">All brands / suppliers</option>
                      {init.suppliers.map((s) => (
                        <option key={s.code} value={s.code}>
                          {s.name} ({s.items})
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="button"
                    onClick={() => setInStock((v) => !v)}
                    aria-pressed={inStock}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                      inStock
                        ? "border-brand bg-brand-soft text-brand-strong"
                        : "border-rule bg-canvas text-ink-2 hover:border-brand/50"
                    }`}
                  >
                    <Package size={12} aria-hidden />
                    In stock only
                  </button>

                  {party > 0 && (
                    <div className="inline-flex flex-wrap items-center rounded-lg border border-rule bg-canvas p-0.5 text-xs">
                      {(
                        [
                          ["all", "All products"],
                          ["bought", "Customer's items"],
                          ["discounted", "Discounted only"],
                        ] as const
                      ).map(([k, lbl]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setScope(k)}
                          className={`rounded-md px-2.5 py-1 text-[0.72rem] font-semibold transition-colors ${
                            scope === k ? "bg-slate text-white shadow-2xs" : "text-ink-2 hover:text-ink"
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Selected Customer Discount Capsule */}
                {selectedCustomer && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    {data?.customerSummary && (
                      <span className="tnum inline-flex items-center gap-1.5 rounded-full border border-coconut/35 bg-coconut-soft/65 px-2.5 py-0.5 font-semibold text-coconut-ink">
                        <Percent size={11} aria-hidden />
                        {int(data.customerSummary.discountedItems)} discounted · avg {data.customerSummary.avgDiscPct.toFixed(1)}%
                      </span>
                    )}
                    {data?.customerLimitPct !== null && data?.customerLimitPct !== undefined && (
                      <span className="tnum inline-flex items-center rounded-full border border-brand/30 bg-brand-soft px-2.5 py-0.5 text-[0.7rem] font-semibold text-brand-strong">
                        Limit {data.customerLimitPct}%
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Scrollable Results Viewport */}
            <div className="sheet-scroll relative min-h-0 flex-1 overflow-y-auto bg-canvas/55">
              {(initError || searchError) && (
                <div className="m-4 rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs font-medium text-danger">
                  {initError || searchError}
                </div>
              )}

              {loading && !data ? (
                <div className="flex items-center justify-center gap-2 py-16 text-sm text-ink-3">
                  <Loader2 size={18} className="animate-spin text-brand" aria-hidden />
                  <span>Loading product catalog…</span>
                </div>
              ) : items.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                  <span className="mb-3 grid size-12 place-items-center rounded-2xl border border-rule bg-surface text-ink-3">
                    <Package size={22} aria-hidden />
                  </span>
                  <p className="font-display text-base font-semibold text-ink">No matching products</p>
                  <p className="mt-1 max-w-sm text-xs text-ink-3">
                    {party > 0 && scope !== "all"
                      ? `Try switching back to "All products" or clearing your search query.`
                      : "Try a different product name, item code, or turn off the in-stock filter."}
                  </p>
                </div>
              ) : (
                <>
                  {/* Subtle top loading shimmer bar during live refinements */}
                  {loading && (
                    <div className="sticky top-0 z-20 h-0.5 w-full overflow-hidden bg-brand-soft">
                      <div className="h-full w-1/3 animate-pulse bg-brand" />
                    </div>
                  )}

                  {/* Desktop Precision Product Table */}
                  <div className="hidden overflow-x-auto lg:block">
                    <table className="ledger qlm-table w-full">
                      <thead className="sticky top-0 z-10">
                        <tr>
                          <th>Product</th>
                          <th className="num">Stock</th>
                          <th className="num">{labels.list}</th>
                          {showCostCol && <th>{labels.purchase} (Hold)</th>}
                          {party > 0 && <th>Selected Customer Discount</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((r) => {
                          const hasBought = r.lastVchCode !== null;
                          const hasDisc = r.lastDiscPerUnit !== null && Math.abs(r.lastDiscPerUnit) >= 0.005;
                          const effectiveSellRate = hasBought && r.lastRate && r.lastRate > 0 ? r.lastRate : r.salePrice;

                          return (
                            <tr key={r.code} data-bought={hasBought ? "true" : undefined} data-over={r.overLimit ? "true" : undefined}>
                              <td className="max-w-[21rem]">
                                <div className="flex items-start gap-2">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      {init?.canOpenItems ? (
                                        <Link
                                          href={`/items/${r.code}`}
                                          onClick={() => setOpen(false)}
                                          className="truncate font-semibold text-ink hover:text-brand-strong hover:underline"
                                        >
                                          {r.name}
                                        </Link>
                                      ) : (
                                        <span className="truncate font-semibold text-ink">{r.name}</span>
                                      )}
                                      {r.alias && (
                                        <span className="shrink-0 rounded border border-rule bg-canvas px-1.5 py-0.25 font-mono text-[0.66rem] font-semibold text-ink-3">
                                          {r.alias}
                                        </span>
                                      )}
                                      {(r.deactivated || r.blocked) && (
                                        <span className="shrink-0 rounded-full border border-danger/35 bg-danger-soft px-1.5 py-0.25 text-[0.62rem] font-bold uppercase tracking-wide text-danger">
                                          {r.deactivated ? "Deactivated" : "Blocked"}
                                        </span>
                                      )}
                                      {r.belowCost && (
                                        <span className="shrink-0 rounded-full border border-coconut/45 bg-coconut-soft px-1.5 py-0.25 text-[0.62rem] font-bold uppercase tracking-wide text-coconut-ink">
                                          Below cost
                                        </span>
                                      )}
                                    </div>
                                    {r.nameSl && r.nameSl !== r.name && (
                                      <div className="mt-0.5 truncate text-[0.74rem] text-ink-2">{r.nameSl}</div>
                                    )}
                                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[0.72rem] text-ink-3">
                                      {r.supplier && <span className="truncate">{r.supplier}</span>}
                                      {r.unit && <span>· {r.unit}</span>}
                                      {hasAltUnit(r) && <span>({conversionText(r)})</span>}
                                    </div>
                                  </div>
                                </div>
                              </td>

                              <td className="num whitespace-nowrap">
                                <span
                                  className={`tnum inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${
                                    r.stock <= 0.0005
                                      ? "bg-danger-soft text-danger"
                                      : r.stock < 10
                                        ? "bg-coconut-soft text-coconut-ink"
                                        : "bg-brand-soft/75 text-brand-strong"
                                  }`}
                                >
                                  {qty(r.stock)} {r.unit ?? ""}
                                </span>
                              </td>

                              <td className="num whitespace-nowrap">
                                <div data-sensitive className="font-display text-sm font-bold text-ink">
                                  {r.salePrice > 0 ? money(r.salePrice) : "—"}
                                </div>
                                {r.wholesalePrice > 0 && Math.abs(r.wholesalePrice - r.salePrice) >= 0.01 && (
                                  <div data-sensitive className="tnum text-[0.7rem] text-ink-3">
                                    {labels.counter}: {money(r.wholesalePrice)}
                                  </div>
                                )}
                                {hasAltUnit(r) && r.loosePrice > 0 && (
                                  <div data-sensitive className="tnum text-[0.68rem] text-ink-3">
                                    {money(r.loosePrice)} / {r.altUnit}
                                  </div>
                                )}
                              </td>

                              {showCostCol && (
                                <td className="whitespace-nowrap">
                                  <HoldToRevealCost
                                    costCode={r.costCode}
                                    purchasePrice={r.purchasePrice}
                                    compareRate={effectiveSellRate}
                                    idleDisplay={costPolicy?.idleDisplay ?? "masked"}
                                    priceLabel={labels.purchase}
                                    requiresStepUp={costLockedByQuickPin}
                                    compact
                                  />
                                </td>
                              )}

                              {party > 0 && (
                                <td className="min-w-[14rem]">
                                  {hasBought ? (
                                    <div className="flex flex-col gap-1">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        {hasDisc ? (
                                          <span
                                            className={`tnum inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold ${
                                              r.overLimit
                                                ? "bg-danger text-white"
                                                : "bg-coconut-soft text-coconut-ink"
                                            }`}
                                          >
                                            {r.overLimit && <AlertTriangle size={11} aria-hidden />}
                                            {(r.lastDiscPct ?? 0).toFixed(1)}% off
                                          </span>
                                        ) : (
                                          <span className="rounded-full bg-sunken px-2 py-0.5 text-[0.7rem] font-semibold text-ink-3">
                                            0% discount
                                          </span>
                                        )}
                                        {r.lastRate !== null && (
                                          <span data-sensitive className="tnum font-display text-xs font-bold text-brand-strong">
                                            Net {money(r.lastRate)}
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex flex-wrap items-center gap-x-2 text-[0.7rem] text-ink-3">
                                        {r.lastDate && <span>{date(new Date(r.lastDate))}</span>}
                                        {r.lastVchCode && init?.canOpenSales ? (
                                          <Link
                                            href={`/sales/${r.lastVchCode}`}
                                            onClick={() => setOpen(false)}
                                            className="inline-flex items-center gap-0.5 font-mono font-semibold text-ink-2 hover:text-brand-strong hover:underline"
                                          >
                                            {r.lastVchNo || `#${r.lastVchCode}`}
                                            <ArrowUpRight size={10} aria-hidden />
                                          </Link>
                                        ) : r.lastVchNo ? (
                                          <span className="font-mono">{r.lastVchNo}</span>
                                        ) : null}
                                        {r.timesBought > 1 && <span className="tnum">· {int(r.timesBought)}×</span>}
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-ink-3/70">No prior bill for this customer</span>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Tactile Product Cards */}
                  <ul className="space-y-2.5 p-3 lg:hidden">
                    {items.map((r) => {
                      const hasBought = r.lastVchCode !== null;
                      const hasDisc = r.lastDiscPerUnit !== null && Math.abs(r.lastDiscPerUnit) >= 0.005;
                      const effectiveSellRate = hasBought && r.lastRate && r.lastRate > 0 ? r.lastRate : r.salePrice;

                      return (
                        <li
                          key={r.code}
                          className={`rounded-xl border bg-surface p-3.5 shadow-2xs ${
                            r.overLimit ? "border-danger/45" : hasBought ? "border-brand/30" : "border-rule"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-display text-sm font-bold leading-snug text-ink">{r.name}</span>
                                {(r.deactivated || r.blocked) && (
                                  <span className="rounded-full border border-danger/35 bg-danger-soft px-1.5 py-0.25 text-[0.62rem] font-bold uppercase text-danger">
                                    {r.deactivated ? "Deactivated" : "Blocked"}
                                  </span>
                                )}
                                {r.belowCost && (
                                  <span className="rounded-full border border-coconut/45 bg-coconut-soft px-1.5 py-0.25 text-[0.62rem] font-bold uppercase text-coconut-ink">
                                    Below cost
                                  </span>
                                )}
                              </div>
                              {r.nameSl && r.nameSl !== r.name && (
                                <div className="mt-0.5 text-xs text-ink-2">{r.nameSl}</div>
                              )}
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[0.72rem] text-ink-3">
                                {r.alias && (
                                  <span className="rounded border border-rule bg-canvas px-1.5 py-0.25 font-mono text-[0.66rem] font-semibold text-ink-2">
                                    {r.alias}
                                  </span>
                                )}
                                {r.supplier && <span className="truncate">{r.supplier}</span>}
                              </div>
                            </div>
                            <span
                              className={`tnum shrink-0 rounded-full px-2 py-0.5 text-[0.7rem] font-semibold ${
                                r.stock <= 0.0005
                                  ? "bg-danger-soft text-danger"
                                  : r.stock < 10
                                    ? "bg-coconut-soft text-coconut-ink"
                                    : "bg-brand-soft text-brand-strong"
                              }`}
                            >
                              {qty(r.stock)} {r.unit ?? ""}
                            </span>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-rule/75 pt-2.5">
                            <div>
                              <div className="text-[0.66rem] font-semibold uppercase tracking-wider text-ink-3">{labels.list}</div>
                              <div data-sensitive className="tnum font-display text-base font-bold text-ink">
                                {r.salePrice > 0 ? money(r.salePrice) : "—"}
                              </div>
                              {r.wholesalePrice > 0 && Math.abs(r.wholesalePrice - r.salePrice) >= 0.01 && (
                                <div data-sensitive className="tnum text-[0.7rem] text-ink-3">
                                  {labels.counter}: {money(r.wholesalePrice)}
                                </div>
                              )}
                            </div>

                            {showCostCol && (
                              <HoldToRevealCost
                                costCode={r.costCode}
                                purchasePrice={r.purchasePrice}
                                compareRate={effectiveSellRate}
                                idleDisplay={costPolicy?.idleDisplay ?? "masked"}
                                priceLabel={labels.purchase}
                                requiresStepUp={costLockedByQuickPin}
                              />
                            )}
                          </div>

                          {party > 0 && (
                            <div className="mt-2.5 rounded-lg border border-dashed border-rule bg-canvas/85 px-2.5 py-2 text-xs">
                              {hasBought ? (
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5">
                                    {hasDisc ? (
                                      <span
                                        className={`tnum inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.7rem] font-bold ${
                                          r.overLimit ? "bg-danger text-white" : "bg-coconut-soft text-coconut-ink"
                                        }`}
                                      >
                                        {r.overLimit && <AlertTriangle size={10} aria-hidden />}
                                        {(r.lastDiscPct ?? 0).toFixed(1)}% off
                                      </span>
                                    ) : (
                                      <span className="rounded-full bg-sunken px-2 py-0.5 text-[0.68rem] font-semibold text-ink-3">
                                        0% disc
                                      </span>
                                    )}
                                    {r.lastRate !== null && (
                                      <span data-sensitive className="tnum font-bold text-brand-strong">
                                        Net {money(r.lastRate)}
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[0.68rem] text-ink-3">
                                    {r.lastDate ? date(new Date(r.lastDate)) : ""}
                                    {r.lastVchNo ? ` · ${r.lastVchNo}` : ""}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-[0.72rem] text-ink-3">No prior bill for {selectedCustomer?.name}</span>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>

            {/* Studio Footer */}
            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-rule bg-surface px-4 py-2.5 text-xs text-ink-3 sm:px-5">
              <span className="tnum">
                Showing <strong className="font-semibold text-ink">{int(items.length)}</strong>
                {data && data.total > items.length ? ` of ${int(data.total)}` : ""} product{items.length === 1 ? "" : "s"}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href={selectedCustomer ? `/quotes?party=${selectedCustomer.code}` : "/quotes"}
                  onClick={() => setOpen(false)}
                  className="font-semibold text-brand-strong hover:underline"
                >
                  Build multi-item quote →
                </Link>
                <Link href="/price-list" onClick={() => setOpen(false)} className="font-semibold text-ink-2 hover:text-brand-strong hover:underline">
                  Full price list →
                </Link>
                {selectedCustomer && (
                  <Link
                    href={`/reports/customer-discounts?party=${selectedCustomer.code}`}
                    onClick={() => setOpen(false)}
                    className="font-semibold text-brand-strong hover:underline"
                  >
                    {selectedCustomer.name} discounts →
                  </Link>
                )}
              </div>
            </footer>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
