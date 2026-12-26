import { fetchSpotCandlesWithLimit, type SpotCandlePoint } from "./spot-search-candles";
import { spotFetch } from "./spot-fetch";
import { hasRpiEndpoint, type BookMode } from "./rpi-book";

/** Legacy shared search venue name; Omni is derivatives-only and has no spot transport. */
export type SpotExchangeName =
  | "Hyperliquid"
  | "Gate.io"
  | "Binance"
  | "Lighter"
  | "OKX"
  | "Bitget"
  | "Bybit"
  | "Kraken"
  | "Aster"
  | "Variational Omni";

export interface SpotMarketRow {
  exchange: SpotExchangeName;
  exchangeColor: string;
  pair: string;
  baseAsset: string;
  quoteAsset: string;
  rawSymbol: string;
  marketKey: string;
  marketId?: number;
  midPrice: number;
  lastPrice?: number;
  bestBid?: number;
  bestAsk?: number;
  change24h: number | null;
  quoteVolume: number;
  baseVolume: number;
  fetchedAt: number;
  /**
   * Bitget Reality Protocol 股票代币（rToken，如 RAAPLUSDT）。工作日优先使用 ticker
   * BBO；UTC 周末改用公共 V3 SPOT orderbook（不是认证的 Reality canonical depth）。
   */
  isRealityToken?: boolean;
}

export interface SpotDetailResult {
  /** Annualized sample volatility from daily simple close-to-close returns, in percent. */
  historicalVolatility: number | null;
  topSpread: number | null;
  topSpreadSource: SpotTopSpreadSource | null;
  bestBid?: number;
  bestAsk?: number;
  /** 实际使用的盘口数据源：RPI 回退普通端点为 "normal"，Reality 周末公共 V3 为 "reality-v3"。 */
  bookSource?: "rpi" | "normal" | "reality-v3";
}

export type SpotTopSpreadSource = "orderbook" | "ticker-bbo" | "reality-v3";

const EXCHANGE_COLORS: Record<SpotExchangeName, string> = {
  Hyperliquid: "blue",
  "Gate.io": "cyan",
  Binance: "yellow",
  Lighter: "purple",
  OKX: "emerald",
  Bitget: "teal",
  Bybit: "orange",
  Kraken: "violet",
  Aster: "rose",
  "Variational Omni": "lime",
};

const QUOTES = [
  "USDT", "USDC", "USD1", "FDUSD", "TUSD", "USDE", "DAI", "USD", "BTC", "ETH", "BNB", "EUR", "TRY", "BRL", "U",
] as const;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function arrayPayload(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  const root = object(payload);
  if (!root) return [];
  if (Array.isArray(root.data)) return root.data;
  return [];
}

