type DividendRule = {
  name: string;
  us: string;
  kr: string;
  strc: string;
  hk: string;
  api: string;
  source: string;
};

export const dividends: DividendRule[] = [
  {
    name: "Binance",
    us: "有；除息日前一自然日 20:00 美东时间",
    kr: "有；除息日 08:00 韩国时间",
    strc: "有，已实测",
    hk: "按规则有；除息日 09:00 香港时间",
    api: "有，单列 rateType=Special；SKHY、SKHYNIX、STRC 已实测，本项目的历史统计会计入。",
    source: "https://www.binance.com/en/support/faq/detail/7ced719b5e9a4859a1864c2fe657309f",
  },
  {
    name: "Aster",
    us: "按规则有；除息日前一自然日 20:00 美东时间",
    kr: "按规则有；除息日 08:00 韩国时间",
    strc: "按规则有",
    hk: "按规则有；除息日 09:00 香港时间",
    api: "SKHY、SKHYNIX、STRC 已查样本未见分红记录；港股未实测。",
    source: "https://docs.asterdex.com/trading/perpetuals/dividend-introduction-for-equity-perpetual-futures",
  },
  {
    name: "Gate.io",
    us: "按公告；SKHY 有公告",
    kr: "按公告；SKHYNIX 有公告",
    strc: "按公告；12 月 4 日有公告",
    hk: "有港股永续；是否结算看专项公告",
    api: "与普通资金费分开；SKHY、SKHYNIX、STRC 公开费率样本未见分红记录。",
    source: "https://www.gate.com/help/futures/futures-logic/101544",
  },
  {
    name: "Bitget",
    us: "合资格个股及 ETF 有；以结算队列为准",
    kr: "合资格个股有；除息日 08:00 韩国时间",
    strc: "有；每个除息日分别结算，以队列为准",
    hk: "合资格个股及 ETF 有；除息日 09:00 香港时间",
    api: "独立于普通资金费率；公开 /api/v3/market/cash-dividend-records 查事件，账户流水查实际收付。",
    source: "https://www.bitget.com/support/articles/12560603902980",
  },
  {
    name: "OKX",
    us: "合资格合约大小额现金分红均调整；杠杆 ETF 及指数除外",
    kr: "合资格合约大小额现金分红均调整；指数除外",
    strc: "旧上币公告称不收付；新规是否覆盖尚未确认",
    hk: "合资格合约按公司行动规则；具体品种需核实",
    api: "公司行动独立于普通资金费率；公开 /api/v5/public/corporate-actions 查事件，账户账单查实际收付。",
    source: "https://www.okx.com/en-us/help/corporate-actions-handling-mechanism",
  },
  {
    name: "Bybit",
    us: "一般不单独结算",
    kr: "一般不单独结算",
    strc: "未查到对应永续",
    hk: "一般不单独结算",
    api: "未见已确认的独立分红记录；除息可间接影响普通费率。",
    source: "https://www.bybit.com/en/help-center/article/Introduction-to-TradFi-Perpetual-Contracts",
  },
  {
    name: "Hyperliquid · tradeXYZ",
    us: "不单独结算",
    kr: "不单独结算",
    strc: "不单独结算",
    hk: "不单独结算",
    api: "无独立分红记录；除息可经价格和普通费率反映。仅适用于 tradeXYZ。",
    source: "https://docs.trade.xyz/perpetuals/corporate-actions/",
  },
  {
    name: "Lighter",
    us: "不单独结算",
    kr: "不单独结算",
    strc: "不单独结算",
    hk: "不单独结算",
    api: "普通现金分红不单独结算（用户确认）；已查样本仅见常规小时费率。特殊股息下架平仓规则另计。",
    source: "https://docs.lighter.xyz/trading/real-world-assets-rwas/corporate-actions",
  },
  {
    name: "Kraken",
    us: "xStocks 永续按规则独立结算；SKHY 样本入账未核实",
    kr: "未查到对应永续",
    strc: "未查到对应永续",
    hk: "未查到对应永续",
    api: "SKHY 公开历史未见分红；账户流水另有现金股息资金费类型。",
    source: "https://support.kraken.com/articles/corporate-actions-xstocks-perpetual-futures-faq",
  },
  {
    name: "Variational Omni",
    us: "股票及 ETF 永续通过特别资金费调整分红，通常空头付、多头收；美东 20:00 常规资金费之后执行。",
    kr: "韩股具体规则未核实",
    strc: "已列出 STRC-PERP，分红收付未核实",
    hk: "港股具体规则未核实",
    api: "公开 stats 只提供市场快照，不能据此核实历史分红。实际收付请查账户流水。",
    source: "https://docs.variational.io/omni/trading/tradfi-perpetuals#dividend-funding",
  },
];
