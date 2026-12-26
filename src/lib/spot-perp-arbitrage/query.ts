import { applySpotQuoteFilter, DEFAULT_SPOT_QUOTE_FILTER, type SpotQuoteFilter } from "./market";
import { marketId, type ArbitrageMarket } from "./model";
import { isBinanceCoinmPerpSymbol } from "../binance-coinm-symbol";
import { getBitgetPerpCategory } from "../bitget-perp-category";
import { getBybitPerpCategory, isBybitUsdcPerpSymbol } from "../bybit-perp-category";
import { toBookTarget } from "../order-book/project";

export type ParsedArbitrageQuery =
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "normal"; term: string }
  | { kind: "combo"; mode: "spread" | "ratio"; firstTerm: string; secondTerm: string };

const OKX_CONTRACT_ID = /^[a-z0-9]+-(?:usdt?-swap|usd_um_xperp-\d{6})$/i;
const OMNI_CONTRACT_ID = /^[a-z0-9._-]+-(?:perp|swap)$/i;

export function parseArbitrageQuery(input: string): ParsedArbitrageQuery {
  const value = input.trim();
  if (!value) return { kind: "empty" };

  // A full OKX contract ID is a single search term, not a spread expression.
  if (OKX_CONTRACT_ID.test(value.replace(/^=\s*/, "")) || OMNI_CONTRACT_ID.test(value.replace(/^=\s*/, ""))) {
    return { kind: "normal", term: value.toLowerCase() };
  }

  const operators = [...value].filter((character) => character === "-" || character === "/");
  if (operators.length === 0) {
    if (value.startsWith("=") && !value.slice(1).trim()) return { kind: "invalid" };
    return { kind: "normal", term: value.toLowerCase() };
  }
  if (operators.length !== 1) return { kind: "invalid" };

  const operator = operators[0];
  const index = value.indexOf(operator);
  const firstTerm = value.slice(0, index).trim().toLowerCase();
  const secondTerm = value.slice(index + 1).trim().toLowerCase();
  if (!firstTerm || !secondTerm || [firstTerm, secondTerm].some(
    (term) => term.startsWith("=") && !term.slice(1).trim(),
  )) return { kind: "invalid" };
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
  if (needle.startsWith("=")) {
    const exact = needle.slice(1).trim();
    if (!exact) return false;
    const values = market.kind === "perp"
      ? [
        market.source.symbol, market.source.displaySymbol, market.source.rawSymbol, market.source.marketId?.toString(),
        // Book projection removes HIP-3 namespaces for units; they are part of
        // search identity and must not become an unqualified exact base.
        market.source.exchange === "Hyperliquid" ? undefined : toBookTarget(market)?.baseAsset,
      ]
      : [market.source.baseAsset, market.source.pair, market.source.rawSymbol, market.source.marketKey, market.source.marketId?.toString()];
    return values.some((value) => value?.toLowerCase() === exact);
  }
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
export type ArbitrageExchange = import("../spot-search").SpotExchangeName;

const EMPTY_SELECTED_EXCHANGES: ReadonlySet<ArbitrageExchange> = new Set();

export interface MarketSearchResult {
  query: ParsedArbitrageQuery;
  markets: ArbitrageMarket[];
}

export const PERP_SETTLEMENT_FILTERS = ["USDT", "USD", "USD1", "coin-m"] as const;
export type PerpSettlementFilter = (typeof PERP_SETTLEMENT_FILTERS)[number];

/** Search filter buckets, not literal settlement assets: USD groups USD/USDC perps and OKX UM X. */
function perpSettlement(market: Extract<ArbitrageMarket, { kind: "perp" }>): PerpSettlementFilter | null {
  const { exchange, rawSymbol } = market.source;
  const id = rawSymbol?.toUpperCase() ?? "";
  if (exchange === "Variational Omni") return "USD";
  if (exchange === "OKX") {
    if (/^[A-Z0-9]+-USD-SWAP$/.test(id)) return "coin-m";
    if (/^[A-Z0-9]+-USD_UM_XPERP-\d{6}$/.test(id)) return "USD";
    if (/^[A-Z0-9]+-USDT-SWAP$/.test(id)) return "USDT";
    return null;
  }
  if (exchange === "Binance" && isBinanceCoinmPerpSymbol(id)) return "coin-m";
  if (exchange === "Kraken") return /^PF_[A-Z0-9]+USD$/.test(id) ? "USD" : null;
  if (exchange === "Hyperliquid") {
    // Supported HIP-3 dexes use USDC; unknown dexes may use other collateral.
    return id && (!id.includes(":") || /^(XYZ|PARA|IO|MKTS):.+$/.test(id)) ? "USD" : null;
  }
  if (exchange === "Lighter") return "USD";
  if (exchange === "Bitget") {
    const category = getBitgetPerpCategory(id);
    return category === "COIN-FUTURES" ? "coin-m" : category === "USDC-FUTURES" ? "USD" : "USDT";
  }
  if (exchange === "Bybit") {
    if (getBybitPerpCategory(id) === "inverse") return "coin-m";
    return isBybitUsdcPerpSymbol(id) ? "USD" : "USDT";
  }
  if (exchange === "Gate.io") return "USDT";
  if (exchange === "Binance" || exchange === "Aster") {
    for (const quote of ["USDT", "USDC", "USD1"] as const) {
      if (id.endsWith(quote) && id.length > quote.length) return quote === "USDC" ? "USD" : quote;
    }
  }
  return null;
}

export function searchArbitrageMarkets(
  markets: readonly ArbitrageMarket[],
  input: string,
  quote: readonly SpotQuoteFilter[] | SpotQuoteFilter | "all" = [DEFAULT_SPOT_QUOTE_FILTER],
  kind: MarketKindFilter = "all",
  selectedExchanges: ReadonlySet<ArbitrageExchange> = EMPTY_SELECTED_EXCHANGES,
  perpSettlements: readonly PerpSettlementFilter[] = PERP_SETTLEMENT_FILTERS,
): MarketSearchResult {
  const query = parseArbitrageQuery(input);
  if (query.kind === "empty" || query.kind === "invalid") return { query, markets: [] };
  // Full selection preserves the unfiltered universe, including uncategorized perps.
  const allPerpSettlements = PERP_SETTLEMENT_FILTERS.every((value) => perpSettlements.includes(value));
  const eligible = applySpotQuoteFilter(markets, quote).filter((market) => {
    if (kind === "spot" && market.kind !== "spot") return false;
    if (kind === "perp" && market.kind !== "perp") return false;
    if (selectedExchanges.size > 0 && !selectedExchanges.has(market.source.exchange)) return false;
    if (market.kind === "spot" || allPerpSettlements) return true;
    const settlement = perpSettlement(market);
    return settlement !== null && perpSettlements.includes(settlement);
  });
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
