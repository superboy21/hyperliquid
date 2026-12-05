import { describe, expect, test } from "bun:test";
import { mapAsterRates, parseAsterPremiumKlines } from "./aster";

describe("Aster market data", () => {
  test("joins the authoritative trading universe, retains quote and separates stocks", () => {
    const instruments = [
      { symbol: "ANTUSDT", baseAsset: "ANT", quoteAsset: "USDT", status: "TRADING", contractType: "PERPETUAL", symbolType: 1 },
      { symbol: "BTCUSD1", baseAsset: "BTC", quoteAsset: "USD1", status: "TRADING", contractType: "PERPETUAL" },
      { symbol: "ETHUSDC", baseAsset: "ETH", quoteAsset: "USDC", status: "TRADING", contractType: "PERPETUAL" },
      { symbol: "SOLU", baseAsset: "SOL", quoteAsset: "U", status: "TRADING", contractType: "PERPETUAL" },
      { symbol: "BADUSDT", baseAsset: "BAD", quoteAsset: "USDT", status: "SETTLING", contractType: "PERPETUAL" },
      { symbol: "DATEDUSDT", baseAsset: "DATED", quoteAsset: "USDT", status: "TRADING", contractType: "CURRENT_QUARTER" },
    ];
    const premiums = [...instruments.map((i) => ({ symbol: i.symbol, markPrice: "5", indexPrice: "4", lastFundingRate: "0" })), { symbol: "EXTRAUSDT", markPrice: "1", lastFundingRate: "0" }];
    const rows = mapAsterRates(instruments, premiums, [{ symbol: "BTCUSD1", fundingIntervalHours: 1 }], [{ symbol: "BTCUSD1", quoteVolume: "0" }]);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ symbol: "ANT", displaySymbol: "ANT/USDT · 股票", assetCategory: "股票/指数", fundingRate: 0, predictedFundingRate: 0 });
    const live = mapAsterRates([instruments[1]], [{ symbol: "BTCUSD1", lastFundingRate: "0.00007215" }], [], []);
    expect(live[0].predictedFundingRate).toBe(0.00007215);
    expect(mapAsterRates([instruments[1]], [], [], [])[0].predictedFundingRate).toBeNull();
    expect(rows[1]).toMatchObject({ symbol: "BTC", displaySymbol: "BTC/USD1", fundingInterval: 3600, quoteVolume: 0 });
    expect(rows[2].displaySymbol).toBe("ETH/USDC");
    expect(rows[3].displaySymbol).toBe("SOL/U");
    expect(rows[0].fundingInterval).toBe(28800);
    expect(Number.isNaN(rows[0].quoteVolume)).toBe(true);
  });
  test("optional book tickers add positive top of book only", () => {
    const instruments = [
      { symbol: "BTCUSDT", baseAsset: "BTC", quoteAsset: "USDT", status: "TRADING", contractType: "PERPETUAL" },
      { symbol: "ETHUSDT", baseAsset: "ETH", quoteAsset: "USDT", status: "TRADING", contractType: "PERPETUAL" },
    ];
    const rows = mapAsterRates(instruments, [], [], [], [
      { symbol: "BTCUSDT", bidPrice: "100.5", askPrice: "100.6" },
      { symbol: "ETHUSDT", bidPrice: "0", askPrice: "" },
    ]);
    expect(rows[0]).toMatchObject({ bestBid: 100.5, bestAsk: 100.6 });
    expect(rows[1].bestBid).toBeUndefined();
    expect(rows[1].bestAsk).toBeUndefined();
    expect(mapAsterRates(instruments, [], [], [])[0].bestBid).toBeUndefined();
  });
  test("premium close is decimal, zero remains zero, missing stays null", () => {
    expect(parseAsterPremiumKlines([[1, "0", "0", "0", "-0.00053722"]])).toBe(-0.00053722);
    expect(parseAsterPremiumKlines([[1, "0", "0", "0", "0"]])).toBe(0);
    expect(parseAsterPremiumKlines([[1, "0", "0", "0", ""]])).toBeNull();
    expect(parseAsterPremiumKlines([])).toBeNull();
    expect(parseAsterPremiumKlines(null)).toBeNull();
  });
});
