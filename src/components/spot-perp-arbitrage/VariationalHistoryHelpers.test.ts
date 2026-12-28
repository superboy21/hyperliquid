import { describe, expect, test } from "bun:test";
import type { TapePoint } from "@/lib/adapters/omni-tape-types";
import { compareMarks, gapThreshold, historyValues } from "./VariationalHistoryHelpers";

const point = (time: number, mark: number | null): TapePoint => ({
  time, mark, volume24h: null, oiLong: null, oiShort: null, funding: null,
  fundingShort: null, paymentTime: null, spreadBps: null, cost1kBps: null,
  buy100kBps: null, sell100kBps: null,
});

describe("Variational history chart data", () => {
  test("sorts samples and preserves missing values and time gaps", () => {
    expect(historyValues([point(3_600_000, 3), point(0, 1), point(600_000, null)], (p) => p.mark))
      .toEqual([[0, 1], [600_000, null], [600_001, null], [3_600_000, 3]]);
  });
  test("compares only exact timestamps and never divides by zero", () => {
    const result = compareMarks([point(0, 10), point(1000, 20), point(2000, 30)], [point(0, 2), point(1001, 4), point(2000, 0)]);
    expect(result.difference).toEqual([[0, 8], [1000, null], [2000, 30]]);
    expect(result.ratio).toEqual([[0, 5], [1000, null], [2000, null]]);
  });
  test("uses retention cadence by age, including boundary transitions", () => {
    const hour = 3_600_000;
    const day = 24 * hour;
    const now = 60 * day;
    expect(gapThreshold(now - 7 * day, now)).toBe(27 * 60_000);
    expect(gapThreshold(now - 7 * day - 1, now)).toBe(1.8 * hour);
    expect(gapThreshold(now - 30 * day, now)).toBe(1.8 * hour);
    expect(gapThreshold(now - 30 * day - 1, now)).toBe(1.8 * 4 * hour);
    for (const [age, cadence] of [[day, hour / 4], [10 * day, hour], [40 * day, 4 * hour]]) {
      const start = now - age;
      expect(historyValues([point(start, 1), point(start + cadence, 2)], (p) => p.mark, now))
        .toEqual([[start, 1], [start + cadence, 2]]);
      expect(historyValues([point(start, 1), point(start + cadence * 2, 2)], (p) => p.mark, now))
        .toEqual([[start, 1], [start + 1, null], [start + cadence * 2, 2]]);
    }
    for (const [boundary, cadence] of [[7 * day, hour], [30 * day, 4 * hour]]) {
      const start = now - boundary - cadence / 2;
      expect(historyValues([point(start, 1), point(start + cadence, 2)], (p) => p.mark, now))
        .toEqual([[start, 1], [start + cadence, 2]]);
    }
  });
  test("compares older samples without artificial gaps, using the shared clock", () => {
    const hour = 3_600_000;
    const now = 40 * 24 * hour;
    const points = [point(0, 10), point(4 * hour, 20)];
    expect(compareMarks(points, [point(0, 2), point(4 * hour, 4)], now).ratio)
      .toEqual([[0, 5], [4 * hour, 5]]);
  });
});
