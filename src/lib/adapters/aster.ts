import type { SearchExchangeRate } from "../search";
import { runDirectFirst } from "../utils/direct-first";

type Row = Record<string, unknown>;
const object = (v: unknown): Row | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Row : null;
const number = (v: unknown): number | null => {
  if ((typeof v !== "number" && typeof v !== "string") || (typeof v === "string" && !v.trim())) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Direct first; the same-origin endpoint is the fallback for browser network restrictions. */
export function asterFetch(endpoint: string, params = "", init?: RequestInit, market: "perp" | "spot" = "perp"): Promise<Response> {
  const query = params ? `?${params}` : "";
  const base = market === "perp" ? "https://fapi.asterdex.com/fapi/v1" : "https://sapi.asterdex.com/api/v1";
  const proxy = `/api/aster?action=${encodeURIComponent(endpoint)}&market=${market}${params ? `&${params}` : ""}`;
  // Live check (2026-12-05): perp `fundingRate` alone omits CORS headers, so a
  // browser direct attempt always fails; go straight to the same-origin proxy.
  if (market === "perp" && endpoint === "fundingRate" && typeof window !== "undefined") {
    return fetch(proxy, { ...init, cache: "no-store" });
  }
  return runDirectFirst({
    signal: init?.signal ?? undefined,
    directTimeoutMs: 10_000,
    direct: (signal) => fetch(`${base}/${endpoint}${query}`, { ...init, signal }),
    proxy: () => fetch(proxy, { ...init, cache: "no-store" }),
  });
}

async function json(endpoint: string, params = "", signal?: AbortSignal): Promise<unknown> {
  const response = await asterFetch(endpoint, params, { signal });
  if (!response.ok) throw new Error(`Aster ${endpoint} failed (${response.status})`);
  return response.json();
}

function indexed(values: unknown[]): Map<string, Row> {
  return new Map(values.flatMap((v) => {
    const r = object(v);
    return r && typeof r.symbol === "string" ? [[r.symbol, r] as const] : [];
  }));
}

export function mapAsterRates(instruments: unknown[], premiums: unknown[], intervals: unknown[], tickers: unknown[], books: unknown[] = []): SearchExchangeRate[] {
  const premiumMap = indexed(premiums), intervalMap = indexed(intervals), tickerMap = indexed(tickers), bookMap = indexed(books);
  return instruments.flatMap((value): SearchExchangeRate[] => {
    const i = object(value);
    if (!i || i.contractType !== "PERPETUAL" || i.status !== "TRADING" || typeof i.symbol !== "string" ||
        typeof i.baseAsset !== "string" || !i.baseAsset || typeof i.quoteAsset !== "string" || !i.quoteAsset) return [];
    const p = premiumMap.get(i.symbol), t = tickerMap.get(i.symbol), b = bookMap.get(i.symbol);
    const bestBid = number(b?.bidPrice), bestAsk = number(b?.askPrice);
    const funding = number(p?.lastFundingRate), mark = number(p?.markPrice);
    const stock = i.symbolType === 1 || (Array.isArray(i.underlyingSubType) && i.underlyingSubType.includes("STOCK"));
    const hours = number(intervalMap.get(i.symbol)?.fundingIntervalHours);
    return [{
      exchange: "Aster", exchangeColor: "rose",
      // Equities keep the plain ticker like other venues; category and label disclose the stock.
      symbol: i.baseAsset,
      displaySymbol: `${i.baseAsset}/${i.quoteAsset}${stock ? " · 股票" : ""}`,
      rawSymbol: i.symbol, fundingRate: funding ?? Number.NaN,
      // Like Binance, premiumIndex.lastFundingRate is the live estimate for the
      // upcoming settlement (it moves intra-period), not the last settled rate.
      predictedFundingRate: funding,
      markPrice: mark ?? Number.NaN, indexPrice: number(p?.indexPrice), lastPrice: number(t?.lastPrice) ?? Number.NaN,
      change24h: number(t?.priceChangePercent) ?? Number.NaN,
      quoteVolume: number(t?.quoteVolume) ?? Number.NaN,
      openInterest: Number.NaN, notionalValue: Number.NaN, oiLoaded: false,
      ...(bestBid !== null && bestBid > 0 ? { bestBid } : {}),
      ...(bestAsk !== null && bestAsk > 0 ? { bestAsk } : {}),
      fundingInterval: hours !== null && hours > 0 ? hours * 3600 : 8 * 3600,
      assetCategory: stock ? "股票/指数" : "Crypto",
    }];
  });
}

export async function fetchAsterRates(signal?: AbortSignal): Promise<SearchExchangeRate[]> {
  const [info, premium, intervals, ticker, books] = await Promise.all([
    json("exchangeInfo", "", signal), json("premiumIndex", "", signal),
    json("fundingInfo", "", signal), json("ticker/24hr", "", signal),
    // Top of book is optional enrichment; its failure must not drop the venue.
    json("ticker/bookTicker", "", signal).catch((error) => { if (signal?.aborted) throw error; return []; }),
  ]);
  const instruments = object(info)?.symbols;
  if (!Array.isArray(instruments) || !Array.isArray(premium) || !Array.isArray(intervals) || !Array.isArray(ticker)) throw new Error("Invalid Aster market data");
  return mapAsterRates(instruments, premium, intervals, ticker, Array.isArray(books) ? books : []);
}

export function parseAsterPremiumKlines(value: unknown): number | null {
  if (!Array.isArray(value) || !Array.isArray(value.at(-1))) return null;
  return number(value.at(-1)[4]);
}

export async function fetchAsterPremium(symbol: string, signal?: AbortSignal): Promise<number | null> {
  return parseAsterPremiumKlines(await json("premiumIndexKlines", new URLSearchParams({ symbol, interval: "1m", limit: "1" }).toString(), signal));
}

export async function fetchAsterFunding(symbol: string, signal?: AbortSignal): Promise<{ time: number; rate: number }[]> {
  const data = await json("fundingRate", new URLSearchParams({ symbol, limit: "1000" }).toString(), signal);
  if (!Array.isArray(data)) throw new Error("Invalid Aster funding history");
  return data.flatMap((v) => {
    const r = object(v), time = number(r?.fundingTime), rate = number(r?.fundingRate);
    return time !== null && rate !== null ? [{ time, rate }] : [];
  }).sort((a, b) => a.time - b.time);
}

export async function fetchAsterCandles(symbol: string, interval: string, limit = 30, signal?: AbortSignal) {
  const data = await json("klines", new URLSearchParams({ symbol, interval, limit: String(limit) }).toString(), signal);
  if (!Array.isArray(data)) throw new Error("Invalid Aster candles");
  return data.flatMap((v) => Array.isArray(v) && v.length >= 8 ? [{
    openTime: Number(v[0]), open: String(v[1]), high: String(v[2]), low: String(v[3]),
    close: String(v[4]), volume: String(v[5]), closeTime: Number(v[6]), quoteVolume: String(v[7]),
  }] : []);
}

export async function fetchAsterOpenInterest(symbol: string, signal?: AbortSignal): Promise<number | null> {
  return number(object(await json("openInterest", new URLSearchParams({ symbol }).toString(), signal))?.openInterest);
}

export function fetchAsterPerpOrderBook(symbol: string, limit = 100, signal?: AbortSignal): Promise<unknown> {
  return json("depth", new URLSearchParams({ symbol, limit: String(limit) }).toString(), signal);
}
