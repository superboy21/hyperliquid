import { afterEach, describe, expect, test } from "bun:test";
import { fetchVariationalRates, mapVariationalRates } from "./variational";

const perp = {
  ticker: "XAU-PERP", contract_type: "perpetual", mark_price: "10", volume_24h: "0",
  open_interest: { long_open_interest: "12", short_open_interest: "8" },
  funding: { last: { annualized_rate: "0.1095", interval_rate: "0.0001" }, next: { annualized_rate: "0", interval_rate: "0" }, interval_seconds: 28800, next_timestamp: 1798329600 },
  quotes: { updated_at: "2026-12-26T16:47:39.274427056Z", base: { bid: "9", ask: "11" } },
};
const swap = {
  ticker: "XAU-SWAP", contract_type: "swap", mark_price: "10", volume_24h: "",
  open_interest: { long_open_interest: "0", short_open_interest: null },
  funding: { last: { annualized_long_rate: "0.1557", annualized_short_rate: "0.0957", interval_long_rate: "0.0004325", interval_short_rate: "0.0002658" },
    next: { annualized_long_rate: "0", annualized_short_rate: "-0.2", interval_long_rate: "0", interval_short_rate: "-0.001" }, interval_seconds: 86400, next_timestamp: 1798329600 },
};
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

describe("Variational Omni stats", () => {
  test("preserves contract type, raw funding units, OI notionals and indicative quotes", () => {
    const rows = mapVariationalRates({ listings: [perp, swap, perp, { ...perp, ticker: "XAU-SWAP" }, { ticker: "NO-PERP", contract_type: "unknown" }] });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ exchange: "Variational Omni", symbol: "XAU", rawSymbol: "XAU-PERP", displaySymbol: "XAU-PERP",
      fundingRate: 0.0001, predictedFundingRate: 0, fundingInterval: 28800, markPrice: 10, quoteVolume: 0,
      notionalValue: 20, oiLoaded: true, lastSettlementRate: null,
      variational: { contractType: "perpetual", currentFunding: { annualizedRate: 0.1095 }, nextFundingTime: 1798329600000,
        quotesUpdatedAt: Date.parse("2026-12-26T16:47:39.274Z"), quotes: [{ size: "base", bid: 9, ask: 11 }] } });
    expect(rows[0].bestBid).toBeUndefined();
    expect(rows[0].bestAsk).toBeUndefined();
    expect(rows[0].bidAskSpread).toBeUndefined();
    expect(rows[1]).toMatchObject({ symbol: "XAU", rawSymbol: "XAU-SWAP", displaySymbol: "XAU-SWAP", predictedFundingRate: null,
      variational: { contractType: "swap", lastFunding: { annualizedLongRate: 0.1557, annualizedShortRate: 0.0957, intervalLongRate: 0.0004325, intervalShortRate: 0.0002658 },
        nextFunding: { annualizedLongRate: 0, annualizedShortRate: -0.2 } } });
    expect(Number.isNaN(rows[1].fundingRate)).toBe(true);
    expect(Number.isNaN(rows[1].quoteVolume)).toBe(true);
    expect(Number.isNaN(rows[1].notionalValue)).toBe(true);
  });

  test("rejects empty/malformed roots and treats invalid fields as missing", () => {
    for (const payload of [null, {}, { listings: [] }]) expect(() => mapVariationalRates(payload)).toThrow();
    const row = mapVariationalRates({ listings: [{ ...perp, mark_price: "Infinity", funding: { last: { interval_rate: "" }, interval_seconds: 0, next_timestamp: -1 },
      open_interest: { long_open_interest: "-1", short_open_interest: "0" }, quotes: { updated_at: "bad", base: { bid: "-1", ask: "0" } } }] })[0];
    expect(Number.isNaN(row.markPrice)).toBe(true);
    expect(Number.isNaN(row.fundingRate)).toBe(true);
    expect(Number.isNaN(row.fundingInterval)).toBe(true);
    expect(Number.isNaN(row.notionalValue)).toBe(true);
    expect(row.variational).toMatchObject({ nextFundingTime: null, quotesUpdatedAt: null, quotes: [{ bid: null, ask: null }] });
  });

  test("closed swap with null funding and omitted quotes does not invent rates", () => {
    const row = mapVariationalRates({ listings: [{
      ticker: "XAU-SWAP", contract_type: "swap", funding: null, volume_24h: "0",
      open_interest: { long_open_interest: "0", short_open_interest: "0" },
    }] })[0];
    expect(row.variational).toEqual({
      contractType: "swap", lastFunding: null, nextFunding: null, nextFundingTime: null,
      quotesUpdatedAt: null, quotes: [], longOpenInterest: 0, shortOpenInterest: 0,
    });
    expect(row.quoteVolume).toBe(0);
    expect(row.notionalValue).toBe(0);
    expect(row.predictedFundingRate).toBeNull();
    expect(row.lastSettlementRate).toBeNull();
    expect(Number.isNaN(row.fundingRate)).toBe(true);
    expect(Number.isNaN(row.fundingInterval)).toBe(true);
    expect(Number.isNaN(row.markPrice)).toBe(true);
    expect(row.bestBid).toBeUndefined();
    expect(row.bestAsk).toBeUndefined();
  });

  test("direct network failure falls back; 429 never falls back", async () => {
    let calls: string[] = [];
    globalThis.fetch = (async (url: string | URL | Request) => {
      calls.push(String(url));
      if (calls.length === 1) throw new Error("network");
      return Response.json({ listings: [perp] });
    }) as typeof fetch;
    expect(await fetchVariationalRates()).toHaveLength(1);
    expect(calls[1]).toBe("/api/variational?action=stats");
    calls = [];
    globalThis.fetch = (async (url: string | URL | Request) => {
      calls.push(String(url));
      return Response.json({ retry_after_seconds: 7 }, { status: 429 });
    }) as typeof fetch;
    await expect(fetchVariationalRates()).rejects.toThrow("retry after 7 seconds");
    expect(calls).toHaveLength(1);
  });

  test("caller abort does not fall back", async () => {
    const controller = new AbortController();
    let calls = 0;
    globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) => {
      calls++;
      return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
    }) as typeof fetch;
    const pending = fetchVariationalRates(controller.signal);
    await Promise.resolve();
    controller.abort(new Error("cancelled"));
    await expect(pending).rejects.toThrow("cancelled");
    expect(calls).toBe(1);
  });
});
