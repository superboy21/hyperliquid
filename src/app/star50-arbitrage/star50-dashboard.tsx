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

function isClosedReference(status: QuoteStatus | null | undefined, price: number | null | undefined, error: boolean) {
  return !error && status === "closed" && price != null && Number.isFinite(price) && price > 0;
}

export function FxEstimateNotice({ status, price, error, validEstimate }: { status: QuoteStatus | null | undefined; price: number | null | undefined; error: boolean; validEstimate: boolean }) {
  if (!validEstimate || !isClosedReference(status, price, error)) return null;
  return <p className="mt-2 text-xs leading-relaxed text-amber-300">估算基于外汇休市参考汇率，非实时汇率。</p>;
}

export function FxDetail({ snapshot, now, error }: { snapshot: Star50Snapshot | null; now: number; error: boolean }) {
  const closed = isClosedReference(snapshot?.fxStatus, snapshot?.fx?.price, error);
  const status = error ? "更新失败" : closed ? "休市参考 · 非实时" : snapshot?.fxStatus === "current" ? "当前报价" : snapshot?.fxStatus === "stale" ? "数据延迟" : "暂无可用报价";
  const official = snapshot?.valuationSource === "kraneshares";
  return <Detail label="USD / CNH" source="Yahoo Finance" value={number(snapshot?.fx?.price)} change={{ label: "汇率涨跌", value: snapshot?.fxChangePct }}><p>F₀ 基准 {number(snapshot?.fxAnchor?.price)} · {time(snapshot?.fxAnchor?.at)}</p><p>F₀ 为 15:59 分钟收盘，近似 16:00 UTC</p><p>F₁ {status} · {time(snapshot?.fx?.at)}{snapshot?.fx && ` · ${age(snapshot.fx.at, now)}`}</p><p>汇率涨跌 {percent(snapshot?.fxChangePct)} · 应用系数 {number(snapshot?.fxFactor, 6)}</p>{official && <p>系数用于旁列 MoneyDJ 估算，官方净值未调整。</p>}</Detail>;
}

function weekendDay(date: string | undefined): "周六" | "周日" | null {
  const day = date ? new Date(`${date}T00:00:00Z`).getUTCDay() : NaN;
  return day === 6 ? "周六" : day === 0 ? "周日" : null;
}

