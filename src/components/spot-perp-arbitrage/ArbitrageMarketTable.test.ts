import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { annualizedFundingValue, sortRowsByImpactPrice } from "./ArbitrageMarketTable";
import ArbitrageMarketTable from "./ArbitrageMarketTable";
import type { ImpactSpreadDetailResult } from "@/lib/impact-price";
import { asPerpMarket, asSpotMarket, toTableRow, type ArbitrageTableRow } from "@/lib/spot-perp-arbitrage";

function perp(exchange: "Binance" | "Lighter" | "Kraken" | "Aster", fundingInterval: number, fundingRate: number) {
  return asPerpMarket({
    exchange, exchangeColor: "yellow", symbol: "BTC", fundingRate, predictedFundingRate: fundingRate, markPrice: 1,
    indexPrice: 1, lastPrice: 1, change24h: 0, quoteVolume: 0, openInterest: 0,
    notionalValue: 0, fundingInterval, assetCategory: "Crypto",
  });
}

describe("Kraken premium index provenance", () => {
  function renderPremium(
    row: ArbitrageTableRow,
    mode: "adaptive" | "manual" = "adaptive",
    errors = new Set<string>(),
    loading = new Set<string>(),
  ) {
    return renderToStaticMarkup(createElement(ArbitrageMarketTable, {
      rows: [row], selectedLeg1Id: null, selectedLeg2Id: null, comboMode: false,
      detailLoading: new Set<string>(), detailErrors: new Set<string>(),
      impactLoading: new Set<string>(), impactErrors: new Set<string>(), impactResults: new Map(),
      spreadMode: "top", onSpreadModeChange: () => {},
      impactNotional: 1000, impactNotionalPresets: [1000], customNotional: "",
      editingCustomNotional: false, onPresetChange: () => {}, onCustomNotionalChange: () => {},
      onApplyCustomNotional: () => {}, premiumIndexNotional: 5000,
      premiumIndexNotionalPresets: [5000], premiumIndexCustomNotional: "",
      editingPremiumIndexCustom: false, onPremiumIndexPresetChange: () => {},
      onPremiumIndexCustomNotionalChange: () => {}, onApplyPremiumIndexCustomNotional: () => {},
      premiumIndexMode: mode, onPremiumIndexModeChange: () => {},
      premiumIndexLoading: loading, premiumIndexErrors: errors,
      strategyOpen: false, onStrategyToggle: () => {}, strategyExcludedMarketIds: new Set<string>(),
      onStrategyMarketToggle: () => {}, onStrategySelectAll: () => {}, onStrategyDeselectAll: () => {},
      onSelect: () => {},
    }));
  }

  test("labels decimal official values and zero without changing percentage formatting", () => {
    const row = toTableRow(perp("Kraken", 3600, 0));
    const positive = renderPremium({ ...row, premiumIndex: 0.001234 });
    expect(positive).toContain('title="Kraken 官方溢价（WebSocket 快照）"');
    expect(positive).toContain('aria-label="+0.1234%，Kraken 官方溢价（WebSocket 快照）"');
    expect(renderPremium({ ...row, premiumIndex: 0 })).toContain('aria-label="+0.0000%，Kraken 官方溢价（WebSocket 快照）"');
  });

  test("does not attribute missing, loading or errored values to the official source", () => {
    const row = toTableRow(perp("Kraken", 3600, 0));
    const missing = renderPremium({ ...row, premiumIndex: null });
    expect(missing).not.toContain("Kraken 官方溢价");
    const error = renderPremium({ ...row, premiumIndex: null }, "adaptive", new Set([String(row.id)]));
    expect(error).toContain('title="溢价指数加载失败"');
    expect(error).not.toContain("Kraken 官方溢价");
    expect(renderPremium({ ...row, premiumIndex: 0.001 }, "adaptive", new Set(), new Set([String(row.id)])))
      .not.toContain("Kraken 官方溢价");
  });

  test("distinguishes manual estimates and leaves other exchanges unchanged", () => {
    const kraken = { ...toTableRow(perp("Kraken", 3600, 0)), premiumIndex: 0.001 };
    const manual = renderPremium(kraken, "manual");
    expect(manual).toContain('title="盘口估算"');
    expect(manual).toContain('aria-label="+0.1000%，盘口估算"');
    expect(manual).not.toContain("Kraken 官方溢价");
    const binance = renderPremium({ ...toTableRow(perp("Binance", 3600, 0)), premiumIndex: 0.001 });
    expect(binance).not.toContain("Kraken 官方溢价");
    expect(binance).not.toContain("盘口估算");
  });

  test("discloses Aster's undocumented premium kline source and manual estimates", () => {
    const aster = { ...toTableRow(perp("Aster", 14_400, 0)), premiumIndex: 0 };
    expect(renderPremium(aster)).toContain('aria-label="+0.0000%，Aster 官方溢价（premiumIndexKlines，未文档化接口）"');
    const manual = renderPremium({ ...aster, premiumIndex: -0.0005 }, "manual");
    expect(manual).toContain('title="盘口估算"');
    expect(manual).not.toContain("Aster 官方溢价");
    expect(renderPremium({ ...aster, premiumIndex: null })).not.toContain("Aster 官方溢价");
  });
});

