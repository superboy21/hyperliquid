import type { SearchExchangeRate } from "../search";

type Row = Record<string, unknown>;
const HOUR = 3_600_000;
function row(value: unknown): Row | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Row : null;
}
function num(v: unknown): number | null {
  if ((typeof v !== "number" && typeof v !== "string") || (typeof v === "string" && !v.trim())) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
async function request(action: string, values: Record<string, string> = {}, signal?: AbortSignal): Promise<Row> {
  const query = new URLSearchParams({ action, ...values });
  const response = await fetch(`/api/kraken?${query}`, { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`Kraken ${action} failed`);
  const data = row(await response.json());
  if (!data) throw new Error(`Invalid Kraken ${action} response`);
  return data;
}

export async function fetchKrakenPerpOrderBook(symbol: string, signal?: AbortSignal): Promise<unknown> {
  return request("orderbook", { symbol }, signal);
}

export function mapKrakenRates(instruments: unknown[], tickers: unknown[]): SearchExchangeRate[] {
  const bySymbol = new Map(tickers.flatMap((value) => {
    const t = row(value);
    return t && typeof t.symbol === "string" ? [[t.symbol, t] as const] : [];
  }));
  return instruments.flatMap((value): SearchExchangeRate[] => {
    const i = row(value);
    if (!i || typeof i.symbol !== "string") return [];
    const t = bySymbol.get(i.symbol);
    const size = num(i.contractSize), funding = num(t?.relativeFundingRate), mark = num(t?.markPrice);
    if (!t || i.type !== "flexible_futures" || i.tradeable !== true || i.suspended !== false || i.isExpired === true || i.tradfi !== false || i.quote !== "USD" || typeof i.base !== "string" || !i.base || !/^PF_[A-Z0-9]+USD$/.test(i.symbol) || t.tag !== "perpetual" || t.suspended !== false || size !== 1 || funding === null || !mark || mark <= 0) return [];
    const oi = num(t.openInterest) ?? 0;
    return [{
      exchange: "Kraken", exchangeColor: "violet", symbol: i.base === "XBT" ? "BTC" : i.base,
      displaySymbol: `${i.base === "XBT" ? "BTC" : i.base}/USD`,
      rawSymbol: i.symbol, fundingRate: funding, predictedFundingRate: num(t.relativeFundingRatePrediction),
      markPrice: mark, indexPrice: num(t.indexPrice), lastPrice: num(t.last) ?? mark,
      change24h: num(t.change24h) ?? 0, quoteVolume: num(t.volumeQuote) ?? 0,
      openInterest: oi * size, notionalValue: oi * size * mark, fundingInterval: 3600,
      assetCategory: "Crypto", bestBid: num(t.bid) ?? undefined, bestAsk: num(t.ask) ?? undefined,
    }];
  });
}
export async function fetchKrakenRates(signal?: AbortSignal): Promise<SearchExchangeRate[]> {
  const [i, t] = await Promise.all([request("instruments", {}, signal), request("tickers", {}, signal)]);
  if (!Array.isArray(i.instruments) || !Array.isArray(t.tickers)) throw new Error("Invalid Kraken market data");
  return mapKrakenRates(i.instruments, t.tickers);
}

export function normalizeKrakenFunding(rows: unknown[], now: number): { time: number; rate: number }[] {
  return rows.flatMap((value) => {
    const item = row(value);
    if (!item || typeof item.timestamp !== "string") return [];
    const time = Date.parse(item.timestamp) + HOUR, rate = num(item.relativeFundingRate);
    return Number.isFinite(time) && time <= now && rate !== null ? [{ time, rate }] : [];
  }).sort((a, b) => a.time - b.time);
}
export async function fetchKrakenFunding(symbol: string, now = Date.now(), signal?: AbortSignal) {
  const data = await request("funding-history", { symbol }, signal);
  if (!Array.isArray(data.rates)) throw new Error("Invalid Kraken funding history");
  return normalizeKrakenFunding(data.rates, now);
}
export async function fetchKrakenCandles(symbol: string, interval: "1m" | "5m" | "1h" | "4h" | "1d", signal?: AbortSignal, count = 5000) {
  const data = await request("candles", { symbol, resolution: interval, count: String(count) }, signal);
  if (!Array.isArray(data.candles)) throw new Error("Invalid Kraken candles");
  const duration = { "1m": 60_000, "5m": 300_000, "1h": HOUR, "4h": 4 * HOUR, "1d": 24 * HOUR }[interval];
  return data.candles.flatMap((value: unknown) => {
    const c = row(value);
    if (!c) return [];
    const time = num(c.time), open = num(c.open), high = num(c.high), low = num(c.low), close = num(c.close), volume = num(c.volume);
    if (time === null || time <= 0 || open === null || open <= 0 || high === null || high <= 0 || low === null || low <= 0 || close === null || close <= 0 || volume === null || volume < 0) return [];
    // The linear perpetual feed supplies only base volume, not per-candle USD turnover.
    const quoteVolume = volume * close;
    return [{
      openTime: time, closeTime: time + duration,
      open: String(open), high: String(high), low: String(low), close: String(close), volume: String(volume),
      ...(Number.isFinite(quoteVolume) ? { quoteVolume: String(quoteVolume) } : {}),
    }];
  }).sort((a: { openTime: number }, b: { openTime: number }) => a.openTime - b.openTime);
}
