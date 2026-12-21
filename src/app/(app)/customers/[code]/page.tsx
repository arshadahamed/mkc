import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowDownRight, ArrowUpRight, Download, Phone } from "lucide-react";
import { canAccess, requireUser } from "@/lib/auth/session";
import { num, str, type SearchParams } from "@/lib/queries/common";
import { PRODUCT_SORTS, customerBillsPage, customerProducts, getCustomerCard, listCustomerNames } from "@/lib/queries/customers";
import { numFilter, readSort } from "@/lib/sort";
import { SortHeader, SortSelect } from "@/components/sort";
import { ButtonLink, DesktopTable, Empty, Field, Meta, MobileList, MobileRow, NoCell, NoHead, Notice, Pagination, Panel, Tag } from "@/components/ui";
import { PerPageSelect } from "@/components/per-page-select";
import { parseCustomerPageSize } from "@/lib/customer-page-size";
import { PrintButton } from "@/components/print-button";
import { CustomerSwitcher } from "@/components/customer-switcher";
import { QuickLookupTrigger } from "@/components/quick-lookup-modal";
import { TrackRecentCustomer } from "@/components/recent-customers";
import { date, drCr, int, localDay, money, qty } from "@/lib/format";
import { hrefWith } from "@/lib/url";
import { getSettings } from "@/lib/store";
import { DEFAULT_SHOP_LOCATION, getLocationsData } from "@/lib/routes-store";
import { CustomerLocationCard } from "@/components/customer-location-card";
import { getCollectionsCrm } from "@/lib/collections-store";
import { CustomerWhatsAppReminderButton } from "@/components/whatsapp-actions";
import { limitFor } from "@/lib/discount-limits";
import { columnsFor } from "@/lib/columns";
import { ColumnsButton } from "@/components/columns-button";
import { DiscountBadge, InvoiceDate, NetPrice } from "@/components/discount-cells";

export const metadata: Metadata = { title: "Customer" };

function pct(n: number) {
  const v = Number(n);
  return `${v.toFixed(Math.abs(v % 1) < 0.005 ? 0 : 2)}%`;
}

function telHref(n: string) {
  return `tel:${n.replace(/[^\d+]/g, "")}`;
}

