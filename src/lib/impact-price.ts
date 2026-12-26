// ==================== Impact Price (VWAP) Calculation ====================
// Computes volume-weighted average price by sweeping order book depth
// across a configurable notional threshold.

import { fetchL2Book } from "./hyperliquid";
import { lighterFetch, getMarketMap } from "./lighter";
import { binanceFetch } from "./adapters/binance";
import { binanceCoinmFetch } from "./adapters/binance-coinm";
import { okxFetch } from "./adapters/okx";
import { fetchBitgetImpactSpread, fetchBitgetImpactSpreadDetail, fetchBitgetOrderBook } from "./adapters/bitget";
import { fetchBybitImpactSpread, fetchBybitImpactSpreadDetail, fetchBybitOrderBook, type BybitRequest } from "./adapters/bybit";
import { fetchKrakenPerpOrderBook } from "./adapters/kraken";
import { fetchAsterPerpOrderBook } from "./adapters/aster";
import { bookTopBbo, clampRpiDepth, type BookMode } from "./rpi-book";
import { requireBitgetRawSymbol, type SearchExchangeRate } from "./search";
import { getGateOrderBook, getGateQuantoMultiplier } from "./gateio";
import { baseQuantity, getBookQuantityUnit, getOkxImpactQuantityUnit, isBinanceCoinmPerp, okxInstrumentCategory, type QuantityUnit } from "./order-book/metadata";
import {
  computeOrderBookImpactDetail,
  computeOrderBookImpactSpread,
  normalizeBookLevels,
  readKrakenPerpBook,
  resolvePerpImpactDepth,
  type ImpactDepthMode,
  type NormalizedBookLevel,
  type NormalizedOrderBook,
  type OrderBookImpactDetail,
  type OrderBookImpactDetailResult,
} from "./order-book-impact";

export const DEFAULT_IMPACT_NOTIONAL = 3000;
export const IMPACT_NOTIONAL_PRESETS = [200, 1000, 3000, 5000, 10000, 100000] as const;

export const DEFAULT_PREMIUM_INDEX_NOTIONAL = 5000;
export const PREMIUM_INDEX_NOTIONAL_PRESETS = [2000, 4000, 5000, 10000, 25000] as const;

/**
 * Binance-style premium index from impact prices and the venue index price.
 *
 * premiumIndex = [ max(0, bidPrice − indexPrice) − max(0, indexPrice − askPrice) ] / indexPrice
 *
 * `bidPrice` / `askPrice` are the impact bid/ask VWAP prices (冲击买价/冲击卖价)
 * for a given quote notional; `indexPrice` is the exchange index price.
 * Returns null when any input is missing/invalid or the index price is non-positive.
 */
export function computePremiumIndex(
  bidPrice: number,
  askPrice: number,
  indexPrice: number,
): number | null {
  if (
    !Number.isFinite(bidPrice)
    || !Number.isFinite(askPrice)
    || !Number.isFinite(indexPrice)
    || indexPrice <= 0
  ) {
    return null;
  }
  const numerator = Math.max(0, bidPrice - indexPrice) - Math.max(0, indexPrice - askPrice);
  return numerator / indexPrice;
}

// ==================== Types ====================

/** Result of an impact spread computation. */
export type ImpactSpreadResult = number | "insufficient" | "no_ctVal" | "no_multiplier" | null;
export type ImpactSpreadDetailResult = OrderBookImpactDetail | "insufficient" | "no_ctVal" | "no_multiplier" | null;

// ==================== OKX contract metadata ====================

async function getOkxUnit(instId: string, signal?: AbortSignal): Promise<QuantityUnit | null> {
  const parts = instId.split("-");
  if (!okxInstrumentCategory(instId)) return null;
  const quote = parts[1].split("_")[0];
  try {
    return await getOkxImpactQuantityUnit({ id: instId, exchange: "OKX", kind: "perp", rawSymbol: instId, baseAsset: parts[0], quoteAsset: quote }, signal);
  } catch {
    if (signal?.aborted) throw signal.reason;
    return null;
  }
}

// ==================== Per-Exchange Fetchers ====================

