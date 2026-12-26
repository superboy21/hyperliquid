import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  calculateSpotHistoricalVolatility,
  clearBitgetRealityCache,
  fetchAllSpotMarkets,
  fetchSpotExchangeMarkets,
  SEARCH_EXCHANGES,
  SPOT_SEARCH_EXCHANGES,
  fetchSpotDetail,
  filterSpotMarkets,
  getBitgetRealitySymbols,
  isUtcWeekend,
  normalizeSpotMarkets,
  spotMarketIdentity,
  type SpotMarketRow,
} from "./spot-search";

const row: SpotMarketRow = {
  exchange: "Binance", exchangeColor: "yellow", pair: "BTC/USDT", baseAsset: "BTC", quoteAsset: "USDT",
  rawSymbol: "BTCUSDT", marketKey: "BTCUSDT", midPrice: 100, change24h: 1, quoteVolume: 10,
  baseVolume: 1, fetchedAt: 1,
};

const bitgetRow: SpotMarketRow = {
  exchange: "Bitget", exchangeColor: "teal", pair: "BTC/USDT", baseAsset: "BTC", quoteAsset: "USDT",
  rawSymbol: "BTCUSDT", marketKey: "BTCUSDT", midPrice: 100, bestBid: 99, bestAsk: 101,
  change24h: 1, quoteVolume: 10, baseVolume: 1, fetchedAt: 1,
};
const FRIDAY = Date.UTC(2026, 7, 28, 12);
const SATURDAY = Date.UTC(2026, 7, 29, 12);
const SUNDAY = Date.UTC(2026, 7, 30, 12);
const MONDAY = Date.UTC(2026, 7, 31, 12);

