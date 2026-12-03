import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MarketTable from "./market-table";
import type { Comparison, Star50MarketMetrics, Star50Snapshot } from "@/lib/star50-arbitrage/types";

describe("STAR50 market table presentation", () => {
  test("matches search pair, colors and annualized/period funding layout", () => {
    const comparison = (venue: Comparison["venue"], symbol: string, quoteCurrency: Comparison["quoteCurrency"]): Comparison => ({
      venue, symbol, quoteCurrency, quote: { price: 10, bid: 9, ask: 11, at: 1 }, spreadPct: 20,
      usdPrice: 10, premiumPct: null, status: "current",
    });
    const spot = comparison("bitget", "RKSTRUSDT", "USDT");
    const hl = comparison("hyperliquid", "xyz:KSTR", "USDC");
    const binance = comparison("binance", "KSTRUSDT", "USDT");
    const metrics: Star50MarketMetrics = {
      last: { price: 11, at: 1 }, indexPrice: null, change24hPct: null, premiumIndexPct: null, turnover24h: 123,
      openInterestValue: 456, fundingIntervalHours: 8, predictedRate: 0.0001,
      latestSettlementRate: 0.0002, average2d: 0.1, average7d: null, average30d: null,
    };
    const snapshot: Star50Snapshot = {
      spot, perps: [hl, binance], spotLast: { quote: null, usdPrice: null, premiumPct: null, status: "unavailable" }, asOf: 1, issues: [], usdPerUsdt: 1,
      nav: null, expectedNavDate: "1970-01-01", anchorTargetAt: 0,
      fx: null, fxAnchor: null, usdcUsdt: null, usdcUsdtVenue: null, fxChangePct: null, fxFactor: null,
      index: null, appliedIndexPct: null, estimatedNav: null,
      metrics: { "hyperliquid:xyz:KSTR": metrics },
    };
    const html = renderToStaticMarkup(createElement(MarketTable, { snapshot, old: false }));
    expect(html).toContain("RKSTR/USDT");
    expect(html).toContain('title="xyz:KSTR">xyz:KSTR');
    expect(html).toContain('title="KSTRUSDT">KSTRUSDT');
    expect(html).toContain("bg-teal-400");
    expect(html).toContain("bg-gray-800");
    expect(html).toContain('<span title="年化资金费率">+10.95%</span><span title="该期资金费率" class="block text-[10px] text-gray-500">+0.0100%</span>');
    expect(html).toContain('<span title="年化资金费率">+21.90%</span><span title="该期资金费率" class="block text-[10px] text-gray-500">+0.0200%</span>');
    expect(html).toContain("+10.00%");
    expect(html).not.toContain(">年化");
    expect(html).toContain('text-gray-500">买一 9.0000 / 卖一 11.0000</span>');
    expect(html).toContain('title="24h成交额 · USDC"');
    expect(html).toMatch(/title="最新价 · USDC · [^"]+">11\.0000<span/);
    expect(html).toMatch(/title="买一 \/ 卖一 · USDT · [^"]+">10\.0000<span/);
    expect(html).toContain('title="持仓价值 · USDC">456.00</td>');
    expect(html).not.toMatch(/>USDT<|>USDC</);
    const noInterval = { ...snapshot, metrics: { "hyperliquid:xyz:KSTR": { ...metrics, fundingIntervalHours: null } } };
    const missing = renderToStaticMarkup(createElement(MarketTable, { snapshot: noInterval, old: false }));
    expect(missing).not.toContain("+10.95%");
    expect(missing).toContain('<span title="年化资金费率">—</span><span title="该期资金费率" class="block text-[10px] text-gray-500">+0.0100%</span>');
    const zero = { ...snapshot, metrics: { "hyperliquid:xyz:KSTR": { ...metrics, predictedRate: 0 } } };
    const zeroHtml = renderToStaticMarkup(createElement(MarketTable, { snapshot: zero, old: false }));
    expect(zeroHtml).toContain('class="block text-[10px] text-gray-500">0.0000%</span>');
  });

  test("turnover and open interest stay sortable when the USDC/USDT bridge is missing", () => {
    const comparison = (venue: Comparison["venue"], symbol: string, quoteCurrency: Comparison["quoteCurrency"]): Comparison => ({
      venue, symbol, quoteCurrency, quote: { price: 10, bid: 9, ask: 11, at: 1 }, spreadPct: 1,
      usdPrice: null, premiumPct: null, status: "current",
    });
    const metrics = (turnover24h: number, openInterestValue: number): Star50MarketMetrics => ({
      last: null, indexPrice: null, change24hPct: null, premiumIndexPct: null, turnover24h, openInterestValue,
      fundingIntervalHours: null, predictedRate: null, latestSettlementRate: null,
      average2d: null, average7d: null, average30d: null,
    });
    const snapshot: Star50Snapshot = {
      spot: comparison("bitget", "RKSTRUSDT", "USDT"), perps: [comparison("hyperliquid", "xyz:KSTR", "USDC")],
      spotLast: { quote: null, usdPrice: null, premiumPct: null, status: "unavailable" },
      asOf: 1, issues: [], usdPerUsdt: null,
      nav: null, expectedNavDate: "1970-01-01", anchorTargetAt: 0,
      fx: null, fxAnchor: null, usdcUsdt: null, usdcUsdtVenue: null, fxChangePct: null, fxFactor: null,
      index: null, appliedIndexPct: null, estimatedNav: null,
      metrics: { "bitget:RKSTRUSDT": metrics(500, 5), "hyperliquid:xyz:KSTR": metrics(900, 50) },
    };
    const html = renderToStaticMarkup(createElement(MarketTable, { snapshot, old: false }));
    // Default sort is 24h turnover descending; without a bridge the USDT row must still compare.
    expect(html.indexOf("xyz:KSTR")).toBeLessThan(html.indexOf("RKSTR/USDT"));
    expect(html).toContain('title="24h成交额 · USDT">500.00</td>');
    expect(html).toContain('title="持仓价值 · USDT">5.00</td>');
  });
});
