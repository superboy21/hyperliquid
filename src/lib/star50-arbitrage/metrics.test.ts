import { describe, expect, test, mock } from "bun:test";
import { fundingSummary, loadStar50Metrics } from "./metrics";

describe("Star50 metrics", () => {
  test("annualizes settled windows and requires boundary and fresh tail", () => {
    const hour = 3600_000, now = 100 * 24 * hour;
    const samples = Array.from({ length: 220 }, (_, i) => ({ time: now - (i + 1) * 8 * hour, rate: 0.0001 }));
    const result = fundingSummary(samples, now, 8);
    expect(result.latestSettlementRate).toBe(0.0001);
    expect(result.average2d).toBeCloseTo(0.1095);
    expect(result.average30d).toBeCloseTo(0.1095);
    expect(fundingSummary(samples.slice(3), now, 8).average2d).toBeNull();
    expect(fundingSummary(samples.slice(0, 10), now, 8).average7d).toBeNull();
  });

  test("isolates failures, checks symbols, and applies venue units", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = mock(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("v3/market/tickers")) return Response.json({ code: "00000", data: [{ symbol: "RKSTRUSDT", category: "SPOT", ts: "1796307902511", lastPrice: "19", price24hPcnt: "-0.02", turnover24h: "123" }] });
      if (url.includes("v2/mix/market/ticker")) return Response.json({ code: "00000", data: [{ symbol: "WRONG", lastPr: "200", ts: "1796307902511" }] });
      if (url.includes("premium_index?")) return Response.json([{ c: "-0.001" }]);
      if (url.includes("/tickers?contract=")) return Response.json([{ contract: "KSTR_USDT", funding_rate_indicative: "0" }]);
      return new Response("", { status: 503 });
    }) as typeof fetch;
    try {
      const metrics = await loadStar50Metrics(1796308000000);
      expect(metrics["bitget:RKSTRUSDT"]).toMatchObject({ last: { price: 19, at: 1796307902511 }, change24hPct: -2, turnover24h: 123, predictedRate: null });
      expect(metrics["bitget:KSTRUSDT"]?.last).toBeNull();
      expect(metrics["gate:KSTR_USDT"]?.premiumIndexPct).toBe(-0.1);
      expect(metrics["gate:KSTR_USDT"]?.predictedRate).toBe(0);
    } finally { globalThis.fetch = original; }
  });

  test("splits Hyperliquid history and discards it when one range fails", async () => {
    const original = globalThis.fetch;
    const now = 1796308000000, requests: { startTime: number; endTime: number }[] = [];
    let gateUrl = "";
    globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/funding_rate?")) gateUrl = url;
      if (url.includes("hyperliquid.xyz") && init?.body) {
        const body = JSON.parse(String(init.body));
        if (body.type === "fundingHistory") {
          requests.push(body);
          if (body.endTime === now) return new Response("", { status: 503 });
          return Response.json([{ coin: "xyz:KSTR", time: body.startTime, fundingRate: "0.01" }]);
        }
      }
      return new Response("", { status: 503 });
    }) as typeof fetch;
    try {
      const metrics = await loadStar50Metrics(now);
      expect(requests).toHaveLength(2);
      const sorted = requests.sort((a, b) => a.startTime - b.startTime);
      expect(sorted[0].endTime).toBe(sorted[1].startTime);
      expect(sorted[1].endTime).toBe(now);
      expect(metrics["hyperliquid:xyz:KSTR"]?.latestSettlementRate).toBeNull();
      expect(metrics["hyperliquid:xyz:KSTR"]?.average30d).toBeNull();
      expect(gateUrl).toContain(`from=${Math.floor((now - 31 * 86400_000) / 1000)}&to=${Math.floor(now / 1000)}`);
    } finally { globalThis.fetch = original; }
  });
});
