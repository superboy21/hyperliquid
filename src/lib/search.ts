// ==================== Cross-Exchange Search Utility ====================
// Fetches, filters, and computes detail fields for funding rates across
// Hyperliquid, Gate.io, Binance, OKX, Lighter, and Bitget exchanges.

import {
  getAllFundingRatesWithHistory,
  fetchL2BookBestBidAsk,
  getCandleSnapshot as hlGetCandleSnapshot,
  getFundingHistoryRange as hlGetFundingHistoryRange,
  type FundingRate as HlFundingRate,
  type FundingHistoryItem as HlFundingHistoryItem,
  type CandleSnapshotItem as HlCandleSnapshotItem,
} from "./hyperliquid";
import {
  getAllFundingRates as gateGetAllFundingRates,
  getCandleSnapshot as gateGetCandleSnapshot,
  getFundingHistory as gateGetFundingHistory,
  type FundingHistoryItem as GateFundingHistoryItem,
  type CandleSnapshotItem as GateCandleSnapshotItem,
} from "./gateio";
import { calculateHistoricalVolatility } from "./utils/funding";
import {
  lighterFetch,
  getFundingHistoryForDays as lighterGetFundingHistoryForDays,
  getCandleSnapshot as lighterGetCandleSnapshot,
} from "./lighter";
import { isAbortLikeError, throwIfAborted } from "./utils/abort";
import { toDisplaySymbol } from "./symbol-mapping";
import {
  fetchBinanceCanonicalDetail,
  fetchBinanceSearchRates,
  hydrateBinanceOpenInterest,
  mapDetailToMetrics as mapBinanceDetailToMetrics,
} from "@/lib/adapters/binance";
import {
  fetchBinanceCoinmCanonicalDetail,
  fetchBinanceCoinmCanonicalRates,
  fetchBinanceCoinmOpenInterest,
} from "./adapters/binance-coinm";
import { isBinanceCoinmPerpSymbol } from "./binance-coinm-symbol";
import { BITGET_PERP_CATEGORIES, getBitgetPerpCategory } from "./bitget-perp-category";
import { getBybitPerpCategory, isBybitUsdcPerpSymbol } from "./bybit-perp-category";
import {
  fetchGateCanonicalDetail,
  fetchGateSearchRates,
} from "@/lib/adapters/gate";
import {
  fetchOkxCanonicalDetail,
  fetchOkxCanonicalRates,
  mapOkxDetailToMetrics,
} from "@/lib/adapters/okx";
import {
  fetchBitgetCanonicalDetail,
  fetchBitgetCanonicalRates,
} from "@/lib/adapters/bitget";
import {
  fetchBybitCanonicalDetail,
  fetchBybitCanonicalRates,
} from "@/lib/adapters/bybit";
import type { CanonicalFundingRateRow } from "@/lib/types";
import { calculateHistoricalFundingStatistics } from "./funding-statistics";
import { fetchKrakenRates, fetchKrakenFunding, fetchKrakenCandles } from "./adapters/kraken";
import { fetchAsterRates, fetchAsterFunding, fetchAsterCandles, fetchAsterOpenInterest } from "./adapters/aster";
import type { SpotExchangeName } from "./spot-search";
import { fetchVariationalRates } from "./adapters/variational";
import type { VariationalMarketData } from "./adapters/variational-types";

// ==================== Interfaces ====================

export interface SearchExchangeRate {
  exchange: SpotExchangeName;
  variational?: VariationalMarketData;
  exchangeColor: string;
  symbol: string;
  /** Contract label for display/search; `symbol` remains the underlying. */
  displaySymbol?: string;
  rawSymbol?: string;
  contractSizeUsd?: number;
  marketId?: number;
  fundingRate: number;
  predictedFundingRate?: number | null;
  markPrice: number;
  indexPrice: number | null;
  lastPrice: number;
  change24h: number;
  quoteVolume: number;
  openInterest: number;
  notionalValue: number;
  oiLoaded?: boolean;
  fundingInterval: number;
  assetCategory: string;
  bestBid?: number;
  bestAsk?: number;
  // Detail fields (loaded progressively)
  lastSettlementRate?: number | null;
  avgFundingRate2d?: number | null;
  /** Annualized sample volatility from daily simple close-to-close returns, in percent. */
  historicalVolatility?: number | null;
  bidAskSpread?: number | null;
  avgFundingRate7d?: number | null;
  avgFundingRate30d?: number | null;
  detailLoading?: boolean;
  detailError?: boolean;
}

export interface DetailResult {
  lastSettlementRate: number | null;
  avgFundingRate2d: number | null;
  /** Annualized sample volatility from daily simple close-to-close returns, in percent. */
  historicalVolatility: number | null;
  bidAskSpread: number | null;
  bestBid?: number;
  bestAsk?: number;
  avgFundingRate7d: number | null;
  avgFundingRate30d: number | null;
}

// ==================== Lighter API Types ====================

interface LighterFundingEntry {
  exchange: string;
  symbol: string;
  market_id: number;
  rate: string;
}

interface LighterOrderBookStat {
  symbol: string;
  last_trade_price: number | string;
  daily_price_change: number | string;
  daily_quote_token_volume: number | string;
}

interface LighterOrderBookDetail {
  market_id: number;
  open_interest: number | string;
  last_trade_price: number | string;
  index_price?: number | string;
}

interface LighterCandle {
  t?: number;
  timestamp?: number;
  o?: number | string;
  h?: number | string;
  l?: number | string;
  c?: number | string;
  v?: number | string;
}

interface LighterFundingEntryRaw {
  rate: string;
  direction?: string;
  timestamp: number;
}

// ==================== Lighter Asset Categories ====================

const LIGHTER_EQUITIES = [
  "HOOD", "AAPL", "META", "INTC", "AMZN", "BMNR", "PLTR", "COIN",
  "SAMSUNG", "STRC", "AMD", "SNDK", "HANMI", "HYUNDAI", "ASML",
  "CRCL", "TSLA", "NVDA", "GOOGL", "MSTR", "MSFT",
];
const LIGHTER_ETF_INDEX = ["QQQ", "SPY", "KRCOMP", "URA", "IWM", "MAGS", "BOTZ", "DIA"];
const LIGHTER_FX = [
  "EURUSD", "USDKRW", "USDJPY", "GBPUSD", "USDCHF", "USDCAD", "AUDUSD", "NZDUSD",
];
const LIGHTER_COMMODITIES = ["XAU", "XAG", "WTI", "BRENTOIL", "XPT", "XCU", "XPD"];

function getLighterAssetCategory(symbol: string): string {
  if (LIGHTER_EQUITIES.includes(symbol)) return "Equities";
  if (LIGHTER_ETF_INDEX.includes(symbol)) return "ETF/Index";
  if (LIGHTER_FX.includes(symbol)) return "FX";
  if (LIGHTER_COMMODITIES.includes(symbol)) return "Commodities";
  return "Crypto";
}

// ==================== Interval Helpers ====================

type ChartInterval = "1d" | "4h" | "1h" | "1m";

function getIntervalMs(interval: ChartInterval): number {
  switch (interval) {
    case "1d": return 24 * 60 * 60 * 1000;
    case "4h": return 4 * 60 * 60 * 1000;
    case "1h": return 60 * 60 * 1000;
    case "1m": return 60 * 1000;
  }
}

