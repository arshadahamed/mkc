"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  CheckSquare,
  Loader2,
  MessageCircle,
  Printer,
  Save,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { ReorderItemRow, ReorderPlanBundle } from "@/lib/queries/suppliers";
import type {
  PoStatus,
  PurchaseOrderLine,
  PurchaseOrderRecord,
  SupplierContactRecord,
} from "@/lib/procurement-store";

const PO_STATUSES: readonly PoStatus[] = ["draft", "sent", "received", "cancelled"];
import { buildSupplierPoWhatsAppMessage, buildWhatsAppUrl } from "@/lib/whatsapp";
import { date, dateTime, int, money, qty } from "@/lib/format";
import { Figure, Figures, Panel, Tag } from "@/components/ui";

type UrgencyFilter = "needsReorder" | "negative" | "critical" | "all";

function urgencyTag(u: ReorderItemRow["urgency"]) {
  if (u === "negative") return <Tag tone="red">Negative stock</Tag>;
  if (u === "stockout") return <Tag tone="red">Out of stock</Tag>;
  if (u === "critical") return <Tag tone="amber">≤ 10d cover</Tag>;
  if (u === "low") return <Tag tone="amber">≤ 21d cover</Tag>;
  return <Tag tone="green">Healthy</Tag>;
}

function poStatusTone(s: PoStatus): "grey" | "amber" | "green" | "red" {
  if (s === "received") return "green";
  if (s === "sent") return "amber";
  if (s === "cancelled") return "red";
  return "grey";
}

function suggestedOrderQty(item: ReorderItemRow, targetCoverDays: number): number {
  const needed = targetCoverDays * item.dailyVelocity - item.stock;
  if (needed <= 0.01) return item.stock < 0 ? Math.ceil(Math.abs(item.stock)) : 0;
  return Math.max(1, Math.ceil(needed));
}

function defaultUnitCost(item: ReorderItemRow): number {
  if (item.lastGrnRate !== null && item.lastGrnRate > 0) return Math.round(item.lastGrnRate * 100) / 100;
  return Math.round(item.purchasePrice * 100) / 100;
}

