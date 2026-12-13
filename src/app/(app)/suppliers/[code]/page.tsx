import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { BookOpen, PackagePlus } from "lucide-react";
import { canAccess, requireUser } from "@/lib/auth/session";
import { getSupplierDetail } from "@/lib/queries/suppliers";
import { listSupplierContacts } from "@/lib/procurement-store";
import { date, int, money, qty } from "@/lib/format";
import { ButtonLink, Empty, Figure, Figures, PageHeader, Panel, Tag } from "@/components/ui";
import { SupplierContactCard } from "@/components/supplier-contact-card";

export const metadata: Metadata = { title: "Supplier card" };

export default async function SupplierDetailPage({ params }: { params: Promise<{ code: string }> }) {
  const user = await requireUser();
  if (!canAccess(user, "vouchers") && !canAccess(user, "items") && !canAccess(user, "accounts")) {
    redirect("/no-access");
  }

  const code = Number((await params).code);
  if (!Number.isInteger(code) || code <= 0) notFound();

  const [detail, contacts] = await Promise.all([getSupplierDetail(code), listSupplierContacts()]);
  if (!detail) notFound();

  const sup = detail.supplier;
  const contact = contacts[code];
  const openTotal = detail.openBills.reduce((s, b) => s + b.pending, 0);
  const overdueTotal = detail.openBills
    .filter((b) => (b.daysUntilDue !== null ? b.daysUntilDue < 0 : b.daysOld > 30))
    .reduce((s, b) => s + b.pending, 0);
  const lowStockCount = detail.items.filter((it) => it.stock <= 5).length;

  return (
    <>
      <PageHeader
        back={{ href: "/suppliers", label: "Suppliers & payables" }}
        title={sup.name}
        description={
          <>
            {sup.groupName || "Sundry Creditor"}
            {sup.address ? ` · ${sup.address}` : ""}
            {contact?.phone || sup.mobile || sup.telNo ? ` · Tel ${contact?.phone || sup.mobile || sup.telNo}` : ""}
          </>
        }
        actions={
          <>
            <ButtonLink href={`/suppliers/reorder?supplier=${code}`} variant="primary" icon={<PackagePlus size={16} />}>
              Generate Reorder PO
            </ButtonLink>
            {canAccess(user, "accounts") && (
              <ButtonLink href={`/accounts/${code}`} icon={<BookOpen size={16} />}>
                Full BUSY Ledger
              </ButtonLink>
            )}
          </>
        }
      />

      <Figures cols={4} className="mb-5">
        <Figure
          label="Payable Balance"
          value={sup.balancePayable >= 1 ? money(sup.balancePayable) : sup.balancePayable <= -1 ? `${money(Math.abs(sup.balancePayable))} Adv` : "Settled"}
          note={`As of ${date(detail.asOfDate)}`}
        />
        <Figure
          label="Overdue Bills"
          value={money(overdueTotal)}
          tone={overdueTotal >= 1 ? "danger" : undefined}
          note={`${int(detail.openBills.length)} open Tran3 bills (${money(openTotal)})`}
        />
        <Figure
          label="Catalog Items"
          value={int(detail.items.length)}
          note={lowStockCount > 0 ? `${int(lowStockCount)} low / out of stock` : "Stock healthy"}
        />
        <Figure
          label="Recent GRNs"
          value={int(detail.recentPurchases.length)}
          note={detail.recentPurchases[0] ? `Last ${date(detail.recentPurchases[0].dateIso)}` : "None recorded"}
        />
      </Figures>

      <div className="mb-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Panel title="Open Payable Bills (BUSY Tran3)" aside={`${int(detail.openBills.length)} bills`} className="lg:col-span-7">
          {detail.openBills.length === 0 ? (
            <Empty>No open bills outstanding for this supplier.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="ledger w-full">
                <thead>
                  <tr>
                    <th>Bill Ref</th>
                    <th>Bill Date</th>
                    <th>Due Date</th>
                    <th>Status</th>
                    <th className="num">Pending (LKR)</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.openBills.map((b) => {
                    const over = b.daysUntilDue !== null ? b.daysUntilDue < 0 : b.daysOld > 30;
                    const soon = !over && b.daysUntilDue !== null && b.daysUntilDue <= 7;
                    return (
                      <tr key={b.refCode}>
                        <td className="font-mono text-xs font-semibold">
                          {b.vchCode ? (
                            <Link href={`/vouchers/${b.vchCode}`} className="text-brand-strong hover:underline">
                              {b.refNo}
                            </Link>
                          ) : (
                            b.refNo
                          )}
                        </td>
                        <td className="whitespace-nowrap text-xs text-ink-3">{date(b.billDate)}</td>
                        <td className="whitespace-nowrap text-xs font-medium">{b.dueDate ? date(b.dueDate) : "—"}</td>
                        <td className="whitespace-nowrap">
                          {over ? (
                            <Tag tone="red">
                              {b.daysUntilDue !== null ? `${int(Math.abs(b.daysUntilDue))}d overdue` : `${int(b.daysOld)}d old`}
                            </Tag>
                          ) : soon ? (
                            <Tag tone="amber">Due in {int(b.daysUntilDue ?? 0)}d</Tag>
                          ) : (
                            <Tag tone="green">
                              {b.daysUntilDue !== null ? `${int(b.daysUntilDue)}d left` : `${int(b.daysOld)}d old`}
                            </Tag>
                          )}
                        </td>
                        <td data-sensitive className="num tnum font-semibold">
                          {money(b.pending)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <div className="lg:col-span-5">
          <SupplierContactCard
            supplierCode={code}
            supplierName={sup.name}
            busyPhone={sup.mobile || sup.telNo}
            initialContact={contact}
          />
        </div>
      </div>

      {/* Supplied Products & Live Velocity */}
      <Panel
        title="Supplied Products & Stock Health"
        aside={
          <Link href={`/suppliers/reorder?supplier=${code}`} className="text-xs font-semibold text-brand-strong hover:underline">
            Build PO for these items →
          </Link>
        }
        className="mb-5"
      >
        {detail.items.length === 0 ? (
          <Empty>No active products are linked to this supplier via BUSY Item Master (CM9).</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="ledger w-full">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="num">Stock</th>
                  <th className="num">Sold 30d</th>
                  <th className="num">Sold 90d</th>
                  <th className="num">Master Cost</th>
                  <th className="num">Last GRN Rate</th>
                  <th className="num">List Price</th>
                </tr>
              </thead>
              <tbody>
                {detail.items.map((it) => (
                  <tr key={it.code}>
                    <td>
                      <Link href={`/items/${it.code}`} className="font-medium hover:text-brand-strong hover:underline">
                        {it.name}
                      </Link>
                      {it.nameSl && it.nameSl !== it.name && <div className="text-xs text-ink-2">{it.nameSl}</div>}
                      {it.alias && <span className="font-mono text-[0.68rem] text-ink-3">Code {it.alias}</span>}
                    </td>
                    <td className={`num tnum font-semibold ${it.stock <= 0.0005 ? "text-danger" : it.stock <= 5 ? "text-coconut-ink" : ""}`}>
                      {qty(it.stock)} {it.unit ?? ""}
                    </td>
                    <td className="num tnum">{qty(it.sold30)}</td>
                    <td className="num tnum text-ink-3">{qty(it.sold90)}</td>
                    <td data-sensitive className="num tnum">
                      {money(it.purchasePrice)}
                    </td>
                    <td data-sensitive className="num tnum">
                      {it.lastGrnRate !== null ? (
                        <>
                          {money(it.lastGrnRate)}
                          {it.lastGrnDate && <div className="text-[0.68rem] text-ink-3">{date(it.lastGrnDate)}</div>}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td data-sensitive className="num tnum font-medium">
                      {money(it.salePrice)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Recent Purchases & Payments */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Panel title="Recent Purchases / GRNs" aside={`Last ${int(detail.recentPurchases.length)}`}>
          {detail.recentPurchases.length === 0 ? (
            <Empty>No purchase vouchers recorded.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="ledger w-full">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Voucher</th>
                    <th className="num">Items</th>
                    <th className="num">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.recentPurchases.map((p) => (
                    <tr key={p.vchCode}>
                      <td className="whitespace-nowrap text-xs text-ink-3">{date(p.dateIso)}</td>
                      <td>
                        <Link href={`/vouchers/${p.vchCode}`} className="font-mono text-xs font-semibold text-brand-strong hover:underline">
                          {p.vchNo || `#${p.vchCode}`}
                        </Link>
                        {p.vchType === 3 && <span className="ml-1.5 text-[0.68rem] font-semibold text-danger">Return</span>}
                      </td>
                      <td className="num tnum text-xs">{int(p.itemCount)}</td>
                      <td data-sensitive className="num tnum font-semibold">
                        {money(p.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title="Recent Payments to Supplier" aside={`Last ${int(detail.recentPayments.length)}`}>
          {detail.recentPayments.length === 0 ? (
            <Empty>No payment vouchers recorded.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="ledger w-full">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Voucher</th>
                    <th>Narration</th>
                    <th className="num">Paid</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.recentPayments.map((p) => (
                    <tr key={p.vchCode}>
                      <td className="whitespace-nowrap text-xs text-ink-3">{date(p.dateIso)}</td>
                      <td>
                        <Link href={`/vouchers/${p.vchCode}`} className="font-mono text-xs font-semibold text-brand-strong hover:underline">
                          {p.vchNo || `#${p.vchCode}`}
                        </Link>
                      </td>
                      <td className="max-w-[14rem] truncate text-xs text-ink-2">{p.narration || "—"}</td>
                      <td data-sensitive className="num tnum font-semibold text-brand-strong">
                        {money(p.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
