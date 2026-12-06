import Link from "next/link";
import type { Metadata } from "next";
import {
  ArrowUpRight,
  Banknote,
  BookOpen,
  Building2,
  Download,
  Landmark,
  Layers,
  Scale,
  Truck,
  Users,
  X,
} from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { num, page, str, type SearchParams } from "@/lib/queries/common";
import { ACCOUNT_SORTS, SIDE_FILTERS, getAccountsSummary, listAccountGroups, listAccounts, type SideFilter } from "@/lib/queries/accounts";
import { numFilter, oneOf, readSort } from "@/lib/sort";
import { RangeFields, SortSelect } from "@/components/sort";
import { GROUP } from "@/lib/busy";
import { Field, FilterBar, Pagination } from "@/components/ui";
import { PrintButton } from "@/components/print-button";
import { AdminSurfaceMotion } from "@/components/admin/admin-surface-motion";
import { AccountsDirectory } from "@/components/accounts-directory";
import { compact, drCr, int, money } from "@/lib/format";
import { hrefWith } from "@/lib/url";

export const metadata: Metadata = { title: "Accounts & ledgers" };

const SIDE_LABELS: Record<SideFilter, string> = {
  all: "Any balance",
  dr: "Debit · Dr",
  cr: "Credit · Cr",
  nonzero: "Non-zero",
  zero: "Settled (0)",
};

const SORT_LABELS: Record<string, string> = {
  "name:asc": "Name A–Z",
  "name:desc": "Name Z–A",
  "balance:asc": "Largest debit balance",
  "balance:desc": "Largest credit balance",
  "lastDate:desc": "Recent activity",
  "lastDate:asc": "Least recent activity",
  "debit:desc": "Most debits",
  "credit:desc": "Most credits",
  "opening:asc": "Opening balance",
  "group:asc": "Group A–Z",
};

