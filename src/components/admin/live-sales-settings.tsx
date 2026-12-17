"use client";

import { useMemo, useState, type ComponentType } from "react";
import {
  Banknote,
  BellRing,
  Check as CheckIcon,
  Clock,
  CreditCard,
  Monitor,
  Moon,
  Package,
  Receipt,
  Sparkles,
  Store,
  Tag as TagIcon,
  Truck,
  User,
  Volume2,
} from "lucide-react";
import { ActionForm } from "@/components/forms";
import {
  buildSampleSale,
  LiveSalePreviewButton,
  LiveSalePreviewCard,
} from "@/components/live-sales-notifier";
import { DesktopNotificationPermissionButton } from "@/components/negative-stock-notifier";
import { Check, Panel, Tag } from "@/components/ui";
import { saveLiveSalesAction } from "@/lib/admin-actions";
import {
  countEnabledLiveSalesFields,
  detectLiveSalesPreset,
  LIVE_SALES_FIELD_PRESETS,
  normalizeLiveSalesFields,
  type LiveSalesFieldKey,
  type LiveSalesPopupFields,
} from "@/lib/live-sale-math";
import type { LiveSalesSettings } from "@/lib/store";

const LIVE_SALES_INTERVAL_OPTIONS = [
  [5, "Every 5 seconds (fastest)"],
  [10, "Every 10 seconds (recommended)"],
  [15, "Every 15 seconds"],
  [30, "Every 30 seconds"],
  [60, "Every 60 seconds"],
] as const;

const FIELD_DEFINITIONS: ReadonlyArray<{
  key: LiveSalesFieldKey;
  label: string;
  hint: string;
  core?: boolean;
  icon: ComponentType<{ size?: number; className?: string }>;
}> = [
  {
    key: "counter",
    label: "Counter name",
    hint: "e.g. RETAIL 1, WHOLESALE",
    core: true,
    icon: Store,
  },
  {
    key: "customer",
    label: "Customer name",
    hint: "Account or Walk-in Customer",
    core: true,
    icon: User,
  },
  {
    key: "invoiceNo",
    label: "Invoice number",
    hint: "Voucher tag e.g. #A-30901",
    core: true,
    icon: Receipt,
  },
  {
    key: "amount",
    label: "Amount",
    hint: "Invoice total in LKR",
    core: true,
    icon: Banknote,
  },
  {
    key: "payment",
    label: "Payment mode",
    hint: "Cash, Card, Cheque, Credit",
    icon: CreditCard,
  },
  {
    key: "settlement",
    label: "Tendered & balance",
    hint: "Paid amount & change / due",
    icon: Sparkles,
  },
  {
    key: "items",
    label: "Billed items",
    hint: "Line count & top products",
    icon: Package,
  },
  {
    key: "discount",
    label: "Discount badge",
    hint: "Line discount when granted",
    icon: TagIcon,
  },
  {
    key: "meta",
    label: "Time & cashier",
    hint: "Sale time & BUSY operator",
    icon: Clock,
  },
];

const labelCls = "flex flex-col gap-1 text-xs font-medium text-ink-3";
const hintCls = "font-normal text-ink-3";

