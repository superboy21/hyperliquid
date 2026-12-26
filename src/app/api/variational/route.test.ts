import { describe, expect, mock, test } from "bun:test";
import { NextRequest } from "next/server";

mock.module("server-only", () => ({}));
const calls: string[] = [];
let upstream = Response.json({ listings: [1] });
mock.module("@/lib/utils/proxy", () => ({
  proxyFetch: async (url: URL) => {
    calls.push(url.toString());
    return upstream.clone();
  },
}));
const { GET } = await import("./route");

describe("Variational proxy", () => {
  test.each(["", "action=other", "action=stats&action=stats", "action=stats&url=https://evil.test", "action=stats&key=secret"])(
    "rejects non-whitelisted query %s", async (query) => {
      const before = calls.length;
      const result = await GET(new NextRequest(`http://localhost/api/variational?${query}`));
      expect(result.status).toBe(400);
      expect(calls.length).toBe(before);
    },
  );
  test("uses only the official fixed endpoint", async () => {
    const result = await GET(new NextRequest("http://localhost/api/variational?action=stats"));
    expect(result.status).toBe(200);
    expect(calls.at(-1)).toBe("https://omni-client-api.prod.ap-northeast-1.variational.io/metadata/v2/stats");
  });
  test("safely exposes upstream retry delay", async () => {
    upstream = Response.json({ retry_after_seconds: 120.3 }, { status: 429 });
    const result = await GET(new NextRequest("http://localhost/api/variational?action=stats"));
    expect(result.status).toBe(429);
    expect(result.headers.get("Retry-After")).toBe("60");
  });
});
