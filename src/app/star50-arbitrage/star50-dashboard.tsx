"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EstimateIssue, QuoteStatus, Star50Snapshot } from "@/lib/star50-arbitrage/types";
import { fetchClientBinance, mergeClientBinance } from "@/lib/star50-arbitrage/client-binance";
import MarketTable from "./market-table";

const issues: Record<EstimateIssue, string> = {
  "nav-unavailable": "官方净值暂不可用",
  "nav-date-mismatch": "官方净值日期不符合预期",
  "fx-anchor-missing": "缺少 16:00 UTC 汇率基准",
  "fx-unavailable": "最新汇率暂不可用",
  "fx-stale": "最新汇率已过期",
  "index-unavailable": "科创50指数暂不可用",
  "index-date-mismatch": "科创50指数日期不符合预期",
  "index-stale": "科创50指数数据已过期",
};

const statusText: Record<QuoteStatus, string> = {
  current: "报价正常",
  closed: "已休市 · 收盘参考",
  stale: "数据延迟",
  unavailable: "暂无数据",
};

function number(value: number | null | undefined, digits = 4) {
  return value != null && Number.isFinite(value) ? value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "—";
}

function percent(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${number(value, 2)}%`;
}

function time(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${new Intl.DateTimeFormat("zh-CN", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(value)} UTC`;
}

function age(value: number | null | undefined, now: number) {
  if (value == null) return "时间未知";
  const seconds = Math.max(0, Math.floor((now - value) / 1000));
  if (seconds < 60) return `${seconds} 秒前`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
  return `${Math.floor(seconds / 86400)} 天前`;
}

export function Detail({ label, source, value, change, children }: { label: string; source: string; value: string; change?: { label: string; value: number | null | undefined }; children: React.ReactNode }) {
  const changeValue = change?.value;
  const changeColor = changeValue != null && Number.isFinite(changeValue)
    ? changeValue > 0 ? "text-green-400" : changeValue < 0 ? "text-red-400" : "text-gray-400"
    : "text-gray-400";
  return <div className="min-w-0 py-4"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-medium text-gray-300">{label}</h3><span className="rounded border border-gray-700 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-gray-400">{source}</span></div><div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 font-mono text-xl"><span className="min-w-0 break-words text-white">{value}</span>{change && <span className={`whitespace-nowrap ${changeColor}`}><span className="sr-only">{change.label} </span>{percent(changeValue)}</span>}</div><div className="mt-2 space-y-1 text-xs leading-relaxed text-gray-400">{children}</div></div>;
}

