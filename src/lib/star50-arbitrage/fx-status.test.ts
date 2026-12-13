import { describe, expect, test } from "bun:test";
import { classifyFxQuote, getWeekendFriday } from "./fx-status";

const at = (value: string) => Date.parse(value);
const status = (quote: string, now: string, anchor = "2026-01-01T00:00:00Z") =>
  classifyFxQuote({ price: 6.6841, at: at(quote) }, at(now), at(anchor));

describe("FX weekend status (New York time)", () => {
  test("weekend Friday follows the DST transition within the weekend", () => {
    for (const [friday, close, reopen] of [
      ["2026-03-06", "2026-03-06T22:00:00Z", "2026-03-08T21:00:00Z"],
      ["2026-10-30", "2026-10-30T21:00:00Z", "2026-11-01T22:00:00Z"],
    ]) {
      expect(getWeekendFriday(at(close) - 1)).toBeNull();
      expect(getWeekendFriday(at(close))).toBe(friday);
      expect(getWeekendFriday(at(reopen) - 1)).toBe(friday);
      expect(getWeekendFriday(at(reopen))).toBeNull();
    }
  });
  for (const [friday, sunday, close] of [
    ["2026-12-11", "2026-12-13", "22"],
    ["2026-07-10", "2026-07-12", "21"],
  ]) {
    test(`honors the close and reopen boundaries for ${friday}`, () => {
      const closeAt = at(`${friday}T${close}:00:00Z`);
      const reopen = at(`${sunday}T${close}:00:00Z`);
      const quote = { price: 7, at: closeAt - 180_000 };
      const anchor = at("2026-01-01T00:00:00Z");
      expect(classifyFxQuote(quote, closeAt - 1, anchor)).toBe("current");
      expect(classifyFxQuote(quote, closeAt, anchor)).toBe("closed");
      expect(classifyFxQuote(quote, closeAt + 1, anchor)).toBe("closed");
      expect(classifyFxQuote(quote, reopen - 1, anchor)).toBe("closed");
      expect(classifyFxQuote(quote, reopen, anchor)).toBe("stale");
      expect(classifyFxQuote({ ...quote, at: closeAt - 180_001 }, closeAt + 1, anchor)).toBe("stale");
      expect(classifyFxQuote({ ...quote, at: closeAt }, reopen - 1, anchor)).toBe("closed");
      expect(classifyFxQuote({ ...quote, at: closeAt + 1 }, reopen - 1, anchor)).toBe("stale");
      expect(classifyFxQuote({ ...quote, at: closeAt + 1 }, closeAt + 2, anchor)).toBe("current");
    });
  }

  test("rejects previous week, weekday staleness, invalid quotes and pre-anchor data", () => {
    expect(status("2026-12-04T21:59:31Z", "2026-12-13T15:00:00Z")).toBe("stale");
    expect(status("2026-12-10T21:59:31Z", "2026-12-10T22:05:00Z")).toBe("stale");
    expect(status("2026-12-11T21:59:31Z", "2026-12-13T15:00:00Z", "2026-12-12T16:00:00Z")).toBe("stale");
    const now = at("2026-12-13T15:00:00Z");
    for (const quote of [null, { price: 0, at: now }, { price: NaN, at: now }, { price: 7, at: NaN }, { price: 7, at: now + 15_001 }]) {
      expect(classifyFxQuote(quote, now, 0)).toBe("unavailable");
    }
  });
});
