import type { AssetCategory, CanonicalCandlePoint, CanonicalFundingDetail, CanonicalFundingHistoryPoint, CanonicalFundingRateRow } from "@/lib/types";
import { isAbortLikeError } from "@/lib/utils/abort";
import { computeOrderBookImpactDetail, resolvePerpImpactDepth, type OrderBookImpactDetailResult } from "@/lib/order-book-impact";
import { clampRpiDepth, normalizeRpiSplitLevels, type BookMode } from "@/lib/rpi-book";
import { getBitgetPerpCategory, type BitgetPerpCategory } from "@/lib/bitget-perp-category";

export type BitgetCandleInterval = "1m" | "5m" | "1h" | "4h" | "1d" | "1w";
export type BitgetRequestPriority = "interactive" | "normal" | "background";
export type BitgetAction = "instruments" | "tickers" | "current-fund-rate" | "history-fund-rate" | "candles" | "history-candles" | "orderbook" | "rpi-orderbook";

export interface BitgetInstrument {
  symbol?: string;
  baseCoin?: string;
  type?: string;
  status?: string;
  category?: string;
  assetType?: string;
  symbolType?: string;
  fundInterval?: string | number;
  fundingInterval?: string | number;
}

export interface BitgetTicker {
  symbol?: string;
  lastPr?: string;
  lastPrice?: string;
  markPrice?: string;
  indexPrice?: string;
  bid1Pr?: string;
  ask1Pr?: string;
  bid1Price?: string;
  ask1Price?: string;
  open24h?: string;
  openPrice24h?: string;
  price24hPcnt?: string;
  turnover24h?: string;
  openInterest?: string;
}

export interface BitgetCurrentFunding {
  symbol?: string;
  fundingRate?: string;
  fundingRateInterval?: string | number;
}

export interface BitgetFundingHistoryEntry {
  symbol?: string;
  fundingRate?: string;
  fundingRateTimestamp?: string | number;
  fundingTime?: string | number;
}

export type BitgetCandleTuple = [string | number, string, string, string, string, string, string?];
export interface NormalizedBitgetBookLevel { price: number; baseQty: number }
export interface NormalizedBitgetOrderBook { asks: NormalizedBitgetBookLevel[]; bids: NormalizedBitgetBookLevel[] }

type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;
type SchedulerOptions = {
  fetch?: typeof fetch;
  sleep?: Sleep;
  now?: () => number;
  random?: () => number;
  requestTimeoutMs?: number;
};

const abortError = () => new DOMException("The operation was aborted.", "AbortError");
function callerAbortReason(signal?: AbortSignal | null): unknown {
  return signal?.aborted ? signal.reason : abortError();
}
function throwIfAborted(signal?: AbortSignal) { if (signal?.aborted) throw callerAbortReason(signal); }

const defaultSleep: Sleep = (ms, signal) => new Promise((resolve, reject) => {
  throwIfAborted(signal);
  const timer = setTimeout(done, ms);
  function done() { signal?.removeEventListener("abort", aborted); resolve(); }
  function aborted() { clearTimeout(timer); signal?.removeEventListener("abort", aborted); reject(callerAbortReason(signal)); }
  signal?.addEventListener("abort", aborted, { once: true });
});

function waitForTurn(turn: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return turn;
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const aborted = () => { signal.removeEventListener("abort", aborted); reject(callerAbortReason(signal)); };
    signal.addEventListener("abort", aborted, { once: true });
    turn.then(() => { signal.removeEventListener("abort", aborted); resolve(); }, reject);
  });
}

class BitgetHttpError extends Error {
  constructor(
    public status: number,
    public retryAfterMs: number | null,
    public apiCode?: string,
    public apiMessage?: string,
    public source: "http" | "business" = "http",
  ) {
    const diagnostic = apiCode ? `; API code ${apiCode}${apiMessage ? `: ${apiMessage}` : ""}` : "";
    super(`Bitget request failed (${status}${diagnostic})`);
  }
  get transient() { return this.status === 429 || this.status >= 500; }
}
class BitgetTimeoutError extends Error { constructor() { super("Bitget client request timed out"); this.name = "TimeoutError"; } }

function statusForBitgetCode(code: string): number {
  if (code === "25004") return 429;
  if (code === "25100") return 404;
  if (["25000", "25001", "25003", "25101", "25102", "25104", "25108", "40725"].includes(code)) return 503;
  if (["25200", "40017", "40034"].includes(code)) return 400;
  return 502;
}

function unwrapBitgetEnvelope(payload: unknown, retryAfter: number | null): unknown {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !("code" in payload)) {
    throw new TypeError("Malformed Bitget response envelope");
  }
  const envelope = payload as { code?: unknown; data?: unknown; msg?: unknown; message?: unknown };
  if (envelope.code === "00000") {
    if (!("data" in envelope)) throw new TypeError("Malformed Bitget success envelope");
    return envelope.data;
  }
  const code = String(envelope.code);
  const rawMessage = envelope.msg ?? envelope.message;
  const message = typeof rawMessage === "string" ? rawMessage : undefined;
  throw new BitgetHttpError(statusForBitgetCode(code), retryAfter, code, message, "business");
}

