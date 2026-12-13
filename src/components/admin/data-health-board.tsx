"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ClipboardCopy,
  Check,
  PackageX,
  Scale,
  Search,
  ShieldAlert,
  Tag as TagIcon,
  Truck,
  Wallet,
} from "lucide-react";
import type { BusyDataHealthReport, HygieneItemRow } from "@/lib/queries/data-health";
import { date, int, money, qty } from "@/lib/format";
import { conversionText } from "@/lib/units";
import { DesktopTable, Empty, MobileList, Panel, Tag } from "@/components/ui";

type TabKey =
  | "deactivated"
  | "belowCost"
  | "missingCost"
  | "negativeStock"
  | "invertedUnits"
  | "missingSupplier"
  | "zeroPriceActive"
  | "unadjustedCredits";

interface TabDef {
  key: TabKey;
  label: string;
  count: number;
  tone: "red" | "amber" | "grey";
  icon: typeof AlertTriangle;
  fixTitle: string;
  fixSteps: string[];
}

function CopyGuideButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };
  return (
    <button
      type="button"
      onClick={copy}
      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:text-brand-strong"
    >
      {copied ? <Check size={13} className="text-brand-strong" aria-hidden /> : <ClipboardCopy size={13} aria-hidden />}
      {copied ? "Copied fix guide" : "Copy BUSY fix list"}
    </button>
  );
}

