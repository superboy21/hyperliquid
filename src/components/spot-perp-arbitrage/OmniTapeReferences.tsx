"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { loadTapeHistories, loadTapeIndex, TAPE_BATCH, TAPE_REFRESH_MS, type TapeIndex } from "@/lib/adapters/omni-tape";
import type { TapeAverage, TapeEntry } from "@/lib/adapters/omni-tape-types";
import type { ArbitrageTableRow } from "@/lib/spot-perp-arbitrage";

export type TapeRow = ArbitrageTableRow & { tape?: TapeEntry };
const EMPTY: TapeIndex = {};
const PENDING = { loading: true };

export function useOmniTape(rows: ArbitrageTableRow[], expandedId: string | null, compare: string) {
  const [index, setIndex] = useState<TapeIndex>();
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [limit, setLimit] = useState(TAPE_BATCH);
  const [histories, setHistories] = useState<Map<string, TapeEntry>>(() => new Map());
  const completed = useRef(new Map<string, { refresh: number; interval: number }>());
  const [retry, setRetry] = useState(0);
  const omni = useMemo(() => rows.filter(row => row.exchange === "Variational Omni")
    .sort((a, b) => (b.quoteTurnover24h ?? -1) - (a.quoteTurnover24h ?? -1)), [rows]);
  const enabled = omni.length > 0;
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setRefresh(n => n + 1), TAPE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    loadTapeIndex(controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setIndex(data);
      setFailed(false);
    }, () => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [enabled, refresh]);

  const summaries = index ?? EMPTY;
  const expanded = omni.find(row => row.id === expandedId);
  const comparisonSymbol = expanded && expanded.pair !== compare ? compare : "";
  const symbols = useMemo(() => Object.keys(summaries).sort(), [summaries]);

  // Other venues stream updates into `rows`. Only change jobs if the actual
  // Omni tickers/intervals change, not on every unrelated table render.
  const targets = new Map<string, number>();
  if (comparisonSymbol) {
    const market = omni.find(row => row.pair === comparisonSymbol)?.market;
    targets.set(comparisonSymbol, market?.kind === "perp" ? market.source.fundingInterval || 0 : 0);
  }
  const batch = omni.slice(0, limit);
  if (expanded) batch.unshift(expanded);
  for (const row of batch) {
    if (row.market.kind === "perp") targets.set(row.pair, row.market.source.fundingInterval || 0);
  }
  const targetKey = JSON.stringify([...targets]);
  useEffect(() => {
    const requested = new Map<string, number>(JSON.parse(targetKey));
    const jobs = [...requested].filter(([symbol, interval]) => {
      const previous = completed.current.get(symbol);
      return previous?.refresh !== refresh || previous.interval !== interval;
    });
    if (!jobs.length) return;
    const controller = new AbortController();
    loadTapeHistories(jobs, controller.signal, (symbol, history) => {
      completed.current.set(symbol, { refresh, interval: requested.get(symbol)! });
      setHistories(current => new Map(current).set(symbol, history ? { history } : { error: true }));
    });
    return () => controller.abort();
  }, [targetKey, retry, refresh]);

  const entry = (symbol: string): TapeEntry => ({
    summary: summaries[symbol],
    ...(histories.get(symbol) ?? (targets.has(symbol) ? PENDING : undefined)),
  });
  const enriched: TapeRow[] = enabled ? rows.map(row =>
    row.exchange === "Variational Omni" ? { ...row, tape: entry(row.pair) } : row
  ) : rows;
  return {
    rows: enriched, enabled, symbols, comparisonSymbol,
    comparison: comparisonSymbol ? entry(comparisonSymbol) : undefined,
    retryHistory: (symbol: string) => {
      completed.current.delete(symbol);
      setHistories(current => new Map(current).set(symbol, PENDING));
      setRetry(n => n + 1);
    },
    failed: enabled && failed, retryIndex: () => { setFailed(false); setRefresh(n => n + 1); },
    remaining: Math.max(0, omni.length - limit),
    more: () => setLimit(n => n + TAPE_BATCH),
  };
}

export function TapeAverageCell({ average, swap, loading, delayed }: {
  average?: TapeAverage; swap: boolean; loading?: boolean; delayed: boolean;
}) {
  if (!average) return <span className="text-gray-500">{loading ? "…" : "--"}</span>;
  const { rate, shortRate, count, expected, wideCount, calendarUncertain } = average;
  const windowNote = swap ? "每次支付前 15 分钟内最后一次多空均有效的预测，按支付覆盖的日历天分摊费用并折算年化，包含周末"
    : wideCount === undefined
    ? "每期支付前 15 分钟内最后一次预测"
    : `取每期支付前最后一次有效预测。近 7 天限 15 分钟内，更早放宽至 60 分钟，其中 ${wideCount} 期提前超过 15 分钟`;
  const pct = (v: number) => <span className={`font-mono text-xs ${v > 0 ? "text-green-400" : v < 0 ? "text-red-400" : "text-gray-400"}`}>
    {v >= 0 ? "+" : ""}{(v * 100).toFixed(2)}%</span>;
  return (
    <div className="flex flex-col items-end whitespace-nowrap text-[10px] text-gray-400" title={
      `Omni Tape · ${windowNote}，非实际结算。${swap ? `有效 ${count} / ${expected} 个日历天。美东时间（ET）日历为估算，缺期及疑似节假日不补算。多空分列，不按单一费率排序。` : `有效 ${count} / 预计 ${expected} 期。按周期时长加权。`}覆盖不足 80% 或历史不足不显示。`
    }>
      {rate === null ? "--" : swap && shortRate !== null
        ? <><span>多 {pct(rate)}</span><span>空 {pct(shortRate)}</span></> : pct(rate)}
      <span className="text-[9px] text-amber-400">{delayed ? "延迟 · " : ""}{swap && calendarUncertain ? "日历待核" : rate === null ? "样本不足" : "预测年化"} {count}/{expected}{swap ? " 天" : ""}</span>
      {!swap && rate !== null && wideCount != null && wideCount > 0 && <span className="text-amber-400">宽窗口估算 · {wideCount} 期</span>}
    </div>
  );
}