function bitgetEnvelopeDiagnostics(payload: unknown): { apiCode?: string; apiMessage?: string } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !("code" in payload)) return {};
  const envelope = payload as { code?: unknown; msg?: unknown; message?: unknown };
  const rawMessage = envelope.msg ?? envelope.message;
  return {
    ...(envelope.code === undefined ? {} : { apiCode: String(envelope.code) }),
    ...(typeof rawMessage === "string" ? { apiMessage: rawMessage } : {}),
  };
}

function retryAfterMs(response: Response, now: number): number | null {
  const value = response.headers.get("retry-after");
  if (!value) return null;
  const seconds = Number(value);
  const parsed = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(parsed) ? Math.max(0, Math.min(60_000, parsed)) : null;
}

/** A priority FIFO, single-concurrency scheduler shared by every Bitget adapter request. */
export function createBitgetScheduler(options: SchedulerOptions = {}) {
  const fetchImpl = options.fetch ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const timeoutMs = options.requestTimeoutMs ?? 15_000;
  let nextStart = 0;
  let running = false;
  let cooldownUntil = 0;
  // Advances with scheduled waits too, keeping injected deterministic clocks valid.
  let releasedAt = 0;
  let wakeToken = 0;
  type Job = {
    url: string;
    init: RequestInit;
    priority: BitgetRequestPriority;
    attempt: number;
    readyAt: number;
    resolve: (value: unknown) => void;
    reject: (error: unknown) => void;
    aborted: () => void;
    lastDirect429Error?: BitgetHttpError;
  };
  const queues: Record<BitgetRequestPriority, Job[]> = { interactive: [], normal: [], background: [] };
  const currentTime = () => Math.max(now(), releasedAt);

  async function executeAttempt(job: Job): Promise<unknown> {
    throwIfAborted(job.init.signal ?? undefined);
    nextStart = currentTime() + 250;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    const callerSignal = job.init.signal ?? undefined;
    const callerAbort = () => controller.abort();
    callerSignal?.addEventListener("abort", callerAbort, { once: true });
    try {
      const response = await fetchImpl(job.url, { ...job.init, cache: "no-store", signal: controller.signal });
      const retryAfter = response.status === 429 ? retryAfterMs(response, now()) : null;
      const payload: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const diagnostics = bitgetEnvelopeDiagnostics(payload);
        throw new BitgetHttpError(response.status, retryAfter, diagnostics.apiCode, diagnostics.apiMessage, "http");
      }
      return unwrapBitgetEnvelope(payload, retryAfter);
    } catch (error) {
      if (callerSignal?.aborted) throw callerAbortReason(callerSignal);
      const failure = timedOut ? new BitgetTimeoutError() : error;
      if (
        !job.url.startsWith(BITGET_PROXY_PATH)
        && failure instanceof BitgetHttpError
        && failure.source === "http"
        && failure.status === 429
      ) {
        job.lastDirect429Error = failure;
      }
      throw failure;
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener("abort", callerAbort);
    }
  }

  function eligibleAt(job: Job): number {
    return Math.max(job.readyAt, nextStart, cooldownUntil);
  }
  function dequeueReady(): Job | undefined {
    for (const priority of ["interactive", "normal", "background"] as const) {
      const job = queues[priority][0];
      if (job && eligibleAt(job) <= currentTime()) return queues[priority].shift();
    }
    return undefined;
  }
  function scheduleWake() {
    // A new queue mutation invalidates any prior wait. Sleep itself need not be
    // abortable: its token prevents a stale completion from changing scheduler
    // time or running drain after an earlier interactive wake superseded it.
    const token = ++wakeToken;
    if (running) return;
    const heads = ([queues.interactive[0], queues.normal[0], queues.background[0]].filter(Boolean) as Job[]);
    if (heads.length === 0) return;
    const wakeAt = Math.min(...heads.map(eligibleAt));
    // A ready head is started synchronously by drain; never schedule a 1ms
    // wait merely because the scheduler is being refreshed after queue input.
    if (wakeAt <= currentTime()) return;
    const delay = Math.max(1, wakeAt - currentTime());
    void sleep(delay).catch(() => undefined).finally(() => {
      if (token !== wakeToken) return;
      releasedAt = Math.max(releasedAt, wakeAt);
      drain();
    });
  }
  function refreshWake() {
    scheduleWake();
    drain();
  }
  function finish(job: Job) {
    job.init.signal?.removeEventListener("abort", job.aborted);
  }
  function drain() {
    if (running) return;
    const job = dequeueReady();
    if (!job) { scheduleWake(); return; }
    if (job.init.signal?.aborted) { job.reject(callerAbortReason(job.init.signal)); finish(job); drain(); return; }
    running = true;
    job.attempt += 1;
    void executeAttempt(job).then(
      (value) => { job.resolve(value); finish(job); },
      (error) => {
        // A direct rate limit is authoritative for this operation. If a later
        // retry fails in a way that would otherwise use the proxy, keep the
        // 429 terminal instead of changing origins.
        const terminalError = job.lastDirect429Error && isBitgetProxyEligibleFailure(error)
          ? job.lastDirect429Error
          : error;
        const retryable = error instanceof BitgetTimeoutError || (error instanceof BitgetHttpError && error.transient);
        const exponential = Math.min(8_000, 1_000 * 2 ** (job.attempt - 1));
        const honored = error instanceof BitgetHttpError ? error.retryAfterMs : null;
        const retryDelay = Math.max(exponential, honored ?? 0) + Math.floor(random() * 251);
        // A 429 throttles every future attempt even when this was terminal.
        if (error instanceof BitgetHttpError && error.status === 429) {
          cooldownUntil = Math.max(cooldownUntil, currentTime() + retryDelay);
        }
        if (!job.init.signal?.aborted && retryable && job.attempt < 3) {
          job.readyAt = currentTime() + retryDelay + Math.floor(random() * 76);
          // Retaining the head preserves FIFO within this priority across retries.
          queues[job.priority].unshift(job);
        } else {
          job.reject(job.init.signal?.aborted ? callerAbortReason(job.init.signal) : terminalError);
          finish(job);
        }
      },
    ).finally(() => {
      running = false;
      drain();
    });
  }
  function fetchJson(url: string, init: RequestInit = {}, priority: BitgetRequestPriority = "normal"): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const job = { url, init, priority, attempt: 0, readyAt: currentTime() + Math.floor(random() * 76), resolve, reject, aborted: () => undefined } as Job;
      job.aborted = () => {
        const queue = queues[job.priority];
        const index = queue.indexOf(job);
        if (index !== -1) queue.splice(index, 1);
        reject(callerAbortReason(job.init.signal));
        refreshWake();
      };
      if (init.signal?.aborted) { reject(callerAbortReason(init.signal)); return; }
      init.signal?.addEventListener("abort", job.aborted, { once: true });
      queues[priority].push(job);
      refreshWake();
    });
  }

  return { fetchJson };
}

