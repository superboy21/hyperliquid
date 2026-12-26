import { fetchPerpExchangeRates } from "../search";
import { fetchSpotExchangeMarkets, SEARCH_EXCHANGES, SPOT_SEARCH_EXCHANGES } from "../spot-search";
import { asPerpMarket, asSpotMarket, type ArbitrageMarket } from "./model";
import type { ArbitrageExchange, MarketKindFilter } from "./query";

export interface MarketSourceState {
  exchange: ArbitrageExchange;
  kind: ArbitrageMarket["kind"];
  status: "loading" | "ready" | "partial" | "error";
}

export const INITIAL_MARKET_SOURCES: MarketSourceState[] = (["perp", "spot"] as const).flatMap(
  (kind) => (kind === "spot" ? SPOT_SEARCH_EXCHANGES : SEARCH_EXCHANGES).map((exchange) => ({ exchange, kind, status: "loading" as const })),
);

async function loadSource({ exchange, kind }: MarketSourceState, signal: AbortSignal) {
  if (kind === "spot") {
    const rows = await fetchSpotExchangeMarkets(exchange, signal);
    return { markets: rows.map(asSpotMarket), partial: false };
  }
  const { rows, partial } = await fetchPerpExchangeRates(exchange, signal);
  return { markets: rows.map(asPerpMarket), partial };
}

type SourceLoader = (source: MarketSourceState, signal: AbortSignal) =>
  Promise<{ markets: ArbitrageMarket[]; partial: boolean }>;

/** One full refresh owns the initial requests and all subsequent single-source retries. */
export function startMarketSources(
  signal: AbortSignal,
  onStatus: (sources: MarketSourceState[]) => void,
  onMarkets: (update: (current: ArbitrageMarket[]) => ArbitrageMarket[]) => void,
  load: SourceLoader = loadSource,
) {
  let sources = INITIAL_MARKET_SOURCES;
  const sourceIndexes = new Map(sources.map((source, index) => [`${source.kind}:${source.exchange}`, index]));

  function setStatus(index: number, status: MarketSourceState["status"]) {
    sources = sources.map((source, i) => i === index ? { ...source, status } : source);
    onStatus(sources);
  }

  async function request(index: number) {
    const source = sources[index];
    if (source.status !== "loading") setStatus(index, "loading");
    let result;
    try {
      result = await load(source, signal);
    } catch (error) {
      if (signal.aborted) return;
      console.warn(`[Search] ${source.exchange} ${source.kind} list failed:`, error);
    }
    if (signal.aborted) return;
    // An empty exchange-wide catalogue (before user filtering) is not evidence of success.
    if (!result?.markets.length) {
      setStatus(index, source.status === "partial" ? "partial" : "error");
      return;
    }
    const { markets, partial } = result;
    onMarkets((current) => {
      if (signal.aborted) return current;
      const remaining = current.filter((market) =>
        market.kind !== source.kind || market.source.exchange !== source.exchange);
      const insertion = remaining.findIndex((market) =>
        (sourceIndexes.get(`${market.kind}:${market.source.exchange}`) ?? Infinity) > index);
      const position = insertion < 0 ? remaining.length : insertion;
      return [...remaining.slice(0, position), ...markets, ...remaining.slice(position)];
    });
    setStatus(index, partial ? "partial" : "ready");
  }

  if (!signal.aborted) {
    onMarkets((current) => signal.aborted ? current : []);
    onStatus(sources);
  }
  const settled = signal.aborted
    ? Promise.resolve()
    : Promise.all(sources.map((_, index) => request(index))).then(() => {});
  return {
    settled,
    retry(source: MarketSourceState) {
      // Ignore stale buttons, including a second click before React repaints.
      const index = sources.indexOf(source);
      if (signal.aborted || index < 0 || (source.status !== "partial" && source.status !== "error")) return;
      return request(index);
    },
  };
}

export function incompleteSearchMessage(
  sources: readonly MarketSourceState[],
  selected: ReadonlySet<ArbitrageExchange>,
  filter: MarketKindFilter,
  includeSpot: boolean,
  includePerp: boolean,
) {
  const relevant = sources.filter(({ exchange, kind }) =>
    (!selected.size || selected.has(exchange)) && (filter === "all" || filter === kind)
    && (kind === "spot" ? includeSpot : includePerp));
  if (relevant.length && relevant.every(({ status }) => status === "error")) {
    return "所选市场列表加载失败，请重试。";
  }
  if (relevant.some(({ status }) => status === "loading")) {
    return "市场列表仍在后台加载，结果会自动补充。";
  }
  if (relevant.some(({ status }) => status !== "ready")) {
    return "已加载的市场中暂无匹配结果。部分市场列表不完整，请重试失败的来源。";
  }
  return null;
}
