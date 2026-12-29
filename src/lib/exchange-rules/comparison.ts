import type { Tier, Venue } from "./types";
import { feeRateKey } from "./fee-groups";

type ProductComparison = {
  product: string;
  assetTier?: string;
  note?: string;
};

type VenueComparison = {
  venue: string;
  // If the scenario does not change this product's tier, use its base rate.
  unchanged: string;
  upgraded: string;
  products: ProductComparison[];
};

export type FeeComparisonRow = {
  venue: string;
  product: string;
  base: Tier | null;
  asset: Tier | null;
  note: string;
};

// This is a scenario, not a general VIP calculator. Product scope and additional
// qualifications differ; rate values always come from the same fee catalogue.
const comparison: VenueComparison[] = [
  {
    venue: "Binance",
    unchanged: "期权表列的是单独的成交量升级路径；基础标准费率不变。",
    upgraded: "有条件：除合格钱包资产外，还须满足至少 5 BNB 的持仓条件；未满足时不按 VIP 1 比较。",
    products: [
      { product: "现货 / 杠杆", assetTier: "VIP 1" },
      { product: "USDT 本位永续 / 期货", assetTier: "VIP 1" },
      { product: "币本位期货 / 永续", assetTier: "VIP 1" },
      { product: "期权" },
    ],
  },
  {
    venue: "OKX",
    unchanged: "",
    upgraded: "按已列的合资格资产路径；适用地区以账户为准。",
    products: [
      { product: "现货（标准组）", assetTier: "VIP 1" },
      { product: "永续 / 期货（标准组）", assetTier: "VIP 1" },
      { product: "期权", assetTier: "VIP 1", note: "费率为已注明日期的公告快照，非当前报价。" },
    ],
  },
  {
    venue: "Gate",
    unchanged: "",
    upgraded: "100,000 USD 对应 VIP 6，按用户确认口径。",
    products: [
      { product: "现货", assetTier: "VIP 6" },
      { product: "USDT 本位加密永续 / 期货", assetTier: "VIP 6", note: "Maker 是官方公告快照，非实时账户费率。" },
      { product: "USDT 本位 TradFi 永续", assetTier: "VIP 6" },
      { product: "期权", assetTier: "VIP 6" },
    ],
  },
  {
    venue: "Bybit",
    unchanged: "",
    upgraded: "按合资格账户资产路径；费率可能因地区而异。",
    products: [
      { product: "现货（加密货币交易对）", assetTier: "VIP 1" },
      { product: "永续及交割合约", assetTier: "VIP 1" },
      { product: "TradFi USDT 永续（Global）", assetTier: "VIP 1", note: "单独优惠费率，不含 Pre-IPO 合约。" },
      { product: "期权", assetTier: "VIP 1" },
    ],
  },
  {
    venue: "Bitget",
    unchanged: "所有用户适用同一佣金；零佣金不等于零费用。",
    upgraded: "100,000 USD 按等值合资格资产比较；未达到下一档资产门槛。",
    products: [
      { product: "现货", assetTier: "VIP 2" },
      { product: "期货及永续", assetTier: "VIP 2" },
      { product: "美股期权", note: "另收 $0.60/张平台费及适用的第三方费用。" },
    ],
  },
  {
    venue: "Kraken Pro",
    unchanged: "该产品不适用标准现货／期货的资产升级路径。",
    upgraded: "按合资格平台资产路径，仅适用于标准现货及加密／外汇期货。",
    products: [
      { product: "现货", assetTier: "Tier 5" },
      { product: "加密货币及外汇期货 / 永续", assetTier: "Tier 5" },
      { product: "RWA 永续" },
    ],
  },
  {
    venue: "Hyperliquid",
    unchanged: "账户资产本身不升级；按无 HYPE 质押折扣的基础档。",
    upgraded: "",
    products: [
      { product: "现货" },
      { product: "原生永续" },
      { product: "trade[XYZ] HIP-3 永续 · 标准", note: "不含 Growth Mode。" },
    ],
  },
  {
    venue: "Lighter",
    unchanged: "账户资产本身不升级；按 Standard 的主网普通订单费率。",
    upgraded: "",
    products: [{ product: "主网现货 / 永续", note: "高级订单及 RFQ 另计。" }],
  },
  {
    venue: "Aster",
    unchanged: "100,000 USD 账户资产不会自动升级；高级档另有 ASTER 持仓与其他资格条件。",
    upgraded: "",
    products: [
      { product: "现货" },
      { product: "订单簿永续 · General / USD1 BTC、ETH、SOL" },
      { product: "订单簿永续 · RWA / USD1 RWA", note: "官方列为 Group B 的合约不按此表。" },
    ],
  },
  {
    venue: "Variational Omni",
    unchanged: "两档均免交易手续费。用户是 RFQ 询价方，只有 OLP 做市；买卖点差和持仓资金费另计。",
    upgraded: "",
    products: [{ product: "永续合约（Perp）" }, { product: "掉期（Swap）" }],
  },
];

export function buildFeeComparison(venues: readonly Venue[]): FeeComparisonRow[] {
  const rows = comparison.flatMap(({ venue, unchanged, upgraded, products }) => {
    const listing = venues.find((candidate) => candidate.name === venue);
    return products.map(({ product, assetTier, note }) => {
      const tiers = listing?.products.find((candidate) => candidate.name === product)?.tiers;
      const base = tiers?.[0] ?? null;
      const asset = assetTier ? (tiers?.find((tier) => tier.tier === assetTier) ?? null) : base;
      return { venue, product, base, asset, note: [assetTier ? upgraded : unchanged, note].filter(Boolean).join(" ") };
    });
  });

  const groups = new Map<string, FeeComparisonRow>();
  for (const [index, row] of rows.entries()) {
    const key = row.base && row.asset
      ? JSON.stringify([row.venue, row.note, ...[row.base, row.asset].map(({ tier, maker, taker }) => [tier, feeRateKey(maker), feeRateKey(taker)])])
      : `unknown:${index}`;
    const previous = groups.get(key);
    if (previous) previous.product += `、${row.product}`;
    else groups.set(key, { ...row });
  }
  return [...groups.values()];
}
