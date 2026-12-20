import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Activity, CircleX, Database, HardDrive, Layers, Server, ShieldCheck, Table2, Zap } from "lucide-react";
import { requireLiveAdmin } from "@/lib/auth/session";
import { hasSuperAdmin } from "@/lib/store";
import { query, queryCacheStats, screenEngine, testConnection } from "@/lib/db";
import { ConnectionSection } from "@/components/admin/connection-section";
import { getDataRange } from "@/lib/queries/common";
import { vchName } from "@/lib/busy";
import { DesktopTable, MobileList, MobileRow, NoCell, NoHead } from "@/components/ui";
import { appTime, date, int, money } from "@/lib/format";
import { DataRestoreSection } from "@/components/admin/data-restore-section";
import { MysqlSection } from "@/components/admin/mysql-section";
import { SystemMotion } from "@/components/admin/system-motion";

export const metadata: Metadata = { title: "Database & data" };
export const dynamic = "force-dynamic";

const TABLE_ROLES: Record<string, string> = {
  Tran1: "Voucher headers",
  Tran2: "Voucher line items",
  Tran3: "Bill references",
  Tran4: "Additional voucher data",
  Master1: "Accounts, items & series",
  POSDet: "POS cash, card & cheque",
  VchOtherInfo: "Notes & transport info",
  MasterAddressInfo: "Customer & vendor contacts",
  Folio1: "Opening & ledger balances",
  DailySum: "Daily stock summaries",
  CheckList: "BUSY voucher audit trail",
};

