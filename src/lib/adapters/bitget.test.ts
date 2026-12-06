import { describe, expect, spyOn, test } from "bun:test";
import {
  buildBitgetProxyUrl,
  buildBitgetUrl,
  computeBitgetBboSpread,
  computeBitgetImpactSpread,
  computeBitgetImpactSpreadDetail,
  createBitgetRequest,
  createBitgetScheduler,
  fetchBitgetCandles,
  fetchBitgetCanonicalRates,
  fetchBitgetOrderBook,
  fetchBitgetCanonicalDetail,
  fetchBitgetFundingHistory,
  fetchBitgetImpactSpread,
  fetchBitgetImpactSpreadDetail,
  fetchLatestBitgetSettlement,
  latestBitgetFundingPoint,
  normalizeBitgetCandles,
  normalizeBitgetFundingHistory,
  normalizeBitgetFundingRows,
  normalizeBitgetOrderBook,
  normalizeBitgetRpiOrderBook,
  parseBitgetList,
  selectBitgetDetailCandles,
  isBitgetProxyEligibleFailure,
  type BitgetRequest,
} from "./bitget";
import { computeOrderBookImpactDetail, computeOrderBookImpactSpread, resolvePerpImpactDepth } from "../order-book-impact";

describe("Bitget successful-payload parsing and list normalization", () => {
  test("loads isolated product catalogues and excludes delivery and offline contracts", async () => {
    const calls: Array<[string, Record<string, string>]> = [];
    const request: BitgetRequest = async (action, params) => {
      calls.push([action, params]);
      if (action === "instruments") return [
        { symbol: "BTCUSD_CM", baseCoin: "BTC", type: "perpetual", status: "online" },
        { symbol: "BTCCMZ26", baseCoin: "BTC", type: "delivery", status: "online" },
        { symbol: "ETHUSD_CM", baseCoin: "ETH", type: "perpetual", status: "offline" },
      ];
      if (action === "tickers") return [{ symbol: "BTCUSD_CM", markPrice: "100", openInterest: "2", turnover24h: "500" }];
      return [{ symbol: "BTCUSD_CM", fundingRate: "0.01" }];
    };
    const rows = await fetchBitgetCanonicalRates(undefined, request, "COIN-FUTURES");
    expect(calls.map(([, params]) => params)).toEqual([{ category: "COIN-FUTURES" }, { category: "COIN-FUTURES" }, { category: "COIN-FUTURES" }]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rawSymbol: "BTCUSD_CM", openInterest: 2, notionalValue: 200, quoteVolume: 500 });
  });

  test("routes categories on both transport legs and normalizes inverse books by level price", async () => {
    for (const [symbol, category] of [["BTCUSD_CM", "COIN-FUTURES"], ["BTCPERP", "USDC-FUTURES"], ["BTCUSDT", "USDT-FUTURES"]]) {
      const urls: string[] = [];
      const request = createBitgetRequest({ fetchJson: async (url) => { urls.push(url); if (urls.length === 1) throw new Error("network"); return {}; } });
      await request("history-fund-rate", { symbol });
      expect(new URL(urls[0]).searchParams.get("category")).toBe(category);
      expect(new URL(urls[1], "http://localhost").searchParams.get("category") ?? "USDT-FUTURES").toBe(category);
    }
    const request: BitgetRequest = async (action) => action === "rpi-orderbook"
      ? { a: [["100", "200", "100"]], b: [["50", "50", "50"]] }
      : { a: [["100", "300"]], b: [["50", "100"]] };
    expect(await fetchBitgetOrderBook("BTCUSD_CM", 100, undefined, request)).toEqual({ asks: [{ price: 100, baseQty: 3 }], bids: [{ price: 50, baseQty: 2 }] });
    expect(await fetchBitgetOrderBook("BTCUSD_CM", 100, undefined, request, "rpi")).toEqual({ asks: [{ price: 100, baseQty: 3 }], bids: [{ price: 50, baseQty: 2 }] });
    expect((await fetchBitgetOrderBook("BTCPERP", 100, undefined, request)).asks[0].baseQty).toBe(300);
  });
  test("rejects envelopes and malformed successful payloads", () => {
    expect(() => parseBitgetList({ code: "00000", data: [] })).toThrow();
    expect(() => parseBitgetList({ nope: [] })).toThrow();
  });

  test("uses online perpetual instruments as the intersected universe", () => {
    const rows = normalizeBitgetFundingRows(
      [
        { symbol: "BTCUSDT", baseCoin: "BTC", type: "perpetual", status: "online", symbolType: "crypto", fundInterval: "4", quantityMultiplier: "999" },
        { symbol: "OFFUSDT", baseCoin: "OFF", type: "perpetual", status: "offline" },
        { symbol: "DELIVERY", baseCoin: "DEL", type: "delivery", status: "online" },
        { symbol: "NOFUND", baseCoin: "NO", type: "perpetual", status: "online" },
      ],
      [{ symbol: "BTCUSDT", lastPrice: "102", openPrice24h: "100", markPrice: "101", indexPrice: "100.5", price24hPcnt: "0.025", turnover24h: "12345", openInterest: "7", bid1Price: "100", ask1Price: "102" }, { symbol: "NOFUND" }],
      [{ symbol: "BTCUSDT", fundingRate: "0.0001", fundingRateInterval: "2" }],
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ symbol: "BTC", rawSymbol: "BTCUSDT", marketKey: "BTCUSDT", fundingRate: 0.0001, predictedFundingRate: 0.0001, fundingIntervalSeconds: 7200, change24h: 2.5, quoteVolume: 12345, openInterest: 7, notionalValue: 707, assetCategory: "Crypto", bestBid: 100, bestAsk: 102 });
  });

  test("applies interval precedence, fallback change, and category mapping", () => {
    const instruments = [
      { symbol: "A", baseCoin: "A", type: "perpetual", status: "online", fundInterval: "1", category: "stock" },
      { symbol: "B", baseCoin: "B", type: "perpetual", status: "online", fundInterval: "bad", category: "metal" },
      { symbol: "C", baseCoin: "C", type: "perpetual", status: "online", category: "mystery" },
    ];
    const tickers = instruments.map(({ symbol }) => ({ symbol, lastPr: "110", open24h: "100", markPrice: "10", turnover24h: "1", openInterest: "2" }));
    const funding = [{ symbol: "A", fundingRate: "1", fundingRateInterval: "bad" }, { symbol: "B", fundingRate: "1" }, { symbol: "C", fundingRate: "1" }];
    const rows = normalizeBitgetFundingRows(instruments, tickers, funding);
    expect(rows.map((row) => row.fundingIntervalSeconds)).toEqual([3600, 28800, 28800]);
    expect(rows.map((row) => row.assetCategory)).toEqual(["股票/指数", "商品", "其他"]);
    expect(rows[0].change24h).toBe(10);
  });

  test("retains an observed zero live rate but drops missing and non-finite rates", () => {
    const instruments = [
      { symbol: "ZEROUSDT", baseCoin: "ZERO", type: "perpetual", status: "online" },
      { symbol: "MISSINGUSDT", baseCoin: "MISSING", type: "perpetual", status: "online" },
      { symbol: "BADUSDT", baseCoin: "BAD", type: "perpetual", status: "online" },
    ];
    const tickers = instruments.map(({ symbol }) => ({ symbol, markPrice: "10" }));
    const rows = normalizeBitgetFundingRows(instruments, tickers, [
      { symbol: "ZEROUSDT", fundingRate: "0" },
      { symbol: "MISSINGUSDT" },
      { symbol: "BADUSDT", fundingRate: "NaN" },
    ]);

    expect(rows.map((row) => [row.symbol, row.fundingRate, row.predictedFundingRate])).toEqual([["ZERO", 0, 0]]);
  });

  test("propagates positive and negative live rates as predicted rates", () => {
    const rows = normalizeBitgetFundingRows(
      [
        { symbol: "POSUSDT", baseCoin: "POS", type: "perpetual", status: "online" },
        { symbol: "NEGUSDT", baseCoin: "NEG", type: "perpetual", status: "online" },
      ],
      [
        { symbol: "POSUSDT", markPrice: "10" },
        { symbol: "NEGUSDT", markPrice: "10" },
      ],
      [
        { symbol: "POSUSDT", fundingRate: "0.001" },
        { symbol: "NEGUSDT", fundingRate: "-0.002" },
      ],
    );

    expect(rows.map((row) => [row.fundingRate, row.predictedFundingRate])).toEqual([
      [0.001, 0.001],
      [-0.002, -0.002],
    ]);
  });
});

