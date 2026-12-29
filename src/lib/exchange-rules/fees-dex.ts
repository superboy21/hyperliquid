import type { Venue } from './types';

const hlSource = 'https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees';
const xyzSource = 'https://docs.trade.xyz/perpetuals/mechanics/fees/';
const lighterSource = 'https://docs.lighter.xyz/trading/trading-fees';
const asterSource = 'https://docs.asterdex.com/program-and-rewards/vip-program';
const omniTiers = [{
  tier: '统一费率', threshold: '所有用户', maker: '0%', taker: '0%',
  notes: '用户向唯一做市商 OLP 询价（RFQ），报价含买卖点差。充提每笔 $0.10；强平时多仓按买价下调 0.5%，空仓按卖价上调 0.5%。',
}];

const hlThresholds = ['基准', '> $5M', '> $25M', '> $100M', '> $500M', '> $2B', '> $7B'];
const hlStakes = ['无质押', 'Wood >10 HYPE', 'Bronze >100 HYPE', 'Silver >1,000 HYPE', 'Gold >10,000 HYPE', 'Platinum >100,000 HYPE', 'Diamond >500,000 HYPE'];
const hlDiscounts = [1, 0.95, 0.9, 0.85, 0.8, 0.7, 0.6];

// Official volume-tier base rates; staking discounts are applied to positive fees.
function hyperTiers(makers: number[], takers: number[], multiplier = 1) {
  return hlThresholds.flatMap((volume, i) =>
    hlStakes.map((stake, j) => ({
      tier: `Tier ${i} · ${stake}`,
      threshold: `14日加权交易量 ${volume}；${stake}`,
      maker: `${(makers[i] * multiplier * hlDiscounts[j]).toFixed(5)}%`,
      taker: `${(takers[i] * multiplier * hlDiscounts[j]).toFixed(5)}%`,
      notes: '按官方基础费率及质押折扣计算，显示精度可能与官方表格舍入不同；做市返佣另计。',
    })),
  );
}

const hlPerpMaker = [0.015, 0.012, 0.008, 0.004, 0, 0, 0];
const hlPerpTaker = [0.045, 0.04, 0.035, 0.03, 0.028, 0.026, 0.024];
const hlSpotMaker = [0.04, 0.03, 0.02, 0.01, 0, 0, 0];
const hlSpotTaker = [0.07, 0.06, 0.05, 0.04, 0.035, 0.03, 0.025];
const hlNotes = '14日加权量＝永续成交量＋2×现货成交量，每日UTC评估；主子账户共享等级。做市量占比>0.5% / >1.5% / >3%时返佣分别为-0.001% / -0.002% / -0.003%，不套用正费率质押折扣。推荐折扣和前端 builder fee 可能另计。';

const litStakes = ['0', '1,000', '3,000', '10,000', '30,000', '100,000', '300,000', '500,000'];
const litMakers = ['0.0040%', '0.0039%', '0.0038%', '0.0036%', '0.0034%', '0.0032%', '0.0030%', '0.0028%'];
const litTakers = ['0.0280%', '0.0273%', '0.0266%', '0.0252%', '0.0238%', '0.0224%', '0.0210%', '0.0196%'];
const rhVolume = ['< $1M', '> $1M', '> $10M', '> $20M', '> $50M', '> $200M', '> $500M'];
const rhMaker = ['0.0120%', '0.0117%', '0.0114%', '0.0108%', '0.0102%', '0.0096%', '0.0084%'];
const rhTaker = ['0.0350%', '0.0341%', '0.0333%', '0.0315%', '0.0298%', '0.0280%', '0.0245%'];
const asterThreshold = ['默认', '≥ $5M 且 ≥ 500 ASTER', '≥ $25M 且 ≥ 2,500 ASTER', '≥ $100M 且 ≥ 25,000 ASTER', '≥ $500M 且 ≥ 250,000 ASTER', '≥ $1B 且 ≥ 2,500,000 ASTER'];
const asterGeneral = ['0.040%', '0.035%', '0.033%', '0.023%', '0.020%', '0.016%'];
const asterGroupB = ['0.100%', '0.050%', '0.033%', '0.023%', '0.020%', '0.016%'];
const asterSpotMaker = ['0.005%', '0.0045%', '0.004%', '0%', '0%', '0%'];
const asterSpotTaker = ['0.040%', '0.035%', '0.033%', '0.030%', '0.027%', '0.023%'];
function asterTiers(makers: string[], takers: string[]) {
  return asterThreshold.map((threshold, i) => ({
    tier: `VIP ${i + 1}`, threshold: `14日现货及永续成交量 ${threshold}`, maker: makers[i], taker: takers[i],
  }));
}

