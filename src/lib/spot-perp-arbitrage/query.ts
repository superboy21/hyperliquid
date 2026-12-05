import { applySpotQuoteFilter, DEFAULT_SPOT_QUOTE_FILTER, type SpotQuoteFilter } from "./market";
import { marketId, type ArbitrageMarket } from "./model";
import { isBinanceCoinmPerpSymbol } from "../binance-coinm-symbol";

export type ParsedArbitrageQuery =
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "normal"; term: string }
  | { kind: "combo"; mode: "spread" | "ratio"; firstTerm: string; secondTerm: string };

const OKX_CONTRACT_ID = /^[a-z0-9]+-(?:usdt?-swap|usd_um_xperp-\d{6})$/i;

export function parseArbitrageQuery(input: string): ParsedArbitrageQuery {
  const value = input.trim();
  if (!value) return { kind: "empty" };

  // A full OKX contract ID is a single search term, not a spread expression.
  if (OKX_CONTRACT_ID.test(value)) {
    return { kind: "normal", term: value.toLowerCase() };
  }

  const operators = [...value].filter((character) => character === "-" || character === "/");
  if (operators.length === 0) return { kind: "normal", term: value.toLowerCase() };
  if (operators.length !== 1) return { kind: "invalid" };

  const operator = operators[0];
  const index = value.indexOf(operator);
  const firstTerm = value.slice(0, index).trim().toLowerCase();
  const secondTerm = value.slice(index + 1).trim().toLowerCase();
  if (!firstTerm || !secondTerm) return { kind: "invalid" };
  return {
    kind: "combo",
    mode: operator === "-" ? "spread" : "ratio",
    firstTerm,
    secondTerm,
  };
}

function identifiers(market: ArbitrageMarket): string[] {
  if (market.kind === "perp") {
    const source = market.source;
    return [source.symbol, source.displaySymbol ?? "", source.rawSymbol ?? "", source.marketId?.toString() ?? ""];
  }
  const source = market.source;
  return [
    source.pair,
    source.baseAsset,
    source.quoteAsset,
    source.rawSymbol,
    source.marketKey,
    source.marketId?.toString() ?? "",
  ];
}

export function marketMatches(market: ArbitrageMarket, term: string): boolean {
  const needle = term.trim().toLowerCase();
  if (OKX_CONTRACT_ID.test(needle)) {
    return market.kind === "perp" && market.source.exchange === "OKX"
      && market.source.rawSymbol?.toLowerCase() === needle;
  }
  if (isBinanceCoinmPerpSymbol(needle)) {
    return market.kind === "perp" && market.source.exchange === "Binance"
      && market.source.rawSymbol?.toLowerCase() === needle;
  }
  return needle.length > 0 && identifiers(market).some((value) => value.toLowerCase().includes(needle));
}

export type MarketKindFilter = "all" | "spot" | "perp";

/** The exchanges shared by spot and perp universes. */
export type ArbitrageExchange = "Hyperliquid" | "Gate.io" | "Binance" | "Lighter" | "OKX" | "Bitget" | "Bybit" | "Kraken" | "Aster";

const EMPTY_SELECTED_EXCHANGES: ReadonlySet<ArbitrageExchange> = new Set();

export interface MarketSearchResult {
  query: ParsedArbitrageQuery;
  markets: ArbitrageMarket[];
}

export function searchArbitrageMarkets(
  markets: readonly ArbitrageMarket[],
  input: string,
  quote: SpotQuoteFilter = DEFAULT_SPOT_QUOTE_FILTER,
  kind: MarketKindFilter = "all",
  selectedExchanges: ReadonlySet<ArbitrageExchange> = EMPTY_SELECTED_EXCHANGES,
): MarketSearchResult {
  const query = parseArbitrageQuery(input);
  if (query.kind === "empty" || query.kind === "invalid") return { query, markets: [] };
  const eligible = applySpotQuoteFilter(markets, quote).filter(
    (market) => (
      (kind === "all" || market.kind === kind)
      && (selectedExchanges.size === 0 || selectedExchanges.has(market.source.exchange))
    ),
  );
  if (query.kind === "normal") {
    return { query, markets: eligible.filter((market) => marketMatches(market, query.term)) };
  }

  const result: ArbitrageMarket[] = [];
  const seen = new Set<string>();
  for (const term of [query.firstTerm, query.secondTerm]) {
    for (const market of eligible) {
      const id = marketId(market);
      if (marketMatches(market, term) && !seen.has(id)) {
        seen.add(id);
        result.push(market);
      }
    }
  }
  return { query, markets: result };
}
