import { describe, expect, test } from "bun:test";
import { analyzeTapeHistory } from "./omni-tape-analytics";
import type { TapePoint } from "./omni-tape-types";

const H = 3_600_000, D = 24 * H;
const now = Date.UTC(2026, 11, 28);
function point(time: number, fields: Partial<TapePoint> = {}): TapePoint {
  return { time, mark: null, volume24h: null, oiLong: null, oiShort: null,
    funding: null, fundingShort: null, paymentTime: null, spreadBps: null,
    cost1kBps: null, buy100kBps: null, sell100kBps: null, ...fields };
}
const sorted = (p: TapePoint[]) => p.sort((a, b) => a.time - b.time);

describe("Omni Tape analytics", () => {
  test("rejects empty and future-only data", () => {
    expect(() => analyzeTapeHistory([], "BTC-PERP", 3600, now)).toThrow();
    expect(() => analyzeTapeHistory([point(now + 1)], "BTC-PERP", 3600, now)).toThrow();
    for (const interval of [0, NaN]) {
      expect(analyzeTapeHistory([point(now)], "BTC-PERP", interval, now).averages[2])
        .toEqual({ rate: null, shortRate: null, count: 0, expected: 0 });
    }
  });
  test("daily nearest midnight within one hour, gaps break returns, future ignored", () => {
    const data = Array.from({ length: 30 }, (_, i) => point(now - (29 - i) * D + (i === 29 ? 0 : H), { mark: 100 + i * i }));
    data.push(point(now + 1, { mark: 1 }));
    const result = analyzeTapeHistory(sorted(data), "BTC-PERP", 3600, now);
    expect(result.dailyReturns).toBe(29);
    expect(result.volatility).not.toBeNull();
    expect(result.sampledAt).toBe(now);
    data[10].mark = null;
    expect(analyzeTapeHistory(data, "BTC-PERP", 3600, now).dailyReturns).toBe(27);
    for (let i = 5; i < 9; i++) data[i].mark = null;
    expect(analyzeTapeHistory(data, "BTC-PERP", 3600, now).volatility).toBeNull();
  });
  test("selects last valid forecast per elapsed payment and preserves zero", () => {
    const rows: TapePoint[] = [];
    for (let i = 0; i < 48; i++) {
      const t = now - i * H;
      rows.push(point(t - 15 * 60_000, { paymentTime: t, funding: 0.5 }));
      rows.push(point(t - 1, { paymentTime: t, funding: 0 }));
      rows.push(point(t, { paymentTime: t, funding: 9 }));
    }
    rows.push(point(now - 1000, { paymentTime: now + H, funding: 9 }));
    const a = analyzeTapeHistory(sorted(rows), "BTC-PERP", 3600, now).averages[2];
    expect(a).toEqual({ rate: 0, shortRate: null, count: 48, expected: 48 });
  });
  test("missing forecasts and settlements suppress under 80 percent", () => {
    const rows = Array.from({ length: 20 }, (_, i) => {
      const t = now - i * 2 * H;
      return point(t - 1000, { paymentTime: t, funding: 0.1 });
    });
    const a = analyzeTapeHistory(sorted(rows), "BTC-PERP", 3600, now).averages[2];
    expect(a.count).toBe(20);
    expect(a.expected).toBe(48);
    expect(a.rate).toBeNull();
  });
  test("only 30D Perps use hourly archives; window follows payment time, not observation time", () => {
    const rows: TapePoint[] = [];
    for (let i = 0; i < 90; i++) {
      const paymentTime = now - i * 8 * H;
      const lead = i < 21 ? H / 4 : H;
      const miss = i === 0 || i === 20 || i === 22;
      rows.push(point(paymentTime - lead - (miss ? 1 : 0), {
        paymentTime, funding: i < 21 ? 0.1 : 0.2, fundingShort: -0.1,
      }));
      if (i === 23) {
        rows.push(point(paymentTime - 60_000, { paymentTime, funding: 0.1, fundingShort: -0.1 }));
        rows.push(point(paymentTime, { paymentTime, funding: 9, fundingShort: 9 }));
      }
    }
    const perp = analyzeTapeHistory(sorted(rows), "BTC-PERP", 28_800, now).averages;
    expect(perp[2]).toMatchObject({ count: 5, expected: 6 });
    expect(perp[7]).toMatchObject({ count: 19, expected: 21 });
    expect(perp[7].rate).toBeCloseTo(0.1);
    expect(perp[30]).toMatchObject({ count: 87, expected: 90, wideCount: 67 });
    expect(perp[30].rate).toBeCloseTo((20 * 0.1 + 67 * 0.2) / 87);
    const swap = analyzeTapeHistory(rows, "XAU-SWAP", 0, now).averages;
    expect(swap[30]).toEqual({ count: 20, expected: 90, rate: null, shortRate: null });
    expect(swap[7].shortRate).toBeCloseTo(-0.1);
  });
  test("credible mixed cadence uses duration weights", () => {
    const rows: TapePoint[] = [];
    for (let t = now - 48 * H; t <= now; t += t < now - 24 * H ? H : 2 * H) {
      rows.push(point(t - (t <= now - 24 * H ? H : 2 * H) + 15 * 60_000,
        { paymentTime: t, funding: 2 }));
      rows.push(point(t - 1000, { paymentTime: t, funding: t <= now - 24 * H ? 1 : 3 }));
    }
    const a = analyzeTapeHistory(sorted(rows), "BTC-PERP", 3600, now).averages[2];
    expect(a.expected).toBe(36);
    expect(a.count).toBe(36);
    expect(a.rate).toBeCloseTo(2);
  });
  test("swap pairs and published event coverage, with window span gate", () => {
    const rows = [point(now - 2 * D), point(now)];
    for (let i = 0; i < 5; i++) {
      const t = now - i * 10 * H;
      rows.push(point(t - 1000, { paymentTime: t, funding: i, fundingShort: i === 2 ? null : -i }));
    }
    const a = analyzeTapeHistory(sorted(rows), "BTC-SWAP", NaN, now).averages[2];
    expect(a.expected).toBe(5);
    expect(a.count).toBe(4);
    expect(a.rate).toBe(2);
    expect(a.shortRate).toBe(-2);
    const short = analyzeTapeHistory(rows.filter((p) => p.time > now - D), "BTC-SWAP", 3600, now).averages[2];
    expect(short.rate).toBeNull();
    const single = analyzeTapeHistory(sorted([point(now - 2 * D), point(now),
      point(now - 1000, { paymentTime: now, funding: 0, fundingShort: 0 })]),
    "BTC-SWAP", 0, now).averages[2];
    expect(single).toEqual({ count: 1, expected: 1, rate: null, shortRate: null });
  });
  test("late or irregular publication does not claim a slower cadence", () => {
    const rows: TapePoint[] = [];
    for (let t = now - 46 * H; t <= now; t += 2 * H) {
      rows.push(point(t - 2 * H + 15 * 60_000 + 1, { paymentTime: t, funding: 1 }));
      rows.push(point(t - 1, { paymentTime: t, funding: 1 }));
    }
    const a = analyzeTapeHistory(sorted(rows), "BTC-PERP", 3600, now).averages[2];
    expect(a.expected).toBe(48);
    expect(a.count).toBe(24);
    expect(a.rate).toBeNull();
  });
  test("unknown interval leaves mark history and volatility available", () => {
    const rows = Array.from({ length: 30 }, (_, i) =>
      point(now - (29 - i) * D, { mark: 100 + i * i }));
    const result = analyzeTapeHistory(rows, "BTC-PERP", NaN, now);
    expect(result.points).toHaveLength(30);
    expect(result.dailyReturns).toBe(29);
    expect(result.volatility).not.toBeNull();
  });
});
