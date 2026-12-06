import "server-only";
import { getSettings } from "@/lib/store";
import { PRICE_LEVELS } from "@/lib/units";

export type PriceLevels = { [K in keyof typeof PRICE_LEVELS]: { label: string; short: string; help: string } };

/**
 * Price level names with the shop's own names from Settings > Prices & channels laid over the built-in ones.
 * A renamed level uses the new name in tables too (the built-in short form only fits the built-in name).
 */
export async function getPriceLevels(): Promise<PriceLevels> {
  const { priceLabels } = await getSettings();
  const pick = (k: keyof typeof PRICE_LEVELS) => {
    const own = priceLabels[k]?.trim();
    const base = PRICE_LEVELS[k];
    return own ? { label: own, short: own, help: base.help } : { label: base.label, short: base.short, help: base.help };
  };
  return { list: pick("list"), counter: pick("counter"), loose: pick("loose"), purchase: pick("purchase") };
}
