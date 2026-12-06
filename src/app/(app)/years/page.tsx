import Link from "next/link";
import type { Metadata } from "next";
import { CalendarRange, Database, FileUp, ShieldCheck } from "lucide-react";
import { adminAllowedHere, requireUser } from "@/lib/auth/session";
import { listYears } from "@/lib/store";
import { viewingYear } from "@/lib/fy";
import { activeYear, scanServer, type Candidate } from "@/lib/years";
import { Empty, NoCell, NoHead, PageHeader, Panel, Tag } from "@/components/ui";
import { ViewYearButton, YearAdminButton } from "@/components/year-switcher";
import { date, int } from "@/lib/format";

export const metadata: Metadata = { title: "Financial years" };

const period = (from: string, to: string) => `${date(from)} to ${date(to)}`;

function YearCard({
  label,
  fyStart,
  fyEnd,
  database,
  vouchers,
  firstVoucher,
  lastVoucher,
  current,
  viewing,
  children,
}: {
  label: string;
  fyStart: string;
  fyEnd: string;
  database: string;
  vouchers: number;
  firstVoucher: string | null;
  lastVoucher: string | null;
  current?: boolean;
  viewing: boolean;
  children?: React.ReactNode;
}) {
  return (
    <article className={`flex min-w-0 flex-col rounded-xl border bg-surface p-4 ${viewing ? "border-brand ring-2 ring-brand-soft" : "border-rule"}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="font-display text-2xl font-bold tracking-tight text-ink">{label}</div>
          <div className="text-xs text-ink-3">{period(fyStart, fyEnd)}</div>
        </div>
        {current ? <Tag tone="green">Current year</Tag> : <Tag tone="grey">History</Tag>}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div>
          <dt className="text-xs text-ink-3">Vouchers</dt>
          <dd className="tnum font-semibold text-ink">{int(vouchers)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-3">Latest voucher</dt>
          <dd className="font-semibold text-ink">{lastVoucher ? date(lastVoucher) : "–"}</dd>
        </div>
        <div className="col-span-2 min-w-0">
          <dt className="text-xs text-ink-3">Database</dt>
          <dd className="truncate font-mono text-xs text-ink-2" title={database}>
            {database}
          </dd>
        </div>
        {firstVoucher && (
          <div className="col-span-2 text-xs text-ink-3">
            Vouchers from {date(firstVoucher)}
            {lastVoucher ? ` to ${date(lastVoucher)}` : ""}
          </div>
        )}
      </dl>
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-rule pt-3">{children}</div>
    </article>
  );
}

export default async function YearsPage() {
  const user = await requireUser("history");
  const isAdmin = user.role === "admin" && adminAllowedHere(user);
  const [years, active, viewing] = await Promise.all([listYears(), activeYear(), viewingYear()]);
  let candidates: Candidate[] = [];
  let scanError: string | null = null;
  if (isAdmin) {
    try {
      candidates = (await scanServer()).filter((c) => !c.active && !c.linked);
    } catch (err) {
      scanError = err instanceof Error ? err.message : String(err);
    }
  }

  return (
    <>
      <PageHeader
        title="Financial years"
        description="BUSY keeps each financial year (1 April to 31 March) in its own database. Pick a year to see its sales, customers, stock and ledgers on every screen. Only reading happens: no year's data is changed, and the current year keeps running as usual."
      />

      <section aria-labelledby="years-view" className="mb-8">
        <h2 id="years-view" className="mb-3 font-display text-lg font-bold text-ink">
          Years you can view
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <YearCard {...active} current viewing={!viewing}>
            <ViewYearButton database="" label={active.label} viewing={!viewing} />
          </YearCard>
          {years.map((y) => (
            <YearCard key={y.database} {...y} viewing={viewing?.database === y.database}>
              <ViewYearButton database={y.database} label={y.label} viewing={viewing?.database === y.database} />
              {isAdmin && (
                <span className="ml-auto flex items-start gap-1">
                  <YearAdminButton kind="recheck" database={y.database} label={y.label} />
                  <YearAdminButton kind="unlink" database={y.database} label={y.label} />
                </span>
              )}
            </YearCard>
          ))}
        </div>
        {years.length === 0 && (
          <p className="mt-3 text-sm text-ink-3">
            {isAdmin ? "No previous years added yet. Add one below." : "No previous years have been added yet. Ask an administrator to add them."}
          </p>
        )}
        <p className="mt-4 max-w-[80ch] text-xs text-ink-3">
          Customers, items and accounts keep their codes from year to year in BUSY, so their pages open in any year. A bill belongs to the year it was made in, so switching years
          from a bill opens the other year&rsquo;s bills list. The choice lasts for this browser until you switch back (or for 12 hours).
        </p>
      </section>

      {isAdmin && (
        <section aria-labelledby="years-add">
          <h2 id="years-add" className="mb-1 font-display text-lg font-bold text-ink">
            Add a previous year
          </h2>
          <p className="mb-4 max-w-[80ch] text-sm text-ink-3">
            The current year&rsquo;s database ({active.database}) is never changed here: years are read from their own databases, and another year&rsquo;s backup can&rsquo;t be
            restored over the current one.
          </p>
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <Panel
              title={
                <span className="inline-flex items-center gap-2">
                  <Database size={16} className="text-brand" aria-hidden /> Already on this SQL Server
                </span>
              }
              aside="BUSY company databases"
            >
              {scanError ? (
                <p className="p-4 text-sm text-danger">Couldn&rsquo;t list the databases: {scanError}</p>
              ) : candidates.length ? (
                <div className="overflow-x-auto">
                  <table className="ledger">
                    <thead>
                      <tr>
                        <NoHead />
                        <th>Financial year</th>
                        <th>Database</th>
                        <th className="num">Vouchers</th>
                        <th>Vouchers from / to</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {candidates.map((c, idx) => (
                        <tr key={c.database}>
                          <NoCell n={idx + 1} />
                          <td className="font-semibold">
                            {c.label}
                            {c.startYear >= active.startYear && <div className="text-xs font-normal text-coconut-ink">not earlier than the current year</div>}
                          </td>
                          <td className="font-mono text-xs">{c.database}</td>
                          <td className="num">{int(c.vouchers)}</td>
                          <td className="whitespace-nowrap text-xs text-ink-2">{c.firstVoucher ? `${date(c.firstVoucher)} – ${date(c.lastVoucher)}` : "no vouchers"}</td>
                          <td className="text-right">{c.online ? <YearAdminButton kind="link" database={c.database} label={c.label} /> : <Tag tone="grey">offline</Tag>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty>No other BUSY databases on this SQL Server. Import a year from a backup file instead.</Empty>
              )}
            </Panel>
            <Panel
              title={
                <span className="inline-flex items-center gap-2">
                  <FileUp size={16} className="text-brand" aria-hidden /> From a BUSY backup file
                </span>
              }
            >
              <ol className="flex list-decimal flex-col gap-2 p-4 pl-9 text-sm text-ink-2">
                <li>In BUSY, back up the company for that year (or take its backup file from the shop PC).</li>
                <li>
                  Open{" "}
                  <Link href="/admin/system" className="font-medium text-brand-strong hover:underline">
                    Database &amp; data
                  </Link>{" "}
                  and upload it under <b>Restore from a backup file</b>.
                </li>
                <li>
                  Restore it <b>as its own database</b>, the name the backup already has (for example <span className="font-mono text-xs">{active.database.replace(/\d{4}$/, String(active.startYear - 1))}</span>).
                  It is test-restored and checked first.
                </li>
                <li>It appears here as a previous year as soon as the restore finishes.</li>
              </ol>
              <p className="flex items-start gap-2 border-t border-rule px-4 py-3 text-xs text-ink-3">
                <ShieldCheck size={14} className="mt-px shrink-0 text-brand" aria-hidden />
                Restoring another year&rsquo;s backup into {active.database} is refused, so the current year can&rsquo;t be replaced by mistake.
              </p>
            </Panel>
          </div>
        </section>
      )}

      {!isAdmin && years.length > 0 && (
        <p className="mt-6 flex items-center gap-2 text-xs text-ink-3">
          <CalendarRange size={14} aria-hidden /> You can also switch years from the year button at the top of every screen on a computer.
        </p>
      )}
    </>
  );
}