function getAverageFundingRatesByInterval(
  history: { time: number; fundingRate: string }[],
  interval: ChartInterval,
): { bucketStartTime: number; averageFundingRate: number; sampleCount: number }[] {
  if (history.length === 0) return [];
  const intervalMs = getIntervalMs(interval);
  const grouped = new Map<number, { total: number; count: number }>();
  for (const item of history) {
    const bucketStartTime = Math.floor(item.time / intervalMs) * intervalMs;
    const existing = grouped.get(bucketStartTime) ?? { total: 0, count: 0 };
    existing.total += parseFloat(item.fundingRate);
    existing.count += 1;
    grouped.set(bucketStartTime, existing);
  }
  return Array.from(grouped.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([bucketStartTime, value]) => ({
      bucketStartTime,
      averageFundingRate: value.count > 0 ? value.total / value.count : 0,
      sampleCount: value.count,
    }));
}

// ==================== Volatility Calculation ====================

/**
 * Table-row daily simple-return volatility, annualized by sqrt(365) and shown
 * in percent. A transition contributes only when both adjacent closes are
 * finite and strictly positive; invalid closes break neighboring transitions
 * rather than being removed and bridged. Non-finite returns/results are skipped
 * or unavailable so malformed candle data cannot publish a non-finite metric.
 */
export function calculateSearchHistoricalVolatility(
  candles: readonly { close: string }[],
): number | null {
  if (candles.length < 2) return null;
  const closes = candles.map((c) => Number(c.close));
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    if (Number.isFinite(closes[i - 1]) && closes[i - 1] > 0
      && Number.isFinite(closes[i]) && closes[i] > 0) {
      const simpleReturn = closes[i] / closes[i - 1] - 1;
      if (Number.isFinite(simpleReturn)) returns.push(simpleReturn);
    }
  }
  if (returns.length < 2) return null;
  const mean = returns.reduce((sum, r) => sum + r, 0) / returns.length;
  const variance = returns.reduce((sum, r) => sum + Math.pow(r - mean, 2), 0) / (returns.length - 1);
  const periodVolatility = Math.sqrt(variance);
  const periodsPerYear = 365;
  const annualizedPercent = periodVolatility * Math.sqrt(periodsPerYear) * 100;
  return Number.isFinite(annualizedPercent) ? annualizedPercent : null;
}

// ==================== Bid-Ask Spread Calculation ====================

function computeBidAskSpread(
  bestBid: number | null | undefined,
  bestAsk: number | null | undefined,
): number | null {
  if (bestBid != null && bestAsk != null && bestBid > 0 && bestAsk > 0) {
    const midPrice = (bestBid + bestAsk) / 2;
    if (midPrice > 0) {
      return ((bestAsk - bestBid) / midPrice) * 100;
    }
  }
  return null;
}

// ==================== Historical Funding Statistics ====================

const DAY_MS = 24 * 60 * 60 * 1000;

