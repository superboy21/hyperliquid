import type { Venue } from './types';

const binanceSource = 'https://www.binance.com/en/vip-institutional-services/';
const binanceThresholds = [
  '普通用户；未达到 VIP 条件',
  '≥5 BNB 且（30日现货 ≥1,000,000 USD 或期货 ≥5,000,000 USD 或钱包资产 ≥100,000 USD 或30日净借款 ≥100,000 USD）',
  '≥25 BNB 且（30日现货 ≥5,000,000 USD 或期货 ≥10,000,000 USD 或钱包资产 ≥200,000 USD 或30日净借款 ≥500,000 USD）',
  '≥100 BNB 且（30日现货 ≥20,000,000 USD 或期货 ≥50,000,000 USD 或钱包资产 ≥1,000,000 USD 或30日净借款 ≥2,000,000 USD）',
  '≥500 BNB 且（30日现货 ≥75,000,000 USD 或期货 ≥600,000,000 USD 或钱包资产 ≥6,000,000 USD 或30日净借款 ≥10,000,000 USD）',
  '≥1,000 BNB 且（30日现货 ≥150,000,000 USD 或期货 ≥1,000,000,000 USD 或钱包资产 ≥50,000,000 USD 或30日净借款 ≥20,000,000 USD）',
  '≥1,750 BNB 且（30日现货 ≥400,000,000 USD 或期货 ≥2,500,000,000 USD 或钱包资产 ≥100,000,000 USD 或30日净借款 ≥40,000,000 USD）',
  '≥3,000 BNB 且（30日现货 ≥800,000,000 USD 或期货 ≥5,000,000,000 USD 或钱包资产 ≥200,000,000 USD 或30日净借款 ≥65,000,000 USD）',
  '≥4,500 BNB 且（30日现货 ≥2,000,000,000 USD 或期货 ≥12,500,000,000 USD 或钱包资产 ≥500,000,000 USD 或30日净借款 ≥120,000,000 USD）',
  '≥5,500 BNB 且（30日现货 ≥4,000,000,000 USD 或期货 ≥25,000,000,000 USD 或钱包资产 ≥1,000,000,000 USD 或30日净借款 ≥160,000,000 USD）',
];
const binanceSpot = [
  ['0.100%', '0.100%', '0.095%'], ['0.090%', '0.100%', '0.095%'],
  ['0.080%', '0.100%', '0.095%'], ['0.040%', '0.060%', '0.055%'],
  ['0.040%', '0.052%', '0.047%'], ['0.025%', '0.031%', '0.026%'],
  ['0.020%', '0.029%', '0.024%'], ['0.019%', '0.028%', '0.023%'],
  ['0.016%', '0.025%', '0.020%'], ['0.011%', '0.023%', '0.018%'],
];
const binanceFutures = [
  ['0.0200%', '0.0500%'], ['0.0180%', '0.0500%'], ['0.0160%', '0.0400%'],
  ['0.0120%', '0.0320%'], ['0.0100%', '0.0300%'], ['0.0080%', '0.0270%'],
  ['0.0060%', '0.0250%'], ['0.0040%', '0.0220%'], ['0.0020%', '0.0200%'],
  ['0.0000%', '0.0170%'],
];

const okxAssets = ['100,000', '200,000', '2,000,000', '5,000,000', '20,000,000', '50,000,000', '100,000,000', '250,000,000', '500,000,000'];
const okxSpotVolumes = ['1,000,000', '5,000,000', '10,000,000', '20,000,000', '100,000,000', '200,000,000', '500,000,000', '1,000,000,000', '5,000,000,000'];
const okxFutureVolumes = ['5,000,000', '10,000,000', '50,000,000', '200,000,000', '600,000,000', '1,000,000,000', '1,500,000,000', '2,000,000,000', '20,000,000,000'];
const okxOptionVolumes = ['3,000,000', '5,000,000', '10,000,000', '25,000,000', '50,000,000', '100,000,000', '1,500,000,000', '2,000,000,000', '20,000,000,000'];
const okxThresholds = ['普通用户；未达到 VIP 条件', ...okxAssets.map((asset, i) =>
  `资产 ≥${asset} USD 或30日现货 ≥${okxSpotVolumes[i]} USD 或期货 ≥${okxFutureVolumes[i]} USD 或期权 ≥${okxOptionVolumes[i]} USD`)];
