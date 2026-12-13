import { describe, expect, test } from "bun:test";
import { mergeClientBinance, parseBinanceBookTicker, parseUsdcUsdtDepth, type ClientBinanceUpdate } from "./client-binance";
import type { Comparison, Star50MarketMetrics, Star50Snapshot } from "./types";

const now = 1796310000000;
const book = (bid: number, ask: number, at = now - 1000) => ({ bid, ask, price: (bid + ask) / 2, at });

const emptyMetrics = (): Star50MarketMetrics => ({
  last: null, indexPrice: null, change24hPct: null, premiumIndexPct: null, turnover24h: null,
  openInterestValue: null, fundingIntervalHours: null, predictedRate: null,
  latestSettlementRate: null, average2d: null, average7d: null, average30d: null,
});

function comparison(venue: Comparison["venue"], symbol: string, quoteCurrency: Comparison["quoteCurrency"], quote: Comparison["quote"]): Comparison {
  return { venue, symbol, quoteCurrency, quote, spreadPct: null, usdPrice: null, premiumPct: null, status: quote ? "current" : "unavailable" };
}

/** Deployment snapshot: Binance perp and USDC/USDT both missing (451 at the host). */
function serverSnapshot(): Star50Snapshot {
  return {
    asOf: now, valuationSource: "estimate", nav: null, expectedNavDate: "2026-12-03", anchorTargetAt: 0, navFallback: false,
    fx: null, fxStatus: "unavailable", fxAnchor: null, usdcUsdt: null, usdPerUsdt: null, fxChangePct: null, fxFactor: null,
    index: null, appliedIndexPct: null, estimatedNav: 19.72, issues: [],
    moneyDjEstimate: { value: 19.72, nav: null, anchorTargetAt: 0, navFallback: false, issues: [] },
    spot: comparison("bitget", "RKSTRUSDT", "USDT", book(19.62, 19.64)),
    spotLast: { quote: { price: 19.63, at: now - 2_000 }, usdPrice: null, premiumPct: null, status: "current" },
    perps: [
      comparison("binance", "KSTRUSDT", "USDT", null),
      comparison("bitget", "KSTRUSDT", "USDT", book(19.66, 19.67)),
      comparison("okx", "KSTR-USDT-SWAP", "USDT", book(19.65, 19.66)),
      comparison("gate", "KSTR_USDT", "USDT", book(19.65, 19.67)),
      comparison("hyperliquid", "xyz:KSTR", "USDC", book(19.63, 19.65)),
    ],
    metrics: {
      "binance:KSTRUSDT": emptyMetrics(),
      "bitget:KSTRUSDT": { ...emptyMetrics(), turnover24h: 370000 },
      "hyperliquid:xyz:KSTR": { ...emptyMetrics(), turnover24h: 63000 },
    },
  };
}

function update(overrides: Partial<ClientBinanceUpdate> = {}): ClientBinanceUpdate {
  return {
    usdcUsdt: book(1.00136, 1.00137),
    book: book(19.69, 19.70),
    metrics: { ...emptyMetrics(), turnover24h: 900000, openInterestValue: 1100000 },
    ...overrides,
  };
}

