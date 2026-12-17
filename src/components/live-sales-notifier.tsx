"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import {
  AlertTriangle,
  ArrowUpRight,
  Banknote,
  BellRing,
  Clock,
  CreditCard,
  EyeOff,
  Landmark,
  Layers,
  Monitor,
  Package,
  Pin,
  Sparkles,
  Store,
  Tag,
  Truck,
  Volume2,
  X,
} from "lucide-react";
import type {
  LiveSaleItemPreview,
  LiveSaleNotification,
  LiveSaleTenderBreakdown,
} from "@/app/api/sales/live/route";
import { money, qty } from "@/lib/format";
import {
  claimUnseenSaleIds,
  computeSaleBalance,
  DEFAULT_LIVE_SALES_FIELDS,
  LIVE_SALES_FIELD_KEYS,
  normalizeLiveSalesFields,
  type LiveSalesPopupFields,
} from "@/lib/live-sale-math";
import { FIGURES_HIDDEN, useFiguresHidden } from "@/components/privacy";

export const TEST_LIVE_SALE_EVENT = "mkc:test-live-sale";

const SESSION_WATERMARK_KEY = "mkc_live_sale_watermark";
const SHARED_WATERMARK_KEY = "mkc_live_sale_watermark_shared_v1";
const LEDGER_STORAGE_KEY = "mkc_live_sale_ledger_v1";
const LEASE_STORAGE_KEY = "mkc_live_sale_lease_v1";
const FOCUS_STORAGE_KEY = "mkc_live_sale_focus_v1";
const BROADCAST_CHANNEL_NAME = "mkc_live_sales_bus_v1";

/** Reuse watermark across refreshes/reconnects within 90s; cold app launches re-baseline to avoid old-sale spam. */
const WATERMARK_FRESH_MS = 90_000;
const FOCUS_FRESH_MS = 4_500;
const MAX_VISIBLE = 3;
const AUTO_DISMISS_MS = 8_000;

export type TestLiveSalePayload =
  | LiveSaleNotification
  | LiveSaleNotification[]
  | {
      sales: LiveSaleNotification | LiveSaleNotification[];
      fields?: LiveSalesPopupFields;
    };

interface ToastItem extends LiveSaleNotification {
  uid: string;
  fieldsOverride?: LiveSalesPopupFields;
}

interface ToastQueueState {
  /** At most 3 items, ordered newest first (index 0 = top card). */
  visible: ToastItem[];
  /** Overflow FIFO queue waiting for a visible slot to open. */
  queue: ToastItem[];
}

type BroadcastPayload =
  | { type: "sales-claimed"; tabId: string; sales: LiveSaleNotification[]; latestCode: number }
  | { type: "watermark"; tabId: string; latestCode: number };

function formatInvoiceTag(invoiceNo: string): string {
  const clean = invoiceNo.trim();
  if (!clean) return "#—";
  return clean.startsWith("#") ? clean : `#${clean}`;
}

function serializeFieldsKey(f: LiveSalesPopupFields): string {
  return LIVE_SALES_FIELD_KEYS.map((k) => (f[k] ? "1" : "0")).join("");
}

function splitTenderChips(tenders?: LiveSaleTenderBreakdown | null): Array<{ label: string; amount: number }> {
  if (!tenders) return [];
  const active: Array<{ label: string; amount: number }> = [];
  if (tenders.cash > 0.005) active.push({ label: "Cash", amount: tenders.cash });
  if (tenders.card > 0.005) active.push({ label: "Card", amount: tenders.card });
  if (tenders.cheque > 0.005) active.push({ label: "Chq", amount: tenders.cheque });
  const modesUsed = active.length + (tenders.credit > 0.005 ? 1 : 0);
  return modesUsed >= 2 ? active : [];
}

function PaymentModeIcon({ payment }: { payment: string | null }) {
  const p = (payment || "").toLowerCase();
  if (p.includes("card")) return <CreditCard size={11.5} className="shrink-0 text-credit" aria-hidden />;
  if (p.includes("cheque")) return <Landmark size={11.5} className="shrink-0 text-ink-3" aria-hidden />;
  if (p === "credit") return <Clock size={11.5} className="shrink-0 text-coconut" aria-hidden />;
  return <Banknote size={11.5} className="shrink-0 text-brand-strong" aria-hidden />;
}

/**
 * Synthesizes a subtle two-note POS chime via Web Audio API (no external audio assets).
 * Only called when the user explicitly turns Sound ON in Settings.
 */
function playSaleChime(channel: "counter" | "dealer") {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;
    const notes = channel === "dealer" ? [587.33, 880] : [659.25, 987.77];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.085);

      gain.gain.setValueAtTime(0.0001, now + idx * 0.085);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.085 + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.085 + 0.32);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.085);
      osc.stop(now + idx * 0.085 + 0.35);
    });
    window.setTimeout(() => {
      ctx.close().catch(() => undefined);
    }, 650);
  } catch {
    // Audio playback is best-effort only.
  }
}

function readAlertedLedger(): number[] {
  try {
    const raw = window.localStorage.getItem(LEDGER_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0)
      : [];
  } catch {
    return [];
  }
}

function writeAlertedLedger(ids: number[]) {
  try {
    window.localStorage.setItem(LEDGER_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage quota / private mode
  }
}

function readFreshWatermark(): number | null {
  const now = Date.now();
  for (const [storage, key] of [
    [typeof window !== "undefined" ? window.localStorage : null, SHARED_WATERMARK_KEY],
    [typeof window !== "undefined" ? window.sessionStorage : null, SESSION_WATERMARK_KEY],
  ] as const) {
    if (!storage) continue;
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { code?: unknown; at?: unknown };
      if (
        typeof parsed.code === "number" &&
        Number.isSafeInteger(parsed.code) &&
        parsed.code >= 0 &&
        typeof parsed.at === "number" &&
        now - parsed.at <= WATERMARK_FRESH_MS
      ) {
        return parsed.code;
      }
    } catch {
      // ignore malformed storage entry
    }
  }
  return null;
}

function persistWatermark(code: number) {
  const payload = JSON.stringify({ code, at: Date.now() });
  try {
    window.sessionStorage.setItem(SESSION_WATERMARK_KEY, payload);
  } catch {
    // ignore
  }
  try {
    window.localStorage.setItem(SHARED_WATERMARK_KEY, payload);
  } catch {
    // ignore
  }
}

function isThisTabFocused(): boolean {
  if (typeof document === "undefined") return false;
  return !document.hidden && document.hasFocus();
}

