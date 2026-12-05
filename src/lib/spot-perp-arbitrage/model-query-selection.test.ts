import { describe, expect, test } from "bun:test";
import { mapOkxSearchRate, type SearchExchangeRate } from "../search";
import type { SpotMarketRow } from "../spot-search";
import type { CanonicalFundingRateRow } from "../types";
import { applySpotQuoteFilter, DEFAULT_SPOT_QUOTE_FILTER, SPOT_QUOTE_FILTERS } from "./market";
import { asPerpMarket, asSpotMarket, marketId, toTableRow } from "./model";
import { parseArbitrageQuery, searchArbitrageMarkets } from "./query";
import { EMPTY_SELECTION, transitionSelection } from "./selection";

function perp(overrides: Partial<SearchExchangeRate> = {}): SearchExchangeRate {
  return {
    exchange: "Binance", exchangeColor: "yellow", symbol: "BTC", rawSymbol: "BTCUSDT",
    fundingRate: 0.0001, markPrice: 100, indexPrice: 99, lastPrice: 100, change24h: 2,
    quoteVolume: 1_000, openInterest: 20, notionalValue: 2_000, fundingInterval: 8,
    assetCategory: "crypto", ...overrides,
  };
}

function spot(overrides: Partial<SpotMarketRow> = {}): SpotMarketRow {
  return {
    exchange: "OKX", exchangeColor: "emerald", pair: "BTC/USDT", baseAsset: "BTC",
    quoteAsset: "USDT", rawSymbol: "BTC-USDT", marketKey: "BTC-USDT", midPrice: 101,
    change24h: 3, quoteVolume: 500, baseVolume: 5, fetchedAt: 1, ...overrides,
  };
}

