import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  clearOkxFundingSnapshotCache,
  computeOkxRetryDelayMs,
  fetchOkxCanonicalDetail,
  fetchOkxCanonicalRates,
  fetchOkxFundingHistory,
  fetchNativeFundingSnapshot,
  okxFetch,
} from "./okx";

const originalFetch = globalThis.fetch;
const originalDateNow = Date.now;

function response(status: number, headers?: HeadersInit, body: unknown = { data: [] }): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

beforeEach(() => {
  clearOkxFundingSnapshotCache();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  Date.now = originalDateNow;
  clearOkxFundingSnapshotCache();
});

describe.serial("okxFetch retries", () => {
  test.each([403, 451])("uses the proxy once for direct HTTP %i", async (status) => {
    const proxy = response(200);
    const fetchMock = mock()
      .mockResolvedValueOnce(response(status))
      .mockResolvedValueOnce(proxy);
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(okxFetch("/api/okx", {}, [1, 1])).resolves.toBe(proxy);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("uses the proxy once after the final direct 5xx", async () => {
    const proxy = response(200);
    const fetchMock = mock()
      .mockResolvedValueOnce(response(503))
      .mockResolvedValueOnce(response(503))
      .mockResolvedValueOnce(response(503))
      .mockResolvedValueOnce(proxy);
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(okxFetch("/api/okx", {}, [1, 1])).resolves.toBe(proxy);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  test("uses the proxy once for a direct network failure", async () => {
    const proxy = response(200);
    const fetchMock = mock().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(proxy);
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(okxFetch("/api/okx", {}, [1, 1])).resolves.toBe(proxy);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("uses the proxy once when the direct client leg hangs past its deadline", async () => {
    const proxy = response(200);
    let directSignal: AbortSignal | undefined;
    const fetchMock = mock().mockImplementationOnce((_url: string, init?: RequestInit) => {
      directSignal = init?.signal;
      return new Promise<Response>(() => undefined);
    }).mockResolvedValueOnce(proxy);
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(okxFetch("/api/okx", {}, [1, 1], 500)).resolves.toBe(proxy);
    expect(directSignal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("retries a 429 with injected delays and returns the eventual success", async () => {
    const fetchMock = mock()
      .mockResolvedValueOnce(response(429))
      .mockResolvedValueOnce(response(200));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await okxFetch("/api/okx", {}, [1, 1]);

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("returns the third 429 instead of retrying forever", async () => {
    const fetchMock = mock(() => Promise.resolve(response(429)));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await okxFetch("/api/okx", {}, [1, 1]);

    expect(result.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test("does not proxy when a direct 429 is followed by a network failure", async () => {
    const first = response(429, { "Retry-After": "0" });
    const fetchMock = mock().mockResolvedValueOnce(first).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(okxFetch("/api/okx", {}, [0, 0])).resolves.toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("does not proxy when a direct 429 backoff exceeds the direct deadline", async () => {
    const first = response(429, { "Retry-After": "60" });
    const fetchMock = mock().mockResolvedValueOnce(first);
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(okxFetch("/api/okx", {}, [60_000, 60_000], 1)).resolves.toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test.each([400, 404])("does not retry HTTP %s", async (status) => {
    const fetchMock = mock(() => Promise.resolve(response(status)));
    globalThis.fetch = fetchMock as typeof fetch;

    const result = await okxFetch("/api/okx", {}, [1, 1]);

    expect(result.status).toBe(status);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("prefers Retry-After over an injected fallback delay", async () => {
    const fetchMock = mock()
      .mockResolvedValueOnce(response(429, { "Retry-After": "0" }))
      .mockResolvedValueOnce(response(200));
    globalThis.fetch = fetchMock as typeof fetch;

    const completed = okxFetch("/api/okx", {}, [60_000, 60_000]);
    const result = await Promise.race([
      completed,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("used fallback delay")), 1_000)),
    ]);

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("rejects with AbortError and does not retry after abort", async () => {
    const controller = new AbortController();
    const reason = new Error("caller cancelled");
    const fetchMock = mock(() => {
      controller.abort(reason);
      return Promise.resolve(response(429));
    });
    globalThis.fetch = fetchMock as typeof fetch;

    await expect(okxFetch("/api/okx", { signal: controller.signal }, [1, 1])).rejects.toBe(reason);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe.serial("computeOkxRetryDelayMs", () => {
  test("uses exponential defaults when the header is absent or invalid", () => {
    expect(computeOkxRetryDelayMs(null, 0)).toBe(1_000);
    expect(computeOkxRetryDelayMs(null, 1)).toBe(2_000);
    expect(computeOkxRetryDelayMs("not-a-number", 0)).toBe(1_000);
    expect(computeOkxRetryDelayMs("-1", 1)).toBe(2_000);
  });

  test("parses seconds and caps Retry-After at 60 seconds", () => {
    expect(computeOkxRetryDelayMs("1.5", 0)).toBe(1_500);
    expect(computeOkxRetryDelayMs("60", 0)).toBe(60_000);
    expect(computeOkxRetryDelayMs("120", 0)).toBe(60_000);
  });
});

describe.serial("OKX funding snapshot cache", () => {
  test("single-flights concurrent calls, reuses the TTL, and refreshes after expiry", async () => {
    const fetchMock = mock(() => Promise.resolve(response(200, undefined, {
      data: [{ instId: "BTC-USDT-SWAP", fundingRate: "0.001" }],
    })));
    globalThis.fetch = fetchMock as typeof fetch;

    const [first, concurrent] = await Promise.all([
      fetchNativeFundingSnapshot(undefined, 20),
      fetchNativeFundingSnapshot(undefined, 20),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.get("BTC-USDT-SWAP")?.fundingRate).toBe("0.001");
    expect(concurrent).toBe(first);

    const cached = await fetchNativeFundingSnapshot(undefined, 20);
    expect(cached).toBe(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await new Promise((resolve) => setTimeout(resolve, 25));
    const refreshed = await fetchNativeFundingSnapshot(undefined, 20);
    expect(refreshed.get("BTC-USDT-SWAP")?.fundingRate).toBe("0.001");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("creator abort does not cancel the shared request or prevent caching", async () => {
    let resolveResponse: ((value: Response) => void) | undefined;
    let resolveStarted: (() => void) | undefined;
    let requestSignal: AbortSignal | undefined;
    const started = new Promise<void>((resolve) => { resolveStarted = resolve; });
    const fetchMock = mock((_url: string, init?: RequestInit) => {
      requestSignal = init?.signal ?? undefined;
      resolveStarted?.();
      return new Promise<Response>((resolve) => { resolveResponse = resolve; });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const creator = new AbortController();
    const creatorRequest = fetchNativeFundingSnapshot(creator.signal, 1_000);
    creator.abort();
    await expect(creatorRequest).rejects.toMatchObject({ name: "AbortError" });

    await started;
    expect(requestSignal).not.toBe(creator.signal);
    expect(requestSignal?.aborted).toBe(false);
    resolveResponse?.(response(200, undefined, {
      data: [{ instId: "BTC-USDT-SWAP", fundingRate: "0.001" }],
    }));

    const sharedResult = await fetchNativeFundingSnapshot(undefined, 1_000);
    const cached = await fetchNativeFundingSnapshot(undefined, 1_000);
    expect(sharedResult.get("BTC-USDT-SWAP")?.fundingRate).toBe("0.001");
    expect(cached).toBe(sharedResult);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("rejects a critical funding snapshot bulk failure instead of returning an empty universe", async () => {
    globalThis.fetch = mock(() => Promise.resolve(response(400))) as typeof fetch;

    await expect(fetchOkxCanonicalRates()).rejects.toThrow("OKX public/funding-rate request failed (HTTP 400)");
  });

  test.each([
    ["public/funding-rate", "OKX public/funding-rate response contained no usable funding rows"],
    ["public/instruments", "OKX public/instruments response contained no live USDT swap instruments"],
    ["market/tickers", "OKX market/tickers response contained no usable USDT swap tickers"],
  ])("rejects an HTTP 200 empty %s bulk payload", async (failedEndpoint, expectedError) => {
    globalThis.fetch = mock(async (url) => {
      const text = String(url);
      if (text.includes(failedEndpoint)) return response(200, undefined, { data: [] });
      if (text.includes("public/funding-rate")) return response(200, undefined, {
        data: [{ instId: "BTC-USDT-SWAP", instType: "SWAP", fundingRate: "0.001" }],
      });
      if (text.includes("public/instruments")) return response(200, undefined, {
        data: [{ instId: "BTC-USDT-SWAP", state: "live" }],
      });
      if (text.includes("market/tickers")) return response(200, undefined, {
        data: [{ instId: "BTC-USDT-SWAP", last: "100" }],
      });
      if (text.includes("public/open-interest") || text.includes("market/index-tickers")) {
        return response(200, undefined, { data: [] });
      }
      throw new Error(`Unexpected OKX test URL: ${text}`);
    }) as typeof fetch;

    await expect(fetchOkxCanonicalRates()).rejects.toThrow(expectedError);
  });

  test.each([
    ["public/instruments", "OKX public/instruments response contained no live USDT swap instruments"],
    ["market/tickers", "OKX market/tickers response contained no usable USDT swap tickers"],
  ])("rejects %s rows that cannot populate the USDT swap universe", async (failedEndpoint, expectedError) => {
    globalThis.fetch = mock(async (url) => {
      const text = String(url);
      if (text.includes(failedEndpoint)) return response(200, undefined, {
        data: [{ instId: "BTC-USD-SWAP", state: "suspend" }],
      });
      if (text.includes("public/funding-rate")) return response(200, undefined, {
        data: [{ instId: "BTC-USDT-SWAP", instType: "SWAP", fundingRate: "0.001" }],
      });
      if (text.includes("public/instruments")) return response(200, undefined, {
        data: [{ instId: "BTC-USDT-SWAP", state: "live" }],
      });
      if (text.includes("market/tickers")) return response(200, undefined, {
        data: [{ instId: "BTC-USDT-SWAP", last: "100" }],
      });
      if (text.includes("public/open-interest") || text.includes("market/index-tickers")) {
        return response(200, undefined, { data: [] });
      }
      throw new Error(`Unexpected OKX test URL: ${text}`);
    }) as typeof fetch;

    await expect(fetchOkxCanonicalRates()).rejects.toThrow(expectedError);
  });

  test("maps the PONS upcoming fundingRate instead of next or settled funding", async () => {
    const now = originalDateNow();
    const entries = [
      {
        instId: "BTC-USDT-SWAP", instType: "SWAP", fundingTime: String(now),
        fundingRate: "0.0003286308411615", nextFundingRate: "", settState: "settled", settFundingRate: "0.0099",
        markPx: "100", indexPx: "100",
      },
      {
        instId: "ZERO-USDT-SWAP", instType: "SWAP", fundingTime: String(now),
        fundingRate: "0", nextFundingRate: "0.7", settState: "settled", settFundingRate: "-0.2",
        markPx: "100", indexPx: "100",
      },
      {
        instId: "BAD-USDT-SWAP", instType: "SWAP", fundingTime: String(now),
        fundingRate: "0.1garbage", nextFundingRate: "0.8", markPx: "100", indexPx: "100",
      },
      {
        instId: "NAN-USDT-SWAP", instType: "SWAP", fundingTime: String(now),
        fundingRate: "NaN", nextFundingRate: "0.9", markPx: "100", indexPx: "100",
      },
    ];
    globalThis.fetch = mock(async (url) => {
      const text = String(url);
      if (text.includes("/public/funding-rate") && text.includes("instId=ANY")) return response(200, undefined, { data: entries });
      if (text.includes("/public/instruments")) return response(200, undefined, {
        data: entries.map((entry) => ({ instId: entry.instId, instType: "SWAP", state: "live", instCategory: "1" })),
      });
      if (text.includes("/market/tickers")) return response(200, undefined, {
        data: entries.map((entry) => ({ instId: entry.instId, last: "100", open24h: "100", bidPx: "99", askPx: "101" })),
      });
      if (text.includes("/public/open-interest")) return response(200, undefined, {
        data: entries.map((entry) => ({ instId: entry.instId, oi: "1", oiUsd: "100" })),
      });
      if (text.includes("/market/index-tickers")) return response(200, undefined, {
        data: entries.map((entry) => ({ instId: entry.instId.replace("-SWAP", ""), idxPx: "100" })),
      });
      throw new Error(`Unexpected OKX test URL: ${text}`);
    }) as typeof fetch;

    const rows = await fetchOkxCanonicalRates();
    expect(rows.map((row) => [row.symbol, row.fundingRate, row.predictedFundingRate])).toEqual([
      ["BTC", 0.0003286308411615, 0.0003286308411615],
      ["ZERO", 0, 0],
    ]);
    expect(rows[0].lastSettlementRate).toBe(0.0099);
  });
});

describe.serial("OKX extended crypto catalog", () => {
  const usdt = { instId: "BTC-USDT-SWAP", instType: "SWAP", state: "live", instCategory: "1" };
  const cm = (base: string) => ({ instId: `${base}-USD-SWAP`, uly: `${base}-USD`, instType: "SWAP", state: "live", instCategory: "1", ctType: "inverse", settleCcy: base, ctVal: "10", ctValCcy: "USD" });
  const x = (base: string) => ({ instId: `${base}-USD_UM_XPERP-310404`, instFamily: `${base}-USD_UM_XPERP`, uly: `${base}-USD`, instType: "FUTURES", state: "live", instCategory: "1", ctType: "linear", ruleType: "xperp", settleCcy: "USD", ctVal: "0.1", ctValCcy: base });

  test("includes independently verified live crypto CM and X, preserves exact IDs and normalizes volumes", async () => {
    const instruments = [usdt, cm("BTC"), cm("ETH"), x("BTC"), x("SOL"), { ...cm("NOVAL"), uly: "", ctVal: "" },
      { ...x("BAD"), ruleType: "normal" }, { ...x("PRE"), state: "pre_market" },
      { ...x("AAPL"), instCategory: "3" }, { ...x("XAU"), instCategory: "4" },
      { ...x("MISSING"), instCategory: "" }, { ...cm("WRONG"), settleCcy: "USD" },
      { ...x("BADDATE"), instId: "BADDATE-USD_UM_XPERP-3104041" },
      { ...x("DATED"), instId: "DATED-USD_UM-261225", ruleType: "normal" }];
    const ids = instruments.map((v) => v.instId);
    globalThis.fetch = mock(async (url) => {
      const u = new URL(String(url));
      const future = u.searchParams.get("instType") === "FUTURES";
      if (u.pathname.endsWith("/public/funding-rate")) return response(200, undefined, { data: instruments.map((v) => ({ instId: v.instId, instType: v.instType, fundingRate: "0.001", ...(v.instId.startsWith("BTC-USD") ? {} : { markPx: "100", indexPx: "97" }) })) });
      if (u.pathname.endsWith("/public/instruments")) return response(200, undefined, { data: instruments.filter((v) => (v.instType === "FUTURES") === future) });
      if (u.pathname.endsWith("/market/tickers")) return response(200, undefined, { data: instruments.filter((v) => (v.instType === "FUTURES") === future).map((v) => ({ instId: v.instId, last: "100", vol24h: "20", volCcy24h: ["ETH-USD-SWAP", "NOVAL-USD-SWAP"].includes(v.instId) ? "" : "3" })) });
      if (u.pathname.endsWith("/public/open-interest")) return response(200, undefined, { data: ids.map((instId) => ({ instId, oi: "20" })) });
      if (u.pathname.endsWith("/market/index-tickers")) return response(200, undefined, { data: u.searchParams.get("quoteCcy") === "USD" ? [{ instId: "BTC-USD", idxPx: "98" }, { instId: "SOL-USD", idxPx: "95" }, { instId: "NOVAL-USD", idxPx: "96" }] : [{ instId: "BTC-USDT", idxPx: "999" }] });
      throw Error(`Unexpected ${u}`);
    }) as typeof fetch;
    const rows = await fetchOkxCanonicalRates(undefined, { includeExtended: true });
    expect(rows.map((v) => v.rawSymbol)).toEqual(["BTC-USDT-SWAP", "BTC-USD-SWAP", "ETH-USD-SWAP", "BTC-USD_UM_XPERP-310404", "SOL-USD_UM_XPERP-310404", "NOVAL-USD-SWAP"]);
    expect(rows[0]).toMatchObject({ symbol: "BTC", indexPrice: 999, quoteVolume: 300, openInterest: 20 });
    expect(rows[1]).toMatchObject({ symbol: "BTC", marketKey: "BTC-USD-SWAP", indexPrice: 98, quoteVolume: 200, openInterest: 2, notionalValue: 200 });
    expect(rows[2]).toMatchObject({ symbol: "ETH", quoteVolume: 200, notionalValue: 200 });
    expect(rows[3]).toMatchObject({ symbol: "BTC", marketKey: "BTC-USD_UM_XPERP-310404", indexPrice: 98, quoteVolume: 300, openInterest: 2, notionalValue: 200 });
    expect(rows[4]).toMatchObject({ symbol: "SOL", indexPrice: 95 });
    expect(rows[5]).toMatchObject({ indexPrice: 96, quoteVolume: 0, openInterest: 0, notionalValue: 0 });
    expect((await fetchOkxCanonicalRates()).map((v) => v.rawSymbol)).toEqual(["BTC-USDT-SWAP"]);
  });

  test("isolates FUTURES failures while retaining CM and USDT", async () => {
    const instruments = [usdt, cm("BTC")];
    globalThis.fetch = mock(async (url) => {
      const u = new URL(String(url));
      if (u.searchParams.get("instType") === "FUTURES") return response(400);
      if (u.pathname.endsWith("/public/funding-rate")) return response(200, undefined, { data: instruments.map((v) => ({ instId: v.instId, instType: "SWAP", fundingRate: "0.01" })) });
      if (u.pathname.endsWith("/public/instruments")) return response(200, undefined, { data: instruments });
      if (u.pathname.endsWith("/market/tickers")) return response(200, undefined, { data: [{ instId: "BTC-USDT-SWAP" }] });
      return response(200, undefined, { data: [] });
    }) as typeof fetch;
    expect((await fetchOkxCanonicalRates(undefined, { includeExtended: true })).map((v) => v.rawSymbol)).toEqual(["BTC-USDT-SWAP", "BTC-USD-SWAP"]);
  });

  test("falls back to snapshot USD index and rejects negative turnover inputs", async () => {
    const instruments = [usdt, { ...cm("ETH"), uly: "" }];
    globalThis.fetch = mock(async (url) => {
      const u = new URL(String(url));
      if (u.searchParams.get("quoteCcy") === "USD") return response(400);
      if (u.pathname.endsWith("/public/funding-rate")) return response(200, undefined, { data: instruments.map((v) => ({ instId: v.instId, instType: "SWAP", fundingRate: "0.01", indexPx: "97", markPx: "100" })) });
      if (u.pathname.endsWith("/public/instruments")) return response(200, undefined, { data: u.searchParams.get("instType") === "SWAP" ? instruments : [] });
      if (u.pathname.endsWith("/market/tickers")) return response(200, undefined, { data: u.searchParams.get("instType") === "SWAP" ? [{ instId: usdt.instId }, { instId: "ETH-USD-SWAP", last: "100", vol24h: "-1", volCcy24h: "-2" }] : [] });
      return response(200, undefined, { data: [] });
    }) as typeof fetch;
    const rows = await fetchOkxCanonicalRates(undefined, { includeExtended: true });
    expect(rows[1]).toMatchObject({ indexPrice: 97, quoteVolume: 0 });
  });

  test("history uses the exact X contract ID", async () => {
    const urls: string[] = [];
    globalThis.fetch = mock(async (url) => {
      urls.push(String(url));
      return response(200, undefined, { data: [] });
    }) as typeof fetch;
    await fetchOkxFundingHistory("SOL-USD_UM_XPERP-310404");
    expect(new URL(urls[0]).searchParams.get("instId")).toBe("SOL-USD_UM_XPERP-310404");
  });
});

describe.serial("OKX funding history pagination", () => {
  test("covers an hourly window even when the current interval is 8h", async () => {
    const now = Date.now();
    const hour = 60 * 60 * 1000;
    const cutoff = now - 400 * hour;
    const pages = [
      Array.from({ length: 400 }, (_, index) => ({
        fundingTime: String(now - index * hour),
        realizedRate: String(index),
      })),
      [{ fundingTime: String(cutoff), realizedRate: "400" }],
    ];
    const urls: string[] = [];
    let calls = 0;
    globalThis.fetch = mock(async (url) => {
      urls.push(String(url));
      return response(200, undefined, { data: pages[calls++] });
    }) as typeof fetch;

    const history = await fetchOkxFundingHistory("BTC-USDT-SWAP", 8 * 60 * 60, undefined, 30, cutoff, true);

    expect(history).toHaveLength(401);
    expect(history[0].timestamp).toBe(cutoff);
    expect(history.at(-1)?.timestamp).toBe(now);
    expect(calls).toBe(2);
    expect(new URL(urls[1]).searchParams.get("after")).toBe(String(now - 399 * hour));
  });

  test("filters records older than the cutoff and stops at that boundary", async () => {
    const now = Date.now();
    const cutoff = now - 10 * 60 * 60 * 1000;
    let calls = 0;
    globalThis.fetch = mock(async () => {
      calls += 1;
      return response(200, undefined, {
        data: Array.from({ length: 400 }, (_, index) => ({
          fundingTime: String(now - index * 60 * 60 * 1000),
          fundingRate: "0.1",
        })),
      });
    }) as typeof fetch;

    const history = await fetchOkxFundingHistory("BTC-USDT-SWAP", undefined, undefined, 30, cutoff);

    expect(history).toHaveLength(11);
    expect(history.every((item) => item.timestamp >= cutoff)).toBe(true);
    expect(calls).toBe(1);
  });

  test("rejects missing and blank rates but retains an observed zero", async () => {
    const now = Date.now();
    globalThis.fetch = mock(async () => response(200, undefined, {
      data: [
        { fundingTime: String(now), fundingRate: "" },
        { fundingTime: String(now - 60 * 60 * 1000) },
        { fundingTime: String(now - 2 * 60 * 60 * 1000), fundingRate: "0" },
      ],
    })) as typeof fetch;

    await expect(fetchOkxFundingHistory(
      "BTC-USDT-SWAP",
      undefined,
      undefined,
      1,
      now - 3 * 60 * 60 * 1000,
    )).resolves.toEqual([
      { timestamp: now - 2 * 60 * 60 * 1000, fundingRate: 0 },
    ]);
  });

  test("deduplicates a repeated cursor boundary and honors abort", async () => {
    const now = Date.now();
    const page = Array.from({ length: 400 }, (_, index) => ({
      fundingTime: String(now - index * 60 * 60 * 1000),
      fundingRate: "0.1",
    }));
    let calls = 0;
    globalThis.fetch = mock(async () => {
      calls += 1;
      return response(200, undefined, { data: page });
    }) as typeof fetch;

    const history = await fetchOkxFundingHistory("BTC-USDT-SWAP", undefined, undefined, 30, now - 1_000 * 60 * 60 * 1000);
    expect(history).toHaveLength(400);
    expect(calls).toBe(2);

    const controller = new AbortController();
    const reason = new DOMException("cancelled", "AbortError");
    controller.abort(reason);
    await expect(fetchOkxFundingHistory("BTC-USDT-SWAP", undefined, controller.signal, 30, undefined, true)).rejects.toBe(reason);
  });

  test("fails closed on uncovered short pages but preserves partial non-strict history", async () => {
    const now = Date.now();
    globalThis.fetch = mock(async () => response(200, undefined, {
      data: [{ fundingTime: String(now), fundingRate: "0.1" }],
    })) as typeof fetch;

    await expect(fetchOkxFundingHistory("BTC-USDT-SWAP", undefined, undefined, 30, now - 30 * 24 * 60 * 60 * 1000, true))
      .resolves.toEqual([]);
    await expect(fetchOkxFundingHistory("BTC-USDT-SWAP", undefined, undefined, 30, now - 30 * 24 * 60 * 60 * 1000))
      .resolves.toEqual([{ timestamp: now, fundingRate: 0.1 }]);
  });

  test("canonical detail preserves a partial three-day history and latest settlement", async () => {
    const now = originalDateNow();
    Date.now = () => now;
    globalThis.fetch = mock(async (url) => {
      const text = String(url);
      if (text.includes("history-candles")) return response(200, undefined, { data: [] });
      if (text.includes("funding-rate-history")) {
        return response(200, undefined, {
          data: [
            { fundingTime: String(now + 1_000), fundingRate: "0.2" },
            { fundingTime: String(now - 3 * 24 * 60 * 60 * 1000), fundingRate: "0.1" },
          ],
        });
      }
      if (text.includes("public/funding-rate")) {
        return response(200, undefined, { data: [{ instId: "BTC-USDT-SWAP" }] });
      }
      return response(200, undefined, { data: [] });
    }) as typeof fetch;

    const detail = await fetchOkxCanonicalDetail("BTC-USDT-SWAP", "1d", 8 * 60 * 60, undefined, { asOf: now });
    expect(detail.fundingHistory).toEqual([{ timestamp: now - 3 * 24 * 60 * 60 * 1000, fundingRate: 0.1 }]);
    expect(detail.lastSettlementRate).toBe(0.1);
  });

  test("canonical detail uses OKX base and official quote candle volumes", async () => {
    const now = originalDateNow();
    Date.now = () => now;
    globalThis.fetch = mock(async (url) => {
      const text = String(url);
      if (text.includes("history-candles")) return response(200, undefined, {
        data: [
          [String(now - 60_000), "1", "2", "0.5", "1.5", "10", "25", "37.5", "1"],
          [String(now), "1", "2", "0.5", "1.5", "10", "25"],
        ],
      });
      if (text.includes("funding-rate-history")) return response(200, undefined, { data: [] });
      if (text.includes("public/funding-rate")) return response(200, undefined, { data: [{ instId: "BTC-USDT-SWAP" }] });
      return response(200, undefined, { data: [] });
    }) as typeof fetch;

    const detail = await fetchOkxCanonicalDetail("BTC-USDT-SWAP", "1d", undefined, undefined, { asOf: now });
    expect(detail.candles).toEqual([
      expect.objectContaining({ volume: "25", quoteVolume: "37.5" }),
      expect.objectContaining({ volume: "25" }),
    ]);
    expect(detail.candles[1].quoteVolume).toBeUndefined();
  });

  test("canonical detail degrades failed branches while retaining independent detail data", async () => {
    const now = originalDateNow();
    Date.now = () => now;
    const originalWarn = console.warn;
    console.warn = () => {};

    try {
      for (const failedBranch of ["history", "candles", "snapshot"] as const) {
        clearOkxFundingSnapshotCache();
        globalThis.fetch = mock(async (url) => {
          const text = String(url);
          if (text.includes("funding-rate-history")) {
            return failedBranch === "history"
              ? response(400)
              : response(200, undefined, { data: [{ fundingTime: String(now - 60_000), fundingRate: "0.1" }] });
          }
          if (text.includes("history-candles")) {
            return failedBranch === "candles"
              ? response(400)
              : response(200, undefined, { data: [[String(now), "1", "2", "0.5", "1.5", "10", "25"]] });
          }
          if (text.includes("public/funding-rate")) {
            return failedBranch === "snapshot"
              ? response(400)
              : response(200, undefined, {
                data: [{ instId: "BTC-USDT-SWAP", settState: "settled", settFundingRate: "0.25" }],
              });
          }
          throw new Error(`Unexpected OKX test URL: ${text}`);
        }) as typeof fetch;

        const detail = await fetchOkxCanonicalDetail("BTC-USDT-SWAP", "1d", undefined, undefined, { asOf: now });
        expect(detail.fundingHistory).toEqual(failedBranch === "history"
          ? []
          : [{ timestamp: now - 60_000, fundingRate: 0.1 }]);
        expect(detail.candles).toHaveLength(failedBranch === "candles" ? 0 : 1);
        expect(detail.lastSettlementRate).toBe(failedBranch === "history" ? 0.25 : 0.1);
      }
    } finally {
      console.warn = originalWarn;
    }
  });
});
