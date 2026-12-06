import Link from "next/link";
import type { Metadata } from "next";
import { Search } from "lucide-react";
import { hrefWith } from "@/lib/url";
import { oneOf } from "@/lib/sort";
import { canAccess, requireUser } from "@/lib/auth/session";
import { str, type SearchParams } from "@/lib/queries/common";
import { loadProductSales, searchBills, searchCustomers, searchProducts } from "@/lib/queries/search";
import { DesktopTable, DrCr, Empty, MobileList, MobileRow, PageHeader, Panel } from "@/components/ui";
import { RecentCustomers } from "@/components/recent-customers";
import { ProductSalesSummary } from "@/components/product-sales";
import { PERS } from "@/lib/search-period";
import { date, int, isDay, money, qty } from "@/lib/format";

export const metadata: Metadata = { title: "Search" };

/** "First 8, show more" when searching everything; just the count once already looking in one place. */
function MoreLink({ scope, k, n, sp, latest }: { scope: string; k: string; n: number; sp: SearchParams; latest?: boolean }) {
  const shown = `${latest ? "latest" : "first"} ${n}`;
  if (scope !== "all") return <>{shown}</>;
  return (
    <Link href={hrefWith("/search", sp, { in: k })} className="relative text-brand-strong after:absolute after:-inset-x-2 after:-inset-y-3 hover:underline">
      {shown}, show more
    </Link>
  );
}

/** Results per kind: a few of each when searching everything, more when looking in one place. */
const LIMITS = { all: { customers: 8, products: 10, bills: 8 }, one: 50 } as const;