async function fetchHyperliquidBook(
  coin: string,
  signal?: AbortSignal,
): Promise<NormalizedOrderBook | null> {
  try {
    const fullData = await fetchL2Book(coin, signal);
    if (!fullData?.levels || fullData.levels.length < 2) return null;

    const bids: NormalizedBookLevel[] = fullData.levels[0].map((l) => ({
      price: Number.parseFloat(l.px),
      quantity: Number.parseFloat(l.sz),
    })).filter((l) => l.price > 0 && l.quantity > 0);

    const asks: NormalizedBookLevel[] = fullData.levels[1].map((l) => ({
      price: Number.parseFloat(l.px),
      quantity: Number.parseFloat(l.sz),
    })).filter((l) => l.price > 0 && l.quantity > 0);

    return { bids, asks };
  } catch {
    return null;
  }
}

export interface GatePerpOrderBookPayload {
  bids?: Array<{ p: string; s: number }>;
  asks?: Array<{ p: string; s: number }>;
}

/** Convert Gate contracts to base quantity, failing closed without a valid multiplier. */
export function normalizeGatePerpOrderBook(
  data: GatePerpOrderBookPayload,
  multiplier: number | null | undefined,
): NormalizedOrderBook | "no_multiplier" {
  if (multiplier == null || !Number.isFinite(multiplier) || multiplier <= 0) return "no_multiplier";
  const convert = (levels: Array<{ p: string; s: number }> = []): NormalizedBookLevel[] => levels
    .map((level) => ({
      price: Number.parseFloat(level.p),
      quantity: Number(level.s) * multiplier,
    }))
    .filter((level) => Number.isFinite(level.price) && Number.isFinite(level.quantity) && level.price > 0 && level.quantity > 0);
  return { bids: convert(data.bids), asks: convert(data.asks) };
}

async function fetchGateioBook(
  contract: string,
  depthLimit: number,
  signal?: AbortSignal,
  bookMode: BookMode = "normal",
): Promise<NormalizedOrderBook | "no_multiplier" | null> {
  try {
    const data = await getGateOrderBook(contract, depthLimit, signal, bookMode === "rpi");
    if (!data) return null;

    const multiplier = await getGateQuantoMultiplier(contract, signal);
    return normalizeGatePerpOrderBook(data, multiplier);
  } catch {
    if (signal?.aborted) throw signal.reason;
    return null;
  }
}

function normalizeBinanceDepthPayload(data: { bids?: Array<[string, string]>; asks?: Array<[string, string]> }, unit: QuantityUnit = { factor: 1, inverse: false }): NormalizedOrderBook {
  const bids: NormalizedBookLevel[] = (data.bids ?? []).map(([px, qty]) => ({
    price: Number.parseFloat(px),
    quantity: baseQuantity(Number.parseFloat(qty), Number.parseFloat(px), unit),
  })).filter((l) => l.price > 0 && l.quantity > 0);

  const asks: NormalizedBookLevel[] = (data.asks ?? []).map(([px, qty]) => ({
    price: Number.parseFloat(px),
    quantity: baseQuantity(Number.parseFloat(qty), Number.parseFloat(px), unit),
  })).filter((l) => l.price > 0 && l.quantity > 0);

  return { bids, asks };
}

async function fetchBinanceBook(
  symbol: string,
  depthLimit: number,
  signal?: AbortSignal,
  unit?: QuantityUnit,
): Promise<NormalizedOrderBook | null> {
  try {
    const response = await (isBinanceCoinmPerp(symbol) ? binanceCoinmFetch : binanceFetch)(
      "depth",
      `symbol=${encodeURIComponent(symbol)}&limit=${depthLimit}`,
      { signal },
    );

    if (!response.ok) return null;

    const data = (await response.json()) as {
      bids: Array<[string, string]>;
      asks: Array<[string, string]>;
    };

    return normalizeBinanceDepthPayload(data, unit);
  } catch {
    return null;
  }
}

/**
 * Binance USDⓈ-M RPI 盘口（/fapi/v1/rpiDepth）：RPI 订单已聚合进价位，响应与普通
 * depth 同构；limit 仅支持 1000（权重 20）。支持币本位永续并按每档价格换算。
 */
async function fetchBinanceRpiBook(
  symbol: string,
  signal?: AbortSignal,
  unit?: QuantityUnit,
): Promise<NormalizedOrderBook | null> {
  try {
    const response = await binanceFetch(
      "rpiDepth",
      `symbol=${encodeURIComponent(symbol)}&limit=1000`,
      { signal },
    );

    if (!response.ok) return null;

    const data = (await response.json()) as {
      bids: Array<[string, string]>;
      asks: Array<[string, string]>;
    };

    return normalizeBinanceDepthPayload(data, unit);
  } catch {
    return null;
  }
}

