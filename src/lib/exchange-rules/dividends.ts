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
    us: "合资格标的有；SKHY 有公告",
    kr: "不支持",
    strc: "不支持；专项条款明确不做现金收付",
    hk: "不支持",
    api: "账户流水另列 Cash Dividend Fee；SKHY 公开费率样本未见。",
    source: "https://www.bitget.com/support/articles/12560603884677",
  },
  {
    name: "OKX",
    us: "大额可调整；合资格小额自 12 月 7 日 UTC 起",
    kr: "大额可调整；合资格小额自 12 月 7 日 UTC 起",
    strc: "原规则不单独结算；新规是否覆盖未确认",
    hk: "大额按公司行动；小额看新规适用范围",
    api: "不进普通费率；公司行动与账户账单单列。",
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
];
