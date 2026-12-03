import type { Quote, Star50MarketMetrics, Star50Metrics } from "./types";
import { calculateHistoricalFundingStatistics } from "../funding-statistics";

const HOUR = 3600_000, DAY = 24 * HOUR;
const empty = (): Star50MarketMetrics => ({ last: null, indexPrice: null, change24hPct: null, premiumIndexPct: null, turnover24h: null, openInterestValue: null, fundingIntervalHours: null, predictedRate: null, latestSettlementRate: null, average2d: null, average7d: null, average30d: null });
const num = (x: unknown): number | null => {
  if ((typeof x !== "string" && typeof x !== "number") || (typeof x === "string" && !x.trim())) return null;
  const n = Number(x); return Number.isFinite(n) ? n : null;
};
const pos = (x: unknown) => { const n = num(x); return n !== null && n > 0 ? n : null; };
const multiply = (a: unknown, b: unknown) => { const x = num(a), y = num(b); return x !== null && y !== null && x >= 0 && y > 0 ? x * y : null; };
const pct = (x: unknown) => { const n = num(x); return n === null ? null : n * 100; };
const change = (last: unknown, open: unknown) => { const a = pos(last), b = pos(open); return a !== null && b !== null ? (a / b - 1) * 100 : null; };
const quote = (price: unknown, time: unknown): Quote | null => { const p = pos(price), t = pos(time); return p !== null && t !== null && t > 100_000_000_000 ? { price: p, at: t } : null; };

/**
 * JSON loader used by the metric fetchers. Returns the parsed body, or null on
 * any transport/HTTP/parse failure. The server passes a direct `fetch` wrapper;
 * the browser passes the direct-first Binance/spot transports so that venues
 * which geo-block the deployment host can still be reached from the user's
 * network.
 */
export type MetricFetch = (url: string, body?: object, signal?: AbortSignal) => Promise<any>;

