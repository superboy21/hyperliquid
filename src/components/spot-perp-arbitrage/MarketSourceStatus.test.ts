import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { MarketSourceState } from "@/lib/spot-perp-arbitrage/market-sources";
import MarketSourceStatus from "./MarketSourceStatus";

const render = (sources: readonly MarketSourceState[]) =>
  renderToStaticMarkup(createElement(MarketSourceStatus, { sources, onRetry: () => {} }));

describe("MarketSourceStatus", () => {
  test("labels Omni as a shared derivatives source", () => {
    const html = render([{ exchange: "Variational Omni", kind: "perp", status: "error" }]);
    expect(html).toContain("Variational Omni Perp / Swap · 失败");
    expect(html).toContain('aria-label="重试 Variational Omni Perp / Swap"');
  });
  test("shows ready totals and only declares full success when every source is ready", () => {
    const html = render([
      { exchange: "Binance", kind: "perp", status: "ready" },
      { exchange: "Binance", kind: "spot", status: "ready" },
    ]);
    expect(html).toContain("永续 1/1 就绪");
    expect(html).toContain("现货 1/1 就绪");
    expect(html).toContain("全部已就绪");
    expect(html).toContain("查看各交易所状态");
    expect(html).not.toContain("重试");
  });

  test("summarizes mixed states and presents independent retry actions outside the details", () => {
    const html = render([
      { exchange: "Binance", kind: "perp", status: "ready" },
      { exchange: "OKX", kind: "perp", status: "loading" },
      { exchange: "Bybit", kind: "spot", status: "error" },
      { exchange: "Binance", kind: "spot", status: "partial" },
    ]);
    expect(html).toContain("永续 1/2 就绪");
    expect(html).toContain("现货 0/2 就绪");
    expect(html).toContain("加载中 1");
    expect(html).toContain("失败 1");
    expect(html).toContain("部分可用 1");
    expect(html).not.toContain("全部已就绪");
    expect(html.indexOf("Bybit 现货 · 失败")).toBeLessThan(html.indexOf("<details"));
    expect(html.indexOf("Binance 现货 · 部分可用")).toBeLessThan(html.indexOf("<details"));
    expect(html).toContain('aria-label="重试 Bybit 现货"');
    expect(html).toContain('aria-label="重试 Binance 现货"');
    expect(html).toContain("OKX 永续 · 加载中");
  });

  test("does not call an empty source list ready", () => {
    const html = render([]);
    expect(html).toContain("暂无数据源");
    expect(html).not.toContain("全部已就绪");
  });
});
