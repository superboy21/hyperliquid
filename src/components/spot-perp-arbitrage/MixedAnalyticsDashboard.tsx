"use client";

import { Fragment, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  marketDisplaySymbol,
  visibleDashboardAnalytics,
  visiblePairDashboardAnalytics,
  type ArbitrageChartRange,
  type MixedCombinationResult,
  type SpotSpotCombinationResult,
  type TailTrimPercent,
} from "@/lib/spot-perp-arbitrage";
import type { ComboCandleResult } from "@/lib/combo";
import type { CombinationViewMode, CombinationWeights } from "@/lib/combo-weighting";
import { formatChartTimeSelection, type ChartTimeSelection } from "@/lib/spot-perp-arbitrage/chart-time-selection";
import { formatChartDateTime, type ChartTimeZone } from "@/lib/chart-timezone";
import type { PairAnalysis, PairModelEstimate, StatResult } from "@/lib/spot-perp-arbitrage/pair-statistics";
import type { DailyPairVaR, PairHistoricalVolatility, SimpleReturnRegression } from "@/lib/spot-perp-arbitrage/pair-risk";
import type { PairTradeSeries } from "@/lib/spot-perp-arbitrage/pair-trade";
import { postEntryPairFundingAnalytics } from "@/lib/spot-perp-arbitrage/analytics";
import { calculatePairLegReturns, fundingPaybackDays, type PairLegReturn, type PairHoldingMetrics } from "@/lib/spot-perp-arbitrage/pair-leg-returns";
import type { PairDiagnosticsMetrics } from "@/lib/spot-perp-arbitrage/pair-diagnostics";
import { pairTradeUnavailableReason, pairBetaModeLabel, type PairBetaMode } from "./CombinationWeightControls";

interface Props {
  result: MixedCombinationResult | SpotSpotCombinationResult | ComboCandleResult;
  /** The same pair-statistics result rendered by the chart. Used by the OLS view. */
  pairAnalysis?: PairAnalysis | null;
  diagnosticsMetrics?: PairDiagnosticsMetrics | null;
  /** The same pair-trade scenario rendered by the chart. Used by the pair-trade view. */
  pairTrade?: PairTradeSeries | null;
  /** Honest reason copy when the scenario cannot be built (null when available). */
  pairTradeReason?: string | null;
  /** Which β source the applied pair-trade scenario uses. */
  pairTradeBetaSource?: PairBetaMode;
  /**
   * A separate automatic log-price OLS fit used for the OLS β and log R² card:
   * the fit-window auto model in pair-trade, or the full-preset auto model in OLS.
   */
  olsModel?: StatResult<PairModelEstimate> | null;
  /** Simple-return OLS fit for the fit-window (pair-trade) or preset (OLS). */
  simpleReturnRegression?: StatResult<SimpleReturnRegression> | null;
  /** Historical daily VaR; scope is full preset in OLS and fit window in pair-trade. */
  dailyVar?: DailyPairVaR | null;
  /** Pair-trade only: annualized historical volatility for the selected fit window. */
  pairHistoricalVolatility?: PairHistoricalVolatility | null;
  /** The numeric β actually used by `dailyVar`; null/omitted shows `--` in the VaR note. */
  riskBeta?: number | null;
  /** Whether the entry candle was explicitly selected rather than defaulted to the first preset candle. */
  pairTradeEntryCustom?: boolean;
  pairTradeEntryCloseTime?: number | null;
  /** Time of the price snapshot, not the wall clock at the last zoom or render. */
  asOfMs?: number;
  pairViewport?: ChartTimeSelection | null;
  /**
   * The full current preset result before the chart's viewport crop. Per-leg
   * entry-to-now returns must come from this series so a zoomed-in viewport does
   * not silently change the prices the legs are measured from.
   */
  pairTradeSourceResult?: MixedCombinationResult | SpotSpotCombinationResult | ComboCandleResult | null;
  /** Per-leg fixed USD-face inverse funding, in the same order as the result. */
  inverseFundingLegs?: readonly [boolean, boolean];
  fitWindowMode?: string;
  fitWindowStart?: string | null;
  fitWindowEnd?: string | null;
  fitWindowCount?: number;
  fitWindowUnavailable?: string | null;
  pairTradeLookahead?: boolean;
  view: CombinationViewMode;
  range: ArbitrageChartRange;
  initialTailTrim?: TailTrimPercent;
  exactSelection?: ChartTimeSelection | null;
  weights?: CombinationWeights;
  timeZone: ChartTimeZone;
}

const TAIL_OPTIONS: TailTrimPercent[] = [0, 1, 2.5, 5, 10];
const DEFAULT_WEIGHTS: CombinationWeights = { first: 1, second: 1 };

