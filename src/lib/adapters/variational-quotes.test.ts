import { describe, expect, test } from "bun:test";
import { getVariationalReferenceImpact, getVariationalReferenceQuote } from "./variational-quotes";
import type { VariationalMarketData } from "./variational-types";

const now = 1_800_000_000_000;
const data: VariationalMarketData = {
  contractType: "perpetual", currentFunding: null, nextFunding: null,
  nextFundingTime: null, quotesUpdatedAt: now, longOpenInterest: null, shortOpenInterest: null,
  quotes: [
    { size: "base", bid: 99, ask: 101 },
    { size: "size_1k", bid: 98, ask: 102 },
    { size: "size_100k", bid: 95, ask: 105 },
    { size: "size_1m", bid: 90, ask: 110 },
  ],
};

describe("Variational RFQ display references", () => {
  test("uses a valid same-size quote and accepts the freshness limits and zero spread", () => {
    expect(getVariationalReferenceQuote(data, "base", now)).toEqual({
      bidPrice: 99, askPrice: 101, mid: 100, spread: 2, updatedAtMs: now,
    });
    expect(getVariationalReferenceQuote({ ...data, quotesUpdatedAt: now - 600_000 }, "base", now)?.mid).toBe(100);
    expect(getVariationalReferenceQuote({ ...data, quotesUpdatedAt: now + 5_000 }, "base", now)?.mid).toBe(100);
    expect(getVariationalReferenceQuote({ ...data, quotes: [{ size: "base", bid: 100, ask: 100 }] }, "base", now)?.spread).toBe(0);
  });

  test("rejects absent, stale, future, invalid, crossed or incomplete pairs without fallback", () => {
    expect(getVariationalReferenceQuote(undefined, "base", now)).toBeNull();
    for (const timestamp of [null, 0, NaN, Infinity, now - 600_001, now + 5_001]) {
      expect(getVariationalReferenceQuote({ ...data, quotesUpdatedAt: timestamp }, "base", now)).toBeNull();
    }
    for (const [bid, ask] of [[null, 100], [100, null], [0, 100], [-1, 100], [NaN, 100], [100, Infinity], [101, 100]] as const) {
      expect(getVariationalReferenceQuote({ ...data, quotes: [{ size: "base", bid, ask }, { size: "size_1k", bid: 99, ask: 101 }] }, "base", now)).toBeNull();
    }
    expect(getVariationalReferenceQuote(data, "base", NaN)).toBeNull();
    expect(getVariationalReferenceQuote({ ...data, quotes: [] }, "base", now)).toBeNull();
    expect(getVariationalReferenceQuote({ ...data, quotes: [{ size: "base", bid: Number.MIN_VALUE, ask: Number.MIN_VALUE }] }, "base", now)).toBeNull();
  });

  test("computes only exact notionals from base and matched size, without I/O", () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (() => { calls++; throw new Error("unexpected fetch"); }) as typeof fetch;
    try {
      expect(getVariationalReferenceImpact(data, 1000, now)).toEqual({
        bidPrice: 98, askPrice: 102, mid: 100, bboMid: 100, spread: 4,
        buyImpactSpread: 2, sellImpactSpread: 2, updatedAtMs: now,
      });
      expect(getVariationalReferenceImpact(data, 100000, now)).toMatchObject({
        bidPrice: 95, askPrice: 105, spread: 10, buyImpactSpread: 5, sellImpactSpread: 5,
      });
      for (const amount of [200, 999, 3000, 5000, 10000, 1000000, NaN]) {
        expect(getVariationalReferenceImpact(data, amount, now)).toBeNull();
      }
      expect(getVariationalReferenceImpact({ ...data, quotes: data.quotes.filter((q) => q.size !== "base") }, 1000, now)).toBeNull();
      expect(getVariationalReferenceImpact({ ...data, quotes: data.quotes.filter((q) => q.size !== "size_1k") }, 1000, now)).toBeNull();
      expect(calls).toBe(0);
    } finally {
      globalThis.fetch = original;
    }
  });
});
