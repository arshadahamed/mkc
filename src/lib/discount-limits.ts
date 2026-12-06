import type { DiscountRule } from "@/lib/store";

/**
 * Discount limits from Settings > Alerts. A rule for one customer overrides the rule for everyone.
 * Returns null when no rule applies.
 */
export function limitFor(rules: DiscountRule[], partyCode: number): number | null {
  const own = rules.find((r) => r.partyCode === partyCode);
  if (own) return own.maxPct;
  const all = rules.find((r) => r.partyCode === null);
  return all ? all.maxPct : null;
}

const pct = (n: number) => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0);

/**
 * The same rules as a SQL expression over a customer-code column, e.g.
 * CASE x.partyCode WHEN 4282 THEN 30 ELSE 25 END. Codes and percentages are numbers checked here,
 * so the text is safe to place in a query. Null when there are no rules at all.
 */
export function limitSql(rules: DiscountRule[], partyColumn: string): string | null {
  const own = rules.filter((r) => r.partyCode !== null && Number.isInteger(r.partyCode));
  const all = rules.find((r) => r.partyCode === null);
  if (!own.length && !all) return null;
  const fallback = all ? String(pct(all.maxPct)) : "NULL";
  if (!own.length) return fallback;
  return `CASE ${partyColumn} ${own.map((r) => `WHEN ${r.partyCode} THEN ${pct(r.maxPct)}`).join(" ")} ELSE ${fallback} END`;
}
