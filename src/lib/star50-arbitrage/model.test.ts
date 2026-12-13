import { describe, expect, test } from "bun:test";
import { buildStar50Snapshot, compareLastPrice, getAnchorTarget } from "./model";
import type { BookQuote, MarketInputs, VenueBook } from "./types";

const at = (iso: string) => Date.parse(iso);
const cutoff = at("2026-12-02T16:00:00Z");
const now = at("2026-12-03T10:00:00Z");
const nav = { date: "2026-12-02", nav: 20, marketPrice: 20.03, premiumPct: 0.15 };
const book = (bid: number, ask: number, time = now - 2_000): BookQuote => ({ bid, ask, price: (bid + ask) / 2, at: time });
const venue = (v: VenueBook["venue"], symbol: string, quoteCurrency: VenueBook["quoteCurrency"], b: BookQuote | null): VenueBook =>
  ({ venue: v, symbol, quoteCurrency, book: b });

function inputs(overrides: Partial<MarketInputs> = {}): MarketInputs {
  return {
    nav: [nav],
    officialNav: null,
    fx: { price: 7.07, at: now - 5_000 },
    fxAnchor: { price: 7, at: cutoff - 60_000, targetAt: cutoff },
    fxAnchors: [{ price: 7, at: cutoff - 60_000, targetAt: cutoff }],
    index: { price: 1530, previousClose: 1500, at: at("2026-12-03T07:00:24Z") },
    usdcUsdt: book(1.0019, 1.0021),
    rtoken: venue("bitget", "RKSTRUSDT", "USDT", book(19.5, 21.9)),
    rtokenLast: { price: 19.62, at: now - 1_000 },
    perps: [
      venue("binance", "KSTRUSDT", "USDT", book(20.9, 21.1)),
      venue("hyperliquid", "xyz:KSTR", "USDC", book(20.8, 21.0)),
      venue("okx", "KSTR-USDT-SWAP", "USDT", null),
    ],
    ...overrides,
  };
}

const estimate = 20 * (7 / 7.07) * (1530 / 1500);