export function ReorderPoBuilder({
  companyName,
  shopPhone,
  shopAddress,
  todayIso,
  plan,
  initialSupplierCode,
  contacts,
  initialOrders,
}: {
  companyName: string;
  shopPhone: string;
  shopAddress: string;
  todayIso: string;
  plan: ReorderPlanBundle;
  initialSupplierCode: number;
  contacts: Record<number, SupplierContactRecord>;
  initialOrders: PurchaseOrderRecord[];
}) {
  const [supplierCode, setSupplierCode] = useState<number>(initialSupplierCode);
  const [targetDays, setTargetDays] = useState<number>(30);
  const [urgencyFilter, setUrgencyFilter] = useState<UrgencyFilter>("needsReorder");
  const [q, setQ] = useState("");

  // Selected items map: itemCode -> { qty, cost }
  const [selected, setSelected] = useState<Record<number, { qty: number; cost: number }>>({});
  const [supplierPhoneOverride, setSupplierPhoneOverride] = useState<string>("");
  const [expectedDate, setExpectedDate] = useState<string>("");
  const [poNote, setPoNote] = useState<string>("");

  const [orders, setOrders] = useState<PurchaseOrderRecord[]>(initialOrders);
  const [previewPo, setPreviewPo] = useState<PurchaseOrderRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const itemsByCode = useMemo(() => {
    const m = new Map<number, ReorderItemRow>();
    for (const it of plan.items) m.set(it.code, it);
    return m;
  }, [plan.items]);

  const filteredItems = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase();
    return plan.items.filter((it) => {
      if (supplierCode > 0 && it.supplierCode !== supplierCode) return false;
      const sug = suggestedOrderQty(it, targetDays);
      if (urgencyFilter === "needsReorder" && sug <= 0 && it.urgency === "ok") return false;
      if (urgencyFilter === "negative" && it.stock >= -0.0005) return false;
      if (urgencyFilter === "critical" && !["negative", "stockout", "critical"].includes(it.urgency)) return false;
      if (needle) {
        const hay = `${it.name} ${it.nameSl ?? ""} ${it.alias} ${it.supplierName}`.toLocaleLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [plan.items, supplierCode, targetDays, urgencyFilter, q]);

  const selectedLines: PurchaseOrderLine[] = useMemo(() => {
    const out: PurchaseOrderLine[] = [];
    for (const [codeStr, cfg] of Object.entries(selected)) {
      const it = itemsByCode.get(Number(codeStr));
      if (!it || cfg.qty <= 0) continue;
      out.push({
        itemCode: it.code,
        name: it.name,
        alias: it.alias || undefined,
        unit: it.unit,
        qty: cfg.qty,
        estUnitCost: cfg.cost,
        estTotal: Math.round(cfg.qty * cfg.cost * 100) / 100,
        stockAtOrder: it.stock,
      });
    }
    return out;
  }, [selected, itemsByCode]);

  const selectedTotalEst = useMemo(
    () => Math.round(selectedLines.reduce((s, l) => s + l.estTotal, 0) * 100) / 100,
    [selectedLines],
  );

  const activeSupplierInfo = useMemo(() => {
    if (supplierCode > 0) {
      const found = plan.suppliers.find((s) => s.code === supplierCode);
      const contact = contacts[supplierCode];
      return {
        code: supplierCode,
        name: found?.name ?? contact?.supplierName ?? "Selected Supplier",
        phone: supplierPhoneOverride || contact?.phone || "",
        repName: contact?.repName,
      };
    }
    // Derive from first selected item if all selected belong to one supplier
    const firstSelected = selectedLines[0] ? itemsByCode.get(selectedLines[0].itemCode) : undefined;
    if (firstSelected && firstSelected.supplierCode > 0) {
      const contact = contacts[firstSelected.supplierCode];
      return {
        code: firstSelected.supplierCode,
        name: firstSelected.supplierName,
        phone: supplierPhoneOverride || contact?.phone || "",
        repName: contact?.repName,
      };
    }
    return {
      code: 0,
      name: "Multiple / General Supplier",
      phone: supplierPhoneOverride,
      repName: undefined,
    };
  }, [supplierCode, plan.suppliers, contacts, supplierPhoneOverride, selectedLines, itemsByCode]);

  const urgentCounts = useMemo(() => {
    let neg = 0;
    let stockout = 0;
    let critical = 0;
    for (const it of plan.items) {
      if (it.urgency === "negative") neg += 1;
      else if (it.urgency === "stockout") stockout += 1;
      else if (it.urgency === "critical") critical += 1;
    }
    return { neg, stockout, critical };
  }, [plan.items]);

  function toggleItem(it: ReorderItemRow) {
    setSelected((prev) => {
      if (prev[it.code]) {
        const next = { ...prev };
        delete next[it.code];
        return next;
      }
      return {
        ...prev,
        [it.code]: {
          qty: Math.max(1, suggestedOrderQty(it, targetDays)),
          cost: defaultUnitCost(it),
        },
      };
    });
  }

  function selectAllVisibleUrgent() {
    setSelected((prev) => {
      const next = { ...prev };
      for (const it of filteredItems.slice(0, 60)) {
        const sug = suggestedOrderQty(it, targetDays);
        if (sug > 0) {
          next[it.code] = { qty: sug, cost: defaultUnitCost(it) };
        }
      }
      return next;
    });
  }

  function clearSelection() {
    setSelected({});
    setPreviewPo(null);
  }

  async function savePo(status: PoStatus = "draft") {
    if (selectedLines.length === 0) {
      setFeedback({ tone: "err", text: "Tick at least one item to generate a purchase order." });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/purchase-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          supplierCode: activeSupplierInfo.code,
          supplierName: activeSupplierInfo.name,
          supplierPhone: activeSupplierInfo.phone || undefined,
          repName: activeSupplierInfo.repName,
          expectedDate: expectedDate || undefined,
          status,
          items: selectedLines,
          note: poNote.trim() || undefined,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ tone: "err", text: body.error || "Could not create purchase order." });
        return;
      }
      const created = body.order as PurchaseOrderRecord;
      setOrders((prev) => [created, ...prev]);
      setPreviewPo(created);
      setFeedback({ tone: "ok", text: `Saved ${created.poNo} for ${created.supplierName} (${money(created.totalEst)}).` });
    } catch {
      setFeedback({ tone: "err", text: "Network error while saving PO." });
    } finally {
      setSaving(false);
    }
  }

  async function updatePoStatus(id: string, status: PoStatus) {
    setBusyId(id);
    try {
      const res = await fetch("/api/purchase-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ kind: "status", id, status }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.order) {
        setOrders((prev) => prev.map((o) => (o.id === id ? (body.order as PurchaseOrderRecord) : o)));
      }
    } finally {
      setBusyId(null);
    }
  }

  async function removePo(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/purchase-orders?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (res.ok) {
        setOrders((prev) => prev.filter((o) => o.id !== id));
        if (previewPo?.id === id) setPreviewPo(null);
      }
    } finally {
      setBusyId(null);
    }
  }

  function sendWhatsAppPo(po?: PurchaseOrderRecord) {
    const itemsToSend = po ? po.items : selectedLines;
    if (itemsToSend.length === 0) return;
    const supName = po ? po.supplierName : activeSupplierInfo.name;
    const phone = po ? po.supplierPhone : activeSupplierInfo.phone;
    const msg = buildSupplierPoWhatsAppMessage({
      companyName,
      shopPhone: shopPhone || undefined,
      poNo: po ? po.poNo : "DRAFT PO",
      supplierName: supName,
      items: itemsToSend.map((it) => ({
        name: it.name,
        alias: it.alias,
        qty: it.qty,
        unit: it.unit,
        estCost: it.estTotal,
      })),
      totalEst: po ? po.totalEst : selectedTotalEst,
      note: po ? po.note : poNote,
    });
    window.open(buildWhatsAppUrl(phone, msg), "_blank", "noopener,noreferrer");
  }

  const printDoc = previewPo ?? {
    poNo: "DRAFT PO",
    supplierName: activeSupplierInfo.name,
    supplierPhone: activeSupplierInfo.phone,
    repName: activeSupplierInfo.repName,
    expectedDate,
    items: selectedLines,
    totalEst: selectedTotalEst,
    note: poNote,
  };

  return (
    <div className="space-y-6">
      {/* Printable A4 Purchase Order */}
      <div className="hidden print:block">
        <div className="border-b-2 border-ink pb-3">
          <div className="flex items-start justify-between">
            <div>
              <h1 className="font-display text-2xl font-bold">{companyName}</h1>
              {shopAddress && <p className="text-xs text-ink-2">{shopAddress}</p>}
              {shopPhone && <p className="text-xs text-ink-2">Tel: {shopPhone}</p>}
            </div>
            <div className="text-right">
              <div className="font-display text-xl font-bold uppercase tracking-wider">Purchase Order</div>
              <div className="font-mono text-sm font-semibold">{printDoc.poNo}</div>
              <div className="text-xs text-ink-2">Date: {date(todayIso)}</div>
              {printDoc.expectedDate && <div className="text-xs text-ink-2">Expected: {date(printDoc.expectedDate)}</div>}
            </div>
          </div>
          <div className="mt-3 text-sm">
            <strong>Supplier:</strong> {printDoc.supplierName}
            {printDoc.repName ? ` · Attn: ${printDoc.repName}` : ""}
            {printDoc.supplierPhone ? ` · Tel: ${printDoc.supplierPhone}` : ""}
          </div>
        </div>

        <table className="mt-4 w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-ink text-left">
              <th className="py-1.5 pr-2">#</th>
              <th className="py-1.5 pr-2">Code</th>
              <th className="py-1.5 pr-2">Product</th>
              <th className="py-1.5 pr-2 text-right">Order Qty</th>
              <th className="py-1.5 pr-2 text-right">Est. Unit Cost</th>
              <th className="py-1.5 text-right">Est. Amount (LKR)</th>
            </tr>
          </thead>
          <tbody>
            {printDoc.items.map((l, idx) => (
              <tr key={`${l.itemCode}-${idx}`} className="border-b border-rule">
                <td className="py-1.5 pr-2">{idx + 1}</td>
                <td className="py-1.5 pr-2 font-mono">{l.alias || l.itemCode}</td>
                <td className="py-1.5 pr-2 font-medium">{l.name}</td>
                <td className="py-1.5 pr-2 text-right font-semibold">
                  {qty(l.qty)} {l.unit}
                </td>
                <td className="py-1.5 pr-2 text-right">{money(l.estUnitCost)}</td>
                <td className="py-1.5 text-right font-semibold">{money(l.estTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-4 flex justify-end">
          <div className="w-64 border-t border-ink pt-2 text-sm">
            <div className="flex justify-between font-display text-base font-bold">
              <span>Estimated PO Total</span>
              <span>{money(printDoc.totalEst)}</span>
            </div>
          </div>
        </div>
        {printDoc.note && <p className="mt-4 text-xs text-ink-2">Instructions: {printDoc.note}</p>}
      </div>

      {/* Screen KPIs */}
      <div className="print:hidden">
        <Figures cols={4}>
          <Figure label="Negative Stock SKUs" value={int(urgentCounts.neg)} tone={urgentCounts.neg > 0 ? "danger" : undefined} note="Needs immediate replenishment / audit" />
          <Figure label="Out of Stock (Active)" value={int(urgentCounts.stockout)} tone={urgentCounts.stockout > 0 ? "danger" : undefined} note="Sold in last 90d, 0 stock now" />
          <Figure label="Critical (≤ 10d Cover)" value={int(urgentCounts.critical)} note={`Velocity as of ${date(plan.asOfDate)}`} />
          <Figure label="Selected for PO" value={`${int(selectedLines.length)} items`} note={selectedTotalEst > 0 ? `Est. ${money(selectedTotalEst)}` : "Tick rows below"} />
        </Figures>
      </div>

      {/* Filter & Target Cover Controls */}
      <Panel title="Auto-Reorder Replenishment Engine" aside={`Target cover: ${targetDays} days`} className="print:hidden">
        <div className="space-y-3 border-b border-rule bg-canvas/45 p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-medium text-ink-3">Filter by Supplier</label>
              <select
                value={supplierCode || ""}
                onChange={(e) => {
                  setSupplierCode(Number(e.target.value) || 0);
                  setSupplierPhoneOverride("");
                }}
                className="field-input h-9 w-full text-xs"
              >
                <option value="">All suppliers ({int(plan.items.length)} active SKUs)</option>
                {plan.suppliers.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name} ({s.urgentCount} urgent / {s.count})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-medium text-ink-3">Search Product</label>
              <div className="relative">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                <input
                  type="search"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="English, සිංහල or item code…"
                  className="field-input h-9 w-full pl-8 text-xs"
                />
              </div>
            </div>

            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-medium text-ink-3">Target Stock Cover (Days)</label>
              <div className="flex flex-wrap items-center gap-1">
                {[14, 21, 30, 45, 60].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setTargetDays(d)}
                    className={`h-9 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                      targetDays === d
                        ? "border-brand bg-brand text-white"
                        : "border-rule bg-surface text-ink-2 hover:border-brand"
                    }`}
                  >
                    {d}d
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["needsReorder", "Needs reorder"],
                  ["negative", "Negative stock"],
                  ["critical", "Stockout & ≤ 10d"],
                  ["all", "All active movers"],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setUrgencyFilter(k)}
                  className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${
                    urgencyFilter === k
                      ? "border-brand bg-brand-soft text-brand-strong"
                      : "border-rule bg-surface text-ink-3 hover:text-ink"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={selectAllVisibleUrgent}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-brand/40 bg-brand-soft/65 px-3 text-xs font-semibold text-brand-strong hover:bg-brand hover:text-white"
              >
                <Sparkles size={13} />
                Auto-select visible needs
              </button>
              {selectedLines.length > 0 && (
                <button
                  type="button"
                  onClick={clearSelection}
                  className="h-8 rounded-lg border border-rule px-2.5 text-xs font-medium text-ink-3 hover:text-ink"
                >
                  Clear ({int(selectedLines.length)})
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Reorder Candidates Table */}
        {filteredItems.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-ink-3">No items match these reorder filters.</div>
        ) : (
          <div className="max-h-[32rem] overflow-auto">
            <table className="ledger w-full">
              <thead className="sticky top-0 z-10">
                <tr>
                  <th className="w-10 text-center">PO</th>
                  <th>Product &amp; Supplier</th>
                  <th>Urgency</th>
                  <th className="num">Stock</th>
                  <th className="num">30d / 90d Sold</th>
                  <th className="num">Cover</th>
                  <th className="num">Order Qty</th>
                  <th className="num">Est. Cost</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.slice(0, 200).map((it) => {
                  const picked = selected[it.code];
                  const sug = suggestedOrderQty(it, targetDays);
                  const cost = picked ? picked.cost : defaultUnitCost(it);
                  const orderQty = picked ? picked.qty : sug;
                  return (
                    <tr key={it.code} className={picked ? "bg-brand-soft/25" : undefined}>
                      <td className="text-center">
                        <input
                          type="checkbox"
                          checked={Boolean(picked)}
                          onChange={() => toggleItem(it)}
                          aria-label={`Include ${it.name} in PO`}
                          className="size-4 accent-brand"
                        />
                      </td>
                      <td className="min-w-[14rem]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link href={`/items/${it.code}`} className="font-medium text-ink hover:text-brand-strong hover:underline">
                            {it.name}
                          </Link>
                          {it.alias && <span className="font-mono text-[0.68rem] text-ink-3">{it.alias}</span>}
                        </div>
                        {it.nameSl && it.nameSl !== it.name && <div className="text-xs text-ink-2">{it.nameSl}</div>}
                        <div className="text-[0.7rem] text-ink-3">{it.supplierName}</div>
                      </td>
                      <td className="whitespace-nowrap">{urgencyTag(it.urgency)}</td>
                      <td className={`num tnum font-semibold ${it.stock <= 0.0005 ? "text-danger" : ""}`}>
                        {qty(it.stock)} {it.unit}
                      </td>
                      <td className="num tnum text-xs">
                        <div>{qty(it.sold30)} / 30d</div>
                        <div className="text-ink-3">{qty(it.sold90)} / 90d</div>
                      </td>
                      <td className="num tnum whitespace-nowrap text-xs">
                        {it.daysCover !== null ? `${it.daysCover.toFixed(0)}d` : "—"}
                      </td>
                      <td className="num">
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={orderQty || ""}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value));
                            setSelected((prev) => ({
                              ...prev,
                              [it.code]: { qty: val, cost },
                            }));
                          }}
                          className="field-input h-8 w-20 text-right text-xs tnum"
                        />
                      </td>
                      <td className="num whitespace-nowrap">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={cost}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value));
                            setSelected((prev) => ({
                              ...prev,
                              [it.code]: { qty: picked ? picked.qty : Math.max(1, sug), cost: val },
                            }));
                          }}
                          className="field-input h-8 w-24 text-right text-xs tnum"
                        />
                        {it.lastGrnDate && (
                          <div className="text-[0.66rem] text-ink-3">GRN {date(it.lastGrnDate)}</div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* PO Generation Footer */}
        <div className="border-t border-rule bg-surface p-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="md:col-span-4">
              <label className="mb-1 block text-xs font-medium text-ink-3">PO Supplier &amp; WhatsApp Phone</label>
              <div className="text-xs font-semibold text-ink">{activeSupplierInfo.name}</div>
              <input
                type="text"
                value={supplierPhoneOverride || activeSupplierInfo.phone}
                onChange={(e) => setSupplierPhoneOverride(e.target.value)}
                placeholder="Supplier rep phone (077 XXX XXXX)"
                className="field-input mt-1 h-9 w-full text-xs"
              />
            </div>
            <div className="md:col-span-3">
              <label className="mb-1 block text-xs font-medium text-ink-3">Expected Delivery Date</label>
              <input
                type="date"
                value={expectedDate}
                onChange={(e) => setExpectedDate(e.target.value)}
                className="field-input mt-5 h-9 w-full text-xs"
              />
            </div>
            <div className="md:col-span-5">
              <label className="mb-1 block text-xs font-medium text-ink-3">PO Note / Delivery Instructions</label>
              <input
                type="text"
                value={poNote}
                onChange={(e) => setPoNote(e.target.value)}
                placeholder="e.g. Please deliver before Friday morning with invoice."
                className="field-input mt-5 h-9 w-full text-xs"
              />
            </div>
          </div>

          {feedback && (
            <div
              className={`mt-3 rounded-xl border px-3.5 py-2 text-xs font-medium ${
                feedback.tone === "ok"
                  ? "border-brand/35 bg-brand-soft/60 text-brand-strong"
                  : "border-danger/35 bg-danger-soft text-danger"
              }`}
            >
              {feedback.text}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm">
              <CheckSquare size={16} className="text-brand" />
              <span>
                <strong>{int(selectedLines.length)}</strong> line{selectedLines.length === 1 ? "" : "s"} · Est. Total:{" "}
                <strong data-sensitive className="tnum font-display text-brand-strong">
                  {money(selectedTotalEst)}
                </strong>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving || selectedLines.length === 0}
                onClick={() => void savePo("draft")}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-45"
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                Save Purchase Order
              </button>
              <button
                type="button"
                disabled={selectedLines.length === 0}
                onClick={() => sendWhatsAppPo()}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-[#25D366]/45 bg-[#25D366]/12 px-3.5 text-xs font-semibold text-[#157a3c] hover:bg-[#25D366]/20 disabled:opacity-45 dark:text-[#6be2a3]"
              >
                <MessageCircle size={14} />
                Send via WhatsApp
              </button>
              <button
                type="button"
                disabled={selectedLines.length === 0 && !previewPo}
                onClick={() => window.print()}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-rule bg-surface px-3.5 text-xs font-semibold text-ink-2 hover:border-brand hover:text-ink disabled:opacity-45"
              >
                <Printer size={14} />
                Print A4 PO
              </button>
            </div>
          </div>
        </div>
      </Panel>

      {/* Saved Purchase Orders History */}
      <Panel title="Saved Purchase Orders" aside={`${int(orders.length)} orders`} className="print:hidden">
        {orders.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-ink-3">No purchase orders generated yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="ledger w-full">
              <thead>
                <tr>
                  <th>PO #</th>
                  <th>Supplier</th>
                  <th className="num">Lines</th>
                  <th className="num">Est. Total</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="whitespace-nowrap">
                      <div className="font-mono text-xs font-bold text-brand-strong">{o.poNo}</div>
                      <div className="text-[0.68rem] text-ink-3">
                        {dateTime(o.createdAt)} · {o.createdBy}
                      </div>
                    </td>
                    <td>
                      <div className="font-medium text-ink">
                        {o.supplierCode > 0 ? (
                          <Link href={`/suppliers/${o.supplierCode}`} className="hover:text-brand-strong hover:underline">
                            {o.supplierName}
                          </Link>
                        ) : (
                          o.supplierName
                        )}
                      </div>
                      {o.supplierPhone && <div className="text-xs text-ink-3">{o.supplierPhone}</div>}
                    </td>
                    <td className="num tnum">{int(o.items.length)}</td>
                    <td data-sensitive className="num tnum font-semibold">
                      {money(o.totalEst)}
                    </td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        <Tag tone={poStatusTone(o.status)}>{o.status}</Tag>
                        <select
                          aria-label={`Change status for ${o.poNo}`}
                          disabled={busyId === o.id}
                          value={o.status}
                          onChange={(e) => void updatePoStatus(o.id, e.target.value as PoStatus)}
                          className="h-7 rounded-md border border-rule bg-canvas px-1.5 text-[0.7rem] font-medium text-ink-2"
                        >
                          {PO_STATUSES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>
                    </td>
                    <td className="whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewPo(o);
                            window.setTimeout(() => window.print(), 60);
                          }}
                          className="rounded-lg border border-rule px-2 py-1 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
                        >
                          Print
                        </button>
                        <button
                          type="button"
                          onClick={() => sendWhatsAppPo(o)}
                          className="rounded-lg border border-[#25D366]/40 bg-[#25D366]/10 px-2 py-1 text-xs font-semibold text-[#157a3c] hover:bg-[#25D366]/20 dark:text-[#6be2a3]"
                        >
                          WhatsApp
                        </button>
                        <button
                          type="button"
                          disabled={busyId === o.id}
                          onClick={() => void removePo(o.id)}
                          aria-label={`Delete ${o.poNo}`}
                          className="grid size-7 place-items-center rounded-lg text-ink-3 hover:bg-danger-soft hover:text-danger"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
