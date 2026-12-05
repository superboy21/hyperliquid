import { expect, test } from "bun:test";
import { fetchSearchCandles } from "./search-candles";
import type { SearchExchangeRate } from "./search";
import { alignComboData } from "./combo";
import { normalizePerpSeries } from "./spot-perp-arbitrage/series";

const rate = { exchange: "Kraken", symbol: "BTC", rawSymbol: "PF_XBTUSD", fundingInterval: 3600 } as SearchExchangeRate;

test("Kraken chart attaches only completed hourly settlements with no invented mark", async () => {
  const previous = globalThis.fetch;
  const now = Date.now;
  Date.now = () => Date.parse("2026-01-01T02:30:00Z");
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("action=candles")) return Response.json({ candles: [{ time: Date.parse("2026-01-01T01:00:00Z"), open: "10", high: "11", low: "9", close: "10", volume: "2" }] });
    return Response.json({ rates: [
      { timestamp: "2026-01-01T00:00:00Z", relativeFundingRate: 0.001 },
      { timestamp: "2026-01-01T02:00:00Z", relativeFundingRate: 0.002 },
    ] });
  }) as typeof fetch;
  try {
    const chart = await fetchSearchCandles(rate, "1h");
    expect(chart.candles[0]).toMatchObject({ volume: "2", quoteVolume: "20" });
    expect(chart.provenance?.quoteTurnover).toBe("derived");
    expect(chart.fundingRates[0].settlements).toEqual([{ time: Date.parse("2026-01-01T01:00:00Z"), rate: 0.001 }]);
    expect(normalizePerpSeries({ kind: "perp", source: rate }, chart).points[0].turnover).toEqual({ value: 20, provenance: "estimated-base-close" });
    const combo = alignComboData(chart, { ...chart, exchange: "Binance", provenance: undefined, candles: [{ ...chart.candles[0], quoteVolume: "40" }] }, "ratio");
    expect(combo.candles[0].quoteVolume).toBe("20");
    expect(combo.legProvenance[0].quoteTurnover).toBe("derived");
    expect(combo.legProvenance[1].quoteTurnover).toBe("official");
  } finally { globalThis.fetch = previous; Date.now = now; }
});

test("Kraken weekly chart sums daily turnover estimates instead of applying the weekly close", async () => {
  const previous = globalThis.fetch;
  const monday = Date.parse("2026-01-05T00:00:00Z");
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (!String(input).includes("action=candles")) return Response.json({ rates: [] });
    expect(String(input)).toContain("resolution=1d");
    return Response.json({ candles: [
      { time: monday, open: "10", high: "11", low: "9", close: "10", volume: "2" },
      { time: monday + 86_400_000, open: "10", high: "22", low: "10", close: "20", volume: "3" },
    ] });
  }) as typeof fetch;
  try {
    const chart = await fetchSearchCandles(rate, "1w");
    expect(chart.candles).toMatchObject([{ openTime: monday, volume: "5", close: "20", quoteVolume: "80" }]);
    expect(chart.provenance).toMatchObject({ sourceInterval: "1d", quoteTurnover: "derived" });
  } finally { globalThis.fetch = previous; }
});
