"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  ArrowLeft,
  Check,
  Columns3,
  FileSpreadsheet,
  FileText,
  Printer,
  RectangleHorizontal,
  RectangleVertical,
  Rows3,
  Sparkles,
  Users,
} from "lucide-react";
import { DiscountsA4Sheet, type DiscountsA4SheetProps } from "./discounts-a4-sheet";

export interface PrintCustomerOption {
  code: number;
  name: string;
  town: string | null;
}

export function DiscountsPrintStudio({
  sheetProps,
  backHref,
  exportHref,
  customers,
  selectedParty,
  baseParams,
}: {
  sheetProps: Omit<DiscountsA4SheetProps, "orientation" | "density" | "showPrices" | "showSummary" | "showSignoff" | "showCropMarks">;
  backHref: string;
  exportHref: string;
  customers: PrintCustomerOption[];
  selectedParty: number;
  baseParams: Record<string, string>;
}) {
  const router = useRouter();
  const [orientation, setOrientation] = useState<"portrait" | "landscape">("portrait");
  const [density, setDensity] = useState<"standard" | "compact">(() => (sheetProps.rows.length > 26 ? "compact" : "standard"));
  const [showPrices, setShowPrices] = useState(true);
  const [showSummary, setShowSummary] = useState(true);
  const [showSignoff, setShowSignoff] = useState(true);

  const handleCustomerChange = (nextParty: string) => {
    const params = new URLSearchParams(baseParams);
    if (nextParty) params.set("party", nextParty);
    else params.delete("party");
    const qs = params.toString();
    router.push(qs ? `/reports/customer-discounts/print?${qs}` : "/reports/customer-discounts/print");
  };

  return (
    <div className="space-y-4">
      {/* Dynamic @page orientation override so Print Dialog matches Portrait/Landscape choice */}
      {orientation === "landscape" && (
        <style>{`@media print { @page { size: A4 landscape; margin: 10mm 10mm 11mm 10mm; } }`}</style>
      )}

      {/* ==================== NON-PRINTING MONSOON SLATE STUDIO CONTROL BAR ==================== */}
      <section aria-label="A4 print controls" className="a4d-studio-bar no-print p-4">
        <div className="a4d-studio-rim" aria-hidden />

        <div className="relative z-10 flex flex-col gap-3.5">
          {/* Top Row: Back + Title + Customer Quick Switch + Print CTA */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <Link
                href={backHref}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-3 text-xs font-semibold text-[#dbeee3] transition-colors hover:border-[#a9d986]/45 hover:bg-white/14 hover:text-white"
              >
                <ArrowLeft size={14} aria-hidden />
                <span>Back to Discounts</span>
              </Link>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[0.68rem] font-bold uppercase tracking-[0.09em] text-[#ffd07a]">
                  <Sparkles size={11} aria-hidden />
                  A4 Print Studio
                </div>
                <div className="truncate font-display text-sm font-bold text-white">
                  {sheetProps.selectedCustomer
                    ? `Last given discounts — ${sheetProps.selectedCustomer.name}`
                    : "Discounts, all customers — A4 Statement"}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={exportHref}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-white/15 bg-white/8 px-3 text-xs font-semibold text-[#dbeee3] transition-colors hover:border-[#a9d986]/45 hover:bg-white/14 hover:text-white"
              >
                <FileSpreadsheet size={14} className="text-[#a9d986]" aria-hidden />
                <span className="hidden sm:inline">CSV</span>
              </a>
              <button type="button" onClick={() => window.print()} className="a4d-print-cta cursor-pointer">
                <Printer size={15} aria-hidden />
                <span>Print A4 / Save PDF</span>
              </button>
            </div>
          </div>

          {/* Bottom Row: Customer Picker + Orientation + Density + Section Toggles */}
          <div className="flex flex-wrap items-center gap-2.5 border-t border-white/10 pt-3">
            {/* Particular Customer Quick Switch */}
            <label className="flex min-w-[min(100%,14rem)] flex-1 items-center gap-2 rounded-lg border border-white/14 bg-black/25 px-2.5 py-1 sm:max-w-xs">
              <Users size={14} className="shrink-0 text-[#a9d986]" aria-hidden />
              <span className="sr-only">Select particular customer</span>
              <select
                value={selectedParty ? String(selectedParty) : ""}
                onChange={(e) => handleCustomerChange(e.target.value)}
                className="h-7 w-full bg-transparent text-xs font-semibold text-white outline-none [&>option]:bg-[#142428] [&>option]:text-white"
              >
                <option value="">All customers (grouped register)</option>
                {customers.map((c) => (
                  <option key={c.code} value={String(c.code)}>
                    {c.name}
                    {c.town ? ` — ${c.town.replace(/[\s,]+$/, "")}` : ""}
                  </option>
                ))}
              </select>
            </label>

            {/* Portrait / Landscape */}
            <div className="a4d-ctrl-seg" role="group" aria-label="Paper orientation">
              <button
                type="button"
                onClick={() => setOrientation("portrait")}
                data-active={orientation === "portrait" ? "true" : undefined}
                className="a4d-ctrl-btn cursor-pointer"
              >
                <RectangleVertical size={13} aria-hidden />
                <span>A4 Portrait</span>
              </button>
              <button
                type="button"
                onClick={() => setOrientation("landscape")}
                data-active={orientation === "landscape" ? "true" : undefined}
                className="a4d-ctrl-btn cursor-pointer"
              >
                <RectangleHorizontal size={13} aria-hidden />
                <span>A4 Landscape</span>
              </button>
            </div>

            {/* Density */}
            <div className="a4d-ctrl-seg" role="group" aria-label="Row density">
              <button
                type="button"
                onClick={() => setDensity("standard")}
                data-active={density === "standard" ? "true" : undefined}
                className="a4d-ctrl-btn cursor-pointer"
              >
                <FileText size={13} aria-hidden />
                <span>Standard</span>
              </button>
              <button
                type="button"
                onClick={() => setDensity("compact")}
                data-active={density === "compact" ? "true" : undefined}
                className="a4d-ctrl-btn cursor-pointer"
              >
                <Rows3 size={13} aria-hidden />
                <span>Compact</span>
              </button>
            </div>

            {/* Visibility Toggles */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowPrices((v) => !v)}
                data-on={showPrices ? "true" : undefined}
                className="a4d-toggle-pill"
              >
                {showPrices ? <Check size={12} aria-hidden /> : <Columns3 size={12} aria-hidden />}
                <span>Prices &amp; totals</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSummary((v) => !v)}
                data-on={showSummary ? "true" : undefined}
                className="a4d-toggle-pill"
              >
                {showSummary ? <Check size={12} aria-hidden /> : <Columns3 size={12} aria-hidden />}
                <span>Customer dossier</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSignoff((v) => !v)}
                data-on={showSignoff ? "true" : undefined}
                className="a4d-toggle-pill"
              >
                {showSignoff ? <Check size={12} aria-hidden /> : <Columns3 size={12} aria-hidden />}
                <span>Sign-off lines</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ==================== TACTILE DRAFTING DESK WITH LIVE A4 SHEET ==================== */}
      <div className="a4d-desk">
        <DiscountsA4Sheet
          {...sheetProps}
          orientation={orientation}
          density={density}
          showPrices={showPrices}
          showSummary={showSummary}
          showSignoff={showSignoff}
          showCropMarks
        />
      </div>
    </div>
  );
}