describe("Bitget funding history", () => {
  const hour = 3_600_000;

  test("rejects missing and blank rates while retaining string zero", () => {
    expect(normalizeBitgetFundingHistory({ resultList: [
      { fundingRateTimestamp: "100", fundingRate: "" },
      { fundingRateTimestamp: "200" },
      { fundingRateTimestamp: "300", fundingRate: "0" },
    ] })).toEqual([{ timestamp: 300, fundingRate: 0 }]);
  });

  test("accepts the official resultList/fundingRateTimestamp shape and counts resultList for pagination", async () => {
    const calls: number[] = [];
    const request: BitgetRequest = async (_action, params) => {
      const page = Number(params.cursor);
      calls.push(page);
      if (page === 1) return { resultList: Array.from({ length: 100 }, (_, index) => ({ symbol: "BTCUSDT", fundingRateTimestamp: String(200 - index), fundingRate: String(index / 1000) })) };
      return { resultList: [{ symbol: "BTCUSDT", fundingRateTimestamp: "101", fundingRate: "9" }, { symbol: "BTCUSDT", fundingRateTimestamp: "100", fundingRate: "0.5" }, { symbol: "BTCUSDT", fundingRateTimestamp: "99", fundingRate: "0.6" }] };
    };
    const rows = await fetchBitgetFundingHistory("BTCUSDT", { cutoffTime: 100, request });
    expect(calls).toEqual([1, 2]);
    expect(rows[0].timestamp).toBe(100);
    expect(rows.filter((row) => row.timestamp === 101)).toHaveLength(1);
    expect(latestBitgetFundingPoint(rows)?.timestamp).toBe(200);
  });

  test("stops when a full page makes no timestamp progress", async () => {
    let calls = 0;
    const request: BitgetRequest = async () => {
      calls += 1;
      return Array.from({ length: 100 }, () => ({ fundingTime: 100, fundingRate: "0.1" }));
    };
    await fetchBitgetFundingHistory("BTCUSDT", { request });
    expect(calls).toBe(2);
  });

  test("honors the explicit page budget while cursor timestamps keep progressing", async () => {
    let calls = 0;
    const request: BitgetRequest = async (_action, params) => {
      calls += 1;
      const page = Number(params.cursor);
      return {
        resultList: Array.from({ length: 100 }, (_, index) => ({
          fundingRateTimestamp: String(100_000 - (page * 100 + index)),
          fundingRate: "0.1",
        })),
      };
    };
    await fetchBitgetFundingHistory("BTCUSDT", { cutoffTime: 0, maxPages: 3, request });
    expect(calls).toBe(3);
  });

  test("current 8h metadata does not truncate historical 1h funding before the cutoff", async () => {
    const now = Date.UTC(2026, 6, 15);
    const cutoffTime = now - 30 * 86_400_000;
    let fundingCalls = 0;
    const request: BitgetRequest = async (action, params) => {
      if (action === "history-fund-rate") {
        fundingCalls += 1;
        const page = Number(params.cursor);
        const end = now - (page - 1) * 100 * hour;
        return {
          resultList: Array.from({ length: 100 }, (_, index) => ({
            fundingRateTimestamp: String(end - index * hour),
            fundingRate: "0.0001",
          })),
        };
      }
      return [];
    };
    const detail = await fetchBitgetCanonicalDetail({
      symbol: "BTC", rawSymbol: "BTCUSDT", marketKey: "BTCUSDT",
      fundingIntervalSeconds: 8 * 3600, bestBid: 99, bestAsk: 101,
    }, "1d", { now, request });

    expect(fundingCalls).toBe(8);
    expect(detail.fundingHistory.at(0)?.timestamp).toBeGreaterThanOrEqual(cutoffTime - 8 * hour);
    expect(detail.fundingHistory.at(-1)?.timestamp).toBe(now);
  });

  test("uses the captured now and an 8h historical buffer for current 1h funding", async () => {
    const now = Date.UTC(2026, 6, 15);
    const boundary = now - 30 * 86_400_000 - 8 * hour;
    const request: BitgetRequest = async (action) => action === "history-fund-rate"
      ? { resultList: [
        { fundingRateTimestamp: String(now + hour), fundingRate: "0.3" },
        { fundingRateTimestamp: String(now), fundingRate: "0.1" },
        { fundingRateTimestamp: String(boundary), fundingRate: "0.2" },
      ] }
      : [];

    const detail = await fetchBitgetCanonicalDetail({
      symbol: "BTC", rawSymbol: "BTCUSDT", marketKey: "BTCUSDT",
      fundingIntervalSeconds: 3600, bestBid: 99, bestAsk: 101,
    }, "1d", { now, request });

    expect(detail.fundingHistory.at(0)?.timestamp).toBe(boundary);
    expect(detail.fundingHistory.at(-1)?.timestamp).toBe(now);
    expect(detail.lastSettlementRate).toBe(0.1);
  });

  test("strict cutoff coverage fail-closes a page-capped partial result while non-strict keeps it", async () => {
    const request: BitgetRequest = async () => ({
      resultList: Array.from({ length: 100 }, (_, index) => ({
        fundingRateTimestamp: String(1000 - index), fundingRate: "0.1",
      })),
    });
    const strict = await fetchBitgetFundingHistory("BTCUSDT", {
      cutoffTime: 500, maxPages: 1, request, requireCutoffCoverage: true,
    });
    const partial = await fetchBitgetFundingHistory("BTCUSDT", {
      cutoffTime: 500, maxPages: 1, request,
    });
    expect(strict).toEqual([]);
    expect(partial).toHaveLength(100);
  });

  test("strict cutoff coverage rejects empty or short pages before the cutoff", async () => {
    const cutoffTime = 500;
    await expect(fetchBitgetFundingHistory("BTCUSDT", {
      cutoffTime, request: async () => ({ resultList: [] }), requireCutoffCoverage: true,
    })).resolves.toEqual([]);
    await expect(fetchBitgetFundingHistory("BTCUSDT", {
      cutoffTime,
      request: async () => ({ resultList: [{ fundingRateTimestamp: "999", fundingRate: "0.1" }] }),
      requireCutoffCoverage: true,
    })).resolves.toEqual([]);
  });

  test("strict cutoff coverage returns window points once a valid oldest row reaches it", async () => {
    await expect(fetchBitgetFundingHistory("BTCUSDT", {
      cutoffTime: 950,
      request: async () => ({
        resultList: [
          { fundingRateTimestamp: "1000", fundingRate: "0.1" },
          { fundingRateTimestamp: "900", fundingRate: "0.2" },
        ],
      }),
      requireCutoffCoverage: true,
    })).resolves.toEqual([{ timestamp: 1000, fundingRate: 0.1 }]);
  });

  test("latest settlement helper issues exactly cursor=1/limit=1 once", async () => {
    const calls: Array<{ action: string; params: Record<string, string> }> = [];
    const request: BitgetRequest = async (action, params) => {
      calls.push({ action, params });
      return { resultList: [{ fundingRateTimestamp: "1234", fundingRate: "0.001" }] };
    };
    await expect(fetchLatestBitgetSettlement("BTCUSDT", { request })).resolves.toEqual({ timestamp: 1234, fundingRate: 0.001 });
    expect(calls).toEqual([{ action: "history-fund-rate", params: { symbol: "BTCUSDT", cursor: "1", limit: "1" } }]);
  });
});

