import type { SearchExchangeRate } from "../search";
import { isBinanceCoinmPerpSymbol } from "../binance-coinm-symbol";
import type { ArbitrageMarket } from "./model";

export const SPOT_QUOTE_FILTERS = ["USDT", "USDC", "U", "USD1", "USD"] as const;
export type SpotQuoteFilter = (typeof SPOT_QUOTE_FILTERS)[number];
export const DEFAULT_SPOT_QUOTE_FILTER: SpotQuoteFilter = "USDT";

/** Quote selection deliberately leaves every perp row untouched. */
export function applySpotQuoteFilter(
  markets: readonly ArbitrageMarket[],
  quotes: readonly SpotQuoteFilter[] | SpotQuoteFilter | "all" = [DEFAULT_SPOT_QUOTE_FILTER],
): ArbitrageMarket[] {
  // Preserve the legacy scalar "all" for existing callers, without exposing it as an option.
  if (quotes === "all") return [...markets];
  const selected: readonly string[] = typeof quotes === "string" ? [quotes] : quotes;
  // The previous "all" also included venue-specific quotes outside the five controls.
  if (SPOT_QUOTE_FILTERS.every((quote) => selected.includes(quote))) return [...markets];
  return markets.filter((market) => market.kind === "perp" || selected.includes(market.source.quoteAsset.toUpperCase()));
}

export type BinanceOpenInterestHydration = ReadonlyMap<
  string,
  { openInterest: number; notionalValue: number }
>;

/** Select only unresolved Binance perps from the already-matched result set. */
export function selectPendingBinanceOpenInterestTargets(
  matchedMarkets: readonly ArbitrageMarket[],
): SearchExchangeRate[] {
  return matchedMarkets.flatMap((market) => (
    market.kind === "perp" && market.source.exchange === "Binance" && !market.source.oiLoaded
      ? [market.source]
      : []
  ));
}

/** Unresolved Aster perps from the matched set; Aster's bulk feeds omit OI. */
export function selectPendingAsterOpenInterestTargets(
  matchedMarkets: readonly ArbitrageMarket[],
): SearchExchangeRate[] {
  return matchedMarkets.flatMap((market) => (
    market.kind === "perp" && market.source.exchange === "Aster" && !market.source.oiLoaded && market.source.rawSymbol
      ? [market.source]
      : []
  ));
}

/** Aster hydration is keyed by contract rawSymbol. */
export function applyAsterOpenInterestHydration(
  universe: ArbitrageMarket[],
  hydration: BinanceOpenInterestHydration,
): ArbitrageMarket[] {
  if (hydration.size === 0) return universe;
  let changed = false;
  const next = universe.map((market) => {
    if (market.kind !== "perp" || market.source.exchange !== "Aster" || market.source.oiLoaded || !market.source.rawSymbol) {
      return market;
    }
    const hydrated = hydration.get(market.source.rawSymbol);
    if (!hydrated) return market;
    changed = true;
    return { ...market, source: { ...market.source, ...hydrated, oiLoaded: true } };
  });
  return changed ? next : universe;
}

/** Apply successful symbol entries without changing market wrappers or unrelated source objects. */
export function applyBinanceOpenInterestHydration(
  universe: ArbitrageMarket[],
  hydration: BinanceOpenInterestHydration,
): ArbitrageMarket[] {
  if (hydration.size === 0) return universe;
  let changed = false;
  const next = universe.map((market) => {
    if (market.kind !== "perp" || market.source.exchange !== "Binance" || market.source.oiLoaded) {
      return market;
    }
    const key = isBinanceCoinmPerpSymbol(market.source.rawSymbol) ? market.source.rawSymbol : market.source.symbol;
    const hydrated = hydration.get(key);
    if (!hydrated) return market;
    changed = true;
    return {
      ...market,
      source: {
        ...market.source,
        openInterest: hydrated.openInterest,
        notionalValue: hydrated.notionalValue,
        oiLoaded: true,
      },
    };
  });
  return changed ? next : universe;
}