export default async function AccountsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireUser("accounts");
  const sp = await searchParams;
  const grp = sp.grp === undefined ? GROUP.CUSTOMERS : num(sp, "grp");
  const q = str(sp, "q");
  const sort = readSort(sp, ACCOUNT_SORTS, "name");
  // "nonzero=1" is what older links used for "only with a balance".
  const side = str(sp, "nonzero") === "1" && !str(sp, "side") ? "nonzero" : oneOf(sp, "side", SIDE_FILTERS);
  const minBalance = numFilter(sp, "minbal");
  const maxBalance = numFilter(sp, "maxbal");
  const pg = page(sp, 50);

  const [{ rows, total }, summary, groups] = await Promise.all([
    listAccounts({ grp, q, orderBy: sort.orderBy, side, minBalance, maxBalance, offset: pg.offset, pageSize: pg.pageSize }),
    getAccountsSummary({ grp, q, side, minBalance, maxBalance }),
    listAccountGroups(),
  ]);

  const selectedGroup = groups.find((g) => g.code === grp);
  const bookLabel =
    grp === GROUP.CUSTOMERS
      ? "Customers ledger book"
      : grp === GROUP.SUPPLIERS
        ? "Suppliers ledger book"
        : grp === GROUP.CASH_IN_HAND
          ? "Cash-in-Hand accounts"
          : grp === GROUP.BANK_ACCOUNTS
            ? "Bank accounts"
            : grp === 0
              ? "Every account (Master chart)"
              : selectedGroup
                ? `${selectedGroup.name} book`
                : "Accounts book";

  const bookTabs: { code: number; label: string; icon: React.ReactNode }[] = [
    { code: GROUP.CUSTOMERS, label: "Customers", icon: <Users size={13} aria-hidden /> },
    { code: GROUP.SUPPLIERS, label: "Suppliers", icon: <Truck size={13} aria-hidden /> },
    { code: GROUP.CASH_IN_HAND, label: "Cash-in-Hand", icon: <Banknote size={13} aria-hidden /> },
    { code: GROUP.BANK_ACCOUNTS, label: "Bank accounts", icon: <Landmark size={13} aria-hidden /> },
    { code: 0, label: "All accounts", icon: <Layers size={13} aria-hidden /> },
  ];
  const isCustomGroup = !bookTabs.some((t) => t.code === grp) && Boolean(selectedGroup);

  const sideTabs: { key: SideFilter; count: number }[] = [
    { key: "all", count: summary.bookCount },
    { key: "dr", count: summary.bookDrCount },
    { key: "cr", count: summary.bookCrCount },
    { key: "nonzero", count: summary.bookDrCount + summary.bookCrCount },
    { key: "zero", count: summary.bookZeroCount },
  ];

  const scaleDenom = summary.bookDrTotal + summary.bookCrTotal || 1;
  const drShare = (summary.bookDrTotal / scaleDenom) * 100;
  const crShare = (summary.bookCrTotal / scaleDenom) * 100;
  const netSide = summary.netBalance <= -0.005 ? "dr" : summary.netBalance >= 0.005 ? "cr" : undefined;

  const exportHref = hrefWith("/api/export/accounts", { ...sp, grp: String(grp) }, { page: null });
  const activeCount = [grp !== GROUP.CUSTOMERS, !sort.isDefault, side !== "all", minBalance !== null || maxBalance !== null].filter(Boolean).length;

  const activeChips: { key: string; label: string; href: string }[] = [];
  if (q) activeChips.push({ key: "q", label: `Search: "${q}"`, href: hrefWith("/accounts", sp, { q: null, page: null }) });
  if (grp !== GROUP.CUSTOMERS) {
    activeChips.push({
      key: "grp",
      label: `Book: ${grp === 0 ? "All accounts" : selectedGroup?.name ?? `Group #${grp}`}`,
      href: hrefWith("/accounts", sp, { grp: null, page: null }),
    });
  }
  if (side !== "all") {
    activeChips.push({
      key: "side",
      label: `Balance: ${SIDE_LABELS[side]}`,
      href: hrefWith("/accounts", sp, { side: null, nonzero: null, page: null }),
    });
  }
  if (minBalance !== null || maxBalance !== null) {
    const rangeLbl =
      minBalance !== null && maxBalance !== null
        ? `${money(minBalance)} – ${money(maxBalance)}`
        : minBalance !== null
          ? `≥ ${money(minBalance)}`
          : `≤ ${money(maxBalance!)}`;
    activeChips.push({ key: "bal", label: `Size: ${rangeLbl}`, href: hrefWith("/accounts", sp, { minbal: null, maxbal: null, page: null }) });
  }
  if (!sort.isDefault) {
    const sk = `${sort.key}:${sort.dir}`;
    activeChips.push({
      key: "sort",
      label: `Sort: ${SORT_LABELS[sk] ?? `${sort.key} (${sort.dir})`}`,
      href: hrefWith("/accounts", sp, { sort: null, dir: null, page: null }),
    });
  }

  return (
    <AdminSurfaceMotion className="acc-page space-y-4">
      {/* Monsoon Slate Double-Entry General Ledger Hero */}
      <section className="acc-hero p-5 sm:p-6">
        <div className="acc-rim-beam" aria-hidden />
        <div className="acc-hero-folio" aria-hidden />
        <div className="acc-hero-crest hidden lg:block" aria-hidden />

        <div className="relative z-10">
          {/* Eyebrow + Actions */}
          <div data-admin-hero-item className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-2.5 py-1 text-[0.68rem] font-bold uppercase tracking-wider text-[#d9ece2]">
                <Scale size={12} className="text-[#ffd07a]" aria-hidden />
                General Ledger
              </span>
              <span data-public className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/6 px-2.5 py-1 text-xs font-medium text-[#d3e4dc]">
                <BookOpen size={12} className="text-[#5eead4]" aria-hidden />
                {bookLabel}
              </span>
            </div>

            <div className="no-print flex items-center gap-2">
              <a href={exportHref} className="acc-hero-btn" title="Download matching accounts as CSV">
                <Download size={14} aria-hidden />
                <span>Export CSV</span>
              </a>
              <PrintButton />
            </div>
          </div>

          {/* Title & Double-Entry Key */}
          <div data-admin-hero-item className="mt-3.5 max-w-2xl">
            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-[1.95rem]">Accounts &amp; ledgers</h1>
            <p className="mt-1 text-sm text-[#bed3ca]">
              Customers, suppliers, cash, bank and expense accounts with live balances.{" "}
              <span className="font-semibold text-[#ffd07a]">Dr</span> owes or holds your funds;{" "}
              <span className="font-semibold text-[#5eead4]">Cr</span> is owed by the shop.
            </p>
          </div>

          {/* 4 Frosted Ledger Spotlight KPI Tiles */}
          <div data-admin-hero-item className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
            {/* Tile 1: Accounts Count */}
            <div data-admin-spot className="acc-hero-tile">
              <div className="flex items-center justify-between gap-2 text-xs text-[#b7cdc4]">
                <span className="font-medium">Accounts in view</span>
                <Building2 size={15} className="text-[#a9d986]" aria-hidden />
              </div>
              <div data-public className="tnum mt-2 font-display text-2xl font-bold tracking-tight text-white">
                {int(summary.count)}
              </div>
              <div data-public className="mt-1 text-xs text-[#9fb8ae]">
                {int(summary.drCount)} Dr · {int(summary.crCount)} Cr · {int(summary.zeroCount)} zero
              </div>
            </div>

            {/* Tile 2: Debit Balances (Dr) — clickable shortcut */}
            <Link
              href={hrefWith("/accounts", sp, { side: side === "dr" ? null : "dr", nonzero: null, page: null })}
              scroll={false}
              data-admin-spot
              data-tone="dr"
              className="acc-hero-tile group"
              title={side === "dr" ? "Show all balance sides" : "Filter to Debit (Dr) accounts"}
            >
              <div className="flex items-center justify-between gap-2 text-xs text-[#f6d7aa]">
                <span className="font-medium">Debit balances (Dr)</span>
                <span className="inline-flex items-center gap-0.5 text-[0.68rem] font-semibold text-[#ffd07a]">
                  {side === "dr" ? "Filtered" : "Filter"}
                  <ArrowUpRight size={12} className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden />
                </span>
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold tracking-tight text-[#ffe2a8]">
                {money(summary.drTotal)}
              </div>
              <div data-public className="mt-1 text-xs text-[#d6be9c]">
                {int(summary.drCount)} account{summary.drCount === 1 ? "" : "s"} owe / hold funds
              </div>
            </Link>

            {/* Tile 3: Credit Balances (Cr) — clickable shortcut */}
            <Link
              href={hrefWith("/accounts", sp, { side: side === "cr" ? null : "cr", nonzero: null, page: null })}
              scroll={false}
              data-admin-spot
              data-tone="cr"
              className="acc-hero-tile group"
              title={side === "cr" ? "Show all balance sides" : "Filter to Credit (Cr) accounts"}
            >
              <div className="flex items-center justify-between gap-2 text-xs text-[#b5eae3]">
                <span className="font-medium">Credit balances (Cr)</span>
                <span className="inline-flex items-center gap-0.5 text-[0.68rem] font-semibold text-[#5eead4]">
                  {side === "cr" ? "Filtered" : "Filter"}
                  <ArrowUpRight size={12} className="transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden />
                </span>
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold tracking-tight text-[#c9faf4]">
                {money(summary.crTotal)}
              </div>
              <div data-public className="mt-1 text-xs text-[#9ecbc6]">
                {int(summary.crCount)} account{summary.crCount === 1 ? "" : "s"} owed by shop
              </div>
            </Link>

            {/* Tile 4: Net Book Position */}
            <div data-admin-spot data-tone={netSide} className="acc-hero-tile">
              <div className="flex items-center justify-between gap-2 text-xs text-[#b7cdc4]">
                <span className="font-medium">Net position</span>
                <Scale size={15} className="text-[#a9d986]" aria-hidden />
              </div>
              <div data-sensitive className="tnum mt-2 font-display text-2xl font-bold tracking-tight text-white">
                {drCr(summary.netBalance)}
              </div>
              <div data-sensitive className="tnum mt-1 truncate text-xs text-[#9fb8ae]">
                FY flow: Dr {compact(summary.totalDebit)} · Cr {compact(summary.totalCredit)}
              </div>
            </div>
          </div>

          {/* Double-Entry Balance Equilibrium Scale (Dr vs Cr) */}
          {(summary.bookDrTotal > 0.005 || summary.bookCrTotal > 0.005) && (
            <div data-admin-hero-item className="mt-4 rounded-xl border border-white/10 bg-black/20 p-3 backdrop-blur-sm">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[0.72rem]">
                <span className="font-semibold uppercase tracking-wider text-[#b7cdc4]">Balance equilibrium (Dr vs Cr)</span>
                <span data-sensitive className="tnum text-[#9eb7ad]">
                  Dr {drShare.toFixed(0)}% · Cr {crShare.toFixed(0)}%
                </span>
              </div>
              <div className="acc-scale-track" aria-hidden>
                {summary.bookDrTotal > 0.005 && (
                  <div
                    className="acc-scale-dr"
                    style={{
                      width: `${Math.max(2, drShare)}%`,
                      opacity: side === "cr" || side === "zero" ? 0.3 : 1,
                    }}
                  />
                )}
                {summary.bookCrTotal > 0.005 && (
                  <div
                    className="acc-scale-cr"
                    style={{
                      width: `${Math.max(2, crShare)}%`,
                      opacity: side === "dr" || side === "zero" ? 0.3 : 1,
                    }}
                  />
                )}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <Link
                  href={hrefWith("/accounts", sp, { side: side === "dr" ? null : "dr", nonzero: null, page: null })}
                  scroll={false}
                  className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[#f6d7aa] hover:bg-white/10 hover:text-white"
                >
                  <span className="h-2 w-2 rounded-full bg-[#fbbf24]" aria-hidden />
                  <span>Debit (Dr)</span>
                  <span data-sensitive className="tnum font-semibold text-white">
                    {compact(summary.bookDrTotal)}
                  </span>
                </Link>
                <Link
                  href={hrefWith("/accounts", sp, { side: side === "cr" ? null : "cr", nonzero: null, page: null })}
                  scroll={false}
                  className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[#b5eae3] hover:bg-white/10 hover:text-white"
                >
                  <span className="h-2 w-2 rounded-full bg-[#5eead4]" aria-hidden />
                  <span>Credit (Cr)</span>
                  <span data-sensitive className="tnum font-semibold text-white">
                    {compact(summary.bookCrTotal)}
                  </span>
                </Link>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Quick Book & Balance Side Command Bar */}
      <section aria-label="Account books and balance filters" className="no-print acc-command-bar p-3 sm:px-4">
        <div className="flex flex-col gap-3">
          {/* Primary Book Tabs */}
          <div className="-mx-3 flex items-center gap-1.5 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
            {bookTabs.map((t) => {
              const isOn = grp === t.code;
              return (
                <Link
                  key={t.code}
                  href={hrefWith("/accounts", sp, { grp: t.code === GROUP.CUSTOMERS ? null : String(t.code), page: null })}
                  scroll={false}
                  aria-current={isOn ? "true" : undefined}
                  data-active={isOn ? "true" : undefined}
                  className="acc-book-tab"
                >
                  {t.icon}
                  <span>{t.label}</span>
                </Link>
              );
            })}
            {isCustomGroup && selectedGroup && (
              <span data-active="true" className="acc-book-tab">
                <BookOpen size={13} aria-hidden />
                <span>{selectedGroup.name}</span>
              </span>
            )}
          </div>

          {/* Balance Side Quick-Pills */}
          <div className="flex items-center gap-2 border-t border-rule/80 pt-2.5">
            <span className="hidden shrink-0 text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3 sm:inline">Balance</span>
            <div className="-mx-3 flex flex-1 items-center gap-1.5 overflow-x-auto px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
              {sideTabs.map((t) => {
                const isOn = side === t.key;
                return (
                  <Link
                    key={t.key}
                    href={hrefWith("/accounts", sp, { side: t.key === "all" ? null : t.key, nonzero: null, page: null })}
                    scroll={false}
                    data-active={isOn ? "true" : undefined}
                    data-side={t.key}
                    className="acc-side-pill"
                  >
                    <span>{SIDE_LABELS[t.key]}</span>
                    <span
                      data-public
                      className={`tnum rounded-full px-1.5 py-0.5 text-[0.65rem] font-bold leading-none ${
                        isOn ? "bg-black/10 dark:bg-white/15" : "bg-sunken text-ink-3"
                      }`}
                    >
                      {int(t.count)}
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Active Filter Chips */}
          {activeChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-rule/80 pt-2.5">
              <span className="text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3">Active:</span>
              {activeChips.map((chip) => (
                <Link key={chip.key} href={chip.href} scroll={false} className="acc-active-chip" title={`Remove ${chip.label}`}>
                  <span>{chip.label}</span>
                  <X size={12} aria-hidden />
                </Link>
              ))}
              <Link href="/accounts" scroll={false} className="ml-1 text-xs font-semibold text-ink-3 hover:text-danger hover:underline">
                Clear all
              </Link>
            </div>
          )}
        </div>
      </section>

      {/* Precision Search, Group & Balance Filter Form */}
      <FilterBar
        resetHref="/accounts"
        activeCount={activeCount}
        primary={
          <Field label="Name, phone or town">
            <input name="q" type="search" defaultValue={q} className="field-input md:w-full" placeholder="e.g. Agro or 0771" />
          </Field>
        }
      >
        <Field label="Group">
          <select name="grp" defaultValue={grp} className="field-input">
            <option value={GROUP.CUSTOMERS}>Customers (all)</option>
            <option value={GROUP.SUPPLIERS}>Suppliers (all)</option>
            <option value={0}>Every account</option>
            <optgroup label="Single group">
              {groups.map((g) => (
                <option key={g.code} value={g.code}>
                  {g.name} ({g.accounts})
                </option>
              ))}
            </optgroup>
          </select>
        </Field>
        <Field label="Balance">
          <select name="side" defaultValue={side} className="field-input">
            <option value="all">Any balance</option>
            <option value="dr">Debit (owes / holds our money)</option>
            <option value="cr">Credit (we owe)</option>
            <option value="nonzero">Not zero</option>
            <option value="zero">Zero</option>
          </select>
        </Field>
        <RangeFields label="Balance size (LKR)" minName="minbal" maxName="maxbal" min={minBalance} max={maxBalance} placeholderMin="From" placeholderMax="To" />
        <SortSelect
          sort={sort}
          choices={[
            ["name", "asc", "Name A–Z"],
            ["balance", "asc", "Largest debit balance"],
            ["balance", "desc", "Largest credit balance"],
            ["lastDate", "desc", "Recent activity"],
            ["lastDate", "asc", "Least recent activity"],
            ["debit", "desc", "Most debits"],
            ["credit", "desc", "Most credits"],
            ["group", "asc", "Group A–Z"],
          ]}
        />
      </FilterBar>

      {/* Sculpted Accounts Directory Table & Mobile Folio Cards */}
      <AccountsDirectory
        rows={rows}
        start={pg.offset}
        total={total}
        summary={summary}
        bookLabel={bookLabel}
        sorting={{ sort, base: "/accounts", sp }}
        resetHref="/accounts"
        footerSlot={<Pagination base="/accounts" sp={sp} page={pg.page} pageSize={pg.pageSize} total={total} />}
      />
    </AdminSurfaceMotion>
  );
}
