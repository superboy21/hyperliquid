"use client";

import { useEffect, useRef } from "react";
import * as echarts from "echarts";
import {
  type SearchChartInterval,
  type SearchCandlePoint,
  type FundingRatePoint,
} from "@/lib/search-candles";
import type { CandleSourceProvenance } from "@/lib/candle-provenance";
import ChartSourceCaption from "@/components/ChartSourceCaption";
import { chartSelectionIndices, chartTimeSelectionFromIndices, formatChartTimeSelection, moveChartTimeSelection, type ChartTimeSelection } from "@/lib/spot-perp-arbitrage/chart-time-selection";
import { chartIntlTimeZone, chartWeekday, chartYear, type ChartTimeZone } from "@/lib/chart-timezone";

// ==================== Types ====================

interface SearchCandlesChartProps {
  symbol: string;
  exchange: string;
  exchangeColor: string;
  interval: SearchChartInterval;
  candles: SearchCandlePoint[];
  fundingRates: FundingRatePoint[];
  showVolume: boolean;
  provenance?: CandleSourceProvenance;
  timeSelection?: ChartTimeSelection | null;
  onTimeSelectionChange?: (selection: ChartTimeSelection | null) => void;
  timeZone: ChartTimeZone;
}

interface CandleDatum {
  value: [number, number, number, number];
  raw: { open: number; close: number; low: number; high: number };
}

// ==================== Constants ====================

const INTERVAL_LABELS: Record<SearchChartInterval, string> = {
  "1w": "周线",
  "1d": "日线",
  "4h": "4小时线",
  "1h": "1小时线",
  "5m": "5分钟线",
  "1m": "1分钟线",
};

const EXCHANGE_COLORS: Record<string, string> = {
  Hyperliquid: "#3B82F6",   // blue-500
  "Gate.io": "#06B6D4",     // cyan-500
  Binance: "#EAB308",       // yellow-500
  Lighter: "#A855F7",       // purple-500
  OKX: "#10B981",           // emerald-500
  Bitget: "#14B8A6",        // teal-500
  Bybit: "#F97316",         // orange-500 — must be hex: the funding area
                            // gradient appends an alpha suffix (`${color}33`),
                            // and CSS keyword "orange" would produce an
                            // invalid color that crashes zrender's
                            // CanvasGradient.addColorStop (page-level crash).
  Kraken: "#8B5CF6",        // violet-500
  Aster: "#F43F5E",         // rose-500
};

/**
 * Intraday intervals where funding settles sparsely inside each candle bucket
 * (e.g. one settlement per 8h within 4h/1h/5m buckets). Actual settlements are
 * drawn as visible points; buckets with sampleCount === 0 stay as gaps (no
 * fill, no interpolation, no joining across missing samples).
 */
const SETTLEMENT_POINT_INTERVALS: ReadonlySet<SearchChartInterval> = new Set(["4h", "1h", "5m"]);

/**
 * Genuinely sparse funding data: at least one actual settlement sample AND at
 * least one unavailable (sampleCount === 0) bucket. Dense/continuous data keeps
 * the plain line presentation even on intraday intervals.
 */
function isGenuinelySparseFunding(points: readonly FundingRatePoint[]): boolean {
  let hasActual = false;
  let hasGap = false;
  for (const point of points) {
    if (point.sampleCount === 0) {
      hasGap = true;
    } else {
      hasActual = true; // undefined or > 0 counts as an observed settlement
    }
    if (hasActual && hasGap) return true;
  }
  return hasActual && hasGap;
}

function formatPrice(value: number): string {
  if (value >= 10000) return value.toFixed(0);
  if (value >= 100) return value.toFixed(1);
  if (value >= 1) return value.toFixed(2);
  if (value >= 0.01) return value.toFixed(4);
  return value.toFixed(6);
}

function formatChangePercent(open: number, close: number): string {
  if (!Number.isFinite(open) || !Number.isFinite(close) || open === 0) return "N/A";
  const percent = ((close - open) / open) * 100;
  return `${percent >= 0 ? "+" : ""}${percent.toFixed(2)}%`;
}