export default function Dashboard() {
  const [snapshot, setSnapshot] = useState<Star50Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [now, setNow] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(false);

  const refresh = useCallback(async () => {
    if (controller.current) return;
    if (timer.current) clearTimeout(timer.current);
    const request = new AbortController();
    controller.current = request;
    setLoading(true);
    try {
      // Binance geo-blocks the deployment host but allows browser requests, so
      // its book, USDC/USDT bridge and statistics are fetched from this client
      // and merged into the server-built snapshot. The server snapshot stays
      // authoritative whenever the browser lane has no fresher data.
      const [snapshotResult, binanceResult] = await Promise.allSettled([
        fetch("/api/star50-arbitrage", { cache: "no-store", signal: request.signal }).then(async (response) => {
          if (!response.ok) throw new Error("Request failed");
          return await response.json() as Star50Snapshot;
        }),
        fetchClientBinance(Date.now(), request.signal),
      ]);
      if (snapshotResult.status === "rejected") throw snapshotResult.reason;
      const at = Date.now();
      const data = binanceResult.status === "fulfilled"
        ? mergeClientBinance(snapshotResult.value, binanceResult.value, at)
        : snapshotResult.value;
      if (mounted.current) {
        setSnapshot(data);
        setNow(at);
        setError(false);
      }
    } catch {
      if (mounted.current && !request.signal.aborted) setError(true);
    } finally {
      if (controller.current === request) controller.current = null;
      if (mounted.current && !request.signal.aborted) {
        setLoading(false);
        timer.current = setTimeout(refresh, 60_000);
      }
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
      controller.current?.abort();
      controller.current = null;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [refresh]);

  const validEstimate = !error && snapshot?.estimatedNav != null && snapshot.issues.length === 0;
  const shown = snapshot;
  const appliedDiffers = shown?.index && shown.appliedIndexPct != null && Math.abs(shown.index.dailyChangePct - shown.appliedIndexPct) > 0.00001;
  return (
    <div className="overflow-x-clip">
      <div className="w-full px-3 pb-16 pt-9 sm:px-4 sm:pt-10 lg:px-5 xl:px-6">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-violet-300">Market monitor <span className="mx-2 text-gray-500">/</span> STAR 50</p>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-4xl">科创50套利观察</h1>
            <p className="mt-3 text-sm leading-relaxed text-gray-400">以同一估算净值为基准，对比现货和各交易所永续的最新价、中间价及各自折溢价。</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right text-xs leading-5 text-gray-400" aria-live="polite"><div>{loading ? "正在更新…" : error ? "更新失败" : "约每 60 秒更新"}</div><div>快照 {time(shown?.asOf)}</div></div>
            <button type="button" onClick={() => void refresh()} disabled={loading} className="rounded-lg border border-gray-700 bg-gray-900 px-4 py-2.5 text-sm text-gray-200 transition-colors hover:border-gray-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">刷新</button>
          </div>
        </div>

        {error && <div role="alert" className="mt-6 rounded-lg border border-amber-700/60 bg-amber-950/20 px-4 py-3 text-sm leading-relaxed text-amber-300">数据更新失败。{shown ? "以下保留上次快照供参考，折溢价已隐藏，请刷新重试。" : "暂时无法获取市场数据，请刷新重试。"}</div>}
        {!error && shown && shown.issues.length > 0 && <div role="status" className="mt-6 rounded-lg border border-amber-700/60 bg-amber-950/20 px-4 py-3 text-sm leading-relaxed text-amber-300">估算净值暂不可用：{shown.issues.map((issue) => issues[issue]).join("、")}。</div>}

        <section aria-labelledby="estimate-heading" className="mt-7 rounded-lg border border-gray-700 bg-gray-800/70 p-5 sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div>
              <div className="flex flex-wrap items-center gap-2"><h2 id="estimate-heading" className="text-sm font-medium text-gray-200">共同参考 · KSTR 估算净值</h2><span className="rounded border border-violet-500/40 bg-violet-500/15 px-2 py-0.5 text-xs text-violet-300">非官方净值</span>{!error && shown?.navFallback && <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300" title={`${shown.expectedNavDate} 的净值尚未公布，暂用 ${shown.nav?.date ?? "上一份"} 净值估算`}>基于 {shown.nav?.date ?? "上一份"} 净值</span>}</div>
              <div className="mt-5 flex items-baseline gap-2"><span className="font-mono text-4xl font-semibold tracking-tight text-white sm:text-5xl">{validEstimate ? number(shown?.estimatedNav) : "—"}</span><span className="text-sm text-gray-400">USD / 份</span></div>
              <p className="mt-3 text-xs leading-relaxed text-gray-400">昨日 NAV × (F₀ ÷ F₁) × (1 + 科创50涨跌幅)</p>
              {validEstimate && shown?.navFallback && <p className="mt-2 text-xs leading-relaxed text-amber-300">目标净值日 {shown.expectedNavDate} 尚未公布（美股收盘后更新），暂用 {shown.nav?.date} 净值，汇率基准同步取该日 15:59 UTC。</p>}
            </div>
            <div className="rounded-lg border border-gray-700 bg-gray-900 px-4 py-3 text-xs leading-6 text-gray-400">
              <p>净值日期 <span className="ml-2 font-mono text-gray-200">{shown?.nav?.date ?? "—"}</span></p>
              <p>目标净值日 <span className="ml-2 font-mono text-gray-200">{shown?.expectedNavDate ?? "—"}</span></p>
              <p>汇率基准 <span className="ml-2 font-mono text-gray-200">{time(shown?.anchorTargetAt)}</span></p>
            </div>
          </div>
        </section>

        <MarketTable snapshot={shown} old={error} />

        <section aria-labelledby="inputs-heading" className="mt-8 rounded-lg border border-gray-700 bg-gray-800/70 px-5 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-2 border-b border-gray-700 py-5"><div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-violet-300">The inputs</p><h2 id="inputs-heading" className="mt-1 text-base font-semibold text-white">计算依据</h2></div><p className="text-xs text-gray-400">各数据源更新时间可能不同</p></div>
          <div className="grid divide-y divide-gray-700 sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
            <div className="sm:pr-5"><Detail label="昨日官方净值" source="MoneyDJ" value={`${number(shown?.nav?.nav)} USD`}><p>净值日期 {shown?.nav?.date ?? "—"}</p><p>MoneyDJ 当日折溢价 {percent(shown?.nav?.premiumPct)} · 非本页估算</p><p>预期日期 {shown?.expectedNavDate ?? "—"} · 近30日净值数据</p></Detail></div>
            <div className="sm:pl-5 lg:px-5"><Detail label="USD / CNH" source="Yahoo Finance" value={number(shown?.fx?.price)} change={{ label: "汇率涨跌", value: shown?.fxChangePct }}><p>F₀ 基准 {number(shown?.fxAnchor?.price)} · {time(shown?.fxAnchor?.at)}</p><p>F₀ 为 15:59 分钟收盘，近似 16:00 UTC</p><p>F₁ 最新 {time(shown?.fx?.at)}{shown?.fx && ` · ${age(shown.fx.at, now)}`}</p><p>汇率涨跌 {percent(shown?.fxChangePct)} · 应用系数 {number(shown?.fxFactor, 6)}</p></Detail></div>
            <div className="sm:pr-5 lg:px-5"><Detail label="科创50指数" source="腾讯" value={number(shown?.index?.price, 2)} change={{ label: "行情涨跌", value: shown?.index?.dailyChangePct }}><p>行情涨跌 {percent(shown?.index?.dailyChangePct)} · 应用涨跌 {percent(shown?.appliedIndexPct)}</p><p>{shown?.index ? statusText[shown.index.status] : "暂无数据"} · {time(shown?.index?.at)}{shown?.index && ` · ${age(shown.index.at, now)}`}</p>{appliedDiffers && <p className="text-violet-300">净值已包含部分指数表现，应用涨跌与行情涨跌不同。</p>}</Detail></div>
            <div className="sm:pl-5"><Detail label="USDC / USDT · Binance 现货" source="Binance" value={`${number(shown?.usdcUsdt?.price, 6)} USDT`}><p>中间价 · Bid {number(shown?.usdcUsdt?.bid, 6)} / Ask {number(shown?.usdcUsdt?.ask, 6)}</p><p>1 USDT = {number(shown?.usdPerUsdt, 6)} USD · USDC 按 USD 计算</p><p>{time(shown?.usdcUsdt?.at)}{shown?.usdcUsdt && ` · ${age(shown.usdcUsdt.at, now)}`}</p></Detail></div>
          </div>
        </section>
        <p className="mt-6 text-xs leading-relaxed text-gray-400">仅供市场观察，不代表可执行的套利收益。估算净值并非官方净值，价格未计入交易费用、滑点及资金费率。休市价格仅供参考。</p>
      </div>
    </div>
  );
}
