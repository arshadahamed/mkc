"use client";

import { useState } from "react";
import { Check, Loader2, Save } from "lucide-react";
import type { SupplierContactRecord } from "@/lib/procurement-store";
import { Panel } from "@/components/ui";

export function SupplierContactCard({
  supplierCode,
  supplierName,
  busyPhone,
  initialContact,
}: {
  supplierCode: number;
  supplierName: string;
  busyPhone?: string | null;
  initialContact?: SupplierContactRecord;
}) {
  const [repName, setRepName] = useState(initialContact?.repName ?? "");
  const [phone, setPhone] = useState(initialContact?.phone ?? busyPhone ?? "");
  const [email, setEmail] = useState(initialContact?.email ?? "");
  const [leadTimeDays, setLeadTimeDays] = useState(
    initialContact?.leadTimeDays !== undefined ? String(initialContact.leadTimeDays) : "",
  );
  const [paymentTerms, setPaymentTerms] = useState(initialContact?.paymentTerms ?? "");
  const [note, setNote] = useState(initialContact?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setSavedMsg(null);
    setErrMsg(null);
    try {
      const res = await fetch("/api/purchase-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          kind: "contact",
          supplierCode,
          supplierName,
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
        setErrMsg(body.error || "Could not save contact details.");
        return;
      }
      setSavedMsg("Saved rep contact details.");
    } catch {
      setErrMsg("Network error while saving.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel title="Rep & Order Contact (Local Directory)" aside="Used by WhatsApp POs">
      <div className="space-y-3 p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-ink-3">Sales Rep Name</label>
            <input value={repName} onChange={(e) => setRepName(e.target.value)} placeholder="Rep name" className="field-input h-9 w-full text-sm" />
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
            <label className="mb-1 block text-xs font-medium text-ink-3">Lead Time (Days)</label>
            <input type="number" min="0" max="180" value={leadTimeDays} onChange={(e) => setLeadTimeDays(e.target.value)} placeholder="e.g. 5" className="field-input h-9 w-full text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-ink-3">Payment / Credit Terms</label>
            <input value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} placeholder="e.g. 30 days credit" className="field-input h-9 w-full text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-ink-3">Notes</label>
            <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Order days, minimum carton qty…" className="field-input w-full py-2 text-xs" />
          </div>
        </div>
        {savedMsg && (
          <p className="inline-flex items-center gap-1 text-xs font-medium text-brand-strong">
            <Check size={13} />
            {savedMsg}
          </p>
        )}
        {errMsg && <p className="text-xs font-medium text-danger">{errMsg}</p>}
        <div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void save()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-3.5 text-xs font-semibold text-white hover:bg-brand-strong disabled:opacity-50"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            Save rep contact
          </button>
        </div>
      </div>
    </Panel>
  );
}