function isAnyAppTabFocused(): boolean {
  if (isThisTabFocused()) return true;
  try {
    const raw = window.localStorage.getItem(FOCUS_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { at?: unknown };
    return typeof parsed.at === "number" && Date.now() - parsed.at <= FOCUS_FRESH_MS;
  } catch {
    return false;
  }
}

function claimPollerLease(tabId: string, leaseMs: number): boolean {
  const now = Date.now();
  try {
    const raw = window.localStorage.getItem(LEASE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { tabId?: unknown; expiresAt?: unknown };
      if (
        typeof parsed.tabId === "string" &&
        parsed.tabId !== tabId &&
        typeof parsed.expiresAt === "number" &&
        parsed.expiresAt > now &&
        !isThisTabFocused()
      ) {
        return false;
      }
    }
    window.localStorage.setItem(
      LEASE_STORAGE_KEY,
      JSON.stringify({ tabId, expiresAt: now + leaseMs }),
    );
    return true;
  } catch {
    return true;
  }
}

/**
 * Dispatches a native Windows / OS desktop notification using the Service Worker
 * Notification API (with fallback to the Window Notification constructor), honoring
 * the user's customized popup details and hidden-figures privacy state.
 */
async function sendWindowsSaleNotification(
  sale: LiveSaleNotification,
  fields: LiveSalesPopupFields,
  privacyHidden: boolean,
  onNavigate: (href: string) => void,
) {
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  if (Notification.permission !== "granted") return;

  const tagNo = formatInvoiceTag(sale.invoiceNo);
  const titleParts = ["New sale"];
  if (fields.invoiceNo) titleParts[0] = `New sale ${tagNo}`;
  if (fields.counter) titleParts.push(sale.counterType);
  const title = titleParts.join(" · ");

  const hideMoney =
    privacyHidden || sale.hidden || sale.total === null || sale.tendered === null || sale.balance === null;
  const isDealer = sale.channel === "dealer";
  const customerName = sale.party || (isDealer ? "Wholesale Account" : "Walk-in Customer");

  const bodyParts: string[] = [];
  if (fields.customer) bodyParts.push(customerName);
  if (fields.amount) {
    bodyParts.push(hideMoney ? "Amount hidden" : `LKR ${money(sale.total)}`);
  }
  if (fields.payment && !hideMoney && sale.payment) {
    bodyParts.push(sale.payment);
  }
  if (fields.settlement && !hideMoney) {
    bodyParts.push(`Tendered ${money(sale.tendered)} · ${sale.balanceLabel} ${money(sale.balance)}`);
  }
  if (fields.items && sale.lines > 0) {
    bodyParts.push(`${sale.lines} ${sale.lines === 1 ? "item" : "items"}`);
  }
  if (fields.meta) {
    const meta = [sale.saleTime, sale.createdBy ? `by ${sale.createdBy}` : ""].filter(Boolean).join(" ");
    if (meta) bodyParts.push(meta);
  }

  const body = bodyParts.length > 0 ? bodyParts.join(" · ") : "Click to view sale";
  const url = sale.preview ? "/sales" : `/sales/${sale.vchCode}`;
  const tag = sale.preview ? `mkc-sale-preview-${sale.vchCode}-${Date.now()}` : `mkc-sale-${sale.vchCode}`;
  const requireInteraction = fields.settlement && sale.isBalanceDue && !sale.preview;

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration("/");
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(title, {
          body,
          tag,
          icon: "/icons/icon-192.png",
          badge: "/icons/icon-192.png",
          requireInteraction,
          data: { url, vchCode: sale.vchCode },
        });
        return;
      }
    }
  } catch {
    // Fall back to standard Notification constructor below.
  }

  try {
    const n = new Notification(title, {
      body,
      tag,
      icon: "/icons/icon-192.png",
      requireInteraction,
    });
    n.onclick = () => {
      window.focus();
      onNavigate(url);
      n.close();
    };
  } catch {
    // Ignore environments where Notification constructor is restricted.
  }
}

