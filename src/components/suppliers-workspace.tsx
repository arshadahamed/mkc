"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  PackagePlus,
  Phone,
  Save,
  Search,
  UserPen,
  X,
} from "lucide-react";
import type { OpenSupplierBill, SuppliersHubBundle, SupplierSummaryRow } from "@/lib/queries/suppliers";
import type { SupplierContactRecord } from "@/lib/procurement-store";
import { date, int, money } from "@/lib/format";
import { Figure, Figures, Panel, Tag } from "@/components/ui";

type TabMode = "suppliers" | "calendar";
type FilterMode = "all" | "overdue" | "dueSoon" | "payable" | "lowStock";

export function SuppliersWorkspace({
  bundle,
  initialContacts,
}: {
  bundle: SuppliersHubBundle;
  initialContacts: Record<number, SupplierContactRecord>;
}) {
  const [tab, setTab] = useState<TabMode>("suppliers");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [q, setQ] = useState("");
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [contacts, setContacts] = useState<Record<number, SupplierContactRecord>>(initialContacts);

  // Quick contact editor modal
  const [editing, setEditing] = useState<SupplierSummaryRow | null>(null);
  const [repName, setRepName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [leadTimeDays, setLeadTimeDays] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  function openContactEditor(s: SupplierSummaryRow) {
    const existing = contacts[s.code];
    setEditing(s);
    setRepName(existing?.repName ?? "");
    setPhone(existing?.phone ?? s.mobile ?? s.telNo ?? "");
    setEmail(existing?.email ?? "");
    setLeadTimeDays(existing?.leadTimeDays !== undefined ? String(existing.leadTimeDays) : "");
    setPaymentTerms(existing?.paymentTerms ?? "");
    setNote(existing?.note ?? "");
    setSaveErr(null);
  }

  async function saveContact() {
    if (!editing) return;
    setSaving(true);
    setSaveErr(null);
    try {
      const res = await fetch("/api/purchase-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          kind: "contact",
          supplierCode: editing.code,
          supplierName: editing.name,
          repName,
          phone,
          email,
          leadTimeDays: leadTimeDays.trim() ? Number(leadTimeDays) : null,
          paymentTerms,
          note,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSaveErr(body.error || "Could not save contact.");
        return;
      }
      if (body.contact) {
        const rec = body.contact as SupplierContactRecord;
        setContacts((prev) => ({ ...prev, [rec.supplierCode]: rec }));
      }
      setEditing(null);
    } catch {
      setSaveErr("Network error while saving supplier contact.");
    } finally {
      setSaving(false);
    }
  }

  const filteredSuppliers = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase();
    return bundle.suppliers.filter((s) => {
      if (filter === "overdue" && s.overdueAmount < 1) return false;
      if (filter === "dueSoon" && s.dueSoonAmount < 1) return false;
      if (filter === "payable" && s.balancePayable < 1) return false;
      if (filter === "lowStock" && s.lowStockItemsCount === 0) return false;
      if (needle) {
        const c = contacts[s.code];
        const hay = `${s.name} ${s.town ?? ""} ${s.mobile ?? ""} ${c?.repName ?? ""} ${c?.phone ?? ""}`.toLocaleLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [bundle.suppliers, contacts, filter, q]);

  const calendarBills = useMemo(() => {
    const list: Array<OpenSupplierBill & { supplierName: string }> = [];
    for (const s of bundle.suppliers) {
      for (const b of s.bills) {
        list.push({ ...b, supplierName: s.name });
      }
    }
    return list.sort((a, b) => (a.dueDate ?? a.billDate).localeCompare(b.dueDate ?? b.billDate));
  }, [bundle.suppliers]);

  return (
    <div className="space-y-5">
      <Figures cols={4}>
        <Figure
          label="Total Payables Owed"
          value={money(bundle.summary.totalPayable)}
          note={`${int(bundle.summary.owedSuppliersCount)} of ${int(bundle.summary.totalSuppliers)} suppliers`}
        />
        <Figure
          label="Overdue Supplier Bills"
          value={money(bundle.summary.overdueTotal)}
          tone={bundle.summary.overdueTotal > 1 ? "danger" : undefined}
          note="Past BUSY due date"
        />
        <Figure
          label="Due Within 7 Days"
          value={money(bundle.summary.dueSoonTotal)}
          note={`As of ${date(bundle.asOfDate)}`}
        />
        <Figure
          label="All-Time Purchases"
          value={money(bundle.summary.purchasesTotal)}
          note={`${int(calendarBills.length)} open Tran3 bills`}
        />
      </Figures>

      {/* Tabs & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-rule bg-surface p-1">
          <button
            type="button"
            onClick={() => setTab("suppliers")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              tab === "suppliers" ? "bg-brand text-white shadow-2xs" : "text-ink-2 hover:text-ink"
            }`}
          >
            <Building2 size={14} />
            Suppliers ({int(bundle.suppliers.length)})
          </button>
          <button
            type="button"
            onClick={() => setTab("calendar")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              tab === "calendar" ? "bg-brand text-white shadow-2xs" : "text-ink-2 hover:text-ink"
            }`}
          >
            <CalendarClock size={14} />
            Payables Due Calendar ({int(calendarBills.length)})
          </button>
        </div>

        {tab === "suppliers" && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search supplier or rep…"
                className="field-input h-9 w-56 pl-8 text-xs"
              />
            </label>
            <div className="flex flex-wrap items-center gap-1">
              {(
                [
                  ["all", "All"],
                  ["overdue", "Overdue"],
                  ["dueSoon", "Due ≤ 7d"],
                  ["payable", "With balance"],
                  ["lowStock", "Low stock SKUs"],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFilter(k)}
                  className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${
                    filter === k
                      ? "border-brand bg-brand-soft text-brand-strong"
                      : "border-rule bg-surface text-ink-3 hover:text-ink"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {tab === "suppliers" ? (
        <Panel title="Creditor Directory & Payables Aging" aside={`${int(filteredSuppliers.length)} suppliers`}>
          {filteredSuppliers.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-ink-3">No suppliers match the current filter.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="ledger w-full">
                <thead>
                  <tr>
                    <th className="w-8" />
                    <th>Supplier &amp; Rep</th>
                    <th className="num">Payable Balance</th>
                    <th className="num">Overdue</th>
                    <th className="num">Due ≤ 7d</th>
                    <th>Next Due</th>
                    <th className="num">Catalog / Low</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredSuppliers.map((s) => {
                    const c = contacts[s.code];
                    const effectivePhone = c?.phone || s.mobile || s.telNo || "";
                    const isOpen = Boolean(expanded[s.code]);
                    return (
                      <FragmentRow
                        key={s.code}
                        supplier={s}
                        contact={c}
                        effectivePhone={effectivePhone}
                        isOpen={isOpen}
                        onToggle={() => setExpanded((prev) => ({ ...prev, [s.code]: !prev[s.code] }))}
                        onEditContact={() => openContactEditor(s)}
                      />
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      ) : (
        <Panel title="Supplier Bills Maturity Schedule (BUSY Tran3)" aside={`${int(calendarBills.length)} unpaid bills`}>
          {calendarBills.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-ink-3">No open supplier bills found in BUSY.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="ledger w-full">
                <thead>
                  <tr>
                    <th>Due Date</th>
                    <th>Status</th>
                    <th>Supplier</th>
                    <th>Bill Ref</th>
                    <th>Bill Date</th>
                    <th className="num">Pending (LKR)</th>
                  </tr>
                </thead>
                <tbody>
                  {calendarBills.map((b) => {
                    const isOverdue = b.daysUntilDue !== null ? b.daysUntilDue < 0 : b.daysOld > 30;
                    const isDueSoon = !isOverdue && b.daysUntilDue !== null && b.daysUntilDue <= 7;
                    return (
                      <tr key={`${b.partyCode}-${b.refCode}`}>
                        <td className="whitespace-nowrap font-medium">{b.dueDate ? date(b.dueDate) : "No due date"}</td>
                        <td className="whitespace-nowrap">
                          {isOverdue ? (
                            <Tag tone="red">
                              {b.daysUntilDue !== null ? `${int(Math.abs(b.daysUntilDue))}d overdue` : `${int(b.daysOld)}d old`}
                            </Tag>
                          ) : isDueSoon ? (
                            <Tag tone="amber">Due in {int(b.daysUntilDue ?? 0)}d</Tag>
                          ) : (
                            <Tag tone="green">
                              {b.daysUntilDue !== null ? `${int(b.daysUntilDue)}d left` : `${int(b.daysOld)}d old`}
                            </Tag>
                          )}
                        </td>
                        <td>
                          <Link href={`/suppliers/${b.partyCode}`} className="font-medium hover:text-brand-strong hover:underline">
                            {b.supplierName}
                          </Link>
                        </td>
                        <td className="whitespace-nowrap font-mono text-xs">
                          {b.vchCode ? (
                            <Link href={`/vouchers/${b.vchCode}`} className="text-brand-strong hover:underline">
                              {b.refNo}
                            </Link>
                          ) : (
                            b.refNo
                          )}
                        </td>
                        <td className="whitespace-nowrap text-xs text-ink-3">{date(b.billDate)}</td>
                        <td data-sensitive className="num tnum font-semibold">
                          {money(b.pending)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {/* Supplier Rep Contact Editor Modal */}
      {editing && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setEditing(null);
          }}
        >
          <div className="w-full max-w-lg rounded-2xl border border-rule bg-surface p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-ink">Supplier Rep &amp; Order Contact</h3>
                <p className="text-xs text-ink-3">{editing.name} (stored locally for WhatsApp POs)</p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="grid size-8 place-items-center rounded-lg text-ink-3 hover:bg-sunken hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-3">Sales Rep Name</label>
                <input value={repName} onChange={(e) => setRepName(e.target.value)} placeholder="e.g. Kamal Perera" className="field-input h-9 w-full text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-3">WhatsApp / Mobile</label>
                <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="077 XXX XXXX" className="field-input h-9 w-full text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-3">Email</label>
                <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="orders@supplier.lk" className="field-input h-9 w-full text-sm" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-3">Lead Time (days)</label>
                <input type="number" min="0" max="180" value={leadTimeDays} onChange={(e) => setLeadTimeDays(e.target.value)} placeholder="e.g. 5" className="field-input h-9 w-full text-sm" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-ink-3">Credit / Payment Terms</label>
                <input value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} placeholder="e.g. 30 days credit / Cheque on delivery" className="field-input h-9 w-full text-sm" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-ink-3">Internal Note</label>
                <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Delivery schedule, minimum order qty, etc." className="field-input w-full py-2 text-xs" />
              </div>
            </div>

            {saveErr && <p className="mt-3 text-xs font-medium text-danger">{saveErr}</p>}

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="h-9 rounded-lg border border-rule px-3.5 text-xs font-semibold text-ink-2 hover:bg-sunken"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveContact()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-50"
              >
                <Save size={14} />
                {saving ? "Saving…" : "Save contact"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function FragmentRow({
  supplier: s,
  contact: c,
  effectivePhone,
  isOpen,
  onToggle,
  onEditContact,
}: {
  supplier: SupplierSummaryRow;
  contact?: SupplierContactRecord;
  effectivePhone: string;
  isOpen: boolean;
  onToggle: () => void;
  onEditContact: () => void;
}) {
  return (
    <>
      <tr>
        <td>
          {s.bills.length > 0 && (
            <button
              type="button"
              onClick={onToggle}
              aria-label={`Toggle open bills for ${s.name}`}
              className="grid size-6 place-items-center rounded text-ink-3 hover:bg-sunken hover:text-ink"
            >
              {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          )}
        </td>
        <td>
          <div className="flex flex-wrap items-center gap-1.5">
            <Link href={`/suppliers/${s.code}`} className="font-semibold text-ink hover:text-brand-strong hover:underline">
              {s.name}
            </Link>
            {s.overdueAmount >= 1 && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-danger-soft px-1.5 py-0.25 text-[0.65rem] font-bold text-danger">
                <AlertTriangle size={10} /> Overdue
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-ink-3">
            {c?.repName && <span className="font-medium text-ink-2">Rep: {c.repName}</span>}
            {effectivePhone ? (
              <span className="inline-flex items-center gap-1 font-mono text-[0.72rem] text-ink-2">
                <Phone size={10} />
                {effectivePhone}
              </span>
            ) : (
              <span className="italic text-ink-3/75">No phone saved</span>
            )}
            {c?.leadTimeDays !== undefined && <span>· {c.leadTimeDays}d lead</span>}
          </div>
        </td>
        <td data-sensitive className={`num tnum font-semibold ${s.balancePayable >= 1 ? "text-ink" : "text-ink-3"}`}>
          {s.balancePayable >= 1 ? money(s.balancePayable) : s.balancePayable <= -1 ? `${money(Math.abs(s.balancePayable))} Adv` : "Settled"}
          {s.openBillsCount > 0 && <div className="text-[0.68rem] font-normal text-ink-3">{int(s.openBillsCount)} open bills</div>}
        </td>
        <td data-sensitive className={`num tnum ${s.overdueAmount >= 1 ? "font-semibold text-danger" : "text-ink-3"}`}>
          {s.overdueAmount >= 1 ? money(s.overdueAmount) : "—"}
        </td>
        <td data-sensitive className={`num tnum ${s.dueSoonAmount >= 1 ? "font-semibold text-coconut-ink" : "text-ink-3"}`}>
          {s.dueSoonAmount >= 1 ? money(s.dueSoonAmount) : "—"}
        </td>
        <td className="whitespace-nowrap text-xs text-ink-2">
          {s.nextDueDate ? date(s.nextDueDate) : "—"}
          {s.lastPurchaseDate && <div className="text-[0.68rem] text-ink-3">GRN {date(s.lastPurchaseDate)}</div>}
        </td>
        <td className="num whitespace-nowrap text-xs">
          <span className="tnum font-medium">{int(s.catalogItemsCount)}</span>
          {s.lowStockItemsCount > 0 && (
            <span className="ml-1.5 rounded-full bg-coconut-soft px-1.5 py-0.25 text-[0.68rem] font-semibold text-coconut-ink">
              {int(s.lowStockItemsCount)} low
            </span>
          )}
        </td>
        <td className="whitespace-nowrap text-right">
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={onEditContact}
              title="Add / edit rep phone & lead time"
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-rule px-2 text-xs font-medium text-ink-2 hover:border-brand hover:text-brand-strong"
            >
              <UserPen size={12} />
              Rep
            </button>
            <Link
              href={`/suppliers/reorder?supplier=${s.code}`}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-brand/35 bg-brand-soft/60 px-2 text-xs font-semibold text-brand-strong hover:bg-brand hover:text-white"
            >
              <PackagePlus size={12} />
              Order
            </Link>
          </div>
        </td>
      </tr>
      {isOpen && s.bills.length > 0 && (
        <tr className="bg-canvas/70">
          <td colSpan={8} className="px-6 py-3">
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-3">
              Open Payable Bills ({int(s.bills.length)})
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {s.bills.map((b) => {
                const over = b.daysUntilDue !== null ? b.daysUntilDue < 0 : b.daysOld > 30;
                return (
                  <div
                    key={b.refCode}
                    className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                      over ? "border-danger/35 bg-danger-soft/35" : "border-rule bg-surface"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-ink">
                        {b.vchCode ? (
                          <Link href={`/vouchers/${b.vchCode}`} className="hover:text-brand-strong hover:underline">
                            {b.refNo}
                          </Link>
                        ) : (
                          b.refNo
                        )}
                      </div>
                      <div className="text-[0.68rem] text-ink-3">
                        Bill {date(b.billDate)} · Due {b.dueDate ? date(b.dueDate) : "n/a"}
                      </div>
                    </div>
                    <div className="text-right">
                      <div data-sensitive className="tnum font-bold text-ink">
                        {money(b.pending)}
                      </div>
                      <div className={`text-[0.66rem] font-semibold ${over ? "text-danger" : "text-ink-3"}`}>
                        {b.daysUntilDue !== null
                          ? b.daysUntilDue < 0
                            ? `${Math.abs(b.daysUntilDue)}d overdue`
                            : `in ${b.daysUntilDue}d`
                          : `${b.daysOld}d old`}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
