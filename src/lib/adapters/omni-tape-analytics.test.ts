import { describe, expect, test } from "bun:test";
import { analyzeTapeHistory } from "./omni-tape-analytics";
import { swapPaymentLabel } from "./variational-swap-calendar";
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

describe("Swap calendar-day forecast averages", () => {
  const mon = Date.UTC(2026, 11, 7, 22, 5);
  const payment = (offset: number, funding: number, fundingShort: number | null = -funding, lead = 4) => {
    const paymentTime = mon + offset * D;
    return point(paymentTime - lead * 60_000, { paymentTime, funding, fundingShort });
  };
  const history = (rows: TapePoint[], day: number, symbol = "USOIL-SWAP") =>
    analyzeTapeHistory(sorted(rows), symbol, 86400, mon + day * D);

  test("uses the New York weekday and 17:00 cutoff, including the spring DST weekend", () => {
    const friday = Date.parse("2026-03-06T22:05Z");
    const monday = Date.parse("2026-03-09T21:05Z");
    const rows = [point(friday - 1000, { paymentTime: friday, funding: 0.3, fundingShort: 0 }),
      point(monday - 1000, { paymentTime: monday, funding: 0.2, fundingShort: 0 })];
    expect(analyzeTapeHistory(rows, "DXI-SWAP", 86400, monday - H).averages[2].rate).toBeCloseTo(0.1);
    expect(analyzeTapeHistory(rows, "DXI-SWAP", 86400, monday).averages[2].rate).toBeCloseTo(0.15);
    expect(swapPaymentLabel("VXI-SWAP", friday)).toBe("预计 3 天");
    expect(swapPaymentLabel("XAG-SWAP", friday)).toBeNull();
    expect(swapPaymentLabel("GBPUSD-SWAP", Date.parse("2026-06-04T01:00Z"))).toBe("预计 3 天");
    expect(swapPaymentLabel("USOIL-SWAP", null)).toBeNull();
  });

  test("five payments cover seven calendar days; the Friday forecast is already tripled", () => {
    const rows = [0.0493, 0.0491, 0.0491, 0.0491, 0.1473].map((r, i) => payment(i, r));
    const sunday = history(rows, 6, "US500-SWAP");
    expect(sunday.averages[7]).toMatchObject({ count: 7, expected: 7 });
    expect(sunday.averages[7].rate).toBeCloseTo(0.3439 / 7, 10);
    expect(sunday.averages[7].shortRate).toBeCloseTo(-0.3439 / 7, 10);
    expect(sunday.lastSwapPaymentTime).toBe(mon + 4 * D);
    expect(sunday.averages[30].rate).toBeNull();
  });

  test("clips weekend days at either edge and permits one payment covering both days", () => {
    const rows = [payment(3, -0.12), payment(4, -0.45), payment(7, -0.19)];
    for (const [day, expected] of [[4, -0.135], [5, -0.15], [6, -0.15], [7, -0.17]]) {
      const a = history(rows, day).averages[2];
      expect(a.count).toBe(2);
      expect(a.rate).toBeCloseTo(expected);
      expect(a.shortRate).toBeCloseTo(-expected);
    }
    expect(history([payment(7, 0)], 7).averages[2]).toMatchObject({ count: 1, rate: null });
  });

  test("T+2 allocates Wednesday across Friday to Sunday, not Thursday or Monday", () => {
    const rows = [payment(0, 0.01), payment(1, 0.02), payment(2, 0.18, 0.09), payment(3, 0.04), payment(4, 0.05)];
    for (const symbol of ["XAU-SWAP", "EURUSD-SWAP"]) {
      expect(history(rows, 3, symbol).averages[2].rate).toBeCloseTo(0.015);
      expect(history(rows, 4, symbol).averages[2].rate).toBeCloseTo(0.04);
      expect(history(rows, 6, symbol).averages[2].rate).toBeCloseTo(0.06);
      expect(history(rows, 6, symbol).averages[2].shortRate).toBeCloseTo(0.03);
      // Monday's publication confirms the value date, but Thursday supplies its rate.
      expect(history([...rows, payment(7, 0.9)], 7, symbol).averages[2].rate).toBeCloseTo(0.05);
      expect(history(rows, 7, symbol).averages[2]).toMatchObject({ rate: null, calendarUncertain: true });
    }
  });

  test("keeps the last paired forecast within 15 minutes; no future or one-sided substitution", () => {
    const rows = [payment(0, 0, 0, 15), payment(0, 0.5, null, 2), payment(1, 0.8, 0.5, 16),
      payment(1, 0.2, 0.4), payment(1, 1, 1, 0), payment(2, 9, 9, 1450)];
    const result = history(rows, 1);
    expect(result.averages[2]).toEqual({ count: 2, expected: 2, rate: 0.1, shortRate: 0.2 });
    expect(result.lastSwapPaymentTime).toBe(mon + D);
    expect(history([payment(0, 1, 1, 16), payment(1, 0)], 1).averages[2].rate).toBeNull();
  });

  test("does not extend a payment across an unexplained weekday closure or invent a schedule", () => {
    const gap = history([payment(0, 0.15), payment(2, 0.05)], 2);
    expect(gap.averages[2]).toMatchObject({ calendarUncertain: true, count: 1, rate: null });
    expect(gap.averages[7].count).toBe(1);
    const unknown = history([payment(0, 0.15), payment(1, 0.05)], 1, "NEW-SWAP");
    expect(unknown.averages[2]).toMatchObject({ calendarUncertain: true, count: 0, rate: null });
  });

  test("30D measures paired days, not event count, and enforces 80% without zero filling", () => {
    const rows: TapePoint[] = [];
    for (let i = 0; i < 30; i++) {
      if (i % 7 >= 5) continue;
      const rate = i % 7 === 4 ? 0.15 : 0.05;
      rows.push(payment(i, rate, -rate, i <= 7 ? 60 : 4));
    }
    const a = history(rows, 29).averages[30];
    expect(a.count).toBe(22);
    expect(a.rate).toBeNull();
    rows.push(payment(0, 0.05), payment(1, 0.05));
    const b = history(rows, 29).averages[30];
    expect(b.count).toBe(24);
    expect(b.rate).toBeCloseTo(0.05);
    expect(b.shortRate).toBeCloseTo(-0.05);
  });
});