async function fetchOkxBook(
  instId: string,
  unit: QuantityUnit,
  depthLimit: number,
  signal?: AbortSignal,
  bookMode: BookMode = "normal",
): Promise<NormalizedOrderBook | null> {
  try {
    const endpoint = bookMode === "rpi"
      ? "market/books-rpi"
      : depthLimit > 400 ? "market/books-full" : "market/books";
    const response = await okxFetch(
      `/api/okx?endpoint=${endpoint}&instId=${encodeURIComponent(instId)}&sz=${depthLimit}`,
      { signal, cache: "no-store" },
    );

    if (!response.ok) return null;

    const payload = (await response.json()) as {
      data?: Array<{
        bids: Array<[string, string, string, string]>;
        asks: Array<[string, string, string, string]>;
      }>;
    };

    const book = payload.data?.[0];
    if (!book) return null;

    // OKX sz is in contracts; inverse contracts require each level's price.
    const bids: NormalizedBookLevel[] = (book.bids ?? []).map(([px, sz]) => ({
      price: Number.parseFloat(px),
      quantity: baseQuantity(Number.parseFloat(sz), Number.parseFloat(px), unit),
    })).filter((l) => l.price > 0 && l.quantity > 0);

    const asks: NormalizedBookLevel[] = (book.asks ?? []).map(([px, sz]) => ({
      price: Number.parseFloat(px),
      quantity: baseQuantity(Number.parseFloat(sz), Number.parseFloat(px), unit),
    })).filter((l) => l.price > 0 && l.quantity > 0);

    return { bids, asks };
  } catch {
    return null;
  }
}

async function fetchLighterBook(
  symbol: string,
  depthLimit: number,
  signal?: AbortSignal,
): Promise<NormalizedOrderBook | null> {
  try {
    const marketMap = await getMarketMap();
    let marketId: number | undefined;

    for (const [id, market] of marketMap) {
      if (market.symbol === symbol) {
        marketId = id;
        break;
      }
    }

    if (marketId === undefined) return null;

    const response = await lighterFetch(
      "orderBookOrders",
      `market_id=${marketId}&limit=${depthLimit}`,
      { signal },
    );

    if (!response.ok) return null;

    const data = (await response.json()) as {
      bids?: Array<Record<string, unknown>>;
      asks?: Array<Record<string, unknown>>;
    };

    const parseLevel = (l: Record<string, unknown>): NormalizedBookLevel | null => {
      const price = Number.parseFloat(String(l.price ?? ""));
      const qtyRaw = l.remaining_base_amount ?? l.size ?? l.base_amount ?? 0;
      const quantity = Number.parseFloat(String(qtyRaw));
      if (!Number.isFinite(price) || !Number.isFinite(quantity) || price <= 0 || quantity <= 0) {
        return null;
      }
      return { price, quantity };
    };

    const bids: NormalizedBookLevel[] = (data.bids ?? []).map(parseLevel).filter((l): l is NormalizedBookLevel => l !== null);
    const asks: NormalizedBookLevel[] = (data.asks ?? []).map(parseLevel).filter((l): l is NormalizedBookLevel => l !== null);

    return { bids, asks };
  } catch {
    return null;
  }
}

// ==================== Unified Entry Point ====================

