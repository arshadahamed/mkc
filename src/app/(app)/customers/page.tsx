import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import type { Metadata } from "next";
import { MapPin, Route } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { page, str, type SearchParams } from "@/lib/queries/common";
import { ACTIVITY_FILTERS, BALANCE_FILTERS, CUSTOMER_SORTS, listCustomers } from "@/lib/queries/customers";
import { getLocationsData } from "@/lib/routes-store";
import { oneOf, readSort } from "@/lib/sort";
import { SortHeader, SortSelect } from "@/components/sort";
import { ButtonLink, DesktopTable, DrCr, Empty, Field, FilterBar, Meta, MobileList, MobileRow, NoCell, NoHead, PageHeader, Pagination, Panel } from "@/components/ui";
import { RecentCustomers } from "@/components/recent-customers";
import { date, int, money } from "@/lib/format";
import { columnsFor } from "@/lib/columns";
import { ColumnsButton } from "@/components/columns-button";

/** Whole days from a date to now (module level: the clock isn't read while rendering). */
function daysSince(d: Date | null): number | null {
  if (!d) return null;
  const t = new Date(d).getTime();
  return Number.isFinite(t) && new Date(d).getUTCFullYear() > 1900 ? Math.max(0, Math.floor((Date.now() - t) / 86_400_000)) : null;
}

export const metadata: Metadata = { title: "Customers" };