export function ReferenceCard({ snapshot, error }: { snapshot: Star50Snapshot | null; error: boolean }) {
  const official = snapshot?.valuationSource === "kraneshares";
  const valid = !error && snapshot?.estimatedNav != null && snapshot.issues.length === 0;
  const weekend = weekendDay(snapshot?.expectedNavDate);
  const fallbackReason = weekend
    ? `${snapshot?.expectedNavDate} 为${weekend}，美股休市，不产生当日净值。`
    : `数据源暂无 ${snapshot?.expectedNavDate} 的净值。`;
  const estimate = snapshot?.moneyDjEstimate;
  const estimateValid = !error && estimate?.value != null && Number.isFinite(estimate.value) && estimate.issues.length === 0;
  const estimateReasons = estimate?.issues.map((issue) => issue === "nav-unavailable" ? "MoneyDJ 净值暂不可用" : issue === "nav-date-mismatch" ? "MoneyDJ 净值日期不符合预期" : issues[issue]).join("、");
  return <section aria-labelledby="estimate-heading" className="mt-7 rounded-lg border border-gray-700 bg-gray-800/70 p-5 sm:p-7">
    <div className="flex flex-wrap items-start justify-between gap-5">
      <div>
        <div className="flex flex-wrap items-center gap-2"><h2 id="estimate-heading" className="text-sm font-medium text-gray-200">共同参考 · KSTR {official ? "官方净值" : "估算净值"}</h2><span className="rounded border border-violet-500/40 bg-violet-500/15 px-2 py-0.5 text-xs text-violet-300">{official ? "官网净值" : "非官方净值"}</span>{!official && !error && snapshot?.navFallback && <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-xs text-amber-300" title={fallbackReason}>基于 {snapshot.nav?.date ?? "上一份"} 净值</span>}</div>
        <div className="mt-5 flex items-baseline gap-2"><span className="font-mono text-4xl font-semibold tracking-tight text-white sm:text-5xl">{valid ? number(snapshot?.estimatedNav) : "—"}</span><span className="text-sm text-gray-400">USD / 份</span></div>
        {official ? <p className="mt-3 text-xs leading-relaxed text-gray-400">来源：<a className="text-violet-300 underline underline-offset-2 hover:text-violet-200" href="https://kraneshares.com/etf/kstr/" target="_blank" rel="noreferrer">KraneShares 官网</a> · 周五历史净值，非实时参考。<br />表格折溢价基准，未经汇率或指数调整。</p> : <><p className="mt-3 text-xs leading-relaxed text-gray-400">基准 NAV × (F₀ ÷ F₁) × (1 + 应用指数涨跌)</p><p className="mt-2 text-xs leading-relaxed text-gray-400">未采用官网净值时使用估算；周末无法取得最新周五官网净值时回退至估算。</p>{valid && snapshot?.navFallback && <p className="mt-2 text-xs leading-relaxed text-amber-300">{fallbackReason} 估算沿用 {snapshot.nav?.date} 净值，汇率基准仍取该日 15:59 UTC。</p>}<FxEstimateNotice status={snapshot?.fxStatus} price={snapshot?.fx?.price} error={error} validEstimate={valid} /></>}
      </div>
      {official && <div className="w-full border-t border-gray-700 pt-5 sm:w-auto sm:border-l sm:border-t-0 sm:pl-6 sm:pt-0">
        <h3 className="text-sm font-medium text-gray-200">KSTR 估算净值 <span className="ml-1 text-xs text-violet-300">非官方</span></h3>
        <div className="mt-5 flex items-baseline gap-2"><span className="font-mono text-4xl font-semibold tracking-tight text-white sm:text-5xl">{estimateValid ? number(estimate?.value) : "—"}</span><span className="text-sm text-gray-400">USD / 份</span></div>
        {!error && <><p className="mt-3 text-xs leading-relaxed text-gray-400">MoneyDJ 基准 NAV {number(estimate?.nav?.nav)} USD · {estimate?.nav?.date ?? "—"}<br />汇率基准 {time(estimate?.anchorTargetAt)}</p><p className="mt-2 text-xs leading-relaxed text-gray-400">基准 NAV × (F₀ ÷ F₁) × (1 + 应用指数涨跌)</p>{!estimateValid && <p className="mt-2 text-xs leading-relaxed text-amber-300">估值不可用：{estimateReasons || "估值数据暂不可用"}。</p>}<FxEstimateNotice status={snapshot?.fxStatus} price={snapshot?.fx?.price} error={error} validEstimate={estimateValid} /></>}
      </div>}
      <div className="rounded-lg border border-gray-700 bg-gray-900 px-4 py-3 text-xs leading-6 text-gray-400">
        <p>净值日期 <span className="ml-2 font-mono text-gray-200">{snapshot?.nav?.date ?? "—"}</span></p>
        {!official && <>{!weekend && <p>目标净值日 <span className="ml-2 font-mono text-gray-200">{snapshot?.expectedNavDate ?? "—"}</span></p>}<p>汇率基准 <span className="ml-2 font-mono text-gray-200">{time(snapshot?.anchorTargetAt)}</span></p></>}
      </div>
    </div>
  </section>;
}

export function NavDetail({ snapshot }: { snapshot: Star50Snapshot | null }) {
  const official = snapshot?.valuationSource === "kraneshares";
  return <Detail label={official ? "KSTR 官方净值" : "估算基准净值"} source={official ? "KraneShares" : "MoneyDJ"} value={`${number(snapshot?.nav?.nav)} USD`}><p>净值日期 {snapshot?.nav?.date ?? "—"}</p>{official ? <p>官网周五历史净值 · 非实时参考</p> : <><p>MoneyDJ 当日折溢价 {percent(snapshot?.nav?.premiumPct)} · 非本页估算</p><p>{!weekendDay(snapshot?.expectedNavDate) && `预期日期 ${snapshot?.expectedNavDate ?? "—"} · `}近30日净值数据</p></>}</Detail>;
}

export function IndexDetail({ snapshot, now }: { snapshot: Star50Snapshot | null; now: number }) {
  const official = snapshot?.valuationSource === "kraneshares";
  const appliedDiffers = snapshot?.index && snapshot.appliedIndexPct != null && Math.abs(snapshot.index.dailyChangePct - snapshot.appliedIndexPct) > 0.00001;
  return <Detail label="科创50指数" source="腾讯" value={number(snapshot?.index?.price, 2)} change={{ label: "行情涨跌", value: snapshot?.index?.dailyChangePct }}><p>行情涨跌 {percent(snapshot?.index?.dailyChangePct)} · 应用涨跌 {percent(snapshot?.appliedIndexPct)}</p>{official && <p>应用涨跌用于旁列 MoneyDJ 估算，官方净值未调整。</p>}<p>{snapshot?.index ? statusText[snapshot.index.status] : "暂无数据"} · {time(snapshot?.index?.at)}{snapshot?.index && ` · ${age(snapshot.index.at, now)}`}</p>{appliedDiffers && <p className="text-violet-300">{official ? "MoneyDJ基准净值" : "净值"}已包含部分指数表现，应用涨跌与行情涨跌不同。</p>}</Detail>;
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

  const shown = snapshot;
  return (
    <div className="overflow-x-clip">
      <div className="w-full px-3 pb-16 pt-9 sm:px-4 sm:pt-10 lg:px-5 xl:px-6">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-violet-300">Market monitor <span className="mx-2 text-gray-500">/</span> STAR 50</p>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-4xl">科创50套利观察</h1>
            <p className="mt-3 text-sm leading-relaxed text-gray-400">以同一参考净值为基准，对比现货和各交易所永续的最新价、中间价及各自折溢价。周末优先使用最新周五官网净值，否则使用估算。</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right text-xs leading-5 text-gray-400" aria-live="polite"><div>{loading ? "正在更新…" : error ? "更新失败" : "约每 60 秒更新"}</div><div>快照 {time(shown?.asOf)}</div></div>
            <button type="button" onClick={() => void refresh()} disabled={loading} className="rounded-lg border border-gray-700 bg-gray-900 px-4 py-2.5 text-sm text-gray-200 transition-colors hover:border-gray-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">刷新</button>
          </div>
        </div>

        {error && <div role="alert" className="mt-6 rounded-lg border border-amber-700/60 bg-amber-950/20 px-4 py-3 text-sm leading-relaxed text-amber-300">数据更新失败。{shown ? "以下保留上次快照供参考，折溢价已隐藏，请刷新重试。" : "暂时无法获取市场数据，请刷新重试。"}</div>}
        {!error && shown && shown.issues.length > 0 && <div role="status" className="mt-6 rounded-lg border border-amber-700/60 bg-amber-950/20 px-4 py-3 text-sm leading-relaxed text-amber-300">估算净值暂不可用：{shown.issues.map((issue) => issues[issue]).join("、")}。</div>}

        <ReferenceCard snapshot={shown} error={error} />

        <MarketTable snapshot={shown} old={error} />

        <section aria-labelledby="inputs-heading" className="mt-8 rounded-lg border border-gray-700 bg-gray-800/70 px-5 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-2 border-b border-gray-700 py-5"><div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-violet-300">The inputs</p><h2 id="inputs-heading" className="mt-1 text-base font-semibold text-white">计算依据</h2></div><p className="text-xs text-gray-400">各数据源更新时间可能不同</p></div>
          <div className="grid divide-y divide-gray-700 sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
            <div className="sm:pr-5"><NavDetail snapshot={shown} /></div>
            <div className="sm:pl-5 lg:px-5"><FxDetail snapshot={shown} now={now} error={error} /></div>
            <div className="sm:pr-5 lg:px-5"><IndexDetail snapshot={shown} now={now} /></div>
            <div className="sm:pl-5"><Detail label="USDC / USDT · Binance 现货" source="Binance" value={`${number(shown?.usdcUsdt?.price, 6)} USDT`}><p>中间价 · Bid {number(shown?.usdcUsdt?.bid, 6)} / Ask {number(shown?.usdcUsdt?.ask, 6)}</p><p>1 USDT = {number(shown?.usdPerUsdt, 6)} USD · USDC 按 USD 计算</p><p>{time(shown?.usdcUsdt?.at)}{shown?.usdcUsdt && ` · ${age(shown.usdcUsdt.at, now)}`}</p></Detail></div>
          </div>
        </section>
        <p className="mt-6 text-xs leading-relaxed text-gray-400">仅供市场观察，不代表可执行的套利收益。官网净值为历史参考，估算净值并非官方净值；价格未计入交易费用、滑点及资金费率。休市价格仅供参考。</p>
      </div>
    </div>
  );
}
