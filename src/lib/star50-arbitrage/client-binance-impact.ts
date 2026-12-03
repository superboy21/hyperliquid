// ==================== Client-side Binance Impact lane ====================
// Binance fapi rejects the deployment host (HTTP 451) but allows browser
// requests. The /api/star50-arbitrage/impact route therefore omits Binance and
// the browser fills that key in directly, then merges the result.

import { binanceFetch } from "../adapters/binance";
import { impactFromBook, parseImpactBook } from "./impact";
import type { Star50Impact, Star50ImpactResult } from "./types";

export const BINANCE_IMPACT_KEY = "binance:KSTRUSDT";

/** Fetch the Binance KSTRUSDT depth in the browser and reduce it to an impact spread. */
export async function loadClientBinanceImpact(notional: number, signal?: AbortSignal): Promise<Star50ImpactResult> {
  try {
    const response = await binanceFetch("depth", "symbol=KSTRUSDT&limit=100", { signal });
    if (!response.ok) return null;
    return impactFromBook(parseImpactBook("binance", await response.json()), notional);
  } catch {
    return null;
  }
}

/** Merge the browser-fetched Binance key into the server impact map. */
export function mergeClientBinanceImpact(server: Star50Impact, result: Star50ImpactResult): Star50Impact {
  return { ...server, [BINANCE_IMPACT_KEY]: result };
}