function parseSearchFundingRate(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  if (typeof value !== "number" && typeof value !== "string") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export interface HistoricalFundingAverages {
  avg2d: number | null;
  avg7d: number | null;
  avg30d: number | null;
}

export interface HistoricalFundingAverageOptions {
  /** Require an older/equal boundary sample for every requested window. */
  requireWindowCoverage?: boolean;
}

/**
 * Returns the legacy reference-period rates for the search/strategy
 * consumers.  Each window is evaluated against the same captured `nowMs` and
 * the returned value is expressed as one current settlement interval.  The
 * consumer's existing interval-based annualization therefore remains valid.
 */
export function computeAvgFundingRates(
  fundingHistory: { time: number; fundingRate: string | number }[],
  fundingIntervalSeconds: number,
  nowMs: number = Date.now(),
  options: HistoricalFundingAverageOptions = {},
): HistoricalFundingAverages {
  const referenceIntervalMs = fundingIntervalSeconds * 1000;
  const validHistory = fundingHistory.flatMap((item) => {
    const rate = parseSearchFundingRate(item.fundingRate);
    return rate === null ? [] : [{ time: item.time, rate }];
  });

  if (options.requireWindowCoverage) {
    const latestValidTime = validHistory.reduce<number | null>((latest, item) => {
      const time = Number(item.time);
      if (!Number.isFinite(time) || time >= nowMs) return latest;
      return latest === null || time > latest ? time : latest;
    }, null);
    const hasFreshTail = Number.isFinite(nowMs)
      && Number.isFinite(referenceIntervalMs)
      && referenceIntervalMs > 0
      && latestValidTime !== null
      && nowMs - latestValidTime <= referenceIntervalMs + 1_000;
    if (!hasFreshTail) {
      return { avg2d: null, avg7d: null, avg30d: null };
    }
  }

  const toReferenceRate = (durationMs: number): number | null => {
    const startTime = nowMs - durationMs;
    if (options.requireWindowCoverage) {
      const hasBoundary = validHistory.some((item) => {
        const time = Number(item.time);
        return Number.isFinite(time) && time <= startTime;
      });
      if (!hasBoundary) return null;
    }
    const statistics = calculateHistoricalFundingStatistics(
      validHistory,
      startTime,
      nowMs,
      referenceIntervalMs,
    );
    return statistics?.referenceIntervalRate ?? null;
  };

  return {
    avg2d: toReferenceRate(2 * DAY_MS),
    avg7d: toReferenceRate(7 * DAY_MS),
    avg30d: toReferenceRate(30 * DAY_MS),
  };
}

/** Backwards-compatible named helper for callers that only need the 2d value. */
export function computeAvgFundingRate2d(
  fundingHistory: { time: number; fundingRate: string | number }[],
  fundingIntervalSeconds: number = 3600,
  nowMs: number = Date.now(),
): number | null {
  return computeAvgFundingRates(fundingHistory, fundingIntervalSeconds, nowMs).avg2d;
}

// ==================== Fetch All Rates ====================

export interface SearchRateDependencies {
  fetchHyperliquidRates?: (signal?: AbortSignal) => Promise<SearchExchangeRate[]>;
  fetchGateioRates?: (signal?: AbortSignal) => Promise<SearchExchangeRate[]>;
  fetchBinanceRates?: (signal?: AbortSignal, onPartial?: () => void) => Promise<SearchExchangeRate[]>;
  fetchOkxRates?: (signal?: AbortSignal) => Promise<SearchExchangeRate[]>;
  fetchBitgetRates?: (signal?: AbortSignal, onPartial?: () => void) => Promise<SearchExchangeRate[]>;
  fetchBybitRates?: (signal?: AbortSignal, onPartial?: () => void) => Promise<SearchExchangeRate[]>;
  fetchKrakenRates?: (signal?: AbortSignal) => Promise<SearchExchangeRate[]>;
  fetchAsterRates?: (signal?: AbortSignal) => Promise<SearchExchangeRate[]>;
  fetchVariationalRates?: (signal?: AbortSignal) => Promise<SearchExchangeRate[]>;
  lighterFetch?: typeof lighterFetch;
}

export async function fetchPerpExchangeRates(
  exchange: SpotExchangeName,
  signal?: AbortSignal,
  dependencies: SearchRateDependencies = {},
): Promise<{ rows: SearchExchangeRate[]; partial: boolean }> {
  throwIfAborted(signal);
  let partial = false;
  const onPartial = () => { partial = true; };
  let rows: SearchExchangeRate[];
  switch (exchange) {
    case "Hyperliquid": rows = await (dependencies.fetchHyperliquidRates ?? fetchHyperliquidRates)(signal); break;
    case "Gate.io": rows = await (dependencies.fetchGateioRates ?? fetchGateioRates)(signal); break;
    case "Binance": rows = dependencies.fetchBinanceRates
      ? await dependencies.fetchBinanceRates(signal, onPartial)
      : await fetchBinanceRates(signal, undefined, undefined, onPartial); break;
    case "Lighter": rows = await fetchLighterRates(dependencies.lighterFetch ?? lighterFetch, signal); break;
    case "OKX": rows = await (dependencies.fetchOkxRates ?? fetchOkxRates)(signal); break;
    case "Bitget": rows = dependencies.fetchBitgetRates
      ? await dependencies.fetchBitgetRates(signal, onPartial)
      : await fetchBitgetRates(signal, undefined, onPartial); break;
    case "Bybit": rows = dependencies.fetchBybitRates
      ? await dependencies.fetchBybitRates(signal, onPartial)
      : await fetchBybitRates(signal, undefined, onPartial); break;
    case "Kraken": rows = await (dependencies.fetchKrakenRates ?? fetchKrakenRates)(signal); break;
    case "Aster": rows = await (dependencies.fetchAsterRates ?? fetchAsterRates)(signal); break;
    case "Variational Omni": rows = await (dependencies.fetchVariationalRates ?? fetchVariationalRates)(signal); break;
  }
  throwIfAborted(signal);
  return { rows, partial };
}

export async function fetchAllRates(
  dependencies: SearchRateDependencies = {},
  signal?: AbortSignal,
): Promise<SearchExchangeRate[]> {
  const exchanges: SpotExchangeName[] = ["Hyperliquid", "Gate.io", "Binance", "Lighter", "OKX", "Bitget", "Bybit", "Kraken", "Aster", "Variational Omni"];
  const aggregateDependencies = Object.keys(dependencies).length ? {
    ...dependencies,
    fetchKrakenRates: dependencies.fetchKrakenRates ?? (async () => []),
    fetchAsterRates: dependencies.fetchAsterRates ?? (async () => []),
    fetchVariationalRates: dependencies.fetchVariationalRates ?? (async () => []),
  } : dependencies;
  const settled = await Promise.allSettled(exchanges.map((exchange) => fetchPerpExchangeRates(exchange, signal, aggregateDependencies)));

  throwIfAborted(signal);

  return settled.flatMap((result, index) => {
    if (result.status === "fulfilled") return result.value.rows;
    console.error(`[Search] ${exchanges[index]} fetch failed:`, result.reason);
    return [];
  });
}

// ==================== Hyperliquid Rates ====================

export function mapHyperliquidSearchRate(r: HlFundingRate): SearchExchangeRate {
  return {
    exchange: "Hyperliquid" as const,
    exchangeColor: "blue",
    symbol: toDisplaySymbol(r.coin),
    rawSymbol: r.coin,
    fundingRate: parseFloat(r.fundingRate),
    // Native perps carry the official HlPerp prediction; HIP-3 dex rows carry their live
    // hourly rate instead, because predictedFundings has no builder-dex coverage. `isSpot`
    // marks a HIP-3 row here, so it must not gate funding fields.
    predictedFundingRate: parseSearchFundingRate(r.predictedFundingRate),
    markPrice: parseFloat(r.markPrice),
    indexPrice: parseFloat(r.indexPrice || "0") || null,
    lastPrice: parseFloat(r.markPrice),
    change24h: r.prevDayPx && parseFloat(r.prevDayPx) > 0
      ? ((parseFloat(r.markPrice) - parseFloat(r.prevDayPx)) / parseFloat(r.prevDayPx)) * 100
      : 0,
    quoteVolume: parseFloat(r.dayVolume),
    openInterest: parseFloat(r.openInterest),
    notionalValue: parseFloat(r.openInterest) * parseFloat(r.markPrice),
    fundingInterval: 3600,
    assetCategory: r.isSpot ? "股票/指数" : "Crypto",
    bestBid: r.bestBid ? parseFloat(r.bestBid) : undefined,
    bestAsk: r.bestAsk ? parseFloat(r.bestAsk) : undefined,
  };
}

async function fetchHyperliquidRates(signal?: AbortSignal): Promise<SearchExchangeRate[]> {
  throwIfAborted(signal);
  const rates = await getAllFundingRatesWithHistory();
  throwIfAborted(signal);
  return rates.map(mapHyperliquidSearchRate);
}

// ==================== Gate.io Rates ====================

async function fetchGateioRates(signal?: AbortSignal): Promise<SearchExchangeRate[]> {
  throwIfAborted(signal);
  return fetchGateSearchRates();
}

// ==================== Binance Rates ====================

export function mapBinanceCoinmSearchRate(row: CanonicalFundingRateRow & { contractSizeUsd: number }): SearchExchangeRate {
  return {
    exchange: "Binance", exchangeColor: "yellow", symbol: row.symbol,
    displaySymbol: `${row.symbol}USD CM 永续`, rawSymbol: row.rawSymbol, contractSizeUsd: row.contractSizeUsd,
    fundingRate: row.fundingRate, predictedFundingRate: row.predictedFundingRate ?? null,
    markPrice: row.markPrice, indexPrice: row.indexPrice ?? null, lastPrice: row.lastPrice,
    change24h: row.change24h, quoteVolume: row.quoteVolume, openInterest: row.openInterest,
    notionalValue: row.notionalValue, oiLoaded: row.oiLoaded, fundingInterval: row.fundingIntervalSeconds,
    assetCategory: row.assetCategory, bestBid: row.bestBid ?? undefined, bestAsk: row.bestAsk ?? undefined,
  };
}

export async function fetchBinanceRates(
  signal?: AbortSignal,
  fetchLinear = fetchBinanceSearchRates,
  fetchInverse = fetchBinanceCoinmCanonicalRates,
  onPartial?: () => void,
): Promise<SearchExchangeRate[]> {
  throwIfAborted(signal);
  const [linear, inverse] = await Promise.allSettled([fetchLinear(), fetchInverse(signal)]);
  throwIfAborted(signal);
  if (linear.status === "rejected" && inverse.status === "rejected") {
    throw new AggregateError([linear.reason, inverse.reason], "Binance USD-M and COIN-M market lists failed");
  }
  if (linear.status === "rejected" || inverse.status === "rejected") onPartial?.();
  if (linear.status === "rejected") console.warn("[Search] Binance USD-M market list failed:", linear.reason);
  if (inverse.status === "rejected") console.warn("[Search] Binance COIN-M market list failed:", inverse.reason);
  return [
    ...(linear.status === "fulfilled" ? linear.value : []),
    ...(inverse.status === "fulfilled" ? inverse.value.map(mapBinanceCoinmSearchRate) : []),
  ];
}

export async function hydrateSearchBinanceOpenInterest(
  rates: SearchExchangeRate[],
  signal?: AbortSignal,
  fetchLinear = hydrateBinanceOpenInterest,
  fetchInverse = fetchBinanceCoinmOpenInterest,
): Promise<Map<string, { openInterest: number; notionalValue: number }>> {
  const linearSymbols = new Set<string>();
  const inverseTargets = new Map<string, SearchExchangeRate>();
  for (const rate of rates) {
    if (rate.exchange !== "Binance") continue;
    if (isBinanceCoinmPerpSymbol(rate.rawSymbol)) inverseTargets.set(rate.rawSymbol, rate);
    else linearSymbols.add(rate.symbol);
  }
  const inverse = new Map<string, { openInterest: number; notionalValue: number }>();
  const queue = inverseTargets.entries();
  async function loadInverse() {
    for (const [id, rate] of queue) {
      throwIfAborted(signal);
      if (!rate.contractSizeUsd) continue;
      try {
        inverse.set(id, await fetchInverse(id, rate.contractSizeUsd, rate.markPrice, signal));
      } catch {
        throwIfAborted(signal);
      }
    }
  }
  const [linear] = await Promise.all([
    linearSymbols.size ? fetchLinear([...linearSymbols], signal) : Promise.resolve(new Map()),
    ...Array.from({ length: Math.min(2, inverseTargets.size) }, loadInverse),
  ]);
  throwIfAborted(signal);
  return new Map([...linear, ...inverse]);
}

/** Aster OI is per-contract (BTCUSDT and BTCUSDC share a base), so key by rawSymbol. */
export async function hydrateSearchAsterOpenInterest(
  rates: SearchExchangeRate[],
  signal?: AbortSignal,
  fetchOpenInterest: typeof fetchAsterOpenInterest = fetchAsterOpenInterest,
  limit = 80,
): Promise<Map<string, { openInterest: number; notionalValue: number }>> {
  const targets = rates.filter((rate) => rate.exchange === "Aster" && rate.rawSymbol).slice(0, limit);
  const result = new Map<string, { openInterest: number; notionalValue: number }>();
  let next = 0;
  const worker = async () => {
    while (next < targets.length) {
      throwIfAborted(signal);
      const rate = targets[next++];
      try {
        const openInterest = await fetchOpenInterest(rate.rawSymbol!, signal);
        const price = Number.isFinite(rate.markPrice) ? rate.markPrice : null;
        if (openInterest !== null && price !== null) {
          result.set(rate.rawSymbol!, { openInterest, notionalValue: openInterest * price });
        }
      } catch (error) {
        if (signal?.aborted) throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, targets.length) }, worker));
  return result;
}