function LiveSaleCardBody({
  item,
  fields,
  privacyHidden,
  staticPreview = false,
  pinned = false,
  onTogglePin,
  onDismiss,
}: {
  item: LiveSaleNotification;
  fields: LiveSalesPopupFields;
  privacyHidden: boolean;
  staticPreview?: boolean;
  pinned?: boolean;
  onTogglePin?: () => void;
  onDismiss?: () => void;
}) {
  const [expandedItems, setExpandedItems] = useState(false);

  const isDealer = item.channel === "dealer";
  const hideMoney =
    privacyHidden ||
    item.hidden ||
    item.total === null ||
    item.tendered === null ||
    item.balance === null;
  const tagNo = formatInvoiceTag(item.invoiceNo);
  const viewHref = item.preview ? "/sales" : `/sales/${item.vchCode}`;
  const customerName = item.party || (isDealer ? "Wholesale Account" : "Walk-in Customer");
  const canLinkCustomer = Boolean(item.party && item.partyCode && !item.preview && !staticPreview);

  const showDueAccent = fields.settlement && item.isBalanceDue;
  const showCounterInHeader = fields.counter && (fields.customer || fields.invoiceNo || fields.amount);
  const showInvoiceInHeader = fields.invoiceNo && fields.customer;

  const discountVal =
    fields.discount && !hideMoney && typeof item.discountTotal === "number" && item.discountTotal > 0.005
      ? item.discountTotal
      : 0;
  const showPaymentChip = fields.payment && !hideMoney;
  const metaText = fields.meta
    ? [item.saleTime, item.createdBy ? `by ${item.createdBy}` : ""].filter(Boolean).join(" · ")
    : "";
  const showMetaRow = showPaymentChip || discountVal > 0 || Boolean(metaText);

  const previewItems = item.topItems ?? [];
  const visibleItems = expandedItems ? previewItems : previewItems.slice(0, 2);
  const hiddenPreviewCount = Math.max(0, previewItems.length - visibleItems.length);
  const remainingBillLines = Math.max(0, item.lines - visibleItems.length);
  const showItemsSection = fields.items && (visibleItems.length > 0 || item.lines > 0);

  const tenderChips = fields.settlement && !hideMoney ? splitTenderChips(item.tenders) : [];

  return (
    <div className="relative z-10 flex flex-col gap-2 py-2.5 pl-3.5 pr-2.5">
      {/* Row 1 — Live Dot, Counter Badge, Invoice # (when paired with Customer), VIP, and Quick Actions */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="lsn-dot" aria-hidden />

          {showCounterInHeader ? (
            <span
              className={`inline-flex max-w-[10.5rem] items-center gap-1 rounded-md px-1.5 py-0.5 text-[0.66rem] font-bold uppercase tracking-[0.03em] ${
                isDealer
                  ? "bg-coconut-soft/85 text-coconut-ink"
                  : "bg-brand-soft/85 text-brand-strong"
              }`}
              title={isDealer ? "Wholesale / Dealer channel" : "Retail POS counter"}
            >
              {isDealer ? (
                <Truck size={10.5} className="shrink-0" aria-hidden />
              ) : (
                <Store size={10.5} className="shrink-0" aria-hidden />
              )}
              <span className="truncate">{item.counterType}</span>
            </span>
          ) : (
            <span className="text-[0.7rem] font-bold tracking-tight text-ink-2">
              New sale
            </span>
          )}

          {showInvoiceInHeader && (
            staticPreview ? (
              <span className="tnum shrink-0 rounded border border-rule/90 bg-canvas/85 px-1.5 py-0.5 font-mono text-[0.7rem] font-bold text-ink">
                {tagNo}
              </span>
            ) : (
              <Link
                href={viewHref}
                onClick={onDismiss}
                title={`Open invoice ${tagNo}`}
                className="tnum shrink-0 rounded border border-rule/90 bg-canvas/85 px-1.5 py-0.5 font-mono text-[0.7rem] font-bold text-ink transition-colors hover:border-brand/50 hover:bg-brand-soft/45 hover:text-brand-strong"
              >
                {tagNo}
              </Link>
            )
          )}

          {item.highValue && !hideMoney && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-coconut/45 bg-coconut-soft px-1.5 py-0.5 text-[0.6rem] font-extrabold uppercase tracking-wider text-coconut-ink">
              <Sparkles size={8.5} aria-hidden />
              VIP
            </span>
          )}

          {item.preview && !staticPreview && (
            <span className="shrink-0 rounded bg-sunken px-1.5 py-0.5 text-[0.6rem] font-semibold uppercase tracking-wider text-ink-3">
              Test
            </span>
          )}
        </div>

        {staticPreview ? (
          <span className="rounded-md bg-sunken/80 px-1.5 py-0.5 text-[0.62rem] font-semibold text-ink-3">
            Preview
          </span>
        ) : (
          <div className="flex shrink-0 items-center gap-0.5">
            {!showDueAccent && onTogglePin && (
              <button
                type="button"
                onClick={onTogglePin}
                aria-pressed={pinned}
                aria-label={pinned ? `Unpin sale ${tagNo}` : `Pin sale ${tagNo} open`}
                title={pinned ? "Pinned open — click to resume auto-close" : "Keep popup open"}
                className={`grid size-6.5 place-items-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
                  pinned
                    ? "bg-brand-soft text-brand-strong"
                    : "text-ink-3/80 hover:bg-sunken hover:text-ink"
                }`}
              >
                <Pin size={12} className={pinned ? "fill-current" : ""} aria-hidden />
              </button>
            )}
            <Link
              href={viewHref}
              onClick={onDismiss}
              aria-label={`View sale ${tagNo}`}
              title="Open invoice"
              className="grid size-6.5 place-items-center rounded-md text-ink-3 transition-colors hover:bg-brand-soft/65 hover:text-brand-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <ArrowUpRight size={13.5} aria-hidden />
            </Link>
            <button
              type="button"
              onClick={onDismiss}
              aria-label={`Close alert for sale ${tagNo}`}
              title="Dismiss"
              className="grid size-6.5 place-items-center rounded-md text-ink-3 transition-colors hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
            >
              <X size={13.5} aria-hidden />
            </button>
          </div>
        )}
      </div>

      {/* Row 2 — Primary Glanceable Line: Customer (or Primary Identifier) on Left, Amount on Right */}
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0 flex-1">
          {fields.customer ? (
            canLinkCustomer ? (
              <Link
                href={`/customers/${item.partyCode}`}
                onClick={onDismiss}
                className="block truncate text-[0.88rem] font-semibold leading-snug text-ink hover:text-brand-strong hover:underline"
              >
                {customerName}
              </Link>
            ) : (
              <span
                className={`block truncate leading-snug ${
                  item.party
                    ? "text-[0.88rem] font-semibold text-ink"
                    : "text-[0.84rem] font-medium text-ink-2"
                }`}
              >
                {customerName}
              </span>
            )
          ) : fields.invoiceNo ? (
            staticPreview ? (
              <span className="tnum block truncate font-mono text-[0.9rem] font-bold text-ink">
                Invoice {tagNo}
              </span>
            ) : (
              <Link
                href={viewHref}
                onClick={onDismiss}
                className="tnum block truncate font-mono text-[0.9rem] font-bold text-ink hover:text-brand-strong hover:underline"
              >
                Invoice {tagNo}
              </Link>
            )
          ) : fields.counter ? (
            <span className="inline-flex max-w-full items-center gap-1.5 text-[0.88rem] font-semibold text-ink">
              {isDealer ? (
                <Truck size={13} className="shrink-0 text-coconut" aria-hidden />
              ) : (
                <Store size={13} className="shrink-0 text-brand-strong" aria-hidden />
              )}
              <span className="truncate">{item.counterType}</span>
            </span>
          ) : (
            <span className="block truncate text-[0.84rem] font-medium text-ink-2">
              Sale posted
            </span>
          )}
        </div>

        {fields.amount ? (
          hideMoney ? (
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-sunken px-2 py-0.5 text-[0.7rem] font-semibold text-ink-3"
              title={privacyHidden ? "Hidden while privacy mode (Ctrl+Shift+H) is active" : undefined}
            >
              <EyeOff size={11.5} aria-hidden />
              Hidden
            </span>
          ) : (
            <div className="tnum flex shrink-0 items-baseline gap-1">
              <span className="text-[0.64rem] font-semibold uppercase tracking-wider text-ink-3">
                LKR
              </span>
              <span className="font-display text-[1.1rem] font-extrabold leading-none tracking-tight text-ink">
                {money(item.total)}
              </span>
            </div>
          )
        ) : !staticPreview ? (
          <Link
            href={viewHref}
            onClick={onDismiss}
            className="inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold text-brand-strong hover:underline"
          >
            View
            <ArrowUpRight size={12} aria-hidden />
          </Link>
        ) : null}
      </div>

      {/* Optional Row 3 — Secondary Meta Strip (Payment mode, Discount, Time & Cashier) */}
      {showMetaRow && (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.71rem] text-ink-3">
          {showPaymentChip && (
            <span className="inline-flex items-center gap-1 font-medium text-ink-2">
              <PaymentModeIcon payment={item.payment} />
              <span>{item.payment || "Cash"}</span>
            </span>
          )}
          {discountVal > 0 && (
            <span
              className="tnum inline-flex items-center gap-0.5 rounded bg-coconut-soft px-1.5 py-0.25 text-[0.64rem] font-bold text-coconut-ink"
              title="Total line discount granted on this bill"
            >
              <Tag size={9.5} aria-hidden />
              -{money(discountVal)}
            </span>
          )}
          {metaText && <span className="truncate">{metaText}</span>}
        </div>
      )}

      {/* Optional Row 4 — Billed Items Preview */}
      {showItemsSection && (
        <div className="border-t border-rule/75 pt-1.5 text-[0.71rem]">
          {visibleItems.length > 0 ? (
            <ul className="space-y-0.5">
              {visibleItems.map((it, idx) => (
                <li key={`${it.name}-${idx}`} className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-ink-2">
                    <span className="mr-1 text-ink-3" aria-hidden>
                      •
                    </span>
                    {it.name}
                  </span>
                  <span className="tnum shrink-0 font-mono text-[0.67rem] font-semibold text-ink-3">
                    {qty(it.qty)}
                    {it.unit ? ` ${it.unit}` : ""}
                  </span>
                </li>
              ))}
              {remainingBillLines > 0 && (
                <li className="flex items-center justify-between pt-0.5 text-[0.66rem] text-ink-3">
                  {hiddenPreviewCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => setExpandedItems(true)}
                      className="font-semibold text-brand-strong hover:underline"
                    >
                      +{remainingBillLines} more {remainingBillLines === 1 ? "item" : "items"}
                    </button>
                  ) : (
                    <span>
                      +{remainingBillLines} more {remainingBillLines === 1 ? "item" : "items"}
                    </span>
                  )}
                  <span className="tnum">{item.lines} lines</span>
                </li>
              )}
            </ul>
          ) : (
            <div className="inline-flex items-center gap-1 text-ink-2">
              <Package size={11} className="text-ink-3" aria-hidden />
              <span className="tnum font-medium">
                {item.lines} {item.lines === 1 ? "item" : "items"} billed
              </span>
            </div>
          )}
        </div>
      )}

      {/* Optional Row 5 — Tendered & Balance / Balance Due Breakdown */}
      {fields.settlement && (
        hideMoney ? (
          <div className="lsn-settlement flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[0.71rem] font-semibold text-ink-2">
            <span>{item.balanceLabel}</span>
            <span className="inline-flex items-center gap-1 text-ink-3">
              <EyeOff size={11.5} aria-hidden />
              Hidden (Ctrl+Shift+H)
            </span>
          </div>
        ) : (
          <div className="lsn-settlement flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[0.72rem]">
            <div className="flex min-w-0 flex-wrap items-center gap-1 text-ink-2">
              <span className="text-ink-3">Paid</span>
              <span className="tnum font-semibold text-ink">{money(item.tendered)}</span>
              {tenderChips.map((tc) => (
                <span
                  key={tc.label}
                  className="tnum rounded bg-surface/80 px-1 py-0.25 text-[0.62rem] font-semibold text-ink-3"
                >
                  {tc.label} {money(tc.amount)}
                </span>
              ))}
            </div>

            <div
              className={`tnum inline-flex shrink-0 items-center gap-1 font-bold ${
                item.isBalanceDue ? "text-danger" : "text-brand-strong"
              }`}
            >
              {item.isBalanceDue && <AlertTriangle size={11.5} strokeWidth={2.4} aria-hidden />}
              <span className="text-[0.67rem] font-semibold uppercase tracking-wide">
                {item.balanceLabel}
              </span>
              <span className="font-display text-[0.84rem] font-extrabold">{money(item.balance)}</span>
            </div>
          </div>
        )
      )}
    </div>
  );
}

