import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { Tip } from "@/components/tip";
import { date, money } from "@/lib/format";

/*
 * The three things people look for on the discount screens, styled so they stand out at a glance:
 * how much discount (orange, stronger as it grows; red when over the customer's limit), what the customer
 * actually paid (green), and when they last bought (date first, with how long ago, coloured by recency).
 * Colours are fixed steps with readable text on each; the labels and tooltips carry the meaning too.
 */

const pctText = (n: number) => `${n.toFixed(Math.abs(n % 1) < 0.005 ? 0 : 1)}%`;

/** Discount strength: 0 = light (under 10 %), 1 = medium (10–25 %), 2 = strong (25 % and over). */
export function discountBand(pct: number): 0 | 1 | 2 {
  return pct >= 25 ? 2 : pct >= 10 ? 1 : 0;
}

const BAND = [
  "bg-coconut-soft text-coconut-ink ring-coconut/25",
  "bg-[#f6c48d] text-[#5c3003] ring-[#d9770f]/30 dark:bg-[#5c3208] dark:text-[#ffd8a8] dark:ring-[#f0952f]/35",
  "bg-[#a85a09] text-white ring-[#6f3a04]/30 dark:bg-[#9c4c05] dark:text-white dark:ring-[#f0952f]/40",
] as const;

/** Classes for a discount label without a tooltip (phone rows, where the whole row is a link). */
export function discountTone(pct: number, over: boolean): string {
  return over ? "bg-danger text-white" : BAND[discountBand(pct)].replace(/ring-\S+/g, "");
}

export function DiscountBadge({
  pct,
  perUnit,
  listPrice,
  rate,
  unit,
  limit,
  over,
}: {
  pct: number;
  perUnit: number;
  listPrice: number;
  rate: number;
  unit?: string | null;
  limit: number | null;
  over: boolean;
}) {
  if (Math.abs(perUnit) < 0.005) return <span className="text-xs text-ink-3">no discount</span>;
  const band = discountBand(pct);
  const tone = over ? "bg-danger text-white ring-danger/30" : BAND[band];
  return (
    <Tip
      text={
        <>
          List {money(listPrice)} − {money(perUnit)} off per {unit || "unit"} = <b>{money(rate)}</b> paid.
          {limit !== null && (
            <>
              <br />
              {over ? `Over this customer's ${pctText(limit)} limit.` : `Within the ${pctText(limit)} limit.`}
            </>
          )}
        </>
      }
    >
      <span tabIndex={0} className={`tnum inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[0.8125rem] font-bold ring-1 ring-inset ${tone}`}>
        {over && <TriangleAlert size={12} aria-hidden />}
        {pctText(pct)}
      </span>
    </Tip>
  );
}

/** What the customer paid per unit after the discount. */
export function NetPrice({ rate, unit, listPrice }: { rate: number; unit?: string | null; listPrice?: number }) {
  const saved = listPrice && listPrice > 0 ? listPrice - rate : 0;
  return (
    <Tip text={saved > 0.004 ? `Paid ${money(rate)} per ${unit || "unit"}: ${money(saved)} below the list price.` : `Paid ${money(rate)} per ${unit || "unit"}, the full list price.`}>
      <span tabIndex={0} className="tnum inline-flex flex-col items-end rounded-md bg-brand-soft px-2 py-0.5 text-[0.875rem] font-bold leading-tight text-brand-strong ring-1 ring-inset ring-brand/15">
        {money(rate)}
        {unit && <span className="text-xs font-medium text-brand-strong/70">per {unit}</span>}
      </span>
    </Tip>
  );
}

// Module level, so the clock isn't read while a component renders.
function daysAgo(d: Date | string | null): number | null {
  if (!d) return null;
  const t = new Date(d).getTime();
  return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / 86_400_000)) : null;
}

const agoText = (n: number) => (n === 0 ? "today" : n === 1 ? "yesterday" : n < 60 ? `${n} days ago` : n < 730 ? `${Math.round(n / 30)} months ago` : `${Math.round(n / 365)} years ago`);

/** Last invoice: the date (what people scan for), how long ago, and the bill number. */
export function InvoiceDate({ when, vchNo, vchCode, canOpen = true }: { when: Date | string; vchNo: string; vchCode: number; canOpen?: boolean }) {
  const n = daysAgo(when);
  const tone = n === null ? "bg-sunken text-ink-3" : n <= 30 ? "bg-brand-soft text-brand-strong" : n <= 90 ? "bg-coconut-soft text-coconut-ink" : "bg-sunken text-ink-3";
  return (
    <div className="flex flex-col gap-0.5">
      <Tip text={`Bill ${vchNo} on ${date(when as Date)}${n !== null ? `, ${agoText(n)}` : ""}.`}>
        <span tabIndex={0} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-[0.875rem] font-semibold text-ink">{date(when as Date)}</span>
          {n !== null && <span className={`rounded px-1.5 py-px text-xs font-semibold ${tone}`}>{n === 0 ? "today" : `${n} d`}</span>}
        </span>
      </Tip>
      {canOpen ? (
        <Link href={`/sales/${vchCode}`} className="w-fit text-xs text-ink-3 hover:text-brand-strong hover:underline">
          {vchNo}
        </Link>
      ) : (
        <span className="text-xs text-ink-3">{vchNo}</span>
      )}
    </div>
  );
}

/** Key for the colours above the table. */
export function DiscountLegend({ limits }: { limits: boolean }) {
  const swatch = "inline-block h-3 w-5 rounded-sm ring-1 ring-inset";
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-3">
      <span className="font-medium text-ink-2">Discount</span>
      <span className="inline-flex items-center gap-1.5">
        <span className={`${swatch} ${BAND[0]}`} /> under 10%
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className={`${swatch} ${BAND[1]}`} /> 10–25%
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className={`${swatch} ${BAND[2]}`} /> 25% and more
      </span>
      {limits && (
        <span className="inline-flex items-center gap-1.5">
          <span className={`${swatch} bg-danger ring-danger/30`} /> over the limit
        </span>
      )}
      <span className="inline-flex items-center gap-1.5">
        <span className={`${swatch} bg-brand-soft ring-brand/15`} /> net price paid
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="rounded bg-brand-soft px-1 text-xs font-semibold text-brand-strong">12 d</span>/
        <span className="rounded bg-coconut-soft px-1 text-xs font-semibold text-coconut-ink">45 d</span>/
        <span className="rounded bg-sunken px-1 text-xs font-semibold text-ink-3">120 d</span> since the last invoice
      </span>
    </div>
  );
}
