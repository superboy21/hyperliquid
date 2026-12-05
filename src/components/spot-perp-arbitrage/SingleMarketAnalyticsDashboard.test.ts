import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import SingleMarketAnalyticsDashboard from "./SingleMarketAnalyticsDashboard";
import type { CandleSourceProvenance } from "@/lib/candle-provenance";

const DAY_MS = 24 * 60 * 60 * 1000;

function candle(openTime: number, closeTime: number) {
  return { openTime, closeTime, close: 100, volume: 1, quoteVolume: 100 };
}

function renderDashboard(
  candles: ReturnType<typeof candle>[],
  funding: Array<{ time: number; rate: number; annualizedRate: number; sampleCount?: number }>,
  selection: { startTime: number; endTime: number } | null = null,
) {
  return renderToStaticMarkup(createElement(SingleMarketAnalyticsDashboard, {
    candles,
    funding,
    selection,
    marketLabel: "Binance BTC Perp",
    marketKind: "perp",
    timeZone: "UTC",
  }));
}

describe("SingleMarketAnalyticsDashboard funding card", () => {
  test("hides empty funding coverage and preserves a real zero", () => {
    const candles = [candle(0, DAY_MS), candle(DAY_MS, 2 * DAY_MS)];

    const emptyMarkup = renderDashboard(candles, [{ time: 0, rate: 0, annualizedRate: 0, sampleCount: 0 }]);
    expect(emptyMarkup).not.toContain("区间累计资金费率");

    const zeroMarkup = renderDashboard(candles, [{ time: 0, rate: 0, annualizedRate: 0 }]);
    expect(zeroMarkup).toContain("区间累计资金费率");
    expect(zeroMarkup).toContain(">0.0000%</p>");
  });

  test("uses selected candles for exact-selection coverage disclosure", () => {
    const candles = Array.from({ length: 5 }, (_, index) => candle(index * DAY_MS, (index + 1) * DAY_MS));
    const markup = renderDashboard(candles, [{ time: 2 * DAY_MS, rate: 0.01, annualizedRate: 1 }], {
      startTime: DAY_MS,
      endTime: 3 * DAY_MS,
    });

    expect(markup).toContain("资金费率数据仅覆盖最近 2 天");
    expect(markup).not.toContain("资金费率数据仅覆盖最近 3 天");
  });
});

describe("SingleMarketAnalyticsDashboard turnover provenance", () => {
  const provenance: CandleSourceProvenance = {
    exchange: "Kraken", requestedInterval: "1w", sourceInterval: "1d",
    sourceKind: "official daily aggregation to UTC Monday", quoteTurnover: "derived",
  };

  test("displays supplied weekly estimates without recomputing and filters selection", () => {
    const markup = renderToStaticMarkup(createElement(SingleMarketAnalyticsDashboard, {
      candles: [
        { ...candle(0, DAY_MS), quoteVolume: 42 },
        { ...candle(DAY_MS, 2 * DAY_MS), quoteVolume: 0 },
        { ...candle(2 * DAY_MS, 3 * DAY_MS), quoteVolume: 900 },
        { ...candle(3 * DAY_MS, 4 * DAY_MS), quoteVolume: undefined },
      ],
      selection: { startTime: 0, endTime: DAY_MS },
      marketLabel: "Kraken Perp", marketKind: "perp", timeZone: "UTC", provenance,
    }));
    expect(markup).toContain(">21.0000</p>");
    expect(markup).toContain("2 个样本：官方 0，估算 2");
    expect(markup).toContain("报价币成交额使用来源提供的估算值；缺失时不计入均值");
  });

  test("keeps legacy official zero and missing perp values, and spot fallback", () => {
    const candles = [{ ...candle(0, DAY_MS), quoteVolume: 0 }, { ...candle(DAY_MS, 2 * DAY_MS), quoteVolume: undefined }];
    const render = (marketKind: "spot" | "perp", source?: CandleSourceProvenance) => renderToStaticMarkup(createElement(SingleMarketAnalyticsDashboard, {
      candles, selection: null, marketLabel: "test", marketKind, timeZone: "UTC", provenance: source,
    }));
    expect(render("perp")).toContain("1 个样本：官方 1，估算 0");
    expect(render("spot")).toContain("2 个样本：官方 1，估算 1");
    const missing = render("perp", { ...provenance, quoteTurnover: "unavailable" });
    expect(missing).toContain("0 个样本：官方 0，估算 0");
    expect(missing).toContain("来源未提供报价币成交额；不计入均值");
  });
});