export function LiveSalesSettingsCard({ initial }: { initial: LiveSalesSettings }) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [intervalSeconds, setIntervalSeconds] = useState(initial.intervalSeconds);
  const [fields, setFields] = useState<LiveSalesPopupFields>(() =>
    normalizeLiveSalesFields(initial.fields),
  );
  const [previewSample, setPreviewSample] = useState<"retail" | "dealer">("retail");
  const [minFieldNotice, setMinFieldNotice] = useState(false);

  const enabledCount = countEnabledLiveSalesFields(fields);
  const activePreset = detectLiveSalesPreset(fields);

  function toggleField(key: LiveSalesFieldKey) {
    setFields((prev) => {
      const nextVal = !prev[key];
      if (!nextVal && countEnabledLiveSalesFields(prev) <= 1) {
        setMinFieldNotice(true);
        return prev;
      }
      setMinFieldNotice(false);
      return { ...prev, [key]: nextVal };
    });
  }

  function applyPreset(presetKey: keyof typeof LIVE_SALES_FIELD_PRESETS) {
    setMinFieldNotice(false);
    setFields({ ...LIVE_SALES_FIELD_PRESETS[presetKey].fields });
  }

  const sampleSale = useMemo(
    () =>
      previewSample === "dealer"
        ? buildSampleSale({
            vchCode: 9930902,
            invoiceNo: "W-30902",
            channel: "dealer",
            counterType: "WHOLESALE",
            party: "Gunathilaka Agro Stores",
            total: 42500,
            tendered: 10000,
            discountTotal: 1200,
            payment: "Cash + Credit",
            tenders: { cash: 10000, card: 0, cheque: 0, credit: 32500 },
            createdBy: "MKC",
            lines: 4,
            topItems: [
              { name: "UREA BAUR - 50KG", qty: 4, unit: "BAG" },
              { name: "MOP FERTILIZER - 50KG", qty: 2, unit: "BAG" },
              { name: "VOVO LANKEM - 20KG", qty: 1, unit: "BAG" },
            ],
          })
        : buildSampleSale({
            vchCode: 9930901,
            invoiceNo: "A-30901",
            channel: "counter",
            counterType: "RETAIL 1",
            party: "Rathnayake Farms",
            total: 1850,
            tendered: 2000,
            discountTotal: 150,
            payment: "Cash",
            createdBy: "MKC",
            lines: 3,
            topItems: [
              { name: "VOVO LANKEM - 1KG", qty: 2, unit: "Kgs." },
              { name: "ZEES HARCROS - 400ML", qty: 1, unit: "BTL" },
              { name: "SPRAYER NOZZLE BRASS", qty: 1, unit: "PCS" },
            ],
          }),
    [previewSample],
  );

  const presetLabel =
    activePreset === "minimal"
      ? "Minimal"
      : activePreset === "standard"
        ? "Standard"
        : activePreset === "detailed"
          ? "Full"
          : `${enabledCount} fields`;

  return (
    <Panel
      title="Live sales notifications"
      aside={
        <div className="flex flex-wrap items-center gap-1.5">
          <Tag tone="teal">{presetLabel}</Tag>
          <Tag tone={enabled ? "green" : "grey"}>
            {enabled ? `On · ${intervalSeconds}s` : "Off"}
          </Tag>
        </div>
      }
    >
      <div className="flex flex-col gap-4 p-4">
        <ActionForm
          action={saveLiveSalesAction}
          submit="Save live sales alerts"
          className="flex flex-col gap-4"
        >
          <input type="hidden" name="hasPopupFields" value="1" />

          {/* Master Switch & Delivery Switches */}
          <label className="dev-switch-card">
            <input
              type="checkbox"
              name="enabled"
              value="on"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="sr-only"
            />
            <span className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-strong">
                <BellRing size={16} aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink">
                  Show a live popup when a new sale is added
                </span>
                <span className="mt-0.5 block text-xs text-ink-3">
                  Displays a compact corner alert whenever a new BUSY sales invoice is posted (auto-closes in 8s; pauses on hover).
                </span>
              </span>
            </span>
            <span className="dev-switch-track" aria-hidden>
              <span className="dev-switch-thumb" />
            </span>
          </label>

          <div className="grid gap-3 md:grid-cols-2">
            <label className="dev-switch-card">
              <input
                type="checkbox"
                name="windowsNotifications"
                value="on"
                defaultChecked={initial.windowsNotifications}
                className="sr-only"
              />
              <span className="flex min-w-0 items-start gap-2.5">
                <span className="mt-0.5 grid size-7.5 shrink-0 place-items-center rounded-lg bg-sunken text-ink-2">
                  <Monitor size={15} aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-ink">
                    Windows notification when minimized
                  </span>
                  <span className="mt-0.5 block text-[0.7rem] text-ink-3">
                    Sends an OS toast with your chosen details when unfocused
                  </span>
                </span>
              </span>
              <span className="dev-switch-track" aria-hidden>
                <span className="dev-switch-thumb" />
              </span>
            </label>

            <label className="dev-switch-card">
              <input
                type="checkbox"
                name="sound"
                value="on"
                defaultChecked={initial.sound}
                className="sr-only"
              />
              <span className="flex min-w-0 items-start gap-2.5">
                <span className="mt-0.5 grid size-7.5 shrink-0 place-items-center rounded-lg bg-sunken text-ink-2">
                  <Volume2 size={15} aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-ink">
                    Play a soft chime on new sales
                  </span>
                  <span className="mt-0.5 block text-[0.7rem] text-ink-3">
                    Gentle two-note POS tone when a new invoice lands
                  </span>
                </span>
              </span>
              <span className="dev-switch-track" aria-hidden>
                <span className="dev-switch-thumb" />
              </span>
            </label>
          </div>

          {/* Popup Details Customizer + Live Preview */}
          <div className="rounded-2xl border border-rule bg-canvas/60 p-3.5 sm:p-4">
            <div className="flex flex-col gap-3 border-b border-rule/80 pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-sm font-bold text-ink">
                    Customize popup details
                  </h3>
                  <span className="tnum rounded-full bg-brand-soft px-2 py-0.5 text-[0.66rem] font-bold text-brand-strong">
                    {enabledCount} of {FIELD_DEFINITIONS.length} visible
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-ink-3">
                  Choose which details appear on the live corner popup and Windows notification.
                </p>
              </div>

              <div
                role="group"
                aria-label="Popup detail presets"
                className="flex flex-wrap items-center gap-1.5"
              >
                {(
                  Object.entries(LIVE_SALES_FIELD_PRESETS) as Array<
                    [
                      keyof typeof LIVE_SALES_FIELD_PRESETS,
                      (typeof LIVE_SALES_FIELD_PRESETS)["minimal"],
                    ]
                  >
                ).map(([key, preset]) => {
                  const selected = activePreset === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => applyPreset(key)}
                      title={preset.description}
                      className={`inline-flex h-7.5 items-center rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                        selected
                          ? "border-brand bg-brand text-white shadow-2xs"
                          : "border-rule bg-surface text-ink-2 hover:border-brand/50 hover:text-brand-strong"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-3.5 grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
              {/* Toggle Grid */}
              <div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-2">
                  {FIELD_DEFINITIONS.map((f) => {
                    const Icon = f.icon;
                    const checked = fields[f.key];
                    return (
                      <label
                        key={f.key}
                        className={`flex cursor-pointer items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 transition-colors ${
                          checked
                            ? "border-brand/45 bg-surface shadow-2xs"
                            : "border-rule/85 bg-surface/55 text-ink-3 hover:border-rule hover:bg-surface"
                        }`}
                      >
                        <input
                          type="checkbox"
                          name={`field_${f.key}`}
                          value="on"
                          checked={checked}
                          onChange={() => toggleField(f.key)}
                          className="sr-only"
                        />
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`grid size-7 shrink-0 place-items-center rounded-lg transition-colors ${
                              checked
                                ? "bg-brand-soft text-brand-strong"
                                : "bg-sunken text-ink-3"
                            }`}
                          >
                            <Icon size={13.5} aria-hidden />
                          </span>
                          <span className="min-w-0">
                            <span className="flex items-center gap-1.5">
                              <span
                                className={`truncate text-xs font-semibold ${
                                  checked ? "text-ink" : "text-ink-2"
                                }`}
                              >
                                {f.label}
                              </span>
                              {f.core && (
                                <span className="rounded bg-sunken px-1 py-0.25 text-[0.58rem] font-semibold uppercase tracking-wider text-ink-3">
                                  Default
                                </span>
                              )}
                            </span>
                            <span className="block truncate text-[0.68rem] text-ink-3">
                              {f.hint}
                            </span>
                          </span>
                        </span>

                        <span
                          aria-hidden
                          className={`grid size-5 shrink-0 place-items-center rounded-md border transition-colors ${
                            checked
                              ? "border-brand bg-brand text-white"
                              : "border-rule bg-canvas text-transparent"
                          }`}
                        >
                          <CheckIcon size={12} strokeWidth={2.8} />
                        </span>
                      </label>
                    );
                  })}
                </div>
                {minFieldNotice && (
                  <p className="mt-2 text-xs font-medium text-coconut-ink" role="status">
                    Keep at least one detail selected so the popup is never blank.
                  </p>
                )}
              </div>

              {/* Live Visual Card Preview */}
              <div className="flex flex-col gap-2.5 rounded-xl border border-rule/90 bg-surface/75 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[0.68rem] font-bold uppercase tracking-wider text-ink-3">
                    Live card preview
                  </span>
                  <div className="inline-flex rounded-lg border border-rule bg-canvas p-0.5 text-[0.68rem] font-semibold">
                    <button
                      type="button"
                      onClick={() => setPreviewSample("retail")}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition-colors ${
                        previewSample === "retail"
                          ? "bg-surface text-ink shadow-2xs"
                          : "text-ink-3 hover:text-ink"
                      }`}
                    >
                      <Store size={10.5} aria-hidden />
                      Retail
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewSample("dealer")}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition-colors ${
                        previewSample === "dealer"
                          ? "bg-surface text-ink shadow-2xs"
                          : "text-ink-3 hover:text-ink"
                      }`}
                    >
                      <Truck size={10.5} aria-hidden />
                      Wholesale
                    </button>
                  </div>
                </div>

                <div className="flex justify-center py-1">
                  <LiveSalePreviewCard item={sampleSale} fields={fields} />
                </div>

                <p className="text-[0.68rem] leading-snug text-ink-3">
                  Hidden-figures privacy mode (<kbd className="rounded border border-rule bg-canvas px-1 font-mono text-[0.64rem]">Ctrl+Shift+H</kbd>) automatically masks monetary values.
                </p>
              </div>
            </div>
          </div>

          {/* Polling & Audience */}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className={labelCls}>
              Check for new sales
              <select
                name="intervalSeconds"
                value={intervalSeconds}
                onChange={(e) => setIntervalSeconds(Number(e.target.value))}
                className="field-input md:w-full"
              >
                {LIVE_SALES_INTERVAL_OPTIONS.map(([v, text]) => (
                  <option key={v} value={v}>
                    {text}
                  </option>
                ))}
              </select>
              <span className={hintCls}>
                Continues watching in the background so Windows notifications arrive while minimized.
              </span>
            </label>

            <label className={labelCls}>
              Shown to
              <select name="audience" defaultValue={initial.audience} className="field-input md:w-full">
                <option value="everyone">Everyone allowed to open Sales</option>
                <option value="admins">Administrators only</option>
              </select>
              <span className={hintCls}>
                Applies to open browser tabs and Windows desktop notifications.
              </span>
            </label>
          </div>

          {/* Smart Filtering & High-Value VIP Alert */}
          <div className="grid gap-4 border-t border-rule pt-4 md:grid-cols-3">
            <label className={labelCls}>
              Sales channel filter
              <select
                name="channelFilter"
                defaultValue={initial.channelFilter}
                className="field-input md:w-full"
              >
                <option value="all">All sales (Dealers + Counter)</option>
                <option value="dealer">Wholesale dealers only</option>
                <option value="counter">Retail counter only</option>
              </select>
              <span className={hintCls}>Focus popups on wholesale bills or watch every counter.</span>
            </label>

            <label className={labelCls}>
              Minimum bill amount (LKR)
              <input
                name="minAmount"
                type="number"
                min={0}
                step={500}
                defaultValue={initial.minAmount}
                placeholder="0"
                className="field-input md:w-full"
              />
              <span className={hintCls}>
                0 = show every bill. Set e.g. 25,000 to skip small cash slips.
              </span>
            </label>

            <label className={labelCls}>
              High-value VIP highlight (LKR)
              <input
                name="highValueThreshold"
                type="number"
                min={0}
                step={5000}
                defaultValue={initial.highValueThreshold}
                placeholder="100000"
                className="field-input md:w-full"
              />
              <span className={hintCls}>
                Bills ≥ this amount show a gold VIP badge (0 = off).
              </span>
            </label>
          </div>

          {/* Quiet Hours for Chime */}
          <div className="rounded-xl border border-rule bg-canvas/70 p-3.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <Check
                  name="quietHoursEnabled"
                  value="on"
                  defaultChecked={initial.quietHoursEnabled}
                >
                  <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                    <Moon size={13} className="text-ink-3" aria-hidden /> Mute chimes during quiet hours
                  </span>
                </Check>
                <p className="ml-7 mt-0.5 text-xs text-ink-3">
                  Silences notification audio outside shop hours (Asia/Colombo) while visual popups still appear silently.
                </p>
              </div>
              <div className="ml-7 flex shrink-0 items-center gap-2 sm:ml-0">
                <input
                  type="time"
                  name="quietFrom"
                  aria-label="Quiet hours start"
                  defaultValue={initial.quietFrom}
                  className="field-input w-28"
                />
                <span className="text-xs text-ink-3">to</span>
                <input
                  type="time"
                  name="quietTo"
                  aria-label="Quiet hours end"
                  defaultValue={initial.quietTo}
                  className="field-input w-28"
                />
              </div>
            </div>
          </div>
        </ActionForm>

        {/* Permission & Interactive Test Scenarios */}
        <div className="flex flex-col gap-3 border-t border-rule pt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-ink-3">
              Grant browser permission once on this device to receive Windows notifications when minimized (requires HTTPS or localhost, and at least one open tab/PWA window).
            </p>
            <DesktopNotificationPermissionButton />
          </div>
          <div className="flex flex-col gap-2 rounded-xl border border-rule bg-canvas/60 p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs font-medium text-ink-2">
              Test live corner popups with your selected details:
            </p>
            <LiveSalePreviewButton fields={fields} />
          </div>
        </div>
      </div>
    </Panel>
  );
}
