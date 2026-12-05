import { describe, expect, test } from "bun:test";
import { hydrateSearchAsterOpenInterest, type SearchExchangeRate } from "../search";
import { applyAsterOpenInterestHydration, selectPendingAsterOpenInterestTargets } from "./market";
import { asPerpMarket } from "./model";

function perp(overrides: Partial<SearchExchangeRate> = {}): SearchExchangeRate {
  return {
    exchange: "Aster", exchangeColor: "rose", symbol: "BTC", rawSymbol: "BTCUSDT",
    fundingRate: 0.0001, markPrice: 100, indexPrice: 100, lastPrice: 100, change24h: 1,
    quoteVolume: 5_000, openInterest: Number.NaN, notionalValue: Number.NaN, oiLoaded: false,
    fundingInterval: 14_400, assetCategory: "Crypto", ...overrides,
  };
}

describe("Aster open-interest hydration", () => {
  test("keys contracts by rawSymbol so same-base quotes stay separate", async () => {
    const usdt = asPerpMarket(perp());
    const usdc = asPerpMarket(perp({ rawSymbol: "BTCUSDC", markPrice: 101 }));
    const loaded = asPerpMarket(perp({ rawSymbol: "ETHUSDT", oiLoaded: true }));
    const binance = asPerpMarket(perp({ exchange: "Binance", rawSymbol: "BTCUSDT" }));
    const targets = selectPendingAsterOpenInterestTargets([usdt, usdc, loaded, binance]);
    expect(targets.map((rate) => rate.rawSymbol)).toEqual(["BTCUSDT", "BTCUSDC"]);

    const values: Record<string, number | null> = { BTCUSDT: 2, BTCUSDC: 0 };
    const hydration = await hydrateSearchAsterOpenInterest(targets, undefined, async (symbol) => values[symbol] ?? null);
    expect(hydration.get("BTCUSDT")).toEqual({ openInterest: 2, notionalValue: 200 });
    expect(hydration.get("BTCUSDC")).toEqual({ openInterest: 0, notionalValue: 0 });

    const updated = applyAsterOpenInterestHydration([usdt, usdc, binance], hydration);
    expect(updated[0].source).toMatchObject({ openInterest: 2, notionalValue: 200, oiLoaded: true });
    expect(updated[1].source).toMatchObject({ openInterest: 0, oiLoaded: true });
    expect(updated[2]).toBe(binance);
  });

  test("skips missing values and failed contracts without failing the batch", async () => {
    const hydration = await hydrateSearchAsterOpenInterest(
      [perp(), perp({ rawSymbol: "ETHUSDT" })],
      undefined,
      async (symbol) => { if (symbol === "ETHUSDT") throw new Error("down"); return null; },
    );
    expect(hydration.size).toBe(0);
  });
});
