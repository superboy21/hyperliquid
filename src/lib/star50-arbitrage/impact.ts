import { computeOrderBookImpactDetail, normalizeBookLevels, type NormalizedOrderBook } from "../order-book-impact";
import type { Star50Impact, Star50ImpactResult } from "./types";

export const DEFAULT_NOTIONAL = 3000;
export const MAX_NOTIONAL = 1_000_000;
const TIMEOUT_MS = 5000;
const MAX_AGE_MS = 90_000;
const CACHE_MS = 5000;

type Source = "spot" | "binance" | "bitget" | "okx" | "gate" | "hyperliquid";
const markets: { source: Source; key: string; url: string; post?: object }[] = [
  { source: "spot", key: "bitget:RKSTRUSDT", url: "https://api.bitget.com/api/v3/market/orderbook?category=SPOT&symbol=RKSTRUSDT&limit=50" },
  { source: "binance", key: "binance:KSTRUSDT", url: "https://fapi.binance.com/fapi/v1/depth?symbol=KSTRUSDT&limit=100" },
  { source: "bitget", key: "bitget:KSTRUSDT", url: "https://api.bitget.com/api/v3/market/orderbook?category=USDT-FUTURES&symbol=KSTRUSDT&limit=100" },
  { source: "okx", key: "okx:KSTR-USDT-SWAP", url: "https://www.okx.com/api/v5/market/books?instId=KSTR-USDT-SWAP&sz=100" },
  { source: "gate", key: "gate:KSTR_USDT", url: "https://api.gateio.ws/api/v4/futures/usdt/order_book?contract=KSTR_USDT&limit=100&with_id=true" },
  { source: "hyperliquid", key: "hyperliquid:xyz:KSTR", url: "https://api.hyperliquid.xyz/info", post: { type: "l2Book", coin: "xyz:KSTR" } },
];

// Fixed, independently verified KSTR linear contract sizes: OKX ctVal=1 KSTR,
// Gate quanto_multiplier=0.1 KSTR. These defaults apply ONLY to the exact
// instruments above; re-verify if either venue changes its contract specification.
const multiplier: Partial<Record<Source, number>> = { okx: 1, gate: 0.1 };

export function parseImpactBook(source: Source, payload: unknown, now = Date.now()): NormalizedOrderBook | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  // Payloads here are deliberately scoped to the six fixed public endpoints.
  const root = payload as Record<string, any>;
  let bids: unknown, asks: unknown, time: unknown;
  switch (source) {
    case "spot":
    case "bitget":
      if (root.code !== "00000" || !root.data || (root.data.symbol !== undefined && root.data.symbol !== (source === "spot" ? "RKSTRUSDT" : "KSTRUSDT"))) return null;
      bids = root.data.b; asks = root.data.a; time = root.data.ts; break;
    case "binance":
      if (root.symbol !== undefined && root.symbol !== "KSTRUSDT") return null;
      bids = root.bids; asks = root.asks; time = root.E; break;
    case "okx": {
      const row = root.data?.[0];
      if (root.code !== "0" || !row || (row.instId !== undefined && row.instId !== "KSTR-USDT-SWAP")) return null;
      bids = row.bids; asks = row.asks; time = row.ts; break;
    }
    case "gate":
      if (root.contract !== undefined && root.contract !== "KSTR_USDT") return null;
      bids = root.bids; asks = root.asks;
      time = (root.update ?? root.current) === undefined ? undefined : Number(root.update ?? root.current) * 1000; break;
    case "hyperliquid":
      if (root.coin !== "xyz:KSTR" || !Array.isArray(root.levels)) return null;
      [bids, asks] = root.levels; time = root.time; break;
  }
  if (time !== undefined && time !== null) {
    const at = Number(time);
    if (!Number.isFinite(at) || at < 100_000_000_000 || now - at > MAX_AGE_MS || at - now > 10_000) return null;
  }
  if (!Array.isArray(bids) || !Array.isArray(asks)) return null;
  const b = normalizeBookLevels(bids, "bid"), a = normalizeBookLevels(asks, "ask");
  // Do not silently turn malformed levels into apparently executable liquidity.
  if (b.length !== bids.length || a.length !== asks.length) return null;
  const factor = multiplier[source] ?? 1;
  for (const level of [...b, ...a]) {
    level.quantity *= factor;
    if (!Number.isFinite(level.quantity) || !Number.isFinite(level.price * level.quantity)) return null;
  }
  if (b.length && a.length && b[0].price > a[0].price) return null;
  return { bids: b, asks: a };
}

export function impactFromBook(book: NormalizedOrderBook | null, notional: number): Star50ImpactResult {
  if (!book) return null;
  const result = computeOrderBookImpactDetail(book, notional);
  if (result === null || result === "insufficient") return result;
  return Number.isFinite(result.spread) && Number.isFinite(result.bidPrice) && Number.isFinite(result.askPrice)
    ? { spreadPct: result.spread, bidPrice: result.bidPrice, askPrice: result.askPrice } : null;
}

const cache = new Map<Source, { book: NormalizedOrderBook; expires: number }>();
const pending = new Map<Source, Promise<NormalizedOrderBook | null>>();
async function getBook(market: typeof markets[number]): Promise<NormalizedOrderBook | null> {
  const hit = cache.get(market.source);
  if (hit && hit.expires > Date.now()) return hit.book;
  const active = pending.get(market.source);
  if (active) return active;
  const promise = (async () => {
    try {
      const response = await fetch(market.url, {
        cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(market.post ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(market.post) } : {}),
      });
      if (!response.ok) return null;
      const book = parseImpactBook(market.source, await response.json());
      if (book) cache.set(market.source, { book, expires: Date.now() + CACHE_MS });
      return book;
    } catch { return null; }
  })();
  pending.set(market.source, promise);
  try { return await promise; } finally { pending.delete(market.source); }
}

export async function loadStar50Impact(notional: number): Promise<Star50Impact> {
  const books = await Promise.all(markets.map(getBook));
  return Object.fromEntries(markets.map((market, index) => [market.key, impactFromBook(books[index], notional)]));
}
