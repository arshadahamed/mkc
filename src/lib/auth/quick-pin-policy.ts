/**
 * 4-digit Quick PIN security rules & unbiased CSPRNG keypad shuffling.
 * Pure module (safe to import in both server actions and client components).
 */

export const QUICK_PIN_LENGTH = 4;
export const QUICK_PIN_MAX_ATTEMPTS = 5;
export const QUICK_PIN_FULL_LOGIN_MAX_DAYS = 30;
export const QUICK_PIN_IDLE_MINUTES = 15;
export const QUICK_PIN_STEP_UP_MINUTES = 10;
export const STEP_UP_ERROR_CODE = "STEP_UP_REQUIRED";

const WRAP_SEQUENCES = new Set(["7890", "8901", "9012", "0987", "1098", "2109"]);

/**
 * Validates a 4-digit Quick PIN candidate.
 * Returns a human-readable error string if invalid/weak, or `null` when strong enough.
 *
 * Blocks:
 * - Non-4-digit strings
 * - All one digit (`0000`, `1111`, ..., `9999`)
 * - Ascending or descending sequences (`0123`, `1234`..`6789`, `9876`..`3210`, plus wrap-around `7890` etc.)
 */
export function quickPinProblem(pin: string): string | null {
  if (typeof pin !== "string" || !/^\d{4}$/.test(pin)) {
    return "Enter a 4-digit PIN using digits 0–9.";
  }

  const d0 = pin.charCodeAt(0) - 48;
  const d1 = pin.charCodeAt(1) - 48;
  const d2 = pin.charCodeAt(2) - 48;
  const d3 = pin.charCodeAt(3) - 48;

  if (d0 === d1 && d1 === d2 && d2 === d3) {
    return "Choose a stronger PIN — all four digits cannot be the same (like 0000 or 1111).";
  }

  const step1 = d1 - d0;
  const step2 = d2 - d1;
  const step3 = d3 - d2;
  if ((step1 === 1 && step2 === 1 && step3 === 1) || (step1 === -1 && step2 === -1 && step3 === -1) || WRAP_SEQUENCES.has(pin)) {
    return "Choose a stronger PIN — consecutive sequences (like 1234, 4321, 0123 or 9876) are not allowed.";
  }

  return null;
}

/**
 * Returns an unbiased random integer in `[0, maxExclusive)` using `crypto.getRandomValues`
 * with rejection sampling so modulo bias cannot skew digit positions.
 */
function secureRandomIndex(maxExclusive: number, getRandomValues?: (arr: Uint32Array) => Uint32Array): number {
  if (maxExclusive <= 1) return 0;
  const fill =
    getRandomValues ??
    ((arr: Uint32Array) => {
      if (typeof globalThis.crypto?.getRandomValues !== "function") {
        throw new Error("Secure random generator (crypto.getRandomValues) is unavailable.");
      }
      return globalThis.crypto.getRandomValues(arr);
    });
  const buf = new Uint32Array(1);
  const limit = 0x1_0000_0000 - (0x1_0000_0000 % maxExclusive);
  let value = 0;
  do {
    fill(buf);
    value = buf[0]!;
  } while (value >= limit);
  return value % maxExclusive;
}

/**
 * Shuffles digits `0–9` with `crypto.getRandomValues` + Fisher–Yates.
 * Called every time the Quick PIN keypad opens and after every wrong attempt.
 */
export function shuffleKeypadDigits(getRandomValues?: (arr: Uint32Array) => Uint32Array): number[] {
  const digits = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  for (let i = digits.length - 1; i > 0; i--) {
    const j = secureRandomIndex(i + 1, getRandomValues);
    const tmp = digits[i]!;
    digits[i] = digits[j]!;
    digits[j] = tmp;
  }
  return digits;
}
