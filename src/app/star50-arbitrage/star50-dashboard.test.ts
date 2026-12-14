import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { QuoteStatus, Star50Snapshot } from "@/lib/star50-arbitrage/types";
import { Detail, FxDetail, FxEstimateNotice, IndexDetail, NavDetail, ReferenceCard } from "./star50-dashboard";

describe("input quote changes", () => {
  for (const [value, text, color] of [
    [1.25, "+1.25%", "text-green-400"],
    [-1.25, "-1.25%", "text-red-400"],
    [0, "0.00%", "text-gray-400"],
    [null, "—", "text-gray-400"],
    [NaN, "—", "text-gray-400"],
  ] as const) {
    test(`formats ${String(value)} with the appropriate color`, () => {
      const html = renderToStaticMarkup(createElement(Detail, {
        label: "USD / CNH",
        source: "Yahoo Finance",
        value: "7.1234",
        change: { label: "汇率涨跌", value },
      }, "汇率参考"));
      expect(html).toContain(`whitespace-nowrap ${color}`);
      expect(html).toContain(`汇率涨跌 </span>${text}`);
      expect(html).toContain("flex flex-wrap items-baseline");
    });
  }
});

describe("FX reference labels", () => {
  const snapshot = (fxStatus: QuoteStatus, price: number | null = 7.12) => ({
    valuationSource: "estimate",
    fxStatus,
    fx: price == null ? null : { price, at: 1_000 },
    fxAnchor: null,
    fxChangePct: null,
    fxFactor: null,
  }) as Star50Snapshot;

  for (const [status, label] of [
    ["closed", "休市参考 · 非实时"],
    ["current", "当前报价"],
    ["stale", "数据延迟"],
    ["unavailable", "暂无可用报价"],
  ] as const) {
    test(`${status} has a distinct F₁ label and estimate notice`, () => {
      const detail = renderToStaticMarkup(createElement(FxDetail, { snapshot: snapshot(status), now: 1_000, error: false }));
      const notice = renderToStaticMarkup(createElement(FxEstimateNotice, { status, price: 7.12, error: false, validEstimate: true }));
      expect(detail).toContain(`F₁ ${label}`);
      expect(detail).not.toContain("F₁ 最新");
      expect(notice.includes("估算基于外汇休市参考汇率，非实时汇率")).toBe(status === "closed");
    });
  }

  test("missing, zero, invalid and unknown quotes are not called closed references", () => {
    for (const price of [null, 0, -1, NaN]) {
      const detail = renderToStaticMarkup(createElement(FxDetail, { snapshot: snapshot("closed", price), now: 1_000, error: false }));
      const notice = renderToStaticMarkup(createElement(FxEstimateNotice, { status: "closed", price, error: false, validEstimate: true }));
      expect(detail).not.toContain("休市参考");
      expect(notice).toBe("");
    }
    expect(renderToStaticMarkup(createElement(FxDetail, { snapshot: null, now: 1_000, error: false }))).toContain("暂无可用报价");
  });

  test("errors and invalid estimates do not show the closed estimate notice", () => {
    expect(renderToStaticMarkup(createElement(FxDetail, { snapshot: snapshot("closed"), now: 1_000, error: true }))).toContain("更新失败");
    for (const [error, validEstimate] of [[true, true], [false, false]] as const) {
      expect(renderToStaticMarkup(createElement(FxEstimateNotice, { status: "closed", price: 7.12, error, validEstimate }))).toBe("");
    }
  });
});

