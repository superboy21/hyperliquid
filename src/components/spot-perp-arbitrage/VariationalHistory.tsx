"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { EChartsOption } from "echarts";
import type { TapeEntry, TapePoint } from "@/lib/adapters/omni-tape-types";
import { formatChartDateTime, type ChartTimeZone } from "@/lib/chart-timezone";
import { compareMarks, historyValues, type HistoryValue } from "./VariationalHistoryHelpers";

type Props = {
  symbol: string;
  clock: number;
  entry: TapeEntry;
  timeZone: ChartTimeZone;
  symbols: readonly string[];
  comparisonSymbol: string;
  comparison?: TapeEntry;
  onCompare: (symbol: string) => void;
  onRetry: (symbol: string) => void;
};

type Series = { name: string; color: string; values: HistoryValue[] };
type Metric = { label: string; unit: string; lines: { name: string; color: string; get: (p: TapePoint) => number | null }[] };
const metrics: Metric[] = [
  { label: "Mark", unit: "价格", lines: [{ name: "Mark", color: "#a3e635", get: (p) => p.mark }] },
  { label: "预测年化资金费", unit: "%", lines: [
    { name: "Perp / Swap Long", color: "#a3e635", get: (p) => p.funding == null ? null : p.funding * 100 },
    { name: "Swap Short", color: "#fb923c", get: (p) => p.fundingShort == null ? null : p.fundingShort * 100 },
  ] },
  { label: "持仓价值", unit: "USDC", lines: [
    { name: "Long OI", color: "#a3e635", get: (p) => p.oiLong },
    { name: "Short OI", color: "#fb923c", get: (p) => p.oiShort },
    { name: "总 OI", color: "#60a5fa", get: (p) => p.oiLong != null && p.oiShort != null ? p.oiLong + p.oiShort : null },
  ] },
  { label: "滚动 24h 成交额", unit: "USDC", lines: [{ name: "滚动 24h 成交额", color: "#60a5fa", get: (p) => p.volume24h }] },
  { label: "RFQ 点差 / $1k 成本", unit: "bps", lines: [
    { name: "RFQ 基础点差", color: "#a3e635", get: (p) => p.spreadBps },
    { name: "$1k 平均单边成本", color: "#60a5fa", get: (p) => p.cost1kBps },
  ] },
  { label: "$100k 买 / 卖", unit: "bps", lines: [
    { name: "$100k 买", color: "#a3e635", get: (p) => p.buy100kBps },
    { name: "$100k 卖（推算）", color: "#fb923c", get: (p) => p.sell100kBps },
  ] },
];
const ranges = [{ label: "24H", days: 1 }, { label: "2D", days: 2 }, { label: "7D", days: 7 }, { label: "30D", days: 30 }, { label: "全部", days: 0 }];
const button = "rounded-md border px-2.5 py-1.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-lime-400";
const active = "border-lime-500/70 bg-lime-400/10 text-lime-300";
const inactive = "border-gray-700 bg-gray-900 text-gray-400 hover:border-gray-500 hover:text-gray-100";