export const bitgetScheduler = createBitgetScheduler();

export function parseBitgetList<T extends object>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload.filter((item): item is T => item !== null && typeof item === "object");
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    if ("code" in payload) throw new TypeError("Unexpected or malformed Bitget envelope");
    const resultList = (payload as { resultList?: unknown }).resultList;
    if (Array.isArray(resultList)) return resultList.filter((item): item is T => item !== null && typeof item === "object");
  }
  throw new TypeError("Malformed Bitget successful payload");
}

function numberOrNull(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function numberOrZero(value: unknown) { return numberOrNull(value) ?? 0; }
function symbolMap<T extends { symbol?: string }>(rows: T[]) {
  return new Map(rows.filter((row): row is T & { symbol: string } => typeof row.symbol === "string" && row.symbol.length > 0).map((row) => [row.symbol, row]));
}

export function parseBitgetFundingIntervalSeconds(value: unknown): number | null {
  const hours = numberOrNull(value);
  return hours !== null && [1, 2, 4, 8].includes(hours) ? hours * 3600 : null;
}

export function mapBitgetAssetCategory(value: unknown): AssetCategory {
  const category = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (category === "crypto") return "Crypto";
  if (category === "stock" || category === "index") return "股票/指数";
  if (category === "metal" || category === "commodity") return "商品";
  return "其他";
}

/** Pure universe-master intersection and normalization. */
export function normalizeBitgetFundingRows(
  instrumentsPayload: unknown,
  tickersPayload: unknown,
  fundingPayload: unknown,
): CanonicalFundingRateRow[] {
  const instruments = parseBitgetList<BitgetInstrument>(instrumentsPayload);
  const tickers = symbolMap(parseBitgetList<BitgetTicker>(tickersPayload));
  const fundings = symbolMap(parseBitgetList<BitgetCurrentFunding>(fundingPayload));
  const result: CanonicalFundingRateRow[] = [];

  for (const instrument of instruments) {
    if (instrument.type !== "perpetual" || instrument.status !== "online" || !instrument.symbol || !instrument.baseCoin) continue;
    const ticker = tickers.get(instrument.symbol);
    const funding = fundings.get(instrument.symbol);
    if (!ticker || !funding) continue;
    const fundingRate = numberOrNull(funding.fundingRate);
    if (fundingRate === null) continue;
    const markPrice = numberOrZero(ticker.markPrice);
    const lastPrice = numberOrNull(ticker.lastPr ?? ticker.lastPrice) ?? markPrice;
    const open = numberOrNull(ticker.open24h ?? ticker.openPrice24h);
    const officialChange = numberOrNull(ticker.price24hPcnt);
    const openInterest = numberOrZero(ticker.openInterest);
    result.push({
      exchange: "bitget",
      transportMode: "native",
      symbol: instrument.baseCoin,
      rawSymbol: instrument.symbol,
      marketKey: instrument.symbol,
      fundingRate,
      // current-fund-rate is the live current-cycle estimate for the upcoming
      // settlement; history-fund-rate remains the settled-history source.
      predictedFundingRate: fundingRate,
      lastSettlementRate: null,
      markPrice,
      indexPrice: numberOrNull(ticker.indexPrice),
      lastPrice,
      change24h: officialChange !== null ? officialChange * 100 : open && open !== 0 ? ((lastPrice - open) / open) * 100 : 0,
      quoteVolume: numberOrZero(ticker.turnover24h),
      openInterest,
      notionalValue: openInterest * markPrice,
      fundingIntervalSeconds: parseBitgetFundingIntervalSeconds(funding.fundingRateInterval)
        ?? parseBitgetFundingIntervalSeconds(instrument.fundInterval ?? instrument.fundingInterval)
        ?? 8 * 3600,
      assetCategory: mapBitgetAssetCategory(instrument.assetType ?? instrument.symbolType ?? instrument.category),
      bestBid: numberOrNull(ticker.bid1Pr ?? ticker.bid1Price),
      bestAsk: numberOrNull(ticker.ask1Pr ?? ticker.ask1Price),
    });
  }
  return result;
}

export type BitgetRequest = (action: BitgetAction, params: Record<string, string>, signal?: AbortSignal, options?: { priority?: BitgetRequestPriority }) => Promise<unknown>;

const BITGET_API_ORIGIN = "https://api.bitget.com";
const BITGET_ACTION_PATHS: Record<BitgetAction, string> = {
  instruments: "/api/v3/market/instruments",
  tickers: "/api/v3/market/tickers",
  "current-fund-rate": "/api/v3/market/current-fund-rate",
  "history-fund-rate": "/api/v3/market/history-fund-rate",
  candles: "/api/v3/market/candles",
  "history-candles": "/api/v3/market/history-candles",
  orderbook: "/api/v3/market/orderbook",
  "rpi-orderbook": "/api/v3/market/rpi-orderbook",
};
const BITGET_ACTION_DEFAULTS: Partial<Record<BitgetAction, Record<string, string>>> = {
  "history-fund-rate": { cursor: "1", limit: "100" },
  candles: { type: "market", limit: "100" },
  "history-candles": { type: "market", limit: "100" },
  orderbook: { limit: "100" },
  // RPI 订单簿最大 200 档（USDT-FUTURES 与 SPOT 一致，官方文档 default 5）。
  "rpi-orderbook": { limit: "200" },
};

export function buildBitgetUrl(action: BitgetAction, params: Record<string, string> = {}): string {
  const url = new URL(BITGET_ACTION_PATHS[action], BITGET_API_ORIGIN);
  const category = resolveBitgetRequestCategory(params);
  const merged = { ...BITGET_ACTION_DEFAULTS[action], ...params, category };
  for (const [key, value] of Object.entries(merged)) url.searchParams.set(key, value);
  return url.toString();
}

function resolveBitgetRequestCategory(params: Record<string, string>): BitgetPerpCategory {
  if (params.category === "USDT-FUTURES" || params.category === "USDC-FUTURES" || params.category === "COIN-FUTURES") return params.category;
  return params.category === undefined && params.symbol ? getBitgetPerpCategory(params.symbol) : "USDT-FUTURES";
}

/** Local same-origin proxy route. */
const BITGET_PROXY_PATH = "/api/bitget";
const BITGET_PROXY_ALLOWED_PARAMS: Record<BitgetAction, readonly string[]> = {
  instruments: ["symbol"],
  tickers: ["symbol"],
  "current-fund-rate": ["symbol"],
  "history-fund-rate": ["symbol", "cursor", "limit"],
  candles: ["symbol", "interval", "startTime", "endTime", "type", "limit"],
  "history-candles": ["symbol", "interval", "startTime", "endTime", "type", "limit"],
  orderbook: ["symbol", "limit"],
  "rpi-orderbook": ["symbol", "limit"],
};

/** Builds only the route's action and allowlisted query parameters. */
export function buildBitgetProxyUrl(action: BitgetAction, params: Record<string, string> = {}): string {
  const search = new URLSearchParams({ action });
  for (const [key, value] of Object.entries(params)) {
    if (BITGET_PROXY_ALLOWED_PARAMS[action].includes(key)) search.set(key, value);
  }
  const category = resolveBitgetRequestCategory(params);
  if (category !== "USDT-FUTURES" || params.category === "USDT-FUTURES") search.set("category", category);
  return `${BITGET_PROXY_PATH}?${search.toString()}`;
}

/**
 * Only direct transport failures may use the proxy. In particular, a status
 * produced by mapping a successful HTTP response's business code is not an
 * upstream HTTP status and must never trigger fallback.
 */
export function isBitgetProxyEligibleFailure(error: unknown): boolean {
  if (isAbortLikeError(error)) return false;
  if (error instanceof BitgetTimeoutError) return true;
  if (error instanceof BitgetHttpError) {
    return error.source === "http" && (error.status === 403 || error.status === 451 || error.status >= 500);
  }
  if (error instanceof TypeError && error.message.includes("Malformed Bitget")) return false;
  // Fetch network/CORS failures are rejected as ordinary Error/DOMException.
  return error instanceof Error || error instanceof DOMException;
}

/** Direct-first request transport with one same-origin proxy fallback leg. */
export function createBitgetRequest(
  scheduler: Pick<ReturnType<typeof createBitgetScheduler>, "fetchJson"> = bitgetScheduler,
): BitgetRequest {
  return async (action, params, signal, options) => {
    throwIfAborted(signal);
    try {
      return await scheduler.fetchJson(buildBitgetUrl(action, params), { signal }, options?.priority);
    } catch (error) {
      if (signal?.aborted) throw callerAbortReason(signal);
      if (!isBitgetProxyEligibleFailure(error)) throw error;
      throwIfAborted(signal);
      return scheduler.fetchJson(buildBitgetProxyUrl(action, params), { signal }, options?.priority);
    }
  };
}

export const requestBitget: BitgetRequest = createBitgetRequest();

export async function fetchBitgetCanonicalRates(signal?: AbortSignal, request: BitgetRequest = requestBitget, category: BitgetPerpCategory = "USDT-FUTURES") {
  const params: Record<string, string> = category === "USDT-FUTURES" ? {} : { category };
  const [instruments, tickers, funding] = await Promise.all([
    request("instruments", params, signal),
    request("tickers", params, signal),
    request("current-fund-rate", params, signal),
  ]);
  return normalizeBitgetFundingRows(instruments, tickers, funding);
}

export function normalizeBitgetFundingHistory(payload: unknown): CanonicalFundingHistoryPoint[] {
  const deduped = new Map<number, number>();
  for (const row of parseBitgetList<BitgetFundingHistoryEntry>(payload)) {
    // fundingRateTimestamp is the V3 field. fundingTime is retained for the
    // legacy array payload consumed by the original adapter implementation.
    const timestamp = numberOrNull(row.fundingRateTimestamp ?? row.fundingTime);
    const rate = numberOrNull(row.fundingRate);
    if (timestamp !== null && timestamp > 0 && rate !== null && !deduped.has(timestamp)) deduped.set(timestamp, rate);
  }
  return Array.from(deduped, ([timestamp, fundingRate]) => ({ timestamp, fundingRate })).sort((a, b) => a.timestamp - b.timestamp);
}

export function latestBitgetFundingPoint(history: CanonicalFundingHistoryPoint[]) {
  return history.reduce<CanonicalFundingHistoryPoint | null>((latest, point) => !latest || point.timestamp > latest.timestamp ? point : latest, null);
}

/** Hard request budget for a bounded cursor walk; the cutoff, not current interval metadata, ends a successful walk. */
const MAX_FUNDING_HISTORY_PAGES = 100;
/** Maximum documented Bitget settlement cadence used to prove a 30-day boundary. */
const HISTORICAL_SETTLEMENT_BUFFER_MS = 8 * 60 * 60 * 1000;

export async function fetchBitgetFundingHistory(
  rawSymbol: string,
  options: { cutoffTime?: number; endTime?: number; now?: number; asOf?: number; signal?: AbortSignal; pageSize?: number; maxPages?: number; request?: BitgetRequest; priority?: BitgetRequestPriority; requireCutoffCoverage?: boolean } = {},
): Promise<CanonicalFundingHistoryPoint[]> {
  const pageSize = Math.max(1, Math.min(100, options.pageSize ?? 100));
  const maxPages = Math.max(1, Math.min(MAX_FUNDING_HISTORY_PAGES, Math.trunc(options.maxPages ?? MAX_FUNDING_HISTORY_PAGES)));
  const request = options.request ?? requestBitget;
  const requestedEnd = options.endTime ?? options.asOf ?? options.now ?? Date.now();
  const collected = new Map<number, number>();
  let previousOldest = Number.POSITIVE_INFINITY;
  let reachedCutoff = options.cutoffTime === undefined;
  for (let cursor = 1; cursor <= maxPages; cursor += 1) {
    throwIfAborted(options.signal);
    const payload = await request("history-fund-rate", { symbol: rawSymbol, cursor: String(cursor), limit: String(pageSize) }, options.signal, { priority: options.priority });
    const rawRows = parseBitgetList<BitgetFundingHistoryEntry>(payload);
    const rows = normalizeBitgetFundingHistory(payload);
    for (const row of rows) {
      if ((options.cutoffTime === undefined || row.timestamp >= options.cutoffTime) && row.timestamp <= requestedEnd) {
        collected.set(row.timestamp, row.fundingRate);
      }
    }
    const oldest = rows.length ? rows[0].timestamp : Number.POSITIVE_INFINITY;
    if (options.cutoffTime !== undefined && oldest <= options.cutoffTime) {
      reachedCutoff = true;
      break;
    }
    if (!rawRows.length || rawRows.length < pageSize || oldest >= previousOldest) break;
    previousOldest = oldest;
  }
  if (options.requireCutoffCoverage && !reachedCutoff) return [];
  return Array.from(collected, ([timestamp, fundingRate]) => ({ timestamp, fundingRate })).sort((a, b) => a.timestamp - b.timestamp);
}

/** Fetches the latest settlement with one and only one history request. */
export async function fetchLatestBitgetSettlement(
  rawSymbol: string,
  options: { signal?: AbortSignal; request?: BitgetRequest } = {},
): Promise<CanonicalFundingHistoryPoint | null> {
  const history = await fetchBitgetFundingHistory(rawSymbol, {
    signal: options.signal,
    request: options.request,
    pageSize: 1,
    maxPages: 1,
  });
  return latestBitgetFundingPoint(history);
}

const INTERVAL_CONFIG: Record<BitgetCandleInterval, { api: string; ms: number; cap: number; pages: number }> = {
  "1m": { api: "1m", ms: 60_000, cap: 1_500, pages: 15 },
  "5m": { api: "5m", ms: 300_000, cap: 9_000, pages: 90 },
  "1h": { api: "1H", ms: 3_600_000, cap: 9_000, pages: 90 },
  "4h": { api: "4H", ms: 14_400_000, cap: 6_600, pages: 66 },
  // V3 exposes UTC-boundary variants. Native 1D/1W use UTC+8 and must not
  // be substituted for chart data.
  "1d": { api: "1Dutc", ms: 86_400_000, cap: 3_000, pages: 34 },
  // A 90-day transport window holds twelve whole UTC weeks; the 37-request
  // budget leaves enough room to meet the 430-candle cap.
  "1w": { api: "1Wutc", ms: 7 * 86_400_000, cap: 430, pages: 37 },
};
const MAX_HISTORY_WINDOW = 90 * 86_400_000;

export function normalizeBitgetCandles(payload: unknown, interval: BitgetCandleInterval | "1D" = "1d"): CanonicalCandlePoint[] {
  if (!Array.isArray(payload)) throw new TypeError("Malformed Bitget candle payload");
  const intervalKey = interval === "1D" ? "1d" : interval;
  const duration = INTERVAL_CONFIG[intervalKey].ms;
  const deduped = new Map<number, CanonicalCandlePoint>();
  for (const item of payload) {
    if (!Array.isArray(item) || item.length < 6) continue;
    const timestamp = numberOrNull(item[0]);
    if (timestamp === null || timestamp <= 0) continue;
    deduped.set(timestamp, {
      openTime: timestamp,
      closeTime: timestamp + duration - 1,
      open: String(item[1]), high: String(item[2]), low: String(item[3]), close: String(item[4]),
      volume: String(item[5]),
      ...(item[6] === undefined ? {} : { quoteVolume: String(item[6]) }),
    });
  }
  return Array.from(deduped.values()).sort((a, b) => a.openTime - b.openTime);
}

function mondayUtc(timestamp: number) {
  const date = new Date(timestamp);
  const dayStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const offset = (date.getUTCDay() + 6) % 7;
  return dayStart - offset * 86_400_000;
}

function alignBitgetCandleTime(timestamp: number, interval: BitgetCandleInterval, config: { ms: number }) {
  return interval === "1w" ? mondayUtc(timestamp) : Math.floor(timestamp / config.ms) * config.ms;
}

export async function fetchBitgetCandles(
  rawSymbol: string,
  interval: BitgetCandleInterval,
  options: { startTime?: number; endTime?: number; signal?: AbortSignal; request?: BitgetRequest; priority?: BitgetRequestPriority } = {},
): Promise<CanonicalCandlePoint[]> {
  const config = INTERVAL_CONFIG[interval];
  const request = options.request ?? requestBitget;
  const collected = new Map<number, CanonicalCandlePoint>();
  const requestedStart = options.startTime;
  const alignedRequestedStart = requestedStart === undefined ? undefined : alignBitgetCandleTime(requestedStart, interval, config);
  const alignedEnd = alignBitgetCandleTime(options.endTime ?? Date.now(), interval, config);
  // Recent candles are (startTime, endTime]; history candles are
  // [startTime, endTime). Keep their shared seam at the recent oldest candle
  // so history supplies the immediately preceding timestamp.
  const rowsPerRequest = Math.min(100, Math.floor(MAX_HISTORY_WINDOW / config.ms));
  let previousOldest = Number.POSITIVE_INFINITY;

  const normalizePayload = (payload: unknown) => {
    if (!Array.isArray(payload)) throw new TypeError("Malformed Bitget candle payload");
    return normalizeBitgetCandles(payload, interval);
  };
  const addRows = (rows: CanonicalCandlePoint[]) => {
    for (const row of rows) {
      if ((requestedStart === undefined || row.openTime >= requestedStart) && row.openTime <= alignedEnd) {
        collected.set(row.openTime, row);
      }
    }
  };

  // V3's recent endpoint is always the first and exactly one request. Its
  // explicit aligned window also makes a supplied historical end deterministic.
  throwIfAborted(options.signal);
  const oldestRecent = Math.max(
    alignedRequestedStart ?? 1,
    alignedEnd - (rowsPerRequest - 1) * config.ms,
  );
  const recentStart = oldestRecent - config.ms;
  if (recentStart >= alignedEnd) return [];
  const recentPayload = await request("candles", {
    symbol: rawSymbol, interval: config.api, type: "market", limit: "100",
    startTime: String(recentStart), endTime: String(alignedEnd),
  }, options.signal, { priority: options.priority });
  const recentRows = normalizePayload(recentPayload);
  addRows(recentRows);
  let oldest = recentRows.length ? recentRows[0].openTime : Number.POSITIVE_INFINITY;

  const cutoffMet = requestedStart !== undefined && oldest <= requestedStart;
  previousOldest = oldest;
  let end = Number.isFinite(oldest) ? oldest : alignedEnd;

  // The recent request consumes one request from the interval's page budget.
  for (let page = 1; page < config.pages && collected.size < config.cap && !cutoffMet; page += 1) {
    throwIfAborted(options.signal);
    if (end <= 0) break;
    const start = Math.max(alignedRequestedStart ?? 1, end - rowsPerRequest * config.ms);
    if (start >= end) break;
    const maximumRowsForWindow = Math.floor((end - start) / config.ms);
    const payload = await request("history-candles", {
      symbol: rawSymbol, interval: config.api, type: "market", limit: "100",
      startTime: String(start), endTime: String(end),
    }, options.signal, { priority: options.priority });
    const rows = normalizePayload(payload);
    addRows(rows);
    oldest = rows.length ? rows[0].openTime : Number.POSITIVE_INFINITY;
    const rawRowCount = (payload as unknown[]).length;
    if (rawRowCount === 0 || rawRowCount < maximumRowsForWindow || oldest >= previousOldest || (requestedStart !== undefined && oldest <= requestedStart)) break;
    previousOldest = oldest;
    end = oldest;
    if (end <= 0) break;
  }

  return Array.from(collected.values()).sort((a, b) => a.openTime - b.openTime).slice(-config.cap);
}

export function normalizeBitgetOrderBook(payload: unknown, category: BitgetPerpCategory = "USDT-FUTURES"): NormalizedBitgetOrderBook {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new TypeError("Malformed Bitget order book");
  const object = payload as { a?: unknown; b?: unknown; asks?: unknown; bids?: unknown };
  const parseSide = (side: unknown): NormalizedBitgetBookLevel[] => {
    if (!Array.isArray(side)) return [];
    return side.flatMap((level) => {
      if (!Array.isArray(level)) return [];
      const price = numberOrNull(level[0]);
      const baseQty = numberOrNull(level[1]);
      return price !== null && price > 0 && baseQty !== null && baseQty >= 0 ? [{ price, baseQty: category === "COIN-FUTURES" ? baseQty / price : baseQty }] : [];
    });
  };
  return { asks: parseSide(object.a ?? object.asks), bids: parseSide(object.b ?? object.bids) };
}

/**
 * Bitget RPI 订单簿（/api/v3/market/rpi-orderbook）：与普通盘口同为 {a,b} 结构
 * （scheduler 已 unwrap envelope），但每档是 [price, 非RPI数量, RPI数量] 三列，
 * 含 RPI 的总数量 = 非RPI + RPI。
 */
export function normalizeBitgetRpiOrderBook(payload: unknown, category: BitgetPerpCategory = "USDT-FUTURES"): NormalizedBitgetOrderBook {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new TypeError("Malformed Bitget RPI order book");
  const object = payload as { a?: unknown; b?: unknown };
  const toLevel = (level: { price: number; quantity: number }): NormalizedBitgetBookLevel => ({ price: level.price, baseQty: category === "COIN-FUTURES" ? level.quantity / level.price : level.quantity });
  return {
    asks: normalizeRpiSplitLevels(object.a, "ask").map(toLevel),
    bids: normalizeRpiSplitLevels(object.b, "bid").map(toLevel),
  };
}

export async function fetchBitgetOrderBook(rawSymbol: string, limit = resolvePerpImpactDepth("Bitget"), signal?: AbortSignal, request: BitgetRequest = requestBitget, bookMode: BookMode = "normal") {
  const action = bookMode === "rpi" ? "rpi-orderbook" : "orderbook";
  const payload = await request(action, { symbol: rawSymbol, limit: String(Math.max(1, Math.min(1000, Math.trunc(limit)))) }, signal);
  const category = getBitgetPerpCategory(rawSymbol);
  return bookMode === "rpi" ? normalizeBitgetRpiOrderBook(payload, category) : normalizeBitgetOrderBook(payload, category);
}

export function computeBitgetBboSpread(bestBid?: number | null, bestAsk?: number | null): number | null {
  if (!bestBid || !bestAsk || bestBid <= 0 || bestAsk <= 0) return null;
  const midpoint = (bestBid + bestAsk) / 2;
  return midpoint > 0 ? ((bestAsk - bestBid) / midpoint) * 100 : null;
}

export function computeBitgetFundingRatesByInterval(
  history: CanonicalFundingHistoryPoint[],
  interval: "1d" | "4h" | "1h",
) {
  const intervalMs = interval === "1d" ? 86_400_000 : interval === "4h" ? 14_400_000 : 3_600_000;
  const buckets = new Map<number, { total: number; count: number }>();
  for (const point of history) {
    const bucketStartTime = Math.floor(point.timestamp / intervalMs) * intervalMs;
    const bucket = buckets.get(bucketStartTime) ?? { total: 0, count: 0 };
    bucket.total += point.fundingRate;
    bucket.count += 1;
    buckets.set(bucketStartTime, bucket);
  }
  return Array.from(buckets, ([bucketStartTime, bucket]) => ({
    bucketStartTime,
    averageFundingRate: bucket.total / bucket.count,
    sampleCount: bucket.count,
  })).sort((a, b) => a.bucketStartTime - b.bucketStartTime);
}

const BITGET_DETAIL_CANDLE_LIMITS = {
  "1d": 30,
  "4h": 180,
  "1h": 720,
} as const;

/** Keeps the complete 30-day candle budget for the selected chart interval. */
export function selectBitgetDetailCandles(
  candles: CanonicalCandlePoint[],
  interval: keyof typeof BITGET_DETAIL_CANDLE_LIMITS,
): CanonicalCandlePoint[] {
  return candles.slice(-BITGET_DETAIL_CANDLE_LIMITS[interval]);
}

export async function fetchBitgetCanonicalDetail(
  row: Pick<CanonicalFundingRateRow, "symbol" | "rawSymbol" | "marketKey" | "fundingIntervalSeconds" | "bestBid" | "bestAsk">,
  interval: "1d" | "4h" | "1h",
  options: { now?: number; signal?: AbortSignal; request?: BitgetRequest; priority?: BitgetRequestPriority } = {},
): Promise<CanonicalFundingDetail> {
  const now = options.now ?? Date.now();
  // Request one native settlement interval beyond 30 days so a valid boundary
  // sample is retained when the market has one.  Do not require that boundary:
  // new markets must still expose their partial history and latest settlement.
  const cutoffTime = now - 30 * 86_400_000 - HISTORICAL_SETTLEMENT_BUFFER_MS;
  const [fundingHistory, candles] = await Promise.all([
    fetchBitgetFundingHistory(row.rawSymbol, {
      cutoffTime,
      endTime: now,
      maxPages: MAX_FUNDING_HISTORY_PAGES,
      requireCutoffCoverage: false,
      signal: options.signal,
      request: options.request,
      priority: options.priority,
    }),
    fetchBitgetCandles(row.rawSymbol, interval, {
      startTime: cutoffTime,
      endTime: now,
      signal: options.signal,
      request: options.request,
      priority: options.priority,
    }).catch((error): CanonicalCandlePoint[] => {
      if (options.signal?.aborted) throw callerAbortReason(options.signal);
      if (isAbortLikeError(error)) throw error;
      console.warn(`Bitget candle detail request failed for ${row.rawSymbol}; returning funding-only detail`, error);
      return [];
    }),
  ]);

  return {
    exchange: "bitget",
    transportMode: "native",
    symbol: row.symbol,
    rawSymbol: row.rawSymbol,
    marketKey: row.marketKey,
    fundingHistory,
    candles,
    lastSettlementRate: latestBitgetFundingPoint(fundingHistory)?.fundingRate ?? null,
    bidAskSpread: computeBitgetBboSpread(row.bestBid, row.bestAsk),
  };
}

export type BitgetImpactSpreadResult = number | "insufficient" | null;

export function computeBitgetImpactSpreadDetail(
  book: NormalizedBitgetOrderBook,
  notionalUsd: number,
): OrderBookImpactDetailResult {
  return computeOrderBookImpactDetail({
    bids: book.bids.map((level) => ({ price: level.price, quantity: level.baseQty })),
    asks: book.asks.map((level) => ({ price: level.price, quantity: level.baseQty })),
  }, notionalUsd);
}

export function computeBitgetImpactSpread(
  book: NormalizedBitgetOrderBook,
  notionalUsd: number,
): BitgetImpactSpreadResult {
  const detail = computeBitgetImpactSpreadDetail(book, notionalUsd);
  if (detail === null || detail === "insufficient") return detail;
  return detail.spread;
}

export function fetchBitgetImpactSpreadDetail(
  rawSymbol: string,
  notionalUsd: number,
  signal?: AbortSignal,
  request?: BitgetRequest,
  requestedLimit?: number,
  bookMode?: BookMode,
): Promise<OrderBookImpactDetailResult>;
export function fetchBitgetImpactSpreadDetail(
  rawSymbol: string,
  notionalUsd: number,
  signal?: AbortSignal,
  requestedLimit?: number,
  bookMode?: BookMode,
): Promise<OrderBookImpactDetailResult>;
export async function fetchBitgetImpactSpreadDetail(
  rawSymbol: string,
  notionalUsd: number,
  signal?: AbortSignal,
  requestOrLimit: BitgetRequest | number = requestBitget,
  requestedLimitOrBookMode: number | BookMode = resolvePerpImpactDepth("Bitget"),
  bookMode: BookMode = "normal",
): Promise<OrderBookImpactDetailResult> {
  const request = typeof requestOrLimit === "function" ? requestOrLimit : requestBitget;
  const limit = typeof requestOrLimit === "number"
    ? requestOrLimit
    : typeof requestedLimitOrBookMode === "number" ? requestedLimitOrBookMode : resolvePerpImpactDepth("Bitget");
  const mode = typeof requestedLimitOrBookMode === "string" ? requestedLimitOrBookMode : bookMode;
  const depth = mode === "rpi" ? clampRpiDepth("Bitget", "perp", limit) : limit;
  const book = await fetchBitgetOrderBook(rawSymbol, depth, signal, request, mode);
  return computeBitgetImpactSpreadDetail(book, notionalUsd);
}

export function fetchBitgetImpactSpread(
  rawSymbol: string,
  notionalUsd: number,
  signal?: AbortSignal,
  request?: BitgetRequest,
  requestedLimit?: number,
  bookMode?: BookMode,
): Promise<BitgetImpactSpreadResult>;
export function fetchBitgetImpactSpread(
  rawSymbol: string,
  notionalUsd: number,
  signal?: AbortSignal,
  requestedLimit?: number,
  bookMode?: BookMode,
): Promise<BitgetImpactSpreadResult>;
export async function fetchBitgetImpactSpread(
  rawSymbol: string,
  notionalUsd: number,
  signal?: AbortSignal,
  requestOrLimit: BitgetRequest | number = requestBitget,
  requestedLimitOrBookMode: number | BookMode = resolvePerpImpactDepth("Bitget"),
  bookMode: BookMode = "normal",
): Promise<BitgetImpactSpreadResult> {
  const request = typeof requestOrLimit === "function" ? requestOrLimit : requestBitget;
  const limit = typeof requestOrLimit === "number"
    ? requestOrLimit
    : typeof requestedLimitOrBookMode === "number" ? requestedLimitOrBookMode : resolvePerpImpactDepth("Bitget");
  const mode = typeof requestedLimitOrBookMode === "string" ? requestedLimitOrBookMode : bookMode;
  const detail = await fetchBitgetImpactSpreadDetail(rawSymbol, notionalUsd, signal, request, limit, mode);
  if (detail === null || detail === "insufficient") return detail;
  return detail.spread;
}
