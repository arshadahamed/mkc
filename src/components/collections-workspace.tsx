"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  CreditCard,
  Loader2,
  MessageCircle,
  Pencil,
  Phone,
  Plus,
  Search,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import type { ChequeEntryRow, CollectionCustomerRow, CollectionsDataBundle } from "@/lib/queries/collections";
import type {
  ChequeStatus,
  ChequeTrackRecord,
  CollectionFollowUp,
  FollowUpOutcome,
} from "@/lib/collections-store";
import {
  buildPaymentReminderMessage,
  buildWhatsAppUrl,
  normalizeSriLankaPhone,
  type ReminderLang,
} from "@/lib/whatsapp";
import { compact, date, int, money } from "@/lib/format";
import { DesktopTable, Empty, MobileList, Panel, Tag } from "@/components/ui";

type MainTab = "queue" | "cheques";
type QueueFilter = "all" | "90plus" | "61_90" | "31_60" | "overLimit" | "promises" | "unadjusted";
type ChequeFilter = "all" | "in_hand" | "due_soon" | "deposited" | "cleared" | "bounced";

const OUTCOME_LABELS: Record<FollowUpOutcome, { label: string; tone: "green" | "amber" | "red" | "teal" | "grey" }> = {
  promised: { label: "Promise to pay", tone: "green" },
  whatsapp: { label: "WhatsApp sent", tone: "teal" },
  called: { label: "Called", tone: "grey" },
  visited: { label: "Visited shop", tone: "grey" },
  no_answer: { label: "No answer", tone: "amber" },
  disputed: { label: "Disputed", tone: "red" },
};

const CHEQUE_STATUS_META: Record<ChequeStatus, { label: string; tone: "amber" | "teal" | "green" | "red" }> = {
  in_hand: { label: "In hand", tone: "amber" },
  deposited: { label: "Deposited", tone: "teal" },
  cleared: { label: "Cleared", tone: "green" },
  bounced: { label: "Bounced", tone: "red" },
};

function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