export default async function SearchPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser();
  const sp = (await searchParams) ?? {};
  const q = str(sp, "q").slice(0, 80);
  const canCustomers = canAccess(user, "customers");
  const canProducts = canAccess(user, "items") || canAccess(user, "pricelist");
  const canBills = canAccess(user, "sales");
  const scopes = [
    { key: "all", label: "Everything", ok: true },
    { key: "customers", label: "Customers", ok: canCustomers },
    { key: "products", label: "Products", ok: canProducts },
    { key: "bills", label: "Bills", ok: canBills },
  ].filter((s) => s.ok);
  const scope = oneOf(sp, "in", scopes.map((s) => s.key));
  const wants = (k: string) => scope === "all" || scope === k;
  const limit = (k: keyof typeof LIMITS.all) => (scope === "all" ? LIMITS.all[k] : LIMITS.one);

  // Products on their own, for people who may see item sales: what each sold in a day, month or financial year.
  const canItems = canAccess(user, "items");
  const withSales = Boolean(q) && canItems && scope === "products";
  const loaded = withSales ? await loadProductSales(q, sp, LIMITS.one) : null;
  const { span = null, period = null, data: sales = null, order = "name" } = loaded ?? {};

  const [customers, products, bills] = q
    ? await Promise.all([
        canCustomers && wants("customers") ? searchCustomers(q, limit("customers")) : Promise.resolve([]),
        sales ? Promise.resolve(sales.rows) : canProducts && wants("products") ? searchProducts(q, limit("products")) : Promise.resolve([]),
        canBills && wants("bills") ? searchBills(q, limit("bills")) : Promise.resolve([]),
      ])
    : [[], [], []];
  const capped = (n: number, k: keyof typeof LIMITS.all) => n >= limit(k);
  const nothing = q && !customers.length && !products.length && !bills.length;
  const parts = [canCustomers && "customers", canProducts && "products", canBills && "bill numbers"].filter(Boolean) as string[];
  const what = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];

  return (
    <>
      <PageHeader title="Search" description={`Find ${what || "records"} in one place.`} />
      <form action="/search" method="get" role="search" className="no-print relative mb-5">
        <Search size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-3" />
        <input
          name="q"
          type="search"
          defaultValue={q}
          autoFocus={!q}
          placeholder="Name, phone, product, item code or bill number"
          aria-label="Search"
          className="h-12 w-full rounded-xl border border-rule bg-surface pl-11 pr-4 text-base focus:border-brand focus:outline-none focus:ring-3 focus:ring-brand-soft"
        />
        {scope !== "all" && <input type="hidden" name="in" value={scope} />}
        {/* Searching again keeps the sales period and order. */}
        {scope === "products" && PERS.includes(str(sp, "per") as (typeof PERS)[number]) && <input type="hidden" name="per" value={str(sp, "per")} />}
        {scope === "products" && isDay(str(sp, "on")) && <input type="hidden" name="on" value={str(sp, "on")} />}
        {scope === "products" && order === "sales" && <input type="hidden" name="order" value="sales" />}
      </form>
      {scopes.length > 2 && (
        <nav aria-label="Look in" className="no-print -mx-1 -mt-2 mb-5 flex gap-2 overflow-x-auto px-1">
          {scopes.map((s) => (
            <Link
              key={s.key}
              href={hrefWith("/search", sp, { in: s.key === "all" ? null : s.key })}
              aria-current={scope === s.key ? "page" : undefined}
              className={`inline-flex h-10 shrink-0 items-center rounded-full border px-4 text-sm lg:h-8 lg:text-xs ${
                scope === s.key ? "border-brand bg-brand-soft font-semibold text-brand-strong" : "border-rule text-ink-2 hover:border-brand"
              }`}
            >
              {s.label}
            </Link>
          ))}
        </nav>
      )}

      {!q && canCustomers && <RecentCustomers />}
      {!q && <p className="text-sm text-ink-3">Type at least part of a name. Item codes and bill numbers like W-0245 also work.</p>}
      {nothing && (
        <Empty>
          {scope === "all" ? (
            <>Nothing matches &ldquo;{q}&rdquo;. Check the spelling, or try fewer letters.</>
          ) : (
            <>
              No {scopes.find((s) => s.key === scope)?.label.toLowerCase()} match &ldquo;{q}&rdquo;.{" "}
              <Link href={hrefWith("/search", sp, { in: null })} className="text-brand-strong hover:underline">
                Search everything
              </Link>
            </>
          )}
        </Empty>
      )}

      {sales && period && span && products.length > 0 && <ProductSalesSummary q={q} sp={sp} period={period} span={span} data={sales} />}

      <div className={`grid gap-5 ${scope === "all" ? "md:grid-cols-2 xl:grid-cols-3" : sales ? "grid-cols-1" : "max-w-3xl"}`}>
        {customers.length > 0 && (
          <Panel title="Customers" aside={capped(customers.length, "customers") ? <MoreLink scope={scope} k="customers" n={customers.length} sp={sp} /> : undefined}>
            <ul className="divide-y divide-rule">
              {customers.map((c) => (
                <MobileRow
                  key={c.code}
                  href={`/customers/${c.code}`}
                  title={c.name}
                  subtitle={[c.town, c.mobile].filter(Boolean).join(", ") || undefined}
                  value={<DrCr value={c.balance} />}
                />
              ))}
            </ul>
          </Panel>
        )}
        {products.length > 0 && sales && period && (
          <Panel
            title="Products"
            aside={
              <span className="flex items-center gap-3">
                {sales.matched > products.length && <span className="hidden sm:inline">first {int(products.length)} of {int(sales.matched)}</span>}
                <nav aria-label="Order" className="flex gap-1">
                  {(
                    [
                      ["name", "A–Z"],
                      ["sales", "Best selling"],
                    ] as const
                  ).map(([k, label]) => (
                    <Link
                      key={k}
                      href={hrefWith("/search", sp, { order: k === "name" ? null : k })}
                      scroll={false}
                      aria-current={order === k ? "true" : undefined}
                      className={`inline-flex h-9 items-center whitespace-nowrap rounded-full border px-3 text-sm lg:h-7 lg:text-xs ${
                        order === k ? "border-brand bg-brand-soft font-semibold text-brand-strong" : "border-rule text-ink-2 hover:border-brand"
                      }`}
                    >
                      {label}
                    </Link>
                  ))}
                </nav>
              </span>
            }
          >
            <MobileList>
              {sales.rows.map((p) => (
                <MobileRow
                  key={p.code}
                  href={hrefWith(`/items/${p.code}`, { from: period.range.from, to: period.range.to })}
                  title={p.name}
                  subtitle={[p.alias && `Code ${p.alias}`, p.unit].filter(Boolean).join(", ") || undefined}
                  value={p.amount ? money(p.amount) : <span className="font-normal text-ink-3">Not sold</span>}
                  valueNote={p.qty ? <span data-sensitive>{`${qty(p.qty)} ${p.unit ?? ""} sold, ${int(p.bills)} ${p.bills === 1 ? "bill" : "bills"}`}</span> : undefined}
                  meta={
                    <span>
                      List {money(p.retail)}, counter {money(p.wholesale)}
                    </span>
                  }
                />
              ))}
            </MobileList>
            <DesktopTable>
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th className="num">List price</th>
                    <th className="num">Counter price</th>
                    <th className="num">Sold</th>
                    <th className="num">Sales</th>
                    <th className="num">Bills</th>
                  </tr>
                </thead>
                <tbody>
                  {sales.rows.map((p) => (
                    <tr key={p.code}>
                      <td>
                        <Link href={hrefWith(`/items/${p.code}`, { from: period.range.from, to: period.range.to })} className="-my-1.5 inline-block py-1.5 font-medium">
                          {p.name}
                        </Link>
                        <div className="text-xs text-ink-3">{[p.alias && `Code ${p.alias}`, p.unit].filter(Boolean).join(", ")}</div>
                      </td>
                      <td className="num">{money(p.retail)}</td>
                      <td className="num">{money(p.wholesale)}</td>
                      <td className="num">{p.qty ? `${qty(p.qty)} ${p.unit ?? ""}` : <span className="text-ink-3">–</span>}</td>
                      <td className="num font-semibold">{p.amount ? money(p.amount) : <span className="font-normal text-ink-3">–</span>}</td>
                      <td className="num">{p.bills ? int(p.bills) : <span className="text-ink-3">–</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DesktopTable>
          </Panel>
        )}
        {products.length > 0 && !sales && (
          <Panel title="Products" aside={capped(products.length, "products") ? <MoreLink scope={scope} k="products" n={products.length} sp={sp} /> : undefined}>
            <ul className="divide-y divide-rule">
              {products.map((p) => (
                <MobileRow
                  key={p.code}
                  href={canAccess(user, "items") ? `/items/${p.code}` : `/price-list?q=${encodeURIComponent(p.alias || p.name)}`}
                  title={p.name}
                  subtitle={[p.alias && `Code ${p.alias}`, p.unit].filter(Boolean).join(", ") || undefined}
                  value={money(p.retail)}
                  valueNote={`list, counter ${money(p.wholesale)}`}
                />
              ))}
            </ul>
            {canItems && scope === "all" && (
              <div className="border-t border-rule px-4 py-2.5 text-sm">
                <Link href={hrefWith("/search", sp, { in: "products" })} className="relative font-medium text-brand-strong after:absolute after:-inset-x-2 after:-inset-y-3 hover:underline">
                  Quantity sold and sales by day, month or year
                </Link>
              </div>
            )}
          </Panel>
        )}
        {bills.length > 0 && (
          <Panel title="Sales bills" aside={capped(bills.length, "bills") ? <MoreLink scope={scope} k="bills" n={bills.length} sp={sp} latest /> : undefined}>
            <ul className="divide-y divide-rule">
              {bills.map((b) => (
                <MobileRow key={b.vchCode} href={`/sales/${b.vchCode}`} title={b.vchNo} subtitle={`${date(b.date)}${b.party ? `, ${b.party}` : ""}`} value={money(b.amount)} />
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </>
  );
}
