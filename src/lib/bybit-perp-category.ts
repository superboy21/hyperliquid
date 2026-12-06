export type BybitPerpCategory = "linear" | "inverse";

/** Bybit V5 inverse perpetual IDs end in USD; delivery IDs have a date suffix. */
export function getBybitPerpCategory(rawSymbol: string): BybitPerpCategory {
  return /^[A-Z0-9]+USD$/i.test(rawSymbol) ? "inverse" : "linear";
}

/** USDC perpetuals use PERP-suffixed native IDs (e.g. BTCPERP). */
export function isBybitUsdcPerpSymbol(rawSymbol: string): boolean {
  return /^[A-Z0-9]+(?:PERP|USDC)$/i.test(rawSymbol);
}