describe("STAR50 client Binance lane", () => {
  test("keeps official NAV and source while restoring conversion", () => {
    const snapshot = { ...serverSnapshot(), valuationSource: "kraneshares" as const, estimatedNav: 19.29,
      moneyDjEstimate: { value: null, nav: { date: "2026-12-10", nav: 19.81, marketPrice: null, premiumPct: null },
        anchorTargetAt: 123, navFallback: true, issues: ["fx-stale" as const] } };
    const merged = mergeClientBinance(snapshot, update(), now);
    expect(merged.valuationSource).toBe("kraneshares");
    expect(merged.estimatedNav).toBe(19.29);
    expect(merged.moneyDjEstimate).toEqual(snapshot.moneyDjEstimate);
    expect(merged.anchorTargetAt).toBe(snapshot.anchorTargetAt);
    expect(merged.perps[0].premiumPct).toBeCloseTo((19.695 / 1.001365 / 19.29 - 1) * 100, 8);
  });
  test("parses spot depth and the KSTRUSDT book ticker strictly", () => {
    const at = now - 500;
    expect(parseUsdcUsdtDepth({ bids: [["1.0013", "9"]], asks: [["1.0014", "9"]] }, at)).toEqual({
      bid: 1.0013, ask: 1.0014, price: 1.00135, at,
    });
    expect(parseUsdcUsdtDepth({ bids: [], asks: [] }, at)).toBeNull();
    expect(parseUsdcUsdtDepth({ bids: [["1.002", "1"]], asks: [["1.001", "1"]] }, at)).toBeNull();
    expect(parseUsdcUsdtDepth(null, at)).toBeNull();
    expect(parseBinanceBookTicker({ symbol: "KSTRUSDT", bidPrice: "19.69", askPrice: "19.70", time: at })).toEqual({
      bid: 19.69, ask: 19.7, price: 19.695, at,
    });
    expect(parseBinanceBookTicker({ symbol: "ETHUSDT", bidPrice: "19.69", askPrice: "19.70", time: at })).toBeNull();
  });

  test("restores Binance book, USD conversion and every USDT NAV premium", () => {
    const merged = mergeClientBinance(serverSnapshot(), update(), now);
    const usdPerUsdt = 1 / 1.001365;

    expect(merged.usdcUsdt?.price).toBeCloseTo(1.001365, 12);
    expect(merged.usdPerUsdt).toBeCloseTo(usdPerUsdt, 12);

    const binance = merged.perps[0];
    expect(binance.quote?.price).toBeCloseTo(19.695, 12);
    expect(binance.status).toBe("current");
    expect(binance.usdPrice).toBeCloseTo(19.695 * usdPerUsdt, 12);
    expect(binance.premiumPct).toBeCloseTo((19.695 * usdPerUsdt / 19.72 - 1) * 100, 10);
    expect(binance.spreadPct).toBeCloseTo((0.01 / 19.695) * 100, 10);

    // The spot, spotLast and every other USDT venue regain conversions too.
    expect(merged.spot.usdPrice).toBeCloseTo(19.63 * usdPerUsdt, 12);
    expect(merged.spot.premiumPct).toBeCloseTo((19.63 * usdPerUsdt / 19.72 - 1) * 100, 10);
    expect(merged.spotLast.usdPrice).toBeCloseTo(19.63 * usdPerUsdt, 12);
    expect(merged.perps[1].premiumPct).toBeCloseTo((19.665 * usdPerUsdt / 19.72 - 1) * 100, 10);
    // USDC is already USD and must not be re-converted.
    expect(merged.perps[4].premiumPct).toBeCloseTo((19.64 / 19.72 - 1) * 100, 10);
  });

  test("client statistics fill the Binance row without wiping server values", () => {
    const merged = mergeClientBinance(serverSnapshot(), update(), now);
    expect(merged.metrics?.["binance:KSTRUSDT"]).toMatchObject({ turnover24h: 900000, openInterestValue: 1100000 });
    expect(merged.metrics?.["bitget:KSTRUSDT"]?.turnover24h).toBe(370000);

    const empty = update({ metrics: emptyMetrics() });
    const kept = mergeClientBinance(serverSnapshot(), empty, now);
    expect(kept.metrics?.["binance:KSTRUSDT"]?.turnover24h).toBeNull();
  });

  test("a stale or missing browser book leaves the server snapshot intact", () => {
    const first = serverSnapshot();
    first.usdcUsdt = book(1.00136, 1.00137, now - 1_000);
    first.usdPerUsdt = 1 / 1.001365;
    const merged = mergeClientBinance(first, update({ usdcUsdt: null, book: book(19.69, 19.70, now - 120_000) }), now);
    // Server bridge wins and the stale browser ticker is rejected.
    expect(merged.usdcUsdt?.price).toBeCloseTo(1.001365, 12);
    expect(merged.perps[0].quote).toBeNull();
    expect(merged.perps[0].status).toBe("unavailable");
  });

  test("no NAV estimate means no fabricated premiums", () => {
    const snapshot = { ...serverSnapshot(), estimatedNav: null, issues: ["fx-stale" as const] };
    const merged = mergeClientBinance(snapshot, update(), now);
    expect(merged.spot.premiumPct).toBeNull();
    for (const perp of merged.perps) expect(perp.premiumPct).toBeNull();
    expect(merged.perps[0].usdPrice).not.toBeNull();
  });
});
