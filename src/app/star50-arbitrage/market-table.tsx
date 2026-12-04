"use client";

import { useEffect, useMemo, useState } from "react";
import type { Comparison, Star50Impact, Star50MarketMetrics, Star50Snapshot } from "@/lib/star50-arbitrage/types";
import { compareLastPrice } from "@/lib/star50-arbitrage/model";
import { loadClientBinanceImpact, mergeClientBinanceImpact } from "@/lib/star50-arbitrage/client-binance-impact";
import { formatAnnualizedRate, formatVolume } from "@/lib/types";
import { toDisplaySymbol } from "@/lib/symbol-mapping";

type Field = "venue" | "mid" | "indexPrice" | "change24hPct" | "premiumIndexPct" | "predictedRate" | "turnover24h" | "openInterestValue" | "spread" | "latestSettlementRate" | "average2d" | "average7d" | "average30d";
type Row = { comparison: Comparison; metrics: Star50MarketMetrics | undefined; spot: boolean };
const names: Record<string, string> = { binance: "Binance", bitget: "Bitget", okx: "OKX", gate: "Gate.io", hyperliquid: "Hyperliquid" };
// Kept in sync with the /search selector without importing its server-backed module.
const presets: readonly number[] = [200, 1000, 3000, 5000, 10000];
const dots: Record<string, string> = { binance: "bg-yellow-400", bitget: "bg-teal-400", okx: "bg-emerald-400", gate: "bg-cyan-400", hyperliquid: "bg-blue-400" };
function displayPair(c: Comparison, spot: boolean) {
  if (c.venue === "hyperliquid") return toDisplaySymbol(c.symbol);
  if (c.venue === "binance" && !spot) return c.symbol;
  const base = c.symbol.replace(/-SWAP$/, "").replace(new RegExp(`[-_]?${c.quoteCurrency}$`), "");
  return spot ? `${base}/${c.quoteCurrency}` : base;
}
const fmt = (n: number | null | undefined, digits = 4) => n != null && Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits }) : "—";
const pct = (n: number | null | undefined, digits = 2) => n != null && Number.isFinite(n) ? `${n > 0 ? "+" : ""}${fmt(n, digits)}%` : "—";
const tone = (n: number | null | undefined) => n == null ? "text-gray-600" : n > 0 ? "text-green-400" : n < 0 ? "text-red-400" : "text-gray-400";
const valid = (n: number | null | undefined): n is number => n != null && Number.isFinite(n);
const annualize = (n: number | null | undefined, interval: number | null | undefined) =>
  valid(n) && valid(interval) && interval > 0 ? n * 24 * 365 / interval : null;

/** The book timestamp is independent of last price, funding and other metrics. */
export function bookAge(at: number | null | undefined, now: number | null): string {
  if (!valid(at) || at <= 0 || !valid(now) || at > now) return "盘口时间未知";
  return `盘口报价 ${Math.floor((now - at) / 1000)}秒前`;
}

