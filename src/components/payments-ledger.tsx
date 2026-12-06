import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  ChevronRight,
  FileCheck2,
  Landmark,
  RotateCcw,
  Wallet,
} from "lucide-react";
import { GROUP, VCH } from "@/lib/busy";
import type { PaymentRow, PaymentsSummary } from "@/lib/queries/payments";
import type { SearchParams } from "@/lib/queries/common";
import type { SortDir } from "@/lib/sort";
import { date, int, money } from "@/lib/format";
import { DesktopTable, NoCell, NoHead } from "./ui";
import { SortHeader } from "./sort";

function initials(name: string | null): string {
  if (!name?.trim()) return "AC";
  return (
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "AC"
  );
}

function isCashChannel(groupCode: number | null, accountName: string | null): boolean {
  if (groupCode === GROUP.CASH_IN_HAND) return true;
  if (groupCode === GROUP.BANK_ACCOUNTS) return false;
  return Boolean(accountName && /cash/i.test(accountName));
}

export function PaymentsLedger({
  rows,
  start,
  summary,
  sorting,
  pageSize,
  resetHref,
  footerSlot,
}: {
  rows: PaymentRow[];
  start: number;
  summary: PaymentsSummary;
  sorting: { sort: { key: string; dir: SortDir }; base: string; sp: SearchParams };
  pageSize: number;
  resetHref: string;
  footerSlot?: React.ReactNode;
}) {
  const h = (k: string, label: React.ReactNode, dir: SortDir = "asc", className = "") => (
    <SortHeader key={k} label={label} k={k} dir={dir} className={className} {...sorting} />
  );

  const pageVolume = rows.reduce((s, r) => s + Math.abs(Number(r.amount ?? 0)), 0);
  const pageMax = Math.max(1, ...rows.map((r) => Math.abs(Number(r.amount ?? 0))));
  const showingFrom = rows.length ? start + 1 : 0;
  const showingTo = start + rows.length;
  const isMultiPage = summary.count > pageSize;
  const netCashflow = summary.receiptAmount - summary.paymentAmount;

  return (
    <section className="pmt-ledger-card -mx-4 sm:mx-0">
      {/* Sculpted Treasury Ledger Header */}
      <div className="pmt-ledger-head">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-brand/20 bg-brand-soft text-brand-strong">
            <Wallet size={16} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-sm font-bold tracking-tight text-ink sm:text-[0.95rem]">
              Payments &amp; receipts register
            </h2>
            <p data-public className="text-xs text-ink-3">
              {rows.length > 0 ? (
                <>
                  Showing <span className="tnum font-semibold text-ink-2">{int(showingFrom)}–{int(showingTo)}</span> of{" "}
                  <span className="tnum font-semibold text-ink-2">{int(summary.count)}</span> matching entr
                  {summary.count === 1 ? "y" : "ies"}
                </>
              ) : (
                "No matching vouchers in this view"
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
                  {money(pageVolume)}
                </span>
              </span>
            )}
            {summary.receiptAmount > 0.005 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-brand/25 bg-brand-soft px-2.5 py-1 text-brand-strong">
                <ArrowDownLeft size={12} aria-hidden />
                In
                <span data-sensitive className="tnum font-bold">
                  {money(summary.receiptAmount)}
                </span>
              </span>
            )}
            {summary.paymentAmount > 0.005 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-coconut/30 bg-coconut-soft px-2.5 py-1 text-coconut-ink">
                <ArrowUpRight size={12} aria-hidden />
                Out
                <span data-sensitive className="tnum font-bold">
                  {money(summary.paymentAmount)}
                </span>
              </span>
            )}
          </div>
        )}
      </div>

      {!rows.length ? (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <span className="mb-3 grid h-12 w-12 place-items-center rounded-2xl border border-rule bg-sunken text-ink-3">
            <Wallet size={22} aria-hidden />
          </span>
          <p className="font-display text-base font-semibold text-ink">No payments or receipts match these filters</p>
          <p className="mt-1 max-w-md text-sm text-ink-3">
            Widen the date period above, switch flow type back to All entries, or clear your account, party, or search filter.
          </p>
          <Link
            href={resetHref}
            className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg border border-rule bg-surface px-3.5 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
          >
            <RotateCcw size={13} aria-hidden />
            Reset filters
          </Link>
        </div>
      ) : (
        <>
          {/* Desktop Sculpted Treasury Table */}
          <DesktopTable at="lg">
            <table className="ledger pmt-table">
              <thead>
                <tr>
                  <NoHead />
                  {h("date", "Date", "desc")}
                  {h("type", "Type", "asc")}
                  {h("number", "Voucher No.", "asc")}
                  {h("party", "Party", "asc")}
                  {h("account", "Cash / Bank", "asc")}
                  <th>Ref &amp; Narration</th>
                  {h("amount", "Amount", "desc", "num")}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => {
                  const isReceipt = r.vchType === VCH.RECEIPT;
                  const flow: "in" | "out" = isReceipt ? "in" : "out";
                  const cashKind: "cash" | "bank" = isCashChannel(r.accountGroupCode, r.accountName) ? "cash" : "bank";
                  const magPct = Math.max(8, Math.min(100, Math.round((Math.abs(Number(r.amount ?? 0)) / pageMax) * 100)));

                  return (
                    <tr key={r.vchCode} data-flow={flow}>
                      <NoCell n={start + idx + 1} />
                      <td data-public className="whitespace-nowrap text-ink-2">
                        {date(r.date)}
                      </td>
                      <td className="whitespace-nowrap">
                        <span className="pmt-dir-badge" data-flow={flow}>
                          {isReceipt ? <ArrowDownLeft size={12} aria-hidden /> : <ArrowUpRight size={12} aria-hidden />}
                          {isReceipt ? "Receipt" : "Payment"}
                        </span>
                      </td>
                      <td data-public className="whitespace-nowrap">
                        <Link href={`/payments/${r.vchCode}`} className="pmt-vch-pill group" data-flow={flow}>
                          <span>{r.vchNo || `#${r.vchCode}`}</span>
                          <ArrowUpRight
                            size={12}
                            className="opacity-50 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-100"
                            aria-hidden
                          />
                        </Link>
                      </td>
                      <td className="max-w-[18.5rem]">
                        <div className="flex items-center gap-2.5">
                          <span className="pmt-avatar" data-flow={flow} aria-hidden>
                            {initials(r.partyName)}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-medium text-ink">
                                {r.partyCode ? (
                                  <Link href={`/accounts/${r.partyCode}`} className="text-ink hover:text-brand-strong">
                                    {r.partyName || "Direct entry"}
                                  </Link>
                                ) : (
                                  r.partyName || "Direct entry"
                                )}
                              </span>
                              {r.partyLines > 1 && (
                                <span
                                  data-public
                                  className="shrink-0 rounded-full bg-sunken px-1.5 py-0.5 text-[0.65rem] font-semibold text-ink-3"
                                  title={`${r.partyLines} party ledger lines in this voucher`}
                                >
                                  +{r.partyLines - 1}
                                </span>
                              )}
                            </div>
                            {r.partyGroup && <div className="truncate text-[0.72rem] text-ink-3">{r.partyGroup}</div>}
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap">
                        {r.accountName ? (
                          r.accountCode ? (
                            <Link href={`/accounts/${r.accountCode}`} className="pmt-channel-chip max-w-[13rem]" data-kind={cashKind}>
                              {cashKind === "cash" ? <Banknote size={12} className="shrink-0" aria-hidden /> : <Landmark size={12} className="shrink-0" aria-hidden />}
                              <span className="truncate">{r.accountName}</span>
                            </Link>
                          ) : (
                            <span className="pmt-channel-chip max-w-[13rem]" data-kind={cashKind}>
                              {cashKind === "cash" ? <Banknote size={12} className="shrink-0" aria-hidden /> : <Landmark size={12} className="shrink-0" aria-hidden />}
                              <span className="truncate">{r.accountName}</span>
                            </span>
                          )
                        ) : (
                          <span className="text-ink-3/50">—</span>
                        )}
                      </td>
                      <td className="max-w-[16rem]">
                        {r.billRef || r.narration ? (
                          <div className="flex flex-col gap-1">
                            {r.billRef && (
                              <div className="flex items-center gap-1">
                                <span data-public className="pmt-ref-chip">
                                  <FileCheck2 size={11} aria-hidden />
                                  {r.billRef}
                                </span>
                                {r.refCount > 1 && (
                                  <span data-public className="text-[0.68rem] font-semibold text-ink-3">
                                    +{r.refCount - 1}
                                  </span>
                                )}
                              </div>
                            )}
                            {r.narration && (
                              <div className="truncate text-xs text-ink-3" title={r.narration}>
                                {r.narration}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-ink-3/45">—</span>
                        )}
                      </td>
                      <td className="num">
                        <div
                          data-sensitive
                          className={`font-display text-[0.92rem] font-bold ${
                            isReceipt ? "text-brand-strong" : "text-coconut-ink"
                          }`}
                        >
                          {isReceipt ? "+" : "−"}
                          {money(r.amount)}
                        </div>
                        <div className="pmt-mag-bar" aria-hidden>
                          <div className="pmt-mag-fill" data-flow={flow} style={{ width: `${magPct}%` }} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={5} data-public className="text-ink-2">
                    {int(summary.count)} entr{summary.count === 1 ? "y" : "ies"} in filtered period
                    {" · "}
                    <span className="text-brand-strong">{int(summary.receiptCount)} receipt{summary.receiptCount === 1 ? "" : "s"}</span>
                    {" · "}
                    <span className="text-coconut-ink">{int(summary.paymentCount)} payment{summary.paymentCount === 1 ? "" : "s"}</span>
                  </td>
                  <td colSpan={2} className="text-right text-xs font-medium text-ink-3">
                    <span data-sensitive className="tnum">
                      Cash {money(summary.cashAmount)} · Bank/Chq {money(summary.bankAmount)}
                    </span>
                  </td>
                  <td className="num">
                    <div
                      data-sensitive
                      className={`font-display text-sm font-bold ${
                        netCashflow >= 0 ? "text-brand-strong" : "text-coconut-ink"
                      }`}
                    >
                      {netCashflow >= 0 ? "+" : "−"}
                      {money(Math.abs(netCashflow))}
                    </div>
                    <div className="text-[0.68rem] font-semibold text-ink-3">Net cashflow</div>
                  </td>
                </tr>
              </tfoot>
            </table>
          </DesktopTable>

          {/* Mobile & Tablet Treasury Ticket Cards */}
          <div className="print-hide lg:hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-sunken/55 px-4 py-2 text-xs">
              <span data-public className="font-medium text-ink-2">
                {int(summary.count)} entr{summary.count === 1 ? "y" : "ies"}
              </span>
              <span
                data-sensitive
                className={`tnum font-semibold ${netCashflow >= 0 ? "text-brand-strong" : "text-coconut-ink"}`}
              >
                Net {netCashflow >= 0 ? "+" : "−"}
                {money(Math.abs(netCashflow))}
              </span>
            </div>
            <ul className="space-y-2.5 p-3">
              {rows.map((r) => {
                const isReceipt = r.vchType === VCH.RECEIPT;
                const flow: "in" | "out" = isReceipt ? "in" : "out";
                const cashKind: "cash" | "bank" = isCashChannel(r.accountGroupCode, r.accountName) ? "cash" : "bank";

                return (
                  <li key={r.vchCode}>
                    <Link href={`/payments/${r.vchCode}`} className="pmt-mobile-card" data-flow={flow}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="pmt-dir-badge" data-flow={flow}>
                              {isReceipt ? <ArrowDownLeft size={11} aria-hidden /> : <ArrowUpRight size={11} aria-hidden />}
                              {isReceipt ? "Receipt" : "Payment"}
                            </span>
                            <span
                              data-public
                              className="inline-flex items-center rounded border border-rule bg-canvas px-1.5 py-0.5 font-mono text-[0.72rem] font-bold text-ink"
                            >
                              {r.vchNo || `#${r.vchCode}`}
                            </span>
                            <span data-public className="text-xs text-ink-3">
                              {date(r.date)}
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <span className="truncate font-display text-[0.95rem] font-bold text-ink">
                              {r.partyName || "Direct entry"}
                            </span>
                            {r.partyLines > 1 && (
                              <span data-public className="shrink-0 rounded-full bg-sunken px-1.5 py-0.5 text-[0.65rem] font-semibold text-ink-3">
                                +{r.partyLines - 1}
                              </span>
                            )}
                          </div>
                          {r.partyGroup && <div className="truncate text-xs text-ink-3">{r.partyGroup}</div>}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5 text-right">
                          <div
                            data-sensitive
                            className={`tnum font-display text-base font-bold leading-tight ${
                              isReceipt ? "text-brand-strong" : "text-coconut-ink"
                            }`}
                          >
                            {isReceipt ? "+" : "−"}
                            {money(r.amount)}
                          </div>
                          <ChevronRight size={16} className="text-ink-3/55" aria-hidden />
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-rule pt-2 text-xs">
                        {r.accountName ? (
                          <span className="pmt-channel-chip max-w-full" data-kind={cashKind}>
                            {cashKind === "cash" ? <Banknote size={11} className="shrink-0" aria-hidden /> : <Landmark size={11} className="shrink-0" aria-hidden />}
                            <span className="truncate">{r.accountName}</span>
                          </span>
                        ) : (
                          <span className="text-ink-3">—</span>
                        )}

                        <div className="flex min-w-0 max-w-full items-center gap-1.5">
                          {r.billRef && (
                            <span data-public className="pmt-ref-chip max-w-full">
                              <FileCheck2 size={10} className="shrink-0" aria-hidden />
                              <span className="truncate">{r.billRef}</span>
                            </span>
                          )}
                          {r.narration && <span className="max-w-[11rem] truncate text-ink-3">{r.narration}</span>}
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
