import Link from "next/link";
import type { Metadata } from "next";
import { Download } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { num, page, str, type SearchParams } from "@/lib/queries/common";
import { loadProductSales } from "@/lib/queries/search";
import { ITEM_SORTS, SOLD_FILTERS, STOCK_FILTERS, UNIT_FILTERS, listItemSuppliers, listItems, type SoldFilter, type StockFilter, type UnitFilter } from "@/lib/queries/items";
import { conversionText, hasAltUnit, inAltUnits } from "@/lib/units";
import { getPriceLevels } from "@/lib/price-levels";
import { numFilter, oneOf, readSort } from "@/lib/sort";
import { RangeFields, SortHeader, SortSelect } from "@/components/sort";
import { SearchSelect } from "@/components/search-select";
import { ProductSalesSummary } from "@/components/product-sales";
import { HoldToRevealCost } from "@/components/hold-to-reveal-cost";
import { ButtonLink, DesktopTable, Empty, Field, FilterBar, Meta, MobileList, MobileRow, NoCell, NoHead, PageHeader, Pagination, Panel, Tag } from "@/components/ui";
import { date, int, money, qty } from "@/lib/format";
import { hrefWith } from "@/lib/url";

export const metadata: Metadata = { title: "Items & stock" };

export default async function ItemsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser("items");
  const isAdminRole = user.role === "admin";
  const canSeeCost = isAdminRole && user.authLevel === "full";
  const costLockedByQuickPin = isAdminRole && user.authLevel !== "full";
  const levels = await getPriceLevels();
  const sp = await searchParams;
  const q = str(sp, "q");
  const stock = oneOf(sp, "stock", Object.keys(STOCK_FILTERS) as StockFilter[]);
  const sold = oneOf(sp, "sold", Object.keys(SOLD_FILTERS) as SoldFilter[]);
  const units = oneOf(sp, "units", Object.keys(UNIT_FILTERS) as UnitFilter[]);
  const rawSort = readSort(sp, ITEM_SORTS, "name");
  const sort =
    !canSeeCost && (rawSort.key === "purchasePrice" || rawSort.key === "value")
      ? readSort({}, ITEM_SORTS, "name")
      : rawSort;
  const supplier = num(sp, "supplier");
  const minPrice = numFilter(sp, "min");
  const maxPrice = numFilter(sp, "max");
  const pg = page(sp, 50);
  // A name or code search also shows what the matching products sold, by day, month or year (?per=, ?on=).
  const [{ rows, total }, suppliers, sales] = await Promise.all([
    listItems({ q, stock, sold, units, orderBy: sort.orderBy, supplier, minPrice, maxPrice, offset: pg.offset, pageSize: pg.pageSize }),
    listItemSuppliers(),
    q ? loadProductSales(q, sp, 1) : null,
  ]);
  const per = str(sp, "per");
  const on = str(sp, "on");
  const narrowed = stock !== "all" || sold !== "any" || units !== "any" || Boolean(supplier) || minPrice !== null || maxPrice !== null;
  const H = { sort, base: "/items", sp };

  return (
    <>
      <PageHeader
        title="Items & stock"
        description="Current stock is the opening stock plus every purchase, sale, return and stock journal recorded in BUSY. Stock value uses the purchase price."
        actions={
          <ButtonLink href={hrefWith("/api/export/items", sp, { page: null })} prefetch={false} icon={<Download size={16} />}>
            Export CSV
          </ButtonLink>
        }
      />
      <FilterBar
        resetHref="/items"
        activeCount={[stock !== "all", sold !== "any", units !== "any", supplier, minPrice !== null || maxPrice !== null, !sort.isDefault].filter(Boolean).length}
        primary={
          <Field label="Name (English / Sinhala) or code">
            <input name="q" type="search" defaultValue={q} placeholder="e.g. UREA, වොවෝ or 114" className="field-input md:w-full" />
          </Field>
        }
      >
        {(per === "day" || per === "year") && <input type="hidden" name="per" value={per} />}
        {/^\d{4}-\d{2}-\d{2}$/.test(on) && <input type="hidden" name="on" value={on} />}
        <Field label="Stock">
          <select name="stock" defaultValue={stock} className="field-input">
            <option value="all">All items</option>
            <option value="inStock">In stock</option>
            <option value="zero">Out of stock</option>
            <option value="negative">Negative stock</option>
          </select>
        </Field>
        <SearchSelect
          name="supplier"
          label="Supplier"
          emptyLabel="All suppliers"
          searchPlaceholder="Type a supplier name"
          defaultValue={supplier ? String(supplier) : ""}
          options={suppliers.map((s) => ({ value: String(s.code), label: s.name, hint: `${int(s.items)} item${s.items === 1 ? "" : "s"}` }))}
        />
        <Field label="Last sold">
          <select name="sold" defaultValue={sold} className="field-input">
            <option value="any">Any time</option>
            <option value="sold30">In the last 30 days</option>
            <option value="notSold30">Not in the last 30 days</option>
            <option value="notSold90">Not in the last 90 days</option>
            <option value="never">Never sold</option>
          </select>
        </Field>
        <Field label="Units">
          <select name="units" defaultValue={units} className="field-input">
            <option value="any">Any</option>
            <option value="two">Has a second unit</option>
            <option value="loose">Has a loose price</option>
          </select>
        </Field>
        <RangeFields label={`${levels.list.label}, LKR`} minName="min" maxName="max" min={minPrice} max={maxPrice} placeholderMin="From" placeholderMax="To" />
        <SortSelect
          sort={sort}
          choices={[
            ["name", "asc", "Name A–Z"],
            ["code", "asc", "Item code"],
            ["stock", "desc", "Highest stock"],
            ["stock", "asc", "Lowest stock"],
            ...(canSeeCost ? ([["value", "desc", "Highest stock value"]] as [string, "asc" | "desc", string][]) : []),
            ["salePrice", "desc", "Highest list price"],
            ["salePrice", "asc", "Lowest list price"],
            ["wholesalePrice", "desc", "Highest counter price"],
            ["lastSale", "desc", "Recently sold"],
            ["lastSale", "asc", "Longest since sold"],
            ["supplier", "asc", "Supplier A–Z"],
          ]}
        />
      </FilterBar>

      {/* Nothing matches: no panel of zeros, the list below says so. */}
      {sales && sales.data.matched > 0 && (
        <>
          <ProductSalesSummary basePath="/items" q={q} sp={sp} period={sales.period} span={sales.span} data={sales.data} />
          {narrowed && (
            <p className="-mt-3 mb-5 text-xs text-ink-3">
              Sales above cover every product matching &ldquo;{q}&rdquo;; the stock, supplier, price and other filters only narrow the list below.
            </p>
          )}
        </>
      )}

      <Panel title="Items" aside={total ? `${int(total)} item${total === 1 ? "" : "s"}` : undefined}>
        {rows.length ? (
          <>
          <MobileList at="lg">
            {rows.map((r) => (
              <MobileRow
                key={r.code}
                href={`/items/${r.code}`}
                title={r.name}
                badge={
                  r.deactivated ? (
                    <Tag tone="red">Deactivated</Tag>
                  ) : r.blocked ? (
                    <Tag tone="red">Blocked</Tag>
                  ) : canSeeCost && r.purchasePrice > 0 && ((r.wholesalePrice > 0 && r.wholesalePrice < r.purchasePrice - 0.005) || (r.salePrice > 0 && r.salePrice < r.purchasePrice - 0.005)) ? (
                    <Tag tone="amber">Below cost</Tag>
                  ) : undefined
                }
                subtitle={[r.nameSl && r.nameSl !== r.name ? r.nameSl : null, r.alias && `Code ${r.alias}`, r.supplier].filter(Boolean).join(" · ") || undefined}
                value={<span className={r.stock < -0.0005 ? "text-danger" : undefined}>{qty(r.stock)}</span>}
                valueNote={
                  hasAltUnit(r) ? `${r.unit} = ${qty(inAltUnits(r.stock, r.conv))} ${r.altUnit}` : `${r.unit ?? "units"} in stock`
                }
                meta={
                  <>
                    <Meta label={levels.list.short}>{money(r.salePrice)}</Meta>
                    <Meta label={levels.counter.short}>{money(r.wholesalePrice)}</Meta>
                    {hasAltUnit(r) && r.loosePrice > 0 && (
                      <Meta label={levels.loose.short}>
                        {money(r.loosePrice)} / {r.altUnit}
                      </Meta>
                    )}
                    {hasAltUnit(r) && <span>{conversionText(r)}</span>}
                    {r.lastSale && <Meta label="Last sold">{date(r.lastSale)}</Meta>}
                  </>
                }
              />
            ))}
          </MobileList>
          <DesktopTable at="lg">
            <table className="ledger">
              <thead>
                <tr>
                  <NoHead />
                  <SortHeader label="Code" k="code" {...H} />
                  <SortHeader label="Item" k="name" {...H} />
                  <SortHeader label="Unit" k="unit" {...H} />
                  <SortHeader label={levels.list.short} k="salePrice" dir="desc" className="num" {...H} />
                  <SortHeader label={levels.counter.short} k="wholesalePrice" dir="desc" className="num" {...H} />
                  {canSeeCost ? (
                    <SortHeader label={levels.purchase.short} k="purchasePrice" dir="desc" className="num" {...H} />
                  ) : costLockedByQuickPin ? (
                    <th className="num">{levels.purchase.short}</th>
                  ) : null}
                  <SortHeader label="Stock" k="stock" dir="desc" className="num" {...H} />
                  {canSeeCost ? (
                    <SortHeader label="Stock value" k="value" dir="desc" className="num" {...H} />
                  ) : costLockedByQuickPin ? (
                    <th className="num">Stock value</th>
                  ) : null}
                  <SortHeader label="Last sold" k="lastSale" dir="desc" {...H} />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => (
                  <tr key={r.code}>
                    <NoCell n={pg.offset + idx + 1} />
                    <td className="text-ink-3">{r.alias}</td>
                    <td>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link href={`/items/${r.code}`} className="font-medium">
                          {r.name}
                        </Link>
                        {r.deactivated && <Tag tone="red">Deactivated in BUSY</Tag>}
                        {!r.deactivated && r.blocked && <Tag tone="red">Blocked in BUSY</Tag>}
                        {canSeeCost && !r.deactivated && !r.blocked && r.purchasePrice > 0 && ((r.wholesalePrice > 0 && r.wholesalePrice < r.purchasePrice - 0.005) || (r.salePrice > 0 && r.salePrice < r.purchasePrice - 0.005)) && (
                          <Tag tone="amber">Below cost</Tag>
                        )}
                      </div>
                      {r.nameSl && r.nameSl !== r.name && <div className="text-xs text-ink-2">{r.nameSl}</div>}
                      {r.supplier && <div className="text-xs text-ink-3">{r.supplier}</div>}
                    </td>
                    <td className="whitespace-nowrap text-ink-3">
                      {r.unit}
                      {hasAltUnit(r) && <div className="text-xs">{conversionText(r)}</div>}
                    </td>
                    <td className="num">{money(r.salePrice)}</td>
                    <td className="num">
                      {money(r.wholesalePrice)}
                      {hasAltUnit(r) && r.loosePrice > 0 && (
                        <div className="text-xs text-ink-3">
                          loose {money(r.loosePrice)} / {r.altUnit}
                        </div>
                      )}
                    </td>
                    {canSeeCost ? (
                      <td className="num">{money(r.purchasePrice)}</td>
                    ) : costLockedByQuickPin ? (
                      <td className="num">
                        <HoldToRevealCost requiresStepUp priceLabel={levels.purchase.label} compact />
                      </td>
                    ) : null}
                    <td className={`num font-medium ${r.stock < -0.0005 ? "text-danger" : ""}`}>
                      {qty(r.stock)}
                      {hasAltUnit(r) && Math.abs(r.stock) >= 0.0005 && (
                        <div className="text-xs font-normal text-ink-3">
                          {qty(inAltUnits(r.stock, r.conv))} {r.altUnit}
                        </div>
                      )}
                    </td>
                    {canSeeCost ? (
                      <td className="num">{r.stockValue ? money(r.stockValue) : ""}</td>
                    ) : costLockedByQuickPin ? (
                      <td className="num text-ink-3">••••</td>
                    ) : null}
                    <td className="whitespace-nowrap text-ink-3">{date(r.lastSale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DesktopTable>
          </>
        ) : (
          <Empty>No items match these filters. Try part of the name, the exact item code, or clear the filters.</Empty>
        )}
        <Pagination base="/items" sp={sp} page={pg.page} pageSize={pg.pageSize} total={total} />
      </Panel>
    </>
  );
}