describe("spot search contracts", () => {
  test("loads only the requested exchange and propagates failures and cancellation", async () => {
    const urls: string[] = [];
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      urls.push(String(input));
      return Response.json([{ symbol: "BTCUSDT", lastPrice: "100" }]);
    });
    const rows = await fetchSpotExchangeMarkets("Binance");
    expect(rows).toHaveLength(1);
    expect(rows[0].exchange).toBe("Binance");
    expect(urls.every((url) => url.includes("binance"))).toBe(true);
    expect(SPOT_SEARCH_EXCHANGES).toEqual(["Hyperliquid", "Gate.io", "Binance", "Lighter", "OKX", "Bitget", "Bybit", "Kraken", "Aster"]);
    expect(SEARCH_EXCHANGES).toEqual([...SPOT_SEARCH_EXCHANGES, "Variational Omni"]);
    (globalThis.fetch as { mockRestore?: () => void }).mockRestore?.();
    spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 503 }));
    await expect(fetchSpotExchangeMarkets("Binance")).rejects.toThrow();
    const controller = new AbortController();
    controller.abort();
    await expect(fetchSpotExchangeMarkets("Binance", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  test("loads and caches Reality metadata only for Bitget", async () => {
    const urls: string[] = [];
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/instruments")) return Response.json({ data: [{ symbol: "RAAPLUSDT", isReality: "yes" }] });
      return Response.json({ data: [{ symbol: "RAAPLUSDT", lastPr: "100" }] });
    });
    const first = await fetchSpotExchangeMarkets("Bitget");
    const second = await fetchSpotExchangeMarkets("Bitget");
    expect(first[0].isRealityToken).toBe(true);
    expect(second[0].isRealityToken).toBe(true);
    expect(urls.filter((url) => url.includes("/instruments"))).toHaveLength(1);
    expect(urls.every((url) => url.includes("bitget"))).toBe(true);
  });

  test("detects UTC weekend boundaries without local-time dependence", () => {
    expect(isUtcWeekend(FRIDAY)).toBe(false);
    expect(isUtcWeekend(SATURDAY)).toBe(true);
    expect(isUtcWeekend(SUNDAY)).toBe(true);
    expect(isUtcWeekend(MONDAY)).toBe(false);
  });
  test("identity is exchange plus transport market key; filtering covers published market fields but never the exchange name", () => {
    const rows = [row, { ...row, exchange: "OKX" as const, exchangeColor: "emerald", rawSymbol: "ETH-USDC", marketKey: "ETH-USDC", pair: "ETH/USDC", baseAsset: "ETH", quoteAsset: "USDC" }];
    expect(spotMarketIdentity(row)).toBe("Binance:BTCUSDT");
    expect(filterSpotMarkets(rows, "  ")).toEqual(rows);
    expect(filterSpotMarkets(rows, "usdc")).toHaveLength(1);
    expect(filterSpotMarkets(rows, "okx")).toHaveLength(0);
    expect(filterSpotMarkets(rows, "binance")).toHaveLength(0);
  });

  test("uses PURR/USDC transport for PURR and @index transport for other Hyperliquid spot markets, with assetCtxs read by market index (gaps after delistings)", () => {
    const contexts: Array<Record<string, unknown> | undefined> = [];
    contexts[0] = { midPx: "0.1", prevDayPx: "0.1", dayNtlVlm: "100", dayBaseVlm: "1000" };
    contexts[1] = { midPx: "0.01", prevDayPx: "0.02", dayNtlVlm: "5", dayBaseVlm: "500" };
    contexts[107] = { midPx: "20", prevDayPx: "10", dayNtlVlm: "1000", dayBaseVlm: "50" };
    const rows = normalizeSpotMarkets("Hyperliquid", [
      {
        tokens: [{ index: 0, name: "USDC" }, { index: 1, name: "PURR" }, { index: 2, name: "HYPE" }],
        universe: [
          { index: 0, name: "PURR/USDC", tokens: [1, 0] },
          { index: 107, name: "@107", tokens: [2, 0] },
        ],
      },
      contexts,
    ], 123);
    expect(rows[0]).toMatchObject({ pair: "PURR/USDC", rawSymbol: "PURR/USDC", marketKey: "PURR/USDC" });
    expect(rows[1]).toMatchObject({ pair: "HYPE/USDC", rawSymbol: "@107", marketKey: "@107", change24h: 100, quoteVolume: 1000, fetchedAt: 123 });
    expect(rows[1].midPrice).toBe(20);
  });

  test("normalizes documented Bitget field variants", () => {
    const rows = normalizeSpotMarkets("Bitget", { data: [{
      symbol: "BTCUSDT", lastPr: "100", bid1Pr: "99", ask1Pr: "101", change24h: "0.02",
      usdtVolume: "500", baseVolume: "5",
    }] }, 1);
    expect(rows[0]).toMatchObject({ bestBid: 99, bestAsk: 101, change24h: 2, quoteVolume: 500 });
  });

  test("retains Binance U and USD1 quote markets with exact transport decomposition", () => {
    const rows = normalizeSpotMarkets("Binance", [
      { symbol: "BTCU", lastPrice: "100", quoteVolume: "10", volume: "1" },
      { symbol: "BNBU", lastPrice: "20", quoteVolume: "20", volume: "2" },
      { symbol: "ETHUSD1", lastPrice: "5", quoteVolume: "30", volume: "3" },
    ], 1);

    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ pair: "BTC/U", baseAsset: "BTC", quoteAsset: "U", rawSymbol: "BTCU" });
    expect(rows[1]).toMatchObject({ pair: "BNB/U", baseAsset: "BNB", quoteAsset: "U", rawSymbol: "BNBU" });
    expect(rows[2]).toMatchObject({ pair: "ETH/USD1", baseAsset: "ETH", quoteAsset: "USD1", rawSymbol: "ETHUSD1" });
  });

  test("uses simple close-to-close sample variance annualized by sqrt(365)", () => {
    const closes = [100, 110, 99].map((close) => ({ close: String(close) }));
    const returns = [0.1, -0.1];
    const mean = (returns[0] + returns[1]) / 2;
    const expected = Math.sqrt(((returns[0] - mean) ** 2 + (returns[1] - mean) ** 2) / 1) * Math.sqrt(365) * 100;
    expect(calculateSpotHistoricalVolatility(closes)).toBeCloseTo(expected, 12);
    expect(calculateSpotHistoricalVolatility(closes.slice(0, 2))).toBeNull();
  });

  test("distinguishes simple-return volatility from log-return volatility on large moves", () => {
    const closes = [100, 200, 100].map((close) => ({ close: String(close) }));
    const simpleReturns = [1, -0.5];
    const mean = (simpleReturns[0] + simpleReturns[1]) / 2;
    const expected = Math.sqrt(((simpleReturns[0] - mean) ** 2 + (simpleReturns[1] - mean) ** 2)) * Math.sqrt(365) * 100;
    const priorLogResult = Math.sqrt(2) * Math.log(2) * Math.sqrt(365) * 100;
    const actual = calculateSpotHistoricalVolatility(closes);
    expect(actual).toBeCloseTo(expected, 10);
    expect(actual).not.toBeCloseTo(priorLogResult, 5);
  });

  test("reports zero for constant simple returns and preserves invalid-price filtering", () => {
    const constantReturn = [100, 110, 121, 133.1].map((close) => ({ close: String(close) }));
    expect(calculateSpotHistoricalVolatility(constantReturn)).toBeCloseTo(0, 10);
    const withInvalid = [100, 0, Number.NaN, 110, 121].map((close) => ({ close: String(close) }));
    // Invalid closes are filtered as before, leaving two consecutive 10% simple returns.
    expect(calculateSpotHistoricalVolatility(withInvalid)).toBeCloseTo(0, 10);
    expect(calculateSpotHistoricalVolatility([{ close: "100" }, { close: "110" }])).toBeNull();
  });

  test("normalizes Bybit V5 spot tickers, keeping only known-quote markets and decomposing BTCUSDT exactly", () => {
    const rows = normalizeSpotMarkets("Bybit", {
      retCode: 0,
      retMsg: "OK",
      result: { list: [
        { symbol: "BTCUSDT", lastPrice: "100", bid1Price: "99.5", ask1Price: "100.5", price24hPcnt: "0.025", turnover24h: "5000", volume24h: "50" },
        { symbol: "ETHUSDC", lastPrice: "2000", bid1Price: "1999", ask1Price: "2001", price24hPcnt: "-0.01", turnover24h: "3000", volume24h: "1.5" },
        { symbol: "1000PEPEUSDT", lastPrice: "0.01", bid1Price: "0.0099", ask1Price: "0.0101", price24hPcnt: "0.5", turnover24h: "700", volume24h: "70000" },
        { symbol: "NOPEXXX", lastPrice: "1", turnover24h: "1" },
      ] },
    }, 1);

    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      exchange: "Bybit", exchangeColor: "orange", pair: "BTC/USDT", baseAsset: "BTC", quoteAsset: "USDT",
      rawSymbol: "BTCUSDT", marketKey: "BTCUSDT", bestBid: 99.5, bestAsk: 100.5, midPrice: 100,
      change24h: 2.5, quoteVolume: 5000, baseVolume: 50, fetchedAt: 1,
    });
    expect(rows[1]).toMatchObject({ pair: "ETH/USDC", baseAsset: "ETH", quoteAsset: "USDC", change24h: -1 });
    expect(rows[2]).toMatchObject({ pair: "1000PEPE/USDT", baseAsset: "1000PEPE", quoteAsset: "USDT" });
  });

  test("participates in fetchAllSpotMarkets through the direct-first transport", async () => {
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).includes("api.bybit.com")) {
        return Response.json({ retCode: 0, result: { list: [
          { symbol: "BTCUSDT", lastPrice: "100", bid1Price: "99.5", ask1Price: "100.5", price24hPcnt: "0.025", turnover24h: "5000", volume24h: "50" },
        ] } });
      }
      return Response.json([]);
    });
    const rows = await fetchAllSpotMarkets();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ exchange: "Bybit", pair: "BTC/USDT", rawSymbol: "BTCUSDT", marketKey: "BTCUSDT" });
  });

  test("reads Bybit best bid/ask from the V5 book envelope for spot detail", async () => {
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/v5/market/kline")) return Response.json({ retCode: 0, result: { list: [] } });
      return Response.json({ retCode: 0, result: { s: "BTCUSDT", b: [["99", "3"]], a: [["101", "3"]] } });
    });
    const detail = await fetchSpotDetail({ ...row, exchange: "Bybit", exchangeColor: "orange", rawSymbol: "BTCUSDT", marketKey: "BTCUSDT" }, undefined);
    expect(detail.bestBid).toBe(99);
    expect(detail.bestAsk).toBe(101);
    expect(detail.topSpread).toBeCloseTo(2, 10);
    expect(detail.historicalVolatility).toBeNull();
  });

  test("uses populated orderbook BBO without requesting Bitget metadata", async () => {
    const urls: string[] = [];
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/api/v2/spot/market/orderbook")) return Response.json({ data: { bids: [["99", "1"]], asks: [["101", "1"]] } });
      return Response.json({ data: [] });
    });
    const detail = await fetchSpotDetail(bitgetRow);
    expect(detail).toMatchObject({ bestBid: 99, bestAsk: 101, topSpreadSource: "orderbook" });
    expect(urls.some((url) => url.includes("/api/v3/market/instruments"))).toBe(false);
  });

  test("guards Bitget ticker BBO fallback with an exact reality instrument match", async () => {
    const cases: Array<[string, unknown, boolean]> = [
      ["yes", { data: [{ symbol: "BTCUSDT", isReality: "yes" }] }, true],
      ["no", { data: [{ symbol: "BTCUSDT", isReality: "no" }] }, false],
      ["missing", { data: [{ symbol: "BTCUSDT" }] }, false],
      ["mismatched", { data: [{ symbol: "ETHUSDT", isReality: "yes" }] }, false],
    ];
    for (const [, metadata, shouldFallback] of cases) {
      (globalThis.fetch as { mockRestore?: () => void }).mockRestore?.();
      spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("/api/v3/market/instruments")) return Response.json(metadata);
        if (url.includes("/api/v2/spot/market/orderbook")) return Response.json({ data: { bids: [], asks: [] } });
        return Response.json({ data: [] });
      });
      const detail = await fetchSpotDetail(bitgetRow);
      expect(detail.topSpreadSource).toBe(shouldFallback ? "ticker-bbo" : null);
      if (shouldFallback) expect(detail.topSpread).toBeCloseTo(2, 10);
      else expect(detail.topSpread).toBeNull();
      expect(detail.bestBid).toBe(shouldFallback ? 99 : undefined);
      expect(detail.bestAsk).toBe(shouldFallback ? 101 : undefined);
    }
  });

  test("treats Bitget metadata failure as best effort", async () => {
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v3/market/instruments")) throw new Error("metadata unavailable");
      if (url.includes("/api/v2/spot/market/orderbook")) return Response.json({ data: { bids: [], asks: [] } });
      return Response.json({ data: [] });
    });
    await expect(fetchSpotDetail(bitgetRow)).resolves.toMatchObject({ topSpread: null, topSpreadSource: null });
  });

  test("does not use ticker fallback for a non-Bitget empty book", async () => {
    const urls: string[] = [];
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/api/v3/depth")) return Response.json({ bids: [], asks: [] });
      return Response.json([]);
    });
    const detail = await fetchSpotDetail(row);
    expect(detail).toMatchObject({ topSpread: null, topSpreadSource: null });
    expect(urls.some((url) => url.includes("/api/v3/market/instruments"))).toBe(false);
  });
});

