import Link from "next/link";
import type { VoucherRow } from "@/lib/queries/vouchers";
import { date, int, money } from "@/lib/format";
import { DesktopTable, Empty, MobileList, MobileRow, NoCell, NoHead } from "./ui";
import { SortHeader } from "./sort";
import type { SearchParams } from "@/lib/queries/common";
import type { SortDir } from "@/lib/sort";

function paidBy(r: VoucherRow) {
  return [r.cash ? "cash" : "", r.card ? "card" : "", r.cheque ? "cheque" : ""].filter(Boolean).join(" + ");
}

export function VoucherTable({
  rows,
  detailBase,
  showPayments,
  partyLabel = "Party",
  footer,
  sorting,
  start = 0,
}: {
  rows: VoucherRow[];
  detailBase: string;
  showPayments: boolean;
  partyLabel?: string;
  footer?: { count: number; amount: number };
  /** Makes the column headers sortable (links keep the other filters). */
  sorting?: { sort: { key: string; dir: SortDir }; base: string; sp: SearchParams };
  /** Rows on earlier pages, so the row numbers carry on from page to page. */
  start?: number;
}) {
  // Sortable header when sorting is on, plain header otherwise.
  const h = (k: string, label: React.ReactNode, dir: SortDir = "asc", className = "") =>
    sorting ? <SortHeader key={k} label={label} k={k} dir={dir} className={className} {...sorting} /> : <th key={k} className={className}>{label}</th>;
  if (!rows.length) return <Empty>No vouchers match these filters. Widen the dates or clear the search.</Empty>;
  return (
    <>
      <DesktopTable at="lg">
        <table className="ledger">
          <thead>
            <tr>
              <NoHead />
              {h("date", "Date", "desc")}
              {h("number", "Number", "asc")}
              {h("party", partyLabel, "asc")}
              {h("series", "Series", "asc")}
              {h("lines", "Lines", "desc", "num")}
              {showPayments && (
                <>
                  {h("cash", "Cash", "desc", "num")}
                  {h("card", "Card", "desc", "num")}
                  {h("cheque", "Cheque", "desc", "num")}
                </>
              )}
              {h("amount", "Amount", "desc", "num")}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, idx) => (
              <tr key={r.vchCode}>
                <NoCell n={start + idx + 1} />
                <td className="whitespace-nowrap">{date(r.date)}</td>
                <td className="whitespace-nowrap font-medium">
                  <Link href={`${detailBase}/${r.vchCode}`}>{r.vchNo || `#${r.vchCode}`}</Link>
                </td>
                <td>{r.partyCode ? <Link href={`/accounts/${r.partyCode}`}>{r.party}</Link> : r.party}</td>
                <td className="whitespace-nowrap text-ink-3">{r.series?.replace(/^\d{2}/, "")}</td>
                <td className="num">{int(r.lines)}</td>
                {showPayments && (
                  <>
                    <td className="num">{r.cash ? money(r.cash) : ""}</td>
                    <td className="num">{r.card ? money(r.card) : ""}</td>
                    <td className="num">{r.cheque ? money(r.cheque) : ""}</td>
                  </>
                )}
                <td className="num font-medium">{money(r.amount)}</td>
              </tr>
            ))}
          </tbody>
          {footer && (
            <tfoot>
              <tr>
                <td colSpan={showPayments ? 9 : 6}>{int(footer.count)} vouchers in this period</td>
                <td className="num">{money(footer.amount)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </DesktopTable>

      {footer && (
        <div className="flex items-center justify-between border-b border-rule bg-sunken/60 px-4 py-2.5 text-sm lg:hidden">
          <span className="text-ink-2">{int(footer.count)} in this period</span>
          <span className="tnum font-semibold">{money(footer.amount)}</span>
        </div>
      )}
      <MobileList at="lg">
        {rows.map((r) => (
          <MobileRow
            key={r.vchCode}
            href={`${detailBase}/${r.vchCode}`}
            title={r.party || r.vchNo || `#${r.vchCode}`}
            subtitle={`${r.vchNo || `#${r.vchCode}`}, ${date(r.date)}`}
            value={money(r.amount)}
            valueNote={showPayments ? paidBy(r) || "on account" : undefined}
            meta={
              <>
                {r.series && <span>{r.series.replace(/^\d{2}/, "")}</span>}
                <span>
                  {int(r.lines)} line{r.lines === 1 ? "" : "s"}
                </span>
              </>
            }
          />
        ))}
      </MobileList>
    </>
  );
}