// ==================== OKX Rates ====================

export function mapOkxSearchRate(row: CanonicalFundingRateRow): SearchExchangeRate {
  const id = row.rawSymbol;
  const expiry = id?.match(/-USD_UM_XPERP-(\d{6})$/)?.[1];
  const displaySymbol = expiry !== undefined
    ? `${row.symbol}USD UM X 合约 · 20${expiry.slice(0, 2)}.${expiry.slice(2, 4)}.${expiry.slice(4)}`
    : id?.endsWith("-USD-SWAP") ? `${row.symbol}USD CM 永续` : undefined;
  return {
    exchange: "OKX" as const,
    exchangeColor: "emerald",
    symbol: row.symbol,
    ...(displaySymbol === undefined ? {} : { displaySymbol }),
    rawSymbol: row.rawSymbol,
    fundingRate: row.fundingRate,
    predictedFundingRate: row.predictedFundingRate ?? null,
    markPrice: row.markPrice,
    indexPrice: row.indexPrice ?? null,
    lastPrice: row.lastPrice,
    change24h: row.change24h,
    quoteVolume: row.quoteVolume,
    openInterest: row.openInterest,
    notionalValue: row.notionalValue,
    fundingInterval: row.fundingIntervalSeconds,
    assetCategory: row.assetCategory,
    bestBid: row.bestBid ?? undefined,
    bestAsk: row.bestAsk ?? undefined,
  };
}

async function fetchOkxRates(signal?: AbortSignal): Promise<SearchExchangeRate[]> {
  return (await fetchOkxCanonicalRates(signal, { includeExtended: true })).map(mapOkxSearchRate);
}

// ==================== Bitget Rates ====================

export function mapBitgetSearchRate(row: CanonicalFundingRateRow): SearchExchangeRate {
  const category = getBitgetPerpCategory(row.rawSymbol ?? "");
  const displaySymbol = category === "COIN-FUTURES" ? `${row.symbol}USD CM 永续`
    : category === "USDC-FUTURES" ? `${row.symbol}USDC` : undefined;
  return {
    exchange: "Bitget",
    exchangeColor: "teal",
    symbol: row.symbol,
    ...(displaySymbol ? { displaySymbol } : {}),
    rawSymbol: row.rawSymbol,
    fundingRate: row.fundingRate,
    predictedFundingRate: row.predictedFundingRate ?? null,
    markPrice: row.markPrice,
    indexPrice: row.indexPrice ?? null,
    lastPrice: row.lastPrice,
    change24h: row.change24h,
    quoteVolume: row.quoteVolume,
    openInterest: row.openInterest,
    notionalValue: row.notionalValue,
    fundingInterval: row.fundingIntervalSeconds,
    assetCategory: row.assetCategory,
    bestBid: row.bestBid ?? undefined,
    bestAsk: row.bestAsk ?? undefined,
  };
}

export async function fetchBitgetRates(
  signal?: AbortSignal,
  fetchCategory: typeof fetchBitgetCanonicalRates = fetchBitgetCanonicalRates,
  onPartial?: () => void,
): Promise<SearchExchangeRate[]> {
  throwIfAborted(signal);
  const results = await Promise.allSettled(BITGET_PERP_CATEGORIES.map((category) => fetchCategory(signal, undefined, category)));
  throwIfAborted(signal);
  if (results.every((result) => result.status === "rejected")) {
    throw new AggregateError(results.map((result) => result.reason), "Bitget market lists failed");
  }
  if (results.some((result) => result.status === "rejected")) onPartial?.();
  return results.flatMap((result, index) => {
    if (result.status === "fulfilled") return result.value.map(mapBitgetSearchRate);
    console.warn(`[Search] Bitget ${BITGET_PERP_CATEGORIES[index]} market list failed:`, result.reason);
    return [];
  });
}

// ==================== Bybit Rates ====================

export function mapBybitSearchRate(row: CanonicalFundingRateRow): SearchExchangeRate {
  const displaySymbol = getBybitPerpCategory(row.rawSymbol) === "inverse" ? `${row.symbol}USD CM 永续`
    : isBybitUsdcPerpSymbol(row.rawSymbol) ? `${row.symbol}USDC` : undefined;
  return {
    exchange: "Bybit",
    exchangeColor: "orange",
    symbol: row.symbol,
    ...(displaySymbol ? { displaySymbol } : {}),
    rawSymbol: row.rawSymbol,
    fundingRate: row.fundingRate,
    predictedFundingRate: row.predictedFundingRate ?? null,
    markPrice: row.markPrice,
    indexPrice: row.indexPrice ?? null,
    lastPrice: row.lastPrice,
    change24h: row.change24h,
    quoteVolume: row.quoteVolume,
    openInterest: row.openInterest,
    notionalValue: row.notionalValue,
    fundingInterval: row.fundingIntervalSeconds,
    assetCategory: row.assetCategory,
    bestBid: row.bestBid ?? undefined,
    bestAsk: row.bestAsk ?? undefined,
  };
}

