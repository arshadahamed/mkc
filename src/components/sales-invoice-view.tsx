import Link from "next/link";
import {
  ArrowLeft,
  Banknote,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  Landmark,
  MapPin,
  Package,
  Phone,
  Receipt,
  Store,
  Tag as TagIcon,
  Truck,
  User,
} from "lucide-react";
import type { VoucherDetail } from "@/lib/queries/vouchers";
import { vchName } from "@/lib/busy";
import { date, dateTime, int, money, qty } from "@/lib/format";
import { DesktopTable, DrCr, Empty, Meta, MobileList, MobileRow, NoCell, NoHead, Tag } from "./ui";
import { PrintButton } from "./print-button";
import { AdminSurfaceMotion } from "./admin/admin-surface-motion";
import { InvoiceWhatsAppShareButton } from "./whatsapp-actions";

function discountLabel(entered: number, perUnit: number, list: number) {
  if (Math.abs(perUnit) < 0.005) return "";
  const isPct = list > 0 && Math.abs(list * (entered / 100) - perUnit) < 0.01;
  return isPct ? `${qty(entered)}%` : money(perUnit);
}

export function SalesInvoiceView({
  v,
  backHref = "/sales",
  backLabel = "Sales invoices",
  companyName = "M.K.C. Trade Center",
}: {
  v: VoucherDetail;
  backHref?: string;
  backLabel?: string;
  companyName?: string;
}) {
  const h = v.header;
  const itemTotal = v.items.reduce((s, i) => s + Number(i.amount), 0);
  const discountTotal = v.items.reduce((s, i) => s + Number(i.discPerUnit) * Math.abs(Number(i.enteredQty)), 0);
  const listTotal = v.items.reduce((s, i) => s + Number(i.listPrice) * Math.abs(Number(i.enteredQty)), 0);
  const discPct = listTotal > 0 ? (discountTotal / listTotal) * 100 : 0;
  const created = v.audit.find((a) => a.action === 1);
  const edits = v.audit.filter((a) => a.action === 2);

  const cash = Number(v.payment?.cash ?? 0);
  const card = Number(v.payment?.card ?? 0);
  const cheque = Number(v.payment?.cheque ?? 0);
  const paidTotal = cash + card + cheque;
  const creditBalance = h.amount - paidTotal > 0.005 ? h.amount - paidTotal : 0;
  const settledPct = h.amount > 0 ? Math.min(100, Math.round((paidTotal / h.amount) * 100)) : 100;
  const status =
    creditBalance <= 0.005
      ? { label: "Settled in full", tone: "emerald" as const }
      : paidTotal > 0.005
        ? { label: "Partially settled", tone: "amber" as const }
        : { label: "On account (credit)", tone: "amber" as const };

  const counterName = h.series?.replace(/^\d{2}/, "").trim();
  const address = [h.address1, h.address2].filter(Boolean).join(", ");
  const phones = [h.mobile, h.telNo].filter(Boolean).join(" · ");
  const sundries = v.sundries.filter((s) => Math.abs(s.amount) >= 0.005);

  return (
    <AdminSurfaceMotion className="sls-page space-y-5">
      {/* Monsoon Slate Sales Invoice Hero */}
      <section className="sls-hero p-5 sm:p-6">
        <div className="sls-rim-beam" aria-hidden />
        <div className="sls-hero-pattern" aria-hidden />
        <div className="sls-hero-ticket hidden md:block" aria-hidden />

        <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <div data-admin-hero-item className="no-print mb-3 flex flex-wrap items-center gap-2">
              <Link
                href={backHref}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3 text-xs font-semibold text-[#dbeee3] backdrop-blur-sm transition-colors hover:border-[#a9d986]/45 hover:bg-white/14 hover:text-white md:h-8"
              >
                <ArrowLeft size={13} aria-hidden />
                {backLabel}
              </Link>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[0.7rem] font-semibold ${
                  status.tone === "emerald"
                    ? "border-[#7fe0a5]/35 bg-[#1f6b47]/45 text-[#bbf7d0]"
                    : "border-[#ffd07a]/35 bg-[#e07b12]/30 text-[#fde68a]"
                }`}
              >
                {status.tone === "emerald" ? <CheckCircle2 size={12} aria-hidden /> : <Clock size={12} aria-hidden />}
                {status.label}
              </span>
            </div>

            <div data-admin-hero-item className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-[1.95rem]">
                {vchName(h.vchType)} <span className="font-mono">{h.vchNo || `#${h.vchCode}`}</span>
              </h1>
            </div>

            <div data-admin-hero-item data-public className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-[#cde0d7]">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-2.5 py-1">
                <CalendarDays size={12} className="text-[#a9d986]" aria-hidden />
                {date(h.date)}
              </span>
              {counterName && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-2.5 py-1">
                  <Store size={12} className="text-[#5eead4]" aria-hidden />
                  {counterName}
                </span>
              )}
              {h.mc && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-2.5 py-1">
                  <MapPin size={12} className="text-[#ffd07a]" aria-hidden />
                  {h.mc}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-2.5 py-1">
                <Package size={12} className="text-[#a9d986]" aria-hidden />
                {int(v.items.length)} item line{v.items.length === 1 ? "" : "s"}
              </span>
            </div>
          </div>

          <div data-admin-hero-item className="flex flex-col items-start gap-3 sm:flex-row sm:items-end lg:flex-col lg:items-end">
            <div className="no-print flex flex-wrap items-center gap-2">
              <InvoiceWhatsAppShareButton
                companyName={companyName}
                vchNo={h.vchNo || `#${h.vchCode}`}
                dateLabel={date(h.date)}
                partyName={h.party || "Customer"}
                partyPhone={h.mobile || h.telNo}
                totalAmount={Number(h.amount)}
                paidAmount={paidTotal}
                creditBalance={creditBalance}
                itemCount={v.items.length}
                items={v.items.map((it) => ({
                  name: it.item || `Item #${it.itemCode}`,
                  qtyLabel: `${qty(Math.abs(Number(it.enteredQty)))} ${it.unit ?? ""}`.trim(),
                  amount: Number(it.amount),
                }))}
              />
              <PrintButton />
            </div>
            <div className="rounded-2xl border border-white/12 bg-white/6 px-4 py-3 backdrop-blur-md sm:min-w-[16rem] lg:text-right">
              <div className="text-[0.68rem] font-semibold uppercase tracking-wider text-[#b7cdc4]">Invoice Total</div>
              <div data-sensitive className="tnum mt-0.5 font-display text-3xl font-bold tracking-tight text-white sm:text-4xl">
                {money(h.amount)}
              </div>
              {discountTotal > 0.004 && (
                <div data-sensitive className="mt-1 inline-flex items-center gap-1 text-xs text-[#ffd07a]">
                  <TagIcon size={11} aria-hidden />
                  Saved {money(discountTotal)} ({discPct.toFixed(1)}% off {money(listTotal)})
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Party & Dispatch Details + Thermal Receipt Settlement Card */}
      <div className="grid gap-5 xl:grid-cols-3">
        <section data-admin-reveal className="sls-ledger-card -mx-4 sm:mx-0 xl:col-span-2">
          <div className="sls-ledger-head">
            <div className="flex items-center gap-2">
              <User size={15} className="text-brand-strong" aria-hidden />
              <h2 className="font-display text-sm font-bold text-ink">{h.partyType === 2 ? "Customer & dispatch" : "Location & details"}</h2>
            </div>
            {h.partyGroup && <Tag tone="grey">{h.partyGroup}</Tag>}
          </div>
          <div className="grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
            <div className="min-w-0">
              <div className="font-display text-lg font-bold text-ink">
                {h.partyCode && h.partyType === 2 ? (
                  <Link href={`/accounts/${h.partyCode}`} className="-my-1 inline-block py-1 text-ink hover:text-brand-strong hover:underline">
                    {h.party}
                  </Link>
                ) : (
                  h.party || "Walk-in customer"
                )}
              </div>
              {address && (
                <p className="mt-2 flex items-start gap-1.5 text-sm text-ink-2">
                  <MapPin size={14} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
                  <span>{address}</span>
                </p>
              )}
              {phones && (
                <p className="mt-1.5 flex items-center gap-1.5 text-sm text-ink-2">
                  <Phone size={14} className="shrink-0 text-ink-3" aria-hidden />
                  <span className="tnum">{phones}</span>
                </p>
              )}
            </div>

            <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              {h.narration1 && (
                <>
                  <dt className="text-ink-3">Narration</dt>
                  <dd className="text-ink">{[h.narration1, h.narration2].filter(Boolean).join(" ")}</dd>
                </>
              )}
              {h.transport && (
                <>
                  <dt className="inline-flex items-center gap-1 text-ink-3">
                    <Truck size={13} aria-hidden /> Transport
                  </dt>
                  <dd className="text-ink">{h.transport}</dd>
                </>
              )}
              {h.vehicleNo && (
                <>
                  <dt className="text-ink-3">Vehicle</dt>
                  <dd className="font-mono text-xs font-semibold text-ink">{h.vehicleNo}</dd>
                </>
              )}
              {created && (
                <>
                  <dt className="text-ink-3">Entered</dt>
                  <dd className="text-ink-2">
                    {dateTime(created.at)} by <strong className="font-semibold text-ink">{created.user}</strong>
                  </dd>
                </>
              )}
              {edits.length > 0 && (
                <>
                  <dt className="text-ink-3">Edited</dt>
                  <dd className="text-ink-2">
                    {edits.length} time{edits.length > 1 ? "s" : ""}, last {dateTime(edits[edits.length - 1].at)} by{" "}
                    <strong className="font-semibold text-ink">{edits[edits.length - 1].user}</strong>
                  </dd>
                </>
              )}
            </dl>
          </div>
          {h.notes && (
            <div className="flex items-start gap-2 border-t border-rule bg-sunken/35 px-4 py-2.5 text-sm text-ink-2 sm:px-5">
              <FileText size={14} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
              <p>{h.notes}</p>
            </div>
          )}
        </section>

        {/* Perforated Thermal Receipt Settlement Ticket */}
        <aside data-admin-reveal className="order-first xl:order-none">
          <div className="sls-receipt-card">
            <div className="p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-[0.7rem] font-bold uppercase tracking-widest text-ink-3">
                  <Receipt size={13} className="text-brand-strong" aria-hidden />
                  Settlement slip
                </span>
                <span className={`sls-pay-badge`} data-mode={creditBalance > 0.005 ? "credit" : cash > 0 && card <= 0 && cheque <= 0 ? "cash" : card > 0 && cash <= 0 && cheque <= 0 ? "card" : "split"}>
                  {settledPct}% paid
                </span>
              </div>

              {/* Settlement Progress Track */}
              <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-sunken">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${settledPct}%`,
                    background:
                      creditBalance <= 0.005
                        ? "linear-gradient(90deg, #1f6b47 0%, #34d399 100%)"
                        : "linear-gradient(90deg, #0a706b 0%, #e07b12 100%)",
                  }}
                />
              </div>

              <dl className="mt-4 space-y-2 border-t border-dashed border-rule pt-3.5 text-sm">
                {cash > 0.005 && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="inline-flex items-center gap-1.5 text-ink-2">
                      <Banknote size={14} className="text-brand-strong" aria-hidden />
                      Cash
                    </dt>
                    <dd data-sensitive className="tnum font-semibold text-brand-strong">
                      {money(cash)}
                    </dd>
                  </div>
                )}
                {card > 0.005 && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="inline-flex items-center gap-1.5 text-ink-2">
                      <CreditCard size={14} className="text-credit" aria-hidden />
                      <span>
                        Card {v.payment?.cardNarr && <span className="text-xs text-ink-3">({v.payment.cardNarr})</span>}
                      </span>
                    </dt>
                    <dd data-sensitive className="tnum font-semibold text-credit">
                      {money(card)}
                    </dd>
                  </div>
                )}
                {cheque > 0.005 && (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="inline-flex items-center gap-1.5 text-ink-2">
                      <Landmark size={14} className="text-ink-3" aria-hidden />
                      <span>
                        Cheque {v.payment?.chequeNarr && <span className="text-xs text-ink-3">({v.payment.chequeNarr})</span>}
                      </span>
                    </dt>
                    <dd data-sensitive className="tnum font-semibold text-ink">
                      {money(cheque)}
                    </dd>
                  </div>
                )}
                {v.payment && v.payment.tendered > cash && cash > 0.005 && (
                  <div className="flex items-center justify-between gap-2 text-xs text-ink-3">
                    <dt>Tendered / change</dt>
                    <dd data-sensitive className="tnum">
                      {money(v.payment.tendered)} / {money(v.payment.tendered - cash)}
                    </dd>
                  </div>
                )}
                {creditBalance > 0.005 && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-coconut/30 bg-coconut-soft/60 px-2.5 py-2 text-coconut-ink">
                    <dt className="inline-flex items-center gap-1.5 font-semibold">
                      <Clock size={14} aria-hidden />
                      On account (credit)
                    </dt>
                    <dd data-sensitive className="tnum font-bold">
                      {money(creditBalance)}
                    </dd>
                  </div>
                )}
                {paidTotal <= 0.005 && creditBalance <= 0.005 && (
                  <div className="text-xs text-ink-3">No payment tender details recorded.</div>
                )}
              </dl>

              <div className="mt-4 flex items-baseline justify-between border-t border-dashed border-rule pt-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-ink-3">Bill total</span>
                <span data-sensitive className="tnum font-display text-lg font-bold text-ink">
                  {money(h.amount)}
                </span>
              </div>
            </div>
            <div className="sls-receipt-zig" aria-hidden />
          </div>
        </aside>
      </div>

      {/* Line Items Table */}
      {v.items.length > 0 && (
        <section data-admin-reveal className="sls-ledger-card -mx-4 sm:mx-0">
          <div className="sls-ledger-head">
            <div className="flex items-center gap-2">
              <Package size={15} className="text-brand-strong" aria-hidden />
              <h2 className="font-display text-sm font-bold text-ink">Billed items</h2>
            </div>
            <div className="flex items-center gap-2 text-xs text-ink-3">
              <span data-public>
                {int(v.items.length)} line{v.items.length === 1 ? "" : "s"}
              </span>
              {discountTotal > 0.004 && (
                <Tag tone="amber">Discount {money(discountTotal)}</Tag>
              )}
            </div>
          </div>

          <MobileList at="lg">
            {v.items.map((i) => {
              const label = discountLabel(i.discEntered, i.discPerUnit, i.listPrice);
              return (
                <MobileRow
                  key={i.srNo}
                  href={`/items/${i.itemCode}`}
                  title={i.item}
                  subtitle={
                    <>
                      {qty(Math.abs(i.enteredQty))} {i.unit}
                      {i.loose && i.mainUnit ? ` loose (${qty(Math.abs(i.qty))} ${i.mainUnit})` : ""} at{" "}
                      <span data-sensitive className="tnum">
                        {money(i.rate)}
                      </span>
                      {i.loose && i.unit ? ` / ${i.unit}` : ""}
                      {i.alias && <>, code {i.alias}</>}
                    </>
                  }
                  badge={label ? <Tag tone="amber">{label} off</Tag> : undefined}
                  value={<span data-sensitive>{money(i.amount)}</span>}
                  meta={
                    Math.abs(i.discPerUnit) >= 0.005 ? (
                      <>
                        <Meta label="List">
                          <span data-sensitive>{money(i.listPrice)}</span>
                        </Meta>
                        <Meta label="Off / unit">
                          <span data-sensitive>{money(i.discPerUnit)}</span>
                        </Meta>
                        <Meta label="Discount">
                          <span data-sensitive>{money(i.discPerUnit * Math.abs(i.enteredQty))}</span>
                        </Meta>
                      </>
                    ) : undefined
                  }
                />
              );
            })}
          </MobileList>

          <dl className="border-t border-rule bg-sunken/35 px-4 py-3 text-sm lg:hidden">
            <div className="flex justify-between">
              <dt className="text-ink-2">Items total</dt>
              <dd data-sensitive className="tnum font-semibold text-ink">
                {money(itemTotal)}
              </dd>
            </div>
            {sundries.map((s, idx) => (
              <div key={idx} className="mt-1 flex justify-between text-ink-2">
                <dt>{s.name}</dt>
                <dd data-sensitive className="tnum">
                  {money(s.amount)}
                </dd>
              </div>
            ))}
          </dl>

          <DesktopTable at="lg">
            <table className="ledger sls-table">
              <thead>
                <tr>
                  <NoHead />
                  <th>Item</th>
                  <th className="num">Qty</th>
                  <th>Unit</th>
                  <th className="num">List price</th>
                  <th className="num">Discount</th>
                  <th className="num">Disc. / unit</th>
                  <th className="num">Rate</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {v.items.map((i, idx) => {
                  const discLbl = discountLabel(i.discEntered, i.discPerUnit, i.listPrice);
                  return (
                    <tr key={i.srNo}>
                      <NoCell n={idx + 1} />
                      <td>
                        <Link href={`/items/${i.itemCode}`} className="-my-1.5 inline-block py-1.5 font-medium text-ink hover:text-brand-strong">
                          {i.item}
                        </Link>
                        {i.alias && <span className="ml-2 font-mono text-xs text-ink-3">{i.alias}</span>}
                      </td>
                      <td data-public className="num font-medium">
                        {qty(Math.abs(i.enteredQty))}
                      </td>
                      <td data-public className="text-ink-3">
                        {i.unit}
                        {i.loose && i.mainUnit && (
                          <div className="text-xs">
                            loose, {qty(Math.abs(i.qty))} {i.mainUnit}
                          </div>
                        )}
                      </td>
                      <td data-sensitive className="num text-ink-2">
                        {money(i.listPrice)}
                      </td>
                      <td data-sensitive className="num">
                        {discLbl && <Tag tone="amber">{discLbl}</Tag>}
                      </td>
                      <td data-sensitive className="num text-coconut-ink">
                        {Math.abs(i.discPerUnit) >= 0.005 ? money(i.discPerUnit) : ""}
                      </td>
                      <td data-sensitive className="num font-medium text-ink">
                        {money(i.rate)}
                      </td>
                      <td data-sensitive className="num font-display font-bold text-ink">
                        {money(i.amount)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={8}>Items total</td>
                  <td data-sensitive className="num font-display font-bold">
                    {money(itemTotal)}
                  </td>
                </tr>
                {sundries.map((s, idx) => (
                  <tr key={idx}>
                    <td colSpan={8} className="font-normal text-ink-2">
                      {s.name}
                    </td>
                    <td data-sensitive className="num font-normal text-ink-2">
                      {money(s.amount)}
                    </td>
                  </tr>
                ))}
              </tfoot>
            </table>
          </DesktopTable>
        </section>
      )}

      {/* Accounting Entries & Bill References */}
      <div className="grid gap-5 lg:grid-cols-2">
        <section data-admin-reveal className="sls-ledger-card -mx-4 sm:mx-0">
          <div className="sls-ledger-head">
            <div className="flex items-center gap-2">
              <BookOpen size={15} className="text-brand-strong" aria-hidden />
              <h2 className="font-display text-sm font-bold text-ink">Accounting entries</h2>
            </div>
            <span className="text-xs text-ink-3">Debit is money in to that account</span>
          </div>
          {v.accounts.length ? (
            <div className="overflow-x-auto">
              <table className="ledger sls-table">
                <thead>
                  <tr>
                    <NoHead />
                    <th>Account</th>
                    <th className="num">Debit</th>
                    <th className="num">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {v.accounts.map((a, idx) => (
                    <tr key={a.srNo}>
                      <NoCell n={idx + 1} />
                      <td>
                        <Link href={`/accounts/${a.accountCode}`} className="-my-1.5 inline-block py-1.5 font-medium text-ink hover:text-brand-strong">
                          {a.account}
                        </Link>
                        {a.narration && <div className="text-xs text-ink-3">{a.narration}</div>}
                      </td>
                      <td data-sensitive className="num">
                        {a.amount < 0 ? money(-a.amount) : ""}
                      </td>
                      <td data-sensitive className="num">
                        {a.amount > 0 ? money(a.amount) : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>This invoice only moves stock.</Empty>
          )}
        </section>

        {v.billRefs.length > 0 && (
          <section data-admin-reveal className="sls-ledger-card -mx-4 sm:mx-0">
            <div className="sls-ledger-head">
              <div className="flex items-center gap-2">
                <FileText size={15} className="text-brand-strong" aria-hidden />
                <h2 className="font-display text-sm font-bold text-ink">Bill references</h2>
              </div>
              <span className="text-xs text-ink-3">
                {int(v.billRefs.length)} reference{v.billRefs.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="ledger sls-table">
                <thead>
                  <tr>
                    <NoHead />
                    <th>Reference</th>
                    <th>Type</th>
                    <th>Due</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {v.billRefs.map((r, idx) => (
                    <tr key={idx}>
                      <NoCell n={idx + 1} />
                      <td className="font-mono text-xs font-semibold">{r.refNo}</td>
                      <td>{r.method === 1 ? "New bill" : "Against bill"}</td>
                      <td data-public>{date(r.dueDate)}</td>
                      <td data-sensitive className="num">
                        <DrCr value={r.amount} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </AdminSurfaceMotion>
  );
}