describe("Bitget candles and books", () => {
  test.each([
    ["1d", 30],
    ["4h", 180],
    ["1h", 720],
  ] as const)("retains the full 30-day %s candle budget", (interval, expected) => {
    const candles = Array.from({ length: 800 }, (_, index) => ({
      openTime: index,
      closeTime: index,
      open: "1",
      high: "1",
      low: "1",
      close: "1",
      volume: "1",
    }));

    const selected = selectBitgetDetailCandles(candles, interval);
    expect(selected).toHaveLength(expected);
    expect(selected[0].openTime).toBe(800 - expected);
    expect(selectBitgetDetailCandles(candles.slice(0, expected - 1), interval)).toHaveLength(expected - 1);
  });

  test("maps base volume and official quote turnover with interval close time", () => {
    const rows = normalizeBitgetCandles([[1_000_000, "1", "3", "0.5", "2", "7", "14"]], "1h");
    expect(rows[0]).toMatchObject({ openTime: 1_000_000, closeTime: 4_599_999, volume: "7", quoteVolume: "14" });
  });

  test("routes daily and weekly candles to official UTC intervals without 4H transport", async () => {
    const monday = Date.UTC(2026, 6, 13);
    const calls: Array<{ action: string; params: Record<string, string> }> = [];
    const request: BitgetRequest = async (action, params) => {
      calls.push({ action, params });
      return [[monday, "1", "3", "0.5", "2", "7", "14"]];
    };
    await fetchBitgetCandles("BTCUSDT", "1d", { startTime: monday, endTime: monday + 86_400_000, request });
    const weekly = await fetchBitgetCandles("BTCUSDT", "1w", {
      startTime: monday,
      endTime: monday + 2 * 86_400_000,
      request,
    });
    expect(calls.map(({ params }) => params.interval)).toEqual(["1Dutc", "1Wutc"]);
    expect(calls.every(({ params }) => params.interval !== "4H")).toBe(true);
    expect(weekly).toHaveLength(1);
    expect(weekly[0]).toMatchObject({ openTime: monday, closeTime: monday + 7 * 86_400_000 - 1, volume: "7", quoteVolume: "14" });
  });

  test("uses endpoint-specific bounds without missing a seam candle", async () => {
    const minute = 60_000;
    const endTime = Math.floor(2_000_000_000_000 / minute) * minute;
    const startTime = endTime - 250 * minute;
    const calls: Array<{ action: string; params: Record<string, string> }> = [];
    const request: BitgetRequest = async (action, params) => {
      calls.push({ action, params });
      const start = Number(params.startTime);
      const end = Number(params.endTime);
      const first = action === "candles" ? end : end - minute;
      const last = action === "candles" ? start + minute : start;
      return Array.from({ length: Math.floor((first - last) / minute) + 1 }, (_, index) => [first - index * minute, "1", "1", "1", "1", "1"]);
    };
    const rows = await fetchBitgetCandles("BTCUSDT", "1m", { startTime, endTime, request });
    expect(rows.map((row) => row.openTime)).toEqual(Array.from({ length: 251 }, (_, index) => startTime + index * minute));
    expect(calls[1]).toMatchObject({ action: "history-candles", params: { endTime: String(endTime - 99 * minute) } });
  });

  test.each([
    ["1d", 86_400_000, "1Dutc", 250],
    ["1w", 7 * 86_400_000, "1Wutc", 200],
  ] as const)("reaches the requested %s UTC cutoff with realistic recent/history windows", async (interval, ms, api, count) => {
    const endTime = interval === "1w" ? Date.UTC(2026, 6, 13) : Date.UTC(2026, 6, 15);
    const startTime = endTime - (count - 1) * ms;
    const request: BitgetRequest = async (action, params) => {
      expect(params.interval).toBe(api);
      const start = Number(params.startTime);
      const end = Number(params.endTime);
      const first = action === "candles" ? end : end - ms;
      const last = action === "candles" ? start + ms : start;
      return Array.from({ length: Math.floor((first - last) / ms) + 1 }, (_, index) => [first - index * ms, "1", "1", "1", "1", "1"]);
    };
    const rows = await fetchBitgetCandles("BTCUSDT", interval, { startTime, endTime, request });
    expect(rows).toHaveLength(count);
    expect(rows[0].openTime).toBe(startTime);
    expect(rows.at(-1)?.openTime).toBe(endTime);
  });

  test.each([
    ["1d", "1Dutc", 3_000],
    ["1w", "1Wutc", 430],
  ] as const)("reaches the configured %s history cap without a seam short-page", async (interval, api, cap) => {
    const ms = interval === "1d" ? 86_400_000 : 7 * 86_400_000;
    const endTime = interval === "1d" ? Date.UTC(2026, 6, 15) : Date.UTC(2026, 6, 13);
    const request: BitgetRequest = async (action, params) => {
      expect(params.interval).toBe(api);
      const start = Number(params.startTime);
      const end = Number(params.endTime);
      const first = action === "candles" ? end : end - ms;
      const last = action === "candles" ? start + ms : start;
      return Array.from({ length: Math.floor((first - last) / ms) + 1 }, (_, index) => [first - index * ms, "1", "1", "1", "1", "1"]);
    };
    const rows = await fetchBitgetCandles("BTCUSDT", interval, { endTime, request });
    expect(rows).toHaveLength(cap);
    expect(rows.every((row, index) => index === 0 || row.openTime - rows[index - 1].openTime === ms)).toBe(true);
    expect(rows.at(-1)?.openTime).toBe(endTime);
  });

  test("normalizes book quantities as base quantities without a multiplier", () => {
    expect(normalizeBitgetOrderBook({ a: [["101", "2.5"]], b: [["100", "3"]] })).toEqual({
      asks: [{ price: 101, baseQty: 2.5 }], bids: [{ price: 100, baseQty: 3 }],
    });
  });

  test("merges non-RPI and RPI quantities in the RPI order book", () => {
    expect(normalizeBitgetRpiOrderBook({ a: [["101", "2.5", "0.5"]], b: [["100", "3", "1"]] })).toEqual({
      asks: [{ price: 101, baseQty: 3 }], bids: [{ price: 100, baseQty: 4 }],
    });
    expect(normalizeBitgetRpiOrderBook({ a: [], b: [] })).toEqual({ asks: [], bids: [] });
  });

  test("requests the RPI order book action and clamps depth to 200 levels", async () => {
    const seen: Array<{ action: string; params: Record<string, string> }> = [];
    const request: BitgetRequest = async (action, params) => {
      seen.push({ action, params });
      return {
        a: [["101", "2.5", "0.5"], ["102", "10", "0"], ["103", "10", "0"]],
        b: [["100", "3", "1"], ["99", "10", "0"], ["98", "10", "0"]],
      };
    };
    const detail = await fetchBitgetImpactSpreadDetail("BTCUSDT", 1000, undefined, request, resolvePerpImpactDepth("Bitget", "max"), "rpi");
    expect(seen).toHaveLength(1);
    expect(seen[0].action).toBe("rpi-orderbook");
    expect(seen[0].params.limit).toBe("200"); // max 1000 → RPI cap 200
    expect(detail !== null && typeof detail === "object").toBe(true);
    if (detail !== null && typeof detail === "object") {
      expect(detail.bidPrice).toBeLessThan(detail.askPrice);
      expect(detail.spread).toBeGreaterThan(0);
    }
  });

  test("computes BBO and base-quantity impact spreads", () => {
    expect(computeBitgetBboSpread(99, 101)).toBe(2);
    expect(computeBitgetImpactSpread({
      bids: [{ price: 99, baseQty: 20 }],
      asks: [{ price: 101, baseQty: 20 }],
    }, 1000)).toBeCloseTo(2, 10);
    expect(computeBitgetImpactSpread({
      bids: [{ price: 99, baseQty: 1 }],
      asks: [{ price: 101, baseQty: 20 }],
    }, 1000)).toBe("insufficient");
  });

  test("delegates impact math to the shared unsorted-book calculation", () => {
    const book = {
      bids: [{ price: 99, baseQty: 20 }, { price: 100, baseQty: 1 }],
      asks: [{ price: 102, baseQty: 20 }, { price: 101, baseQty: 1 }],
    };
    const sharedBook = {
      bids: book.bids.map((level) => ({ price: level.price, quantity: level.baseQty })),
      asks: book.asks.map((level) => ({ price: level.price, quantity: level.baseQty })),
    };
    expect(computeBitgetImpactSpread(book, 1000)).toBe(computeOrderBookImpactSpread(sharedBook, 1000));
    expect(computeBitgetImpactSpreadDetail(book, 1000)).toEqual(computeOrderBookImpactDetail(sharedBook, 1000));
  });

  test("uses the centralized Bitget perpetual impact depth", async () => {
    let requestedLimit: string | undefined;
    const request: BitgetRequest = async (action, params) => {
      expect(action).toBe("orderbook");
      requestedLimit = params.limit;
      return { bids: [["99", "20"]], asks: [["101", "20"]] };
    };
    await fetchBitgetImpactSpread("BTCUSDT", 1000, undefined, request);
    expect(requestedLimit).toBe(String(resolvePerpImpactDepth("Bitget")));
  });

  test("propagates an explicitly requested maximum Bitget depth", async () => {
    let requestedLimit: string | undefined;
    const request: BitgetRequest = async (_action, params) => {
      requestedLimit = params.limit;
      return { bids: [["99", "20"]], asks: [["101", "20"]] };
    };
    await fetchBitgetImpactSpread("BTCUSDT", 1000, undefined, request, resolvePerpImpactDepth("Bitget", "max"));
    expect(requestedLimit).toBe("1000");
  });

  test("detail fetch mirrors the spread fetch with the same request overloads", async () => {
    const requestedLimits: string[] = [];
    const request: BitgetRequest = async (_action, params) => {
      expect(_action).toBe("orderbook");
      requestedLimits.push(params.limit);
      return { bids: [["99", "20"]], asks: [["101", "20"]] };
    };
    const standard = await fetchBitgetImpactSpreadDetail("BTCUSDT", 1000, undefined, request);
    const max = await fetchBitgetImpactSpreadDetail("BTCUSDT", 1000, undefined, request, resolvePerpImpactDepth("Bitget", "max"));
    expect(requestedLimits).toEqual([String(resolvePerpImpactDepth("Bitget")), "1000"]);
    expect(standard).not.toBeNull();
    expect(max).not.toBeNull();
  });
});

