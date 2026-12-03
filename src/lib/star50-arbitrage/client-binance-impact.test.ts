import { describe, expect, test } from "bun:test";
import { BINANCE_IMPACT_KEY, loadClientBinanceImpact, mergeClientBinanceImpact } from "./client-binance-impact";

const now = Date.now();

describe("STAR50 client Binance impact lane", () => {
  test("uses the browser direct-first Binance depth and returns a quote VWAP spread", async () => {
    const original = globalThis.fetch;
    const requested: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(typeof input === "object" && "url" in input ? input.url : input);
      requested.push(url);
      return Response.json({
        symbol: "KSTRUSDT",
        E: now,
        bids: [["10", "100"], ["9", "100"]],
        asks: [["11", "100"], ["12", "100"]],
      });
    }) as typeof fetch;
    try {
      const result = await loadClientBinanceImpact(1500);
      expect(requested[0]).toContain("fapi.binance.com/fapi/v1/depth?symbol=KSTRUSDT&limit=100");
      expect(result).not.toBeNull();
      if (!result || result === "insufficient") throw new Error("missing impact");
      expect(result.spreadPct).toBeCloseTo((result.askPrice - result.bidPrice) / ((result.askPrice + result.bidPrice) / 2) * 100, 10);
    } finally { globalThis.fetch = original; }
  });

  test("returns null when the browser lane cannot obtain a usable book", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () => Response.json({ symbol: "KSTRUSDT", E: now, bids: [], asks: [] })) as typeof fetch;
    try {
      expect(await loadClientBinanceImpact(3000)).toBe("insufficient");
    } finally { globalThis.fetch = original; }
    globalThis.fetch = (() => Promise.reject(new Error("blocked"))) as typeof fetch;
    try {
      expect(await loadClientBinanceImpact(3000)).toBeNull();
    } finally { globalThis.fetch = original; }
  });

  test("merges only the Binance key and keeps the server venues", () => {
    const server = { "bitget:RKSTRUSDT": { spreadPct: 1, bidPrice: 1, askPrice: 2 } };
    const merged = mergeClientBinanceImpact(server, { spreadPct: 0.5, bidPrice: 10, askPrice: 11 });
    expect(merged["bitget:RKSTRUSDT"]).toEqual(server["bitget:RKSTRUSDT"]);
    expect(merged[BINANCE_IMPACT_KEY]).toEqual({ spreadPct: 0.5, bidPrice: 10, askPrice: 11 });
  });
});
