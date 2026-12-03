// ==================== STAR 50 client-side Binance lane ====================
// The deployment host's egress IP is rejected by Binance (HTTP 451), but
// Binance allows cross-origin browser requests. /search already relies on this
// by fetching Binance direct-first from the browser. The STAR 50 snapshot is
// assembled on the server, so Binance's book, USDC/USDT bridge and statistics
// are fetched from the browser instead and merged into the server snapshot.
//
// This module is pure/browser-safe: it deliberately does not import the server
// scraping providers (MoneyDJ/Tencent/Yahoo).

import { binanceFetch } from "../adapters/binance";
import { spotFetch } from "../spot-fetch";
import type { BookQuote, Comparison, Quote, QuoteStatus, Star50MarketMetrics, Star50Snapshot } from "./types";
import { loadBinanceStar50Metrics, type MetricFetch } from "./metrics";

/** Order-book snapshots are stamped at request time; older means a stuck feed. */
const BOOK_AGE = 90_000;
const CLOCK_TOLERANCE = 15_000;

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function book(bid: unknown, ask: unknown, at: number): BookQuote | null {
  const b = positive(bid) ? bid : null, a = positive(ask) ? ask : null;
  if (b === null || a === null || b > a || !Number.isFinite(at)) return null;
  return { bid: b, ask: a, price: b / 2 + a / 2, at };
}

/** Binance spot depth has no event time; the HTTP `Date` header is the source stamp. */
export function parseUsdcUsdtDepth(payload: unknown, at: number): BookQuote | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const root = payload as { bids?: unknown; asks?: unknown };
  if (!Array.isArray(root.bids) || !Array.isArray(root.asks)) return null;
  const bid = (root.bids[0] as unknown[] | undefined)?.[0];
  const ask = (root.asks[0] as unknown[] | undefined)?.[0];
  return book(Number(bid), Number(ask), at);
}

export function parseBinanceBookTicker(payload: unknown): BookQuote | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const row = payload as { symbol?: string; bidPrice?: string; askPrice?: string; time?: number };
  if (row.symbol !== "KSTRUSDT") return null;
  return book(Number(row.bidPrice), Number(row.askPrice), Number(row.time));
}

function fresh(quote: Quote, now: number): boolean {
  return now - quote.at <= BOOK_AGE && quote.at <= now + CLOCK_TOLERANCE;
}

function percent(value: number, baseline: number): number | null {
  const result = (value / baseline - 1) * 100;
  return Number.isFinite(result) ? result : null;
}

export interface ClientBinanceUpdate {
  /** Binance spot USDC/USDT top of book, null when unavailable. */
  usdcUsdt: BookQuote | null;
  /** Binance KSTRUSDT perpetual top of book, null when unavailable. */
  book: BookQuote | null;
  metrics: Star50MarketMetrics;
}

function withConversion(comparison: Comparison, usdPerUsdt: number | null, nav: number | null, now: number): Comparison {
  const quote = comparison.quote;
  if (!quote || comparison.status === "unavailable") return comparison;
  const rate = comparison.quoteCurrency === "USDC" ? 1 : usdPerUsdt;
  const usdPrice = rate !== null && rate > 0 ? quote.price * rate : null;
  const premiumPct = usdPrice !== null && nav !== null && nav > 0 && comparison.status === "current"
    ? percent(usdPrice, nav) : null;
  return { ...comparison, usdPrice, premiumPct };
}

/**
 * Merge browser-fetched Binance data into a server snapshot.
 *
 * The server snapshot may be missing the Binance perp book and the USDC/USDT
 * bridge (both 451 at the host). When the browser supplies them, the bridge is
 * used to restore USD conversions and NAV premiums for every USDT-quoted row.
 */