describe("Bitget canonical detail degradation", () => {
  const now = Date.UTC(2026, 6, 15);
  const row = {
    symbol: "BTC",
    rawSymbol: "BTCUSDT",
    marketKey: "BTCUSDT",
    fundingIntervalSeconds: 8 * 3600,
    bestBid: 99,
    bestAsk: 101,
  };

  test("preserves funding, settlement, and BBO when candles fail ordinarily", async () => {
    const candleFailure = new Error("candles unavailable");
    const warning = spyOn(console, "warn").mockImplementation(() => undefined);
    const request: BitgetRequest = async (action) => {
      if (action === "history-fund-rate") {
        return {
          resultList: [
            { fundingRateTimestamp: String(now - 1000), fundingRate: "0.001" },
            { fundingRateTimestamp: String(now - 31 * 86_400_000), fundingRate: "0" },
          ],
        };
      }
      throw candleFailure;
    };

    try {
      const detail = await fetchBitgetCanonicalDetail(row, "1d", { now, request });
      expect(detail.candles).toEqual([]);
      expect(detail.fundingHistory).toEqual([{ timestamp: now - 1000, fundingRate: 0.001 }]);
      expect(detail.lastSettlementRate).toBe(0.001);
      expect(detail.bidAskSpread).toBe(2);
      expect(warning).toHaveBeenCalledTimes(1);
    } finally {
      warning.mockRestore();
    }
  });

  test("still rejects candle aborts", async () => {
    const abort = new DOMException("caller canceled", "AbortError");
    const request: BitgetRequest = async (action) => {
      if (action === "history-fund-rate") return { resultList: [] };
      throw abort;
    };

    await expect(fetchBitgetCanonicalDetail(row, "1d", { now, request })).rejects.toBe(abort);
  });

  test("still rejects required funding history failures", async () => {
    const fundingFailure = new Error("funding unavailable");
    const request: BitgetRequest = async (action) => {
      if (action === "history-fund-rate") throw fundingFailure;
      return [];
    };

    await expect(fetchBitgetCanonicalDetail(row, "1d", { now, request })).rejects.toBe(fundingFailure);
  });

  test("canonical detail preserves a partial three-day history and latest settlement", async () => {
    const request: BitgetRequest = async (action) => action === "history-fund-rate"
      ? { resultList: [{ fundingRateTimestamp: String(now - 1000), fundingRate: "0.001" }] }
      : [];
    const detail = await fetchBitgetCanonicalDetail(row, "1d", { now, request });
    expect(detail.fundingHistory).toEqual([{ timestamp: now - 1000, fundingRate: 0.001 }]);
    expect(detail.lastSettlementRate).toBe(0.001);
  });
});