export function DataHealthBoard({ report }: { report: BusyDataHealthReport }) {
  const s = report.summary;

  const tabs: TabDef[] = useMemo(
    () => [
      {
        key: "deactivated",
        label: "Deactivated / Blocked",
        count: s.deactivatedCount + s.blockedCount,
        tone: s.deactivatedCount + s.blockedCount > 0 ? "red" : "grey",
        icon: Ban,
        fixTitle: "How to reactivate in BUSY Desktop (safe — no raw SQL needed)",
        fixSteps: [
          "Open BUSY as Super User (Sa) → Administration → Utilities → Block / Deactivate Masters.",
          "Select Master Type: Item, locate the item by its Code / Alias, set Deactivate = No, and click Save.",
          "BUSY automatically refreshes both Master1 and Help1 so the item immediately reappears in POS billing.",
        ],
      },
      {
        key: "belowCost",
        label: "Priced below cost",
        count: s.belowCostCount,
        tone: s.belowCostCount > 0 ? "red" : "grey",
        icon: ShieldAlert,
        fixTitle: "How to fix negative-margin prices in BUSY",
        fixSteps: [
          "Open BUSY → Administration → Masters → Item → Modify and enter the item Code.",
          "Verify the latest GRN Purchase Price vs. List (MRP) and Counter prices, update them, and Save.",
        ],
      },
      {
        key: "negativeStock",
        label: "Negative stock",
        count: s.negativeStockCount,
        tone: s.negativeStockCount > 0 ? "red" : "grey",
        icon: PackageX,
        fixTitle: "How to clear negative stock ledgers in BUSY",
        fixSteps: [
          "Check whether supplier GRN purchase bills (Purchases → Add) are pending entry for these SKUs.",
          "If physical stock matches a different count, post a Stock Journal adjustment in BUSY.",
        ],
      },
      {
        key: "missingCost",
        label: "Missing cost",
        count: s.missingCostCount,
        tone: s.missingCostCount > 0 ? "amber" : "grey",
        icon: TagIcon,
        fixTitle: "How to restore missing Purchase Cost (D4) in BUSY",
        fixSteps: [
          "Open BUSY → Administration → Bulk Updations → Multiple Item Creation / Modification.",
          "Fill in Purchase Price for priced active items so margin & stock valuation stay accurate.",
        ],
      },
      {
        key: "invertedUnits",
        label: "Unit conversions",
        count: s.invertedUnitCount,
        tone: s.invertedUnitCount > 0 ? "amber" : "grey",
        icon: Scale,
        fixTitle: "How to correct upside-down Bag ↔ Kg / Litre conversions in BUSY",
        fixSteps: [
          "Open BUSY → Administration → Masters → Item → Modify → Alternate Unit details.",
          "Confirm Conversion Factor matches how many Main Units (or Alternate Units) equal 1 pack, then check stock.",
        ],
      },
      {
        key: "missingSupplier",
        label: "No supplier",
        count: s.missingSupplierCount,
        tone: s.missingSupplierCount > 0 ? "amber" : "grey",
        icon: Truck,
        fixTitle: "Assign default Supplier / Brand in BUSY",
        fixSteps: [
          "Open BUSY → Administration → Masters → Item → Modify and link the supplier account.",
          "Grouping every active SKU by supplier enables accurate Supplier GMROI & reorder planning.",
        ],
      },
      {
        key: "zeroPriceActive",
        label: "Zero price (active)",
        count: s.zeroPriceActiveCount,
        tone: s.zeroPriceActiveCount > 0 ? "amber" : "grey",
        icon: AlertTriangle,
        fixTitle: "Set List / Counter prices for active stocked items in BUSY",
        fixSteps: [
          "Items listed here have live stock or prior sales in BUSY, yet both List Price (MRP) and Counter Price are 0.",
          "Open Item → Modify in BUSY to assign prices or deactivate obsolete SKUs.",
        ],
      },
      {
        key: "unadjustedCredits",
        label: "Unadjusted credits",
        count: s.unadjustedCustomerCount,
        tone: s.unadjustedCustomerCount > 0 ? "amber" : "grey",
        icon: Wallet,
        fixTitle: "Match On-Account customer receipts to open bills in BUSY",
        fixSteps: [
          "In BUSY, open Display → Outstanding Analysis → Bill-by-Bill Adjustment (or edit the customer Receipt voucher).",
          "Adjust 'On Account' receipt credits against open debit invoices so customer bill aging stays exact.",
        ],
      },
    ],
    [s],
  );

  const initialTab = tabs.find((t) => t.count > 0)?.key ?? "deactivated";
  const [activeTab, setActiveTab] = useState<TabKey>(initialTab);
  const [q, setQ] = useState("");
  const currentTab = tabs.find((t) => t.key === activeTab) ?? tabs[0]!;

  const activeItems: HygieneItemRow[] = useMemo(() => {
    const map: Record<Exclude<TabKey, "unadjustedCredits">, HygieneItemRow[]> = {
      deactivated: report.deactivated,
      belowCost: report.belowCost,
      missingCost: report.missingCost,
      negativeStock: report.negativeStock,
      invertedUnits: report.invertedUnits,
      missingSupplier: report.missingSupplier,
      zeroPriceActive: report.zeroPriceActive,
    };
    if (activeTab === "unadjustedCredits") return [];
    const list = map[activeTab];
    const needle = q.trim().toLowerCase();
    if (!needle) return list;
    return list.filter(
      (i) =>
        i.name.toLowerCase().includes(needle) ||
        i.alias.toLowerCase().includes(needle) ||
        (i.supplier ?? "").toLowerCase().includes(needle) ||
        String(i.code).includes(needle),
    );
  }, [activeTab, q, report]);

  const filteredCredits = useMemo(() => {
    if (activeTab !== "unadjustedCredits") return [];
    const needle = q.trim().toLowerCase();
    if (!needle) return report.unadjustedCredits;
    return report.unadjustedCredits.filter(
      (c) => c.name.toLowerCase().includes(needle) || (c.town ?? "").toLowerCase().includes(needle),
    );
  }, [activeTab, q, report.unadjustedCredits]);

  const copyText = useMemo(() => {
    const header = `MKC BUSY Data Health Fix List — ${currentTab.label}\n${currentTab.fixSteps.map((st, idx) => `${idx + 1}. ${st}`).join("\n")}\n\n`;
    if (activeTab === "unadjustedCredits") {
      return (
        header +
        filteredCredits
          .slice(0, 40)
          .map((c) => `- ${c.name}${c.town ? ` (${c.town})` : ""}: Unadjusted Cr ${money(c.creditPending)} | Open Dr ${money(c.debitPending)}`)
          .join("\n")
      );
    }
    return (
      header +
      activeItems
        .slice(0, 50)
        .map(
          (i) =>
            `- [${i.alias || `#${i.code}`}] ${i.name} | Stock: ${qty(i.stock)} ${i.unit ?? ""} | List: ${money(i.salePrice)} | Counter: ${money(i.wholesalePrice)} | Cost: ${money(i.purchasePrice)}`,
        )
        .join("\n")
    );
  }, [activeTab, activeItems, currentTab, filteredCredits]);

  return (
    <div className="space-y-5">
      {/* Monsoon Slate Executive Data Health Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-2/70 bg-gradient-to-br from-[#122524] via-[#17302d] to-[#111f24] p-5 text-white shadow-sm sm:p-6">
        <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3 py-1 text-[0.7rem] font-semibold uppercase tracking-wider text-[#b7e49c]">
              <CheckCircle2 size={12} aria-hidden />
              Strictly Read-Only BUSY Master Hygiene Monitor
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
              BUSY Data Health &amp; Stock Integrity
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-[#c6dad1]">
              Automatically audits {int(s.totalItems)} BUSY items and customer bill references to catch deactivated products, negative margins,
              missing costs, inverted unit conversions, and unadjusted on-account receipts before they disrupt POS billing.
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-4 rounded-2xl border border-white/15 bg-white/[0.06] px-5 py-3.5 backdrop-blur-sm">
            <div className="text-right">
              <div className="text-[0.68rem] font-semibold uppercase tracking-wider text-[#b7d1c6]">Hygiene Score</div>
              <div className="tnum font-display text-3xl font-extrabold leading-none text-white">
                {report.score}
                <span className="text-base font-medium text-white/60">/100</span>
              </div>
            </div>
            <span
              className={`grid size-12 place-items-center rounded-xl font-display text-xl font-extrabold ${
                report.tone === "good"
                  ? "bg-brand text-white"
                  : report.tone === "watch"
                    ? "bg-coconut text-white"
                    : "bg-danger text-white"
              }`}
            >
              {report.grade}
            </span>
          </div>
        </div>

        {/* 4 Compact Critical KPIs */}
        <div className="relative z-10 mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => setActiveTab("deactivated")}
            className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5 text-left transition-colors hover:border-white/25 hover:bg-white/[0.1]"
          >
            <div className="text-[0.7rem] font-medium text-[#c5dad0]">Deactivated / Blocked</div>
            <div className="tnum mt-1 font-display text-2xl font-bold text-white">{int(s.deactivatedCount + s.blockedCount)}</div>
            <div className="mt-0.5 text-[0.7rem] text-[#f8b4b4]">Hidden in BUSY POS billing</div>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("belowCost")}
            className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5 text-left transition-colors hover:border-white/25 hover:bg-white/[0.1]"
          >
            <div className="text-[0.7rem] font-medium text-[#c5dad0]">Priced Below Cost</div>
            <div className="tnum mt-1 font-display text-2xl font-bold text-white">{int(s.belowCostCount)}</div>
            <div className="mt-0.5 text-[0.7rem] text-[#fde68a]">Instant negative margin risk</div>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("negativeStock")}
            className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5 text-left transition-colors hover:border-white/25 hover:bg-white/[0.1]"
          >
            <div className="text-[0.7rem] font-medium text-[#c5dad0]">Negative Stock SKUs</div>
            <div className="tnum mt-1 font-display text-2xl font-bold text-white">{int(s.negativeStockCount)}</div>
            <div className="mt-0.5 text-[0.7rem] text-[#f8b4b4]">{qty(s.negativeStockUnits)} units deficit</div>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("unadjustedCredits")}
            className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5 text-left transition-colors hover:border-white/25 hover:bg-white/[0.1]"
          >
            <div className="text-[0.7rem] font-medium text-[#c5dad0]">Unadjusted Credits</div>
            <div data-sensitive className="tnum mt-1 font-display text-2xl font-bold text-white">
              {money(s.unadjustedCreditTotal)}
            </div>
            <div className="mt-0.5 text-[0.7rem] text-[#a7f3d0]">{int(s.unadjustedCustomerCount)} customers unmatched</div>
          </button>
        </div>
      </section>

      {/* Category Switcher Tabs */}
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = t.key === activeTab;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setActiveTab(t.key)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                active
                  ? "border-brand bg-brand text-white shadow-xs"
                  : "border-rule bg-surface text-ink-2 hover:border-brand/45 hover:text-ink"
              }`}
            >
              <Icon size={14} aria-hidden />
              <span>{t.label}</span>
              <span
                className={`tnum rounded-full px-1.5 py-0.25 text-[0.68rem] font-bold ${
                  active
                    ? "bg-white/20 text-white"
                    : t.tone === "red"
                      ? "bg-danger-soft text-danger"
                      : t.tone === "amber"
                        ? "bg-coconut-soft text-coconut-ink"
                        : "bg-sunken text-ink-3"
                }`}
              >
                {int(t.count)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Actionable BUSY Desktop Fix Guide */}
      <div className="rounded-xl border border-brand/25 bg-brand-soft/35 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-brand-strong">{currentTab.fixTitle}</h2>
            <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-xs text-ink-2">
              {currentTab.fixSteps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
          </div>
          <CopyGuideButton text={copyText} />
        </div>
      </div>

      {/* Results Table */}
      <Panel
        title={currentTab.label}
        aside={
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Filter list..."
                className="h-8 w-44 rounded-lg border border-rule bg-canvas pl-8 pr-2.5 text-xs text-ink placeholder:text-ink-3 focus:border-brand focus:outline-none sm:w-56"
              />
            </div>
          </div>
        }
      >
        {activeTab === "unadjustedCredits" ? (
          filteredCredits.length === 0 ? (
            <Empty>All customer on-account credits are cleanly adjusted against invoices.</Empty>
          ) : (
            <>
              <MobileList>
                {filteredCredits.map((c) => (
                  <li key={c.code} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <Link href={`/accounts/${c.code}`} className="font-semibold text-ink hover:text-brand-strong hover:underline">
                        {c.name}
                      </Link>
                      <div className="text-xs text-ink-3">
                        {c.town ? `${c.town} · ` : ""}
                        {int(c.openBills)} open bills · {int(c.unadjustedRefs)} unadjusted credit ref{c.unadjustedRefs === 1 ? "" : "s"}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div data-sensitive className="tnum font-semibold text-brand-strong">
                        {money(c.creditPending)} Cr
                      </div>
                      <div data-sensitive className="tnum text-xs text-danger">
                        {money(c.debitPending)} Dr
                      </div>
                    </div>
                  </li>
                ))}
              </MobileList>
              <DesktopTable>
                <table className="ledger">
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Town</th>
                      <th className="num">Open Bills</th>
                      <th className="num">Open Debit (Dr)</th>
                      <th className="num">Unadjusted Credit (Cr)</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCredits.map((c) => (
                      <tr key={c.code}>
                        <td>
                          <Link href={`/customers/${c.code}`} className="font-medium text-ink hover:text-brand-strong hover:underline">
                            {c.name}
                          </Link>
                        </td>
                        <td className="text-ink-3">{c.town ?? "—"}</td>
                        <td className="num">{int(c.openBills)}</td>
                        <td data-sensitive className="num text-danger">
                          {money(c.debitPending)}
                        </td>
                        <td data-sensitive className="num font-semibold text-brand-strong">
                          {money(c.creditPending)}
                        </td>
                        <td>
                          <Link href={`/accounts/${c.code}`} className="text-xs font-semibold text-brand-strong hover:underline">
                            Open ledger →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DesktopTable>
            </>
          )
        ) : activeItems.length === 0 ? (
          <Empty>No items found in this hygiene category. Everything looks clean!</Empty>
        ) : (
          <>
            <MobileList at="lg">
              {activeItems.map((item) => (
                <li key={item.code} className="flex items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <Link href={`/items/${item.code}`} className="font-semibold text-ink hover:text-brand-strong hover:underline">
                      {item.name}
                    </Link>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                      <span className="font-mono">Code {item.alias || `#${item.code}`}</span>
                      {item.supplier && <span>· {item.supplier}</span>}
                      {item.deactivated && <Tag tone="red">Deactivated</Tag>}
                      {item.blocked && <Tag tone="red">Blocked</Tag>}
                    </div>
                  </div>
                  <div className="shrink-0 text-right text-xs">
                    <div className={`tnum font-semibold ${item.stock < -0.005 ? "text-danger" : "text-ink"}`}>
                      {qty(item.stock)} {item.unit ?? ""}
                    </div>
                    <div data-sensitive className="tnum text-ink-3">
                      Cost {money(item.purchasePrice)} · Sale {money(item.wholesalePrice || item.salePrice)}
                    </div>
                  </div>
                </li>
              ))}
            </MobileList>
            <DesktopTable at="lg">
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Product</th>
                    <th>Status / Detail</th>
                    <th className="num">List (MRP)</th>
                    <th className="num">Counter</th>
                    <th className="num">Purchase Cost</th>
                    <th className="num">Stock</th>
                    <th>Last Sale</th>
                  </tr>
                </thead>
                <tbody>
                  {activeItems.map((item) => {
                    const lossPerUnit =
                      item.purchasePrice > 0
                        ? item.purchasePrice - (item.wholesalePrice > 0 ? item.wholesalePrice : item.salePrice)
                        : 0;
                    return (
                      <tr key={item.code}>
                        <td className="font-mono text-xs text-ink-3">{item.alias || `#${item.code}`}</td>
                        <td>
                          <Link href={`/items/${item.code}`} className="font-medium text-ink hover:text-brand-strong hover:underline">
                            {item.name}
                          </Link>
                          {item.supplier && <div className="text-xs text-ink-3">{item.supplier}</div>}
                        </td>
                        <td>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.deactivated && <Tag tone="red">Deactivated</Tag>}
                            {item.blocked && <Tag tone="red">Blocked</Tag>}
                            {activeTab === "belowCost" && lossPerUnit > 0 && (
                              <Tag tone="red">−{money(lossPerUnit)} / unit</Tag>
                            )}
                            {activeTab === "invertedUnits" && (
                              <Tag tone="amber">{item.conv <= 0 ? "Factor = 0" : conversionText(item)}</Tag>
                            )}
                            {item.modifiedBy && activeTab === "deactivated" && (
                              <span className="text-xs text-ink-3">by {item.modifiedBy}</span>
                            )}
                          </div>
                        </td>
                        <td data-sensitive className="num">
                          {money(item.salePrice)}
                        </td>
                        <td data-sensitive className="num">
                          {money(item.wholesalePrice)}
                        </td>
                        <td data-sensitive className="num font-medium">
                          {money(item.purchasePrice)}
                        </td>
                        <td className={`num font-semibold ${item.stock < -0.005 ? "text-danger" : ""}`}>
                          {qty(item.stock)} <span className="text-xs font-normal text-ink-3">{item.unit}</span>
                        </td>
                        <td className="whitespace-nowrap text-xs text-ink-3">{date(item.lastSale)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </DesktopTable>
          </>
        )}
      </Panel>
    </div>
  );
}