afterEach(() => {
  (globalThis.fetch as { mockRestore?: () => void }).mockRestore?.();
  clearBitgetRealityCache();
});

describe("Bitget Reality token pricing", () => {
  test("parses Reality symbols from the bulk Bitget instruments response", async () => {
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/v3/market/instruments")) {
        return Response.json({ data: [
          { symbol: "RAAPLUSDT", isReality: "yes" },
          { symbol: "RNVDAUSDT", isReality: "yes" },
          { symbol: "BTCUSDT", isReality: "no" },
        ] });
      }
      return Response.json({ data: [] });
    });
    const symbols = await getBitgetRealitySymbols();
    expect(symbols.has("RAAPLUSDT")).toBe(true);
    expect(symbols.has("RNVDAUSDT")).toBe(true);
    expect(symbols.has("BTCUSDT")).toBe(false);
  });

  test("marks Bitget Reality tokens during universe loading", async () => {
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("api.bitget.com") && url.includes("/instruments")) {
        return Response.json({ data: [{ symbol: "RAAPLUSDT", isReality: "yes" }] });
      }
      if (url.includes("api.bitget.com") && url.includes("/tickers")) {
        return Response.json({ data: [{ symbol: "RAAPLUSDT", lastPr: "100", bidPr: "99.9", askPr: "100.1" }] });
      }
      return Response.json({ data: [] });
    });
    const rows = await fetchAllSpotMarkets();
    const raapl = rows.find((market) => market.rawSymbol === "RAAPLUSDT");
    expect(raapl?.isRealityToken).toBe(true);
    expect(rows.filter((market) => market.exchange === "Bitget").every((market) => market.isRealityToken !== true || market.rawSymbol === "RAAPLUSDT")).toBe(true);
  });

  test("prioritizes ticker BBO for Reality tokens without requesting the order book", async () => {
    const urls: string[] = [];
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      urls.push(url);
      return Response.json({ data: [] });
    });
    const detail = await fetchSpotDetail({
      ...bitgetRow, isRealityToken: true, bestBid: 309.79, bestAsk: 309.8,
    }, undefined, "normal", FRIDAY);
    expect(detail).toMatchObject({ topSpreadSource: "ticker-bbo", bestBid: 309.79, bestAsk: 309.8 });
    expect(detail.topSpread).toBeCloseTo(((309.8 - 309.79) / ((309.79 + 309.8) / 2)) * 100, 6);
    expect(urls.some((url) => url.includes("orderbook"))).toBe(false);
    expect(urls.some((url) => url.includes("/api/v3/market/instruments"))).toBe(false);
  });

  test("falls back to the order book when a Reality token has no ticker BBO", async () => {
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("orderbook")) return Response.json({ data: { bids: [["99", "1"]], asks: [["101", "1"]] } });
      return Response.json({ data: [] });
    });
    const detail = await fetchSpotDetail({ ...bitgetRow, isRealityToken: true, bestBid: undefined, bestAsk: undefined }, undefined, "normal", FRIDAY);
    expect(detail).toMatchObject({ topSpreadSource: "orderbook", bestBid: 99, bestAsk: 101 });
  });

  test("uses Bitget public V3 b/a depth for Reality Top on UTC weekends, regardless of RPI mode", async () => {
    const urls: string[] = [];
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/api/v3/market/orderbook")) return Response.json({ data: { b: [["99", "1"]], a: [["101", "1"]] } });
      return Response.json({ data: [] });
    });
    const detail = await fetchSpotDetail({ ...bitgetRow, isRealityToken: true }, undefined, "rpi", SATURDAY);
    expect(detail).toMatchObject({ topSpreadSource: "reality-v3", bookSource: "reality-v3", bestBid: 99, bestAsk: 101 });
    expect(urls.some((url) => url.includes("/api/v3/market/orderbook") && url.includes("category=SPOT") && url.includes("limit=1"))).toBe(true);
    expect(urls.some((url) => url.includes("/api/v2/spot/market/orderbook") || url.includes("rpi-orderbook"))).toBe(false);
  });

  test("does not expose ticker BBO or legacy V2 depth when weekend Reality V3 depth is empty or fails", async () => {
    for (const response of [
      Response.json({ data: { b: [], a: [] } }),
      new Response(null, { status: 503 }),
    ]) {
      (globalThis.fetch as { mockRestore?: () => void }).mockRestore?.();
      const urls: string[] = [];
      spyOn(globalThis, "fetch").mockImplementation(async (input) => {
        const url = String(input);
        urls.push(url);
        if (url.includes("/api/v3/market/orderbook")) return response;
        return Response.json({ data: [] });
      });
      const detail = await fetchSpotDetail({ ...bitgetRow, isRealityToken: true }, undefined, "rpi", SUNDAY);
      expect(detail.topSpread).toBeNull();
      expect(detail.topSpreadSource).toBeNull();
      expect(detail.bestBid).toBeUndefined();
      expect(detail.bestAsk).toBeUndefined();
      expect(urls.some((url) => url.includes("/api/v2/spot/market/orderbook") || url.includes("rpi-orderbook"))).toBe(false);
    }
  });

  test("keeps weekday ticker BBO and non-Reality Bitget V2 behavior unchanged", async () => {
    spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ data: [] }));
    const ticker = await fetchSpotDetail({ ...bitgetRow, isRealityToken: true }, undefined, "rpi", FRIDAY);
    expect(ticker.topSpreadSource).toBe("ticker-bbo");

    (globalThis.fetch as { mockRestore?: () => void }).mockRestore?.();
    const urls: string[] = [];
    spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.includes("/api/v2/spot/market/orderbook")) return Response.json({ data: { bids: [["99", "1"]], asks: [["101", "1"]] } });
      return Response.json({ data: [] });
    });
    const normal = await fetchSpotDetail({ ...bitgetRow, isRealityToken: false }, undefined, "normal", SATURDAY);
    expect(normal.topSpreadSource).toBe("orderbook");
    expect(urls.some((url) => url.includes("/api/v2/spot/market/orderbook"))).toBe(true);
    expect(urls.some((url) => url.includes("/api/v3/market/orderbook"))).toBe(false);
  });
});
