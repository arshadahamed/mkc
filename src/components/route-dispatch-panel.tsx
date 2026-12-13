"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Package,
  Printer,
  RefreshCw,
  Save,
  Trash2,
  Truck,
} from "lucide-react";
import type { DeliveryRoute } from "@/lib/routes-store";
import type { RoutingCustomerOption } from "@/lib/queries/customers";
import type { DispatchPartyFinance, RouteDispatchManifest } from "@/lib/queries/dispatch";
import type {
  DispatchStatus,
  RouteDispatchRecord,
  RouteDispatchStop,
  StopDeliveryStatus,
} from "@/lib/dispatch-store";

const DISPATCH_STATUSES: readonly DispatchStatus[] = ["loading", "dispatched", "completed", "cancelled"];
const STOP_DELIVERY_STATUSES: readonly StopDeliveryStatus[] = ["pending", "delivered", "partial", "failed"];
import { date, int, money, qty } from "@/lib/format";
import { Figure, Figures, Panel, Tag } from "@/components/ui";

function dispatchTone(s: DispatchStatus): "grey" | "amber" | "green" | "red" {
  if (s === "completed") return "green";
  if (s === "dispatched") return "amber";
  if (s === "cancelled") return "red";
  return "grey";
}

function stopTone(s: StopDeliveryStatus): "grey" | "amber" | "green" | "red" {
  if (s === "delivered") return "green";
  if (s === "partial") return "amber";
  if (s === "failed") return "red";
  return "grey";
}