function HistoryChart({ series, timeZone, unit }: { series: Series[]; timeZone: ChartTimeZone; unit: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const option = useMemo<EChartsOption>(() => ({
    animation: false,
    backgroundColor: "transparent",
    color: series.map((s) => s.color),
    grid: { left: 64, right: 24, top: 20, bottom: 65, containLabel: false },
    tooltip: {
      trigger: "axis",
      confine: true,
      backgroundColor: "#111827",
      borderColor: "#374151",
      textStyle: { color: "#e5e7eb", fontSize: 11 },
      axisPointer: { type: "cross", label: { formatter: (params) => params.axisDimension === "x" && typeof params.value === "number" ? formatChartDateTime(params.value, timeZone) : String(params.value) } },
      formatter: (raw) => {
        const rows = Array.isArray(raw) ? raw : [raw];
        const first = rows[0];
        if (!first || !("axisValue" in first)) return "";
        const timestamp = Number(first.axisValue);
        return `${formatChartDateTime(timestamp, timeZone)} ${timeZone}<br/>${rows.map((row) => {
          const value = Array.isArray(row.value) ? row.value[1] : null;
          return `${row.marker}${row.seriesName}: ${typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("en-US", { maximumSignificantDigits: 8 }) : "无数据"} ${unit}`;
        }).join("<br/>")}`;
      },
    },
    legend: { bottom: 0, textStyle: { color: "#9ca3af", fontSize: 11 }, type: "scroll" },
    xAxis: {
      type: "time", axisLine: { lineStyle: { color: "#4b5563" } }, splitLine: { show: false },
      axisLabel: { color: "#9ca3af", hideOverlap: true, formatter: (value: number) => formatChartDateTime(value, timeZone).slice(5, 16) },
    },
    yAxis: { type: "value", scale: true, name: unit, nameTextStyle: { color: "#9ca3af" }, axisLabel: { color: "#9ca3af", hideOverlap: true, formatter: (value: number) => Math.abs(value) >= 10000 ? Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value) : String(value) }, splitLine: { lineStyle: { color: "#27313f" } } },
    dataZoom: [{ type: "inside", filterMode: "none" }, { type: "slider", bottom: 25, height: 14, borderColor: "#374151", fillerColor: "rgba(163,230,53,.12)", textStyle: { color: "#9ca3af" }, showDetail: false, filterMode: "none" }],
    series: series.map((s) => ({ name: s.name, type: "line", data: s.values, showSymbol: s.values.length < 20, connectNulls: false, lineStyle: { width: 1.5 } })),
  }), [series, timeZone, unit]);

  useEffect(() => {
    let disposed = false;
    let chart: import("echarts").ECharts | undefined;
    let observer: ResizeObserver | undefined;
    const element = ref.current;
    if (!element) return;
    void import("echarts").then((echarts) => {
      if (disposed) return;
      chart = echarts.init(element);
      chart.setOption(option);
      observer = new ResizeObserver(() => chart?.resize());
      observer.observe(element);
    }).catch(() => { if (!disposed) setLoadError(true); });
    return () => { disposed = true; observer?.disconnect(); chart?.dispose(); };
  }, [option, attempt]);
  return <div className="relative min-w-0">
    <div ref={ref} className="h-72 w-full min-w-0" role="img" aria-label={`${unit}历史时间图，可通过图例切换曲线，滚轮或滑块缩放`} />
    {loadError && <div className="absolute inset-0 flex items-center justify-center gap-2 bg-gray-950 text-amber-300" role="alert">图表加载失败。<button type="button" className="underline hover:text-white" onClick={() => { setLoadError(false); setAttempt((value) => value + 1); }}>重试</button></div>}
  </div>;
}

function StateMessage({ entry, symbol, onRetry }: { entry?: TapeEntry; symbol: string; onRetry: (symbol: string) => void }) {
  if (entry?.loading) return <p className="py-8 text-center text-gray-400" role="status">正在加载历史数据…</p>;
  if (entry?.error) return <div className="py-8 text-center text-amber-300" role="alert">历史数据加载失败。 <button type="button" className="underline hover:text-white" onClick={() => onRetry(symbol)}>重试</button></div>;
  return <p className="py-8 text-center text-gray-500">暂无历史数据</p>;
}

