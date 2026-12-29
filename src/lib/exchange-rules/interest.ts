// Each threshold applies separately to USDT and USDC, not to their sum.
export const interestTiers = [
  { tier: "普通用户 / VIP 0", binance: "1,000", bitget: "10,000" },
  { tier: "VIP 1", binance: "2,000", bitget: "20,000" },
  { tier: "VIP 2", binance: "3,000", bitget: "30,000" },
  { tier: "VIP 3", binance: "4,000", bitget: "40,000" },
  { tier: "VIP 4", binance: "5,000", bitget: "50,000" },
  { tier: "VIP 5", binance: "6,000", bitget: "60,000" },
  { tier: "VIP 6", binance: "8,000", bitget: "70,000（VIP 6 至 PRO 6）" },
  { tier: "VIP 7–9（Binance）", binance: "10,000", bitget: "—" },
];

const base = interestTiers[0];

export const interestRules = [
  {
    venue: "OKX",
    mode: "跨币种 / 组合保证金全仓",
    usdt: "20,000 + USDC 全仓正权益",
    usdc: "5,000",
    note: "开启自动借币时，浮亏负债超额部分按小时计息；关闭时，超额可能触发自动换币。主、子账户各享独立额度。",
    source: "https://www.okx.com/zh-hans/help/borrowing-and-repaying-in-multi-currency-and-portfolio-margin-account-modes",
  },
  {
    venue: "Binance",
    mode: "统一账户 PM",
    usdt: `${base.binance}（负余额）`,
    usdc: `${base.binance}（负余额）`,
    note: "纯浮亏不扣钱包余额。每天 08:00（UTC+8）按同币种合并后的实际负余额，仅对超额部分计息。",
    source: "https://www.binance.com/en/support/faq/detail/c1df531bb7c44ea2a10919a74fd84f5e",
  },
  {
    venue: "Bitget",
    mode: "统一账户 UTA",
    usdt: `${base.bitget} + USDC 正权益折算值`,
    usdc: `${base.bitget} + USDT 正权益折算值`,
    note: "浮亏负债超额部分按小时计息。基础额度随 VIP 等级提高，不免除普通借款本金的利息。",
    source: "https://www.bitget.com/zh-CN/support/articles/12560603822305",
  },
  {
    venue: "Bitget",
    mode: "经典账户 · U 本位联合保证金",
    usdt: "20,000",
    usdc: "不适用",
    note: "仅产生 USDT 负债。浮亏负债超额部分按小时计息，不适用 UTA 等级表。",
    source: "https://www.bitget.com/zh-CN/support/articles/12560603815934",
  },
  {
    venue: "Hyperliquid",
    mode: "组合保证金 PM",
    usdt: "未公布固定额度",
    usdc: "未公布固定额度",
    note: "开仓或浮亏导致保证金不足时可能自动借款。按实际借款连续计息，每小时记账；稳定币借款年化 5% 起。",
    source: "https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin",
  },
  {
    venue: "Kraken",
    mode: "国际站 Multi-M",
    usdt: "可覆盖浮亏，无额外免息额",
    usdc: "可覆盖浮亏，无额外免息额",
    note: "未覆盖的浮亏从 0 USD 起计费，首档（至 100,000 USD）每小时收取 0.0025%，更高档费率递增。",
    source: "https://support.kraken.com/articles/360048917612-fee-schedule",
  },
  {
    venue: "Lighter",
    mode: "统一账户 UTA · 多资产保证金",
    usdt: "不适用（USDC 结算）",
    usdc: "未公布",
    note: "官方未公布浮亏或负 USDC 计息及免息额度，负余额是否计息尚未确认。全仓未实现盈亏合并计入 TAV/TALT，影响保证金与强平；逐仓使用独立 Allocated Margin。资金费按小时结算，公式中的利率项不是借贷利息。",
    source: "https://docs.lighter.xyz/trading/multi-asset-margin",
  },
  {
    venue: "Variational Omni",
    mode: "USDC 全仓 / 逐仓",
    usdt: "不适用（USDC 结算）",
    usdc: "未核实",
    note: "全仓浮亏会减少可用保证金；逐仓按分配给该仓位的 USDC 单独计算。官方保证金说明未明确浮亏是否触发借款计息，也未列出免息额度。合约资金费不等于浮亏借款利息。",
    source: "https://docs.variational.io/omni/trading/margin",
  },
];
