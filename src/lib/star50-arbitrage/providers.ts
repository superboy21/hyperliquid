import type { BookQuote, FxAnchor, MarketInputs, NavRow, Quote, TencentIndexQuote, VenueBook } from "./types";
import { getWeekendFriday } from "./fx-status";

const TIMEOUT_MS = 8000;
const NAV_TTL_MS = 120_000;
/** How many prior valuation dates to keep FX anchors for, so a NAV fallback can still match its own 15:59 UTC close. */
export const NAV_ANCHOR_LOOKBACK_DAYS = 6;
/** Yahoo serves at most 8 days of 1m bars, so the anchor lookback must fit inside that window. */
const YAHOO_1M_RANGE = "7d";
const number = (value: unknown): number | null => {
  if (typeof value !== "number" && (typeof value !== "string" || !/^-?\d+(?:\.\d+)?$/.test(value.trim()))) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const positive = (value: unknown): number | null => {
  const n = number(value);
  return n !== null && n > 0 ? n : null;
};
const seconds = (value: unknown): number | null => {
  const n = positive(value);
  return n !== null && n < 100_000_000_000 ? n * 1000 : null;
};

async function fetchBody(url: string, encoding = "utf-8"): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  if (!response.ok) throw new Error(`Upstream HTTP ${response.status}`);
  return new TextDecoder(encoding).decode(await response.arrayBuffer());
}

export function parseTencent(body: string): TencentIndexQuote | null {
  const match = body.match(/(?:^|;)\s*v_sh000688="([^"]*)"/);
  if (!match) return null;
  const fields = match[1].split("~");
  if (fields[2] !== "000688") return null;
  const price = positive(fields[3]), previousClose = positive(fields[4]);
  const time = fields[30];
  if (!/^\d{14}$/.test(time ?? "")) return null;
  const iso = `${time.slice(0, 4)}-${time.slice(4, 6)}-${time.slice(6, 8)}T${time.slice(8, 10)}:${time.slice(10, 12)}:${time.slice(12, 14)}+08:00`;
  const at = Date.parse(iso);
  // Reject dates that Date.parse normalizes (for example February 30).
  const check = Number.isFinite(at) ? new Date(at + 8 * 3600_000).toISOString().replace(/\D/g, "").slice(0, 14) : "";
  return price !== null && previousClose !== null && check === time ? { price, previousClose, at } : null;
}

