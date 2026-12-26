import { describe, expect, test } from "bun:test";
import { INITIAL_MARKET_SOURCES, incompleteSearchMessage, startMarketSources, type MarketSourceState } from "./market-sources";
import { asPerpMarket, asSpotMarket, type ArbitrageMarket } from "./model";

function sample({ kind, exchange }: MarketSourceState) {
  const common = { exchange, exchangeColor: "gray", change24h: 0, quoteVolume: 100 };
  const market = kind === "spot"
    ? asSpotMarket({ ...common, pair: "ETH/USDT", baseAsset: "ETH", quoteAsset: "USDT",
      rawSymbol: "ETHUSDT", marketKey: "ETHUSDT", midPrice: 10, baseVolume: 10, fetchedAt: 1 })
    : asPerpMarket({ ...common, symbol: "ETH", rawSymbol: "ETHUSDT", fundingRate: 0,
      markPrice: 10, indexPrice: 10, lastPrice: 10, openInterest: 10, notionalValue: 100,
      fundingInterval: 3600, assetCategory: "Crypto" });
  return { markets: [market], partial: false };
}

function start(load: Parameters<typeof startMarketSources>[3]) {
  const controller = new AbortController();
  const state = { sources: [] as MarketSourceState[], markets: [] as ArbitrageMarket[], commits: 0 };
  const session = startMarketSources(controller.signal, (sources) => { state.sources = sources; },
    (update) => { state.markets = update(state.markets); state.commits++; }, load);
  return { controller, state, ...session };
}