/** Fetches the normalized order book for the book-based exchanges. */
async function fetchImpactOrderBook(
  exchange: string,
  rawSymbol: string,
  signal: AbortSignal | undefined,
  depthMode: ImpactDepthMode,
  bookMode: BookMode = "normal",
): Promise<NormalizedOrderBook | "no_ctVal" | "no_multiplier" | null> {
  switch (exchange) {
    case "Aster": {
      if (bookMode === "rpi") return null;
      try {
        const data = await fetchAsterPerpOrderBook(rawSymbol, resolvePerpImpactDepth("Aster", depthMode), signal);
        if (!data || typeof data !== "object" || !("bids" in data) || !("asks" in data) || !Array.isArray(data.bids) || !Array.isArray(data.asks)) return null;
        return { bids: normalizeBookLevels(data.bids, "bid"), asks: normalizeBookLevels(data.asks, "ask") };
      } catch (error) {
        if (signal?.aborted) throw error;
        return null;
      }
    }
    case "Hyperliquid": return fetchHyperliquidBook(rawSymbol, signal);
    case "Gate.io": { const b = await fetchGateioBook(rawSymbol, resolvePerpImpactDepth("Gate.io", depthMode), signal, bookMode); return b === "no_multiplier" ? b : b; }
    case "Binance":
      if (isBinanceCoinmPerp(rawSymbol)) {
        const base = rawSymbol.slice(0, -"USD_PERP".length);
        try {
          const unit = await getBookQuantityUnit({ id: rawSymbol, exchange: "Binance", kind: "perp", rawSymbol, baseAsset: base, quoteAsset: "USD" }, signal);
          return bookMode === "rpi" ? fetchBinanceRpiBook(rawSymbol, signal, unit) : fetchBinanceBook(rawSymbol, resolvePerpImpactDepth("Binance", depthMode), signal, unit);
        } catch {
          if (signal?.aborted) throw signal.reason;
          return "no_multiplier";
        }
      }
      // rpiDepth limit 固定 1000，无需按 depthMode 缩放。
      return bookMode === "rpi" ? fetchBinanceRpiBook(rawSymbol, signal) : fetchBinanceBook(rawSymbol, resolvePerpImpactDepth("Binance", depthMode), signal);
    case "OKX": {
      const unit = await getOkxUnit(rawSymbol, signal);
      if (unit === null) return "no_ctVal";
      const depth = bookMode === "rpi"
        ? clampRpiDepth("OKX", "perp", resolvePerpImpactDepth("OKX", depthMode))
        : resolvePerpImpactDepth("OKX", depthMode);
      return fetchOkxBook(rawSymbol, unit, depth, signal, bookMode);
    }
    case "Lighter": return fetchLighterBook(rawSymbol, resolvePerpImpactDepth("Lighter", depthMode), signal);
    case "Kraken": {
      if (bookMode === "rpi") return null;
      try {
        const book = readKrakenPerpBook(await fetchKrakenPerpOrderBook(rawSymbol, signal));
        if (!book || !Array.isArray(book.bids) || !Array.isArray(book.asks)) return null;
        // Kraken sends the full book. Sort before applying the local depth limit.
        const depth = resolvePerpImpactDepth("Kraken", depthMode);
        const bids = normalizeBookLevels(book.bids, "bid");
        const asks = normalizeBookLevels(book.asks, "ask");
        return { bids: bids.slice(0, depth), asks: asks.slice(0, depth) };
      } catch (error) {
        if (signal?.aborted) throw error;
        return null;
      }
    }
    default: return null;
  }
}

/**
 * 拉取单市场的最优一档（best bid/ask），供 RPI 模式下覆盖 perp 的 Top 价差与中间价。
 * bookMode 为 "rpi" 时走各所 RPI 端点；失败（端点不可用/解析失败）返回 null，
 * 由调用方回退普通盘口数据并提示用户。
 */
export async function fetchBookModeTopBbo(
  exchange: string,
  rawSymbol: string,
  signal?: AbortSignal,
  bookMode: BookMode = "normal",
): Promise<{ bestBid?: number; bestAsk?: number } | null> {
  const toBbo = (book: NormalizedOrderBook | "no_ctVal" | "no_multiplier" | null) => {
    if (book === null || book === "no_ctVal" || book === "no_multiplier") return null;
    return bookTopBbo(book);
  };
  if (exchange === "Bitget") {
    try {
      const book = await fetchBitgetOrderBook(rawSymbol, 1, signal, undefined, bookMode);
      return toBbo({ bids: book.bids.map((l) => ({ price: l.price, quantity: l.baseQty })), asks: book.asks.map((l) => ({ price: l.price, quantity: l.baseQty })) });
    } catch {
      return null;
    }
  }
  if (exchange === "Bybit") {
    try {
      const book = await fetchBybitOrderBook(rawSymbol, 1, signal, undefined, bookMode);
      return toBbo({ bids: book.bids.map((l) => ({ price: l.price, quantity: l.baseQty })), asks: book.asks.map((l) => ({ price: l.price, quantity: l.baseQty })) });
    } catch {
      return null;
    }
  }
  return toBbo(await fetchImpactOrderBook(exchange, rawSymbol, signal, "standard", bookMode));
}

/**
 * Fetch order book depth and compute impact spread for any exchange.
 *
 * @returns spread percentage (number), "insufficient" if book is available
 *          but total depth < notionalUsd on either side, "no_ctVal" if the
 *          OKX contract multiplier is unavailable, "no_multiplier" if Gate's
 *          multiplier is unavailable, or null if the book could not be fetched.
 */
