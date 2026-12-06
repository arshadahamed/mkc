import Link from "next/link";
import { ArrowUpRight, Banknote, ChevronRight, Clock, CreditCard, Landmark, ReceiptText, RotateCcw, Split } from "lucide-react";
import type { SalesSummary, VoucherRow } from "@/lib/queries/vouchers";
import type { SearchParams } from "@/lib/queries/common";
import type { SortDir } from "@/lib/sort";
import { date, int, money } from "@/lib/format";
import { DesktopTable, NoCell, NoHead } from "./ui";
import { SortHeader } from "./sort";

type PayMode = "cash" | "card" | "cheque" | "credit" | "split";

function initials(name: string | null): string {
  if (!name?.trim()) return "WI";
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "WI"
  );
}

function cleanSeries(series: string | null): string {
  return series ? series.replace(/^\d{2}/, "").trim() : "";
}

function paymentInfo(r: VoucherRow): {
  cash: number;
  card: number;
  cheque: number;
  paid: number;
  credit: number;
  hasCredit: boolean;
  mode: PayMode;
  label: string;
} {
  const cash = Number(r.cash ?? 0);
  const card = Number(r.card ?? 0);
  const cheque = Number(r.cheque ?? 0);
  const paid = cash + card + cheque;
  const credit = r.amount - paid > 0.005 ? r.amount - paid : 0;
  const hasCredit = credit > 0.005;

  const tenders: ("cash" | "card" | "cheque")[] = [];
  if (cash > 0.005) tenders.push("cash");
  if (card > 0.005) tenders.push("card");
  if (cheque > 0.005) tenders.push("cheque");

  if (tenders.length === 0) {
    return { cash, card, cheque, paid, credit, hasCredit: true, mode: "credit", label: "On account" };
  }
  if (hasCredit) {
    return { cash, card, cheque, paid, credit, hasCredit: true, mode: "credit", label: "Partial credit" };
  }
  if (tenders.length > 1) {
    const names = tenders.map((t) => (t === "cash" ? "Cash" : t === "card" ? "Card" : "Cheque"));
    return { cash, card, cheque, paid, credit, hasCredit: false, mode: "split", label: names.join(" + ") };
  }
  const single = tenders[0]!;
  return {
    cash,
    card,
    cheque,
    paid,
    credit,
    hasCredit: false,
    mode: single,
    label: single === "cash" ? "Cash" : single === "card" ? "Card" : "Cheque",
  };
}

function PayModeIcon({ mode }: { mode: PayMode }) {
  if (mode === "cash") return <Banknote size={11} aria-hidden />;
  if (mode === "card") return <CreditCard size={11} aria-hidden />;
  if (mode === "cheque") return <Landmark size={11} aria-hidden />;
  if (mode === "split") return <Split size={11} aria-hidden />;
  return <Clock size={11} aria-hidden />;
}

