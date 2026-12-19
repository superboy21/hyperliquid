import { describe, expect, test } from "bun:test";
import { createMarketLane, createMarketStream } from "./market-stream";
import { asPerpMarket, asSpotMarket, marketId } from "./model";

const perp = asPerpMarket({
  exchange: "Binance", exchangeColor: "yellow", symbol: "ETH", rawSymbol: "ETHUSDT",
  fundingRate: 0, markPrice: 10, indexPrice: 10, lastPrice: 10, change24h: 0,
  quoteVolume: 100, openInterest: 0, notionalValue: 0, fundingInterval: 3600, assetCategory: "Crypto",
});
const spot = asSpotMarket({
  exchange: "Binance", exchangeColor: "yellow", pair: "ETH/USDT", baseAsset: "ETH", quoteAsset: "USDT",
  rawSymbol: "ETHUSDT", marketKey: "ETHUSDT", midPrice: 10, change24h: 0, quoteVolume: 100,
  baseVolume: 10, fetchedAt: 1,
});

describe("progressive market work", () => {
  test("only schedules new identities across duplicate, reordered and hydrated rows", () => {
    const batches: string[][] = [];
    const signals: AbortSignal[] = [];
    const session = createMarketStream(({ signal }) => {
      signals.push(signal);
      return (batch) => batches.push(batch.map(marketId));
    });
    session.update([]);
    session.update([perp, perp]);
    const hydrated = asPerpMarket({ ...perp.source, oiLoaded: true, openInterest: 42 });
    session.update([hydrated]);
    session.update([spot, hydrated]);
    session.update([hydrated, spot]);
    expect(batches).toEqual([[marketId(perp)], [marketId(spot)]]);
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(false);
    session.abort();
    session.update([perp]);
    expect(signals[0].aborted).toBe(true);
    expect(batches).toHaveLength(2);
  });

  test("a replacement that removes markets cancels obsolete work", () => {
    const signals: AbortSignal[] = [];
    const batches: string[][] = [];
    const session = createMarketStream(({ signal }) => {
      signals.push(signal);
      return (batch) => batches.push(batch.map(marketId));
    });
    session.update([spot]);
    session.update([perp]);
    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
    expect(batches).toEqual([[marketId(spot)], [marketId(perp)]]);
  });

  test("late batches share the concurrency limit and queued work stops on cancellation", async () => {
    const controller = new AbortController();
    const started: number[] = [];
    const release: Array<() => void> = [];
    const enqueue = createMarketLane<number>({ concurrency: 2, delayMs: 0 }, controller.signal, (item) => {
      started.push(item);
      return new Promise<void>((resolve) => release.push(resolve));
    });
    enqueue([1]);
    enqueue([2, 3]);
    enqueue([4]);
    expect(started).toEqual([1, 2]);
    release[0]();
    await Promise.resolve();
    expect(started).toEqual([1, 2, 3]);
    controller.abort();
    release[1]();
    release[2]();
    await Promise.resolve();
    enqueue([5]);
    expect(started).toEqual([1, 2, 3]);
  });

  test("a drained lane can accept later markets without creating another session", async () => {
    const started: number[] = [];
    const enqueue = createMarketLane<number>({ concurrency: 1, delayMs: 0 }, new AbortController().signal,
      async (item) => { started.push(item); });
    enqueue([1]);
    await Promise.resolve();
    enqueue([2]);
    expect(started).toEqual([1, 2]);
  });
});
