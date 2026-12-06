/**
 * Chart colours, validated with the dataviz palette checker against the white card surface (#ffffff):
 * counter/dealer pass lightness band, chroma floor, CVD separation (ΔE 8.9) and 3:1 contrast.
 * Returns are context, so they stay grey; `muted` is the de-emphasis grey for "the rest" in emphasis charts.
 * Plain module (no "use client") so server pages and client charts read the same values.
 */
export const SERIES = { counter: "#0f7a4c", dealer: "#d9740e", returns: "#b8c2bb", muted: "#d3dbd5" } as const;

/** Debt age bands, light to dark: one orange ramp, validated as ordinal (monotone lightness, light end clears 2:1). */
export const AGE_RAMP = ["#eda65c", "#d9770f", "#a85a09", "#6f3a04"] as const;
