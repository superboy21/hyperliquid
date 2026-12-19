import { describe, expect, test } from "bun:test";
import { fetchAllRates, fetchPerpExchangeRates, fetchBinanceRates, fetchBitgetRates, fetchBybitRates, type SearchExchangeRate, type SearchRateDependencies } from "./search";
import type { CanonicalFundingRateRow } from "./types";

function canonical(
  exchange: SearchExchangeRate["exchange"],
  symbol: string,
  rawSymbol: string,
  predictedFundingRate: number | null = null,
): SearchExchangeRate {
  const exchangeColors: Record<SearchExchangeRate["exchange"], string> = {
    Hyperliquid: "blue",
    "Gate.io": "yellow",
    Binance: "amber",
    Lighter: "purple",
    OKX: "emerald",
    Bitget: "teal",
    Bybit: "orange",
    Kraken: "purple",
    Aster: "orange",
  };
  return {
    exchange,
    exchangeColor: exchangeColors[exchange],
    symbol,
    rawSymbol,
    fundingRate: 0.0001,
    predictedFundingRate,
    markPrice: 100,
    indexPrice: 100,
    lastPrice: 100,
    change24h: 0,
    quoteVolume: 1,
    openInterest: 1,
    notionalValue: 100,
    fundingInterval: 28800,
    assetCategory: "Crypto",
  };
}

let bybitFails = false;
let lighterFundingRate: string | number | undefined = "0.001408";
let gatePredictedFundingRate: number | null = 0.0002;
let okxPredictedFundingRate: number | null = 0.0003286308411615;
let binancePredictedFundingRate: number | null = 0.00040108;
let bitgetPredictedFundingRate: number | null = -0.0004;
let bybitPredictedFundingRate: number | null = 0.0005;

const lighterPonsFixture = [
  { exchange: "binance", symbol: "BTC", market_id: 1, rate: "0.0001" },
  { exchange: "bybit", symbol: "BTC", market_id: 1, rate: "0.0002" },
  { exchange: "hyperliquid", symbol: "BTC", market_id: 1, rate: "0.0003" },
  { exchange: "lighter", symbol: "BTC", market_id: 1, rate: "0.001408" },
];

const testDependencies = (): SearchRateDependencies => ({
  fetchHyperliquidRates: async () => [canonical("Hyperliquid", "BTC", "BTC")],
  fetchGateioRates: async () => [{ ...canonical("Gate.io", "BTC_USDT", "BTC_USDT"), predictedFundingRate: gatePredictedFundingRate }],
  fetchBinanceRates: async () => [{ ...canonical("Binance", "BTC", "BTCUSDT"), predictedFundingRate: binancePredictedFundingRate }],
  fetchOkxRates: async () => [{ ...canonical("OKX", "BTC", "BTC-USDT-SWAP"), predictedFundingRate: okxPredictedFundingRate }],
  fetchBitgetRates: async () => [{ ...canonical("Bitget", "BTC", "BTCUSDT"), predictedFundingRate: bitgetPredictedFundingRate }],
  fetchKrakenRates: async () => [canonical("Kraken", "BTC", "PF_XBTUSD", 0.0003)],
  fetchAsterRates: async () => [canonical("Aster", "BTC", "BTCUSD1")],
  fetchBybitRates: async () => {
    if (bybitFails) throw new Error("bybit down");
    return [{ ...canonical("Bybit", "BTC", "BTCUSDT"), predictedFundingRate: bybitPredictedFundingRate }];
  },
  lighterFetch: async (path: string): Promise<Response> => {
    if (path === "funding-rates") {
      return Response.json({
        funding_rates: lighterPonsFixture.map((entry) =>
          entry.exchange === "lighter" ? { ...entry, rate: lighterFundingRate } : entry,
        ),
      });
    }
    if (path === "exchangeStats") return Response.json({ order_book_stats: [] });
    return Response.json({ order_book_details: [] });
  },
});

