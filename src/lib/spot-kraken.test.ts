import { describe, expect, test, spyOn } from "bun:test";
import { fetchSpotDetail, normalizeSpotMarkets } from "./spot-search";
import { fetchSpotCandlesWithLimit, normalizeSpotCandles, resolveSpotCandleSource } from "./spot-search-candles";
import { buildSpotUpstreamRequest } from "./spot-upstream";

describe("Kraken spot", () => {
  test("joins canonical pair metadata and tickers, retaining quotes and transport symbols", () => {
    const pair = (base: string, quote: string, altname: string, status = "online") =>
      ({ base, quote, altname, status, aclass_base: "currency" });
    const ticker = { b: ["99"], a: ["101"], c: ["100"], o: "80", v: ["1", "5"], p: ["1", "90"] };
    const payload = {
      pairs: { error: [], result: {
        "BTC/USD": pair("BTC", "USD", "XBTUSD"),
        "BTC/USDT": pair("BTC", "USDT", "XBTUSDT"),
        "USDC/USD": pair("USDC", "USD", "USDCUSD"),
        "EUR/USD": pair("EUR", "USD", "EURUSD"),
        "AAPLx/USD": pair("AAPLx", "USD", "AAPLxUSD"),
        "ETH/USD": pair("ETH", "USD", "ETHUSD", "cancel_only"),
      } },
      tickers: { error: [], result: Object.fromEntries(["BTC/USD", "BTC/USDT", "USDC/USD", "EUR/USD", "AAPLx/USD", "ETH/USD"].map(key => [key, ticker])) },
    };
    const rows = normalizeSpotMarkets("Kraken", payload, 42);
    expect(rows.map(row => row.pair)).toEqual(["BTC/USD", "BTC/USDT", "USDC/USD"]);
    expect(rows[0]).toMatchObject({ rawSymbol: "XBTUSD", marketKey: "XBTUSD", exchangeColor: "violet", bestBid: 99, bestAsk: 101, quoteVolume: 450, baseVolume: 5, change24h: null });
    expect(rows[1].marketKey).toBe("XBTUSDT");
    expect(normalizeSpotMarkets("Kraken", { ...payload, tickers: { error: ["failure"], result: {} } })).toEqual([]);
  });

  test("maps endpoints, bounds depth and uses supported OHLC intervals", () => {
    const url = (query: string) => {
      const request = buildSpotUpstreamRequest("kraken", new URLSearchParams(query));
      if (typeof request === "string") throw new Error(request);
      return request.url;
    };
    expect(url("action=instruments")).toBe("https://api.kraken.com/0/public/AssetPairs?assetVersion=1");
    expect(url("action=list")).toBe("https://api.kraken.com/0/public/Ticker?assetVersion=1");
    expect(url("action=book&symbol=XBTUSD&limit=5000")).toBe("https://api.kraken.com/0/public/Depth?pair=XBTUSD&count=500");
    for (const [interval, mapped] of [["1m", "1"], ["5m", "5"], ["1h", "60"], ["4h", "240"], ["1d", "1440"]]) {
      expect(url(`action=candles&symbol=XBTUSD&interval=${interval}`)).toContain(`interval=${mapped}`);
    }
    expect(resolveSpotCandleSource("Kraken", "1w")).toEqual({ sourceInterval: "1d", aggregateWeekly: true });
  });

  test("normalizes only returned OHLC history and ignores last cursor", () => {
    const rows = normalizeSpotCandles("Kraken", { error: [], result: {
      last: 1700000000, XXBTZUSD: [[1700000000, "10", "15", "8", "12", "11", "4", 7]],
    } }, "1d");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ openTime: 1700000000000, high: "15", low: "8", volume: "4", quoteVolume: "44" });
  });

  test("reads best bid and ask from a Kraken depth record", async () => {
    const fetchMock = spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/Depth")) return Response.json({ error: [], result: { XXBTZUSD: {
        bids: [["99", "2", 1700000000]], asks: [["101", "3", 1700000000]],
      } } });
      return Response.json({ error: [], result: { XXBTZUSD: [], last: 1700000000 } });
    });
    try {
      const row = normalizeSpotMarkets("Kraken", {
        pairs: { error: [], result: { "BTC/USD": { base: "BTC", quote: "USD", altname: "XBTUSD", status: "online", aclass_base: "currency" } } },
        tickers: { error: [], result: { "BTC/USD": { c: ["100"] } } },
      })[0];
      expect(await fetchSpotDetail(row)).toMatchObject({ bestBid: 99, bestAsk: 101, topSpread: 2, bookSource: "normal" });
    } finally {
      fetchMock.mockRestore();
    }
  });

  test("short history is not padded and limits keep the latest candles", async () => {
    const fetchMock = spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
      error: [], result: { XXBTZUSD: [
        [1700000000, "10", "11", "9", "10", "10", "1", 1],
        [1700086400, "11", "12", "10", "11", "11", "2", 1],
      ], last: 1700086400 },
    }));
    try {
      const row = normalizeSpotMarkets("Kraken", {
        pairs: { error: [], result: { "BTC/USD": { base: "BTC", quote: "USD", altname: "XBTUSD", status: "online", aclass_base: "currency" } } },
        tickers: { error: [], result: { "BTC/USD": { c: ["100"] } } },
      })[0];
      expect((await fetchSpotCandlesWithLimit(row, "1d", 30)).candles).toHaveLength(2);
      expect((await fetchSpotCandlesWithLimit(row, "1d", 1)).candles[0].close).toBe("11");
    } finally {
      fetchMock.mockRestore();
    }
  });
});
