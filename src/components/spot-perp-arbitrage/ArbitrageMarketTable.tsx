"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { formatChartDateTime, type ChartTimeZone } from "@/lib/chart-timezone";
import { getVariationalReferenceQuote, getVariationalReferenceImpact } from "@/lib/adapters/variational-quotes";
import type { VariationalSwapFunding } from "@/lib/adapters/variational-types";
import VariationalSnapshot, { SwapCalendarLabel } from "./VariationalSnapshot";
import VariationalHistory from "./VariationalHistory";
import { TapeAverageCell, useOmniTape, type TapeRow } from "./OmniTapeReferences";
import type { ImpactSpreadDetailResult } from "@/lib/impact-price";
import type { ArbitrageTableRow } from "@/lib/spot-perp-arbitrage";
import { formatAnnualizedRate, formatPrice, formatVolume } from "@/lib/types";

type SpreadMode = "top" | "impact";
type PremiumIndexMode = "adaptive" | "manual";
export type SortField =
  | "exchange"
  | "pair"
  | "midpoint"
  | "indexPrice"
  | "change24h"
  | "premium"
  | "premiumIndex"
  | "predictedFundingRate"
  | "quoteTurnover24h"
  | "openInterestNotional"
  | "historicalVolatility"
  | "spread"
  | "latestSettlementRate"
  | "averageFundingRate2d"
  | "averageFundingRate7d"
  | "averageFundingRate30d";
export type ImpactPriceSort = "askPrice" | "bidPrice";
export interface TableSort {
  field: SortField;
  descending: boolean;
}

interface Props {
  rows: ArbitrageTableRow[];
  selectedLeg1Id: string | null;
  selectedLeg2Id: string | null;
  comboMode: boolean;
  detailLoading: ReadonlySet<string>;
  detailErrors: ReadonlySet<string>;
  impactLoading: ReadonlySet<string>;
  impactErrors: ReadonlySet<string>;
  impactResults: ReadonlyMap<string, ImpactSpreadDetailResult>;
  spreadMode: SpreadMode;
  onSpreadModeChange: (mode: SpreadMode) => void;
  impactNotional: number;
  impactNotionalPresets: readonly number[];
  customNotional: string;
  editingCustomNotional: boolean;
  onPresetChange: (value: string) => void;
  onCustomNotionalChange: (value: string) => void;
  onApplyCustomNotional: () => void;
  premiumIndexNotional: number;
  premiumIndexNotionalPresets: readonly number[];
  premiumIndexCustomNotional: string;
  editingPremiumIndexCustom: boolean;
  onPremiumIndexPresetChange: (value: string) => void;
  onPremiumIndexCustomNotionalChange: (value: string) => void;
  onApplyPremiumIndexCustomNotional: () => void;
  premiumIndexMode: PremiumIndexMode;
  onPremiumIndexModeChange: (mode: PremiumIndexMode) => void;
  premiumIndexLoading: ReadonlySet<string>;
  premiumIndexErrors: ReadonlySet<string>;
  strategyOpen: boolean;
  onStrategyToggle: () => void;
  strategyExcludedMarketIds: ReadonlySet<string>;
  onStrategyMarketToggle: (id: string, included: boolean) => void;
  onStrategySelectAll: () => void;
  onStrategyDeselectAll: () => void;
  onSelect: (row: ArbitrageTableRow) => void;
  timeZone?: ChartTimeZone;
}

const EXCHANGE_DOT_COLORS: Record<string, string> = {
  Hyperliquid: "bg-blue-400",
  "Gate.io": "bg-cyan-400",
  Binance: "bg-yellow-400",
  Lighter: "bg-purple-400",
  OKX: "bg-emerald-400",
  Bitget: "bg-teal-400",
  Bybit: "bg-orange-400",
  Kraken: "bg-violet-400",
  Aster: "bg-rose-400",
  "Variational Omni": "bg-lime-400",
};

