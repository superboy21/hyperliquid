import Link from "next/link";
import type { Metadata } from "next";
import { cexA } from "@/lib/exchange-rules/fees-cex-a";
import { cexB } from "@/lib/exchange-rules/fees-cex-b";
import { dex } from "@/lib/exchange-rules/fees-dex";
import { dividends } from "@/lib/exchange-rules/dividends";
import { interestRules, interestTiers } from "@/lib/exchange-rules/interest";
import { getAssetRequirements } from "@/lib/exchange-rules/asset-requirements";
import { buildFeeComparison } from "@/lib/exchange-rules/comparison";
import { groupFeeProducts } from "@/lib/exchange-rules/fee-groups";
import type { Venue } from "@/lib/exchange-rules/types";

export const metadata: Metadata = {
  title: "交易所手续费与特殊规则",
  description: "查阅交易所手续费、VIP 等级门槛、多币种保证金、分红及浮亏与免息额度规则。",
};

const groups = [
  { id: "cex", label: "中心化交易所", kind: "中心化交易所", venues: [...cexA, ...cexB] },
  { id: "dex", label: "永续 DEX 与 RFQ 协议", kind: "永续 DEX", venues: dex },
];

const collateralRows = groups.flatMap((group) => group.venues.map((venue) => ({ venue, kind: venue.kind ?? group.kind })));

function Source({ href }: { href: string }) {
  if (!href) return <span className="text-gray-500">来源待补充</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" aria-label="官方来源（新窗口打开）" className="inline-flex items-center gap-1 text-blue-300 underline decoration-blue-400/40 underline-offset-4 hover:text-blue-200 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-300">
      官方来源 <span aria-hidden="true">↗</span>
    </a>
  );
}