/** Static embeddable preview of the redesigned live sales popup for Settings > Alerts & limits. */
export function LiveSalePreviewCard({
  item,
  fields,
}: {
  item: LiveSaleNotification;
  fields: LiveSalesPopupFields;
}) {
  const showDueAccent = fields.settlement && item.isBalanceDue;
  return (
    <div
      data-due={showDueAccent ? "true" : "false"}
      data-channel={item.channel}
      className="lsn-toast w-full max-w-[21.5rem]"
    >
      <div className="lsn-edge" aria-hidden />
      <LiveSaleCardBody item={item} fields={fields} privacyHidden={false} staticPreview />
    </div>
  );
}

function LiveSaleCard({
  item,
  fields,
  privacyHidden,
  onDismiss,
}: {
  item: ToastItem;
  fields: LiveSalesPopupFields;
  privacyHidden: boolean;
  onDismiss: (uid: string) => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAtRef = useRef<number>(0);
  const remainingRef = useRef<number>(AUTO_DISMISS_MS);
  const hoveredRef = useRef(false);
  const focusedRef = useRef(false);
  const dismissingRef = useRef(false);

  const [pinned, setPinned] = useState(false);
  const pinnedRef = useRef(false);

  const activeFields = item.fieldsOverride ?? fields;
  const stickyDue = activeFields.settlement && item.isBalanceDue;
  const sticky = stickyDue || pinned;

  const dismissNow = useCallback(() => {
    if (dismissingRef.current) return;
    dismissingRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);

    const el = cardRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!el || reduced) {
      onDismiss(item.uid);
      return;
    }
    gsap.to(el, {
      x: 18,
      opacity: 0,
      scale: 0.97,
      duration: 0.17,
      ease: "power2.in",
      onComplete: () => onDismiss(item.uid),
    });
  }, [item.uid, onDismiss]);

  const startTimer = useCallback(() => {
    if (stickyDue || pinnedRef.current || hoveredRef.current || focusedRef.current) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    startedAtRef.current = Date.now();
    timerRef.current = setTimeout(dismissNow, Math.max(400, remainingRef.current));
  }, [dismissNow, stickyDue]);

  const pauseTimer = useCallback(() => {
    if (!timerRef.current) return;
    clearTimeout(timerRef.current);
    timerRef.current = null;
    const elapsed = Date.now() - startedAtRef.current;
    remainingRef.current = Math.max(800, remainingRef.current - elapsed);
  }, []);

  const togglePin = () => {
    const next = !pinned;
    pinnedRef.current = next;
    setPinned(next);
    if (next) {
      pauseTimer();
    } else {
      remainingRef.current = AUTO_DISMISS_MS;
      startTimer();
    }
  };

  useEffect(() => {
    const el = cardRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (el && !reduced) {
      gsap.fromTo(
        el,
        { y: 12, opacity: 0, scale: 0.98 },
        { y: 0, opacity: 1, scale: 1, duration: 0.22, ease: "power2.out", clearProps: "transform" },
      );
    }
    startTimer();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [startTimer]);

  return (
    <div
      ref={cardRef}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-due={stickyDue ? "true" : "false"}
      data-channel={item.channel}
      onPointerEnter={() => {
        hoveredRef.current = true;
        pauseTimer();
      }}
      onPointerLeave={() => {
        hoveredRef.current = false;
        startTimer();
      }}
      onFocus={() => {
        focusedRef.current = true;
        pauseTimer();
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          focusedRef.current = false;
          startTimer();
        }
      }}
      className="lsn-toast pointer-events-auto"
    >
      <div className="lsn-edge" aria-hidden />
      <div className="lsn-sheen" aria-hidden />

      <LiveSaleCardBody
        item={item}
        fields={activeFields}
        privacyHidden={privacyHidden}
        pinned={pinned}
        onTogglePin={togglePin}
        onDismiss={dismissNow}
      />

      {!sticky && (
        <div className="lsn-progress-track" aria-hidden>
          <div className="lsn-progress-bar" style={{ animationDuration: `${AUTO_DISMISS_MS}ms` }} />
        </div>
      )}
    </div>
  );
}