export function SalesInvoiceLedger({
  rows,
  start,
  summary,
  dealerSeriesNames,
  sorting,
  pageSize,
  resetHref,
  footerSlot,
}: {
  rows: VoucherRow[];
  start: number;
  summary: SalesSummary;
  dealerSeriesNames: Set<string>;
  sorting: { sort: { key: string; dir: SortDir }; base: string; sp: SearchParams };
  pageSize: number;
  resetHref: string;
  footerSlot?: React.ReactNode;
}) {
  const h = (k: string, label: React.ReactNode, dir: SortDir = "asc", className = "") => (
    <SortHeader key={k} label={label} k={k} dir={dir} className={className} {...sorting} />
  );

  const pageSubtotal = rows.reduce((s, r) => s + Number(r.amount ?? 0), 0);
  const pageMax = Math.max(1, ...rows.map((r) => Math.abs(Number(r.amount ?? 0))));
  const showingFrom = rows.length ? start + 1 : 0;
  const showingTo = start + rows.length;
  const isMultiPage = summary.count > pageSize;

  return (
    <section className="sls-ledger-card -mx-4 sm:mx-0">
      {/* Sculpted Register Header */}
      <div className="sls-ledger-head">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-brand/20 bg-brand-soft text-brand-strong">
            <ReceiptText size={16} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-sm font-bold tracking-tight text-ink sm:text-[0.95rem]">Invoice register</h2>
            <p data-public className="text-xs text-ink-3">
              {rows.length > 0 ? (
                <>
                  Showing <span className="tnum font-semibold text-ink-2">{int(showingFrom)}–{int(showingTo)}</span> of{" "}
                  <span className="tnum font-semibold text-ink-2">{int(summary.count)}</span> matching bill{summary.count === 1 ? "" : "s"}
                </>
              ) : (
                "No matching invoices in this view"
              )}
            </p>
          </div>
        </div>

        {summary.count > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {isMultiPage && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-canvas px-2.5 py-1 text-ink-3">
                This page
                <span data-sensitive className="tnum font-semibold text-ink">
                  {money(pageSubtotal)}
                </span>
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/25 bg-brand-soft px-2.5 py-1 text-brand-strong">
              Filtered total
              <span data-sensitive className="tnum font-bold">
                {money(summary.amount)}
              </span>
            </span>
          </div>
        )}
      </div>

      {!rows.length ? (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <span className="mb-3 grid h-12 w-12 place-items-center rounded-2xl border border-rule bg-sunken text-ink-3">
            <ReceiptText size={22} aria-hidden />
          </span>
          <p className="font-display text-base font-semibold text-ink">No sales invoices match these filters</p>
          <p className="mt-1 max-w-md text-sm text-ink-3">
            Widen the period dates above, switch payment mode back to All, or clear your search query.
          </p>
          <Link
            href={resetHref}
            className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg border border-rule bg-surface px-3.5 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
          >
            <RotateCcw size={13} aria-hidden />
            Reset invoice filters
          </Link>
        </div>
      ) : (
        <>
          {/* Desktop Sculpted Ledger Table */}
          <DesktopTable at="lg">
            <table className="ledger sls-table">
              <thead>
                <tr>
                  <NoHead />
                  {h("date", "Date", "desc")}
                  {h("number", "Bill No.", "asc")}
                  {h("party", "Customer", "asc")}
                  {h("series", "Counter", "asc")}
                  {h("lines", "Lines", "desc", "num")}
                  {h("cash", "Cash", "desc", "num")}
                  {h("card", "Card", "desc", "num")}
                  {h("cheque", "Cheque", "desc", "num")}
                  {h("amount", "Bill Amount", "desc", "num")}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => {
                  const p = paymentInfo(r);
                  const counterName = cleanSeries(r.series);
                  const isDealer = Boolean(r.series && dealerSeriesNames.has(r.series));
                  const magPct = Math.max(8, Math.min(100, Math.round((Math.abs(Number(r.amount ?? 0)) / pageMax) * 100)));

                  return (
                    <tr key={r.vchCode} data-credit={p.hasCredit ? "true" : undefined}>
                      <NoCell n={start + idx + 1} />
                      <td data-public className="whitespace-nowrap text-ink-2">
                        {date(r.date)}
                      </td>
                      <td data-public className="whitespace-nowrap">
                        <Link
                          href={`/sales/${r.vchCode}`}
                          className="sls-bill-pill group"
                          data-credit={p.hasCredit ? "true" : undefined}
                        >
                          <span>{r.vchNo || `#${r.vchCode}`}</span>
                          <ArrowUpRight size={12} className="opacity-50 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100" aria-hidden />
                        </Link>
                      </td>
                      <td className="max-w-[19rem]">
                        <div className="flex items-center gap-2.5">
                          <span className="sls-avatar" aria-hidden>
                            {initials(r.party)}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate font-medium text-ink">
                              {r.partyCode ? (
                                <Link href={`/accounts/${r.partyCode}`} className="text-ink hover:text-brand-strong">
                                  {r.party || "Walk-in customer"}
                                </Link>
                              ) : (
                                r.party || "Walk-in customer"
                              )}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5">
                              <span className="sls-pay-badge" data-mode={p.mode}>
                                <PayModeIcon mode={p.mode} />
                                {p.label}
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        {counterName ? (
                          <span className="sls-series-chip" data-dealer={isDealer ? "true" : undefined}>
                            {counterName}
                          </span>
                        ) : (
                          <span className="text-ink-3/50">—</span>
                        )}
                      </td>
                      <td data-public className="num">
                        <span className="inline-flex min-w-7 items-center justify-center rounded-md bg-sunken px-1.5 py-0.5 text-xs font-semibold text-ink-2">
                          {int(r.lines)}
                        </span>
                      </td>
                      <td data-sensitive className={`num ${p.cash > 0.005 ? "font-medium text-brand-strong" : "text-ink-3/35"}`}>
                        {p.cash > 0.005 ? money(p.cash) : "·"}
                      </td>
                      <td data-sensitive className={`num ${p.card > 0.005 ? "font-medium text-credit" : "text-ink-3/35"}`}>
                        {p.card > 0.005 ? money(p.card) : "·"}
                      </td>
                      <td data-sensitive className={`num ${p.cheque > 0.005 ? "font-medium text-ink" : "text-ink-3/35"}`}>
                        {p.cheque > 0.005 ? money(p.cheque) : "·"}
                      </td>
                      <td className="num">
                        <div data-sensitive className="font-display text-[0.9rem] font-bold text-ink">
                          {money(r.amount)}
                        </div>
                        <div className="sls-mag-bar" aria-hidden>
                          <div className="sls-mag-fill" data-credit={p.hasCredit ? "true" : undefined} style={{ width: `${magPct}%` }} />
                        </div>
                        {p.hasCredit && p.paid > 0.005 && (
                          <div data-sensitive className="mt-0.5 text-[0.68rem] font-semibold text-coconut-ink">
                            {money(p.credit)} credit
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={6} data-public className="text-ink-2">
                    {int(summary.count)} sales invoice{summary.count === 1 ? "" : "s"} in filtered period
                  </td>
                  <td data-sensitive className="num text-brand-strong">
                    {summary.cashAmount > 0.005 ? money(summary.cashAmount) : "·"}
                  </td>
                  <td data-sensitive className="num text-credit">
                    {summary.cardAmount > 0.005 ? money(summary.cardAmount) : "·"}
                  </td>
                  <td data-sensitive className="num text-ink-2">
                    {summary.chequeAmount > 0.005 ? money(summary.chequeAmount) : "·"}
                  </td>
                  <td className="num">
                    <div data-sensitive className="font-display text-sm font-bold text-ink">
                      {money(summary.amount)}
                    </div>
                    {summary.creditAmount > 0.005 && (
                      <div data-sensitive className="text-[0.68rem] font-semibold text-coconut-ink">
                        {money(summary.creditAmount)} on account
                      </div>
                    )}
                  </td>
                </tr>
              </tfoot>
            </table>
          </DesktopTable>

          {/* Mobile & Tablet Receipt Ticket Cards */}
          <div className="print-hide lg:hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-sunken/55 px-4 py-2 text-xs">
              <span data-public className="font-medium text-ink-2">
                {int(summary.count)} bill{summary.count === 1 ? "" : "s"}
              </span>
              <span data-sensitive className="tnum font-semibold text-ink">
                Total {money(summary.amount)}
              </span>
            </div>
            <ul className="space-y-2.5 p-3">
              {rows.map((r) => {
                const p = paymentInfo(r);
                const counterName = cleanSeries(r.series);
                const isDealer = Boolean(r.series && dealerSeriesNames.has(r.series));

                return (
                  <li key={r.vchCode}>
                    <Link href={`/sales/${r.vchCode}`} className="sls-mobile-card" data-mode={p.mode}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              data-public
                              className="inline-flex items-center rounded border border-rule bg-canvas px-1.5 py-0.5 font-mono text-[0.72rem] font-bold text-brand-strong"
                            >
                              {r.vchNo || `#${r.vchCode}`}
                            </span>
                            {counterName && (
                              <span className="sls-series-chip" data-dealer={isDealer ? "true" : undefined}>
                                {counterName}
                              </span>
                            )}
                            <span data-public className="text-xs text-ink-3">
                              {date(r.date)}
                            </span>
                          </div>
                          <div className="mt-1.5 truncate font-display text-[0.95rem] font-bold text-ink">
                            {r.party || "Walk-in customer"}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5 text-right">
                          <div>
                            <div data-sensitive className="tnum font-display text-base font-bold leading-tight text-ink">
                              {money(r.amount)}
                            </div>
                            <div className="mt-1 flex justify-end">
                              <span className="sls-pay-badge" data-mode={p.mode}>
                                <PayModeIcon mode={p.mode} />
                                {p.label}
                              </span>
                            </div>
                          </div>
                          <ChevronRight size={16} className="text-ink-3/55" aria-hidden />
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-rule pt-2 text-xs text-ink-3">
                        <span data-public>
                          {int(r.lines)} line{r.lines === 1 ? "" : "s"}
                        </span>
                        <div data-sensitive className="flex flex-wrap items-center gap-2.5 tnum">
                          {p.cash > 0.005 && (
                            <span className="text-brand-strong">
                              Cash <strong className="font-semibold">{money(p.cash)}</strong>
                            </span>
                          )}
                          {p.card > 0.005 && (
                            <span className="text-credit">
                              Card <strong className="font-semibold">{money(p.card)}</strong>
                            </span>
                          )}
                          {p.cheque > 0.005 && (
                            <span className="text-ink-2">
                              Cheque <strong className="font-semibold">{money(p.cheque)}</strong>
                            </span>
                          )}
                          {p.hasCredit && (
                            <span className="text-coconut-ink">
                              Credit <strong className="font-semibold">{money(p.credit)}</strong>
                            </span>
                          )}
                        </div>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}

      {footerSlot}
    </section>
  );
}
