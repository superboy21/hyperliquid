import type { CanonicalCandlePoint, CanonicalFundingDetail, CanonicalFundingHistoryPoint, CanonicalFundingRateRow } from "@/lib/types";
import { runDirectFirst } from "@/lib/utils/direct-first";

export type BinanceCoinmInterval = "1w" | "1d" | "4h" | "1h" | "5m" | "1m";
export type BinanceCoinmRow = CanonicalFundingRateRow & { contractSizeUsd: number; nextFundingTime: number | null };
type Instrument = { symbol: string; baseAsset: string; quoteAsset: string; marginAsset: string; contractType: string; contractStatus: string; contractSize: number };
type Entry = Record<string, unknown>;
const BASE = "https://dapi.binance.com/dapi/v1";

export function binanceCoinmFetch(endpoint: string, query: string, init: RequestInit = {}, directTimeoutMs = 10_000): Promise<Response> {
  const suffix = query ? `?${query}` : "";
  const proxy = `/api/binance-coinm?endpoint=${encodeURIComponent(endpoint)}${query ? `&${query}` : ""}`;
  return runDirectFirst({
    signal: init.signal ?? undefined,
    directTimeoutMs,
    direct: (signal) => fetch(`${BASE}/${endpoint}${suffix}`, { ...init, signal }),
    proxy: () => fetch(proxy, { ...init, cache: "no-store" }),
  });
}