describe("reference valuation", () => {
  const official: Star50Snapshot = {
    asOf: Date.parse("2026-12-12T12:00:00Z"),
    valuationSource: "kraneshares",
    nav: { date: "2026-12-11", nav: 19.29, marketPrice: null, premiumPct: null },
    expectedNavDate: "2026-12-11",
    anchorTargetAt: 0,
    navFallback: false,
    fx: null,
    fxStatus: "unavailable",
    fxAnchor: null,
    usdcUsdt: null,
    usdPerUsdt: null,
    fxChangePct: null,
    fxFactor: null,
    index: null,
    appliedIndexPct: null,
    estimatedNav: 19.29,
    moneyDjEstimate: {
      value: 19.239,
      nav: { date: "2026-12-10", nav: 19.2, marketPrice: null, premiumPct: null },
      anchorTargetAt: Date.parse("2026-12-10T16:00:00Z"),
      navFallback: true,
      issues: [],
    },
    issues: [],
    spot: { venue: "bitget", symbol: "RKSTRUSDT", quoteCurrency: "USDT", quote: null, spreadPct: null, usdPrice: null, premiumPct: null, status: "unavailable" },
    spotLast: { quote: null, usdPrice: null, premiumPct: null, status: "unavailable" },
    perps: [],
  };
  const renderCard = (snapshot: Star50Snapshot | null, error = false) => renderToStaticMarkup(createElement(ReferenceCard, { snapshot, error }));

  test("official Friday NAV and independent MoneyDJ estimate show their own dates", () => {
    const html = renderCard(official);
    expect(html).toContain("KSTR 官方净值");
    expect(html).toContain("19.2900");
    expect(html).toContain("2026-12-11");
    expect(html).toContain("19.2390");
    expect(html).toContain("2026-12-10");
    expect(html).toContain("16:00:00 UTC");
    expect(html).toContain("表格折溢价基准");
    expect(html).toContain("KSTR 估算净值");
    expect(html).toContain("非官方");
    expect(html).toContain("基准 NAV × (F₀ ÷ F₁)");
    expect(html).toContain("https://kraneshares.com/etf/kstr/");
    expect(html).toContain("周五历史净值，非实时参考");
    for (const text of ["非官方净值", "昨日 NAV ×", "休市参考汇率", "目标净值日"]) expect(html).not.toContain(text);
    const nav = renderToStaticMarkup(createElement(NavDetail, { snapshot: official }));
    expect(nav).toContain("KraneShares");
    expect(nav).not.toContain("MoneyDJ");
    expect(nav).not.toContain("折溢价");
    const fx = renderToStaticMarkup(createElement(FxDetail, { snapshot: official, now: official.asOf, error: false }));
    expect(fx).toContain("暂无可用报价");
    expect(fx).toContain("应用系数");
    expect(fx).toContain("官方净值未调整");
    const index = renderToStaticMarkup(createElement(IndexDetail, { snapshot: official, now: official.asOf }));
    expect(index).toContain("应用涨跌");
    expect(index).toContain("官方净值未调整");
  });

  test("a failed MoneyDJ estimate does not hide or replace the official NAV", () => {
    const html = renderCard({ ...official, moneyDjEstimate: { ...official.moneyDjEstimate, value: null, issues: ["fx-unavailable"] } });
    expect(html).toContain("19.2900");
    expect(html).not.toContain("19.2390");
    expect(html).toContain("估值不可用：最新汇率暂不可用");
    expect(html).toContain("—");
  });

  test("index inclusion wording identifies the MoneyDJ basis in official mode", () => {
    const withIndex: Star50Snapshot = { ...official, index: { price: 101, previousClose: 100, at: official.asOf, sessionDate: "2026-12-11", dailyChangePct: 1, status: "closed" }, appliedIndexPct: 0 };
    const renderIndex = (snapshot: Star50Snapshot) => renderToStaticMarkup(createElement(IndexDetail, { snapshot, now: official.asOf }));
    expect(renderIndex(withIndex)).toContain("MoneyDJ基准净值已包含部分指数表现");
    expect(renderIndex({ ...withIndex, valuationSource: "estimate" })).toContain("净值已包含部分指数表现");
    expect(renderIndex({ ...withIndex, valuationSource: "estimate" })).not.toContain("MoneyDJ基准净值");
  });

  test("estimate fallback retains formula, MoneyDJ and closed FX notice", () => {
    const estimate: Star50Snapshot = { ...official, valuationSource: "estimate", expectedNavDate: "2026-12-14", navFallback: true, fxStatus: "closed", fx: { price: 7.12, at: 1000 }, moneyDjEstimate: { ...official.moneyDjEstimate, value: official.estimatedNav } };
    const html = renderCard(estimate);
    expect(html).toContain("KSTR 估算净值");
    expect(html).toContain("非官方净值");
    expect(html).toContain("回退至估算");
    expect(html).toContain("基准 NAV ×");
    expect(html).toContain("数据源暂无 2026-12-14 的净值");
    expect(html).toContain("目标净值日");
    expect(html).toContain("估算基于外汇休市参考汇率");
    expect(html.match(/KSTR 估算净值/g)).toHaveLength(1);
    expect(html).not.toContain("19.2390");
    expect(renderToStaticMarkup(createElement(NavDetail, { snapshot: estimate }))).toContain("MoneyDJ");
  });

  test.each([["2026-12-12", "周六"], ["2026-12-13", "周日"]])("does not expect an NAV on %s", (date, day) => {
    const estimate: Star50Snapshot = { ...official, valuationSource: "estimate", expectedNavDate: date, navFallback: true };
    const html = renderCard(estimate);
    expect(html).toContain(`${date} 为${day}，美股休市，不产生当日净值。`);
    expect(html).toContain("估算沿用 2026-12-11 净值，汇率基准仍取该日 15:59 UTC");
    expect(html).not.toMatch(/尚未公布|目标净值日/);
    const detail = renderToStaticMarkup(createElement(NavDetail, { snapshot: estimate }));
    expect(detail).toContain("净值日期 2026-12-11");
    expect(detail).not.toContain("预期日期");
  });

  test("no snapshot or failed refresh does not expose a usable reference", () => {
    expect(renderCard(null)).toContain("非官方净值");
    expect(renderCard(null)).not.toContain("KSTR 官方净值");
    const html = renderCard(official, true);
    expect(html).not.toContain("19.2900");
    expect(html).not.toContain("19.2390");
    expect(html).toContain("—");
    const invalid = renderCard({ ...official, valuationSource: "estimate", issues: ["fx-unavailable"] });
    expect(invalid).not.toContain("19.2900");
  });
});