export const dex: Venue[] = [
  {
    name: 'Hyperliquid',
    assetRequirements: hlStakes.slice(1).map((stake) => ({
      tier: `${stake.split(' ')[0]} · 质押折扣`,
      assetThreshold: `质押 ${stake.split(' ').slice(1).join(' ')}；现货及永续的质押折扣档独立于成交量费率档，实际适用规则以产品为准。`,
    })),
    collateral: '原生永续以 USDC 保证金结算，多数预言机以 USDT 计价而盈亏记作 USDC；HIP-3 每个 DEX 自定合格报价抵押币，trade[XYZ] 使用 USDC。标准账户跨仓仅同一 DEX；统一账户按同抵押币跨 DEX 共用，不等于多币种跨仓。Portfolio Margin 可合并 HYPE、BTC、USDC、USDT：HYPE LTV 65%、BTC 50%，借币有利息及额度限制，要求主账户加权量>$5M或账户价值>$10k，账户价值<$25M；额度耗尽可能退回普通模式。逐仓及部分仅逐仓市场不应视为多币种全仓。',
    collateralSource: 'https://hyperliquid.gitbook.io/hyperliquid-docs/trading/account-abstraction-modes',
    products: [
      { name: '原生永续', source: hlSource, tiers: hyperTiers(hlPerpMaker, hlPerpTaker), notes: hlNotes },
      { name: '现货', source: hlSource, tiers: hyperTiers(hlSpotMaker, hlSpotTaker), notes: `${hlNotes} 两种现货报价资产之间的交易对 taker 费、maker 返佣及等级成交量贡献降低80%；aligned quote 的 taker 费降低20%、maker返佣提高50%，实际以官方公式为准。` },
      { name: 'trade[XYZ] HIP-3 永续 · 标准', source: xyzSource, tiers: hyperTiers(hlPerpMaker, hlPerpTaker, 2), notes: `${hlNotes} trade[XYZ] 官方标准费为原生永续2倍；其他HIP-3部署者可设置不同费率，不能套用此表。` },
      { name: 'trade[XYZ] HIP-3 永续 · Growth Mode', source: xyzSource, tiers: hyperTiers(hlPerpMaker, hlPerpTaker, 0.2), notes: '仅部署者对合格市场开启时适用，返佣及等级成交贡献也至少降低90%；加密币及其指数、主要持币载体和黄金等不符合资格。具体市场模式实时核实；其他部署者费率不同。' },
    ],
  },
  {
    name: 'Lighter',
    assetRequirements: litStakes.map((stake, i) => ({
      tier: `主网 Premium ${i}`, assetThreshold: `质押 ${stake} LIT；Premium 账户须主动启用，主子账户按 L1 地址合计。`,
    })),
    collateral: 'Lighter 主网基础保证金 USDC；Robinhood Chain 独立部署以 USDG 为基础保证金，不应混同。Simple 账户现货与永续分开，永续仅结算资产作抵押；启用 UTA 后可启用多资产全仓。主网支持 ETH、weETH、XAUT（LTV分别80%、70%、70%）；Robinhood Chain 表列 AAPL、AMD、AMZN、BABA、BE、COIN、CRCL、GOOGL、INTC、META、MSFT、MU、NVDA、ORCL、PLTR、QQQ、SGOV、SLV、SNDK、SPCX、SPY、TSLA、USO（QQQ、SPY为70%，其余50%）。资产有折扣和个人/全局额度，实时以 assetDetails 的 margin_mode 为准；逐仓不等同跨资产全仓。',
    collateralSource: 'https://docs.lighter.xyz/trading/multi-asset-margin',
    products: [
      {
        name: '主网现货 / 永续', source: lighterSource,
        tiers: [
          { tier: 'Standard', threshold: '默认账户', maker: '0%', taker: '0%', notes: '普通订单免费；TWAP、其他高级订单及RFQ收0.01%。' },
          { tier: 'Plus', threshold: '主动启用', maker: '0.005%', taker: '0.005%' },
          ...litStakes.map((stake, i) => ({ tier: `Premium ${i}`, threshold: `质押 ${stake} LIT`, maker: litMakers[i], taker: litTakers[i] })),
        ],
        notes: 'Premium 质押按主账户与子账户的 L1 地址合计；Standard 普通单免费不代表所有订单免费。',
      },
      {
        name: 'Robinhood Chain 现货 / 永续', source: 'https://docs.lighter.xyz/developers/robinhood-chain/overview',
        tiers: [
          { tier: 'Standard', threshold: '默认账户', maker: '0%', taker: '0%' },
          { tier: 'Plus', threshold: '主动启用', maker: '0.015%', taker: '0.015%' },
          ...rhVolume.map((volume, i) => ({ tier: `Premium ${i}`, threshold: `14日交易量 ${volume}`, maker: rhMaker[i], taker: rhTaker[i] })),
        ],
        notes: '独立部署，Premium 按14日交易量而非 LIT 质押分级，费率不可与主网混用。',
      },
      {
        name: '主网二元期权', source: 'https://docs.lighter.xyz/trading/binary-options/fee-structure',
        tiers: ['0', '5,000', '25,000', '100,000', '250,000', '500,000', '1,000,000', '2,000,000'].map((v, i) => ({
          tier: `成交量 ${i}`, threshold: `14日二元期权名义成交额 ${v} USDC`, maker: '市场设定；Up/Down 0%', taker: `市场费率 × ${[1, 0.95, 0.9, 0.85, 0.8, 0.75, 0.7, 0.6][i]} × 质押系数`,
        })),
        notes: 'Up/Down 市场 taker 最高1%；每笔费用=市场费率×账户系数×数量×P×(1−P)，非固定名义费率。LIT质押0/1k/3k/10k/30k/100k/300k/500k对应系数1/0.975/0.95/0.9/0.85/0.8/0.75/0.7，与成交量系数相乘；其他市场费率读取 events，实时等级读取 feeTiers。集成商费用另计。',
      },
    ],
  },
  {
    name: 'Aster',
    assetRequirements: ['500', '2,500', '25,000', '250,000', '2,500,000'].map((asset, i) => ({
      tier: `VIP ${i + 2}`, assetThreshold: `平均持有 ≥${asset} ASTER；仅持有资产不足以达标，还须满足其他资格条件。`,
    })),
    collateral: '永续结算资产包括 USDT 和 USD1；单资产模式与逐仓/全仓是不同设置。多资产模式仅支持全仓，资产按链及折扣率区分：BNB Chain：slisBNB、lisUSD、BTC、ETH、USDT、WBETH、BNB、STONE、LISTA、USD1、USDF、CAKE、asBNB、BonusUSD、TWT、ASTER、TSLAB、CRCLB、SNDKB、NVDAB、USDC；Ethereum：BTC、ETH、USDT、USD1、RSETH、USDC；Arbitrum：USDT、ETH、USDC、USDC.e；Solana：USDT、ETH、USDC、JLP、SOL。资产及折扣率以官方表和交易界面为准。BonusUSD不可提现且仅BNB Chain；负余额可能计息并触发自动兑换。',
    collateralSource: 'https://docs.asterdex.com/trading/perpetuals/single-asset-mode-and-multi-asset-mode',
    products: [
      { name: '订单簿永续 · General / USD1 BTC、ETH、SOL', source: asterSource, tiers: asterTiers(Array(6).fill('0%'), asterGeneral), notes: '每日23:59 UTC评估14日现货及永续成交额与平均 ASTER 持仓，两项均需满足；RWA maker 成交量10倍计入VIP。' },
      { name: '订单簿永续 · Group B', source: asterSource, tiers: asterTiers(Array(6).fill('0%'), asterGroupB), notes: '特殊对名单可能调整；官方费用页面列出 1000NEX、AEON、ASTEROID、AVL、BAY、BASECAT、BLEND、B3、CARDS、CATE、DELTA、FONE、MEME、MARSCOIN、NES、O、OKB、PENGUIN、PUNDIAI、RTX、SKHYNIX 的 USDT 永续；以实际交易页面为准。' },
      { name: '订单簿永续 · RWA / USD1 RWA', source: 'https://docs.asterdex.com/trading/perpetuals/fees-and-specs/fees', tiers: asterTiers(Array(6).fill('0%'), Array(6).fill('0.0125%')), notes: '2026-09-07起所有VIP等级固定 taker 1.25 bps；RWA maker成交量10倍计入VIP。官方费用页将 SKHYNIXUSDT 列入 Group B，不应根据标的推定适用RWA费率；以交易界面为准。' },
      { name: '现货', source: 'https://docs.asterdex.com/trading/spot/spot-fee-structure', tiers: asterTiers(asterSpotMaker, asterSpotTaker), notes: '启用 ASTER 支付现货手续费可再享5%折扣；以交易对实际费率为准。' },
      { name: '1001x 永续', source: 'https://docs.asterdex.com/trading/1001x/fees-and-slippage', tiers: [{ tier: '普通杠杆 · 非500×、750×或1001×', threshold: '非500×、750×或1001×', maker: '不适用', taker: '开仓及平仓各0.08%' }, { tier: '高杠杆 · 500×、750×、1001×', threshold: '500×、750×、1001×', maker: '不适用', taker: '开仓0%；平仓动态，最低0.03%' }], notes: '链上流动性产品，非订单簿 maker/taker 费率；动态平仓费基于盈亏，具体市场及条款以官方为准。' },
    ],
  },
  {
    name: 'Variational Omni',
    kind: '双边询价（RFQ）',
    assetRequirements: [{ tier: '统一费率', assetThreshold: '免交易手续费无需达到特定 USDC 资产门槛，开仓仍须满足保证金要求。' }],
    collateral: 'Perp 和 Swap 均以 USDC 作为保证金和结算资产。Perp 视市场支持全仓或逐仓；全仓共用 USDC 余额，逐仓单独分配。Swap 目前仅支持逐仓。',
    collateralSource: 'https://docs.variational.io/omni/trading/swaps',
    products: [
      {
        name: '永续合约（Perp）', source: 'https://docs.variational.io/omni/trading/fees', tiers: omniTiers,
        notes: '资金费按合约周期另行收付，周期可在 1 至 8 小时之间调整。',
      },
      {
        name: '掉期（Swap）', source: 'https://docs.variational.io/omni/trading/swaps', tiers: omniTiers,
        notes: '持仓跨过交易日收盘时按市场融资成本收付资金费。多空费率分别公布，可能不对称，周末或假期费用可合并计入一次支付。',
      },
    ],
  },
];
