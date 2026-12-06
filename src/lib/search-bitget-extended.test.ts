import { expect, test } from "bun:test";
import { toBookTarget } from "./order-book/project";
import { fetchBitgetRates } from "./search";
import { asPerpMarket, marketDisplaySymbol, marketId } from "./spot-perp-arbitrage/model";
import { searchArbitrageMarkets } from "./spot-perp-arbitrage/query";
import type { CanonicalFundingRateRow } from "./types";

function row(rawSymbol: string): CanonicalFundingRateRow {
  return {
    exchange: "bitget", transportMode: "native", symbol: "BTC", rawSymbol, marketKey: rawSymbol,
    fundingRate: 0, predictedFundingRate: 0, markPrice: 40_000, lastPrice: 40_000,
    change24h: 0, quoteVolume: 1000, openInterest: 2, notionalValue: 80_000,
    fundingIntervalSeconds: 28_800, assetCategory: "Crypto",
  };
}

const byCategory = { "USDT-FUTURES": "BTCUSDT", "USDC-FUTURES": "BTCPERP", "COIN-FUTURES": "BTCUSD_CM" } as const;

test("Bitget Search preserves individual perpetual identities, settlement filters and book quote units", async () => {
  const markets = (await fetchBitgetRates(undefined, async (_signal, _request, category = "USDT-FUTURES") => [row(byCategory[category])])).map(asPerpMarket);
  expect(markets.map(marketId)).toEqual(["perp:Bitget:BTCUSDT", "perp:Bitget:BTCPERP", "perp:Bitget:BTCUSD_CM"]);
  expect(markets.map(marketDisplaySymbol)).toEqual(["BTC", "BTCUSDC", "BTCUSD CM 永续"]);
  expect(markets.map((market) => toBookTarget(market)?.quoteAsset)).toEqual(["USDT", "USDC", "USD"]);
  expect(searchArbitrageMarkets(markets, "btc").markets).toEqual(markets);
  expect(searchArbitrageMarkets(markets, "btcperp").markets).toEqual([markets[1]]);
  expect(searchArbitrageMarkets(markets, "btcusd_cm").markets).toEqual([markets[2]]);
  expect(searchArbitrageMarkets(markets, "btc", undefined, "perp", undefined, ["USD"]).markets).toEqual([markets[1]]);
  expect(searchArbitrageMarkets(markets, "btc", undefined, "perp", undefined, ["coin-m"]).markets).toEqual([markets[2]]);
  expect(searchArbitrageMarkets(markets, "btc", undefined, "perp", undefined, ["USDT"]).markets).toEqual([markets[0]]);
});

test("Bitget Search retains healthy categories when another category fails", async () => {
  const rows = await fetchBitgetRates(undefined, async (_signal, _request, category = "USDT-FUTURES") => {
    if (category === "USDC-FUTURES") throw new Error("Unavailable");
    return [row(byCategory[category])];
  });
  expect(rows.map((rate) => rate.rawSymbol)).toEqual(["BTCUSDT", "BTCUSD_CM"]);
});
