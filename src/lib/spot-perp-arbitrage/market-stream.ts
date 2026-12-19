import { sleep } from "../utils/abort";
import { marketId, type ArbitrageMarket } from "./model";

type MarketBatch = (markets: readonly ArbitrageMarket[]) => void;
export type StartMarketWork = (controller: AbortController) => MarketBatch;

/** A query owns its pending and completed work, even when OI hydration replaces row objects. */
export function createMarketStream(start: StartMarketWork) {
  let controller = new AbortController();
  let submit = start(controller);
  let seen = new Set<string>();
  return {
    update(markets: readonly ArbitrageMarket[]) {
      if (controller.signal.aborted) return;
      const ids = new Set<string>();
      const added: ArbitrageMarket[] = [];
      for (const market of markets) {
        const id = marketId(market);
        if (!seen.has(id) && !ids.has(id)) added.push(market);
        ids.add(id);
      }
      // A partial catalogue retry can remove contracts. Don't leave those jobs or
      // their loading flags attached to the replacement result.
      if (ids.size !== seen.size + added.length) {
        controller.abort();
        controller = new AbortController();
        submit = start(controller);
        if (markets.length) submit(markets);
      } else if (added.length) {
        submit(added);
      }
      seen = ids;
    },
    abort: () => controller.abort(),
  };
}

/** Late arrivals share the same workers and pacing as the first batch. */
export function createMarketLane<T>(
  profile: { concurrency: number; delayMs: number },
  signal: AbortSignal,
  worker: (item: T) => Promise<void>,
) {
  const queue: T[] = [];
  let running = 0;
  async function run() {
    running++;
    try {
      while (queue.length && !signal.aborted) {
        await worker(queue.shift()!);
        if (profile.delayMs > 0 && !signal.aborted) {
          await sleep(profile.delayMs, signal).catch(() => { /* cancelled during pacing */ });
        }
      }
    } finally {
      running--;
    }
  }
  return (batch: readonly T[]) => {
    if (signal.aborted) return;
    queue.push(...batch);
    while (queue.length && running < profile.concurrency) void run();
  };
}
