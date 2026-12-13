"use client";

import { useEffect, useMemo, useState } from "react";
import { CloudDownload, CloudOff, Loader2, Search, Trash2, WifiOff, X } from "lucide-react";
import {
  clearOfflinePriceSnapshot,
  filterOfflineSnapshot,
  loadOfflinePriceSnapshot,
  saveOfflinePriceSnapshot,
  type OfflinePriceSnapshot,
} from "@/lib/offline-prices";
import { dateTime, int, money, qty } from "@/lib/format";

export function OfflinePriceBanner({ allowed }: { allowed: boolean }) {
  const [snapshot, setSnapshot] = useState<OfflinePriceSnapshot | null>(null);
  const [online, setOnline] = useState(true);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!allowed) return;
    let active = true;
    void loadOfflinePriceSnapshot()
      .then((snap) => {
        if (active && snap) setSnapshot(snap);
      })
      .catch(() => undefined);

    const syncNet = () => {
      const isOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
      setOnline(isOnline);
      if (!isOnline) setViewerOpen(true);
    };
    syncNet();
    window.addEventListener("online", syncNet);
    window.addEventListener("offline", syncNet);
    return () => {
      active = false;
      window.removeEventListener("online", syncNet);
      window.removeEventListener("offline", syncNet);
    };
  }, [allowed]);

  const matches = useMemo(
    () => (snapshot ? filterOfflineSnapshot(snapshot.items, q, 60) : []),
    [snapshot, q],
  );

  if (!allowed) return null;

  async function refreshSnapshot() {
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch("/api/price-list/offline-snapshot", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(body.error || "Could not save offline copy.");
        return;
      }
      const snap = body as OfflinePriceSnapshot;
      await saveOfflinePriceSnapshot(snap);
      setSnapshot(snap);
      setMsg(`Saved ${int(snap.itemCount)} products for offline lookup on this device (purchase costs excluded).`);
    } catch {
      setMsg("Could not reach server to update offline snapshot.");
    } finally {
      setSaving(false);
    }
  }

  async function clearCopy() {
    await clearOfflinePriceSnapshot().catch(() => undefined);
    setSnapshot(null);
    setViewerOpen(false);
    setMsg("Cleared offline price snapshot from this device.");
  }

  return (
    <div className="mb-4 space-y-3 print:hidden">
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
          !online
            ? "border-coconut/55 bg-coconut-soft text-coconut-ink"
            : "border-rule bg-surface text-ink-2"
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          {!online ? <WifiOff size={15} className="shrink-0" /> : <CloudDownload size={15} className="shrink-0 text-brand" />}
          {snapshot ? (
            <span>
              <strong>{!online ? "Offline Snapshot Active" : "Offline copy saved"}</strong> — {int(snapshot.itemCount)} products as of{" "}
              <span className="font-mono">{dateTime(snapshot.capturedAt)}</span>
            </span>
          ) : (
            <span>Save a cost-free offline price list on this device for rural 4G drops or shop router restarts.</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {snapshot && (
            <button
              type="button"
              onClick={() => setViewerOpen((v) => !v)}
              className="rounded-lg border border-brand/35 bg-brand-soft/65 px-2.5 py-1 text-xs font-semibold text-brand-strong hover:bg-brand hover:text-white"
            >
              {viewerOpen ? "Hide offline lookup" : "Browse offline copy"}
            </button>
          )}
          <button
            type="button"
            disabled={saving || !online}
            onClick={() => void refreshSnapshot()}
            className="inline-flex items-center gap-1 rounded-lg border border-rule bg-canvas px-2.5 py-1 text-xs font-semibold text-ink hover:border-brand disabled:opacity-45"
          >
            {saving ? <Loader2 size={12} className="animate-spin" /> : <CloudDownload size={12} />}
            {snapshot ? "Update offline copy" : "Save offline copy"}
          </button>
          {snapshot && (
            <button
              type="button"
              onClick={() => void clearCopy()}
              title="Delete offline snapshot from this browser"
              className="grid size-7 place-items-center rounded-lg text-ink-3 hover:bg-danger-soft hover:text-danger"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>

      {msg && <p className="text-xs font-medium text-brand-strong">{msg}</p>}

      {viewerOpen && snapshot && (
        <div className="overflow-hidden rounded-2xl border border-coconut/45 bg-surface shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-coconut-soft/45 px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs font-bold text-coconut-ink">
              <CloudOff size={14} />
              Offline Price Lookup ({snapshot.companyName} · {dateTime(snapshot.capturedAt)})
            </div>
            <button
              type="button"
              onClick={() => setViewerOpen(false)}
              className="grid size-6 place-items-center rounded text-ink-3 hover:bg-black/10"
            >
              <X size={13} />
            </button>
          </div>

          <div className="p-3">
            <label className="relative block">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Instant offline search (English, සිංහල, item code, or brand)…"
                className="field-input h-9 w-full pl-9 text-sm"
              />
            </label>
          </div>

          <div className="max-h-96 overflow-auto border-t border-rule">
            <table className="ledger w-full">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Product</th>
                  <th className="num">List / MRP</th>
                  <th className="num">Counter</th>
                  <th className="num">Loose</th>
                  <th className="num">Stock Snapshot</th>
                </tr>
              </thead>
              <tbody>
                {matches.map((it) => (
                  <tr key={it.code}>
                    <td className="font-mono text-xs text-ink-3">{it.alias}</td>
                    <td>
                      <div className="font-medium text-ink">{it.name}</div>
                      {it.nameSl && it.nameSl !== it.name && <div className="text-xs text-ink-2">{it.nameSl}</div>}
                    </td>
                    <td data-sensitive className="num tnum font-semibold">
                      {money(it.salePrice)}
                    </td>
                    <td data-sensitive className="num tnum">
                      {money(it.wholesalePrice)}
                    </td>
                    <td data-sensitive className="num tnum text-xs text-ink-2">
                      {it.altUnit && it.loosePrice > 0 ? `${money(it.loosePrice)} / ${it.altUnit}` : "—"}
                    </td>
                    <td className="num tnum text-xs">
                      {qty(it.stock)} {it.unit ?? ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
