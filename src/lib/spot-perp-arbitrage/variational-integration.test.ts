import { describe, expect, test } from "bun:test";
import { fetchDetailForSymbol, fetchPerpExchangeRates, type SearchExchangeRate } from "../search";
import { fetchSpotExchangeMarkets } from "../spot-search";
import { fetchSearchCandles } from "../search-candles";
import { fetchSearchImpactSpreadDetail } from "../impact-price";
import { fetchOfficialPremium } from "../official-premium";
import { getVariationalReferenceImpact } from "../adapters/variational-quotes";
import { toBookTarget } from "../order-book/project";
import { asPerpMarket, isSwapMarket, marketId, supportsMarketCharts, supportsMarketDepth, toTableRow } from "./model";
import { parseArbitrageQuery, searchArbitrageMarkets } from "./query";
import { createChartPlan } from "./chart-plan";
import { loadMarketCandles } from "./load";
import { EMPTY_SELECTION, transitionSelection } from "./selection";
import { INITIAL_MARKET_SOURCES, startMarketSources } from "./market-sources";
import { computeStrategyRecommendations, DEFAULT_STRATEGY_SETTINGS } from "./strategy";

const common = { nextFundingTime: null, quotesUpdatedAt: null, quotes: [], longOpenInterest: null, shortOpenInterest: null };
function row(swap: boolean): SearchExchangeRate {
  return {
    exchange: "Variational Omni", exchangeColor: "lime", symbol: "BTC", rawSymbol: swap ? "BTC-SWAP" : "BTC-PERP",
    fundingRate: NaN, predictedFundingRate: 1, markPrice: 100, indexPrice: 100, lastPrice: 100,
    change24h: 0, quoteVolume: 1, openInterest: 1, notionalValue: 100, fundingInterval: 28800, assetCategory: "Crypto",
    bestBid: 99, bestAsk: 101, lastSettlementRate: 2,
    variational: swap ? { ...common, contractType: "swap", lastFunding: null, nextFunding: null }
      : { ...common, contractType: "perpetual", currentFunding: null, nextFunding: null },
  };
}