export default function VariationalHistory({ symbol, clock, entry, timeZone, symbols, comparisonSymbol, comparison, onCompare, onRetry }: Props) {
  const [range, setRange] = useState("7D");
  const [metricIndex, setMetricIndex] = useState(0);
  const [comparisonMode, setComparisonMode] = useState<"difference" | "ratio">("difference");
  // Keep the viewport stable between data loads while the delay badge ticks.
  const now = entry.history?.analyzedAt ?? clock;
  const days = ranges.find((item) => item.label === range)?.days ?? 0;
  const points = useMemo(() => (entry.history?.points ?? []).filter((p) => !days || p.time >= now - days * 86400000), [entry.history, days, now]);
  const comparisonPoints = useMemo(() => (comparison?.history?.points ?? []).filter((p) => !days || p.time >= now - days * 86400000), [comparison?.history, days, now]);
  const metric = metrics[metricIndex];
  const isSwap = symbol.toUpperCase().endsWith("-SWAP");
  const series = useMemo(() => metric.lines.filter((line) => metricIndex !== 1 || isSwap || line.name !== "Swap Short").map((line) => ({
    name: line.name === "Perp / Swap Long" ? (isSwap ? "Swap Long" : "Perp") : line.name,
    color: line.color, values: historyValues(points, line.get, now || undefined),
  })), [metric, metricIndex, isSwap, points, now]);
  const compared = useMemo(() => compareMarks(points, comparisonPoints, now || undefined), [points, comparisonPoints, now]);
  const compareSeries = useMemo(() => [{ name: comparisonMode === "difference" ? "Mark 差值" : "Mark 比值", color: "#c4b5fd", values: compared[comparisonMode] }], [compared, comparisonMode]);
  const sampledAt = entry.history?.sampledAt;
  const stale = sampledAt != null && clock - sampledAt > 30 * 60 * 1000;

  return (
    <section className="w-full min-w-0 max-w-full overflow-hidden whitespace-normal rounded-lg border border-gray-700 bg-gray-950 p-3 text-xs text-gray-300 sm:p-4" style={{ contain: "inline-size" }} aria-label={`${symbol} 历史数据`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><div className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-lime-400" /><h3 className="text-sm font-semibold text-gray-100">历史采样 <span className="font-mono text-lime-300">{symbol}</span></h3></div>
          <p className="mt-1 text-gray-400">第三方来源：<a className="text-lime-400 underline underline-offset-2 hover:text-lime-300" href="https://omni-tape.vercel.app/#/about" target="_blank" rel="noreferrer">Omni Tape</a> · {sampledAt != null && Number.isFinite(sampledAt) ? `采样于 ${formatChartDateTime(sampledAt, timeZone)} ${timeZone}` : "采样时间未知"} {stale && <span className="text-amber-300">· 延迟超过 30 分钟</span>}</p>
        </div>
        <div className="flex flex-wrap gap-1" aria-label="历史时间范围">{ranges.map((item) => <button key={item.label} type="button" aria-pressed={range === item.label} onClick={() => setRange(item.label)} className={`${button} ${range === item.label ? active : inactive}`}>{item.label}</button>)}</div>
      </div>
      <p className="mt-3 text-gray-400">近 7 天约每 15 分钟采样，7–30 天约每小时，更早约每 4 小时。缺失处断线。资金费曲线为年化预测，表格均值取每期支付前 15 分钟内的最后一次有效预测{isSwap ? "（多空均需有效；截至最近纽约 17:00 的 2、7、30 个日历天，含周末。外汇及贵金属按估算的 T+2 起息日分配，其他合约按支付日分配。缺期及疑似节假日不补算）" : "（仅 30 天均值中，7 天前及更早的支付放宽至 60 分钟）"}，{isSwap ? "有效日历天" : "覆盖"}不足 80% 不显示，均非实际结算。RFQ 仅供参考，$100k 卖出成本为推算值。</p>
      {entry.loading || entry.error || !entry.history?.points.length ? <StateMessage entry={entry} symbol={symbol} onRetry={onRetry} /> : <>
        <div className="mt-4 flex flex-wrap gap-1.5" aria-label="历史指标">{metrics.map((item, index) => <button key={item.label} type="button" aria-pressed={metricIndex === index} onClick={() => setMetricIndex(index)} className={`${button} ${metricIndex === index ? active : inactive}`}>{item.label}</button>)}</div>
        {series.some((line) => line.values.some((value) => value[1] !== null)) ? <div className="mt-3 min-w-0"><HistoryChart series={series} timeZone={timeZone} unit={metric.unit} /></div> : <p className="py-8 text-center text-gray-500">此范围内暂无该指标数据</p>}
      </>}
      <div className="mt-4 border-t border-gray-800 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="font-semibold text-gray-200">Mark 采样对比 <span className="font-normal text-gray-500">· 可选</span></h4><p className="mt-1 text-gray-500">仅匹配完全相同的采样时间；差值 / 比值均为本合约相对所选合约，并非策略。</p></div>
          <label className="flex items-center gap-2 text-gray-400">对比合约 <select value={comparisonSymbol} onChange={(event) => onCompare(event.target.value)} className="max-w-48 rounded-md border border-gray-700 bg-gray-900 px-2 py-1.5 text-gray-200"><option value="">不对比</option>{symbols.filter((item) => item !== symbol).map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        </div>
        {comparisonSymbol && (comparison?.loading || comparison?.error || !comparison?.history?.points.length ? <StateMessage entry={comparison} symbol={comparisonSymbol} onRetry={onRetry} /> : <>
          <p className="mt-3 text-gray-500">对比数据采样于 {Number.isFinite(comparison.history.sampledAt) ? `${formatChartDateTime(comparison.history.sampledAt, timeZone)} ${timeZone}` : "未知"}{clock - comparison.history.sampledAt > 30 * 60 * 1000 && <span className="text-amber-300"> · 延迟超过 30 分钟</span>}</p>
          <div className="mt-3 flex gap-1.5">{(["difference", "ratio"] as const).map((mode) => <button key={mode} type="button" aria-pressed={comparisonMode === mode} onClick={() => setComparisonMode(mode)} className={`${button} ${comparisonMode === mode ? active : inactive}`}>{mode === "difference" ? "差值" : "比值"}</button>)}</div>
          {compareSeries[0].values.some((value) => value[1] !== null) ? <div className="mt-3 min-w-0"><HistoryChart series={compareSeries} timeZone={timeZone} unit={comparisonMode === "difference" ? "价格差" : "倍"} /></div> : <p className="py-8 text-center text-gray-500">此范围内没有时间完全匹配的 Mark 采样</p>}
        </>)}
      </div>
    </section>
  );
}