export default async function CustomersPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireUser("customers");
  const sp = await searchParams;
  const q = str(sp, "q");
  const sort = readSort(sp, CUSTOMER_SORTS, "name");
  // "owing=1" is what older links used for "only customers who owe money".
  const balance = str(sp, "owing") === "1" && !str(sp, "balance") ? "owing" : oneOf(sp, "balance", BALANCE_FILTERS);
  const activity = oneOf(sp, "activity", ACTIVITY_FILTERS);
  const pg = page(sp, 100);
  const [{ rows, total }, locData] = await Promise.all([
    listCustomers({ q, orderBy: sort.orderBy, balance, activity, offset: pg.offset, pageSize: pg.pageSize }),
    getLocationsData(),
  ]);
  const pinnedSet = new Set(locData.customers.map((l) => l.partyCode));
  const H = { sort, base: "/customers", sp };
  const cols = columnsFor(user, "customers");
  const HEAD: Record<string, ReactNode> = {
    name: <SortHeader label="Customer" k="name" {...H} />,
    code: <th className="num">BUSY code</th>,
    town: <SortHeader label="Town" k="town" {...H} />,
    phone: <th>Phone</th>,
    balance: <SortHeader label="Balance now" k="balance" className="num" tip="Dr: the customer owes the shop. Cr: the shop holds their money (an advance or overpayment)." {...H} />,
    bills: <SortHeader label="Bills" k="bills" dir="desc" className="num" {...H} />,
    sales: <SortHeader label="Total bought" k="sales" dir="desc" className="num" tip="All sales bills to this customer in BUSY, every year." {...H} />,
    avgBill: <th className="num">Average bill</th>,
    lastBill: <SortHeader label="Last bill" k="lastBill" dir="desc" {...H} />,
    daysSince: <SortHeader label="Days since" k="lastBill" dir="asc" className="num" {...H} />,
  };
  const cell = (k: string, r: (typeof rows)[number]): ReactNode => {
    switch (k) {
      case "name":
        return (
          <td>
            <div className="flex items-center gap-1.5">
              <Link href={`/customers/${r.code}`} className="font-medium">
                {r.name}
              </Link>
              {pinnedSet.has(r.code) && (
                <span
                  title="GPS location pinned"
                  className="inline-flex shrink-0 items-center text-brand-strong"
                >
                  <MapPin size={12} aria-hidden />
                </span>
              )}
            </div>
          </td>
        );
      case "code":
        return <td className="num text-ink-3">{r.code}</td>;
      case "town":
        return <td className="text-ink-2">{r.town}</td>;
      case "phone":
        return (
          <td data-sensitive className="whitespace-nowrap text-ink-2">
            {r.mobile}
          </td>
        );
      case "balance":
        return (
          <td className="num font-medium">
            <DrCr value={r.balance} />
          </td>
        );
      case "bills":
        return <td className="num">{int(r.bills)}</td>;
      case "sales":
        return <td className="num">{r.sales ? money(r.sales) : ""}</td>;
      case "avgBill":
        return <td className="num">{r.bills ? money(r.sales / r.bills) : ""}</td>;
      case "lastBill":
        return <td className="whitespace-nowrap text-ink-3">{date(r.lastBill)}</td>;
      case "daysSince": {
        const d = daysSince(r.lastBill);
        return <td className={`num ${d !== null && d > 90 ? "text-coconut-ink" : ""}`}>{d === null ? "" : int(d)}</td>;
      }
      default:
        return null;
    }
  };

  return (
    <>
      <PageHeader
        title="Customers"
        description="Open a customer to see what they owe now, their GPS location, and the discount they got on each product last time."
        actions={
          <ButtonLink href="/routes" icon={<Route size={16} />}>
            Routes &amp; maps ({int(locData.customers.length)} pinned)
          </ButtonLink>
        }
      />

      <FilterBar
        resetHref="/customers"
        activeCount={(sort.isDefault ? 0 : 1) + (balance !== "all" ? 1 : 0) + (activity !== "any" ? 1 : 0)}
        primary={
          <Field label="Name, phone or town">
            <input name="q" type="search" defaultValue={q} placeholder="e.g. Gunathilaka, 0771 or Kekirawa" className="field-input md:w-full" />
          </Field>
        }
      >
        <Field label="Balance">
          <select name="balance" defaultValue={balance} className="field-input">
            <option value="all">Everyone</option>
            <option value="owing">Owes the shop (Dr)</option>
            <option value="advance">Paid in advance (Cr)</option>
            <option value="settled">Settled (zero)</option>
          </select>
        </Field>
        <Field label="Last bill">
          <select name="activity" defaultValue={activity} className="field-input">
            <option value="any">Any time</option>
            <option value="30">In the last 30 days</option>
            <option value="90">In the last 90 days</option>
            <option value="over90">More than 90 days ago</option>
            <option value="never">Never bought</option>
          </select>
        </Field>
        <SortSelect
          sort={sort}
          choices={[
            ["name", "asc", "Name A–Z"],
            ["balance", "asc", "Owes the most"],
            ["balance", "desc", "Largest advance"],
            ["lastBill", "desc", "Bought most recently"],
            ["lastBill", "asc", "Longest since last bill"],
            ["sales", "desc", "Bought the most"],
            ["bills", "desc", "Most bills"],
            ["town", "asc", "Town A–Z"],
          ]}
        />
      </FilterBar>

      {!q && <RecentCustomers />}

      <Panel
        aside={
          <span className="flex items-center gap-3">
            {total ? `${int(total)} customer${total === 1 ? "" : "s"}` : null}
            <ColumnsButton user={user} screen="customers" at="lg" />
          </span>
        }
        title="All customers"
      >
        {rows.length ? (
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
                  {rows.map((r, i) => (
                    <tr key={r.code}>
                      <NoCell n={pg.offset + i + 1} />
                      {cols.map((k) => (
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
                  href={`/customers/${r.code}`}
                  title={r.name}
                  subtitle={[r.town, r.mobile].filter(Boolean).join(", ") || undefined}
                  value={<DrCr value={r.balance} />}
                  valueNote={r.balance < -0.004 ? "owes" : r.balance > 0.004 ? "advance" : "settled"}
                  meta={
                    r.bills > 0 ? (
                      <>
                        <Meta label="Last bill">{date(r.lastBill)}</Meta>
                        <Meta label="Bills">{int(r.bills)}</Meta>
                      </>
                    ) : (
                      <span>No sales bills yet</span>
                    )
                  }
                />
              ))}
            </MobileList>
          </>
        ) : (
          <Empty>{q ? <>No customer matches &ldquo;{q}&rdquo;. Try part of the name or phone number.</> : "No customers match these filters."}</Empty>
        )}
        <Pagination base="/customers" sp={sp} page={pg.page} pageSize={pg.pageSize} total={total} />
      </Panel>
      <p className="mt-3 text-xs text-ink-3">Dr means the customer owes the shop. Cr means the shop holds their money (advance or overpayment).</p>
    </>
  );
}