export function parseMoneyDj(body: string): NavRow[] | null {
  const rows: NavRow[] = [];
  for (const id of ["Repeater1", "Repeater2"]) {
    const table = body.match(new RegExp(`<table\\b[^>]*\\bid\\s*=\\s*["']${id}["'][^>]*>([\\s\\S]*?)<\\/table\\s*>`, "i"));
    if (!table) continue;
    const header = table[1].match(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/i);
    const headings = header ? [...header[1].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th\s*>/gi)]
      .map(cell => cell[1].replace(/<[^>]*>/g, "").replace(/&nbsp;|&#160;/gi, " ").replace(/\s+/g, "")) : [];
    if (headings.join("|") !== "日期|淨值|市價|折溢價(%)") continue;
    for (const row of table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi)) {
      const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi)]
        .map(cell => cell[1].replace(/<[^>]*>/g, "").replace(/&nbsp;|&#160;/gi, " ").trim());
      if (cells.length !== 4 || !/^\d{4}\/\d{2}\/\d{2}$/.test(cells[0])) continue;
      const date = cells[0].replace(/\//g, "-");
      const dateMs = Date.parse(`${date}T00:00:00Z`);
      const nav = positive(cells[1]);
      if (!Number.isFinite(dateMs) || new Date(dateMs).toISOString().slice(0, 10) !== date || nav === null) continue;
      const parsed = { date, nav, marketPrice: positive(cells[2]), premiumPct: number(cells[3]) };
      const existing = rows.find(item => item.date === date);
      if (existing) {
        if (existing.nav !== parsed.nav || existing.marketPrice !== parsed.marketPrice || existing.premiumPct !== parsed.premiumPct) return null;
      } else rows.push(parsed);
    }
  }
  if (!rows.length) return null;
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

/** Read only the unique KSTR product banner's explicitly labelled NAV item. */
export function parseKranesharesNav(body: string): NavRow | null {
  const starts = [...body.matchAll(/<div\b[^>]*\bclass\s*=\s*["'][^"']*\bproduct-banner\b[^"']*["'][^>]*>/gi)]
    .filter(m => /\bproduct-banner(?:\s|["'])/.test(m[0]));
  if (starts.length !== 1 || starts[0].index === undefined) return null;
  const start = starts[0].index + starts[0][0].length;
  let depth = 1, end = -1;
  const tags = /<\/?div\b[^>]*>/gi;
  tags.lastIndex = start;
  for (let tag = tags.exec(body); tag; tag = tags.exec(body)) {
    depth += /^<\//.test(tag[0]) ? -1 : 1;
    if (depth === 0) { end = tag.index; break; }
  }
  if (end < 0) return null;
  const banner = body.slice(start, end);
  const tickers = [...banner.matchAll(/<h1\b[^>]*\bclass\s*=\s*["'][^"']*\bproduct-ticker\b[^"']*["'][^>]*>\s*([^<]*)[\s\S]*?<\/h1\s*>/gi)];
  if (tickers.length !== 1 || tickers[0][1].trim() !== "KSTR") return null;
  const items = [...banner.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li\s*>/gi)]
    .filter(m => /<span\b[^>]*>\s*NAV\s*<\/span\s*>/i.test(m[1]));
  if (items.length !== 1) return null;
  const item = items[0][1];
  const match = item.match(/^\s*<span\b[^>]*>\s*NAV\s*<\/span\s*>\s*<small\b[^>]*>\s*as of\s+(\d{2})\/(\d{2})\/(\d{4})\s*<\/small\s*>\s*<span\b[^>]*>\s*\$(\d+(?:\.\d+)?)\s*<\/span\s*>\s*$/i);
  if (!match) return null;
  const date = `${match[3]}-${match[1]}-${match[2]}`;
  const at = Date.parse(`${date}T00:00:00Z`);
  const nav = positive(match[4]);
  return nav !== null && Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === date
    ? { date, nav, marketPrice: null, premiumPct: null } : null;
}

type Chart = {
  meta?: { symbol?: string; currency?: string; regularMarketPrice?: number; regularMarketTime?: number };
  timestamp?: number[];
  indicators?: { quote?: { close?: (number | null)[] }[] };
};

export function parseYahoo(body: string, target: number): { quote: Quote | null; anchor: FxAnchor | null; anchors: FxAnchor[] } {
  const empty = { quote: null, anchor: null, anchors: [] };
  try {
    const chart = JSON.parse(body)?.chart;
    if (chart?.error || !Array.isArray(chart?.result) || chart.result.length !== 1) return empty;
    const result: Chart = chart.result[0];
    const meta = result?.meta;
    if (!["USDCNH=X", "CNH=X"].includes(meta?.symbol ?? "") || meta?.currency !== "CNH") return empty;
    const price = positive(meta.regularMarketPrice), at = seconds(meta.regularMarketTime);
    const quote: Quote | null = price !== null && at !== null ? { price, at } : null;
    // Anchors for the nominal target and the older valuation dates a NAV
    // fallback may need, all taken from the same 1m payload.
    const anchors: FxAnchor[] = [];
    if (Array.isArray(result.timestamp)) {
      const closes = result.indicators?.quote?.[0]?.close ?? [];
      for (let back = 0; back <= NAV_ANCHOR_LOOKBACK_DAYS; back++) {
        const targetAt = target - back * 86_400_000;
        const i = result.timestamp.findIndex(t => t * 1000 === targetAt - 60_000);
        const close = i >= 0 ? positive(closes[i]) : null;
        if (close !== null) anchors.push({ price: close, at: targetAt - 60_000, targetAt });
      }
    }
    return { quote, anchor: anchors.find(item => item.targetAt === target) ?? null, anchors };
  } catch {
    return empty;
  }
}

type BookSource = "binance-spot" | "binance" | "bitget-spot" | "bitget" | "okx" | "gate" | "hyperliquid";

export function parseBook(body: string, source: BookSource, spotAt?: number): BookQuote | null {
  try {
    const json = JSON.parse(body);
    let bid: unknown, ask: unknown, time: unknown;
    switch (source) {
      case "binance-spot":
        if (json.symbol !== undefined && json.symbol !== "USDCUSDT") return null;
        bid = json.bids?.[0]?.[0]; ask = json.asks?.[0]?.[0]; time = spotAt; break;
      case "binance":
        if (json.symbol !== "KSTRUSDT") return null;
        bid = json.bidPrice; ask = json.askPrice; time = json.time; break;
      case "bitget-spot":
        if (json.code !== "00000" || (json.data?.symbol !== undefined && json.data.symbol !== "RKSTRUSDT")) return null;
        bid = json.data?.b?.[0]?.[0]; ask = json.data?.a?.[0]?.[0]; time = json.data?.ts; break;
      case "bitget": {
        const data = json.data?.[0];
        if (json.code !== "00000" || data?.symbol !== "KSTRUSDT") return null;
        bid = data.bidPr; ask = data.askPr; time = data.ts; break;
      }
      case "okx": {
        const data = json.data?.[0];
        if (json.code !== "0" || (data?.instId !== undefined && data.instId !== "KSTR-USDT-SWAP")) return null;
        bid = data?.bids?.[0]?.[0]; ask = data?.asks?.[0]?.[0]; time = data?.ts; break;
      }
      case "gate":
        if (json.contract !== undefined && json.contract !== "KSTR_USDT") return null;
        bid = json.bids?.[0]?.p; ask = json.asks?.[0]?.p; time = seconds(json.current); break;
      case "hyperliquid":
        if (json.coin !== "xyz:KSTR") return null;
        bid = json.levels?.[0]?.[0]?.px; ask = json.levels?.[1]?.[0]?.px; time = json.time; break;
    }
    const b = positive(bid), a = positive(ask), at = positive(time);
    if (b === null || a === null || b > a || at === null || at < 100_000_000_000) return null;
    const price = b / 2 + a / 2;
    return Number.isFinite(price) ? { bid: b, ask: a, price, at } : null;
  } catch { return null; }
}

/** Bitget V3 spot ticker. `ts` is the ticker snapshot time; Bitget does not publish the last trade's time here. */
export function parseBitgetLast(body: string): Quote | null {
  try {
    const json = JSON.parse(body);
    const data = Array.isArray(json?.data) && json.data.length === 1 ? json.data[0] : null;
    if (json?.code !== "00000" || data?.symbol !== "RKSTRUSDT" || data?.category !== "SPOT") return null;
    const price = positive(data.lastPrice), at = positive(data.ts);
    return price !== null && at !== null && at > 100_000_000_000 ? { price, at } : null;
  } catch { return null; }
}

async function getBitgetLast(): Promise<Quote | null> {
  try {
    return parseBitgetLast(await fetchBody("https://api.bitget.com/api/v3/market/tickers?category=SPOT&symbol=RKSTRUSDT"));
  } catch { return null; }
}

let navCache: { rows: NavRow[]; expires: number } | null = null;
let navPending: Promise<NavRow[] | null> | null = null;
async function getNav(): Promise<NavRow[] | null> {
  if (navCache && navCache.expires > Date.now()) return navCache.rows;
  if (navPending) return navPending;
  navPending = (async () => {
    try {
      const rows = parseMoneyDj(await fetchBody("https://www.moneydj.com/etf/x/Basic/Basic0003.xdjhtm?etfid=KSTR"));
      if (rows) navCache = { rows, expires: Date.now() + NAV_TTL_MS };
      return rows;
    } catch { return null; }
  })();
  try { return await navPending; } finally { navPending = null; }
}

let officialCache: { row: NavRow; expires: number } | null = null;
let officialPending: Promise<NavRow | null> | null = null;
async function getOfficialNav(): Promise<NavRow | null> {
  if (officialCache && officialCache.expires > Date.now()) return officialCache.row;
  if (officialPending) return officialPending;
  officialPending = (async () => {
    try {
      const row = parseKranesharesNav(await fetchBody("https://kraneshares.com/etf/kstr/"));
      if (row) officialCache = { row, expires: Date.now() + NAV_TTL_MS };
      return row;
    } catch { return null; }
  })();
  try { return await officialPending; } finally { officialPending = null; }
}

async function yahoo(target: number) {
  // Yahoo caps 1m history at 8 days, so the anchor lookback must stay inside it.
  const url = `https://query2.finance.yahoo.com/v8/finance/chart/USDCNH%3DX?interval=1m&range=${YAHOO_1M_RANGE}`;
  return parseYahoo(await fetchBody(url), target);
}

async function getBook(source: BookSource, url: string, post?: object): Promise<BookQuote | null> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store",
      ...(post ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(post) } : {}),
    });
    if (!response.ok) return null;
    // Binance spot depth has no event time: use its HTTP Date (second precision),
    // falling back to local receipt time only if that header is unavailable.
    const date = Date.parse(response.headers.get("date") ?? "");
    const receipt = Date.now();
    return parseBook(await response.text(), source, Number.isFinite(date) ? date : receipt);
  } catch { return null; }
}

async function getUsdcUsdtBridge(): Promise<BookQuote | null> {
  return getBook("binance-spot", "https://api.binance.com/api/v3/depth?symbol=USDCUSDT&limit=5");
}

export async function loadMarketInputs(anchor: number, now = Date.now()): Promise<MarketInputs> {
  const [officialNav, nav, index, fx, usdcUsdt, rtoken, rtokenLast, binance, bitget, okx, gate, hyperliquid] = await Promise.all([
    getWeekendFriday(now) ? getOfficialNav() : Promise.resolve(null),
    getNav(),
    fetchBody("https://qt.gtimg.cn/q=sh000688", "gbk").then(parseTencent).catch(() => null),
    yahoo(anchor).catch(() => null),
    getUsdcUsdtBridge(),
    getBook("bitget-spot", "https://api.bitget.com/api/v3/market/orderbook?category=SPOT&symbol=RKSTRUSDT&limit=5"),
    getBitgetLast(),
    getBook("binance", "https://fapi.binance.com/fapi/v1/ticker/bookTicker?symbol=KSTRUSDT"),
    getBook("bitget", "https://api.bitget.com/api/v2/mix/market/ticker?productType=USDT-FUTURES&symbol=KSTRUSDT"),
    getBook("okx", "https://www.okx.com/api/v5/market/books?instId=KSTR-USDT-SWAP&sz=1"),
    getBook("gate", "https://api.gateio.ws/api/v4/futures/usdt/order_book?contract=KSTR_USDT&limit=1"),
    getBook("hyperliquid", "https://api.hyperliquid.xyz/info", { type: "l2Book", coin: "xyz:KSTR" }),
  ]);
  const perps: VenueBook[] = [
    { venue: "binance", symbol: "KSTRUSDT", quoteCurrency: "USDT", book: binance },
    { venue: "bitget", symbol: "KSTRUSDT", quoteCurrency: "USDT", book: bitget },
    { venue: "okx", symbol: "KSTR-USDT-SWAP", quoteCurrency: "USDT", book: okx },
    { venue: "gate", symbol: "KSTR_USDT", quoteCurrency: "USDT", book: gate },
    { venue: "hyperliquid", symbol: "xyz:KSTR", quoteCurrency: "USDC", book: hyperliquid },
  ];
  return { officialNav, nav, index, fx: fx?.quote ?? null, fxAnchor: fx?.anchor ?? null, fxAnchors: fx?.anchors ?? [],
    usdcUsdt,
    rtoken: { venue: "bitget", symbol: "RKSTRUSDT", quoteCurrency: "USDT", book: rtoken }, rtokenLast, perps };
}
