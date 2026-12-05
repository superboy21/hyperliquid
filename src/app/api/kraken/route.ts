import { NextRequest, NextResponse } from "next/server";
import { proxyFetch } from "@/lib/utils/proxy";
import { InflightJsonCache } from "@/lib/utils/inflight-json-cache";
import { proxyFailureResponse, retryAfterHeaders } from "@/lib/utils/proxy-error";

const cache = new InflightJsonCache({ maxEntries: 128, now: Date.now });
const specs: Record<string, string[]> = {
  instruments: [], tickers: [], orderbook: ["symbol"],
  "funding-history": ["symbol"], candles: ["symbol", "resolution", "count", "from", "to"],
};
class UpstreamError extends Error {
  constructor(readonly status: number, readonly headers: Headers) { super("Kraken upstream error"); }
}
function validEnvelope(action: string, value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const body = value as Record<string, unknown>;
  const object = (item: unknown): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item);
  const finite = (item: unknown) => (typeof item === "number" || (typeof item === "string" && item.trim() !== "")) && Number.isFinite(Number(item));
  if (action === "candles") return Array.isArray(body.candles) && body.candles.every((c: unknown) => object(c) && ["time", "open", "high", "low", "close", "volume"].every((key) => finite(c[key])));
  if (body.result !== "success") return false;
  if (action === "instruments") return Array.isArray(body.instruments) && body.instruments.every((item: unknown) => object(item) && typeof item.symbol === "string");
  if (action === "tickers") return Array.isArray(body.tickers) && body.tickers.every((item: unknown) => object(item) && typeof item.symbol === "string");
  if (action === "funding-history") return Array.isArray(body.rates) && body.rates.every((item: unknown) => object(item) && typeof item.timestamp === "string" && Number.isFinite(Date.parse(item.timestamp)) && finite(item.relativeFundingRate));
  if (action === "orderbook") {
    const book = body.orderBook;
    return !!book && typeof book === "object" && !Array.isArray(book)
      && Array.isArray((book as Record<string, unknown>).bids)
      && Array.isArray((book as Record<string, unknown>).asks)
      && ["bids", "asks"].every((side) => ((book as Record<string, unknown>)[side] as unknown[]).every((level) => Array.isArray(level) && level.length >= 2 && finite(level[0]) && finite(level[1])));
  }
  return false;
}

export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const action = p.get("action") ?? "";
  if (!Object.hasOwn(specs, action)) return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  const keys = specs[action];
  for (const key of p.keys()) {
    if ((key !== "action" && !keys.includes(key)) || p.getAll(key).length !== 1)
      return NextResponse.json({ error: "Invalid parameter" }, { status: 400 });
  }
  const symbol = p.get("symbol");
  if (keys.includes("symbol") && (!symbol || !/^PF_[A-Z0-9]{1,32}USD$/.test(symbol)))
    return NextResponse.json({ error: "Invalid symbol" }, { status: 400 });
  const resolution = p.get("resolution");
  if (action === "candles" && (!resolution || !["1m", "5m", "1h", "4h", "1d"].includes(resolution)))
    return NextResponse.json({ error: "Invalid resolution" }, { status: 400 });
  for (const key of ["count", "from", "to"]) {
    const value = p.get(key);
    if (value !== null && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > (key === "count" ? 5000 : 9999999999)))
      return NextResponse.json({ error: "Invalid range" }, { status: 400 });
  }
  if (p.has("from") && p.has("to") && Number(p.get("from")) > Number(p.get("to")))
    return NextResponse.json({ error: "Invalid range" }, { status: 400 });
  const url = action === "candles"
    ? new URL(`https://futures.kraken.com/api/charts/v1/trade/${symbol}/${resolution}`)
    : new URL(`https://futures.kraken.com/derivatives/api/v3/${action === "funding-history" ? "historical-funding-rates" : action}`);
  for (const key of keys) if (p.has(key) && (action !== "candles" || !["symbol", "resolution"].includes(key))) url.searchParams.set(key, p.get(key)!);
  try {
    const ttl = action === "instruments" ? 300_000 : action === "funding-history" ? 60_000 : action === "candles" ? 30_000 : 0;
    const data = await cache.getOrLoad(url.toString(), ttl, async () => {
      // The shared cache owns this request; an individual waiter must never abort it.
      const owner = new AbortController();
      const response = await proxyFetch(url, { timeout: 10_000, signal: owner.signal });
      if (!response.ok) throw new UpstreamError(response.status, retryAfterHeaders(response));
      const body = await response.json();
      if (!validEnvelope(action, body)) throw new Error("Invalid Kraken response");
      return body;
    }, request.signal);
    if (request.signal.aborted) return proxyFailureResponse(request.signal);
    return NextResponse.json(data);
  } catch (error) {
    if (request.signal.aborted) return proxyFailureResponse(request.signal);
    if (error instanceof UpstreamError) {
      const status = error.status >= 400 && error.status < 500 ? error.status : 502;
      return NextResponse.json({ error: "Kraken upstream unavailable" }, { status, headers: error.headers });
    }
    return proxyFailureResponse(request.signal, error);
  }
}