export async function fetchBybitRates(
  signal?: AbortSignal,
  fetchCategory: typeof fetchBybitCanonicalRates = fetchBybitCanonicalRates,
  onPartial?: () => void,
): Promise<SearchExchangeRate[]> {
  throwIfAborted(signal);
  const [linear, inverse] = await Promise.allSettled([
    fetchCategory(signal, undefined, "linear"),
    fetchCategory(signal, undefined, "inverse"),
  ]);
  throwIfAborted(signal);
  if (linear.status === "rejected" && inverse.status === "rejected") {
    throw new AggregateError([linear.reason, inverse.reason], "Bybit linear and inverse market lists failed");
  }
  if (linear.status === "rejected" || inverse.status === "rejected") onPartial?.();
  if (linear.status === "rejected") console.warn("[Search] Bybit linear market list failed:", linear.reason);
  if (inverse.status === "rejected") console.warn("[Search] Bybit inverse market list failed:", inverse.reason);
  return [
    ...(linear.status === "fulfilled" ? linear.value.map(mapBybitSearchRate) : []),
    ...(inverse.status === "fulfilled" ? inverse.value.map(mapBybitSearchRate) : []),
  ];
}

// ==================== Lighter Rates ====================

async function fetchLighterRates(
  fetchLighter: typeof lighterFetch = lighterFetch,
  signal?: AbortSignal,
): Promise<SearchExchangeRate[]> {
  const [fundingRes, statsRes, orderBookRes] = await Promise.allSettled([
    fetchLighter("funding-rates", "", { signal }),
    fetchLighter("exchangeStats", "", { signal }),
    fetchLighter("orderBookDetails", "filter=perp", { signal }),
  ]);
  throwIfAborted(signal);

  if (fundingRes.status !== "fulfilled" || !fundingRes.value.ok) {
    throw new Error("Lighter funding-rates fetch failed");
  }
  if (statsRes.status !== "fulfilled" || !statsRes.value.ok) {
    throw new Error("Lighter exchangeStats fetch failed");
  }

  const fundingData = await fundingRes.value.json();
  const statsData = await statsRes.value.json();

  const lighterRates: LighterFundingEntry[] = (fundingData.funding_rates || []).filter(
    (entry: LighterFundingEntry) => entry.exchange === "lighter",
  );

  const statsMap = new Map<string, LighterOrderBookStat>();
  for (const stat of statsData.order_book_stats || []) {
    statsMap.set(stat.symbol, stat);
  }

  const orderBookDetailsMap = new Map<number, { openInterest: number; lastPrice: number; indexPrice: number | null }>();
  if (orderBookRes.status === "fulfilled" && orderBookRes.value.ok) {
    try {
      const orderBookData = await orderBookRes.value.json();
      const details: LighterOrderBookDetail[] = orderBookData.order_book_details || [];
      for (const item of details) {
        const indexPrice = Number.parseFloat(String(item.index_price ?? ""));
        orderBookDetailsMap.set(item.market_id, {
          openInterest: parseFloat(String(item.open_interest || "0")),
          lastPrice: parseFloat(String(item.last_trade_price || "0")),
          indexPrice: Number.isFinite(indexPrice) && indexPrice > 0 ? indexPrice : null,
        });
      }
    } catch {
      // Ignore parse errors
    }
  }

  return lighterRates
    .filter((entry) => parseSearchFundingRate(entry.rate) !== null)
    .map((entry: LighterFundingEntry) => {
    const stat = statsMap.get(entry.symbol);
    const orderDetails = orderBookDetailsMap.get(entry.market_id);
    const lastPrice = orderDetails?.lastPrice || parseFloat(String(stat?.last_trade_price || "0"));
    const openInterest = orderDetails?.openInterest || 0;
    const notionalValue = openInterest * lastPrice;
    const fundingRate = parseSearchFundingRate(entry.rate);

    return {
      exchange: "Lighter" as const,
      exchangeColor: "purple",
      symbol: entry.symbol || `Market ${entry.market_id}`,
      rawSymbol: entry.symbol || `Market ${entry.market_id}`,
      marketId: entry.market_id,
      fundingRate: fundingRate as number,
      predictedFundingRate: fundingRate,
      markPrice: lastPrice,
      indexPrice: orderDetails?.indexPrice ?? null,
      lastPrice,
      change24h: parseFloat(String(stat?.daily_price_change || "0")),
      quoteVolume: parseFloat(String(stat?.daily_quote_token_volume || "0")),
      openInterest,
      notionalValue,
      fundingInterval: 3600,
      assetCategory: getLighterAssetCategory(entry.symbol || ""),
    };
    });
}

// ==================== Filter by Keyword ====================

export function filterByKeyword(
  rates: SearchExchangeRate[],
  keyword: string,
): SearchExchangeRate[] {
  if (!keyword.trim()) return rates;
  const lower = keyword.toLowerCase();
  return rates.filter((r) => r.symbol.toLowerCase().includes(lower));
}

// ==================== Fetch Detail for Single Symbol ====================

export interface SearchDetailDependencies {
  fetchBitgetCanonicalDetail: typeof fetchBitgetCanonicalDetail;
  fetchBybitCanonicalDetail: typeof fetchBybitCanonicalDetail;
  fetchLighter?: typeof lighterFetch;
  now?: () => number;
}

export interface SearchDetailOptions { priority?: "interactive" | "normal" | "background" }

const SEARCH_DETAIL_DEPENDENCIES: SearchDetailDependencies = {
  fetchBitgetCanonicalDetail,
  fetchBybitCanonicalDetail,
  fetchLighter: lighterFetch,
  now: Date.now,
};

export async function fetchDetailForSymbol(
  rate: SearchExchangeRate,
  signal?: AbortSignal,
  dependencies: SearchDetailDependencies = SEARCH_DETAIL_DEPENDENCIES,
  options: SearchDetailOptions = {},
): Promise<DetailResult> {
  switch (rate.exchange) {
    case "Variational Omni":
      return { lastSettlementRate: null, avgFundingRate2d: null, avgFundingRate7d: null, avgFundingRate30d: null, historicalVolatility: null, bidAskSpread: null };
    case "Hyperliquid":
      return fetchHyperliquidDetail(rate.rawSymbol ?? rate.symbol, rate.bestBid, rate.bestAsk, signal);
    case "Gate.io":
      return fetchGateioDetail(rate.symbol, rate.fundingInterval, rate.bestBid, rate.bestAsk, signal);
    case "Binance":
      return fetchBinanceDetail(rate, signal);
    case "OKX":
      return fetchOkxDetail(rate.rawSymbol ?? `${rate.symbol}-USDT-SWAP`, rate.fundingInterval, rate.bestBid, rate.bestAsk, signal);
    case "Bitget":
      return fetchBitgetDetail(rate, signal, dependencies.fetchBitgetCanonicalDetail, options.priority);
    case "Bybit":
      return fetchBybitDetail(rate, signal, dependencies.fetchBybitCanonicalDetail);
    case "Kraken": {
      if (!rate.rawSymbol) throw new TypeError("Kraken rawSymbol is required");
      const now = (dependencies.now ?? Date.now)();
      const [history, candles] = await Promise.all([
        fetchKrakenFunding(rate.rawSymbol, now, signal),
        fetchKrakenCandles(rate.rawSymbol, "1d", signal, 30),
      ]);
      const averages = computeAvgFundingRates(history.map((h) => ({ time: h.time, fundingRate: h.rate })), 3600, now + 1, { requireWindowCoverage: true });
      return {
        lastSettlementRate: history.at(-1)?.rate ?? null,
        avgFundingRate2d: averages.avg2d, avgFundingRate7d: averages.avg7d, avgFundingRate30d: averages.avg30d,
        historicalVolatility: calculateSearchHistoricalVolatility(candles.slice(-30)),
        bidAskSpread: computeBidAskSpread(rate.bestBid, rate.bestAsk),
      };
    }
    case "Aster": {
      if (!rate.rawSymbol) throw new TypeError("Aster rawSymbol is required");
      const now = (dependencies.now ?? Date.now)();
      const [history, candles] = await Promise.all([
        fetchAsterFunding(rate.rawSymbol, signal),
        fetchAsterCandles(rate.rawSymbol, "1d", 30, signal),
      ]);
      const averages = computeAvgFundingRates(history.map((h) => ({ time: h.time, fundingRate: h.rate })), rate.fundingInterval, now, { requireWindowCoverage: true });
      return {
        lastSettlementRate: history.filter((h) => h.time <= now).at(-1)?.rate ?? null,
        avgFundingRate2d: averages.avg2d, avgFundingRate7d: averages.avg7d, avgFundingRate30d: averages.avg30d,
        historicalVolatility: calculateSearchHistoricalVolatility(candles),
        bidAskSpread: computeBidAskSpread(rate.bestBid, rate.bestAsk),
      };
    }
    case "Lighter":
      return fetchLighterDetail(
        rate.marketId,
        rate.symbol,
        rate.bestBid,
        rate.bestAsk,
        signal,
        dependencies.fetchLighter ?? lighterFetch,
        dependencies.now ?? Date.now,
      );
  }
}

