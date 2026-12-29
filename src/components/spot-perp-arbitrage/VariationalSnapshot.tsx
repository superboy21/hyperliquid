"use client";

import { formatChartDateTime, type ChartTimeZone } from "@/lib/chart-timezone";
import { formatPrice, formatVolume } from "@/lib/types";
import { getVariationalQuoteMetrics } from "@/lib/adapters/variational-quotes";
import type { VariationalMarketData } from "@/lib/adapters/variational-types";
import { getSwapSchedule, swapPaymentLabel } from "@/lib/adapters/variational-swap-calendar";

const rate = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? `${value >= 0 ? "+" : ""}${(value * 100).toFixed(4)}%` : "--";
const price = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? formatPrice(value) : "--";
const time = (value: number | null, zone: ChartTimeZone) =>
  typeof value === "number" && Number.isFinite(value) && Number.isFinite(new Date(value).getTime())
    ? `${formatChartDateTime(value, zone)} ${zone}` : "--";
const notional = (value: number | null) =>
  typeof value === "number" && Number.isFinite(value) ? `${formatVolume(value)} USDC` : "--";
const sizes: Record<VariationalMarketData["quotes"][number]["size"], string> = {
  base: "最小规模", size_1k: "$1k", size_100k: "$100k", size_1m: "$1m",
};

export function SwapCalendarLabel({ symbol, paymentTime, typicalWhenMissing = false }: {
  symbol?: string;
  paymentTime?: number | null;
  typicalWhenMissing?: boolean;
}) {
  if (!symbol) return null;
  const label = swapPaymentLabel(symbol, paymentTime);
  const schedule = getSwapSchedule(symbol);
  const hint = paymentTime == null && typicalWhenMissing && schedule ? `通常${schedule} 3 天` : null;
  if (!label && !hint) return null;
  return <span className="whitespace-nowrap text-[9px] text-amber-400" title={`${typicalWhenMissing && paymentTime != null ? "上次支付时间为 Omni Tape 估计，并非官方时间；" : ""}按美东时间（ET）的通常支付日历估算，并非实际结算天数；节假日可能不同。`}>{label ?? hint}</span>;
}

export default function VariationalSnapshot({ data, markPrice, timeZone, symbol, lastSwapPaymentTime }: {
  data: VariationalMarketData;
  markPrice: number | null;
  timeZone: ChartTimeZone;
  symbol?: string;
  lastSwapPaymentTime?: number | null;
}) {
  return (
    <div className="max-w-3xl space-y-3 whitespace-normal rounded-lg border border-lime-800/60 bg-gray-900 p-3 text-xs text-gray-300">
      <div className="flex flex-wrap gap-x-5 gap-y-1">
        <span>标记价 · 非中间价 <strong className="font-mono text-white">{price(markPrice)}</strong></span>
        <span>公布的资金费时间 {time(data.nextFundingTime, timeZone)}</span>
        <span>Long 持仓价值 {notional(data.longOpenInterest)}</span>
        <span>Short 持仓价值 {notional(data.shortOpenInterest)}</span>
      </div>
      {data.contractType === "perpetual" ? (
        <div className="space-y-1">
          <p>当前费率（未结算）：{data.currentFunding ? <>年化 {rate(data.currentFunding.annualizedRate)} / 单次 {rate(data.currentFunding.intervalRate)}</> : "暂未发布/无数据"}</p>
          <p>下次费率：{data.nextFunding ? <>年化 {rate(data.nextFunding.annualizedRate)} / 单次 {rate(data.nextFunding.intervalRate)}</> : "暂未发布/无数据"}</p>
        </div>
      ) : (
        <div className="space-y-1">
          {data.lastFunding ? <p>上次 Long：年化 {rate(data.lastFunding.annualizedLongRate)} / 单次 {rate(data.lastFunding.intervalLongRate)}；Short：年化 {rate(data.lastFunding.annualizedShortRate)} / 单次 {rate(data.lastFunding.intervalShortRate)}{" "}<SwapCalendarLabel symbol={symbol} paymentTime={lastSwapPaymentTime} typicalWhenMissing /></p> : <p>上次费率：暂未发布/无数据</p>}
          {data.nextFunding ? <p>下次 Long：年化 {rate(data.nextFunding.annualizedLongRate)} / 单次 {rate(data.nextFunding.intervalLongRate)}；Short：年化 {rate(data.nextFunding.annualizedShortRate)} / 单次 {rate(data.nextFunding.intervalShortRate)}{" "}<SwapCalendarLabel symbol={symbol} paymentTime={data.nextFundingTime} /></p> : <p>下次费率：暂未发布/无数据</p>}
          <p className="text-gray-400">正值表示 Long 支付、Short 收取。每交易日一次；周末可能涵盖多日。年化值为官方数据。</p>
        </div>
      )}
      <div>
        <p className="mb-1 text-gray-400">参考报价 · 更新于 {time(data.quotesUpdatedAt, timeZone)}</p>
        {data.quotes.length ? (
          <div className="overflow-x-auto">
            <table aria-label="分规模参考报价" className="w-full whitespace-nowrap text-right">
              <thead className="text-gray-400">
                <tr>
                  <th scope="col" className="text-left font-normal">规模</th>
                  <th scope="col" className="pl-3 font-normal">Bid</th>
                  <th scope="col" className="pl-3 font-normal">Ask</th>
                  <th scope="col" className="pl-3 font-normal" title="（Ask − Bid）÷ 同档买卖中间价 × 100%">点差 (%)</th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {data.quotes.map((quote) => {
                  const metrics = getVariationalQuoteMetrics(quote);
                  return (
                    <tr key={quote.size} className="border-t border-gray-800">
                      <th scope="row" className="py-1 text-left font-normal">{sizes[quote.size]}</th>
                      <td className="pl-3">{price(quote.bid)}</td>
                      <td className="pl-3">{price(quote.ask)}</td>
                      <td className="pl-3 text-white">{metrics ? `${metrics.spread.toFixed(4)}%` : "--"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <span className="text-gray-500">暂未发布/无数据</span>}
        <p className="mt-1 text-amber-300">缓存可能长达 600 秒；参考 RFQ 报价不可直接成交，不代表真实盘口或深度。</p>
      </div>
    </div>
  );
}
