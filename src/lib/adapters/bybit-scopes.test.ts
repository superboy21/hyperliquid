import { describe, expect, test } from "bun:test";
import {
  buildBybitProxyUrl, buildBybitUrl, bybitInstrumentCache, createBybitInstrumentCache,
  fetchBybitCanonicalRates, fetchBybitCandles, fetchBybitOrderBook, normalizeBybitFundingRows,
  type BybitRequest,
} from "./bybit";

const linear = { symbol: "BTCPERP", baseCoin: "BTC", contractType: "LinearPerpetual", status: "Trading", settleCoin: "USDC" };
const usdt = { ...linear, symbol: "BTCUSDT", settleCoin: "USDT" };
const inverse = { ...linear, symbol: "BTCUSD", contractType: "InversePerpetual", settleCoin: "BTC" };

describe("Bybit extended perpetuals", () => {
  test("isolates scope caches, excludes delivery, and uses one bulk ticker per scope", async () => {
    bybitInstrumentCache.clear();
    const calls: Array<[string, string | undefined]> = [];
    const request: BybitRequest = async (action, params) => {
      calls.push([action, params.category]);
      if (action === "instruments") return { list: params.category === "inverse"
        ? [inverse, { ...inverse, symbol: "BTCUSD123", contractType: "InverseFutures" }, { ...inverse, symbol: "ETHUSD", status: "Closed" }]
        : [usdt, linear] };
      return { list: [usdt, linear, inverse].map((row) => ({ symbol: row.symbol, fundingRate: "0", markPrice: "100", volume24h: "700", turnover24h: "7", openInterest: "1000", openInterestValue: "10" })) };
    };
    const a = await fetchBybitCanonicalRates(undefined, request);
    const b = await fetchBybitCanonicalRates(undefined, request, "linear");
    const c = await fetchBybitCanonicalRates(undefined, request, "inverse");
    expect(a.map((r) => r.rawSymbol)).toEqual(["BTCUSDT"]);
    expect(b.map((r) => r.rawSymbol)).toEqual(["BTCUSDT", "BTCPERP"]);
    expect(c.map((r) => r.rawSymbol)).toEqual(["BTCUSD"]);
    expect(c[0]).toMatchObject({ quoteVolume: 700, openInterest: 10, notionalValue: 1000 });
    expect(calls.filter(([action]) => action === "tickers")).toEqual([["tickers", undefined], ["tickers", undefined], ["tickers", "inverse"]]);
    bybitInstrumentCache.clear();
  });

  test("walks Trading and PreLaunch instrument statuses", async () => {
    const cache = createBybitInstrumentCache();
    const statuses: string[] = [];
    const rows = await cache.getInstruments(async (action, params) => {
      if (action !== "instruments") return { list: [] };
      statuses.push(params.status);
      return {
        list: params.status === "PreLaunch"
          ? [{ ...usdt, symbol: "DEEPSEEKUSDT", baseCoin: "DEEPSEEK", status: "PreLaunch" }]
          : [usdt],
      };
    }, undefined, "linear");
    expect(statuses).toEqual(["Trading", "PreLaunch"]);
    expect([...rows.keys()]).toEqual(["BTCUSDT", "DEEPSEEKUSDT"]);
  });

  test("retains PreLaunch perpetuals in linear and inverse scopes", () => {
    const preLinear = { ...usdt, symbol: "DEEPSEEKUSDT", status: "PreLaunch" };
    const preInverse = { ...inverse, symbol: "DEEPUSD", status: "PreLaunch" };
    const linearRows = normalizeBybitFundingRows([preLinear], {
      list: [{ symbol: "DEEPSEEKUSDT", fundingRate: "0", markPrice: "316", openInterest: "1" }],
    }, "linear");
    expect(linearRows.map((row) => row.rawSymbol)).toEqual(["DEEPSEEKUSDT"]);
    expect(linearRows[0]).toMatchObject({ fundingRate: 0, fundingIntervalSeconds: 28800 });
    const inverseRows = normalizeBybitFundingRows([preInverse], {
      list: [{ symbol: "DEEPUSD", fundingRate: "0", markPrice: "100", openInterest: "1" }],
    }, "inverse");
    expect(inverseRows.map((row) => row.rawSymbol)).toEqual(["DEEPUSD"]);
  });

  test("uses face/mark when inverse OI value is unavailable", () => {
    const rows = normalizeBybitFundingRows([inverse], { list: [{ symbol: "BTCUSD", fundingRate: "0", markPrice: "100", openInterest: "1000" }] }, "inverse");
    expect(rows[0]).toMatchObject({ openInterest: 10, notionalValue: 1000 });
  });

  test("fails closed on a repeated cursor", async () => {
    const cache = createBybitInstrumentCache();
    await expect(cache.getInstruments(async () => ({ list: [], nextPageCursor: "same" }))).rejects.toThrow("Repeated");
  });

  test("routes native inverse symbols on both legs, while USDC stays linear", () => {
    for (const action of ["kline", "funding-history", "orderbook", "rpi-orderbook", "premium-index-price-kline"] as const) {
      expect(new URL(buildBybitUrl(action, { symbol: "BTCUSD" })).searchParams.get("category")).toBe("inverse");
      expect(new URL(buildBybitProxyUrl(action, { symbol: "BTCUSD" }), "http://localhost").searchParams.get("category")).toBe("inverse");
      expect(new URL(buildBybitUrl(action, { symbol: "BTCPERP" })).searchParams.get("category")).toBe("linear");
    }
  });

  test("normalizes inverse candle and both normal and RPI depth units", async () => {
    const request: BybitRequest = async (action) => action === "kline"
      ? { list: [["60000", "100", "100", "100", "100", "1000", "10"]] }
      : { a: [["100", "1000", "500"]], b: [["50", "500", "250"]] };
    const candles = await fetchBybitCandles("BTCUSD", "1m", { endTime: 120000, request, cache: null });
    expect(candles[0]).toMatchObject({ volume: "10", quoteVolume: "1000" });
    const book = await fetchBybitOrderBook("BTCUSD", 10, undefined, request);
    expect(book).toEqual({ asks: [{ price: 100, baseQty: 10 }], bids: [{ price: 50, baseQty: 10 }] });
    const rpi = await fetchBybitOrderBook("BTCUSD", 10, undefined, request, "rpi");
    expect(rpi).toEqual({ asks: [{ price: 100, baseQty: 15 }], bids: [{ price: 50, baseQty: 15 }] });
  });
});