export function CollectionsWorkspace({
  bundle,
  initialFollowUps,
  initialPhones,
  initialChequeRecords,
  companyName,
  shopPhone,
  overdueAlertDays,
  creditExposureLimit,
  initialTab = "queue",
  todayIso,
  canAccounts,
}: {
  bundle: CollectionsDataBundle;
  initialFollowUps: CollectionFollowUp[];
  initialPhones: Record<string, string>;
  initialChequeRecords: Record<string, ChequeTrackRecord>;
  companyName: string;
  shopPhone: string;
  overdueAlertDays: number;
  creditExposureLimit: number;
  initialTab?: MainTab;
  todayIso: string;
  canAccounts: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<MainTab>(initialTab);
  const [lang, setLang] = useState<ReminderLang>("en");
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("all");
  const [chequeFilter, setChequeFilter] = useState<ChequeFilter>("all");
  const [q, setQ] = useState("");
  const [expandedParty, setExpandedParty] = useState<number | null>(null);

  const [followUps, setFollowUps] = useState<CollectionFollowUp[]>(initialFollowUps);
  const [phoneOverrides, setPhoneOverrides] = useState<Record<string, string>>(initialPhones);
  const [chequeRecords, setChequeRecords] = useState<Record<string, ChequeTrackRecord>>(initialChequeRecords);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  // Follow-up modal state
  const [modalCustomer, setModalCustomer] = useState<CollectionCustomerRow | null>(null);
  const [outcome, setOutcome] = useState<FollowUpOutcome>("promised");
  const [note, setNote] = useState("");
  const [promisedAmount, setPromisedAmount] = useState("");
  const [promisedDate, setPromisedDate] = useState("");
  const [nextFollowUpDate, setNextFollowUpDate] = useState("");
  const [savingFollowUp, setSavingFollowUp] = useState(false);

  // Phone edit state
  const [editingPhoneParty, setEditingPhoneParty] = useState<number | null>(null);
  const [phoneDraft, setPhoneDraft] = useState("");
  const [savingPhone, setSavingPhone] = useState(false);

  // Cheque edit modal state
  const [editingCheque, setEditingCheque] = useState<ChequeEntryRow | null>(null);
  const [chqStatus, setChqStatus] = useState<ChequeStatus>("in_hand");
  const [chqBank, setChqBank] = useState("");
  const [chqNo, setChqNo] = useState("");
  const [chqMaturity, setChqMaturity] = useState("");
  const [chqDepositBank, setChqDepositBank] = useState("");
  const [chqNote, setChqNote] = useState("");
  const [savingCheque, setSavingCheque] = useState(false);

  const followUpsByParty = useMemo(() => {
    const map = new Map<number, CollectionFollowUp[]>();
    for (const f of followUps) {
      const list = map.get(f.partyCode) ?? [];
      list.push(f);
      map.set(f.partyCode, list);
    }
    return map;
  }, [followUps]);

  const promisesDueCount = useMemo(() => {
    let count = 0;
    for (const c of bundle.customers) {
      const latest = followUpsByParty.get(c.code)?.[0];
      if (!latest) continue;
      const due = latest.promisedDate || latest.nextFollowUpDate;
      if (due && due <= todayIso) count++;
    }
    return count;
  }, [bundle.customers, followUpsByParty, todayIso]);

  const effectivePhone = (c: CollectionCustomerRow): string | null =>
    phoneOverrides[String(c.code)] || c.mobile || c.telNo || null;

  const filteredCustomers = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return bundle.customers.filter((c) => {
      if (queueFilter === "90plus" && c.band90Plus < 1 && c.maxDaysOld <= 90) return false;
      if (queueFilter === "61_90" && c.band61_90 < 1) return false;
      if (queueFilter === "31_60" && c.band31_60 < 1) return false;
      if (queueFilter === "overLimit" && !(creditExposureLimit > 0 && c.balanceOwed >= creditExposureLimit)) return false;
      if (queueFilter === "unadjusted" && c.unadjustedCredit < 1) return false;
      if (queueFilter === "promises") {
        const latest = followUpsByParty.get(c.code)?.[0];
        if (!latest || !(latest.promisedDate || latest.nextFollowUpDate)) return false;
      }
      if (!needle) return true;
      const phone = effectivePhone(c) ?? "";
      return (
        c.name.toLowerCase().includes(needle) ||
        (c.town ?? "").toLowerCase().includes(needle) ||
        phone.toLowerCase().includes(needle)
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle.customers, creditExposureLimit, followUpsByParty, phoneOverrides, q, queueFilter]);

  const enrichedCheques = useMemo(() => {
    return bundle.cheques
      .filter((c) => c.direction === "received")
      .map((c) => {
        const rec = chequeRecords[c.entryKey];
        const status: ChequeStatus = rec?.status ?? "in_hand";
        const bank = rec?.bankOverride || c.parsedBank || "";
        const chequeNo = rec?.chequeNoOverride || c.parsedChequeNo || "";
        const maturityDate = rec?.maturityDateOverride || c.parsedMaturityDate || null;
        const daysToMaturity = maturityDate ? daysBetweenIso(todayIso, maturityDate) : null;
        const dueSoon = status === "in_hand" && daysToMaturity !== null && daysToMaturity <= 5;
        return { ...c, status, bank, chequeNo, maturityDate, daysToMaturity, dueSoon, rec };
      });
  }, [bundle.cheques, chequeRecords, todayIso]);

  const filteredCheques = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return enrichedCheques.filter((c) => {
      if (chequeFilter === "due_soon" && !c.dueSoon) return false;
      else if (chequeFilter !== "all" && chequeFilter !== "due_soon" && c.status !== chequeFilter) return false;
      if (!needle) return true;
      return (
        (c.partyName ?? "").toLowerCase().includes(needle) ||
        c.bank.toLowerCase().includes(needle) ||
        c.chequeNo.toLowerCase().includes(needle) ||
        c.vchNo.toLowerCase().includes(needle) ||
        c.narration.toLowerCase().includes(needle)
      );
    });
  }, [chequeFilter, enrichedCheques, q]);

  const chequeDueSoonCount = enrichedCheques.filter((c) => c.dueSoon).length;
  const chequeInHandTotal = enrichedCheques.filter((c) => c.status === "in_hand").reduce((s, c) => s + c.amount, 0);

  const showToast = (tone: "ok" | "err", text: string) => {
    setToast({ tone, text });
    window.setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 3500);
  };

  const buildCustomerReminder = (c: CollectionCustomerRow) =>
    buildPaymentReminderMessage({
      companyName,
      shopPhone,
      customerName: c.name,
      totalOwed: c.balanceOwed,
      overdueAmount: c.band61_90 + c.band90Plus,
      oldestDays: c.maxDaysOld,
      bills: c.bills.map((b) => ({ refNo: b.refNo, dateIso: b.billDate, pending: b.pending, daysOld: b.daysOld })),
      lang,
    });

  const handleLogWhatsApp = async (c: CollectionCustomerRow) => {
    try {
      const res = await fetch("/api/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "followup",
          partyCode: c.code,
          partyName: c.name,
          outcome: "whatsapp",
          note: `Opened ${lang === "si" ? "Sinhala" : "English"} WhatsApp payment reminder for ${money(c.balanceOwed)}.`,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; followUp?: CollectionFollowUp };
      if (res.ok && json.ok && json.followUp) {
        setFollowUps((prev) => [json.followUp!, ...prev]);
      }
    } catch {
      // Non-blocking audit log
    }
  };

  const handleCopyReminder = (c: CollectionCustomerRow) => {
    const msg = buildCustomerReminder(c);
    void navigator.clipboard?.writeText(msg).then(() => {
      setCopiedKey(String(c.code));
      window.setTimeout(() => setCopiedKey(null), 1800);
    });
  };

  const openFollowUpModal = (c: CollectionCustomerRow) => {
    setModalCustomer(c);
    setOutcome("promised");
    setNote("");
    setPromisedAmount("");
    setPromisedDate("");
    setNextFollowUpDate("");
  };

  const submitFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalCustomer) return;
    setSavingFollowUp(true);
    try {
      const res = await fetch("/api/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "followup",
          partyCode: modalCustomer.code,
          partyName: modalCustomer.name,
          outcome,
          note,
          promisedAmount: promisedAmount ? Number(promisedAmount) : null,
          promisedDate: promisedDate || null,
          nextFollowUpDate: nextFollowUpDate || null,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string; followUp?: CollectionFollowUp };
      if (!res.ok || !json.ok || !json.followUp) {
        showToast("err", json.error || "Could not save follow-up.");
        return;
      }
      setFollowUps((prev) => [json.followUp!, ...prev]);
      setModalCustomer(null);
      setExpandedParty(modalCustomer.code);
      showToast("ok", `Logged follow-up for ${modalCustomer.name}.`);
      router.refresh();
    } catch {
      showToast("err", "Network error saving follow-up.");
    } finally {
      setSavingFollowUp(false);
    }
  };

  const handleDeleteFollowUp = async (id: string) => {
    try {
      const res = await fetch(`/api/collections?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (res.ok) {
        setFollowUps((prev) => prev.filter((f) => f.id !== id));
        showToast("ok", "Removed follow-up entry.");
      }
    } catch {
      showToast("err", "Could not remove entry.");
    }
  };

  const submitPhone = async (partyCode: number) => {
    setSavingPhone(true);
    try {
      const res = await fetch("/api/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind: "phone", partyCode, phone: phoneDraft }),
      });
      const json = (await res.json()) as { ok?: boolean; phone?: string; error?: string };
      if (!res.ok || !json.ok) {
        showToast("err", json.error || "Could not save WhatsApp number.");
        return;
      }
      setPhoneOverrides((prev) => {
        const next = { ...prev };
        if (json.phone) next[String(partyCode)] = json.phone;
        else delete next[String(partyCode)];
        return next;
      });
      setEditingPhoneParty(null);
      showToast("ok", "Saved WhatsApp contact number.");
    } catch {
      showToast("err", "Network error saving phone.");
    } finally {
      setSavingPhone(false);
    }
  };

  const openChequeModal = (chq: (typeof enrichedCheques)[number]) => {
    setEditingCheque(chq);
    setChqStatus(chq.status);
    setChqBank(chq.bank);
    setChqNo(chq.chequeNo);
    setChqMaturity(chq.maturityDate ?? "");
    setChqDepositBank(chq.rec?.depositBank ?? "");
    setChqNote(chq.rec?.note ?? "");
  };

  const quickUpdateChequeStatus = async (chq: (typeof enrichedCheques)[number], nextStatus: ChequeStatus) => {
    try {
      const res = await fetch("/api/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "cheque",
          entryKey: chq.entryKey,
          vchCode: chq.vchCode,
          status: nextStatus,
          bankOverride: chq.rec?.bankOverride,
          chequeNoOverride: chq.rec?.chequeNoOverride,
          maturityDateOverride: chq.rec?.maturityDateOverride,
          depositBank: chq.rec?.depositBank,
          note: chq.rec?.note,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; record?: ChequeTrackRecord; error?: string };
      if (!res.ok || !json.ok || !json.record) {
        showToast("err", json.error || "Could not update cheque status.");
        return;
      }
      setChequeRecords((prev) => ({ ...prev, [json.record!.entryKey]: json.record! }));
      showToast("ok", `Marked cheque as ${CHEQUE_STATUS_META[nextStatus].label}.`);
    } catch {
      showToast("err", "Network error updating cheque.");
    }
  };

  const submitChequeEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCheque) return;
    setSavingCheque(true);
    try {
      const res = await fetch("/api/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "cheque",
          entryKey: editingCheque.entryKey,
          vchCode: editingCheque.vchCode,
          status: chqStatus,
          bankOverride: chqBank,
          chequeNoOverride: chqNo,
          maturityDateOverride: chqMaturity,
          depositBank: chqDepositBank,
          note: chqNote,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; record?: ChequeTrackRecord; error?: string };
      if (!res.ok || !json.ok || !json.record) {
        showToast("err", json.error || "Could not save cheque record.");
        return;
      }
      setChequeRecords((prev) => ({ ...prev, [json.record!.entryKey]: json.record! }));
      setEditingCheque(null);
      showToast("ok", "Updated cheque register entry.");
      router.refresh();
    } catch {
      showToast("err", "Network error saving cheque.");
    } finally {
      setSavingCheque(false);
    }
  };

  const s = bundle.summary;

  return (
    <div className="space-y-5">
      {/* Toast Banner */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-4 z-50 max-w-[calc(100vw-2rem)] rounded-xl border px-4 py-2.5 text-xs font-semibold shadow-lg lg:bottom-6 ${
            toast.tone === "ok"
              ? "border-brand/40 bg-brand text-white"
              : "border-danger/40 bg-danger text-white"
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Monsoon Slate Collections Command Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-2/70 bg-gradient-to-br from-[#122625] via-[#16312d] to-[#1a262c] p-5 text-white shadow-sm sm:p-6">
        <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3 py-1 text-[0.7rem] font-semibold uppercase tracking-wider text-[#b7e49c]">
              <Wallet size={12} aria-hidden />
              Receivables Command Center · As of {date(bundle.asOfDate)}
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
              Credit Collections &amp; Cheque Register
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm text-[#c7dcd3]">
              Prioritize overdue customer balances from BUSY <code className="rounded bg-white/10 px-1 py-0.5 text-xs">Tran3</code>,
              send 1-click English or Sinhala WhatsApp payment reminders, log promises-to-pay, and track{" "}
              <code className="rounded bg-white/10 px-1 py-0.5 text-xs">CHQ IN HAND</code> post-dated cheques.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <div className="inline-flex overflow-hidden rounded-xl border border-white/20 bg-white/8 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setLang("en")}
                className={`px-3 py-2 transition-colors ${lang === "en" ? "bg-brand text-white" : "text-white/80 hover:text-white"}`}
              >
                WhatsApp: English
              </button>
              <button
                type="button"
                onClick={() => setLang("si")}
                className={`px-3 py-2 transition-colors ${lang === "si" ? "bg-brand text-white" : "text-white/80 hover:text-white"}`}
              >
                සිංහල
              </button>
            </div>
          </div>
        </div>

        {/* 4 Summary Tiles */}
        <div className="relative z-10 mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => {
              setTab("queue");
              setQueueFilter("all");
            }}
            className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5 text-left transition-colors hover:border-white/25 hover:bg-white/[0.1]"
          >
            <div className="text-[0.7rem] font-medium text-[#c5dad0]">Total Receivables Owed</div>
            <div data-sensitive className="tnum mt-1 font-display text-2xl font-bold text-white">
              {compact(s.totalReceivable)}
            </div>
            <div className="mt-0.5 text-[0.7rem] text-[#b7e49c]">
              {int(s.owingCustomersCount)} customers · {int(s.openBillsTotal)} open bills
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setTab("queue");
              setQueueFilter("90plus");
            }}
            className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5 text-left transition-colors hover:border-[#fca5a5]/45 hover:bg-white/[0.1]"
          >
            <div className="text-[0.7rem] font-medium text-[#c5dad0]">Over 90 Days Aging</div>
            <div data-sensitive className="tnum mt-1 font-display text-2xl font-bold text-[#fecaca]">
              {compact(s.band90Plus)}
            </div>
            <div data-sensitive className="mt-0.5 text-[0.7rem] text-[#fde68a]">
              61–90d: {compact(s.band61_90)} · 31–60d: {compact(s.band31_60)}
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setTab("queue");
              setQueueFilter("promises");
            }}
            className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5 text-left transition-colors hover:border-[#fde68a]/45 hover:bg-white/[0.1]"
          >
            <div className="text-[0.7rem] font-medium text-[#c5dad0]">Follow-Ups &amp; Promises Due</div>
            <div className="tnum mt-1 font-display text-2xl font-bold text-[#fde68a]">{int(promisesDueCount)}</div>
            <div className="mt-0.5 text-[0.7rem] text-white/75">
              {int(followUps.length)} CRM log{followUps.length === 1 ? "" : "s"} saved
            </div>
          </button>

          <button
            type="button"
            onClick={() => setTab("cheques")}
            className="rounded-xl border border-white/12 bg-white/[0.06] p-3.5 text-left transition-colors hover:border-[#7fe0a5]/45 hover:bg-white/[0.1]"
          >
            <div className="text-[0.7rem] font-medium text-[#c5dad0]">CHQ IN HAND Ledger</div>
            <div data-sensitive className="tnum mt-1 font-display text-2xl font-bold text-[#a7f3d0]">
              {compact(bundle.chequeAccountBalance)}
            </div>
            <div className="mt-0.5 text-[0.7rem] text-white/75">
              {int(enrichedCheques.length)} cheques · {int(chequeDueSoonCount)} due ≤5d
            </div>
          </button>
        </div>
      </section>

      {/* Primary Workspace Switcher + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab("queue")}
            className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all ${
              tab === "queue"
                ? "border-brand bg-brand text-white shadow-xs"
                : "border-rule bg-surface text-ink-2 hover:border-brand/45 hover:text-ink"
            }`}
          >
            <Wallet size={14} aria-hidden />
            Collections Queue
            <span className={`tnum rounded-full px-1.5 py-0.25 text-[0.68rem] ${tab === "queue" ? "bg-white/20 text-white" : "bg-sunken text-ink-3"}`}>
              {int(s.owingCustomersCount)}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setTab("cheques")}
            className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all ${
              tab === "cheques"
                ? "border-brand bg-brand text-white shadow-xs"
                : "border-rule bg-surface text-ink-2 hover:border-brand/45 hover:text-ink"
            }`}
          >
            <CreditCard size={14} aria-hidden />
            CHQ IN HAND Register
            <span className={`tnum rounded-full px-1.5 py-0.25 text-[0.68rem] ${tab === "cheques" ? "bg-white/20 text-white" : "bg-sunken text-ink-3"}`}>
              {int(enrichedCheques.length)}
            </span>
          </button>
        </div>

        <div className="relative">
          <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={tab === "queue" ? "Search customer, town, phone..." : "Search party, bank, cheque no..."}
            className="h-9 w-60 rounded-lg border border-rule bg-surface pl-8 pr-3 text-xs text-ink placeholder:text-ink-3 focus:border-brand focus:outline-none sm:w-72"
          />
        </div>
      </div>

      {/* TAB 1: CREDIT COLLECTIONS QUEUE */}
      {tab === "queue" && (
        <div className="space-y-4">
          {/* Aging & Watch Filters */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["all", `All owing (${int(bundle.customers.length)})`],
                ["90plus", `Over 90d (${int(bundle.customers.filter((c) => c.band90Plus >= 1 || c.maxDaysOld > 90).length)})`],
                ["61_90", `61–90d (${int(bundle.customers.filter((c) => c.band61_90 >= 1).length)})`],
                ["31_60", `31–60d (${int(bundle.customers.filter((c) => c.band31_60 >= 1).length)})`],
                ...(creditExposureLimit > 0
                  ? ([["overLimit", `Over ${compact(creditExposureLimit)} limit`]] as const)
                  : []),
                ["promises", "With promise / follow-up"],
                ["unadjusted", `Unadjusted Cr (${int(bundle.customers.filter((c) => c.unadjustedCredit >= 1).length)})`],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setQueueFilter(k)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                  queueFilter === k
                    ? "border-brand bg-brand-soft text-brand-strong"
                    : "border-rule bg-surface text-ink-2 hover:border-brand/40 hover:text-ink"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <Panel
            title="Customers Owing Money"
            aside={`${int(filteredCustomers.length)} shown · Overdue alert threshold: ${overdueAlertDays}d`}
          >
            {filteredCustomers.length === 0 ? (
              <Empty>No customers match this collection filter.</Empty>
            ) : (
              <div className="divide-y divide-rule">
                {filteredCustomers.map((c) => {
                  const phone = effectivePhone(c);
                  const waDigits = normalizeSriLankaPhone(phone);
                  const partyLogs = followUpsByParty.get(c.code) ?? [];
                  const latestLog = partyLogs[0];
                  const expanded = expandedParty === c.code;
                  const isOverAlert = c.maxDaysOld >= overdueAlertDays;
                  const isOverLimit = creditExposureLimit > 0 && c.balanceOwed >= creditExposureLimit;
                  const waHref = buildWhatsAppUrl(phone, buildCustomerReminder(c));
                  const promiseDue = latestLog?.promisedDate || latestLog?.nextFollowUpDate;
                  const isPromiseDueNow = Boolean(promiseDue && promiseDue <= todayIso);

                  return (
                    <div key={c.code} className="transition-colors hover:bg-canvas/40">
                      <div className="flex flex-col gap-3 px-4 py-3.5 lg:flex-row lg:items-center lg:justify-between">
                        {/* Left: Customer identity + aging badges */}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setExpandedParty(expanded ? null : c.code)}
                              className="inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-rule bg-surface text-ink-3 hover:border-brand hover:text-brand-strong"
                              aria-label={expanded ? "Collapse bills" : "Expand unpaid bills and logs"}
                            >
                              {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            </button>
                            <Link href={`/customers/${c.code}`} className="font-display text-sm font-bold text-ink hover:text-brand-strong hover:underline">
                              {c.name}
                            </Link>
                            {isOverAlert && <Tag tone="red">{int(c.maxDaysOld)}d oldest</Tag>}
                            {!isOverAlert && c.maxDaysOld > 30 && <Tag tone="amber">{int(c.maxDaysOld)}d oldest</Tag>}
                            {isOverLimit && <Tag tone="red">Over credit watch</Tag>}
                            {c.unadjustedCredit >= 1 && (
                              <Tag tone="teal">Unadjusted Cr {compact(c.unadjustedCredit)}</Tag>
                            )}
                            {isPromiseDueNow && (
                              <Tag tone="amber">
                                <CalendarClock size={11} className="mr-1" aria-hidden />
                                Follow-up due {promiseDue}
                              </Tag>
                            )}
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-8 text-xs text-ink-3">
                            {c.town && <span>{c.town}</span>}
                            <span>{int(c.openBillsCount)} open bill{c.openBillsCount === 1 ? "" : "s"}</span>
                            {c.lastPaymentDate && (
                              <span data-sensitive>
                                Last paid {date(c.lastPaymentDate)}
                                {c.lastPaymentAmount ? ` (${compact(c.lastPaymentAmount)})` : ""}
                              </span>
                            )}
                            {editingPhoneParty === c.code ? (
                              <span className="inline-flex items-center gap-1">
                                <input
                                  type="tel"
                                  value={phoneDraft}
                                  onChange={(e) => setPhoneDraft(e.target.value)}
                                  placeholder="077 123 4567"
                                  className="h-6 w-32 rounded border border-brand bg-surface px-1.5 text-xs text-ink"
                                />
                                <button
                                  type="button"
                                  disabled={savingPhone}
                                  onClick={() => void submitPhone(c.code)}
                                  className="rounded bg-brand px-2 py-0.5 text-[0.68rem] font-semibold text-white"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingPhoneParty(null)}
                                  className="text-ink-3 hover:text-ink"
                                >
                                  <X size={12} />
                                </button>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1">
                                {phone ? (
                                  <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="inline-flex items-center gap-1 text-ink-2 hover:text-brand-strong">
                                    <Phone size={11} aria-hidden />
                                    {phone}
                                  </a>
                                ) : (
                                  <span className="text-coconut-ink">No phone in BUSY</span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingPhoneParty(c.code);
                                    setPhoneDraft(phone ?? "");
                                  }}
                                  className="rounded p-0.5 text-ink-3 hover:bg-sunken hover:text-ink"
                                  title="Add or override WhatsApp number (stored locally in data/)"
                                >
                                  <Pencil size={11} />
                                </button>
                              </span>
                            )}
                          </div>

                          {latestLog && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-8 text-xs text-ink-2">
                              <Tag tone={OUTCOME_LABELS[latestLog.outcome].tone}>{OUTCOME_LABELS[latestLog.outcome].label}</Tag>
                              <span className="truncate">{latestLog.note}</span>
                              {latestLog.promisedAmount && (
                                <span data-sensitive className="font-semibold text-brand-strong">
                                  ({money(latestLog.promisedAmount)}
                                  {latestLog.promisedDate ? ` by ${date(latestLog.promisedDate)}` : ""})
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Right: Balance + Aging Breakdown + Actions */}
                        <div className="flex flex-wrap items-center justify-between gap-3 pl-8 lg:justify-end lg:pl-0">
                          <div className="text-left lg:text-right">
                            <div data-sensitive className="tnum font-display text-base font-bold text-danger">
                              {money(c.balanceOwed)}
                            </div>
                            <div data-sensitive className="tnum flex flex-wrap gap-1.5 text-[0.68rem] text-ink-3 lg:justify-end">
                              {c.band90Plus >= 1 && <span className="font-semibold text-danger">90d+: {compact(c.band90Plus)}</span>}
                              {c.band61_90 >= 1 && <span className="text-coconut-ink">61–90d: {compact(c.band61_90)}</span>}
                              {c.band31_60 >= 1 && <span>31–60d: {compact(c.band31_60)}</span>}
                              {c.band0_30 >= 1 && <span>0–30d: {compact(c.band0_30)}</span>}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => void handleLogWhatsApp(c)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#16a34a] px-2.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                              title={waDigits ? `WhatsApp ${phone} (${lang === "si" ? "Sinhala" : "English"})` : "Open WhatsApp and select contact"}
                            >
                              <MessageCircle size={13} aria-hidden />
                              WhatsApp
                            </a>
                            <button
                              type="button"
                              onClick={() => handleCopyReminder(c)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-rule bg-surface px-2 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
                              title="Copy reminder message"
                            >
                              {copiedKey === String(c.code) ? <Check size={13} className="text-brand-strong" /> : <Copy size={13} />}
                            </button>
                            <button
                              type="button"
                              onClick={() => openFollowUpModal(c)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-brand/35 bg-brand-soft/60 px-2.5 text-xs font-semibold text-brand-strong hover:bg-brand hover:text-white"
                            >
                              <Plus size={13} aria-hidden />
                              Log call
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Expanded Unpaid Bills + Follow-Up CRM History */}
                      {expanded && (
                        <div className="grid gap-4 border-t border-rule/80 bg-canvas/75 px-4 py-4 lg:grid-cols-12">
                          <div className="lg:col-span-7">
                            <div className="mb-2 flex items-center justify-between">
                              <h3 className="text-xs font-bold uppercase tracking-wider text-ink-3">
                                Open Unpaid Invoices ({int(c.bills.length)})
                              </h3>
                              {canAccounts && (
                                <Link href={`/accounts/${c.code}`} className="text-xs font-semibold text-brand-strong hover:underline">
                                  Full account ledger →
                                </Link>
                              )}
                            </div>
                            {c.bills.length === 0 ? (
                              <p className="text-xs text-ink-3">Balance is from opening FY balance or unmatched ledger entries.</p>
                            ) : (
                              <div className="overflow-x-auto rounded-lg border border-rule bg-surface">
                                <table className="ledger">
                                  <thead>
                                    <tr>
                                      <th>Bill Ref</th>
                                      <th>Date</th>
                                      <th className="num">Age</th>
                                      <th className="num">Pending</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {c.bills.slice(0, 15).map((b) => (
                                      <tr key={`${b.refCode}-${b.refNo}`}>
                                        <td className="font-mono text-xs font-semibold">
                                          {b.vchCode ? (
                                            <Link href={`/sales/${b.vchCode}`} className="text-brand-strong hover:underline">
                                              {b.refNo}
                                            </Link>
                                          ) : (
                                            b.refNo
                                          )}
                                        </td>
                                        <td className="text-xs text-ink-3">{date(b.billDate)}</td>
                                        <td className="num">
                                          <Tag tone={b.daysOld > 90 ? "red" : b.daysOld > 60 ? "amber" : "grey"}>{int(b.daysOld)}d</Tag>
                                        </td>
                                        <td data-sensitive className="num font-semibold text-danger">
                                          {money(b.pending)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>

                          <div className="lg:col-span-5">
                            <div className="mb-2 flex items-center justify-between">
                              <h3 className="text-xs font-bold uppercase tracking-wider text-ink-3">
                                Call &amp; Promise History ({int(partyLogs.length)})
                              </h3>
                              <button
                                type="button"
                                onClick={() => openFollowUpModal(c)}
                                className="text-xs font-semibold text-brand-strong hover:underline"
                              >
                                + Add entry
                              </button>
                            </div>
                            {partyLogs.length === 0 ? (
                              <div className="rounded-lg border border-dashed border-rule bg-surface p-4 text-center text-xs text-ink-3">
                                No follow-ups logged yet. Click <b>Log call</b> to record a promise-to-pay.
                              </div>
                            ) : (
                              <ul className="space-y-2">
                                {partyLogs.slice(0, 8).map((f) => (
                                  <li key={f.id} className="rounded-lg border border-rule bg-surface p-2.5 text-xs">
                                    <div className="flex items-center justify-between gap-2">
                                      <Tag tone={OUTCOME_LABELS[f.outcome].tone}>{OUTCOME_LABELS[f.outcome].label}</Tag>
                                      <div className="flex items-center gap-2 text-[0.68rem] text-ink-3">
                                        <span>
                                          {f.by} · {date(f.createdAt)}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => void handleDeleteFollowUp(f.id)}
                                          className="text-ink-3 hover:text-danger"
                                          title="Delete follow-up"
                                        >
                                          <Trash2 size={12} />
                                        </button>
                                      </div>
                                    </div>
                                    <p className="mt-1.5 text-ink-2">{f.note}</p>
                                    {(f.promisedAmount || f.promisedDate || f.nextFollowUpDate) && (
                                      <div className="mt-1 flex flex-wrap gap-2 text-[0.7rem] font-medium text-brand-strong">
                                        {f.promisedAmount && <span data-sensitive>Promised: {money(f.promisedAmount)}</span>}
                                        {f.promisedDate && <span>By: {date(f.promisedDate)}</span>}
                                        {f.nextFollowUpDate && <span>Next follow-up: {date(f.nextFollowUpDate)}</span>}
                                      </div>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* TAB 2: CHQ IN HAND CHEQUE & PDC REGISTER */}
      {tab === "cheques" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ["all", `All (${int(enrichedCheques.length)})`],
                  ["in_hand", `In hand (${int(enrichedCheques.filter((c) => c.status === "in_hand").length)})`],
                  ["due_soon", `Due ≤5d (${int(chequeDueSoonCount)})`],
                  ["deposited", `Deposited (${int(enrichedCheques.filter((c) => c.status === "deposited").length)})`],
                  ["cleared", `Cleared (${int(enrichedCheques.filter((c) => c.status === "cleared").length)})`],
                  ["bounced", `Bounced (${int(enrichedCheques.filter((c) => c.status === "bounced").length)})`],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setChequeFilter(k)}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                    chequeFilter === k
                      ? "border-brand bg-brand-soft text-brand-strong"
                      : "border-rule bg-surface text-ink-2 hover:border-brand/40 hover:text-ink"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div data-sensitive className="text-xs font-semibold text-ink-2">
              In hand (tracked): <span className="tnum text-brand-strong">{money(chequeInHandTotal)}</span>
            </div>
          </div>

          <Panel title="CHQ IN HAND Cheque & Post-Dated Cheque Register" aside={`${int(filteredCheques.length)} entries`}>
            {filteredCheques.length === 0 ? (
              <Empty>No cheque entries match this filter.</Empty>
            ) : (
              <>
                <MobileList at="lg">
                  {filteredCheques.map((c) => (
                    <li key={c.entryKey} className="space-y-2 px-4 py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-semibold text-ink">{c.partyName || "—"}</div>
                          <div className="text-xs text-ink-3">
                            {c.bank || "Bank unset"} {c.chequeNo ? `· #${c.chequeNo}` : ""} · {date(c.dateIso)}
                          </div>
                          {c.narration && <div className="mt-0.5 font-mono text-[0.68rem] text-ink-3">{c.narration}</div>}
                        </div>
                        <div className="shrink-0 text-right">
                          <div data-sensitive className="tnum font-semibold text-ink">
                            {money(c.amount)}
                          </div>
                          <Tag tone={CHEQUE_STATUS_META[c.status].tone}>{CHEQUE_STATUS_META[c.status].label}</Tag>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs text-ink-3">
                          {c.maturityDate ? (
                            <span className={c.dueSoon ? "font-semibold text-danger" : ""}>
                              PDC Date: {date(c.maturityDate)}
                            </span>
                          ) : (
                            "No PDC date parsed"
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => openChequeModal(c)}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
                        >
                          <Pencil size={11} />
                          Update
                        </button>
                      </div>
                    </li>
                  ))}
                </MobileList>

                <DesktopTable at="lg">
                  <table className="ledger">
                    <thead>
                      <tr>
                        <th>Date / Voucher</th>
                        <th>Party</th>
                        <th>Bank &amp; Cheque No.</th>
                        <th>Maturity (PDC)</th>
                        <th>BUSY Narration</th>
                        <th className="num">Amount</th>
                        <th>Status</th>
                        <th>Edit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCheques.map((c) => (
                        <tr key={c.entryKey}>
                          <td className="whitespace-nowrap">
                            <div className="text-xs text-ink-2">{date(c.dateIso)}</div>
                            <Link
                              href={c.vchType === 9 ? `/sales/${c.vchCode}` : `/payments/${c.vchCode}`}
                              className="font-mono text-xs text-brand-strong hover:underline"
                            >
                              {c.vchNo || `#${c.vchCode}`}
                            </Link>
                          </td>
                          <td>
                            {c.partyCode ? (
                              <Link href={`/customers/${c.partyCode}`} className="font-medium text-ink hover:text-brand-strong hover:underline">
                                {c.partyName}
                              </Link>
                            ) : (
                              <span className="text-ink-3">—</span>
                            )}
                          </td>
                          <td>
                            <div className="font-medium text-ink">{c.bank || <span className="text-ink-3">Unspecified</span>}</div>
                            {c.chequeNo && <div className="font-mono text-xs text-ink-3">Chq #{c.chequeNo}</div>}
                          </td>
                          <td className="whitespace-nowrap">
                            {c.maturityDate ? (
                              <div>
                                <div className={`text-xs font-semibold ${c.dueSoon ? "text-danger" : "text-ink-2"}`}>
                                  {date(c.maturityDate)}
                                </div>
                                {c.daysToMaturity !== null && c.status === "in_hand" && (
                                  <div className={`text-[0.68rem] ${c.daysToMaturity <= 0 ? "font-semibold text-danger" : "text-ink-3"}`}>
                                    {c.daysToMaturity < 0
                                      ? `${Math.abs(c.daysToMaturity)}d past date`
                                      : c.daysToMaturity === 0
                                        ? "Due today"
                                        : `in ${c.daysToMaturity}d`}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-ink-3">—</span>
                            )}
                          </td>
                          <td className="max-w-[14rem] truncate font-mono text-xs text-ink-3" title={c.narration}>
                            {c.narration || "—"}
                          </td>
                          <td data-sensitive className="num font-semibold">
                            {money(c.amount)}
                          </td>
                          <td>
                            <select
                              aria-label="Cheque status"
                              value={c.status}
                              onChange={(e) => void quickUpdateChequeStatus(c, e.target.value as ChequeStatus)}
                              className="h-8 rounded-lg border border-rule bg-surface px-2 text-xs font-semibold text-ink focus:border-brand focus:outline-none"
                            >
                              <option value="in_hand">In hand</option>
                              <option value="deposited">Deposited</option>
                              <option value="cleared">Cleared</option>
                              <option value="bounced">Bounced</option>
                            </select>
                          </td>
                          <td>
                            <button
                              type="button"
                              onClick={() => openChequeModal(c)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-rule bg-surface px-2 text-xs font-semibold text-ink-2 hover:border-brand hover:text-brand-strong"
                              title="Edit bank, cheque number, maturity date & note"
                            >
                              <Pencil size={12} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </DesktopTable>
              </>
            )}
          </Panel>
        </div>
      )}

      {/* MODAL 1: Log Call / Promise-to-Pay Follow-Up */}
      {modalCustomer && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-rule bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-rule px-5 py-3.5">
              <div>
                <h2 className="font-display text-base font-bold text-ink">Log Collection Follow-Up</h2>
                <p className="text-xs text-ink-3">
                  {modalCustomer.name} · Owing <b data-sensitive>{money(modalCustomer.balanceOwed)}</b>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalCustomer(null)}
                className="rounded-lg p-1.5 text-ink-3 hover:bg-sunken hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={submitFollowUp} className="space-y-4 p-5">
              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Outcome
                <select
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value as FollowUpOutcome)}
                  className="field-input w-full"
                >
                  <option value="promised">Promise to pay</option>
                  <option value="called">Phone call completed</option>
                  <option value="whatsapp">WhatsApp reminder sent</option>
                  <option value="visited">Visited customer shop</option>
                  <option value="no_answer">No answer / unreachable</option>
                  <option value="disputed">Bill / balance disputed</option>
                </select>
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                  Promised Amount (LKR, optional)
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={promisedAmount}
                    onChange={(e) => setPromisedAmount(e.target.value)}
                    placeholder="e.g. 250000"
                    className="field-input tnum w-full"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                  Promised Date (optional)
                  <input
                    type="date"
                    value={promisedDate}
                    onChange={(e) => setPromisedDate(e.target.value)}
                    className="field-input w-full"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Next Follow-Up Reminder Date (optional)
                <input
                  type="date"
                  value={nextFollowUpDate}
                  onChange={(e) => setNextFollowUpDate(e.target.value)}
                  className="field-input w-full"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Notes
                <textarea
                  required
                  rows={3}
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Spoke with owner; sending Commercial Bank cheque Rs 250,000 on Friday morning."
                  className="field-input min-h-[5rem] w-full py-2"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModalCustomer(null)}
                  className="h-9 rounded-lg border border-rule bg-surface px-3.5 text-xs font-semibold text-ink-2 hover:bg-sunken"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingFollowUp}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  {savingFollowUp && <Loader2 size={13} className="animate-spin" />}
                  Save follow-up
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: Edit Cheque Details */}
      {editingCheque && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-rule bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-rule px-5 py-3.5">
              <div>
                <h2 className="font-display text-base font-bold text-ink">Update Cheque Tracking</h2>
                <p className="text-xs text-ink-3">
                  {editingCheque.partyName || "Party"} · <b data-sensitive>{money(editingCheque.amount)}</b>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCheque(null)}
                className="rounded-lg p-1.5 text-ink-3 hover:bg-sunken hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={submitChequeEdit} className="space-y-4 p-5">
              {editingCheque.narration && (
                <div className="flex items-start gap-2 rounded-lg border border-rule bg-canvas px-3 py-2 text-xs text-ink-3">
                  <AlertCircle size={14} className="mt-0.5 shrink-0" />
                  <span>
                    BUSY Narration: <code className="font-mono text-ink-2">{editingCheque.narration}</code>
                  </span>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                  Status
                  <select
                    value={chqStatus}
                    onChange={(e) => setChqStatus(e.target.value as ChequeStatus)}
                    className="field-input w-full"
                  >
                    <option value="in_hand">In hand</option>
                    <option value="deposited">Deposited</option>
                    <option value="cleared">Cleared</option>
                    <option value="bounced">Bounced</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                  Maturity / PDC Date
                  <input
                    type="date"
                    value={chqMaturity}
                    onChange={(e) => setChqMaturity(e.target.value)}
                    className="field-input w-full"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                  Bank Name
                  <input
                    type="text"
                    maxLength={80}
                    value={chqBank}
                    onChange={(e) => setChqBank(e.target.value)}
                    placeholder="e.g. Commercial Bank"
                    className="field-input w-full"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                  Cheque Number
                  <input
                    type="text"
                    maxLength={40}
                    value={chqNo}
                    onChange={(e) => setChqNo(e.target.value)}
                    placeholder="e.g. 047999"
                    className="field-input font-mono w-full"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Deposited To Account / Branch (optional)
                <input
                  type="text"
                  maxLength={80}
                  value={chqDepositBank}
                  onChange={(e) => setChqDepositBank(e.target.value)}
                  placeholder="e.g. BOC Galgamuwa Current A/C"
                  className="field-input w-full"
                />
              </label>

              <label className="flex flex-col gap-1 text-xs font-medium text-ink-3">
                Note (stored locally in data/cheque-tracker.json)
                <textarea
                  rows={2}
                  maxLength={300}
                  value={chqNote}
                  onChange={(e) => setChqNote(e.target.value)}
                  placeholder="e.g. Held until Friday per dealer request."
                  className="field-input min-h-[4rem] w-full py-2"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingCheque(null)}
                  className="h-9 rounded-lg border border-rule bg-surface px-3.5 text-xs font-semibold text-ink-2 hover:bg-sunken"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCheque}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand px-4 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
                >
                  {savingCheque && <Loader2 size={13} className="animate-spin" />}
                  Save cheque
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
