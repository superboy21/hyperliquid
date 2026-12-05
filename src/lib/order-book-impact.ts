import type { SpotExchangeName } from "./spot-search";

export interface NormalizedBookLevel { price: number; quantity: number }
export interface NormalizedOrderBook { bids: NormalizedBookLevel[]; asks: NormalizedBookLevel[] }
export type BookSide = "bid" | "ask";
export type OrderBookImpactResult = number | "insufficient" | null;
export type ImpactDepthMode = "standard" | "max";

export interface OrderBookImpactDetail {
  /** 冲击买价 (bid VWAP): 价格 at which selling base for the quote notional executes */
  bidPrice: number;
  /** 冲击卖价 (ask VWAP): 价格 at which acquiring base for the quote notional executes */
  askPrice: number;
  /** 冲击中间价 mid = (bidPrice + askPrice) / 2 */
  mid: number;
  /** BBO 中间价 = (bestBid + bestAsk) / 2 */
  bboMid: number;
  /** total impact spread % = (askPrice - bidPrice) / mid * 100 */
  spread: number;
  /** buy impact spread % = (askPrice - bboMid) / bboMid * 100 */
  buyImpactSpread: number;
  /** sell impact spread % = (bboMid - bidPrice) / bboMid * 100 */
  sellImpactSpread: number;
}
export type OrderBookImpactDetailResult = OrderBookImpactDetail | "insufficient" | null;

export const STANDARD_SPOT_IMPACT_DEPTH_LIMITS = {
  Hyperliquid: 20,
  "Gate.io": 100,
  Binance: 100,
  OKX: 100,
  Lighter: 100,
  Bitget: 100,
  // V5 spot orderbook accepts exactly 1/50/200 levels.
  Bybit: 50,
  Kraken: 100,
  Aster: 100,
} as const;

export const MAX_SPOT_IMPACT_DEPTH_LIMITS = {
  Hyperliquid: 20,
  "Gate.io": 100,
  Binance: 5000,
  OKX: 5000,
  Lighter: 250,
  Bitget: 150,
  Bybit: 200,
  Kraken: 500,
  Aster: 1000,
} as const;

export const STANDARD_PERP_IMPACT_DEPTH_LIMITS = {
  Hyperliquid: 20,
  "Gate.io": 100,
  Binance: 100,
  OKX: 100,
  Lighter: 100,
  Bitget: 100,
  // V5 linear orderbook accepts exactly 1/25/100/500 levels; mirrors the Bybit adapter.
  Bybit: 100,
  Kraken: 100,
  Aster: 100,
} as const;

export const MAX_PERP_IMPACT_DEPTH_LIMITS = {
  Hyperliquid: 20,
  "Gate.io": 100,
  Binance: 1000,
  OKX: 5000,
  Lighter: 250,
  Bitget: 1000,
  Bybit: 500,
  Kraken: 500,
  Aster: 1000,
} as const;

/** Compatibility alias for the original standard perpetual policy. */
export const PERP_IMPACT_DEPTH_LIMITS = STANDARD_PERP_IMPACT_DEPTH_LIMITS;

type ImpactExchangeName = keyof typeof STANDARD_PERP_IMPACT_DEPTH_LIMITS;

export function resolveSpotImpactDepth(exchange: ImpactExchangeName, mode: ImpactDepthMode = "standard"): number {
  return mode === "max" ? MAX_SPOT_IMPACT_DEPTH_LIMITS[exchange] : STANDARD_SPOT_IMPACT_DEPTH_LIMITS[exchange];
}

