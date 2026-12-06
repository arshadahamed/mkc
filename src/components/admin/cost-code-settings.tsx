"use client";

import { useState } from "react";
import { AlertTriangle, Fingerprint, KeyRound, Sparkles } from "lucide-react";
import { ActionForm } from "@/components/forms";
import { HoldToRevealCost } from "@/components/hold-to-reveal-cost";
import { saveCostCodeAction } from "@/lib/admin-actions";
import {
  COST_CODE_PRESETS,
  duplicateCostCodeSymbols,
  encodeCostCode,
  type CostCodeDigits,
  type CostCodeSettings,
  type CostIdleDisplay,
  type CostRevealMode,
  type CostViewerAccess,
} from "@/lib/cost-code";
import { money } from "@/lib/format";

const SAMPLES = [450, 1280, 19650, 3425.5];

export function CostCodeSettingsCard({ initial }: { initial: CostCodeSettings }) {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [digits, setDigits] = useState<CostCodeDigits>([...initial.digits] as CostCodeDigits);
  const [idleDisplay, setIdleDisplay] = useState<CostIdleDisplay>(initial.idleDisplay);
  const [revealMode, setRevealMode] = useState<CostRevealMode>(initial.revealMode);
  const [allowViewers, setAllowViewers] = useState<CostViewerAccess>(initial.allowViewers);
  const [quickWord, setQuickWord] = useState("");
  const [samplePrice, setSamplePrice] = useState(1450);

  const duplicates = duplicateCostCodeSymbols(digits);
  const dupSet = new Set(duplicates.flatMap((d) => d.digits));

  function setDigit(idx: number, raw: string) {
    const clean = raw.toUpperCase().replace(/\s+/g, "").slice(0, 3);
    setDigits((prev) => {
      const next = [...prev] as CostCodeDigits;
      next[idx] = clean;
      return next;
    });
  }

  /** Applies a 10-character keyword mapped to digits 1..9 then 0 (standard trade cipher order). */
  function applyKeyword(word: string) {
    const letters = word
      .toUpperCase()
      .replace(/[^A-Z0-9@#$%&*?!]/g, "")
      .slice(0, 10);
    setQuickWord(letters);
    if (letters.length === 10) {
      const next = [...digits] as CostCodeDigits;
      for (let i = 0; i < 9; i++) next[i + 1] = letters[i]!;
      next[0] = letters[9]!;
      setDigits(next);
    }
  }

  const encodedSample = encodeCostCode(samplePrice, digits);
  const previewCode = enabled && (revealMode === "both" || revealMode === "code" || idleDisplay === "code") ? encodedSample : null;
  const previewPrice = !enabled || revealMode === "both" || revealMode === "price" ? samplePrice : null;

  return (
    <section className="rounded-2xl border border-rule bg-surface shadow-xs overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule bg-canvas/70 px-4 py-3.5 sm:px-5">
        <div className="flex items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-strong">
            <KeyRound size={18} aria-hidden />
          </span>
          <div>
            <h3 className="font-display text-base font-semibold leading-tight text-ink">
              Secret Cost Code (0–9) &amp; Hold-to-Reveal
            </h3>
            <p className="mt-0.5 text-xs text-ink-3">
              Map digits 0–9 to your shop&rsquo;s secret letters so staff can check cost / purchase prices at the counter by pressing and holding.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/25 bg-brand-soft px-2.5 py-0.5 text-[0.7rem] font-semibold text-brand-strong">
          <Fingerprint size={12} aria-hidden />
          Press &amp; hold protection
        </span>
      </div>

      <ActionForm action={saveCostCodeAction} submit="Save cost code (0–9)" className="flex flex-col gap-5 p-4 sm:p-5">
        {/* Master Enable Toggle */}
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
              <KeyRound size={16} aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-ink">Enable 0–9 Cost Code cipher</span>
              <span className="mt-0.5 block text-xs text-ink-3">
                Encodes purchase prices into your 0–9 letters across the Quick Product Lookup modal and Price list.
              </span>
            </span>
          </span>
          <span className="dev-switch-track" aria-hidden>
            <span className="dev-switch-thumb" />
          </span>
        </label>

        {/* Quick 10-Letter Word & Presets */}
        <div className="rounded-xl border border-rule/80 bg-canvas/75 p-3.5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <label className="flex flex-1 flex-col gap-1 text-xs font-medium text-ink-3">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles size={12} className="text-brand" aria-hidden />
                Quick fill with a 10-letter code word (maps 1–9, then 0)
              </span>
              <input
                type="text"
                value={quickWord}
                onChange={(e) => applyKeyword(e.target.value)}
                maxLength={10}
                placeholder="Type any 10 unique letters, e.g. BLACKHORSE"
                className="field-input font-mono uppercase tracking-[0.14em] md:w-full"
              />
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {COST_CODE_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => {
                    setQuickWord(p.word);
                    setDigits([...p.digits] as CostCodeDigits);
                  }}
                  className="inline-flex h-8 items-center rounded-lg border border-rule bg-surface px-2.5 font-mono text-[0.7rem] font-semibold tracking-wider text-ink-2 transition-colors hover:border-brand hover:bg-brand-soft/60 hover:text-brand-strong"
                >
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 10 Tactile Digit Keycaps (0–9) */}
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-ink-3">
              Digit mapping (0 through 9)
            </span>
            <span className="text-[0.72rem] text-ink-3">Each digit maps to 1–3 uppercase characters</span>
          </div>

          <div className="grid grid-cols-5 gap-2 sm:grid-cols-10">
            {digits.map((val, digitIdx) => {
              const isDup = dupSet.has(digitIdx);
              return (
                <label
                  key={digitIdx}
                  className={`flex flex-col items-center gap-1.5 rounded-xl border p-2 transition-colors ${
                    isDup
                      ? "border-danger/60 bg-danger-soft/45"
                      : "border-rule bg-canvas/85 focus-within:border-brand focus-within:bg-brand-soft/30"
                  }`}
                >
                  <span className="tnum text-[0.72rem] font-bold text-ink-3">{digitIdx}</span>
                  <input
                    name={`d${digitIdx}`}
                    value={val}
                    onChange={(e) => setDigit(digitIdx, e.target.value)}
                    maxLength={3}
                    required={enabled}
                    aria-label={`Code letter for digit ${digitIdx}`}
                    className="h-9 w-full rounded-lg border border-rule bg-surface text-center font-mono text-sm font-bold uppercase tracking-wider text-ink focus:border-brand focus:outline-none"
                  />
                </label>
              );
            })}
          </div>

          {duplicates.length > 0 && (
            <p className="mt-2 flex items-center gap-1.5 rounded-lg border border-danger/30 bg-danger-soft/60 px-3 py-2 text-xs font-medium text-danger">
              <AlertTriangle size={14} className="shrink-0" aria-hidden />
              <span>
                Duplicate code symbol{duplicates.length === 1 ? "" : "s"}:{" "}
                {duplicates.map((d) => `"${d.symbol}" on digits ${d.digits.join(" & ")}`).join("; ")}. Use unique letters so prices decode clearly.
              </span>
            </p>
          )}
        </div>

        {/* Hold-to-Reveal Display & Viewer Policy */}
        <div className="grid gap-3 md:grid-cols-3">
          <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-3">
            Before holding (default)
            <select
              name="idleDisplay"
              value={idleDisplay}
              onChange={(e) => setIdleDisplay(e.target.value as CostIdleDisplay)}
              className="field-input md:w-full"
            >
              <option value="masked">Hidden (&ldquo;Hold for cost&rdquo;)</option>
              <option value="code">Show Cost Code, hold for price</option>
            </select>
            <span className="font-normal text-ink-3">Hidden is safest when customers look at the screen.</span>
          </label>

          <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-3">
            When user holds &amp; presses
            <select
              name="revealMode"
              value={revealMode}
              onChange={(e) => setRevealMode(e.target.value as CostRevealMode)}
              className="field-input md:w-full"
            >
              <option value="both">Reveal Cost Code + Purchase Price</option>
              <option value="code">Reveal Cost Code only</option>
              <option value="price">Reveal Purchase Price only</option>
            </select>
            <span className="font-normal text-ink-3">Releasing immediately hides the value again.</span>
          </label>

          <label className="flex flex-col gap-1.5 text-xs font-medium text-ink-3">
            Viewer access (non-admins)
            <select
              name="allowViewers"
              value={allowViewers}
              onChange={(e) => setAllowViewers(e.target.value as CostViewerAccess)}
              className="field-input md:w-full"
            >
              <option value="code">Viewers can hold-reveal Cost Code only</option>
              <option value="none">Administrators only</option>
              <option value="both">Viewers can hold-reveal Code &amp; Price</option>
            </select>
            <span className="font-normal text-ink-3">Administrators always follow the reveal mode above.</span>
          </label>
        </div>

        {/* Live Interactive Test Bench */}
        <div className="rounded-xl border border-brand/25 bg-gradient-to-br from-brand-soft/35 via-canvas to-surface p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-brand-strong">Live preview &amp; hold test</div>
              <p className="mt-0.5 text-xs text-ink-2">
                Press and hold the pill on the right to test how cost code and purchase price reveal.
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
                {SAMPLES.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setSamplePrice(amt)}
                    className={`tnum inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[0.72rem] transition-colors ${
                      samplePrice === amt
                        ? "border-brand bg-brand-soft font-semibold text-brand-strong"
                        : "border-rule bg-surface text-ink-2 hover:border-brand/50"
                    }`}
                  >
                    <span>{money(amt)}</span>
                    <span className="font-mono font-bold text-brand-strong">→ {encodeCostCode(amt, digits)}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
              <span className="text-[0.68rem] font-semibold uppercase tracking-wider text-ink-3">Try pressing &amp; holding</span>
              <HoldToRevealCost
                costCode={previewCode}
                purchasePrice={previewPrice}
                compareRate={samplePrice * 1.28}
                idleDisplay={enabled ? idleDisplay : "masked"}
              />
            </div>
          </div>
        </div>
      </ActionForm>
    </section>
  );
}