export default function MarketTable({ snapshot, old }: { snapshot: Star50Snapshot | null; old: boolean }) {
  const [sort, setSort] = useState<{ field: Field; desc: boolean }>({ field: "turnover24h", desc: true });
  const [mode, setMode] = useState<"top" | "impact">("top");
  const [budget, setBudget] = useState(3000);
  const [editing, setEditing] = useState(false);
  const [custom, setCustom] = useState("3000");
  const [customError, setCustomError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState<number | null>(null);
  const [impactResult, setImpactResult] = useState<{ snapshot: Star50Snapshot; budget: number; revision: number; data: Star50Impact | null; error: boolean } | null>(null);
  const impactCurrent = !old && impactResult?.snapshot === snapshot && impactResult?.budget === budget && impactResult.revision === revision ? impactResult : null;
  const impact = impactCurrent?.data;
  const impactState = old ? "old" : !impactCurrent ? "loading" : impactCurrent.error ? "error" : "ready";

  useEffect(() => {
    if (!snapshot) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [snapshot]);

  useEffect(() => {
    if (mode !== "impact" || !snapshot || old) return;
    const controller = new AbortController();
    // Binance fapi is blocked at the deployment host but reachable from the
    // browser (same direct-first lane /search uses), so fetch its depth here
    // and merge it over the server map which omits a reachable value.
    Promise.all([
      fetch(`/api/star50-arbitrage/impact?notional=${budget}`, { cache: "no-store", signal: controller.signal })
        .then((response) => { if (!response.ok) throw new Error("impact"); return response.json() as Promise<Star50Impact>; }),
      loadClientBinanceImpact(budget, controller.signal),
    ])
      .then(([data, binance]) => {
        if (controller.signal.aborted) return;
        setImpactResult({ snapshot, budget, revision, data: binance === null ? data : mergeClientBinanceImpact(data, binance), error: false });
      })
      .catch(() => { if (!controller.signal.aborted) setImpactResult({ snapshot, budget, revision, data: null, error: true }); });
    return () => controller.abort();
  }, [mode, budget, snapshot, old, revision]);

  const commitBudget = (amount: number) => {
    if (!Number.isFinite(amount) || amount < 1 || amount > 1_000_000) {
      setCustomError(true);
      return;
    }
    setBudget(amount);
    setRevision((n) => n + 1);
    setEditing(false);
    setCustomError(false);
  };

  const rows = useMemo(() => snapshot ? [snapshot.spot, ...snapshot.perps].map((comparison, i) => ({
    comparison, spot: i === 0, metrics: snapshot.metrics?.[`${comparison.venue}:${comparison.symbol}`],
  })) : [], [snapshot]);
  const impactFor = (row: Row) => impact?.[`${row.comparison.venue}:${row.comparison.symbol}`];
  const spread = (row: Row) => {
    const result = impactFor(row);
    return mode === "top" ? row.comparison.spreadPct : result && typeof result === "object" ? result.spreadPct : null;
  };
  const value = (row: Row, field: Field): string | number | null => {
    const { comparison: c, metrics: m } = row;
    if (field === "venue") return names[c.venue] ?? c.venue;
    if (field === "mid") return c.quote?.price ?? null;
    if (field === "spread") return spread(row);
    const n = m?.[field] ?? null;
    if (field === "predictedRate" || field === "latestSettlementRate") return annualize(n, m?.fundingIntervalHours);
    if ((field === "turnover24h" || field === "openInterestValue") && valid(n)) {
      const factor = c.quoteCurrency === "USDC" ? 1 : snapshot?.usdPerUsdt;
      return valid(factor) && factor > 0 ? n * factor : null;
    }
    return n;
  };
  const sorted = rows.map((row, index) => ({ row, index })).sort((a, b) => {
    const av = value(a.row, sort.field), bv = value(b.row, sort.field);
    const am = av == null || (typeof av === "number" && !Number.isFinite(av));
    const bm = bv == null || (typeof bv === "number" && !Number.isFinite(bv));
    if (am || bm) return am === bm ? a.index - b.index : am ? 1 : -1;
    const diff = typeof av === "string" && typeof bv === "string" ? av.localeCompare(bv) : Number(av) - Number(bv);
    return (sort.desc ? -diff : diff) || a.index - b.index;
  });
  const toggle = (field: Field) => setSort((s) => s.field === field ? { field, desc: !s.desc } : { field, desc: field !== "venue" });
  const header = (label: string, field: Field) => <button type="button" onClick={() => toggle(field)} className="whitespace-nowrap rounded hover:text-gray-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400">{label} <span className={sort.field === field ? "text-gray-300" : "text-gray-600"}>{sort.field === field ? sort.desc ? "↓" : "↑" : "↕"}</span></button>;
  // Compact like /search so all 15 columns fit a normal desktop width.
  const th = "px-1.5 py-2 text-right align-top text-[11px] font-medium text-gray-400";
  const td = "whitespace-nowrap px-1.5 py-1.5 text-right align-middle font-mono text-[11px] text-gray-300";
  const rate = (n: number | null | undefined, interval: number | null | undefined) => {
    if (!valid(n)) return "—";
    const yearly = annualize(n, interval);
    return <><span title="年化资金费率">{valid(yearly) && valid(interval) ? formatAnnualizedRate(n, interval * 3600) : "—"}</span><span title="该期资金费率" className="block text-[10px] text-gray-500">{pct(n * 100, 4)}</span></>;
  };
  return <section aria-labelledby="markets-heading" className="mt-8 min-w-0">
    <div className="mb-3 flex flex-wrap items-end justify-between gap-2"><div><p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-violet-400">Markets</p><h2 id="markets-heading" className="mt-1 text-base font-semibold text-gray-100">现货与永续对比</h2></div><p className="text-xs text-gray-500">折溢价 = 美元价格 ÷ 估算净值 − 1 · 横向滚动查看更多</p></div>
    {old && snapshot && <p className="mb-2 text-xs text-amber-300">已过期 · 上次快照，折溢价已隐藏</p>}
    <div tabIndex={0} role="region" aria-label="现货与永续市场表，可横向滚动" className="max-w-full overflow-x-auto rounded-lg border border-gray-700 bg-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400">
      <table className="w-full min-w-max border-collapse">
        <thead><tr className="border-b border-gray-700 bg-gray-800/95">
          <th scope="col" aria-sort={sort.field === "venue" ? sort.desc ? "descending" : "ascending" : "none"} className={`${th} text-left`}>{header("交易所", "venue")}</th>
          <th scope="col" className={`${th} whitespace-nowrap text-left`}>交易对</th>
          <th scope="col" className={`${th} whitespace-nowrap`}>最新价</th>
          {([["中间价", "mid"], ["指数价格", "indexPrice"], ["24h涨跌", "change24hPct"]] as const).map(([label, field]) => <th key={field} scope="col" aria-sort={sort.field === field ? sort.desc ? "descending" : "ascending" : "none"} className={th}>{header(label, field)}</th>)}
          <th scope="col" aria-sort={sort.field === "premiumIndexPct" ? sort.desc ? "descending" : "ascending" : "none"} className={th}>{header("溢价指数", "premiumIndexPct")}<span className="mt-1 block text-[10px] text-gray-600" title="仅显示交易所官方溢价指数">自适应 · 官方</span></th>
          {([["预测费率", "predictedRate"], ["24h成交额", "turnover24h"], ["持仓价值", "openInterestValue"]] as const).map(([label, field]) => <th key={field} scope="col" aria-sort={sort.field === field ? sort.desc ? "descending" : "ascending" : "none"} className={th}>{header(label, field)}</th>)}
          <th scope="col" aria-sort={sort.field === "spread" ? sort.desc ? "descending" : "ascending" : "none"} className={th}>{header("买卖价差", "spread")}<div className="mt-1 flex justify-end"><div className="inline-flex rounded border border-gray-600 bg-gray-900/70 p-0.5" aria-label="价差类型">{(["top", "impact"] as const).map((v) => <button key={v} type="button" aria-pressed={mode === v} onClick={() => { if (v !== mode) { setRevision((n) => n + 1); setMode(v); } }} className={`rounded px-1.5 py-0.5 text-[9px] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-indigo-300 ${mode === v ? v === "top" ? "bg-blue-500/25 text-blue-300" : "bg-orange-500/25 text-orange-300" : "text-gray-500 hover:text-gray-300"}`}>{v === "top" ? "Top" : "Impact"}</button>)}</div></div>{mode === "impact" && <div className="mt-1.5 flex items-center justify-end gap-1">
            <select aria-label="Impact 名义金额" value={editing ? "custom" : String(budget)} onChange={(e) => { if (e.target.value === "custom") { setCustom(String(budget)); setCustomError(false); setEditing(true); } else commitBudget(Number(e.target.value)); }} className="rounded border border-gray-600 bg-gray-900 px-1 py-0.5 text-[9px] text-gray-300 outline-none focus:border-indigo-400">{presets.map((n) => <option key={n} value={n}>${n}</option>)}{!editing && !presets.includes(budget) && <option value={budget}>${budget}</option>}<option value="custom">自定义</option></select>
            {editing && <><input type="number" min="1" max="1000000" step="any" value={custom} onChange={(e) => { setCustom(e.target.value); setCustomError(false); }} onKeyDown={(e) => { if (e.key === "Enter") commitBudget(Number(custom)); if (e.key === "Escape") { setEditing(false); setCustomError(false); } }} aria-label="自定义 Impact 名义金额" aria-invalid={customError} aria-describedby={customError ? "impact-error" : undefined} className="w-20 rounded border border-gray-600 bg-gray-900 px-1 py-0.5 text-[9px] text-gray-200 outline-none focus:border-indigo-400" /><button type="button" aria-label="应用自定义 Impact 金额" onClick={() => commitBudget(Number(custom))} className="rounded text-emerald-400 hover:text-emerald-200 focus-visible:ring-1 focus-visible:ring-emerald-300">✓</button><button type="button" aria-label="取消自定义 Impact 金额" onClick={() => { setEditing(false); setCustomError(false); }} className="rounded text-gray-400 hover:text-white focus-visible:ring-1 focus-visible:ring-indigo-300">×</button></>}
          </div>}{customError && <span id="impact-error" role="alert" className="mt-1 block text-[10px] text-red-400">请输入 1 至 1,000,000</span>}</th>
          <th scope="col" className={`${th} whitespace-nowrap`}>结算周期</th>
          {([["最新结算费率", "latestSettlementRate"], ["平均 2 天", "average2d"], ["平均 7 天", "average7d"], ["平均 30 天", "average30d"]] as const).map(([label, field]) => <th key={field} scope="col" aria-sort={sort.field === field ? sort.desc ? "descending" : "ascending" : "none"} className={th}>{header(label, field)}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-gray-700">{!sorted.length && <tr><td colSpan={16} className="px-4 py-10 text-center text-sm text-gray-500">{old ? "暂无市场数据" : "正在加载市场数据…"}</td></tr>}{sorted.map(({ row }) => {
          const { comparison: c, metrics: m, spot } = row;
          const lastComparison = spot ? snapshot?.spotLast : snapshot && compareLastPrice(m?.last ?? null, c.quoteCurrency, snapshot.usdPerUsdt, !old && snapshot.issues.length === 0 ? snapshot.estimatedNav : null, snapshot.asOf);
          const last = lastComparison?.quote;
          const lastFresh = lastComparison?.status === "current" || lastComparison?.status === "closed";
          const lastPremium = !old && snapshot?.issues.length === 0 && lastFresh ? lastComparison?.premiumPct : null;
          const midPremium = !old && snapshot?.issues.length === 0 && c.status !== "stale" && c.status !== "unavailable" ? c.premiumPct : null;
          const result = impactFor(row);
          const status = c.status === "stale" ? "数据延迟" : c.status === "unavailable" ? "暂无数据" : c.status === "closed" ? "已休市" : "报价正常";
          return <tr key={`${c.venue}:${c.symbol}`} className="transition-colors motion-reduce:transition-none hover:bg-gray-700/50">
            <td className={`${td} text-left font-sans`}><span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${dots[c.venue] ?? "bg-gray-400"}`} />{names[c.venue] ?? c.venue}<span className="mt-1 block text-[10px] text-gray-500">{status}<span className="mx-1 text-gray-600">·</span>{bookAge(c.quote?.at, now)}</span></td>
            <td className={`${td} text-left font-sans`}><span className="text-xs font-medium text-white" title={c.symbol}>{displayPair(c, spot)}</span> <span className={`rounded px-1 py-0.5 text-[8px] font-semibold uppercase tracking-wide ${spot ? "bg-emerald-500/15 text-emerald-300" : "bg-indigo-500/15 text-indigo-300"}`}>{spot ? "Spot" : "Perp"}</span></td>
            <td className={td} title={`最新价 · ${c.quoteCurrency} · ${last ? new Date(last.at).toISOString() : "暂无时间"}${last && !lastFresh ? " · 数据延迟" : ""}`}>{fmt(last?.price)}<span className={`mt-1 block ${last && !lastFresh ? "text-amber-300" : tone(lastPremium)}`}>{last && !lastFresh ? "数据延迟" : <>{pct(lastPremium)} <span className="font-sans text-[10px]">折溢价</span></>}</span></td>
            <td className={td} title={`买一 / 卖一 · ${c.quoteCurrency} · ${c.quote ? new Date(c.quote.at).toISOString() : "暂无时间"} · ${status}`}>{fmt(c.quote?.price)}<span className={`mt-1 block ${tone(midPremium)}`}>{pct(midPremium)} <span className="font-sans text-[10px]">折溢价</span></span></td>
            <td className={td}>{fmt(m?.indexPrice)}</td><td className={`${td} ${tone(m?.change24hPct)}`}>{pct(m?.change24hPct)}</td><td className={`${td} ${tone(m?.premiumIndexPct)}`}>{pct(m?.premiumIndexPct, 4)}</td>
            <td className={`${td} ${tone(m?.predictedRate)}`}>{rate(m?.predictedRate, m?.fundingIntervalHours)}</td>
            <td className={td} title={`24h成交额 · ${c.quoteCurrency}`}>{valid(m?.turnover24h) ? formatVolume(m.turnover24h) : "—"}</td>
            <td className={td} title={`持仓价值 · ${c.quoteCurrency}`}>{valid(m?.openInterestValue) ? formatVolume(m.openInterestValue) : "—"}</td>
            <td className={td} title={mode === "top" ? `买一 ${fmt(c.quote?.bid)} / 卖一 ${fmt(c.quote?.ask)} ${c.quoteCurrency} · ${status}` : `每侧 ${budget} ${c.quoteCurrency} 深度`}>
              {mode === "impact" && impactState !== "ready" ? impactState === "old" ? "已过期" : impactState === "error" ? "加载失败" : "加载中…" : mode === "impact" && result === "insufficient" ? <span className="text-amber-400">深度不足</span> : <>{valid(spread(row)) ? `${fmt(spread(row), 4)}%` : "—"}{mode === "top" && c.quote && <span className="mt-1 block text-[10px] text-gray-500">买一 {fmt(c.quote.bid)} / 卖一 {fmt(c.quote.ask)}</span>}{mode === "impact" && result && typeof result === "object" && <span className="mt-1 block text-[10px] text-gray-500">买 {fmt(result.askPrice)} / 卖 {fmt(result.bidPrice)}</span>}</>}
            </td>
            <td className={td}>{valid(m?.fundingIntervalHours) ? `${fmt(m.fundingIntervalHours, 0)}h` : "—"}</td>
            <td className={`${td} ${tone(m?.latestSettlementRate)}`}>{rate(m?.latestSettlementRate, m?.fundingIntervalHours)}</td>
            {([m?.average2d, m?.average7d, m?.average30d]).map((n, i) => <td key={i} className={`${td} ${tone(n)}`}>{valid(n) ? formatAnnualizedRate(n, 24 * 365 * 3600) : "—"}</td>)}
          </tr>;
        })}</tbody>
      </table>
    </div>
    <p className="mt-2 text-xs leading-relaxed text-gray-500">价格以交易所报价币显示；成交额和持仓价值按美元换算排序。溢价指数为交易所官方数据，与相对净值折溢价不同。Impact 为每侧报价币预算的盘口深度估算。Bitget rKSTR 最新价时间为行情快照时间，并非成交时间；休市时成交可能更早。</p>
  </section>;
}
