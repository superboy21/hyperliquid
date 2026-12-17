import type { Venue } from './types';

const bybitSource = 'https://www.bybit.com/en/help-center/article/Trading-Fee-Structure';
const bybitThresholds = [
  '基础等级',
  '资产 ≥100K USD 或 30日净借款 ≥50K、现货 ≥1M、衍生品 ≥10M、期权 ≥5M、结构化产品 ≥500K USD',
  '资产 ≥250K USD 或 30日净借款 ≥500K、现货 ≥5M、衍生品 ≥25M、期权 ≥10M、结构化产品 ≥1M USD',
  '资产 ≥500K USD 或 30日净借款 ≥1M、现货 ≥10M、衍生品 ≥50M、期权 ≥15M、结构化产品 ≥1.5M USD',
  '资产 ≥1M USD 或 30日净借款 ≥1.5M、现货 ≥25M、衍生品 ≥100M、期权 ≥25M、结构化产品 ≥2.5M USD',
  '资产 ≥2M USD 或 30日净借款 ≥2M、现货 ≥50M、衍生品 ≥250M、期权 ≥40M、结构化产品 ≥4M USD',
  '30日现货 ≥100M、衍生品 ≥500M、期权 ≥100M 或结构化产品 ≥10M USD',
];
const bybitNames = ['VIP 0', 'VIP 1', 'VIP 2', 'VIP 3', 'VIP 4', 'VIP 5', 'Supreme VIP'];
const bybitTiers = (rates: string[][]) => rates.map(([maker, taker], i) => ({
  tier: bybitNames[i], threshold: bybitThresholds[i], maker, taker,
}));
const bybitNotes = '地区费率可能不同，以账户费率为准。零手续费现货不计入等级成交量。';
const bybitMnt = '符合条件的现货及现货杠杆手续费使用 MNT 支付减免25%；USDT 永续及交割、USDC 永续开平仓手续费减免10%，含盘前交易，不含反向合约。非VIP及VIP可用；做市商、机构、Pro及API用户不适用，交易机器人、跟单者、RFQ、API和强平订单不适用。现货与期货、主账户与各子账户需分别开启；仅可用 UTA 可转出 MNT，余额不足以全额支付则按原结算币标准费率收取。详见 https://www.bybit.com/en/help-center/article/FAQ-Paying-Trading-Fees-with-MNT 。';

const bitgetSource = 'https://www.bitget.com/support/articles/12560603830277';
const bitgetThresholds = [
  '基础等级',
  '资产 ≥30K 或 30日现货 ≥500K、期货 ≥5M USDT',
  '资产 ≥50K 或 30日现货 ≥2M、期货 ≥10M USDT',
  '资产 ≥250K 或 30日现货 ≥8M、期货 ≥20M USDT',
  '资产 ≥750K 或 30日现货 ≥30M、期货 ≥50M USDT',
  '资产 ≥2M 或 30日现货 ≥50M、期货 ≥100M USDT',
  '资产 ≥5M 或 30日现货 ≥75M、期货 ≥300M USDT',
  '资产 ≥10M 或 30日现货 ≥100M、期货 ≥1B USDT',
];
const bitgetTiers = (rates: string[][]) => rates.map(([maker, taker], i) => ({
  tier: `VIP ${i}`, threshold: bitgetThresholds[i], maker, taker,
}));
const bitgetNotes = '费率因地区、交易对及活动而异；零费率交易对成交量不计入等级。';

const krakenSource = 'https://www.kraken.com/pro/fees';
const krakenSpotVol = ['0', '2.5K', '10K', '25K', '50K', '100K', '250K', '500K', '1M', '2.5M', '5M', '10M', '50M', '100M', '250M', '400M', '500M'];
const krakenFuturesVol = ['0', '5M', '10M', '15M', '25M', '40M', '50M', '75M', '100M', '150M', '250M', '300M', '400M', '500M', '1B', '2B', '5B'];
const krakenAssets = ['—', '—', '20K', '50K', '100K', '200K', '400K', '600K', '1M', '2.5M', '5M', '10M', '20M', '25M', '50M', '80M', '100M'];
const krakenThreshold = (i: number) => `30日现货 ≥${krakenSpotVol[i]} USD 或期货 ${i === 16 ? '>' : '≥'}${krakenFuturesVol[i]} USD${krakenAssets[i] === '—' ? '' : ` 或资产 ≥${krakenAssets[i]} USD`}`;
const krakenTiers = (rates: string[][]) => rates.map(([maker, taker], i) => ({
  tier: `Tier ${i + 1}`, threshold: krakenThreshold(i), maker, taker,
}));

