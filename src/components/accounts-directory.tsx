import Link from "next/link";
import { ArrowUpRight, BookOpen, ChevronRight, MapPin, Phone, RotateCcw } from "lucide-react";
import type { AccountRow, AccountsSummary } from "@/lib/queries/accounts";
import type { SearchParams } from "@/lib/queries/common";
import type { SortDir } from "@/lib/sort";
import { date, drCr, int, money } from "@/lib/format";
import { DesktopTable, DrCr, NoCell, NoHead } from "./ui";
import { SortHeader } from "./sort";

function balanceSide(val: number): "dr" | "cr" | "zero" {
  if (val <= -0.005) return "dr";
  if (val >= 0.005) return "cr";
  return "zero";
}

function initials(name: string): string {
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

export function AccountsDirectory({
  rows,
  start,
  total,
  summary,
  bookLabel,
  sorting,
  resetHref,
  footerSlot,
}: {
  rows: AccountRow[];
  start: number;
  total: number;
  summary: AccountsSummary;
  bookLabel: string;
  sorting: { sort: { key: string; dir: SortDir }; base: string; sp: SearchParams };
  resetHref: string;
  footerSlot?: React.ReactNode;
}) {
  const pageMaxBal = Math.max(1, ...rows.map((r) => Math.abs(Number(r.balance ?? 0))));
  const showingFrom = rows.length ? start + 1 : 0;
  const showingTo = start + rows.length;
  const netSide = balanceSide(summary.netBalance);

  return (
    <section className="acc-ledger-card -mx-4 sm:mx-0">
      {/* Sculpted Directory Header */}
      <div className="acc-ledger-head">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-brand/20 bg-brand-soft text-brand-strong">
            <BookOpen size={16} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-sm font-bold tracking-tight text-ink sm:text-[0.95rem]">{bookLabel}</h2>
            <p data-public className="text-xs text-ink-3">
              {rows.length > 0 ? (
                <>
                  Showing <span className="tnum font-semibold text-ink-2">{int(showingFrom)}–{int(showingTo)}</span> of{" "}
                  <span className="tnum font-semibold text-ink-2">{int(total)}</span> account{total === 1 ? "" : "s"}
                </>
              ) : (
                "No accounts match these filters"
              )}
            </p>
          </div>
        </div>

        {summary.count > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-canvas px-2.5 py-1 text-ink-3">
              Net balance
              <span data-sensitive className={`tnum font-bold ${netSide === "dr" ? "text-coconut-ink" : netSide === "cr" ? "text-credit" : "text-ink"}`}>
                {drCr(summary.netBalance)}
              </span>
            </span>
          </div>
        )}
      </div>

      {!rows.length ? (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <span className="mb-3 grid h-12 w-12 place-items-center rounded-2xl border border-rule bg-sunken text-ink-3">
            <BookOpen size={22} aria-hidden />
          </span>
          <p className="font-display text-base font-semibold text-ink">No accounts match these filters</p>
          <p className="mt-1 max-w-md text-sm text-ink-3">
            Switch to another account book above, pick &ldquo;Any balance&rdquo;, or clear your search term.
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
          {/* Desktop Double-Entry Ledger Table */}
          <DesktopTable at="lg">
            <table className="ledger acc-table">
              <thead>
                <tr>
                  <NoHead />
                  <SortHeader label="Account" k="name" {...sorting} />
                  <th>Contact</th>
                  <SortHeader label="Opening" k="opening" className="num" {...sorting} />
                  <SortHeader label="Debits" k="debit" dir="desc" className="num" {...sorting} />
                  <SortHeader label="Credits" k="credit" dir="desc" className="num" {...sorting} />
                  <SortHeader label="Balance" k="balance" className="num" {...sorting} />
                  <SortHeader label="Last entry" k="lastDate" dir="desc" {...sorting} />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => {
                  const side = balanceSide(r.balance);
                  const magPct =
                    side === "zero" ? 0 : Math.max(8, Math.min(100, Math.round((Math.abs(Number(r.balance ?? 0)) / pageMaxBal) * 100)));
                  const phone = r.mobile || r.telNo;

                  return (
                    <tr key={r.code} data-side={side}>
                      <NoCell n={start + idx + 1} />
                      <td className="max-w-[20rem]">
                        <div className="flex items-center gap-2.5">
                          <span className="acc-avatar" data-side={side} aria-hidden>
                            {initials(r.name)}
                          </span>
                          <div className="min-w-0">
                            <Link
                              href={`/accounts/${r.code}`}
                              className="group inline-flex max-w-full items-center gap-1 font-medium text-ink hover:text-brand-strong"
                            >
                              <span className="truncate">{r.name}</span>
                              <ArrowUpRight
                                size={12}
                                className="shrink-0 opacity-0 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:opacity-80"
                                aria-hidden
                              />
                            </Link>
                            {r.groupName && (
                              <div className="mt-0.5">
                                <span className="acc-group-chip">{r.groupName}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="max-w-[14rem] text-ink-2">
                        {phone || r.address ? (
                          <div className="space-y-0.5">
                            {phone && (
                              <div className="tnum flex items-center gap-1.5 text-xs font-medium text-ink-2">
                                <Phone size={11} className="shrink-0 text-ink-3" aria-hidden />
                                <span className="truncate">{phone}</span>
                              </div>
                            )}
                            {r.address && (
                              <div className="flex items-center gap-1.5 text-xs text-ink-3">
                                <MapPin size={11} className="shrink-0 text-ink-3/70" aria-hidden />
                                <span className="truncate">{r.address}</span>
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-ink-3/40">—</span>
                        )}
                      </td>
                      <td data-sensitive className="num text-ink-2">
                        <DrCr value={r.opening} />
                      </td>
                      <td data-sensitive className={`num ${r.debit > 0.005 ? "text-ink" : "text-ink-3/35"}`}>
                        {r.debit > 0.005 ? money(r.debit) : "·"}
                      </td>
                      <td data-sensitive className={`num ${r.credit > 0.005 ? "text-ink" : "text-ink-3/35"}`}>
                        {r.credit > 0.005 ? money(r.credit) : "·"}
                      </td>
                      <td className="num">
                        <div className="flex justify-end">
                          <span data-sensitive className="acc-bal-pill" data-side={side}>
                            {side === "zero" ? (
                              "0.00"
                            ) : (
                              <>
                                <span>{money(Math.abs(r.balance))}</span>
                                <span className="text-[0.68rem] font-extrabold uppercase opacity-85">{side === "dr" ? "Dr" : "Cr"}</span>
                              </>
                            )}
                          </span>
                        </div>
                        {magPct > 0 && (
                          <div className="acc-mag-bar" aria-hidden>
                            <div className="acc-mag-fill" data-side={side} style={{ width: `${magPct}%` }} />
                          </div>
                        )}
                      </td>
                      <td data-public className="whitespace-nowrap text-xs text-ink-3">
                        {r.lastDate ? date(r.lastDate) : <span className="text-ink-3/45">No entries</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4} data-public className="text-ink-2">
                    {int(summary.count)} account{summary.count === 1 ? "" : "s"} in filtered view
                  </td>
                  <td data-sensitive className="num text-coconut-ink">
                    {money(summary.totalDebit)}
                  </td>
                  <td data-sensitive className="num text-credit">
                    {money(summary.totalCredit)}
                  </td>
                  <td className="num">
                    <div data-sensitive className="font-display text-sm font-bold">
                      <DrCr value={summary.netBalance} />
                    </div>
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </DesktopTable>

          {/* Mobile & Small Tablet Folio Cards */}
          <div className="print-hide lg:hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-sunken/55 px-4 py-2 text-xs">
              <span data-public className="font-medium text-ink-2">
                {int(total)} account{total === 1 ? "" : "s"}
              </span>
              <span data-sensitive className="tnum font-semibold text-ink">
                Net {drCr(summary.netBalance)}
              </span>
            </div>
            <ul className="space-y-2.5 p-3">
              {rows.map((r) => {
                const side = balanceSide(r.balance);
                const phone = r.mobile || r.telNo;
                return (
                  <li key={r.code}>
                    <Link href={`/accounts/${r.code}`} className="acc-mobile-card" data-side={side}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          <span className="acc-avatar mt-0.5" data-side={side} aria-hidden>
                            {initials(r.name)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-display text-[0.95rem] font-bold text-ink">{r.name}</div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              {r.groupName && <span className="acc-group-chip">{r.groupName}</span>}
                              {phone && (
                                <span className="tnum inline-flex items-center gap-1 text-xs text-ink-3">
                                  <Phone size={10} aria-hidden />
                                  {phone}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1 text-right">
                          <span data-sensitive className="acc-bal-pill text-sm" data-side={side}>
                            {side === "zero" ? (
                              "0.00"
                            ) : (
                              <>
                                <span>{money(Math.abs(r.balance))}</span>
                                <span className="text-[0.65rem] font-extrabold uppercase">{side === "dr" ? "Dr" : "Cr"}</span>
                              </>
                            )}
                          </span>
                          <ChevronRight size={15} className="text-ink-3/55" aria-hidden />
                        </div>
                      </div>

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-rule pt-2 text-xs text-ink-3">
                        <div data-sensitive className="flex flex-wrap items-center gap-3 tnum">
                          <span>
                            Dr <strong className="font-semibold text-ink-2">{money(r.debit)}</strong>
                          </span>
                          <span>
                            Cr <strong className="font-semibold text-ink-2">{money(r.credit)}</strong>
                          </span>
                        </div>
                        <span data-public>{r.lastDate ? `Last ${date(r.lastDate)}` : "No entries"}</span>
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