const defaultFetchJson: MetricFetch = async (url, body, signal = AbortSignal.timeout(8000)) => {
  try {
    const r = await fetch(url, { cache: "no-store", signal, ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
};

const BINANCE_FAPI = "https://fapi.binance.com/fapi/v1/";
const bg = "https://api.bitget.com/api/", ok = "https://www.okx.com/api/v5/", g = "https://api.gateio.ws/api/v4/futures/usdt/", hl = "https://api.hyperliquid.xyz/info";

type Sample = { time: number; rate: number };
/** Only expose a window when its boundary and a fresh settlement are present. */
export function fundingSummary(samples: Sample[], now: number, intervalHours: number | null) {
  const valid = samples.filter(x => Number.isFinite(x.time) && Number.isFinite(x.rate) && x.time < now).sort((a, b) => b.time - a.time);
  const latestSettlementRate = valid[0]?.rate ?? null;
  const average = (days: number) => {
    if (!intervalHours || !valid.length || now - valid[0].time > intervalHours * HOUR + 1000 || !valid.some(x => x.time <= now - days * DAY)) return null;
    return calculateHistoricalFundingStatistics(valid, now - days * DAY, now)?.annualizedRate ?? null;
  };
  return { latestSettlementRate, average2d: average(2), average7d: average(7), average30d: average(30) };
}

const histories = new Map<string, { expires: number; samples: Sample[] }>();
const historyPending = new Map<string, Promise<Sample[]>>();
async function history(key: string, now: number, fetchJson: MetricFetch): Promise<Sample[]> {
  const cached = histories.get(key); if (cached && cached.expires > Date.now()) return cached.samples;
  const pending = historyPending.get(key); if (pending) return pending;
  const promise = (async () => {
    const out: Sample[] = [];
    // One deadline for the entire history, including all sequential pages.
    const signal = AbortSignal.timeout(8000);
    const push = (time: unknown, rate: unknown) => { const t = num(time), r = num(rate); if (t !== null && r !== null) out.push({ time: t, rate: r }); };
    const start = now - 31 * DAY;
    if (key === "binance") {
      const rows = await fetchJson(`${BINANCE_FAPI}fundingRate?symbol=KSTRUSDT&startTime=${start}&limit=1000`, undefined, signal);
      if (Array.isArray(rows)) rows.forEach(x => { if (x.symbol === "KSTRUSDT") push(x.fundingTime, x.fundingRate); });
    } else if (key === "hyperliquid") {
      // Hyperliquid truncates long ranges at 500 rows. Both bounded ranges
      // must succeed, otherwise neither can establish complete coverage.
      const split = now - 15 * DAY;
      const pages = await Promise.all([
        fetchJson(hl, { type: "fundingHistory", coin: "xyz:KSTR", startTime: start, endTime: split }, signal),
        fetchJson(hl, { type: "fundingHistory", coin: "xyz:KSTR", startTime: split, endTime: now }, signal),
      ]);
      if (pages.every(Array.isArray)) pages.flat().forEach(x => { if (x.coin === "xyz:KSTR") push(x.time, x.fundingRate); });
    } else if (key === "gate") {
      const rows = await fetchJson(`${g}funding_rate?contract=KSTR_USDT&limit=1000&from=${Math.floor(start / 1000)}&to=${Math.floor(now / 1000)}`, undefined, signal);
      if (Array.isArray(rows)) rows.forEach(x => { if (num(x.t) !== null) push(Number(x.t) * 1000, x.r); });
    } else {
      let cursor = "";
      for (let page = 1; page <= 10 && !signal.aborted; page++) {
        const data = key === "bitget"
          ? await fetchJson(`${bg}v3/market/history-fund-rate?category=USDT-FUTURES&symbol=KSTRUSDT&limit=100&cursor=${page}`, undefined, signal)
          : await fetchJson(`${ok}public/funding-rate-history?instId=KSTR-USDT-SWAP&limit=100${cursor ? `&after=${cursor}` : ""}`, undefined, signal);
        const rows = key === "bitget" ? (data?.code === "00000" ? data.data?.resultList : null) : (data?.code === "0" ? data.data : null);
        if (!Array.isArray(rows) || !rows.length) break;
        for (const x of rows) {
          if (key === "bitget" ? x.symbol !== "KSTRUSDT" : x.instId !== "KSTR-USDT-SWAP") continue;
          push(key === "bitget" ? x.fundingRateTimestamp : x.fundingTime, key === "okx" ? (x.realizedRate || x.fundingRate) : x.fundingRate);
        }
        const last = rows[rows.length - 1]; cursor = String(key === "bitget" ? last.fundingRateTimestamp : last.fundingTime);
        if (rows.length < 100 || Number(cursor) <= start) break;
      }
    }
    if (out.length) histories.set(key, { expires: Date.now() + 5 * 60_000, samples: out });
    return out;
  })();
  historyPending.set(key, promise); try { return await promise; } finally { historyPending.delete(key); }
}

/** Binance KSTR perpetual statistics only, over a caller-provided transport. */
export async function loadBinanceStar50Metrics(fetchJson: MetricFetch, now: number): Promise<Star50MarketMetrics> {
  const m = empty();
  const jobs: Promise<void>[] = [];
  const run = (path: string, cb: (x: any) => void) => {
    jobs.push(fetchJson(`${BINANCE_FAPI}${path}`).then(x => { if (x !== null && x !== undefined) cb(x); }).catch(() => {}));
  };
  let mark: number | null = null, oi: number | null = null, trade: Quote | null = null;
  run("ticker/24hr?symbol=KSTRUSDT", x => { if (x.symbol !== "KSTRUSDT") return; m.last = quote(x.lastPrice, x.closeTime); m.change24hPct = num(x.priceChangePercent); m.turnover24h = num(x.quoteVolume); });
  run("trades?symbol=KSTRUSDT&limit=1", x => { if (Array.isArray(x) && x[0]) trade = quote(x[0].price, x[0].time); });
  run("premiumIndex?symbol=KSTRUSDT", x => { if (x.symbol !== "KSTRUSDT") return; m.indexPrice = pos(x.indexPrice); m.predictedRate = num(x.fundingRate ?? x.lastFundingRate); mark = pos(x.markPrice); });
  run("openInterest?symbol=KSTRUSDT", x => { if (x.symbol === "KSTRUSDT") oi = num(x.openInterest); });
  run("fundingInfo", x => { if (!Array.isArray(x)) return; const row = x.find((y: any) => y.symbol === "KSTRUSDT"); m.fundingIntervalHours = row ? pos(row.fundingIntervalHours) : 8; });
  run("premiumIndexKlines?symbol=KSTRUSDT&interval=1m&limit=1", x => { m.premiumIndexPct = pct(x?.[0]?.[4]); });
  const hist = history("binance", now, fetchJson).catch(() => [] as Sample[]);
  await Promise.all(jobs);
  m.openInterestValue = multiply(oi, mark);
  m.last = trade ?? m.last;
  Object.assign(m, fundingSummary(await hist, now, m.fundingIntervalHours));
  return m;
}

export async function loadStar50Metrics(now: number, fetchJson: MetricFetch = defaultFetchJson): Promise<Star50Metrics> {
  const result: Star50Metrics = Object.fromEntries(["binance:KSTRUSDT", "bitget:RKSTRUSDT", "bitget:KSTRUSDT", "okx:KSTR-USDT-SWAP", "gate:KSTR_USDT", "hyperliquid:xyz:KSTR"].map(k => [k, empty()]));
  const spot = result["bitget:RKSTRUSDT"]!, bit = result["bitget:KSTRUSDT"]!, ox = result["okx:KSTR-USDT-SWAP"]!, gate = result["gate:KSTR_USDT"]!, hyper = result["hyperliquid:xyz:KSTR"]!;
  const binanceJob = loadBinanceStar50Metrics(fetchJson, now).catch(() => empty());
  const jobs: Promise<void>[] = [];
  const run = (url: string, cb: (x: any) => void, body?: object) => { jobs.push(fetchJson(url, body).then(x => { if (x !== null) cb(x); }).catch(() => {})); };
  let okMark: number | null = null, okOi: number | null = null;
  let hyperPrevious: number | null = null;
  let gateTrade: Star50MarketMetrics["last"] = null;
  run(`${bg}v3/market/tickers?category=SPOT&symbol=RKSTRUSDT`, x => { const d = x.code === "00000" ? x.data?.[0] : null; if (d?.symbol !== "RKSTRUSDT" || d.category !== "SPOT") return; spot.last = quote(d.lastPrice, d.ts); spot.change24hPct = pct(d.price24hPcnt); spot.turnover24h = num(d.turnover24h); });
  run(`${bg}v2/mix/market/ticker?productType=USDT-FUTURES&symbol=KSTRUSDT`, x => { const d = x.code === "00000" ? x.data?.[0] : null; if (d?.symbol !== "KSTRUSDT") return; bit.last = quote(d.lastPr, d.ts); bit.indexPrice = pos(d.indexPrice); bit.change24hPct = pct(d.change24h); bit.turnover24h = num(d.quoteVolume); bit.openInterestValue = multiply(d.holdingAmount, d.markPrice); bit.predictedRate = num(d.fundingRate); });
  run(`${bg}v2/mix/market/contracts?productType=USDT-FUTURES&symbol=KSTRUSDT`, x => { const d = x.code === "00000" ? x.data?.[0] : null; if (d?.symbol === "KSTRUSDT") bit.fundingIntervalHours = pos(d.fundInterval); });
  run(`${bg}v3/market/candles?category=USDT-FUTURES&symbol=KSTRUSDT&interval=1m&type=premium&limit=1`, x => { if (x.code === "00000") bit.premiumIndexPct = pct(x.data?.[0]?.[4]); });
  run(`${ok}market/ticker?instId=KSTR-USDT-SWAP`, x => { const d = x.code === "0" ? x.data?.[0] : null; if (d?.instId !== "KSTR-USDT-SWAP") return; ox.last = quote(d.last, d.ts); ox.change24hPct = change(d.last, d.open24h); /* Search estimates quote turnover from base volume and last. */ ox.turnover24h = multiply(d.volCcy24h, d.last); });
  run(`${ok}market/index-tickers?instId=KSTR-USDT`, x => { const d = x.code === "0" ? x.data?.[0] : null; if (d?.instId === "KSTR-USDT") ox.indexPrice = pos(d.idxPx); });
  run(`${ok}public/open-interest?instType=SWAP&instId=KSTR-USDT-SWAP`, x => { const d = x.code === "0" ? x.data?.[0] : null; if (d?.instId === "KSTR-USDT-SWAP") okOi = num(d.oiCcy); });
  run(`${ok}public/mark-price?instType=SWAP&instId=KSTR-USDT-SWAP`, x => { const d = x.code === "0" ? x.data?.[0] : null; if (d?.instId === "KSTR-USDT-SWAP") okMark = pos(d.markPx); });
  run(`${ok}public/funding-rate?instId=KSTR-USDT-SWAP`, x => { const d = x.code === "0" ? x.data?.[0] : null; if (d?.instId !== "KSTR-USDT-SWAP") return; ox.predictedRate = num(d.fundingRate); ox.premiumIndexPct = pct(d.premium); const a = num(d.nextFundingTime), z = num(d.fundingTime); if (a !== null && z !== null && a > z) ox.fundingIntervalHours = (a - z) / HOUR; });
  run(`${g}tickers?contract=KSTR_USDT`, x => { const d = x?.[0]; if (d?.contract !== "KSTR_USDT") return; gate.last = quote(d.last, now); gate.indexPrice = pos(d.index_price); gate.change24hPct = num(d.change_percentage); gate.turnover24h = num(d.volume_24h_quote); gate.openInterestValue = multiply(multiply(d.total_size, d.quanto_multiplier), d.mark_price); gate.predictedRate = num(d.funding_rate_indicative); });
  run(`${g}trades?contract=KSTR_USDT&limit=1`, x => { const d = x?.[0]; if (d?.contract !== "KSTR_USDT") return; const t = num(d.create_time_ms); gateTrade = quote(d.price, t !== null && t < 100_000_000_000 ? t * 1000 : t); });
  run(`${g}contracts/KSTR_USDT`, x => { if (x.name === "KSTR_USDT") { const t = pos(x.funding_interval); gate.fundingIntervalHours = t === null ? null : t / 3600; } });
  run(`${g}premium_index?contract=KSTR_USDT&limit=1`, x => { gate.premiumIndexPct = pct(x?.[0]?.c); });
  run(hl, x => { const i = x?.[0]?.universe?.findIndex((m: any) => m.name === "xyz:KSTR"); const d = i >= 0 ? x?.[1]?.[i] : null; if (!d) return; hyper.indexPrice = pos(d.oraclePx); hyperPrevious = pos(d.prevDayPx); hyper.turnover24h = num(d.dayNtlVlm); hyper.openInterestValue = multiply(d.openInterest, d.markPx); hyper.premiumIndexPct = pct(d.premium); hyper.predictedRate = num(d.funding); hyper.fundingIntervalHours = 1; }, { type: "metaAndAssetCtxs", dex: "xyz" });
  run(hl, x => { if (!Array.isArray(x)) return; const row = x.filter(y => y.coin === "xyz:KSTR" && quote(y.px, y.time)).sort((a, b) => Number(b.time) - Number(a.time))[0]; if (row) hyper.last = quote(row.px, row.time); }, { type: "recentTrades", coin: "xyz:KSTR" });
  const historiesJob = Promise.all(["bitget", "okx", "gate", "hyperliquid"].map(k => history(k, now, fetchJson).catch(() => [])));
  await Promise.all(jobs);
  okOi !== null && (ox.openInterestValue = multiply(okOi, okMark));
  gate.last = gateTrade ?? gate.last;
  hyper.change24hPct = change(hyper.last?.price, hyperPrevious);
  const all = await historiesJob; [bit, ox, gate, hyper].forEach((m, i) => Object.assign(m, fundingSummary(all[i], now, m.fundingIntervalHours)));
  result["binance:KSTRUSDT"] = await binanceJob;
  return result;
}