export const cexB: Venue[] = [
  {
    name: 'Bybit',
    assetRequirements: ['100K', '250K', '500K', '1M', '2M'].map((asset, i) => ({
      tier: `VIP ${i + 1}`, assetThreshold: `资产 ≥${asset} USD`,
    })),
    collateral: '统一交易账户（UTA）的 Cross Margin 与 Portfolio Margin 模式支持 70+ 币种作为抵押资产，按 USD 指数价 × 抵押率折算为保证金余额，覆盖现货、现货杠杆、永续/交割和期权；Isolated 模式为单资产模式，各币种只能用于对应结算合约，不支持跨币种抵押。USDT、USDC、BYUSDT 默认且不可关闭，其他币种可在资产页自定义（关闭前须还清该币种负债；新用户默认仅 USDT/USDC 计入）。抵押率按数量分档，正余额适用折扣、负余额按 100% 计（官方示例：USDT/USDC 100%、BTC/ETH 95%，实际以阶梯表为准）；Portfolio Margin 另按组合净敞口计量。',
    collateralSource: 'https://www.bybit.com/en/help-center/article/Assets-Collateral-Value-Ratio-List-UTA',
    products: [
      {
        name: '现货（加密货币交易对）', source: bybitSource, notes: `${bybitNotes} ${bybitMnt}`,
        tiers: bybitTiers([['0.1000%', '0.1000%'], ['0.0675%', '0.0800%'], ['0.0650%', '0.0775%'], ['0.0625%', '0.0750%'], ['0.0500%', '0.0600%'], ['0.0400%', '0.0500%'], ['0.0300%', '0.0450%']]),
      },
      {
        name: '永续及交割合约', source: bybitSource, notes: `${bybitNotes} 创新区、盘前及 TradFi 永续费率另列。${bybitMnt}`,
        tiers: bybitTiers([['0.0200%', '0.0550%'], ['0.0180%', '0.0400%'], ['0.0160%', '0.0375%'], ['0.0140%', '0.0350%'], ['0.0120%', '0.0320%'], ['0.0100%', '0.0320%'], ['0.0000%', '0.0300%']]),
      },
      {
        name: 'TradFi USDT 永续（Global）', source: 'https://announcements.bybit.com/en/article/tradfi-perpetuals-lower-fees-across-all-tiers-bltb196506dada4be39/',
        notes: `${bybitNotes} Global 主站适用，包括 CIS 地区 VIP；产品可用性因地区而异。2026年8月公告优惠适用于所有 TradFi 永续交易对，但不包括 Pre-IPO，直至另行通知：https://announcements.bybit.com/en/article/trade-tradfi-perpetual-contracts-with-discounted-fees--artb2fe3d16ab53/ 。表中 Supreme VIP 对应公告 VIP99。${bybitMnt}`,
        tiers: bybitTiers([['0%', '0.0275%'], ['0%', '0.020%'], ['0%', '0.0187%'], ['0%', '0.0175%'], ['0%', '0.016%'], ['0%', '0.016%'], ['0%', '0.015%']]),
      },
      {
        name: '期权', source: bybitSource, notes: bybitNotes,
        tiers: bybitTiers([['0.0200%', '0.0300%'], ['0.0150%', '0.0200%'], ['0.0150%', '0.0200%'], ['0.0150%', '0.0200%'], ['0.0150%', '0.0180%'], ['0.0100%', '0.0150%'], ['0.0050%', '0.0150%']]),
      },
      {
        name: '现货（法币交易对）', source: bybitSource, notes: `费率按现货成交量或 VIP 等级中较优惠者确定；VIP 门槛另见普通现货。地区费率可能不同。${bybitMnt}`,
        tiers: [
          { tier: 'VIP 0 · 费率档 1', threshold: '30日现货 <100K USD', maker: '0.1500%', taker: '0.2000%' },
          { tier: 'VIP 0 · 费率档 2', threshold: '30日现货 ≥100K USD', maker: '0.1000%', taker: '0.2000%' },
          { tier: 'VIP 0 · 费率档 3', threshold: '30日现货 ≥275K USD', maker: '0.1000%', taker: '0.1500%' },
          { tier: 'VIP 0 · 费率档 4', threshold: '30日现货 ≥550K USD', maker: '0.1000%', taker: '0.1200%' },
          ...bybitTiers([['0.1000%', '0.1000%'], ['0.0675%', '0.1000%'], ['0.0650%', '0.0775%'], ['0.0625%', '0.0750%'], ['0.0500%', '0.0600%'], ['0.0400%', '0.0500%'], ['0.0300%', '0.0450%']]).slice(1),
        ],
      },
      {
        name: '现货 Adventure Zone 及 xStocks', source: bybitSource, notes: `${bybitNotes} ${bybitMnt}`,
        tiers: bybitTiers([['0.2000%', '0.2000%'], ['0.1000%', '0.1500%'], ['0.0975%', '0.1300%'], ['0.0925%', '0.1100%'], ['0.0750%', '0.0900%'], ['0.0600%', '0.0750%'], ['0.0450%', '0.0675%']]),
      },
      {
        name: '盘前永续', source: bybitSource, notes: `${bybitNotes} ${bybitMnt}`,
        tiers: bybitTiers([['0.0400%', '0.1000%'], ['0.0360%', '0.0800%'], ['0.0320%', '0.0700%'], ['0.0280%', '0.0600%'], ['0.0240%', '0.0500%'], ['0.0200%', '0.0500%'], ['0.0000%', '0.0450%']]),
      },
      {
        name: '永续创新区', source: bybitSource, notes: `${bybitNotes} ${bybitMnt}`,
        tiers: bybitTiers([['0.0400%', '0.1100%'], ['0.0330%', '0.0800%'], ['0.0300%', '0.0690%'], ['0.0260%', '0.0640%'], ['0.0180%', '0.0480%'], ['0.0150%', '0.0480%'], ['0.0000%', '0.0450%']]),
      },
    ],
  },
  {
    name: 'Bitget',
    assetRequirements: ['30K', '50K', '250K', '750K', '2M', '5M', '10M'].map((asset, i) => ({
      tier: `VIP ${i + 1}`,
      assetThreshold: `资产 ≥${asset} USDT，按当日或30日平均余额${i === 0 ? '；30日平均 BGB 持仓亦为独立途径，门槛动态调整，见 https://www.bitget.com/fee' : ''}。`,
    })),
    collateral: '统一交易账户（UTA）的「多资产保证金模式」支持 500+ 币种按抵押率折算为 USD，共同作为现货、杠杆、U 本位/USDC 本位/币本位永续保证金并支持跨币种风险对冲；抵押设置可选主流币（USDT、USDC、ADA、BNB、BTC、DOGE、ETH、LINK、LTC、SOL）、全部币种或自定义最多 100 个（USDT 必选不可关闭，USDC 默认开启可关闭）。「稳定币保证金模式」仅 USDT/USDC 共用保证金池且不可自定义；「现货 + 逐仓模式」各仓位独立、不支持抵押设置。抵押率按持有金额分档（例如 BTC 首档 98%、ZRX 示例首档 50%），未启用或抵押率为 0 的资产不计入调整后权益。',
    collateralSource: 'https://www.bitget.com/support/articles/12560603839176',
    products: [
      {
        name: '现货', source: bitgetSource, notes: `${bitgetNotes} 符合条件的现货启用 BGB 抵扣手续费可额外减免20%。`,
        tiers: bitgetTiers([['0.1000%', '0.1000%'], ['0.0800%', '0.0800%'], ['0.0650%', '0.0700%'], ['0.0500%', '0.0600%'], ['0.0400%', '0.0500%'], ['0.0300%', '0.0400%'], ['0.0200%', '0.0350%'], ['0.0000%', '0.0300%']]),
      },
      {
        name: '期货及永续', source: bitgetSource, notes: `${bitgetNotes} 普通期货手续费不适用 BGB 抵扣折扣。`,
        tiers: bitgetTiers([['0.0200%', '0.0600%'], ['0.0190%', '0.0600%'], ['0.0160%', '0.0400%'], ['0.0140%', '0.0375%'], ['0.0120%', '0.0350%'], ['0.0100%', '0.0320%'], ['0.0080%', '0.0300%'], ['0.0000%', '0.0200%']]),
      },
      {
        name: '美股期权', source: 'https://www.bitget.com/support/articles/12560603889520',
        notes: '所有用户买卖交易佣金为零，但买卖均收平台费 $0.60/张；另收清算费 $0.025/张、监管费 $0.015/张及审计追踪费 $0.0003/张；行权或指派收 $0.18/张。仅卖出收 SEC 费：成交金额的 0.00206%，最低 $0.01；FINRA 交易活动费：$0.00329/张，每单最高 $9.79。监管费率可能变动，以成交时为准；产品及地区可用性请向交易所确认。',
        tiers: [{ tier: '所有用户', threshold: '无 VIP 门槛', maker: '未区分；交易佣金 $0/张', taker: '未区分；交易佣金 $0/张' }],
      },
      { name: '加密货币期权', source: 'https://www.bitget.com/fee', notes: '加密货币期权费率及适用地区未在此核实，请以官方产品页面为准。', tiers: [] },
    ],
  },
  {
    name: 'Kraken Pro',
    assetRequirements: krakenAssets.slice(2).map((asset, i) => ({
      tier: `Tier ${i + 3}`, assetThreshold: `合格资产 ≥${asset} USD；仅适用于标准现货及期货，地区限制以官网为准。`,
    })),
    collateral: 'Derivatives 的 Multi-M（线性多抵押）钱包支持多币种抵押并统一按 USD 计价，可跨仓或逐仓；非 USD 资产收 haircut：法币 AUD/GBP/CAD/EUR/USD 0%，USDC/USDT 0.5%，USDG/EURC 1%，DAI/XAUT 10%，BTC/ETH 1%，XRP 5%，SOL/ADA/DOGE/LTC/DOT 7.5%，HYPE 20%，多数山寨币 10%–50%；代币化股票 xStocks 按 10%–30% 且有 USD 抵押上限（SPYx/QQQx $1,000,000，多数 $250,000，GLDx/CRCLx $100,000）。EEA 客户抵押币种表不同（未列 USDT、DAI，USDC 为 0.5%）。非 USD 盈亏与费用可能产生换算费及未覆盖亏损计费；启用 Unified Wallet 可让现货/杠杆/衍生品共享余额，否则需手动转入衍生品钱包。',
    collateralSource: 'https://support.kraken.com/articles/4843323030164-derivatives-collateral-currencies',
    products: [
      {
        name: '现货', source: krakenSource, notes: '等级取30日现货、期货成交量或合格资产中最优者；加拿大、美国和新西兰客户的期货不参与跨产品等级计算。稳定币、外汇及锚定代币交易对另有费率。',
        tiers: krakenTiers([['0.40%', '0.80%'], ['0.30%', '0.60%'], ['0.22%', '0.38%'], ['0.20%', '0.35%'], ['0.15%', '0.30%'], ['0.12%', '0.25%'], ['0.10%', '0.22%'], ['0.08%', '0.20%'], ['0.06%', '0.18%'], ['0.04%', '0.15%'], ['0.02%', '0.12%'], ['0.00%', '0.10%'], ['0.00%', '0.09%'], ['0.00%', '0.08%'], ['0.00%', '0.07%'], ['0.00%', '0.06%'], ['0.00%', '0.05%']]),
      },
      {
        name: '加密货币及外汇期货 / 永续', source: krakenSource, notes: '负 maker 费率为返佣。期货服务及费率因司法辖区而异；RWA 永续另有费率。',
        tiers: krakenTiers([['0.02%', '0.05%'], ['0.0175%', '0.045%'], ['0.015%', '0.04%'], ['0.0125%', '0.035%'], ['0.01%', '0.03%'], ['0.0075%', '0.0275%'], ['0.005%', '0.025%'], ['0.005%', '0.0225%'], ['0.00%', '0.02%'], ['0.00%', '0.018%'], ['-0.003%', '0.0175%'], ['-0.003%', '0.017%'], ['-0.003%', '0.016%'], ['-0.005%', '0.015%'], ['-0.006%', '0.0135%'], ['-0.006%', '0.013%'], ['-0.006%', '0.0125%']]),
      },
      {
        name: 'RWA 永续', source: krakenSource, notes: '股票、指数、商品及 xStocks 永续；仅按期货成交量分级。Tier 11–17 为 2026-11-12 至 2027-02-10 活动费率，负 maker 为返佣。',
        tiers: [['0.02%', '0.05%'], ['0.0175%', '0.045%'], ['0.015%', '0.04%'], ['0.0125%', '0.035%'], ['0.01%', '0.03%'], ['0.0075%', '0.0275%'], ['0.005%', '0.025%'], ['0.005%', '0.0225%'], ['0.00%', '0.02%'], ['0.00%', '0.018%'], ['-0.002%', '0.015%'], ['-0.0025%', '0.0125%'], ['-0.003%', '0.01%'], ['-0.0035%', '0.009%'], ['-0.004%', '0.008%'], ['-0.0045%', '0.007%'], ['-0.005%', '0.006%']].map(([maker, taker], i) => ({ tier: `Tier ${i + 1}`, threshold: `30日期货 ${i === 16 ? '>' : '≥'}${krakenFuturesVol[i]} USD`, maker, taker })),
      },
      {
        name: '稳定币、外汇及锚定代币交易对', source: krakenSource, notes: '例如 USDT/USD、TBTC/BTC；按30日现货加密货币成交量分级。',
        tiers: [['0', '0.20%', '0.20%'], ['50K', '0.16%', '0.16%'], ['100K', '0.12%', '0.12%'], ['250K', '0.08%', '0.08%'], ['500K', '0.04%', '0.04%'], ['1M', '0.02%', '0.02%'], ['10M', '0.00%', '0.01%'], ['100M', '0.00%', '0.001%']].map(([volume, maker, taker], i) => ({ tier: `Tier ${i + 1}`, threshold: `30日现货加密货币成交量 ≥${volume} USD`, maker, taker })),
      },
      { name: '期权', source: krakenSource, notes: '此费率表未列期权费率；产品及地区可用性请向交易所确认。', tiers: [] },
    ],
  },
];
