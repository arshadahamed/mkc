"use client";

import { Fragment, useSyncExternalStore } from "react";
import { BrandLogoSvg } from "./brand-logo-svg";
import { date, drCr, int, money, qty } from "@/lib/format";

export interface A4BrandInfo {
  company: string;
  system: string;
  tagline: string;
  logo: string | null;
  printFooter: string;
  address: string;
  phone: string;
  email: string;
}

export interface A4CustomerDossier {
  code: number;
  name: string;
  groupName: string | null;
  address: string;
  phone: string;
  balance: number;
  bills: number;
  totalBought: number;
  lastBill: Date | string | null;
  avgDiscPct: number;
  pendingCount: number;
  pendingAmount: number;
  discountLimit: number | null;
}

export interface A4DiscountRow {
  partyCode: number;
  party: string;
  itemCode: number;
  item: string;
  alias: string;
  date: Date | string;
  vchNo: string;
  qty: number;
  unit: string | null;
  listPrice: number;
  discPerUnit: number;
  discPct: number;
  discAmount: number;
  discLimit: number | null;
  rate: number;
  amount: number;
  times: number;
  totalQty: number;
}

export interface A4DiscountSummary {
  totalDiscAmount: number;
  totalListValue: number;
  maxDiscPct: number;
  overLimitCount: number;
  strongCount: number;
  mediumCount: number;
  lightCount: number;
}

export interface DiscountsA4SheetProps {
  brand: A4BrandInfo;
  preparedBy: string;
  from: string;
  to: string;
  scopeLabel: string;
  selectedCustomer?: A4CustomerDossier | null;
  rows: A4DiscountRow[];
  total: number;
  summary: A4DiscountSummary;
  grouped: boolean;
  orientation?: "portrait" | "landscape";
  density?: "standard" | "compact";
  showPrices?: boolean;
  showSummary?: boolean;
  showSignoff?: boolean;
  showCropMarks?: boolean;
}

function pct(n: number) {
  return `${Math.abs(n - Math.round(n)) < 0.05 ? Math.round(n) : n.toFixed(1)}%`;
}

function pctExact(n: number) {
  return `${n.toFixed(Math.abs(n % 1) < 0.005 ? 0 : 2)}%`;
}

function initials(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "CU"
  );
}

function discBand(discPct: number, hasDisc: boolean, over: boolean): "over" | "strong" | "medium" | "light" | "none" {
  if (!hasDisc) return "none";
  if (over) return "over";
  if (discPct >= 25) return "strong";
  if (discPct >= 10) return "medium";
  return "light";
}

// Live local timestamp for the print stamp (hydration-safe via useSyncExternalStore)
let stampNow = "";
const stampListeners = new Set<() => void>();
function formatStamp() {
  return new Date().toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}
function subscribeStamp(cb: () => void) {
  stampListeners.add(cb);
  if (typeof window !== "undefined") {
    stampNow = formatStamp();
    const onBeforePrint = () => {
      stampNow = formatStamp();
      stampListeners.forEach((fn) => fn());
    };
    window.addEventListener("beforeprint", onBeforePrint);
    return () => {
      stampListeners.delete(cb);
      window.removeEventListener("beforeprint", onBeforePrint);
    };
  }
  return () => {
    stampListeners.delete(cb);
  };
}
const getStampSnapshot = () => (stampNow || (typeof window !== "undefined" ? (stampNow = formatStamp()) : ""));
const getStampServer = () => "";