/** Bitget display symbols are not transport identifiers. */
export function requireBitgetRawSymbol(
  rate: Pick<SearchExchangeRate, "exchange" | "symbol" | "rawSymbol">,
): string {
  if (rate.exchange !== "Bitget") {
    return rate.rawSymbol ?? rate.symbol;
  }
  if (typeof rate.rawSymbol !== "string" || rate.rawSymbol.trim().length === 0) {
    throw new TypeError(`Bitget rawSymbol is required for ${rate.symbol}`);
  }
  return rate.rawSymbol;
}

/** Bybit display symbols are not transport identifiers either (raw BTCUSDT). */
export function requireBybitRawSymbol(
  rate: Pick<SearchExchangeRate, "exchange" | "symbol" | "rawSymbol">,
): string {
  if (typeof rate.rawSymbol !== "string" || rate.rawSymbol.trim().length === 0) {
    throw new TypeError(`Bybit rawSymbol is required for ${rate.symbol}`);
  }
  return rate.rawSymbol;
}

// ==================== Bitget Detail ====================

async function fetchBitgetDetail(
  rate: SearchExchangeRate,
  signal?: AbortSignal,
  fetchCanonicalDetail: typeof fetchBitgetCanonicalDetail = fetchBitgetCanonicalDetail,
  priority: SearchDetailOptions["priority"] = "normal",
): Promise<DetailResult> {
  const nowMs = Date.now();
  const rawSymbol = requireBitgetRawSymbol(rate);
  const detail = await fetchCanonicalDetail({
    symbol: rate.symbol,
    rawSymbol,
    marketKey: rawSymbol,
    fundingIntervalSeconds: rate.fundingInterval,
    bestBid: rate.bestBid,
    bestAsk: rate.bestAsk,
  }, "1d", { now: nowMs, signal, priority });
  const fundingHistory = detail.fundingHistory.map((item) => ({
    time: item.timestamp,
    fundingRate: String(item.fundingRate),
  }));
  const historicalVolatility = calculateSearchHistoricalVolatility(detail.candles);
  const { avg2d, avg7d, avg30d } = computeAvgFundingRates(fundingHistory, rate.fundingInterval, nowMs, {
    requireWindowCoverage: true,
  });

  return {
    lastSettlementRate: detail.lastSettlementRate,
    avgFundingRate2d: avg2d,
    historicalVolatility,
    bidAskSpread: detail.bidAskSpread ?? computeBidAskSpread(rate.bestBid, rate.bestAsk),
    avgFundingRate7d: avg7d,
    avgFundingRate30d: avg30d,
  };
}

// ==================== Bybit Detail ====================

async function fetchBybitDetail(
  rate: SearchExchangeRate,
  signal?: AbortSignal,
  fetchCanonicalDetail: typeof fetchBybitCanonicalDetail = fetchBybitCanonicalDetail,
): Promise<DetailResult> {
  const nowMs = Date.now();
  const rawSymbol = requireBybitRawSymbol(rate);
  const detail = await fetchCanonicalDetail({
    symbol: rate.symbol,
    rawSymbol,
    marketKey: rawSymbol,
    fundingIntervalSeconds: rate.fundingInterval,
    bestBid: rate.bestBid,
    bestAsk: rate.bestAsk,
  }, "1d", { now: nowMs, signal });
  const fundingHistory = detail.fundingHistory.map((item) => ({
    time: item.timestamp,
    fundingRate: String(item.fundingRate),
  }));
  const historicalVolatility = calculateSearchHistoricalVolatility(detail.candles);
  const { avg2d, avg7d, avg30d } = computeAvgFundingRates(fundingHistory, rate.fundingInterval, nowMs, {
    requireWindowCoverage: true,
  });

  return {
    lastSettlementRate: detail.lastSettlementRate,
    avgFundingRate2d: avg2d,
    historicalVolatility,
    bidAskSpread: detail.bidAskSpread ?? computeBidAskSpread(rate.bestBid, rate.bestAsk),
    avgFundingRate7d: avg7d,
    avgFundingRate30d: avg30d,
  };
}

// ==================== Hyperliquid Detail ====================

async function fetchHyperliquidDetail(
  symbol: string,
  bestBid?: number,
  bestAsk?: number,
  signal?: AbortSignal,
): Promise<DetailResult> {
  const nowMs = Date.now();
  const fundingStartMs = Math.max(0, nowMs - 30 * DAY_MS - 60 * 60 * 1000);
  const [candles, fundingHistory, l2Top] = await Promise.all([
    hlGetCandleSnapshot(symbol, "1d", 30, signal),
    hlGetFundingHistoryRange(symbol, fundingStartMs, nowMs, signal),
    fetchL2BookBestBidAsk(symbol, signal),
  ]);

  throwIfAborted(signal);

  const historicalVolatility = calculateSearchHistoricalVolatility(candles);
  const { avg2d, avg7d, avg30d } = computeAvgFundingRates(fundingHistory, 3600, nowMs, {
    requireWindowCoverage: true,
  });
  const latestSettledRate = fundingHistory.length > 0
    ? Number.parseFloat(fundingHistory[fundingHistory.length - 1]?.fundingRate ?? "")
    : Number.NaN;

  return {
    lastSettlementRate: Number.isFinite(latestSettledRate) ? latestSettledRate : null,
    avgFundingRate2d: avg2d,
    historicalVolatility,
    bidAskSpread: computeBidAskSpread(l2Top?.bestBid, l2Top?.bestAsk) ?? computeBidAskSpread(bestBid, bestAsk),
    avgFundingRate7d: avg7d,
    avgFundingRate30d: avg30d,
  };
}

// ==================== Gate.io Detail ====================