describe("Omni integration", () => {
  const perp = asPerpMarket(row(false));
  const swap = asPerpMarket(row(true));
  test("distinguishes derivative subtypes and native IDs under USD filter", () => {
    const search = (term: string, kind: "all" | "perp" | "spot") =>
      searchArbitrageMarkets([perp, swap], term, ["USDT"], kind, new Set(), ["USD"]).markets;
    expect(search("btc", "all")).toEqual([perp, swap]);
    expect(search("btc", "perp")).toEqual([perp, swap]);
    expect(search("btc", "spot")).toEqual([]);
    expect(search("=BTC-SWAP", "all")).toEqual([swap]);
    expect(search("BTC-PERP", "all")).toEqual([perp]);
    expect(marketId(perp)).not.toBe(marketId(swap));
    expect(isSwapMarket(swap)).toBe(true);
    expect(parseArbitrageQuery("BTC-ETH").kind).toBe("combo");
    expect(parseArbitrageQuery("=XAU-SWAP").kind).toBe("normal");
    const brk = asPerpMarket({ ...swap.source, symbol: "BRK.B", rawSymbol: "BRK.B-SWAP" });
    expect(parseArbitrageQuery("=BRK.B-SWAP").kind).toBe("normal");
    expect(searchArbitrageMarkets([brk], "=BRK.B-SWAP").markets).toEqual([brk]);
  });
  test("guards charts, books, impact, detail and scalar projections", async () => {
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (() => { calls++; throw new Error("unexpected network request"); }) as typeof fetch;
    try {
    expect(supportsMarketCharts(perp)).toBe(false);
    expect(supportsMarketDepth(swap)).toBe(false);
    expect(toBookTarget(swap)).toBeNull();
    expect(transitionSelection(EMPTY_SELECTION, { type: "click", market: swap, combo: false })).toEqual(EMPTY_SELECTION);
    expect(createChartPlan({ kind: "normal", term: "btc" }, { leg1: swap, leg2: null }, null, [swap])).toBeNull();
    expect((await fetchSearchCandles(swap.source, "1h")).candles).toEqual([]);
    await expect(loadMarketCandles(swap, "1h")).rejects.toThrow();
    expect(await fetchSearchImpactSpreadDetail(swap.source)).toBeNull();
    expect(await fetchOfficialPremium(swap.source, undefined, { hyperliquidNative: new Map(), hyperliquidHip3: new Map(), okx: new Map() })).toBeNull();
    expect(await fetchDetailForSymbol(perp.source)).toMatchObject({ lastSettlementRate: null, bidAskSpread: null });
    expect(toTableRow(swap, { bestBid: 99, bestAsk: 101, impactSpread: 1, lastSettlementRate: 5 }))
      .toMatchObject({ midpoint: null, premium: null, predictedFundingRate: null, impactSpread: null, latestSettlementRate: null });
    expect(calls).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
  test("strategy rejects fabricated Omni impact while preserving supported recommendations", () => {
    const binance = asPerpMarket({ ...perp.source, exchange: "Binance", rawSymbol: "BTCUSDT", variational: undefined });
    const aster = asPerpMarket({ ...perp.source, exchange: "Aster", rawSymbol: "BTCUSDT", variational: undefined });
    const fake = { askPrice: 100, bidPrice: 101, mid: 100, bboMid: 100, spread: 0, buyImpactSpread: 0, sellImpactSpread: 0 };
    const fresh = { ...common, quotesUpdatedAt: 1_800_000_000_000, quotes: [
      { size: "base" as const, bid: 99, ask: 101 },
      { size: "size_1k" as const, bid: 98, ask: 102 },
    ] };
    const reference = getVariationalReferenceImpact({ ...fresh, contractType: "perpetual", currentFunding: null, nextFunding: null }, 1000, fresh.quotesUpdatedAt)!;
    expect(reference).not.toBeNull();
    const markets = [perp, swap, binance, aster];
    const impact = new Map([[marketId(perp), reference], [marketId(swap), reference], [marketId(binance), fake], [marketId(aster), fake]]);
    const result = computeStrategyRecommendations(markets, impact, { ...DEFAULT_STRATEGY_SETTINGS, spotOnlyBuy: false });
    expect(result.length).toBeGreaterThan(0);
    expect(result.every(({ buy, sell }) => buy.exchange !== "Variational Omni" && sell.exchange !== "Variational Omni")).toBe(true);
  });
  test("table displays only fresh reference midpoint and spread, never premium or fabricated executable fields", () => {
    const now = 1_800_000_000_000;
    const source = { ...perp.source, variational: { ...perp.source.variational!, quotesUpdatedAt: now, quotes: [{ size: "base" as const, bid: 99, ask: 101 }] } };
    const market = asPerpMarket(source);
    expect(toTableRow(market, { bestBid: 1, bestAsk: 1000, impactSpread: 4 }, now))
      .toMatchObject({ midpoint: 100, topSpread: 2, indexPrice: null, premium: null, premiumIndex: null, impactSpread: null });
    expect(toTableRow(market, {}, now + 600_001)).toMatchObject({ midpoint: null, topSpread: null });
  });
  test("derivatives source is independent and there is no spot catalogue", async () => {
    expect(INITIAL_MARKET_SOURCES.filter((s) => s.exchange === "Variational Omni").map((s) => s.kind)).toEqual(["perp"]);
    expect(await fetchSpotExchangeMarkets("Variational Omni")).toEqual([]);
    expect((await fetchPerpExchangeRates("Variational Omni", undefined, { fetchVariationalRates: async () => [perp.source, swap.source] })).rows).toHaveLength(2);
    let attempts = 0;
    let latest = INITIAL_MARKET_SOURCES;
    const controller = startMarketSources(new AbortController().signal, (sources) => { latest = sources; }, () => {}, async (source) => {
      if (source.exchange === "Variational Omni" && attempts++ === 0) throw new Error("offline");
      return { markets: [perp], partial: false };
    });
    await controller.settled;
    const failed = latest.find((s) => s.exchange === "Variational Omni")!;
    expect(failed.status).toBe("error");
    await controller.retry(failed);
    expect(latest.find((s) => s.exchange === "Variational Omni")?.status).toBe("ready");
  });
});
