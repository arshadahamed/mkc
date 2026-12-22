import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import type { Metadata } from "next";
import { Download, FileSpreadsheet, TrendingUp } from "lucide-react";
import { canAccess, requireUser } from "@/lib/auth/session";
import { num, str, type SearchParams } from "@/lib/queries/common";
import { ITEM_SORTS, STOCK_FILTERS, UNIT_FILTERS, listItemSuppliers, listItems, type StockFilter, type UnitFilter } from "@/lib/queries/items";
import { numFilter, oneOf, readSort, type SortDir } from "@/lib/sort";
import { conversionText, hasAltUnit } from "@/lib/units";
import { getPriceLevels } from "@/lib/price-levels";
import { RangeFields, SortHeader, SortSelect } from "@/components/sort";
import { SearchSelect } from "@/components/search-select";
import { ButtonLink, Check, DesktopTable, Empty, Field, FilterBar, Meta, MobileList, MobileRow, NoCell, NoHead, PageHeader, Pagination, Panel, Tag } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { date, int, localDay, money } from "@/lib/format";
import { hrefWith } from "@/lib/url";
import { getSettings } from "@/lib/store";
import { columnsFor } from "@/lib/columns";
import { ColumnsButton } from "@/components/columns-button";
import { encodeCostCode, resolveUserCostPolicy } from "@/lib/cost-code";
import { HoldToRevealCost } from "@/components/hold-to-reveal-cost";
import { QuickLookupTrigger } from "@/components/quick-lookup-modal";
import { OfflinePriceBanner } from "@/components/offline-price-banner";
import { StockBadge, StockLevel, StockMeta } from "@/components/stock-level";

export const metadata: Metadata = { title: "Price list" };

const PER_PAGE = { "100": 100, "500": 500, all: 5000 } as const;