async function fetchGateioDetail(
  symbol: string,
  fundingIntervalSeconds: number,
  bestBid?: number,
  bestAsk?: number,
  signal?: AbortSignal,
): Promise<DetailResult> {
  const nowMs = Date.now();
  const detail = await fetchGateCanonicalDetail(symbol, "1d", fundingIntervalSeconds, bestBid, bestAsk, signal, { asOf: nowMs });
  const candles = detail.candles.map((item) => ({ close: item.close }));
  const fundingHistory = detail.fundingHistory.map((item) => ({
    time: item.timestamp,
    fundingRate: String(item.fundingRate),
  }));
  const historicalVolatility = calculateSearchHistoricalVolatility(candles);
  const { avg2d, avg7d, avg30d } = computeAvgFundingRates(fundingHistory, fundingIntervalSeconds, nowMs, {
    requireWindowCoverage: true,
  });

  return {
    lastSettlementRate: Number.isFinite(detail.lastSettlementRate) ? detail.lastSettlementRate : null,
    avgFundingRate2d: avg2d,
    historicalVolatility,
    bidAskSpread: detail.bidAskSpread ?? computeBidAskSpread(bestBid, bestAsk),
    avgFundingRate7d: avg7d,
    avgFundingRate30d: avg30d,
  };
}

// ==================== Binance Detail ====================

async function fetchBinanceDetail(
  rate: SearchExchangeRate,
  signal?: AbortSignal,
): Promise<DetailResult> {
  const nowMs = Date.now();
  const detail = mapBinanceDetailToMetrics(await (isBinanceCoinmPerpSymbol(rate.rawSymbol)
    ? fetchBinanceCoinmCanonicalDetail(rate.rawSymbol, "1d", signal, rate.contractSizeUsd)
    : fetchBinanceCanonicalDetail(rate.symbol, "1d", signal)));
  const candles = detail.candles.map((item) => ({ close: item.close }));
  const fundingHistory = detail.fundingHistory.map((item) => ({
    time: item.timestamp,
    fundingRate: String(item.fundingRate),
  }));
  const historicalVolatility = calculateSearchHistoricalVolatility(candles);
  const { avg2d, avg7d, avg30d } = computeAvgFundingRates(fundingHistory, rate.fundingInterval, nowMs, {
    requireWindowCoverage: true,
  });

  return {
    lastSettlementRate: Number.isFinite(detail.lastSettlementRate) ? detail.lastSettlementRate : null,
    avgFundingRate2d: avg2d,
    historicalVolatility,
    bidAskSpread: computeBidAskSpread(rate.bestBid, rate.bestAsk),
    avgFundingRate7d: avg7d,
    avgFundingRate30d: avg30d,
  };
}

// ==================== OKX Detail ====================

async function fetchOkxDetail(
  rawSymbol: string,
  fundingIntervalSeconds: number,
  bestBid?: number,
  bestAsk?: number,
  signal?: AbortSignal,
): Promise<DetailResult> {
  const nowMs = Date.now();
  const detail = mapOkxDetailToMetrics(
    await fetchOkxCanonicalDetail(rawSymbol, "1d", fundingIntervalSeconds, signal, { asOf: nowMs }),
  );
  const fundingHistory = detail.fundingHistory
    .map((item) => ({
      time: item.timestamp,
      fundingRate: String(item.fundingRate),
    }));
  const candles = detail.candles.map((item) => ({ close: item.close }));
  const historicalVolatility = calculateSearchHistoricalVolatility(candles);
  const { avg2d, avg7d, avg30d } = computeAvgFundingRates(fundingHistory, fundingIntervalSeconds, nowMs, {
    requireWindowCoverage: true,
  });

  return {
    lastSettlementRate: Number.isFinite(detail.lastSettlementRate) ? detail.lastSettlementRate : null,
    avgFundingRate2d: avg2d,
    historicalVolatility,
    bidAskSpread: computeBidAskSpread(bestBid, bestAsk),
    avgFundingRate7d: avg7d,
    avgFundingRate30d: avg30d,
  };
}

// ==================== Lighter Detail ====================

const LIGHTER_DETAIL_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
export const LIGHTER_DETAIL_FUNDING_COUNT = 721;

/** Build Lighter detail query strings with the API's mixed timestamp units. */
export function buildLighterDetailQueries(
  marketId: number,
  nowMs: number,
): { candles: string; fundings: string } {
  const startMs = nowMs - LIGHTER_DETAIL_WINDOW_MS;
  // Fetch one hourly settlement before the requested window so coverage can be
  // proven even when the 30-day boundary falls between exchange settlements.
  const fundingStartSeconds = Math.floor((startMs - 60 * 60 * 1000) / 1000);
  const endSeconds = Math.floor(nowMs / 1000);
  return {
    candles: `market_id=${marketId}&resolution=1d&start_timestamp=${startMs}&end_timestamp=${nowMs}&count_back=30`,
    fundings: `market_id=${marketId}&resolution=1h&start_timestamp=${fundingStartSeconds}&end_timestamp=${endSeconds}&count_back=${LIGHTER_DETAIL_FUNDING_COUNT}`,
  };
}

export const buildLighterDetailQuery = buildLighterDetailQueries;

