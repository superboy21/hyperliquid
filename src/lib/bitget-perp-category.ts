export const BITGET_PERP_CATEGORIES = ["USDT-FUTURES", "USDC-FUTURES", "COIN-FUTURES"] as const;
export type BitgetPerpCategory = (typeof BITGET_PERP_CATEGORIES)[number];

/** Bitget V3 native perpetual IDs; CM delivery contracts use different IDs. */
export function getBitgetPerpCategory(rawSymbol: string): BitgetPerpCategory {
  if (/^[A-Z0-9]+USD_CM$/i.test(rawSymbol)) return "COIN-FUTURES";
  if (/^[A-Z0-9]+PERP$/i.test(rawSymbol)) return "USDC-FUTURES";
  return "USDT-FUTURES";
}