function num(value: unknown): number | null {
  if ((typeof value === "string" && value.trim() === "") || value === null || value === undefined || (typeof value !== "string" && typeof value !== "number")) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
async function json(endpoint: string, query = "", signal?: AbortSignal): Promise<unknown> {
  const response = await binanceCoinmFetch(endpoint, query, { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`Binance COIN-M ${endpoint}: HTTP ${response.status}`);
  return response.json();
}
function array(value: unknown, endpoint: string): Entry[] {
  if (!Array.isArray(value)) throw new Error(`Binance COIN-M ${endpoint}: invalid response`);
  return value.filter((row): row is Entry => !!row && typeof row === "object" && !Array.isArray(row));
}
function instruments(value: unknown): Instrument[] {
  if (!value || typeof value !== "object" || !Array.isArray((value as { symbols?: unknown }).symbols)) throw new Error("Binance COIN-M exchangeInfo: invalid response");
  return ((value as { symbols: Instrument[] }).symbols).filter((item) =>
    item && item.contractType === "PERPETUAL" && item.contractStatus === "TRADING"
    && item.quoteAsset === "USD" && item.marginAsset === item.baseAsset
    && item.symbol === `${item.baseAsset}USD_PERP` && (num(item.contractSize) ?? 0) > 0);
}
let instrumentCache: { expires: number; rows: Instrument[] } | null = null;
/** Clear cached exchange metadata, primarily for isolated tests. */
export function clearBinanceCoinmInstrumentCache(): void { instrumentCache = null; }
async function getInstruments(signal?: AbortSignal): Promise<Instrument[]> {
  if (signal?.aborted) throw signal.reason;
  if (instrumentCache && instrumentCache.expires > Date.now()) return instrumentCache.rows;
  const rows = instruments(await json("exchangeInfo", "", signal));
  instrumentCache = { expires: Date.now() + 300_000, rows };
  return rows;
}
export async function getBinanceCoinmContractSize(symbol: string, signal?: AbortSignal): Promise<number | null> {
  return (await getInstruments(signal)).find((item) => item.symbol === symbol)?.contractSize ?? null;
}

export async function fetchBinanceCoinmCanonicalRates(signal?: AbortSignal): Promise<BinanceCoinmRow[]> {
  const optional = async (endpoint: string): Promise<Entry[]> => {
    try { return array(await json(endpoint, "", signal), endpoint); }
    catch (error) { if (signal?.aborted) throw error; return []; }
  };
  const [info, premiumsRaw, tickerRows, fundingRows, bookRows] = await Promise.all([
    getInstruments(signal), json("premiumIndex", "", signal), optional("ticker/24hr"), optional("fundingInfo"), optional("ticker/bookTicker"),
  ]);
  const premiums = new Map(array(premiumsRaw, "premiumIndex").map((v) => [v.symbol, v]));
  const tickers = new Map(tickerRows.map((v) => [v.symbol, v]));
  const funding = new Map(fundingRows.map((v) => [v.symbol, v]));
  const books = new Map(bookRows.map((v) => [v.symbol, v]));
  return info.flatMap((instrument) => {
    const p = premiums.get(instrument.symbol);
    const ticker = tickers.get(instrument.symbol);
    const rate = num(p?.lastFundingRate);
    if (!p || rate === null) return [];
    const markValue = num(p.markPrice);
    const mark = markValue !== null && markValue > 0 ? markValue : 0;
    const interval = num(funding.get(instrument.symbol)?.fundingIntervalHours);
    const bid = num(books.get(instrument.symbol)?.bidPrice);
    const ask = num(books.get(instrument.symbol)?.askPrice);
    const volume = num(ticker?.volume);
    const last = num(ticker?.lastPrice);
    const index = num(p.indexPrice);
    const next = num(p.nextFundingTime);
    const snapshotTime = num(p.time);
    return [{
      exchange: "binance", transportMode: "native", symbol: instrument.baseAsset,
      rawSymbol: instrument.symbol, marketKey: instrument.symbol,
      contractSizeUsd: Number(instrument.contractSize), nextFundingTime: next !== null && next > 0 ? next : null,
      fundingRate: rate, predictedFundingRate: next !== null && snapshotTime !== null && snapshotTime > 0 && next > snapshotTime ? rate : null, lastSettlementRate: null,
      settlementHydrationKey: `binance-coinm:${instrument.symbol}`,
      markPrice: mark, indexPrice: index !== null && index > 0 ? index : null, lastPrice: last !== null && last > 0 ? last : mark,
      change24h: num(ticker?.priceChangePercent) ?? 0,
      quoteVolume: volume !== null && volume >= 0 && Number.isFinite(volume * Number(instrument.contractSize)) ? volume * Number(instrument.contractSize) : 0,
      openInterest: 0, notionalValue: 0, oiLoaded: false,
      fundingIntervalSeconds: interval && interval > 0 ? interval * 3600 : 28800,
      assetCategory: "Crypto",
      bestBid: bid !== null && ask !== null && bid > 0 && ask >= bid ? bid : null,
      bestAsk: bid !== null && ask !== null && bid > 0 && ask >= bid ? ask : null,
    } satisfies BinanceCoinmRow];
  });
}

export async function fetchBinanceCoinmOpenInterest(rawSymbol: string, contractSizeUsd: number, markPrice: number, signal?: AbortSignal): Promise<{ openInterest: number; notionalValue: number }> {
  if (!Number.isFinite(contractSizeUsd) || !(contractSizeUsd > 0) || !Number.isFinite(markPrice) || !(markPrice > 0)) throw new Error("Invalid COIN-M contract size or mark price");
  const data = await json("openInterest", new URLSearchParams({ symbol: rawSymbol }).toString(), signal) as Entry;
  const contracts = num(data?.openInterest);
  if (data?.symbol !== rawSymbol || contracts === null || contracts < 0) throw new Error("Invalid COIN-M open interest");
  const notionalValue = contracts * contractSizeUsd;
  if (!Number.isFinite(notionalValue)) throw new Error("Invalid COIN-M open interest");
  return { openInterest: notionalValue / markPrice, notionalValue };
}

export async function fetchBinanceCoinmCandles(rawSymbol: string, interval: BinanceCoinmInterval, contractSizeUsd: number, signal?: AbortSignal, limit = 1500): Promise<CanonicalCandlePoint[]> {
  if (!Number.isFinite(contractSizeUsd) || !(contractSizeUsd > 0) || !Number.isInteger(limit) || limit < 1 || limit > 1500) throw new Error("Invalid COIN-M contract size or candle limit");
  const payload = await json("klines", new URLSearchParams({ symbol: rawSymbol, interval, limit: String(limit) }).toString(), signal);
  if (!Array.isArray(payload)) throw new Error("Invalid COIN-M candles");
  return payload.filter((v): v is unknown[] => Array.isArray(v) && v.length >= 8 && (num(v[0]) ?? 0) > 0 && (num(v[6]) ?? 0) > 0 && (num(v[5]) ?? -1) >= 0 && (num(v[7]) ?? -1) >= 0 && Number.isFinite(Number(v[5]) * contractSizeUsd))
    .map((v) => ({ openTime: Number(v[0]), closeTime: Number(v[6]), open: String(v[1]), high: String(v[2]), low: String(v[3]), close: String(v[4]), volume: String(v[7]), quoteVolume: String(Number(v[5]) * contractSizeUsd) }))
    .sort((a, b) => a.openTime - b.openTime);
}

export async function fetchBinanceCoinmFundingHistory(rawSymbol: string, signal?: AbortSignal, startTime = Date.now() - 30 * 86400_000, endTime = Date.now()): Promise<Array<CanonicalFundingHistoryPoint & { markPrice?: number }>> {
  const result = new Map<number, CanonicalFundingHistoryPoint & { markPrice?: number }>();
  let end = endTime;
  for (let page = 0; page < 100 && end >= startTime; page++) {
    const query = new URLSearchParams({ symbol: rawSymbol, limit: "1000", endTime: String(end) });
    const rows = array(await json("fundingRate", query.toString(), signal), "fundingRate");
    let oldest = Infinity;
    for (const row of rows) {
      if (row.symbol !== rawSymbol) continue;
      const timestamp = num(row.fundingTime), fundingRate = num(row.fundingRate), markPrice = num(row.markPrice);
      if (timestamp === null || timestamp <= 0) continue;
      oldest = Math.min(oldest, timestamp);
      if (fundingRate !== null && timestamp >= startTime && timestamp <= endTime) result.set(timestamp, { timestamp, fundingRate, ...(markPrice !== null && markPrice > 0 ? { markPrice } : {}) });
    }
    // The live endpoint caps responses at 500 despite the documented 1000.
    if (rows.length < 500 || !Number.isFinite(oldest) || oldest <= startTime || oldest > end) break;
    end = oldest - 1;
  }
  return [...result.values()].sort((a, b) => a.timestamp - b.timestamp);
}

export async function fetchBinanceCoinmCanonicalDetail(rawSymbol: string, interval: BinanceCoinmInterval, signal?: AbortSignal, contractSizeUsd?: number): Promise<CanonicalFundingDetail> {
  const size = contractSizeUsd ?? await getBinanceCoinmContractSize(rawSymbol, signal);
  if (!size) throw new Error("Unknown COIN-M contract");
  const [candles, fundingHistory] = await Promise.all([
    fetchBinanceCoinmCandles(rawSymbol, interval, size, signal, 30),
    fetchBinanceCoinmFundingHistory(rawSymbol, signal, Date.now() - 31 * 86400_000),
  ]);
  return { exchange: "binance", transportMode: "native", symbol: rawSymbol.replace(/USD_PERP$/, ""), rawSymbol, marketKey: rawSymbol, candles, fundingHistory, lastSettlementRate: fundingHistory.at(-1)?.fundingRate ?? null, bidAskSpread: null };
}
