"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Comparison, EstimateIssue, LastPriceComparison, QuoteStatus, Star50Snapshot } from "@/lib/star50-arbitrage/types";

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

function Badge({ status }: { status: QuoteStatus }) {
  const color = status === "current" ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-300" : status === "closed" ? "border-blue-400/20 bg-blue-400/10 text-blue-300" : "border-amber-400/20 bg-amber-400/10 text-amber-300";
  return <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${color}`}><span className="h-1.5 w-1.5 rounded-full bg-current" />{statusText[status]}</span>;
}

type PriceMode = "mid" | "last";

function ComparisonCard({ title, ticker, source, comparison, last, unit, now, estimateUnavailable, snapshotOld }: { title: string; ticker: string; source: string; comparison: Comparison | undefined; last?: LastPriceComparison; unit: "USDT" | "USDC"; now: number; estimateUnavailable: boolean; snapshotOld: boolean }) {
  // Cards with a last-price alternative (the spot card) default to it; others always use the midpoint.
  const [mode, setMode] = useState<PriceMode>("last");
  const useLast = mode === "last" && last !== undefined;
  const active = useLast ? last : comparison;
  const status = active?.quote ? active.status : "unavailable";
  const premium = !estimateUnavailable && status !== "stale" && status !== "unavailable" ? active?.premiumPct : null;
  const tone = premium == null ? "text-slate-500" : premium > 0 ? "text-emerald-300" : premium < 0 ? "text-rose-300" : "text-slate-100";
  return (
    <article className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#101a2b] p-5 sm:p-6">
      <div className="absolute right-0 top-0 h-32 w-32 rounded-full bg-blue-500/[0.04] blur-3xl" />
      <div className="relative flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-xs font-medium tracking-[0.16em] text-slate-500">{ticker}</p><h3 className="mt-2 text-lg font-semibold text-white">{title}</h3></div>
        <div className="flex flex-wrap items-center gap-2">{snapshotOld && <span className="rounded-full border border-amber-400/20 bg-amber-400/10 px-2.5 py-1 text-xs text-amber-300">上次快照</span>}<Badge status={status} /></div>
      </div>
      {last !== undefined && (
        <div role="group" aria-label="折溢价计价方式" className="relative mt-4 inline-flex rounded-lg border border-white/10 bg-white/[0.03] p-0.5 text-xs">
          {([["last", "最新价"], ["mid", "中间价"]] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}
              className={`rounded-md px-3 py-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${mode === value ? "bg-blue-500/20 text-blue-100" : "text-slate-400 hover:text-slate-200"}`}>
              按{label}
            </button>
          ))}
        </div>
      )}
      <div className="relative mt-8 flex items-end gap-3">
        <span className={`font-mono text-4xl font-semibold tracking-tight sm:text-5xl ${tone}`}>{percent(premium)}</span>
        <span className={`mb-1 text-sm ${tone}`}>{premium == null ? "无法计算" : premium > 0 ? "溢价" : premium < 0 ? "折价" : "持平"}</span>
      </div>
      <p className="mt-2 text-xs text-slate-500">相对 KSTR 估算净值{status === "closed" ? " · 休市参考" : ""}</p>
      {premium == null && <p className="mt-2 text-xs text-amber-300/80">{snapshotOld ? "更新失败，折溢价已隐藏" : estimateUnavailable ? "估算净值不可用，无法计算折溢价" : unit === "USDT" && active?.quote && active.usdPrice == null ? "美元换算不可用，无法计算折溢价" : "当前报价无法用于计算折溢价"}</p>}
      <div className="mt-7 space-y-3 border-t border-white/[0.07] pt-4 text-sm">
        {useLast && <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><span className="text-slate-400">最新价</span><span className="font-mono text-xl text-white">{number(last?.quote?.price)} <span className="font-sans text-xs text-slate-500">{unit}</span></span></div>}
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><span className="text-slate-400">中间价</span><span className={`font-mono ${useLast ? "text-sm text-slate-300" : "text-xl text-white"}`}>{number(comparison?.quote?.price)} <span className="font-sans text-xs text-slate-500">{unit}</span></span></div>
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-slate-400"><span>Bid <span className="font-mono text-slate-200">{number(comparison?.quote?.bid)}</span></span><span>Ask <span className="font-mono text-slate-200">{number(comparison?.quote?.ask)}</span></span><span>价差 <span className="font-mono text-slate-200">{comparison?.spreadPct == null ? "—" : `${number(comparison.spreadPct, 2)}%`}</span></span></div>
        {unit === "USDT" && <div className="flex justify-between gap-4"><span className="text-slate-400">折合美元{useLast ? "（最新价）" : ""}</span><span className="font-mono text-slate-200">{number(active?.usdPrice)} <span className="font-sans text-xs text-slate-500">USD</span></span></div>}
        {unit === "USDC" && <div className="text-xs text-slate-500">按 USDC = USD 计算</div>}
        {unit === "USDT" && active?.quote && active.usdPrice == null && <p className="text-xs text-amber-300/80">USDC / USDT 换算暂不可用</p>}
        <div className="flex justify-between gap-4 text-xs"><span className="text-slate-500">{useLast ? "Bitget · 最新价" : source}</span><span className="text-right text-slate-400">{time(active?.quote?.at)}{active?.quote && ` · ${age(active.quote.at, now)}`}</span></div>
        {useLast && <p className="text-xs leading-relaxed text-slate-500">时间为行情快照时间；Bitget 未提供该笔成交的时间，休市时最新价可能来自较早成交。</p>}
      </div>
    </article>
  );
}

function Detail({ label, source, value, children }: { label: string; source: string; value: string; children: React.ReactNode }) {
  return <div className="min-w-0 py-4"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-medium text-slate-300">{label}</h3><span className="rounded border border-white/[0.08] px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-slate-500">{source}</span></div><p className="mt-3 break-words font-mono text-xl text-white">{value}</p><div className="mt-2 space-y-1 text-xs leading-relaxed text-slate-500">{children}</div></div>;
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
      const response = await fetch("/api/star50-arbitrage", { cache: "no-store", signal: request.signal });
      if (!response.ok) throw new Error("Request failed");
      const data: Star50Snapshot = await response.json();
      if (mounted.current) {
        setSnapshot(data);
        setNow(Date.now());
        setError(false);
      }
    } catch {
      if (mounted.current && !request.signal.aborted) setError(true);
    } finally {
      if (controller.current === request) controller.current = null;
      if (mounted.current && !request.signal.aborted) {
        setLoading(false);
        timer.current = setTimeout(refresh, 30_000);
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
  const perpetuals = [
    { venue: "binance", title: "Binance 永续", ticker: "KSTRUSDT", unit: "USDT" },
    { venue: "bitget", title: "Bitget 永续", ticker: "KSTRUSDT", unit: "USDT" },
    { venue: "okx", title: "OKX 永续", ticker: "KSTR-USDT-SWAP", unit: "USDT" },
    { venue: "gate", title: "Gate 永续", ticker: "KSTR_USDT", unit: "USDT" },
    { venue: "hyperliquid", title: "Hyperliquid 永续", ticker: "xyz:KSTR", unit: "USDC" },
  ] as const;

  return (
    <div className="relative overflow-hidden">
      <div aria-hidden="true" className="pointer-events-none absolute -top-40 right-0 h-96 w-96 rounded-full bg-blue-600/10 blur-[110px]" />
      <div className="relative mx-auto max-w-7xl px-4 pb-16 pt-9 sm:px-6 sm:pt-12 lg:px-8">
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-blue-400">Market monitor <span className="mx-2 text-slate-700">/</span> STAR 50</p>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-4xl">科创50套利观察</h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">一个估算净值，对比现货与各交易所永续中间价的折溢价。</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right text-xs leading-5 text-slate-500" aria-live="polite"><div>{loading ? "正在更新…" : error ? "更新失败" : "约每 30 秒更新"}</div><div>快照 {time(shown?.asOf)}</div></div>
            <button type="button" onClick={() => void refresh()} disabled={loading} className="rounded-lg border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400">刷新</button>
          </div>
        </div>

        {error && <div role="alert" className="mt-6 rounded-xl border border-amber-400/25 bg-amber-400/10 px-4 py-3 text-sm leading-relaxed text-amber-200">数据更新失败。{shown ? "以下保留上次快照供参考，折溢价已隐藏，请刷新重试。" : "暂时无法获取市场数据，请刷新重试。"}</div>}
        {!error && shown && shown.issues.length > 0 && <div role="status" className="mt-6 rounded-xl border border-amber-400/25 bg-amber-400/10 px-4 py-3 text-sm leading-relaxed text-amber-200">估算净值暂不可用：{shown.issues.map((issue) => issues[issue]).join("、")}。</div>}

        <section aria-labelledby="estimate-heading" className="relative mt-7 overflow-hidden rounded-2xl border border-blue-400/20 bg-gradient-to-br from-[#142b4b] via-[#111f38] to-[#121b30] p-5 sm:p-7">
          <div aria-hidden="true" className="absolute -right-10 -top-24 h-64 w-64 rounded-full border border-blue-300/[0.08] shadow-[0_0_0_40px_rgba(96,165,250,0.025),0_0_0_80px_rgba(96,165,250,0.02)]" />
          <div className="relative flex flex-wrap items-start justify-between gap-5">
            <div>
              <div className="flex flex-wrap items-center gap-2"><h2 id="estimate-heading" className="text-sm font-medium text-blue-200">共同参考 · KSTR 估算净值</h2><span className="rounded-full border border-blue-300/20 bg-blue-400/10 px-2 py-0.5 text-xs text-blue-200">非官方净值</span></div>
              <div className="mt-5 flex items-baseline gap-2"><span className="font-mono text-4xl font-semibold tracking-tight text-white sm:text-5xl">{validEstimate ? number(shown?.estimatedNav) : "—"}</span><span className="text-sm text-blue-200/70">USD / 份</span></div>
              <p className="mt-3 text-xs leading-relaxed text-slate-400">昨日 NAV × (F₀ ÷ F₁) × (1 + 科创50涨跌幅)</p>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-[#0b1729]/50 px-4 py-3 text-xs leading-6 text-slate-400">
              <p>净值日期 <span className="ml-2 font-mono text-slate-200">{shown?.nav?.date ?? "—"}</span></p>
              <p>汇率基准 <span className="ml-2 font-mono text-slate-200">{time(shown?.anchorTargetAt)}</span></p>
            </div>
          </div>
        </section>

        <div className="mb-3 mt-8 flex flex-wrap items-baseline justify-between gap-3"><h2 className="text-sm font-semibold text-slate-200">现货对比</h2><span className="text-xs text-slate-500">折溢价 = 美元价格 ÷ 估算净值 − 1（现货默认最新价，永续用中间价）</span></div>
        <section aria-label="现货折溢价对比" className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          <ComparisonCard title="现货 · Bitget rToken rKSTR/USDT" ticker="RKSTRUSDT" source="Bitget · 买一 / 卖一" comparison={shown?.spot} last={shown?.spotLast} unit="USDT" now={now} estimateUnavailable={!validEstimate} snapshotOld={error && !!shown} />
        </section>
        <h2 className="mb-3 mt-8 text-sm font-semibold text-slate-200">永续对比</h2>
        <section aria-label="永续折溢价对比" className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {perpetuals.map((market) => <ComparisonCard key={market.venue} title={market.title} ticker={market.ticker} source={`${market.title.replace(" 永续", "")} · 买一 / 卖一`} comparison={shown?.perps?.find((item) => item.venue === market.venue && item.symbol === market.ticker)} unit={market.unit} now={now} estimateUnavailable={!validEstimate} snapshotOld={error && !!shown} />)}
        </section>

        <section aria-labelledby="inputs-heading" className="mt-8 rounded-2xl border border-white/[0.08] bg-[#0f1929] px-5 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-2 border-b border-white/[0.07] py-5"><div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-blue-400">The inputs</p><h2 id="inputs-heading" className="mt-1 text-base font-semibold text-white">计算依据</h2></div><p className="text-xs text-slate-500">各数据源更新时间可能不同</p></div>
          <div className="grid divide-y divide-white/[0.07] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
            <div className="sm:pr-5"><Detail label="昨日官方净值" source="MoneyDJ" value={`${number(shown?.nav?.nav)} USD`}><p>净值日期 {shown?.nav?.date ?? "—"}</p><p>MoneyDJ 当日折溢价 {percent(shown?.nav?.premiumPct)} · 非本页估算</p><p>预期日期 {shown?.expectedNavDate ?? "—"} · 近30日净值数据</p></Detail></div>
            <div className="sm:pl-5 lg:px-5"><Detail label="USD / CNH" source="Yahoo Finance" value={number(shown?.fx?.price)}><p>F₀ 基准 {number(shown?.fxAnchor?.price)} · {time(shown?.fxAnchor?.at)}</p><p>F₀ 为 15:59 分钟收盘，近似 16:00 UTC</p><p>F₁ 最新 {time(shown?.fx?.at)}{shown?.fx && ` · ${age(shown.fx.at, now)}`}</p><p>汇率涨跌 {percent(shown?.fxChangePct)} · 应用系数 {number(shown?.fxFactor, 6)}</p></Detail></div>
            <div className="sm:pr-5 lg:px-5"><Detail label="科创50指数" source="腾讯" value={number(shown?.index?.price, 2)}><p>行情涨跌 {percent(shown?.index?.dailyChangePct)} · 应用涨跌 {percent(shown?.appliedIndexPct)}</p><p>{shown?.index ? statusText[shown.index.status] : "暂无数据"} · {time(shown?.index?.at)}{shown?.index && ` · ${age(shown.index.at, now)}`}</p>{appliedDiffers && <p className="text-blue-300/80">净值已包含部分指数表现，应用涨跌与行情涨跌不同。</p>}</Detail></div>
            <div className="sm:pl-5"><Detail label="USDC / USDT · Binance 现货" source="Binance" value={`${number(shown?.usdcUsdt?.price, 6)} USDT`}><p>中间价 · Bid {number(shown?.usdcUsdt?.bid, 6)} / Ask {number(shown?.usdcUsdt?.ask, 6)}</p><p>1 USDT = {number(shown?.usdPerUsdt, 6)} USD · USDC 按 USD 计算</p><p>{time(shown?.usdcUsdt?.at)}{shown?.usdcUsdt && ` · ${age(shown.usdcUsdt.at, now)}`}</p></Detail></div>
          </div>
        </section>
        <p className="mt-6 text-xs leading-relaxed text-slate-500">仅供市场观察，不代表可执行的套利收益。估算净值并非官方净值，价格未计入交易费用、滑点及资金费率。休市价格仅供参考。</p>
      </div>
    </div>
  );
}