describe("unified market model", () => {
  test("IDs are kind/exchange/transport qualified and use the accepted perp preference", () => {
    const perpRaw = asPerpMarket(perp({ rawSymbol: "raw", marketId: 7, symbol: "display" }));
    const perpMarketId = asPerpMarket(perp({ rawSymbol: undefined, marketId: 7, symbol: "display" }));
    const perpSymbol = asPerpMarket(perp({ rawSymbol: undefined, marketId: undefined, symbol: "display" }));
    const spotMarket = asSpotMarket(spot({ marketKey: "transport" }));
    expect(marketId(perpRaw)).toBe("perp:Binance:raw");
    expect(marketId(perpMarketId)).toBe("perp:Binance:7");
    expect(marketId(perpSymbol)).toBe("perp:Binance:display");
    expect(marketId(spotMarket)).toBe("spot:OKX:transport");
  });

  test("OKX USDT, CM and separate X expiries can all be searched and selected independently", () => {
    const row: CanonicalFundingRateRow = {
      exchange: "okx", transportMode: "native", symbol: "ETH", rawSymbol: "", marketKey: "",
      fundingRate: 0.0001, fundingIntervalSeconds: 28_800, markPrice: 100, lastPrice: 100,
      change24h: 0, quoteVolume: 100, openInterest: 1, notionalValue: 100, assetCategory: "Crypto",
    };
    const ids = ["ETH-USDT-SWAP", "ETH-USD-SWAP", "ETH-USD_UM_XPERP-310404", "ETH-USD_UM_XPERP-360404"];
    const markets = ids.map((id) => asPerpMarket(mapOkxSearchRate({ ...row, rawSymbol: id, marketKey: id })));
    expect(markets.map((market) => toTableRow(market).pair)).toEqual([
      "ETH", "ETHUSD CM 永续", "ETHUSD UM X 合约 · 2031.04.04", "ETHUSD UM X 合约 · 2036.04.04",
    ]);
    expect(markets.every((market) => market.source.symbol === "ETH")).toBe(true);
    expect(markets.map(marketId)).toEqual(ids.map((id) => `perp:OKX:${id}`));
    expect(searchArbitrageMarkets(markets, "ETH").markets).toEqual(markets);
    expect(searchArbitrageMarkets(markets, "ethusd cm").markets).toEqual([markets[1]!]);
    expect(searchArbitrageMarkets(markets, "ETHUSD UM X 合约").markets).toEqual(markets.slice(2));
    expect(searchArbitrageMarkets(markets, "ETHUSD CM / ETHUSD UM X").markets).toEqual(markets.slice(1));
    for (const market of markets) {
      expect(searchArbitrageMarkets(markets, market.source.rawSymbol!.toLowerCase()).markets).toEqual([market]);
    }
  });

  test("an exact OKX ID does not match a longer coin ending with the same symbol", () => {
    const ondo = asPerpMarket(perp({ exchange: "OKX", symbol: "ONDO", rawSymbol: "ONDO-USD_UM_XPERP-310620" }));
    const o = asPerpMarket(perp({ exchange: "OKX", symbol: "O", rawSymbol: "O-USD_UM_XPERP-310620" }));
    expect(searchArbitrageMarkets([ondo, o], "o-usd_um_xperp-310620").markets).toEqual([o]);
  });

  test("spot table projection populates supported cells and never zero-fills perp-only cells", () => {
    const source = spot();
    const row = toTableRow(asSpotMarket(source), {
      historicalVolatility: 0.4,
      topSpread: 0.001,
      impactSpread: 0.002,
    });
    expect(row.market.source).toBe(source);
    expect([row.exchange, row.pair, row.midpoint, row.change24h, row.quoteTurnover24h]).toEqual([
      "OKX", "BTC/USDT", 101, 3, 500,
    ]);
    expect([row.historicalVolatility, row.topSpread, row.impactSpread]).toEqual([0.4, 0.001, 0.002]);
    expect([
      row.indexPrice, row.premium, row.predictedFundingRate, row.openInterestNotional,
      row.latestSettlementRate, row.averageFundingRate2d, row.averageFundingRate7d,
      row.averageFundingRate30d,
    ]).toEqual(Array(8).fill(null));
  });

  test("progressive perp detail BBO drives midpoint/premium and settlement projections", () => {
    const market = asPerpMarket(perp({
      bestBid: 90,
      bestAsk: 110,
      indexPrice: 100,
      predictedFundingRate: 0.005,
      lastSettlementRate: 0.01,
      avgFundingRate2d: 0.02,
      avgFundingRate7d: 0.03,
      avgFundingRate30d: 0.04,
    }));
    const row = toTableRow(market, {
      bestBid: 100,
      bestAsk: 102,
      lastSettlementRate: 0.11,
      avgFundingRate2d: 0.12,
      avgFundingRate7d: 0.13,
      avgFundingRate30d: 0.14,
    });
    expect(row.midpoint).toBe(101);
    expect(row.premium).toBeCloseTo(0.01);
    expect(row.predictedFundingRate).toBe(0.005);
    expect([
      row.latestSettlementRate, row.averageFundingRate2d, row.averageFundingRate7d,
      row.averageFundingRate30d,
    ]).toEqual([0.11, 0.12, 0.13, 0.14]);
    expect(toTableRow(market, { bestBid: -1, bestAsk: 102 }).midpoint).toBe(100);
    expect(toTableRow(asPerpMarket(perp({ bestBid: undefined, bestAsk: undefined })))).toMatchObject({ midpoint: null, premium: null });
  });

  test("spot detail BBO refreshes midpoint while perp-only detail cells remain null", () => {
    const row = toTableRow(asSpotMarket(spot()), {
      bestBid: 102,
      bestAsk: 104,
      lastSettlementRate: 0.1,
      avgFundingRate2d: 0.2,
    });
    expect(row.midpoint).toBe(103);
    expect(row.latestSettlementRate).toBeNull();
    expect(row.averageFundingRate2d).toBeNull();
  });

  test("quote options/order/default are exact and filtering applies only to spots", () => {
    expect(SPOT_QUOTE_FILTERS).toEqual(["USDT", "USDC", "U", "USD1", "USD", "all"]);
    expect(DEFAULT_SPOT_QUOTE_FILTER).toBe("USDT");
    const markets = [
      asPerpMarket(perp()),
      asSpotMarket(spot()),
      asSpotMarket(spot({ marketKey: "eth-usdc", pair: "ETH/USDC", baseAsset: "ETH", quoteAsset: "USDC" })),
    ];
    expect(applySpotQuoteFilter(markets).map(marketId)).toEqual([marketId(markets[0]), marketId(markets[1])]);
    expect(applySpotQuoteFilter(markets, "USDC").map(marketId)).toEqual([marketId(markets[0]), marketId(markets[2])]);
  });
});