export function resolvePerpImpactDepth(exchange: ImpactExchangeName, mode: ImpactDepthMode = "standard"): number {
  return mode === "max" ? MAX_PERP_IMPACT_DEPTH_LIMITS[exchange] : STANDARD_PERP_IMPACT_DEPTH_LIMITS[exchange];
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** REST Depth is requested for one exact pair; Kraken can return a different key alias. */
export function readKrakenSpotBook(payload: unknown): Record<string, unknown> | null {
  const root = object(payload);
  if (!Array.isArray(root?.error) || root.error.length !== 0) return null;
  const entries = Object.values(object(root.result) ?? {});
  return entries.length === 1 ? object(entries[0]) : null;
}

export function readKrakenPerpBook(payload: unknown): Record<string, unknown> | null {
  const root = object(payload);
  return root?.result === "success" ? object(root.orderBook) : null;
}

export function normalizeBookLevels(levels: unknown, side: BookSide): NormalizedBookLevel[] {
  if (!Array.isArray(levels)) return [];
  const parsed = levels.flatMap((value): NormalizedBookLevel[] => {
    const row = object(value);
    const price = Number(Array.isArray(value) ? value[0] : row?.price ?? row?.px ?? row?.p);
    const quantity = Number(Array.isArray(value) ? value[1] : row?.remaining_base_amount ?? row?.quantity ?? row?.qty ?? row?.size ?? row?.sz ?? row?.s);
    return Number.isFinite(price) && Number.isFinite(quantity) && price > 0 && quantity > 0 ? [{ price, quantity }] : [];
  });
  return parsed.sort((a, b) => side === "bid" ? b.price - a.price : a.price - b.price);
}

export function normalizeSpotOrderBook(exchange: SpotExchangeName, payload: unknown): NormalizedOrderBook | null {
  const root = object(payload);
  if (!root) return null;
  let bids: unknown = root.bids;
  let asks: unknown = root.asks;
  if (exchange === "Kraken") {
    const book = readKrakenSpotBook(root); bids = book?.bids; asks = book?.asks;
  }
  if (exchange === "Hyperliquid" && Array.isArray(root.levels)) [bids, asks] = root.levels;
  if (exchange === "OKX" && Array.isArray(root.data)) {
    const book = object(root.data[0]); bids = book?.bids; asks = book?.asks;
  }
  if (exchange === "Bitget" && root.data) {
    const book = object(root.data); bids = book?.bids; asks = book?.asks;
  }
  if (exchange === "Bybit" && root.result) {
    // V5 envelope: { retCode, result: { b: [[price, qty]...desc], a: [[price, qty]...asc] } }
    const book = object(root.result); bids = book?.b; asks = book?.a;
  }
  if (!Array.isArray(bids) || !Array.isArray(asks)) return null;
  return { bids: normalizeBookLevels(bids, "bid"), asks: normalizeBookLevels(asks, "ask") };
}

/** VWAP for selling base on bids or acquiring base on asks for a quote-notional target. */
export function computeQuoteNotionalVwap(
  levels: readonly NormalizedBookLevel[],
  quoteNotional: number,
): OrderBookImpactResult {
  if (!Number.isFinite(quoteNotional) || quoteNotional <= 0) return null;
  let quote = 0;
  let base = 0;
  for (const level of levels) {
    if (!(level.price > 0 && level.quantity > 0)) continue;
    const availableQuote = level.price * level.quantity;
    const consumedQuote = Math.min(availableQuote, quoteNotional - quote);
    quote += consumedQuote;
    base += consumedQuote / level.price;
    if (quote >= quoteNotional) return quoteNotional / base;
  }
  return "insufficient";
}

export const computeSpotVwap = computeQuoteNotionalVwap;

export function computeOrderBookImpactDetail(
  book: NormalizedOrderBook,
  quoteNotional: number,
): OrderBookImpactDetailResult {
  // Every caller gets best-to-worst execution regardless of transport order.
  // Sorting copies is intentional: cached/normalized source books stay untouched.
  const bids = [...book.bids].sort((a, b) => b.price - a.price);
  const asks = [...book.asks].sort((a, b) => a.price - b.price);
  const bid = computeQuoteNotionalVwap(bids, quoteNotional);
  const ask = computeQuoteNotionalVwap(asks, quoteNotional);
  if (bid === null || ask === null) return null;
  if (bid === "insufficient" || ask === "insufficient") return "insufficient";
  const mid = (bid + ask) / 2;
  if (mid <= 0) return null;
  const bestBid = bids.length > 0 ? bids[0].price : null;
  const bestAsk = asks.length > 0 ? asks[0].price : null;
  const bboMid = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null;
  if (bboMid === null || bboMid <= 0) return null;
  return {
    bidPrice: bid,
    askPrice: ask,
    mid,
    bboMid,
    spread: ((ask - bid) / mid) * 100,
    buyImpactSpread: ((ask - bboMid) / bboMid) * 100,
    sellImpactSpread: ((bboMid - bid) / bboMid) * 100,
  };
}

export function computeOrderBookImpactSpread(
  book: NormalizedOrderBook,
  quoteNotional: number,
): OrderBookImpactResult {
  const detail = computeOrderBookImpactDetail(book, quoteNotional);
  if (detail === null || detail === "insufficient") return detail;
  return detail.spread;
}