describe("market list availability", () => {
  test("includes Omni derivatives but not a nonexistent spot source", () => {
    expect(INITIAL_MARKET_SOURCES).toHaveLength(19);
    expect(INITIAL_MARKET_SOURCES.filter((source) => source.exchange === "Variational Omni"))
      .toEqual([{ exchange: "Variational Omni", kind: "perp", status: "loading" }]);
  });

  test("keeps healthy markets and retries only the failed side of one exchange", async () => {
    const calls: string[] = [];
    const { state, settled, retry } = start(async (source) => {
      const key = `${source.exchange}:${source.kind}`;
      if (key === "Bybit:spot" && !calls.includes(key)) {
        calls.push(key);
        throw new Error("simulated list failure");
      }
      calls.push(key);
      return sample(source);
    });
    await settled;
    // One initial reset plus one commit per successful source.
    expect(state.commits).toBe(INITIAL_MARKET_SOURCES.length);
    expect(state.markets).toHaveLength(INITIAL_MARKET_SOURCES.length - 1);
    const healthy = state.markets.find((m) => m.source.exchange === "Bybit" && m.kind === "perp")!;
    expect(healthy).toBeDefined();
    const failed = state.sources.find((s) => s.status === "error")!;
    expect(failed).toEqual({ kind: "spot", exchange: "Bybit", status: "error" });
    expect(incompleteSearchMessage(state.sources, new Set(["Bybit"]), "spot", true, true)).toContain("加载失败");
    expect(incompleteSearchMessage(state.sources, new Set(), "all", true, true)).toContain("不完整");
    expect(incompleteSearchMessage(state.sources, new Set(["OKX"]), "spot", true, true)).toBeNull();
    expect(incompleteSearchMessage(state.sources, new Set(), "perp", true, true)).toBeNull();
    expect(incompleteSearchMessage(state.sources, new Set(), "all", false, true)).toBeNull();
    const retrying = retry(failed);
    expect(state.sources.some((s) => s.status === "loading")).toBe(true);
    expect(retry(failed)).toBeUndefined();
    await retrying;
    expect(calls.slice(INITIAL_MARKET_SOURCES.length)).toEqual(["Bybit:spot"]);
    expect(state.sources.every((s) => s.status === "ready")).toBe(true);
    expect(state.markets).toHaveLength(INITIAL_MARKET_SOURCES.length);
    expect(state.markets.find((m) => m.source.exchange === "Bybit" && m.kind === "perp")).toBe(healthy);
  });

  test("empty catalogues never show success, including total failure and parallel retries", async () => {
    let empty = true;
    const { state, settled, retry } = start(async (source) => empty ? { markets: [], partial: false } : sample(source));
    await settled;
    expect(state.sources.every((s) => s.status === "error")).toBe(true);
    expect(incompleteSearchMessage(state.sources, new Set(), "all", true, true)).toContain("加载失败");
    empty = false;
    await Promise.all(state.sources.slice(0, 2).map(retry));
    expect(state.markets).toHaveLength(2);
    expect(state.sources.filter((s) => s.status === "ready")).toHaveLength(2);
  });

  test("partial rows survive unsuccessful retry and are replaced, not duplicated, on recovery", async () => {
    let attempts = 0;
    const { state, settled, retry } = start(async (source) => {
      if (source.kind !== "perp" || source.exchange !== "Binance") return sample(source);
      attempts++;
      if (attempts === 2) return { markets: [], partial: false };
      return { ...sample(source), partial: attempts === 1 };
    });
    await settled;
    const partial = () => state.sources.find((s) => s.status === "partial")!;
    await retry(partial());
    expect(state.markets).toHaveLength(INITIAL_MARKET_SOURCES.length);
    expect(partial()).toBeDefined();
    await retry(partial());
    expect(state.markets).toHaveLength(INITIAL_MARKET_SOURCES.length);
    expect(state.sources.every((s) => s.status === "ready")).toBe(true);
  });

  test("publishes early results and retries while a source is pending, in source order", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    let attempts = 0;
    const { state, settled, retry } = start(async (source) => {
      if (source.exchange === "OKX") await pending;
      if (source.exchange === "Binance" && source.kind === "perp" && ++attempts === 1) {
        return { markets: [], partial: false };
      }
      return sample(source);
    });
    await Promise.resolve();
    expect(state.markets.length).toBeGreaterThan(0);
    expect(state.markets.some((market) => market.source.exchange === "OKX")).toBe(false);
    const healthy = state.markets[0];
    await retry(state.sources.find((s) => s.status === "error")!);
    expect(state.markets.some((market) => market.source.exchange === "Binance" && market.kind === "perp")).toBe(true);
    expect(state.markets).toContain(healthy);
    release();
    await settled;
    expect(state.markets).toHaveLength(INITIAL_MARKET_SOURCES.length);
    expect(state.markets.map((m) => `${m.kind}:${m.source.exchange}`))
      .toEqual(INITIAL_MARKET_SOURCES.map((s) => `${s.kind}:${s.exchange}`));
  });

  test("a new refresh or unmount cancels late initial and retry writes", async () => {
    const first = start(async (source) => sample(source));
    first.controller.abort();
    await first.settled;
    expect(first.state.commits).toBe(1);
    expect(first.state.sources.every((s) => s.status === "loading")).toBe(true);
    let empty = true;
    const next = start(async (source) => empty ? { markets: [], partial: false } : sample(source));
    await next.settled;
    empty = false;
    const pending = next.retry(next.state.sources[0]);
    next.controller.abort();
    await pending;
    expect(next.state.markets).toHaveLength(0);
    expect(next.state.commits).toBe(1);
  });

  test("clears the previous generation immediately and ignores aborted late responses", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    let markets = [sample(INITIAL_MARKET_SOURCES[0]).markets[0]];
    const controller = new AbortController();
    let commits = 0;
    const session = startMarketSources(controller.signal, () => {}, (update) => {
      markets = update(markets);
      commits++;
    }, async (source) => { await pending; return sample(source); });
    expect(markets).toEqual([]);
    controller.abort();
    release();
    await session.settled;
    expect(markets).toEqual([]);
    expect(commits).toBe(1);
  });

  test("queued updates from an aborted generation cannot overwrite a newer list", async () => {
    const updates: Array<(current: ArbitrageMarket[]) => ArbitrageMarket[]> = [];
    const controller = new AbortController();
    const session = startMarketSources(controller.signal, () => {}, (update) => updates.push(update),
      async (source) => sample(source));
    await session.settled;
    controller.abort();
    const newer = [sample(INITIAL_MARKET_SOURCES[1]).markets[0]];
    expect(updates.reduce((current, update) => update(current), newer)).toBe(newer);
  });

  test("concurrent retries preserve unrelated hydrated objects and stable source order", async () => {
    let fail = true;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const { state, settled, retry } = start(async (source) => {
      if (source.kind === "perp" && (source.exchange === "Binance" || source.exchange === "Bybit")) {
        if (fail) return { markets: [], partial: false };
        await pending;
      }
      return sample(source);
    });
    await settled;
    const hydrated = { ...state.markets[0], openInterest: 12345 } as ArbitrageMarket;
    state.markets[0] = hydrated;
    const failed = state.sources.filter((s) => s.status === "error");
    fail = false;
    const retries = failed.map(retry);
    expect(retry(failed[0])).toBeUndefined();
    release();
    await Promise.all(retries);
    expect(state.markets).toContain(hydrated);
    expect(state.markets.map((m) => `${m.kind}:${m.source.exchange}`))
      .toEqual(INITIAL_MARKET_SOURCES.map((s) => `${s.kind}:${s.exchange}`));
  });

  test("loading messages only consider sources included by the filters", () => {
    const sources: MarketSourceState[] = [
      { exchange: "Binance", kind: "spot", status: "ready" },
      { exchange: "Bybit", kind: "spot", status: "loading" },
      { exchange: "Binance", kind: "perp", status: "error" },
    ];
    expect(incompleteSearchMessage(sources, new Set(), "all", true, true))
      .toBe("市场列表仍在后台加载，结果会自动补充。");
    expect(incompleteSearchMessage(sources, new Set(["Binance"]), "spot", true, true)).toBeNull();
    expect(incompleteSearchMessage(sources, new Set(), "all", false, true)).toContain("加载失败");
    expect(incompleteSearchMessage(sources, new Set(["Bybit"]), "perp", true, true)).toBeNull();
  });
});
