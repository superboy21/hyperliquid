import { describe, expect, test } from "bun:test";
import { parseTapeCsv, parseTapeSummary, validateTapeSymbol } from "./omni-tape-parse";

const now = Math.floor(Date.now() / 1000) - 10;

describe("Omni Tape parsing", () => {
  test("accepts only uppercase native symbols", () => {
    for (const s of ["BTC-PERP", "BRK.B-SWAP", "1000ABC-PERP", "ABC_DEF-PERP"]) expect(validateTapeSymbol(s)).toBe(true);
    for (const s of ["btc-PERP", "../BTC-PERP", "BTC/USDT-PERP", "BTC", "-PERP", "BTC-PERP\n"]) expect(validateTapeSymbol(s)).toBe(false);
  });
  test("parses safe compact summaries and optional perp gap statistics", () => {
    const gap = { n: 5, above: 2, below: 3, avg: -0.2 };
    const summary = parseTapeSummary({ t: now, markets: [
      { tk: "BTC-PERP", type: "perp", cls: "crypto", d24: { mark: -0.03 }, p24: gap },
      { tk: "XAU-SWAP", type: "swap", cls: "commodity", d24: { mark: 0 }, p24: gap },
      { tk: "FOO-PERP", type: "perp", cls: "unknown", d24: { mark: "1" }, p24: { ...gap, above: 3 } },
      { tk: "MISMATCH-PERP", type: "swap", cls: "stock" },
    ] });
    expect(summary).toEqual({
      "BTC-PERP": { sampledAt: now * 1000, change24h: -3, category: "加密货币", gap24h: gap },
      "XAU-SWAP": { sampledAt: now * 1000, change24h: 0, category: "商品" },
      "FOO-PERP": { sampledAt: now * 1000, change24h: null, category: "其他" },
    });
    for (const p24 of [{ n: 0, above: 0, below: 0, avg: 0 }, { ...gap, n: 1.5 },
      { ...gap, above: -1 }, { ...gap, below: 0.5 }, { ...gap, avg: Infinity },
      { ...gap, avg: "0" }, null]) {
      expect(parseTapeSummary({ t: now, markets: [{ tk: "A-PERP", type: "perp", p24 }] })["A-PERP"]).not.toHaveProperty("gap24h");
    }
    expect(parseTapeSummary({ t: Date.now() / 1000 + 100, markets: [] })).toEqual({});
    expect(parseTapeSummary({ t: "123", markets: [] })).toEqual({});
    expect(parseTapeSummary(null)).toEqual({});
  });
  test("uses headers, filters invalid timestamps, deduplicates with last row and preserves blanks", () => {
    const csv = `\ufeff \nmark,t,fo,fs,spread,o1k,imp100k,o100k,fat,vol,oiL,oiS\r\n` +
      `2,${now},0.1,-0.2,4,3,8,6,${now + 100},,0,Infinity\r\n` +
      `1,${now - 1},,,0,,,,,,, \r\n` +
      `3,${now},0,0,2,1,4,5,${now + 200},9,10,11\r\n` +
      `4,${now + 10000},,,,,,,,,,\r\ninvalid,garbage,,,,,,,,,,`;
    const points = parseTapeCsv(csv, "XAU-SWAP");
    expect(points).toHaveLength(2);
    expect(points[0]).toMatchObject({ time: (now - 1) * 1000, funding: null, spreadBps: 0, sell100kBps: null });
    expect(points[1]).toEqual({ time: now * 1000, mark: 3, volume24h: 9, oiLong: 10, oiShort: 11,
      funding: 0, fundingShort: 0, paymentTime: (now + 200) * 1000, spreadBps: 2, cost1kBps: 1,
      buy100kBps: 4, sell100kBps: 6 });
    expect(parseTapeCsv(csv, "BTC-PERP")[1].fundingShort).toBeNull();
    expect(parseTapeCsv(`t,mark,vol,oiS\n${now},, ,Infinity`, "BTC-PERP")[0]).toMatchObject({ mark: null, volume24h: null, oiShort: null });
    expect(parseTapeCsv("mark,mark,t\n1,2,3", "BTC-PERP")).toEqual([]);
    expect(parseTapeCsv(csv, "../BTC-PERP")).toEqual([]);
  });
  test("rejects inherited categories and invalid price, volume and open interest", () => {
    for (const cls of ["constructor", "toString", "__proto__"]) {
      expect(parseTapeSummary({ t: now, markets: [{ tk: "A-PERP", type: "perp", cls }] })["A-PERP"].category).toBe("其他");
    }
    const points = parseTapeCsv(`t,mark,vol,oiL,oiS\n${now - 1},0,-1,-2,0\n${now},-1,0,1,-3`, "BTC-PERP");
    expect(points[0]).toMatchObject({ mark: null, volume24h: null, oiLong: null, oiShort: 0 });
    expect(points[1]).toMatchObject({ mark: null, volume24h: 0, oiLong: 1, oiShort: null });
  });
});
