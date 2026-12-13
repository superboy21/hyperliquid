import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MarketTable, { bookAge } from "./market-table";
import type { Comparison, Star50MarketMetrics, Star50Snapshot } from "@/lib/star50-arbitrage/types";

describe("STAR50 market table presentation", () => {
  test("shows the age of the book timestamp, not a row-wide update time", () => {
    expect(bookAge(10_000, 12_999)).toBe("盘口报价 2秒前");
    expect(bookAge(10_000, 13_000)).toBe("盘口报价 3秒前");
    expect(bookAge(null, 13_000)).toBe("盘口时间未知");
    expect(bookAge(NaN, 13_000)).toBe("盘口时间未知");
    expect(bookAge(0, 13_000)).toBe("盘口时间未知");
    expect(bookAge(14_000, 13_000)).toBe("盘口时间未知");
    expect(bookAge(10_000, null)).toBe("盘口时间未知");
  });

  test("matches search pair, colors and annualized/period funding layout", () => {
    const comparison = (venue: Comparison["venue"], symbol: string, quoteCurrency: Comparison["quoteCurrency"]): Comparison => ({
      venue, symbol, quoteCurrency, quote: { price: 10, bid: 9, ask: 11, at: 1 }, spreadPct: 20,
      usdPrice: 10, premiumPct: null, status: "current",
    });
    const spot = comparison("bitget", "RKSTRUSDT", "USDT");
    const hl = comparison("hyperliquid", "xyz:KSTR", "USDC");
    const binance = comparison("binance", "KSTRUSDT", "USDT");
    const metrics: Star50MarketMetrics = {
      last: { price: 11, at: 1 }, indexPrice: null, change24hPct: null, premiumIndexPct: null, turnover24h: 1234.56,
      openInterestValue: 1_456_789, fundingIntervalHours: 8, predictedRate: 0.0001,
      latestSettlementRate: 0.0002, average2d: 0.1, average7d: null, average30d: null,
    };
    const snapshot: Star50Snapshot = {
      spot, perps: [hl, binance], spotLast: { quote: null, usdPrice: null, premiumPct: null, status: "unavailable" }, asOf: 1, valuationSource: "estimate", issues: [], usdPerUsdt: 1,
      nav: null, expectedNavDate: "1970-01-01", anchorTargetAt: 0, navFallback: false,
      fx: null, fxStatus: "unavailable", fxAnchor: null, usdcUsdt: null, fxChangePct: null, fxFactor: null,
      index: null, appliedIndexPct: null, estimatedNav: null,
      moneyDjEstimate: { value: null, nav: null, anchorTargetAt: 0, navFallback: false, issues: [] },
      metrics: { "hyperliquid:xyz:KSTR": metrics },
    };
    const html = renderToStaticMarkup(createElement(MarketTable, { snapshot, old: false }));
    expect(html).toContain("RKSTR/USDT");
    expect(html).toContain('title="xyz:KSTR">xyz:KSTR');
    expect(html).toContain('title="KSTRUSDT">KSTRUSDT');
    expect(html).toContain("bg-teal-400");
    expect(html).toContain("bg-gray-800");
    expect(html).toContain("报价正常<span class=\"mx-1 text-gray-600\">·</span>盘口时间未知");
    expect(html).toContain('<span title="年化资金费率">+10.95%</span><span title="该期资金费率" class="block text-[10px] text-gray-500">+0.0100%</span>');
    expect(html).toContain('<span title="年化资金费率">+21.90%</span><span title="该期资金费率" class="block text-[10px] text-gray-500">+0.0200%</span>');
    expect(html).toContain("+10.00%");
    expect(html).not.toContain(">年化");
    expect(html).toContain('text-gray-500">买一 9.0000 / 卖一 11.0000</span>');
    expect(html).toContain('title="24h成交额 · USDC">1.23K</td>');
    expect(html).toMatch(/title="最新价 · USDC · [^"]+">11\.0000<span/);
    expect(html).toMatch(/title="买一 \/ 卖一 · USDT · [^"]+">10\.0000<span/);
    expect(html).toContain('title="持仓价值 · USDC">1.46M</td>');
    expect(html).toContain('title="持仓价值 · USDT">—</td>');
    expect(html).not.toMatch(/>USDT<|>USDC</);
    const noInterval = { ...snapshot, metrics: { "hyperliquid:xyz:KSTR": { ...metrics, fundingIntervalHours: null } } };
    const missing = renderToStaticMarkup(createElement(MarketTable, { snapshot: noInterval, old: false }));
    expect(missing).not.toContain("+10.95%");
    expect(missing).toContain('<span title="年化资金费率">—</span><span title="该期资金费率" class="block text-[10px] text-gray-500">+0.0100%</span>');
    const zero = { ...snapshot, metrics: { "hyperliquid:xyz:KSTR": { ...metrics, predictedRate: 0 } } };
    const zeroHtml = renderToStaticMarkup(createElement(MarketTable, { snapshot: zero, old: false }));
    expect(zeroHtml).toContain('class="block text-[10px] text-gray-500">0.0000%</span>');
    const closed = { ...snapshot, spot: { ...spot, status: "closed" as const }, perps: [{ ...hl, quote: null, status: "unavailable" as const }] };
    const closedHtml = renderToStaticMarkup(createElement(MarketTable, { snapshot: closed, old: true }));
    expect(closedHtml).toContain("已休市<span class=\"mx-1 text-gray-600\">·</span>盘口时间未知");
    expect(closedHtml).toContain("暂无数据<span class=\"mx-1 text-gray-600\">·</span>盘口时间未知");
  });
});
