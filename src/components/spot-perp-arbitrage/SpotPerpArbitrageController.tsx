"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchAllRates,
  fetchDetailForSymbol,
  hydrateSearchAsterOpenInterest,
  hydrateSearchBinanceOpenInterest,
  partitionProgressiveDetailRates,
  type DetailResult,
  type SearchExchangeRate,
} from "@/lib/search";
import {
  fetchAllSpotMarkets,
  fetchSpotDetail,
  isBitgetRealityWeekend,
  type SpotDetailResult,
  type SpotMarketRow,
} from "@/lib/spot-search";
import {
  DEFAULT_IMPACT_NOTIONAL,
  IMPACT_NOTIONAL_PRESETS,
  DEFAULT_PREMIUM_INDEX_NOTIONAL,
  PREMIUM_INDEX_NOTIONAL_PRESETS,
  computePremiumIndex,
  fetchBookModeTopBbo,
  fetchSearchImpactSpreadDetail,
  type ImpactSpreadDetailResult,
} from "@/lib/impact-price";
import { fetchSpotImpactSpreadDetail } from "@/lib/spot-impact-price";
import { hasRpiEndpoint, type BookMode } from "@/lib/rpi-book";
import { toBookTarget } from "@/lib/order-book/project";
import type { BookTarget } from "@/lib/order-book/types";
import { useLiveOrderBook } from "@/hooks/use-live-order-book";
import { fetchOfficialPremium, prefetchOfficialPremiumContext } from "@/lib/official-premium";
import { isBinanceCoinmPerpSymbol } from "@/lib/binance-coinm-symbol";
import { getBitgetPerpCategory } from "@/lib/bitget-perp-category";
import { getBybitPerpCategory } from "@/lib/bybit-perp-category";
import { fetchKrakenPremiumSnapshot } from "@/lib/adapters/kraken-premium";
import { DETAIL_LANE_PROFILE } from "@/lib/search-detail-lanes";
import { getSearchIntervalMs, type SearchCandleResult, type SearchChartInterval } from "@/lib/search-candles";
import type { SpotCandleResult } from "@/lib/spot-search-candles";
import type { ComboCandleResult } from "@/lib/combo";
import type { CombinationWeights } from "@/lib/combo-weighting";
import {
  DEFAULT_SPOT_QUOTE_FILTER,
  EMPTY_SELECTION,
  PERP_SETTLEMENT_FILTERS,
  SPOT_QUOTE_FILTERS,
  asPerpMarket,
  asSpotMarket,
  applyAsterOpenInterestHydration,
  applyBinanceOpenInterestHydration,
  combineLoadedLegs,
  filterAlignedRange,
  loadMarketCandles,
  marketDisplaySymbol,
  marketId,
  searchArbitrageMarkets,
  selectPendingAsterOpenInterestTargets,
  selectPendingBinanceOpenInterestTargets,
  toTableRow,
  transitionSelection,
  DEFAULT_STRATEGY_SETTINGS,
  applyStrategyDraft,
  computeStrategyRecommendations,
  createChartPlan,
  type ArbitrageChartRange,
  type ArbitrageExchange,
  type ArbitrageMarket,
  type ChartPlan,
  type LoadedLeg,
  type MarketTableDetail,
  type OrderedSelection,
  type SpotContainingCombinationResult,
  type SpotQuoteFilter,
  type PerpSettlementFilter,
  type MarketKindFilter,
  type StrategyDraftSettings,
  type StrategyLegFunding,
  type StrategyRecommendationLimit,
  type StrategyChartOverride,
  type StrategyRecommendation,
  analyzePair,
  alignedPairCloses,
  estimatePairModel,
  pairEntryFundingCloseTime,
  timedClosesFromPairLeg,
  timedClosesFromLoadedLeg,
  calculatePairTradeSeries,
  type PairAnalysis,
  type PairTradeSeries,
  type TimedClose,
} from "@/lib/spot-perp-arbitrage";
import { estimateDailyPairVaR, estimatePairHistoricalVolatility, estimateSimpleReturnRegression } from "@/lib/spot-perp-arbitrage/pair-risk";
import { resolvePairBeta } from "@/lib/spot-perp-arbitrage/pair-beta-selection";
import { filterInChartTimeSelection, filterTimedInChartTimeSelection, type ChartTimeSelection } from "@/lib/spot-perp-arbitrage/chart-time-selection";
import { selectPairFitWindow, fitWindowFromViewport, type PairFitWindowMode, type PairFitWindowSpec } from "@/lib/spot-perp-arbitrage/pair-fit-window";
import { analyzePairViewport } from "@/lib/spot-perp-arbitrage/pair-statistics";
import { createChartRequestWindow } from "@/lib/chart-request-window";
import { CHART_TIME_ZONES, formatChartDateTime, type ChartTimeZone } from "@/lib/chart-timezone";
import SearchCandlesChart from "@/components/search/SearchCandlesChart";
import ComboSearchCandlesChart from "@/components/search/ComboSearchCandlesChart";
import SpotSearchCandlesChart from "@/components/spot-perp-arbitrage/SpotSearchCandlesChart";
import ArbitrageMarketTable from "./ArbitrageMarketTable";
import StrategyRecommendations from "./StrategyRecommendations";
import SpotContainingCombinationChart from "./SpotContainingCombinationChart";
import MixedAnalyticsDashboard from "./MixedAnalyticsDashboard";
import SingleMarketAnalyticsDashboard from "./SingleMarketAnalyticsDashboard";
import LiveOrderBookPanel, { preferenceForTargetChange, resolveLiveBookTarget, shouldShowLiveBookToggle, type LiveBookPreference } from "./LiveOrderBookPanel";
import CombinationOrderBookPanel, { EMPTY_COMBINATION_PREFERENCE, combinationPreferenceKey, preferenceForCombinationChange, shouldShowCombinationToggle, type CombinationBookPreference } from "./CombinationOrderBookPanel";
import { CombinationWeightControls, DEFAULT_PAIR_FIT_WINDOW_SPEC, fitWindowPreset, fitWindowSetEnd, fitWindowSetStart, fitWindowUnavailableCopy, resolvePairModelSpec, resolvePairTradeEntryTime, selectedEntryTime, useCombinationWeighting, type PairTradeEntryChoice } from "./CombinationWeightControls";

type UniverseState = "loading" | "ready" | "error";
type SpreadMode = "top" | "impact";
type PremiumIndexMode = "adaptive" | "manual";
type ChartPayload =
  | { kind: "single"; leg: LoadedLeg }
  | { kind: "perp-combo"; result: ComboCandleResult }
  | { kind: "spot-combo"; result: SpotContainingCombinationResult };

const SINGLE_RANGE_MS: Record<ArbitrageChartRange, number | null> = {
  all: null,
  "3y": 3 * 365 * 24 * 60 * 60 * 1000,
  "1y": 365 * 24 * 60 * 60 * 1000,
  "6m": 183 * 24 * 60 * 60 * 1000,
  "1m": 30 * 24 * 60 * 60 * 1000,
  "1d": 24 * 60 * 60 * 1000,
  "4h": 4 * 60 * 60 * 1000,
};

const QUOTE_LABELS: Record<SpotQuoteFilter, string> = {
  USDT: "USDT",
  USDC: "USDC",
  U: "U",
  USD1: "USD1",
  USD: "USD",
};

const SETTLEMENT_LABELS: Record<PerpSettlementFilter, string> = {
  USDT: "USDT",
  USD: "USD",
  USD1: "USD1",
  "coin-m": "币本位",
};

function CurrencyPicker<T extends string>({ id, label, emptyHint, options, labels, selected, onChange }: {
  id: string;
  label: string;
  emptyHint: string;
  options: readonly T[];
  labels: Record<T, string>;
  selected: readonly T[];
  onChange: (values: T[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  const allSelected = options.every((value) => selected.includes(value));
  const summary = selected.length === 0 ? "未选择" : allSelected
    ? "已全选" : selected.map((value) => labels[value]).join("、");

  return (
    <div
      ref={containerRef}
      className="relative shrink-0"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          setOpen(false);
          buttonRef.current?.focus();
        }
      }}
    >
      <span id={`${id}-label`} className="mb-1 block text-[11px] font-medium text-gray-400">{label}</span>
      <button
        ref={buttonRef}
        type="button"
        aria-labelledby={`${id}-label ${id}-summary`}
        aria-expanded={open}
        aria-controls={`${id}-options`}
        onClick={() => setOpen((value) => !value)}
        className="flex h-[44px] w-full min-w-28 items-center justify-between gap-3 rounded-lg border border-gray-700 bg-gray-900 px-3 text-left text-sm font-medium text-gray-200 transition-colors hover:border-gray-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 sm:w-auto"
      >
        <span id={`${id}-summary`}>{summary}</span><span aria-hidden="true" className="text-gray-500">▾</span>
      </button>
      {open && (
        <div id={`${id}-options`} role="group" aria-label={`选择${label}`} className="absolute left-0 z-30 mt-1 w-48 rounded-lg border border-gray-700 bg-gray-900 p-2 shadow-xl">
          <div className="mb-1 flex gap-1">
            <button
              type="button"
              onClick={() => { if (!allSelected) onChange([...options]); }}
              className="flex-1 rounded-md px-2 py-1.5 text-xs font-medium text-violet-300 hover:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >全选</button>
            <button
              type="button"
              onClick={() => { if (selected.length > 0) onChange([]); }}
              className="flex-1 rounded-md px-2 py-1.5 text-xs font-medium text-violet-300 hover:bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >全不选</button>
          </div>
          {options.map((value) => (
            <label key={value} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm text-gray-200 hover:bg-gray-800">
              <input
                type="checkbox"
                checked={selected.includes(value)}
                onChange={() => onChange(options.filter((option) => option === value ? !selected.includes(option) : selected.includes(option)))}
                className="accent-violet-500"
              />
              {labels[value]}
            </label>
          ))}
          <p className="border-t border-gray-800 px-2 pt-2 text-xs text-gray-500">{emptyHint}</p>
        </div>
      )}
    </div>
  );
}

const ALL_EXCHANGES: ArbitrageExchange[] = ["Hyperliquid", "Gate.io", "Binance", "Lighter", "OKX", "Bitget", "Bybit", "Kraken", "Aster"];

const DEFAULT_STRATEGY_DRAFT: StrategyDraftSettings = {
  minGross: String(DEFAULT_STRATEGY_SETTINGS.minGross),
  maxGross: String(DEFAULT_STRATEGY_SETTINGS.maxGross),
  totalFee: String(DEFAULT_STRATEGY_SETTINGS.totalFee),
  spotOnlyBuy: DEFAULT_STRATEGY_SETTINGS.spotOnlyBuy,
  convergenceDays: String(DEFAULT_STRATEGY_SETTINGS.convergenceDays),
};

export function normalizeChartRange(
  interval: SearchChartInterval,
  range: ArbitrageChartRange,
  singleSpot: boolean,
): ArbitrageChartRange {
  if (interval === "1m") return range === "1d" || range === "4h" ? range : "1d";
  if (range === "4h") return "1d";
  if (singleSpot && range === "3y") return "1y";
  return range;
}

/** Only Bitget perp transport consumes the bounded chart request window. */
export function hasSelectedBitgetPerp(...markets: Array<ArbitrageMarket | null | undefined>): boolean {
  return markets.some((market) => market?.kind === "perp" && market.source.exchange === "Bitget");
}

function hasFixedUsdFundingNotional(market: ArbitrageMarket): boolean {
  if (market.kind !== "perp") return false;
  const { exchange, rawSymbol } = market.source;
  return (exchange === "OKX" && rawSymbol?.endsWith("-USD-SWAP") === true)
    || (exchange === "Binance" && isBinanceCoinmPerpSymbol(rawSymbol))
    || (exchange === "Bitget" && getBitgetPerpCategory(rawSymbol ?? "") === "COIN-FUTURES")
    || (exchange === "Bybit" && getBybitPerpCategory(rawSymbol ?? "") === "inverse");
}

/** Pair identity used to scope combined-book preferences and payload checks. */
export function comboPlanKey(plan: {
  kind: "combo"; leg1: ArbitrageMarket; leg2: ArbitrageMarket;
} | null): string | null {
  return plan === null
    ? null
    : combinationPreferenceKey(String(marketId(plan.leg1)), String(marketId(plan.leg2)));
}

export interface LiveBookWiring {
  /** Refreshed market row for the selected single leg, or null when not a single chart. */
  target: BookTarget | null;
  targetId: string | null;
  /** Both legs of the spread/ratio chart, resolved against the refreshed market rows. */
  combinationKey: string | null;
  targetA: BookTarget | null;
  targetB: BookTarget | null;
  singleOpen: boolean;
  singleWsMode: boolean;
  combinationOpen: boolean;
  combinationWsMode: boolean;
}

/**
 * Every live-book value the controller needs, computed in one pure step. Keeping
 * the identity rules out of the component makes them testable without a DOM:
 * market refresh keeps a session, a leg swap or reversal closes and resets it,
 * and the timeframe or spread/ratio mode never touches it.
 */