function VenueCard({ venue, id }: { venue: Venue; id: string }) {
  const assetRequirements = getAssetRequirements(venue);
  const feeGroups = groupFeeProducts(venue.products);
  return (
    <article id={id} className="scroll-mt-6 overflow-hidden rounded-2xl border border-white/10 bg-gray-900/80">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-5 sm:px-6">
        <div>
          <p className="mb-1 text-xs font-semibold tracking-[0.18em] text-blue-400 uppercase">Fee schedule</p>
          <h3 className="text-xl font-semibold text-white">{venue.name}</h3>
        </div>
        <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-gray-300">{venue.products.length} 类产品</span>
      </div>
      <details className="group">
      <summary className="cursor-pointer px-5 py-4 text-sm font-medium text-blue-300 marker:text-blue-400 hover:text-blue-200 focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-blue-300 sm:px-6">查看 VIP 资产门槛及完整产品费率</summary>
      <section className="border-y border-white/10 px-5 py-5 sm:px-6">
        <h4 className="mb-3 font-semibold text-gray-100">VIP 资产门槛</h4>
        {assetRequirements.length > 0 ? (
          <div className="overflow-x-auto rounded-lg border border-white/10">
            <table className="w-full min-w-[360px] text-left text-sm">
              <caption className="sr-only">{venue.name} VIP 资产门槛</caption>
              <thead className="bg-white/[0.04] text-xs text-gray-400"><tr><th scope="col" className="px-4 py-3 font-medium">等级</th><th scope="col" className="px-4 py-3 font-medium">资产要求</th></tr></thead>
              <tbody className="divide-y divide-white/5 text-gray-300">
                {assetRequirements.map((requirement, index) => (
                  <tr key={`${requirement.tier}-${index}`} className="align-top">
                    <th scope="row" className="px-4 py-3 font-medium text-gray-100">{requirement.tier}</th>
                    <td className="px-4 py-3 leading-6">{requirement.assetThreshold}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-gray-400">无已核实的资产门槛；本页不展示按成交量计算的门槛。</p>}
      </section>
      {venue.products.length === 0 && <p className="px-6 py-5 text-sm text-gray-400">暂无可展示的费率资料。</p>}
      {venue.products.length > 0 && <section className="px-5 py-5 sm:px-6">
        <h4 className="mb-3 font-semibold text-gray-100">产品费率</h4>
        <div className="overflow-x-auto rounded-lg border border-white/10">
          <table className="w-full min-w-[650px] text-left text-sm">
            <caption className="sr-only">{venue.name} 各产品手续费</caption>
            <thead className="bg-white/[0.04] text-xs text-gray-400">
              <tr><th scope="col" className="px-4 py-3 font-medium">产品</th><th scope="col" className="px-4 py-3 font-medium">等级</th><th scope="col" className="px-4 py-3 font-medium">Maker</th><th scope="col" className="px-4 py-3 font-medium">Taker</th><th scope="col" className="px-4 py-3 font-medium">特殊规则 / 备注</th></tr>
            </thead>
            {feeGroups.map((group, groupIndex) => {
              const notes = [...new Set(group.products.map((product) => product.notes).filter(Boolean))];
              const sources = [...new Set(group.products.map((product) => product.source).filter(Boolean))];
              return (
              <tbody key={groupIndex} className="divide-y divide-white/5 border-t border-white/10 text-gray-300">
                <tr className="bg-white/[0.025] align-top">
                  <th scope="rowgroup" className="px-4 py-3 font-semibold text-white">{group.products.map((product) => product.name).join(" / ")}</th>
                  <td colSpan={4} className="px-4 py-3 text-sm leading-6 text-amber-100/80">
                    {notes.map((note, index) => <p key={index}><span className="font-semibold text-amber-300">{group.products.filter((product) => product.notes === note).map((product) => product.name).join(" / ")}备注：</span>{note}</p>)}
                    <div className="flex flex-wrap gap-x-3 text-xs">
                      {sources.map((source) => <span key={source}>{group.products.filter((product) => product.source === source).map((product) => product.name).join(" / ")}：<Source href={source} /></span>)}
                      {group.products.some((product) => !product.source) && <span>{group.products.filter((product) => !product.source).map((product) => product.name).join(" / ")}：<Source href="" /></span>}
                    </div>
                  </td>
                </tr>
                {group.tiers.length > 0 ? group.tiers.map((tier, tierIndex) => (
                  <tr key={`${tier.tier}-${tierIndex}`} className="align-top hover:bg-white/[0.025]">
                    <td className="px-4 py-3 text-gray-500">—</td>
                    <th scope="row" className="px-4 py-3 font-medium text-gray-100">{tier.tier || "未提供"}</th>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-blue-200">{tier.maker || "未提供"}</td>
                    <td className="whitespace-nowrap px-4 py-3 font-mono text-blue-200">{tier.taker || "未提供"}</td>
                    <td className="max-w-xs px-4 py-3 leading-6 text-gray-400">{tier.notes.length ? tier.notes.join("；") : "—"}</td>
                  </tr>
                )) : <tr><td colSpan={5} className="px-4 py-3 text-gray-400">暂无可展示的等级费率；请参阅产品备注及来源。</td></tr>}
              </tbody>
            );})}
          </table>
        </div>
      </section>}
      </details>
    </article>
  );
}

export default function ExchangeRulesPage() {
  const comparison = buildFeeComparison([...cexA, ...cexB, ...dex]);
  return (
    <main className="min-h-[100dvh] bg-[#0a101d] text-gray-200">
      <header className="border-b border-white/10 bg-[#0b1322]">
        <div className="flex w-full items-center justify-between gap-4 px-3 py-4 sm:px-4 lg:px-5 xl:px-6">
          <Link href="/" className="font-bold tracking-tight text-white hover:text-blue-300 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-300">HyperTools <span className="ml-2 font-normal text-gray-500">/ 规则资料</span></Link>
          <Link href="/" className="text-sm text-gray-400 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-300">← 返回首页</Link>
        </div>
      </header>

      <div className="w-full px-3 pb-20 sm:px-4 lg:px-5 xl:px-6">
        <div className="relative overflow-hidden border-b border-white/10 py-12 sm:py-16">
          <div aria-hidden="true" className="pointer-events-none absolute -right-16 top-0 h-64 w-64 rounded-full bg-blue-600/10 blur-3xl" />
          <p className="mb-4 text-xs font-semibold tracking-[0.24em] text-blue-400 uppercase">Exchange reference / 交易规则参考</p>
          <h1 className="max-w-3xl text-3xl font-bold tracking-tight text-white sm:text-5xl">手续费与特殊规则</h1>
          <p className="mt-5 max-w-2xl text-sm leading-7 text-gray-400 sm:text-base">集中查阅交易所产品费率、VIP 资产门槛、特殊交易对优惠、多币种保证金、分红处理及浮亏与免息额度。</p>
          <div className="mt-7 flex flex-wrap gap-2 text-xs">
            <span className="rounded-full border border-blue-400/20 bg-blue-400/10 px-3 py-1.5 text-blue-200">最近更新 · 2026-12-29</span>
            <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-gray-300">非实时数据 · 请以交易所最新规则为准</span>
          </div>
        </div>

        <nav aria-label="页面目录" className="my-8 flex flex-wrap gap-2">
          {[["#comparison", "基础与 10 万美元对比"], ...groups.map(({ id, label }) => [`#${id}`, label]), ["#collateral", "多币种保证金"], ["#dividends", "分红处理"], ["#interest", "浮亏与免息额度"]].map(([href, label], index) => (
            <a key={href} href={href} className="rounded-lg border border-white/10 bg-white/[0.03] px-4 py-2.5 text-sm text-gray-300 transition-colors hover:border-blue-400/40 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300"><span className="mr-2 font-mono text-xs text-blue-400">0{index + 1}</span>{label}</a>
          ))}
        </nav>
        <p className="mb-10 text-sm leading-6 text-gray-500">费率和门槛按来源原文整理；空缺不代表零费率。VIP 门槛仅展示资产要求，其他资格条件仍然适用，请核对官方规则。横向滑动表格可查看全部列，实际费率可能因账户、地区或活动而异。</p>

        <section id="comparison" className="mb-16 scroll-mt-6">
          <p className="mb-2 font-mono text-xs tracking-widest text-blue-400">01 / COMPARISON</p>
          <h2 className="text-2xl font-semibold text-white">基础费率与 10 万美元资产对比</h2>
          <p className="mb-5 mt-2 max-w-4xl text-sm leading-6 text-gray-400">对比基础档与持有 100,000 USD 合格资产、无交易量的情形；具体资产认定及其他条件以交易所规则为准。特殊计划费率另见下方产品详情，空缺不代表零费率。</p>
          <div className="overflow-x-auto rounded-2xl border border-white/10 bg-gray-900/80">
            <table className="w-full min-w-[1100px] text-left text-sm">
              <caption className="sr-only">各交易所基础费率与 100,000 美元资产费率对比</caption>
              <thead className="bg-white/[0.04] text-xs text-gray-400">
                <tr><th scope="col" rowSpan={2} className="px-4 py-3 font-medium">交易所</th><th scope="col" rowSpan={2} className="px-4 py-3 font-medium">产品</th><th scope="colgroup" colSpan={3} className="px-4 py-3 font-medium text-blue-300">基础档</th><th scope="colgroup" colSpan={3} className="px-4 py-3 font-medium text-blue-300">100,000 USD 资产档</th><th scope="col" rowSpan={2} className="px-4 py-3 font-medium">说明</th></tr>
                <tr>{["等级", "Maker", "Taker", "等级", "Maker", "Taker"].map((label, index) => <th key={`${label}-${index}`} scope="col" className="px-4 py-3 font-medium">{label}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-white/5 text-gray-300">
                {comparison.map((row, index) => <tr key={`${row.venue}-${row.product}-${index}`} className="align-top hover:bg-white/[0.025]">
                  <th scope="row" className="whitespace-nowrap px-4 py-3 font-medium text-white">{row.venue}</th><td className="px-4 py-3">{row.product}</td>
                  <td className="px-4 py-3">{row.base?.tier || "—"}</td><td className="whitespace-nowrap px-4 py-3 font-mono text-blue-200">{row.base?.maker || "—"}</td><td className="whitespace-nowrap px-4 py-3 font-mono text-blue-200">{row.base?.taker || "—"}</td>
                  <td className="px-4 py-3">{row.asset?.tier || "—"}</td><td className="whitespace-nowrap px-4 py-3 font-mono text-blue-200">{row.asset?.maker || "—"}</td><td className="whitespace-nowrap px-4 py-3 font-mono text-blue-200">{row.asset?.taker || "—"}</td>
                  <td className="max-w-xs px-4 py-3 leading-6 text-gray-400">{row.note || "—"}</td>
                </tr>)}
              </tbody>
            </table>
          </div>
        </section>

        {groups.map((group, groupIndex) => (
          <section key={group.id} id={group.id} className="mb-16 scroll-mt-6">
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
              <div><p className="mb-2 font-mono text-xs tracking-widest text-blue-400">0{groupIndex + 2} / FEES</p><h2 className="text-2xl font-semibold text-white">{group.label}</h2></div>
              <p className="text-xs text-gray-500">选择交易所快速跳转 ↓</p>
            </div>
            <div className="mb-6 flex flex-wrap gap-2">
              {group.venues.map((venue, index) => <a key={`${venue.name}-${index}`} href={`#${group.id}-venue-${index}`} className="rounded-md border border-white/10 px-3 py-1.5 text-xs text-gray-400 hover:border-blue-400/40 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300">{venue.name}</a>)}
            </div>
            <div className="grid gap-4">{group.venues.map((venue, index) => <VenueCard key={`${venue.name}-${index}`} venue={venue} id={`${group.id}-venue-${index}`} />)}</div>
          </section>
        ))}

        <section id="collateral" className="mb-16 scroll-mt-6">
          <p className="mb-2 font-mono text-xs tracking-widest text-blue-400">04 / COLLATERAL</p>
          <h2 className="text-2xl font-semibold text-white">交易所多币种保证金支持资产</h2>
          <p className="mb-5 mt-2 max-w-4xl text-sm leading-6 text-gray-400">各平台的多币种保证金 / 抵押资产支持情况及限制以官方说明为准；折扣率（haircut / 抵押率）会动态调整，未提供不等于不支持。</p>
          <div className="overflow-x-auto rounded-2xl border border-white/10 bg-gray-900/80">
            <table className="w-full min-w-[760px] text-left text-sm">
              <caption className="sr-only">交易所多币种保证金支持资产</caption>
              <thead className="bg-white/[0.04] text-xs text-gray-400"><tr><th scope="col" className="px-5 py-4 font-medium">交易所</th><th scope="col" className="px-5 py-4 font-medium">类型</th><th scope="col" className="px-5 py-4 font-medium">可用资产与限制</th><th scope="col" className="px-5 py-4 font-medium">来源</th></tr></thead>
              <tbody className="divide-y divide-white/5">{collateralRows.map(({ venue, kind }, index) => <tr key={`${venue.name}-${index}`} className="align-top"><th scope="row" className="whitespace-nowrap px-5 py-4 font-medium text-white">{venue.name}</th><td className="whitespace-nowrap px-5 py-4 text-gray-400">{kind}</td><td className="px-5 py-4 leading-6 text-gray-300">{venue.collateral || "资料待补充"}</td><td className="whitespace-nowrap px-5 py-4 text-xs"><Source href={venue.collateralSource || ""} /></td></tr>)}</tbody>
            </table>
          </div>
        </section>

        <section id="dividends" className="scroll-mt-6">
          <p className="mb-2 font-mono text-xs tracking-widest text-blue-400">05 / DIVIDENDS</p>
          <h2 className="text-2xl font-semibold text-white">分红处理</h2>
          <p className="mb-5 mt-2 max-w-4xl text-sm leading-6 text-gray-400">不同市场及产品的分红处理可能不同，请结合来源核实。适用分红结算时空头付、多头收；公开历史未见分红不代表账户未结算。表中的 API 指公开历史资金费率接口，并非常规或预测资金费率，也不是账户资金流水。Binance Special 已在项目中计入，请勿重复计算。</p>
          <p className="mb-5 max-w-4xl text-sm leading-6 text-gray-400">Bitget／OKX 分红规则核对至 2026-12-18。Bitget 新规自 12 月 12 日 20:00（UTC+8）起适用于其后结算的事件；旧规则与新规冲突处已被替代。美股通常在除息前一个交易日盘后结束时结算，实际以结算队列为准；估算金额结算后一般不补差。OKX 小额现金分红调整自 12 月 7 日（UTC）起适用；指数和杠杆 ETF 永续不做现金分红公司行动调整。STRC 的<a className="text-blue-300 underline" href="https://www.okx.com/en-us/help/okx-to-list-perpetual-futures-for-strc-equity" target="_blank" rel="noopener noreferrer">旧上币公告</a>与新规适用范围的关系尚待确认。</p>
          <p className="mb-5 max-w-4xl text-sm leading-6 text-gray-400">
            Variational Omni 的 Perp 分红日期有两种官方说法：产品文档写除息前一自然日，<a className="text-blue-300 underline" href="https://help.variational.io/en/articles/16038446-dividends-as-funding-payments" target="_blank" rel="noopener noreferrer">帮助中心</a>写前一交易日。遇周末或节假日，请核对平台通知。
            <a className="text-blue-300 underline" href="https://docs.variational.io/omni/trading/swaps#dividends" target="_blank" rel="noopener noreferrer">适用分红的 Swap</a> 在除息日前一个工作日（按周一至周五计算）收盘时调整，多头收、空头付，可能预扣税款。
          </p>
          <div className="overflow-x-auto rounded-2xl border border-white/10 bg-gray-900/80">
            <table className="w-full min-w-[900px] text-left text-sm">
              <caption className="sr-only">各交易所分红处理规则</caption>
              <thead className="bg-white/[0.04] text-xs text-gray-400"><tr>{["交易所", "美股", "韩股", "STRC", "港股", "公开历史资金费率 API", "来源"].map(label => <th key={label} scope="col" className="px-4 py-4 font-medium">{label}</th>)}</tr></thead>
              <tbody className="divide-y divide-white/5">{dividends.map((row, index) => <tr key={`${row.name}-${index}`} className="align-top leading-6"><th scope="row" className="whitespace-nowrap px-4 py-4 font-medium text-white">{row.name}</th>{[row.us, row.kr, row.strc, row.hk, row.api].map((value, cellIndex) => <td key={cellIndex} className="max-w-xs px-4 py-4 text-gray-300">{value || "资料待补充"}</td>)}<td className="whitespace-nowrap px-4 py-4 text-xs"><Source href={row.source} /></td></tr>)}</tbody>
            </table>
          </div>
        </section>
        <section id="interest" className="mt-16 scroll-mt-6">
          <p className="mb-2 font-mono text-xs tracking-widest text-blue-400">06 / INTEREST</p>
          <h2 className="text-2xl font-semibold text-white">浮亏与免息额度</h2>
          <p className="mt-2 max-w-4xl text-sm leading-6 text-gray-400">永续合约浮盈本身不计息。结算资产不足时，即使尚未平仓，浮亏也可能产生利息。多数情况下，同一全仓账户、同一结算币种的总浮盈覆盖总浮亏不会产生浮亏利息；但跨币种、逐仓、已有实际负余额或借款时仍需分别判断，Lighter 规则尚未确认。借贷利息与永续资金费分开计算。</p>
          <p className="mb-5 mt-2 max-w-4xl text-sm leading-6 text-gray-400">下表按普通用户列示。OKX 和 Bitget 看浮亏产生的负债，Binance PM 看实际钱包负余额。未公布额度不代表无限免息。</p>
          <div className="overflow-x-auto rounded-2xl border border-white/10 bg-gray-900/80">
            <table className="w-full min-w-[900px] text-left text-sm">
              <caption className="sr-only">各交易所普通用户 USDT 与 USDC 免息额度及计息规则</caption>
              <thead className="bg-white/[0.04] text-xs text-gray-400"><tr><th scope="col" className="px-4 py-4 font-medium">交易所 / 账户模式</th><th scope="col" className="px-4 py-4 font-medium text-blue-300">USDT 免息额度</th><th scope="col" className="px-4 py-4 font-medium text-blue-300">USDC 免息额度</th><th scope="col" className="px-4 py-4 font-medium">计息条件与周期</th><th scope="col" className="px-4 py-4 font-medium">来源</th></tr></thead>
              <tbody className="divide-y divide-white/5">{interestRules.map((row, index) => <tr key={`${row.venue}-${row.mode}-${index}`} className="align-top leading-6"><th scope="row" className="px-4 py-4 font-medium text-white">{row.venue}<span className="block text-xs font-normal text-gray-400">{row.mode}</span></th><td className="px-4 py-4 text-blue-200">{row.usdt}</td><td className="px-4 py-4 text-blue-200">{row.usdc}</td><td className="max-w-md px-4 py-4 text-gray-300">{row.note}</td><td className="whitespace-nowrap px-4 py-4 text-xs"><Source href={row.source} /></td></tr>)}</tbody>
            </table>
          </div>
          <details className="mt-4 rounded-2xl border border-white/10 bg-gray-900/80">
            <summary className="cursor-pointer px-5 py-4 text-sm font-medium text-blue-300 marker:text-blue-400 hover:text-blue-200 focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-blue-300 sm:px-6">查看 VIP 分级免息额度</summary>
            <div className="border-t border-white/10 px-5 py-5 sm:px-6">
              <p className="mb-4 text-sm leading-6 text-gray-400">USDT 和 USDC 各享下表额度，不共用。Bitget 列出基础额度，另加另一币种的正权益折算值。</p>
              <div className="overflow-x-auto rounded-lg border border-white/10">
                <table className="w-full min-w-[600px] text-left text-sm">
                  <caption className="sr-only">Binance 与 Bitget VIP 分级免息额度</caption>
                  <thead className="bg-white/[0.04] text-xs text-gray-400"><tr><th scope="col" className="px-4 py-3 font-medium">等级</th><th scope="col" className="px-4 py-3 font-medium">Binance PM 实际负余额</th><th scope="col" className="px-4 py-3 font-medium">Bitget UTA 浮亏负债</th></tr></thead>
                  <tbody className="divide-y divide-white/5 text-gray-300">{interestTiers.map((row) => <tr key={row.tier} className="align-top"><th scope="row" className="px-4 py-3 font-medium text-white">{row.tier}</th><td className="px-4 py-3 leading-6">{row.binance}</td><td className="px-4 py-3 leading-6">{row.bitget}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
          </details>
        </section>
        <footer className="mt-16 border-t border-white/10 pt-6 text-sm text-gray-500">HyperTools · 规则资料仅供参考，交易前请核对官方最新公告。</footer>
      </div>
    </main>
  );
}
