import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import VariationalSnapshot from "./VariationalSnapshot";
import type { VariationalMarketData } from "@/lib/adapters/variational-types";

const common = { nextFundingTime: null, quotesUpdatedAt: null, longOpenInterest: null, shortOpenInterest: null,
  quotes: [{ size: "base" as const, bid: 0, ask: null }] };

describe("Variational snapshot", () => {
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