describe("Arbitrage funding sort values", () => {
  test("uses annualized values so mixed intervals sort by the displayed metric", () => {
    const oneHour = toTableRow(perp("Binance", 3600, 0.01));
    const eightHour = toTableRow(perp("Binance", 8 * 3600, 0.02));
    expect(annualizedFundingValue(oneHour, oneHour.predictedFundingRate!)).toBe(8760);
    expect(annualizedFundingValue(eightHour, eightHour.predictedFundingRate!)).toBe(2190);
    expect(annualizedFundingValue(oneHour, oneHour.predictedFundingRate!)).toBeGreaterThan(
      annualizedFundingValue(eightHour, eightHour.predictedFundingRate!)!,
    );
  });

  test("preserves Lighter current/latest versus average conversion rules", () => {
    const row = toTableRow(perp("Lighter", 3600, 0.08));
    expect(annualizedFundingValue(row, 0.08)).toBeCloseTo(8760);
    expect(annualizedFundingValue(row, 0.08, true)).toBeCloseTo(700.8);
  });

  test("returns null for Spot funding values", () => {
    const row = toTableRow(asSpotMarket({
      exchange: "OKX", exchangeColor: "green", pair: "BTC/USDT", baseAsset: "BTC", quoteAsset: "USDT",
      rawSymbol: "BTC-USDT", marketKey: "BTC-USDT", midPrice: 1, change24h: 0,
      quoteVolume: 0, baseVolume: 0, fetchedAt: 1,
    }));
    expect(annualizedFundingValue(row, 0.1)).toBeNull();
  });
});

