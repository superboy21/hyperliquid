import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VariationalSnapshot from "./VariationalSnapshot";
import type { VariationalMarketData } from "@/lib/adapters/variational-types";

const common = { nextFundingTime: null, quotesUpdatedAt: null, longOpenInterest: null, shortOpenInterest: null,
  quotes: [{ size: "base" as const, bid: 0, ask: null }] };

function quoteRows(data: VariationalMarketData) {
  const html = renderToStaticMarkup(createElement(VariationalSnapshot, { data, markPrice: 300, timeZone: "UTC" }));
  return html.match(/<tr\b.*?<\/tr>/g)?.map(row =>
    Array.from(row.matchAll(/<t[hd]\b[^>]*>([^<]*)<\/t[hd]>/g), cell => cell[1]));
}

describe("Variational snapshot", () => {
  test("shows the full spread relative to each size's own midpoint, including zero", () => {
    const data: VariationalMarketData = { ...common, contractType: "perpetual", currentFunding: null, nextFunding: null,
      quotes: [
        { size: "base", bid: 100, ask: 100 },
        { size: "size_1k", bid: 199.99, ask: 200.01 },
        { size: "size_100k", bid: 99, ask: 101 },
        { size: "size_1m", bid: 98, ask: 104 },
      ] };
    expect(quoteRows(data)).toEqual([
      ["规模", "Bid", "Ask", "点差 (%)"],
      ["最小规模", "100.0000", "100.0000", "0.0000%"],
      ["$1k", "199.9900", "200.0100", "0.0100%"],
      ["$100k", "99.0000", "101.0000", "2.0000%"],
      ["$1m", "98.0000", "104.0000", "5.9406%"],
    ]);
  });
  test("keeps available snapshot prices but omits spreads for incomplete or crossed quotes", () => {
    const data: VariationalMarketData = { ...common, contractType: "swap", lastFunding: null, nextFunding: null,
      quotes: [{ size: "size_1k", bid: 99, ask: null }, { size: "size_1m", bid: 101, ask: 100 }] };
    expect(quoteRows(data)?.slice(1)).toEqual([
      ["$1k", "99.0000", "--", "--"],
      ["$1m", "101.0000", "100.0000", "--"],
    ]);
  });
  test("shows official swap sides, zero, and reference quote caveats", () => {
    const data: VariationalMarketData = { ...common, contractType: "swap",
      lastFunding: { annualizedLongRate: 0.2, annualizedShortRate: -0.1, intervalLongRate: 0, intervalShortRate: null },
      nextFunding: { annualizedLongRate: 0.3, annualizedShortRate: 0.4, intervalLongRate: 0.001, intervalShortRate: -0.002 } };
    const html = renderToStaticMarkup(createElement(VariationalSnapshot, { data, markPrice: 0, timeZone: "UTC" }));
    expect(html).toContain("标记价 · 非中间价");
    expect(html).toContain("上次 Long");
    expect(html).toContain("下次 Long");
    expect(html).toContain("+20.0000%");
    expect(html).toContain("+0.0000%");
    expect(html).toContain("每交易日一次");
    expect(html).toContain("600 秒");
    expect(html).toContain("不代表真实盘口或深度");
  });
  test("distinguishes estimated next and Tape last triple days from the usual weekday hint", () => {
    const triple = Date.parse("2026-12-18T22:00:00Z");
    const ordinary = Date.parse("2026-12-17T22:00:00Z");
    const funding = { annualizedLongRate: -0.2, annualizedShortRate: 0.1, intervalLongRate: -0.001, intervalShortRate: 0.002 };
    const data: VariationalMarketData = { ...common, contractType: "swap", nextFundingTime: triple, lastFunding: funding, nextFunding: funding };
    const render = (lastSwapPaymentTime?: number, symbol = "USOIL-SWAP") => renderToStaticMarkup(createElement(VariationalSnapshot,
      { data, markPrice: null, timeZone: "UTC", symbol, lastSwapPaymentTime }));
    const missing = render();
    expect(missing).toContain("预计 3 天");
    expect(missing).toContain("通常周五 3 天");
    expect(missing).toContain("节假日可能不同");
    expect(missing).toContain("-20.0000%");
    expect(render(triple).match(/预计 3 天/g)?.length).toBe(2);
    const normal = render(ordinary);
    expect(normal.match(/预计 3 天/g)?.length).toBe(1);
    expect(normal).not.toContain("通常周五");
    expect(render(undefined, "UNKNOWN-SWAP")).not.toContain("预计 3 天");
  });
  test("distinguishes current unsettled and next perp funding", () => {
    const data: VariationalMarketData = { ...common, contractType: "perpetual",
      currentFunding: { annualizedRate: 0, intervalRate: 0 }, nextFunding: null };
    const html = renderToStaticMarkup(createElement(VariationalSnapshot, { data, markPrice: null, timeZone: "UTC" }));
    expect(html).toContain("当前费率（未结算）");
    expect(html).toContain("下次费率");
    expect(html).toContain("+0.0000%");
  });
  test("discloses missing weekend swap funding and quotes", () => {
    const data: VariationalMarketData = { ...common, quotes: [], contractType: "swap", lastFunding: null, nextFunding: null };
    const html = renderToStaticMarkup(createElement(VariationalSnapshot, { data, markPrice: null, timeZone: "UTC" }));
    expect(html).toContain("上次费率：暂未发布/无数据");
    expect(html).toContain("下次费率：暂未发布/无数据");
    expect(html).toContain("暂未发布/无数据");
  });
  test("shows USDC notionals, human quote sizes and a neutral published time", () => {
    const data: VariationalMarketData = { ...common, contractType: "swap", lastFunding: null, nextFunding: null,
      nextFundingTime: 1, quotesUpdatedAt: 1, longOpenInterest: 1234, shortOpenInterest: 0,
      quotes: [{ size: "size_100k", bid: 0, ask: null }] };
    const html = renderToStaticMarkup(createElement(VariationalSnapshot, { data, markPrice: 2, timeZone: "UTC" }));
    expect(html).toContain("Long 持仓价值");
    expect(html).toContain("Short 持仓价值");
    expect(html).toContain("USDC");
    expect(html).toContain("$100k");
    expect(html).not.toContain("size_100k");
    expect(html).toContain("公布的资金费时间");
    expect(html).toContain("1970/01/01");
  });
});