const okxSpot = [
  ['0.0800%', '0.1000%'], ['0.0675%', '0.0800%'], ['0.0600%', '0.0700%'],
  ['0.0550%', '0.0650%'], ['0.0300%', '0.0450%'], ['0.0250%', '0.0350%'],
  ['0.0000%', '0.0300%'], ['-0.0010%', '0.0230%'], ['-0.0025%', '0.0200%'],
  ['-0.0050%', '0.0150%'],
];
const okxFutures = [
  ['0.0200%', '0.0500%'], ['0.0160%', '0.0450%'], ['0.0150%', '0.0360%'],
  ['0.0100%', '0.0280%'], ['0.0080%', '0.0270%'], ['0.0050%', '0.0260%'],
  ['0.0000%', '0.0250%'], ['-0.0010%', '0.0230%'], ['-0.0025%', '0.0200%'],
  ['-0.0050%', '0.0150%'],
];
const okxOptions = [
  ['0.0300%', '0.0300%'], ['0.0280%', '0.0300%'], ['0.0250%', '0.0300%'],
  ['0.0200%', '0.0300%'], ['0.0200%', '0.0250%'], ['0.0150%', '0.0200%'],
  ['0.0100%', '0.0200%'], ['-0.0050%', '0.0150%'], ['-0.0100%', '0.0150%'],
  ['-0.0100%', '0.0130%'],
];
const tierName = (i: number) => i === 0 ? '普通用户' : `VIP ${i}`;

const gateSpot = [
  ['0.100%', '0.100%', '0.0900%', '0.0900%'], ['0.0990%', '0.0990%', '0.0890%', '0.0890%'],
  ['0.0980%', '0.0980%', '0.0880%', '0.0880%'], ['0.0970%', '0.0970%', '0.0870%', '0.0870%'],
  ['0.0950%', '0.0960%', '0.0860%', '0.0860%'], ['0.0900%', '0.0950%', '0.0810%', '0.0850%'],
  ['0.0850%', '0.0900%', '0.0760%', '0.0810%'], ['0.0800%', '0.0850%', '0.0700%', '0.0760%'],
  ['0.0750%', '0.0800%', '0.0600%', '0.0720%'], ['0.0700%', '0.0750%', '0.0500%', '0.0680%'],
  ['0.0400%', '0.0580%', '0.0400%', '0.0580%'], ['0.0300%', '0.0450%', '0.0300%', '0.0450%'],
  ['0.0200%', '0.0370%', '0.0200%', '0.0370%'], ['0.0100%', '0.0300%', '0.0100%', '0.0300%'],
  ['0.0080%', '0.0230%', '0.0080%', '0.0230%'], ['0.0000%', '0.0200%', '0.0000%', '0.0200%'],
  ['0.0000%', '0.0175%', '0.0000%', '0.0175%'],
];
const gateTradfi = [
  ['0.0200%', '0.0500%'], ['0.0200%', '0.0500%'], ['0.0200%', '0.0500%'],
  ['0.0200%', '0.0480%'], ['0.0200%', '0.0480%'], ['0.0200%', '0.0450%'],
  ['0.0180%', '0.0420%'], ['0.0160%', '0.0375%'], ['0.0140%', '0.0350%'],
  ['0.0120%', '0.0320%'], ['0.0080%', '0.0200%'], ['0.0060%', '0.0184%'],
  ['0.0040%', '0.0168%'], ['0.0020%', '0.0152%'], ['0.0000%', '0.0144%'],
  ['0.0000%', '0.0120%'], ['0.0000%', '0.0096%'],
];
const gateCryptoMaker = [
  '0.0200%', '0.0200%', '0.0200%', '0.0200%', '0.0200%', '0.0200%',
  '0.0180%', '0.0160%', '0.0140%', '0.0120%', '0.0100%', '0.0080%',
  '0.0060%', '0.0050%', '0.0020%', '0.0000%', '0.0000%',
];
const gateCryptoTaker = [
  '0.0500%', '0.0500%', '0.0500%', '0.0480%', '0.0480%', '0.0450%',
  '0.0420%', '0.0375%', '0.0350%', '0.0320%', '0.0300%', '0.0280%',
  '0.0260%', '0.0240%', '0.0220%', '0.0180%', '0.0160%',
];
const gateOptions = [
  ['0.0200%', '0.0280%'], ['0.0190%', '0.0280%'], ['0.0180%', '0.0260%'],
  ['0.0170%', '0.0240%'], ['0.0170%', '0.0220%'], ['0.0150%', '0.0200%'],
  ['0.0140%', '0.0180%'], ['0.0130%', '0.0160%'], ['0.0100%', '0.0150%'],
  ['0.0050%', '0.0150%'], ...Array.from({ length: 7 }, () => ['0.0000%', '0.0150%']),
];
const gateThreshold = (i: number) => {
  const known: Record<number, string> = {
    0: '基础等级',
    1: '资产 ≥2,000 USD 或14日平均持有 ≥50 GT 或30日成交额 ≥60,000 USD',
    5: '资产 ≥40,000 USD 或14日平均持有 ≥2,000 GT 或30日成交额 ≥1,000,000 USD',
    10: '资产 ≥2,000,000 USD 或14日平均持有 ≥100,000 GT 或30日成交额 ≥100,000,000 USD',
    14: '资产 ≥30,000,000 USD 或14日平均持有 ≥1,500,000 GT 或30日成交额 ≥800,000,000 USD',
  };
  return known[i] ?? '门槛未能从可核实的公开静态资料取得；以登录后 VIP 页面为准';
};

