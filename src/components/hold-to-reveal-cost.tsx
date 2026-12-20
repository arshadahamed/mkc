"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Eye, Fingerprint, Lock } from "lucide-react";
import { requestPasswordStepUp } from "@/components/step-up-modal";
import type { CostIdleDisplay } from "@/lib/cost-code";
import { money } from "@/lib/format";

const HOLD_DELAY_MS = 170;

export interface HoldToRevealCostProps {
  /** Pre-encoded 0–9 cost code string (null/undefined if disabled or unavailable). */
  costCode?: string | null;
  /** Exact purchase/cost price in LKR (null/undefined if restricted for this user's role). */
  purchasePrice?: number | null;
  /** Optional selling rate (MRP or customer net rate) to display live margin % while held. */
  compareRate?: number | null;
  /** Display before holding: "masked" hides cost; "code" shows cost code and hold reveals price. */
  idleDisplay?: CostIdleDisplay;
  /** Label shown on the price chip, e.g. "Purchase price" or "Cost". */
  priceLabel?: string;
  /** Compact size for dense tables. */
  compact?: boolean;
  /** True when the user's role can view cost, but they signed in with Quick PIN and must confirm their password first. */
  requiresStepUp?: boolean;
  /** Optional class override. */
  className?: string;
}

/**
 * Tactile press-and-hold reveal button for sensitive purchase/cost prices & 0–9 cost codes.
 * - Requires a deliberate 170ms hold (prevents accidental tap/scroll reveals at the counter).
 * - Reveals ONLY while actively pressed; snaps immediately back to hidden on release, blur, or pointer leave.
 * - Blocks mobile touch callouts & text selection so long-pressing works cleanly on phones/tablets.
 */
export function HoldToRevealCost({
  costCode,
  purchasePrice,
  compareRate,
  idleDisplay = "masked",
  priceLabel = "Cost",
  compact = false,
  requiresStepUp = false,
  className = "",
}: HoldToRevealCostProps) {
  const [phase, setPhase] = useState<"idle" | "charging" | "revealed">("idle");
  const timerRef = useRef<number | null>(null);

  const hasCode = Boolean(costCode && costCode.trim().length > 0);
  const hasPrice = typeof purchasePrice === "number" && Number.isFinite(purchasePrice) && purchasePrice > 0.004;
  const canRevealAnything = hasCode || hasPrice;

  const stop = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setPhase("idle");
  }, []);

  const start = useCallback(() => {
    if (!canRevealAnything) return;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setPhase("charging");
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setPhase("revealed");
    }, HOLD_DELAY_MS);
  }, [canRevealAnything]);

  useEffect(() => {
    const onWindowBlur = () => stop();
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("blur", onWindowBlur);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [stop]);

  if (!canRevealAnything) {
    if (requiresStepUp) {
      return (
        <button
          type="button"
          data-compact={compact ? "true" : undefined}
          onClick={(e) => {
            e.stopPropagation();
            requestPasswordStepUp({
              reason: `Confirm your password to reveal ${priceLabel.toLowerCase()} and margin data.`,
            });
          }}
          aria-label={`Confirm password to reveal ${priceLabel.toLowerCase()}`}
          title="Quick PIN session: confirm password to unlock cost prices for 10 minutes"
          className={`hold-cost-pill cursor-pointer ${className}`}
        >
          <span className="relative z-10 inline-flex items-center gap-1.5 text-coconut-ink">
            <Lock size={compact ? 11 : 12} className="shrink-0" aria-hidden />
            <span className="text-[0.68rem] font-semibold">Password</span>
          </span>
        </button>
      );
    }
    return (
      <span className={`inline-flex items-center gap-1 text-xs text-ink-3/60 ${className}`}>
        <span>—</span>
      </span>
    );
  }

  const marginPct =
    hasPrice && typeof compareRate === "number" && compareRate > 0.004
      ? ((compareRate - purchasePrice!) / compareRate) * 100
      : null;

  const isRevealed = phase === "revealed";
  const isCharging = phase === "charging";

  return (
    <button
      type="button"
      data-phase={phase}
      data-compact={compact ? "true" : undefined}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        e.stopPropagation();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* ignore synthetic events */
        }
        start();
      }}
      onPointerUp={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          try {
            e.currentTarget.releasePointerCapture(e.pointerId);
          } catch {
            /* ignore */
          }
        }
        stop();
      }}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === " " || e.key === "Enter") && !e.repeat) {
          e.preventDefault();
          start();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          stop();
        }
      }}
      onBlur={stop}
      aria-label={`Hold to reveal ${priceLabel.toLowerCase()}`}
      title="Press and hold to reveal cost"
      className={`hold-cost-pill ${className}`}
    >
      <span className="hold-cost-progress" aria-hidden />

      {isRevealed ? (
        <span className="relative z-10 inline-flex flex-wrap items-center gap-1.5">
          <Eye size={compact ? 11.5 : 12.5} className="shrink-0 text-brand-strong dark:text-[#6be2a3]" aria-hidden />
          {hasCode && (
            <span className="hold-cost-code-chip" title="0–9 Cost Code">
              {costCode}
            </span>
          )}
          {hasPrice && (
            <span data-sensitive className="tnum font-display font-bold text-ink">
              {money(purchasePrice!)}
            </span>
          )}
          {marginPct !== null && (
            <span
              data-sensitive
              className={`tnum rounded px-1 py-0.25 text-[0.64rem] font-bold ${
                marginPct < 5
                  ? "bg-danger-soft text-danger"
                  : marginPct < 15
                    ? "bg-coconut-soft text-coconut-ink"
                    : "bg-brand-soft text-brand-strong"
              }`}
              title="Gross margin % against selling rate"
            >
              {marginPct >= 0 ? "+" : ""}
              {marginPct.toFixed(1)}%
            </span>
          )}
        </span>
      ) : (
        <span className="relative z-10 inline-flex items-center gap-1.5">
          {idleDisplay === "code" && hasCode ? (
            <>
              <Fingerprint size={compact ? 12 : 13} className="shrink-0 text-brand" aria-hidden />
              <span className="font-mono font-bold tracking-[0.12em] text-ink">{costCode}</span>
              <span className="text-[0.65rem] font-medium text-ink-3">
                {isCharging ? "…" : hasPrice ? "Hold" : ""}
              </span>
            </>
          ) : (
            <>
              {isCharging ? (
                <Fingerprint size={compact ? 12 : 13} className="shrink-0 text-brand-strong" aria-hidden />
              ) : (
                <Lock size={compact ? 11 : 12} className="shrink-0 opacity-75" aria-hidden />
              )}
              <span className="font-medium">{isCharging ? "Hold…" : "Hold for cost"}</span>
            </>
          )}
        </span>
      )}
    </button>
  );
}