describe("Arbitrage market table impact prices", () => {
  function spotRow(exchange: "Binance" | "OKX", marketKey: string): ArbitrageTableRow {
    return toTableRow(asSpotMarket({
      exchange, exchangeColor: "yellow", pair: `${marketKey}/USDT`, baseAsset: marketKey, quoteAsset: "USDT",
      rawSymbol: marketKey, marketKey, midPrice: 1, change24h: 0,
      quoteVolume: 0, baseVolume: 0, fetchedAt: 1,
    }));
  }

  function impact(askPrice: number, bidPrice: number): ImpactSpreadDetailResult {
    return { askPrice, bidPrice, mid: 1, bboMid: 1, spread: 0, buyImpactSpread: 0, sellImpactSpread: 0 };
  }

  test("sorts by the lowest ask execution price", () => {
    const binance = spotRow("Binance", "BINANCE");
    const okx = spotRow("OKX", "OKX");
    const results = new Map([
      [String(binance.id), impact(110, 100)],
      [String(okx.id), impact(90, 80)],
    ]);

    expect(sortRowsByImpactPrice([binance, okx], results, { field: "exchange", descending: false }, "askPrice"))
      .toEqual([okx, binance]);
  });

  test("sorts by the highest bid execution price", () => {
    const binance = spotRow("Binance", "BINANCE");
    const okx = spotRow("OKX", "OKX");
    const results = new Map([
      [String(binance.id), impact(110, 100)],
      [String(okx.id), impact(90, 120)],
    ]);

    expect(sortRowsByImpactPrice([binance, okx], results, { field: "exchange", descending: false }, "bidPrice"))
      .toEqual([okx, binance]);
  });

  test("puts missing, error, and non-finite impact prices at the end", () => {
    const valid = spotRow("Binance", "VALID");
    const missing = spotRow("OKX", "MISSING");
    const error = spotRow("Binance", "ERROR");
    const nonFinite = spotRow("OKX", "NAN");
    const results = new Map<string, ImpactSpreadDetailResult>([
      [String(valid.id), impact(100, 100)],
      [String(missing.id), null],
      [String(error.id), "insufficient"],
      [String(nonFinite.id), impact(Number.NaN, Number.POSITIVE_INFINITY)],
    ]);

    expect(sortRowsByImpactPrice([missing, valid, error, nonFinite], results, { field: "exchange", descending: false }, "askPrice"))
      .toEqual([valid, error, missing, nonFinite]);
  });

  test("uses the existing header order to break equal impact prices", () => {
    const okx = spotRow("OKX", "OKX");
    const binance = spotRow("Binance", "BINANCE");
    const results = new Map([
      [String(okx.id), impact(100, 100)],
      [String(binance.id), impact(100, 100)],
    ]);

    expect(sortRowsByImpactPrice([okx, binance], results, { field: "exchange", descending: false }, "askPrice"))
      .toEqual([binance, okx]);
  });

  test("shows formatted ask after buy spread and bid after sell spread", () => {
    const row = toTableRow(asSpotMarket({
      exchange: "Kraken", exchangeColor: "violet", pair: "BTC/USD", baseAsset: "BTC", quoteAsset: "USD",
      rawSymbol: "XBTUSD", marketKey: "XBTUSD", midPrice: 1234.5, change24h: 0,
      quoteVolume: 0, baseVolume: 0, fetchedAt: 1,
    }), { impactSpread: 2.2222 });
    const impact: ImpactSpreadDetailResult = {
      bidPrice: 1234.123,
      askPrice: 1234.567,
      mid: 1234.345,
      bboMid: 1234.345,
      spread: 2.2222,
      buyImpactSpread: 1.2345,
      sellImpactSpread: -0.9876,
    };

    const markup = renderToStaticMarkup(createElement(ArbitrageMarketTable, {
      rows: [row],
      selectedLeg1Id: null,
      selectedLeg2Id: null,
      comboMode: false,
      detailLoading: new Set<string>(),
      detailErrors: new Set<string>(),
      impactLoading: new Set<string>(),
      impactErrors: new Set<string>(),
      impactResults: new Map([[String(row.id), impact]]),
      spreadMode: "impact",
      onSpreadModeChange: () => {},
      impactNotional: 1000,
      impactNotionalPresets: [1000],
      customNotional: "",
      editingCustomNotional: false,
      onPresetChange: () => {},
      onCustomNotionalChange: () => {},
      onApplyCustomNotional: () => {},
      premiumIndexNotional: 5000,
      premiumIndexNotionalPresets: [5000],
      premiumIndexCustomNotional: "",
      editingPremiumIndexCustom: false,
      onPremiumIndexPresetChange: () => {},
      onPremiumIndexCustomNotionalChange: () => {},
      onApplyPremiumIndexCustomNotional: () => {},
      premiumIndexMode: "adaptive",
      onPremiumIndexModeChange: () => {},
      premiumIndexLoading: new Set<string>(),
      premiumIndexErrors: new Set<string>(),
      strategyOpen: false,
      onStrategyToggle: () => {},
      strategyExcludedMarketIds: new Set<string>(),
      onStrategyMarketToggle: () => {},
      onStrategySelectAll: () => {},
      onStrategyDeselectAll: () => {},
      onSelect: () => {},
    }));

    expect(markup).toContain("Kraken");
    expect(markup).toContain("BTC/USD");
    expect(markup).toContain("bg-violet-400");
    expect(markup).toContain("买入 +1.2345% · 执行价 1234.57");
    expect(markup).toContain("卖出 -0.9876% · 执行价 1234.12");
    expect(markup).not.toContain("买入 +1.2345% · 执行价 1234.12");
    expect(markup).not.toContain("卖出 -0.9876% · 执行价 1234.57");
    expect(markup).toContain("最优买价");
    expect(markup).toContain("最优卖价");
    expect(markup).toContain('aria-label="按最低买入执行价排序"');
    expect(markup).toContain('aria-label="按最高卖出执行价排序"');
    expect(markup).toContain('aria-pressed="false"');
    expect(markup).not.toContain("策略参与");

    const topMarkup = renderToStaticMarkup(createElement(ArbitrageMarketTable, {
      rows: [row],
      selectedLeg1Id: null,
      selectedLeg2Id: null,
      comboMode: false,
      detailLoading: new Set<string>(),
      detailErrors: new Set<string>(),
      impactLoading: new Set<string>(),
      impactErrors: new Set<string>(),
      impactResults: new Map([[String(row.id), impact]]),
      spreadMode: "top",
      onSpreadModeChange: () => {},
      impactNotional: 1000,
      impactNotionalPresets: [1000],
      customNotional: "",
      editingCustomNotional: false,
      onPresetChange: () => {},
      onCustomNotionalChange: () => {},
      onApplyCustomNotional: () => {},
      premiumIndexNotional: 5000,
      premiumIndexNotionalPresets: [5000],
      premiumIndexCustomNotional: "",
      editingPremiumIndexCustom: false,
      onPremiumIndexPresetChange: () => {},
      onPremiumIndexCustomNotionalChange: () => {},
      onApplyPremiumIndexCustomNotional: () => {},
      premiumIndexMode: "adaptive",
      onPremiumIndexModeChange: () => {},
      premiumIndexLoading: new Set<string>(),
      premiumIndexErrors: new Set<string>(),
      strategyOpen: false,
      onStrategyToggle: () => {},
      strategyExcludedMarketIds: new Set<string>(),
      onStrategyMarketToggle: () => {},
      onStrategySelectAll: () => {},
      onStrategyDeselectAll: () => {},
      onSelect: () => {},
    }));
    expect(topMarkup).not.toContain("最优买价");
    expect(topMarkup).not.toContain("最优卖价");
    expect(topMarkup).not.toContain("策略参与");

    const excludedRow = spotRow("OKX", "EXCLUDED");
    const strategyMarkup = renderToStaticMarkup(createElement(ArbitrageMarketTable, {
      rows: [row, excludedRow],
      selectedLeg1Id: null,
      selectedLeg2Id: null,
      comboMode: false,
      detailLoading: new Set<string>(),
      detailErrors: new Set<string>(),
      impactLoading: new Set<string>(),
      impactErrors: new Set<string>(),
      impactResults: new Map([[String(row.id), impact], [String(excludedRow.id), impact]]),
      spreadMode: "impact",
      onSpreadModeChange: () => {},
      impactNotional: 1000,
      impactNotionalPresets: [1000],
      customNotional: "",
      editingCustomNotional: false,
      onPresetChange: () => {},
      onCustomNotionalChange: () => {},
      onApplyCustomNotional: () => {},
      premiumIndexNotional: 5000,
      premiumIndexNotionalPresets: [5000],
      premiumIndexCustomNotional: "",
      editingPremiumIndexCustom: false,
      onPremiumIndexPresetChange: () => {},
      onPremiumIndexCustomNotionalChange: () => {},
      onApplyPremiumIndexCustomNotional: () => {},
      premiumIndexMode: "adaptive",
      onPremiumIndexModeChange: () => {},
      premiumIndexLoading: new Set<string>(),
      premiumIndexErrors: new Set<string>(),
      strategyOpen: true,
      onStrategyToggle: () => {},
      strategyExcludedMarketIds: new Set([String(excludedRow.id)]),
      onStrategyMarketToggle: () => {},
      onStrategySelectAll: () => {},
      onStrategyDeselectAll: () => {},
      onSelect: () => {},
    }));
    expect(strategyMarkup).toContain("策略参与");
    expect(strategyMarkup.indexOf("策略参与")).toBeLessThan(strategyMarkup.indexOf("交易所"));
    expect(strategyMarkup).toContain('aria-label="策略全选"');
    expect(strategyMarkup).toContain('aria-label="策略全不选"');
    expect(strategyMarkup).toContain('aria-label="取消策略：Kraken BTC/USD"');
    expect(strategyMarkup).toContain('aria-label="加入策略：OKX EXCLUDED/USDT"');
    expect(strategyMarkup.match(/type="checkbox"/g)?.length).toBe(2);
    expect(strategyMarkup.match(/type="checkbox"[^>]*checked=""/g)?.length).toBe(1);
  });
});