export default async function SystemPage() {
  if (!(await hasSuperAdmin())) redirect("/setup?next=%2Fadmin%2Fsystem%23restore&reason=restore");
  await requireLiveAdmin();
  const [conn, engine] = await Promise.all([testConnection(), screenEngine()]);
  const cache = queryCacheStats();

  let tables: { name: string; rows: number }[] = [];
  let vchTypes: { vchType: number; vouchers: number; amount: number; first: Date; last: Date }[] = [];
  let range: Awaited<ReturnType<typeof getDataRange>> | null = null;
  if (conn.ok) {
    [tables, vchTypes, range] = await Promise.all([
      query<{ name: string; rows: number }>(
        `SELECT t.name, SUM(p.rows) AS rows FROM sys.tables t JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
         WHERE t.name IN ('Master1','Tran1','Tran2','Tran3','Tran4','POSDet','VchOtherInfo','MasterAddressInfo','Folio1','DailySum','CheckList')
         GROUP BY t.name ORDER BY SUM(p.rows) DESC`,
        {},
        { engine: "mssql" },
      ),
      query<{ vchType: number; vouchers: number; amount: number; first: Date; last: Date }>(
        `SELECT VchType AS vchType, COUNT(*) AS vouchers, SUM(VchAmtBaseCur) AS amount, MIN(Date) AS first, MAX(Date) AS last
         FROM Tran1 GROUP BY VchType ORDER BY VchType`,
        {},
        { engine: "mssql", database: null },
      ),
      getDataRange().catch(() => null),
    ]);
  }

  const totalVouchers = vchTypes.reduce((sum, v) => sum + Number(v.vouchers ?? 0), 0);
  const maxVchCount = Math.max(1, ...vchTypes.map((v) => Number(v.vouchers ?? 0)));
  const totalTableRows = tables.reduce((sum, t) => sum + Number(t.rows ?? 0), 0);
  const maxTableRows = Math.max(1, ...tables.map((t) => Number(t.rows ?? 0)));
  const versionLine = conn.ok ? conn.version.split("\n")[0]?.trim() : "";

  const QUICK_LINKS = [
    { href: "#connection", label: "Connection", icon: Database },
    { href: "#restore", label: "Backups & restore", icon: HardDrive },
    { href: "#mysql", label: "MySQL copy", icon: Server },
    ...(range ? [{ href: "#vouchers", label: "Voucher types", icon: Layers }] : []),
    ...(tables.length > 0 ? [{ href: "#tables", label: "Main tables", icon: Table2 }] : []),
  ];

  return (
    <SystemMotion>
      {/* Monsoon Slate Data Infrastructure Command Hero */}
      <header className="sys-hero mb-5 p-5 sm:p-6 lg:p-7" data-connected={String(conn.ok)}>
        <div className="sys-rim-beam" aria-hidden />
        <div className="sys-hero-grid" aria-hidden />
        <div className="sys-hero-platter" aria-hidden />

        <div className="relative z-10 flex flex-col gap-5">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <div
                className={`mb-2.5 inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[0.72rem] font-medium backdrop-blur-xs ${
                  conn.ok
                    ? "border-white/12 bg-white/[0.06] text-[#d7ebe0]"
                    : "border-[#fca5a5]/35 bg-[#b42318]/25 text-[#fecaca]"
                }`}
              >
                <span className={`dev-beacon ${conn.ok ? "text-[#7fe0a5]" : "text-[#fca5a5]"}`} aria-hidden />
                {conn.ok ? (
                  <>
                    Connected to <strong className="font-mono font-semibold text-white">{conn.database}</strong> &middot; Read-only guard active
                  </>
                ) : (
                  "SQL Server not connected"
                )}
              </div>

              <h1 className="font-display text-[1.7rem] font-bold leading-tight tracking-tight text-white md:text-[2rem]">
                Database &amp; data
              </h1>
              <p className="mt-1.5 max-w-[68ch] text-sm leading-relaxed text-[#bdd0c9]">
                Where the website&rsquo;s data comes from. Screens only read BUSY data; administrators can refresh it from the shop&rsquo;s cloud backup or restore a backup file.
              </p>
              {versionLine && (
                <p className="mt-2 truncate font-mono text-[0.72rem] text-[#9bb3ab]" title={versionLine}>
                  {versionLine}
                </p>
              )}
            </div>

            <nav aria-label="Page sections" className="no-print flex flex-wrap items-center gap-1.5">
              {QUICK_LINKS.map((item) => {
                const Icon = item.icon;
                return (
                  <a
                    key={item.href}
                    href={item.href}
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-[#d9ebe2] transition-colors hover:border-[#7fe0a5]/45 hover:bg-white/[0.12] hover:text-white"
                  >
                    <Icon size={13} className="text-[#8ad7a9]" aria-hidden />
                    {item.label}
                  </a>
                );
              })}
            </nav>
          </div>

          {/* 4 Interactive Glassmorphic Telemetry KPI Cards */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            <a href="#mysql" data-sys-spot data-sys-hero-item className="sys-stat-card group/stat">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">Active engine</span>
                <Zap size={13} className={engine === "mysql" ? "text-[#ffbe6b]" : "text-[#7fe0a5]"} aria-hidden />
              </div>
              <div className="mt-2 font-display text-xl font-bold leading-tight tracking-tight text-white sm:text-[1.45rem]">
                {engine === "mysql" ? "MySQL Copy" : "SQL Server"}
              </div>
              <div className="mt-1 truncate text-[0.72rem] text-[#9bb3ab]">
                {engine === "mysql" ? "Snapshot copy active" : "Live BUSY connection"}
              </div>
            </a>

            <a href={range ? "#vouchers" : "#connection"} data-sys-spot data-sys-hero-item className="sys-stat-card group/stat">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">Total vouchers</span>
                <Layers size={13} className="text-[#5eead4]" aria-hidden />
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none tracking-tight text-white sm:text-[1.65rem]">
                {conn.ok ? int(totalVouchers) : "—"}
              </div>
              <div className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                {range ? `${date(range.first)} – ${date(range.last)}` : conn.ok ? `${vchTypes.length} voucher types` : "Connect to inspect"}
              </div>
            </a>

            <a href={tables.length ? "#tables" : "#connection"} data-sys-spot data-sys-hero-item className="sys-stat-card group/stat">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">Core BUSY rows</span>
                <Table2 size={13} className="text-[#a9d986]" aria-hidden />
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none tracking-tight text-white sm:text-[1.65rem]">
                {conn.ok && tables.length ? int(totalTableRows) : "—"}
              </div>
              <div className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                {tables.length ? `Across ${tables.length} indexed tables` : "Schema unavailable"}
              </div>
            </a>

            <a href="#connection" data-sys-spot data-sys-hero-item className="sys-stat-card group/stat">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#b8cbc5] transition-colors group-hover/stat:text-white">Query cache</span>
                <Activity size={13} className="text-[#8ad7a9]" aria-hidden />
              </div>
              <div className="tnum mt-2 font-display text-2xl font-bold leading-none tracking-tight text-white sm:text-[1.65rem]">
                {int(cache.entries)}
              </div>
              <div className="mt-1.5 truncate text-[0.72rem] text-[#9bb3ab]">
                {cache.checkedAt ? `Checked ${appTime(new Date(cache.checkedAt).toISOString()).split(", ").pop()}` : "Ready on first query"}
              </div>
            </a>
          </div>
        </div>
      </header>

      {/* Connection error diagnostic alert when offline */}
      {!conn.ok && (
        <div role="alert" className="mb-5 flex items-start gap-3 rounded-2xl border border-danger/35 bg-danger-soft/80 px-5 py-4 text-sm text-danger">
          <CircleX size={19} className="mt-0.5 shrink-0" aria-hidden />
          <div className="min-w-0">
            <p className="font-semibold">Not connected: {conn.error}</p>
            <p className="mt-1 text-xs leading-relaxed text-ink-2">
              Check that TCP/IP is enabled for the SQL Server instance and that the values in <code className="rounded bg-white/80 px-1.5 py-0.5 font-mono dark:bg-surface/85">.env.local</code> are right, then test or update the connection below.
            </p>
          </div>
        </div>
      )}

      {/* Primary Infrastructure Sections */}
      <div className="flex flex-col gap-5">
        <ConnectionSection />
        <DataRestoreSection />
        <MysqlSection />

        {/* Voucher Types Breakdown */}
        {range && (
          <section id="vouchers" data-sys-panel className="sys-panel scroll-mt-20">
            <div className="sys-panel-header">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-strong">
                  <Layers size={18} aria-hidden />
                </span>
                <div>
                  <h2 className="font-display text-base font-semibold text-ink">Voucher types</h2>
                  <p className="mt-0.5 text-xs text-ink-3">Distribution of posted vouchers inside <span className="font-mono">Tran1</span> for the active financial year.</p>
                </div>
              </div>
              <span className="tnum inline-flex items-center gap-1.5 rounded-full border border-rule bg-surface px-3 py-1 text-xs font-semibold text-ink-2">
                {date(range.first)} to {date(range.last)}
              </span>
            </div>

            <MobileList>
              {vchTypes.map((v) => (
                <MobileRow
                  key={v.vchType}
                  title={`${vchName(v.vchType)} (${v.vchType})`}
                  subtitle={`${date(v.first)} to ${date(v.last)}`}
                  value={int(v.vouchers)}
                  valueNote={money(v.amount)}
                />
              ))}
            </MobileList>

            <DesktopTable>
              <table className="ledger">
                <thead>
                  <tr>
                    <NoHead />
                    <th>Type</th>
                    <th className="num">Vouchers</th>
                    <th className="w-36">Volume share</th>
                    <th className="num">Total amount (LKR)</th>
                    <th>First</th>
                    <th>Last</th>
                  </tr>
                </thead>
                <tbody>
                  {vchTypes.map((v, idx) => {
                    const count = Number(v.vouchers ?? 0);
                    const pct = Math.max(3, Math.round((count / maxVchCount) * 100));
                    return (
                      <tr key={v.vchType}>
                        <NoCell n={idx + 1} />
                        <td>
                          <span className="font-medium text-ink">{vchName(v.vchType)}</span>
                          <span className="ml-2 rounded border border-rule bg-sunken px-1.5 py-0.5 font-mono text-[0.7rem] text-ink-3">#{v.vchType}</span>
                        </td>
                        <td className="num font-semibold text-ink">{int(count)}</td>
                        <td className="align-middle">
                          <div className="h-2 w-full overflow-hidden rounded-full bg-sunken" aria-hidden>
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-[#1f6b47] to-[#4fa674]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </td>
                        <td className="num font-medium text-ink">{money(v.amount)}</td>
                        <td className="whitespace-nowrap text-ink-2">{date(v.first)}</td>
                        <td className="whitespace-nowrap text-ink-2">{date(v.last)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </DesktopTable>
          </section>
        )}

        {/* Main BUSY Tables Storage Footprint */}
        {tables.length > 0 && (
          <section id="tables" data-sys-panel className="sys-panel scroll-mt-20">
            <div className="sys-panel-header">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl bg-credit-soft text-credit">
                  <Table2 size={18} aria-hidden />
                </span>
                <div>
                  <h2 className="font-display text-base font-semibold text-ink">Main tables</h2>
                  <p className="mt-0.5 text-xs text-ink-3">Live row counts across the primary BUSY tables read by this application.</p>
                </div>
              </div>
              <span className="tnum inline-flex items-center gap-1.5 rounded-full border border-rule bg-surface px-3 py-1 text-xs font-semibold text-ink-2">
                {int(totalTableRows)} total rows
              </span>
            </div>

            <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3 xl:grid-cols-4">
              {tables.map((t) => {
                const count = Number(t.rows ?? 0);
                const pct = Math.max(4, Math.round((count / maxTableRows) * 100));
                return (
                  <div key={t.name} className="sys-table-tile flex flex-col justify-between gap-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-sm font-bold text-ink">{t.name}</div>
                        <div className="mt-0.5 truncate text-[0.72rem] text-ink-3">{TABLE_ROLES[t.name] ?? "BUSY table"}</div>
                      </div>
                      <span className="tnum shrink-0 rounded-full border border-rule bg-canvas px-2 py-0.5 text-xs font-semibold text-ink-2">
                        {int(count)}
                      </span>
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-sunken" aria-hidden>
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#0a706b] via-[#1f6b47] to-[#7bb752]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rule/80 bg-[#f7f9f6] px-5 py-2.5 text-xs text-ink-3 dark:bg-sunken/45">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck size={13} className="text-brand" aria-hidden />
                Every screen query runs under <code className="rounded bg-surface px-1 py-0.5 font-mono text-[0.7rem]">READ UNCOMMITTED</code> and is read-only enforced.
              </span>
              <span>Full table-by-table analysis in <code className="rounded bg-surface px-1 py-0.5 font-mono text-[0.7rem]">docs/DATABASE_ANALYSIS.md</code></span>
            </div>
          </section>
        )}
      </div>
    </SystemMotion>
  );
}