function payload<T>(stat: unknown): T | null {
  if (stat && typeof stat === "object" && "value" in stat) return (stat as { value?: T | null }).value ?? null;
  return stat as T | null;
}
function pickNumber(source: unknown, names: readonly string[]): number | null {
  if (typeof source === "number" && Number.isFinite(source)) return source;
  const record = payload<Record<string, unknown>>(source);
  if (!record || typeof record !== "object") return null;
  for (const name of names) { const value = record[name]; if (typeof value === "number" && Number.isFinite(value)) return value; }
  return null;
}
function pickBoolean(source: unknown, names: readonly string[]): boolean | null {
  const record = payload<Record<string, unknown>>(source);
  if (!record || typeof record !== "object") return null;
  for (const name of names) if (typeof record[name] === "boolean") return record[name] as boolean;
  return null;
}
function decimal(value: number | null, digits = 4): string { return value === null ? "--" : value.toFixed(digits); }
function signedPercent(value: number | null, digits = 2): string { return value === null ? "--" : `${value >= 0 ? "+" : ""}${value.toFixed(digits)}%`; }
function compact(value: number | null): string {
  if (value === null) return "--";
  const absolute = Math.abs(value);
  if (absolute >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (absolute >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (absolute >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  return value.toFixed(2);
}
function isMixed(result: Props["result"]): result is MixedCombinationResult { return "kind" in result && result.composition === "mixed"; }
function isLegacy(result: Props["result"]): result is ComboCandleResult { return "candles" in result; }
function legLabel(result: Props["result"], leg: 1 | 2): string {
  if (isLegacy(result)) return leg === 1 ? `${result.firstExchange} ${result.firstSymbol}` : `${result.secondExchange} ${result.secondSymbol}`;
  const market = leg === 1 ? result.leg1 : result.leg2;
  return `${market.source.exchange} ${marketDisplaySymbol(market)}`;
}

/* ------------------------------------------------------------------ *
 * Plain (classic spread/ratio) helpers
 * ------------------------------------------------------------------ */

function derivedLabel(value: number | null, mode: "spread" | "ratio"): string {
  if (value === null) return "--";
  if (mode === "spread") return `${value >= 0 ? "+" : ""}${value.toFixed(Math.abs(value) >= 100 ? 2 : 4)}`;
  return value.toFixed(Math.abs(value) >= 1 ? 4 : 6);
}

function gapLabel(value: number | null): string {
  if (value === null) return "--";
  if (Math.abs(value) < 0.005) return "0.00%";
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function annualizedFundingLabel(value: number | null): string {
  if (value === null) return "--";
  return `${value >= 0 ? "+" : ""}${(value * 100).toFixed(2)}%`;
}

function fundingMeanTone(value: number | null): string {
  if (value === null || value === 0) return "bg-gray-800/80 text-gray-300";
  return value > 0 ? "bg-emerald-400/10 text-emerald-300" : "bg-red-400/10 text-red-300";
}

const DAY_MS = 24 * 60 * 60 * 1000;

function utcDate(value: number): string {
  return new Date(value).toISOString().slice(0, 10);
}

/**
 * Partial-coverage disclosure for combo dashboards. Both legs of a combo can
 * retain different amounts of funding history; the funded difference is only
 * meaningful from the shared coverage start onward, and the card should tell
 * the user where retained funding actually begins.
 */
function fundingPartialNote(
  coverageStartTime: number | null,
  windowStartTime: number | null,
  windowEndTime: number | null,
): string | null {
  if (
    coverageStartTime === null || windowStartTime === null || windowEndTime === null
    || coverageStartTime <= windowStartTime || windowEndTime <= coverageStartTime
  ) return null;
  const coveredDays = Math.ceil((windowEndTime - coverageStartTime) / DAY_MS);
  return `资金费率仅覆盖最近 ${coveredDays} 天（自 ${utcDate(coverageStartTime)} UTC 起）`;
}

function visibleFundingWindow(result: Props["result"]): { startTime: number; endTime: number } | null {
  const rows = "candles" in result
    ? result.candles.map((point) => ({ openTime: Number(point.openTime), closeTime: Number(point.closeTime) }))
    : result.points.map((point) => ({ openTime: point.openTime, closeTime: point.closeTime }));
  const valid = rows.filter((row) => Number.isFinite(row.openTime) && Number.isFinite(row.closeTime) && row.closeTime > row.openTime);
  if (valid.length === 0) return null;
  return {
    startTime: Math.min(...valid.map((row) => row.openTime)),
    endTime: Math.max(...valid.map((row) => row.closeTime)),
  };
}

interface PrimaryMetricCard {
  label: string;
  value: string;
  note: ReactNode;
  tone: string;
  gapPercent?: number | null;
  featured?: boolean;
}

/* ------------------------------------------------------------------ */

function PlainDashboard({ result, range, initialTailTrim, exactSelection, weights, timeZone }: {
  result: Props["result"];
  range: ArbitrageChartRange;
  initialTailTrim: TailTrimPercent;
  exactSelection: ChartTimeSelection | null;
  weights: CombinationWeights;
  timeZone: ChartTimeZone;
}) {
  const [tailTrim, setTailTrim] = useState<TailTrimPercent>(initialTailTrim);
  const mixedResult = isMixed(result) ? result : null;
  const analysis = useMemo(() => {
    if (isMixed(result)) {
      return { kind: "mixed" as const, dashboard: visibleDashboardAnalytics(result, range, tailTrim, weights).dashboard };
    }
    return { kind: "pair" as const, dashboard: visiblePairDashboardAnalytics(result, range, tailTrim, weights).dashboard };
  }, [range, result, tailTrim, weights]);
  const { dashboard } = analysis;
  const fundingVisibleWindow = visibleFundingWindow(result);
  const fundingPartial = fundingPartialNote(
    dashboard.fundingCoverageStartTime,
    fundingVisibleWindow?.startTime ?? null,
    fundingVisibleWindow?.endTime ?? null,
  );
  const distribution = dashboard.derivedClose;
  const totalDerived = distribution.retainedCount + distribution.removedCount;
  const mode = result.mode === "ratio" ? "ratio" : "spread";
  const leg1 = legLabel(result, 1);
  const leg2 = legLabel(result, 2);
  const composition = analysis.kind === "mixed"
    ? "mixed"
    : isLegacy(result) ? "perp-perp" : "spot-spot";

  const cards: PrimaryMetricCard[] = [
    {
      label: mode === "spread" ? "价差当前值" : "比值当前值",
      value: derivedLabel(dashboard.currentDerivedClose.value, mode),
      gapPercent: dashboard.currentDerivedClose.gapPercent,
      note: "最新可见组合收盘值",
      tone: "text-cyan-300",
      featured: true,
    },
    {
      label: mode === "spread" ? "价差均值" : "比值均值",
      value: derivedLabel(distribution.mean, mode),
      note: `${distribution.retainedCount}/${totalDerived} 个保留样本`,
      tone: "text-violet-300",
    },
  ];

  if (analysis.kind === "mixed") {
    const funding = analysis.dashboard.fundingAnnualized;
    const perpIdentity = mixedResult?.leg1.kind === "perp" ? leg1 : leg2;
    const spotIdentity = mixedResult?.leg1.kind === "spot" ? leg1 : leg2;
    cards.push(
      {
        label: "年化资金费率均值",
        value: funding.mean === null ? "--" : `${funding.mean >= 0 ? "+" : ""}${(funding.mean * 100).toFixed(2)}%`,
        note: `${funding.count} 个可用样本${fundingPartial ? ` · ${fundingPartial}` : ""}`,
        tone: funding.mean === null ? "text-gray-500" : funding.mean >= 0 ? "text-emerald-300" : "text-red-300",
      },
      {
        label: "平均 Perp 成交额",
        value: compact(analysis.dashboard.perpTurnover.mean),
        note: `${perpIdentity} · ${analysis.dashboard.perpTurnover.count} 个样本`,
        tone: "text-indigo-300",
      },
      {
        label: "平均 Spot 成交额",
        value: compact(analysis.dashboard.spotTurnover.mean),
        note: `${spotIdentity} · ${analysis.dashboard.spotTurnover.count} 个样本`,
        tone: "text-emerald-300",
      },
    );
  } else {
    const funding = analysis.dashboard.fundingAnnualized;
    if (funding) {
      cards.push({
        label: "年化资金费率差",
        value: annualizedFundingLabel(funding.mean),
        note: (
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            {fundingPartial && <span className="rounded-sm bg-amber-400/10 px-1 text-amber-200">{fundingPartial}</span>}
            <span className="rounded-sm bg-violet-400/10 px-1 text-violet-200">腿1加权 {leg1}</span>
            <span className={`rounded-sm px-1 font-mono font-medium ${fundingMeanTone(analysis.dashboard.fundingLeg1?.mean ?? null)}`}>
              {annualizedFundingLabel(analysis.dashboard.fundingLeg1?.mean ?? null)}
            </span>
            <span className="text-gray-600">（{analysis.dashboard.fundingLeg1?.count ?? 0}个）</span>
            <span aria-hidden="true" className="text-gray-700">·</span>
            <span className="rounded-sm bg-violet-400/10 px-1 text-violet-200">腿2加权 {leg2}</span>
            <span className={`rounded-sm px-1 font-mono font-medium ${fundingMeanTone(analysis.dashboard.fundingLeg2?.mean ?? null)}`}>
              {annualizedFundingLabel(analysis.dashboard.fundingLeg2?.mean ?? null)}
            </span>
            <span className="text-gray-600">（{analysis.dashboard.fundingLeg2?.count ?? 0}个）</span>
          </span>
        ),
        tone: funding.mean === null ? "text-gray-500" : funding.mean >= 0 ? "text-emerald-300" : "text-red-300",
      });
    }
    const marketKind = composition === "perp-perp" ? "Perp" : "Spot";
    cards.push(
      {
        label: `腿1平均 ${marketKind} 成交额`,
        value: compact(analysis.dashboard.leg1Turnover.mean),
        note: `${leg1} · ${analysis.dashboard.leg1Turnover.count} 个样本`,
        tone: "text-indigo-300",
      },
      {
        label: `腿2平均 ${marketKind} 成交额`,
        value: compact(analysis.dashboard.leg2Turnover.mean),
        note: `${leg2} · ${analysis.dashboard.leg2Turnover.count} 个样本`,
        tone: "text-emerald-300",
      },
    );
  }

  const bands = [
    { label: "均值 − 2σ", result: distribution.bands.minus2Sigma },
    { label: "均值 − 1σ", result: distribution.bands.minus1Sigma },
    { label: "均值 + 1σ", result: distribution.bands.plus1Sigma },
    { label: "均值 + 2σ", result: distribution.bands.plus2Sigma },
  ];
  const turnoverSourceNote = composition === "mixed"
    ? "Spot 缺少官方 quote volume 时可能使用 base volume × close 估算；Perp 使用加载结果中的 quote turnover。"
    : composition === "spot-spot"
      ? "Spot 缺少官方 quote volume 时可能使用 base volume × close 估算。"
      : "Perp 使用加载结果中的 quote turnover。";

  return (
    <section className="rounded-lg border border-violet-500/25 bg-gray-800 p-4" aria-labelledby="mixed-analytics-title">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 id="mixed-analytics-title" className="text-sm font-semibold text-white">
            {exactSelection ? "精确区间" : "当前可见区间"} · {composition === "mixed" ? "Mixed" : composition === "perp-perp" ? "Perp / Perp" : "Spot / Spot"} 统计
          </h3>
          {exactSelection && <p className="mt-1 font-mono text-xs text-violet-200">{timeZone}：{formatChartTimeSelection(exactSelection, timeZone)}</p>}
          <p className="mt-1 text-xs text-gray-500">
            {composition === "mixed"
              ? "资金费率不剔尾；分布统计仅对组合收盘值做对称剔尾。"
              : composition === "perp-perp"
                ? "按可见 K 线实际窗口累计两腿各自真实结算费率，并以 365 天 ÷ 窗口时长年化后以 腿1 − 腿2 相减；两腿无需同桶结算，不剔尾；分布统计仅对组合收盘值做对称剔尾。"
                : "分布统计仅对组合收盘值做对称剔尾；现货组合不含资金费率。"}
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-gray-400">
          每侧剔除
          <select
            value={tailTrim}
            onChange={(event) => setTailTrim(Number(event.target.value) as TailTrimPercent)}
            className="rounded border border-gray-600 bg-gray-900 px-2 py-1 text-xs text-gray-200 outline-none focus:border-violet-400 focus:ring-1 focus:ring-violet-400"
          >
            {TAIL_OPTIONS.map((value) => <option key={value} value={value}>{value}%</option>)}
          </select>
        </label>
      </div>

      <div className={`mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 ${cards.length === 5 ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
        {cards.map((card) => (
          <div key={card.label} className={`rounded-md border bg-gray-900/65 p-3 ${card.featured ? "border-cyan-700/60 sm:col-span-2 lg:col-span-1" : "border-gray-700"}`}>
            <p className="text-[11px] text-gray-500">{card.label}</p>
            <p className={`mt-1 font-mono text-base font-semibold ${card.tone}`}>
              {card.value}
              {card.gapPercent !== undefined && (
                <span className="ml-1 whitespace-nowrap text-[11px] font-normal text-gray-400">（较均值 {gapLabel(card.gapPercent)}）</span>
              )}
            </p>
            <p className="mt-1 text-[10px] text-gray-600">{card.note}</p>
          </div>
        ))}
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {bands.map((band) => (
          <div key={band.label} className="rounded-md border border-gray-700/80 bg-gray-900/40 px-3 py-2">
            <p className="text-[10px] text-gray-500">{band.label}</p>
            <p className="mt-1 font-mono text-sm text-gray-300">
              {derivedLabel(band.result.value, mode)}
              <span className="ml-1 whitespace-nowrap text-[10px] font-normal text-gray-500">（较均值 {gapLabel(band.result.gapPercent)}）</span>
            </p>
          </div>
        ))}
      </div>

      <aside className="mt-3 rounded bg-gray-900/50 px-3 py-2.5 text-[11px] text-gray-500 sm:px-4 sm:text-xs" aria-labelledby="analytics-methodology-title">
        <h4 id="analytics-methodology-title" className="mb-1 font-medium text-gray-400">🧾 数据口径：</h4>
        <ul className="grid gap-x-5 gap-y-0.5 leading-5 md:grid-cols-2" role="list">
          <li><span aria-hidden="true">🗓️</span> <span className="font-medium text-gray-400">{exactSelection ? "精确区间：" : "可见区间："}</span>{exactSelection ? `只使用图表精确选择的 ${timeZone} 时间桶，双腿保留对齐后的共同 K 线。` : "只使用图表当前选择的可见区间；有限区间以数据末端为锚点，双腿只保留时间戳对齐后的共同 K 线。"}</li>
          <li><span aria-hidden="true">📍</span> <span className="font-medium text-gray-400">当前值：</span>取最新一根可见共同 K 线的组合收盘值；价差＝腿1−腿2，比值＝腿1÷腿2，即原始 1:1 价格组合，不含回归或自定义配比。</li>
          <li><span aria-hidden="true">📊</span> <span className="font-medium text-gray-400">均值与 σ：</span>将可见组合收盘值排序，按“每侧剔除”比例从两端各剔除后计算算术均值和总体标准差。当前值始终取最新值，只有分布样本参与剔尾；±1σ、±2σ 均由剔尾后的均值与总体标准差得到。</li>
          <li><span aria-hidden="true">🧮</span> <span className="font-medium text-gray-400">较均值百分比：</span>（指标值 − 均值）÷ |均值| × 100%；均值为 0 或不可用时显示“--”。</li>
          {composition === "mixed" && (
            <li><span aria-hidden="true">💰</span> <span className="font-medium text-gray-400">资金费率：</span>只统计真实观测样本；Perp 在腿1时保持正号，在腿2时取负号，再对年化值做算术平均，不参与剔尾。</li>
          )}
          {composition === "perp-perp" && (
            <li><span aria-hidden="true">💰</span> <span className="font-medium text-gray-400">资金费率：</span>按可见 K 线的实际窗口 [最早开盘，最晚收盘) 累计两腿各自真实结算的 bucket rate，再按窗口时长年化；结果为“腿1 − 腿2”，两腿无需同一时间桶结算。卡片显示各腿实际结算样本数与对齐桶数；方向与价差或比值操作符无关。</li>
          )}
          <li className="md:col-span-2"><span aria-hidden="true">💹</span> <span className="font-medium text-gray-400">平均成交额：</span>每条腿分别对可见、对齐 K 线中的 quote turnover 做算术平均；缺失值不按 0，真实 0 参与。这是当前 K 线周期下平均每根 K 线成交额，不是统一折算的日均成交额。{turnoverSourceNote}</li>
          <li><span aria-hidden="true">🔢</span> <span className="font-medium text-gray-400">样本数：</span>卡片显示该指标实际参与计算的有效样本数；不同指标因缺失值或真实样本条件不同，样本数可能不一致。</li>
        </ul>
      </aside>
    </section>
  );
}

function OlsDiagnostics({ result, pairAnalysis, diagnosticsMetrics, olsModel, simpleReturnRegression, dailyVar, riskBeta, range, exactSelection, weights, timeZone, fitWindowMode, fitWindowStart, fitWindowEnd, fitWindowCount, fitWindowUnavailable }: {
  result: Props["result"];
  pairAnalysis: PairAnalysis | null | undefined;
  diagnosticsMetrics: Props["diagnosticsMetrics"];
  fitWindowMode: string;
  fitWindowStart: string | null;
  fitWindowEnd: string | null;
  fitWindowCount: number;
  fitWindowUnavailable: string | null;
  olsModel: StatResult<PairModelEstimate> | null | undefined;
  simpleReturnRegression: StatResult<SimpleReturnRegression> | null | undefined;
  dailyVar: DailyPairVaR | null | undefined;
  riskBeta: number | null | undefined;
  range: ArbitrageChartRange;
  exactSelection: ChartTimeSelection | null;
  weights: CombinationWeights;
  timeZone: ChartTimeZone;
}) {
  // Funding and turnover are market observations, not a second regression.
  const marketAnalytics = useMemo(() => isMixed(result)
    ? { kind: "mixed" as const, data: visibleDashboardAnalytics(result, range, 0, weights).dashboard }
    : { kind: "pair" as const, data: visiblePairDashboardAnalytics(result, range, 0, weights).dashboard }, [range, result, weights]);
  const { coreCards } = pairDiagnosticCards(pairAnalysis, result.interval, fitWindowCount);
  const { cards: liquidityCards } = marketCards(result, marketAnalytics, weights);
  // The OLS view always uses its own automatic full-preset fit, so the applied β
  // mode is always "auto" here and no separate custom-β entry is shown.
  const groupedCards = groupedDiagnosticCards({
    pairAnalysis, diagnosticsMetrics, olsModel, simpleReturnRegression, dailyVar,
    appliedBeta: null, appliedBetaMode: "auto", varScope: "full-preset",
  });

  return <section className="rounded-lg border border-violet-500/25 bg-gray-800 p-4" aria-labelledby="mixed-analytics-title">
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"><div><h3 id="mixed-analytics-title" className="text-sm font-semibold text-white">当前预设范围 · 配对诊断</h3>{exactSelection && <p className="mt-1 font-mono text-xs text-violet-200">可见区间 {timeZone}：{formatChartTimeSelection(exactSelection, timeZone)}</p>}<p className="mt-1 text-xs text-gray-500">模型拟合使用完整预设；当前偏离与 Z 取可见末点。</p></div><span className={`w-fit rounded-full border px-2 py-1 text-[11px] ${pairAnalysis ? "border-violet-400/40 bg-violet-400/10 text-violet-200" : "border-gray-700 bg-gray-900 text-gray-500"}`}>{pairAnalysis ? "统计结果已载入" : pairAnalysis === undefined ? "统计计算中" : "统计结果不可用"}</span></div>
    <ScopeStrip mode={fitWindowMode} start={fitWindowStart} end={fitWindowEnd} count={fitWindowCount} unavailable={fitWindowUnavailable} interval={result.interval} timeZone={timeZone} beta={riskBeta} />
    <GroupedDiagnosticCards cards={groupedCards} />
    <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">{coreCards.map((card) => <div key={card.label} className="rounded-md border border-gray-700 bg-gray-900/65 p-3"><p className="text-[11px] text-gray-400">{card.label}</p><p className={`mt-1 font-mono text-sm font-semibold ${card.tone}`}>{card.value}</p><p className="mt-1 text-[10px] leading-4 text-gray-400">{card.note}</p></div>)}</div>
    <div className="mt-3 border-t border-gray-700/70 pt-3"><h4 className="text-xs font-medium text-gray-300">资金费率与流动性</h4><div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">{liquidityCards.map((card) => <div key={card.label} className="rounded-md border border-gray-700/80 bg-gray-900/40 px-3 py-2"><p className="text-[10px] text-gray-500">{card.label}</p><p className="mt-1 font-mono text-sm text-gray-300">{card.value}</p><p className="mt-1 text-[10px] text-gray-600">{card.note}</p></div>)}</div></div>
    <DiagnosticMethodology />
  </section>;
}

function halfLifeDuration(ms: number): string {
  if (ms < 60_000) return ms < 1_000 ? "不足 1 秒" : `${Math.round(ms / 1_000)} 秒`;
  const minutes = Math.round(ms / 60_000);
  if (minutes >= 1440) return `${(minutes / 1440).toFixed(1)} 天`;
  if (minutes < 60) return `${minutes} 分钟`;
  const remainder = minutes % 60;
  return `${Math.floor(minutes / 60)} 小时${remainder ? ` ${remainder} 分钟` : ""}`;
}

function halfLifeCard(analysis: PairAnalysis | null | undefined, interval: string | undefined, passed: boolean | null, fitCount: number) {
  const label = "半衰期（Half-life）";
  const estimate = statValue(analysis?.halfLife);
  if (!estimate) {
    const reason = analysis?.halfLife?.reason;
    if (reason === "non-mean-reverting") {
      return { label, value: "不收敛", note: "当前模型未检测到均值回归", tone: "text-rose-300" };
    }
    if (reason === "zero-persistence") {
      return { label, value: "不足 1 根 K 线", note: "偏离无持续性，无法细分衰减时间", tone: "text-gray-400" };
    }
    const note = reason === "insufficient-transitions" || reason === "insufficient-points" || (!analysis && fitCount < 30)
      ? "样本不足，至少需要 29 组相邻残差"
      : reason === "degenerate-series" ? "残差变化不足，无法估计" : "拟合模型不可用";
    return { label, value: "--", note, tone: "text-gray-400" };
  }

  const bars = `${decimal(estimate.halfLifePeriods, 1)} 根 K 线`;
  const ms = estimate.halfLifeMs;
  const duration = ms !== null && Number.isFinite(ms) && ms > 0 ? halfLifeDuration(ms) : null;
  const status = passed === true ? "ADF 通过，均值回归参考"
    : passed === false ? "ADF 未通过，仅供参考"
      : analysis?.stationarity?.reason === "insufficient-level-points" ? "ADF 样本不足，仅供参考" : "ADF 不可用，仅供参考";
  const note = [duration && bars, interval && `${interval} 周期`, estimate.oscillatory && "振荡衰减", status].filter(Boolean).join(" · ");
  return { label, value: duration ?? bars, note, tone: passed === true ? "text-emerald-300" : "text-amber-300" };
}

function pairDiagnosticCards(pairAnalysis: PairAnalysis | null | undefined, interval: string | undefined, fitCount: number, appliedBetaMode: PairBetaMode = "auto") {
  const model = payload<{ kind?: string; alpha?: number; beta?: number }>(pairAnalysis?.model);
  const latest = pairAnalysis?.points.length ? pairAnalysis.points[pairAnalysis.points.length - 1] : null;
  const stationarityPassed = pickBoolean(pairAnalysis?.stationarity, ["stationary", "passes5Percent", "passed5Percent", "pass5Percent", "passed"]);
  const adf = pickNumber(pairAnalysis?.stationarity, ["adf", "adfStatistic", "statistic", "value"]);
  const remainingBtcBeta = pickNumber(pairAnalysis?.btcBeta, ["remainingBtcBeta", "residualBtcBeta", "beta", "value"]);
  const btcBetaRSquared = pickNumber(pairAnalysis?.btcBeta, ["rSquared", "r2", "rSquaredValue"]);
  // The residual note must name the β actually applied by the scenario, not the
  // log-price model kind: a min-variance/unit preset is also rebuilt as a
  // "custom" model on the fit window, and calling that "自定义" is inaccurate.
  const appliedBetaNote = appliedBetaMode === "custom" ? "（按自定义 β）"
    : appliedBetaMode === "min-variance" ? "（按最小方差配比 β）"
      : appliedBetaMode === "one" ? "（按 β=1）"
        : "";
  // The standalone OLS β and rolling-β dispersion now live in the shared grouped
  // card so the OLS view and pair-trade view present the same labels; only the
  // remaining per-view diagnostics stay here.
  const coreCards = [
    { label: "当前模型偏离", value: signedPercent(latest?.modelDeviationPercent ?? null), note: `可见末点${appliedBetaNote}`, tone: "text-violet-200" },
    { label: "当前 Rolling Z", value: decimal(latest?.zScore ?? null, 2), note: "可见末点 · 最近 60 根，至少 20 根连续 K 线", tone: "text-cyan-300" },
    { label: "ADF(0) 近似", value: stationarityPassed === null ? "--" : stationarityPassed ? "通过5%近似阈值" : "未通过5%近似阈值", note: adf === null ? "统计量不可用" : `ADF(0) ${decimal(adf, 3)}`, tone: stationarityPassed ? "text-emerald-300" : stationarityPassed === false ? "text-amber-300" : "text-gray-500" },
    halfLifeCard(pairAnalysis, interval, stationarityPassed, fitCount),
    { label: "剩余 BTC Beta", value: decimal(remainingBtcBeta, 4), note: `组合残余的 BTC 暴露 · R² ${decimal(btcBetaRSquared, 3)}`, tone: "text-rose-300" },
  ];
  return { coreCards, model };
}

/* ------------------------------------------------------------------ *
 * Shared grouped diagnostics (OLS and pair-trade)
 * ------------------------------------------------------------------ */

/** Historical VaR methodology, shared verbatim by both views. */
const VAR_METHOD_NOTE = "收益代理 = (r1 − β×r2)/1，以腿1名义本金为基准；UTC 日线收盘到收盘 · 不含费用/资金费率 · 历史分位数，不是最大亏损。";
/**
 * Both percentiles need at least this many completed UTC daily returns. Below it
 * the value is unavailable (`--`); at 250 the low-sample warning is dropped,
 * without implying that the tail estimate is necessarily reliable.
 */
const VAR_MIN_DAILY_SAMPLES = 100;
const VAR99_LOW_SAMPLE_CEILING = 250;

interface GroupedValue {
  label: string;
  value: string;
  guideHref?: string;
  sub?: string;
  /** Visible, in-card low-confidence warning (never hover-only). */
  warn?: string;
  tone: string;
}

interface GroupedCard {
  title: string;
  values: GroupedValue[];
  hint?: string;
}

function statValue<T>(stat: StatResult<T> | null | undefined): T | null {
  return stat && stat.available ? stat.value : null;
}

/** Reads the auto log-price OLS model, falling back only to a non-custom model. */
function autoOlsModel(pairAnalysis: PairAnalysis | null | undefined, olsModel: StatResult<PairModelEstimate> | null | undefined): PairModelEstimate | null {
  const supplied = statValue(olsModel);
  if (supplied) return supplied;
  const fallback = pairAnalysis?.model;
  return fallback && fallback.available && fallback.value && fallback.value.kind !== "custom" ? fallback.value : null;
}

function groupedDiagnosticCards({
  pairAnalysis,
  diagnosticsMetrics,
  olsModel,
  simpleReturnRegression,
  dailyVar,
  appliedBeta,
  appliedBetaMode,
  varScope = "full-preset",
}: {
  pairAnalysis: PairAnalysis | null | undefined;
  diagnosticsMetrics: Props["diagnosticsMetrics"];
  olsModel: StatResult<PairModelEstimate> | null | undefined;
  simpleReturnRegression: StatResult<SimpleReturnRegression> | null | undefined;
  dailyVar: DailyPairVaR | null | undefined;
  appliedBeta: number | null;
  appliedBetaMode: PairBetaMode;
  varScope?: "full-preset" | "fit-window";
}): GroupedCard[] {
  const autoModel = autoOlsModel(pairAnalysis, olsModel);
  const simpleModel = statValue(simpleReturnRegression);
  const betaDispersion = pickNumber(pairAnalysis?.hedgeStability, ["relativeDispersion", "betaRelativeDispersion", "coefficientOfVariation", "value"]);
  const intervalLimited = dailyVar?.var95.reason === "daily-interval-required" || dailyVar?.var99.reason === "daily-interval-required";
  const sampleCount = dailyVar?.sampleCount ?? 0;
  const var95Available = Boolean(dailyVar?.var95.available && dailyVar.var95.value !== null);
  const var99Available = Boolean(dailyVar?.var99.available && dailyVar.var99.value !== null);

  const varValues: GroupedValue[] = [
    {
      label: "VaR 95%（单日）",
      value: var95Available ? `${dailyVar!.var95.value!.toFixed(2)}%` : "--",
      warn: var95Available && sampleCount < VAR99_LOW_SAMPLE_CEILING ? "日收益样本较少，尾部估计不稳定，不代表未来最大亏损。" : undefined,
      tone: "text-violet-200",
    },
    ...(sampleCount >= VAR99_LOW_SAMPLE_CEILING ? [{
      label: "VaR 99%（单日）",
      value: var99Available ? `${dailyVar!.var99.value!.toFixed(2)}%` : "--",
      tone: "text-violet-200",
    }] : []),
    {
      label: "ES 95%（单日损失）",
      value: diagnosticsMetrics?.es95Percent == null ? "--" : `${diagnosticsMetrics.es95Percent.toFixed(2)}%`,
      sub: `尾部 ${diagnosticsMetrics?.tailCount ?? 0} 个日收益`,
      tone: "text-violet-200",
    },
  ];
  const varCard: GroupedCard = {
    title: "历史日线 VaR（占腿1名义本金 %）",
    values: varValues,
    hint: intervalLimited ? "仅支持日线；请切换到 1d。" : `${sampleCount} 个 UTC 日收益 · ${varScope === "fit-window" ? "拟合窗口" : "完整预设"}${sampleCount < VAR_MIN_DAILY_SAMPLES ? " · 样本不足" : sampleCount < VAR99_LOW_SAMPLE_CEILING ? " · VaR 99% 样本不足" : ""}`,
  };

  const betaValues: GroupedValue[] = [
    {
      label: "OLS β（对数价格 · 自动拟合）",
      value: decimal(autoModel?.beta ?? null, 6),
      sub: autoModel ? `${autoModel.count} 个拟合样本` : "自动拟合样本不足，未提供 OLS β",
      tone: "text-fuchsia-300",
    },
    {
      label: "滚动 β 相对离散度",
      guideHref: "/search/pair-guide#dispersion",
      // Always a percent: coefficientOfVariation (σ/|mean|) is a ratio, so 1.2 → 120%.
      value: betaDispersion === null ? "--" : `${(betaDispersion * 100).toFixed(2)}%`,
      sub: "越低表示对冲比例越稳定 · 拟合窗口",
      tone: "text-indigo-300",
    },
  ];
  // Distinguish an applied non-automatic β from the standalone OLS β so a custom
  // value is never mistaken for the fitted log-price slope.
  if (appliedBetaMode !== "auto" && appliedBeta !== null && Number.isFinite(appliedBeta)) {
    betaValues.push({
      label: `当前应用 β（${pairBetaModeLabel(appliedBetaMode)}）`,
      value: decimal(appliedBeta, 6),
      sub: appliedBetaMode === "custom" ? "手动输入；残差/ADF 按该 β 重建" : "情景按该来源 β 运行；OLS β 仍为自动拟合",
      tone: "text-amber-200",
    });
  }
  const betaCard: GroupedCard = {
    title: "OLS β 与滚动 β 离散度",
    values: betaValues,
  };

  const regressionCard: GroupedCard = {
    title: "拟合优度 R² 与收益率截距 α",
    values: [
      {
        label: "对数价格 OLS R²",
        value: decimal(autoModel?.rSquared ?? null, 3),
        sub: "ln(腿1)=α+β·ln(腿2) · 价格水平同步程度（水平回归）",
        tone: "text-cyan-200",
      },
      {
        label: "简单收益率回归 R²",
        value: decimal(simpleModel?.rSquared ?? null, 3),
        sub: `腿1 收益率对腿2 收益率 · 按所选 K 线周期的每根收益率（收益回归）${simpleModel ? ` · ${simpleModel.returnCount} 个收益率样本` : ""}`,
        tone: "text-emerald-200",
      },
      {
        label: "简单收益率拟合 β",
        value: decimal(simpleModel?.beta ?? null, 4),
        tone: "text-emerald-200",
      },
      {
        label: "简单收益率回归截距 α（每根 K 线）",
        value: signedPercent(simpleModel ? simpleModel.intercept * 100 : null, 6),
        sub: "腿2 收益率为 0 时，模型估计的腿1 收益率。使用收益率回归 β，不随交易配比变化。",
        tone: "text-emerald-200",
      },
    ],
  };

  const m = diagnosticsMetrics;
  const metric = (label: string, value: number | null | undefined, percent = true, digits = percent ? 2 : 4): GroupedValue => ({
    label, value: percent ? signedPercent(value ?? null, digits) : decimal(value ?? null, digits), tone: "text-cyan-200",
  });
  const extra: GroupedCard[] = [
    { title: "对冲有效性与价格漂移", values: [
      metric("对冲有效性（方差降低）", m?.hePercent),
      metric("价格漂移（每根 K 线）", m?.driftPercent, true, 6),
      metric("年化漂移（365 天简单折算）", m?.annualDriftPercent),
      metric("极端行情 · BTC 最差 10% 对冲有效性", m?.tailHePercent),
    ], hint: `收益样本 ${m?.returnCount ?? 0} · BTC 匹配 ${m?.btcCount ?? 0} · 尾部 ${m?.btcTailCount ?? 0}` },
    { title: "样本外与滚动稳定性", values: [
      metric("样本外对冲有效性", m?.oosHePercent),
      metric("训练期 β", m?.oosBeta, false),
      metric("滚动收益率 R²（60 根）", m?.rollingR2, false),
      metric("滚动价格 OLS β（60 点）", m?.rollingBeta, false),
      metric("滚动 β 相对全窗口变化", m?.betaShiftPercent),
    ], hint: `训练价格 ${m?.trainCount ?? 0} · 验证收益 ${m?.validationCount ?? 0}；按时间 70/30 分割，β 在训练期确定。${appliedBetaMode === "one" || appliedBetaMode === "custom" ? "固定或手选 β 若依据全样本选择，则验证并非独立。" : ""}` },
  ];
  return [varCard, betaCard, regressionCard, ...extra];
}

function GroupedDiagnosticCards({ cards }: { cards: GroupedCard[] }) {
  return (
    <div className={`mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 ${cards.length === 4 ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
      {cards.map((card) => (
        <div key={card.title} className="rounded-md border border-gray-700 bg-gray-900/65 p-3">
          <p className="text-[11px] font-medium text-gray-400">{card.title}</p>
          <dl className="mt-2 space-y-1.5">
            {card.values.map((entry) => (
              <div key={entry.label}>
                <dt className="flex flex-wrap items-center gap-x-2 text-[10px] text-gray-500">{entry.label}{entry.guideHref && <Link href={entry.guideHref} target="_blank" rel="noopener noreferrer" className="rounded text-violet-300 hover:text-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400" aria-label={`${entry.label}说明（新标签页打开）`}>说明 ↗<span className="sr-only">（新标签页打开）</span></Link>}</dt>
                <dd>
                  <span className={`font-mono text-sm font-semibold ${entry.tone}`}>{entry.value}</span>
                  {entry.warn && (
                    <span className="ml-1 inline-flex items-center rounded-sm border border-amber-500/50 bg-amber-500/10 px-1 text-[10px] font-medium text-amber-200" role="note">
                      低样本参考
                    </span>
                  )}
                  {entry.warn && <span className="mt-0.5 block text-[10px] leading-4 text-amber-300/90">{entry.warn}</span>}
                  {entry.sub && <span className="mt-0.5 block text-[10px] leading-4 text-gray-600">{entry.sub}</span>}
                </dd>
              </div>
            ))}
          </dl>
          {card.hint && <p className="mt-2 border-t border-gray-700/60 pt-1.5 text-[10px] leading-4 text-gray-500">{card.hint}</p>}
        </div>
      ))}
    </div>
  );
}

function ScopeStrip({ mode, start, end, count, unavailable, interval, timeZone, beta }: { mode: string; start: string | null; end: string | null; count: number; unavailable: string | null; interval: string | undefined; timeZone: ChartTimeZone; beta: number | null | undefined }) {
  const modeLabel: Record<string, string> = { all: "全部", "7d": "近 7 天", "30d": "近 30 天", "90d": "近 90 天", custom: "自定义" };
  return <div aria-label="诊断范围" className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-violet-400/20 bg-violet-950/20 px-3 py-2 text-[11px] text-violet-200">
    <span className="font-semibold">已收盘 K 线 · {modeLabel[mode] ?? "未指定"}</span><span>周期 {interval ?? "--"}</span><span className="font-mono">{timeZone}：{start ?? "--"} → {end ?? "--"}</span><span>{count} 个匹配价格</span><span>应用 β {decimal(beta ?? null, 4)}</span><span className="text-gray-400">每期重设 1:β · 腿1名义本金</span><span className="text-gray-400">拟合不随缩放变化</span>
    {unavailable && <span className="w-full text-amber-300" role="status">{unavailable}</span>}
  </div>;
}

const ROUND_TRIP_COST_PERCENT = 0.1;

function DiagnosticMethodology({ pairTrade = false }: { pairTrade?: boolean }) {
  return <details className="mt-3 rounded border border-violet-500/20 bg-gray-900/50 px-3 py-2 text-xs leading-5 text-gray-400">
    <summary className="cursor-pointer text-violet-200">口径说明{pairTrade ? " · 样本内情景，非回测" : ""}</summary>
    <p>对冲有效性 = [1 − 方差(r1 − 应用 β×r2) / 方差(r1)] × 100%，至少 30 个收益；价格漂移为每根组合收益均值，年化按 365 天简单折算。应用 β 用于风险与交易，自动对数价格 OLS β 和收益率拟合 β 分别展示，不一定相同。</p>
    <p>按时间 70/30 划分，训练 β 冻结后验证；至少 30 个训练收益及 20 个测试收益。固定或手选 β 若依据全样本选择，验证并非独立。滚动收益率 R² 使用最近 60 个连续收益，滚动价格 β 使用最近 60 个连续价格；当前 Z 最多 60 点、至少 20 点。极端行情选匹配 BTC 最差 10% 收益，至少 10 个尾部样本。</p>
    <p>{VAR_METHOD_NOTE} VaR 95% 和 ES 95% 至少 100 个日收益，VaR 99% 至少 250 个；ES 是最差 5% 日收益的平均损失。波动率为样本标准差，按 K 线周期及 365 天年化。历史估计不代表未来最大亏损。</p>
    <p>半衰期是 AR(1) 模型估计的偏离幅度衰减一半所需时间，不是预计平仓时间。ADF(0) 未通过或不可用时，估计值仅供参考。拟合可能包含前视信息；固定数量持仓与每期重设的风险代理不同。</p>
    {pairTrade && <p>成本回收期按双腿往返总成本为腿1入场本金的 {ROUND_TRIP_COST_PERCENT}% 估算。价格 PnL 曲线不含资金费率、手续费与滑点。币本位固定美元面值合约按面值与费率计算资金收益；代理价格标记为估算。历史年化不是未来收益预测。</p>}
  </details>;
}

export function holdingPaybackLabel(holding: PairHoldingMetrics | null | undefined): string {
  if (!holding || holding.coveredDays === 0) return "--";
  const mean = holding.meanDailyFundingPercent;
  if (mean === null || !Number.isFinite(mean)) return "--";
  if (mean <= 0) return "无法回收";
  const days = fundingPaybackDays(mean, ROUND_TRIP_COST_PERCENT);
  return days === null ? "--" : `${days.toFixed(2)} 天`;
}

function HoldingSummary({ holding }: { holding: PairHoldingMetrics | null | undefined }) {
  const hasCoverage = (holding?.coveredDays ?? 0) > 0;
  const percent = (value: number | null | undefined, digits = 2) => value == null ? "--" : `${value.toFixed(digits)}%`;
  const items = [
    ["价格最大回撤", percent(holding?.priceMddPercent)],
    ["含资金最大回撤", percent(holding?.combinedMddPercent)],
    ["资金正收益日占比", percent(hasCoverage ? holding?.positiveDayPercent : null)],
    ["日均资金收益", percent(hasCoverage ? holding?.meanDailyFundingPercent : null, 6)],
    ["日资金收益中位数", percent(hasCoverage ? holding?.medianDailyFundingPercent : null, 6)],
    ["最长连续负资金收益天数", hasCoverage && holding?.longestNegativeDays != null ? `${holding.longestNegativeDays} 天` : "--"],
    ["有效 β", decimal(holding?.effectiveBeta ?? null, 4)],
    ["成本回收期", holdingPaybackLabel(holding)],
  ];
  return <section className="mt-3 rounded-md border border-cyan-500/20 bg-gray-900/45 p-3" aria-label="持仓表现">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h4 className="text-xs font-semibold text-cyan-200">持仓表现 · 入场至可见末点</h4><span className="text-[11px] text-gray-400">固定数量 · 腿1入场本金为基准 · 费用前</span></div>
    <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">{items.map(([label, value]) => <div key={label}><p className="text-[10px] text-gray-400">{label}</p><p className="mt-1 font-mono text-sm text-gray-100">{value}</p></div>)}</div>
    <p className="mt-2 text-[11px] text-gray-400">完整 UTC 持仓日覆盖 {holding?.coveredDays ?? 0}/{holding?.totalDays ?? 0}；每个非现货腿均需有结算，缺失不按零计算。</p>
    {holding && holding.coveredDays < holding.totalDays && <p className="mt-1 text-[11px] text-amber-300" role="status">资金数据覆盖不完整，日度结果仅基于有覆盖的日期。</p>}
    <p className="mt-1 text-[11px] text-gray-400">回撤按各 K 线收盘价（含最新可见末点）相对峰值计算，不含盘中波动；含资金回撤合计两腿价格及净资金收益，均以腿1入场本金为分母。</p>
  </section>;
}

function marketCards(result: Props["result"], marketAnalytics: { kind: "mixed"; data: ReturnType<typeof visibleDashboardAnalytics>["dashboard"] } | { kind: "pair"; data: ReturnType<typeof visiblePairDashboardAnalytics>["dashboard"] }, weights: CombinationWeights, fundingUnavailable = false) {
  const leg1 = legLabel(result, 1); const leg2 = legLabel(result, 2);
  const beta = weights.first > 0 ? weights.second / weights.first : Number.NaN;
  const ratio = Number.isFinite(beta) ? `1:${decimal(beta, 4)}` : "1:β";
  const weightedFundingNote = marketAnalytics.kind === "mixed"
    ? `按 Perp 所在腿的 ${ratio} 名义权重缩放观测费率；未按多空方向调整。它是历史资金费率指标，不代表交易 PnL，也不是固定数量仓位的精确 carry。`
    : isLegacy(result)
      ? `按 ${ratio} 口径计算腿1费率 − β×腿2费率并年化；这是历史费率指标，不代表交易 PnL，也不是固定数量仓位的精确 carry。`
      : "现货组合没有资金费率。";
  const rawTurnoverNote = "原始市场成交额观测，未按 β 加权。";
  const cards = marketAnalytics.kind === "mixed"
    ? [
        { label: "1:β 加权历史资金费率指标", value: fundingUnavailable ? "--" : signedPercent(marketAnalytics.data.fundingAnnualized.mean === null ? null : marketAnalytics.data.fundingAnnualized.mean * 100), note: fundingUnavailable ? "配对交易情景不可用或 β 无效；不显示加权费率。" : `${marketAnalytics.data.fundingAnnualized.count} 个可用样本 · ${weightedFundingNote}` },
        { label: "平均 Perp 成交额", value: compact(marketAnalytics.data.perpTurnover.mean), note: `${marketAnalytics.data.perpTurnover.count} 个样本 · ${rawTurnoverNote}` },
        { label: "平均 Spot 成交额", value: compact(marketAnalytics.data.spotTurnover.mean), note: `${marketAnalytics.data.spotTurnover.count} 个样本 · ${rawTurnoverNote}` },
      ]
    : [
        ...(marketAnalytics.data.fundingAnnualized ? [{ label: "1:β 加权历史资金费率指标", value: fundingUnavailable ? "--" : signedPercent(marketAnalytics.data.fundingAnnualized.mean === null ? null : marketAnalytics.data.fundingAnnualized.mean * 100), note: fundingUnavailable ? "配对交易情景不可用或 β 无效；不显示加权费率。" : `${marketAnalytics.data.fundingAnnualized.count} 个可用样本 · ${weightedFundingNote}` }] : []),
        { label: "腿1平均成交额", value: compact(marketAnalytics.data.leg1Turnover.mean), note: `${leg1} · ${marketAnalytics.data.leg1Turnover.count} 个样本 · ${rawTurnoverNote}` },
        { label: "腿2平均成交额", value: compact(marketAnalytics.data.leg2Turnover.mean), note: `${leg2} · ${marketAnalytics.data.leg2Turnover.count} 个样本 · ${rawTurnoverNote}` },
      ];
  return { cards, leg1, leg2 };
}

interface ScenarioCard {
  key: string;
  label: string;
  content: ReactNode;
}

function returnTone(value: number | null): string {
  if (value === null) return "text-gray-500";
  if (value > 0) return "text-emerald-300";
  if (value < 0) return "text-red-300";
  return "text-gray-200";
}

/**
 * USDT amount of a percentage return on one leg's *own* entry notional.
 *
 * The percentage is already expressed against that leg's notional, so this is a
 * plain scaling: never multiply by β again. leg2 already carries β inside
 * `secondNotionalUsd = β × firstNotionalUsd`.
 *
 * Returns null (rendered as `--`) for an unknown/non-finite percentage, an
 * unusable notional, or a product that overflows to a non-finite value. Exact
 * zero stays 0 and renders as `$0.00`, never as a missing amount.
 */
export function legAmountUsd(percent: number | null, notionalUsd: number | null): number | null {
  if (percent === null || !Number.isFinite(percent)) return null;
  if (notionalUsd === null || !Number.isFinite(notionalUsd) || notionalUsd <= 0) return null;
  const amount = (percent / 100) * notionalUsd;
  return Number.isFinite(amount) ? amount : null;
}

/** The three amounts of one leg card, all from the same unrounded percentages. */
export function legReturnAmountsUsd(
  legReturn: PairLegReturn | null,
  notionalUsd: number | null,
): { price: number | null; funding: number | null; total: number | null } {
  return {
    price: legAmountUsd(legReturn?.priceReturnPercent ?? null, notionalUsd),
    funding: legAmountUsd(legReturn?.fundingReturnPercent ?? null, notionalUsd),
    total: legAmountUsd(legReturn?.totalReturnPercent ?? null, notionalUsd),
  };
}

/**
 * Signed USDT label: unknown stays `--`, exact zero is plain `$0.00`, and a
 * value that rounds to zero must not surface as `-$0.00`.
 */
export function signedUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "--";
  // Round the magnitude and re-apply the sign, so ±0.005 round away from zero
  // symmetrically instead of `Math.round(-0.5) === -0` swallowing the minus.
  const magnitude = Math.round(Math.abs(value) * 100) / 100;
  if (!Number.isFinite(magnitude)) return "--";
  if (magnitude === 0) return "$0.00";
  const digits = magnitude.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value < 0 ? "-" : "+"}$${digits}`;
}

/** A leg's own entry notional, for the card's verification line. */
function notionalLabel(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value <= 0) return "本金不可用";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * The combined card states every return against this fixed reference, not the
 * β-weighted total notional: the user asked for a 10,000 USDT basis so the three
 * combined percentages stay comparable across scenarios.
 */
export const COMBINED_PNL_BASIS_USD = 10_000;

/** A proxied settlement price makes the funding figure an estimate. */
export function isProxiedFundingBasis(basis: PairLegReturn["fundingPriceBasis"]): boolean {
  return basis === "candle-proxy" || basis === "mixed" || basis === "bucket-candle";
}

function percentOfBasis(amountUsd: number | null, basisUsd: number): number | null {
  if (amountUsd === null || !Number.isFinite(amountUsd)) return null;
  if (!Number.isFinite(basisUsd) || basisUsd <= 0) return null;
  const percent = (amountUsd / basisUsd) * 100;
  return Number.isFinite(percent) ? percent : null;
}

/**
 * One leg's annualized funding weight when the combined card restates it on the
 * fixed basis: `annualPercent × notional / basis`.
 *
 * The percentage is already per-unit of this leg's own notional, so this is a
 * plain notional weight — leg2's notional already contains β. Values are guarded
 * at every step so an unusable notional or an overflowing weight is unknown,
 * never a fabricated number.
 */
export function combinedAnnualizedContribution(
  annualizedPercent: number | null,
  notionalUsd: number | null,
  basisUsd: number = COMBINED_PNL_BASIS_USD,
): number | null {
  if (annualizedPercent === null || !Number.isFinite(annualizedPercent)) return null;
  if (notionalUsd === null || !Number.isFinite(notionalUsd) || notionalUsd <= 0) return null;
  if (!Number.isFinite(basisUsd) || basisUsd <= 0) return null;
  const weight = notionalUsd / basisUsd;
  if (!Number.isFinite(weight)) return null;
  const contribution = annualizedPercent * weight;
  return Number.isFinite(contribution) ? contribution : null;
}

export interface CombinedReturnAmounts {
  priceUsd: number | null;
  fundingUsd: number | null;
  totalUsd: number | null;
  pricePercent: number | null;
  fundingPercent: number | null;
  totalPercent: number | null;
  /**
   * Combined annualized funding on the fixed basis:
   * `annual1 × N1/basis + annual2 × N2/basis`, i.e. the two legs' annualized
   * funding amounts added and expressed against the same 10,000 reference.
   */
  annualizedPercent: number | null;
  /** At least one leg priced its funding with a candle proxy, so funding is an estimate. */
  fundingEstimated: boolean;
  /** A leg's funding amount was unknown, so funding and total stay blank. */
  fundingUnavailable: boolean;
  basisUsd: number;
}

/**
 * The combined card's three amounts.
 *
 * `priceUsd` is the canonical price-only PnL of the latest viewport candle, so
 * the card's price row is the same number the price PnL curve plots. Funding is
 * the *sum of both legs' actual amounts* (each already scaled by its own notional,
 * so β is inside leg2's figure). The combined percentages divide by the fixed
 * `COMBINED_PNL_BASIS_USD`, never by the summed notionals and never by adding the
 * two legs' percentages. Unknown stays unknown: a null leg funding is not zero.
 */
export function combinedReturnAmounts({
  priceUsd,
  firstLeg,
  firstNotionalUsd,
  secondLeg,
  secondNotionalUsd,
  basisUsd = COMBINED_PNL_BASIS_USD,
}: {
  priceUsd: number | null;
  firstLeg: PairLegReturn | null;
  firstNotionalUsd: number | null;
  secondLeg: PairLegReturn | null;
  secondNotionalUsd: number | null;
  basisUsd?: number;
}): CombinedReturnAmounts {
  const price = priceUsd !== null && Number.isFinite(priceUsd) ? priceUsd : null;
  const firstFunding = legReturnAmountsUsd(firstLeg, firstNotionalUsd).funding;
  const secondFunding = legReturnAmountsUsd(secondLeg, secondNotionalUsd).funding;
  // Both legs must contribute a known, finite amount; a null is "unknown", not 0.
  const fundingKnown = firstFunding !== null && secondFunding !== null;
  const funding = fundingKnown && Number.isFinite(firstFunding + secondFunding)
    ? firstFunding + secondFunding
    : null;
  const total = price !== null && funding !== null && Number.isFinite(price + funding)
    ? price + funding
    : null;
  // Both legs must state a usable annualized rate and notional; a missing one is
  // unknown, not zero (a spot leg's 0, by contrast, is a real zero).
  const firstAnnualized = combinedAnnualizedContribution(
    firstLeg?.fundingAnnualizedPercent ?? null, firstNotionalUsd, basisUsd,
  );
  const secondAnnualized = combinedAnnualizedContribution(
    secondLeg?.fundingAnnualizedPercent ?? null, secondNotionalUsd, basisUsd,
  );
  const annualized = firstAnnualized !== null && secondAnnualized !== null
    && Number.isFinite(firstAnnualized + secondAnnualized)
    ? firstAnnualized + secondAnnualized
    : null;
  return {
    priceUsd: price,
    fundingUsd: funding,
    totalUsd: total,
    pricePercent: percentOfBasis(price, basisUsd),
    fundingPercent: percentOfBasis(funding, basisUsd),
    totalPercent: percentOfBasis(total, basisUsd),
    annualizedPercent: annualized,
    fundingEstimated: isProxiedFundingBasis(firstLeg?.fundingPriceBasis ?? null)
      || isProxiedFundingBasis(secondLeg?.fundingPriceBasis ?? null),
    fundingUnavailable: price !== null && !fundingKnown,
    basisUsd,
  };
}

/**
 * One compact three-column row of `price + funding = total`, each column showing
 * a percentage with its USDT amount underneath. Shared by the per-leg cards and
 * the combined card so both read identically.
 */
function ReturnTriplet({ rows, estimate }: {
  rows: {
    price: { percent: number | null; usd: number | null };
    funding: { percent: number | null; usd: number | null };
    total: { percent: number | null; usd: number | null };
  };
  /** Marks the funding and total columns as estimates (proxied settlement price). */
  estimate: boolean;
}) {
  const percentBadge = (value: number | null) => estimate && value !== null
    ? <span data-estimate="percent" className="ml-0.5 align-top text-[10px] font-normal text-amber-300">估算</span>
    : null;
  const amountBadge = (value: number | null) => estimate && value !== null
    ? <span data-estimate="amount" className="ml-0.5 align-top text-[9px] font-normal text-amber-300">估算</span>
    : null;
  const columns = [
    { key: "price", label: "价格收益", cell: rows.price, estimated: false },
    { key: "funding", label: "资金费率收益", cell: rows.funding, estimated: estimate },
    { key: "total", label: "总收益", cell: rows.total, estimated: estimate },
  ] as const;
  return (
    <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-x-1">
      {columns.map((column, index) => (
        <Fragment key={column.key}>
          {index === 1 && <span className="pt-4 text-[10px] text-gray-600">+</span>}
          {index === 2 && <span className="pt-4 text-[10px] text-gray-600">=</span>}
          <div>
            <p className="text-[10px] text-gray-500">{column.label}</p>
            <p className={`font-mono text-[13px] font-semibold ${returnTone(column.cell.percent)}`}>
              {signedPercent(column.cell.percent)}{column.estimated ? percentBadge(column.cell.percent) : null}
            </p>
            <p className={`font-mono text-[10px] leading-4 ${returnTone(column.cell.usd)}`} data-leg-amount={column.key}>
              {signedUsd(column.cell.usd)}{column.estimated ? amountBadge(column.cell.usd) : null}
            </p>
          </div>
        </Fragment>
      ))}
    </div>
  );
}

/**
 * One leg of the pair trade: price return, funding return and their sum, each
 * against that leg's own entry notional. Funding is
 * `Σ(rate × settlementPrice / entryPrice)`; the settlement price is the venue
 * mark when available, otherwise this leg's candle close for the containing
 * interval, which is only as precise as the chart interval.
 */
function legReturnCard(leg: 1 | 2, side: "多" | "空", market: string, legReturn: PairLegReturn | null, hasPostEntryCandle: boolean, notionalUsd: number | null): ScenarioCard {
  const price = legReturn?.priceReturnPercent ?? null;
  const funding = legReturn?.fundingReturnPercent ?? null;
  const total = legReturn?.totalReturnPercent ?? null;
  const annualized = legReturn?.fundingAnnualizedPercent ?? null;
  const isSpot = legReturn?.isSpot ?? false;
  const basis = legReturn?.fundingPriceBasis ?? null;
  // Amounts scale each percentage by this leg's own entry notional; leg2's
  // notional already holds β, so the β effect shows up exactly once.
  const amounts = legReturnAmountsUsd(legReturn, notionalUsd);
  // Only a proxied price makes the number an estimate; an all-mark price is exact
  // to the settlement data, so it carries no badge.
  const proxied = isProxiedFundingBasis(basis);
  // Only unreadable funding history is a funding-data warning. A missing price is
  // a different problem and is reported separately, never as "incomplete rates".
  const noFundingHistory = !isSpot && (legReturn?.fundingNote === "no-funding-data"
    || (legReturn?.fundingIncomplete ?? false));
  const priceMissing = legReturn?.priceMissing ?? false;
  const entryCloseUnknown = basis === null && legReturn?.fundingNote === "missing-entry-time";
  const basisNote = basis === "usd-face"
    ? "币本位固定美元面值：资金收益按面值 × 结算费率折算美元，无需结算价格；非真实账户现金流。"
    : basis === "settlement-mark"
    ? "按结算费率 × 结算 mark 价 / 入场价逐笔计，非真实账户现金流。"
    : basis === "candle-proxy"
      ? "结算 mark 价缺失，按该结算所在本腿 K 线收盘价代理，精度受当前 K 线周期限制。"
      : basis === "bucket-candle"
        ? "上游仅提供桶内合计费率，按该桶本腿 K 线收盘价代理，不是逐笔结算价。"
        : basis === "mixed"
          ? "部分结算用 mark 价、部分用本腿 K 线收盘代理，精度受当前 K 线周期限制。"
          : priceMissing
            ? "结算价格缺失，资金收益暂不计算。"
            : funding === null
              ? "资金收益暂不可计算。"
              : "入场后尚无结算，资金收益按 0 计。";
  const footNote = !hasPostEntryCandle
    ? "入场后尚无后续 K 线，暂无收益。"
    : isSpot
      ? "现货腿没有资金费率（按 0 计），价格收益即总收益。"
      : basisNote;
  return {
    key: `leg-${leg}-returns`,
    label: `腿${leg} 收益（${side}）`,
    content: <>
      <ReturnTriplet
        rows={{
          price: { percent: price, usd: amounts.price },
          funding: { percent: funding, usd: amounts.funding },
          total: { percent: total, usd: amounts.total },
        }}
        estimate={proxied}
      />
      <p className="mt-1 text-[10px] leading-4 text-gray-500">
        资金费率年化 {isSpot ? "--（现货腿无资金费率）" : signedPercent(annualized)}
        {!isSpot && annualized !== null && <span className="text-gray-600">（按持有时长折算，非未来收益预测）</span>}
      </p>
      <p className="mt-0.5 text-[10px] leading-4 text-gray-500">
        USDT 金额按本腿入场名义本金 {notionalLabel(notionalUsd)} 折算{leg === 2 ? "（已含 β）" : ""}，与上列百分比同源。
      </p>
      {noFundingHistory && (
        <p className="mt-0.5 text-[10px] leading-4 text-red-300" role="note">未读取到资金费率历史数据</p>
      )}
      {priceMissing && (
        <p className="mt-0.5 text-[10px] leading-4 text-red-300" role="note">缺少可用的价格（结算价或入场价），资金收益暂不计算（非资金费率历史缺失）</p>
      )}
      {entryCloseUnknown && (
        <p className="mt-0.5 text-[10px] leading-4 text-gray-600">入场 K 线的真实收盘时间未知，资金费率窗口无法开启。</p>
      )}
      <p className="mt-0.5 text-[10px] leading-4 text-gray-600">{market} · {footNote}</p>
    </>,
  };
}

/**
 * The combined card: the latest viewport candle's canonical price PnL plus both
 * legs' funding amounts. Percentages always use the fixed 10,000 USDT basis, so
 * they are never the sum of the two leg percentages.
 */
function combinedPnlCard(
  priceUsd: number | null,
  firstLeg: PairLegReturn | null,
  firstNotionalUsd: number | null,
  secondLeg: PairLegReturn | null,
  secondNotionalUsd: number | null,
  hasPostEntryCandle: boolean,
): ScenarioCard {
  const combined = combinedReturnAmounts({
    priceUsd: hasPostEntryCandle ? priceUsd : null,
    firstLeg: hasPostEntryCandle ? firstLeg : null,
    firstNotionalUsd,
    secondLeg: hasPostEntryCandle ? secondLeg : null,
    secondNotionalUsd,
  });
  // Annualized funding follows the per-leg line: an estimate badge only when the
  // rate it restates is proxied, and never on an unknown value.
  const annualizedPartial = combined.annualizedPercent !== null && combined.fundingEstimated
    ? <span data-estimate="annualized" className="text-gray-600">，估算</span>
    : null;
  return {
    key: "merged-pnl",
    label: "最新合并 PnL",
    content: <>
      <ReturnTriplet
        rows={{
          price: { percent: combined.pricePercent, usd: combined.priceUsd },
          funding: { percent: combined.fundingPercent, usd: combined.fundingUsd },
          total: { percent: combined.totalPercent, usd: combined.totalUsd },
        }}
        estimate={combined.fundingEstimated}
      />
      <p className="mt-1 text-[10px] leading-4 text-gray-500">
        资金费率年化 {signedPercent(combined.annualizedPercent)}
        {combined.annualizedPercent !== null && <span className="text-gray-600">（按持有时长折算，非未来收益预测{annualizedPartial}）</span>}
      </p>
      <p className="mt-0.5 text-[10px] leading-4 text-gray-500">
        以 {COMBINED_PNL_BASIS_USD.toLocaleString("en-US")} 报价币（当前界面 USDT）为基准折算百分比，资金年化按两腿本金加权到该基准；资金为两腿实际金额加总（腿2 已含 β）。
      </p>
      {combined.fundingUnavailable && (
        <p className="mt-0.5 text-[10px] leading-4 text-amber-300">资金收益暂无可用值，仅保留价格收益；单腿资金状态见上方卡片。</p>
      )}
      {!hasPostEntryCandle && (
        <p className="mt-0.5 text-[10px] leading-4 text-gray-600">入场后尚无后续 K 线，暂无收益。</p>
      )}
      <p className="mt-0.5 text-[10px] leading-4 text-gray-600">
        价格收益即价格 PnL 曲线末点，仍不含资金、手续费与滑点；曲线不因本卡列示资金而改变口径。
      </p>
    </>,
  };
}

function PairTradeDiagnostics({ result, sourceResult, asOfMs, inverseFundingLegs, pairAnalysis, diagnosticsMetrics, pairTrade, pairTradeReason, betaSource, olsModel, simpleReturnRegression, dailyVar, pairHistoricalVolatility, riskBeta, entryCustom, entryCloseTime, pairViewport, range, weights, timeZone, fitWindowMode, fitWindowStart, fitWindowEnd, fitWindowCount, fitWindowUnavailable, pairTradeLookahead }: {
  asOfMs?: number;
  result: Props["result"];
  /** Uncropped preset series used for per-leg entry-to-now returns. */
  sourceResult: Props["pairTradeSourceResult"];
  inverseFundingLegs: Props["inverseFundingLegs"];
  pairAnalysis: PairAnalysis | null | undefined;
  diagnosticsMetrics: Props["diagnosticsMetrics"];
  pairTrade: PairTradeSeries | null | undefined;
  pairTradeReason: string | null | undefined;
  betaSource: PairBetaMode;
  olsModel: StatResult<PairModelEstimate> | null | undefined;
  simpleReturnRegression: StatResult<SimpleReturnRegression> | null | undefined;
  dailyVar: DailyPairVaR | null | undefined;
  pairHistoricalVolatility: PairHistoricalVolatility | null | undefined;
  riskBeta: number | null | undefined;
  entryCustom: boolean;
  entryCloseTime: number | null;
  pairViewport: ChartTimeSelection | null;
  range: ArbitrageChartRange;
  weights: CombinationWeights;
  timeZone: ChartTimeZone;
  fitWindowMode: string;
  fitWindowStart: string | null;
  fitWindowEnd: string | null;
  fitWindowCount: number;
  fitWindowUnavailable: string | null;
  pairTradeLookahead: boolean;
}) {
  // Same zero-trim market-derived metrics as the OLS view. Funding is scaled by
  // the supplied 1:β notionals; turnover stays raw. Neither feeds the PnL curve.
  const marketAnalytics = useMemo(() => isMixed(result)
    ? { kind: "mixed" as const, data: visibleDashboardAnalytics(result, range, 0, weights).dashboard }
    : { kind: "pair" as const, data: visiblePairDashboardAnalytics(result, range, 0, weights).dashboard }, [range, result, weights]);
  const { coreCards, model } = pairDiagnosticCards(pairAnalysis, result.interval, fitWindowCount, betaSource);
  const pairTradeFundingUnavailable = pairTrade == null || !Number.isFinite(pairTrade.beta) || pairTrade.beta <= 0;
  const { cards: liquidityCards, leg1, leg2 } = marketCards(result, marketAnalytics, weights, pairTradeFundingUnavailable);
  const latest = pairTrade?.points.findLast((point) => (
    point.time > pairTrade.entryTime
    && (pairViewport === null || (point.time >= pairViewport.startTime && point.time <= pairViewport.endTime))
  )) ?? null;
  // The only latest candle we accept is a real, finite post-entry point. We pass
  // it explicitly and never hand `null` to the helper, so a "use the last
  // retained candle" fallback can never quietly substitute a full-preset price
  // for a viewport that has no post-entry point.
  const latestTime = latest !== null && Number.isFinite(latest.time) ? latest.time : null;
  const hasPostEntryCandle = latestTime !== null;
  const postEntryFunding = entryCloseTime === null
    ? null
    : postEntryPairFundingAnalytics(result, entryCloseTime, weights);
  const isSpotSpot = "kind" in result && result.composition === "spot-spot";
  const postEntryFundingValue = pairTradeFundingUnavailable || isSpotSpot || !postEntryFunding?.available
    ? "--"
    : annualizedFundingLabel(postEntryFunding.mean);
  const postEntryFundingReason = pairTradeFundingUnavailable
    ? "β 无效或配对交易情景不可用，不计算加权费率。"
    : isSpotSpot
      ? "现货-现货组合没有资金费率。"
      : entryCloseTime === null
        ? "当前预设范围内未找到入场 K 线。"
        : postEntryFunding?.available
          ? `仅统计视窗内入场后的 ${postEntryFunding.count} 个结算观测；覆盖起点 ${postEntryFunding.coverageStartTime === null ? "--" : formatChartDateTime(postEntryFunding.coverageStartTime, timeZone)}；统计窗口 ${postEntryFunding.windowStartTime === null ? "--" : formatChartDateTime(postEntryFunding.windowStartTime, timeZone)} → ${postEntryFunding.windowEndTime === null ? "--" : formatChartDateTime(postEntryFunding.windowEndTime, timeZone)}。这是年化费率差指标，不是收益、carry 或 PnL。`
          : postEntryFunding?.reason === "no-post-entry-window"
            ? "当前可视窗口内入场后没有后续时间区间。"
            : "当前可视窗口没有足够的真实资金费率观测。";
  const betaText = pairTrade ? decimal(pairTrade.beta, 6) : decimal(model?.beta ?? null, 6);
  // Per-leg entry-to-now returns come from the uncropped preset series so the
  // left edge of a zoomed viewport can never move the prices being compared.
  // `latestTime` is always a real viewport candle, never `null`, so the helper
  // cannot fall back to the full-preset last candle.
  const legReturns = pairTrade && latestTime !== null
    ? calculatePairLegReturns(sourceResult ?? result, pairTrade, latestTime, entryCloseTime, asOfMs, inverseFundingLegs)
    : null;
  const firstLegReturn = legReturns?.first ?? null;
  const secondLegReturn = legReturns?.second ?? null;
  // Canonical price-only PnL of the latest viewport candle: this is what the
  // price PnL curve plots, and the combined card reuses it verbatim.
  const mergedPnlUsd = latest?.pnlUsd ?? null;
  const scenarioCards: ScenarioCard[] = pairTrade ? [
    {
      key: "beta-legs",
      label: "β 与腿位（多/空）",
      content: <>
        <p className="mt-1 font-mono text-sm font-semibold text-fuchsia-300">β = {betaText}</p>
        <p className="mt-0.5 font-mono text-xs text-indigo-200">多 腿1 · 空 腿2</p>
        <p className="mt-1 text-[10px] leading-4 text-gray-600">来源：{pairBetaModeLabel(betaSource)}；腿1 = {leg1}；腿2 = {leg2}</p>
      </>,
    },
    {
      key: "notional",
      label: "USDT 名义本金",
      content: <>
        <p className="mt-1 font-mono text-sm font-semibold text-emerald-200">${pairTrade.firstNotionalUsd.toLocaleString("en-US")} / ${pairTrade.secondNotionalUsd.toLocaleString("en-US")}</p>
        <p className="mt-1 text-[10px] leading-4 text-gray-600">腿2 = β × 腿1（β={decimal(pairTrade.beta, 4)}），入场后数量固定</p>
      </>,
    },
    {
      key: "entry",
      label: "入场 K 线时间标记",
      content: <>
        <p className="mt-1 font-mono text-sm font-semibold text-cyan-200">{formatChartDateTime(pairTrade.entryTime, timeZone)}</p>
        <p className="mt-1 text-[10px] leading-4 text-gray-600">{entryCustom ? "自选 K 线" : "预设范围首根 K 线"}；时间戳标记开盘，入场价格取收盘：腿1 {decimal(pairTrade.entryFirstClose, 6)} · 腿2 {decimal(pairTrade.entrySecondClose, 6)}</p>
      </>,
    },
    legReturnCard(1, "多", leg1, firstLegReturn, hasPostEntryCandle, pairTrade.firstNotionalUsd),
    legReturnCard(2, "空", leg2, secondLegReturn, hasPostEntryCandle, pairTrade.secondNotionalUsd),
    combinedPnlCard(
      mergedPnlUsd,
      firstLegReturn,
      pairTrade.firstNotionalUsd,
      secondLegReturn,
      pairTrade.secondNotionalUsd,
      hasPostEntryCandle,
    ),
  ] : [];
  const groupedCards = groupedDiagnosticCards({
    pairAnalysis, diagnosticsMetrics, olsModel, simpleReturnRegression, dailyVar,
    appliedBeta: pairTrade?.beta ?? null,
    appliedBetaMode: betaSource,
    varScope: "fit-window",
  });
  const volatility = pairHistoricalVolatility?.annualizedPercent;
  const volatilityAvailable = Boolean(volatility?.available && volatility.value !== null && Number.isFinite(volatility.value));
  const volatilityReason = volatilityAvailable ? `${pairHistoricalVolatility?.sampleCount ?? 0} 个相邻有效收益样本 · 按 365 天年化` : volatility?.reason === "invalid-beta"
    ? "当前应用 β 无效，无法计算。"
    : volatility?.reason === "insufficient-returns"
      ? `有效相邻收益不足 2 个（当前 ${pairHistoricalVolatility?.sampleCount ?? 0} 个）。`
    : volatility?.reason === "invalid-interval" || volatility?.reason === "invalid-as-of"
      ? "K 线周期或时间范围无效，无法年化。"
      : volatility?.reason === "non-finite-volatility"
        ? "收益样本无法得到有限的波动率。"
      : volatility?.reason
          ? "历史波动率数据不可用。"
          : "未提供历史波动率数据。";
  const volatilityCard: GroupedCard = {
    title: "历史年化组合波动率（占腿1名义本金 %）",
    values: [{ label: "年化波动率（%）", value: volatilityAvailable ? `${volatility!.value!.toFixed(2)}%` : "--", tone: volatilityAvailable ? "text-cyan-200" : "text-gray-500", sub: volatilityReason }],
  };
  const pairGroupedCards = [...groupedCards, volatilityCard];

  return <section className="rounded-lg border border-violet-500/25 bg-gray-800 p-4" aria-labelledby="mixed-analytics-title">
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"><div><h3 id="mixed-analytics-title" className="text-sm font-semibold text-white">配对交易 · 诊断</h3><p className="mt-1 font-mono text-xs text-violet-200">可视范围：{pairViewport ? `${timeZone}：${formatChartTimeSelection(pairViewport, timeZone)}` : "当前预设全范围"}</p><p className="mt-1 text-xs text-gray-400">诊断固定于拟合窗口；当前偏离、Z 与持仓收益取可见末点。</p>{pairTradeLookahead && <p className="mt-1 text-xs text-amber-300" role="status">拟合结束晚于入场：情景含前视信息，不是回测。</p>}</div><span className={`w-fit rounded-full border px-2 py-1 text-[11px] ${pairTrade ? "border-violet-400/40 bg-violet-400/10 text-violet-200" : "border-amber-500/40 bg-amber-500/10 text-amber-200"}`}>{pairTrade ? "情景可用" : "情景不可用"}</span></div>
    <ScopeStrip mode={fitWindowMode} start={fitWindowStart} end={fitWindowEnd} count={fitWindowCount} unavailable={fitWindowUnavailable} interval={result.interval} timeZone={timeZone} beta={pairTrade?.beta ?? riskBeta} />
    {pairTrade ? (
      <div className="mt-4 overflow-x-auto pb-1">
        {/* Always 3 columns × 2 rows; on narrow screens the block scrolls sideways instead of squeezing. */}
        <div className="grid min-w-[760px] grid-cols-3 gap-2">{scenarioCards.map((card) => <div key={card.key} data-scenario-card={card.key} className="min-w-0 rounded-md border border-gray-700 bg-gray-900/65 p-3"><p className="text-[11px] leading-4 text-gray-500">{card.label}</p>{card.content}</div>)}</div>
      </div>
    ) : (
      <p className="mt-3 rounded border border-amber-500/20 bg-amber-950/20 px-3 py-2 text-xs text-amber-200" role="status">{pairTradeUnavailableReason(pairTradeReason)}</p>
    )}
    {pairTrade && <HoldingSummary holding={legReturns?.holding} />}
    <div className="mt-3 border-t border-gray-700/70 pt-3"><h4 className="text-xs font-medium text-gray-300">配对诊断</h4><GroupedDiagnosticCards cards={pairGroupedCards} /><div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">{coreCards.map((card) => <div key={card.label} className="rounded-md border border-gray-700/80 bg-gray-900/40 px-3 py-2"><p className="text-[10px] text-gray-400">{card.label}</p><p className={`mt-1 font-mono text-sm ${card.tone}`}>{card.value}</p><p className="mt-1 text-[10px] leading-4 text-gray-400">{card.note}</p></div>)}</div></div>
    <div className="mt-3 border-t border-gray-700/70 pt-3"><h4 className="text-xs font-medium text-gray-300">资金费率与流动性</h4><div className="mt-2 rounded-md border border-cyan-500/35 bg-cyan-950/20 p-3"><p className="text-xs font-semibold text-cyan-200">入场后 1:β 加权年化资金费率差</p><p className="mt-1 font-mono text-lg font-semibold text-cyan-100">{postEntryFundingValue}</p><p className="mt-1 text-[10px] leading-4 text-gray-400">{postEntryFundingReason}</p></div><div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">{liquidityCards.map((card) => <div key={card.label} className="rounded-md border border-gray-700/80 bg-gray-900/40 px-3 py-2"><p className="text-[10px] text-gray-500">{card.label.includes("历史资金费率") ? card.label.replace("历史", "视窗历史") : card.label}</p><p className="mt-1 font-mono text-sm text-gray-300">{card.value}</p><p className="mt-1 text-[10px] text-gray-600">当前可视窗口历史统计。{card.note}</p></div>)}</div></div>
    <DiagnosticMethodology pairTrade />
    <div className="mt-3 border-t border-gray-700/70 pt-3">
      <Link href="/search/pair-guide" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-md border border-violet-400/30 bg-violet-400/10 px-3 py-2 text-xs font-medium text-violet-200 transition-colors hover:border-violet-300/60 hover:bg-violet-400/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
        配对套利说明书 <span aria-hidden="true">↗</span><span className="font-normal text-violet-300/80">（新标签页打开）</span>
      </Link>
    </div>
  </section>;
}

export default function MixedAnalyticsDashboard({ result, asOfMs, pairAnalysis, diagnosticsMetrics = null, pairTrade = null, pairTradeReason = null, pairTradeBetaSource = "auto", olsModel = null, simpleReturnRegression = null, dailyVar = null, pairHistoricalVolatility = null, riskBeta = null, pairTradeEntryCustom = false, pairTradeEntryCloseTime = null, pairViewport = null, pairTradeSourceResult = null, inverseFundingLegs, fitWindowMode = "all", fitWindowStart = null, fitWindowEnd = null, fitWindowCount = 0, fitWindowUnavailable = null, pairTradeLookahead = false, view, range, initialTailTrim = 1, exactSelection = null, weights = DEFAULT_WEIGHTS, timeZone }: Props) {
  if (view === "pair-trade") {
    return <PairTradeDiagnostics result={result} asOfMs={asOfMs} sourceResult={pairTradeSourceResult} inverseFundingLegs={inverseFundingLegs} pairAnalysis={pairAnalysis} diagnosticsMetrics={diagnosticsMetrics} pairTrade={pairTrade} pairTradeReason={pairTradeReason} betaSource={pairTradeBetaSource} olsModel={olsModel} simpleReturnRegression={simpleReturnRegression} dailyVar={dailyVar} pairHistoricalVolatility={pairHistoricalVolatility} riskBeta={riskBeta} entryCustom={pairTradeEntryCustom} entryCloseTime={pairTradeEntryCloseTime} pairViewport={pairViewport} range={range} weights={weights} timeZone={timeZone} fitWindowMode={fitWindowMode} fitWindowStart={fitWindowStart} fitWindowEnd={fitWindowEnd} fitWindowCount={fitWindowCount} fitWindowUnavailable={fitWindowUnavailable} pairTradeLookahead={pairTradeLookahead} />;
  }
  if (view === "ols") {
    return <OlsDiagnostics result={result} pairAnalysis={pairAnalysis} diagnosticsMetrics={diagnosticsMetrics} fitWindowMode={fitWindowMode} fitWindowStart={fitWindowStart} fitWindowEnd={fitWindowEnd} fitWindowCount={fitWindowCount} fitWindowUnavailable={fitWindowUnavailable} olsModel={olsModel} simpleReturnRegression={simpleReturnRegression} dailyVar={dailyVar} riskBeta={riskBeta} range={range} exactSelection={exactSelection} weights={weights} timeZone={timeZone} />;
  }
  return <PlainDashboard result={result} range={range} initialTailTrim={initialTailTrim} exactSelection={exactSelection} weights={weights} timeZone={timeZone} />;
}
