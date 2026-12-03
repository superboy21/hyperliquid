import { describe, expect, test } from "bun:test";
import { impactFromBook, loadStar50Impact, parseImpactBook } from "./impact";
import { GET } from "../../app/api/star50-arbitrage/impact/route";

const now = 1_800_000_000_000;
describe("Star50 impact depth", () => {
  test("sorts real depth and computes search-compatible quote VWAP spread", () => {
    const book = parseImpactBook("spot", { code: "00000", data: { symbol: "RKSTRUSDT", ts: now, b: [["9", "100"], ["10", "100"]], a: [["12", "100"], ["11", "100"]] } }, now);
    const result = impactFromBook(book, 1500);
    expect(result).not.toBeNull();
    if (!result || result === "insufficient") throw new Error("missing impact");
    expect(result.bidPrice).toBeCloseTo(1500 / (100 + 500 / 9));
    expect(result.askPrice).toBeCloseTo(1500 / (100 + 400 / 12));
    expect(result.spreadPct).toBeCloseTo((result.askPrice - result.bidPrice) / ((result.askPrice + result.bidPrice) / 2) * 100);
  });
  test("uses contract multipliers rather than contracts as coins", () => {
    const gate = parseImpactBook("gate", { current: now / 1000, bids: [{ p: "10", s: 100 }], asks: [{ p: "11", s: 100 }] }, now);
    expect(impactFromBook(gate, 101)).toBe("insufficient");
    const okx = parseImpactBook("okx", { code: "0", data: [{ ts: now, bids: [["10", "100"]], asks: [["11", "100"]] }] }, now);
    expect(impactFromBook(okx, 101)).not.toBe("insufficient");
  });
  test("rejects stale, crossed, invalid and wrong-market books; sparse is insufficient", () => {
    const payload = { coin: "xyz:KSTR", time: now, levels: [[{ px: "10", sz: "1" }], [{ px: "11", sz: "1" }]] };
    expect(parseImpactBook("hyperliquid", { ...payload, time: now - 90_001 }, now)).toBeNull();
    expect(parseImpactBook("hyperliquid", { ...payload, coin: "KSTR" }, now)).toBeNull();
    expect(parseImpactBook("binance", { bids: [["12", "1"]], asks: [["11", "1"]] }, now)).toBeNull();
    expect(parseImpactBook("binance", { bids: [["NaN", "1"]], asks: [["11", "1"]] }, now)).toBeNull();
    expect(impactFromBook(parseImpactBook("hyperliquid", payload, now), 3000)).toBe("insufficient");
    expect(impactFromBook(parseImpactBook("binance", { bids: [], asks: [] }, now), 3000)).toBe("insufficient");
  });
  test("rejects invalid and out-of-range API input before network", async () => {
    for (const query of ["notional=0", "notional=Infinity", "notional=1000001", "notional=", "notional=2&notional=3"]) {
      expect((await GET(new Request(`http://localhost/api/star50-arbitrage/impact?${query}`))).status).toBe(400);
    }
  });
  test("independent upstream failures retain all six keys", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new Error("offline"))) as typeof fetch;
    try {
      const result = await loadStar50Impact(3000);
      expect(Object.keys(result)).toHaveLength(6);
      expect(Object.values(result).every(value => value === null)).toBe(true);
    } finally { globalThis.fetch = original; }
  });
});