async function fetchLighterDetail(
  marketId: number | undefined,
  symbol: string,
  bestBid?: number,
  bestAsk?: number,
  signal?: AbortSignal,
  fetchLighter: typeof lighterFetch = lighterFetch,
  now: () => number = Date.now,
): Promise<DetailResult> {
  let resolvedMarketId = marketId ?? null;

if (resolvedMarketId === null) {
    try {
      const fundingRes = await fetchLighter("funding-rates", "", { signal });
      if (fundingRes.ok) {
        const fundingData = await fundingRes.json();
        throwIfAborted(signal);
        const entry = (fundingData.funding_rates || []).find(
          (e: LighterFundingEntry) => e.exchange === "lighter" && e.symbol === symbol,
        );
        if (entry) resolvedMarketId = entry.market_id;
      }
    } catch (error) {
      if (!(isAbortLikeError(error) || signal?.aborted)) {
        console.warn(`[Search] Failed to resolve Lighter marketId for ${symbol}:`, error);
      }
    }
  }

  throwIfAborted(signal);
  if (resolvedMarketId === null) {
    return {
      lastSettlementRate: null,
      avgFundingRate2d: null,
      historicalVolatility: null,
      bidAskSpread: computeBidAskSpread(bestBid, bestAsk),
      avgFundingRate7d: null,
      avgFundingRate30d: null,
    };
  }

  const nowMs = now();
  const queries = buildLighterDetailQueries(resolvedMarketId, nowMs);

  const [candlesRes, fundingRes, orderBookRes] = await Promise.allSettled([
    fetchLighter("candles", queries.candles, { signal }),
    fetchLighter("fundings", queries.fundings, { signal }),
    fetchLighter("orderBookOrders", `market_id=${resolvedMarketId}&limit=1`, { signal }),
  ]);

  throwIfAborted(signal);

  // Parse candles
  let candles: Array<{ close: string }> = [];
  if (candlesRes.status === "fulfilled" && candlesRes.value.ok) {
    try {
      const candlesData = await candlesRes.value.json();
      throwIfAborted(signal);
      const candleArray: LighterCandle[] = candlesData.c || candlesData.candlesticks || candlesData;
      if (Array.isArray(candleArray)) {
        candles = candleArray.map((item) => ({
          close: String(item.c ?? "0"),
        }));
      }
    } catch (error) {
      if (isAbortLikeError(error) || signal?.aborted) throwIfAborted(signal);
      // Candles are optional for the funding detail.
    }
  }

  // Parse funding history
  if (fundingRes.status !== "fulfilled") {
    throwIfAborted(signal);
    throw fundingRes.reason;
  }
  if (!fundingRes.value.ok) {
    throw new Error("Lighter funding history request failed");
  }

  let fundingData: unknown;
  try {
    fundingData = await fundingRes.value.json();
    throwIfAborted(signal);
  } catch (error) {
    if (isAbortLikeError(error) || signal?.aborted) throwIfAborted(signal);
    throw error;
  }

  const fundingArray = Array.isArray(fundingData)
    ? fundingData
    : fundingData !== null && typeof fundingData === "object" &&
        Array.isArray((fundingData as { fundings?: unknown }).fundings)
      ? (fundingData as { fundings: unknown[] }).fundings
      : null;
  if (fundingArray === null) {
    throw new Error("Invalid Lighter funding history response");
  }

  const fundingHistory: { time: number; fundingRate: string; rate: number; timestamp: number; direction: string }[] = fundingArray.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const raw = item as Partial<LighterFundingEntryRaw>;
    const rate = parseSearchFundingRate(raw.rate);
    const timestamp = Number(raw.timestamp);
    if (rate === null || !Number.isFinite(timestamp)) return [];
    const direction = raw.direction || "long";
    const signedRate = direction === "short" ? -rate : rate;
    return [{
      time: timestamp * 1000,
      fundingRate: String(signedRate),
      rate: signedRate,
      timestamp,
      direction,
    }];
  });
  if (fundingArray.length > 0 && fundingHistory.length === 0) {
    throw new Error("Invalid Lighter funding history response");
  }

  let liveBestBid: number | undefined;
  let liveBestAsk: number | undefined;
  let bidAskSpread = computeBidAskSpread(bestBid, bestAsk);
  if (orderBookRes.status === "fulfilled" && orderBookRes.value.ok) {
    try {
      const orderBookData = await orderBookRes.value.json();
      throwIfAborted(signal);
      const parsedBestAsk = orderBookData.asks?.[0]?.price ? parseFloat(orderBookData.asks[0].price) : null;
      const parsedBestBid = orderBookData.bids?.[0]?.price ? parseFloat(orderBookData.bids[0].price) : null;
      liveBestAsk = parsedBestAsk != null && Number.isFinite(parsedBestAsk) && parsedBestAsk > 0
        ? parsedBestAsk
        : undefined;
      liveBestBid = parsedBestBid != null && Number.isFinite(parsedBestBid) && parsedBestBid > 0
        ? parsedBestBid
        : undefined;
      const liveSpread = computeBidAskSpread(liveBestBid, liveBestAsk);
      if (liveSpread !== null) {
        bidAskSpread = liveSpread;
      }
    } catch {
      // ignore parse errors
    }
  }

  throwIfAborted(signal);

  const historicalVolatility = calculateSearchHistoricalVolatility(candles);
  // Lighter's history is hourly percentage points; keep the legacy hourly
  // reference unit used by its UI/strategy consumers.
  const { avg2d, avg7d, avg30d } = computeAvgFundingRates(fundingHistory, 3600, nowMs, {
    requireWindowCoverage: true,
  });

  // Derive latest settled rate from the funding history we already fetched
  // (matches the normalization in fetchLatestSettledFundingRateInWindow: /12.5).
  // Avoids a separate /fundings round-trip per symbol.
  let lastSettlementRateValue: number | null = null;
  if (fundingHistory.length > 0) {
    const latest = fundingHistory.reduce((acc, item) => (item.timestamp > acc.timestamp ? item : acc));
    const normalized = latest.rate / 12.5;
    if (Number.isFinite(normalized)) {
      lastSettlementRateValue = normalized;
    }
  }

  return {
    lastSettlementRate: lastSettlementRateValue,
    avgFundingRate2d: avg2d,
    historicalVolatility,
    bidAskSpread,
    bestBid: liveBestBid,
    bestAsk: liveBestAsk,
    avgFundingRate7d: avg7d,
    avgFundingRate30d: avg30d,
  };
}

// ==================== Batch Fetch with Concurrency Control ====================

export interface ProgressiveDetailLanes {
  generic: SearchExchangeRate[];
  lighter: SearchExchangeRate[];
  bitget: SearchExchangeRate[];
  bybit: SearchExchangeRate[];
  okx: SearchExchangeRate[];
}

export function partitionProgressiveDetailRates(
  rates: readonly SearchExchangeRate[],
): ProgressiveDetailLanes {
  const lanes: ProgressiveDetailLanes = { generic: [], lighter: [], bitget: [], bybit: [], okx: [] };
  for (const rate of rates) {
    if (rate.exchange === "Lighter") lanes.lighter.push(rate);
    else if (rate.exchange === "Bitget") lanes.bitget.push(rate);
    else if (rate.exchange === "Bybit") lanes.bybit.push(rate);
    else if (rate.exchange === "OKX") lanes.okx.push(rate);
    else lanes.generic.push(rate);
  }
  return lanes;
}

type DetailFetcher = (rate: SearchExchangeRate, signal?: AbortSignal) => Promise<DetailResult>;

function waitForDetailDelay(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (delayMs <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(done, delayMs);
    function cleanup() { signal?.removeEventListener("abort", aborted); }
    function done() { cleanup(); resolve(); }
    function aborted() {
      clearTimeout(timer);
      cleanup();
      reject(new DOMException("The operation was aborted.", "AbortError"));
    }
    signal?.addEventListener("abort", aborted, { once: true });
  });
}

export async function batchFetchDetails(
  rates: SearchExchangeRate[],
  onUpdate: (rate: SearchExchangeRate, detail: DetailResult) => void,
  signal?: AbortSignal,
  concurrency: number = 4,
  delayMs: number = 0,
  fetchDetail: DetailFetcher = fetchDetailForSymbol,
): Promise<void> {
  const queue = [...rates];
  const inFlight: Promise<void>[] = [];

  async function processOne(rate: SearchExchangeRate): Promise<void> {
    try {
      // Mark as loading
      onUpdate(rate, {
        lastSettlementRate: null,
        avgFundingRate2d: null,
        historicalVolatility: null,
        bidAskSpread: null,
        avgFundingRate7d: null,
        avgFundingRate30d: null,
      });

      await waitForDetailDelay(delayMs, signal);

      const detail = await fetchDetail(rate, signal);

      if (signal?.aborted) return;

      onUpdate(rate, detail);
    } catch (error) {
      if (isAbortLikeError(error) || signal?.aborted) {
        return;
      }

      console.warn(`[Search] Detail fetch failed for ${rate.symbol}:`, error);
      if (!signal?.aborted) {
        onUpdate(rate, {
          lastSettlementRate: null,
          avgFundingRate2d: null,
          historicalVolatility: null,
          bidAskSpread: null,
          avgFundingRate7d: null,
          avgFundingRate30d: null,
        });
      }
    }
  }

  while (queue.length > 0 || inFlight.length > 0) {
    // Fill up to concurrency limit
    while (inFlight.length < concurrency && queue.length > 0) {
      const rate = queue.shift()!;
      const promise = processOne(rate).then(() => {
        const idx = inFlight.indexOf(promise);
        if (idx !== -1) inFlight.splice(idx, 1);
      });
      inFlight.push(promise);
    }

    if (inFlight.length > 0) {
      await Promise.race(inFlight);
    }

    if (signal?.aborted) break;
  }
}