/**
 * Mounted once inside AppLayout.
 * Polls `/api/sales/live` across focused & minimized states, deduplicates across tabs/refreshes,
 * renders up to 3 minimal corner popups (newest on top) with FIFO queueing, and dispatches native
 * Service Worker Windows notifications when the app is minimized or unfocused.
 */
export function LiveSalesNotifier({
  enabled,
  windowsNotifications = true,
  sound = false,
  intervalSeconds,
  fields,
  initialPrivacyHidden,
}: {
  enabled: boolean;
  windowsNotifications?: boolean;
  sound: boolean;
  intervalSeconds: number;
  fields?: LiveSalesPopupFields;
  initialPrivacyHidden: boolean;
}) {
  const router = useRouter();
  const [stack, setStack] = useState<ToastQueueState>({ visible: [], queue: [] });
  const privacyHidden = useFiguresHidden(initialPrivacyHidden);

  const propFields = useMemo(() => normalizeLiveSalesFields(fields ?? DEFAULT_LIVE_SALES_FIELDS), [fields]);
  const propFieldsKey = serializeFieldsKey(propFields);
  const [polledOverride, setPolledOverride] = useState<{
    baseKey: string;
    fields: LiveSalesPopupFields;
  } | null>(null);

  const activeFields =
    polledOverride && polledOverride.baseKey === propFieldsKey ? polledOverride.fields : propFields;

  const tabIdRef = useRef<string>("");
  const soundRef = useRef(sound);
  const winNotifRef = useRef(windowsNotifications);
  const privacyRef = useRef(privacyHidden);
  const fieldsRef = useRef<LiveSalesPopupFields>(activeFields);
  const propFieldsKeyRef = useRef(propFieldsKey);
  const seenMemRef = useRef<Set<number>>(new Set());
  const watermarkRef = useRef<number | null>(null);

  useEffect(() => {
    if (!tabIdRef.current) {
      tabIdRef.current = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }
  }, []);

  useEffect(() => {
    soundRef.current = sound;
  }, [sound]);

  useEffect(() => {
    winNotifRef.current = windowsNotifications;
  }, [windowsNotifications]);

  useEffect(() => {
    privacyRef.current = privacyHidden;
  }, [privacyHidden]);

  useEffect(() => {
    fieldsRef.current = activeFields;
    propFieldsKeyRef.current = propFieldsKey;
  }, [activeFields, propFieldsKey]);

  // Register Service Worker on secure origins (HTTPS or localhost) and listen for notification clicks.
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    if (window.isSecureContext) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
    }
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; url?: unknown } | null;
      if (
        data &&
        data.type === "mkc:open-sale" &&
        typeof data.url === "string" &&
        data.url.startsWith("/") &&
        !data.url.startsWith("//")
      ) {
        router.push(data.url);
      }
    };
    navigator.serviceWorker.addEventListener("message", onSwMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onSwMessage);
  }, [router]);

  // Track cross-tab focus heartbeat so a background tab knows whether ANY sibling tab is currently focused.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const writeFocus = () => {
      if (!isThisTabFocused()) return;
      try {
        window.localStorage.setItem(
          FOCUS_STORAGE_KEY,
          JSON.stringify({ tabId: tabIdRef.current, at: Date.now() }),
        );
      } catch {
        // ignore
      }
    };
    const clearOwnFocus = () => {
      try {
        const raw = window.localStorage.getItem(FOCUS_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as { tabId?: unknown };
        if (parsed.tabId === tabIdRef.current) {
          window.localStorage.removeItem(FOCUS_STORAGE_KEY);
        }
      } catch {
        // ignore
      }
    };

    writeFocus();
    const hb = window.setInterval(writeFocus, 2_000);
    const onVisOrFocus = () => {
      if (isThisTabFocused()) writeFocus();
      else clearOwnFocus();
    };
    window.addEventListener("focus", writeFocus);
    window.addEventListener("blur", clearOwnFocus);
    document.addEventListener("visibilitychange", onVisOrFocus);
    return () => {
      window.clearInterval(hb);
      window.removeEventListener("focus", writeFocus);
      window.removeEventListener("blur", clearOwnFocus);
      document.removeEventListener("visibilitychange", onVisOrFocus);
      clearOwnFocus();
    };
  }, []);

  // Immediately scrub numbers from open/queued popups when Ctrl+Shift+H privacy mode turns on.
  useEffect(() => {
    const onHide = () => {
      const scrub = (t: ToastItem): ToastItem => ({
        ...t,
        amount: null,
        total: null,
        tendered: null,
        balance: null,
        discountTotal: null,
        tenders: null,
        hidden: true,
        payment: null,
      });
      setStack((prev) =>
        prev.visible.length || prev.queue.length
          ? { visible: prev.visible.map(scrub), queue: prev.queue.map(scrub) }
          : prev,
      );
    };
    window.addEventListener(FIGURES_HIDDEN, onHide);
    return () => window.removeEventListener(FIGURES_HIDDEN, onHide);
  }, []);

  /**
   * Enqueues incoming sales in chronological order (oldest -> newest):
   * - Shows at most 3 at once, newest on top (index 0).
   * - Queues any extra sales in FIFO order so none overlap or get dropped.
   */
  const enqueuePopupItems = useCallback(
    (items: LiveSaleNotification[], fieldsOverride?: LiveSalesPopupFields) => {
      if (!items.length) return;
      const stamp = Date.now();
      const incoming: ToastItem[] = items.map((s, idx) => ({
        ...s,
        fieldsOverride,
        uid: `${s.vchCode}-${stamp}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      }));

      setStack((prev) => {
        const nextVisible = [...prev.visible];
        const nextQueue = [...prev.queue];
        for (const toast of incoming) {
          if (nextVisible.length < MAX_VISIBLE) {
            nextVisible.unshift(toast);
          } else {
            nextQueue.push(toast);
          }
        }
        return { visible: nextVisible, queue: nextQueue };
      });
    },
    [],
  );

  const dismiss = useCallback((uid: string) => {
    setStack((prev) => {
      const filtered = prev.visible.filter((t) => t.uid !== uid);
      if (filtered.length === prev.visible.length) return prev;
      const nextVisible = [...filtered];
      const nextQueue = [...prev.queue];
      while (nextVisible.length < MAX_VISIBLE && nextQueue.length > 0) {
        const promoted = nextQueue.shift()!;
        nextVisible.unshift(promoted);
      }
      return { visible: nextVisible, queue: nextQueue };
    });
  }, []);

  const clearAll = useCallback(() => {
    setStack({ visible: [], queue: [] });
  }, []);

  const alertClaimedSales = useCallback(
    (
      sales: LiveSaleNotification[],
      opts: { isLeader: boolean; forceSound?: boolean; fieldsOverride?: LiveSalesPopupFields },
    ) => {
      if (!sales.length) return;
      const appFocused = isAnyAppTabFocused();
      const effectiveFields = opts.fieldsOverride ?? fieldsRef.current;

      enqueuePopupItems(sales, opts.fieldsOverride);
      if (!appFocused && opts.isLeader && winNotifRef.current) {
        for (const sale of sales) {
          void sendWindowsSaleNotification(sale, effectiveFields, privacyRef.current, (href) =>
            router.push(href),
          );
        }
      }

      if (opts.isLeader && (opts.forceSound || soundRef.current)) {
        playSaleChime(sales[sales.length - 1].channel);
      }
    },
    [enqueuePopupItems, router],
  );

  // Settings preview / test listener (always active so admins can verify all scenarios instantly).
  useEffect(() => {
    const onTest = (e: Event) => {
      const detail = (e as CustomEvent<TestLiveSalePayload>).detail;
      if (!detail) return;
      const wrapped =
        typeof detail === "object" && !Array.isArray(detail) && "sales" in detail;
      const rawSales = wrapped ? detail.sales : detail;
      const fieldsOverride =
        wrapped && detail.fields ? normalizeLiveSalesFields(detail.fields) : undefined;
      const batch = (Array.isArray(rawSales) ? rawSales : [rawSales]).map((s) => ({
        ...s,
        preview: true,
      }));
      alertClaimedSales(batch, { isLeader: true, fieldsOverride });
    };
    window.addEventListener(TEST_LIVE_SALE_EVENT, onTest);
    return () => window.removeEventListener(TEST_LIVE_SALE_EVENT, onTest);
  }, [alertClaimedSales]);

  // Live polling loop + BroadcastChannel sibling sync (continues polling while minimized/backgrounded).
  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const baseMs = Math.max(5, intervalSeconds) * 1000;
    let backoffMs = baseMs;

    const bus =
      typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(BROADCAST_CHANNEL_NAME) : null;

    if (watermarkRef.current === null) {
      watermarkRef.current = readFreshWatermark();
    }
    for (const id of readAlertedLedger()) {
      seenMemRef.current.add(id);
    }

    const updateWatermark = (code: number) => {
      watermarkRef.current = code;
      persistWatermark(code);
    };

    if (bus) {
      bus.onmessage = (ev: MessageEvent<BroadcastPayload>) => {
        if (cancelled || !ev.data) return;
        if (ev.data.tabId === tabIdRef.current) return;
        if (typeof ev.data.latestCode === "number" && Number.isSafeInteger(ev.data.latestCode)) {
          if (watermarkRef.current === null || ev.data.latestCode > watermarkRef.current) {
            updateWatermark(ev.data.latestCode);
          }
        }
        if (ev.data.type === "sales-claimed" && Array.isArray(ev.data.sales)) {
          const unseenHere = ev.data.sales.filter((s) => !seenMemRef.current.has(s.vchCode));
          for (const s of unseenHere) seenMemRef.current.add(s.vchCode);
          if (unseenHere.length > 0) {
            alertClaimedSales(unseenHere, { isLeader: false });
            window.dispatchEvent(
              new CustomEvent<LiveSaleNotification[]>("mkc:live-sale-arrived", { detail: unseenHere }),
            );
          }
        }
      };
    }

    const schedule = (ms: number) => {
      if (cancelled) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(poll, ms);
    };

    const poll = async () => {
      if (cancelled) return;

      const sharedCode = readFreshWatermark();
      if (sharedCode !== null && (watermarkRef.current === null || sharedCode > watermarkRef.current)) {
        watermarkRef.current = sharedCode;
      }

      const tabId = tabIdRef.current || "tab-default";
      if (!claimPollerLease(tabId, Math.max(baseMs + 3_500, 8_500))) {
        schedule(baseMs);
        return;
      }

      const after = watermarkRef.current;
      const url = after !== null ? `/api/sales/live?after=${after}` : "/api/sales/live";

      try {
        const res = await fetch(url, { cache: "no-store", credentials: "same-origin", redirect: "manual" });
        if (cancelled) return;

        if (res.type === "opaqueredirect" || res.redirected || res.status === 401 || res.status === 403) return;
        if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) {
          backoffMs = Math.min(60_000, backoffMs * 2);
          schedule(backoffMs);
          return;
        }

        const data = (await res.json()) as {
          enabled?: boolean;
          windowsNotifications?: boolean;
          sound?: boolean;
          intervalSeconds?: number;
          fields?: Partial<LiveSalesPopupFields>;
          latestCode?: number;
          moreCount?: number;
          offline?: boolean;
          sales?: LiveSaleNotification[];
        };
        if (cancelled) return;

        if (data.enabled === false) return;
        if (typeof data.sound === "boolean") soundRef.current = data.sound;
        if (typeof data.windowsNotifications === "boolean") winNotifRef.current = data.windowsNotifications;
        if (data.fields && typeof data.fields === "object") {
          const nextFields = normalizeLiveSalesFields(data.fields);
          if (serializeFieldsKey(nextFields) !== serializeFieldsKey(fieldsRef.current)) {
            fieldsRef.current = nextFields;
            setPolledOverride({ baseKey: propFieldsKeyRef.current, fields: nextFields });
          }
        }

        if (data.offline) {
          backoffMs = Math.min(60_000, backoffMs * 2);
          schedule(backoffMs);
          return;
        }

        const nextIntervalMs =
          typeof data.intervalSeconds === "number" && data.intervalSeconds >= 5 && data.intervalSeconds <= 60
            ? data.intervalSeconds * 1000
            : baseMs;
        backoffMs = nextIntervalMs;

        if (typeof data.latestCode === "number" && Number.isSafeInteger(data.latestCode)) {
          updateWatermark(data.latestCode);
          bus?.postMessage({
            type: "watermark",
            tabId,
            latestCode: data.latestCode,
          } satisfies BroadcastPayload);
        }

        if (Array.isArray(data.sales) && data.sales.length > 0) {
          const candidates = data.sales.filter((s) => !seenMemRef.current.has(s.vchCode));
          if (candidates.length > 0) {
            const { claimed, updatedLedger } = claimUnseenSaleIds(
              candidates.map((s) => s.vchCode),
              readAlertedLedger(),
            );
            writeAlertedLedger(updatedLedger);
            const claimedSet = new Set(claimed);
            const fresh = candidates.filter((s) => claimedSet.has(s.vchCode));
            for (const s of candidates) seenMemRef.current.add(s.vchCode);
            if (seenMemRef.current.size > 300) {
              seenMemRef.current = new Set([...seenMemRef.current].slice(-150));
            }

            if (fresh.length > 0) {
              alertClaimedSales(fresh, { isLeader: true });
              bus?.postMessage({
                type: "sales-claimed",
                tabId,
                sales: fresh,
                latestCode: data.latestCode ?? fresh[fresh.length - 1].vchCode,
              } satisfies BroadcastPayload);
              window.dispatchEvent(
                new CustomEvent<LiveSaleNotification[]>("mkc:live-sale-arrived", { detail: fresh }),
              );
            }
          }
        }

        schedule(nextIntervalMs);
      } catch {
        backoffMs = Math.min(60_000, backoffMs * 2);
        schedule(backoffMs);
      }
    };

    const onFocusGain = () => {
      if (!document.hidden && !cancelled) {
        schedule(450);
      }
    };

    window.addEventListener("focus", onFocusGain);
    document.addEventListener("visibilitychange", onFocusGain);
    schedule(900);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("focus", onFocusGain);
      document.removeEventListener("visibilitychange", onFocusGain);
      bus?.close();
    };
  }, [enabled, intervalSeconds, alertClaimedSales]);

  if (!stack.visible.length) return null;

  const showStackBar = stack.queue.length > 0 || stack.visible.length >= 2;

  return (
    <div
      data-public
      aria-label="New sale alerts"
      className="no-print pointer-events-none fixed inset-x-3 top-[calc(4rem+env(safe-area-inset-top))] z-50 flex flex-col gap-2 sm:left-auto sm:right-4 sm:w-[21.5rem] lg:bottom-5 lg:right-5 lg:top-auto"
    >
      {showStackBar && (
        <div className="pointer-events-auto flex items-center justify-end gap-1.5 self-end">
          {stack.queue.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-rule bg-surface/95 px-2.5 py-0.5 text-[0.66rem] font-semibold text-ink-2 shadow-sm">
              <Layers size={10.5} className="text-brand-strong" aria-hidden />
              +{stack.queue.length} queued
            </span>
          )}
          {stack.visible.length >= 2 && (
            <button
              type="button"
              onClick={clearAll}
              className="inline-flex items-center gap-1 rounded-full border border-rule bg-surface/95 px-2.5 py-0.5 text-[0.66rem] font-semibold text-ink-2 shadow-sm transition-colors hover:border-danger/40 hover:bg-danger-soft hover:text-danger"
            >
              <X size={10.5} aria-hidden />
              Clear all ({stack.visible.length + stack.queue.length})
            </button>
          )}
        </div>
      )}
      {stack.visible.map((t) => (
        <LiveSaleCard
          key={t.uid}
          item={t}
          fields={activeFields}
          privacyHidden={privacyHidden}
          onDismiss={dismiss}
        />
      ))}
    </div>
  );
}

export function buildSampleSale(opts: {
  vchCode: number;
  invoiceNo: string;
  total: number;
  tendered: number;
  payment: string;
  channel?: "counter" | "dealer";
  counterType?: string;
  party?: string | null;
  createdBy?: string;
  discountTotal?: number;
  tenders?: LiveSaleTenderBreakdown;
  lines?: number;
  topItems?: LiveSaleItemPreview[];
  highValue?: boolean;
}): LiveSaleNotification {
  const b = computeSaleBalance({ total: opts.total, tendered: opts.tendered });
  const now = new Date();
  const h24 = now.getHours();
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 || 12;
  const saleTime = `${h12}:${String(now.getMinutes()).padStart(2, "0")} ${suffix}`;

  const defaultItems: LiveSaleItemPreview[] = [
    { name: "VOVO LANKEM - 1KG", qty: 2, unit: "Kgs." },
    { name: "FOLIAR BOOST - 500ML", qty: 1, unit: "BTL" },
  ];
  const topItems = opts.topItems ?? defaultItems;

  return {
    vchCode: opts.vchCode,
    invoiceNo: opts.invoiceNo,
    counterType: opts.counterType ?? "RETAIL 1",
    channel: opts.channel ?? "counter",
    amount: b.total,
    total: b.total,
    tendered: b.tendered,
    balance: b.balanceDisplay,
    balanceLabel: b.balanceLabel,
    isBalanceDue: b.isBalanceDue,
    discountTotal: opts.discountTotal ?? 0,
    tenders: opts.tenders ?? {
      cash: b.tendered,
      card: 0,
      cheque: 0,
      credit: b.isBalanceDue ? b.balanceDisplay : 0,
    },
    hidden: false,
    payment: opts.payment,
    saleTime,
    party: opts.party === undefined ? "Walk-in Customer" : opts.party,
    createdBy: opts.createdBy ?? "MKC",
    lines: opts.lines ?? topItems.length,
    topItems,
    detectedAt: now.toISOString(),
    highValue: opts.highValue,
    preview: true,
  };
}

/** Interactive preview & verification buttons on Settings > Alerts & limits. */
export function LiveSalePreviewButton({ fields }: { fields?: LiveSalesPopupFields } = {}) {
  const seqRef = useRef(30901);
  const [countdown, setCountdown] = useState<number | null>(null);

  const fire = (sales: LiveSaleNotification | LiveSaleNotification[]) => {
    const detail: TestLiveSalePayload = fields ? { sales, fields } : sales;
    window.dispatchEvent(
      new CustomEvent<TestLiveSalePayload>(TEST_LIVE_SALE_EVENT, {
        detail,
      }),
    );
  };

  const nextNo = () => {
    const n = seqRef.current;
    seqRef.current += 1;
    return n;
  };

  const fireCounterSale = () => {
    const n = nextNo();
    fire(
      buildSampleSale({
        vchCode: 990000 + n,
        invoiceNo: `A-${n}`,
        total: 1850,
        tendered: 2000,
        discountTotal: 150,
        payment: "Cash",
        counterType: "RETAIL 1",
        party: "Rathnayake Farms",
        lines: 3,
        topItems: [
          { name: "VOVO LANKEM - 1KG", qty: 2, unit: "Kgs." },
          { name: "ZEES HARCROS - 400ML", qty: 1, unit: "BTL" },
          { name: "SPRAYER NOZZLE BRASS", qty: 1, unit: "PCS" },
        ],
      }),
    );
  };

  const fireWalkIn = () => {
    const n = nextNo();
    fire(
      buildSampleSale({
        vchCode: 990000 + n,
        invoiceNo: `A-${n}`,
        total: 1850,
        tendered: 1850,
        payment: "Cash + Card",
        tenders: { cash: 1000, card: 850, cheque: 0, credit: 0 },
        counterType: "RETAIL 2",
        party: null,
        lines: 2,
      }),
    );
  };

  const fireWholesaleCredit = () => {
    const n = nextNo();
    fire(
      buildSampleSale({
        vchCode: 990000 + n,
        invoiceNo: `W-${n}`,
        channel: "dealer",
        counterType: "WHOLESALE",
        total: 42500,
        tendered: 10000,
        discountTotal: 1200,
        payment: "Cash + Credit",
        tenders: { cash: 10000, card: 0, cheque: 0, credit: 32500 },
        party: "Gunathilaka Agro Stores",
        lines: 4,
        topItems: [
          { name: "UREA BAUR - 50KG", qty: 4, unit: "BAG" },
          { name: "MOP FERTILIZER - 50KG", qty: 2, unit: "BAG" },
          { name: "VOVO LANKEM - 20KG", qty: 1, unit: "BAG" },
        ],
      }),
    );
  };

  const fireFiveQuick = () => {
    const batch: LiveSaleNotification[] = [
      buildSampleSale({ vchCode: 990000 + nextNo(), invoiceNo: `A-${seqRef.current - 1}`, total: 1200, tendered: 1500, payment: "Cash", party: "Nimal Stores", lines: 2 }),
      buildSampleSale({ vchCode: 990000 + nextNo(), invoiceNo: `A-${seqRef.current - 1}`, total: 640, tendered: 640, payment: "Card", tenders: { cash: 0, card: 640, cheque: 0, credit: 0 }, party: null, lines: 1 }),
      buildSampleSale({ vchCode: 990000 + nextNo(), invoiceNo: `W-${seqRef.current - 1}`, channel: "dealer", counterType: "WHOLESALE", party: "Perera Agro", total: 27500, tendered: 30000, discountTotal: 750, payment: "Cash", lines: 3 }),
      buildSampleSale({ vchCode: 990000 + nextNo(), invoiceNo: `A-${seqRef.current - 1}`, total: 450, tendered: 500, payment: "Cash", party: null, lines: 1 }),
      buildSampleSale({ vchCode: 990000 + nextNo(), invoiceNo: `A-${seqRef.current - 1}`, total: 3200, tendered: 5000, payment: "Cash", party: "Silva Traders", lines: 4 }),
    ];
    fire(batch);
  };

  const fireDelayedBackground = () => {
    if (countdown !== null) return;
    setCountdown(3);
    let left = 3;
    const iv = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        window.clearInterval(iv);
        setCountdown(null);
        const n = nextNo();
        fire(
          buildSampleSale({
            vchCode: 990000 + n,
            invoiceNo: `A-${n}`,
            total: 1850,
            tendered: 2000,
            discountTotal: 150,
            payment: "Cash",
            party: "Rathnayake Farms",
          }),
        );
      } else {
        setCountdown(left);
      }
    }, 1000);
  };

  const btnCls =
    "inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg border border-rule bg-surface px-2.5 text-xs font-semibold text-ink-2 transition-colors hover:border-brand hover:bg-brand-soft/45 hover:text-brand-strong";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" onClick={fireCounterSale} className={btnCls}>
        <BellRing size={12.5} aria-hidden />
        Retail sale
      </button>
      <button type="button" onClick={fireWalkIn} className={btnCls}>
        Walk-in · Split
      </button>
      <button
        type="button"
        onClick={fireWholesaleCredit}
        className="inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg border border-coconut/40 bg-coconut-soft/55 px-2.5 text-xs font-semibold text-coconut-ink transition-colors hover:bg-coconut-soft"
      >
        <Truck size={12.5} aria-hidden />
        Wholesale credit
      </button>
      <button type="button" onClick={fireFiveQuick} className={btnCls}>
        5 quick sales
      </button>
      <button
        type="button"
        onClick={fireDelayedBackground}
        disabled={countdown !== null}
        title="Click, then minimize or switch away from this window within 3 seconds to test the Windows notification"
        className="inline-flex h-8.5 items-center justify-center gap-1.5 rounded-lg border border-brand/35 bg-brand-soft/50 px-2.5 text-xs font-semibold text-brand-strong transition-colors hover:bg-brand hover:text-white disabled:opacity-65"
      >
        <Monitor size={12.5} aria-hidden />
        {countdown !== null ? `Minimize now (${countdown}s)…` : "Windows toast (3s)"}
        <Volume2 size={11.5} className="opacity-65" aria-hidden />
      </button>
    </div>
  );
}
