import { describe, expect, mock, test } from "bun:test";
import { NextRequest } from "next/server";
mock.module("server-only", () => ({}));
let upstream: URL | undefined;
mock.module("@/lib/utils/proxy", () => ({
  proxyFetch: async (url: URL) => { upstream = url; return Response.json([]); },
}));
const { GET } = await import("./route");

describe("COIN-M proxy validation", () => {
  test("pins the official host for permitted premium klines", async () => {
    const response = await GET(new NextRequest("http://localhost/api/binance-coinm?endpoint=premiumIndexKlines&symbol=BTCUSD_PERP&interval=1h&limit=30"));
    expect(response.status).toBe(200);
    expect(upstream?.toString()).toBe("https://dapi.binance.com/dapi/v1/premiumIndexKlines?symbol=BTCUSD_PERP&interval=1h&limit=30");
  });
  for (const query of [
    "endpoint=../depth&symbol=BTCUSD_PERP",
    "endpoint=depth&symbol=BTCUSD_PERP&url=https://example.com",
    "endpoint=depth&symbol=BTCUSD_PERP&symbol=ETHUSD_PERP",
    "endpoint=depth&symbol=BTCUSDT",
    "endpoint=depth&symbol=BTCUSD_PERP&limit=999",
    "endpoint=rpiDepth&symbol=BTCUSD_PERP",
    "endpoint=klines&symbol=BTCUSD_PERP&interval=1s",
    "endpoint=fundingRate&symbol=BTCUSD_PERP&startTime=200&endTime=100",
  ]) {
    test(`rejects ${query}`, async () => {
      const response = await GET(new NextRequest(`http://localhost/api/binance-coinm?${query}`));
      expect(response.status).toBe(400);
    });
  }
});
