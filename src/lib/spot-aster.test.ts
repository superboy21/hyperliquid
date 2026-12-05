import { describe, expect, test } from "bun:test";
import { normalizeSpotMarkets } from "./spot-search";
import { normalizeSpotCandles } from "./spot-search-candles";
import { buildSpotUpstreamRequest } from "./spot-upstream";

describe("Aster spot", () => {
  test("joins trading instruments and preserves quote assets and missing or zero BBO", () => {
    const rows = normalizeSpotMarkets("Aster", {
      instruments: { symbols: [
        { symbol: "BTCUSD1", status: "TRADING", baseAsset: "BTC", quoteAsset: "USD1" },
        { symbol: "XFORM", status: "TRADING", baseAsset: "X", quoteAsset: "FORM" },
        { symbol: "OLDUSDT", status: "BREAK", baseAsset: "OLD", quoteAsset: "USDT" },
      ] },
      tickers: [
        { symbol: "BTCUSD1", lastPrice: "10", bidPrice: "0", priceChangePercent: "0", quoteVolume: "0", volume: "0" },
        { symbol: "XFORM", lastPrice: "2", askPrice: "0" },
        { symbol: "OLDUSDT", lastPrice: "1" },
      ],
    }, 123);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ pair: "BTC/USD1", exchangeColor: "rose", bestBid: 0, change24h: 0, quoteVolume: 0 });
    expect(rows[0].bestAsk).toBeUndefined();
    expect(rows[1]).toMatchObject({ pair: "X/FORM", bestAsk: 0 });
    expect(rows[1].bestBid).toBeUndefined();
  });

  test("builds instrument, ticker, candle and book requests", () => {
    const url = (query: string) => {
      const result = buildSpotUpstreamRequest("aster", new URLSearchParams(query));
      if (typeof result === "string") throw new Error(result);
      return new URL(result.url);
    };
    expect(url("action=instruments").href).toBe("https://sapi.asterdex.com/api/v1/exchangeInfo");
    expect(url("action=list").pathname).toBe("/api/v1/ticker/24hr");
    const candles = url("action=candles&symbol=BTCUSD1&interval=1w&limit=2000&startTime=1000&endTime=2000");
    expect(candles.pathname).toBe("/api/v1/klines");
    expect(candles.searchParams.get("interval")).toBe("1w");
    expect(candles.searchParams.get("limit")).toBe("1000");
    expect(candles.searchParams.get("startTime")).toBe("1000");
    expect(candles.searchParams.get("endTime")).toBe("2000");
    const book = url("action=book&symbol=BTCUSD1&limit=3");
    expect(book.pathname).toBe("/api/v1/depth");
    expect(book.searchParams.get("limit")).toBe("5");
    expect(url("action=book&symbol=BTCUSD1&limit=5000").searchParams.get("limit")).toBe("1000");
  });

  test("reads Binance-shaped candle quote volume", () => {
    const candles = normalizeSpotCandles("Aster", [[1700000000000, "1", "3", "1", "2", "4", 1700000060000, "8"]], "1m");
    expect(candles[0].quoteVolume).toBe("8");
  });
});