export async function fetchImpactSpread(
  exchange: string,
  rawSymbol: string,
  signal?: AbortSignal,
  notionalUsd: number = DEFAULT_IMPACT_NOTIONAL,
  depthMode: ImpactDepthMode = "standard",
  bybitRequest?: BybitRequest,
  bookMode: BookMode = "normal",
): Promise<ImpactSpreadResult> {
  if (exchange === "Bitget") return fetchBitgetImpactSpread(rawSymbol, notionalUsd, signal, resolvePerpImpactDepth("Bitget", depthMode), bookMode);
  if (exchange === "Bybit") return fetchBybitImpactSpread(rawSymbol, notionalUsd, signal, bybitRequest, resolvePerpImpactDepth("Bybit", depthMode), bookMode);
  const book = await fetchImpactOrderBook(exchange, rawSymbol, signal, depthMode, bookMode);
  if (book === "no_ctVal" || book === "no_multiplier") return book;
  if (!book) return null; // fetch error
  return computeOrderBookImpactSpread(book, notionalUsd);
}

/** Fetch order book depth and compute the full impact detail for any exchange. */
export async function fetchImpactSpreadDetail(
  exchange: string,
  rawSymbol: string,
  signal?: AbortSignal,
  notionalUsd: number = DEFAULT_IMPACT_NOTIONAL,
  depthMode: ImpactDepthMode = "standard",
  bybitRequest?: BybitRequest,
  bookMode: BookMode = "normal",
): Promise<ImpactSpreadDetailResult> {
  if (exchange === "Bitget") return fetchBitgetImpactSpreadDetail(rawSymbol, notionalUsd, signal, resolvePerpImpactDepth("Bitget", depthMode), bookMode);
  if (exchange === "Bybit") return fetchBybitImpactSpreadDetail(rawSymbol, notionalUsd, signal, bybitRequest, resolvePerpImpactDepth("Bybit", depthMode), bookMode);
  const book = await fetchImpactOrderBook(exchange, rawSymbol, signal, depthMode, bookMode);
  if (book === "no_ctVal" || book === "no_multiplier") return book;
  if (!book) return null; // fetch error
  return computeOrderBookImpactDetail(book, notionalUsd);
}

/** Search dispatch for the impact detail fetcher that prevents display-symbol fallback for Bitget. */
export function fetchSearchImpactSpreadDetail(
  rate: Pick<SearchExchangeRate, "exchange" | "symbol" | "rawSymbol">,
  signal?: AbortSignal,
  notionalUsd?: number,
  depthMode?: ImpactDepthMode,
  bookMode?: BookMode,
): Promise<ImpactSpreadDetailResult>;
export function fetchSearchImpactSpreadDetail(
  rate: Pick<SearchExchangeRate, "exchange" | "symbol" | "rawSymbol">,
  signal?: AbortSignal,
  notionalUsd?: number,
  fetcher?: typeof fetchImpactSpreadDetail,
  depthMode?: ImpactDepthMode,
  bookMode?: BookMode,
): Promise<ImpactSpreadDetailResult>;
export async function fetchSearchImpactSpreadDetail(
  rate: Pick<SearchExchangeRate, "exchange" | "symbol" | "rawSymbol">,
  signal?: AbortSignal,
  notionalUsd: number = DEFAULT_IMPACT_NOTIONAL,
  depthModeOrFetcher: ImpactDepthMode | BookMode | typeof fetchImpactSpreadDetail = "standard",
  depthModeOrBookMode: ImpactDepthMode | BookMode = "standard",
  bookMode: BookMode = "normal",
): Promise<ImpactSpreadDetailResult> {
  if (rate.exchange === "Variational Omni") return null;
  const rawSymbol = requireBitgetRawSymbol(rate);
  const isMode = (value: unknown): value is ImpactDepthMode => value === "standard" || value === "max";
  const isBookMode = (value: unknown): value is BookMode => value === "normal" || value === "rpi";
  const fetcher = typeof depthModeOrFetcher === "function" ? depthModeOrFetcher : fetchImpactSpreadDetail;
  let depthMode: ImpactDepthMode;
  let resolvedBookMode: BookMode;
  if (typeof depthModeOrFetcher === "function") {
    depthMode = isMode(depthModeOrBookMode) ? depthModeOrBookMode : "standard";
    resolvedBookMode = isBookMode(depthModeOrBookMode) ? depthModeOrBookMode : bookMode;
  } else {
    depthMode = isMode(depthModeOrFetcher) ? depthModeOrFetcher : "standard";
    resolvedBookMode = isBookMode(depthModeOrFetcher)
      ? depthModeOrFetcher
      : isBookMode(depthModeOrBookMode) ? depthModeOrBookMode : bookMode;
  }
  return fetcher(rate.exchange, rawSymbol, signal, notionalUsd, depthMode, undefined, resolvedBookMode);
}