describe("Star 50 estimate and comparisons", () => {
  test("uses only this weekend's Friday official NAV independently of estimate inputs", () => {
    const officialNav = { date: "2026-12-11", nav: 19.29, marketPrice: null, premiumPct: null };
    const base = inputs({ officialNav, nav: null, fx: null, fxAnchor: null, fxAnchors: [], index: null, usdcUsdt: null });
    const saturday = at("2026-12-12T12:00:00Z");
    const snapshot = buildStar50Snapshot(base, saturday);
    expect(snapshot.valuationSource).toBe("kraneshares");
    expect(snapshot.nav).toEqual(officialNav);
    expect(snapshot.estimatedNav).toBe(19.29);
    expect(snapshot.navFallback).toBe(false);
    expect(snapshot.issues).toEqual([]);
    expect(snapshot.appliedIndexPct).toBeNull();
    expect(snapshot.spot.premiumPct).toBeNull();
    for (const date of ["2026-12-10", "2026-12-04", "2026-12-12"]) {
      expect(buildStar50Snapshot({ ...base, officialNav: { ...officialNav, date } }, saturday).valuationSource).toBe("estimate");
    }
    for (const value of [0, -1, Infinity, NaN]) {
      expect(buildStar50Snapshot({ ...base, officialNav: { ...officialNav, nav: value } }, saturday).valuationSource).toBe("estimate");
    }
    for (const time of ["2026-12-11T21:59:59Z", "2026-12-13T22:00:00Z", "2026-12-14T12:00:00Z"]) {
      expect(buildStar50Snapshot(base, at(time)).valuationSource).toBe("estimate");
    }
  });

  test("missing MoneyDJ keeps its own anchor while official-day FX status is diagnostic", () => {
    const sunday = at("2026-12-13T15:00:00Z");
    const fridayAnchor = at("2026-12-11T16:00:00Z");
    const snapshot = buildStar50Snapshot(inputs({
      officialNav: { date: "2026-12-11", nav: 19.29, marketPrice: null, premiumPct: null },
      nav: null,
      fx: { price: 6.6841, at: at("2026-12-11T21:59:31Z") },
      fxAnchors: [{ price: 6.7, at: fridayAnchor - 60_000, targetAt: fridayAnchor }],
      index: null,
    }), sunday);
    expect(snapshot.anchorTargetAt).toBe(at("2026-12-12T16:00:00Z"));
    expect(snapshot.fxStatus).toBe("closed");
    expect(snapshot.fxFactor).toBeNull();
    expect(snapshot.moneyDjEstimate.nav).toBeNull();
    expect(snapshot.moneyDjEstimate.value).toBeNull();
    expect(snapshot.moneyDjEstimate.issues).toContain("nav-unavailable");
    expect(snapshot.appliedIndexPct).toBeNull();
    expect(snapshot.estimatedNav).toBe(19.29);
    expect(snapshot.issues).toEqual([]);
  });
  test("rolls the UTC anchor at exactly 16:00, including on weekends", () => {
    expect(getAnchorTarget(cutoff - 1)).toBe(at("2026-12-01T16:00:00Z"));
    expect(getAnchorTarget(cutoff)).toBe(cutoff);
    expect(getAnchorTarget(now)).toBe(cutoff);
    expect(getAnchorTarget(at("2026-12-06T17:00:00Z"))).toBe(at("2026-12-06T16:00:00Z"));
  });

  test("applies reciprocal USD/CNH and the newest NAV not after the valuation date", () => {
    const s = buildStar50Snapshot(inputs({
      nav: [{ ...nav, date: "2026-12-03", nav: 99 }, nav, { ...nav, date: "2026-12-01", nav: 15 }],
    }), now);
    expect(s.nav).toEqual(nav);
    expect(s.issues).toEqual([]);
    expect(s.fxChangePct).toBeCloseTo(1, 8);
    expect(s.fxFactor).toBeCloseTo(7 / 7.07, 8);
    expect(s.appliedIndexPct).toBeCloseTo(2, 8);
    expect(s.estimatedNav).toBeCloseTo(estimate, 8);
  });

  test("uses midpoints, converts USDT through 1 / USDCUSDT mid, and leaves USDC unconverted", () => {
    const s = buildStar50Snapshot(inputs(), now);
    const usdPerUsdt = 1 / 1.002;
    expect(s.usdPerUsdt).toBeCloseTo(usdPerUsdt, 12);

    expect(s.spot.symbol).toBe("RKSTRUSDT");
    expect(s.spot.quote?.price).toBeCloseTo(20.7, 12);
    expect(s.spot.spreadPct).toBeCloseTo((2.4 / 20.7) * 100, 8);
    expect(s.spot.usdPrice).toBeCloseTo(20.7 * usdPerUsdt, 12);
    expect(s.spot.premiumPct).toBeCloseTo((20.7 * usdPerUsdt / estimate - 1) * 100, 8);

    const [binance, hyperliquid, okx] = s.perps;
    expect(binance.status).toBe("current");
    expect(binance.usdPrice).toBeCloseTo(21 * usdPerUsdt, 12);
    expect(binance.premiumPct).toBeCloseTo((21 * usdPerUsdt / estimate - 1) * 100, 8);
    expect(hyperliquid.usdPrice).toBe(20.9);
    expect(hyperliquid.premiumPct).toBeCloseTo((20.9 / estimate - 1) * 100, 8);
    expect(okx.status).toBe("unavailable");
    expect(okx.symbol).toBe("KSTR-USDT-SWAP");
    expect(okx.premiumPct).toBeNull();
  });

  test("prices the spot alternative at the last price with the same USD conversion and NAV", () => {
    const s = buildStar50Snapshot(inputs(), now);
    const usd = 19.62 / 1.002;
    expect(s.spotLast.status).toBe("current");
    expect(s.spotLast.usdPrice).toBeCloseTo(usd, 12);
    expect(s.spotLast.premiumPct).toBeCloseTo((usd / estimate - 1) * 100, 8);
    expect(s.spot.quote?.price).toBeCloseTo(20.7, 12);

    const stale = buildStar50Snapshot(inputs({ rtokenLast: { price: 19.62, at: now - 91_000 } }), now);
    expect(stale.spotLast.status).toBe("stale");
    expect(stale.spotLast.premiumPct).toBeNull();
    const missing = buildStar50Snapshot(inputs({ rtokenLast: null, usdcUsdt: null }), now);
    expect(missing.spotLast).toEqual({ quote: null, usdPrice: null, premiumPct: null, status: "unavailable" });
  });

  test("a missing or stale USDCUSDT book blocks only USDT venues", () => {
    for (const usdcUsdt of [null, book(1.0019, 1.0021, now - 91_000), book(1.0021, 1.0019)]) {
      const s = buildStar50Snapshot(inputs({ usdcUsdt }), now);
      expect(s.usdPerUsdt).toBeNull();
      expect(s.perps[0].quote?.price).toBe(21);
      expect(s.perps[0].usdPrice).toBeNull();
      expect(s.perps[0].premiumPct).toBeNull();
      expect(s.spot.premiumPct).toBeNull();
      expect(s.perps[1].premiumPct).not.toBeNull();
    }
  });

  test("perpetual last price uses the same USD conversion and rejects stale observations", () => {
    const last = { price: 21, at: now - 4000 };
    expect(compareLastPrice(last, "USDT", 0.98, 20, now).premiumPct).toBeCloseTo(2.9);
    expect(compareLastPrice(last, "USDC", null, 20, now).premiumPct).toBeCloseTo(5);
    expect(compareLastPrice(last, "USDT", null, 20, now).premiumPct).toBeNull();
    expect(compareLastPrice({ ...last, at: now - 91_000 }, "USDC", null, 20, now).status).toBe("stale");
    expect(compareLastPrice(last, "USDC", null, 0, now).premiumPct).toBeNull();
  });

  test("rejects crossed, inconsistent and stale books without affecting other venues", () => {
    const s = buildStar50Snapshot(inputs({
      rtoken: venue("bitget", "RKSTRUSDT", "USDT", book(21, 20)),
      perps: [
        venue("binance", "KSTRUSDT", "USDT", { bid: 20.9, ask: 21.1, price: 20, at: now }),
        venue("gate", "KSTR_USDT", "USDT", book(20.9, 21.1, now - 91_000)),
        venue("hyperliquid", "xyz:KSTR", "USDC", book(20.8, 21.0)),
      ],
    }), now);
    expect(s.spot.status).toBe("unavailable");
    expect(s.perps[0].status).toBe("unavailable");
    expect(s.perps[1].status).toBe("stale");
    expect(s.perps[1].premiumPct).toBeNull();
    expect(s.perps[2].premiumPct).not.toBeNull();
  });

  test("lists a placeholder spot card when the rToken feed is absent", () => {
    const s = buildStar50Snapshot(inputs({ rtoken: null }), now);
    expect(s.spot).toMatchObject({ venue: "bitget", symbol: "RKSTRUSDT", status: "unavailable", premiumPct: null });
  });

  test("does not reapply the index session already covered by the NAV", () => {
    const morning = at("2026-12-03T00:10:00Z");
    const s = buildStar50Snapshot(inputs({
      fx: { price: 7.07, at: morning },
      index: { price: 1530, previousClose: 1500, at: at("2026-12-02T07:00:01Z") },
    }), morning);
    expect(s.index?.dailyChangePct).toBeCloseTo(2, 8);
    expect(s.appliedIndexPct).toBe(0);
    expect(s.estimatedNav).toBeCloseTo(20 * (7 / 7.07), 8);
  });

  test("uses a fresh Tencent observation in the session and rejects an old one", () => {
    const intraday = at("2026-12-03T02:02:00Z");
    const fx = { price: 7.07, at: intraday };
    const live = { price: 1515, previousClose: 1500, at: intraday - 10_000 };
    const ready = buildStar50Snapshot(inputs({ index: live, fx }), intraday);
    expect(ready.index?.status).toBe("current");
    expect(ready.appliedIndexPct).toBeCloseTo(1, 8);
    const stale = buildStar50Snapshot(inputs({ index: { ...live, at: intraday - 181_000 }, fx }), intraday);
    expect(stale.issues).toContain("index-stale");
    expect(stale.estimatedNav).toBeNull();
  });

  test("uses the previous NAV with its own FX basis while today's NAV is unpublished", () => {
    // 16:20 UTC on 12-03: the 12-03 NAV cannot exist yet (US close is 21:00 UTC).
    const at1620 = at("2026-12-03T16:20:00Z");
    const yesterdayAnchor = at("2026-12-02T16:00:00Z");
    const s = buildStar50Snapshot(inputs({
      fx: { price: 7.07, at: at1620 },
      fxAnchors: [{ price: 7, at: yesterdayAnchor - 60_000, targetAt: yesterdayAnchor }],
      index: { price: 1530, previousClose: 1500, at: at("2026-12-03T07:00:24Z") },
      usdcUsdt: book(1.0019, 1.0021, at1620 - 2_000),
      rtoken: venue("bitget", "RKSTRUSDT", "USDT", book(19.5, 21.9, at1620 - 2_000)),
      rtokenLast: { price: 19.62, at: at1620 - 1_000 },
      perps: [venue("binance", "KSTRUSDT", "USDT", book(20.9, 21.1, at1620 - 2_000))],
    }), at1620);
    expect(s.expectedNavDate).toBe("2026-12-03");
    expect(s.nav?.date).toBe("2026-12-02");
    expect(s.navFallback).toBe(true);
    // The FX basis follows the fallback NAV date instead of the nominal target.
    expect(s.anchorTargetAt).toBe(yesterdayAnchor);
    expect(s.issues).toEqual([]);
    expect(s.estimatedNav).toBeCloseTo(20 * (7 / 7.07) * (1530 / 1500), 8);
    expect(s.spot.premiumPct).not.toBeNull();
  });

  test("falls back across a weekend without dropping the estimate", () => {
    // Saturday 18:00 UTC: newest NAV is Friday's, well inside the allowed lag.
    const saturday = at("2026-12-05T18:00:00Z");
    const fridayAnchor = at("2026-12-04T16:00:00Z");
    const s = buildStar50Snapshot(inputs({
      nav: [{ ...nav, date: "2026-12-04" }],
      fx: { price: 7.07, at: saturday },
      fxAnchors: [{ price: 7, at: fridayAnchor - 60_000, targetAt: fridayAnchor }],
      index: { price: 1530, previousClose: 1500, at: at("2026-12-04T07:00:00Z") },
    }), saturday);
    expect(s.navFallback).toBe(true);
    expect(s.expectedNavDate).toBe("2026-12-05");
    expect(s.anchorTargetAt).toBe(fridayAnchor);
    expect(s.appliedIndexPct).toBe(0);
    expect(s.estimatedNav).not.toBeNull();
  });

  test("restores Sunday valuation using the actual Friday close, without bypassing the anchor", () => {
    const sunday = at("2026-12-13T15:00:00Z");
    const fridayAnchor = at("2026-12-11T16:00:00Z");
    const base = inputs({
      nav: [{ ...nav, date: "2026-12-11" }],
      fx: { price: 6.6841, at: at("2026-12-11T21:59:31Z") },
      fxAnchors: [{ price: 6.7, at: fridayAnchor - 60_000, targetAt: fridayAnchor }],
      index: { price: 1530, previousClose: 1500, at: at("2026-12-11T07:00:00Z") },
    });
    const snapshot = buildStar50Snapshot(base, sunday);
    expect(snapshot.fxStatus).toBe("closed");
    expect(snapshot.issues).toEqual([]);
    expect(snapshot.estimatedNav).toBeCloseTo(20 * 6.7 / 6.6841, 8);
    const missing = buildStar50Snapshot({ ...base, fxAnchor: null, fxAnchors: [] }, sunday);
    expect(missing.issues).toContain("fx-anchor-missing");
    expect(missing.estimatedNav).toBeNull();
    const beforeAnchor = buildStar50Snapshot({ ...base, fx: { price: 6.6841, at: fridayAnchor - 1 } }, sunday);
    expect(beforeAnchor.fxStatus).toBe("stale");
    expect(beforeAnchor.estimatedNav).toBeNull();
  });

  test("official NAV overrides a valid weekend estimate and prices converted markets against it", () => {
    const sunday = at("2026-12-13T15:00:00Z");
    const fridayAnchor = at("2026-12-11T16:00:00Z");
    const moneyDj = { ...nav, date: "2026-12-11" };
    const officialNav = { date: "2026-12-11", nav: 19.29, marketPrice: null, premiumPct: null };
    const base = inputs({
      nav: [moneyDj],
      fx: { price: 6.6841, at: at("2026-12-11T21:59:31Z") },
      fxAnchors: [{ price: 6.7, at: fridayAnchor - 60_000, targetAt: fridayAnchor }],
      index: { price: 1530, previousClose: 1500, at: at("2026-12-11T07:00:00Z") },
      usdcUsdt: book(1.0019, 1.0021, sunday - 1000),
      rtoken: venue("bitget", "RKSTRUSDT", "USDT", book(19.6, 19.8, sunday - 1000)),
    });
    const estimate = buildStar50Snapshot(base, sunday);
    const wrongDate = buildStar50Snapshot({ ...base, officialNav: { ...officialNav, date: "2026-12-10" } }, sunday);
    expect(estimate.valuationSource).toBe("estimate");
    expect(estimate.nav).toEqual(moneyDj);
    expect(estimate.issues).toEqual([]);
    expect(estimate.estimatedNav).toBeCloseTo(20 * 6.7 / 6.6841, 8);
    expect(wrongDate.valuationSource).toBe("estimate");
    expect(wrongDate.nav).toEqual(moneyDj);
    expect(wrongDate.estimatedNav).toBe(estimate.estimatedNav);
    const official = buildStar50Snapshot({ ...base, officialNav }, sunday);
    expect(official.valuationSource).toBe("kraneshares");
    expect(official.nav).toEqual(officialNav);
    expect(official.estimatedNav).toBe(19.29);
    expect(official.fxFactor).toBeCloseTo(6.7 / 6.6841, 8);
    expect(official.index?.dailyChangePct).toBeCloseTo(2, 8);
    expect(official.appliedIndexPct).toBe(0);
    expect(official.moneyDjEstimate).toEqual(estimate.moneyDjEstimate);
    expect(official.issues).toEqual([]);
    expect(official.spot.premiumPct).toBeCloseTo((19.7 / 1.002 / 19.29 - 1) * 100, 8);
  });

  test("preserves Thursday MoneyDJ estimate independently of Friday official reference and failures", () => {
    const sunday = at("2026-12-13T15:00:00Z");
    const thursday = at("2026-12-10T16:00:00Z");
    const moneyDj = { ...nav, date: "2026-12-10", nav: 19.81 };
    const officialNav = { date: "2026-12-11", nav: 19.29, marketPrice: null, premiumPct: null };
    const base = inputs({
      nav: [moneyDj], officialNav,
      fx: { price: 6.6841, at: at("2026-12-11T21:59:31Z") },
      fxAnchors: [{ price: 6.6801, at: thursday - 60_000, targetAt: thursday }],
      index: { price: 971.762, previousClose: 1000, at: at("2026-12-11T07:00:00Z") },
      usdcUsdt: book(1, 1, sunday - 1000),
      rtoken: venue("bitget", "RKSTRUSDT", "USDT", book(19.6, 19.8, sunday - 1000)),
    });
    const s = buildStar50Snapshot(base, sunday);
    expect(s.moneyDjEstimate).toMatchObject({ nav: moneyDj, anchorTargetAt: thursday, navFallback: true, issues: [] });
    expect(s.moneyDjEstimate.value).toBeCloseTo(19.239, 3);
    expect(s.anchorTargetAt).toBe(thursday);
    expect(s.fxAnchor?.targetAt).toBe(thursday);
    expect(s.appliedIndexPct).toBeCloseTo(-2.8238, 4);
    expect(s.estimatedNav).toBe(19.29);
    expect(s.spot.premiumPct).toBeCloseTo((19.7 / 19.29 - 1) * 100, 8);
    for (const [override, issue] of [
      [{ fx: null }, "fx-unavailable"],
      [{ fxAnchors: [], fxAnchor: null }, "fx-anchor-missing"],
      [{ index: null }, "index-unavailable"],
    ] as const) {
      const failed = buildStar50Snapshot({ ...base, ...override }, sunday);
      expect(failed.moneyDjEstimate.value).toBeNull();
      expect(failed.moneyDjEstimate.issues).toContain(issue);
      expect(failed.issues).toEqual([]);
      expect(failed.estimatedNav).toBe(19.29);
      expect(failed.spot.premiumPct).toBeCloseTo((19.7 / 19.29 - 1) * 100, 8);
    }
    const invalid = buildStar50Snapshot({ ...base, officialNav: { ...officialNav, nav: 0 } }, sunday);
    expect(invalid.valuationSource).toBe("estimate");
    expect(invalid.estimatedNav).toBe(s.moneyDjEstimate.value);
    expect(invalid.moneyDjEstimate).toEqual(s.moneyDjEstimate);
    expect(invalid.issues).toEqual(invalid.moneyDjEstimate.issues);
  });

  test("applies Monday's return to Friday NAV with Friday's FX anchor", () => {
    const fridayAnchor = at("2026-12-04T16:00:00Z");
    for (const monday of [at("2026-12-07T02:02:00Z"), at("2026-12-07T16:20:00Z")]) {
      const s = buildStar50Snapshot(inputs({
        nav: [{ ...nav, date: "2026-12-04" }],
        fx: { price: 7.07, at: monday },
        fxAnchors: [{ price: 7, at: fridayAnchor - 60_000, targetAt: fridayAnchor }],
        index: { price: 1530, previousClose: 1500, at: monday < at("2026-12-07T07:00:00Z") ? monday - 10_000 : at("2026-12-07T07:00:00Z") },
      }), monday);
      expect(s.navFallback).toBe(true);
      expect(s.anchorTargetAt).toBe(fridayAnchor);
      expect(s.index?.status).toBe(monday < at("2026-12-07T07:00:00Z") ? "current" : "closed");
      expect(s.issues).toEqual([]);
      expect(s.appliedIndexPct).toBeCloseTo(2, 8);
      expect(s.estimatedNav).toBeCloseTo(estimate, 8);
    }
  });

  test("does not apply a stale Monday quote or bypass FX validity", () => {
    const monday = at("2026-12-07T02:02:00Z");
    const fridayAnchor = at("2026-12-04T16:00:00Z");
    const base = inputs({
      nav: [{ ...nav, date: "2026-12-04" }],
      fx: { price: 7.07, at: monday },
      fxAnchors: [{ price: 7, at: fridayAnchor - 60_000, targetAt: fridayAnchor }],
      index: { price: 1530, previousClose: 1500, at: monday - 181_000 },
    });
    const stale = buildStar50Snapshot(base, monday);
    expect(stale.issues).toContain("index-stale");
    expect(stale.appliedIndexPct).toBeNull();
    expect(stale.estimatedNav).toBeNull();
    const missingAnchor = buildStar50Snapshot({
      ...base, index: { ...base.index!, at: monday - 10_000 }, fxAnchors: [], fxAnchor: null,
    }, monday);
    expect(missingAnchor.issues).toContain("fx-anchor-missing");
    expect(missingAnchor.estimatedNav).toBeNull();
  });

  test("rejects multi-day gaps containing weekdays", () => {
    for (const [navDate, indexDate, current] of [
      ["2026-12-03", "2026-12-07", "2026-12-07T10:00:00Z"],
      ["2026-12-04", "2026-12-08", "2026-12-08T10:00:00Z"],
      ["2026-12-01", "2026-12-03", "2026-12-03T10:00:00Z"],
    ]) {
      const time = at(current);
      const anchor = at(`${navDate}T16:00:00Z`);
      const s = buildStar50Snapshot(inputs({
        nav: [{ ...nav, date: navDate }],
        fx: { price: 7.07, at: time },
        fxAnchors: [{ price: 7, at: anchor - 60_000, targetAt: anchor }],
        index: { price: 1530, previousClose: 1500, at: at(`${indexDate}T07:00:00Z`) },
      }), time);
      expect(s.navFallback).toBe(true);
      expect(s.issues).toContain("index-date-mismatch");
      expect(s.appliedIndexPct).toBeNull();
      expect(s.estimatedNav).toBeNull();
    }
  });

  test("does not estimate from a NAV that is too old to trust", () => {
    const s = buildStar50Snapshot(inputs({ nav: [{ ...nav, date: "2026-11-20" }] }), now);
    expect(s.expectedNavDate).toBe("2026-12-02");
    expect(s.nav?.date).toBe("2026-11-20");
    expect(s.navFallback).toBe(false);
    expect(s.issues).toContain("nav-date-mismatch");
    expect(s.estimatedNav).toBeNull();
    expect(s.spot.premiumPct).toBeNull();
    expect(s.perps.every(p => p.premiumPct === null)).toBe(true);
    expect(s.perps[0].quote?.price).toBe(21);
  });

  test("rejects a 16:00 candle close, prior-day anchor, and stale FX", () => {
    const s = buildStar50Snapshot(inputs({
      fxAnchor: { price: 7, at: cutoff, targetAt: cutoff },
      fxAnchors: [{ price: 7, at: cutoff, targetAt: cutoff }],
      fx: { price: 7.07, at: now - 181_000 },
    }), now);
    expect(s.issues).toContain("fx-anchor-missing");
    expect(s.issues).toContain("fx-stale");
    expect(s.estimatedNav).toBeNull();
    const wrongDay = buildStar50Snapshot(inputs({
      fxAnchor: { price: 7, at: cutoff - 86_460_000, targetAt: cutoff - 86_400_000 },
      fxAnchors: [{ price: 7, at: cutoff - 86_460_000, targetAt: cutoff - 86_400_000 }],
    }), now);
    expect(wrongDay.issues).toContain("fx-anchor-missing");
    expect(wrongDay.estimatedNav).toBeNull();
  });
});