export function mergeClientBinance(snapshot: Star50Snapshot, update: ClientBinanceUpdate, now: number): Star50Snapshot {
  const serverBridge = snapshot.usdcUsdt && fresh(snapshot.usdcUsdt, now) ? snapshot.usdcUsdt : null;
  const clientBridge = update.usdcUsdt && fresh(update.usdcUsdt, now) ? update.usdcUsdt : null;
  const usdcUsdt = serverBridge ?? clientBridge;
  const usdPerUsdt = usdcUsdt ? 1 / usdcUsdt.price : snapshot.usdPerUsdt;
  const nav = snapshot.issues.length === 0 ? snapshot.estimatedNav : null;

  const spot = withConversion(snapshot.spot, usdPerUsdt, nav, now);
  const spotLastQuote = snapshot.spotLast.quote;
  const spotLast = spotLastQuote && usdPerUsdt !== null
    ? {
      ...snapshot.spotLast,
      usdPrice: spotLastQuote.price * usdPerUsdt,
      premiumPct: nav !== null && nav > 0 && snapshot.spotLast.status === "current"
        ? percent(spotLastQuote.price * usdPerUsdt, nav) : null,
    }
    : snapshot.spotLast;
  const perps = snapshot.perps.map((comparison) => {
    if (comparison.venue !== "binance") return withConversion(comparison, usdPerUsdt, nav, now);
    const client = update.book && fresh(update.book, now)
      ? {
        ...comparison,
        quote: update.book,
        spreadPct: ((update.book.ask - update.book.bid) / update.book.price) * 100,
        status: "current" as QuoteStatus,
      } : comparison;
    return withConversion(client, usdPerUsdt, nav, now);
  });

  const key = "binance:KSTRUSDT";
  const serverMetrics = snapshot.metrics?.[key];
  const clientMetrics = update.metrics;
  const merged: Star50MarketMetrics = { ...(serverMetrics ?? clientMetrics) };
  for (const field of Object.keys(clientMetrics) as (keyof Star50MarketMetrics)[]) {
    const value = clientMetrics[field];
    // Client data wins only when present; a failed browser lane must not wipe
    // statistics the server did manage to load.
    if (value !== null && value !== undefined) merged[field] = value as never;
  }

  return {
    ...snapshot,
    usdcUsdt,
    usdPerUsdt,
    spot,
    spotLast,
    perps,
    metrics: { ...(snapshot.metrics ?? {}), [key]: merged },
  };
}

/** Browser-side JSON fetcher for Binance fapi, direct-first with server fallback. */
const binanceJson: MetricFetch = async (url, body) => {
  try {
    // Every URL here targets Binance fapi; map it back to (endpoint, params).
    const parsed = new URL(url);
    const endpoint = parsed.pathname.replace(/^\/fapi\/v1\//, "");
    const response = await binanceFetch(endpoint, parsed.search.replace(/^\?/, ""), {
      ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    });
    return response.ok ? await response.json() : null;
  } catch { return null; }
};

function httpDate(response: Response): number {
  const date = Date.parse(response.headers.get("date") ?? "");
  return Number.isFinite(date) ? date : Date.now();
}

export async function fetchClientBinance(now: number, signal?: AbortSignal): Promise<ClientBinanceUpdate> {
  const [depth, ticker, metrics] = await Promise.all([
    spotFetch("Binance", new URLSearchParams({ action: "book", symbol: "USDCUSDT", limit: "5" }), { signal })
      .then(async (response) => response.ok ? parseUsdcUsdtDepth(await response.json(), httpDate(response)) : null)
      .catch(() => null),
    binanceFetch("ticker/bookTicker", "symbol=KSTRUSDT", { signal })
      .then(async (response) => response.ok ? parseBinanceBookTicker(await response.json()) : null)
      .catch(() => null),
    loadBinanceStar50Metrics(binanceJson, now).catch(() => null),
  ]);
  return {
    usdcUsdt: depth,
    book: ticker,
    metrics: metrics ?? loadEmpty(),
  };
}

function loadEmpty(): Star50MarketMetrics {
  return {
    last: null, indexPrice: null, change24hPct: null, premiumIndexPct: null, turnover24h: null,
    openInterestValue: null, fundingIntervalHours: null, predictedRate: null,
    latestSettlementRate: null, average2d: null, average7d: null, average30d: null,
  };
}
