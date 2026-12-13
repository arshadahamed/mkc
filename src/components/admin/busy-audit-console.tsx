"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Clock,
  FileWarning,
  Laptop,
  RotateCcw,
  ScrollText,
  Search,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import type { BusyAuditReport } from "@/lib/queries/busy-audit";
import { date, dateTime, int, money } from "@/lib/format";
import { DesktopTable, Empty, MobileList, Notice, Panel, Tag } from "@/components/ui";

type AuditTab = "deleted" | "edits" | "returns" | "events" | "operators";
type EditFilter = "all" | "late" | "repeated";

function voucherHref(vchType: number, vchCode: number): string {
  if (vchType === 9) return `/sales/${vchCode}`;
  if (vchType === 14 || vchType === 19) return `/payments/${vchCode}`;
  return `/vouchers/${vchCode}`;
}

function lagLabel(hours: number): string {
  if (hours >= 48) return `${Math.round(hours / 24)}d later`;
  if (hours >= 24) return `1d ${hours - 24}h later`;
  if (hours >= 1) return `${hours}h later`;
  return "<1h";
}

export function BusyAuditConsole({ report }: { report: BusyAuditReport }) {
  const s = report.summary;
  const [tab, setTab] = useState<AuditTab>(s.deletedVouchersCount > 0 ? "deleted" : "edits");
  const [editFilter, setEditFilter] = useState<EditFilter>("all");
  const [q, setQ] = useState("");

  const needle = q.trim().toLowerCase();

  const filteredDeleted = useMemo(() => {
    if (!needle) return report.deletedVouchers;
    return report.deletedVouchers.filter(
      (d) =>
        d.vchNo.toLowerCase().includes(needle) ||
        d.series.toLowerCase().includes(needle) ||
        d.vchTypeName.toLowerCase().includes(needle) ||
        d.deletedBy.toLowerCase().includes(needle) ||
        d.computerName.toLowerCase().includes(needle),
    );
  }, [needle, report.deletedVouchers]);

  const filteredEdits = useMemo(() => {
    let list = report.editedVouchers;
    if (editFilter === "late") list = list.filter((e) => e.lateEdit);
    else if (editFilter === "repeated") list = list.filter((e) => e.repeatedEdit);
    if (!needle) return list;
    return list.filter(
      (e) =>
        e.vchNo.toLowerCase().includes(needle) ||
        (e.party ?? "").toLowerCase().includes(needle) ||
        (e.series ?? "").toLowerCase().includes(needle) ||
        e.lastEditedBy.toLowerCase().includes(needle) ||
        e.computerName.toLowerCase().includes(needle),
    );
  }, [editFilter, needle, report.editedVouchers]);

  const filteredReturns = useMemo(() => {
    if (!needle) return report.highReturns;
    return report.highReturns.filter(
      (r) =>
        r.vchNo.toLowerCase().includes(needle) ||
        (r.party ?? "").toLowerCase().includes(needle) ||
        (r.computerName ?? "").toLowerCase().includes(needle),
    );
  }, [needle, report.highReturns]);

  const filteredEvents = useMemo(() => {
    if (!needle) return report.events;
    return report.events.filter(
      (ev) =>
        ev.description.toLowerCase().includes(needle) ||
        ev.category.toLowerCase().includes(needle) ||
        ev.userName.toLowerCase().includes(needle) ||
        ev.computerName.toLowerCase().includes(needle),
    );
  }, [needle, report.events]);

  const tabs: { key: AuditTab; label: string; count: number; icon: typeof Trash2; danger?: boolean }[] = [
    { key: "deleted", label: "Deleted bills", count: s.deletedVouchersCount, icon: Trash2, danger: s.deletedVouchersCount > 0 },
    { key: "edits", label: "Edited vouchers", count: s.editedVouchersCount, icon: FileWarning, danger: s.lateEditedCount > 0 },
    { key: "returns", label: "Sales returns", count: s.salesReturnsCount, icon: RotateCcw },
    { key: "events", label: "BUSY system log", count: s.eventLogCount, icon: ScrollText },
    { key: "operators", label: "PCs & operators", count: report.operators.length, icon: Laptop },
  ];

  return (
    <div className="space-y-5">
      {/* Monsoon Slate POS Integrity Watchdog Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-2/70 bg-gradient-to-br from-[#1d1418] via-[#1b1f27] to-[#122223] p-5 text-white shadow-sm sm:p-6">
        <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-[#fca5a5]/30 bg-[#ef4444]/15 px-3 py-1 text-[0.7rem] font-semibold uppercase tracking-wider text-[#fecaca]">
              <ShieldAlert size={12} aria-hidden />
              Administrator Only · BUSY POS Integrity Watchdog
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
              BUSY POS Audit &amp; Fraud Monitor
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-[#d3d9df]">
              Reads BUSY&rsquo;s native <code className="rounded bg-white/10 px-1 py-0.5 text-xs">DeletedInfo</code>,{" "}
              <code className="rounded bg-white/10 px-1 py-0.5 text-xs">CheckList</code>, and{" "}
              <code className="rounded bg-white/10 px-1 py-0.5 text-xs">EventLog</code> tables read-only to expose deleted invoices,
              back-edited bills, high-value returns, and terminal activity across all shop PCs.
            </p>
          </div>
          <Link
            href="/admin/data-health"
            className="inline-flex h-10 shrink-0 items-center gap-1.5 self-start rounded-xl border border-white/15 bg-white/8 px-3.5 text-xs font-semibold text-white transition-colors hover:border-white/30 hover:bg-white/14"
          >
            <AlertTriangle size={14} aria-hidden />
            Open Data Health →
          </Link>
        </div>

        <div className="relative z-10 mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => setTab("deleted")}
            className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5 text-left transition-colors hover:border-[#fca5a5]/45 hover:bg-white/[0.1]"
          >
            <div className="text-[0.7rem] font-medium text-[#d1d5db]">Deleted Vouchers</div>
            <div className="tnum mt-1 font-display text-2xl font-bold text-[#fecaca]">{int(s.deletedVouchersCount)}</div>
            <div data-sensitive className="tnum mt-0.5 text-[0.7rem] text-white/70">
              {money(s.deletedVouchersAmount)} original value
            </div>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("edits");
              setEditFilter("late");
            }}
            className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5 text-left transition-colors hover:border-[#fde68a]/45 hover:bg-white/[0.1]"
          >
            <div className="text-[0.7rem] font-medium text-[#d1d5db]">Edited &gt;24h After Billing</div>
            <div className="tnum mt-1 font-display text-2xl font-bold text-[#fde68a]">{int(s.lateEditedCount)}</div>
            <div className="mt-0.5 text-[0.7rem] text-white/70">
              {int(s.editedVouchersCount)} total edited · {int(s.repeatedEditCount)} edited 3+×
            </div>
          </button>
          <button
            type="button"
            onClick={() => setTab("returns")}
            className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5 text-left transition-colors hover:border-white/30 hover:bg-white/[0.1]"
          >
            <div className="text-[0.7rem] font-medium text-[#d1d5db]">Sales Returns</div>
            <div data-sensitive className="tnum mt-1 font-display text-2xl font-bold text-white">
              {money(s.salesReturnsAmount)}
            </div>
            <div className="mt-0.5 text-[0.7rem] text-white/70">{int(s.salesReturnsCount)} credit/return vouchers</div>
          </button>
          <button
            type="button"
            onClick={() => setTab("operators")}
            className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5 text-left transition-colors hover:border-white/30 hover:bg-white/[0.1]"
          >
            <div className="text-[0.7rem] font-medium text-[#d1d5db]">Counter Terminals</div>
            <div className="tnum mt-1 font-display text-2xl font-bold text-[#a7f3d0]">{int(s.distinctPcs)}</div>
            <div className="mt-0.5 text-[0.7rem] text-white/70">{int(s.eventLogCount)} BUSY system events logged</div>
          </button>
        </div>
      </section>

      {!report.mssqlAvailable && (
        <Notice tone="amber">
          SQL Server direct connection was unavailable for <code>DeletedInfo</code> / <code>EventLog</code> (which exist only in SQL Server, not the MySQL mirror). Edited vouchers and returns from <code>CheckList</code> are still shown below.
        </Notice>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${
                  active
                    ? "border-brand bg-brand text-white shadow-xs"
                    : "border-rule bg-surface text-ink-2 hover:border-brand/45 hover:text-ink"
                }`}
              >
                <Icon size={14} aria-hidden />
                <span>{t.label}</span>
                <span
                  className={`tnum rounded-full px-1.5 py-0.25 text-[0.68rem] font-bold ${
                    active ? "bg-white/20 text-white" : t.danger ? "bg-danger-soft text-danger" : "bg-sunken text-ink-3"
                  }`}
                >
                  {int(t.count)}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search bill, party, user, PC..."
            className="h-9 w-56 rounded-lg border border-rule bg-surface pl-8 pr-3 text-xs text-ink placeholder:text-ink-3 focus:border-brand focus:outline-none sm:w-64"
          />
        </div>
      </div>

      {/* Tab Content */}
      {tab === "deleted" && (
        <div className="space-y-4">
          <Panel title="Deleted Vouchers in BUSY" aside={`${int(filteredDeleted.length)} record${filteredDeleted.length === 1 ? "" : "s"}`}>
            {filteredDeleted.length === 0 ? (
              <Empty>No deleted vouchers recorded in BUSY&rsquo;s DeletedInfo audit log.</Empty>
            ) : (
              <>
                <MobileList>
                  {filteredDeleted.map((d, idx) => (
                    <li key={idx} className="flex items-start justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Tag tone="red">{d.vchTypeName}</Tag>
                          <span className="font-mono text-xs font-semibold text-ink">{d.vchNo}</span>
                          <span className="text-xs text-ink-3">{d.series}</span>
                        </div>
                        <div className="mt-1 text-xs text-ink-3">
                          Deleted by <b>{d.deletedBy || "Unknown"}</b> on {d.computerName || "PC"} · {dateTime(d.deletionTime)}
                        </div>
                      </div>
                      <div data-sensitive className="tnum shrink-0 font-semibold text-danger">
                        {money(d.originalAmount)}
                      </div>
                    </li>
                  ))}
                </MobileList>
                <DesktopTable>
                  <table className="ledger">
                    <thead>
                      <tr>
                        <th>Deleted At</th>
                        <th>Voucher Type</th>
                        <th>Series &amp; Bill No.</th>
                        <th>Voucher Date</th>
                        <th>Deleted By</th>
                        <th>Terminal PC</th>
                        <th className="num">Original Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredDeleted.map((d, idx) => (
                        <tr key={idx}>
                          <td className="whitespace-nowrap text-xs text-ink-2">{dateTime(d.deletionTime)}</td>
                          <td>
                            <Tag tone="red">{d.vchTypeName}</Tag>
                          </td>
                          <td>
                            <span className="font-mono font-semibold text-ink">{d.vchNo}</span>
                            <div className="text-xs text-ink-3">{d.series}</div>
                          </td>
                          <td className="whitespace-nowrap text-xs text-ink-3">{d.vchDateLabel || "—"}</td>
                          <td className="font-medium text-ink">{d.deletedBy || "—"}</td>
                          <td className="font-mono text-xs text-ink-3">{d.computerName || "—"}</td>
                          <td data-sensitive className="num font-semibold text-danger">
                            {money(d.originalAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DesktopTable>
              </>
            )}
          </Panel>

          {report.deletedMasters.length > 0 && (
            <Panel title="Deleted Masters (Accounts / Items)" aside={`${int(report.deletedMasters.length)} deleted`}>
              <ul className="divide-y divide-rule">
                {report.deletedMasters.map((m, idx) => (
                  <li key={idx} className="flex items-center justify-between px-4 py-2.5 text-sm">
                    <span className="font-medium text-ink">{m.name}</span>
                    <Tag tone="grey">{m.masterType === 2 ? "Account" : m.masterType === 6 ? "Item" : `Type ${m.masterType}`}</Tag>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      )}

      {tab === "edits" && (
        <Panel
          title="Post-Creation Edited Vouchers (BUSY CheckList)"
          aside={
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["all", `All (${int(report.editedVouchers.length)})`],
                  ["late", `Late >24h (${int(report.editedVouchers.filter((e) => e.lateEdit).length)})`],
                  ["repeated", `3+ Edits (${int(report.editedVouchers.filter((e) => e.repeatedEdit).length)})`],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setEditFilter(k)}
                  className={`rounded-full border px-2.5 py-0.5 text-[0.7rem] font-semibold ${
                    editFilter === k
                      ? "border-brand bg-brand-soft text-brand-strong"
                      : "border-rule bg-canvas text-ink-3 hover:text-ink"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          }
        >
          {filteredEdits.length === 0 ? (
            <Empty>No edited vouchers match this filter.</Empty>
          ) : (
            <>
              <MobileList at="lg">
                {filteredEdits.map((e) => (
                  <li key={e.vchCode} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <Link
                        href={voucherHref(e.vchType, e.vchCode)}
                        className="font-semibold text-ink hover:text-brand-strong hover:underline"
                      >
                        {e.vchTypeName} {e.vchNo || `#${e.vchCode}`}
                      </Link>
                      <div className="mt-0.5 text-xs text-ink-3">
                        {e.party || "—"} · Edited {int(e.editCount)}× by <b>{e.lastEditedBy}</b>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {e.lateEdit && <Tag tone="red">{lagLabel(e.lagHours)}</Tag>}
                        {e.repeatedEdit && <Tag tone="amber">{int(e.editCount)} edits</Tag>}
                        <span className="font-mono text-[0.68rem] text-ink-3">{e.computerName}</span>
                      </div>
                    </div>
                    <div data-sensitive className="tnum shrink-0 font-semibold text-ink">
                      {money(e.amount)}
                    </div>
                  </li>
                ))}
              </MobileList>
              <DesktopTable at="lg">
                <table className="ledger">
                  <thead>
                    <tr>
                      <th>Voucher</th>
                      <th>Party</th>
                      <th>Created</th>
                      <th>Last Edited</th>
                      <th>Risk Flags</th>
                      <th>Terminal PC</th>
                      <th className="num">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEdits.map((e) => (
                      <tr key={e.vchCode}>
                        <td>
                          <Link
                            href={voucherHref(e.vchType, e.vchCode)}
                            className="font-medium text-ink hover:text-brand-strong hover:underline"
                          >
                            {e.vchTypeName} <span className="font-mono">{e.vchNo || `#${e.vchCode}`}</span>
                          </Link>
                          <div className="text-xs text-ink-3">
                            {e.series || "Main"} · {date(e.date)}
                          </div>
                        </td>
                        <td>
                          {e.partyCode ? (
                            <Link href={`/accounts/${e.partyCode}`} className="text-ink hover:text-brand-strong hover:underline">
                              {e.party}
                            </Link>
                          ) : (
                            <span className="text-ink-3">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap text-xs text-ink-3">
                          <div>{dateTime(e.createdAt)}</div>
                          <div>by {e.createdBy || "—"}</div>
                        </td>
                        <td className="whitespace-nowrap text-xs text-ink-2">
                          <div className="font-medium">{dateTime(e.lastEditedAt)}</div>
                          <div className="text-ink-3">by {e.lastEditedBy || "—"}</div>
                        </td>
                        <td>
                          <div className="flex flex-wrap items-center gap-1">
                            {e.lateEdit ? (
                              <Tag tone="red">
                                <Clock size={11} className="mr-1" aria-hidden />
                                {lagLabel(e.lagHours)}
                              </Tag>
                            ) : (
                              <Tag tone="grey">{lagLabel(e.lagHours)}</Tag>
                            )}
                            {e.repeatedEdit && <Tag tone="amber">{int(e.editCount)} edits</Tag>}
                          </div>
                        </td>
                        <td className="font-mono text-xs text-ink-3">{e.computerName || "—"}</td>
                        <td data-sensitive className="num font-semibold">
                          {money(e.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DesktopTable>
            </>
          )}
        </Panel>
      )}

      {tab === "returns" && (
        <Panel title="Highest-Value Sales Returns" aside={`Top ${int(filteredReturns.length)} of ${int(s.salesReturnsCount)}`}>
          {filteredReturns.length === 0 ? (
            <Empty>No sales returns found.</Empty>
          ) : (
            <>
              <MobileList>
                {filteredReturns.map((r) => (
                  <li key={r.vchCode} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <Link href={`/vouchers/${r.vchCode}`} className="font-mono font-semibold text-ink hover:text-brand-strong hover:underline">
                        {r.vchNo || `#${r.vchCode}`}
                      </Link>
                      <div className="text-xs text-ink-3">
                        {r.party || "—"} · {date(r.date)}
                      </div>
                    </div>
                    <div data-sensitive className="tnum shrink-0 font-semibold text-danger">
                      {money(r.amount)}
                    </div>
                  </li>
                ))}
              </MobileList>
              <DesktopTable>
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Return Voucher</th>
                    <th>Customer</th>
                    <th>Created By / PC</th>
                    <th className="num">Return Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredReturns.map((r) => (
                    <tr key={r.vchCode}>
                      <td className="whitespace-nowrap text-xs text-ink-3">{date(r.date)}</td>
                      <td>
                        <Link href={`/vouchers/${r.vchCode}`} className="font-mono font-medium text-ink hover:text-brand-strong hover:underline">
                          {r.vchNo || `#${r.vchCode}`}
                        </Link>
                        {r.series && <span className="ml-2 text-xs text-ink-3">{r.series}</span>}
                      </td>
                      <td>
                        {r.partyCode ? (
                          <Link href={`/customers/${r.partyCode}`} className="text-ink hover:text-brand-strong hover:underline">
                            {r.party}
                          </Link>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="text-xs text-ink-3">
                        {r.createdBy || "—"} {r.computerName ? `· ${r.computerName}` : ""}
                      </td>
                      <td data-sensitive className="num font-semibold text-danger">
                        {money(r.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DesktopTable>
            </>
          )}
        </Panel>
      )}

      {tab === "events" && (
        <Panel title="BUSY System & Configuration EventLog" aside={`${int(filteredEvents.length)} events`}>
          {filteredEvents.length === 0 ? (
            <Empty>No BUSY EventLog entries match your search.</Empty>
          ) : (
            <>
              <MobileList>
                {filteredEvents.map((ev) => (
                  <li key={ev.uid} className="space-y-1 px-4 py-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-ink">{ev.userName}</span>
                      <Tag tone={ev.category.toLowerCase().includes("config") ? "amber" : "grey"}>{ev.category || "System"}</Tag>
                    </div>
                    <p className="text-xs text-ink-2">{ev.description}</p>
                    <div className="text-[0.68rem] text-ink-3">
                      {dateTime(ev.date)} · {ev.computerName || "PC"}
                    </div>
                  </li>
                ))}
              </MobileList>
              <DesktopTable>
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>User</th>
                    <th>Category</th>
                    <th>Description</th>
                    <th>Terminal PC</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEvents.map((ev) => (
                    <tr key={ev.uid}>
                      <td className="whitespace-nowrap text-xs text-ink-3">{dateTime(ev.date)}</td>
                      <td className="font-medium text-ink">{ev.userName}</td>
                      <td>
                        <Tag tone={ev.category.toLowerCase().includes("config") ? "amber" : "grey"}>{ev.category || "System"}</Tag>
                      </td>
                      <td className="text-xs text-ink-2">{ev.description}</td>
                      <td className="font-mono text-xs text-ink-3">{ev.computerName || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DesktopTable>
            </>
          )}
        </Panel>
      )}

      {tab === "operators" && (
        <Panel title="BUSY Terminal PCs & Operators" aside={`${int(report.operators.length)} operator-terminal pairs`}>
          {report.operators.length === 0 ? (
            <Empty>No operator check-list records found.</Empty>
          ) : (
            <>
              <MobileList>
                {report.operators.map((o) => {
                  const rate = o.createdCount > 0 ? (o.editedCount / o.createdCount) * 100 : 0;
                  return (
                    <li key={`${o.computerName}-${o.userName}`} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="font-mono text-sm font-semibold text-ink">{o.computerName}</div>
                        <div className="text-xs text-ink-3">
                          User <b>{o.userName}</b> · {int(o.createdCount)} created · {int(o.editedCount)} edited
                        </div>
                      </div>
                      <Tag tone={rate > 5 ? "amber" : "green"}>{rate.toFixed(1)}%</Tag>
                    </li>
                  );
                })}
              </MobileList>
              <DesktopTable>
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Terminal PC</th>
                    <th>BUSY User</th>
                    <th className="num">Vouchers Created</th>
                    <th className="num">Post-Creation Edits</th>
                    <th className="num">Edit Rate</th>
                    <th>Last Activity</th>
                  </tr>
                </thead>
                <tbody>
                  {report.operators.map((o) => {
                    const rate = o.createdCount > 0 ? (o.editedCount / o.createdCount) * 100 : 0;
                    return (
                      <tr key={`${o.computerName}-${o.userName}`}>
                        <td className="font-mono font-semibold text-ink">{o.computerName}</td>
                        <td className="font-medium text-ink-2">{o.userName}</td>
                        <td className="num">{int(o.createdCount)}</td>
                        <td className="num font-semibold">{int(o.editedCount)}</td>
                        <td className="num">
                          <Tag tone={rate > 5 ? "amber" : "green"}>{rate.toFixed(1)}%</Tag>
                        </td>
                        <td className="whitespace-nowrap text-xs text-ink-3">{dateTime(o.lastSeen)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </DesktopTable>
            </>
          )}
        </Panel>
      )}
    </div>
  );
}
