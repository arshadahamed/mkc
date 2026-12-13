"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Banknote,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  MessageCircle,
  Printer,
  Save,
  Trash2,
} from "lucide-react";
import type { DayCloseReport } from "@/lib/queries/day-close";
import type { DayCloseRecord } from "@/lib/day-close-store";
import { buildDayCloseSummaryMessage, buildWhatsAppUrl } from "@/lib/whatsapp";
import { date, dateTime, int, money } from "@/lib/format";
import { DesktopTable, Empty, MobileList, Panel, Tag } from "@/components/ui";

const DENOMS = [5000, 2000, 1000, 500, 100, 50, 20, 10] as const;

function shiftDay(iso: string, delta: number): string {
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms + delta * 86_400_000).toISOString().slice(0, 10);
}

export function DayCloseWorkspace({
  report,
  savedForDay,
  recentCloses,
  companyName,
  isAdmin,
}: {
  report: DayCloseReport;
  savedForDay: DayCloseRecord | null;
  recentCloses: DayCloseRecord[];
  companyName: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [openingFloatStr, setOpeningFloatStr] = useState(String(savedForDay?.openingFloat ?? 0));
  const [notes, setNotes] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const d of DENOMS) init[String(d)] = String(savedForDay?.notes[String(d)] ?? "");
    return init;
  });
  const [coinsStr, setCoinsStr] = useState(String(savedForDay?.coinsAmount ?? ""));
  const [note, setNote] = useState(savedForDay?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [closes, setCloses] = useState<DayCloseRecord[]>(recentCloses);

  const s = report.summary;
  const openingFloat = Math.max(0, Number(openingFloatStr) || 0);
  const coinsAmount = Math.max(0, Number(coinsStr) || 0);

  const countedCash = useMemo(() => {
    let sum = coinsAmount;
    for (const d of DENOMS) {
      const qty = Math.max(0, Math.floor(Number(notes[String(d)] || 0) || 0));
      sum += d * qty;
    }
    return Math.round(sum * 100) / 100;
  }, [coinsAmount, notes]);

  const expectedDrawerCash = Math.round((openingFloat + s.expectedNetCashFlow) * 100) / 100;
  const variance = Math.round((countedCash - expectedDrawerCash) * 100) / 100;
  const hasCountEntered = countedCash > 0 || Boolean(savedForDay);

  const waHref = useMemo(() => {
    const msg = buildDayCloseSummaryMessage({
      companyName,
      dateLabel: date(report.dayIso),
      netSales: s.netSales,
      billsCount: s.billsCount,
      returnsTotal: s.returnsTotal,
      cashAtTill: s.cashAtTill,
      cardTotal: s.cardTotal,
      chequeTotal: s.chequeTotal,
      creditSales: s.creditSales,
      customerReceiptsCash: s.receiptsCash,
      cashPaidOut: s.paymentsCash,
      expectedDrawerCash,
      countedCash: hasCountEntered ? countedCash : null,
      variance: hasCountEntered ? variance : null,
      counters: report.counters.map((c) => ({ name: c.seriesName, bills: c.bills, sales: c.grossSales })),
    });
    return buildWhatsAppUrl(null, msg);
  }, [companyName, countedCash, expectedDrawerCash, hasCountEntered, report.counters, report.dayIso, s, variance]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    setSaving(true);
    try {
      const numericNotes: Record<string, number> = {};
      for (const d of DENOMS) numericNotes[String(d)] = Math.max(0, Math.floor(Number(notes[String(d)] || 0) || 0));

      const res = await fetch("/api/close-day", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          date: report.dayIso,
          openingFloat,
          notes: numericNotes,
          coinsAmount,
          expectedCash: expectedDrawerCash,
          netSalesSnapshot: s.netSales,
          billsSnapshot: s.billsCount,
          note,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; record?: DayCloseRecord; error?: string };
      if (!res.ok || !json.ok || !json.record) {
        setStatusMsg({ tone: "err", text: json.error || "Could not save day-close sign-off." });
        return;
      }
      setCloses((prev) => [json.record!, ...prev.filter((r) => r.date !== json.record!.date)]);
      setStatusMsg({
        tone: "ok",
        text: `Saved End-of-Day Z-Report for ${date(report.dayIso)} (Counted ${money(json.record.countedCash)}).`,
      });
      router.refresh();
    } catch {
      setStatusMsg({ tone: "err", text: "Network error while saving Z-Report." });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteClose = async (dayIso: string) => {
    try {
      const res = await fetch(`/api/close-day?date=${encodeURIComponent(dayIso)}`, { method: "DELETE" });
      if (res.ok) {
        setCloses((prev) => prev.filter((r) => r.date !== dayIso));
        setStatusMsg({ tone: "ok", text: `Deleted sign-off for ${date(dayIso)}.` });
        router.refresh();
      }
    } catch {
      setStatusMsg({ tone: "err", text: "Could not delete record." });
    }
  };

  return (
    <div className="space-y-5">
      {/* Monsoon Slate End-of-Day Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-2/70 bg-gradient-to-br from-[#122524] via-[#19302c] to-[#13222b] p-5 text-white shadow-sm sm:p-6">
        <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3 py-1 text-[0.7rem] font-semibold uppercase tracking-wider text-[#b7e49c]">
              <Banknote size={12} aria-hidden />
              End-of-Day Shift Z-Report &amp; Cash Drawer Close
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Daily Close · {date(report.dayIso)}
            </h1>
            <p className="mt-1 text-sm text-[#c6dad1]">
              Live read-only BUSY counter shift breakdown, cash/card/cheque/credit split, and physical LKR note reconciliation.
            </p>
          </div>

          <div className="no-print flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center overflow-hidden rounded-xl border border-white/18 bg-white/8">
              <button
                type="button"
                onClick={() => router.push(`/close-day?day=${shiftDay(report.dayIso, -1)}`)}
                className="grid h-9 w-8 place-items-center text-white/80 hover:bg-white/10 hover:text-white"
                title="Previous day"
              >
                <ChevronLeft size={15} />
              </button>
              <label className="inline-flex items-center gap-1.5 px-2 text-xs font-semibold text-white">
                <CalendarDays size={13} className="text-[#a9d986]" aria-hidden />
                <input
                  type="date"
                  value={report.dayIso}
                  onChange={(e) => {
                    if (e.target.value) router.push(`/close-day?day=${e.target.value}`);
                  }}
                  className="bg-transparent text-xs font-semibold text-white outline-none [color-scheme:dark]"
                />
              </label>
              <button
                type="button"
                onClick={() => router.push(`/close-day?day=${shiftDay(report.dayIso, 1)}`)}
                className="grid h-9 w-8 place-items-center text-white/80 hover:bg-white/10 hover:text-white"
                title="Next day"
              >
                <ChevronRight size={15} />
              </button>
            </div>
            {report.dayIso !== report.latestBusyDate && (
              <Link
                href={`/close-day?day=${report.latestBusyDate}`}
                className="inline-flex h-9 items-center rounded-xl border border-white/18 bg-white/8 px-3 text-xs font-semibold text-white hover:bg-white/15"
              >
                Latest ({date(report.latestBusyDate)})
              </Link>
            )}
            <a
              href={waHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#16a34a] px-3 text-xs font-semibold text-white shadow-xs hover:opacity-90"
            >
              <MessageCircle size={14} aria-hidden />
              WhatsApp Z-Report
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/18 bg-white/8 px-3 text-xs font-semibold text-white hover:bg-white/15"
            >
              <Printer size={14} aria-hidden />
              Print
            </button>
          </div>
        </div>

        {/* 4 Daily Totals */}
        <div className="relative z-10 mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5">
            <div className="text-[0.7rem] font-medium text-[#c5dad0]">Net Sales</div>
            <div data-sensitive className="tnum mt-1 font-display text-2xl font-bold text-white">
              {money(s.netSales)}
            </div>
            <div className="mt-0.5 text-[0.7rem] text-[#b7e49c]">
              {int(s.billsCount)} bills · {int(s.returnsCount)} return{s.returnsCount === 1 ? "" : "s"}
            </div>
          </div>

          <div className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5">
            <div className="text-[0.7rem] font-medium text-[#c5dad0]">Till Cash + Card + Chq</div>
            <div data-sensitive className="tnum mt-1 font-display text-2xl font-bold text-[#a7f3d0]">
              {money(s.cashAtTill + s.cardTotal + s.chequeTotal)}
            </div>
            <div data-sensitive className="mt-0.5 text-[0.7rem] text-white/75">
              Cash {money(s.cashAtTill)} · Card {money(s.cardTotal)}
            </div>
          </div>

          <div className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5">
            <div className="text-[0.7rem] font-medium text-[#c5dad0]">Credit Sales &amp; Receipts</div>
            <div data-sensitive className="tnum mt-1 font-display text-2xl font-bold text-[#fde68a]">
              {money(s.creditSales)}
            </div>
            <div data-sensitive className="mt-0.5 text-[0.7rem] text-white/75">
              Receipts collected: {money(s.receiptsTotal)} ({int(s.receiptsCount)})
            </div>
          </div>

          <div className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5">
            <div className="text-[0.7rem] font-medium text-[#c5dad0]">Expected Cash in Drawer</div>
            <div data-sensitive className="tnum mt-1 font-display text-2xl font-bold text-white">
              {money(expectedDrawerCash)}
            </div>
            <div data-sensitive className="mt-0.5 text-[0.7rem] text-white/75">
              Float {money(openingFloat)} + Cash flow {money(s.expectedNetCashFlow)}
            </div>
          </div>
        </div>
      </section>

      {/* Per-Counter Breakdown */}
      <Panel
        title="Counter-by-Counter Z-Report Breakdown"
        aside={
          <Link href={`/sales?from=${report.dayIso}&to=${report.dayIso}`} className="text-xs font-semibold text-brand-strong hover:underline">
            View all {int(s.billsCount)} bills →
          </Link>
        }
      >
        {report.counters.length === 0 ? (
          <Empty>No sales bills recorded in BUSY on {date(report.dayIso)}.</Empty>
        ) : (
          <>
            <MobileList at="lg">
              {report.counters.map((c) => (
                <li key={c.seriesCode} className="space-y-1.5 px-4 py-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-ink">{c.seriesName}</span>
                    <span data-sensitive className="tnum font-display font-bold text-ink">
                      {money(c.grossSales)}
                    </span>
                  </div>
                  <div data-sensitive className="flex flex-wrap gap-x-3 text-xs text-ink-3">
                    <span>{int(c.bills)} bills</span>
                    <span>Cash {money(c.cashAmt)}</span>
                    {c.cardAmt > 0 && <span>Card {money(c.cardAmt)}</span>}
                    {c.creditAmt > 0 && <span className="text-coconut-ink">Credit {money(c.creditAmt)}</span>}
                  </div>
                </li>
              ))}
            </MobileList>

            <DesktopTable at="lg">
              <table className="ledger">
                <thead>
                  <tr>
                    <th>Counter / Series</th>
                    <th>Bill Range</th>
                    <th className="num">Bills</th>
                    <th className="num">Gross Sales</th>
                    <th className="num">Discounts</th>
                    <th className="num">Cash at Till</th>
                    <th className="num">Card</th>
                    <th className="num">Cheque</th>
                    <th className="num">Credit</th>
                  </tr>
                </thead>
                <tbody>
                  {report.counters.map((c) => (
                    <tr key={c.seriesCode}>
                      <td className="font-semibold text-ink">{c.seriesName}</td>
                      <td className="font-mono text-xs text-ink-3">
                        {c.firstBill && c.lastBill
                          ? c.firstBill === c.lastBill
                            ? c.firstBill
                            : `${c.firstBill} → ${c.lastBill}`
                          : "—"}
                      </td>
                      <td className="num">{int(c.bills)}</td>
                      <td data-sensitive className="num font-semibold">
                        {money(c.grossSales)}
                      </td>
                      <td data-sensitive className="num text-ink-3">
                        {c.discounts > 0.5 ? money(c.discounts) : "—"}
                      </td>
                      <td data-sensitive className="num text-brand-strong">
                        {money(c.cashAmt)}
                      </td>
                      <td data-sensitive className="num">
                        {c.cardAmt > 0.5 ? money(c.cardAmt) : "—"}
                      </td>
                      <td data-sensitive className="num">
                        {c.chequeAmt > 0.5 ? money(c.chequeAmt) : "—"}
                      </td>
                      <td data-sensitive className="num font-medium text-coconut-ink">
                        {c.creditAmt > 0.5 ? money(c.creditAmt) : "—"}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-rule bg-sunken/50 font-bold">
                    <td colSpan={2}>Total across all counters</td>
                    <td className="num">{int(s.billsCount)}</td>
                    <td data-sensitive className="num">
                      {money(s.grossSales)}
                    </td>
                    <td data-sensitive className="num">
                      {money(s.discountsTotal)}
                    </td>
                    <td data-sensitive className="num text-brand-strong">
                      {money(s.cashAtTill)}
                    </td>
                    <td data-sensitive className="num">
                      {money(s.cardTotal)}
                    </td>
                    <td data-sensitive className="num">
                      {money(s.chequeTotal)}
                    </td>
                    <td data-sensitive className="num text-coconut-ink">
                      {money(s.creditSales)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </DesktopTable>
          </>
        )}
      </Panel>

      {/* Cash Drawer Waterfall + LKR Physical Cash Denomination Counter */}
      <div className="grid gap-5 lg:grid-cols-12">
        <Panel title="Expected Cash Drawer Formula" className="lg:col-span-5">
          <div className="space-y-3 p-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="dc-float" className="text-ink-2">
                Opening cash float (LKR)
              </label>
              <input
                id="dc-float"
                type="number"
                min={0}
                step="any"
                value={openingFloatStr}
                onChange={(e) => setOpeningFloatStr(e.target.value)}
                className="field-input tnum h-8 w-36 text-right font-mono"
              />
            </div>
            <div className="flex items-center justify-between border-t border-rule/70 pt-2.5">
              <span className="text-ink-2">+ Counter cash sales (POS till)</span>
              <span data-sensitive className="tnum font-semibold text-brand-strong">
                {money(s.cashAtTill)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-2">+ Customer cash receipts ({int(s.receiptsCount)} total)</span>
              <span data-sensitive className="tnum font-semibold text-brand-strong">
                {money(s.receiptsCash)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-2">− Supplier / expense cash paid out ({int(s.paymentsCount)} total)</span>
              <span data-sensitive className="tnum font-semibold text-danger">
                −{money(s.paymentsCash)}
              </span>
            </div>
            <div className="flex items-center justify-between border-t-2 border-rule pt-3 font-display text-base font-bold text-ink">
              <span>Expected Cash in Drawer</span>
              <span data-sensitive className="tnum">
                {money(expectedDrawerCash)}
              </span>
            </div>

            {report.accounts.length > 0 && (
              <div className="mt-4 border-t border-rule pt-3">
                <div className="mb-2 text-xs font-bold uppercase tracking-wider text-ink-3">Cash &amp; Bank Accounts Moved Today</div>
                <ul className="space-y-1.5 text-xs">
                  {report.accounts.map((a) => (
                    <li key={a.accountCode} className="flex items-center justify-between">
                      <Link href={`/accounts/${a.accountCode}`} className="font-medium text-ink-2 hover:text-brand-strong hover:underline">
                        {a.accountName}
                      </Link>
                      <span data-sensitive className="tnum font-semibold text-ink">
                        {a.netDayMovement >= 0 ? "+" : "−"}
                        {money(Math.abs(a.netDayMovement))}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Panel>

        <Panel
          title="Physical LKR Cash Count & Sign-Off"
          aside={
            savedForDay ? (
              <Tag tone="green">
                <CheckCircle2 size={11} className="mr-1" aria-hidden />
                Closed by {savedForDay.closedBy}
              </Tag>
            ) : (
              <Tag tone="amber">Not signed off yet</Tag>
            )
          }
          className="lg:col-span-7"
        >
          <form onSubmit={handleSave} className="space-y-4 p-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {DENOMS.map((d) => {
                const count = Math.max(0, Math.floor(Number(notes[String(d)] || 0) || 0));
                return (
                  <label key={d} className="flex flex-col gap-1 rounded-xl border border-rule bg-canvas/60 p-2.5">
                    <span className="flex items-center justify-between text-xs font-semibold text-ink-2">
                      <span>Rs {d.toLocaleString("en-LK")}</span>
                      {count > 0 && (
                        <span data-sensitive className="tnum text-[0.68rem] text-brand-strong">
                          {money(d * count)}
                        </span>
                      )}
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      value={notes[String(d)] ?? ""}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [String(d)]: e.target.value }))}
                      placeholder="0"
                      className="field-input tnum h-8 w-full font-mono"
                    />
                  </label>
                );
              })}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Coins / Loose Cash Total (LKR)
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={coinsStr}
                  onChange={(e) => setCoinsStr(e.target.value)}
                  placeholder="0"
                  className="field-input tnum w-full font-mono"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Closing Remark / Handover Note
                <input
                  type="text"
                  maxLength={400}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Safe drop Rs 200,000 + Counter 1 & 2 balanced"
                  className="field-input w-full"
                />
              </label>
            </div>

            {/* Live Reconciliation Result Strip */}
            <div
              className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                !hasCountEntered
                  ? "border-rule bg-canvas"
                  : Math.abs(variance) < 1
                    ? "border-brand/35 bg-brand-soft/65"
                    : variance > 0
                      ? "border-credit/35 bg-credit-soft/65"
                      : "border-danger/35 bg-danger-soft/75"
              }`}
            >
              <div>
                <div className="text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3">Physical Counted Cash</div>
                <div data-sensitive className="tnum font-display text-xl font-extrabold text-ink">
                  {money(countedCash)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[0.7rem] font-semibold uppercase tracking-wider text-ink-3">Over / Short Variance</div>
                <div
                  data-sensitive
                  className={`tnum font-display text-xl font-extrabold ${
                    !hasCountEntered
                      ? "text-ink-3"
                      : Math.abs(variance) < 1
                        ? "text-brand-strong"
                        : variance > 0
                          ? "text-credit"
                          : "text-danger"
                  }`}
                >
                  {!hasCountEntered
                    ? "Enter count"
                    : Math.abs(variance) < 1
                      ? "Rs 0 · Exact Match"
                      : `${variance > 0 ? "+" : "−"}${money(Math.abs(variance))} ${variance > 0 ? "Over" : "Short"}`}
                </div>
              </div>
            </div>

            {statusMsg && (
              <div
                role={statusMsg.tone === "err" ? "alert" : "status"}
                className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                  statusMsg.tone === "err"
                    ? "border-danger/35 bg-danger-soft text-danger"
                    : "border-brand/35 bg-brand-soft/70 text-brand-strong"
                }`}
              >
                {statusMsg.text}
              </div>
            )}

            <div className="no-print flex flex-wrap items-center justify-end gap-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-brand px-4 text-xs font-semibold text-white shadow-xs hover:opacity-90 disabled:opacity-50"
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} aria-hidden />}
                Save Z-Report Sign-Off
              </button>
            </div>
          </form>
        </Panel>
      </div>

      {/* Recent Saved Day-Close History */}
      <Panel title="Recent Saved Day-Close Sign-Offs" aside={`${int(closes.length)} saved`}>
        {closes.length === 0 ? (
          <Empty>No day-close sign-offs saved yet. Count your drawer above and save your first closing sheet.</Empty>
        ) : (
          <DesktopTable>
            <table className="ledger">
              <thead>
                <tr>
                  <th>Date</th>
                  <th className="num">Net Sales</th>
                  <th className="num">Expected Cash</th>
                  <th className="num">Counted Cash</th>
                  <th className="num">Variance</th>
                  <th>Closed By</th>
                  <th>Note</th>
                  {isAdmin && <th></th>}
                </tr>
              </thead>
              <tbody>
                {closes.slice(0, 30).map((r) => (
                  <tr key={r.date}>
                    <td className="whitespace-nowrap">
                      <Link href={`/close-day?day=${r.date}`} className="font-semibold text-brand-strong hover:underline">
                        {date(r.date)}
                      </Link>
                    </td>
                    <td data-sensitive className="num">
                      {money(r.netSalesSnapshot)}
                    </td>
                    <td data-sensitive className="num">
                      {money(r.expectedCash)}
                    </td>
                    <td data-sensitive className="num font-semibold">
                      {money(r.countedCash)}
                    </td>
                    <td data-sensitive className="num">
                      <Tag tone={Math.abs(r.variance) < 1 ? "green" : r.variance > 0 ? "teal" : "red"}>
                        {Math.abs(r.variance) < 1 ? "Exact" : `${r.variance > 0 ? "+" : "−"}${money(Math.abs(r.variance))}`}
                      </Tag>
                    </td>
                    <td className="whitespace-nowrap text-xs text-ink-3">
                      {r.closedBy} · {dateTime(r.closedAt)}
                    </td>
                    <td className="max-w-[14rem] truncate text-xs text-ink-3">{r.note || "—"}</td>
                    {isAdmin && (
                      <td>
                        <button
                          type="button"
                          onClick={() => void handleDeleteClose(r.date)}
                          className="text-ink-3 hover:text-danger"
                          title="Delete close sign-off"
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </DesktopTable>
        )}
      </Panel>
    </div>
  );
}
