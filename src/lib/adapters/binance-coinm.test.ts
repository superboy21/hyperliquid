import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { binanceCoinmFetch, clearBinanceCoinmInstrumentCache, fetchBinanceCoinmCanonicalDetail, fetchBinanceCoinmCanonicalRates, fetchBinanceCoinmCandles, fetchBinanceCoinmFundingHistory, fetchBinanceCoinmOpenInterest } from "./binance-coinm";

const original = globalThis.fetch;
beforeEach(() => { clearBinanceCoinmInstrumentCache(); });
afterEach(() => { globalThis.fetch = original; clearBinanceCoinmInstrumentCache(); });
const reply = (value: unknown) => new Response(JSON.stringify(value), { status: 200 });
const btcInstrument = { symbol: "BTCUSD_PERP", baseAsset: "BTC", quoteAsset: "USD", marginAsset: "BTC", contractType: "PERPETUAL", contractStatus: "TRADING", contractSize: 100 };

describe("Binance COIN-M", () => {
  test("filters active inverse perps and maps contract turnover and interval", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname.split("/").pop();
      if (path === "exchangeInfo") return reply({ symbols: [
        btcInstrument,
        { symbol: "BTCUSD_260101", baseAsset: "BTC", quoteAsset: "USD", marginAsset: "BTC", contractType: "CURRENT_QUARTER", contractStatus: "TRADING", contractSize: 100 },
        { symbol: "ETHUSD_PERP", baseAsset: "ETH", quoteAsset: "USD", marginAsset: "ETH", contractType: "PERPETUAL", contractStatus: "BREAK", contractSize: 10 },
      ] });
      if (path === "premiumIndex") return reply([{ symbol: "BTCUSD_PERP", markPrice: "50000", indexPrice: "49900", lastFundingRate: "0.0002", time: 100, nextFundingTime: 123 }]);
      if (path === "24hr") return reply([{ symbol: "BTCUSD_PERP", volume: "12", lastPrice: "50010", priceChangePercent: "3" }]);
      if (path === "bookTicker") return reply([{ symbol: "BTCUSD_PERP", bidPrice: "49999", askPrice: "50001" }]);
      return reply([{ symbol: "BTCUSD_PERP", fundingIntervalHours: 4 }]);
    }) as typeof fetch;
    const rows = await fetchBinanceCoinmCanonicalRates();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ symbol: "BTC", rawSymbol: "BTCUSD_PERP", marketKey: "BTCUSD_PERP", contractSizeUsd: 100, quoteVolume: 1200, fundingIntervalSeconds: 14400, predictedFundingRate: 0.0002, lastSettlementRate: null, nextFundingTime: 123, bestBid: 49999, bestAsk: 50001 });
  });
  test("maps inverse candles, OI, and actual settled history", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const endpoint = new URL(String(input)).pathname.split("/").pop();
      if (endpoint === "klines") return reply([[100, "1", "2", "1", "2", "20", 199, "0.05"]]);
      if (endpoint === "openInterest") return reply({ symbol: "BTCUSD_PERP", openInterest: "200" });
      return reply([{ symbol: "BTCUSD_PERP", fundingTime: 100, fundingRate: "0.01", markPrice: "50" }]);
    }) as typeof fetch;
    expect(await fetchBinanceCoinmCandles("BTCUSD_PERP", "1h", 100)).toMatchObject([{ volume: "0.05", quoteVolume: "2000" }]);
    expect(await fetchBinanceCoinmOpenInterest("BTCUSD_PERP", 100, 50000)).toEqual({ openInterest: 0.4, notionalValue: 20000 });
    expect(await fetchBinanceCoinmFundingHistory("BTCUSD_PERP", undefined, 1, 200)).toEqual([{ timestamp: 100, fundingRate: 0.01, markPrice: 50 }]);
  });
  test("degrades optional endpoints and rejects crossed books and mismatched OI", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const endpoint = new URL(String(input)).pathname.split("/").pop();
      if (endpoint === "exchangeInfo") return reply({ symbols: [btcInstrument] });
      if (endpoint === "premiumIndex") return reply([{ symbol: "BTCUSD_PERP", markPrice: "50", lastFundingRate: "0" }]);
      if (endpoint === "bookTicker") return reply([{ symbol: "BTCUSD_PERP", bidPrice: "51", askPrice: "50" }]);
      if (endpoint === "openInterest") return reply({ symbol: "ETHUSD_PERP", openInterest: "10" });
      return new Response("error", { status: 400 });
    }) as typeof fetch;
    const rows = await fetchBinanceCoinmCanonicalRates();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ quoteVolume: 0, fundingIntervalSeconds: 28800, bestBid: null, bestAsk: null });
    await expect(fetchBinanceCoinmOpenInterest("BTCUSD_PERP", 100, 50)).rejects.toThrow();
  });
  test("does not predict from expired funding time and detail includes 30-day boundary evidence", async () => {
    const old = Date.now() - 30.5 * 86400_000;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const endpoint = new URL(String(input)).pathname.split("/").pop();
      if (endpoint === "exchangeInfo") return reply({ symbols: [btcInstrument] });
      if (endpoint === "premiumIndex") return reply([{ symbol: "BTCUSD_PERP", lastFundingRate: "0.0001", time: 123, nextFundingTime: 123 }]);
      if (endpoint === "fundingRate") return reply([{ symbol: "BTCUSD_PERP", fundingTime: old, fundingRate: "0.01" }]);
      return reply([]);
    }) as typeof fetch;
    const rows = await fetchBinanceCoinmCanonicalRates();
    expect(rows[0].predictedFundingRate).toBeNull();
    const detail = await fetchBinanceCoinmCanonicalDetail("BTCUSD_PERP", "1h", undefined, 100);
    expect(detail.fundingHistory).toEqual([{ timestamp: old, fundingRate: 0.01 }]);
    expect(detail.lastSettlementRate).toBe(0.01);
  });
  test("paginates the live 500-row funding cap without duplicating the boundary", async () => {
    let calls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      calls++;
      if (calls === 1) return reply(Array.from({ length: 500 }, (_, i) => ({ symbol: "BTCUSD_PERP", fundingTime: 501 + i, fundingRate: "0.01" })));
      expect(url.searchParams.get("endTime")).toBe("500");
      return reply([{ symbol: "BTCUSD_PERP", fundingTime: 500, fundingRate: "0.02" }, { symbol: "BTCUSD_PERP", fundingTime: 1, fundingRate: "0.03" }]);
    }) as typeof fetch;
    const history = await fetchBinanceCoinmFundingHistory("BTCUSD_PERP", undefined, 1, 1000);
    expect(calls).toBe(2);
    expect(history).toHaveLength(502);
    expect(history[0].timestamp).toBe(1);
  });
  test("falls back to dedicated proxy on direct network failure", async () => {
    const calls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      if (calls.length === 1) throw new Error("network");
      return reply([]);
    }) as typeof fetch;
    await binanceCoinmFetch("depth", "symbol=BTCUSD_PERP&limit=100");
    expect(calls[0]).toContain("https://dapi.binance.com/dapi/v1/depth");
    expect(calls[1]).toBe("/api/binance-coinm?endpoint=depth&symbol=BTCUSD_PERP&limit=100");
  });
});
