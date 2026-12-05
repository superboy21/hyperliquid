import { describe, expect, test, mock } from "bun:test";
import { NextRequest } from "next/server";
mock.module("server-only", () => ({}));
const calls: string[] = [];
let override: Response | Error | undefined;
let wait: Promise<void> | undefined;
let ownerSignal: AbortSignal | null | undefined;
mock.module("@/lib/utils/proxy", () => ({ proxyFetch: async (url: URL, init: RequestInit) => {
  calls.push(url.toString());
  ownerSignal = init.signal;
  if (wait) await wait;
  if (override instanceof Error) throw override;
  if (override) return override.clone();
  return Response.json(url.pathname.includes("/charts/") ? { candles: [] } : { result: "success", orderBook: { bids: [], asks: [] } });
} }));
const { GET } = await import("./route");

describe("Kraken proxy validation", () => {
  test.each([
    "action=bad",
    "action=orderbook&symbol=../../foo",
    "action=orderbook&symbol=PF_XBTUSD&symbol=PF_ETHUSD",
    "action=tickers&url=https://evil.test",
    "action=candles&symbol=PF_XBTUSD&resolution=1w",
    "action=candles&symbol=PF_XBTUSD&resolution=1h&count=5001",
    "action=candles&symbol=PF_XBTUSD&resolution=1h&from=10&to=1",
  ])("rejects %s", async (query) => {
    const result = await GET(new NextRequest(`http://localhost/api/kraken?${query}`));
    expect(result.status).toBe(400);
  });
  test("routes raw order book and charts to fixed upstream paths", async () => {
    const book = await GET(new NextRequest("http://localhost/api/kraken?action=orderbook&symbol=PF_XBTUSD"));
    expect(await book.json()).toMatchObject({ result: "success", orderBook: { bids: [], asks: [] } });
    expect(calls.at(-1)).toBe("https://futures.kraken.com/derivatives/api/v3/orderbook?symbol=PF_XBTUSD");
    await GET(new NextRequest("http://localhost/api/kraken?action=candles&symbol=PF_XBTUSD&resolution=1h&count=2&from=1&to=2"));
    expect(calls.at(-1)).toBe("https://futures.kraken.com/api/charts/v1/trade/PF_XBTUSD/1h?count=2&from=1&to=2");
  });
  test("rejects malformed success without caching it", async () => {
    const req = () => new NextRequest("http://localhost/api/kraken?action=funding-history&symbol=PF_TESTUSD");
    override = Response.json({ result: "success", rates: [null] });
    expect((await GET(req())).status).toBe(502);
    override = Response.json({ result: "success", rates: [] });
    expect((await GET(req())).status).toBe(200);
    override = undefined;
  });
  test("maps timeout and upstream rate limiting", async () => {
    override = new DOMException("timeout", "TimeoutError");
    expect((await GET(new NextRequest("http://localhost/api/kraken?action=tickers"))).status).toBe(504);
    override = new Response("", { status: 429, headers: { "Retry-After": "120" } });
    const result = await GET(new NextRequest("http://localhost/api/kraken?action=tickers"));
    expect(result.status).toBe(429);
    expect(result.headers.get("Retry-After")).toBe("60");
    override = undefined;
  });
  test("coalesces callers without letting one cancellation abort the shared owner", async () => {
    let release!: () => void;
    wait = new Promise<void>((resolve) => { release = resolve; });
    override = Response.json({ result: "success", tickers: [] });
    const start = calls.length;
    const controller = new AbortController();
    const first = GET(new NextRequest("http://localhost/api/kraken?action=tickers", { signal: controller.signal }));
    const second = GET(new NextRequest("http://localhost/api/kraken?action=tickers"));
    await Promise.resolve();
    controller.abort();
    expect((await first).status).toBe(499);
    expect(ownerSignal?.aborted).toBe(false);
    release();
    expect((await second).status).toBe(200);
    expect(calls.length - start).toBe(1);
    wait = undefined;
    override = undefined;
  });
});