function formatSignedPercent(value: number, digits = 2): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(digits)}%`;
}

/** Green for positive funding rates, red for negative, gray at zero (matches the perp search page). */
function rateSignClass(value: number): string {
  return value > 0 ? "text-green-400" : value < 0 ? "text-red-400" : "text-gray-400";
}

function fundingIntervalLabel(row: ArbitrageTableRow): string {
  if (row.market.kind === "spot") return "--";

  const seconds = row.market.kind === "perp" ? row.market.source.fundingInterval : Number.NaN;
  if (!Number.isFinite(seconds) || seconds <= 0) return "--";
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

export function annualizedFundingValue(row: ArbitrageTableRow, value: number, average = false): number | null {
  if (row.market.kind === "spot" || !Number.isFinite(value)) return null;
  if (row.exchange === "Lighter") {
    return average
      ? value * 24 * 365
      : (value / 8) * 24 * 365 * 100;
  }
  const seconds = row.market.source.fundingInterval;
  return Number.isFinite(seconds) && seconds > 0
    ? value * ((24 * 3600) / seconds) * 365 * 100
    : null;
}

function annualizedLabel(row: ArbitrageTableRow, value: number, average = false): string {
  const annualized = annualizedFundingValue(row, value, average);
  if (annualized === null) return "--";
  if (row.exchange === "Lighter") {
    const digits = Math.abs(annualized) >= 100 ? 1 : Math.abs(annualized) >= 10 ? 2 : 3;
    return formatSignedPercent(annualized, digits);
  }
  return formatAnnualizedRate(value, row.market.kind === "perp" ? row.market.source.fundingInterval : 28800);
}

/** Omni's published next annualized rate avoids rounding drift in its interval rate. */
export function predictedAnnualizedValue(row: ArbitrageTableRow, value: number): number | null {
  const data = row.market.kind === "perp" ? row.market.source.variational : undefined;
  const official = data?.contractType === "perpetual" ? data.nextFunding?.annualizedRate : null;
  return typeof official === "number" && Number.isFinite(official)
    ? official * 100
    : annualizedFundingValue(row, value);
}

function predictedAnnualizedLabel(row: ArbitrageTableRow, value: number): string {
  const data = row.market.kind === "perp" ? row.market.source.variational : undefined;
  const official = data?.contractType === "perpetual" ? data.nextFunding?.annualizedRate : null;
  return typeof official === "number" && Number.isFinite(official)
    ? formatSignedPercent(official * 100, 4)
    : annualizedLabel(row, value);
}

/** Raw (non-annualized) per-interval funding rate as a signed percentage. */
function rawFundingRatePercent(row: ArbitrageTableRow, value: number): number | null {
  if (row.market.kind === "spot" || !Number.isFinite(value)) return null;
  // Lighter reports an 8h-equivalent feed; its funding interval is 1h, so the
  // raw hourly rate is value / 8 (mirrors annualizedFundingValue above).
  return row.exchange === "Lighter" ? (value / 8) * 100 : value * 100;
}

function rawFundingLabel(row: ArbitrageTableRow, value: number): string {
  const percent = rawFundingRatePercent(row, value);
  return percent === null ? "--" : formatSignedPercent(percent, 4);
}

function valueForSort(row: TapeRow, field: SortField, spreadMode: SpreadMode): number | string | null {
  if (row.exchange === "Variational Omni" && row.market.kind === "perp") {
    if (field === "change24h") return row.tape?.summary?.change24h ?? null;
    if (field === "historicalVolatility") return row.tape?.history?.volatility ?? null;
    const days = field === "averageFundingRate2d" ? 2 : field === "averageFundingRate7d" ? 7 : field === "averageFundingRate30d" ? 30 : null;
    if (days) {
      const rate = row.tape?.history?.averages[days].rate;
      return row.market.source.variational?.contractType === "perpetual" && rate != null ? rate * 100 : null;
    }
  }
  if (row.market.kind === "perp" && row.market.source.variational &&
    (field === "latestSettlementRate" || (field === "predictedFundingRate" && row.market.source.variational.contractType === "swap"))) return null;
  if (field === "exchange") return row.exchange;
  if (field === "pair") return row.pair;
  if (field === "spread") return spreadMode === "top" ? row.topSpread : row.impactSpread;
  if (field === "predictedFundingRate") return row.predictedFundingRate === null ? null : predictedAnnualizedValue(row, row.predictedFundingRate);
  if (field === "latestSettlementRate") return annualizedFundingValue(row, row.latestSettlementRate ?? Number.NaN);
  if (field === "averageFundingRate2d") return annualizedFundingValue(row, row.averageFundingRate2d ?? Number.NaN, true);
  if (field === "averageFundingRate7d") return annualizedFundingValue(row, row.averageFundingRate7d ?? Number.NaN, true);
  if (field === "averageFundingRate30d") return annualizedFundingValue(row, row.averageFundingRate30d ?? Number.NaN, true);
  return row[field];
}

function compareSortValues(
  first: number | string | null,
  second: number | string | null,
  descending: boolean,
): number {
  if (first === null && second === null) return 0;
  if (first === null) return 1;
  if (second === null) return -1;
  const comparison = typeof first === "string" && typeof second === "string"
    ? first.localeCompare(second)
    : Number(first) - Number(second);
  return descending ? -comparison : comparison;
}

export function sortRows(rows: readonly TapeRow[], sort: TableSort, spreadMode: SpreadMode): TapeRow[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((first, second) => compareSortValues(
      valueForSort(first.row, sort.field, spreadMode),
      valueForSort(second.row, sort.field, spreadMode),
      sort.descending,
    ) || first.index - second.index)
    .map(({ row }) => row);
}

type DisplayImpact = ImpactSpreadDetailResult | { bidPrice: number; askPrice: number };

function impactPriceForSort(detail: DisplayImpact | undefined, field: ImpactPriceSort): number | null {
  if (detail === null || typeof detail !== "object") return null;
  const price = detail[field];
  return typeof price === "number" && Number.isFinite(price) ? price : null;
}

/** Sort by an impact execution price while retaining the current table sort as the tie-breaker. */
export function sortRowsByImpactPrice(
  rows: readonly TapeRow[],
  impactResults: ReadonlyMap<string, DisplayImpact>,
  sort: TableSort,
  field: ImpactPriceSort,
): TapeRow[] {
  const headerSortedRows = sortRows(rows, sort, "impact");
  return headerSortedRows
    .map((row, index) => ({ row, index, price: impactPriceForSort(impactResults.get(String(row.id)), field) }))
    .sort((first, second) => {
      if (first.price === null && second.price === null) return first.index - second.index;
      if (first.price === null) return 1;
      if (second.price === null) return -1;
      return (field === "askPrice" ? first.price - second.price : second.price - first.price)
        || first.index - second.index;
    })
    .map(({ row }) => row);
}

/** Table-only projection: RFQ references never enter strategy or order-book state. */
export function projectVariationalReferences(
  rows: readonly TapeRow[],
  impactResults: ReadonlyMap<string, ImpactSpreadDetailResult>,
  impactNotional: number,
  now: number,
) {
  const references = new Map<string, {
    base: ReturnType<typeof getVariationalReferenceQuote>;
    selected: ReturnType<typeof getVariationalReferenceQuote>;
    impact: ReturnType<typeof getVariationalReferenceImpact>;
  }>();
  const sortResults = new Map<string, DisplayImpact>(impactResults);
  const projectedRows = rows.map((row) => {
    if (row.market.kind !== "perp" || row.exchange !== "Variational Omni") return row;
    const data = row.market.source.variational;
    const base = getVariationalReferenceQuote(data, "base", now);
    const size = impactNotional === 1000 ? "size_1k" : impactNotional === 100000 ? "size_100k" : null;
    const selected = size ? getVariationalReferenceQuote(data, size, now) : null;
    const impact = getVariationalReferenceImpact(data, impactNotional, now);
    const id = String(row.id);
    references.set(id, { base, selected, impact });
    if (selected) sortResults.set(id, { bidPrice: selected.bidPrice, askPrice: selected.askPrice });
    else sortResults.delete(id);
    return { ...row, midpoint: base?.mid ?? null, topSpread: base?.spread ?? null, impactSpread: selected?.spread ?? null };
  });
  return { rows: projectedRows, references, sortResults };
}

function displayNumber(value: number | null, formatter: (value: number) => string, className = "text-gray-300") {
  return value === null
    ? <span className="text-gray-600">--</span>
    : <span className={`whitespace-nowrap font-mono text-xs ${className}`}>{formatter(value)}</span>;
}

export function usableLastSwapPaymentTime(last: number | null | undefined, next: number | null | undefined, delayed: boolean): number | undefined {
  return !delayed && last != null && (next == null || last < next) ? last : undefined;
}

function SwapFundingCell({ funding, symbol, paymentTime, typicalWhenMissing }: {
  funding: VariationalSwapFunding | null; symbol: string; paymentTime?: number | null; typicalWhenMissing?: boolean;
}) {
  if (!funding) return <span className="text-gray-600">--</span>;

  function side(label: "多" | "空", annual: number | null, interval: number | null) {
    const single = interval === null ? "--" : formatSignedPercent(interval * 100, 6);
    // Omni uses the same sign convention for both rates: positive means longs pay, shorts receive.
    const rate = interval ?? annual;
    const flow = rate === null ? "未公布" : rate === 0 ? "无收付"
      : (rate > 0) === (label === "多") ? "支付" : "收取";
    return (
      <span title={`${label}头年化 · 单次 ${single}（${flow}）`}>
        {label} {displayNumber(annual, value => formatSignedPercent(value * 100, 4), rateSignClass(annual ?? 0))}
      </span>
    );
  }

  return (
    <div className="flex flex-col items-end gap-px whitespace-nowrap text-[10px] text-gray-400">
      {side("多", funding.annualizedLongRate, funding.intervalLongRate)}
      {side("空", funding.annualizedShortRate, funding.intervalShortRate)}
      <SwapCalendarLabel symbol={symbol} paymentTime={paymentTime} typicalWhenMissing={typicalWhenMissing} />
    </div>
  );
}

function SortHeaderButton({
  field,
  children,
  sort,
  onSort,
}: {
  field: SortField;
  children: ReactNode;
  sort: { field: SortField | null; descending: boolean };
  onSort: (field: SortField) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSort(field)}
      className="ml-auto flex items-center whitespace-nowrap rounded-sm hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
    >
      {children}
      <span aria-hidden="true" className={`ml-1 ${sort.field === field ? "text-gray-300" : "text-gray-600"}`}>
        {sort.field === field ? (sort.descending ? "↓" : "↑") : "↕"}
      </span>
    </button>
  );
}

export default function ArbitrageMarketTable({
  rows,
  selectedLeg1Id,
  selectedLeg2Id,
  comboMode,
  detailLoading,
  detailErrors,
  impactLoading,
  impactErrors,
  impactResults,
  spreadMode,
  onSpreadModeChange,
  impactNotional,
  impactNotionalPresets,
  customNotional,
  editingCustomNotional,
  onPresetChange,
  onCustomNotionalChange,
  onApplyCustomNotional,
  premiumIndexNotional,
  premiumIndexNotionalPresets,
  premiumIndexCustomNotional,
  editingPremiumIndexCustom,
  onPremiumIndexPresetChange,
  onPremiumIndexCustomNotionalChange,
  onApplyPremiumIndexCustomNotional,
  premiumIndexMode,
  onPremiumIndexModeChange,
  premiumIndexLoading,
  premiumIndexErrors,
  strategyOpen,
  onStrategyToggle,
  strategyExcludedMarketIds,
  onStrategyMarketToggle,
  onStrategySelectAll,
  onStrategyDeselectAll,
  onSelect,
  timeZone = "UTC+8",
}: Props) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [compare, setCompare] = useState("");
  const tape = useOmniTape(rows, expandedId, compare);
  const [sort, setSort] = useState<{ field: SortField; descending: boolean }>({
    field: "quoteTurnover24h",
    descending: true,
  });
  const [impactPriceSort, setImpactPriceSort] = useState<ImpactPriceSort | null>(null);
  const [quoteClock, setQuoteClock] = useState(() => Date.now());
  const hasOmni = tape.enabled;
  useEffect(() => {
    if (!hasOmni) return;
    const initial = window.setTimeout(() => setQuoteClock(Date.now()), 0);
    const timer = window.setInterval(() => setQuoteClock(Date.now()), 3000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, [hasOmni]);
  const projection = useMemo(
    () => projectVariationalReferences(tape.rows, impactResults, impactNotional, quoteClock),
    [tape.rows, impactResults, impactNotional, quoteClock],
  );

  const sortedRows = useMemo(() => {
    if (spreadMode === "impact" && impactPriceSort !== null) {
      return sortRowsByImpactPrice(projection.rows, projection.sortResults, sort, impactPriceSort);
    }
    return sortRows(projection.rows, sort, spreadMode);
  }, [projection, sort, spreadMode, impactPriceSort]);

  const toggleSort = (field: SortField) => {
    setImpactPriceSort(null);
    setSort((current) => ({
      field,
      descending: current.field === field ? !current.descending : true,
    }));
  };

  const toggleImpactPriceSort = (field: ImpactPriceSort) => {
    setImpactPriceSort((current) => current === field ? null : field);
  };

  const handleSpreadModeChange = (mode: SpreadMode) => {
    if (mode !== spreadMode) setImpactPriceSort(null);
    onSpreadModeChange(mode);
  };

  const headerSort = spreadMode === "impact" && impactPriceSort !== null
    ? { field: null, descending: false }
    : sort;

  return (
    <div className="rounded-lg border border-gray-700 bg-gray-800">
      <div className="overflow-x-auto rounded-lg">
      <table className={`w-full ${strategyOpen ? "min-w-[1780px]" : "min-w-[1680px]"}`}>
        <thead>
          <tr className="border-b border-gray-700 bg-gray-800/95">
            {strategyOpen && (
              <th className="w-[112px] px-2.5 py-2 text-left text-[11px] font-medium text-gray-400">
                <div className="flex flex-col gap-1">
                  <span className="whitespace-nowrap">策略参与</span>
                  <div className="flex items-center gap-1 whitespace-nowrap">
                    <button type="button" onClick={onStrategySelectAll} aria-label="策略全选" className="rounded border border-gray-600 px-1 py-0.5 text-[9px] text-gray-400 hover:border-gray-400 hover:text-gray-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-violet-300">全选</button>
                    <button type="button" onClick={onStrategyDeselectAll} aria-label="策略全不选" className="rounded border border-gray-600 px-1 py-0.5 text-[9px] text-gray-400 hover:border-gray-400 hover:text-gray-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-violet-300">全不选</button>
                  </div>
                </div>
              </th>
            )}
            <th className="px-2.5 py-2 text-left text-[11px] font-medium text-gray-400"><SortHeaderButton field="exchange" sort={headerSort} onSort={toggleSort}>交易所</SortHeaderButton></th>
            <th className="px-2.5 py-2 text-left text-[11px] font-medium text-gray-400"><SortHeaderButton field="pair" sort={headerSort} onSort={toggleSort}>交易对</SortHeaderButton></th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400"><SortHeaderButton field="midpoint" sort={headerSort} onSort={toggleSort}>中间价</SortHeaderButton></th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400"><SortHeaderButton field="indexPrice" sort={headerSort} onSort={toggleSort}>指数价格</SortHeaderButton></th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400"><SortHeaderButton field="change24h" sort={headerSort} onSort={toggleSort}>24h涨跌</SortHeaderButton></th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400"><SortHeaderButton field="premium" sort={headerSort} onSort={toggleSort}>中间价折溢价</SortHeaderButton></th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400">
              <div className="flex flex-col items-end gap-1.5">
                <SortHeaderButton field="premiumIndex" sort={headerSort} onSort={toggleSort}>溢价指数</SortHeaderButton>
                <div className="flex flex-wrap items-center justify-end gap-1">
                  <select
                    aria-label="溢价指数来源"
                    value={premiumIndexMode === "adaptive" ? "adaptive" : editingPremiumIndexCustom ? "custom" : String(premiumIndexNotional)}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value === "adaptive") {
                        onPremiumIndexModeChange("adaptive");
                      } else {
                        onPremiumIndexModeChange("manual");
                        onPremiumIndexPresetChange(value);
                      }
                    }}
                    className="rounded border border-gray-600 bg-gray-900 px-1 py-0.5 text-[9px] text-gray-300 outline-none focus:border-indigo-400"
                  >
                    <option value="adaptive">自适应</option>
                    {premiumIndexNotionalPresets.map((value) => <option key={value} value={value}>${value}</option>)}
                    {premiumIndexMode !== "adaptive" && !editingPremiumIndexCustom && !premiumIndexNotionalPresets.includes(premiumIndexNotional) && <option value={premiumIndexNotional}>${premiumIndexNotional}</option>}
                    <option value="custom">自定义</option>
                  </select>
                  {editingPremiumIndexCustom && (
                    <>
                      <input
                        type="number"
                        min="1"
                        step="any"
                        value={premiumIndexCustomNotional}
                        onChange={(event) => onPremiumIndexCustomNotionalChange(event.target.value)}
                        onKeyDown={(event) => { if (event.key === "Enter") onApplyPremiumIndexCustomNotional(); }}
                        aria-label="自定义溢价指数 Impact 名义金额"
                        className="w-16 rounded border border-gray-600 bg-gray-900 px-1 py-0.5 text-[9px] text-gray-200 outline-none focus:border-indigo-400"
                      />
                      <button type="button" onClick={onApplyPremiumIndexCustomNotional} className="rounded text-emerald-400 hover:text-emerald-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-300">✓</button>
                    </>
                  )}
                </div>
              </div>
            </th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400"><SortHeaderButton field="predictedFundingRate" sort={headerSort} onSort={toggleSort}>预测费率</SortHeaderButton></th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400"><SortHeaderButton field="quoteTurnover24h" sort={headerSort} onSort={toggleSort}>24h成交额</SortHeaderButton></th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400"><SortHeaderButton field="openInterestNotional" sort={headerSort} onSort={toggleSort}>持仓价值</SortHeaderButton></th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400"><SortHeaderButton field="historicalVolatility" sort={headerSort} onSort={toggleSort}>历史波动率</SortHeaderButton></th>
            <th className="w-[250px] px-2.5 py-2 text-right text-[11px] font-medium text-gray-400">
              <div className="flex flex-col items-end gap-1.5">
                <SortHeaderButton field="spread" sort={headerSort} onSort={toggleSort}>买卖价差</SortHeaderButton>
                <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                  <button
                    type="button"
                    aria-pressed={strategyOpen}
                    onClick={onStrategyToggle}
                    className={`rounded border px-1.5 py-0.5 text-[9px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-violet-300 ${strategyOpen ? "border-violet-400/60 bg-violet-500/20 text-violet-200" : "border-gray-600 text-gray-500 hover:border-gray-500 hover:text-gray-300"}`}
                  >寻找策略</button>
                  <div className="inline-flex rounded border border-gray-600 bg-gray-900/70 p-0.5" aria-label="价差类型">
                  {(["top", "impact"] as SpreadMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={spreadMode === mode}
                      onClick={() => handleSpreadModeChange(mode)}
                      className={`rounded px-1.5 py-0.5 text-[9px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-indigo-300 ${
                        spreadMode === mode
                          ? mode === "top" ? "bg-blue-500/25 text-blue-300" : "bg-orange-500/25 text-orange-300"
                          : "text-gray-500 hover:text-gray-300"
                      }`}
                    >
                      {mode === "top" ? "Top" : "Impact"}
                    </button>
                  ))}
                  </div>
                </div>
              </div>
              {spreadMode === "impact" && (
                <div className="mt-1.5 flex items-center justify-end gap-1 whitespace-nowrap">
                  <select
                    aria-label="Impact 名义金额"
                    value={editingCustomNotional ? "custom" : String(impactNotional)}
                    onChange={(event) => onPresetChange(event.target.value)}
                    className="rounded border border-gray-600 bg-gray-900 px-1 py-0.5 text-[9px] text-gray-300 outline-none focus:border-indigo-400"
                  >
                    {impactNotionalPresets.map((value) => <option key={value} value={value}>${value}</option>)}
                    {!editingCustomNotional && !impactNotionalPresets.includes(impactNotional) && <option value={impactNotional}>${impactNotional}</option>}
                    <option value="custom">自定义</option>
                  </select>
                  {editingCustomNotional && (
                    <>
                      <input
                        type="number"
                        min="1"
                        step="any"
                        value={customNotional}
                        onChange={(event) => onCustomNotionalChange(event.target.value)}
                        onKeyDown={(event) => { if (event.key === "Enter") onApplyCustomNotional(); }}
                        aria-label="自定义 Impact 名义金额"
                        className="w-16 rounded border border-gray-600 bg-gray-900 px-1 py-0.5 text-[9px] text-gray-200 outline-none focus:border-indigo-400"
                      />
                      <button type="button" onClick={onApplyCustomNotional} className="rounded text-emerald-400 hover:text-emerald-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-300">✓</button>
                    </>
                  )}
                  <div className="flex shrink-0 items-center gap-0.5" aria-label="Impact 最优价排序">
                    <button
                      type="button"
                      title="按最低买入执行价排序"
                      aria-label="按最低买入执行价排序"
                      aria-pressed={impactPriceSort === "askPrice"}
                      onClick={() => toggleImpactPriceSort("askPrice")}
                      className={`rounded border px-1 py-0.5 text-[9px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-orange-300 ${impactPriceSort === "askPrice" ? "border-orange-400/60 bg-orange-500/25 text-orange-200" : "border-transparent text-gray-500 hover:border-gray-600 hover:text-gray-300"}`}
                    >最优买价</button>
                    <button
                      type="button"
                      title="按最高卖出执行价排序"
                      aria-label="按最高卖出执行价排序"
                      aria-pressed={impactPriceSort === "bidPrice"}
                      onClick={() => toggleImpactPriceSort("bidPrice")}
                      className={`rounded border px-1 py-0.5 text-[9px] transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-orange-300 ${impactPriceSort === "bidPrice" ? "border-orange-400/60 bg-orange-500/25 text-orange-200" : "border-transparent text-gray-500 hover:border-gray-600 hover:text-gray-300"}`}
                    >最优卖价</button>
                  </div>
                </div>
              )}
            </th>
            <th className="whitespace-nowrap px-2.5 py-2 text-right text-[11px] font-medium text-gray-400">当前结算周期</th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400"><SortHeaderButton field="latestSettlementRate" sort={headerSort} onSort={toggleSort}>最新结算费率</SortHeaderButton></th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400"><SortHeaderButton field="averageFundingRate2d" sort={headerSort} onSort={toggleSort}>平均费率（2天）</SortHeaderButton></th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400"><SortHeaderButton field="averageFundingRate7d" sort={headerSort} onSort={toggleSort}>平均费率（7天）</SortHeaderButton></th>
            <th className="px-2.5 py-2 text-right text-[11px] font-medium text-gray-400"><SortHeaderButton field="averageFundingRate30d" sort={headerSort} onSort={toggleSort}>平均费率（30天）</SortHeaderButton></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-700">
          {sortedRows.map((row) => {
            const id = String(row.id);
            const omni = row.market.kind === "perp" ? row.market.source.variational : undefined;
            const expanded = Boolean(omni && expandedId === id);
            const summary = row.tape?.summary;
            const history = row.tape?.history;
            const delayed = Boolean(history && quoteClock - history.sampledAt > 30 * 60_000);
            const lastSwapPaymentTime = usableLastSwapPaymentTime(history?.lastSwapPaymentTime, omni?.nextFundingTime, delayed);
            const change = omni ? summary?.change24h ?? null : row.change24h;
            const gap = summary?.gap24h;
            const detailId = `variational-snapshot-${encodeURIComponent(id)}`;
            const select = () => {
              if (omni) {
                setCompare("");
                setExpandedId((current) => current === id ? null : id);
              }
              else onSelect(row);
            };
            const leg1 = selectedLeg1Id === id;
            const leg2 = selectedLeg2Id === id;
            const strategyIncluded = !strategyExcludedMarketIds.has(id);
            const impact = impactResults.get(id);
            const reference = projection.references.get(id);
            const referenceTitle = (updatedAtMs: number) => `RFQ 参考报价 · ${formatChartDateTime(updatedAtMs, timeZone)} ${timeZone}；缓存最长 600 秒，不代表可成交或真实盘口深度`;
            const waitingForSpread = spreadMode === "impact" ? impactLoading.has(id) : detailLoading.has(id);
            const showTickerBboWarning = spreadMode === "top" && row.market.kind === "spot" && row.topSpread !== null && row.topSpreadSource === "ticker-bbo";
            const premiumSource = (row.exchange === "Kraken" || row.exchange === "Aster") && row.market.kind === "perp"
              && row.premiumIndex !== null && Number.isFinite(row.premiumIndex)
              && !premiumIndexLoading.has(id) && !premiumIndexErrors.has(id)
              ? premiumIndexMode !== "adaptive" ? "盘口估算"
                : row.exchange === "Kraken" ? "Kraken 官方溢价（WebSocket 快照）"
                  : "Aster 官方溢价（premiumIndexKlines，未文档化接口）"
              : undefined;
            return (
              <Fragment key={id}>
              <tr
                role="button"
                tabIndex={0}
                aria-pressed={omni ? undefined : leg1 || leg2}
                aria-expanded={omni ? expanded : undefined}
                aria-controls={omni ? detailId : undefined}
                aria-label={omni ? `${row.exchange} ${row.pair} 参考快照与历史` : undefined}
                onClick={select}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    select();
                  }
                }}
                className={`cursor-pointer transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400 ${
                  leg1 ? "bg-indigo-950/55" : leg2 ? "bg-fuchsia-950/45" : "hover:bg-gray-700/50"
                }`}
              >
                {strategyOpen && (
                  <td className="px-2.5 py-2 align-middle" onClick={(event) => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={!omni && strategyIncluded}
                      disabled={Boolean(omni)}
                      title={omni ? "该市场暂不支持策略" : undefined}
                      aria-label={`${strategyIncluded ? "取消" : "加入"}策略：${row.exchange} ${row.pair}`}
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => event.stopPropagation()}
                      onChange={(event) => {
                        event.stopPropagation();
                        onStrategyMarketToggle(id, event.currentTarget.checked);
                      }}
                      className="h-3.5 w-3.5 rounded border-gray-600 bg-gray-900 text-violet-500 focus:ring-2 focus:ring-violet-400"
                    />
                  </td>
                )}
                <td className="px-2.5 py-2"><span className="flex items-center gap-1.5 whitespace-nowrap"><span className={`h-2 w-2 rounded-full ${EXCHANGE_DOT_COLORS[row.exchange] ?? "bg-gray-400"}`} /><span className="text-xs text-gray-300">{row.exchange}</span></span></td>
                <td className="px-2.5 py-2">
                  <div className="flex items-center gap-1.5 whitespace-nowrap">
                    <span className="text-xs font-medium text-white" title={row.market.kind === "perp" && row.market.source.displaySymbol ? row.market.source.rawSymbol : undefined}>{row.pair}</span>
                    <span className={`rounded px-1 py-0.5 text-[8px] font-semibold uppercase tracking-wide ${row.market.kind === "spot" ? "bg-emerald-500/15 text-emerald-300" : omni?.contractType === "swap" ? "bg-lime-500/15 text-lime-300" : "bg-indigo-500/15 text-indigo-300"}`}>{row.market.kind === "spot" ? "Spot" : omni?.contractType === "swap" ? "Swap" : row.exchange === "OKX" && row.market.source.rawSymbol?.includes("-USD_UM_XPERP-") ? "X-Perp" : "Perp"}</span>
                    {omni && <span className="text-[10px] text-lime-400">{expanded ? "收起快照与历史" : "查看快照与历史"}</span>}
                    {comboMode && leg1 && <span className="rounded bg-indigo-500 px-1 py-0.5 text-[8px] font-bold text-white">腿1</span>}
                    {comboMode && leg2 && <span className="rounded bg-fuchsia-500 px-1 py-0.5 text-[8px] font-bold text-white">腿2</span>}
                    {(detailErrors.has(id) || (spreadMode === "impact" && impactErrors.has(id))) && <span className="text-[10px] font-bold text-amber-400" title="部分详情加载失败" aria-label="部分详情加载失败">!</span>}
                  </div>
                  {omni && <div className="mt-0.5 flex gap-2 whitespace-nowrap text-[10px] text-gray-400">
                    {summary?.category && <span title="Omni Tape 第三方资产分类">{summary.category}</span>}
                    {gap && <span title={`Omni Tape · 24h 预测年化与可比外所中位数的平均差。${gap.n} 次中高于 ${gap.above} 次、低于 ${gap.below} 次；非策略信号。`}>
                      24h 费差 {gap.avg >= 0 ? "+" : ""}{(gap.avg * 100).toFixed(2)} 个百分点
                    </span>}
                    {row.tape?.error && <span className="text-amber-400">历史失败，展开重试</span>}
                    {!history && !row.tape?.loading && !row.tape?.error && <span>展开加载历史</span>}
                  </div>}
                </td>
                <td className="px-2.5 py-2 text-right">
                  {reference ? <div className="flex flex-col items-end gap-px" title={reference.base ? referenceTitle(reference.base.updatedAtMs) : "无有效参考报价/过期"}>
                    {displayNumber(row.midpoint, formatPrice)}
                    <span className="whitespace-nowrap text-[9px] text-amber-400">{reference.base ? "RFQ 参考中间价" : "无有效参考报价/过期"}</span>
                  </div> : displayNumber(row.midpoint, formatPrice)}
                </td>
                <td className="px-2.5 py-2 text-right">{displayNumber(row.indexPrice, formatPrice)}</td>
                <td className="px-2.5 py-2 text-right">
                  {displayNumber(change, (value) => formatSignedPercent(value), rateSignClass(change ?? 0))}
                  {omni && summary && change !== null && <div className="whitespace-nowrap text-[9px] text-amber-400" title={`Omni Tape 标记价采样 · ${formatChartDateTime(summary.sampledAt, timeZone)} ${timeZone} · 对比约 24 小时前的采样（允许偏差 2 小时）`}>
                    Mark 参考{quoteClock - summary.sampledAt > 30 * 60_000 ? " · 延迟" : ""}
                  </div>}
                </td>
                <td className="px-2.5 py-2 text-right">{displayNumber(row.premium, (value) => formatSignedPercent(value * 100, 4), row.premium !== null && row.premium > 0 ? "text-green-400" : row.premium !== null && row.premium < 0 ? "text-red-400" : "text-gray-400")}</td>
                <td className="px-2.5 py-2 text-right" title={premiumIndexErrors.has(id) ? "溢价指数加载失败" : premiumSource} aria-label={premiumSource && row.premiumIndex !== null ? `${formatSignedPercent(row.premiumIndex * 100, 4)}，${premiumSource}` : undefined}>
                  {premiumIndexLoading.has(id) ? (
                    <span className="inline-block h-3 w-3 animate-spin rounded-full border border-gray-600 border-b-indigo-400 motion-reduce:animate-none" />
                  ) : (
                    displayNumber(row.premiumIndex, (value) => formatSignedPercent(value * 100, 4), row.premiumIndex !== null && row.premiumIndex > 0 ? "text-green-400" : row.premiumIndex !== null && row.premiumIndex < 0 ? "text-red-400" : "text-gray-400")
                  )}
                </td>
                <td className="px-2.5 py-2 text-right">
                  {omni?.contractType === "swap" ? (
                    <SwapFundingCell funding={omni.nextFunding} symbol={row.pair} paymentTime={omni.nextFundingTime} />
                  ) : row.predictedFundingRate === null ? (
                    <span className="text-gray-600">--</span>
                  ) : (
                    <div className="flex flex-col items-end gap-px">
                      <span className={`whitespace-nowrap font-mono text-xs ${row.predictedFundingRate > 0 ? "text-green-400" : row.predictedFundingRate < 0 ? "text-red-400" : "text-gray-400"}`}>{predictedAnnualizedLabel(row, row.predictedFundingRate)}</span>
                      <span className="whitespace-nowrap font-mono text-[10px] text-gray-500">{rawFundingLabel(row, row.predictedFundingRate)}</span>
                    </div>
                  )}
                </td>
                <td className="px-2.5 py-2 text-right">{displayNumber(row.quoteTurnover24h, formatVolume, "text-gray-400")}</td>
                <td className="px-2.5 py-2 text-right">{displayNumber(row.openInterestNotional, formatVolume, "text-gray-400")}</td>
                <td className="px-2.5 py-2 text-right" title={detailErrors.has(id) ? "详情加载失败" : undefined}>
                  {detailLoading.has(id) || row.tape?.loading ? <span aria-label="正在加载历史" className="inline-block h-3 w-3 animate-spin rounded-full border border-gray-600 border-b-indigo-400 motion-reduce:animate-none" />
                    : displayNumber(omni ? history?.volatility ?? null : row.historicalVolatility, (value) => `${value.toFixed(2)}%`, "text-orange-400")}
                  {history && <div className="whitespace-nowrap text-[9px] text-amber-400" title={`Omni Tape · 30 个 UTC 日界附近的标记价，${history.dailyReturns}/29 个有效日收益率；至少需要 24 个，按 √365 年化。`}>
                    {history.volatility === null ? "样本不足" : "Mark 采样"}{delayed ? " · 延迟" : ""}
                  </div>}
                </td>
                <td className="px-2.5 py-2 text-right" title={impactErrors.has(id) || detailErrors.has(id) ? "价差加载失败" : undefined}>
                  {reference ? (
                    <div className="flex flex-col items-end gap-px" title={(spreadMode === "top" ? reference.base : reference.selected) ? referenceTitle((spreadMode === "top" ? reference.base : reference.selected)!.updatedAtMs) : "参考报价不可用"}>
                      {displayNumber(spreadMode === "top" ? row.topSpread : row.impactSpread, (value) => `${value.toFixed(4)}%`)}
                      <span className="whitespace-nowrap text-[9px] text-amber-400">{spreadMode === "top"
                        ? reference.base ? "RFQ参考·最小规模" : "无有效参考报价/过期"
                        : impactNotional !== 1000 && impactNotional !== 100000 ? "无对应规模报价" : reference.selected ? "RFQ参考·非盘口" : "无有效参考报价/过期"}</span>
                      {spreadMode === "impact" && reference.selected && <>
                        <span className="whitespace-nowrap font-mono text-[10px] text-gray-500">买入 {reference.impact ? formatSignedPercent(reference.impact.buyImpactSpread, 4) : "--"} · 参考买价 {formatPrice(reference.selected.askPrice)}</span>
                        <span className="whitespace-nowrap font-mono text-[10px] text-gray-500">卖出 {reference.impact ? formatSignedPercent(reference.impact.sellImpactSpread, 4) : "--"} · 参考卖价 {formatPrice(reference.selected.bidPrice)}</span>
                        {!reference.impact && <span className="text-[9px] text-gray-500">缺少最小规模中间价，无法计算单边价差</span>}
                      </>}
                    </div>
                  ) : waitingForSpread ? (
                    <span className="inline-block h-3 w-3 animate-spin rounded-full border border-gray-600 border-b-indigo-400 motion-reduce:animate-none" />
                  ) : spreadMode === "impact" && impact === "insufficient" ? (
                    <span className="text-xs text-amber-400">深度不足</span>
                  ) : spreadMode === "impact" && impact === "no_ctVal" ? (
                    <span className="text-xs text-red-400">No ctVal</span>
                  ) : spreadMode === "impact" && impact === "no_multiplier" ? (
                    <span className="text-xs text-red-400">缺少合约乘数</span>
                  ) : (
                    <div className="flex flex-col items-end gap-px">
                      {displayNumber(spreadMode === "top" ? row.topSpread : row.impactSpread, (value) => `${value.toFixed(4)}%`)}
                      {showTickerBboWarning && <span className="whitespace-nowrap font-mono text-[9px] text-amber-400" title="参考报价：来自 Ticker BBO，公开 Order Book 无深度数据，不代表可立即成交。">Ticker BBO · 无深度数据</span>}
                      {spreadMode === "impact" && impact !== null && typeof impact === "object" && (
                        <>
                          <span className="whitespace-nowrap font-mono text-[10px] text-gray-500" title="买入冲击价差及实际执行价格">买入 {formatSignedPercent(impact.buyImpactSpread, 4)} · 执行价 {formatPrice(impact.askPrice)}</span>
                          <span className="whitespace-nowrap font-mono text-[10px] text-gray-500" title="卖出冲击价差及实际执行价格">卖出 {formatSignedPercent(impact.sellImpactSpread, 4)} · 执行价 {formatPrice(impact.bidPrice)}</span>
                        </>
                      )}
                    </div>
                  )}
                </td>
                <td className="px-2.5 py-2 text-right"><span className="whitespace-nowrap font-mono text-xs text-gray-300">{omni?.contractType === "swap" ? "每交易日" : fundingIntervalLabel(row)}</span></td>
                <td className="px-2.5 py-2 text-right">
                  {omni?.contractType === "swap" ? (
                    <SwapFundingCell funding={omni.lastFunding} symbol={row.pair} paymentTime={lastSwapPaymentTime} typicalWhenMissing />
                  ) : omni || row.latestSettlementRate === null ? (
                    <span className="text-gray-600">--</span>
                  ) : (
                    <div className="flex flex-col items-end gap-px">
                      <span className={`whitespace-nowrap font-mono text-xs ${rateSignClass(row.latestSettlementRate)}`}>{annualizedLabel(row, row.latestSettlementRate)}</span>
                      <span className="whitespace-nowrap font-mono text-[10px] text-gray-500">{rawFundingLabel(row, row.latestSettlementRate)}</span>
                    </div>
                  )}
                </td>
                {([2, 7, 30] as const).map(days => {
                  const value = row[`averageFundingRate${days}d`];
                  return <td key={days} className="px-2.5 py-2 text-right">
                    {omni ? <TapeAverageCell average={history?.averages[days]} swap={omni.contractType === "swap"} loading={row.tape?.loading} delayed={delayed} />
                      : displayNumber(value, rate => annualizedLabel(row, rate, true), rateSignClass(value ?? 0))}
                  </td>;
                })}
              </tr>
              {omni && expanded && row.market.kind === "perp" && (
                <tr id={detailId}><td colSpan={strategyOpen ? 18 : 17} className="px-3 py-3">
                  <div className="sticky left-3 w-[min(100%,calc(100vw-5rem))] max-w-5xl space-y-3">
                    <VariationalSnapshot data={omni} markPrice={row.market.source.markPrice} timeZone={timeZone} symbol={row.pair} lastSwapPaymentTime={lastSwapPaymentTime} />
                    <VariationalHistory symbol={row.pair} clock={quoteClock} entry={row.tape ?? {}} timeZone={timeZone} symbols={tape.symbols}
                      comparisonSymbol={tape.comparisonSymbol} comparison={tape.comparison}
                      onCompare={setCompare} onRetry={tape.retryHistory} />
                  </div>
                </td></tr>
              )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      </div>
      {tape.failed && <button type="button" className="px-3 py-2 text-xs text-amber-300 hover:underline" onClick={tape.retryIndex}>Omni 摘要加载失败，重试</button>}
      {tape.remaining > 0 && <button type="button" className="px-3 py-2 text-xs text-lime-300 hover:underline" onClick={tape.more}>加载更多 Omni 历史（余 {tape.remaining}）</button>}
    </div>
  );
}
