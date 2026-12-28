import { createMarketLane } from "../spot-perp-arbitrage/market-stream";
import { throwIfAborted } from "../utils/abort";
import { parseTapeCsv, validateTapeSymbol } from "./omni-tape-parse";
import type { TapeHistory, TapePoint, TapeSummary } from "./omni-tape-types";
import { analyzeTapeHistory } from "./omni-tape-analytics";

export const TAPE_REFRESH_MS = 15 * 60_000;
export const TAPE_BATCH = 8;
export type TapeIndex = Record<string, TapeSummary>;

// A search can be unmounted and re-mounted on every keystroke. Keep a small
// browser cache, but never permanently cache failed, malformed or aborted reads.
function cachedLoader<T>(limit: number, read: (key: string, signal: AbortSignal) => Promise<T>) {
  const cache = new Map<string, { value: T; expires: number }>();
  const active = new Map<string, { controller: AbortController; readers: number; promise: Promise<T> }>();
  return async (key: string, signal: AbortSignal) => {
    // Let a discarded render cancel its batch before starting network IO.
    await Promise.resolve();
    throwIfAborted(signal);
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    let job = active.get(key);
    if (!job || job.controller.signal.aborted) {
      const controller = new AbortController();
      // Use the same quarter-hour boundary as the refresh timer, not the
      // response time: slow downloads must not skip the next refresh.
      const expires = (Math.floor(Date.now() / TAPE_REFRESH_MS) + 1) * TAPE_REFRESH_MS;
      const promise = read(key, controller.signal).then(value => {
        throwIfAborted(controller.signal);
        cache.delete(key);
        cache.set(key, { value, expires });
        if (cache.size > limit) cache.delete(cache.keys().next().value!);
        return value;
      }).finally(() => {
        if (active.get(key)?.controller === controller) active.delete(key);
      });
      job = { controller, readers: 0, promise };
      active.set(key, job);
    }
    const shared = job;
    shared.readers++;
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        if (--shared.readers === 0) shared.controller.abort();
        reject(signal.reason);
      };
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
      shared.promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    });
  };
}

async function request(query: string, signal: AbortSignal) {
  const response = await fetch(`/api/omni-tape${query}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (!response.ok) throw new Error(`Omni Tape (${response.status})`);
  return response;
}

const readIndex = cachedLoader<TapeIndex>(1, async (_, signal) => {
  const data = await (await request("", signal)).json();
  if (!data || typeof data !== "object" || !Object.keys(data).some(validateTapeSymbol)) {
    throw new Error("Invalid Omni Tape summary");
  }
  return data;
});

export function loadTapeIndex(signal: AbortSignal) {
  return readIndex("latest", signal);
}

const readPoints = cachedLoader<TapePoint[]>(32, async (symbol, signal) => {
  if (!validateTapeSymbol(symbol)) throw new Error("Invalid ticker");
  const csv = await (await request(`?symbol=${encodeURIComponent(symbol)}`, signal)).text();
  throwIfAborted(signal);
  const points = parseTapeCsv(csv, symbol);
  if (!points.length) throw new Error("Empty Omni Tape history");
  return points;
});

export function loadTapeHistories(
  targets: readonly [symbol: string, intervalSeconds: number][],
  signal: AbortSignal,
  publish: (symbol: string, result: TapeHistory | null) => void,
) {
  const enqueue = createMarketLane<[string, number]>({ concurrency: 3, delayMs: 50 }, signal, async ([symbol, interval]) => {
    let history: TapeHistory | null = null;
    try {
      const points = await readPoints(symbol, signal);
      if (!signal.aborted) history = analyzeTapeHistory(points, symbol, interval);
    } catch {
      // A missing CSV affects one reference panel, never the official catalogue.
    }
    if (!signal.aborted) publish(symbol, history);
  });
  enqueue([...new Map(targets).entries()]);
}
