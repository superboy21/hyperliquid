import { expect, test } from "bun:test";
import type { fetchBinanceCoinmCanonicalRates } from "./adapters/binance-coinm";
import { fetchBinanceRates, mapBinanceCoinmSearchRate } from "./search";
import { asPerpMarket, marketId, toTableRow } from "./spot-perp-arbitrage/model";
import { searchArbitrageMarkets } from "./spot-perp-arbitrage/query";

const cm: Awaited<ReturnType<typeof fetchBinanceCoinmCanonicalRates>>[number] = {
  exchange: "binance", transportMode: "native", symbol: "BTC", rawSymbol: "BTCUSD_PERP",
  marketKey: "BTCUSD_PERP", fundingRate: 0.01, predictedFundingRate: null, lastSettlementRate: null,
  markPrice: 50_000, indexPrice: 50_100, lastPrice: 50_050, change24h: 0.01,
  quoteVolume: 1_000, openInterest: 0, notionalValue: 0, oiLoaded: false,
  fundingIntervalSeconds: 28_800, assetCategory: "Crypto", bestBid: 50_000, bestAsk: 50_001,
  contractSizeUsd: 100, nextFundingTime: 1_800_000_000_000,
};

test("Search filters Binance Coin-M independently of USD-M and preserves exact identity", async () => {
  const inverse = mapBinanceCoinmSearchRate(cm);
  const linear = { ...inverse, rawSymbol: "BTCUSDT", displaySymbol: undefined, contractSizeUsd: undefined };
  const rows = await fetchBinanceRates(undefined, async () => [linear], async () => [cm]);
  const markets = rows.map(asPerpMarket);
  expect(markets.map(marketId)).toEqual(["perp:Binance:BTCUSDT", "perp:Binance:BTCUSD_PERP"]);
  expect(searchArbitrageMarkets(markets, "BTC").markets).toEqual(markets);
  expect(searchArbitrageMarkets(markets, "btcusd_perp").markets).toEqual([markets[1]]);
  expect(searchArbitrageMarkets(markets, "BTCUSD CM").markets).toEqual([markets[1]]);
  expect(toTableRow(markets[1]).predictedFundingRate).toBeNull();
});

test("COIN-M failure preserves the USD-M search results, and vice versa", async () => {
  const linear = { ...mapBinanceCoinmSearchRate(cm), rawSymbol: "BTCUSDT", displaySymbol: undefined };
  const unavailable = async () => { throw new Error("unavailable"); };
  expect(await fetchBinanceRates(undefined, async () => [linear], unavailable)).toEqual([linear]);
  expect(await fetchBinanceRates(undefined, unavailable, async () => [cm])).toEqual([mapBinanceCoinmSearchRate(cm)]);
  await expect(fetchBinanceRates(undefined, unavailable, unavailable)).rejects.toThrow("USD-M and COIN-M");
});
