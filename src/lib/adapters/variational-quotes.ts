import type { OrderBookImpactDetail } from "../order-book-impact";
import type { VariationalMarketData, VariationalQuote } from "./variational-types";

export interface VariationalReferenceQuote {
  bidPrice: number;
  askPrice: number;
  mid: number;
  spread: number;
  updatedAtMs: number;
}

/** Same-size snapshot values; live references must also pass the freshness check. */
export function getVariationalQuoteMetrics(quote: VariationalQuote | undefined) {
  const bidPrice = quote?.bid, askPrice = quote?.ask;
  if (typeof bidPrice !== "number" || typeof askPrice !== "number" ||
      !Number.isFinite(bidPrice) || !Number.isFinite(askPrice) ||
      bidPrice <= 0 || askPrice <= 0 || bidPrice > askPrice) return null;
  const mid = bidPrice / 2 + askPrice / 2;
  const spread = (askPrice - bidPrice) / mid * 100;
  if (!Number.isFinite(mid) || mid <= 0 || !Number.isFinite(spread)) return null;
  return { bidPrice, askPrice, mid, spread };
}

/** Display-only RFQ reference, not an executable order book or BBO. */
export function getVariationalReferenceQuote(
  data: VariationalMarketData | undefined,
  size: VariationalQuote["size"],
  now = Date.now(),
): VariationalReferenceQuote | null {
  const updatedAtMs = data?.quotesUpdatedAt;
  if (typeof updatedAtMs !== "number" || !Number.isFinite(updatedAtMs) || updatedAtMs <= 0 ||
      !Number.isFinite(now) || now - updatedAtMs > 600_000 || updatedAtMs - now > 5_000 ||
      !Array.isArray(data?.quotes)) return null;
  const metrics = getVariationalQuoteMetrics(data.quotes.find((entry) => entry?.size === size));
  return metrics ? { ...metrics, updatedAtMs } : null;
}

/** Exact supported RFQ notionals only; no interpolation or executable-depth claim. */
export function getVariationalReferenceImpact(
  data: VariationalMarketData | undefined,
  notional: number,
  now = Date.now(),
): (OrderBookImpactDetail & { updatedAtMs: number }) | null {
  const size = notional === 1000 ? "size_1k" : notional === 100000 ? "size_100k" : null;
  if (!size) return null;
  const base = getVariationalReferenceQuote(data, "base", now);
  const quote = getVariationalReferenceQuote(data, size, now);
  if (!base || !quote) return null;
  const buyImpactSpread = (quote.askPrice - base.mid) / base.mid * 100;
  const sellImpactSpread = (base.mid - quote.bidPrice) / base.mid * 100;
  if (!Number.isFinite(buyImpactSpread) || !Number.isFinite(sellImpactSpread)) return null;
  return { ...quote, bboMid: base.mid, buyImpactSpread, sellImpactSpread };
}
