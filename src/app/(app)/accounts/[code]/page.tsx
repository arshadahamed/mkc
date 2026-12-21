import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import {
  AlertCircle,
  ArrowDownUp,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Building2,
  CalendarDays,
  ChevronRight,
  Clock,
  FileText,
  Mail,
  MapPin,
  Phone,
  Scale,
  Tag as TagIcon,
  User,
} from "lucide-react";
import { canAccess, requireUser } from "@/lib/auth/session";
import { dateRange, num, page, str, type SearchParams } from "@/lib/queries/common";
import { getLedger } from "@/lib/queries/accounts";
import { vchName } from "@/lib/busy";
import { DateFields, DesktopTable, DrCr, Empty, Field, FilterBar, NoCell, NoHead, Pagination, Tag } from "@/components/ui";
import { SortHeader } from "@/components/sort";
import { oneOf } from "@/lib/sort";
import { PrintButton } from "@/components/print-button";
import { AdminSurfaceMotion } from "@/components/admin/admin-surface-motion";
import { date, drCr, int, isoDay, money } from "@/lib/format";
import { hrefWith } from "@/lib/url";

export const metadata: Metadata = { title: "Ledger" };

function balanceSide(val: number): "dr" | "cr" | "zero" {
  if (val <= -0.005) return "dr";
  if (val >= 0.005) return "cr";
  return "zero";
}

function vchTagTone(type: number): "green" | "amber" | "teal" | "grey" {
  if (type === 14) return "green"; // Receipt
  if (type === 3 || type === 10) return "amber"; // Returns
  if (type === 2) return "teal"; // Purchase
  return "grey";
}

