/**
 * Secret Cost Code (0–9 digit-to-letter cipher) for wholesale & retail counters.
 * Lets staff verify purchase/cost prices at the counter without revealing raw rupee numbers
 * to customers standing nearby.
 */

export const COST_REVEAL_MODES = ["both", "code", "price"] as const;
export type CostRevealMode = (typeof COST_REVEAL_MODES)[number];

export const COST_IDLE_DISPLAY = ["masked", "code"] as const;
export type CostIdleDisplay = (typeof COST_IDLE_DISPLAY)[number];

export const COST_VIEWER_ACCESS = ["none", "code", "both"] as const;
export type CostViewerAccess = (typeof COST_VIEWER_ACCESS)[number];

export type CostCodeDigits = [string, string, string, string, string, string, string, string, string, string];

export interface CostCodeSettings {
  /** Whether the 0–9 cost code cipher is active across the Quick Lookup modal & Price list. */
  enabled: boolean;
  /** Mapping for digits 0 through 9 (index 0 = digit '0', ..., index 9 = digit '9'). */
  digits: CostCodeDigits;
  /** Default display before holding: "masked" hides cost completely; "code" shows cipher letters and hold reveals price. */
  idleDisplay: CostIdleDisplay;
  /** What press-and-hold reveals: both code & price, code only, or purchase price only. */
  revealMode: CostRevealMode;
  /** What non-admin viewers with catalog access may reveal on hold. */
  allowViewers: CostViewerAccess;
}

/** Classic 10-unique-letter shop trade ciphers mapped to digits 1..9 then 0. */
export const COST_CODE_PRESETS: readonly { name: string; word: string; digits: CostCodeDigits }[] = [
  { name: "BLACKHORSE", word: "BLACKHORSE", digits: ["E", "B", "L", "A", "C", "K", "H", "O", "R", "S"] },
  { name: "MASTERKING", word: "MASTERKING", digits: ["G", "M", "A", "S", "T", "E", "R", "K", "I", "N"] },
  { name: "GOLDENSHIP", word: "GOLDENSHIP", digits: ["P", "G", "O", "L", "D", "E", "N", "S", "H", "I"] },
  { name: "PROFITABLE", word: "PROFITABLE", digits: ["E", "P", "R", "O", "F", "I", "T", "A", "B", "L"] },
];

export const DEFAULT_COST_CODE: CostCodeSettings = {
  enabled: true,
  digits: ["E", "B", "L", "A", "C", "K", "H", "O", "R", "S"], // 1=B, 2=L, 3=A, 4=C, 5=K, 6=H, 7=O, 8=R, 9=S, 0=E
  idleDisplay: "masked",
  revealMode: "both",
  allowViewers: "code",
};

/** Normalizes any partial/legacy digits array into a valid 10-slot tuple indexed 0–9. */
export function normalizeCostCodeDigits(raw: unknown): CostCodeDigits {
  const arr = Array.isArray(raw) ? raw : [];
  const out = [...DEFAULT_COST_CODE.digits] as CostCodeDigits;
  for (let i = 0; i < 10; i++) {
    const v = typeof arr[i] === "string" ? arr[i].trim().toUpperCase().replace(/\s+/g, "").slice(0, 3) : "";
    out[i] = v || DEFAULT_COST_CODE.digits[i];
  }
  return out;
}

/**
 * Encodes a numeric cost/purchase price into the shop's 0–9 Cost Code.
 * Example with BLACKHORSE (1=B,2=L,3=A,4=C,5=K,6=H,7=O,8=R,9=S,0=E):
 *   1450    -> "BCKE"
 *   1450.50 -> "BCKE.K"
 */
export function encodeCostCode(amount: number, digits: readonly string[]): string {
  if (!Number.isFinite(amount) || amount <= 0) return "";
  const rounded = Math.round(amount * 100) / 100;
  const hasCents = Math.abs(rounded - Math.round(rounded)) >= 0.005;
  const raw = hasCents ? rounded.toFixed(2).replace(/0+$/, "").replace(/\.$/, "") : String(Math.round(rounded));
  let out = "";
  for (const ch of raw) {
    if (ch >= "0" && ch <= "9") {
      out += digits[Number(ch)] || ch;
    } else if (ch === ".") {
      out += ".";
    }
  }
  return out;
}

/** Finds any duplicate code symbols assigned to more than one digit (returns map of symbol -> digits). */
export function duplicateCostCodeSymbols(digits: readonly string[]): { symbol: string; digits: number[] }[] {
  const seen = new Map<string, number[]>();
  digits.forEach((raw, idx) => {
    const sym = raw.trim().toUpperCase();
    if (!sym) return;
    const list = seen.get(sym);
    if (list) list.push(idx);
    else seen.set(sym, [idx]);
  });
  return [...seen.entries()]
    .filter(([, list]) => list.length > 1)
    .map(([symbol, list]) => ({ symbol, digits: list }));
}

/** Resolves effective cost-reveal permissions for the signed-in user role. */
export function resolveUserCostPolicy(
  settings: CostCodeSettings,
  role: "admin" | "viewer",
): {
  enabled: boolean;
  canRevealCode: boolean;
  canRevealPrice: boolean;
  idleDisplay: CostIdleDisplay;
  revealMode: CostRevealMode;
} {
  const isAdmin = role === "admin";
  if (isAdmin) {
    const canRevealCode = settings.enabled && (settings.revealMode === "both" || settings.revealMode === "code" || settings.idleDisplay === "code");
    const canRevealPrice = !settings.enabled || settings.revealMode === "both" || settings.revealMode === "price";
    return {
      enabled: settings.enabled,
      canRevealCode,
      canRevealPrice,
      idleDisplay: settings.enabled ? settings.idleDisplay : "masked",
      revealMode: settings.enabled ? settings.revealMode : "price",
    };
  }
  // Viewer permissions strictly follow `allowViewers` and require Cost Code feature to be enabled.
  if (!settings.enabled || settings.allowViewers === "none") {
    return { enabled: settings.enabled, canRevealCode: false, canRevealPrice: false, idleDisplay: "masked", revealMode: "code" };
  }
  const canRevealCode = settings.allowViewers === "code" || settings.allowViewers === "both";
  const canRevealPrice = settings.allowViewers === "both" && (settings.revealMode === "both" || settings.revealMode === "price");
  return {
    enabled: true,
    canRevealCode,
    canRevealPrice,
    idleDisplay: canRevealCode ? settings.idleDisplay : "masked",
    revealMode: canRevealPrice ? "both" : "code",
  };
}
