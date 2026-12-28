import { describe, expect, mock, spyOn, test } from "bun:test";
import { NextRequest } from "next/server";
import * as proxy from "@/lib/utils/proxy";
mock.module("server-only", () => ({}));
const { GET } = await import("./route");

const request = (query = "") => new NextRequest(`http://localhost/api/omni-tape${query}`);

async function withFetch(
  handler: (url: string, init: RequestInit | undefined) => Response | Promise<Response>,
  run: (calls: { url: string; init: RequestInit | undefined }[]) => Promise<void>,
) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchSpy = spyOn(proxy, "proxyFetch").mockImplementation(async (input, init) => {
    const url = input.toString();
    calls.push({ url, init });
    return handler(url, init);
  });
  try {
    await run(calls);
  } finally {
    fetchSpy.mockRestore();
  }
}

describe("Omni Tape route", () => {
  test("rejects invalid or extra parameters without fetching", async () => {
    await withFetch(() => new Response(""), async (calls) => {
      for (const q of ["?symbol=", "?symbol=btc-PERP", "?symbol=BTC%2FPERP", "?symbol=BTC-PERP&symbol=BTC-PERP", "?url=https://evil.test", "?symbol=BTC-PERP&x=1"]) {
        expect((await GET(request(q))).status).toBe(400);
      }
      expect(calls).toHaveLength(0);
    });
  });
  test("fetches and compacts the fixed summary", async () => {
    const t = Math.floor(Date.now() / 1000) - 1;
    await withFetch(() => Response.json({ t, markets: [{ tk: "BTC-PERP", type: "perp", cls: "crypto", d24: { mark: 0.1 } }] }), async (calls) => {
      const result = await GET(request());
      expect(await result.json()).toEqual({ "BTC-PERP": { sampledAt: t * 1000, change24h: 10, category: "加密货币" } });
      expect(calls[0].url).toBe("https://raw.githubusercontent.com/bars26/omni-tape/data/latest.json");
      expect(calls[0].init?.redirect).toBe("error");
      expect(calls[0].init?.signal).toBeInstanceOf(AbortSignal);
      expect(result.headers.get("cache-control")).toContain("s-maxage=60");
    });
  });
  test("returns CSV unmodified and sanitizes the native ticker", async () => {
    await withFetch(() => new Response("t,mark\n1,2\n"), async (calls) => {
      const result = await GET(request("?symbol=BRK.B-PERP"));
      expect(await result.text()).toBe("t,mark\n1,2\n");
      expect(calls[0].url).toBe("https://raw.githubusercontent.com/bars26/omni-tape/data/m/BRK_B-PERP.csv");
      expect(result.headers.get("content-type")).toContain("text/csv");
    });
  });
  test("rejects empty or malformed summaries without caching", async () => {
    const t = Math.floor(Date.now() / 1000) - 1;
    for (const body of ["", "not json", "{}", JSON.stringify({ t, markets: [] }), JSON.stringify({ t, markets: [{ tk: "bad" }] })]) {
      await withFetch(() => new Response(body), async () => {
        const result = await GET(request());
        expect(result.status).toBe(502);
        expect(result.headers.get("cache-control")).toBeNull();
      });
    }
  });
  test("rejects empty, oversized, malformed and HTML CSV responses without caching", async () => {
    for (const response of [new Response(""), new Response("t,mark\n1,2\n" + "0".repeat(2 ** 21)), new Response("not csv"),
      new Response("<!DOCTYPE html><html>oops</html>"), new Response("t,mark\n1,2\n", { headers: { "content-type": "text/html" } })]) {
      await withFetch(() => response.clone(), async () => {
        const result = await GET(request("?symbol=BTC-PERP"));
        expect(result.status).toBe(502);
        expect(result.headers.get("cache-control")).toBeNull();
      });
    }
  });
  test("cancelling after headers also stops the upstream body", async () => {
    const controller = new AbortController();
    let cancelled = false;
    await withFetch(() => new Response(new ReadableStream({
      pull() { setTimeout(() => controller.abort(), 0); },
      cancel() { cancelled = true; },
    })), async () => {
      const result = await GET(new NextRequest("http://localhost/api/omni-tape", { signal: controller.signal }));
      expect(result.status).toBe(499);
      expect(cancelled).toBe(true);
    });
  });
  test("never caches upstream failures and maps timeout", async () => {
    await withFetch(() => new Response("", { status: 503 }), async () => {
      const result = await GET(request());
      expect(result.status).toBe(502);
      expect(result.headers.get("cache-control")).toBeNull();
    });
    await withFetch(() => { throw new DOMException("timeout", "TimeoutError"); }, async () => {
      const result = await GET(request());
      expect(result.status).toBe(504);
      expect(result.headers.get("cache-control")).toBeNull();
    });
  });
});