export default async function CustomerCardPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<SearchParams> }) {
  const user = await requireUser("customers");
  const code = Number((await params).code);
  if (!Number.isInteger(code)) notFound();
  const sp = await searchParams;
  const q = str(sp, "q");
  const sort = readSort(sp, PRODUCT_SORTS, "recent");
  const onlyDiscounted = str(sp, "disc") === "1";
  const priceChanged = str(sp, "changed") === "1";
  const minDiscPct = numFilter(sp, "minpct");

  // Pagination & per-page combo box state (default 10 rows per page for both tables)
  const prodPer = parseCustomerPageSize(str(sp, "per", "10"));
  const rawProdPage = Math.min(100_000, Math.max(1, Math.floor(num(sp, "page", 1))));
  const billPer = parseCustomerPageSize(str(sp, "bper", "10"));
  const rawBillPage = Math.min(100_000, Math.max(1, Math.floor(num(sp, "bpage", 1))));

  const [card, products, initialBillsPage, names, settings, locData, crmData] = await Promise.all([
    getCustomerCard(code),
    customerProducts(code, { q, orderBy: sort.orderBy, onlyDiscounted, minDiscPct, priceChanged }),
    customerBillsPage(code, { offset: (rawBillPage - 1) * billPer.size, pageSize: billPer.size }),
    listCustomerNames(),
    getSettings(),
    getLocationsData(),
    getCollectionsCrm().catch(() => null),
  ]);
  if (!card) notFound();

  const totalProducts = products.length;
  const prodPages = Math.max(1, Math.ceil(totalProducts / prodPer.size));
  const prodPage = Math.min(rawProdPage, prodPages);
  const prodOffset = (prodPage - 1) * prodPer.size;
  const pagedProducts = products.slice(prodOffset, prodOffset + prodPer.size);

  const totalBills = initialBillsPage.total || Number(card.sales.bills || 0);
  const billPages = Math.max(1, Math.ceil(totalBills / billPer.size));
  const billPage = Math.min(rawBillPage, billPages);
  const billOffset = (billPage - 1) * billPer.size;
  const bills =
    billPage !== rawBillPage && totalBills > 0
      ? (await customerBillsPage(code, { offset: billOffset, pageSize: billPer.size })).rows
      : initialBillsPage.rows;
  const savedLocation = locData.customers.find((l) => l.partyCode === code) ?? null;
  const shopOrigin =
    !locData.shop.updatedAt && settings.companyName
      ? {
          ...locData.shop,
          name: `${settings.companyName} (Our Shop)`,
          address: settings.business.address || DEFAULT_SHOP_LOCATION.address,
        }
      : locData.shop;
  const c = card.customer;
  const owes = c.balance < -0.004;
  const settled = Math.abs(c.balance) < 0.005;
  const avgDisc = card.sales.listValue > 0 ? (card.sales.discount / card.sales.listValue) * 100 : 0;
  const canLedger = canAccess(user, "accounts");
  const canSales = canAccess(user, "sales");
  const canItems = canAccess(user, "items");
  const base = `/customers/${code}`;
  const phones = [c.mobile, c.telNo].filter((p): p is string => Boolean(p));
  const waPhone = crmData?.phoneOverrides[String(code)] || savedLocation?.phone || phones[0] || null;
  const todayMs = Date.parse(`${localDay()}T00:00:00Z`);
  const oldestDays = card.pending.oldest
    ? Math.max(0, Math.round((todayMs - new Date(card.pending.oldest).getTime()) / 86_400_000))
    : undefined;
  const H = { sort, base, sp };
  const filtered = Boolean(q || onlyDiscounted || priceChanged || minDiscPct !== null);
  // Discount limit from Settings > Alerts (this customer's own rule, else the one for everyone).
  const limit = limitFor(settings.discountRules, code);
  const over = (p: { discPct: number; discPerUnit: number }) => limit !== null && Math.abs(p.discPerUnit) >= 0.005 && p.discPct > limit + 0.005;
  const overCount = products.filter(over).length;
  const cols = columnsFor(user, "customer-products");
  const HEAD: Record<string, ReactNode> = {
    product: <SortHeader label="Product" k="name" {...H} />,
    invoice: <SortHeader label="Last invoiced" k="recent" dir="desc" className="bg-sunken/45" tip="Date of this customer's latest bill with the product. The chip shows how long ago: green within 30 days, orange within 90, grey older." {...H} />,
    qty: <SortHeader label="Qty" k="qty" dir="desc" className="num" {...H} />,
    listPrice: <SortHeader label="List price" k="listPrice" dir="desc" className="num" tip="The price before any discount (MRP) on that bill." {...H} />,
    discount: <SortHeader label="Discount %" k="discount" dir="desc" className="num bg-coconut-soft/35" tip="Discount on the last bill as a share of the list price. Stronger orange means a bigger discount; red means over this customer's limit. &quot;was&quot; shows the discount on the bill before." {...H} />,
    discUnit: <SortHeader label="Disc. / unit" k="discUnit" dir="desc" className="num" {...H} />,
    discAmount: <SortHeader label="Discount amount" k="discAmount" dir="desc" className="num" {...H} />,
    rate: <SortHeader label="Net price" k="rate" dir="desc" className="num bg-brand-soft/40" tip="What the customer paid per unit after the discount." {...H} />,
    amount: <SortHeader label="Line amount" k="amount" dir="desc" className="num" {...H} />,
    priceNow: <SortHeader label="Price today" k="priceNow" dir="desc" className="num" tip="Today's list price in BUSY for the same unit, to quote the next order. Orange when it has changed since the bill." {...H} />,
    times: <SortHeader label="Times" k="times" dir="desc" className="num" {...H} />,
  };
  const cell = (k: string, p: (typeof products)[number]): ReactNode => {
    const hasDisc = Math.abs(p.discPerUnit) >= 0.005;
    switch (k) {
      case "product":
        return (
          <td>
            {canItems ? (
              <Link href={`/items/${p.itemCode}`} className="font-medium">
                {p.item}
              </Link>
            ) : (
              <span className="font-medium">{p.item}</span>
            )}
            {p.alias && <div className="text-xs text-ink-3">Code {p.alias}</div>}
          </td>
        );
      case "invoice":
        return (
          <td className="bg-sunken/45">
            <InvoiceDate when={p.date} vchNo={p.vchNo} vchCode={p.vchCode} canOpen={canSales} />
          </td>
        );
      case "qty":
        return (
          <td className="num">
            {qty(p.qty)} <span className="text-xs text-ink-3">{p.unit}</span>
            {p.loose && <div className="text-xs text-ink-3">loose, not {p.mainUnit}</div>}
          </td>
        );
      case "listPrice":
        return <td className="num">{money(p.listPrice)}</td>;
      case "discount": {
        const changed = p.prevDiscPct !== null && Math.abs(p.discPct - p.prevDiscPct) >= 0.01;
        return (
          <td className="num bg-coconut-soft/35">
            <DiscountBadge pct={p.discPct} perUnit={p.discPerUnit} listPrice={p.listPrice} rate={p.rate} unit={p.unit} limit={limit} over={over(p)} />
            {over(p) && <div className="mt-0.5 text-xs font-medium text-danger">over {pct(limit!)} limit</div>}
            {changed && (
              <div className="mt-0.5 flex items-center justify-end gap-0.5 text-xs text-ink-3" title="Discount on the bill before this one">
                {p.discPct > (p.prevDiscPct ?? 0) ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
                was {pct(p.prevDiscPct ?? 0)}
              </div>
            )}
          </td>
        );
      }
      case "discUnit":
        return <td className="num">{hasDisc ? money(p.discPerUnit) : ""}</td>;
      case "discAmount":
        return <td className="num">{hasDisc ? money(p.discAmount) : ""}</td>;
      case "rate":
        return (
          <td className="num bg-brand-soft/40">
            <NetPrice rate={p.rate} unit={p.unit} listPrice={p.listPrice} />
          </td>
        );
      case "amount":
        return <td className="num">{money(p.amount)}</td>;
      case "priceNow": {
        const priceMoved = Math.abs(p.priceNow - p.listPrice) >= 0.005;
        return (
          <td className="num">
            <span className={priceMoved ? "font-medium text-coconut-ink" : undefined}>{money(p.priceNow)}</span>
            <div className="text-xs text-ink-3">{p.loose ? `loose, per ${p.unit}` : `counter ${money(p.counterNow)}`}</div>
            {priceMoved && <div className="text-xs text-coconut-ink">changed since bill</div>}
          </td>
        );
      }
      case "times":
        return (
          <td className="num">
            {int(p.times)}
            <div className="text-xs text-ink-3">{qty(p.totalQty)} total</div>
          </td>
        );
      default:
        return null;
    }
  };

  return (
    <>
      <TrackRecentCustomer code={code} name={c.name} />

      <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2">
        <Link href="/customers" className="-ml-1 inline-flex min-h-9 items-center text-sm text-ink-3 hover:text-ink">
          &lsaquo; Customers
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <QuickLookupTrigger variant="page" partyCode={code} label="Quick prices & discounts" />
          <div className="hidden md:block">
            <CustomerSwitcher current={code} customers={names} />
          </div>
        </div>
      </div>

      {/* Identity on the left, the balance band — what they owe right now — on the right (on top on phones). */}
      <section className="-mx-4 mb-5 grid overflow-hidden border-y border-rule bg-surface sm:mx-0 sm:rounded-xl sm:border xl:grid-cols-[minmax(0,1fr)_minmax(19rem,24rem)]">
        <div className={`order-first flex min-w-0 flex-col justify-center gap-1 px-5 py-5 xl:order-last xl:border-l xl:border-rule ${owes ? "bg-coconut-soft" : "bg-credit-soft"}`}>
          <div className={`text-sm font-medium ${owes ? "text-coconut-ink" : "text-credit"}`}>
            {owes ? "Owes the shop now" : settled ? "Fully settled" : "Shop holds in advance"}
          </div>
          <div data-sensitive className="tnum font-display text-3xl font-extrabold leading-none tracking-tight text-ink sm:text-[2.6rem] md:text-5xl">{money(Math.abs(c.balance))}</div>
          <div data-sensitive className="mt-1 text-[0.8125rem] leading-relaxed text-ink-2">
            Ledger balance {drCr(c.balance)}
            {card.pending.count > 0 && (
              <span className="block">
                {int(card.pending.count)} unpaid bill{card.pending.count === 1 ? "" : "s"} worth {money(-card.pending.amount)}, oldest {date(card.pending.oldest)}
              </span>
            )}
            {card.pending.onAccount > 0.004 && <span className="block">{money(card.pending.onAccount)} paid on account, not yet matched to bills</span>}
          </div>
          <div className="no-print mt-2.5 flex flex-wrap items-center gap-3">
            {canLedger && (
              <Link href={`/accounts/${code}`} className="inline-flex min-h-9 items-center text-sm font-semibold text-brand-strong hover:underline">
                Open full ledger
              </Link>
            )}
            {owes && (
              <Link href="/collections" className="inline-flex min-h-9 items-center text-xs font-semibold text-coconut-ink hover:underline">
                Collections queue
              </Link>
            )}
          </div>
          {owes && (
            <div className="mt-2">
              <CustomerWhatsAppReminderButton
                companyName={settings.companyName}
                shopPhone={settings.business.phone}
                customerName={c.name}
                customerPhone={waPhone}
                totalOwed={Math.abs(c.balance)}
                oldestDays={oldestDays}
              />
            </div>
          )}
        </div>

        <div className="min-w-0 px-5 py-5">
          <h1 className="font-display text-[1.7rem] font-bold leading-tight tracking-tight md:text-3xl">{c.name}</h1>
          <p className="mt-1 text-sm text-ink-3">{[c.address1, c.address2].filter(Boolean).join(", ") || c.groupName}</p>
          {phones.length > 0 && (
            <div className="no-print mt-3 flex flex-wrap gap-2">
              {phones.map((p) => (
                <a
                  key={p}
                  href={telHref(p)}
                  className="inline-flex h-11 items-center gap-2 rounded-full border border-rule bg-surface px-4 text-sm font-medium text-brand-strong hover:border-brand md:h-9"
                >
                  <Phone size={15} /> {p}
                </a>
              ))}
            </div>
          )}
          <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 text-sm sm:grid-cols-4 sm:gap-x-6">
            <div className="min-w-0">
              <dt className="text-xs text-ink-3">Last bill</dt>
              <dd data-sensitive className="font-medium">{card.sales.lastBill ? date(card.sales.lastBill) : "Never bought"}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-3">Last payment</dt>
              <dd data-sensitive className="font-medium">
                {c.lastPayment ? (
                  <>
                    <span>{money(c.lastPaymentAmount)}</span> <span className="block text-xs font-normal text-ink-3">on {date(c.lastPayment)}</span>
                  </>
                ) : (
                  "None recorded"
                )}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-3">Bought so far</dt>
              <dd data-sensitive className="font-medium">
                <span>{money(card.sales.amount)}</span> <span className="block text-xs font-normal text-ink-3">in {int(card.sales.bills)} bills</span>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-ink-3">Average discount</dt>
              <dd data-sensitive className="font-medium">
                <span>{pct(avgDisc)}</span> <span className="block text-xs font-normal text-ink-3">{money(card.sales.discount)} saved</span>
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <CustomerLocationCard
        partyCode={code}
        partyName={c.name}
        town={c.address1}
        address={[c.address1, c.address2].filter(Boolean).join(", ") || null}
        phone={c.mobile || c.telNo}
        initialLocation={savedLocation}
        shop={shopOrigin}
      />

      <Panel
        title="Last discount on each product"
        aside={
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5">
            <span>
              {int(totalProducts)} product{totalProducts === 1 ? "" : "s"}
              {filtered ? " matching the filters" : ""}
              {limit !== null && (
                <span className={overCount ? "font-medium text-danger" : undefined}>
                  , limit {pct(limit)}
                  {overCount ? `, ${int(overCount)} over` : ""}
                </span>
              )}
            </span>
            {totalProducts > 0 && (
              <PerPageSelect
                base={base}
                sp={sp}
                perParam="per"
                pageParam="page"
                value={prodPer.key}
                unit="products"
                ariaLabel="Products per page"
              />
            )}
          </div>
        }
        className="mb-5"
      >
        <form method="get" className="no-print flex flex-col gap-3 border-b border-rule px-4 py-3 md:flex-row md:flex-wrap md:items-end">
          {prodPer.key !== "10" && <input type="hidden" name="per" value={prodPer.key} />}
          {billPer.key !== "10" && <input type="hidden" name="bper" value={billPer.key} />}
          {billPage > 1 && <input type="hidden" name="bpage" value={String(billPage)} />}
          <Field label="Find a product" className="md:min-w-56 md:flex-1">
            <input name="q" type="search" defaultValue={q} placeholder="Name or item code" className="field-input md:w-full" />
          </Field>
          <Field label="Min. discount %">
            <input name="minpct" type="number" inputMode="decimal" min={0} max={100} step="any" defaultValue={minDiscPct ?? ""} placeholder="Any" className="field-input md:w-24" />
          </Field>
          <SortSelect
            sort={sort}
            choices={[
              ["recent", "desc", "Most recent bill"],
              ["name", "asc", "Product A–Z"],
              ["discount", "desc", "Highest discount %"],
              ["discount", "asc", "Lowest discount %"],
              ["discAmount", "desc", "Largest discount amount"],
              ["amount", "desc", "Largest line amount"],
              ["times", "desc", "Bought most often"],
            ]}
          />
          <div className="flex flex-col gap-1 pb-0.5 text-sm text-ink-2 md:text-[0.8125rem]">
            <label className="flex min-h-11 items-center gap-2.5 md:min-h-6 md:gap-2">
              <input type="checkbox" name="disc" value="1" defaultChecked={onlyDiscounted} className="h-5 w-5 accent-brand md:h-4 md:w-4" /> Only discounted
            </label>
            <label className="flex min-h-11 items-center gap-2.5 md:min-h-6 md:gap-2">
              <input type="checkbox" name="changed" value="1" defaultChecked={priceChanged} className="h-5 w-5 accent-brand md:h-4 md:w-4" /> Price changed since bill
            </label>
          </div>
          <button type="submit" className="h-11 rounded-lg bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-strong md:h-9 md:rounded-md md:px-4 md:text-[0.8125rem]">
            Show
          </button>
          <div className="flex items-end gap-2 md:ml-auto">
            {filtered && (
              <Link
                href={hrefWith(
                  base,
                  {},
                  {
                    per: prodPer.key === "10" ? null : prodPer.key,
                    bper: billPer.key === "10" ? null : billPer.key,
                    bpage: billPage > 1 ? billPage : null,
                  },
                )}
                className="inline-flex h-11 items-center px-2 text-sm text-ink-3 hover:text-ink md:h-9 md:text-[0.8125rem]"
              >
                Clear
              </Link>
            )}
            <ButtonLink href={hrefWith("/api/export/customer-products", { party: String(code), q, sort: `${sort.key}:${sort.dir}`, disc: onlyDiscounted ? "1" : "", changed: priceChanged ? "1" : "", minpct: minDiscPct === null ? "" : String(minDiscPct) })} prefetch={false} icon={<Download size={16} />}>
              Export CSV
            </ButtonLink>
            <PrintButton />
            <ColumnsButton user={user} screen="customer-products" at="lg" />
          </div>
        </form>

        {pagedProducts.length ? (
          <>
            <DesktopTable at="lg">
              <table className="ledger">
                <thead>
                  <tr>
                    <NoHead />
                    {cols.map((k) => (
                      <Fragment key={k}>{HEAD[k]}</Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pagedProducts.map((p, idx) => (
                    <tr key={p.itemCode}>
                      <NoCell n={prodOffset + idx + 1} />
                      {cols.map((k) => (
                        <Fragment key={k}>{cell(k, p)}</Fragment>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </DesktopTable>
            <MobileList at="lg">
              {pagedProducts.map((p) => {
                const hasDisc = Math.abs(p.discPerUnit) >= 0.005;
                const changed = p.prevDiscPct !== null && Math.abs(p.discPct - p.prevDiscPct) >= 0.01;
                const priceMoved = Math.abs(p.priceNow - p.listPrice) >= 0.005;
                return (
                  <MobileRow
                    key={p.itemCode}
                    href={canItems ? `/items/${p.itemCode}` : undefined}
                    title={p.item}
                    subtitle={
                      <>
                        {p.vchNo} on {date(p.date)}
                        {p.alias && <>, code {p.alias}</>}
                      </>
                    }
                    badge={
                      hasDisc ? (
                        <Tag tone={over(p) ? "red" : "amber"} size="lg">
                          {pct(p.discPct)} off{over(p) ? `, limit ${pct(limit!)}` : ""}
                        </Tag>
                      ) : (
                        <span className="text-xs text-ink-3">no discount</span>
                      )
                    }
                    value={money(p.rate)}
                    valueNote="net rate"
                    meta={
                      <>
                        <Meta label="List">{money(p.listPrice)}</Meta>
                        {hasDisc && <Meta label="Off / unit">{money(p.discPerUnit)}</Meta>}
                        {hasDisc && <Meta label="Discount">{money(p.discAmount)}</Meta>}
                        <Meta label="Qty">
                          {qty(p.qty)} {p.unit}
                          {p.loose ? " loose" : ""}
                        </Meta>
                        <span className={priceMoved ? "text-coconut-ink" : undefined}>
                          Today <span className="tnum font-medium">{money(p.priceNow)}</span>
                          {p.loose ? ` / ${p.unit}` : ""}
                          {priceMoved && " (changed)"}
                        </span>
                        {changed && <span>Before that {pct(p.prevDiscPct ?? 0)}</span>}
                      </>
                    }
                  />
                );
              })}
            </MobileList>
          </>
        ) : (
          <Empty>{filtered ? "No products match these filters. Clear them to see everything this customer bought." : "This customer has no sales bills yet."}</Empty>
        )}
        <Pagination
          base={base}
          sp={sp}
          page={prodPage}
          pageSize={prodPer.size}
          total={totalProducts}
          pageParam="page"
          unit={totalProducts === 1 ? "product" : "products"}
          scroll={false}
          perSelect={
            <PerPageSelect
              base={base}
              sp={sp}
              perParam="per"
              pageParam="page"
              value={prodPer.key}
              unit="products"
              ariaLabel="Products per page"
            />
          }
        />
        <p className="border-t border-rule px-4 py-2.5 text-xs text-ink-3">
          Discount % is the discount per unit divided by the list price on that bill. Price today is the current list price (MRP) in BUSY, or the loose price per kg or
          litre when the last bill sold it loose, so it is always in the same unit as the bill. It is marked when it differs from the list price on the last bill.
        </p>
      </Panel>

      <Panel
        title="Latest bills"
        aside={
          <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5">
            <span>
              {int(totalBills)} bill{totalBills === 1 ? "" : "s"}
            </span>
            {totalBills > 0 && (
              <PerPageSelect
                base={base}
                sp={sp}
                perParam="bper"
                pageParam="bpage"
                value={billPer.key}
                unit="bills"
                ariaLabel="Bills per page"
              />
            )}
          </div>
        }
      >
        {bills.length ? (
          <>
            <DesktopTable at="lg">
              <table className="ledger">
                <thead>
                  <tr>
                    <NoHead />
                    <th>Date</th>
                    <th>Bill</th>
                    <th className="num">Lines</th>
                    <th className="num">List value</th>
                    <th className="num">Discount</th>
                    <th className="num">Discount %</th>
                    <th className="num">Bill amount</th>
                    <th>Paid by</th>
                  </tr>
                </thead>
                <tbody>
                  {bills.map((b, idx) => {
                    const disc = Number(b.lineDiscount) + Number(b.billDiscount);
                    const paid = [b.cash ? `cash ${money(b.cash)}` : "", b.card ? `card ${money(b.card)}` : "", b.cheque ? `cheque ${money(b.cheque)}` : ""].filter(Boolean).join(", ");
                    return (
                      <tr key={b.vchCode}>
                        <NoCell n={billOffset + idx + 1} />
                        <td className="whitespace-nowrap">{date(b.date)}</td>
                        <td className="whitespace-nowrap font-medium">{canSales ? <Link href={`/sales/${b.vchCode}`}>{b.vchNo}</Link> : b.vchNo}</td>
                        <td className="num">{int(b.lines)}</td>
                        <td className="num">{money(b.listValue)}</td>
                        <td className="num">{disc >= 0.005 ? money(disc) : ""}</td>
                        <td className="num">{disc >= 0.005 && b.listValue > 0 ? pct((disc / b.listValue) * 100) : ""}</td>
                        <td className="num font-semibold">{money(b.amount)}</td>
                        <td className="text-ink-2">{paid || <span className="text-ink-3">on account</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </DesktopTable>
            <MobileList at="lg">
              {bills.map((b) => {
                const disc = Number(b.lineDiscount) + Number(b.billDiscount);
                const paid = [b.cash ? "cash" : "", b.card ? "card" : "", b.cheque ? "cheque" : ""].filter(Boolean).join(" + ");
                return (
                  <MobileRow
                    key={b.vchCode}
                    href={canSales ? `/sales/${b.vchCode}` : undefined}
                    title={b.vchNo}
                    subtitle={`${date(b.date)}, ${int(b.lines)} line${b.lines === 1 ? "" : "s"}`}
                    value={money(b.amount)}
                    valueNote={paid || "on account"}
                    meta={
                      disc >= 0.005 ? (
                        <>
                          <Meta label="List">{money(b.listValue)}</Meta>
                          <Meta label="Discount">{money(disc)}</Meta>
                          {b.listValue > 0 && <Meta label="Off">{pct((disc / b.listValue) * 100)}</Meta>}
                        </>
                      ) : undefined
                    }
                  />
                );
              })}
            </MobileList>
          </>
        ) : (
          <Empty>No sales bills for this customer.</Empty>
        )}
        <Pagination
          base={base}
          sp={sp}
          page={billPage}
          pageSize={billPer.size}
          total={totalBills}
          pageParam="bpage"
          unit={totalBills === 1 ? "bill" : "bills"}
          scroll={false}
          perSelect={
            <PerPageSelect
              base={base}
              sp={sp}
              perParam="bper"
              pageParam="bpage"
              value={billPer.key}
              unit="bills"
              ariaLabel="Bills per page"
            />
          }
        />
      </Panel>

      {!canLedger && owes && (
        <div className="mt-4">
          <Notice>Ask an administrator for &ldquo;Accounts &amp; ledgers&rdquo; access to see the full statement behind this balance.</Notice>
        </div>
      )}
      <p className="mt-3 text-xs text-ink-3">
        Balance as of the last voucher in BUSY, including the opening balance of {drCr(c.openingFy)} brought forward.
      </p>
    </>
  );
}