describe("Bitget scheduler", () => {
  test("unwraps successful direct API envelopes", async () => {
    const scheduler = createBitgetScheduler({
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async () => Response.json({ code: "00000", data: [{ symbol: "BTCUSDT" }] })) as typeof fetch,
    });
    await expect(scheduler.fetchJson("https://api.bitget.com/test")).resolves.toEqual([{ symbol: "BTCUSDT" }]);
  });

  test.each([
    ["25004", 429],
    ["25100", 404],
    ["25000", 503],
    ["25200", 400],
    ["unknown", 502],
  ])("maps failed business envelope %s to status %i", async (code, status) => {
    const scheduler = createBitgetScheduler({
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async () => Response.json({ code, msg: "diagnostic message", data: null })) as typeof fetch,
    });
    const failure = scheduler.fetchJson("https://api.bitget.com/test");
    await expect(failure).rejects.toMatchObject({ status, apiCode: code, apiMessage: "diagnostic message" });
    await expect(failure).rejects.toThrow(`API code ${code}: diagnostic message`);
  });

  test("keeps HTTP 429 precedence for unfamiliar business codes and retries with Retry-After", async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const scheduler = createBitgetScheduler({
      now: () => 0,
      random: () => 0,
      sleep: async (ms) => { sleeps.push(ms); },
      fetch: (async () => {
        calls += 1;
        if (calls === 1) {
          return Response.json(
            { code: "unfamiliar", msg: "rate limited", data: null },
            { status: 429, headers: { "Retry-After": "2" } },
          );
        }
        return Response.json({ code: "00000", data: ["recovered"] });
      }) as typeof fetch,
    });

    await expect(scheduler.fetchJson("/limited-envelope")).resolves.toEqual(["recovered"]);
    expect(calls).toBe(2);
    expect(sleeps[0]).toBe(2000);
  });

  test("reports HTTP status 429 instead of mapping an unfamiliar business code", async () => {
    let calls = 0;
    const scheduler = createBitgetScheduler({
      now: () => 0,
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async () => {
        calls += 1;
        return Response.json(
          { code: "unfamiliar", msg: "rate limited", data: null },
          { status: 429, headers: { "Retry-After": "2" } },
        );
      }) as typeof fetch,
    });

    await expect(scheduler.fetchJson("/limited-envelope")).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 2000,
      apiCode: "unfamiliar",
      apiMessage: "rate limited",
    });
    expect(calls).toBe(3);
  });

  test("rejects an HTTP error even when its Bitget envelope has success code 00000", async () => {
    const scheduler = createBitgetScheduler({
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async () => Response.json(
        { code: "00000", msg: "upstream failure", data: ["must not unwrap"] },
        { status: 400 },
      )) as typeof fetch,
    });

    const failure = scheduler.fetchJson("/http-error-success-code");
    await expect(failure).rejects.toMatchObject({ status: 400, apiCode: "00000", apiMessage: "upstream failure" });
    await expect(failure).rejects.toThrow("Bitget request failed (400; API code 00000: upstream failure)");
  });

  test("serializes requests, spaces starts by 250ms, and retries transient failures", async () => {
    let clock = 0;
    const starts: number[] = [];
    const sleeps: number[] = [];
    let attempts = 0;
    const scheduler = createBitgetScheduler({
      now: () => clock,
      random: () => 0,
      sleep: async (ms) => { sleeps.push(ms); clock += ms; },
      fetch: (async () => {
        starts.push(clock);
        attempts += 1;
        if (attempts === 1) return new Response("{}", { status: 429, headers: { "Retry-After": "2" } });
        return Response.json({ code: "00000", data: [] });
      }) as typeof fetch,
    });
    const first = scheduler.fetchJson("/first");
    const second = scheduler.fetchJson("/second");
    await Promise.all([first, second]);
    expect(starts).toEqual([0, 2000, 2250]);
    expect(sleeps).toContain(2000);
  });

  test("does not retry caller aborts", async () => {
    let calls = 0;
    const controller = new AbortController();
    const reason = new Error("bitget in-flight cancellation");
    const scheduler = createBitgetScheduler({
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async (_url, init) => {
        calls += 1;
        controller.abort(reason);
        throw init?.signal?.reason ?? new DOMException("aborted", "AbortError");
      }) as typeof fetch,
    });
    await expect(scheduler.fetchJson("/abort", { signal: controller.signal })).rejects.toBe(reason);
    expect(calls).toBe(1);
  });

  test("removes an aborted request while it is queued", async () => {
    let releaseFirst!: () => void;
    let calls = 0;
    const scheduler = createBitgetScheduler({
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async () => {
        calls += 1;
        if (calls === 1) await new Promise<void>((resolve) => { releaseFirst = resolve; });
        return Response.json({ code: "00000", data: [] });
      }) as typeof fetch,
    });
    const first = scheduler.fetchJson("/first");
    await Promise.resolve();
    const controller = new AbortController();
    const reason = new Error("bitget queued cancellation");
    const queued = scheduler.fetchJson("/queued", { signal: controller.signal });
    controller.abort(reason);
    await expect(queued).rejects.toBe(reason);
    releaseFirst();
    await first;
    expect(calls).toBe(1);
  });

  test("runs queued interactive work before background work without preempting the in-flight request", async () => {
    let releaseFirst!: () => void;
    const started: string[] = [];
    const scheduler = createBitgetScheduler({
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async (url) => {
        started.push(String(url));
        if (url === "/current") await new Promise<void>((resolve) => { releaseFirst = resolve; });
        return Response.json({ code: "00000", data: [] });
      }) as typeof fetch,
    });
    const current = scheduler.fetchJson("/current", {}, "background");
    await Promise.resolve();
    const background = scheduler.fetchJson("/background", {}, "background");
    const interactive = scheduler.fetchJson("/interactive", {}, "interactive");
    releaseFirst();
    await Promise.all([current, background, interactive]);
    expect(started).toEqual(["/current", "/interactive", "/background"]);
  });

  test("keeps FIFO order inside each priority", async () => {
    const started: string[] = [];
    const scheduler = createBitgetScheduler({ random: () => 0, sleep: async () => undefined, fetch: (async (url) => {
      started.push(String(url));
      return Response.json({ code: "00000", data: [] });
    }) as typeof fetch });
    await Promise.all([
      scheduler.fetchJson("/one", {}, "interactive"),
      scheduler.fetchJson("/two", {}, "interactive"),
      scheduler.fetchJson("/three", {}, "interactive"),
    ]);
    expect(started).toEqual(["/one", "/two", "/three"]);
  });

  test("lets interactive work overtake a background retry backoff", async () => {
    let clock = 0;
    let calls = 0;
    const starts: string[] = [];
    const scheduler = createBitgetScheduler({
      now: () => clock,
      random: () => 0,
      sleep: async (ms) => { clock += ms; },
      fetch: (async (url) => {
        starts.push(String(url));
        calls += 1;
        return calls === 1
          ? new Response("{}", { status: 500 })
          : Response.json({ code: "00000", data: [] });
      }) as typeof fetch,
    });
    const background = scheduler.fetchJson("/background", {}, "background");
    await Promise.resolve();
    const interactive = scheduler.fetchJson("/interactive", {}, "interactive");
    await Promise.all([background, interactive]);
    expect(starts).toEqual(["/background", "/interactive", "/background"]);
  });

  test("applies a 429 retry cooldown to queued interactive work", async () => {
    let clock = 0;
    let calls = 0;
    const starts: Array<[string, number]> = [];
    const scheduler = createBitgetScheduler({
      now: () => clock,
      random: () => 0,
      sleep: async (ms) => { clock += ms; },
      fetch: (async (url) => {
        starts.push([String(url), clock]);
        calls += 1;
        return calls === 1
          ? new Response("{}", { status: 429, headers: { "Retry-After": "2" } })
          : Response.json({ code: "00000", data: [] });
      }) as typeof fetch,
    });
    const background = scheduler.fetchJson("/background", {}, "background");
    await Promise.resolve();
    const interactive = scheduler.fetchJson("/interactive", {}, "interactive");
    await Promise.all([background, interactive]);
    expect(starts[1]).toEqual(["/interactive", 2000]);
  });

  test("terminal 429 still cools down a later interactive request", async () => {
    let clock = 0;
    let backgroundAttempts = 0;
    const starts: Array<[string, number]> = [];
    const scheduler = createBitgetScheduler({
      now: () => clock,
      random: () => 0,
      sleep: async (ms) => { clock += ms; },
      fetch: (async (url) => {
        starts.push([String(url), clock]);
        if (url === "/background") {
          backgroundAttempts += 1;
          return backgroundAttempts === 3
            ? new Response("{}", { status: 429, headers: { "Retry-After": "2" } })
            : new Response("{}", { status: 500 });
        }
        return Response.json({ code: "00000", data: [] });
      }) as typeof fetch,
    });
    await expect(scheduler.fetchJson("/background", {}, "background")).rejects.toMatchObject({ status: 429 });
    await scheduler.fetchJson("/interactive", {}, "interactive");
    expect(starts.at(-1)).toEqual(["/interactive", 7000]);
  });



  test("aborts during retry backoff without another attempt", async () => {
    const controller = new AbortController();
    const reason = new Error("bitget sleep cancellation");
    let calls = 0;
    const scheduler = createBitgetScheduler({
      random: () => 0,
      fetch: (async () => { calls += 1; return new Response("{}", { status: 429 }); }) as typeof fetch,
      sleep: async (_ms, signal) => {
        controller.abort(reason);
        if (signal?.aborted) throw signal.reason;
      },
    });
    await expect(scheduler.fetchJson("/retry", { signal: controller.signal })).rejects.toBe(reason);
    expect(calls).toBe(1);
  });

  test("does not retry non-transient responses", async () => {
    let calls = 0;
    const scheduler = createBitgetScheduler({
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async () => { calls += 1; return new Response("{}", { status: 400 }); }) as typeof fetch,
    });
    await expect(scheduler.fetchJson("/bad-request")).rejects.toHaveProperty("status", 400);
    expect(calls).toBe(1);
  });

  test("caps an oversized Retry-After at 60 seconds", async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const scheduler = createBitgetScheduler({
      now: () => 0,
      random: () => 0,
      sleep: async (ms) => { sleeps.push(ms); },
      fetch: (async () => {
        calls += 1;
        return calls === 1 ? new Response("{}", { status: 429, headers: { "Retry-After": "600" } }) : Response.json({ code: "00000", data: [] });
      }) as typeof fetch,
    });
    await scheduler.fetchJson("/limited");
    expect(sleeps[0]).toBe(60_000);
  });

  test("retries a client timeout at most three total attempts", async () => {
    let calls = 0;
    const scheduler = createBitgetScheduler({
      requestTimeoutMs: 1,
      random: () => 0,
      sleep: async () => undefined,
      fetch: ((_url, init) => {
        calls += 1;
        return new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
      }) as typeof fetch,
    });
    await expect(scheduler.fetchJson("/timeout")).rejects.toHaveProperty("name", "TimeoutError");
    expect(calls).toBe(3);
  });
});