export default async function LedgerPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SearchParams> }) {
  const user = await requireUser("accounts");
  const canCustomers = canAccess(user, "customers");
  const code = Number((await params).code);
  if (!Number.isInteger(code)) notFound();
  const sp = await searchParams;
  const { from, to, data } = await dateRange(sp);
  const pg = page(sp, 100);
  const vchType = num(sp, "vtype");
  const side = oneOf(sp, "side", ["all", "debit", "credit"] as const);
  const q = str(sp, "q");
  // The ledger is either oldest first (default, like a passbook) or newest first.
  const newestFirst = str(sp, "dir") === "desc";
  const filtered = Boolean(vchType || side !== "all" || q);
  const d = await getLedger(code, from, to, pg.offset, pg.pageSize, { vchType, side, q, newestFirst });
  if (!d) notFound();

  const a = d.account;
  const closing = d.openingAtFrom - d.periodTotals.debit + d.periodTotals.credit;
  const pendingTotal = d.outstanding.reduce((s, r) => s + Number(r.pending), 0);
  const base = `/accounts/${code}`;
  // The opening balance row only makes sense at the top of an unfiltered, oldest-first ledger.
  const showOpening = pg.page === 1 && !newestFirst && !filtered;
  const dateSort = { key: "date", dir: newestFirst ? ("desc" as const) : ("asc" as const) };

  const nowSide = balanceSide(a.balanceNow);
  const closingSide = balanceSide(closing);
  const fullAddress = [a.address1, a.address2, a.address3].filter(Boolean).join(", ");
  const phones = [a.mobile, a.telNo].filter(Boolean).join(" · ");

  const flowTotal = d.periodTotals.debit + d.periodTotals.credit || 1;
  const drFlowPct = (d.periodTotals.debit / flowTotal) * 100;
  const crFlowPct = (d.periodTotals.credit / flowTotal) * 100;

  return (
    <AdminSurfaceMotion className="acc-page space-y-5">
      {/* Monsoon Slate Account Passbook Hero */}
      <section className="acc-hero p-5 sm:p-6">
        <div className="acc-rim-beam" aria-hidden />
        <div className="acc-hero-folio" aria-hidden />
        <div className="acc-hero-crest hidden lg:block" aria-hidden />

        <div className="relative z-10">
          {/* Top Bar: Back + Group + Actions */}
          <div data-admin-hero-item className="no-print flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/accounts"
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3 text-xs font-semibold text-[#dbeee3] backdrop-blur-sm transition-colors hover:border-[#a9d986]/45 hover:bg-white/14 hover:text-white"
              >
                <ArrowLeft size={13} aria-hidden />
                Accounts &amp; ledgers
              </Link>
              {a.groupName && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-2.5 py-1 text-xs font-medium text-[#cde0d7]">
                  <Building2 size={12} className="text-[#5eead4]" aria-hidden />
                  {a.groupName}
                </span>
              )}
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[0.7rem] font-semibold ${
                  nowSide === "dr"
                    ? "border-[#ffd07a]/35 bg-[#e07b12]/28 text-[#fde68a]"
                    : nowSide === "cr"
                      ? "border-[#5eead4]/35 bg-[#0a706b]/35 text-[#99f6e4]"
                      : "border-white/15 bg-white/8 text-[#cfe0d8]"
                }`}
              >
                <Scale size={11} aria-hidden />
                {nowSide === "dr" ? "Debit balance (Dr)" : nowSide === "cr" ? "Credit balance (Cr)" : "Settled (0.00)"}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {canCustomers && (
                <Link href={`/customers/${code}`} className="acc-hero-btn" title="View customer product discount card">
                  <TagIcon size={13} aria-hidden />
                  <span>Customer card</span>
                </Link>
              )}
              <PrintButton />
            </div>
          </div>

          {/* Account Title & Contact Pills */}
          <div data-admin-hero-item className="mt-3.5">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-[1.95rem]">{a.name}</h1>
              {a.alias && (
                <span className="rounded-md border border-white/15 bg-white/8 px-2 py-0.5 font-mono text-xs font-semibold text-[#b8d3c9]">
                  {a.alias}
                </span>
              )}
            </div>
            {(fullAddress || phones) && (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#bfd5cc]">
                {fullAddress && (
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin size={12} className="text-[#ffd07a]" aria-hidden />
                    {fullAddress}
                  </span>
                )}
                {phones && (
                  <span className="tnum inline-flex items-center gap-1.5">
                    <Phone size={12} className="text-[#5eead4]" aria-hidden />
                    {phones}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* 5 Frosted Passbook KPI Tiles */}
          <div data-admin-hero-item className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-5">
            <div data-admin-spot data-tone={nowSide === "zero" ? undefined : nowSide} className="acc-hero-tile">
              <div className="text-xs font-medium text-[#b7cdc4]">Balance today</div>
              <div data-sensitive className="tnum mt-2 font-display text-xl font-bold tracking-tight text-white sm:text-[1.35rem]">
                {drCr(a.balanceNow)}
              </div>
              <div className="mt-1 text-[0.7rem] text-[#9fb8ae]">
                {nowSide === "dr" ? "Owes / holds funds" : nowSide === "cr" ? "Shop owes account" : "Balanced"}
              </div>
            </div>

            <div data-admin-spot className="acc-hero-tile">
              <div data-public className="text-xs font-medium text-[#b7cdc4]">
                Opening · {date(from)}
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-xl font-bold tracking-tight text-white sm:text-[1.35rem]">
                {drCr(d.openingAtFrom)}
              </div>
              <div data-sensitive className="mt-1 text-[0.7rem] text-[#9fb8ae]">
                FY open: {drCr(a.openingFy)}
              </div>
            </div>

            <div data-admin-spot data-tone="dr" className="acc-hero-tile">
              <div className="text-xs font-medium text-[#f6d7aa]">Debits in period</div>
              <div data-sensitive className="tnum mt-2 font-display text-xl font-bold tracking-tight text-[#ffe2a8] sm:text-[1.35rem]">
                {money(d.periodTotals.debit)}
              </div>
              <div data-public className="mt-1 text-[0.7rem] text-[#d6be9c]">
                {int(d.periodTotals.count)} total entr{d.periodTotals.count === 1 ? "y" : "ies"}
              </div>
            </div>

            <div data-admin-spot data-tone="cr" className="acc-hero-tile">
              <div className="text-xs font-medium text-[#b5eae3]">Credits in period</div>
              <div data-sensitive className="tnum mt-2 font-display text-xl font-bold tracking-tight text-[#c9faf4] sm:text-[1.35rem]">
                {money(d.periodTotals.credit)}
              </div>
              <div data-public className="mt-1 text-[0.7rem] text-[#9ecbc6]">
                {date(from)} – {date(to)}
              </div>
            </div>

            <div data-admin-spot data-tone={closingSide === "zero" ? undefined : closingSide} className="acc-hero-tile">
              <div data-public className="text-xs font-medium text-[#b7cdc4]">
                Closing · {date(to)}
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-xl font-bold tracking-tight text-white sm:text-[1.35rem]">
                {drCr(closing)}
              </div>
              <div className="mt-1 text-[0.7rem] text-[#9fb8ae]">
                {d.outstanding.length ? `${int(d.outstanding.length)} pending bill${d.outstanding.length === 1 ? "" : "s"}` : "No pending bills"}
              </div>
            </div>
          </div>

          {/* Period Activity Flow Meter (Dr vs Cr) */}
          {(d.periodTotals.debit > 0.005 || d.periodTotals.credit > 0.005) && (
            <div data-admin-hero-item className="mt-4 rounded-xl border border-white/10 bg-black/20 p-3 backdrop-blur-sm">
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[0.72rem]">
                <span className="font-semibold uppercase tracking-wider text-[#b7cdc4]">Period debit vs credit flow</span>
                <span data-sensitive className="tnum text-[#9eb7ad]">
                  Dr {drFlowPct.toFixed(0)}% · Cr {crFlowPct.toFixed(0)}%
                </span>
              </div>
              <div className="acc-scale-track" aria-hidden>
                {d.periodTotals.debit > 0.005 && <div className="acc-scale-dr" style={{ width: `${Math.max(2, drFlowPct)}%` }} />}
                {d.periodTotals.credit > 0.005 && <div className="acc-scale-cr" style={{ width: `${Math.max(2, crFlowPct)}%` }} />}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Quick Passbook Controls Strip */}
      <section aria-label="Quick ledger controls" className="no-print acc-command-bar p-3 sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Entry Side Toggles */}
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ["all", "All entries"],
                ["debit", "Debits only"],
                ["credit", "Credits only"],
              ] as const
            ).map(([val, lbl]) => {
              const isOn = side === val;
              return (
                <Link
                  key={val}
                  href={hrefWith(base, sp, { side: val === "all" ? null : val, page: null })}
                  scroll={false}
                  data-active={isOn ? "true" : undefined}
                  data-side={val === "debit" ? "dr" : val === "credit" ? "cr" : undefined}
                  className="acc-side-pill"
                >
                  {lbl}
                </Link>
              );
            })}

            {d.vchTypes.length > 1 && (
              <>
                <span className="mx-1 hidden h-4 w-px bg-rule sm:inline-block" aria-hidden />
                <Link
                  href={hrefWith(base, sp, { vtype: null, page: null })}
                  scroll={false}
                  data-active={!vchType ? "true" : undefined}
                  className="acc-side-pill"
                >
                  All types
                </Link>
                {d.vchTypes.map((t) => (
                  <Link
                    key={t}
                    href={hrefWith(base, sp, { vtype: vchType === t ? null : String(t), page: null })}
                    scroll={false}
                    data-active={vchType === t ? "true" : undefined}
                    className="acc-side-pill"
                  >
                    {vchName(t)}
                  </Link>
                ))}
              </>
            )}
          </div>

          {/* Order Toggle */}
          <Link
            href={hrefWith(base, sp, { dir: newestFirst ? "asc" : "desc", page: null })}
            scroll={false}
            className="acc-side-pill"
            data-active={newestFirst ? "true" : undefined}
          >
            <ArrowDownUp size={12} aria-hidden />
            <span>{newestFirst ? "Newest first" : "Passbook order (oldest first)"}</span>
          </Link>
        </div>
      </section>

      {/* Date & Search Filter Bar */}
      <FilterBar
        resetHref={base}
        activeCount={[vchType, side !== "all", newestFirst].filter(Boolean).length}
        primary={<DateFields from={from} to={to} min={data.first} max={data.last} />}
      >
        <Field label="Find">
          <input name="q" type="search" defaultValue={q} placeholder="Narration, account or number" className="field-input md:w-52" />
        </Field>
        {d.vchTypes.length > 1 && (
          <Field label="Voucher type">
            <select name="vtype" defaultValue={vchType || ""} className="field-input">
              <option value="">All types</option>
              {d.vchTypes.map((t) => (
                <option key={t} value={t}>
                  {vchName(t)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Show">
          <select name="side" defaultValue={side} className="field-input">
            <option value="all">Debits and credits</option>
            <option value="debit">Debits only</option>
            <option value="credit">Credits only</option>
          </select>
        </Field>
        <Field label="Order">
          <select name="dir" defaultValue={newestFirst ? "desc" : "asc"} className="field-input">
            <option value="asc">Oldest first</option>
            <option value="desc">Newest first</option>
          </select>
        </Field>
      </FilterBar>

      {/* 2-Column Passbook Ledger + Pending Bills / Profile Sidebar */}
      <div className="grid gap-5 2xl:grid-cols-3">
        {/* Main Account Passbook */}
        <section data-admin-reveal className="acc-ledger-card -mx-4 sm:mx-0 2xl:col-span-2">
          <div className="acc-ledger-head">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-brand/20 bg-brand-soft text-brand-strong">
                <BookOpen size={15} aria-hidden />
              </span>
              <div>
                <h2 className="font-display text-sm font-bold text-ink">Account passbook</h2>
                <p data-public className="text-xs text-ink-3">
                  {int(d.entriesTotal)} entr{d.entriesTotal === 1 ? "y" : "ies"} · {newestFirst ? "newest first" : "chronological running balance"}
                </p>
              </div>
            </div>
            <span data-public className="inline-flex items-center gap-1 rounded-full border border-rule bg-canvas px-2.5 py-1 text-xs text-ink-3">
              <CalendarDays size={11} aria-hidden />
              {date(from)} – {date(to)}
            </span>
          </div>

          {d.entries.length ? (
            <>
              {/* Mobile Passbook Cards */}
              <div className="print-hide lg:hidden">
                <ul className="space-y-2.5 p-3">
                  {showOpening && (
                    <li className="rounded-xl border border-dashed border-rule bg-sunken/40 px-3.5 py-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <div className="text-xs font-semibold uppercase tracking-wider text-ink-3">Opening balance</div>
                          <div data-public className="text-xs text-ink-3">
                            {date(from)}
                          </div>
                        </div>
                        <div data-sensitive className="tnum font-display text-sm font-bold text-ink">
                          <DrCr value={d.openingAtFrom} />
                        </div>
                      </div>
                    </li>
                  )}
                  {d.entries.map((e, idx) => {
                    const entrySide = e.amount < 0 ? "dr" : "cr";
                    const runSide = balanceSide(e.running);
                    return (
                      <li key={`${e.vchCode}-${idx}`}>
                        <Link href={`/${e.vchType === 9 ? "sales" : "vouchers"}/${e.vchCode}`} className="acc-mobile-card" data-side={entrySide}>
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  data-sensitive
                                  className={`tnum inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-bold ${
                                    entrySide === "dr" ? "bg-coconut-soft text-coconut-ink" : "bg-credit-soft text-credit"
                                  }`}
                                >
                                  {entrySide === "dr" ? "Dr" : "Cr"} {money(Math.abs(e.amount))}
                                </span>
                                <Tag tone={vchTagTone(e.vchType)}>{vchName(e.vchType)}</Tag>
                              </div>
                              <div className="mt-1.5 truncate text-sm font-semibold text-ink">{e.other || vchName(e.vchType)}</div>
                              <div data-public className="mt-0.5 text-xs text-ink-3">
                                <span className="font-mono font-semibold text-ink-2">{e.vchNo || `#${e.vchCode}`}</span> · {date(e.date)}
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1 text-right">
                              <div>
                                <div className="text-[0.65rem] uppercase tracking-wider text-ink-3">Balance</div>
                                <span data-sensitive className="acc-bal-pill mt-0.5 text-xs" data-side={runSide}>
                                  {runSide === "zero" ? "0.00" : `${money(Math.abs(e.running))} ${runSide === "dr" ? "Dr" : "Cr"}`}
                                </span>
                              </div>
                              <ChevronRight size={15} className="text-ink-3/55" aria-hidden />
                            </div>
                          </div>
                          {e.narration && <p className="mt-2 border-t border-dashed border-rule pt-1.5 text-xs text-ink-3">{e.narration}</p>}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {/* Desktop Passbook Table */}
              <DesktopTable at="lg">
                <table className="ledger acc-table">
                  <thead>
                    <tr>
                      <NoHead />
                      <SortHeader label="Date" k="date" sort={dateSort} base={base} sp={sp} />
                      <th>Voucher</th>
                      <th>Particulars</th>
                      <th className="num">Debit</th>
                      <th className="num">Credit</th>
                      <th className="num">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {showOpening && (
                      <tr className="acc-opening-row">
                        <NoCell />
                        <td data-public className="whitespace-nowrap text-ink-2">
                          {date(from)}
                        </td>
                        <td colSpan={4} className="text-ink-2">
                          Opening balance brought forward
                        </td>
                        <td data-sensitive className="num">
                          <DrCr value={d.openingAtFrom} />
                        </td>
                      </tr>
                    )}
                    {d.entries.map((e, idx) => {
                      const entrySide = e.amount < 0 ? "dr" : "cr";
                      const runSide = balanceSide(e.running);
                      return (
                        <tr key={`${e.vchCode}-${idx}`} data-side={entrySide}>
                          <NoCell n={pg.offset + idx + 1} />
                          <td data-public className="whitespace-nowrap text-ink-2">
                            {date(e.date)}
                          </td>
                          <td className="whitespace-nowrap">
                            <Link href={`/${e.vchType === 9 ? "sales" : "vouchers"}/${e.vchCode}`} className="acc-vch-pill group">
                              <span>{e.vchNo || `#${e.vchCode}`}</span>
                              <ArrowUpRight size={11} className="opacity-50 group-hover:opacity-100" aria-hidden />
                            </Link>
                            <div className="mt-1">
                              <Tag tone={vchTagTone(e.vchType)}>{vchName(e.vchType)}</Tag>
                            </div>
                          </td>
                          <td>
                            <div className="font-medium text-ink">{e.other}</div>
                            {e.narration && <div className="mt-0.5 text-xs text-ink-3">{e.narration}</div>}
                          </td>
                          <td data-sensitive className={`num ${e.amount < 0 ? "font-semibold text-coconut-ink" : "text-ink-3/30"}`}>
                            {e.amount < 0 ? money(-e.amount) : "·"}
                          </td>
                          <td data-sensitive className={`num ${e.amount > 0 ? "font-semibold text-credit" : "text-ink-3/30"}`}>
                            {e.amount > 0 ? money(e.amount) : "·"}
                          </td>
                          <td className="num">
                            <span data-sensitive className="acc-bal-pill" data-side={runSide}>
                              {runSide === "zero" ? (
                                "0.00"
                              ) : (
                                <>
                                  <span>{money(Math.abs(e.running))}</span>
                                  <span className="text-[0.65rem] font-extrabold uppercase opacity-85">{runSide === "dr" ? "Dr" : "Cr"}</span>
                                </>
                              )}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </DesktopTable>
            </>
          ) : (
            <Empty>{filtered ? "No entries match these filters in this period." : "No entries in this period."}</Empty>
          )}
          <Pagination base={base} sp={sp} page={pg.page} pageSize={pg.pageSize} total={d.entriesTotal} />
        </section>

        {/* Right Column: Pending Bills & Account Profile */}
        <div className="flex flex-col gap-5">
          {/* Pending Bills Card */}
          <section data-admin-reveal className="acc-ledger-card -mx-4 sm:mx-0">
            <div className="acc-ledger-head">
              <div className="flex items-center gap-2">
                <Clock size={15} className="text-coconut-ink" aria-hidden />
                <h2 className="font-display text-sm font-bold text-ink">Pending bills</h2>
              </div>
              {d.outstanding.length > 0 && (
                <span data-sensitive className="acc-bal-pill text-xs" data-side={balanceSide(pendingTotal)}>
                  {drCr(pendingTotal)}
                </span>
              )}
            </div>

            {d.outstanding.length ? (
              <div className="overflow-x-auto">
                <table className="ledger acc-table">
                  <thead>
                    <tr>
                      <NoHead />
                      <th>Bill</th>
                      <th>Due</th>
                      <th className="num">Pending</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.outstanding.map((r, idx) => {
                      const hasDue = r.dueDate instanceof Date && r.dueDate.getUTCFullYear() >= 1900;
                      const isOverdue = hasDue && isoDay(r.dueDate) < data.last && Number(r.pending) < -0.005;
                      const sideBill = balanceSide(r.pending);
                      return (
                        <tr key={r.refCode} data-side={sideBill}>
                          <NoCell n={idx + 1} />
                          <td>
                            <div className="font-mono text-xs font-bold">
                              {r.vchCode ? (
                                <Link href={`/sales/${r.vchCode}`} className="text-brand-strong hover:underline">
                                  {r.refNo}
                                </Link>
                              ) : (
                                r.refNo
                              )}
                            </div>
                            <div data-public className="text-xs text-ink-3">
                              {date(r.date)}
                            </div>
                          </td>
                          <td data-public className="whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium ${
                                isOverdue ? "bg-danger-soft font-semibold text-danger" : "text-ink-2"
                              }`}
                            >
                              {isOverdue && <AlertCircle size={11} aria-hidden />}
                              {date(r.dueDate)}
                            </span>
                          </td>
                          <td data-sensitive className="num font-semibold">
                            <DrCr value={r.pending} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <Empty>No bill-by-bill references are pending for this account.</Empty>
            )}
          </section>

          {/* Contact & Profile Card */}
          {(a.email || a.contact || a.tinNo) && (
            <section data-admin-reveal className="acc-ledger-card -mx-4 sm:mx-0">
              <div className="acc-ledger-head">
                <div className="flex items-center gap-2">
                  <User size={15} className="text-brand-strong" aria-hidden />
                  <h2 className="font-display text-sm font-bold text-ink">Account contact</h2>
                </div>
              </div>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5 p-4 text-sm">
                {a.contact && (
                  <>
                    <dt className="inline-flex items-center gap-1.5 text-ink-3">
                      <User size={13} aria-hidden /> Person
                    </dt>
                    <dd className="min-w-0 break-words font-medium text-ink">{a.contact}</dd>
                  </>
                )}
                {a.email && (
                  <>
                    <dt className="inline-flex items-center gap-1.5 text-ink-3">
                      <Mail size={13} aria-hidden /> Email
                    </dt>
                    <dd className="min-w-0 break-all text-ink">{a.email}</dd>
                  </>
                )}
                {a.tinNo && (
                  <>
                    <dt className="inline-flex items-center gap-1.5 text-ink-3">
                      <FileText size={13} aria-hidden /> TIN
                    </dt>
                    <dd className="min-w-0 break-all font-mono text-xs font-semibold text-ink">{a.tinNo}</dd>
                  </>
                )}
              </dl>
            </section>
          )}

          {/* Customer Discount Card Shortcut */}
          {canCustomers && (
            <Link
              href={`/customers/${code}`}
              className="group flex items-center justify-between gap-3 rounded-2xl border border-brand/25 bg-brand-soft/60 p-4 transition-all hover:border-brand hover:bg-brand-soft"
            >
              <div className="min-w-0">
                <div className="font-display text-sm font-bold text-brand-strong">Open customer discount card</div>
                <p className="mt-0.5 text-xs text-ink-2">Inspect the last discount and net price on every product this account bought.</p>
              </div>
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand text-white transition-transform group-hover:translate-x-0.5">
                <ArrowUpRight size={16} aria-hidden />
              </span>
            </Link>
          )}
        </div>
      </div>
    </AdminSurfaceMotion>
  );
}
