import Link from "next/link";
import type { VoucherDetail } from "@/lib/queries/vouchers";
import { vchName } from "@/lib/busy";
import { date, dateTime, money, qty } from "@/lib/format";
import { DesktopTable, DrCr, Empty, Meta, MobileList, MobileRow, NoCell, NoHead, PageHeader, Panel, Tag } from "./ui";
import { PrintButton } from "./print-button";

function discountLabel(entered: number, perUnit: number, list: number) {
  if (Math.abs(perUnit) < 0.005) return "";
  const isPct = list > 0 && Math.abs(list * (entered / 100) - perUnit) < 0.01;
  return isPct ? `${qty(entered)}%` : money(perUnit);
}

export function VoucherView({ v, backHref, backLabel }: { v: VoucherDetail; backHref: string; backLabel: string }) {
  const h = v.header;
  const itemTotal = v.items.reduce((s, i) => s + Number(i.amount), 0);
  const discountTotal = v.items.reduce((s, i) => s + Number(i.discPerUnit) * Math.abs(Number(i.enteredQty)), 0);
  const listTotal = v.items.reduce((s, i) => s + Number(i.listPrice) * Math.abs(Number(i.enteredQty)), 0);
  const created = v.audit.find((a) => a.action === 1);
  const edits = v.audit.filter((a) => a.action === 2);

  return (
    <>
      <PageHeader
        back={{ href: backHref, label: backLabel.charAt(0).toUpperCase() + backLabel.slice(1) }}
        title={`${vchName(h.vchType)} ${h.vchNo || `#${h.vchCode}`}`}
        description={
          <>
            {date(h.date)}
            {h.series ? `, ${h.series.replace(/^\d{2}/, "")}` : ""}
            {h.mc ? `, ${h.mc}` : ""}
          </>
        }
        actions={<PrintButton />}
      />

      <div className="mb-5 grid gap-5 xl:grid-cols-3">
        <Panel title={h.partyType === 2 ? "Party" : "Location"} className="xl:col-span-2">
          <div className="grid gap-4 p-4 sm:grid-cols-2">
            <div className="min-w-0">
              <div className="font-display text-lg font-semibold">
                {h.partyCode && h.partyType === 2 ? <Link href={`/accounts/${h.partyCode}`} className="-my-1.5 inline-block py-1.5 hover:underline">{h.party}</Link> : h.party}
              </div>
              {h.partyGroup && <div className="text-xs text-ink-3">{h.partyGroup}</div>}
              <div className="mt-2 text-sm text-ink-2">
                {[h.address1, h.address2].filter(Boolean).join(", ")}
                {(h.mobile || h.telNo) && <div>{[h.mobile, h.telNo].filter(Boolean).join(", ")}</div>}
              </div>
            </div>
            <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
              {h.narration1 && (
                <>
                  <dt className="text-ink-3">Narration</dt>
                  <dd>{[h.narration1, h.narration2].filter(Boolean).join(" ")}</dd>
                </>
              )}
              {h.transport && (
                <>
                  <dt className="text-ink-3">Transport</dt>
                  <dd>{h.transport}</dd>
                </>
              )}
              {h.vehicleNo && (
                <>
                  <dt className="text-ink-3">Vehicle</dt>
                  <dd>{h.vehicleNo}</dd>
                </>
              )}
              {created && (
                <>
                  <dt className="text-ink-3">Entered</dt>
                  <dd>
                    {dateTime(created.at)} by {created.user}
                  </dd>
                </>
              )}
              {edits.length > 0 && (
                <>
                  <dt className="text-ink-3">Edited</dt>
                  <dd>
                    {edits.length} time{edits.length > 1 ? "s" : ""}, last {dateTime(edits[edits.length - 1].at)} by {edits[edits.length - 1].user}
                  </dd>
                </>
              )}
            </dl>
          </div>
          {h.notes && <p className="border-t border-rule px-4 py-2 text-sm text-ink-2">{h.notes}</p>}
        </Panel>

        <Panel title="Total" className="order-first xl:order-none">
          <div className="p-4">
            <div data-sensitive className="tnum font-display text-3xl font-bold tracking-tight sm:text-4xl xl:text-3xl 2xl:text-4xl">{money(h.amount)}</div>
            {discountTotal > 0.004 && (
              <div className="mt-1 text-sm text-ink-3">
                List value {money(listTotal)}, discount <span className="font-semibold text-coconut-ink">{money(discountTotal)}</span> ({((discountTotal / (listTotal || 1)) * 100).toFixed(1)}%)
              </div>
            )}
            {v.payment && v.payment.cash + v.payment.card + v.payment.cheque <= 0.004 && h.vchType === 9 && (
              <div className="mt-4 border-t border-rule pt-3 text-sm text-ink-2">Sold on account (credit)</div>
            )}
            {v.payment && v.payment.cash + v.payment.card + v.payment.cheque > 0.004 && (
              <dl className="mt-4 grid grid-cols-[1fr_auto] gap-y-1 border-t border-rule pt-3 text-sm">
                {v.payment.cash > 0 && (
                  <>
                    <dt className="text-ink-3">Cash</dt>
                    <dd className="num">{money(v.payment.cash)}</dd>
                  </>
                )}
                {v.payment.card > 0 && (
                  <>
                    <dt className="text-ink-3">Card {v.payment.cardNarr && <span className="text-xs">({v.payment.cardNarr})</span>}</dt>
                    <dd className="num">{money(v.payment.card)}</dd>
                  </>
                )}
                {v.payment.cheque > 0 && (
                  <>
                    <dt className="text-ink-3">Cheque {v.payment.chequeNarr && <span className="text-xs">({v.payment.chequeNarr})</span>}</dt>
                    <dd className="num">{money(v.payment.cheque)}</dd>
                  </>
                )}
                {v.payment.tendered > v.payment.cash && v.payment.cash > 0 && (
                  <>
                    <dt className="text-ink-3">Tendered / change</dt>
                    <dd className="num">
                      {money(v.payment.tendered)} / {money(v.payment.tendered - v.payment.cash)}
                    </dd>
                  </>
                )}
              </dl>
            )}
          </div>
        </Panel>
      </div>

      {v.items.length > 0 && (
        <Panel title="Items" aside={`${v.items.length} line${v.items.length === 1 ? "" : "s"}`} className="mb-5">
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
                      {i.loose && i.mainUnit ? ` loose (${qty(Math.abs(i.qty))} ${i.mainUnit})` : ""} at <span className="tnum">{money(i.rate)}</span>
                      {i.loose && i.unit ? ` / ${i.unit}` : ""}
                      {i.alias && <>, code {i.alias}</>}
                    </>
                  }
                  badge={label ? <Tag tone="amber">{label} off</Tag> : undefined}
                  value={money(i.amount)}
                  meta={
                    Math.abs(i.discPerUnit) >= 0.005 ? (
                      <>
                        <Meta label="List">{money(i.listPrice)}</Meta>
                        <Meta label="Off / unit">{money(i.discPerUnit)}</Meta>
                        <Meta label="Discount">{money(i.discPerUnit * Math.abs(i.enteredQty))}</Meta>
                      </>
                    ) : undefined
                  }
                />
              );
            })}
          </MobileList>
          <dl className="border-t border-rule px-4 py-3 text-sm lg:hidden">
            <div className="flex justify-between">
              <dt className="text-ink-2">Items total</dt>
              <dd className="tnum font-semibold">{money(itemTotal)}</dd>
            </div>
            {v.sundries
              .filter((s) => Math.abs(s.amount) >= 0.005)
              .map((s, idx) => (
                <div key={idx} className="flex justify-between text-ink-2">
                  <dt>{s.name}</dt>
                  <dd className="tnum">{money(s.amount)}</dd>
                </div>
              ))}
          </dl>
          <DesktopTable at="lg">
            <table className="ledger">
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
                {v.items.map((i, idx) => (
                  <tr key={i.srNo}>
                    <NoCell n={idx + 1} />
                    <td>
                      <Link href={`/items/${i.itemCode}`} className="-my-1.5 inline-block py-1.5">{i.item}</Link>
                      {i.alias && <span className="ml-2 text-xs text-ink-3">{i.alias}</span>}
                    </td>
                    <td className="num">{qty(Math.abs(i.enteredQty))}</td>
                    <td className="text-ink-3">
                      {i.unit}
                      {i.loose && i.mainUnit && (
                        <div className="text-xs">
                          loose, {qty(Math.abs(i.qty))} {i.mainUnit}
                        </div>
                      )}
                    </td>
                    <td className="num">{money(i.listPrice)}</td>
                    <td className="num">{discountLabel(i.discEntered, i.discPerUnit, i.listPrice) && <Tag tone="amber">{discountLabel(i.discEntered, i.discPerUnit, i.listPrice)}</Tag>}</td>
                    <td className="num">{Math.abs(i.discPerUnit) >= 0.005 ? money(i.discPerUnit) : ""}</td>
                    <td className="num">{money(i.rate)}</td>
                    <td className="num font-medium">{money(i.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={8}>Items total</td>
                  <td className="num">{money(itemTotal)}</td>
                </tr>
                {v.sundries
                  .filter((s) => Math.abs(s.amount) >= 0.005)
                  .map((s, idx) => (
                    <tr key={idx}>
                      <td colSpan={8} className="font-normal">
                        {s.name}
                      </td>
                      <td className="num font-normal">{money(s.amount)}</td>
                    </tr>
                  ))}
              </tfoot>
            </table>
          </DesktopTable>
        </Panel>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Accounting entries" aside="Debit is money in to that account">
          {v.accounts.length ? (
            <div className="overflow-x-auto">
              <table className="ledger">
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
                        <Link href={`/accounts/${a.accountCode}`} className="-my-1.5 inline-block py-1.5">{a.account}</Link>
                        {a.narration && <div className="text-xs text-ink-3">{a.narration}</div>}
                      </td>
                      <td className="num">{a.amount < 0 ? money(-a.amount) : ""}</td>
                      <td className="num">{a.amount > 0 ? money(a.amount) : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty>This voucher only moves stock.</Empty>
          )}
        </Panel>

        {v.billRefs.length > 0 && (
          <Panel title="Bill references">
            <div className="overflow-x-auto">
              <table className="ledger">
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
                      <td>{r.refNo}</td>
                      <td>{r.method === 1 ? "New bill" : "Against bill"}</td>
                      <td>{date(r.dueDate)}</td>
                      <td className="num">
                        <DrCr value={r.amount} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </div>
    </>
  );
}