function formatVolume(value: number): string {
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}K`;
  if (value >= 1) return value.toFixed(0);
  return value.toFixed(2);
}

function formatLabel(timestamp: number, interval: SearchChartInterval, timeZone: ChartTimeZone): string {
  if (interval === "1w" || interval === "1d") {
    return new Date(timestamp).toLocaleDateString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      timeZone: chartIntlTimeZone(timeZone),
    });
  }
  if (interval === "4h") {
    return new Date(timestamp).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hour12: false,
      timeZone: chartIntlTimeZone(timeZone),
    });
  }
  // 1h, 5m, 1m
  return new Date(timestamp).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: chartIntlTimeZone(timeZone),
  });
}

/**
 * Build axis labels with year info:
 * - 1w, 1d: every label gets a 2-digit year prefix → "26/04-20" (always visible)
 * - 4h: year shown only at year boundaries → "26/04-20 08" at Jan, else "04-20 08"
 * - 1h, 5m: no year, just time split across lines
 */
function buildYearAwareCategories(candles: SearchCandlePoint[], interval: SearchChartInterval, timeZone: ChartTimeZone) {
  return candles.map((c, i) => {
    const base = formatLabel(c.openTime, interval, timeZone); // "MM-DD" or "MM-DD HH"
    const yy = String(chartYear(c.openTime, timeZone)).slice(2);

    if (interval === "1w" || interval === "1d") {
      // Always show year on 1w/1d so user can continuously read it
      return `${yy}/${base}`;
    }
    if (interval === "4h") {
      // Year only at boundary — concise for dense charts
      const prevYear = i > 0 ? chartYear(candles[i - 1].openTime, timeZone) : null;
      const currYear = chartYear(c.openTime, timeZone);
      return prevYear !== currYear ? `${yy}/${base}` : base;
    }
    // 1h, 5m, 1m: split date and time onto two lines
    return base.replace(" ", "\n");
  });
}

// ==================== Component ====================

export default function SearchCandlesChart({
  symbol,
  exchange,
  exchangeColor,
  interval,
  candles,
  fundingRates,
  showVolume,
  provenance,
  timeSelection = null,
  onTimeSelectionChange,
  timeZone,
}: SearchCandlesChartProps) {
  const chartRef = useRef<HTMLDivElement | null>(null);
  const chartInstanceRef = useRef<echarts.ECharts | null>(null);
  const applySelectionRef = useRef<((selection: ChartTimeSelection | null, showTip?: boolean, zoomRange?: boolean) => void) | null>(null);
  const selectAtPixelRef = useRef<((point: [number, number]) => void) | null>(null);
  const pointerRef = useRef<{ pointerId: number; clientX: number; clientY: number; dragged: boolean } | null>(null);
  const selectionRef = useRef(timeSelection);
  const selectionChangeRef = useRef(onTimeSelectionChange);
  useEffect(() => { selectionRef.current = timeSelection; }, [timeSelection]);
  useEffect(() => { selectionChangeRef.current = onTimeSelectionChange; }, [onTimeSelectionChange]);

  useEffect(() => {
    if (!chartRef.current) return;

    const chart = echarts.init(chartRef.current);
    chartInstanceRef.current = chart;
    const themeColor = EXCHANGE_COLORS[exchange] || exchangeColor || "#3B82F6";
    const is1m = interval === "1m";
    const showAllSymbol = !is1m
      && SETTLEMENT_POINT_INTERVALS.has(interval)
      && isGenuinelySparseFunding(fundingRates);
    const fundingName = showAllSymbol ? "资金费率(结算点)" : "资金费率";

    const categories = candles.map((c) => formatLabel(c.openTime, interval, timeZone));
    const axisCategories = buildYearAwareCategories(candles, interval, timeZone);

    const candleSeries: CandleDatum[] = candles.map((candle) => {
      const open = Number(candle.open);
      const close = Number(candle.close);
      const low = Number(candle.low);
      const high = Number(candle.high);
      return { value: [open, close, low, high], raw: { open, close, low, high } };
    });

    const isTurnover = !showVolume;
    const subLabel = isTurnover ? "成交额" : "成交量";
    const subData = candles.map((candle) => {
      const parsed = isTurnover ? Number(candle.quoteVolume) : Number(candle.volume);
      const val = Number.isFinite(parsed) ? parsed : null;
      const open = Number(candle.open);
      const close = Number(candle.close);
      return {
        value: val,
        itemStyle: {
          color: close >= open ? "rgba(34, 197, 94, 0.5)" : "rgba(239, 68, 68, 0.5)",
        },
      };
    });

    // Funding rate data (only for non-1m intervals)
    // sampleCount === 0 marks a period with no funding samples: render a null gap
    // (no line segment, no fake 0%) while an observed zero still renders as 0%.
    const fundingData = is1m
      ? []
      : fundingRates.map((f) => ({
          value: f.sampleCount === 0 ? null : f.annualizedRate * 100,
          rawRate: f.rate,
        }));

    // Determine axis label interval based on data density
    const axisInterval = candles.length > 200
      ? Math.floor(candles.length / 8)
      : candles.length > 100
        ? Math.floor(candles.length / 6)
        : Math.max(0, Math.floor(candles.length / 8));

    // Build legend data
    const legendData: any[] = [
      { name: INTERVAL_LABELS[interval] },
      { name: subLabel },
    ];
    if (!is1m) {
      legendData.push({ name: fundingName });
    }

    // Build grid config
    const gridConfig = is1m
      ? [
          { left: 52, right: 18, top: 32, height: "62%" },
          { left: 52, right: 18, top: "78%", height: "18%" },
        ]
      : [
          { left: 52, right: 18, top: 32, height: "40%" },
          { left: 52, right: 18, top: "56%", height: "14%" },
          { left: 52, right: 18, top: "72%", height: "28%" },
        ];

    // Build axisPointer link
    const axisPointerLink = is1m
      ? [{ xAxisIndex: [0, 1] }]
      : [{ xAxisIndex: [0, 1, 2] }];

    // Build tooltip formatter
    const tooltipFormatter = (params: any) => {
      const items = Array.isArray(params) ? params : [params];
      const candleItem = items.find((item: any) => item.seriesType === "candlestick");
      const volumeItem = items.find((item: any) => item.seriesType === "bar" && item.seriesName === subLabel);
      const fundingItem = is1m
        ? null
        : items.find((item: any) => item.seriesType === "line");

      const dayNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
      const hoveredIndex = items[0]?.dataIndex ?? 0;
      const dayIndex = candles[hoveredIndex] ? chartWeekday(candles[hoveredIndex].openTime, timeZone) : -1;
      const dayOfWeek = dayIndex >= 0 ? dayNames[dayIndex] : "";

      const lines = [
        `<div style="font-weight:600;margin-bottom:6px;">${exchange} ${symbol} ${items[0]?.axisValueLabel ?? ""} ${dayOfWeek} · ${timeZone}</div>`,
      ];

      const cd = candleItem?.data as CandleDatum | undefined;
      if (cd?.raw) {
        lines.push(`开盘: ${formatPrice(cd.raw.open)}`);
        lines.push(`收盘: ${formatPrice(cd.raw.close)}`);
        lines.push(`涨跌幅: ${formatChangePercent(cd.raw.open, cd.raw.close)}`);
        lines.push(`最高: ${formatPrice(cd.raw.high)}`);
        lines.push(`最低: ${formatPrice(cd.raw.low)}`);
      }

      if (volumeItem) {
        const value = volumeItem.value == null ? Number.NaN : Number(volumeItem.value);
        lines.push(`${subLabel}: ${Number.isFinite(value) ? formatVolume(value) : "N/A"}`);
      }

      if (fundingItem && fundingItem.value != null) {
        const annualized = fundingItem.value as number;
        const rawRate = fundingItem.data?.rawRate as number | undefined;
        const annualizedStr = annualized >= 0 ? `+${annualized.toFixed(2)}%` : `${annualized.toFixed(2)}%`;
        const rawStr = rawRate !== undefined ? `${(rawRate * 100).toFixed(4)}%` : "N/A";
        lines.push(`年化资金费率: ${annualizedStr}`);
        lines.push(`区间累计费率: ${rawStr}`);
      } else if (!is1m && fundingRates[hoveredIndex]?.sampleCount === 0) {
        lines.push(`资金费率: 该时段无资金结算样本（图中留空，不填充、不插值）`);
      }

      return lines.join("<br/>");
    };

    // Build xAxis config
    const xAxisConfig = is1m
      ? [
          {
            type: "category",
            data: categories,
            boundaryGap: true,
            axisLine: { lineStyle: { color: "#4B5563" } },
            axisLabel: { color: "#9CA3AF", show: false },
            min: "dataMin",
            max: "dataMax",
          },
          {
            type: "category",
            gridIndex: 1,
            data: axisCategories,
            boundaryGap: true,
            axisLine: { lineStyle: { color: "#4B5563" } },
            axisLabel: {
              color: "#9CA3AF",
              interval: axisInterval,
              lineHeight: 14,
              margin: 22,
            },
            min: "dataMin",
            max: "dataMax",
          },
        ]
      : [
          {
            type: "category",
            data: categories,
            boundaryGap: true,
            axisLine: { lineStyle: { color: "#4B5563" } },
            axisLabel: { color: "#9CA3AF", show: false },
            min: "dataMin",
            max: "dataMax",
          },
          {
            type: "category",
            gridIndex: 1,
            data: axisCategories,
            boundaryGap: true,
            axisLine: { lineStyle: { color: "#4B5563" } },
            axisLabel: { color: "#9CA3AF", show: false },
            min: "dataMin",
            max: "dataMax",
          },
          {
            type: "category",
            gridIndex: 2,
            data: axisCategories,
            boundaryGap: true,
            axisLine: { lineStyle: { color: "#4B5563" } },
            axisLabel: {
              color: "#9CA3AF",
              interval: axisInterval,
              lineHeight: interval === "1d" || interval === "1w" ? 16 : 14,
              margin: 22,
            },
            min: "dataMin",
            max: "dataMax",
          },
        ];

    // Build yAxis config
    const yAxisConfig = is1m
      ? [
          {
            scale: true,
            position: "right",
            axisLine: { show: false },
            splitLine: { lineStyle: { color: "rgba(75, 85, 99, 0.35)" } },
            axisLabel: {
              color: "#9CA3AF",
              formatter: (value: number) => formatPrice(value),
            },
          },
          {
            gridIndex: 1,
            position: "right",
            axisLine: { show: false },
            splitLine: { lineStyle: { color: "rgba(75, 85, 99, 0.25)" } },
            axisLabel: {
              color: "#9CA3AF",
              formatter: (value: number) => formatVolume(value),
            },
          },
        ]
      : [
          {
            scale: true,
            position: "right",
            axisLine: { show: false },
            splitLine: { lineStyle: { color: "rgba(75, 85, 99, 0.35)" } },
            axisLabel: {
              color: "#9CA3AF",
              formatter: (value: number) => formatPrice(value),
            },
          },
          {
            gridIndex: 1,
            position: "right",
            axisLine: { show: false },
            splitLine: { lineStyle: { color: "rgba(75, 85, 99, 0.25)" } },
            axisLabel: {
              color: "#9CA3AF",
              formatter: (value: number) => formatVolume(value),
            },
          },
          {
            gridIndex: 2,
            position: "right",
            axisLine: { show: false },
            splitLine: { lineStyle: { color: "rgba(75, 85, 99, 0.15)" } },
            axisLabel: {
              color: "#9CA3AF",
              formatter: (value: number) => `${value.toFixed(1)}%`,
            },
          },
        ];

    // Build series config
    const seriesConfig: any[] = [
      {
        id: "exact-selection-candles",
        type: "candlestick",
        name: INTERVAL_LABELS[interval],
        data: candleSeries,
        itemStyle: {
          color: "#22C55E",
          color0: "#EF4444",
          borderColor: "#22C55E",
          borderColor0: "#EF4444",
        },
      },
      {
        type: "bar",
        name: subLabel,
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: subData,
        barMaxWidth: 12,
      },
    ];

    if (!is1m) {
      seriesConfig.push({
        type: "line",
        name: fundingName,
        xAxisIndex: 2,
        yAxisIndex: 2,
        data: fundingData,
        smooth: false,
        connectNulls: false,
        // Genuinely sparse intraday data: render every actual settlement as a
        // visible point (showAllSymbol) so isolated observations surrounded by
        // sampleCount-0 gaps stay discoverable. Dense data and 1d/1w keep the
        // continuous line with no symbols.
        symbol: showAllSymbol ? "circle" : "none",
        ...(showAllSymbol
          ? {
              showSymbol: true,
              showAllSymbol: true,
              symbolSize: 6,
              itemStyle: {
                color: themeColor,
                borderColor: "#0F172A",
                borderWidth: 1.5,
              },
            }
          : {}),
        lineStyle: {
          color: themeColor,
          width: 1.5,
        },
        areaStyle: {
          color: {
            type: "linear",
            x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [
              { offset: 0, color: `${themeColor}33` },
              { offset: 1, color: `${themeColor}05` },
            ],
          },
        },
        markLine: {
          silent: true,
          symbol: "none",
          data: [{ yAxis: 0 }],
          lineStyle: { color: "#6B7280", type: "dashed", width: 1 },
          label: { show: false },
        },
      });
    }

    chart.setOption({
      animation: false,
      backgroundColor: "transparent",
      legend: {
        data: legendData,
        top: 4,
        right: 18,
        textStyle: { color: "#9CA3AF", fontSize: 11 },
        itemWidth: 14,
        itemHeight: 10,
      },
      grid: gridConfig,
      axisPointer: {
        link: axisPointerLink,
      },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "cross" },
        backgroundColor: "rgba(17, 24, 39, 0.95)",
        borderColor: "#374151",
        textStyle: { color: "#E5E7EB" },
        formatter: tooltipFormatter,
      },
      dataZoom: [
        {
          type: "inside",
          xAxisIndex: is1m ? [0, 1] : [0, 1, 2],
          moveOnMouseMove: false,
        },
        {
          type: "slider",
          xAxisIndex: is1m ? [0, 1] : [0, 1, 2],
          bottom: 28,
          height: 16,
        },
      ],
      ...(typeof onTimeSelectionChange === "function" ? { brush: { brushType: "lineX", brushMode: "single", removeOnClick: false, xAxisIndex: is1m ? [0, 1] : [0, 1, 2], brushLink: "all" } } : {}),
      xAxis: xAxisConfig,
      yAxis: yAxisConfig,
      series: seriesConfig,
    });

    const openTimes = candles.map((candle) => candle.openTime);
    const focus = (selection: ChartTimeSelection | null, showTip = false, zoomRange = false) => {
      if (!selection) {
        chart.setOption({ series: [{ id: "exact-selection-candles", markArea: { data: [] } }] });
        if (openTimes.length > 0) chart.dispatchAction({ type: "dataZoom", startValue: 0, endValue: openTimes.length - 1 });
        return;
      }
      const indices = chartSelectionIndices(openTimes, selection);
      if (!indices) return;
      if (zoomRange) chart.dispatchAction({ type: "dataZoom", startValue: indices.startIndex, endValue: indices.endIndex });
      chart.setOption({ series: [{ id: "exact-selection-candles", markArea: { silent: true, itemStyle: { color: "rgba(34,211,238,.09)" }, label: { show: false }, data: [[{ xAxis: indices.startIndex }, { xAxis: indices.endIndex }]] } }] });
      chart.dispatchAction({ type: "downplay", seriesIndex: 0 });
      chart.dispatchAction({ type: "highlight", seriesIndex: 0, dataIndex: indices.cursorIndex });
      if (showTip) chart.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex: indices.cursorIndex });
    };
    applySelectionRef.current = focus;
    const commit = (first: number, second: number, showTip = false, zoomRange = false) => {
      const next = chartTimeSelectionFromIndices(openTimes, first, second);
      if (!next) return;
      selectionRef.current = next;
      chartRef.current?.focus({ preventScroll: true });
      selectionChangeRef.current?.(next);
      focus(next, showTip, zoomRange);
    };
    const brushEnd = (event: any) => {
      const selected = event?.areas?.[0]?.coordRange;
      if (Array.isArray(selected)) {
        commit(Math.round(selected[0]), Math.round(selected[1]), false, true);
        chart.dispatchAction({ type: "brush", areas: [] });
        chart.dispatchAction({ type: "takeGlobalCursor", key: "brush", brushOption: { brushType: "lineX", brushMode: "single" } });
      }
    };
    selectAtPixelRef.current = (point) => {
      if (!chart.containPixel({ gridIndex: 0 }, point) || openTimes.length === 0) return;
      const converted = chart.convertFromPixel({ xAxisIndex: 0 }, point);
      const value = Array.isArray(converted) ? converted[0] : converted;
      let index = typeof value === "number" ? Math.round(value) : categories.indexOf(String(value));
      const nearest = openTimes.reduce((best, _candle, candidate) => {
        const pixel = Number(chart.convertToPixel({ xAxisIndex: 0 }, candidate));
        return Number.isFinite(pixel) && Math.abs(pixel - point[0]) < Math.abs(Number(chart.convertToPixel({ xAxisIndex: 0 }, best)) - point[0]) ? candidate : best;
      }, Number.isFinite(index) && index >= 0 ? Math.max(0, Math.min(openTimes.length - 1, index)) : 0);
      index = Math.max(0, Math.min(openTimes.length - 1, nearest));
      commit(index, index, true, false);
    };
    if (typeof onTimeSelectionChange === "function") {
      chart.on("brushEnd", brushEnd);
      chart.dispatchAction({ type: "takeGlobalCursor", key: "brush", brushOption: { brushType: "lineX", brushMode: "single" } });
    }

    const resizeObserver = new ResizeObserver(() => {
      chart.resize();
    });
    resizeObserver.observe(chartRef.current);

    return () => {
      resizeObserver.disconnect();
      if (typeof onTimeSelectionChange === "function") chart.off("brushEnd", brushEnd);
      if (applySelectionRef.current === focus) applySelectionRef.current = null;
      selectAtPixelRef.current = null;
      if (chartInstanceRef.current === chart) chartInstanceRef.current = null;
      chart.dispose();
    };
  }, [symbol, exchange, exchangeColor, interval, candles, fundingRates, showVolume, onTimeSelectionChange, timeZone]);

  useEffect(() => { applySelectionRef.current?.(timeSelection); }, [timeSelection]);

  const is1m = interval === "1m";
  const isSparseFunding = !is1m
    && SETTLEMENT_POINT_INTERVALS.has(interval)
    && isGenuinelySparseFunding(fundingRates);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (typeof onTimeSelectionChange !== "function") return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const selection = moveChartTimeSelection(candles.map((candle) => candle.openTime), selectionRef.current, event.key, event.shiftKey);
    if (selection) { selectionRef.current = selection; selectionChangeRef.current?.(selection); applySelectionRef.current?.(selection, true); }
  };
  return (
    <div className="relative">
      <div ref={chartRef} {...(typeof onTimeSelectionChange === "function" ? { tabIndex: 0, role: "region", "aria-label": `${exchange} ${symbol} perpetual candlestick chart`, "aria-describedby": "perp-chart-instructions", onKeyDown, onPointerDownCapture: (event: React.PointerEvent<HTMLDivElement>) => { chartRef.current?.focus({ preventScroll: true }); pointerRef.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, dragged: false }; }, onPointerMoveCapture: (event: React.PointerEvent<HTMLDivElement>) => { const pointer = pointerRef.current; if (pointer?.pointerId === event.pointerId && Math.hypot(event.clientX - pointer.clientX, event.clientY - pointer.clientY) > 5) pointer.dragged = true; }, onPointerUpCapture: (event: React.PointerEvent<HTMLDivElement>) => { const pointer = pointerRef.current; pointerRef.current = null; if (!pointer || pointer.pointerId !== event.pointerId || pointer.dragged) return; const rect = chartRef.current?.getBoundingClientRect(); if (rect) selectAtPixelRef.current?.([event.clientX - rect.left, event.clientY - rect.top]); }, onPointerCancelCapture: () => { pointerRef.current = null; } } : {})} className="h-[520px] w-full rounded outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-800" />
      <ChartSourceCaption provenance={provenance} />
      {typeof onTimeSelectionChange === "function" && <><p id="perp-chart-instructions" className="sr-only">Drag across the chart to select an exact {timeZone} range. Click a candle to select it. Use left and right arrows to move, or Shift plus arrows to extend a range.</p><p className="mt-2 text-xs text-cyan-200/80">点击 K 线后可用方向键移动；Shift + 方向键扩展区间。</p><p aria-live="polite" className="mt-2 rounded border border-cyan-500/20 bg-cyan-950/20 px-3 py-1.5 text-xs text-cyan-100">{timeSelection ? `精确 ${timeZone} 区间：${formatChartTimeSelection(timeSelection, timeZone)}` : `精确 ${timeZone} 区间：预设可见范围`}</p></>}
      {/* 图表说明注释 */}
      <div className="mt-2 px-4 py-2 text-xs text-gray-500 bg-gray-900/50 rounded">
        <p className="font-medium text-gray-400 mb-1">📊 图表说明：</p>
        <p>• 主图：K线图，显示开盘/收盘/最高/最低价格</p>
        <p>• 副图1：{showVolume ? "成交量" : "成交额"}（可切换）</p>
        {!is1m && !isSparseFunding && <p>• 副图2：年化资金费率（%），0轴为参考线</p>}
        {!is1m && isSparseFunding && (
          <p>• 副图2：资金费率结算点（%）：圆点仅标记实际结算样本，仅在数据含缺失结算时段时启用（连续数据仍为连续线）；无样本时段留空，不填充、不插值</p>
        )}
        <p>• 1m间隔隐藏资金费率副图（资金费率按各合约结算周期统计）</p>
      </div>
    </div>
  );
}