export const cexA: Venue[] = [
  {
    name: 'Binance',
    assetRequirements: ['5', '25', '100', '500', '1,000', '1,750', '3,000', '4,500', '5,500'].map((bnb, i) => ({
      tier: `VIP ${i + 1}`,
      assetThreshold: `钱包资产路径：≥${bnb} BNB 且钱包资产 ≥${['100,000', '200,000', '1,000,000', '6,000,000', '50,000,000', '100,000,000', '200,000,000', '500,000,000', '1,000,000,000'][i]} USD；其他资格路径见官网。`,
    })),
    collateral: '支持两种多币种模式。① U 本位永续「多资产模式」（仅全仓）：支持 USDT、USDC、FDUSD、USD1、U、BFUSD、LDUSDT、RWUSD、BNFCR、BTC、ETH、BNB、SOL、XRP、ADA、DOT 作为保证金，按抵押率折算（USDT/USDC 99.99%、BNFCR 100%、FDUSD 98.9%、USD1/U 99%、LDUSDT/BFUSD/RWUSD 99.9%、BTC/ETH/BNB 95%）；各资产有按 VIP 分级的最大转入量，BNB 计入持仓且可抵扣手续费，负余额达到阈值自动兑换；不适用于币本位和逐仓。② Portfolio Margin / PM Pro 合并杠杆、U 本位与币本位钱包，支持 350+ 资产按阶梯抵押率折算（例如 PM Pro 表中 USDT/USDC/USD 首档 100%、BTC 首档 100% 且超 3,000 万美元后 97.5%/95%、ETH 首档 100% 且超 1,000 万美元后 97.5%/95%）；负资产按 100% 计，PM 与 PM Pro 阶梯不同并受开仓亏损规则影响。比率会调整，以官方实时页面为准。',
    collateralSource: 'https://www.binance.com/en/support/faq/detail/937b8e81d03f475c8d7a0d42ec381510',
    products: [
      {
        name: '现货 / 杠杆',
        source: binanceSource,
        notes: '国际站公开表；地区和账户资格不同。BNB 支付手续费可享 25% 折扣。USDC 计价对 maker 为标准费率，taker 见各级备注；具体活动交易对及有效期以官网为准。VIP 门槛另有子计划，列表为官网 VIP 服务页列示的主要路径。',
        tiers: binanceSpot.map(([maker, taker, usdc], i) => ({
          tier: tierName(i), threshold: binanceThresholds[i], maker, taker,
          notes: `USDC 交易对 taker ${usdc}；BNB 支付可再享 25% 折扣。`,
        })),
      },
      {
        name: 'USDT 本位永续 / 期货',
        source: 'https://www.binance.com/en/fee/futureFee',
        notes: `国际站标准费率，BNB 支付享 10% 折扣；USDC/USD1 本位永续有阶段性 maker 免费及 taker 优惠，活动结束时间及适用合约以官网为准。VIP 其他资格路径见 ${binanceSource}`,
        tiers: binanceFutures.map(([maker, taker], i) => ({ tier: tierName(i), threshold: binanceThresholds[i], maker, taker })),
      },
      {
        name: '币本位期货 / 永续',
        source: binanceSource,
        notes: '国际站公开标准表；地区、产品及账户实际费率可能不同。',
        tiers: binanceFutures.map(([maker, taker], i) => ({ tier: tierName(i), threshold: binanceThresholds[i], maker, taker })),
      },
      {
        name: '期权',
        source: 'https://www.binance.com/en/fee/optionsTrading',
        notes: '国际站期权成交量路径；地区及账户产品资格可能不同。标准交易费按成交时标的现货指数价格计算，上限为期权成交价值的 10%；另有行权费，详见 https://www.binance.com/en/support/faq/detail/5326e5de61c34fed98abe28d2f175a23 。2025-08-04 之后上市的加密期权活动费率 maker/taker 均为 0.0240%。商品期权全部用户活动费率 maker 0.000%、taker 0.020%，自 2026-07-29 10:00 UTC 起至另行通知；具体适用合约及活动状态以官网为准。',
        tiers: [
          ['普通用户', '30日期权成交量 <100,000,000 USDT'],
          ['VIP 4', '30日期权成交量 ≥100,000,000 USDT'],
          ['VIP 5', '30日期权成交量 ≥250,000,000 USDT'],
          ['VIP 6', '30日期权成交量 ≥500,000,000 USDT'],
          ['VIP 7', '30日期权成交量 ≥750,000,000 USDT'],
          ['VIP 8', '30日期权成交量 ≥1,000,000,000 USDT'],
          ['VIP 9', '30日期权成交量 ≥1,500,000,000 USDT'],
        ].map(([tier, threshold]) => ({ tier, threshold, maker: '0.0300%', taker: '0.0300%' })),
      },
    ],
  },
  {
    name: 'OKX',
    assetRequirements: okxAssets.map((asset, i) => ({ tier: `VIP ${i + 1}`, assetThreshold: `资产 ≥${asset} USD` })),
    collateral: '跨币种保证金模式与组合保证金模式下，账户内多种币种按各自折扣率折算为 USD 后共同作为现货杠杆、永续/交割和期权的保证金；可在抵押币种设置中自定义参与跨仓风险共担的币种（USDT 自动启用且不可移除，移除前须还清该币种负债并关闭相关仓位）。折扣率按币种数量分档（例如 USDT 首档 100%、USDC 98%、BTC/ETH 98%、主流币 90%–95%、长尾币 80% 起），逐档递减；新上线币种单独定档。逐仓模式下各币种不跨仓共担，组合保证金模式同样按折扣率与风险单元计算。实际折扣率以官方 Discount rate 页面及 API 为准。',
    collateralSource: 'https://www.okx.com/trade-market/discountrate',
    products: [
      {
        name: '现货（标准组）',
        source: 'https://www.okx.com/en-us/help/advance-notice-spot-and-futures-trading-fee-adjustment-au',
        notes: '2026-09-09 生效公告，公告明确可能不适用于所有客户及地区。负 maker 是返佣。法币报价、零费、稳定币及其他特殊组不受标准组合并影响；具体交易对和优惠以当地官网及账户为准。',
        tiers: okxSpot.map(([maker, taker], i) => ({ tier: tierName(i), threshold: okxThresholds[i], maker, taker })),
      },
      {
        name: '永续 / 期货（标准组）',
        source: 'https://www.okx.com/en-us/help/advance-notice-spot-and-futures-trading-fee-adjustment-au',
        notes: '2026-09-09 生效公告；地区与产品可用性不同。负 maker 是返佣。以账户及合约实际费率为准。',
        tiers: okxFutures.map(([maker, taker], i) => ({ tier: tierName(i), threshold: okxThresholds[i], maker, taker })),
      },
      {
        name: '期权',
        source: 'https://www.okx.com/en-us/help/updates-to-global-fee-framework',
        notes: '费率来自 2025-11-25 生效公告，后续是否调整未能核实，不应当作当前报价；门槛按 2026 年 VIP 说明更新。地区与产品可用性不同，负 maker 是返佣。',
        tiers: okxOptions.map(([maker, taker], i) => ({ tier: tierName(i), threshold: okxThresholds[i], maker, taker })),
      },
    ],
  },
  {
    name: 'Gate',
    assetRequirements: [
      { tier: 'VIP 1', assetThreshold: '资产 ≥2,000 USD 或14日平均持有 ≥50 GT' },
      { tier: 'VIP 5', assetThreshold: '资产 ≥40,000 USD 或14日平均持有 ≥2,000 GT' },
      { tier: 'VIP 6', assetThreshold: '100,000 USD 资产对应 VIP 6（用户确认；最低门槛未独立核实）' },
      { tier: 'VIP 10', assetThreshold: '资产 ≥2,000,000 USD 或14日平均持有 ≥100,000 GT' },
      { tier: 'VIP 14', assetThreshold: '资产 ≥30,000,000 USD 或14日平均持有 ≥1,500,000 GT；官方资料存在档位不一致，其他档位未核实，以账户页面为准。' },
    ],
    collateral: '统一账户的「多币种保证金模式」（账户总资产 ≥500 USD）与「组合保证金模式」（≥10,000 USD）将多种币种的 USD 价值按折扣率折算后作为现货、杠杆、USDT 本位永续及期权保证金，可跨产品抵消盈亏；经典现货模式与单币种保证金模式不支持多币种抵押。组合保证金模式还支持现货对冲，仅覆盖部分永续与期权市场；未列入官方折扣率表的币种默认折扣率为 0。现货简单赚币活期申购可计入保证金；xStocks 等代币化股票按较低折扣率与持有额度计入。各币种折扣率按持有量分档并动态调整。',
    collateralSource: 'https://www.gate.com/trade/introduction/margin-trading/adjustment-coefficient/unified-trading-account',
    products: [
      {
        name: '现货',
        source: 'https://www.gate.com/announcements/article/50390',
        notes: '国际站 2026-04-09 生效公告快照，非实时费率。公告中 USDC/USDT 现货 maker 和 taker 均为 0%，该对成交额不计入 VIP 等级；现行规则请核对官网。GT 支付费率见各行。官方后续资料对 VIP 档位和部分费率有不一致，须登录官网核对。部分门槛来自 https://www.gate.com/learn/articles/gate-vip-trading-fees-discounts-explained ，其他门槛未核实。',
        tiers: gateSpot.map(([maker, taker, gtMaker, gtTaker], i) => ({
          tier: `VIP ${i}`, threshold: gateThreshold(i), maker, taker,
          notes: `GT 支付 maker ${gtMaker} / taker ${gtTaker}。`,
        })),
      },
      {
        name: 'USDT 本位 TradFi 永续',
        source: 'https://www.gate.com/announcements/article/102591',
        notes: '2026-11-05 调整公告快照，仅适用于股票、金属、指数、外汇和商品相关的 TradFi 永续，不可套用于普通加密永续。须注册的 taker 优惠和做市商返佣另计。',
        tiers: gateTradfi.map(([maker, taker], i) => ({ tier: `VIP ${i}`, threshold: gateThreshold(i), maker, taker })),
      },
      {
        name: 'USDT 本位加密永续 / 期货',
        source: 'https://www.gate.com/announcements/article/50390',
        notes: 'Taker 取 2026-04-09 生效公告，VIP 15–16 分组见各行。Maker 取 2025-02-14 生效的官方公告（https://www.gate.com/announcements/article/43029），不是实时核实的费率。TradFi 永续另有专属费率。请登录官网核对现行分组及账户费率。',
        tiers: gateCryptoTaker.map((taker, i) => ({
          tier: `VIP ${i}`, threshold: gateThreshold(i), maker: gateCryptoMaker[i], taker,
          ...(i === 15 ? { notes: 'A 组 taker 0.0180%；B 组 0.0200%；C 组 0.0220%。' } :
            i === 16 ? { notes: 'A 组 taker 0.0160%；B 组 0.0180%；C 组 0.0200%。' } : {}),
        })),
      },
      {
        name: '期权',
        source: 'https://www.gate.com/announcements/article/49723',
        notes: '2026-02-05 生效公告快照，非实时费率；公告列示 VIP 0–16。官方后续资料对等级数量有不一致，当前费率及门槛请以账户和当地官网为准。',
        tiers: gateOptions.map(([maker, taker], i) => ({ tier: `VIP ${i}`, threshold: gateThreshold(i), maker, taker })),
      },
    ],
  },
];
