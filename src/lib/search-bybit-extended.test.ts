import { expect, test } from "bun:test";
import { toBookTarget } from "./order-book/project";
import { fetchBybitRates } from "./search";
import { asPerpMarket, marketDisplaySymbol, marketId } from "./spot-perp-arbitrage/model";
import { searchArbitrageMarkets } from "./spot-perp-arbitrage/query";
import type { CanonicalFundingRateRow } from "./types";

function row(rawSymbol: string): CanonicalFundingRateRow {
  return {
    exchange: "bybit", transportMode: "native", symbol: "BTC", rawSymbol, marketKey: rawSymbol,
    fundingRate: 0, predictedFundingRate: 0, markPrice: 40_000, lastPrice: 40_000,
    change24h: 0, quoteVolume: 1000, openInterest: 2, notionalValue: 80_000,
    fundingIntervalSeconds: 28_800, assetCategory: "Crypto",
  };
}

test("Bybit Search lists linear and inverse perps as separate markets with matching settlement buckets", async () => {
  const requested = [];
  const rates = await fetchBybitRates(undefined, async (_signal, _request, scope) => {
    requested.push(scope);
    return scope === "inverse" ? [row("BTCUSD")] : [row("BTCUSDT"), row("BTCPERP")];
  });
  expect(requested).toEqual(["linear", "inverse"]);
  const markets = rates.map(asPerpMarket);
  expect(markets.map(marketId)).toEqual(["perp:Bybit:BTCUSDT", "perp:Bybit:BTCPERP", "perp:Bybit:BTCUSD"]);
  expect(markets.map(marketDisplaySymbol)).toEqual(["BTC", "BTCUSDC", "BTCUSD CM 永续"]);
  expect(markets.map((market) => toBookTarget(market)?.quoteAsset)).toEqual(["USDT", "USDC", "USD"]);
  expect(searchArbitrageMarkets(markets, "btc", undefined, "perp", undefined, ["USDT", "USD"]).markets).toEqual(markets.slice(0, 2));
  expect(searchArbitrageMarkets(markets, "btcperp", undefined, "perp", undefined, ["USD"]).markets).toEqual([markets[1]]);
  expect(searchArbitrageMarkets(markets, "btcusd", undefined, "perp", undefined, ["coin-m"]).markets).toEqual([markets[2]]);
});

test("Bybit Search preserves linear markets if inverse discovery fails", async () => {
  const rates = await fetchBybitRates(undefined, async (_signal, _request, scope) => {
    if (scope === "inverse") throw new Error("Unavailable");
    return [row("BTCUSDT"), row("BTCPERP")];
  });
  expect(rates.map((rate) => rate.rawSymbol)).toEqual(["BTCUSDT", "BTCPERP"]);
});