export function resolveLiveBookWiring(input: {
  plan: ChartPlan;
  markets: readonly ArbitrageMarket[];
  singlePreference: LiveBookPreference;
  combinationPreference: CombinationBookPreference;
}): LiveBookWiring {
  const { plan, markets, singlePreference, combinationPreference } = input;
  const singleMarket = plan?.kind === "single" ? plan.leg1 : undefined;
  const target = resolveLiveBookTarget(singleMarket, markets);
  const targetId = target?.id ?? null;
  // A stale preference never keeps a session open: both values below compare
  // the scope key before reporting it as open.
  const singleScope = preferenceForTargetChange(singlePreference, targetId);
  const singleOpen = Boolean(target && singleScope.targetId === target.id && singleScope.open);
  const singleWsMode = Boolean(target && singleScope.targetId === target.id && singleScope.wsMode);

  const comboPlan = plan?.kind === "combo" ? plan : null;
  const targetA = comboPlan ? resolveLiveBookTarget(comboPlan.leg1, markets) : null;
  const targetB = comboPlan ? resolveLiveBookTarget(comboPlan.leg2, markets) : null;
  const combinationKey = comboPlanKey(comboPlan);
  const combinationScope = preferenceForCombinationChange(combinationPreference, combinationKey);
  const combinationOpen = combinationKey !== null
    && combinationScope.key === combinationKey && combinationScope.open;
  const combinationWsMode = combinationKey !== null
    && combinationScope.key === combinationKey && combinationScope.wsMode;

  return {
    target,
    targetId,
    combinationKey,
    targetA,
    targetB,
    singleOpen,
    singleWsMode,
    combinationOpen,
    combinationWsMode,
  };
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function wait(delayMs: number, signal: AbortSignal): Promise<void> {
  if (delayMs <= 0) return Promise.resolve();
  if (signal.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise((resolve) => {
    const timer = window.setTimeout(done, delayMs);
    function done() {
      signal.removeEventListener("abort", aborted);
      resolve();
    }
    function aborted() {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", aborted);
      resolve();
    }
    signal.addEventListener("abort", aborted, { once: true });
  });
}

async function runBounded<T>(
  values: readonly T[],
  concurrency: number,
  signal: AbortSignal,
  worker: (value: T) => Promise<void>,
  delayMs = 0,
): Promise<void> {
  let cursor = 0;
  const run = async () => {
    while (!signal.aborted && cursor < values.length) {
      const value = values[cursor++];
      await worker(value);
      if (!signal.aborted && delayMs > 0) await wait(delayMs, signal);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, run));
}

function perpDetail(detail: DetailResult): MarketTableDetail {
  return {
    historicalVolatility: detail.historicalVolatility,
    topSpread: detail.bidAskSpread,
    bestBid: detail.bestBid,
    bestAsk: detail.bestAsk,
    lastSettlementRate: detail.lastSettlementRate,
    avgFundingRate2d: detail.avgFundingRate2d,
    avgFundingRate7d: detail.avgFundingRate7d,
    avgFundingRate30d: detail.avgFundingRate30d,
  };
}

function spotDetail(detail: SpotDetailResult): MarketTableDetail {
  return {
    historicalVolatility: detail.historicalVolatility,
    topSpread: detail.topSpread,
    topSpreadSource: detail.topSpreadSource,
    bestBid: detail.bestBid,
    bestAsk: detail.bestAsk,
  };
}

function bboSpreadPct(bestBid?: number, bestAsk?: number): number | null {
  if (!bestBid || !bestAsk || bestBid <= 0 || bestAsk <= 0) return null;
  const mid = (bestBid + bestAsk) / 2;
  return mid > 0 ? ((bestAsk - bestBid) / mid) * 100 : null;
}

/**
 * 按盘口模式获取市场 impact 价差详情。RPI 模式下：
 * - 无 RPI 端点的产品直接走普通盘口（不提示）；
 * - 有 RPI 端点但请求失败（返回 null 或抛错）→ 回退普通盘口并回调 onRpiFallback 提示。
 */
async function fetchImpactDetailForMarket(
  market: ArbitrageMarket,
  notional: number,
  signal: AbortSignal,
  bookMode: BookMode,
  onRpiFallback: (id: string, label: string) => void,
): Promise<ImpactSpreadDetailResult> {
  const kind = market.kind;
  const id = String(marketId(market));
  const fetchWith = (mode: BookMode) => market.kind === "perp"
    ? fetchSearchImpactSpreadDetail(market.source, signal, notional, "max", mode)
    : fetchSpotImpactSpreadDetail(market.source, notional, signal, "max", mode);
  // Weekend Reality pricing has its own public V3 depth path. It must win over
  // the UI's RPI mode so a failed V3 request cannot trigger RPI/V2 retries or a
  // misleading RPI fallback warning.
  if (market.kind === "spot" && isBitgetRealityWeekend(market.source)) return fetchWith("normal");
  if (bookMode !== "rpi" || !hasRpiEndpoint(market.source.exchange, kind)) {
    return fetchWith("normal");
  }
  try {
    const rpi = await fetchWith("rpi");
    if (rpi !== null) return rpi;
  } catch (error) {
    if (signal.aborted || isAbortError(error)) throw error;
    // RPI 端点请求失败 → 走下方普通盘口回退。
  }
  onRpiFallback(id, `${market.source.exchange} ${marketDisplaySymbol(market)}`);
  return fetchWith("normal");
}

function filterSinglePerp(result: SearchCandleResult, range: ArbitrageChartRange): SearchCandleResult {
  const duration = SINGLE_RANGE_MS[range];
  if (duration === null) return result;
  const cutoff = Date.now() - duration;
  return {
    ...result,
    candles: result.candles.filter((point) => point.openTime >= cutoff),
    fundingRates: result.fundingRates.filter((point) => point.time >= cutoff),
  };
}

function filterSingleSpot(result: SpotCandleResult, range: ArbitrageChartRange): SpotCandleResult {
  const duration = SINGLE_RANGE_MS[range];
  if (duration === null) return result;
  const cutoff = Date.now() - duration;
  return { ...result, candles: result.candles.filter((point) => point.openTime >= cutoff) };
}

export default function SpotPerpArbitrageController() {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [spotQuotes, setSpotQuotes] = useState<SpotQuoteFilter[]>([DEFAULT_SPOT_QUOTE_FILTER]);
  const [perpSettlement, setPerpSettlement] = useState<PerpSettlementFilter[]>(["USDT", "USD"]);
  const [marketFilter, setMarketFilter] = useState<MarketKindFilter>("all");
  const [selectedExchanges, setSelectedExchanges] = useState<ReadonlySet<ArbitrageExchange>>(new Set());
  const [universe, setUniverse] = useState<ArbitrageMarket[]>([]);
  const [perpUniverseState, setPerpUniverseState] = useState<UniverseState>("loading");
  const [spotUniverseState, setSpotUniverseState] = useState<UniverseState>("loading");
  const universeGenerationRef = useRef(0);
  const universeAbortRef = useRef<AbortController | null>(null);
  const oiAbortRef = useRef<AbortController | null>(null);
  const oiGenerationRef = useRef(0);
  const oiResultContractRef = useRef("");

  const [details, setDetails] = useState<Map<string, MarketTableDetail>>(new Map());
  const [detailLoading, setDetailLoading] = useState<Set<string>>(new Set());
  const [detailErrors, setDetailErrors] = useState<Set<string>>(new Set());
  const detailAbortRef = useRef<AbortController | null>(null);
  const detailGenerationRef = useRef(0);

  const [spreadMode, setSpreadMode] = useState<SpreadMode>("top");
  const [impactNotional, setImpactNotional] = useState(DEFAULT_IMPACT_NOTIONAL);
  const impactNotionalRef = useRef(impactNotional);
  impactNotionalRef.current = impactNotional;
  const [customNotional, setCustomNotional] = useState(String(DEFAULT_IMPACT_NOTIONAL));
  const [editingCustomNotional, setEditingCustomNotional] = useState(false);
  const [impactResults, setImpactResults] = useState<Map<string, ImpactSpreadDetailResult>>(new Map());
  const [impactLoading, setImpactLoading] = useState<Set<string>>(new Set());
  const [impactErrors, setImpactErrors] = useState<Set<string>>(new Set());
  const impactAbortRef = useRef<AbortController | null>(null);

  const [strategyOpen, setStrategyOpen] = useState(false);
  const [strategyExcludedMarketIds, setStrategyExcludedMarketIds] = useState<Set<string>>(new Set());
  const [strategyChartOverride, setStrategyChartOverride] = useState<StrategyChartOverride | null>(null);
  const [strategyChartMode, setStrategyChartMode] = useState<"ratio" | "spread">("ratio");
  const [selectedRecommendationKey, setSelectedRecommendationKey] = useState<string | null>(null);
  const [strategyDraft, setStrategyDraft] = useState<StrategyDraftSettings>(DEFAULT_STRATEGY_DRAFT);
  const [strategyRecommendationLimit, setStrategyRecommendationLimit] = useState<StrategyRecommendationLimit>(DEFAULT_STRATEGY_SETTINGS.recommendationLimit);
  const [appliedImpactNotional, setAppliedImpactNotional] = useState(DEFAULT_IMPACT_NOTIONAL);
  const appliedImpactNotionalRef = useRef(DEFAULT_IMPACT_NOTIONAL);

  const [premiumIndexNotional, setPremiumIndexNotional] = useState(DEFAULT_PREMIUM_INDEX_NOTIONAL);
  const [premiumIndexCustomNotional, setPremiumIndexCustomNotional] = useState(String(DEFAULT_PREMIUM_INDEX_NOTIONAL));
  const [editingPremiumIndexCustom, setEditingPremiumIndexCustom] = useState(false);
  const [premiumIndexMode, setPremiumIndexMode] = useState<PremiumIndexMode>("adaptive");
  const [premiumIndexResults, setPremiumIndexResults] = useState<Map<string, ImpactSpreadDetailResult>>(new Map());
  const [officialPremiumResults, setOfficialPremiumResults] = useState<Map<string, number | null>>(new Map());
  const [premiumIndexLoading, setPremiumIndexLoading] = useState<Set<string>>(new Set());
  const [premiumIndexErrors, setPremiumIndexErrors] = useState<Set<string>>(new Set());
  const premiumIndexAbortRef = useRef<AbortController | null>(null);

  // 手动刷新：点击刷新按钮后重拉市场列表，并通过 markets 引用变化级联重算详情/买卖价差/溢价指数。
  const [refreshTick, setRefreshTick] = useState(0);

  // 盘口数据源模式：RPI（默认，含 RPI 订单）或普通（剔除 RPI）。
  // 切换即触发刷新（数据源模式切换 ≠ 参数微调），详见 handleBookModeChange。
  const [bookMode, setBookMode] = useState<BookMode>("rpi");
  const bookModeRef = useRef<BookMode>("rpi");
  bookModeRef.current = bookMode;
  // RPI 端点不可用、已回退普通盘口的市场：marketId → "交易所 交易对"。
  const [rpiFallbackMarkets, setRpiFallbackMarkets] = useState<Map<string, string>>(new Map());
  const [chartTimeZone, setChartTimeZone] = useState<ChartTimeZone>("UTC+8");
  const [liveBookPreference, setLiveBookPreference] = useState<LiveBookPreference>({ targetId: null, open: false, wsMode: false });
  const [combinationPreference, setCombinationPreference] = useState<CombinationBookPreference>(EMPTY_COMBINATION_PREFERENCE);
  // Identity of the plan that produced the current payload. Comparing plans to
  // payloads through this key keeps a loading/old chart from quoting other legs,
  // without depending on the single-leg payload shape.
  const [chartPayloadPlanKey, setChartPayloadPlanKey] = useState<string | null>(null);

  // 抓取参数快照 ref：render 期间同步最新值，供「搜索变化 / 手动刷新」触发抓取时读取。
  // 参数本身变化不直接触发重算（避免调整 impact 额/价差模式时立即重拉数据）。
  const impactParamsRef = useRef({ spreadMode });
  impactParamsRef.current = { spreadMode };


  const [selection, setSelection] = useState<OrderedSelection>(EMPTY_SELECTION);
  const [chartInterval, setChartInterval] = useState<SearchChartInterval>("1d");
  const [chartRange, setChartRange] = useState<ArbitrageChartRange>("1y");
  const [showBaseVolume, setShowBaseVolume] = useState(false);
  const [chartPayload, setChartPayload] = useState<ChartPayload | null>(null);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);
  const [chartRetry, setChartRetry] = useState(0);
  const [exactTimeSelection, setExactTimeSelection] = useState<ChartTimeSelection | null>(null);
  const [pairViewportState, setPairViewportState] = useState<{ snapshotKey: string; selection: ChartTimeSelection | null }>({ snapshotKey: "", selection: null });
  const chartAbortRef = useRef<AbortController | null>(null);
  const btcAbortRef = useRef<AbortController | null>(null);
  const chartGenerationRef = useRef(0);
  const [btcCloses, setBtcCloses] = useState<readonly TimedClose[] | undefined>(undefined);
  const [btcSource, setBtcSource] = useState<string | undefined>(undefined);

  useEffect(() => {
    const generation = ++universeGenerationRef.current;
    const controller = new AbortController();
    universeAbortRef.current = controller;
    setPerpUniverseState("loading");
    setSpotUniverseState("loading");
    void Promise.allSettled([
      fetchAllRates({}, controller.signal),
      fetchAllSpotMarkets(controller.signal),
    ]).then(([perpResult, spotResult]) => {
      if (controller.signal.aborted || generation !== universeGenerationRef.current) return;
      const markets: ArbitrageMarket[] = [];
      if (perpResult.status === "fulfilled") {
        markets.push(...perpResult.value.map(asPerpMarket));
        setPerpUniverseState("ready");
      } else {
        setPerpUniverseState("error");
      }
      if (spotResult.status === "fulfilled") {
        markets.push(...spotResult.value.map(asSpotMarket));
        setSpotUniverseState("ready");
      } else {
        setSpotUniverseState("error");
      }
      setUniverse(markets);
    });
    return () => {
      controller.abort();
      if (universeAbortRef.current === controller) universeAbortRef.current = null;
    };
  }, [refreshTick]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 500);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    setSelection((current) => transitionSelection(current, { type: "reset", reason: "query" }));
    setStrategyExcludedMarketIds(new Set());
    setStrategyChartOverride(null);
    setSelectedRecommendationKey(null);
    chartAbortRef.current?.abort();
    btcAbortRef.current?.abort();
    chartGenerationRef.current += 1;
    setChartPayload(null);
    setChartPayloadPlanKey(null);
    setChartLoading(false);
    setChartError(null);
    setChartRange("1y");
    setExactTimeSelection(null);
  }, [query, spotQuotes, perpSettlement, marketFilter, selectedExchanges]);

  const searchResult = useMemo(
    () => searchArbitrageMarkets(universe, debouncedQuery, spotQuotes, marketFilter, selectedExchanges, perpSettlement),
    [debouncedQuery, spotQuotes, perpSettlement, marketFilter, selectedExchanges, universe],
  );
  const querySettled = query === debouncedQuery;
  const validSearch = querySettled && (searchResult.query.kind === "normal" || searchResult.query.kind === "combo");
  const resultKey = useMemo(
    () => searchResult.markets.map((market) => String(marketId(market))).join("|"),
    [searchResult.markets],
  );
  const oiResultContract = `${query}\u0000${debouncedQuery}\u0000${spotQuotes.join(",")}\u0000${perpSettlement.join(",")}\u0000${validSearch ? "valid" : "inactive"}\u0000${resultKey}`;

  useEffect(() => {
    oiAbortRef.current?.abort();
    const generation = ++oiGenerationRef.current;
    oiResultContractRef.current = oiResultContract;
    if (!validSearch || !debouncedQuery.trim()) return;

    const targets = selectPendingBinanceOpenInterestTargets(searchResult.markets);
    const asterTargets = selectPendingAsterOpenInterestTargets(searchResult.markets);
    if (targets.length === 0 && asterTargets.length === 0) return;
    const controller = new AbortController();
    oiAbortRef.current = controller;
    const active = () => (
      !controller.signal.aborted
      && generation === oiGenerationRef.current
      && oiResultContract === oiResultContractRef.current
    );

    if (targets.length > 0) {
      void hydrateSearchBinanceOpenInterest(targets, controller.signal)
        .then((hydration) => {
          if (!active() || hydration.size === 0) return;
          setUniverse((current) => applyBinanceOpenInterestHydration(current, hydration));
        })
        .catch((error) => {
          if (active() && !isAbortError(error)) {
            console.warn("[SpotPerpArbitrage] Binance OI hydration failed:", error);
          }
        });
    }
    if (asterTargets.length > 0) {
      void hydrateSearchAsterOpenInterest(asterTargets, controller.signal)
        .then((hydration) => {
          if (!active() || hydration.size === 0) return;
          setUniverse((current) => applyAsterOpenInterestHydration(current, hydration));
        })
        .catch((error) => {
          if (active() && !isAbortError(error)) {
            console.warn("[SpotPerpArbitrage] Aster OI hydration failed:", error);
          }
        });
    }
    return () => controller.abort();
  }, [debouncedQuery, oiResultContract, searchResult.markets, validSearch]);

  useEffect(() => {
    detailAbortRef.current?.abort();
    const generation = ++detailGenerationRef.current;
    setDetails(new Map());
    setDetailErrors(new Set());
    if (!validSearch || searchResult.markets.length === 0) {
      setDetailLoading(new Set());
      return;
    }

    const controller = new AbortController();
    detailAbortRef.current = controller;
    const active = () => !controller.signal.aborted && generation === detailGenerationRef.current;
    setDetailLoading(new Set(searchResult.markets.map((market) => String(marketId(market)))));

    const finish = (id: string) => {
      if (!active()) return;
      setDetailLoading((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    };
    const fail = (id: string, error: unknown) => {
      if (!active() || isAbortError(error)) return;
      setDetailErrors((current) => new Set(current).add(id));
    };

    const perpRates = searchResult.markets.flatMap((market) => market.kind === "perp" ? [market.source] : []);
    const spotRows = searchResult.markets.flatMap((market) => market.kind === "spot" ? [market.source] : []);
    const lanes = partitionProgressiveDetailRates(perpRates);
    const fetchPerp = async (rate: SearchExchangeRate) => {
      const market = asPerpMarket(rate);
      const id = String(marketId(market));
      try {
        const mode = bookModeRef.current;
        const result = await fetchDetailForSymbol(rate, controller.signal, undefined, { priority: "background" });
        let detail = perpDetail(result);
        // RPI 模式：普通 detail 的 Top 价差来自 ticker BBO（不含 RPI），用 RPI 盘口最优一档覆盖。
        if (mode === "rpi" && hasRpiEndpoint(rate.exchange, "perp")) {
          const bbo = await fetchBookModeTopBbo(rate.exchange, rate.rawSymbol ?? rate.symbol, controller.signal, "rpi");
          if (bbo !== null) {
            const bestBid = bbo.bestBid;
            const bestAsk = bbo.bestAsk;
            detail = {
              ...detail,
              ...(bestBid === undefined ? {} : { bestBid }),
              ...(bestAsk === undefined ? {} : { bestAsk }),
              topSpread: bboSpreadPct(bestBid, bestAsk) ?? detail.topSpread,
            };
          } else if (!controller.signal.aborted) {
            setRpiFallbackMarkets((current) => new Map(current).set(id, `${rate.exchange} ${marketDisplaySymbol(market)}`));
          }
        }
        if (active()) setDetails((current) => new Map(current).set(id, detail));
      } catch (error) {
        fail(id, error);
      } finally {
        finish(id);
      }
    };
    const fetchSpot = async (row: SpotMarketRow) => {
      const market = asSpotMarket(row);
      const id = String(marketId(market));
      try {
        const mode = bookModeRef.current;
        const result = await fetchSpotDetail(row, controller.signal, mode);
        if (active()) {
          setDetails((current) => new Map(current).set(id, spotDetail(result)));
          if (mode === "rpi" && hasRpiEndpoint(row.exchange, "spot") && result.bookSource === "normal") {
            setRpiFallbackMarkets((current) => new Map(current).set(id, `${row.exchange} ${marketDisplaySymbol(market)}`));
          }
        }
      } catch (error) {
        fail(id, error);
      } finally {
        finish(id);
      }
    };

    void Promise.all([
      runBounded(lanes.generic, DETAIL_LANE_PROFILE.generic.concurrency, controller.signal, fetchPerp),
      runBounded(lanes.lighter, DETAIL_LANE_PROFILE.lighter.concurrency, controller.signal, fetchPerp, DETAIL_LANE_PROFILE.lighter.delayMs),
      runBounded(lanes.bitget, DETAIL_LANE_PROFILE.bitget.concurrency, controller.signal, fetchPerp),
      runBounded(lanes.bybit, DETAIL_LANE_PROFILE.bybit.concurrency, controller.signal, fetchPerp),
      runBounded(lanes.okx, DETAIL_LANE_PROFILE.okx.concurrency, controller.signal, fetchPerp, DETAIL_LANE_PROFILE.okx.delayMs),
      runBounded(spotRows, 3, controller.signal, fetchSpot),
    ]);
    return () => controller.abort();
  }, [resultKey, searchResult.markets, validSearch]);

  useEffect(() => {
    impactAbortRef.current?.abort();
    setImpactResults(new Map());
    setImpactErrors(new Set());
    const { spreadMode: mode } = impactParamsRef.current;
    const notional = appliedImpactNotionalRef.current;
    if ((mode !== "impact" && !strategyOpen) || !validSearch || searchResult.markets.length === 0) {
      setImpactLoading(new Set());
      return;
    }
    const controller = new AbortController();
    impactAbortRef.current = controller;
    const markets = searchResult.markets;
    setImpactLoading(new Set(markets.map((market) => String(marketId(market)))));

    const fetchImpact = async (market: ArbitrageMarket) => {
      const id = String(marketId(market));
      try {
        const result = await fetchImpactDetailForMarket(
          market,
          notional,
          controller.signal,
          bookModeRef.current,
          (fallbackId, label) => {
            if (!controller.signal.aborted) setRpiFallbackMarkets((current) => new Map(current).set(fallbackId, label));
          },
        );
        if (!controller.signal.aborted) setImpactResults((current) => new Map(current).set(id, result));
      } catch (error) {
        if (!controller.signal.aborted && !isAbortError(error)) {
          setImpactErrors((current) => new Set(current).add(id));
        }
      } finally {
        if (!controller.signal.aborted) {
          setImpactLoading((current) => {
            const next = new Set(current);
            next.delete(id);
            return next;
          });
        }
      }
    };
    void runBounded(markets, 2, controller.signal, fetchImpact, 100);
    return () => controller.abort();
  }, [resultKey, searchResult.markets, strategyOpen, validSearch]);

  useEffect(() => {
    premiumIndexAbortRef.current?.abort();
    setPremiumIndexResults(new Map());
    setOfficialPremiumResults(new Map());
    setPremiumIndexErrors(new Set());
    const notional = premiumIndexNotional;
    const mode = premiumIndexMode;
    if (!validSearch || searchResult.markets.length === 0) {
      setPremiumIndexLoading(new Set());
      return;
    }
    const controller = new AbortController();
    premiumIndexAbortRef.current = controller;
    const markets = searchResult.markets.filter((market) => market.kind === "perp");
    const krakenMarkets = mode === "adaptive" ? markets.filter((market) => market.source.exchange === "Kraken") : [];
    const queuedMarkets = mode === "adaptive" ? markets.filter((market) => market.source.exchange !== "Kraken") : markets;
    setPremiumIndexLoading(new Set(markets.map((market) => String(marketId(market)))));

    const finishPremium = (ids: readonly string[]) => {
      if (!controller.signal.aborted) setPremiumIndexLoading((current) => {
        const next = new Set(current);
        for (const id of ids) next.delete(id);
        return next;
      });
    };
    const failPremium = (ids: readonly string[], error: unknown) => {
      if (!controller.signal.aborted && !isAbortError(error)) {
        setPremiumIndexErrors((current) => new Set([...current, ...ids]));
      }
    };

    // Kraken's public ticker is a WS-only premium source. One socket serves all
    // relevant Kraken rows without blocking other venues or manual Impact.
    if (krakenMarkets.length > 0) {
      const ids = krakenMarkets.map((market) => String(marketId(market)));
      const symbols = krakenMarkets.flatMap(({ source }) => source.rawSymbol ? [source.rawSymbol] : []);
      void (async () => {
        try {
          const snapshot = await fetchKrakenPremiumSnapshot(symbols, controller.signal);
          if (controller.signal.aborted) return;
          setOfficialPremiumResults((current) => {
            const next = new Map(current);
            for (const market of krakenMarkets) {
              next.set(String(marketId(market)), snapshot.get(market.source.rawSymbol ?? "") ?? null);
            }
            return next;
          });
        } catch (error) {
          failPremium(ids, error);
        } finally {
          finishPremium(ids);
        }
      })();
    }

    // 自适应模式：Hyperliquid（原生/HIP-3）与 OKX 的全量 premium 只请求一次，供逐市场查表。
    const ctxPromise = mode === "adaptive" && queuedMarkets.length > 0
      ? prefetchOfficialPremiumContext(controller.signal) : Promise.resolve(null);

    const fetchPremium = async (market: ArbitrageMarket) => {
      const id = String(marketId(market));
      try {
        if (mode === "adaptive") {
          const ctx = await ctxPromise;
          const result = market.kind === "perp" && ctx !== null
            ? await fetchOfficialPremium(market.source, controller.signal, ctx)
            : null;
          if (!controller.signal.aborted) setOfficialPremiumResults((current) => new Map(current).set(id, result));
        } else {
          // manual 模式：溢价指数基于 impact 买/卖价，同样遵循 bookMode（RPI 失败回退普通盘口并提示）。
          const result = market.kind === "perp"
            ? await fetchImpactDetailForMarket(market, notional, controller.signal, bookModeRef.current, (fallbackId, label) => {
                if (!controller.signal.aborted) setRpiFallbackMarkets((current) => new Map(current).set(fallbackId, label));
              })
            : null;
          if (!controller.signal.aborted) setPremiumIndexResults((current) => new Map(current).set(id, result));
        }
      } catch (error) {
        failPremium([id], error);
      } finally {
        finishPremium([id]);
      }
    };
    void runBounded(queuedMarkets, 2, controller.signal, fetchPremium, 100);
    return () => controller.abort();
  }, [premiumIndexMode, premiumIndexNotional, resultKey, searchResult.markets, validSearch]);

  const tableRows = useMemo(() => searchResult.markets.map((market) => {
    const id = String(marketId(market));
    const impact = impactResults.get(id);
    const premiumImpact = premiumIndexResults.get(id);
    const row = toTableRow(market, {
      ...details.get(id),
      impactSpread: impact !== null && typeof impact === "object" ? impact.spread : null,
    });
    const premiumIndex = premiumIndexMode === "adaptive"
      ? officialPremiumResults.get(id) ?? null
      : premiumImpact !== null && typeof premiumImpact === "object" && row.indexPrice !== null
        ? computePremiumIndex(premiumImpact.bidPrice, premiumImpact.askPrice, row.indexPrice)
        : null;
    return { ...row, premiumIndex };
  }), [details, impactResults, officialPremiumResults, premiumIndexMode, premiumIndexResults, searchResult.markets]);

  const effectiveStrategySettings = useMemo(
    () => applyStrategyDraft(strategyDraft, appliedImpactNotional, strategyRecommendationLimit),
    [appliedImpactNotional, strategyDraft, strategyRecommendationLimit],
  );
  const strategyEligibleMarkets = useMemo(
    () => searchResult.markets.filter((market) => !strategyExcludedMarketIds.has(String(marketId(market)))),
    [searchResult.markets, strategyExcludedMarketIds],
  );
  // 资金费率直接取自搜索结果表（tableRows），保证策略表与主表口径一致。
  const strategyFundingByMarket = useMemo(() => {
    const map = new Map<string, StrategyLegFunding>();
    for (const row of tableRows) {
      map.set(String(row.id), {
        latestSettlementRate: row.latestSettlementRate,
        predictedFundingRate: row.predictedFundingRate,
        averageFundingRate2d: row.averageFundingRate2d,
        averageFundingRate7d: row.averageFundingRate7d,
        averageFundingRate30d: row.averageFundingRate30d,
      });
    }
    return map;
  }, [tableRows]);
  // 冲击成本：各腿在当前 impact value 下的买卖价差（百分数），同样取自搜索结果表。
  const strategyImpactSpreadByMarket = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const row of tableRows) map.set(String(row.id), row.impactSpread);
    return map;
  }, [tableRows]);
  // 冲击成本可切换到最优盘口（top）价差。
  const strategyTopSpreadByMarket = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const row of tableRows) map.set(String(row.id), row.topSpread);
    return map;
  }, [tableRows]);
  const strategyRecommendations = useMemo(
    () => computeStrategyRecommendations(strategyEligibleMarkets, impactResults, effectiveStrategySettings, strategyFundingByMarket, strategyImpactSpreadByMarket, strategyTopSpreadByMarket),
    [effectiveStrategySettings, impactResults, strategyEligibleMarkets, strategyFundingByMarket, strategyImpactSpreadByMarket, strategyTopSpreadByMarket],
  );
  const hasUnappliedStrategyChanges = impactNotional !== appliedImpactNotional;

  const comboMode = searchResult.query.kind === "combo";
  const effectiveChartPlan = useMemo(
    () => createChartPlan(
      searchResult.query,
      selection,
      strategyChartOverride === null ? null : { ...strategyChartOverride, mode: strategyChartMode },
      searchResult.markets,
    ),
    [searchResult.markets, searchResult.query, selection, strategyChartOverride, strategyChartMode],
  );
  // Live-book wiring is resolved in one pure step so identity rules stay
  // testable: render-phase state adjustment below closes a previous target's
  // session before another render can briefly reuse it, and the chart interval
  // or spread/ratio mode never appear in either identity key.
  const bookWiring = resolveLiveBookWiring({
    plan: effectiveChartPlan,
    markets: searchResult.markets,
    singlePreference: liveBookPreference,
    combinationPreference,
  });
  const liveBookTarget = bookWiring.target;
  const liveBookTargetId = bookWiring.targetId;
  const chartPayloadTargetId = chartPayload?.kind === "single" ? toBookTarget(chartPayload.leg.market)?.id ?? null : null;
  if (liveBookPreference.targetId !== liveBookTargetId) {
    setLiveBookPreference(preferenceForTargetChange(liveBookPreference, liveBookTargetId));
  }
  if (combinationPreference.key !== bookWiring.combinationKey) {
    setCombinationPreference(preferenceForCombinationChange(combinationPreference, bookWiring.combinationKey));
  }
  const liveBookOpen = bookWiring.singleOpen;
  const liveBookWsMode = bookWiring.singleWsMode;
  const liveBookState = useLiveOrderBook(liveBookTarget, { enabled: liveBookOpen, bookMode, wsMode: liveBookWsMode });
  const setLiveBookOpen = (open: boolean) => {
    if (!liveBookTargetId) return;
    setLiveBookPreference((current) => current.targetId === liveBookTargetId
      ? { ...current, open }
      : { targetId: liveBookTargetId, open, wsMode: false });
  };
  const setLiveBookWsMode = (wsMode: boolean) => {
    if (!liveBookTargetId) return;
    setLiveBookPreference((current) => current.targetId === liveBookTargetId
      ? { ...current, wsMode }
      : { targetId: liveBookTargetId, open: true, wsMode });
  };

  // Combined (spread/ratio) book. Both hooks are unconditional so state never
  // moves between renders; `enabled` keeps a hidden panel completely I/O-free.
  const combinationPlan = effectiveChartPlan?.kind === "combo" ? effectiveChartPlan : null;
  const combinationTargetA = bookWiring.targetA;
  const combinationTargetB = bookWiring.targetB;
  const combinationKey = bookWiring.combinationKey;
  const combinationOpen = bookWiring.combinationOpen;
  const combinationWsMode = bookWiring.combinationWsMode;
  const combinationStateA = useLiveOrderBook(combinationTargetA, {
    enabled: combinationOpen, bookMode, wsMode: combinationWsMode,
  });
  const combinationStateB = useLiveOrderBook(combinationTargetB, {
    enabled: combinationOpen, bookMode, wsMode: combinationWsMode,
  });
  const setCombinationOpen = (open: boolean) => {
    if (!combinationKey) return;
    setCombinationPreference((current) => current.key === combinationKey
      ? { ...current, open }
      : { key: combinationKey, open, wsMode: false });
  };
  const setCombinationWsMode = (wsMode: boolean) => {
    if (!combinationKey) return;
    setCombinationPreference((current) => current.key === combinationKey
      ? { ...current, wsMode }
      : { key: combinationKey, open: true, wsMode });
  };
  const combinationLabelA = combinationPlan
    ? `${combinationPlan.leg1.source.exchange} ${marketDisplaySymbol(combinationPlan.leg1)}`
    : "";
  const combinationLabelB = combinationPlan
    ? `${combinationPlan.leg2.source.exchange} ${marketDisplaySymbol(combinationPlan.leg2)}`
    : "";
  const singleSpotChart = effectiveChartPlan?.kind === "single" && effectiveChartPlan.leg1.kind === "spot";
  const inverseFundingLegs = effectiveChartPlan?.kind === "combo"
    ? [hasFixedUsdFundingNotional(effectiveChartPlan.leg1), hasFixedUsdFundingNotional(effectiveChartPlan.leg2)] as const
    : undefined;
  const selectedChartIncludesBitget = effectiveChartPlan?.kind === "combo"
    ? hasSelectedBitgetPerp(effectiveChartPlan.leg1, effectiveChartPlan.leg2)
    : hasSelectedBitgetPerp(effectiveChartPlan?.leg1);
  const bitgetChartRange = selectedChartIncludesBitget ? chartRange : null;
  const chartTransportRange = selectedChartIncludesBitget
    ? normalizeChartRange(chartInterval, bitgetChartRange!, singleSpotChart)
    : "all" as const;

  useEffect(() => {
    chartAbortRef.current?.abort();
    const generation = ++chartGenerationRef.current;
    const plan = effectiveChartPlan;
    btcAbortRef.current?.abort();
    setBtcCloses(undefined);
    setBtcSource(undefined);
    if (!plan) {
      setChartPayload(null);
      setChartPayloadPlanKey(null);
      setChartLoading(false);
      setChartError(null);
      return;
    }

    const controller = new AbortController();
    chartAbortRef.current = controller;
    const needsSecondLeg = plan.kind === "combo";
    const leg1 = plan.leg1;
    const leg2 = plan.kind === "combo" ? plan.leg2 : null;
    const window = createChartRequestWindow(chartTransportRange, SINGLE_RANGE_MS, Date.now());
    const isCurrent = () => !controller.signal.aborted && generation === chartGenerationRef.current;
    // Stamp every payload with the plan identity that produced it. The book
    // toggles compare against this stamp instead of the payload's own symbol
    // fields, so an old payload can never authorise quoting new legs.
    const planKey = comboPlanKey(plan.kind === "combo" ? plan : null);
    setChartLoading(true);
    setChartError(null);
    setChartPayload(null);
    setChartPayloadPlanKey(null);
    setExactTimeSelection(null);

    void (async () => {
      try {
        if (needsSecondLeg && leg2 && plan.kind === "combo") {
          const [first, second] = await Promise.all([
            loadMarketCandles(leg1, chartInterval, controller.signal, { purpose: "combo", window }),
            loadMarketCandles(leg2, chartInterval, controller.signal, { purpose: "combo", window }),
          ]);
          if (!isCurrent()) return;
          const combined = combineLoadedLegs(first, second, plan.mode);
          setChartPayload("kind" in combined
            ? { kind: "spot-combo", result: combined }
            : { kind: "perp-combo", result: combined });
          setChartPayloadPlanKey(planKey);
          return;
        }
        const leg = await loadMarketCandles(leg1, chartInterval, controller.signal, { window });
        if (isCurrent()) {
          setChartPayload({ kind: "single", leg });
          setChartPayloadPlanKey(planKey);
        }
      } catch (error) {
        if (isCurrent() && !isAbortError(error)) {
          setChartError(error instanceof Error ? error.message : "K线数据加载失败");
        }
      } finally {
        if (isCurrent()) setChartLoading(false);
      }
    })();
    return () => controller.abort();
  }, [chartInterval, chartTransportRange, chartRetry, effectiveChartPlan]);

  useEffect(() => () => {
    universeAbortRef.current?.abort();
    oiAbortRef.current?.abort();
    detailAbortRef.current?.abort();
    impactAbortRef.current?.abort();
    premiumIndexAbortRef.current?.abort();
    chartAbortRef.current?.abort();
    btcAbortRef.current?.abort();
  }, []);

  const activeChartRange = normalizeChartRange(chartInterval, chartRange, singleSpotChart);
  const visiblePerpCombo = useMemo(
    () => chartPayload?.kind === "perp-combo" ? filterAlignedRange(chartPayload.result, activeChartRange) : null,
    [activeChartRange, chartPayload],
  );
  const visibleSpotCombo = useMemo(
    () => chartPayload?.kind === "spot-combo" ? filterAlignedRange(chartPayload.result, activeChartRange) : null,
    [activeChartRange, chartPayload],
  );
  const visibleSinglePerp = useMemo(
    () => chartPayload?.kind === "single" && chartPayload.leg.kind === "perp"
      ? filterSinglePerp(chartPayload.leg.original, activeChartRange)
      : null,
    [activeChartRange, chartPayload],
  );
  const visibleSingleSpot = useMemo(
    () => chartPayload?.kind === "single" && chartPayload.leg.kind === "spot"
      ? filterSingleSpot(chartPayload.leg.original, activeChartRange)
      : null,
    [activeChartRange, chartPayload],
  );

  const rangeOptions: ArbitrageChartRange[] = chartInterval === "1m"
    ? ["1d", "4h"]
    : singleSpotChart
      ? ["all", "1y", "6m", "1m", "1d"]
      : ["all", "3y", "1y", "6m", "1m", "1d"];

  const onExactTimeSelectionChange = useCallback((next: ChartTimeSelection | null) => {
    setExactTimeSelection(next);
  }, []);
  const exactPerpCombo = useMemo(() => {
    if (!visiblePerpCombo || !exactTimeSelection) return visiblePerpCombo;
    return {
      ...visiblePerpCombo,
      candles: filterInChartTimeSelection(visiblePerpCombo.candles, exactTimeSelection),
      ...(visiblePerpCombo.leg1Points ? { leg1Points: filterInChartTimeSelection(visiblePerpCombo.leg1Points, exactTimeSelection) } : {}),
      ...(visiblePerpCombo.leg2Points ? { leg2Points: filterInChartTimeSelection(visiblePerpCombo.leg2Points, exactTimeSelection) } : {}),
      fundingRates: filterTimedInChartTimeSelection(visiblePerpCombo.fundingRates, exactTimeSelection),
      ...(visiblePerpCombo.firstQuoteTurnover ? { firstQuoteTurnover: filterTimedInChartTimeSelection(visiblePerpCombo.firstQuoteTurnover, exactTimeSelection) } : {}),
      ...(visiblePerpCombo.secondQuoteTurnover ? { secondQuoteTurnover: filterTimedInChartTimeSelection(visiblePerpCombo.secondQuoteTurnover, exactTimeSelection) } : {}),
      ...(visiblePerpCombo.dashboardFundingRates ? { dashboardFundingRates: filterTimedInChartTimeSelection(visiblePerpCombo.dashboardFundingRates, exactTimeSelection) } : {}),
    };
  }, [exactTimeSelection, visiblePerpCombo]);
  const exactSpotCombo = useMemo(() => {
    if (!visibleSpotCombo || !exactTimeSelection) return visibleSpotCombo;
    return { ...visibleSpotCombo, points: filterInChartTimeSelection(visibleSpotCombo.points, exactTimeSelection), funding: filterTimedInChartTimeSelection(visibleSpotCombo.funding, exactTimeSelection) };
  }, [exactTimeSelection, visibleSpotCombo]);

  // Keep this revision compact: chartGenerationRef changes for every chart
  // load/replacement, while the remaining fields identify the active payload
  // without allocating a string for every candle or raw OHLC value. Exact
  // selections and weight changes deliberately do not change the key.
  const comboWeightSnapshotKey = useMemo(() => {
    if (visiblePerpCombo) {
      return [
        chartGenerationRef.current,
        "perp",
        visiblePerpCombo.firstExchange,
        visiblePerpCombo.firstSymbol,
        visiblePerpCombo.secondExchange,
        visiblePerpCombo.secondSymbol,
        visiblePerpCombo.interval,
        visiblePerpCombo.mode,
        activeChartRange,
      ].join("|");
    }
    if (visibleSpotCombo) {
      return [
        chartGenerationRef.current,
        "spot",
        String(marketId(visibleSpotCombo.leg1)),
        String(marketId(visibleSpotCombo.leg2)),
        visibleSpotCombo.interval,
        visibleSpotCombo.mode,
        activeChartRange,
      ].join("|");
    }
    return null;
  }, [activeChartRange, visiblePerpCombo, visibleSpotCombo]);
  const entrySnapshotKey = comboWeightSnapshotKey ?? "";
  const pairViewport = pairViewportState.snapshotKey === entrySnapshotKey ? pairViewportState.selection : null;
  const viewportPerpCombo = useMemo(() => {
    if (!visiblePerpCombo || !pairViewport) return visiblePerpCombo;
    return {
      ...visiblePerpCombo,
      candles: filterInChartTimeSelection(visiblePerpCombo.candles, pairViewport),
      ...(visiblePerpCombo.leg1Points ? { leg1Points: filterInChartTimeSelection(visiblePerpCombo.leg1Points, pairViewport) } : {}),
      ...(visiblePerpCombo.leg2Points ? { leg2Points: filterInChartTimeSelection(visiblePerpCombo.leg2Points, pairViewport) } : {}),
      fundingRates: filterTimedInChartTimeSelection(visiblePerpCombo.fundingRates, pairViewport),
      ...(visiblePerpCombo.firstQuoteTurnover ? { firstQuoteTurnover: filterTimedInChartTimeSelection(visiblePerpCombo.firstQuoteTurnover, pairViewport) } : {}),
      ...(visiblePerpCombo.secondQuoteTurnover ? { secondQuoteTurnover: filterTimedInChartTimeSelection(visiblePerpCombo.secondQuoteTurnover, pairViewport) } : {}),
      ...(visiblePerpCombo.dashboardFundingRates ? { dashboardFundingRates: filterTimedInChartTimeSelection(visiblePerpCombo.dashboardFundingRates, pairViewport) } : {}),
    };
  }, [pairViewport, visiblePerpCombo]);
  const viewportSpotCombo = useMemo(() => {
    if (!visibleSpotCombo || !pairViewport) return visibleSpotCombo;
    return { ...visibleSpotCombo, points: filterInChartTimeSelection(visibleSpotCombo.points, pairViewport), funding: filterTimedInChartTimeSelection(visibleSpotCombo.funding, pairViewport) };
  }, [pairViewport, visibleSpotCombo]);
  const onPairViewportChange = useCallback((next: ChartTimeSelection | null) => {
    const snapshotKey = entrySnapshotKey;
    if (!snapshotKey) return;
    setPairViewportState((previous) => {
      if (previous.snapshotKey === snapshotKey
        && previous.selection?.startTime === next?.startTime
        && previous.selection?.endTime === next?.endTime) return previous;
      return { snapshotKey, selection: next ? { startTime: next.startTime, endTime: next.endTime } : null };
    });
  }, [entrySnapshotKey]);
  const [customEntry, setCustomEntry] = useState<PairTradeEntryChoice | null>(null);
  // Treat a previous chart's entry as absent immediately when preset, interval,
  // or market identity changes; the effect then clears the stored choice too.
  const customEntryTime = resolvePairTradeEntryTime(customEntry, entrySnapshotKey, null);
  useEffect(() => {
    setCustomEntry(null);
  }, [entrySnapshotKey]);

  // The view follows the selected pair, not a candle request: changing the
  // preset or interval resets β/entry/fit data without changing OLS/pair-trade.
  const comboViewResetKey = effectiveChartPlan?.kind === "combo"
    ? [effectiveChartPlan.source, effectiveChartPlan.mode, String(marketId(effectiveChartPlan.leg1)), String(marketId(effectiveChartPlan.leg2))].join("|")
    : null;
  const weighting = useCombinationWeighting(comboWeightSnapshotKey ?? undefined, comboViewResetKey);
  const dashboardPerpCombo = weighting.view === "pair-trade" ? viewportPerpCombo : exactPerpCombo;
  const dashboardSpotCombo = weighting.view === "pair-trade" ? viewportSpotCombo : exactSpotCombo;

  const [fitWindowState, setFitWindowState] = useState<{ snapshotKey: string; spec: PairFitWindowSpec }>({ snapshotKey: "", spec: DEFAULT_PAIR_FIT_WINDOW_SPEC });
  const fitWindowSpec = fitWindowState.snapshotKey === entrySnapshotKey ? fitWindowState.spec : DEFAULT_PAIR_FIT_WINDOW_SPEC;
  useEffect(() => {
    setFitWindowState({ snapshotKey: entrySnapshotKey, spec: DEFAULT_PAIR_FIT_WINDOW_SPEC });
  }, [entrySnapshotKey]);

  // The ordinary OLS view remains a full visible-preset fit. Pair-trade beta
  // and diagnostics are computed separately from only the selected fit window.
  const pairInput = useMemo(() => visiblePerpCombo ? alignedPairCloses(visiblePerpCombo) : visibleSpotCombo ? alignedPairCloses(visibleSpotCombo) : [], [visiblePerpCombo, visibleSpotCombo]);
  const firstFitTime = pairInput[0]?.closeTime ?? null;
  const lastFitTime = pairInput[pairInput.length - 1]?.closeTime ?? null;
  const currentFitWindow = useMemo(() => selectPairFitWindow(pairInput, fitWindowSpec), [fitWindowSpec, pairInput]);
  const pairFitValue = currentFitWindow.available ? currentFitWindow.value : null;
  // The custom spec that copies the currently shown pair-trade viewport: the
  // full preset's first/last aligned candle when the chart is not zoomed, or the
  // snapped first/last included candle when it is. Null when unusable, so the
  // reset control disables rather than silently refitting the whole series.
  const viewportFitSpec = useMemo(
    () => fitWindowFromViewport(pairInput, pairViewport),
    [pairInput, pairViewport],
  );
  // Fit-window automatic log-price OLS model, used for the pair-trade OLS β and
  // log R² card. The raw fit-window simple-return slope below is the min-variance
  // source and may legitimately be zero or negative, so the controls can explain
  // why the preset is unavailable.
  const fitWindowOlsModel = useMemo(() => {
    if (!pairFitValue || pairFitValue.points.length < 20) return null;
    return estimatePairModel(pairFitValue.points, { mode: "ols" });
  }, [pairFitValue]);
  const fitWindowSimpleReturn = useMemo(
    () => estimateSimpleReturnRegression(pairFitValue?.points ?? [], getSearchIntervalMs(chartInterval)),
    [chartInterval, pairFitValue],
  );
  const minVarianceBeta = fitWindowSimpleReturn.value?.beta ?? null;
  // Resolve the pair-trade β from its source mode. This never falls back across
  // modes: min-variance fails closed rather than reusing the OLS fit.
  const betaResolution = useMemo(() => resolvePairBeta({
    mode: weighting.betaMode,
    autoBeta: fitWindowOlsModel?.available ? fitWindowOlsModel.value?.beta ?? null : null,
    minVarianceBeta,
    customBeta: weighting.customBeta,
  }), [fitWindowOlsModel, minVarianceBeta, weighting.betaMode, weighting.customBeta]);
  const selectedPairBeta = betaResolution.beta;
  const fitAnalysis = useMemo<PairAnalysis | null>(() => {
    if (!visiblePerpCombo && !visibleSpotCombo) return null;
    if (!pairFitValue || pairFitValue.points.length < 20) return null;
    // Non-automatic sources rebuild α and the downstream residual/Z/ADF with the
    // selected applied β so diagnostics match the scenario. When such a source
    // has no applyable β (min-variance unavailable), diagnostics fail closed
    // instead of silently reverting to the automatic OLS fit.
    if (weighting.betaMode !== "auto" && selectedPairBeta === null) return null;
    const spec = resolvePairModelSpec("pair-trade", weighting.betaMode !== "auto" ? selectedPairBeta : null);
    return analyzePair(pairFitValue.points, spec, { intervalMs: getSearchIntervalMs(chartInterval), btcCloses, btcSource });
  }, [btcCloses, btcSource, chartInterval, pairFitValue, selectedPairBeta, visiblePerpCombo, visibleSpotCombo, weighting.betaMode]);
  const pairAnalysis = useMemo<PairAnalysis | null>(() => {
    if (!visiblePerpCombo && !visibleSpotCombo) return null;
    return analyzePair(pairInput, { mode: "ols" }, { intervalMs: getSearchIntervalMs(chartInterval), btcCloses, btcSource });
  }, [btcCloses, btcSource, chartInterval, pairInput, visiblePerpCombo, visibleSpotCombo]);
  // Full-preset simple-return regression for the OLS view's return-R² card.
  const pairInputSimpleReturn = useMemo(
    () => estimateSimpleReturnRegression(pairInput, getSearchIntervalMs(chartInterval)),
    [chartInterval, pairInput],
  );
  const dashboardPairAnalysis = useMemo<PairAnalysis | null>(() => {
    if (weighting.view === "pair-trade") {
      if (!fitAnalysis) return null;
      return analyzePairViewport(pairInput, fitAnalysis, pairViewport, { intervalMs: getSearchIntervalMs(chartInterval), btcCloses, btcSource });
    }
    const source = pairAnalysis;
    if (!source || !exactTimeSelection) return source;
    const points = source.points.filter((point) => point.time >= exactTimeSelection.startTime && point.time <= exactTimeSelection.endTime);
    return { ...source, points, residuals: points };
  }, [btcCloses, btcSource, chartInterval, exactTimeSelection, fitAnalysis, pairAnalysis, pairInput, pairViewport, weighting.view]);

  const entryCandidateTime = selectedEntryTime(pairInput.map((point) => point.closeTime), exactTimeSelection);
  const defaultEntryTime = pairAnalysis?.aligned[0]?.closeTime ?? null;
  const appliedEntryTime = resolvePairTradeEntryTime(customEntry, entrySnapshotKey, defaultEntryTime);
  const pairTradeEntryCloseTime = visiblePerpCombo
    ? pairEntryFundingCloseTime(visiblePerpCombo, appliedEntryTime)
    : visibleSpotCombo ? pairEntryFundingCloseTime(visibleSpotCombo, appliedEntryTime) : null;
  const entryCandidateLabel = entryCandidateTime === null ? null : formatChartDateTime(entryCandidateTime, chartTimeZone);
  const appliedEntryLabel = appliedEntryTime === null ? null : formatChartDateTime(appliedEntryTime, chartTimeZone);
  const entryIsCustom = customEntryTime !== null;
  const setSelectedEntry = () => {
    if (entryCandidateTime === null || entrySnapshotKey === "") return;
    setCustomEntry({ snapshotKey: entrySnapshotKey, time: entryCandidateTime });
  };
  const setFitPreset = (mode: PairFitWindowMode) => setFitWindowState({ snapshotKey: entrySnapshotKey, spec: fitWindowPreset(mode, firstFitTime, lastFitTime, fitWindowSpec) });
  const setFitStart = () => {
    if (entryCandidateTime === null) return;
    const effectiveEnd = pairFitValue?.endTime ?? (fitWindowSpec.endTime ?? lastFitTime);
    setFitWindowState({ snapshotKey: entrySnapshotKey, spec: fitWindowSetStart({ ...fitWindowSpec, endTime: effectiveEnd }, entryCandidateTime) });
  };
  const setFitEnd = () => {
    if (entryCandidateTime === null) return;
    setFitWindowState({ snapshotKey: entrySnapshotKey, spec: fitWindowSetEnd(fitWindowSpec, entryCandidateTime, firstFitTime) });
  };
  // Copies the currently shown pair-trade viewport into the fit window. This is
  // "重置" as "use what I am looking at", not "restore default all"; it applies
  // atomically under the current entry identity, needs no cursor candidate, and
  // touches only the fit spec (never viewport, entry, interval or β mode).
  const resetFitToViewport = () => {
    if (viewportFitSpec === null) return;
    setFitWindowState({ snapshotKey: entrySnapshotKey, spec: viewportFitSpec });
  };

  // The pair-trade scenario is derived from preset-range aligned closes and the
  // β selected by its source mode. Entry is the first aligned close unless a
  // selected candle was explicitly applied; zoom/brush alone never changes entry
  // or refits β. A manual β or the constant 1 can run without a fit window; the
  // automatic and min-variance modes require their own fitted value and never
  // fall back to each other.
  const pairTradeResult = useMemo(() => {
    const beta = selectedPairBeta;
    if (beta === null || !Number.isFinite(beta) || beta <= 0) {
      const reason = betaResolution.reason
        ?? (currentFitWindow.available && (currentFitWindow.value?.points.length ?? 0) < 20 ? "insufficient-fit-points" : currentFitWindow.reason ?? fitAnalysis?.model.reason ?? "model-unavailable");
      return { available: false as const, value: null, reason };
    }
    return calculatePairTradeSeries(pairInput, beta, 10000, customEntryTime ?? undefined);
  }, [betaResolution.reason, currentFitWindow, customEntryTime, fitAnalysis, pairInput, selectedPairBeta]);
  const pairTrade: PairTradeSeries | null = pairTradeResult.available ? pairTradeResult.value : null;
  const pairTradeReason = pairTradeResult.available ? null : pairTradeResult.reason;

  // Plain is always a raw 1:1 spread/ratio. The OLS and pair-trade views let the
  // market lanes follow the applied hedge ratio. The pair-trade β comes from its
  // selected source mode; OLS always uses its own automatic fit, so a preserved
  // draft β never leaks into the OLS dashboard.
  const appliedBeta = weighting.view === "pair-trade"
    ? selectedPairBeta
    : pairAnalysis?.model.value?.beta ?? null;
  const pairTradeBetaValid = appliedBeta !== null && Number.isFinite(appliedBeta) && appliedBeta > 0;
  const dashboardWeights: CombinationWeights = weighting.view === "plain" || appliedBeta === null || (weighting.view === "pair-trade" && !pairTradeBetaValid)
    ? { first: 1, second: 1 }
    : { first: 1, second: appliedBeta };

  // Pair-trade risk diagnostics use the selected fit window and applied β;
  // ordinary OLS keeps historical VaR on the complete visible preset.
  const effectiveVarBeta = weighting.view === "pair-trade"
    ? selectedPairBeta
    : pairAnalysis?.model.value?.beta ?? null;
  const dailyVar = useMemo(
    () => estimateDailyPairVaR(
      weighting.view === "pair-trade" ? pairFitValue?.points ?? [] : pairInput,
      effectiveVarBeta,
      getSearchIntervalMs(chartInterval),
    ),
    [chartInterval, effectiveVarBeta, pairFitValue, pairInput, weighting.view],
  );
  // Risk diagnostics are fit-window scoped in pair-trade, independent of chart
  // viewport; the OLS VaR path intentionally remains full-preset.
  const pairHistoricalVolatility = useMemo(
    () => estimatePairHistoricalVolatility(pairFitValue?.points ?? [], selectedPairBeta, getSearchIntervalMs(chartInterval)),
    [chartInterval, pairFitValue, selectedPairBeta],
  );
  const dashboardOlsModel = weighting.view === "pair-trade" ? fitWindowOlsModel : pairAnalysis?.model ?? null;
  const dashboardSimpleReturnRegression = weighting.view === "pair-trade" ? fitWindowSimpleReturn : pairInputSimpleReturn;
  // Only a positive manual β keeps the scenario runnable when the fit-window
  // regression itself is unavailable; presets fail closed instead.
  const customBetaApplied = weighting.betaMode === "custom" && selectedPairBeta !== null;

  useEffect(() => {
    btcAbortRef.current?.abort();
    setBtcCloses(undefined); setBtcSource(undefined);
    if (!chartPayload || chartPayload.kind === "single" || !effectiveChartPlan || effectiveChartPlan.kind !== "combo") return;
    const isBtc = (market: ArbitrageMarket) => market.kind === "spot"
      ? market.source.baseAsset === "BTC"
      : market.source.symbol === "BTC";
    const selectedIndex = isBtc(effectiveChartPlan.leg1) ? 1 : isBtc(effectiveChartPlan.leg2) ? 2 : null;
    const selected = selectedIndex === 1 ? effectiveChartPlan.leg1 : selectedIndex === 2 ? effectiveChartPlan.leg2 : undefined;
    const fallback = universe.find((market) => market.kind === "spot" && (market.source.exchange === "Binance" || market.source.exchange === "OKX") && market.source.baseAsset === "BTC" && market.source.quoteAsset === "USDT")
      ?? universe.find((market) => market.kind === "perp" && market.source.exchange === "Binance" && market.source.symbol === "BTC");
    const market = selected ?? fallback;
    if (!market) return;
    const controller = new AbortController(); btcAbortRef.current = controller;
    const generation = chartGenerationRef.current;
    const source = `${market.source.exchange} ${market.kind === "spot" ? "Spot" : "Perp"} BTC benchmark`;
    if (selectedIndex !== null) {
      setBtcCloses(timedClosesFromPairLeg(chartPayload.result, selectedIndex, source)); setBtcSource(source);
      return;
    }
    const window = createChartRequestWindow(chartTransportRange, SINGLE_RANGE_MS, Date.now());
    void loadMarketCandles(market, chartInterval, controller.signal, { purpose: "combo", window }).then((loaded) => {
      if (!controller.signal.aborted && generation === chartGenerationRef.current) {
        setBtcCloses(timedClosesFromLoadedLeg(loaded, source)); setBtcSource(source);
      }
    }).catch(() => undefined);
    return () => controller.abort();
  }, [chartInterval, chartPayload, chartTransportRange, effectiveChartPlan, universe]);

  const selectMarket = (market: ArbitrageMarket) => {
    setStrategyChartOverride(null);
    setSelectedRecommendationKey(null);
    setExactTimeSelection(null);
    setChartRange((current) => normalizeChartRange(chartInterval, current, !comboMode && market.kind === "spot"));
    setSelection((current) => transitionSelection(current, { type: "click", market, combo: comboMode }));
  };

  const recommendationKey = (recommendation: StrategyRecommendation): string => `${recommendation.buy.id}:${recommendation.sell.id}`;

  const clearStrategyChart = () => {
    chartAbortRef.current?.abort();
    btcAbortRef.current?.abort();
    chartGenerationRef.current += 1;
    setStrategyChartOverride(null);
    setStrategyChartMode("ratio");
    setSelectedRecommendationKey(null);
    setChartPayload(null);
    setChartPayloadPlanKey(null);
    setChartLoading(false);
    setChartError(null);
    setExactTimeSelection(null);
    setBtcCloses(undefined);
    setBtcSource(undefined);
  };

  const selectRecommendation = (recommendation: StrategyRecommendation) => {
    const key = recommendationKey(recommendation);
    if (selectedRecommendationKey === key) {
      clearStrategyChart();
      setSelection(EMPTY_SELECTION);
      return;
    }
    clearStrategyChart();
    setSelection(EMPTY_SELECTION);
    setSelectedRecommendationKey(key);
    setStrategyChartOverride({ buyId: recommendation.buy.id, sellId: recommendation.sell.id });
  };

  const toggleStrategyChartMode = () => {
    setStrategyChartMode((current) => current === "ratio" ? "spread" : "ratio");
  };

  const toggleStrategy = () => {
    if (strategyOpen) {
      clearStrategyChart();
    }
    setStrategyExcludedMarketIds(new Set());
    setStrategyOpen((current) => !current);
  };

  const toggleStrategyMarket = (id: string, included: boolean) => {
    if (!included && strategyChartOverride !== null && (strategyChartOverride.buyId === id || strategyChartOverride.sellId === id)) {
      clearStrategyChart();
    }
    setStrategyExcludedMarketIds((current) => {
      const next = new Set(current);
      if (included) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllStrategyMarkets = () => {
    setStrategyExcludedMarketIds(new Set());
  };

  const deselectAllStrategyMarkets = () => {
    clearStrategyChart();
    setStrategyExcludedMarketIds(new Set(searchResult.markets.map((market) => String(marketId(market)))));
  };

  const applyCustomNotional = () => {
    const parsed = Number(customNotional);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    impactNotionalRef.current = parsed;
    setImpactNotional(parsed);
    setEditingCustomNotional(false);
  };

  const handleImpactPresetChange = (value: string) => {
    if (value === "custom") {
      setCustomNotional(String(impactNotional));
      setEditingCustomNotional(true);
    } else {
      setEditingCustomNotional(false);
      const nextNotional = Number(value);
      impactNotionalRef.current = nextNotional;
      setImpactNotional(nextNotional);
    }
  };

  const updateStrategyDraft = (field: keyof StrategyDraftSettings, value: string | boolean) => {
    setStrategyDraft((current) => ({ ...current, [field]: value }));
  };

  const refreshSearch = () => {
    // Cancel all work derived from the old universe before starting the next
    // generation, so stale per-market work cannot overlap the refresh.
    universeAbortRef.current?.abort();
    detailAbortRef.current?.abort();
    impactAbortRef.current?.abort();
    premiumIndexAbortRef.current?.abort();
    oiAbortRef.current?.abort();
    const nextImpactNotional = impactNotionalRef.current;
    appliedImpactNotionalRef.current = nextImpactNotional;
    setAppliedImpactNotional(nextImpactNotional);
    setRefreshTick((tick) => tick + 1);
  };

  /** 切换盘口数据源（普通 / RPI）：立即触发一次刷新，因为中间价与价差的计算来源整体改变。 */
  const handleBookModeChange = (mode: BookMode) => {
    if (mode === bookMode) return;
    setBookMode(mode);
    setRpiFallbackMarkets(new Map());
    refreshSearch();
  };

  const applyPremiumIndexCustomNotional = () => {
    const parsed = Number(premiumIndexCustomNotional);
    if (!Number.isFinite(parsed) || parsed <= 0) return;
    setPremiumIndexNotional(parsed);
    setEditingPremiumIndexCustom(false);
  };

  const toggleExchange = (exchange: ArbitrageExchange) => {
    setSelectedExchanges((current) => {
      const next = new Set(current);
      if (next.has(exchange)) next.delete(exchange);
      else next.add(exchange);
      return next;
    });
  };

  const queryStatus = (() => {
    if (!query.trim()) return "在关键词前加 = 可精确搜索，例如 =ETH；输入 =ETH/=BTC 查找两组市场，再选两条腿计算比率。";
    if (!querySettled) return "正在筛选现货与永续市场…";
    if (searchResult.query.kind === "invalid") return "请输入有效关键词：= 后必须有内容；组合查询用一个 “-” 或 “/” 分隔两个关键词，例如 =ETH/=BTC。";
    if (perpUniverseState === "loading" || spotUniverseState === "loading") return "市场列表仍在后台加载，结果会自动补充。";
    if (searchResult.markets.length === 0) return marketFilter !== "all"
      ? `没有找到与“${query.trim()}”匹配的${marketFilter === "spot" ? "现货" : "永续"}市场，请尝试其他关键词或调整市场类型、报价币、结算币和交易所选择。`
      : `没有找到与“${query.trim()}”匹配的市场，请尝试币种简称或调整报价币、结算币和交易所选择。`;
    return null;
  })();

  const selectedTitle = effectiveChartPlan?.kind === "combo"
    ? `${effectiveChartPlan.leg1.source.exchange} ${marketDisplaySymbol(effectiveChartPlan.leg1)} ~ ${effectiveChartPlan.leg2.source.exchange} ${marketDisplaySymbol(effectiveChartPlan.leg2)} 配对回归`
    : effectiveChartPlan?.kind === "single"
      ? `${effectiveChartPlan.leg1.source.exchange} ${marketDisplaySymbol(effectiveChartPlan.leg1)}`
      : "";

  return (
    <div className="space-y-4">
      <section className="rounded-lg border border-gray-700 bg-gray-800/70 p-3 sm:p-4" aria-label="套利市场搜索">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <CurrencyPicker id="spot-quote" label="现货报价币" emptyHint="未选择时不显示现货" options={SPOT_QUOTE_FILTERS} labels={QUOTE_LABELS} selected={spotQuotes} onChange={setSpotQuotes} />
          <CurrencyPicker id="perp-settlement" label="永续结算币" emptyHint="未选择时不显示永续" options={PERP_SETTLEMENT_FILTERS} labels={SETTLEMENT_LABELS} selected={perpSettlement} onChange={setPerpSettlement} />
          <div className="min-w-0 flex-1">
            <label htmlFor="arbitrage-market-search" className="sr-only">搜索现货与永续市场</label>
            <div className="relative">
              <svg aria-hidden="true" className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
              <input
                id="arbitrage-market-search"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索 ETH；精确搜索 =ETH；比率组合 =ETH/=BTC"
                className="h-[44px] w-full rounded-lg border border-gray-700 bg-gray-900 pl-10 pr-10 text-sm text-white placeholder:text-gray-600 outline-none transition-colors focus:border-violet-500 focus:ring-1 focus:ring-violet-500"
              />
              {query && <button type="button" onClick={() => setQuery("")} aria-label="清空搜索" className="absolute right-3 top-1/2 -translate-y-1/2 rounded text-gray-500 hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">✕</button>}
            </div>
          </div>
          <div className="flex shrink-0 gap-2" role="group" aria-label="只看市场类型">
            <button
              type="button"
              aria-pressed={marketFilter === "spot"}
              onClick={() => setMarketFilter((current) => current === "spot" ? "all" : "spot")}
              className={`h-[44px] rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${marketFilter === "spot" ? "border-emerald-600/70 bg-emerald-600/15 text-emerald-200" : "border-gray-700 bg-gray-900 text-gray-400 hover:border-gray-600 hover:text-gray-200"}`}
            >
              只看现货
            </button>
            <button
              type="button"
              aria-pressed={marketFilter === "perp"}
              onClick={() => setMarketFilter((current) => current === "perp" ? "all" : "perp")}
              className={`h-[44px] rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${marketFilter === "perp" ? "border-indigo-600/70 bg-indigo-600/15 text-indigo-200" : "border-gray-700 bg-gray-900 text-gray-400 hover:border-gray-600 hover:text-gray-200"}`}
            >
              只看永续
            </button>
          </div>
        </div>
        <div className="mt-2 flex min-h-5 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500" aria-live="polite">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="交易所筛选：可多选，未选择表示全部交易所">
            <span className="mr-1 text-gray-500">交易所（可多选；未选择表示全部）</span>
            {ALL_EXCHANGES.map((exchange) => {
              const selected = selectedExchanges.has(exchange);
              return (
                <button
                  key={exchange}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleExchange(exchange)}
                  className={`rounded-md border px-2 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${selected ? "border-violet-500/70 bg-violet-600/20 text-violet-200" : "border-gray-700 bg-gray-900 text-gray-400 hover:border-gray-500 hover:text-white"}`}
                  title={selected ? `已选择 ${exchange}；结果包含所有已选交易所；再次点击取消选择` : `选择 ${exchange}；结果将包含所有已选交易所；再次点击取消选择`}
                >
                  {selected ? "✓ " : ""}{exchange}
                </button>
              );
            })}
          </div>
          <span>Perp：{perpUniverseState === "loading" ? "加载中" : perpUniverseState === "error" ? "不可用" : "已就绪"}</span>
          <span>Spot：{spotUniverseState === "loading" ? "加载中" : spotUniverseState === "error" ? "不可用" : "已就绪"}</span>
          {validSearch && searchResult.markets.length > 0 && (
            <>
              <span className="text-gray-400">{searchResult.markets.length} 个匹配市场</span>
              <div className="inline-flex rounded-md border border-gray-600 bg-gray-900 p-0.5" role="group" aria-label="盘口数据源">
                {(["normal", "rpi"] as BookMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={bookMode === mode}
                    onClick={() => handleBookModeChange(mode)}
                    className={`rounded px-2 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${bookMode === mode ? (mode === "rpi" ? "bg-violet-600/40 text-violet-200" : "bg-gray-600 text-white") : "text-gray-500 hover:text-gray-300"}`}
                    title={mode === "rpi" ? "使用含 RPI（零售价格改进）订单的盘口计算中间价、价差与策略成本；RPI 端点不可用时自动回退普通盘口" : "使用普通盘口（不含 RPI 订单）"}
                  >
                    {mode === "rpi" ? "RPI" : "普通"}
                  </button>
                ))}
              </div>
              <div className="inline-flex rounded-md border border-gray-600 bg-gray-900 p-0.5" role="group" aria-label="图表时区">
                {CHART_TIME_ZONES.map((timeZone) => (
                  <button
                    key={timeZone}
                    type="button"
                    aria-pressed={chartTimeZone === timeZone}
                    onClick={() => setChartTimeZone(timeZone)}
                    className={`rounded px-2 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${chartTimeZone === timeZone ? "bg-violet-600/40 text-violet-200" : "text-gray-500 hover:text-gray-300"}`}
                    title={`图表时间显示：${timeZone}`}
                  >
                    {timeZone}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={refreshSearch}
                className="inline-flex items-center gap-1 rounded-md border border-gray-600 bg-gray-900 px-2 py-0.5 text-xs font-medium text-gray-300 transition-colors hover:border-gray-400 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                title="按当前选择重新获取并计算表格数据"
              >
                <svg aria-hidden="true" className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h5M20 20v-5h-5M4.5 9a7.5 7.5 0 0112.6-3.6l2.4 2.6M19.5 15a7.5 7.5 0 01-12.6 3.6l-2.4-2.6" />
                </svg>
                刷新
              </button>
            </>
          )}
          {bookMode === "rpi" && rpiFallbackMarkets.size > 0 && (
            <span
              className="text-amber-400"
              title={`以下市场的 RPI 盘口不可用，已回退普通盘口：\n${[...rpiFallbackMarkets.values()].join("、")}`}
            >
              ⚠ RPI 盘口不可用，{rpiFallbackMarkets.size} 个市场已回退普通盘口
            </span>
          )}
          {(perpUniverseState === "error" || spotUniverseState === "error") && <span className="text-amber-400">部分市场源不可用，仍可使用已加载结果。</span>}
        </div>
      </section>

      {queryStatus && (
        <div className={`rounded-lg border px-4 py-5 text-sm ${searchResult.query.kind === "invalid" && querySettled ? "border-amber-700/60 bg-amber-950/20 text-amber-300" : "border-gray-800 bg-gray-900/45 text-gray-500"}`} role="status">
          {queryStatus}
        </div>
      )}

      {validSearch && searchResult.markets.length > 0 && (
        <>
          {strategyOpen && (
            <StrategyRecommendations
              recommendations={strategyRecommendations}
              impactLoading={impactLoading.size > 0}
              recommendationLimit={strategyRecommendationLimit}
              onRecommendationLimitChange={setStrategyRecommendationLimit}
              impactNotional={impactNotional}
              convergenceDays={effectiveStrategySettings.convergenceDays}
              impactNotionalPresets={IMPACT_NOTIONAL_PRESETS as readonly number[]}
              customNotional={customNotional}
              editingCustomNotional={editingCustomNotional}
              onImpactPresetChange={handleImpactPresetChange}
              onCustomNotionalChange={setCustomNotional}
              onApplyCustomNotional={applyCustomNotional}
              onRecommendationSelect={selectRecommendation}
              selectedRecommendationKey={selectedRecommendationKey}
              chartMode={strategyChartMode}
              onChartModeToggle={toggleStrategyChartMode}
              draft={strategyDraft}
              onDraftChange={updateStrategyDraft}
              hasUnappliedChanges={hasUnappliedStrategyChanges}
            />
          )}
          {effectiveChartPlan && (
            <section className="rounded-lg border border-gray-700 bg-gray-800 p-3 sm:p-4" aria-labelledby="arbitrage-chart-title">
              <div className="mb-2 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 id="arbitrage-chart-title" className="truncate text-sm font-semibold text-white">{selectedTitle}</h2>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] leading-4 text-gray-500">
                    <span>{chartPayload?.kind === "perp-combo" ? `${visiblePerpCombo?.candles.length ?? 0} 个共同点` : chartPayload?.kind === "spot-combo" ? `${visibleSpotCombo?.points.length ?? 0} 个共同点` : "单市场原始图表"}</span>
                    <span aria-hidden="true" className="text-gray-700">·</span>
                    <span className="text-cyan-300/80">{chartTimeZone}</span>
                    <span aria-hidden="true" className="text-gray-700">·</span>
                    <span>拖动框选；方向键移动，Shift + 方向键扩展</span>
                  </div>
                  {effectiveChartPlan.kind === "combo" && effectiveChartPlan.source === "strategy" && <p className="mt-0.5 text-[11px] leading-4 text-violet-300">策略腿位用于资金与流动性汇总 · 主图支持普通 / OLS / 配对交易视图</p>}
                </div>
                <button type="button" onClick={() => { btcAbortRef.current?.abort(); setBtcCloses(undefined); setBtcSource(undefined); setExactTimeSelection(null); setStrategyChartOverride(null); setSelectedRecommendationKey(null); setSelection(EMPTY_SELECTION); }} aria-label="关闭图表" className="shrink-0 rounded bg-gray-700 px-2.5 py-1 text-xs text-gray-400 hover:bg-gray-600 hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400">✕</button>
              </div>
              <div className={`grid min-w-0 grid-cols-1 items-start gap-2 ${effectiveChartPlan?.kind === "combo" && weighting.view !== "pair-trade" ? "xl:grid-cols-[auto_minmax(0,1fr)]" : ""}`}>
                {effectiveChartPlan?.kind === "combo" && (
                  <div className="min-w-0">
                    <CombinationWeightControls
                      firstLabel={`${effectiveChartPlan.leg1.source.exchange} ${marketDisplaySymbol(effectiveChartPlan.leg1)}`}
                      secondLabel={`${effectiveChartPlan.leg2.source.exchange} ${marketDisplaySymbol(effectiveChartPlan.leg2)}`}
                      view={weighting.view}
                      customBeta={weighting.customBeta}
                      effectiveBeta={appliedBeta}
                      betaMode={weighting.betaMode}
                      minVarianceBeta={minVarianceBeta}
                      betaDraft={weighting.betaDraft}
                      betaError={weighting.betaError}
                      entryCandidateLabel={entryCandidateLabel}
                      entryCandidateIsRange={Boolean(exactTimeSelection && exactTimeSelection.startTime !== exactTimeSelection.endTime)}
                      appliedEntryLabel={appliedEntryLabel}
                      entryIsCustom={entryIsCustom}
                      fitWindow={fitWindowSpec}
                      fitStartLabel={pairFitValue ? formatChartDateTime(pairFitValue.startTime, chartTimeZone) : fitWindowSpec.startTime ? formatChartDateTime(fitWindowSpec.startTime, chartTimeZone) : null}
                      fitEndLabel={pairFitValue ? formatChartDateTime(pairFitValue.endTime, chartTimeZone) : fitWindowSpec.endTime ? formatChartDateTime(fitWindowSpec.endTime, chartTimeZone) : null}
                      fitFirstLabel={pairFitValue ? formatChartDateTime(pairFitValue.firstPointTime, chartTimeZone) : null}
                      fitLastLabel={pairFitValue ? formatChartDateTime(pairFitValue.lastPointTime, chartTimeZone) : null}
                      fitPointCount={pairFitValue?.points.length ?? 0}
                      fitUnavailableReason={fitWindowUnavailableCopy(fitAnalysis?.model.reason ?? currentFitWindow.reason, pairFitValue?.points.length ?? 0, weighting.betaMode === "custom" && selectedPairBeta !== null)}
                      lookahead={Boolean(pairFitValue && appliedEntryTime !== null && pairFitValue.lastPointTime > appliedEntryTime)}
                      onSetView={(next) => {
                        if (next === "pair-trade" && weighting.view !== "pair-trade") {
                          setPairViewportState({ snapshotKey: entrySnapshotKey, selection: null });
                        }
                        weighting.setView(next);
                      }}
                      onBetaDraftChange={weighting.setBetaDraft}
                      onApplyBeta={weighting.applyCustomBeta}
                      onUseAutoBeta={weighting.useAutoBeta}
                      onUseMinVarianceBeta={weighting.useMinVarianceBeta}
                      onUseUnitBeta={weighting.useUnitBeta}
                      onSetEntry={setSelectedEntry}
                      onResetEntry={() => setCustomEntry(null)}
                      onSetFitMode={setFitPreset}
                      onSetFitStart={setFitStart}
                      onSetFitEnd={setFitEnd}
                      canResetFitToViewport={viewportFitSpec !== null}
                      onResetFitToViewport={resetFitToViewport}
                    />
                  </div>
                )}
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  {(chartPayload?.kind === "single" || (chartPayload?.kind === "perp-combo" && weighting.view === "plain")) && (
                    <div className="flex shrink-0 items-center gap-1" role="group" aria-label="成交数据类型">
                      <span className="text-[10px] leading-none text-gray-500">成交</span>
                      <button type="button" aria-pressed={!showBaseVolume} onClick={() => setShowBaseVolume(false)} className={`rounded px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 ${!showBaseVolume ? "bg-emerald-600 text-white" : "text-gray-500 hover:text-gray-300"}`}>成交额</button>
                      <button type="button" aria-pressed={showBaseVolume} onClick={() => setShowBaseVolume(true)} className={`rounded px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 ${showBaseVolume ? "bg-emerald-600 text-white" : "text-gray-500 hover:text-gray-300"}`}>成交量</button>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-1" role="group" aria-label="图表显示范围">
                    <span className="shrink-0 pr-0.5 text-[10px] leading-none text-gray-500">范围</span>
                    {rangeOptions.map((range) => (
                      <button key={range} type="button" aria-pressed={activeChartRange === range} onClick={() => { setExactTimeSelection(null); setChartRange(range); }} className={`rounded px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400 ${activeChartRange === range ? "bg-gray-600 text-white" : "bg-gray-900 text-gray-500 hover:bg-gray-700 hover:text-gray-300"}`}>{range === "all" ? "全部" : range}</button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1" role="group" aria-label="K线周期">
                    <span className="shrink-0 pr-0.5 text-[10px] leading-none text-gray-500">周期</span>
                    {(["1w", "1d", "4h", "1h", "5m", "1m"] as SearchChartInterval[]).map((interval) => (
                      <button
                        key={interval}
                        type="button"
                        aria-pressed={chartInterval === interval}
                        onClick={() => {
                          if (interval === chartInterval) return;
                          chartAbortRef.current?.abort();
                          chartGenerationRef.current += 1;
                          setChartPayload(null);
                          setChartLoading(true);
                          setChartError(null);
                          setExactTimeSelection(null);
                          setChartInterval(interval);
                          setChartRange((current) => normalizeChartRange(interval, current, singleSpotChart));
                        }}
                        className={`rounded px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 ${chartInterval === interval ? "bg-indigo-600 text-white" : "bg-gray-700 text-gray-400 hover:bg-gray-600 hover:text-gray-200"}`}
                      >
                        {interval}
                      </button>
                    ))}
                  </div>
                  {shouldShowLiveBookToggle({
                    open: liveBookOpen,
                    targetId: liveBookTargetId,
                    chartPayloadTargetId,
                    hasValidCandles: Boolean((chartPayload?.kind === "single" && chartPayload.leg.kind === "perp" && visibleSinglePerp && visibleSinglePerp.candles.length > 0)
                      || (chartPayload?.kind === "single" && chartPayload.leg.kind === "spot" && visibleSingleSpot && visibleSingleSpot.candles.length > 0)),
                  }) && liveBookTarget && (
                    <button
                      type="button"
                      aria-expanded={liveBookOpen}
                      aria-controls="live-order-book-panel"
                      onClick={() => setLiveBookOpen(!liveBookOpen)}
                      className={`rounded border px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 ${liveBookOpen ? "border-cyan-500/50 bg-cyan-600/20 text-cyan-200" : "border-gray-600 bg-gray-900 text-gray-300 hover:border-gray-400 hover:text-white"}`}
                    >
                      {liveBookOpen ? "隐藏实时盘口" : "显示实时盘口"}
                    </button>
                  )}
                  {combinationPlan && shouldShowCombinationToggle({
                    open: combinationOpen,
                    planKey: combinationKey,
                    payloadKey: chartPayloadPlanKey,
                    hasValidCandles: Boolean(
                      (chartPayload?.kind === "perp-combo" && visiblePerpCombo && visiblePerpCombo.candles.length > 1)
                      || (chartPayload?.kind === "spot-combo" && visibleSpotCombo && visibleSpotCombo.points.length > 1),
                    ),
                  }) && (
                    <button
                      type="button"
                      aria-expanded={combinationOpen}
                      aria-controls="combination-order-book-panel"
                      onClick={() => setCombinationOpen(!combinationOpen)}
                      className={`rounded border px-2 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 ${combinationOpen ? "border-violet-500/50 bg-violet-600/20 text-violet-200" : "border-gray-600 bg-gray-900 text-gray-300 hover:border-gray-400 hover:text-white"}`}
                    >
                      {combinationOpen ? "隐藏合成盘口" : "显示合成盘口"}
                    </button>
                  )}
                </div>
              </div>

              {liveBookOpen && liveBookTarget && (
                <div id="live-order-book-panel">
                  <LiveOrderBookPanel target={liveBookTarget} state={liveBookState} wsMode={liveBookWsMode} onWsModeChange={setLiveBookWsMode} />
                </div>
              )}

              {combinationOpen && combinationPlan && (
                <div id="combination-order-book-panel">
                  <CombinationOrderBookPanel
                    mode={combinationPlan.mode}
                    labelA={combinationLabelA}
                    labelB={combinationLabelB}
                    targetA={combinationTargetA}
                    targetB={combinationTargetB}
                    stateA={combinationStateA}
                    stateB={combinationStateB}
                    wsMode={combinationWsMode}
                    onWsModeChange={setCombinationWsMode}
                  />
                </div>
              )}

              {chartLoading ? (
                <div className="flex h-[520px] items-center justify-center" role="status"><div className="text-center"><div className="mx-auto mb-4 h-9 w-9 animate-spin rounded-full border-2 border-gray-700 border-b-violet-400 motion-reduce:animate-none" /><p className="text-sm text-gray-400">正在加载并对齐K线…</p></div></div>
              ) : chartError ? (
                <div className="flex h-[520px] items-center justify-center" role="alert"><div className="text-center"><p className="text-red-400">K线加载失败</p><p className="mt-1 max-w-md text-sm text-gray-500">{chartError}</p><button type="button" onClick={() => { setExactTimeSelection(null); setChartRetry((current) => current + 1); }} className="mt-4 rounded border border-gray-600 px-3 py-1.5 text-sm text-gray-300 hover:bg-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">重试</button></div></div>
              ) : chartPayload?.kind === "single" && chartPayload.leg.kind === "perp" && visibleSinglePerp && visibleSinglePerp.candles.length > 0 ? (
                 <><SearchCandlesChart symbol={visibleSinglePerp.symbol} exchange={visibleSinglePerp.exchange} exchangeColor={chartPayload.leg.market.source.exchangeColor} interval={chartInterval} candles={visibleSinglePerp.candles} fundingRates={visibleSinglePerp.fundingRates} showVolume={showBaseVolume} provenance={chartPayload.leg.original.provenance} timeSelection={exactTimeSelection} onTimeSelectionChange={onExactTimeSelectionChange} timeZone={chartTimeZone} /><SingleMarketAnalyticsDashboard candles={visibleSinglePerp.candles} funding={visibleSinglePerp.fundingRates} selection={exactTimeSelection} marketLabel={`${visibleSinglePerp.exchange} ${visibleSinglePerp.symbol}${chartPayload.leg.market.source.displaySymbol ? "" : " Perp"}`} marketKind="perp" timeZone={chartTimeZone} provenance={chartPayload.leg.original.provenance} /></>
              ) : chartPayload?.kind === "single" && chartPayload.leg.kind === "spot" && visibleSingleSpot && visibleSingleSpot.candles.length > 0 ? (
                <><SpotSearchCandlesChart exchange={visibleSingleSpot.exchange} symbol={visibleSingleSpot.symbol} interval={chartInterval} candles={visibleSingleSpot.candles} showBaseVolume={showBaseVolume} provenance={chartPayload.leg.original.provenance} timeSelection={exactTimeSelection} onTimeSelectionChange={onExactTimeSelectionChange} timeZone={chartTimeZone} /><SingleMarketAnalyticsDashboard candles={visibleSingleSpot.candles} selection={exactTimeSelection} marketLabel={`${visibleSingleSpot.exchange} ${visibleSingleSpot.symbol} Spot`} marketKind="spot" timeZone={chartTimeZone} provenance={chartPayload.leg.original.provenance} /></>
              ) : chartPayload?.kind === "perp-combo" && visiblePerpCombo && visiblePerpCombo.candles.length > 1 ? (
                <ComboSearchCandlesChart data={visiblePerpCombo} pairAnalysis={pairAnalysis} pairTradeAnalysis={fitAnalysis} pairTrade={pairTrade} pairTradeReason={pairTradeReason} interval={chartInterval} showVolume={showBaseVolume} onToggleVolume={() => setShowBaseVolume((current) => !current)} timeSelection={exactTimeSelection} onTimeSelectionChange={onExactTimeSelectionChange} onPairViewportChange={weighting.view === "pair-trade" ? onPairViewportChange : undefined} view={weighting.view} timeZone={chartTimeZone} />
              ) : chartPayload?.kind === "spot-combo" && visibleSpotCombo && visibleSpotCombo.points.length > 1 ? (
                <SpotContainingCombinationChart result={visibleSpotCombo} pairAnalysis={pairAnalysis} pairTradeAnalysis={fitAnalysis} pairTrade={pairTrade} pairTradeReason={pairTradeReason} timeSelection={exactTimeSelection} onTimeSelectionChange={onExactTimeSelectionChange} onPairViewportChange={weighting.view === "pair-trade" ? onPairViewportChange : undefined} view={weighting.view} timeZone={chartTimeZone} />
              ) : (
                <div className="flex h-[520px] items-center justify-center" role="status"><div className="text-center"><p className="text-gray-400">当前区间没有足够的重叠数据</p><p className="mt-1 text-sm text-gray-600">可尝试更长历史范围或其他K线周期。</p></div></div>
              )}
            </section>
          )}
          {effectiveChartPlan?.kind === "combo" && chartPayload?.kind === "spot-combo" && exactSpotCombo && (
            <MixedAnalyticsDashboard key={`${String(marketId(chartPayload.result.leg1))}:${String(marketId(chartPayload.result.leg2))}`} result={dashboardSpotCombo!} pairTradeSourceResult={visibleSpotCombo} inverseFundingLegs={inverseFundingLegs} pairAnalysis={dashboardPairAnalysis} pairTrade={pairTrade} pairTradeReason={pairTradeReason} pairTradeBetaSource={weighting.betaMode} olsModel={dashboardOlsModel} simpleReturnRegression={dashboardSimpleReturnRegression} dailyVar={dailyVar} pairHistoricalVolatility={pairHistoricalVolatility} riskBeta={effectiveVarBeta} pairTradeEntryCustom={entryIsCustom} pairTradeEntryCloseTime={pairTradeEntryCloseTime} pairViewport={weighting.view === "pair-trade" ? pairViewport : null} fitWindowMode={fitWindowSpec.mode} fitWindowStart={pairFitValue ? formatChartDateTime(pairFitValue.firstPointTime, chartTimeZone) : null} fitWindowEnd={pairFitValue ? formatChartDateTime(pairFitValue.lastPointTime, chartTimeZone) : null} fitWindowCount={pairFitValue?.points.length ?? 0} fitWindowUnavailable={fitWindowUnavailableCopy(fitAnalysis?.model.reason ?? currentFitWindow.reason, pairFitValue?.points.length ?? 0, customBetaApplied)} pairTradeLookahead={Boolean(pairFitValue && appliedEntryTime !== null && pairFitValue.lastPointTime > appliedEntryTime)} view={weighting.view} range="all" initialTailTrim={0} exactSelection={exactTimeSelection} weights={dashboardWeights} timeZone={chartTimeZone} />
          )}
          {effectiveChartPlan?.kind === "combo" && chartPayload?.kind === "perp-combo" && exactPerpCombo && (
            <MixedAnalyticsDashboard key={`${chartPayload.result.firstExchange}:${chartPayload.result.firstSymbol}:${chartPayload.result.secondExchange}:${chartPayload.result.secondSymbol}`} result={dashboardPerpCombo!} pairTradeSourceResult={visiblePerpCombo} inverseFundingLegs={inverseFundingLegs} pairAnalysis={dashboardPairAnalysis} pairTrade={pairTrade} pairTradeReason={pairTradeReason} pairTradeBetaSource={weighting.betaMode} olsModel={dashboardOlsModel} simpleReturnRegression={dashboardSimpleReturnRegression} dailyVar={dailyVar} pairHistoricalVolatility={pairHistoricalVolatility} riskBeta={effectiveVarBeta} pairTradeEntryCustom={entryIsCustom} pairTradeEntryCloseTime={pairTradeEntryCloseTime} pairViewport={weighting.view === "pair-trade" ? pairViewport : null} fitWindowMode={fitWindowSpec.mode} fitWindowStart={pairFitValue ? formatChartDateTime(pairFitValue.firstPointTime, chartTimeZone) : null} fitWindowEnd={pairFitValue ? formatChartDateTime(pairFitValue.lastPointTime, chartTimeZone) : null} fitWindowCount={pairFitValue?.points.length ?? 0} fitWindowUnavailable={fitWindowUnavailableCopy(fitAnalysis?.model.reason ?? currentFitWindow.reason, pairFitValue?.points.length ?? 0, customBetaApplied)} pairTradeLookahead={Boolean(pairFitValue && appliedEntryTime !== null && pairFitValue.lastPointTime > appliedEntryTime)} view={weighting.view} range="all" initialTailTrim={0} exactSelection={exactTimeSelection} weights={dashboardWeights} timeZone={chartTimeZone} />
          )}
          {comboMode && (
            <div className="flex flex-col gap-2 rounded-lg border border-violet-500/25 bg-violet-950/15 px-3 py-2 text-xs sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-gray-400">按点击顺序选腿：</span>
                <span className={`rounded px-2 py-1 ${selection.leg1 ? "bg-indigo-500/20 text-indigo-200" : "border border-dashed border-gray-600 text-gray-500"}`}>腿1 · {selection.leg1 ? `${selection.leg1.source.exchange} ${marketDisplaySymbol(selection.leg1)}` : "先选择腿1"}</span>
                <span className={`rounded px-2 py-1 ${selection.leg2 ? "bg-fuchsia-500/20 text-fuchsia-200" : "border border-dashed border-gray-600 text-gray-500"}`}>腿2 · {selection.leg2 ? `${selection.leg2.source.exchange} ${marketDisplaySymbol(selection.leg2)}` : "再选择腿2"}</span>
              </div>
              <span className="text-gray-600">选满两腿后，第三次点击会被忽略；先点已选腿可移除。</span>
            </div>
          )}

          <ArbitrageMarketTable
            rows={tableRows}
            selectedLeg1Id={selection.leg1 ? String(marketId(selection.leg1)) : null}
            selectedLeg2Id={selection.leg2 ? String(marketId(selection.leg2)) : null}
            comboMode={comboMode}
            detailLoading={detailLoading}
            detailErrors={detailErrors}
            impactLoading={impactLoading}
            impactErrors={impactErrors}
            impactResults={impactResults}
            spreadMode={spreadMode}
            onSpreadModeChange={setSpreadMode}
            strategyOpen={strategyOpen}
            onStrategyToggle={toggleStrategy}
            strategyExcludedMarketIds={strategyExcludedMarketIds}
            onStrategyMarketToggle={toggleStrategyMarket}
            onStrategySelectAll={selectAllStrategyMarkets}
            onStrategyDeselectAll={deselectAllStrategyMarkets}
            impactNotional={impactNotional}
            impactNotionalPresets={IMPACT_NOTIONAL_PRESETS as readonly number[]}
            customNotional={customNotional}
            editingCustomNotional={editingCustomNotional}
            onPresetChange={handleImpactPresetChange}
            onCustomNotionalChange={setCustomNotional}
            onApplyCustomNotional={applyCustomNotional}
            premiumIndexNotional={premiumIndexNotional}
            premiumIndexNotionalPresets={PREMIUM_INDEX_NOTIONAL_PRESETS as readonly number[]}
            premiumIndexCustomNotional={premiumIndexCustomNotional}
            editingPremiumIndexCustom={editingPremiumIndexCustom}
            onPremiumIndexPresetChange={(value) => {
              if (value === "custom") {
                setPremiumIndexCustomNotional(String(premiumIndexNotional));
                setEditingPremiumIndexCustom(true);
              } else {
                setEditingPremiumIndexCustom(false);
                setPremiumIndexNotional(Number(value));
              }
            }}
            onPremiumIndexCustomNotionalChange={setPremiumIndexCustomNotional}
            onApplyPremiumIndexCustomNotional={applyPremiumIndexCustomNotional}
            premiumIndexMode={premiumIndexMode}
            onPremiumIndexModeChange={setPremiumIndexMode}
            premiumIndexLoading={premiumIndexLoading}
            premiumIndexErrors={premiumIndexErrors}
            onSelect={(row) => selectMarket(row.market)}
          />
        </>
      )}

    </div>
  );
}