export default async function PriceListPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser("pricelist");
  const levels = await getPriceLevels();
  const sp = await searchParams;
  const q = str(sp, "q");
  const supplier = num(sp, "supplier");
  // Stock level filter (older links used stock=inStock, which is still one of the choices).
  const stockFilter = oneOf(sp, "stock", Object.keys(STOCK_FILTERS) as StockFilter[]);
  const sort = readSort(sp, ITEM_SORTS, "name");
  const minPrice = numFilter(sp, "min");
  const maxPrice = numFilter(sp, "max");
  const per = (str(sp, "per") in PER_PAGE ? str(sp, "per") : "100") as keyof typeof PER_PAGE;
  const pageSize = PER_PAGE[per];
  const pageNo = Math.min(100_000, Math.max(1, Math.floor(num(sp, "page", 1))));
  // Columns are each person's own choice (the Columns button). Purchase price is offered to administrators only.
  const cols = columnsFor(user, "price-list");
  const showCost = cols.includes("purchase");
  const showStock = cols.includes("stock");
  const includeUnpriced = str(sp, "unpriced") === "1";
  const nameMode = (["both", "en", "si"].includes(str(sp, "lang")) ? str(sp, "lang") : "both") as "both" | "en" | "si";
  const units = oneOf(sp, "units", Object.keys(UNIT_FILTERS) as UnitFilter[]);
  // Purchase price and stock can only be sorted by when their column is shown.
  const sortAllowed = (sort.key !== "purchasePrice" || showCost) && (sort.key !== "stock" || showStock) && sort.key !== "value";
  const orderBy = sortAllowed ? sort.orderBy : readSort({}, ITEM_SORTS, "name").orderBy;

  const [{ rows, total }, suppliers, settings] = await Promise.all([
    listItems({ q, stock: stockFilter, units, orderBy, supplier, minPrice, maxPrice, pricedOnly: !includeUnpriced, offset: (pageNo - 1) * pageSize, pageSize }),
    listItemSuppliers(),
    getSettings(),
  ]);
  const supplierName = suppliers.find((s) => s.code === supplier)?.name;
  const baseCostPolicy = resolveUserCostPolicy(settings.costCode, user.role);
  const costLockedByQuickPin = user.authLevel !== "full" && (baseCostPolicy.canRevealPrice || baseCostPolicy.canRevealCode);
  const costPolicy =
    user.authLevel === "full"
      ? baseCostPolicy
      : { ...baseCostPolicy, canRevealCode: false, canRevealPrice: false, idleDisplay: "masked" as const };
  const offlineAllowed =
    settings.security.offlinePriceList === "everyone" ||
    (settings.security.offlinePriceList === "admins" && user.role === "admin");
  const canItems = canAccess(user, "items");
  const activeCount = [supplier, stockFilter !== "all", units !== "any", !sort.isDefault, per !== "100", includeUnpriced, nameMode !== "both", minPrice !== null || maxPrice !== null].filter(Boolean).length;
  const H = { sort, base: "/price-list", sp };
  // The loose-price column only appears when something on this page is sold loose.
  const showLoose = rows.some((r) => hasAltUnit(r) && r.loosePrice > 0);
  const showSupplier = cols.includes("supplier");
  const visible = cols.filter((k) => k !== "loose" || showLoose);
  const HEAD: Record<string, ReactNode> = {
    code: <SortHeader label="Code" k="code" {...H} />,
    name: <SortHeader label="Product" k="name" {...H} />,
    supplier: <SortHeader label="Supplier" k="supplier" {...H} />,
    unit: <SortHeader label="Unit" k="unit" {...H} />,
    list: <SortHeader label={levels.list.label} k="salePrice" className="num" tip="The list price (MRP). Dealer bills start from it and take their discount off." {...H} />,
    counter: <SortHeader label={levels.counter.label} k="wholesalePrice" className="num" tip="What walk-in customers pay at the counter." {...H} />,
    loose: <SortHeader label={levels.loose.label} k="loosePrice" dir="desc" className="num" tip="Price per kilo or litre when the item is sold loose from a bag or can." {...H} />,
    purchase: <SortHeader label={levels.purchase.label} k="purchasePrice" className="num" tip="What the shop pays the supplier (from BUSY). Only administrators can see it." {...H} />,
    stock: (
      <SortHeader
        label="In stock"
        k="stock"
        dir="desc"
        className="num print:hidden"
        tip="Stock in BUSY right now, in the main unit with the loose unit underneath. Left off printouts, since those go to customers."
        {...H}
      />
    ),
  };
  const cell = (k: string, r: (typeof rows)[number]): ReactNode => {
    switch (k) {
      case "code":
        return <td className="text-ink-3">{r.alias}</td>;
      case "name": {
        const primaryName = nameMode === "si" && r.nameSl ? r.nameSl : r.name;
        const secondaryName =
          nameMode === "en" ? null : nameMode === "si" ? (r.nameSl && r.nameSl !== r.name ? r.name : null) : r.nameSl && r.nameSl !== r.name ? r.nameSl : null;
        return (
          <td>
            <div className="flex flex-wrap items-center gap-1.5">
              {canItems ? (
                <Link href={`/items/${r.code}`} className="font-medium">
                  {primaryName}
                </Link>
              ) : (
                <span className="font-medium">{primaryName}</span>
              )}
              {r.deactivated && <Tag tone="red">Deactivated</Tag>}
              {!r.deactivated && r.blocked && <Tag tone="red">Blocked</Tag>}
            </div>
            {secondaryName && <div className="text-xs text-ink-2">{secondaryName}</div>}
            {!supplier && !showSupplier && r.supplier && <div className="text-xs text-ink-3 print:hidden">{r.supplier}</div>}
          </td>
        );
      }
      case "supplier":
        return <td className="text-ink-2">{r.supplier}</td>;
      case "unit":
        return (
          <td className="whitespace-nowrap text-ink-3">
            {r.unit}
            {hasAltUnit(r) && <div className="text-xs">{conversionText(r)}</div>}
          </td>
        );
      case "list":
        return <td className="num font-semibold">{money(r.salePrice)}</td>;
      case "counter":
        return <td className="num">{money(r.wholesalePrice)}</td>;
      case "loose":
        return (
          <td className="num whitespace-nowrap">
            {hasAltUnit(r) && r.loosePrice > 0 ? (
              <>
                {money(r.loosePrice)} <span className="text-xs text-ink-3">/ {r.altUnit}</span>
              </>
            ) : (
              ""
            )}
          </td>
        );
      case "purchase":
        return (
          <td className="num text-ink-2">
            <span className="print:hidden">
              <HoldToRevealCost
                costCode={costPolicy.canRevealCode ? encodeCostCode(r.purchasePrice, settings.costCode.digits) || null : null}
                purchasePrice={costPolicy.canRevealPrice ? r.purchasePrice : null}
                compareRate={r.salePrice}
                idleDisplay={costPolicy.idleDisplay}
                priceLabel={levels.purchase.label}
                requiresStepUp={costLockedByQuickPin}
                compact
              />
            </span>
            <span className="hidden print:inline">{costPolicy.canRevealPrice ? money(r.purchasePrice) : "••••"}</span>
          </td>
        );
      case "stock":
        return (
          <td className="num print:hidden">
            <StockLevel item={r} />
          </td>
        );
      default:
        return null;
    }
  };

  return (
    <>
      <PageHeader
        title="Price list"
        description="Current prices from BUSY: the list price (MRP) dealers are billed at before their discount, the counter price walk-in customers pay, and the loose price per kg or litre. Print it or export it to share."
        actions={
          <>
            <QuickLookupTrigger variant="page" label="Quick lookup & discounts" />
            <ButtonLink href="/quotes" icon={<FileSpreadsheet size={16} />}>
              Build quote
            </ButtonLink>
            <ButtonLink href="/price-monitor" icon={<TrendingUp size={16} />}>
              Price monitor
            </ButtonLink>
            <ButtonLink href={hrefWith("/api/export/price-list", sp, { page: null })} prefetch={false} icon={<Download size={16} />}>
              Export CSV
            </ButtonLink>
            <PrintButton />
          </>
        }
      />

      <OfflinePriceBanner allowed={offlineAllowed} />

      <FilterBar
        resetHref="/price-list"
        activeCount={activeCount}
        primary={
          <Field label="Product name (English / Sinhala) or code">
            <input name="q" type="search" defaultValue={q} placeholder="e.g. FERTERRA, වොවෝ or 2714" className="field-input md:w-full" />
          </Field>
        }
      >
        <SearchSelect
          name="supplier"
          label="Supplier / brand"
          emptyLabel="All suppliers"
          searchPlaceholder="Type a supplier name"
          defaultValue={supplier ? String(supplier) : ""}
          options={suppliers.map((s) => ({ value: String(s.code), label: s.name, hint: `${int(s.items)} item${s.items === 1 ? "" : "s"}` }))}
        />
        <div className="grid grid-cols-2 gap-3 md:flex">
          <SortSelect
            sort={sort}
            choices={[
              ["name", "asc", "Product A–Z"],
              ["code", "asc", "Item code"],
              ["salePrice", "asc", "List price, low to high"],
              ["salePrice", "desc", "List price, high to low"],
              ["wholesalePrice", "asc", "Counter price, low to high"],
              ["wholesalePrice", "desc", "Counter price, high to low"],
              ["supplier", "asc", "Supplier A–Z"],
              ...(showStock
                ? ([
                    ["stock", "desc", "Most in stock"],
                    ["stock", "asc", "Least in stock"],
                  ] satisfies [string, SortDir, string][])
                : []),
            ]}
          />
          <Field label="Rows per page">
            <select name="per" defaultValue={per} className="field-input">
              <option value="100">100</option>
              <option value="500">500</option>
              <option value="all">All (for printing)</option>
            </select>
          </Field>
        </div>
        <Field label="Names">
          <select name="lang" defaultValue={nameMode} className="field-input">
            <option value="both">English + Sinhala</option>
            <option value="en">English only</option>
            <option value="si">Sinhala first</option>
          </select>
        </Field>
        <Field label="Units">
          <select name="units" defaultValue={units} className="field-input">
            <option value="any">Any</option>
            <option value="two">Has a second unit</option>
            <option value="loose">Sold loose (has a loose price)</option>
          </select>
        </Field>
        <Field label="Stock">
          <select name="stock" defaultValue={stockFilter} className="field-input">
            <option value="all">Any stock level</option>
            <option value="inStock">In stock</option>
            <option value="zero">Out of stock</option>
            <option value="negative">Below zero</option>
          </select>
        </Field>
        <RangeFields label={`${levels.list.label}, LKR`} minName="min" maxName="max" min={minPrice} max={maxPrice} placeholderMin="From" placeholderMax="To" />
        <Check name="unpriced" defaultChecked={includeUnpriced}>
          Include items with no price set
        </Check>
      </FilterBar>

      {/* Printed heading: only visible on paper. */}
      <div className="mb-3 hidden print:block">
        <div className="font-display text-xl font-semibold">
          {/* With the company heading on every printout (Settings > Branding), the name and contacts are already above. */}
          {settings.branding.printHeader ? "Price list" : `${settings.companyName} price list`}
          {supplierName ? `: ${supplierName}` : ""}
        </div>
        {!settings.branding.printHeader && (settings.business.address || settings.business.phone || settings.business.email) && (
          <div className="text-xs">{[settings.business.address, settings.business.phone && `Tel ${settings.business.phone}`, settings.business.email].filter(Boolean).join(", ")}</div>
        )}
        <div className="text-xs">
          Prices as of {date(localDay())}. {settings.business.priceListNote}
        </div>
      </div>

      <Panel
        title={supplierName ?? "All products"}
        aside={
          <span className="flex items-center gap-3">
            {total ? `${int(total)} product${total === 1 ? "" : "s"}` : null}
            <ColumnsButton user={user} screen="price-list" at="lg" />
          </span>
        }
      >
        {rows.length ? (
          <>
            <DesktopTable at="lg">
              <table className="ledger">
                <thead>
                  <tr>
                    <NoHead />
                    {visible.map((k) => (
                      <Fragment key={k}>{HEAD[k]}</Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, idx) => (
                    <tr key={r.code}>
                      <NoCell n={(pageNo - 1) * pageSize + idx + 1} />
                      {visible.map((k) => (
                        <Fragment key={k}>{cell(k, r)}</Fragment>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </DesktopTable>
            <MobileList at="lg">
              {rows.map((r) => (
                <MobileRow
                  key={r.code}
                  href={canItems ? `/items/${r.code}` : undefined}
                  title={nameMode === "si" && r.nameSl ? r.nameSl : r.name}
                  badge={showStock ? <StockBadge item={r} /> : undefined}
                  subtitle={[
                    nameMode === "en" ? null : nameMode === "si" ? (r.nameSl && r.nameSl !== r.name ? r.name : null) : r.nameSl && r.nameSl !== r.name ? r.nameSl : null,
                    r.alias && `Code ${r.alias}`,
                    hasAltUnit(r) ? conversionText(r) : r.unit,
                    !supplier && r.supplier,
                  ].filter(Boolean).join(" · ") || undefined}
                  value={money(r.salePrice)}
                  valueNote={`list / MRP per ${r.unit ?? "unit"}`}
                  meta={
                    <>
                      {showStock && <StockMeta item={r} />}
                      <Meta label={levels.counter.short}>{money(r.wholesalePrice)}</Meta>
                      {hasAltUnit(r) && r.loosePrice > 0 && (
                        <Meta label={levels.loose.short}>
                          {money(r.loosePrice)} / {r.altUnit}
                        </Meta>
                      )}
                      {showCost && (
                        <Meta label="Cost">
                          {costLockedByQuickPin
                            ? "Password required"
                            : costPolicy.enabled && costPolicy.canRevealCode && costPolicy.idleDisplay === "code"
                              ? encodeCostCode(r.purchasePrice, settings.costCode.digits) || "—"
                              : costPolicy.enabled
                                ? "Protected (hold in lookup)"
                                : costPolicy.canRevealPrice
                                  ? money(r.purchasePrice)
                                  : "••••"}
                        </Meta>
                      )}
                    </>
                  }
                />
              ))}
            </MobileList>
          </>
        ) : (
          <Empty>No products match. Try part of the name or the exact item code.</Empty>
        )}
        <Pagination base="/price-list" sp={sp} page={pageNo} pageSize={pageSize} total={total} />
      </Panel>
    </>
  );
}