describe("Bitget direct-to-proxy transport fallback", () => {
  test("falls back after a network failure and keeps the proxy as the terminal leg", async () => {
    const calls: Array<{ url: string; priority?: string }> = [];
    const request = createBitgetRequest({
      fetchJson: async (url, _init, priority) => {
        calls.push({ url, priority });
        if (calls.length === 1) throw new Error("CORS blocked");
        return [{ symbol: "BTCUSDT" }];
      },
    });

    await expect(request("rpi-orderbook", {
      symbol: "BTCUSDT", limit: "200", category: "caller-must-not-leak", ignored: "x",
    }, undefined, { priority: "interactive" })).resolves.toEqual([{ symbol: "BTCUSDT" }]);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toContain("https://api.bitget.com/api/v3/market/rpi-orderbook");
    expect(calls[1]).toMatchObject({ url: "/api/bitget?action=rpi-orderbook&symbol=BTCUSDT&limit=200", priority: "interactive" });
  });

  test("classifies only transport failures as proxy eligible", () => {
    expect(isBitgetProxyEligibleFailure(new Error("network failure"))).toBe(true);
    expect(isBitgetProxyEligibleFailure(new DOMException("aborted", "AbortError"))).toBe(false);
    expect(isBitgetProxyEligibleFailure(new TypeError("Malformed Bitget response envelope"))).toBe(false);
    expect(isBitgetProxyEligibleFailure(new TypeError("Failed to fetch"))).toBe(true);
  });

  test.each([403, 451])("falls back on direct HTTP %i without retrying the proxy leg", async (status) => {
    const urls: string[] = [];
    const scheduler = createBitgetScheduler({
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async (url) => {
        urls.push(String(url));
        return String(url).startsWith("/api/bitget")
          ? Response.json({ code: "00000", msg: "ok", data: [] })
          : new Response("blocked", { status });
      }) as typeof fetch,
    });
    await expect(createBitgetRequest(scheduler)("tickers", {})).resolves.toEqual([]);
    expect(urls).toEqual([`https://api.bitget.com/api/v3/market/tickers?category=USDT-FUTURES`, "/api/bitget?action=tickers"]);
  });

  test("falls back after the scheduler exhausts direct HTTP 5xx retries", async () => {
    const urls: string[] = [];
    const scheduler = createBitgetScheduler({
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async (url) => {
        urls.push(String(url));
        return String(url).startsWith("/api/bitget")
          ? Response.json({ code: "00000", msg: "ok", data: [] })
          : new Response("upstream", { status: 503 });
      }) as typeof fetch,
    });
    await expect(createBitgetRequest(scheduler)("orderbook", { symbol: "BTCUSDT" })).resolves.toEqual([]);
    expect(urls).toHaveLength(4);
    expect(urls.slice(0, 3).every((url) => url.startsWith("https://api.bitget.com/"))).toBe(true);
    expect(urls[3]).toBe("/api/bitget?action=orderbook&symbol=BTCUSDT");
  });

  test("does not proxy after a direct 429 followed by a network failure", async () => {
    const urls: string[] = [];
    const scheduler = createBitgetScheduler({
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async (url) => {
        urls.push(String(url));
        if (urls.length === 1) return new Response("rate limited", { status: 429 });
        throw new TypeError("Failed to fetch");
      }) as typeof fetch,
    });

    await expect(createBitgetRequest(scheduler)("tickers", {})).rejects.toMatchObject({ status: 429 });
    expect(urls.every((url) => url.startsWith("https://api.bitget.com/"))).toBe(true);
    expect(urls).toHaveLength(2);
  });

  test("does not proxy after a direct 429 followed by retry timeouts", async () => {
    let calls = 0;
    const scheduler = createBitgetScheduler({
      requestTimeoutMs: 1,
      random: () => 0,
      sleep: async () => undefined,
      fetch: ((_url, init) => {
        calls += 1;
        if (calls === 1) return Promise.resolve(new Response("rate limited", { status: 429 }));
        return new Promise((_resolve, reject) => init?.signal?.addEventListener(
          "abort", () => reject(new DOMException("aborted", "AbortError")), { once: true },
        ));
      }) as typeof fetch,
    });

    await expect(createBitgetRequest(scheduler)("tickers", {})).rejects.toMatchObject({ status: 429 });
    expect(calls).toBe(3);
  });

  test.each([
    ["business code mapped to 503", Response.json({ code: "25000", msg: "busy", data: null })],
    ["HTTP 429", new Response("rate limited", { status: 429 })],
  ])("does not proxy %s", async (_label, directResponse) => {
    const urls: string[] = [];
    const scheduler = createBitgetScheduler({
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async (url) => { urls.push(String(url)); return directResponse.clone(); }) as typeof fetch,
    });
    await expect(createBitgetRequest(scheduler)("current-fund-rate", {})).rejects.toBeDefined();
    expect(urls.every((url) => url.startsWith("https://api.bitget.com/"))).toBe(true);
    expect(urls).toHaveLength(3);
  });

  test("does not proxy malformed successful envelopes or caller aborts", async () => {
    const malformedUrls: string[] = [];
    const malformedScheduler = createBitgetScheduler({
      random: () => 0,
      sleep: async () => undefined,
      fetch: (async (url) => { malformedUrls.push(String(url)); return Response.json({ nope: true }); }) as typeof fetch,
    });
    await expect(createBitgetRequest(malformedScheduler)("instruments", {})).rejects.toThrow("Malformed Bitget");
    expect(malformedUrls).toHaveLength(1);

    const abortUrls: string[] = [];
    const controller = new AbortController();
    const reason = new Error("bitget request cancellation");
    controller.abort(reason);
    const abortScheduler = createBitgetScheduler({
      fetch: (async (url) => { abortUrls.push(String(url)); return Response.json({ code: "00000", data: [] }); }) as typeof fetch,
    });
    await expect(createBitgetRequest(abortScheduler)("instruments", {}, controller.signal)).rejects.toBe(reason);
    expect(abortUrls).toHaveLength(0);
  });
});