function shiftIso(dayIso: string, deltaDays: number): string {
  const ms = Date.parse(`${dayIso}T00:00:00Z`);
  if (!Number.isFinite(ms)) return dayIso;
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

export function RouteDispatchPanel({
  companyName,
  todayIso,
  routes,
  customers,
  initialDispatches,
}: {
  companyName: string;
  todayIso: string;
  routes: DeliveryRoute[];
  customers: RoutingCustomerOption[];
  initialDispatches: RouteDispatchRecord[];
}) {
  const customerMap = useMemo(() => new Map(customers.map((c) => [c.code, c])), [customers]);

  const [dispatches, setDispatches] = useState<RouteDispatchRecord[]>(initialDispatches);
  const [activeId, setActiveId] = useState<string>(initialDispatches[0]?.id ?? "");

  // Generator state
  const [selectedRouteId, setSelectedRouteId] = useState<string>(routes[0]?.id ?? "");
  const [fromIso, setFromIso] = useState<string>(todayIso);
  const [toIso, setToIso] = useState<string>(todayIso);
  const [driver, setDriver] = useState<string>(routes[0]?.driver ?? "");
  const [vehicleNo, setVehicleNo] = useState<string>(routes[0]?.vehicleNo ?? "");
  const [notes, setNotes] = useState<string>("");

  const [loadingManifest, setLoadingManifest] = useState(false);
  const [manifest, setManifest] = useState<RouteDispatchManifest | null>(null);
  const [manifestRouteName, setManifestRouteName] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  // Reconciliation live BUSY receipts
  const [reconciling, setReconciling] = useState(false);
  const [reconcileData, setReconcileData] = useState<{
    dispatchId: string;
    partyFinances: Record<number, DispatchPartyFinance>;
    totalReceiptsPosted: number;
    checkedRange: { from: string; to: string };
  } | null>(null);

  // Stop editor drafts keyed by `${dispatchId}:${partyCode}`
  const [stopDrafts, setStopDrafts] = useState<
    Record<string, { status: StopDeliveryStatus; cash: string; cheque: string; chequeNote: string; podNote: string }>
  >({});
  const [savingStopKey, setSavingStopKey] = useState<string | null>(null);
  const [busyDispatchId, setBusyDispatchId] = useState<string | null>(null);

  const selectedRoute = useMemo(() => routes.find((r) => r.id === selectedRouteId) ?? null, [routes, selectedRouteId]);
  const activeDispatch = useMemo(() => dispatches.find((d) => d.id === activeId) ?? dispatches[0] ?? null, [dispatches, activeId]);

  function onSelectRoute(id: string) {
    setSelectedRouteId(id);
    const r = routes.find((x) => x.id === id);
    if (r) {
      setDriver(r.driver ?? "");
      setVehicleNo(r.vehicleNo ?? "");
    }
    setManifest(null);
  }

  async function fetchManifest() {
    if (!selectedRoute) {
      setFeedback({ tone: "err", text: "Create and save a delivery route first." });
      return;
    }
    setLoadingManifest(true);
    setFeedback(null);
    try {
      const qs = new URLSearchParams({ routeId: selectedRoute.id, from: fromIso, to: toIso });
      const res = await fetch(`/api/routes/dispatches?${qs.toString()}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ tone: "err", text: body.error || "Could not load BUSY manifest." });
        return;
      }
      setManifest(body.manifest as RouteDispatchManifest);
      setManifestRouteName(selectedRoute.name);
      setFeedback({
        tone: "ok",
        text: `Loaded ${(body.manifest as RouteDispatchManifest).invoices.length} invoices and ${(body.manifest as RouteDispatchManifest).loadItems.length} SKUs for ${selectedRoute.name}.`,
      });
    } catch {
      setFeedback({ tone: "err", text: "Network error while loading BUSY manifest." });
    } finally {
      setLoadingManifest(false);
    }
  }

  async function createDispatchRun() {
    if (!selectedRoute || !manifest) return;
    setCreating(true);
    setFeedback(null);
    try {
      const stopsPayload = selectedRoute.stops.map((st) => {
        const cust = customerMap.get(st.partyCode);
        const stopInvs = manifest.invoices.filter((i) => i.partyCode === st.partyCode);
        const fin = manifest.partyFinances[st.partyCode];
        return {
          partyCode: st.partyCode,
          partyName: cust?.name || `Customer #${st.partyCode}`,
          order: st.order,
          town: cust?.town ?? undefined,
          phone: cust?.mobile ?? undefined,
          invoicesCount: stopInvs.length,
          invoiceTotal: Math.round(stopInvs.reduce((s, i) => s + i.amount, 0) * 100) / 100,
          invoiceNos: stopInvs.map((i) => i.vchNo || `#${i.vchCode}`),
          balanceOwed: fin?.balanceOwed ?? Math.max(0, -(cust?.balance ?? 0)),
        };
      });

      const res = await fetch("/api/routes/dispatches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          routeId: selectedRoute.id,
          routeName: selectedRoute.name,
          dispatchDate: todayIso,
          invoiceFrom: manifest.fromIso,
          invoiceTo: manifest.toIso,
          driver: driver.trim() || undefined,
          vehicleNo: vehicleNo.trim() || undefined,
          stops: stopsPayload,
          loadItems: manifest.loadItems,
          totalInvoiceValue: manifest.totalInvoiceValue,
          notes: notes.trim() || undefined,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ tone: "err", text: body.error || "Could not create dispatch run." });
        return;
      }
      const created = body.dispatch as RouteDispatchRecord;
      setDispatches((prev) => [created, ...prev]);
      setActiveId(created.id);
      setManifest(null);
      setFeedback({ tone: "ok", text: `Created dispatch ${created.dispatchNo} (${created.stops.length} stops).` });
    } catch {
      setFeedback({ tone: "err", text: "Network error while creating dispatch." });
    } finally {
      setCreating(false);
    }
  }

  function getStopDraft(dId: string, s: RouteDispatchStop) {
    const key = `${dId}:${s.partyCode}`;
    return (
      stopDrafts[key] ?? {
        status: s.status,
        cash: s.cashCollected ? String(s.cashCollected) : "",
        cheque: s.chequeCollected ? String(s.chequeCollected) : "",
        chequeNote: s.chequeNote ?? "",
        podNote: s.podNote ?? "",
      }
    );
  }

  function patchStopDraft(
    dId: string,
    s: RouteDispatchStop,
    patch: Partial<{ status: StopDeliveryStatus; cash: string; cheque: string; chequeNote: string; podNote: string }>,
  ) {
    const key = `${dId}:${s.partyCode}`;
    const cur = getStopDraft(dId, s);
    setStopDrafts((prev) => ({ ...prev, [key]: { ...cur, ...patch } }));
  }

  async function saveStop(d: RouteDispatchRecord, s: RouteDispatchStop) {
    const key = `${d.id}:${s.partyCode}`;
    const draft = getStopDraft(d.id, s);
    setSavingStopKey(key);
    try {
      const res = await fetch("/api/routes/dispatches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          kind: "stop",
          dispatchId: d.id,
          partyCode: s.partyCode,
          status: draft.status,
          cashCollected: Number(draft.cash) || 0,
          chequeCollected: Number(draft.cheque) || 0,
          chequeNote: draft.chequeNote,
          podNote: draft.podNote,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.dispatch) {
        const updated = body.dispatch as RouteDispatchRecord;
        setDispatches((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      }
    } finally {
      setSavingStopKey(null);
    }
  }

  async function changeDispatchStatus(id: string, status: DispatchStatus) {
    setBusyDispatchId(id);
    try {
      const res = await fetch("/api/routes/dispatches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ kind: "status", dispatchId: id, status }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.dispatch) {
        const updated = body.dispatch as RouteDispatchRecord;
        setDispatches((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      }
    } finally {
      setBusyDispatchId(null);
    }
  }

  async function removeDispatch(id: string) {
    setBusyDispatchId(id);
    try {
      const res = await fetch(`/api/routes/dispatches?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (res.ok) {
        setDispatches((prev) => {
          const next = prev.filter((x) => x.id !== id);
          if (activeId === id) setActiveId(next[0]?.id ?? "");
          return next;
        });
      }
    } finally {
      setBusyDispatchId(null);
    }
  }

  async function refreshBusyReceipts(dispatchId: string) {
    setReconciling(true);
    try {
      const res = await fetch(`/api/routes/dispatches?reconcileId=${encodeURIComponent(dispatchId)}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        setReconcileData(body as typeof reconcileData);
      }
    } finally {
      setReconciling(false);
    }
  }

  const activeReconcile = activeDispatch && reconcileData?.dispatchId === activeDispatch.id ? reconcileData : null;
  const driverTotalCollected = activeDispatch
    ? Math.round((activeDispatch.totalCashCollected + activeDispatch.totalChequeCollected) * 100) / 100
    : 0;
  const deliveredCount = activeDispatch ? activeDispatch.stops.filter((s) => s.status === "delivered").length : 0;

  return (
    <div className="space-y-5">
      {/* Branded A4 Van Load Manifest & Driver POD Sheet (Print-Only) */}
      {activeDispatch && (
        <div className="hidden print:block">
          <div className="border-b-2 border-ink pb-3">
            <div className="flex items-start justify-between">
              <div>
                <h1 className="font-display text-xl font-bold">{companyName} — Delivery Van Manifest &amp; Collection Sheet</h1>
                <p className="text-xs text-ink-2">
                  Route: <strong>{activeDispatch.routeName}</strong> · Driver: {activeDispatch.driver || "—"} · Vehicle:{" "}
                  {activeDispatch.vehicleNo || "—"}
                </p>
              </div>
              <div className="text-right text-xs">
                <div className="font-mono text-sm font-bold">{activeDispatch.dispatchNo}</div>
                <div>Dispatch Date: {date(activeDispatch.dispatchDate)}</div>
                <div>
                  Bills: {date(activeDispatch.invoiceFrom)} to {date(activeDispatch.invoiceTo)}
                </div>
              </div>
            </div>
          </div>

          {activeDispatch.loadItems.length > 0 && (
            <div className="mt-4">
              <h2 className="mb-1.5 font-display text-sm font-bold uppercase">1. Warehouse Van Load Pick-List ({int(activeDispatch.loadItems.length)} SKUs)</h2>
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-ink text-left">
                    <th className="py-1 pr-2">#</th>
                    <th className="py-1 pr-2">Code</th>
                    <th className="py-1 pr-2">Product</th>
                    <th className="py-1 pr-2 text-right">Load Qty</th>
                    <th className="py-1 pr-2 text-right">Bills</th>
                    <th className="py-1 text-center">Loaded ✓</th>
                  </tr>
                </thead>
                <tbody>
                  {activeDispatch.loadItems.map((it, idx) => (
                    <tr key={`${it.itemCode}-${idx}`} className="border-b border-rule">
                      <td className="py-1 pr-2">{idx + 1}</td>
                      <td className="py-1 pr-2 font-mono">{it.alias || it.itemCode}</td>
                      <td className="py-1 pr-2">
                        {it.name}
                        {it.nameSl && it.nameSl !== it.name ? ` (${it.nameSl})` : ""}
                      </td>
                      <td className="py-1 pr-2 text-right font-semibold">
                        {qty(it.totalQty)} {it.unit}
                      </td>
                      <td className="py-1 pr-2 text-right">{int(it.billCount)}</td>
                      <td className="py-1 text-center">[ &nbsp; ]</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-5">
            <h2 className="mb-1.5 font-display text-sm font-bold uppercase">2. Customer Delivery &amp; Driver Collection Sheet ({int(activeDispatch.stops.length)} Stops)</h2>
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-ink text-left">
                  <th className="py-1 pr-2">#</th>
                  <th className="py-1 pr-2">Customer &amp; Phone</th>
                  <th className="py-1 pr-2">Invoices</th>
                  <th className="py-1 pr-2 text-right">Invoice Amt</th>
                  <th className="py-1 pr-2 text-right">A/c Balance</th>
                  <th className="py-1 pr-2 text-right">Cash Recd</th>
                  <th className="py-1 pr-2 text-right">Chq Recd</th>
                  <th className="py-1">Customer Sign / POD</th>
                </tr>
              </thead>
              <tbody>
                {activeDispatch.stops.map((s) => (
                  <tr key={s.partyCode} className="border-b border-rule">
                    <td className="py-2 pr-2 font-semibold">{s.order}</td>
                    <td className="py-2 pr-2">
                      <div className="font-medium">{s.partyName}</div>
                      <div className="text-[10px] text-ink-2">{[s.town, s.phone].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="py-2 pr-2 font-mono text-[10px]">{s.invoiceNos.join(", ") || "—"}</td>
                    <td className="py-2 pr-2 text-right">{s.invoiceTotal > 0 ? money(s.invoiceTotal) : "—"}</td>
                    <td className="py-2 pr-2 text-right">{s.balanceOwed > 0 ? money(s.balanceOwed) : "—"}</td>
                    <td className="py-2 pr-2 text-right">{s.cashCollected > 0 ? money(s.cashCollected) : "________"}</td>
                    <td className="py-2 pr-2 text-right">{s.chequeCollected > 0 ? money(s.chequeCollected) : "________"}</td>
                    <td className="py-2">__________________</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Generator Panel */}
      <Panel title="Start New Delivery Dispatch & Van Load Manifest" aside="Reads BUSY invoices (VchType = 9) live" className="print:hidden">
        <div className="space-y-4 p-4">
          {routes.length === 0 ? (
            <p className="text-sm text-ink-3">Save at least one Delivery Route in the Route Planner tab first to build a van manifest.</p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                <div className="md:col-span-4">
                  <label className="mb-1 block text-xs font-medium text-ink-3">Saved Route</label>
                  <select
                    value={selectedRouteId}
                    onChange={(e) => onSelectRoute(e.target.value)}
                    className="field-input h-9 w-full text-xs"
                  >
                    {routes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.stops.length} stops{r.dayOfWeek ? ` · ${r.dayOfWeek}` : ""})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-ink-3">Invoices From</label>
                  <input type="date" value={fromIso} onChange={(e) => setFromIso(e.target.value)} className="field-input h-9 w-full text-xs" />
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-ink-3">Invoices To</label>
                  <input type="date" value={toIso} onChange={(e) => setToIso(e.target.value)} className="field-input h-9 w-full text-xs" />
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-ink-3">Driver</label>
                  <input value={driver} onChange={(e) => setDriver(e.target.value)} placeholder="Driver name" className="field-input h-9 w-full text-xs" />
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-ink-3">Vehicle No</label>
                  <input value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value)} placeholder="WP-XXXX" className="field-input h-9 w-full text-xs" />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setFromIso(todayIso);
                      setToIso(todayIso);
                    }}
                    className="rounded-lg border border-rule bg-canvas px-2.5 py-1 text-xs font-medium text-ink-2 hover:border-brand"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFromIso(shiftIso(todayIso, -1));
                      setToIso(todayIso);
                    }}
                    className="rounded-lg border border-rule bg-canvas px-2.5 py-1 text-xs font-medium text-ink-2 hover:border-brand"
                  >
                    Yesterday + Today
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFromIso(shiftIso(todayIso, -6));
                      setToIso(todayIso);
                    }}
                    className="rounded-lg border border-rule bg-canvas px-2.5 py-1 text-xs font-medium text-ink-2 hover:border-brand"
                  >
                    Last 7 days
                  </button>
                </div>

                <button
                  type="button"
                  disabled={loadingManifest || !selectedRoute}
                  onClick={() => void fetchManifest()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-50"
                >
                  {loadingManifest ? <Loader2 size={14} className="animate-spin" /> : <Truck size={14} />}
                  Load BUSY Van Manifest
                </button>
              </div>
            </>
          )}

          {feedback && (
            <div
              className={`rounded-xl border px-3.5 py-2 text-xs font-medium ${
                feedback.tone === "ok"
                  ? "border-brand/35 bg-brand-soft/60 text-brand-strong"
                  : "border-danger/35 bg-danger-soft text-danger"
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Live Manifest Preview before creating run */}
          {manifest && selectedRoute && (
            <div className="space-y-3 rounded-xl border border-brand/35 bg-brand-soft/20 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-ink">
                    Manifest Preview: {manifestRouteName} ({date(manifest.fromIso)} – {date(manifest.toIso)})
                  </h3>
                  <p className="text-xs text-ink-3">
                    {int(manifest.invoices.length)} sales bills · {int(manifest.loadItems.length)} unique SKUs to load · Invoice value{" "}
                    <strong data-sensitive>{money(manifest.totalInvoiceValue)}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => void createDispatchRun()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-50"
                >
                  {creating ? <Loader2 size={14} className="animate-spin" /> : <ClipboardCheck size={14} />}
                  Create Dispatch Run
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div className="rounded-lg border border-rule bg-surface p-3">
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <Package size={13} className="text-brand" />
                    Aggregated Van Load ({int(manifest.loadItems.length)} SKUs)
                  </div>
                  {manifest.loadItems.length === 0 ? (
                    <p className="text-xs text-ink-3">No BUSY sales invoices found in this date range for these stops (you can still create a collection-only run).</p>
                  ) : (
                    <ul className="max-h-48 divide-y divide-rule overflow-y-auto text-xs">
                      {manifest.loadItems.map((it) => (
                        <li key={it.itemCode} className="flex items-center justify-between gap-2 py-1.5">
                          <span className="truncate font-medium text-ink">
                            {it.name}
                            {it.nameSl && it.nameSl !== it.name ? <span className="ml-1 text-ink-3">({it.nameSl})</span> : null}
                          </span>
                          <span className="tnum shrink-0 font-bold text-brand-strong">
                            {qty(it.totalQty)} {it.unit}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="rounded-lg border border-rule bg-surface p-3">
                  <div className="mb-1.5 text-xs font-semibold text-ink">Dispatch Note (optional)</div>
                  <textarea
                    rows={3}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Fuel advance, return empties to pick up, special customer instructions…"
                    className="field-input w-full py-2 text-xs"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </Panel>

      {/* Active Dispatch Execution & Reconciliation */}
      {dispatches.length > 0 && activeDispatch && (
        <div className="space-y-5 print:hidden">
          {/* Saved Dispatch Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {dispatches.slice(0, 10).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setActiveId(d.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    activeDispatch.id === d.id
                      ? "border-brand bg-brand text-white"
                      : "border-rule bg-surface text-ink-2 hover:border-brand"
                  }`}
                >
                  <span className="font-mono">{d.dispatchNo}</span>
                  <span className="max-w-32 truncate">{d.routeName}</span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Dispatch run status"
                disabled={busyDispatchId === activeDispatch.id}
                value={activeDispatch.status}
                onChange={(e) => void changeDispatchStatus(activeDispatch.id, e.target.value as DispatchStatus)}
                className="field-input h-9 text-xs"
              >
                {DISPATCH_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    Status: {st}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rule bg-surface px-3 text-xs font-semibold text-ink-2 hover:border-brand hover:text-ink"
              >
                <Printer size={14} />
                Print Van Manifest &amp; POD
              </button>
              <button
                type="button"
                disabled={busyDispatchId === activeDispatch.id}
                onClick={() => void removeDispatch(activeDispatch.id)}
                title="Delete dispatch run"
                className="grid size-9 place-items-center rounded-xl border border-rule bg-surface text-ink-3 hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>

          <Figures cols={4}>
            <Figure
              label="Stops Delivered"
              value={`${int(deliveredCount)} / ${int(activeDispatch.stops.length)}`}
              note={`${activeDispatch.dispatchNo} · ${date(activeDispatch.dispatchDate)}`}
            />
            <Figure
              label="Invoices on Van"
              value={money(activeDispatch.totalInvoiceValue)}
              note={`${int(activeDispatch.loadItems.length)} SKUs loaded`}
            />
            <Figure
              label="Driver Cash Collected"
              value={money(activeDispatch.totalCashCollected)}
              note={`Cheques: ${money(activeDispatch.totalChequeCollected)}`}
            />
            <Figure
              label="Total Driver Collection"
              value={money(driverTotalCollected)}
              note={
                activeReconcile
                  ? `BUSY receipts: ${money(activeReconcile.totalReceiptsPosted)}`
                  : "Click Reconcile with BUSY below"
              }
            />
          </Figures>

          {/* Driver Collection vs BUSY Receipts Reconciliation */}
          <Panel
            title="Cash & Cheque Handover vs. BUSY Receipts (VchType = 14)"
            aside={
              <button
                type="button"
                disabled={reconciling}
                onClick={() => void refreshBusyReceipts(activeDispatch.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-brand/40 bg-brand-soft/65 px-2.5 py-1 text-xs font-semibold text-brand-strong hover:bg-brand hover:text-white disabled:opacity-50"
              >
                <RefreshCw size={12} className={reconciling ? "animate-spin" : undefined} />
                {reconciling ? "Checking BUSY…" : "Check BUSY Receipts"}
              </button>
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-4 p-4 text-sm">
              <div className="flex flex-wrap items-center gap-4">
                <div>
                  <div className="text-xs text-ink-3">Driver Reported (Cash + Chq)</div>
                  <div data-sensitive className="tnum font-display text-lg font-bold text-ink">
                    {money(driverTotalCollected)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-ink-3">BUSY Receipts Posted</div>
                  <div data-sensitive className="tnum font-display text-lg font-bold text-brand-strong">
                    {activeReconcile ? money(activeReconcile.totalReceiptsPosted) : "—"}
                  </div>
                </div>
                {activeReconcile && (
                  <div>
                    <div className="text-xs text-ink-3">Unposted / Variance</div>
                    {(() => {
                      const diff = Math.round((driverTotalCollected - activeReconcile.totalReceiptsPosted) * 100) / 100;
                      return (
                        <div
                          data-sensitive
                          className={`tnum font-display text-lg font-bold ${
                            Math.abs(diff) < 1 ? "text-brand-strong" : diff > 0 ? "text-danger" : "text-coconut-ink"
                          }`}
                        >
                          {Math.abs(diff) < 1 ? "Matched ✓" : `${diff > 0 ? "+" : "−"}${money(Math.abs(diff))}`}
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
              <Tag tone={dispatchTone(activeDispatch.status)}>{activeDispatch.status}</Tag>
            </div>
          </Panel>

          {/* Stop-by-Stop Driver Check-In & POD Cards */}
          <Panel title={`Stop Check-In & POD (${activeDispatch.routeName})`} aside={`${int(activeDispatch.stops.length)} stops`}>
            <div className="divide-y divide-rule">
              {activeDispatch.stops.map((s) => {
                const key = `${activeDispatch.id}:${s.partyCode}`;
                const draft = getStopDraft(activeDispatch.id, s);
                const busyFin = activeReconcile?.partyFinances[s.partyCode];
                const isSaving = savingStopKey === key;

                return (
                  <div key={s.partyCode} className="space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="grid size-6 place-items-center rounded-full bg-brand-soft font-mono text-xs font-bold text-brand-strong">
                            {s.order}
                          </span>
                          <Link href={`/customers/${s.partyCode}`} className="font-display text-sm font-bold text-ink hover:text-brand-strong hover:underline">
                            {s.partyName}
                          </Link>
                          <Tag tone={stopTone(s.status)}>{s.status}</Tag>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink-3">
                          {s.town && <span>{s.town}</span>}
                          {s.phone && <span className="font-mono">{s.phone}</span>}
                          {s.invoiceTotal > 0 && (
                            <span data-sensitive>
                              Bills ({s.invoiceNos.join(", ")}): <strong className="text-ink">{money(s.invoiceTotal)}</strong>
                            </span>
                          )}
                          {s.balanceOwed > 0 && (
                            <span data-sensitive>
                              A/c Owed: <strong className="text-coconut-ink">{money(s.balanceOwed)}</strong>
                            </span>
                          )}
                          {busyFin && busyFin.receiptsPosted > 0 && (
                            <span data-sensitive className="font-semibold text-brand-strong">
                              BUSY Receipt: {money(busyFin.receiptsPosted)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        {STOP_DELIVERY_STATUSES.map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => patchStopDraft(activeDispatch.id, s, { status: st })}
                            className={`rounded-full border px-2.5 py-0.5 text-[0.7rem] font-semibold capitalize transition-colors ${
                              draft.status === st
                                ? "border-brand bg-brand text-white"
                                : "border-rule bg-canvas text-ink-3 hover:text-ink"
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                      <div className="sm:col-span-2">
                        <label className="mb-0.5 block text-[0.68rem] text-ink-3">Cash Recd (LKR)</label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={draft.cash}
                          onChange={(e) => patchStopDraft(activeDispatch.id, s, { cash: e.target.value })}
                          placeholder="0"
                          className="field-input h-8 w-full text-right text-xs tnum"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-0.5 block text-[0.68rem] text-ink-3">Cheque Recd (LKR)</label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={draft.cheque}
                          onChange={(e) => patchStopDraft(activeDispatch.id, s, { cheque: e.target.value })}
                          placeholder="0"
                          className="field-input h-8 w-full text-right text-xs tnum"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="mb-0.5 block text-[0.68rem] text-ink-3">Cheque Ref / Bank</label>
                        <input
                          type="text"
                          value={draft.chequeNote}
                          onChange={(e) => patchStopDraft(activeDispatch.id, s, { chequeNote: e.target.value })}
                          placeholder="e.g. COM-048112 15/06"
                          className="field-input h-8 w-full text-xs"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="mb-0.5 block text-[0.68rem] text-ink-3">POD / Receiver Note</label>
                        <input
                          type="text"
                          value={draft.podNote}
                          onChange={(e) => patchStopDraft(activeDispatch.id, s, { podNote: e.target.value })}
                          placeholder="Received by shopkeeper…"
                          className="field-input h-8 w-full text-xs"
                        />
                      </div>
                      <div className="flex items-end sm:col-span-2">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => void saveStop(activeDispatch, s)}
                          className="inline-flex h-8 w-full items-center justify-center gap-1 rounded-lg bg-brand px-2.5 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-50"
                        >
                          {isSaving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                          Save Stop
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </Panel>

          {/* Van Load Pick-List Table on Screen */}
          {activeDispatch.loadItems.length > 0 && (
            <Panel title={`Van Load Pick-List (${activeDispatch.dispatchNo})`} aside={`${int(activeDispatch.loadItems.length)} SKUs`}>
              <div className="overflow-x-auto">
                <table className="ledger w-full">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Product</th>
                      <th className="num">Qty to Load</th>
                      <th className="num">Bills</th>
                      <th className="num">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeDispatch.loadItems.map((it) => (
                      <tr key={it.itemCode}>
                        <td className="font-mono text-xs text-ink-3">{it.alias || it.itemCode}</td>
                        <td>
                          <div className="font-medium text-ink">{it.name}</div>
                          {it.nameSl && it.nameSl !== it.name && <div className="text-xs text-ink-2">{it.nameSl}</div>}
                        </td>
                        <td className="num tnum font-bold text-brand-strong">
                          {qty(it.totalQty)} {it.unit}
                        </td>
                        <td className="num tnum text-xs">{int(it.billCount)}</td>
                        <td data-sensitive className="num tnum">
                          {money(it.totalAmount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </div>
      )}

      {dispatches.length === 0 && !manifest && (
        <div className="flex items-center gap-2 rounded-xl border border-dashed border-rule bg-canvas/40 px-4 py-6 text-xs text-ink-3 print:hidden">
          <CheckCircle2 size={16} className="text-brand" />
          <span>No dispatch runs created yet. Pick a saved route above and click <strong>Load BUSY Van Manifest</strong> to start today&apos;s delivery run.</span>
        </div>
      )}
    </div>
  );
}