describe("fetchAllRates integration", () => {
  test("aggregates all nine exchanges into a single rate list", async () => {
    const rates = await fetchAllRates(testDependencies());
    expect(rates.map((rate) => rate.exchange).sort()).toEqual([
      "Aster",
      "Binance",
      "Bitget",
      "Bybit",
      "Gate.io",
      "Hyperliquid",
      "Kraken",
      "Lighter",
      "OKX",
    ]);
    const bybit = rates.find((rate) => rate.exchange === "Bybit");
    expect(bybit).toMatchObject({
      symbol: "BTC",
      rawSymbol: "BTCUSDT",
      exchangeColor: "orange",
      fundingInterval: 28800,
    });
    expect(rates.find((rate) => rate.exchange === "Kraken")).toMatchObject({ rawSymbol: "PF_XBTUSD", predictedFundingRate: 0.0003 });
    expect(rates.find((rate) => rate.exchange === "Aster")).toMatchObject({ rawSymbol: "BTCUSD1" });
  });

  test("uses only the Lighter PONS row for the live upcoming funding prediction", async () => {
    const lighterRates = (await fetchAllRates(testDependencies())).filter((rate) => rate.exchange === "Lighter");

    expect(lighterRates).toHaveLength(1);
    expect(lighterRates[0]).toMatchObject({
      symbol: "BTC",
      fundingRate: 0.001408,
      predictedFundingRate: 0.001408,
    });
  });

  test("isolates a Bybit failure without losing the other exchanges", async () => {
    const originalError = console.error;
    console.error = () => {};
    bybitFails = true;
    try {
      const rates = await fetchAllRates(testDependencies());
      expect(rates.some((rate) => rate.exchange === "Bybit")).toBe(false);
      expect(rates.map((rate) => rate.exchange)).toEqual(expect.arrayContaining([
        "Hyperliquid",
        "Gate.io",
        "Binance",
        "Lighter",
        "OKX",
        "Bitget",
      ]));
    } finally {
      bybitFails = false;
      console.error = originalError;
    }
  });

  test("drops a Lighter market when its live funding rate is unavailable", async () => {
    lighterFundingRate = "";
    try {
      const rates = await fetchAllRates(testDependencies());
      expect(rates.some((rate) => rate.exchange === "Lighter")).toBe(false);
    } finally {
      lighterFundingRate = "0.001408";
    }
  });

  test.each([0, "0"] as const)("preserves a zero Lighter live rate (%s)", async (liveRate) => {
    lighterFundingRate = liveRate;
    try {
      const lighter = (await fetchAllRates(testDependencies())).find((rate) => rate.exchange === "Lighter");
      expect(lighter).toMatchObject({ fundingRate: 0, predictedFundingRate: 0 });
    } finally {
      lighterFundingRate = "0.001408";
    }
  });

  test.each(["not-a-number", "Infinity", undefined])(
    "drops a Lighter market for an invalid or missing live rate (%s)",
    async (liveRate) => {
      lighterFundingRate = liveRate;
      try {
        const rates = await fetchAllRates(testDependencies());
        expect(rates.some((rate) => rate.exchange === "Lighter")).toBe(false);
      } finally {
        lighterFundingRate = "0.001408";
      }
    },
  );

  test("threads Gate and OKX predicted funding through Search and preserves null", async () => {
    const rates = await fetchAllRates(testDependencies());
    expect(rates.find((rate) => rate.exchange === "Gate.io")?.predictedFundingRate).toBe(0.0002);
    expect(rates.find((rate) => rate.exchange === "OKX")?.predictedFundingRate).toBe(0.0003286308411615);
    expect(rates.find((rate) => rate.exchange === "Binance")?.predictedFundingRate).toBe(0.00040108);

    gatePredictedFundingRate = null;
    okxPredictedFundingRate = null;
    try {
      const unavailable = await fetchAllRates(testDependencies());
      expect(unavailable.find((rate) => rate.exchange === "Gate.io")?.predictedFundingRate).toBeNull();
      expect(unavailable.find((rate) => rate.exchange === "OKX")?.predictedFundingRate).toBeNull();
    } finally {
      gatePredictedFundingRate = 0.0002;
      okxPredictedFundingRate = 0.0003286308411615;
    }
  });

  test("threads Bybit and Bitget predicted funding through Search without fallback", async () => {
    const rates = await fetchAllRates(testDependencies());
    expect(rates.find((rate) => rate.exchange === "Bybit")?.predictedFundingRate).toBe(0.0005);
    expect(rates.find((rate) => rate.exchange === "Bitget")?.predictedFundingRate).toBe(-0.0004);

    bybitPredictedFundingRate = null;
    bitgetPredictedFundingRate = null;
    try {
      const unavailable = await fetchAllRates(testDependencies());
      expect(unavailable.find((rate) => rate.exchange === "Bybit")?.predictedFundingRate).toBeNull();
      expect(unavailable.find((rate) => rate.exchange === "Bitget")?.predictedFundingRate).toBeNull();
    } finally {
      bybitPredictedFundingRate = 0.0005;
      bitgetPredictedFundingRate = -0.0004;
    }
  });

  test("passes the universe AbortSignal to injected exchange fetchers", async () => {
    const controller = new AbortController();
    const received: Array<AbortSignal | undefined> = [];
    const fetcher = async (signal?: AbortSignal) => {
      received.push(signal);
      return [];
    };
    const dependencies: SearchRateDependencies = {
      fetchHyperliquidRates: fetcher,
      fetchGateioRates: fetcher,
      fetchBinanceRates: fetcher,
      fetchOkxRates: fetcher,
      fetchBitgetRates: fetcher,
      fetchBybitRates: fetcher,
      fetchKrakenRates: fetcher,
      lighterFetch: async (_endpoint, _params, init) => {
        received.push(init?.signal ?? undefined);
        return Response.json({ funding_rates: [], order_book_stats: [], order_book_details: [] });
      },
    };

    await fetchAllRates(dependencies, controller.signal);
    expect(received).toHaveLength(10);
    expect(received.every((signal) => signal === controller.signal)).toBe(true);
  });

  test("rejects the aggregate universe load after cancellation", async () => {
    const controller = new AbortController();
    const waitForAbort = (signal?: AbortSignal) => new Promise<SearchExchangeRate[]>((_, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
    const dependencies: SearchRateDependencies = {
      fetchHyperliquidRates: waitForAbort,
      fetchGateioRates: waitForAbort,
      fetchBinanceRates: waitForAbort,
      fetchOkxRates: waitForAbort,
      fetchBitgetRates: waitForAbort,
      fetchBybitRates: waitForAbort,
      lighterFetch: async (_endpoint, _params, init) => new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      }),
    };

    const load = fetchAllRates(dependencies, controller.signal);
    controller.abort(new DOMException("cancelled", "AbortError"));
    await expect(load).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("single exchange perp loading", () => {
  test("isolates the selected dependency, forwards signal, and propagates failures", async () => {
    const signal = new AbortController().signal;
    const calls: string[] = [];
    const dependencies: SearchRateDependencies = {
      fetchGateioRates: async (received) => {
        expect(received).toBe(signal);
        calls.push("Gate.io");
        return [canonical("Gate.io", "BTC", "BTC_USDT")];
      },
      fetchBinanceRates: async () => { calls.push("Binance"); throw new Error("down"); },
    };
    expect(await fetchPerpExchangeRates("Gate.io", signal, dependencies)).toMatchObject({ partial: false, rows: [{ exchange: "Gate.io" }] });
    expect(calls).toEqual(["Gate.io"]);
    await expect(fetchPerpExchangeRates("Binance", signal, dependencies)).rejects.toThrow("down");
    const aborted = new AbortController();
    aborted.abort();
    await expect(fetchPerpExchangeRates("Gate.io", aborted.signal, dependencies)).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toEqual(["Gate.io", "Binance"]);
  });

  test("reports known partial category failures while retaining successful rows", async () => {
    const row = { ...canonical("Bitget", "BTC", "BTCUSDT"), fundingIntervalSeconds: 28800 } as unknown as CanonicalFundingRateRow;
    const failed = async () => { throw new Error("category down"); };
    const dependencies: SearchRateDependencies = {
      fetchBinanceRates: (signal, onPartial) => fetchBinanceRates(signal, async () => [canonical("Binance", "BTC", "BTCUSDT")], failed, onPartial),
      fetchBitgetRates: (signal, onPartial) => fetchBitgetRates(signal, async (_signal, _fetch, category) => {
        if (category === "USDC-FUTURES") throw new Error("category down");
        return [row];
      }, onPartial),
      fetchBybitRates: (signal, onPartial) => fetchBybitRates(signal, async (_signal, _fetch, category) => {
        if (category === "inverse") throw new Error("category down");
        return [row];
      }, onPartial),
    };
    for (const exchange of ["Binance", "Bitget", "Bybit"] as const) {
      const result = await fetchPerpExchangeRates(exchange, undefined, dependencies);
      expect(result.partial).toBe(true);
      expect(result.rows.length).toBeGreaterThan(0);
      expect(result.rows.every((item) => item.exchange === exchange)).toBe(true);
    }
    const allFail: SearchRateDependencies = {
      fetchBinanceRates: (signal, onPartial) => fetchBinanceRates(signal, failed, failed, onPartial),
      fetchBitgetRates: (signal, onPartial) => fetchBitgetRates(signal, failed, onPartial),
      fetchBybitRates: (signal, onPartial) => fetchBybitRates(signal, failed, onPartial),
    };
    for (const exchange of ["Binance", "Bitget", "Bybit"] as const) {
      await expect(fetchPerpExchangeRates(exchange, undefined, allFail)).rejects.toThrow();
    }
    const complete = await fetchPerpExchangeRates("Bybit", undefined, {
      fetchBybitRates: (signal, onPartial) => fetchBybitRates(signal, async () => [row], onPartial),
    });
    expect(complete.partial).toBe(false);
    expect(complete.rows).toHaveLength(2);
  });
});
