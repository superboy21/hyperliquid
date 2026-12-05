import { expect, mock, test } from "bun:test";
import { NextRequest } from "next/server";
mock.module("server-only", () => ({}));
const { handleSpotRequest, clearSpotCaches } = await import("./route");

test("Kraken success and semantic errors are passed through without caching errors", async () => {
  clearSpotCaches();
  let calls = 0;
  const request = () => new NextRequest("http://localhost/api/spot/kraken?action=list");
  const fetcher = async () => Response.json(++calls === 1 ? { error: ["bad"] } : { error: [], result: { "BTC/USD": {} } });
  expect(await (await handleSpotRequest(request(), "kraken", fetcher)).json()).toEqual({ error: ["bad"] });
  expect(await (await handleSpotRequest(request(), "kraken", fetcher)).json()).toEqual({ error: [], result: { "BTC/USD": {} } });
  expect(calls).toBe(2);
});