describe("strict query grammar and matching", () => {
  test("parses compact normal/combo cases, including BTC/USDT as ratio", () => {
    expect(parseArbitrageQuery("  ")).toEqual({ kind: "empty" });
    expect(parseArbitrageQuery("BTC")).toEqual({ kind: "normal", term: "btc" });
    expect(parseArbitrageQuery("BTC/USDT")).toEqual({ kind: "combo", mode: "ratio", firstTerm: "btc", secondTerm: "usdt" });
    expect(parseArbitrageQuery("BTC - ETH")).toEqual({ kind: "combo", mode: "spread", firstTerm: "btc", secondTerm: "eth" });
    for (const invalid of ["-BTC", "BTC/", "BTC-ETH/USDT", "BTC--ETH", "/"]) {
      expect(parseArbitrageQuery(invalid)).toEqual({ kind: "invalid" });
    }
  });

  test("normal matching covers display, transport, and market ID but never the exchange name", () => {
    const markets = [
      asPerpMarket(perp({ symbol: "Bitcoin", rawSymbol: "XBTUSDT", marketId: 71 })),
      asSpotMarket(spot({ pair: "WBTC/USDT", rawSymbol: "WBTC-USDT", marketKey: "spot-42", marketId: 42 })),
    ];
    expect(searchArbitrageMarkets(markets, "bitcoin").markets).toEqual([markets[0]]);
    expect(searchArbitrageMarkets(markets, "xbtusdt").markets).toEqual([markets[0]]);
    expect(searchArbitrageMarkets(markets, "spot-42").markets).toEqual([markets[1]]);
    expect(searchArbitrageMarkets(markets, "OKX").markets).toEqual([]);
    expect(searchArbitrageMarkets(markets, "binance").markets).toEqual([]);
    expect(searchArbitrageMarkets(markets, "").markets).toEqual([]);
  });

  test("combo search is a term-ordered, de-duplicated union", () => {
    const both = asSpotMarket(spot({ pair: "BTC/USDT", marketKey: "both" }));
    const btc = asPerpMarket(perp());
    const usdt = asSpotMarket(spot({ pair: "ETH/USDT", baseAsset: "ETH", marketKey: "usdt" }));
    const found = searchArbitrageMarkets([both, btc, usdt], "BTC/USDT").markets;
    expect(found.map(marketId)).toEqual([marketId(both), marketId(btc), marketId(usdt)]);
  });

  test("kind filter narrows results to spot-only or perp-only, defaulting to all", () => {
    const markets = [
      asPerpMarket(perp({ symbol: "Bitcoin", rawSymbol: "XBTUSDT" })),
      asSpotMarket(spot({ pair: "BTC/USDT" })),
      asSpotMarket(spot({ pair: "ETH/USDT", baseAsset: "ETH", marketKey: "eth" })),
    ];
    expect(searchArbitrageMarkets(markets, "usdt").markets.map(marketId)).toEqual([
      marketId(markets[0]), marketId(markets[1]), marketId(markets[2]),
    ]);
    expect(searchArbitrageMarkets(markets, "usdt", DEFAULT_SPOT_QUOTE_FILTER, "spot").markets.map(marketId)).toEqual([
      marketId(markets[1]), marketId(markets[2]),
    ]);
    expect(searchArbitrageMarkets(markets, "usdt", DEFAULT_SPOT_QUOTE_FILTER, "perp").markets.map(marketId)).toEqual([
      marketId(markets[0]),
    ]);
    expect(searchArbitrageMarkets(markets, "usdt", DEFAULT_SPOT_QUOTE_FILTER, "all").markets.map(marketId)).toEqual([
      marketId(markets[0]), marketId(markets[1]), marketId(markets[2]),
    ]);
  });

  test("unselected exchanges show all, while selected exchanges include only their union", () => {
    const binancePerp = asPerpMarket(perp({ symbol: "Bitcoin", rawSymbol: "XBTUSDT" }));
    const okxSpot = asSpotMarket(spot({ pair: "BTC/USDT" }));
    const binanceSpot = asSpotMarket(spot({ exchange: "Binance", exchangeColor: "yellow", pair: "ETH/USDT", baseAsset: "ETH", marketKey: "eth" }));
    const markets = [binancePerp, okxSpot, binanceSpot];
    const selectedBinance = new Set<"Binance">(["Binance"]);

    expect(searchArbitrageMarkets(markets, "usdt").markets.map(marketId)).toEqual([
      marketId(binancePerp), marketId(okxSpot), marketId(binanceSpot),
    ]);
    expect(searchArbitrageMarkets(markets, "usdt", DEFAULT_SPOT_QUOTE_FILTER, "all", selectedBinance).markets.map(marketId)).toEqual([
      marketId(binancePerp), marketId(binanceSpot),
    ]);
    expect(searchArbitrageMarkets(markets, "usdt", DEFAULT_SPOT_QUOTE_FILTER, "all", new Set<"Binance" | "OKX">(["Binance", "OKX"])).markets.map(marketId)).toEqual([
      marketId(binancePerp), marketId(okxSpot), marketId(binanceSpot),
    ]);
    expect(searchArbitrageMarkets(markets, "btc", DEFAULT_SPOT_QUOTE_FILTER, "all", selectedBinance).markets.map(marketId)).toEqual([
      marketId(binanceSpot),
    ]);
    expect(searchArbitrageMarkets(markets, "usdt", DEFAULT_SPOT_QUOTE_FILTER, "all", new Set()).markets.map(marketId)).toEqual([
      marketId(binancePerp), marketId(okxSpot), marketId(binanceSpot),
    ]);
  });

  test("Bybit joins the arbitrage exchange selection union, keeping perp/spot market IDs separate", () => {
    const bybitSpot = asSpotMarket(spot({ exchange: "Bybit", exchangeColor: "orange", pair: "BTC/USDT", rawSymbol: "BTCUSDT", marketKey: "BTCUSDT" }));
    const bybitPerp = asPerpMarket(perp({ exchange: "Bybit", symbol: "BTC", rawSymbol: "BTCUSDT" }));
    const markets = [bybitSpot, bybitPerp];

    expect(marketId(bybitSpot)).toBe("spot:Bybit:BTCUSDT");
    expect(marketId(bybitPerp)).toBe("perp:Bybit:BTCUSDT");
    expect(searchArbitrageMarkets(markets, "btc").markets.map(marketId)).toEqual([
      marketId(bybitSpot), marketId(bybitPerp),
    ]);
    expect(searchArbitrageMarkets(markets, "btc", DEFAULT_SPOT_QUOTE_FILTER, "all", new Set<"Bybit">(["Bybit"])).markets.map(marketId)).toEqual([
      marketId(bybitSpot), marketId(bybitPerp),
    ]);
    expect(searchArbitrageMarkets(markets, "btc", DEFAULT_SPOT_QUOTE_FILTER, "spot").markets.map(marketId)).toEqual([marketId(bybitSpot)]);
  });

  test("Kraken native spot quotes and perp stay independently searchable and selectable", () => {
    const usd = asSpotMarket(spot({ exchange: "Kraken", exchangeColor: "violet", pair: "BTC/USD", quoteAsset: "USD", rawSymbol: "XBTUSD", marketKey: "XBTUSD" }));
    const usdt = asSpotMarket(spot({ exchange: "Kraken", exchangeColor: "violet", pair: "BTC/USDT", quoteAsset: "USDT", rawSymbol: "XBTUSDT", marketKey: "XBTUSDT" }));
    const usdc = asSpotMarket(spot({ exchange: "Kraken", exchangeColor: "violet", pair: "BTC/USDC", quoteAsset: "USDC", rawSymbol: "XBTUSDC", marketKey: "XBTUSDC" }));
    const future = asPerpMarket(perp({ exchange: "Kraken", exchangeColor: "violet", symbol: "BTC", rawSymbol: "PF_XBTUSD" }));
    const other = asSpotMarket(spot());
    const markets = [usd, usdt, usdc, future, other];
    const selected = new Set<"Kraken">(["Kraken"]);

    expect(markets.slice(0, 4).map(marketId)).toEqual([
      "spot:Kraken:XBTUSD", "spot:Kraken:XBTUSDT", "spot:Kraken:XBTUSDC", "perp:Kraken:PF_XBTUSD",
    ]);
    expect(searchArbitrageMarkets(markets, "btc", "all", "all", selected).markets).toEqual([usd, usdt, usdc, future]);
    expect(searchArbitrageMarkets(markets, "btc", "USD", "all", selected).markets).toEqual([usd, future]);
    expect(searchArbitrageMarkets(markets, "btc", "USDC", "spot", selected).markets).toEqual([usdc]);
    expect(searchArbitrageMarkets(markets, "btc", DEFAULT_SPOT_QUOTE_FILTER, "all", selected).markets).toEqual([usdt, future]);
    expect(searchArbitrageMarkets(markets, "pf_xbtusd", "all").markets).toEqual([future]);
    expect(toTableRow(usd).pair).toBe("BTC/USD");
    const one = transitionSelection(EMPTY_SELECTION, { type: "click", market: usd, combo: true });
    expect(transitionSelection(one, { type: "click", market: future, combo: true })).toEqual({ leg1: usd, leg2: future });
  });
});

describe("ordered selection transition", () => {
  test("click order, promotion, third-click ignore, single mode, and resets are deterministic", () => {
    const first = asPerpMarket(perp());
    const second = asSpotMarket(spot());
    const third = asSpotMarket(spot({ marketKey: "third", pair: "ETH/USDT", baseAsset: "ETH" }));
    const one = transitionSelection(EMPTY_SELECTION, { type: "click", market: first, combo: true });
    const two = transitionSelection(one, { type: "click", market: second, combo: true });
    expect(two).toEqual({ leg1: first, leg2: second });
    expect(transitionSelection(two, { type: "click", market: third, combo: true })).toBe(two);
    expect(transitionSelection(two, { type: "click", market: first, combo: true })).toEqual({ leg1: second, leg2: null });
    expect(transitionSelection(two, { type: "click", market: third, combo: false })).toEqual({ leg1: third, leg2: null });
    expect(transitionSelection(two, { type: "reset", reason: "query" })).toEqual(EMPTY_SELECTION);
    expect(transitionSelection(two, { type: "reset", reason: "quote" })).toEqual(EMPTY_SELECTION);
  });
});