describe("Bitget direct API URLs", () => {
  test.each([
    ["instruments", "/api/v3/market/instruments"],
    ["tickers", "/api/v3/market/tickers"],
    ["current-fund-rate", "/api/v3/market/current-fund-rate"],
    ["history-fund-rate", "/api/v3/market/history-fund-rate"],
    ["candles", "/api/v3/market/candles"],
    ["history-candles", "/api/v3/market/history-candles"],
    ["orderbook", "/api/v3/market/orderbook"],
    ["rpi-orderbook", "/api/v3/market/rpi-orderbook"],
  ] as const)("maps %s to the direct V3 path", (action, path) => {
    const url = new URL(buildBitgetUrl(action));
    expect(url.origin).toBe("https://api.bitget.com");
    expect(url.pathname).toBe(path);
    expect(url.searchParams.get("category")).toBe("USDT-FUTURES");
  });

  test("applies proxy defaults and lets caller params override them", () => {
    const history = new URL(buildBitgetUrl("history-fund-rate"));
    expect(Object.fromEntries(history.searchParams)).toMatchObject({ category: "USDT-FUTURES", cursor: "1", limit: "100" });

    const candles = new URL(buildBitgetUrl("candles", { type: "index", limit: "25" }));
    expect(Object.fromEntries(candles.searchParams)).toMatchObject({ category: "USDT-FUTURES", type: "index", limit: "25" });

    const historyCandles = new URL(buildBitgetUrl("history-candles"));
    expect(Object.fromEntries(historyCandles.searchParams)).toMatchObject({ category: "USDT-FUTURES", type: "market", limit: "100" });
    expect(new URL(buildBitgetUrl("orderbook")).searchParams.get("limit")).toBe("100");
  });

  test("builds proxy URLs with only route-allowlisted action parameters", () => {
    expect(buildBitgetProxyUrl("rpi-orderbook", {
      symbol: "BTCUSDT", limit: "200", category: "wrong", action: "wrong", ignored: "x",
    })).toBe("/api/bitget?action=rpi-orderbook&symbol=BTCUSDT&limit=200");
    expect(buildBitgetProxyUrl("candles", {
      symbol: "BTCUSDT", interval: "1Dutc", startTime: "1", endTime: "2", type: "market", limit: "100", category: "wrong",
    })).toBe("/api/bitget?action=candles&symbol=BTCUSDT&interval=1Dutc&startTime=1&endTime=2&type=market&limit=100");
  });

  test("encodes caller parameters and always fixes the futures category", () => {
    const url = new URL(buildBitgetUrl("tickers", { symbol: "BTC/USDT + test", category: "wrong" }));
    expect(url.searchParams.get("symbol")).toBe("BTC/USDT + test");
    expect(url.searchParams.get("category")).toBe("USDT-FUTURES");
    expect(url.toString()).toContain("symbol=BTC%2FUSDT+%2B+test");
  });
});
