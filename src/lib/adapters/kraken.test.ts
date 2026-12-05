import { describe, expect, test } from "bun:test";
import { fetchKrakenCandles, mapKrakenRates, normalizeKrakenFunding } from "./kraken";

describe("Kraken perpetual normalization", () => {
  const instrument = { symbol: "PF_XBTUSD", base: "BTC", quote: "USD", type: "flexible_futures", contractSize: 1, tradeable: true, suspended: false, tradfi: false, isExpired: false };
  const ticker = { symbol: "PF_XBTUSD", tag: "perpetual", suspended: false, markPrice: 100, openInterest: 3, relativeFundingRate: 0.001, relativeFundingRatePrediction: 0.002, volumeQuote: 500 };
  test("uses actual USD notional and distinct decimal rates", () => {
    expect(mapKrakenRates([instrument], [ticker])).toMatchObject([{ exchange: "Kraken", exchangeColor: "violet", symbol: "BTC", displaySymbol: "BTC/USD", rawSymbol: "PF_XBTUSD", openInterest: 3, notionalValue: 300, quoteVolume: 500, fundingRate: 0.001, predictedFundingRate: 0.002 }]);
    expect(mapKrakenRates([instrument], [{ ...ticker, relativeFundingRatePrediction: null }])[0].predictedFundingRate).toBeNull();
  });
  test("excludes unsupported, suspended, noncrypto and unverified multipliers", () => {
    for (const override of [{ contractSize: 2 }, { tradfi: true }, { suspended: true }, { tradeable: false }, { quote: "USDT" }, { type: "futures" }])
      expect(mapKrakenRates([{ ...instrument, ...override }], [ticker])).toEqual([]);
    expect(mapKrakenRates([instrument], [{ ...ticker, tag: "month" }])).toEqual([]);
    expect(mapKrakenRates([instrument], [{ ...ticker, relativeFundingRate: null }])).toEqual([]);
    expect(mapKrakenRates([null, instrument], [null, ticker])).toHaveLength(1);
    expect(mapKrakenRates([instrument], [{ ...ticker, relativeFundingRate: false }])).toEqual([]);
  });
  test("settlement is period end; exclude active hour, allow exact boundary", () => {
    const rows = [null, { timestamp: "2026-01-01T00:00:00Z", relativeFundingRate: 0 }, { timestamp: "2026-01-01T01:00:00Z", relativeFundingRate: 0.2 }, { timestamp: "2026-01-01T00:00:00Z" }];
    expect(normalizeKrakenFunding(rows, Date.parse("2026-01-01T01:00:00Z"))).toEqual([{ time: Date.parse("2026-01-01T01:00:00Z"), rate: 0 }]);
  });
  test("keeps base volume and estimates quote turnover without inventing missing volume", async () => {
    const original = globalThis.fetch;
    const candle = { time: 1767225600000, open: "10", high: "12", low: "9", close: "11", volume: "2" };
    globalThis.fetch = (async () => Response.json({ candles: [
      candle,
      { ...candle, time: candle.time + 3_600_000, volume: "0" },
      { ...candle, time: candle.time + 7_200_000, volume: null },
      { ...candle, time: candle.time + 10_800_000, open: null },
    ] })) as typeof fetch;
    try {
      const result = await fetchKrakenCandles("PF_XBTUSD", "1h");
      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({ openTime: candle.time, closeTime: candle.time + 3_600_000, volume: "2", quoteVolume: "22" });
      expect(result[1]).toMatchObject({ volume: "0", quoteVolume: "0" });
    } finally { globalThis.fetch = original; }
  });
});