function number(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function positive(value: unknown): number | undefined {
  const parsed = number(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

/** True only for UTC Saturday and Sunday. The argument keeps weekend behavior deterministic in tests. */
export function isUtcWeekend(value: Date | number = new Date()): boolean {
  const date = typeof value === "number" ? new Date(value) : value;
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

export function isBitgetRealityWeekend(row: Pick<SpotMarketRow, "exchange" | "isRealityToken">, value: Date | number = new Date()): boolean {
  return row.exchange === "Bitget" && row.isRealityToken === true && isUtcWeekend(value);
}

function splitPair(symbol: string): [string, string] {
  const clean = symbol.trim().toUpperCase();
  for (const separator of ["/", "_", "-"]) {
    const index = clean.lastIndexOf(separator);
    if (index > 0 && index < clean.length - 1) return [clean.slice(0, index), clean.slice(index + 1)];
  }
  const quote = [...QUOTES].sort((a, b) => b.length - a.length)
    .find((candidate) => clean.length > candidate.length && clean.endsWith(candidate));
  return quote ? [clean.slice(0, -quote.length), quote] : [clean, ""];
}

function makeRow(
  exchange: SpotExchangeName,
  rawSymbol: string,
  fields: {
    baseAsset?: string;
    quoteAsset?: string;
    marketKey?: string;
    marketId?: number;
    midPrice?: number;
    lastPrice?: number;
    bestBid?: number;
    bestAsk?: number;
    change24h?: number | null;
    quoteVolume?: number;
    baseVolume?: number;
  },
  fetchedAt: number,
): SpotMarketRow | null {
  const split = splitPair(rawSymbol);
  const baseAsset = (fields.baseAsset || split[0]).toUpperCase();
  const quoteAsset = (fields.quoteAsset || split[1]).toUpperCase();
  if (!baseAsset || !quoteAsset) return null;
  const bestBid = positive(fields.bestBid);
  const bestAsk = positive(fields.bestAsk);
  const lastPrice = positive(fields.lastPrice);
  const suppliedMid = positive(fields.midPrice);
  const midPrice = suppliedMid ?? (bestBid && bestAsk ? (bestBid + bestAsk) / 2 : lastPrice);
  if (!midPrice) return null;
  return {
    exchange,
    exchangeColor: EXCHANGE_COLORS[exchange],
    pair: `${baseAsset}/${quoteAsset}`,
    baseAsset,
    quoteAsset,
    rawSymbol,
    marketKey: fields.marketKey ?? rawSymbol,
    ...(fields.marketId === undefined ? {} : { marketId: fields.marketId }),
    midPrice,
    ...(lastPrice === undefined ? {} : { lastPrice }),
    ...(bestBid === undefined ? {} : { bestBid }),
    ...(bestAsk === undefined ? {} : { bestAsk }),
    change24h: fields.change24h === null ? null : number(fields.change24h) ?? 0,
    quoteVolume: Math.max(0, number(fields.quoteVolume) ?? 0),
    baseVolume: Math.max(0, number(fields.baseVolume) ?? 0),
    fetchedAt,
  };
}

/** Stable identity for rendering, selection and caches. */
export function spotMarketIdentity(row: Pick<SpotMarketRow, "exchange" | "marketKey">): string {
  return `${row.exchange}:${row.marketKey}`;
}

export const getSpotMarketIdentity = spotMarketIdentity;
export const spotMarketKey = spotMarketIdentity;

export function filterSpotMarkets(rows: readonly SpotMarketRow[], keyword: string): SpotMarketRow[] {
  const query = keyword.trim().toLowerCase();
  if (!query) return [...rows];
  return rows.filter((row) => [row.pair, row.baseAsset, row.quoteAsset]
    .some((value) => value.toLowerCase().includes(query)));
}

function normalizeHyperliquid(payload: unknown, fetchedAt: number): SpotMarketRow[] {
  if (!Array.isArray(payload) || payload.length < 2) return [];
  const meta = object(payload[0]);
  const contexts = Array.isArray(payload[1]) ? payload[1] : [];
  const universe = Array.isArray(meta?.universe) ? meta.universe : [];
  const tokenNames = new Map<number, string>();
  for (const tokenValue of Array.isArray(meta?.tokens) ? meta.tokens : []) {
    const token = object(tokenValue);
    const index = number(token?.index);
    if (index !== undefined && typeof token?.name === "string") tokenNames.set(index, token.name.toUpperCase());
  }
  const result: SpotMarketRow[] = [];
  universe.forEach((marketValue, position) => {
    const market = object(marketValue);
    const marketIndex = number(market?.index) ?? position;
    // assetCtxs is indexed by market index, not universe position (indices have gaps after delistings)
    const context = object(contexts[marketIndex]);
    const tokens = Array.isArray(market?.tokens) ? market.tokens : [];
    const base = tokenNames.get(number(tokens[0]) ?? -1);
    const quote = tokenNames.get(number(tokens[1]) ?? -1);
    const fallback = typeof market?.name === "string" ? splitPair(market.name) : ["", ""];
    const baseAsset = base ?? fallback[0];
    const quoteAsset = quote ?? fallback[1];
    const transportSymbol = baseAsset === "PURR" && quoteAsset === "USDC"
      ? "PURR/USDC"
      : `@${marketIndex}`;
    const mid = positive(context?.midPx) ?? positive(context?.markPx);
    const previous = positive(context?.prevDayPx);
    const row = makeRow("Hyperliquid", transportSymbol, {
      baseAsset,
      quoteAsset,
      marketKey: transportSymbol,
      midPrice: mid,
      change24h: mid && previous ? ((mid - previous) / previous) * 100 : 0,
      quoteVolume: number(context?.dayNtlVlm),
      baseVolume: number(context?.dayBaseVlm),
    }, fetchedAt);
    if (row) result.push(row);
  });
  return result;
}

function normalizeGate(payload: unknown, fetchedAt: number): SpotMarketRow[] {
  return arrayPayload(payload).flatMap((value) => {
    const row = object(value);
    if (!row || typeof row.currency_pair !== "string") return [];
    const normalized = makeRow("Gate.io", row.currency_pair, {
      lastPrice: number(row.last), bestBid: number(row.highest_bid), bestAsk: number(row.lowest_ask),
      change24h: number(row.change_percentage), quoteVolume: number(row.quote_volume), baseVolume: number(row.base_volume),
    }, fetchedAt);
    return normalized ? [normalized] : [];
  });
}

function normalizeBinance(payload: unknown, fetchedAt: number): SpotMarketRow[] {
  return arrayPayload(payload).flatMap((value) => {
    const row = object(value);
    if (!row || typeof row.symbol !== "string") return [];
    const normalized = makeRow("Binance", row.symbol, {
      lastPrice: number(row.lastPrice), bestBid: number(row.bidPrice), bestAsk: number(row.askPrice),
      change24h: number(row.priceChangePercent), quoteVolume: number(row.quoteVolume), baseVolume: number(row.volume),
    }, fetchedAt);
    return normalized ? [normalized] : [];
  });
}

function normalizeAster(payload: unknown, fetchedAt: number): SpotMarketRow[] {
  const root = object(payload);
  const instruments = object(root?.instruments);
  const tickers = new Map<string, Record<string, unknown>>();
  for (const value of arrayPayload(root?.tickers)) {
    const ticker = object(value);
    if (ticker && typeof ticker.symbol === "string") tickers.set(ticker.symbol, ticker);
  }
  return (Array.isArray(instruments?.symbols) ? instruments.symbols : []).flatMap((value: unknown) => {
    const instrument = object(value);
    if (!instrument || instrument.status !== "TRADING" || typeof instrument.symbol !== "string" ||
        typeof instrument.baseAsset !== "string" || typeof instrument.quoteAsset !== "string") return [];
    const ticker = tickers.get(instrument.symbol);
    if (!ticker) return [];
    const bid = number(ticker.bidPrice);
    const ask = number(ticker.askPrice);
    const row = makeRow("Aster", instrument.symbol, {
      baseAsset: instrument.baseAsset, quoteAsset: instrument.quoteAsset,
      lastPrice: number(ticker.lastPrice), bestBid: bid, bestAsk: ask,
      change24h: number(ticker.priceChangePercent), quoteVolume: number(ticker.quoteVolume), baseVolume: number(ticker.volume),
    }, fetchedAt);
    if (!row) return [];
    // A zero ticker value is distinct from an absent value, but is not a valid midpoint.
    if (bid === 0) row.bestBid = 0;
    if (ask === 0) row.bestAsk = 0;
    return [row];
  });
}

function normalizeOkx(payload: unknown, fetchedAt: number): SpotMarketRow[] {
  return arrayPayload(payload).flatMap((value) => {
    const row = object(value);
    if (!row || typeof row.instId !== "string") return [];
    const last = positive(row.last);
    const open = positive(row.open24h);
    const normalized = makeRow("OKX", row.instId, {
      lastPrice: last, bestBid: number(row.bidPx), bestAsk: number(row.askPx),
      change24h: last && open ? ((last - open) / open) * 100 : 0,
      quoteVolume: number(row.volCcy24h), baseVolume: number(row.vol24h),
    }, fetchedAt);
    return normalized ? [normalized] : [];
  });
}

function normalizeBitget(payload: unknown, fetchedAt: number): SpotMarketRow[] {
  return arrayPayload(payload).flatMap((value) => {
    const row = object(value);
    if (!row || typeof row.symbol !== "string") return [];
    const normalized = makeRow("Bitget", row.symbol, {
      baseAsset: typeof row.baseCoin === "string" ? row.baseCoin : undefined,
      quoteAsset: typeof row.quoteCoin === "string" ? row.quoteCoin : undefined,
      lastPrice: number(row.lastPr ?? row.last),
      bestBid: number(row.bidPr ?? row.bid1Pr), bestAsk: number(row.askPr ?? row.ask1Pr),
      change24h: (number(row.change24h) ?? 0) * 100,
      quoteVolume: number(row.quoteVolume ?? row.usdtVolume), baseVolume: number(row.baseVolume),
    }, fetchedAt);
    return normalized ? [normalized] : [];
  });
}

function normalizeLighter(payload: unknown, fetchedAt: number): SpotMarketRow[] {
  const root = object(payload);
  const values = Array.isArray(root?.spot_order_book_details)
    ? root.spot_order_book_details
    : Array.isArray(root?.order_book_details) ? root.order_book_details : arrayPayload(payload);
  return values.flatMap((value) => {
    const row = object(value);
    const marketId = number(row?.market_id);
    const symbol = typeof row?.symbol === "string" ? row.symbol : typeof row?.market_symbol === "string" ? row.market_symbol : "";
    if (!row || marketId === undefined || !symbol) return [];
    const normalized = makeRow("Lighter", symbol, {
      marketId, marketKey: String(marketId), lastPrice: number(row.last_trade_price),
      bestBid: number(row.best_bid ?? row.bid_price), bestAsk: number(row.best_ask ?? row.ask_price),
      change24h: number(row.daily_price_change), quoteVolume: number(row.daily_quote_token_volume),
      baseVolume: number(row.daily_base_token_volume),
    }, fetchedAt);
    return normalized ? [normalized] : [];
  });
}

/** V5 spot tickers envelope: `{ retCode, result: { list: [...] } }`. */
function bybitSpotList(payload: unknown): unknown[] {
  const result = object(object(payload)?.result);
  return Array.isArray(result?.list) ? result.list : [];
}

function normalizeBybit(payload: unknown, fetchedAt: number): SpotMarketRow[] {
  return bybitSpotList(payload).flatMap((value) => {
    const row = object(value);
    if (!row || typeof row.symbol !== "string") return [];
    const normalized = makeRow("Bybit", row.symbol, {
      lastPrice: number(row.lastPrice),
      bestBid: number(row.bid1Price), bestAsk: number(row.ask1Price),
      // V5 price24hPcnt is a fraction (e.g. "0.025" = 2.5%), same as the perp adapter.
      change24h: (number(row.price24hPcnt) ?? 0) * 100,
      quoteVolume: number(row.turnover24h), baseVolume: number(row.volume24h),
    }, fetchedAt);
    return normalized ? [normalized] : [];
  });
}

/** Both endpoints use assetVersion=1, so their result keys are canonical pairs. */
function normalizeKraken(payload: unknown, fetchedAt: number): SpotMarketRow[] {
  const root = object(payload);
  const pairsEnvelope = object(root?.pairs);
  const tickersEnvelope = object(root?.tickers);
  if (!Array.isArray(pairsEnvelope?.error) || pairsEnvelope.error.length ||
      !Array.isArray(tickersEnvelope?.error) || tickersEnvelope.error.length) return [];
  const pairs = object(pairsEnvelope.result);
  const tickers = object(tickersEnvelope.result);
  if (!pairs || !tickers) return [];
  const fiat = new Set(["USD", "EUR", "GBP", "JPY", "CAD", "AUD", "CHF"]);
  return Object.entries(pairs).flatMap(([key, value]) => {
    const pair = object(value);
    const ticker = object(tickers[key]);
    if (!pair || !ticker || pair.status !== "online" || pair.aclass_base !== "currency" ||
        typeof pair.base !== "string" || typeof pair.quote !== "string" || typeof pair.altname !== "string") return [];
    const base = pair.base.toUpperCase() === "XBT" ? "BTC" : pair.base.toUpperCase();
    const quote = pair.quote.toUpperCase();
    // Kraken's normalized xStocks symbols retain the lowercase x suffix.
    if (!["USD", "USDT", "USDC"].includes(quote) || fiat.has(base) || pair.base.endsWith("x")) return [];
    const item = (key: string, index: number) => Array.isArray(ticker[key]) ? number((ticker[key] as unknown[])[index]) : undefined;
    const last = item("c", 0);
    const volume = item("v", 1);
    const vwap = item("p", 1);
    const normalized = makeRow("Kraken", pair.altname, {
      baseAsset: base, quoteAsset: quote, marketKey: pair.altname,
      lastPrice: last, bestBid: item("b", 0), bestAsk: item("a", 0),
      // Kraken's ticker open is today's UTC open, not the rolling 24h open.
      change24h: null,
      baseVolume: volume, quoteVolume: volume !== undefined && vwap !== undefined ? volume * vwap : undefined,
    }, fetchedAt);
    return normalized ? [normalized] : [];
  });
}

export function normalizeSpotMarkets(exchange: SpotExchangeName, payload: unknown, fetchedAt = Date.now()): SpotMarketRow[] {
  switch (exchange) {
    case "Hyperliquid": return normalizeHyperliquid(payload, fetchedAt);
    case "Gate.io": return normalizeGate(payload, fetchedAt);
    case "Binance": return normalizeBinance(payload, fetchedAt);
    case "Lighter": return normalizeLighter(payload, fetchedAt);
    case "OKX": return normalizeOkx(payload, fetchedAt);
    case "Bitget": return normalizeBitget(payload, fetchedAt);
    case "Bybit": return normalizeBybit(payload, fetchedAt);
    case "Kraken": return normalizeKraken(payload, fetchedAt);
    case "Aster": return normalizeAster(payload, fetchedAt);
    case "Variational Omni": return [];
  }
}

export const SPOT_SEARCH_EXCHANGES: readonly SpotExchangeName[] = ["Hyperliquid", "Gate.io", "Binance", "Lighter", "OKX", "Bitget", "Bybit", "Kraken", "Aster"];
export const SEARCH_EXCHANGES: readonly SpotExchangeName[] = [...SPOT_SEARCH_EXCHANGES, "Variational Omni"];

// ==================== Bitget rToken (Reality Protocol) 识别 ====================
// rToken 现货（RAAPLUSDT 等）订单经券商路由至美股撮合，ticker BBO 反映真实可成交价，
// 公开 orderbook 只是本地薄挂单簿。通过全量 instruments 的 isReality 标记识别。

interface RealityCacheEntry { expiresAt: number; symbols: ReadonlySet<string> }

let bitgetRealityCache: RealityCacheEntry | null = null;
const REALITY_CACHE_TTL_MS = 60 * 60 * 1000; // 1h：rToken 集合仅随新品上市变化

/** Bitget SPOT 全量 instruments 中 isReality="yes" 的 symbol 集合（带缓存）。失败返回空集合。 */
export async function getBitgetRealitySymbols(signal?: AbortSignal): Promise<ReadonlySet<string>> {
  const now = Date.now();
  if (bitgetRealityCache && bitgetRealityCache.expiresAt > now) return bitgetRealityCache.symbols;
  try {
    const response = await spotFetch("Bitget", new URLSearchParams({ action: "instruments" }), { signal });
    if (!response.ok) return new Set();
    const payload = await response.json();
    const symbols = new Set<string>();
    for (const value of arrayPayload(payload)) {
      const instrument = object(value);
      if (instrument?.symbol && instrument?.isReality === "yes") symbols.add(String(instrument.symbol));
    }
    bitgetRealityCache = { expiresAt: now + REALITY_CACHE_TTL_MS, symbols };
    return symbols;
  } catch (error) {
    if (signal?.aborted) throw error;
    return new Set();
  }
}

/** 供测试与手动失效用。 */
export function clearBitgetRealityCache(): void {
  bitgetRealityCache = null;
}

export async function fetchSpotExchangeMarkets(exchange: SpotExchangeName, signal?: AbortSignal): Promise<SpotMarketRow[]> {
  if (signal?.aborted) throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
  if (exchange === "Variational Omni") return [];
  const load = async () => {
    if (exchange === "Kraken" || exchange === "Aster") {
      const [pairs, tickers] = await Promise.all([
        spotFetch(exchange, new URLSearchParams({ action: "instruments" }), { signal }),
        spotFetch(exchange, new URLSearchParams({ action: "list" }), { signal }),
      ]);
      if (!pairs.ok || !tickers.ok) throw new Error(`${exchange} spot list failed`);
      const instruments = await pairs.json();
      return normalizeSpotMarkets(exchange, exchange === "Kraken"
        ? { pairs: instruments, tickers: await tickers.json() }
        : { instruments, tickers: await tickers.json() });
    }
    const response = await spotFetch(exchange, new URLSearchParams({ action: "list" }), { signal });
    if (!response.ok) throw new Error(`${exchange} spot list failed (${response.status})`);
    return normalizeSpotMarkets(exchange, await response.json());
  };
  const [rows, realitySymbols] = await Promise.all([
    load(),
    exchange === "Bitget" ? getBitgetRealitySymbols(signal) : Promise.resolve(null),
  ]);
  if (signal?.aborted) throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
  if (realitySymbols) for (const row of rows) row.isRealityToken = realitySymbols.has(row.rawSymbol);
  return rows;
}

export async function fetchAllSpotMarkets(signal?: AbortSignal): Promise<SpotMarketRow[]> {
  const settled = await Promise.allSettled(SPOT_SEARCH_EXCHANGES.map((exchange) => fetchSpotExchangeMarkets(exchange, signal)));
  if (signal?.aborted) throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
  return settled.flatMap((result) => result.status === "fulfilled" ? result.value : []);
}

export function calculateSpotHistoricalVolatility(candles: readonly Pick<SpotCandlePoint, "close">[]): number | null {
  const closes = candles.map((candle) => Number(candle.close)).filter((close) => Number.isFinite(close) && close > 0);
  if (closes.length < 3) return null;
  const returns = closes.slice(1)
    .map((close, index) => close / closes[index] - 1)
    .filter(Number.isFinite);
  if (returns.length < 2) return null;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  const annualizedPercent = Math.sqrt(variance) * Math.sqrt(365) * 100;
  return Number.isFinite(annualizedPercent) ? annualizedPercent : null;
}

export const computeSpotHistoricalVolatility = calculateSpotHistoricalVolatility;

function spread(bestBid?: number, bestAsk?: number): number | null {
  if (!bestBid || !bestAsk) return null;
  const mid = (bestBid + bestAsk) / 2;
  return mid > 0 ? ((bestAsk - bestBid) / mid) * 100 : null;
}

function bookQuery(row: SpotMarketRow, limit: number, rpi = false, action: "book" | "realityBook" = "book"): string {
  const params = new URLSearchParams({ action, limit: String(limit) });
  if (rpi) params.set("rpi", "1");
  if (row.exchange === "Lighter" && row.marketId !== undefined) params.set("marketId", String(row.marketId));
  else params.set("symbol", row.rawSymbol);
  return params.toString();
}

function readBestPrices(exchange: SpotExchangeName, payload: unknown, rpi = false, realityV3 = false): { bestBid?: number; bestAsk?: number } {
  const root = object(payload);
  let bids: unknown = root?.bids;
  let asks: unknown = root?.asks;
  if (exchange === "Hyperliquid" && Array.isArray(root?.levels)) [bids, asks] = root.levels;
  if (exchange === "OKX" && Array.isArray(root?.data)) {
    const first = object(root.data[0]); bids = first?.bids; asks = first?.asks;
  }
  if (exchange === "Bitget" && root?.data) {
    const data = object(root.data);
    // RPI 端点（/api/v3/market/rpi-orderbook）使用 a/b 键名，与普通盘口的 bids/asks 不同。
    if (rpi || realityV3) { bids = data?.b; asks = data?.a; }
    else { bids = data?.bids; asks = data?.asks; }
  }
  if (exchange === "Bybit" && root?.result) {
    const result = object(root.result); bids = result?.b; asks = result?.a;
  }
  if (exchange === "Kraken") {
    const result = object(root?.result);
    const book = result && object(Object.values(result)[0]);
    bids = book?.bids; asks = book?.asks;
  }
  const priceAt = (levels: unknown): number | undefined => {
    if (!Array.isArray(levels) || levels.length === 0) return undefined;
    for (const level of levels) {
      const levelObject = object(level);
      const price = positive(Array.isArray(level) ? level[0] : levelObject?.price ?? levelObject?.px);
      const quantity = positive(Array.isArray(level) ? level[1] : levelObject?.quantity ?? levelObject?.qty ?? levelObject?.size ?? levelObject?.sz);
      if (price !== undefined && (!realityV3 || quantity !== undefined)) return price;
    }
    return undefined;
  };
  return { bestBid: priceAt(bids), bestAsk: priceAt(asks) };
}

function hasCompleteBbo(prices: { bestBid?: number; bestAsk?: number }): boolean {
  return positive(prices.bestBid) !== undefined && positive(prices.bestAsk) !== undefined;
}

async function readBitgetReality(row: SpotMarketRow, signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await spotFetch(
      row.exchange,
      new URLSearchParams({ action: "instrument", symbol: row.rawSymbol }),
      { signal },
    );
    if (!response.ok) return false;
    const payload = await response.json();
    return arrayPayload(payload).some((value) => {
      const instrument = object(value);
      return instrument?.symbol === row.rawSymbol && instrument?.isReality === "yes";
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    return false;
  }
}

/** 拉取现货盘口最优一档；失败（非中止）返回 null。 */
async function fetchSpotBookTopOnce(
  row: SpotMarketRow,
  signal: AbortSignal | undefined,
  rpi: boolean,
  action: "book" | "realityBook" = "book",
): Promise<{ bestBid?: number; bestAsk?: number } | null> {
  if (signal?.aborted) throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
  try {
    const response = await spotFetch(row.exchange, new URLSearchParams(bookQuery(row, 1, rpi, action)), { signal });
    if (!response.ok) return null;
    return readBestPrices(row.exchange, await response.json(), rpi, action === "realityBook");
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

/**
 * 按 bookMode 拉取现货最优一档：
 * - normal / 无 RPI 端点的产品：直接普通端点（失败抛错，保持原有 detailErrors 语义）。
 * - rpi：先 RPI 端点，失败回退普通端点并标记 bookSource（调用方负责提示用户）。
 */
async function fetchSpotBookTop(
  row: SpotMarketRow,
  signal: AbortSignal | undefined,
  bookMode: BookMode,
  now: Date | number = new Date(),
): Promise<{ prices: { bestBid?: number; bestAsk?: number }; bookSource: "rpi" | "normal" | "reality-v3" }> {
  if (isBitgetRealityWeekend(row, now)) {
    // Weekend Reality pricing is exclusively public V3 depth. In particular,
    // do not retry RPI or the legacy V2 book when this request is empty/fails.
    const prices = await fetchSpotBookTopOnce(row, signal, false, "realityBook");
    return { prices: prices ?? {}, bookSource: "reality-v3" };
  }
  const rpiWanted = bookMode === "rpi" && hasRpiEndpoint(row.exchange, "spot");
  if (!rpiWanted) {
    const prices = await fetchSpotBookTopOnce(row, signal, false);
    if (prices === null) throw new Error(`${row.exchange} spot book failed (${row.rawSymbol})`);
    return { prices, bookSource: "normal" };
  }
  const rpiPrices = await fetchSpotBookTopOnce(row, signal, true);
  if (rpiPrices !== null) return { prices: rpiPrices, bookSource: "rpi" };
  const normalPrices = await fetchSpotBookTopOnce(row, signal, false);
  if (normalPrices === null) throw new Error(`${row.exchange} spot book failed (RPI and normal, ${row.rawSymbol})`);
  return { prices: normalPrices, bookSource: "normal" };
}

export async function fetchSpotDetail(
  row: SpotMarketRow,
  signal?: AbortSignal,
  bookMode: BookMode = "normal",
  now: Date | number = new Date(),
): Promise<SpotDetailResult> {
  const candlesPromise = fetchSpotCandlesWithLimit(row, "1d", 30, signal);
  const tickerBbo = { bestBid: positive(row.bestBid), bestAsk: positive(row.bestAsk) };
  if (isBitgetRealityWeekend(row, now)) {
    const [candles, bookResult] = await Promise.all([candlesPromise, fetchSpotBookTop(row, signal, bookMode, now)]);
    // A partial V3 BBO is not a usable quote; expose neither side so callers
    // cannot accidentally interpret ticker data as a weekend fallback.
    const prices = hasCompleteBbo(bookResult.prices) ? bookResult.prices : {};
    return {
      historicalVolatility: calculateSpotHistoricalVolatility(candles.candles),
      topSpread: spread(prices.bestBid, prices.bestAsk),
      topSpreadSource: hasCompleteBbo(prices) ? "reality-v3" : null,
      bookSource: "reality-v3",
      ...prices,
    };
  }
  // Bitget rToken 现货：真实可成交报价在 ticker BBO（锚定美股盘口），公开 orderbook
  // 只是本地薄挂单簿且与成交脱节，因此中间价与 Top 价差直接优先使用 ticker BBO。
  if (row.isRealityToken && hasCompleteBbo(tickerBbo)) {
    const candles = await candlesPromise;
    return {
      historicalVolatility: calculateSpotHistoricalVolatility(candles.candles),
      topSpread: spread(tickerBbo.bestBid, tickerBbo.bestAsk),
      topSpreadSource: "ticker-bbo",
      ...tickerBbo,
    };
  }
  const [candles, bookResult] = await Promise.all([candlesPromise, fetchSpotBookTop(row, signal, bookMode, now)]);
  let { prices, bookSource } = bookResult;
  let topSpreadSource: SpotTopSpreadSource | null = hasCompleteBbo(prices) ? "orderbook" : null;
  if (row.exchange === "Bitget" && topSpreadSource === null && await readBitgetReality(row, signal)) {
    if (hasCompleteBbo(tickerBbo)) {
      prices = tickerBbo;
      topSpreadSource = "ticker-bbo";
    }
  }
  return {
    historicalVolatility: calculateSpotHistoricalVolatility(candles.candles),
    topSpread: spread(prices.bestBid, prices.bestAsk),
    topSpreadSource,
    bookSource,
    ...prices,
  };
}