export function DiscountsA4Sheet({
  brand,
  preparedBy,
  from,
  to,
  scopeLabel,
  selectedCustomer,
  rows,
  total,
  summary,
  grouped,
  orientation = "portrait",
  density = "standard",
  showPrices = true,
  showSummary = true,
  showSignoff = true,
  showCropMarks = false,
}: DiscountsA4SheetProps) {
  const printedAt = useSyncExternalStore(subscribeStamp, getStampSnapshot, getStampServer);
  const isSingleCustomer = Boolean(selectedCustomer);
  const showCustomerCol = !isSingleCustomer && !grouped;

  const isOver = (r: A4DiscountRow) =>
    r.discLimit !== null && Math.abs(r.discPerUnit) >= 0.005 && r.discPct > r.discLimit + 0.005;

  const weightedAvgPct = summary.totalListValue > 0 ? (summary.totalDiscAmount / summary.totalListValue) * 100 : 0;
  const discountedTotal = summary.lightCount + summary.mediumCount + summary.strongCount;
  const bandDenom = discountedTotal || 1;
  const lightShare = (summary.lightCount / bandDenom) * 100;
  const mediumShare = (summary.mediumCount / bandDenom) * 100;
  const strongShare = (summary.strongCount / bandDenom) * 100;

  // Displayed table totals (for the exact rows printed on this A4 statement)
  const sheetListTotal = rows.reduce((s, r) => s + Number(r.listPrice) * Number(r.qty), 0);
  const sheetDiscTotal = rows.reduce((s, r) => s + (Math.abs(r.discPerUnit) >= 0.005 ? Number(r.discAmount) : 0), 0);
  const sheetNetTotal = rows.reduce((s, r) => s + Number(r.amount), 0);
  const sheetAvgPct = sheetListTotal > 0 ? (sheetDiscTotal / sheetListTotal) * 100 : 0;

  // Group counts & subtotals for All-Customers grouped banner rows
  const groupStats = new Map<number, { count: number; disc: number; net: number }>();
  if (!isSingleCustomer && grouped) {
    for (const r of rows) {
      const cur = groupStats.get(r.partyCode) ?? { count: 0, disc: 0, net: 0 };
      cur.count += 1;
      cur.disc += Math.abs(r.discPerUnit) >= 0.005 ? Number(r.discAmount) : 0;
      cur.net += Number(r.amount);
      groupStats.set(r.partyCode, cur);
    }
  }

  const contactLine = [brand.address, brand.phone && `Tel: ${brand.phone}`, brand.email].filter(Boolean).join("  ·  ");
  const totalCols = (showCustomerCol ? 1 : 0) + (showPrices ? 10 : 6);
  const owes = selectedCustomer ? selectedCustomer.balance < -0.004 : false;
  const settled = selectedCustomer ? Math.abs(selectedCustomer.balance) < 0.005 : false;

  return (
    <article
      className="a4d-sheet"
      data-orientation={orientation}
      data-density={density}
      aria-label={isSingleCustomer ? `A4 Discount Statement for ${selectedCustomer!.name}` : "A4 All Customers Discount Register"}
    >
      {showCropMarks && <div className="a4d-crop-marks no-print" aria-hidden />}
      <div className="a4d-top-ribbon" aria-hidden />

      {/* ==================== 1. EDITORIAL BRANDED LETTERHEAD ==================== */}
      <div className="a4d-letterhead">
        <div className="flex min-w-0 items-center gap-3">
          {brand.logo ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={brand.logo} alt={brand.company} className="h-11 w-11 shrink-0 object-contain" />
          ) : (
            <BrandLogoSvg className="h-11 w-11 shrink-0" ariaHidden />
          )}
          <div className="min-w-0">
            <div className="font-display text-[14pt] font-extrabold leading-tight tracking-tight text-[#132528]">
              {brand.company}
            </div>
            {brand.tagline && <div className="text-[7.5pt] font-medium text-[#4e5f57]">{brand.tagline}</div>}
            {contactLine && <div className="mt-0.5 text-[7pt] text-[#5f6c64]">{contactLine}</div>}
          </div>
        </div>

        <div className="shrink-0 text-right">
          <div className="a4d-doc-tag" data-mode={isSingleCustomer ? "customer" : "all"}>
            {isSingleCustomer ? "Last Given Discounts · Customer Statement" : "Discounts, All Customers · A4 Register"}
          </div>
          <div className="mt-1 font-display text-[11pt] font-bold leading-tight text-[#132528]">
            {isSingleCustomer ? "Product Discount Schedule" : "Customer Discount Audit"}
          </div>
          <div data-public className="tnum mt-1 space-y-0.5 text-[7.2pt] text-[#4e5f57]">
            <div>
              <span className="font-semibold text-[#17201b]">Period:</span> {date(from)} – {date(to)}
            </div>
            <div>
              <span className="font-semibold text-[#17201b]">Scope:</span> {scopeLabel}
            </div>
            <div>
              <span className="font-semibold text-[#17201b]">Prepared:</span> {printedAt || date(to)} · {preparedBy}
            </div>
          </div>
        </div>
      </div>

      {/* ==================== 2. PARTICULAR SELECTED CUSTOMER DOSSIER ==================== */}
      {showSummary && selectedCustomer && (
        <section className="a4d-customer-dossier" aria-label="Selected customer details">
          <div className="flex min-w-0 items-start gap-2.5">
            <div className="a4d-cust-crest" aria-hidden>
              {initials(selectedCustomer.name)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[6.6pt] font-extrabold uppercase tracking-[0.08em] text-[#1f6b47]">
                  Selected Customer
                </span>
                <span className="rounded border border-[#cedad0] bg-white px-1.5 py-0.5 font-mono text-[6.5pt] font-bold text-[#3a4740]">
                  #{selectedCustomer.code}
                </span>
                {selectedCustomer.groupName && (
                  <span className="rounded border border-[#d6e0d8] bg-[#eff4f0] px-1.5 py-0.5 text-[6.5pt] font-semibold text-[#3a4740]">
                    {selectedCustomer.groupName}
                  </span>
                )}
              </div>
              <h2 className="mt-0.5 font-display text-[13pt] font-extrabold leading-tight tracking-tight text-[#132528]">
                {selectedCustomer.name}
              </h2>
              <div className="mt-1 space-y-0.5 text-[7.4pt] text-[#485750]">
                {selectedCustomer.address && <div>{selectedCustomer.address}</div>}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  {selectedCustomer.phone && (
                    <span className="tnum font-medium text-[#17201b]">Tel: {selectedCustomer.phone}</span>
                  )}
                  {selectedCustomer.discountLimit !== null ? (
                    <span className="rounded bg-[#fdf2e3] px-1.5 py-0.5 text-[6.8pt] font-bold text-[#8a4a06]">
                      Discount Policy Cap: Max {pct(selectedCustomer.discountLimit)}
                    </span>
                  ) : (
                    <span className="text-[6.8pt] text-[#5f6c64]">Policy cap: Standard</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="a4d-dossier-right">
            <div className="a4d-mini-stat" data-tone={owes ? "owed" : "settled"}>
              <div className="text-[6.4pt] font-bold uppercase tracking-wider text-[#5f6c64]">
                {owes ? "Balance Owed (Dr)" : settled ? "Account Status" : "Advance (Cr)"}
              </div>
              <div data-sensitive className="tnum mt-0.5 font-display text-[9.5pt] font-extrabold text-[#17201b]">
                {settled ? "Settled (0.00)" : drCr(selectedCustomer.balance)}
              </div>
            </div>

            <div className="a4d-mini-stat">
              <div className="text-[6.4pt] font-bold uppercase tracking-wider text-[#5f6c64]">Total Bought</div>
              <div data-sensitive className="tnum mt-0.5 font-display text-[9.5pt] font-extrabold text-[#17201b]">
                {money(selectedCustomer.totalBought)}
              </div>
              <div data-public className="text-[6.4pt] text-[#5f6c64]">
                {int(selectedCustomer.bills)} bill{selectedCustomer.bills === 1 ? "" : "s"}
              </div>
            </div>

            <div className="a4d-mini-stat">
              <div className="text-[6.4pt] font-bold uppercase tracking-wider text-[#5f6c64]">Avg. Discount</div>
              <div data-sensitive className="tnum mt-0.5 font-display text-[9.5pt] font-extrabold text-[#8a4a06]">
                {pct(selectedCustomer.avgDiscPct)}
              </div>
              <div data-public className="text-[6.4pt] text-[#5f6c64]">
                Last bill {selectedCustomer.lastBill ? date(selectedCustomer.lastBill) : "–"}
              </div>
            </div>

            <div className="a4d-mini-stat">
              <div className="text-[6.4pt] font-bold uppercase tracking-wider text-[#5f6c64]">Unpaid Bills</div>
              <div data-sensitive className="tnum mt-0.5 font-display text-[9.5pt] font-extrabold text-[#17201b]">
                {selectedCustomer.pendingCount > 0 ? `${int(selectedCustomer.pendingCount)} bills` : "None"}
              </div>
              <div data-sensitive className="tnum text-[6.4pt] text-[#5f6c64]">
                {selectedCustomer.pendingCount > 0 ? money(-selectedCustomer.pendingAmount) : "Up to date"}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ==================== 3. EXECUTIVE 4-TILE DISCOUNT KPI STRIP ==================== */}
      {showSummary && (
        <>
          <div className="a4d-kpi-strip">
            <div className="a4d-kpi-box" data-tone="slate">
              <div className="text-[6.5pt] font-bold uppercase tracking-wider text-[#5f6c64]">
                {isSingleCustomer ? "Products Priced" : "Customer–Product Pairs"}
              </div>
              <div data-public className="tnum mt-1 font-display text-[12pt] font-extrabold leading-none text-[#132528]">
                {int(total)}
              </div>
              <div data-public className="mt-1 text-[6.6pt] text-[#5f6c64]">
                {rows.length < total ? `Showing first ${int(rows.length)}` : "Latest invoice per product"}
              </div>
            </div>

            <div className="a4d-kpi-box">
              <div className="text-[6.5pt] font-bold uppercase tracking-wider text-[#5f6c64]">List Value (Last Bills)</div>
              <div data-sensitive className="tnum mt-1 font-display text-[12pt] font-extrabold leading-none text-[#132528]">
                {money(summary.totalListValue)}
              </div>
              <div data-sensitive className="tnum mt-1 text-[6.6pt] text-[#5f6c64]">
                Net billed {money(sheetNetTotal)}
              </div>
            </div>

            <div className="a4d-kpi-box" data-tone="amber">
              <div className="text-[6.5pt] font-bold uppercase tracking-wider text-[#8a4a06]">Total Discount Given</div>
              <div data-sensitive className="tnum mt-1 font-display text-[12pt] font-extrabold leading-none text-[#8a4a06]">
                {money(summary.totalDiscAmount)}
              </div>
              <div data-sensitive className="tnum mt-1 text-[6.6pt] text-[#6d4822]">
                Weighted avg: <strong>{pct(weightedAvgPct)}</strong> off list
              </div>
            </div>

            <div className="a4d-kpi-box" data-tone={summary.overLimitCount > 0 ? "danger" : "amber"}>
              <div className="text-[6.5pt] font-bold uppercase tracking-wider text-[#5f6c64]">
                {summary.overLimitCount > 0 ? "Policy Limit Breaches" : "Peak Discount Rate"}
              </div>
              <div
                data-sensitive
                className={`tnum mt-1 font-display text-[12pt] font-extrabold leading-none ${
                  summary.overLimitCount > 0 ? "text-[#b42318]" : "text-[#15523a]"
                }`}
              >
                {summary.overLimitCount > 0 ? `${int(summary.overLimitCount)} over cap` : pctExact(summary.maxDiscPct)}
              </div>
              <div data-sensitive className="tnum mt-1 text-[6.6pt] text-[#5f6c64]">
                {summary.overLimitCount > 0 ? `Peak given: ${pctExact(summary.maxDiscPct)}` : "All lines within policy"}
              </div>
            </div>
          </div>

          {/* Printable Color-Exact Discount Band Distribution Strip */}
          {discountedTotal > 0 && (
            <div className="a4d-intensity-wrap">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[6.9pt]">
                <span className="font-extrabold uppercase tracking-[0.06em] text-[#3a4740]">Discount Intensity Breakdown</span>
                <div data-public className="tnum flex flex-wrap items-center gap-3 text-[#3a4740]">
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2 w-2 rounded-full bg-[#f1b97a]" aria-hidden />
                    Under 10%: <strong>{int(summary.lightCount)}</strong> ({lightShare.toFixed(0)}%)
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2 w-2 rounded-full bg-[#e07b12]" aria-hidden />
                    10–25%: <strong>{int(summary.mediumCount)}</strong> ({mediumShare.toFixed(0)}%)
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2 w-2 rounded-full bg-[#b42318]" aria-hidden />
                    25%+ Deep: <strong>{int(summary.strongCount)}</strong> ({strongShare.toFixed(0)}%)
                  </span>
                </div>
              </div>
              <div className="a4d-intensity-bar" aria-hidden>
                {summary.lightCount > 0 && <div style={{ width: `${Math.max(3, lightShare)}%`, background: "#f1b97a" }} />}
                {summary.mediumCount > 0 && <div style={{ width: `${Math.max(3, mediumShare)}%`, background: "#e07b12" }} />}
                {summary.strongCount > 0 && <div style={{ width: `${Math.max(3, strongShare)}%`, background: "#b42318" }} />}
              </div>
            </div>
          )}
        </>
      )}

      {/* ==================== 4. A4 PRODUCT LAST-DISCOUNT SCHEDULE TABLE ==================== */}
      {rows.length > 0 ? (
        <table className="a4d-table">
          <thead>
            <tr>
              <th className="a4d-num" style={{ width: "20pt" }}>
                #
              </th>
              {showCustomerCol && <th>Customer</th>}
              <th>Product &amp; Code</th>
              <th>Last Invoice</th>
              <th className="a4d-num">Qty</th>
              {showPrices && <th className="a4d-num">List Price</th>}
              <th className="a4d-num a4d-th-disc">Last Disc. %</th>
              {showPrices && <th className="a4d-num a4d-th-disc">Off / Unit</th>}
              <th className="a4d-num a4d-th-net">Net Rate</th>
              {showPrices && <th className="a4d-num">Disc. Saved</th>}
              {showPrices && <th className="a4d-num">Line Total</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, idx) => {
              const firstOfParty = !isSingleCustomer && grouped && (idx === 0 || rows[idx - 1].partyCode !== r.partyCode);
              const hasDisc = Math.abs(r.discPerUnit) >= 0.005;
              const over = isOver(r);
              const band = discBand(r.discPct, hasDisc, over);
              const barPct = hasDisc ? Math.max(8, Math.min(100, Math.round((r.discPct / 50) * 100))) : 0;
              const gStats = firstOfParty ? groupStats.get(r.partyCode) : undefined;

              return (
                <Fragment key={`${r.partyCode}-${r.itemCode}`}>
                  {firstOfParty && (
                    <tr className="a4d-group-row">
                      <td colSpan={totalCols}>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="inline-grid h-4 w-4 place-items-center rounded bg-[#1f6b47] text-[6.2pt] font-extrabold text-white">
                              {initials(r.party)}
                            </span>
                            <span className="font-display text-[8.8pt] font-extrabold text-[#132528]">{r.party}</span>
                          </div>
                          {gStats && (
                            <div className="tnum flex items-center gap-3 text-[7.2pt] text-[#3a4740]">
                              <span data-public>
                                <strong>{int(gStats.count)}</strong> product{gStats.count === 1 ? "" : "s"}
                              </span>
                              <span data-sensitive>
                                Disc: <strong className="text-[#8a4a06]">{money(gStats.disc)}</strong>
                              </span>
                              <span data-sensitive>
                                Net: <strong className="text-[#15523a]">{money(gStats.net)}</strong>
                              </span>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                  <tr data-over={over ? "true" : undefined}>
                    <td data-public className="a4d-num text-[#68756d]">
                      {idx + 1}
                    </td>
                    {showCustomerCol && (
                      <td className="max-w-[95pt] font-semibold text-[#132528]">{r.party}</td>
                    )}
                    <td>
                      <div className="font-semibold text-[#132528]">{r.item}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[6.8pt] text-[#5f6c64]">
                        {r.alias && <span className="font-mono font-semibold text-[#3a4740]">{r.alias}</span>}
                        {r.times > 1 && (
                          <span data-public>
                            Bought {int(r.times)}× ({qty(r.totalQty)} {r.unit ?? ""})
                          </span>
                        )}
                      </div>
                    </td>
                    <td data-public className="whitespace-nowrap">
                      <div className="font-mono text-[7.4pt] font-bold text-[#15523a]">{r.vchNo}</div>
                      <div className="text-[6.8pt] text-[#5f6c64]">{date(r.date)}</div>
                    </td>
                    <td data-public className="a4d-num">
                      <span className="font-semibold">{qty(r.qty)}</span>
                      {r.unit && <span className="ml-0.5 text-[6.8pt] text-[#5f6c64]">{r.unit}</span>}
                    </td>
                    {showPrices && (
                      <td data-sensitive className="a4d-num text-[#3a4740]">
                        {money(r.listPrice)}
                      </td>
                    )}
                    <td className="a4d-num a4d-col-disc">
                      <span data-sensitive className="a4d-disc-pill" data-band={band}>
                        {hasDisc ? pctExact(r.discPct) : "0%"}
                      </span>
                      {hasDisc && (
                        <div className="a4d-disc-bar" aria-hidden>
                          <div className="a4d-disc-bar-fill" data-over={over ? "true" : undefined} style={{ width: `${barPct}%` }} />
                        </div>
                      )}
                      {over && r.discLimit !== null && (
                        <div className="mt-0.5 text-[6.1pt] font-extrabold uppercase tracking-tight text-[#b42318]">
                          Over {pct(r.discLimit)} cap
                        </div>
                      )}
                    </td>
                    {showPrices && (
                      <td data-sensitive className="a4d-num a4d-col-disc font-semibold text-[#8a4a06]">
                        {hasDisc ? money(r.discPerUnit) : "–"}
                      </td>
                    )}
                    <td data-sensitive className="a4d-num a4d-col-net">
                      <div>{money(r.rate)}</div>
                      {r.unit && <div className="text-[6.3pt] font-medium text-[#2c6b4d]">/{r.unit}</div>}
                    </td>
                    {showPrices && (
                      <td data-sensitive className="a4d-num font-semibold text-[#8a4a06]">
                        {hasDisc ? money(r.discAmount) : "–"}
                      </td>
                    )}
                    {showPrices && (
                      <td data-sensitive className="a4d-num font-bold text-[#132528]">
                        {money(r.amount)}
                      </td>
                    )}
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={(showCustomerCol ? 4 : 3) + 1} data-public>
                Grand Total ({int(rows.length)} product{rows.length === 1 ? "" : "s"}
                {rows.length < total ? ` of ${int(total)}` : ""})
              </td>
              {showPrices && (
                <td data-sensitive className="a4d-num">
                  {money(sheetListTotal)}
                </td>
              )}
              <td data-sensitive className="a4d-num text-[#8a4a06]">
                {pct(sheetAvgPct)} avg
              </td>
              {showPrices && <td />}
              <td />
              {showPrices && (
                <td data-sensitive className="a4d-num text-[#8a4a06]">
                  {money(sheetDiscTotal)}
                </td>
              )}
              {showPrices && (
                <td data-sensitive className="a4d-num text-[#15523a]">
                  {money(sheetNetTotal)}
                </td>
              )}
            </tr>
          </tfoot>
        </table>
      ) : (
        <div className="rounded-lg border border-dashed border-[#c7d3c9] bg-[#fafcfa] px-6 py-10 text-center text-[9pt] text-[#5f6c64]">
          No product discount lines match the selected customer and period filters.
        </div>
      )}

      {rows.length < total && (
        <p className="mt-2 rounded border border-[#f1ce9f] bg-[#fff9f0] px-2.5 py-1.5 text-[7.2pt] text-[#8a4a06]">
          Note: Showing the first <strong>{int(rows.length)}</strong> of <strong>{int(total)}</strong> matching product lines. Select a particular customer or narrow the date range to print every line on A4.
        </p>
      )}

      {/* ==================== 5. LEGEND, SIGN-OFF & PRINT FOOTER ==================== */}
      {showSignoff && (
        <div className="a4d-signoff">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[6.8pt] text-[#536159]">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-bold text-[#17201b]">Discount key:</span>
              <span>
                <span className="a4d-disc-pill" data-band="light">
                  &lt;10%
                </span>{" "}
                Standard
              </span>
              <span>
                <span className="a4d-disc-pill" data-band="medium">
                  10–25%
                </span>{" "}
                Elevated
              </span>
              <span>
                <span className="a4d-disc-pill" data-band="strong">
                  25%+
                </span>{" "}
                Deep
              </span>
              <span>
                <span className="a4d-disc-pill" data-band="over">
                  Over cap
                </span>{" "}
                Exceeds limit
              </span>
            </div>
            <div>Last given discount per product within {date(from)} – {date(to)}</div>
          </div>

          <div className="a4d-sig-grid">
            <div>
              <div className="h-5" />
              <div className="a4d-sig-line">
                <div className="font-bold text-[#17201b]">Prepared By</div>
                <div>{preparedBy}</div>
              </div>
            </div>
            <div>
              <div className="h-5" />
              <div className="a4d-sig-line">
                <div className="font-bold text-[#17201b]">Verified / Approved By</div>
                <div>Manager / Accounts</div>
              </div>
            </div>
            <div>
              <div className="h-5" />
              <div className="a4d-sig-line">
                <div className="font-bold text-[#17201b]">Customer Acknowledgement</div>
                <div className="truncate">{selectedCustomer ? selectedCustomer.name : "Customer / Dealer Representative"}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#dde4de] pt-2 text-[6.8pt] text-[#5f6c64]">
        <span>{brand.printFooter || `${brand.company} · Internal Discount Reference Sheet`}</span>
        <span data-public className="tnum">
          Generated via {brand.system || "Back Office"} · {printedAt || date(to)}
        </span>
      </div>
    </article>
  );
}
