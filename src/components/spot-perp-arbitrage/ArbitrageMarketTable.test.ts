import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { annualizedFundingValue, predictedAnnualizedValue, projectVariationalReferences, sortRows, sortRowsByImpactPrice, usableLastSwapPaymentTime } from "./ArbitrageMarketTable";
import ArbitrageMarketTable from "./ArbitrageMarketTable";
import { TapeAverageCell, type TapeRow } from "./OmniTapeReferences";
import { mapVariationalRates } from "@/lib/adapters/variational";
import { getSwapSchedule } from "@/lib/adapters/variational-swap-calendar";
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
    spreadMode: "top" | "impact" = "top",
    impactNotional = 1000,
  ) {
    return renderToStaticMarkup(createElement(ArbitrageMarketTable, {
      rows: [row], selectedLeg1Id: null, selectedLeg2Id: null, comboMode: false,
      detailLoading: new Set<string>(), detailErrors: new Set<string>(),
      impactLoading: new Set<string>(), impactErrors: new Set<string>(), impactResults: new Map(),
      spreadMode, onSpreadModeChange: () => {},
      impactNotional, impactNotionalPresets: [1000, 100000], customNotional: "",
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

  test("projects fresh RFQ references and expires both display and impact sorting", () => {
    const now = Date.now();
    const base = perp("Binance", 3600, 0);
    const market = asPerpMarket({ ...base.source, exchange: "Variational Omni", rawSymbol: "BTC-PERP",
      variational: { contractType: "perpetual", nextFundingTime: null, quotesUpdatedAt: now,
        longOpenInterest: null, shortOpenInterest: null, currentFunding: null, nextFunding: null,
        quotes: [{ size: "base", bid: 99, ask: 101 }, { size: "size_1k", bid: 98, ask: 102 }, { size: "size_100k", bid: 95, ask: 105 }] } });
    const row = toTableRow(market);
    const top = renderPremium(row);
    expect(top).toContain("RFQ 参考中间价");
    expect(top).toContain("RFQ参考·最小规模");
    expect(top).toContain("100.0000");
    const impactHtml = renderPremium(row, "adaptive", new Set(), new Set(), "impact", 1000);
    expect(impactHtml).toContain("RFQ参考·非盘口");
    expect(impactHtml).toContain("参考买价 102.0000");
    expect(impactHtml).not.toContain("执行价 102.0000");
    const projected = projectVariationalReferences([row], new Map(), 100000, now);
    expect(projected.rows[0].midpoint).toBe(100);
    expect(projected.rows[0].topSpread).toBe(2);
    expect(projected.rows[0].impactSpread).toBe(10);
    expect(projected.sortResults.get(String(row.id))).toEqual({ bidPrice: 95, askPrice: 105 });
    const other = { ...toTableRow(base), midpoint: 101, topSpread: 1, impactSpread: 1 };
    expect(sortRows([other, ...projected.rows], { field: "midpoint", descending: false }, "top")[0].id).toBe(row.id);
    expect(sortRows([other, ...projected.rows], { field: "spread", descending: true }, "impact")[0].id).toBe(row.id);
    expect(sortRowsByImpactPrice([other, ...projected.rows], projected.sortResults, { field: "exchange", descending: false }, "askPrice")[0].id).toBe(row.id);
    const expired = projectVariationalReferences([row], new Map(), 100000, now + 600001);
    expect(expired.rows[0].midpoint).toBeNull();
    expect(expired.rows[0].impactSpread).toBeNull();
    expect(expired.sortResults.has(String(row.id))).toBe(false);
    const unsupported = projectVariationalReferences([row], new Map(), 2000, now);
    expect(unsupported.rows[0].impactSpread).toBeNull();
    expect(renderPremium(row, "adaptive", new Set(), new Set(), "impact", 2000)).toContain("无对应规模报价");
  });

  test("shows selected-size RFQ even when the base quote is missing", () => {
    const now = Date.now();
    const base = perp("Binance", 3600, 0);
    const market = asPerpMarket({ ...base.source, exchange: "Variational Omni", rawSymbol: "BTC-PERP",
      variational: { contractType: "perpetual", nextFundingTime: null, quotesUpdatedAt: now,
        longOpenInterest: null, shortOpenInterest: null, currentFunding: null, nextFunding: null,
        quotes: [{ size: "size_1k", bid: 98, ask: 102 }] } });
    const row = toTableRow(market);
    const projected = projectVariationalReferences([row], new Map(), 1000, now);
    expect(projected.rows[0].midpoint).toBeNull();
    expect(projected.rows[0].impactSpread).toBe(4);
    expect(projected.references.get(String(row.id))?.impact).toBeNull();
    const html = renderPremium(row, "adaptive", new Set(), new Set(), "impact", 1000);
    expect(html).toContain("参考买价 102.0000");
    expect(html).toContain("缺少最小规模中间价");
  });

  test("shows Omni swap as a snapshot, not a chart leg", () => {
    const base = perp("Binance", 3600, 0);
    const market = asPerpMarket({
      ...base.source, exchange: "Variational Omni", rawSymbol: "BTC-SWAP",
      displaySymbol: "BTC-SWAP", variational: {
        contractType: "swap", nextFundingTime: null, quotesUpdatedAt: null, quotes: [],
        longOpenInterest: null, shortOpenInterest: null, lastFunding: null, nextFunding: null,
      },
    });
    const html = renderPremium(toTableRow(market));
    expect(html).toContain("Swap</span>");
    expect(html).toContain("查看快照");
    expect(html).toContain("参考快照");
    expect(html).not.toContain("仅筛选 Omni 行");
    expect(html).not.toContain("正在读取摘要");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="variational-snapshot-');
  });

  test("Omni perp displays its next prediction but never invents a settlement; swap has no scalar funding", () => {
    const base = perp("Binance", 3600, 0.0001);
    const common = { nextFundingTime: null, quotesUpdatedAt: null, quotes: [], longOpenInterest: null, shortOpenInterest: null };
    const omni = { ...base.source, exchange: "Variational Omni" as const, rawSymbol: "BTC-PERP" };
    const perpRow = toTableRow(asPerpMarket({ ...omni, variational: {
      ...common, contractType: "perpetual", currentFunding: null, nextFunding: { annualizedRate: 0.876, intervalRate: 0.0001 },
    } }));
    const perpHtml = renderPremium({ ...perpRow, latestSettlementRate: 0.123456 });
    expect(perpHtml).toContain("+0.0100%");
    expect(perpHtml).not.toContain("+12.3456%");
    const swapRow = toTableRow(asPerpMarket({ ...omni, rawSymbol: "BTC-SWAP", variational: {
      ...common, contractType: "swap", lastFunding: null, nextFunding: null,
    } }));
    const swapHtml = renderPremium({ ...swapRow, predictedFundingRate: 0.0001, latestSettlementRate: 0.123456 });
    expect(swapHtml).not.toContain("+0.0100%");
    expect(swapHtml).not.toContain("+12.3456%");
  });

  function swapFundingCells(funding: { next: unknown; last: unknown }) {
    const [source] = mapVariationalRates({ listings: [{ ticker: "USOIL-SWAP", contract_type: "swap", funding }] });
    const html = renderPremium(toTableRow(asPerpMarket(source)));
    const headers = html.match(/<th\b.*?<\/th>/g)!;
    const cells = html.match(/<td\b.*?<\/td>/g)!;
    const column = (name: string) => cells[headers.findIndex(header => header.includes(name))];
    return { predicted: column("预测费率"), settled: column("最新结算费率") };
  }

  test("shows official swap annual rates in the correct columns with per-side payment directions", () => {
    const { predicted, settled } = swapFundingCells({
      next: { annualized_long_rate: "-0.1057", annualized_short_rate: "-0.1057",
        interval_long_rate: "-0.0002935", interval_short_rate: "-0.0002935" },
      last: { annualized_long_rate: "0.05974", annualized_short_rate: "0.02781",
        interval_long_rate: "0.0001659", interval_short_rate: "0.00007725" },
    });
    expect(predicted.replace(/<[^>]+>/g, "")).toBe("多 -10.5700%空 -10.5700%");
    expect(predicted).toContain("多头年化 · 单次 -0.029350%（收取）");
    expect(predicted).toContain("空头年化 · 单次 -0.029350%（支付）");
    expect(settled.replace(/<[^>]+>/g, "")).toContain("多 +5.9740%空 +2.7810%");
    expect(settled).toContain("多头年化 · 单次 +0.016590%（支付）");
    expect(settled).toContain("空头年化 · 单次 +0.007725%（收取）");
  });

  test("keeps zero rates distinct from missing sides and unpublished swap payments", () => {
    const zeroLong = { annualized_long_rate: "0", interval_long_rate: "0" };
    const { predicted, settled } = swapFundingCells({ next: null, last: zeroLong });
    expect(predicted.replace(/<[^>]+>/g, "")).toBe("--");
    expect(settled.replace(/<[^>]+>/g, "")).toContain("多 +0.0000%空 --");
    expect(settled).toContain("单次 +0.000000%（无收付）");
    expect(settled).toContain("单次 --（未公布）");
    expect(swapFundingCells({ next: zeroLong, last: null }).settled.replace(/<[^>]+>/g, "")).toBe("--");
  });

  test("labels a known swap's next triple day, without claiming the unknown last payment was triple", () => {
    const schedule = getSwapSchedule("USOIL-SWAP");
    expect(schedule).not.toBeNull();
    const nextFundingTime = Date.parse(schedule === "周三" ? "2026-12-16T22:00:00Z" : "2026-12-18T22:00:00Z");
    const funding = { annualizedLongRate: -0.1, annualizedShortRate: 0.2, intervalLongRate: -0.001, intervalShortRate: 0.002 };
    const base = perp("Binance", 3600, 0);
    const row = toTableRow(asPerpMarket({ ...base.source, exchange: "Variational Omni", rawSymbol: "USOIL-SWAP", displaySymbol: "USOIL-SWAP",
      variational: { contractType: "swap", nextFundingTime, quotesUpdatedAt: null, quotes: [], longOpenInterest: null, shortOpenInterest: null, lastFunding: funding, nextFunding: funding } }));
    const html = renderPremium(row);
    const headers = html.match(/<th\b.*?<\/th>/g)!;
    const cells = html.match(/<td\b.*?<\/td>/g)!;
    const predicted = cells[headers.findIndex(header => header.includes("预测费率"))];
    const last = cells[headers.findIndex(header => header.includes("最新结算费率"))];
    expect(predicted).toContain("预计 3 天");
    expect(predicted).toContain("节假日可能不同");
    expect(predicted).toContain("多头年化 · 单次 -0.100000%（收取）");
    expect(predicted).toContain("空头年化 · 单次 +0.200000%（收取）");
    expect(last).toContain(`通常${schedule} 3 天`);
    expect(last).not.toContain("预计 3 天");
  });

  test("only uses a timely Tape last payment before the official next time", () => {
    expect(usableLastSwapPaymentTime(100, 200, false)).toBe(100);
    expect(usableLastSwapPaymentTime(100, null, false)).toBe(100);
    expect(usableLastSwapPaymentTime(100, 200, true)).toBeUndefined();
    expect(usableLastSwapPaymentTime(200, 200, false)).toBeUndefined();
    expect(usableLastSwapPaymentTime(300, 200, false)).toBeUndefined();
    expect(usableLastSwapPaymentTime(undefined, 200, false)).toBeUndefined();
  });

  test("Omni perp uses the official next annualized rate instead of reannualizing a rounded interval", () => {
    const base = perp("Binance", 3600, 0.07623 / 8760);
    const market = asPerpMarket({ ...base.source, exchange: "Variational Omni", rawSymbol: "BTC-PERP",
      variational: { contractType: "perpetual", nextFundingTime: null, quotesUpdatedAt: null, quotes: [],
        longOpenInterest: null, shortOpenInterest: null, currentFunding: null,
        nextFunding: { annualizedRate: 0.07624, intervalRate: 0.07623 / 8760 } } });
    const row = toTableRow(market);
    const html = renderPremium(row);
    expect(html).toContain("+7.6240%");
    expect(html).not.toContain("+7.623%");
    expect(predictedAnnualizedValue(row, 0.07623 / 8760)).toBeCloseTo(7.624);
    expect(annualizedFundingValue(row, 0.07623 / 8760)).toBeCloseTo(7.623);
    const fallback = asPerpMarket({ ...market.source, variational: { ...market.source.variational!,
      contractType: "perpetual", currentFunding: null, nextFunding: { annualizedRate: null, intervalRate: 0.07623 / 8760 } } });
    expect(predictedAnnualizedValue(toTableRow(fallback), 0.07623 / 8760)).toBeCloseTo(7.623);
  });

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
  test("sorts Tape references in display units without publishing them as settled funding", () => {
    const base = perp("Binance", 28800, 0);
    const other = toTableRow(base, { avgFundingRate7d: 0.0001, historicalVolatility: 20 });
    const average = { count: 20, expected: 21, rate: 0.08, shortRate: null };
    const omni: TapeRow = {
      ...toTableRow(asPerpMarket({ ...base.source, exchange: "Variational Omni", rawSymbol: "BTC-PERP",
        variational: { contractType: "perpetual", currentFunding: null, nextFunding: null,
          longOpenInterest: null, shortOpenInterest: null, quotesUpdatedAt: null, nextFundingTime: null, quotes: [] } })),
      tape: {
        summary: { change24h: 1.5, sampledAt: 1, category: "加密货币" },
        history: { points: [], analyzedAt: 2, sampledAt: 1, dailyReturns: 29, volatility: 55,
          averages: { 2: average, 7: average, 30: { ...average, rate: null } } },
      },
    };
    expect(sortRows([other, omni], { field: "averageFundingRate7d", descending: true }, "top")[0]).toBe(other);
    expect(sortRows([other, omni], { field: "averageFundingRate7d", descending: false }, "top")[0]).toBe(omni);
    for (const field of ["change24h", "historicalVolatility"] as const) {
      expect(sortRows([other, omni], { field, descending: true }, "top")[0]).toBe(omni);
    }
    expect(omni.averageFundingRate7d).toBeNull();
    expect(omni.latestSettlementRate).toBeNull();
    expect(omni.historicalVolatility).toBeNull();
    const render = (swap: boolean, rate: number | null) => renderToStaticMarkup(createElement(TapeAverageCell,
      { average: { ...average, rate, shortRate: swap ? -0.025 : null }, swap, delayed: false }));
    expect(render(false, 0.08)).toContain("+8.00%");
    expect(render(true, 0.08)).toContain("-2.50%");
    expect(render(false, null)).toContain("样本不足");
    expect(render(false, 0)).toContain("预测年化");
    expect(render(true, 0.08)).not.toContain("60 分钟");
    const swapDays = renderToStaticMarkup(createElement(TapeAverageCell,
      { average: { count: 2, expected: 2, rate: 0.08, shortRate: -0.025 }, swap: true, delayed: false }));
    expect(swapDays).toContain("2/2 天");
    expect(swapDays).toContain("包含周末");
    expect(swapDays).toContain("疑似节假日不补算");
    expect(swapDays).not.toContain("至少需两期");
    const uncertain = renderToStaticMarkup(createElement(TapeAverageCell,
      { average: { count: 1, expected: 2, rate: null, shortRate: null, calendarUncertain: true }, swap: true, delayed: false }));
    expect(uncertain).toContain("日历待核");
    const partial = renderToStaticMarkup(createElement(TapeAverageCell,
      { average: { count: 6, expected: 7, rate: 0.08, shortRate: -0.025, calendarUncertain: true }, swap: true, delayed: false }));
    expect(partial).toContain("+8.00%");
    expect(partial).toContain("日历待核");
    expect(partial).not.toContain("日历不确定时不显示");
    const wide = renderToStaticMarkup(createElement(TapeAverageCell,
      { average: { ...average, wideCount: 12 }, swap: false, delayed: false }));
    expect(wide).toContain("宽窗口估算");
    expect(wide).toContain("12 期提前超过 15 分钟");
  });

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
