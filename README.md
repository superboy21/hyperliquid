# HyperTools - 跨交易所市场工具包

一个面向加密市场交易者的跨交易所工具包，提供七家交易所的永续资金费率监控与九家交易所的 Spot/Perp 组合分析（搜索页额外支持 Kraken 与 Aster）。

## 功能特性

- **七交易所资金费率监控**：追踪 Hyperliquid、Gate.io、Binance、OKX、Lighter、Bitget 和 Bybit 的永续合约资金费率
- **Spot/Perp 组合分析**：统一搜索八家交易所的现货与永续市场，按选择顺序分析 Perp/Perp、Spot/Spot 或混合价差与比率；现货侧涵盖价格、成交额、波动率与盘口价差
- **科创50套利观察**：`/star50-arbitrage` 以 KSTR 估算净值为基准，对比 Bitget rKSTR 现货和五家交易所 KSTR 永续的折溢价
- **A/B 合成盘口**：`/search` 的价差/比率组合图可一键「显示合成盘口」，左侧 A 腿、右侧 B 腿紧凑五档，中间按买入（买 A / 卖 B）与卖出（卖 A / 买 B）给出 USD 等名义段与累计 USDT；USD 计价按 1:1 等价，不做汇率换算
- **Impact 策略推荐**：基于 Impact 执行价自动枚举跨市场买低卖高组合，展示数量可配置，支持套利空间、手续费、Spot 只能买与收敛天数即时筛选，并给出扣费后收益、美元收益、年化收益率，以及组合资金费率（可选 2 天/最新结算/预测/7 天/30 天均值）与成本（Impact 价差、最优买卖价差）列
- **RPI 盘口模式**：Binance、Gate.io、Bitget、Bybit、OKX 支持读取含 RPI（Retail Price Improvement）订单的盘口计算 Impact，端点失败时回退普通盘口并提示
- **历史数据分析**：在 `/search` 查看资金费率历史及统计指标，按实际结算数据计算累计费率与年化值
- **智能排序与筛选**：按费率、价格、成交量、持仓量、24h 涨跌幅排序
- **资产类型筛选**：按标准资产、XYZ-Hip3、Para-Hip3、Io-Hip3、Mkts-Hip3 分类查看
- **加权平均计算**：持仓量加权平均资金费率
- **响应式设计**：适配桌面端和移动端

## 技术栈

- **框架**：Next.js 16 (React 19)
- **语言**：TypeScript
- **样式**：Tailwind CSS 4
- **状态管理**：React Hooks (useState, useEffect)
- **数据获取**：原生 Fetch API + Hyperliquid SDK + Next.js 服务端代理
- **包管理器**：Bun

## 项目结构

```
src/
├── app/                    # Next.js App Router
│   ├── funding/            # 资金费率监控页面
│   ├── search/             # 跨交易所搜索与 Spot/Perp 组合分析页面
│   ├── star50-arbitrage/   # 科创50与 KSTR 折溢价观察页面
│   ├── api/star50-arbitrage/ # 估算净值与盘口聚合接口
│   ├── api/spot/[exchange] # 七交易所现货公开市场严格代理
│   ├── api/bitget/         # Bitget V3 UTA 公开市场 API 服务端代理
│   ├── layout.tsx          # 根布局
│   └── page.tsx            # 首页
├── components/             # React 组件
│   ├── funding/            # 资金费率监控组件
│   │   ├── FundingMonitor.tsx          # Hyperliquid 资金费率监控
│   │   ├── ExchangeFundingMonitor.tsx  # 通用交易所监控组件
│   │   └── ...
│   ├── search/             # 永续合约搜索组件
│   │   └── CrossExchangeSearch.tsx
│   └── spot-perp-arbitrage/ # 统一市场表、组合图表、混合分析面板、合成盘口与共享现货图表
│       ├── SpotSearchCandlesChart.tsx
│       ├── CombinationOrderBookPanel.tsx  # A/B 合成盘口面板（左侧 A、中间买卖方向、右侧 B）
│       └── LiveOrderBookPanel.tsx         # 单市场实时五档盘口面板
├── lib/                    # 工具函数与服务
│   ├── hyperliquid.ts      # Hyperliquid API 封装
│   ├── gateio.ts           # Gate.io API 封装
│   ├── lighter.ts          # Lighter API 封装
│   ├── search.ts           # 跨交易所搜索逻辑
│   ├── search-candles.ts   # 搜索图表数据获取
│   ├── star50-arbitrage/   # 数据源解析、日期校验与折溢价计算
│   ├── spot-search.ts      # 现货列表、标准化身份与渐进详情
│   ├── spot-search-candles.ts # 现货 K 线获取与标准化
│   ├── spot-impact-price.ts   # 现货盘口冲击价差
│   ├── spot-combo.ts       # 现货 K 线组合纯函数（未接入现货页面）
│   ├── order-book/         # 实时盘口：类型/会话/协议适配 + project.ts 五档投影 + combination.ts 合成盘口
│   ├── spot-perp-arbitrage/ # Spot/Perp 模型、查询、对齐组合与统计
│   ├── symbol-mapping.ts   # API 名称与显示名称映射
│   ├── adapters/           # 交易所适配器（全部浏览器 direct-first，传输失败回退同源代理）
│   │   ├── binance.ts
│   │   ├── bitget.ts       # Bitget 请求调度、标准化与历史数据适配
│   │   ├── bybit.ts        # Bybit 请求调度、包络解析与缓存
│   │   ├── gate.ts
│   │   └── okx.ts
│   └── utils/              # 通用工具函数
└── ...
```

## 核心组件

### FundingMonitor.tsx
Hyperliquid 资金费率监控主组件，包含：
- 汇总统计（总交易对数、HIP-3 资产数、正/负费率数量）
- 筛选控件（资产类型、搜索、排序）
- 实时资金费率数据表格
- 选中资产的历史图表
- 资金费率说明区域

### ExchangeFundingMonitor.tsx
通用交易所资金费率监控组件供七家交易所页面复用；资金费率页可在 Hyperliquid、Gate.io、Binance、OKX、Lighter、Bitget 和 Bybit 之间切换。

### CrossExchangeSearch.tsx
跨交易所搜索与对比工具，支持：
- 多交易所价格/费率对比
- 搜索命中后渐进加载详情，点击结果时按需加载图表
- 组合图表（Spread/Ratio 模式）
- 历史资金费率与成交额子图

`/search` 的历史资金费率统计使用精确的半开时间窗口 `[start, end)`：先累加窗口内实际结算费率，再按窗口或 K 线的实际持续时间年化，不使用 bucket 算术平均值乘当前结算周期。不同结算周期（如 8 小时与 1 小时）、错峰结算、空数据桶和真实 0 费率均分别处理；缺失、空白或非法数据不会伪装成 0。该修正同时覆盖搜索结果的 2/7/30 天统计、单市场与双腿组合分析、资金费率图表及套利策略资金费率字段。独立的 `/funding` 页面保持原有行为。

### SpotSearchCandlesChart.tsx
现货双面板图表（共享组件，位于 `src/components/spot-perp-arbitrage/`）：上方为 K 线，下方可切换报价币成交额或基础币成交量；现货图表不包含资金费率。该组件由 `/search` 的选中现货市场来源图表复用。独立的 `/spotsearch` 页面及其 `SpotMarketSearch` 控制器已移除；现货列表、K 线、订单簿与 Impact 计算继续由共享数据层（`/api/spot/[exchange]`、`src/lib/spot-*`）提供。

### SpotPerpArbitrageController.tsx
`/search` 是仅用于市场分析的跨交易所现货与永续统一搜索页。「现货报价币」默认选中 `USDT`，可同时勾选 `USDT`、`USDC`、`U`、`USD1`、`USD`，也可点击「全选」；不勾选时不显示现货。「永续结算币」可同时勾选 `USDT`、`USD`、`USD1` 和「币本位」，默认勾选 `USDT` 和 `USD`；点击「全选」也会显示未归类的永续，不勾选时不显示永续。`USD` 分类包含原 USDC 永续、Kraken USD 永续和 OKX UM X 合约。两个筛选器都有「全选」和「全不选」按钮，分别只影响现货和永续。普通查询可选择单市场并复用来源图表。关键词前加 `=` 可精确匹配币种代码或完整市场标识，不加 `=` 仍按原方式模糊搜索。`A-B` 和 `A/B` 分别用于价差和比率组合，左右关键词可独立使用 `=`。例如 `=ETH/=BTC` 只匹配 ETH 和 BTC 的市场，再按点击顺序选第一、第二腿。`BTC/USDT` 仍解析为比率查询，不是精确现货交易对查询。

页面还提供 Impact 策略推荐（`寻找策略`）：基于 Impact 买入/卖出执行价枚举所有启用市场的跨市场组合，默认展示套利空间区间内的前五名；策略模式下结果表支持逐市场勾选参与并即时重排，点击推荐行会在结果表上方打开 A 买入/B 卖出的组合图，默认为 `A / B Ratio`，可通过标题旁按钮切换为 `A − B Spread`，再次点击同一推荐即关闭图表。

双腿分析按精确时间戳交集和较短可用历史对齐：Perp/Perp 保留原搜索组合图行为，Spot/Spot 与混合组合展示各腿成交额来源，混合组合还展示有观测值的带符号资金费率。混合分析面板始终消费当前可见时间范围，可按每侧 `0%`、`1%`、`2.5%`、`5%` 或 `10%` 对派生收盘值去尾，并显示均值、总体标准差区间、保留/移除数量及 Spot/Perp 成交额均值；页面不执行自动交易或套利下单。

价差/比率组合图的工具栏还提供「显示合成盘口」开关，把 A、B 两腿的实时五档与等 USD 名义合成方向并列展示；详见下文「A/B 合成盘口」。单市场图表则有独立的「显示实时盘口」开关，盘口表格上方同样提供单行最佳点差与 VWAP 点差（数值及百分比，统一 10px）；WS 左侧可选择 VWAP 每侧报价币预算（默认 5,000，支持 1,000 / 3,000 / 10,000 / 自定义正数）。最佳点差为最低卖价减最高买价，百分比以该市场对应买卖中间价为分母；VWAP 用完整已收到深度，买卖各侧按所选预算成交后计算，深度不足不发布部分预算结果。本市场行情失效或过期时摘要显示 `—`，原累计七列盘口可继续显示上次快照及状态说明。

## 快速开始

### 环境要求

- [Bun](https://bun.sh/)（包管理器）
- Node.js 18+

### 安装

```bash
bun install
```

### 开发

```bash
bun dev
```

### 构建生产版本

```bash
bun build
```

### 启动生产服务器

```bash
bun start
```

## 可用命令

| 命令 | 说明 |
|------|------|
| `bun dev` | 启动开发服务器 |
| `bun build` | 构建生产版本 |
| `bun start` | 启动生产服务器 |
| `bun lint` | 运行 ESLint |
| `bun typecheck` | 运行 TypeScript 类型检查 |
| `bun test` | 运行 Bun 测试套件 |

## 功能详解

### 科创50套利观察

从首页进入 `/star50-arbitrage`，以同一估算净值观察 Bitget rKSTR/USDT 现货，以及 Binance、Bitget、OKX、Gate.io 和 Hyperliquid 的 KSTR 永续折溢价：

```text
估算净值（USD/份）= 昨日 KSTR 净值 × (F₀ ÷ F₁) × (1 + 科创50涨跌幅)
折溢价 = 市场美元价格 ÷ 估算净值 − 1
```

- **数据源**：KSTR 日终净值来自 MoneyDJ「近30日淨值」表；科创50指数来自腾讯；USD/CNH 来自 Yahoo Finance。F₀ 取对应估值日 16:00 UTC 前一分钟的收盘价作为近似，F₁ 为最新汇率。当对应 A 股收盘已包含在净值中，不重复应用该日涨跌幅。
- **净值回退**：KSTR 为美股 ETF，当日净值要在美股收盘后才公布，因此每天 16:00 UTC 起有一段时间、以及整个周末和美股假期，目标净值日尚无数据。此时最多回退 4 个自然日使用最新已公布净值继续估算，汇率基准同步改用该净值当天的 15:59 UTC，页面标注「基于 X 净值」并显示目标净值日；超过 4 天仍无匹配净值时不发布估算值。
- **周末汇率参考**：纽约时间周五 17:00 至周日 17:00（自动适配夏令时）仅允许使用该次周五收盘前最后 3 分钟至收盘的 USD/CNH 报价，并标注「休市参考」。周日开市起恢复 3 分钟新鲜度要求；更早的旧报价、缺失汇率基准等仍会阻止估值。本规则不是完整节假日日历。
- **周末官网 NAV 优先**：同一周末时段内，优先读取 [KraneShares KSTR 官网](https://kraneshares.com/etf/kstr/) 标为该周五的 NAV，直接作为参考净值，不再进行汇率或指数调整，并明确显示官网来源及净值日期。官网请求失败、内容无效或日期不匹配时，仍按 MoneyDJ 净值及原有汇率、指数规则估算；不把周四或上周五净值当作本周五净值。官方 NAV 不依赖汇率和指数的新鲜度，但市场折溢价的 USDT 美元换算仍须有有效 Binance USDC/USDT 报价。
- **净值与估值对照**：采用官网 NAV 时，在旁边独立显示 MoneyDJ 基准净值按原公式计算的非官方估值及基准日期；估值数据不足时单独提示原因，不影响官方 NAV。市场表格仍以官网 NAV 为折溢价基准，不取两者平均或自动改用旁列估值。
- **市场对比**：现货 Bitget `RKSTRUSDT` 与永续 Binance `KSTRUSDT`、Bitget `KSTRUSDT`、OKX `KSTR-USDT-SWAP`、Gate.io `KSTR_USDT`、Hyperliquid `xyz:KSTR` 显示在一张类似 `/search` 的横向滚动、可排序表中，交易对标签与交易所颜色沿用搜索页风格。页面与搜索页同为全宽布局（不再限制 1280px），并压缩列内边距与表头文案，常见桌面宽度下 16 列可完整显示、无需横向滚动；窄屏仍可横向滚动。最新价和买一卖一中间价各自显示净值折溢价；最新价、中间价和持仓价值后不显示 USDT/USDC，原报价币可悬停查看，成交额和持仓价值按美元换算排序，默认按 24h 成交额降序。交易所官方溢价指数（自适应）与净值折溢价分开显示；各指标按市场可用性独立显示，缺失或现货不适用的指标留空，不编造数据。
- **资金费率**：预测费率和最新结算费率上方大字为年化值，下方小字为该期费率；2/7/30 天平均费率直接显示年化数值，不带后缀。
- **买卖价差**：Top 用买一卖一，Impact 按 $200/$1k/$3k/$5k/$10k 预设或自定义金额分别计算买卖执行均价；每侧预算使用该市场的报价币，自定义范围为 1 至 1,000,000，深度不足或未取得盘口时不计算。
- **美元换算**：USDT 价格除以 Binance 现货 USDC/USDT 买卖中间价；USDC 按 1 USD 处理。换算报价缺失或过期时不发布 USDT 市场的折溢价。
- **Binance 数据通道**：Binance 会拒绝部分托管地区的服务器 IP（HTTP 451），因此 Binance 的盘口、USDC/USDT 换算价、成交额/持仓价值/资金费率统计以及 Impact 深度改由浏览器直连 `fapi.binance.com` 与 `api.binance.com` 获取，再合并进服务端快照——与 `/search` 的直连优先策略一致。其余交易所仍由服务端统一取数。
- **刷新与限制**：页面约每 60 秒自动刷新，也可手动刷新。无效、交叉或过期盘口不发布中间价折溢价；Bitget 现货最新价显示的是 ticker 快照时间，并非该笔成交时间，休市期间最新价可能较旧；Hyperliquid 最新成交价也可能滞后，而实时中间价仍在更新。净值折溢价没有扣除手续费、滑点或资金费率，仅供观察，不提供自动交易。

### 资金费率监控

Hyperliquid 市场包含两类资产；其余交易所展示各自支持的永续合约：
1. **标准永续合约**：BTC、ETH、SOL 等传统加密货币永续合约
2. **HIP-3 资产**：Hyperliquid Improvement Proposal 3 支持的扩展资产，包括：
   - **XYZ-Hip3**：商品（GOLD、SILVER）、股票（AAPL、TSLA、NVDA）、ETF（DRAM、XLE）、指数（SP500、JP225）、FX（JPY、EUR）等
   - **Para-Hip3**：市场主导指数（BTC.D、TOTAL2、OTHERS）
   - **Io-Hip3**：AI 与科技主题资产（OAI、ANTH、IONQ、NBIS、SNDK、DRAM 等）
   - **Mkts-Hip3**（Kinetiq Markets）：指数（US500、USTECH、SMALL2000）、债券（USBOND）、波动率（BVIV）

HIP-3 市场由 API 动态发现，不设硬编码列表；当前启用的 dex 为 `xyz`、`para`、`io`、`mkts`。已下架（`isDelisted`）的市场会被自动过滤，不再展示。

### API 名称映射

部分资产的 API 内部名称与前端显示名称不同，已自动映射（请求仍使用 API 名称）：
- `xyz:CL` → `xyz:WTIOIL`
- `xyz:SKHX` → `xyz:SKHYNIX`
- `xyz:SMSN` → `xyz:SAMSUNG`
- `para:BTCD` → `para:BTC.D`
- `mkts:USTECH` → `mkts:QQQ`
- `mkts:USBOND` → `mkts:TLT`
- `mkts:SMALL2000` → `mkts:IWM`

### 跨交易所搜索

支持以下交易所的实时数据对比：
- Hyperliquid
- Gate.io
- Binance
- OKX
- Lighter
- Bitget
- Bybit
- Kraken（仅 `/search`）
- Aster（仅 `/search`）

搜索首次加载九家交易所的基础市场列表；只有在输入搜索条件并产生结果后才渐进获取详情字段，K 线以及用于图表的资金费率历史按需加载。

### Kraken 现货与永续

在 `/search` 选择 **Kraken** 后搜索 `BTC` 等币种。现货支持 USD、USDT、USDC；查看 `BTC/USD` 时将现货报价筛选切到 **USD** 或 **全部**。永续仅纳入 Kraken 国际站的加密 USD 线性永续，不含普通交割合约与 TradFi 合约；`/funding` 不变。

- 资金费率使用相对费率，区分下一小时预测和已结算周期；当前小时不计入已结算历史。
- 「溢价指数 → 自适应」读取 Kraken 官方 WebSocket `ticker.premium` 快照；匹配到的 Kraken 永续共用一条短连接。固定美元预算仍使用 Kraken 盘口和指数价按统一公式估算，数据来源可在单元格悬停查看。
- 永续 K 线的 USD 成交额按基础币成交量 × 收盘价估算；周线汇总每日估算额。现货仍按 Kraken 提供的 VWAP × 成交量计算。
- Kraken 现货的分钟线最多回溯约 12 小时。REST 现货 ticker 不提供滚动 24 小时涨跌，表中留空。
- 实时盘口支持 REST 与公开 WebSocket；不提供专用 RPI 盘口。

### Aster 现货与永续

在 `/search` 选择 **Aster** 后搜索币种或股票代码。永续取自 `fapi.asterdex.com` 的 `exchangeInfo`（仅 `PERPETUAL` 且 `TRADING`），保留真实报价币（USDT、USD1、USDC、U）；股票类合约同样展示，资产类别为「股票/指数」，标签带「股票」。现货取自 `sapi.asterdex.com`（USDT、USD1 等）；查看 USD1 现货时，在「现货报价币」中勾选 **USD1**，或点击 **全选**。`/funding` 不变。

- 资金费率周期按 `fundingInfo` 逐合约读取（1/2/4/8 小时混合），缺失按 8 小时。
- 持仓量不在批量接口中，搜索命中后按合约逐个补齐（最多 80 个，6 并发）。
- 「溢价指数 → 自适应」读取 `premiumIndexKlines` 最新一分钟 K 线 close。该接口未列入 Aster V3 官方文档，单元格悬停会注明；缺失时留空，不用盘口估算替代。固定美元预算仍用 Aster 盘口和指数价按统一公式估算。
- 永续盘口支持 REST 与公开 WebSocket（`fstream.asterdex.com` 局部深度）；现货盘口仅 REST。均无 RPI 盘口。

### Binance 币本位永续（COIN-M）

在 `/search` 选择 **Binance**，搜索 `BTC`、`BTCUSD CM` 或完整合约 ID `BTCUSD_PERP`。币本位永续与同币种的 USDⓈ-M 永续分别展示。列表随 Binance 更新，仅纳入交易中的币本位永续，不纳入季度等到期交割合约；`/funding` 保持原范围。

- 持仓价值和成交额按张数 × USD 合约面值计算；实时盘口和 Impact 再按各档价格换算为基础币数量。
- 资金费率历史与实时预测分开取数；配对交易的币本位资金收益按固定 USD 面值折算，不把线性合约的价格权重套到币本位腿上。
- 普通盘口使用 COIN-M 接口；RPI REST 深度使用 Binance 统一的 `fapi/v1/rpiDepth`。两条路径均保留原始合约 ID。

### OKX CM 永续与 UM X 合约

`/search` 保留原有 USDT 永续，并动态纳入 OKX 在线的**加密币本位永续（CM）**与 **USD 本位 X 合约（UM X）**。同币种的各类合约独立展示；可用币种、显示名或完整 OKX 合约 ID 搜索。

- **CM 永续**：逆向、币本位结算。实时与 Impact 盘口数量按每档价格把固定 USD 合约面值换算为基础币数量。
- **UM X 合约**：USD 本位线性交割永续，按 `ruleType=xperp` 动态发现。虽有到期日，但采用与永续合约一致的资金费率机制。
- **范围边界**：不纳入普通到期交割的 CM/UM 合约、盘前 X 合约及非加密币标的。`/funding` 的 OKX 列表仍为 USDT 永续。
- **分析口径**：CM 的组合资金收益按固定 USD 面值 × 结算费率计算；UM X 与线性合约仍按结算价格/入场价格加权。

OKX 市场范围由公共 API 实时发现，不设硬编码币种名单；上线或下线会自动同步到搜索结果。

支持组合图表语法：
- `ETH-BTC`：价差图（Spread）
- `ETH/BTC`：比率图（Ratio）

### Spot/Perp 组合分析

`/search` 将八家交易所的 Spot 与 Perp 市场合并到同一查询和结果表中。页面支持来源单市场图表，以及按选择顺序生成的 Perp/Perp、Spot/Spot 和混合组合图；组合窗口以精确对齐后的较短历史为准，混合统计与图表共享同一可见范围。现货列表、K 线、订单簿与 Impact 深度继续由共享数据层提供（`/api/spot/[exchange]`、`src/lib/spot-*`、`src/components/spot-perp-arbitrage/SpotSearchCandlesChart.tsx`）。本功能用于观察与统计，不包含自动套利执行。

### Impact 策略推荐

在 `/search` 点击 `寻找策略` 可打开策略推荐面板：

- **组合枚举**：基于 Impact 买入执行价（ask VWAP）与卖出执行价（bid VWAP），比较所有启用市场的跨市场方向，跳过自身配对与无效深度；开启「Spot 只能买」时现货只能作为买入腿
- **默认参数**：Impact value `$3000`、套利空间 `0.2%–1.5%`、总手续费率 `0.1%`、收敛 `3 天`（支持 3/7/14/30/90/180 天预设及自定义）
- **推荐数量**：展示条数可配置，不再固定前五名
- **即时筛选**：套利空间、手续费、Spot 只能买、收敛天数与市场勾选均基于当前 Impact 结果即时重算，只有修改 Impact value 需要手动刷新
- **收益列**：套利空间、扣费后收益、美元收益（Impact value × 扣费后收益率）以及按收敛天数年化的收益率
- **组合资金费率与成本列**：组合资金费率支持按 2 天均值（默认）、最新结算、预测、7 天或 30 天均值计算并按各自结算周期年化；成本列展示双腿 Impact 价差与最优买卖价差
- **策略图表**：点击推荐行打开 A 买入/B 卖出组合图，默认 `A / B Ratio`，可切换为 `A − B Spread`；再次点击同一行关闭图表

### A/B 合成盘口

`/search` 的价差（`A − B`）或比率（`A / B`）组合图在图表工具栏提供「显示合成盘口 / 隐藏合成盘口」按钮；按钮只在当前双腿组合已有有效对齐 K 线时出现，隐藏时完全不发起盘口请求。

面板为「左 A 腿 · 中间合成 · 右 B 腿」：左右各是紧凑的买卖五档，列顺序为「量（报价币）/ 量（商品币）/ 买价 / 档 / 卖价 / 量（商品币）/ 量（报价币）」。报价币量为该档价格乘以该档商品币量，非累计；中间按方向分成两块，买入组合自上而下按第 5 档至第 1 档显示（不足五档仅倒序现有档位），卖出组合仍按第 1 档至第 5 档显示，原有累计金额不变：

- **买入**：买 A（卖盘）+ 卖 B（买盘）
- **卖出**：卖 A（买盘）+ 买 B（卖盘）

点差摘要：中间买卖组合之间、左右单腿标题描述与盘口表格之间均以紧凑单行显示最佳点差及 VWAP 点差（数值与百分比）。WS 模式勾选左侧的 **VWAP 报价币数量** 下拉统一控制三处预算，默认 **5,000**，可选 **1,000 / 3,000 / 5,000 / 10,000 / 自定义正数**；组合每方向每腿、单腿买卖每侧均使用该金额及各自报价币。调整只基于已收到盘口重新计算，不额外订阅或请求。

数值点差口径不变：组合为「买入组合值 − 卖出组合值」，单腿为「卖价 − 买价」，均保留符号。**组合百分比为两腿对应百分比之和**：最佳为 A 腿最佳 % + B 腿最佳 %，VWAP 为 A 腿 VWAP % + B 腿 VWAP %，价差/比率模式相同，不再除以组合中间值。单腿百分比仍为点差除以本腿对应买卖中间值绝对值再乘 100；任一腿对应百分比不可计算时，组合该百分比显示 `—`，有限的数值点差仍保留。

VWAP 使用完整已收到深度（不受五档/五段显示限制），先按实际成交报价额 / 基础币数量计算各侧均价；深度不足不发布部分预算数值，不含手续费。单腿指标独立校验本腿行情，不因另一腿失效或两腿时间差超限而清空；本腿过期等不可用状态会显示 `—` 与原因。

撮合口径：

- **等 USD 名义**：每段金额取两腿剩余可成交 USD 名义中较小的一侧，该腿随即用尽，下一段继续。
- **累计 USDT 不双倍计算**：累计为两腿在该方向共同成交的 USD 名义，不是任一单腿的完整深度，也不是两腿金额之和。
- **报价等价**：两腿报价名称只要包含 `USD`（大小写不敏感）即按 **1:1** 等价处理——USDT、USDC、FDUSD、BUSD、TUSD、USD1、USDE 等都在内，`FDUSD`/`BUSD`/`TUSD` 这类不以 `USD` 开头的名称同样成立。**不做任何汇率换算**；报价不含 `USD` 的组合显示「暂不支持」，基础币名称含 `USD` 不会让该组合被接受。
- **有限深度**：每个方向最多 5 段；一侧深度先耗尽即停，并如实给出段数与累计值，不补造档位。
- **新鲜度**：每腿上限 20 秒、两腿接收时间差上限 10 秒。超出时**停止显示合成可成交值**；单腿盘口仍保留上次快照并标注为旧数据（已过期），避免被误读为当前行情。
- **回退提示逐腿**：每条腿各自标注实际来源与回退原因；一侧回退显示「回退提示」，两腿都回退显示「两腿均已回退」，并保留各腿自己的提示条目。
- **数据源回退链**：继承单市场盘口的 `RPI WS → 普通 WS → RPI REST → 普通 REST`（不支持 RPI 的产品跳过对应阶段；REST 模式为 `RPI REST → 普通 REST`）。

生命周期：切换任一条腿会关闭面板并重置盘口会话（不沿用旧订阅），改变 K 线周期只重载 K 线、不重建 WS 连接。模式（价差/比率）与主图联动且仅影响展示公式，不套用 β 加权或配对交易权重。

合成值只反映公开盘口在该时刻的报价组合，用于观察与比较，不构成成交、收益或套利可行性的保证。

### 数据更新频率

- 资金费率列表每 5 分钟自动刷新
- 资金费率页的历史数据和图表在选中资产时按需加载
- 搜索详情在搜索命中后渐进加载，搜索图表在选中结果时按需加载
- 数据来自各交易所公开市场 API，无需交易所 API Key；部分请求通过 Next.js 服务端代理转发

### 排序选项

| 排序字段 | 说明 |
|----------|------|
| 费率 | 当前年化资金费率 |
| 价格 | 当前标记价格 |
| 涨跌 | 24h 价格变化百分比 |
| 成交量 | 24h 交易量 |
| 持仓量 | 未平仓合约价值 |
| 名称 | 按名称字母排序 |

## API 集成

除 Kraken 永续外，行情 REST 请求采用浏览器 direct-first + 同源代理回退：浏览器先直连交易所公开 REST API，仅在网络/CORS/客户端超时、上游 HTTP 403/451 或最终 5xx 时回退一次到同源 Next.js 路由（`429` 只在直连侧按各交易所退避重试，绝不经代理绕过；普通 4xx、业务包络错误与用户取消不触发回退）。同源路由固定上游主机与白名单端点/参数，服务端可经 `PROXY_URL`（或 `HTTP(S)_PROXY`）出站：

- Hyperliquid：浏览器直连 `POST https://api.hyperliquid.xyz/info`（`metaAndAssetCtxs`、`fundingHistory`、`candleSnapshot`、`l2Book`、`meta`），失败回退 `POST /api/hyperliquid`
- Gate.io：浏览器直连 `https://api.gateio.ws/api/v4`，失败回退 `/api/gate/futures/usdt/*`（ticker/contracts 聚合 enrichment 在直连与代理两侧保持一致；批量最新结算按 50 个合约分片回退）
- Binance：浏览器直连 `https://fapi.binance.com/fapi/v1/*`，失败回退 `/api/binance`、`/api/binance/klines`
- OKX：浏览器直连 `https://www.okx.com/api/v5/*`（200ms 串行队列、Retry-After 退避、10s 快照缓存），失败回退 `/api/okx`
- Lighter：浏览器直连并经 300ms 全局限流，失败回退 `/api/lighter`
- Bitget：浏览器直连 `https://api.bitget.com/api/v3/market/*`（单并发调度器、完整 `{code,msg,data}` 包络校验），失败回退 `/api/bitget`（含 `rpi-orderbook`，代理同样返回完整包络）
- Bybit：浏览器直连 `https://api.bybit.com/v5/*`（2 并发调度、完整 `{retCode,result}` 包络校验），失败回退 `/api/bybit`
- Kraken 永续：同源 `/api/kraken` 转发到 `futures.kraken.com`，避免上游 REST 的跨域限制
- Aster 永续：浏览器直连 `https://fapi.asterdex.com/fapi/v1/*`，失败回退 `/api/aster`（白名单端点与参数）
- 现货：九家统一经 `spotFetch` 直连优先，失败回退严格门面 `/api/spot/[exchange]`

这些公开市场数据无需交易所认证；服务端代理用于处理 CORS/地区限制、参数白名单、超时和上游错误映射。项目不再包含任何 CCXT 运行时路径（路由、分支、开关与依赖均已移除）。

非 Gate 同源代理统一错误映射：调用方取消返回 `499`，上游或代理超时返回 `504`，传输失败或上游成功响应无法解析时返回 `502`。代理请求按规范化请求键合并并发请求；只有成功解析且通过语义校验的 JSON 才可进入完成值缓存。元数据 TTL 为 5 分钟，热门批量实时列表仅做并发合并（TTL `0`）；订单簿、RPI 和当前 ticker/funding 不做完成值缓存。Kraken 永续历史资金费率和 K 线分别短缓存 60 秒和 30 秒。

### 现货严格代理

`/api/spot/[exchange]` 是九家交易所的严格现货门面，允许 `list`、`candles`、`book` 三类操作，另有 Bitget 和 Kraken 的 `instruments` 元数据操作，以及 Bitget 独有的 `realityBook` 公共 V3 SPOT 订单簿操作。参数按白名单校验并映射到固定上游主机。Kraken 现货 REST 深度上限为 500 档；Hyperliquid 现货列表使用 `spotMetaAndAssetCtxs`，PURR 请求使用上游要求的 `PURR/USDC`，其余索引市场使用 `@index`。

### RPI 盘口模式

RPI（Retail Price Improvement）订单是改进散户成交价的特殊挂单，各交易所的普通 order book 均会剔除 RPI 订单。Impact 计算支持切换 `normal` / `rpi` 盘口模式：Binance（USDⓈ-M 合约 `rpiDepth`）、Gate.io、Bitget、Bybit、OKX 走各自专用 RPI 端点读取含 RPI 的盘口，Hyperliquid、Lighter、Kraken 与 Aster 无 RPI 端点，Impact 直接使用普通盘口；RPI 端点失败时自动回退普通端点并提示用户。端点机制研究详见 `docs/rpi-mechanism-research-binance-bybit-gate.md`。

### Bitget Reality rToken 现货

Bitget Reality Protocol 股票代币（rToken，如 RAAPLUSDT）的订单经券商路由至美股撮合。现货列表通过全量 instruments 的 `isReality` 标记识别 rToken（1 小时缓存）。UTC 周一至周五仍优先使用 ticker BBO（锚定美股盘口），缺少 ticker BBO 时保留既有 orderbook fallback；UTC 周六、周日则 Top 与 Impact 专用 Bitget 公共 V3 `GET /api/v3/market/orderbook?category=SPOT&symbol=...&limit=...`，解析 `data.b` / `data.a`，失败、空或缺少可用两侧时严格不回退 ticker BBO、RPI 或旧 V2 orderbook。该 V3 公共盘口不是经过认证的 Reality canonical depth，不能据此宣称券商路由的真实可成交深度；安全最大请求深度为 150 档。

### Bybit USDC 与币本位永续

`/search` 的 Bybit 列表包含交易中的 USDT、USDC 线性永续及反向永续，不纳入到期交割。以 BTC 为例，`BTCUSDT`、`BTCPERP`（显示 `BTCUSDC`）和 `BTCUSD`（显示 `BTCUSD CM 永续`）独立列出。USDC 永续归入「USD」，反向永续归入「币本位」，后者需手动勾选。`/funding` 仍只纳入 Bybit USDT 永续。

反向永续的持仓价值按 USD 面值取值，K 线保留基础币成交量与 USD 成交额，普通和 RPI 盘口按每档价格将 USD 数量换算为基础币数量。反向溢价指数 K 线可用时直接取自 Bybit V5 接口（当前官方文档仅列线性类别）。

### Bitget V3 UTA

- `/search` 支持 `USDT-FUTURES`、`USDC-FUTURES` 和 `COIN-FUTURES` 中状态为 `online`、类型为 `perpetual` 的合约，不纳入到期交割。以 BTC 为例，`BTCUSDT`、`BTCPERP`（USDC）、`BTCUSD_CM`（币本位）分别显示，也可直接搜原始 ID。「永续结算币」的 `USD` 包含 Bitget USDC 永续，「币本位」包含 Bitget CM 永续。`/funding` 仍只纳入 Bitget USDT 永续。
- CM 的普通和 RPI 盘口（REST/WS）按每档价格将 USD 数量换算为基础币数量，供价差和 Impact 计算。
- `/api/bitget` 仅允许映射到 `/api/v3/market/instruments`、`tickers`、`current-fund-rate`、`history-fund-rate`、`candles`、`history-candles`、`orderbook` 和 `rpi-orderbook` 的公开操作，并校验参数后由服务端代理转发；成功时返回完整 `{code,msg,data}` 包络，与直连调度器的解析契约一致。
- `src/lib/adapters/bitget.ts` 将列表、历史资金费率、K 线和订单簿统一为项目的标准数据结构；显示名称与请求所需的原始 `rawSymbol` 分开保存。
- 资金结算周期不是固定值：适配器读取每个合约的实际 1、2、4 或 8 小时间隔，并据此计算周期费率与年化值。
- 所有 Bitget 浏览器请求共享 FIFO 单并发调度器，请求启动至少间隔 250ms（附少量抖动），并对超时、HTTP 429 和 5xx 执行有上限的重试；取消信号会停止排队或进行中的请求。
- 历史 K 线先请求一次近期端点，再按需分页回溯历史端点；周线由 UTC 周一开始的日线聚合生成。Funding 页面详情和 Search 图表均按需获取历史数据。

## 部署

本 Next.js 应用可部署至：
- Vercel（推荐）
- Netlify
- Docker 容器
- 任何 Node.js 托管平台

### 出站代理（可选）

服务端同源路由经 `src/lib/utils/proxy.ts` 出站，按以下优先级读取代理配置（仅 Node.js 运行时经 `undici.ProxyAgent` 生效，Edge 运行时自动降级为直连）：

```text
PROXY_URL > HTTP_PROXY > HTTPS_PROXY > http_proxy > https_proxy
```

配置代理后，代理请求失败会明确报错，绝不静默绕过代理直连。本地开发可在 `.env.local` 设置 `PROXY_URL=http://127.0.0.1:10808`；Docker 部署时显式透传：

```yaml
environment:
  PROXY_URL: ${PROXY_URL:-}
```

注意：该变量只影响服务端路由出站，不影响浏览器直连；浏览器直连失败才会回退到同源代理。不要仅凭单一网络环境把某家交易所静态改为 proxy-first：浏览器 CORS、地区限制、系统代理和部署出站策略都可能变化，应保持 direct-first，并在取得按交易所/动作区分的持续成功率数据后再考虑短 TTL 自适应偏好。`.env*` 文件不会进入 Docker 构建上下文，生产配置请使用运行时环境变量。

### Docker

```bash
docker compose build
docker compose up -d
```

冒烟检查（需服务已启动）：

```powershell
Invoke-WebRequest "http://localhost:3000/api/bybit?action=tickers"
Invoke-WebRequest "http://localhost:3000/api/spot/binance?action=list"
```

## 参与贡献

1. Fork 本仓库
2. 创建功能分支（`git checkout -b feature/amazing-feature`）
3. 提交更改（`git commit -m 'Add some amazing feature'`）
4. 推送至分支（`git push origin feature/amazing-feature`）
5. 发起 Pull Request

## 许可证

本项目基于 MIT 许可证开源，详见 LICENSE 文件。

## 免责声明

本工具仅供参考，不构成投资建议。加密货币交易存在重大风险，可能不适合所有投资者。过往表现不代表未来收益。请在做出任何交易决策前，自行评估财务状况并进行充分研究。

## 致谢

- Hyperliquid 提供公开 API
- 开源的 Next.js 和 Tailwind CSS 社区
- 所有贡献者

## 更新日志

### v2026.12.04.3
- 科创 50 页面改为与 `/search` 一致的全宽布局，并压缩表格内边距与表头文案（「当前结算周期」→「结算周期」、「平均费率（2 天）」→「平均 2 天」），表格宽度由约 1485px 降至约 1090px，常见桌面宽度下 16 列可一次看完，无需拖动横向滚动条

### v2026.12.04.2
- 修复每天 16:00 UTC（北京时间 0:00）起、以及整个周末都提示「官方净值日期不符合预期」：KSTR 当日净值需等美股收盘后公布，现将最多 4 天内的最新已公布净值用于估算，汇率基准同步取该净值当天的 15:59 UTC，页面标注「基于 X 净值」；超过 4 天仍无匹配净值才停止估算

### v2026.12.04
- 科创50页面的 Binance 数据（盘口、USDC/USDT 换算、成交额/持仓价值/资金费率统计、Impact 深度）改为浏览器直连获取，与 `/search` 一致；解决部署机 IP 被 Binance 451 拒绝导致的缺数据与排序失效
- 撤销上一版的 OKX/Bitget USDC/USDT 回退，换算只使用 Binance 现货中间价

### v2026.12.03.2
- 修复部署版科创50市场表「24h成交额」「持仓价值」点击无法排序：Binance 现货下单在部分托管地区被 451 拦截，USDC/USDT 换算缺失导致两列全部为空；现按 Binance → OKX → Bitget 顺序取现货 USDC/USDT 中间价，且换算不可用时仍按原报价币数值排序
- 「计算依据」中的 USDC/USDT 来源标签改为显示实际取价交易所

### v2026.12.03
- 首页新增「科创50套利观察」入口：按美元汇率反向调整后的 KSTR 估算净值，在类似搜索页的横向可排序表中对比 rKSTR 现货与五家交易所永续的最新价、中间价及各自折溢价；支持 Top / Impact 与手动刷新，约每 60 秒自动刷新
- `/search` 新增 OKX 加密币本位永续（CM）与 USD 本位 X 合约（UM X），同币种各合约独立展示并支持精确合约 ID 搜索
- 仅纳入在线加密 CM 永续与 `ruleType=xperp` 的 UM X；排除普通到期交割合约、盘前 X 与非加密币标的，`/funding` 保持 USDT 永续范围
- CM/UM X 实时盘口、Impact 与组合资金收益按各自合约类型和 USD 面值处理
- 搜索结果表头保持横排，避免“当前结算周期”等标题逐字换行导致标题栏过高
- 验证通过：1445 项 Bun 测试、TypeScript 类型检查、ESLint，以及 BTC/ETH 搜索与两类合约 K 线/盘口浏览器实测

### v2026.10.24
- 单市场与组合盘口新增最佳点差、VWAP 点差及可调报价币预算（1,000/3,000/5,000/10,000/自定义），实时与合成盘口均支持

### v2026.10.23
- `/search` 价差/比率组合图新增「显示合成盘口」：左 A 腿、中间买入=买 A 卖 B / 卖出=卖 A 买 B、右 B 腿，紧凑五档
- 合成方向按两腿 USD 等名义逐段推进，每段金额取剩余可成交金额较小的一侧，累计 USDT 为两腿共同成交名义而非两腿相加
- 报价名称含 `USD`（大小写不敏感）全部按 1:1 等价（含 FDUSD/BUSD/TUSD/USD1/USDC/USDE），不做汇率换算；非 USD 报价显示「暂不支持」，基础币含 `USD` 不构成资格
- 每方向最多 5 段；每腿 20 秒新鲜度上限与 10 秒两腿时间差上限超出时停止显示合成可成交值，单腿保留上次快照并标为旧数据
- 逐腿回退提示，数据源继承 `RPI WS → 普通 WS → RPI REST → 普通 REST`；切换任一条腿关闭并重置盘口会话，改变 K 线周期不重建连接

### v2026.10.15
- Hyperliquid HIP-3 dex 调整：移除 `hyna`，新增 `io` 与 `mkts`；当前启用 dex 为 `xyz`、`para`、`io`、`mkts`
- `/funding` 分类筛选与徽章同步为 XYZ-Hip3、Para-Hip3、Io-Hip3、Mkts-Hip3
- 新增 Mkts-Hip3 展示名映射：`mkts:USTECH` → `mkts:QQQ`、`mkts:USBOND` → `mkts:TLT`、`mkts:SMALL2000` → `mkts:IWM`
- 过滤 `isDelisted` 市场：原生 perp 与 HIP-3 均不再展示已下架市场（已验证上游全部下架市场的资金费率与持仓量均为 0）
- 同步更新 README 与 memory bank，消除 Vntl-Hip3 / Km-Hip3 等历史描述偏差
- 验证通过：940 项 Bun 测试、TypeScript 类型检查、ESLint

### v2026.09.08.2
- 修复 Gate candle：`v` 按 `quanto_multiplier` 转换为基础币成交量；OKX 使用官方 `volCcy`。Gate `sum` 与 OKX `volCcyQuote` 保持官方报价币成交额，缺失时不再错误估算；canonical detail 同步修复
- 回归验证通过：811 项 tests、TypeScript typecheck、ESLint；实时 BTC 日成交量约为 Gate 3.9 万–4.3 万、OKX 4.8 万–5.1 万

### v2026.09.08.1
- 修正 `/search` 历史资金费率统计：窗口内先累计实际结算费率，再按真实窗口时长年化，避免用 bucket 算术平均值乘当前结算周期导致 1 小时/8 小时周期切换或空桶时失真
- 统一搜索图表、2/7/30 天统计、单市场分析、Perp/Perp 与混合组合分析的资金费率口径；精确选区使用 `[start, end)`，支持错峰结算并保留真实 0 费率
- 加强各交易所搜索数据边界：缺失、空白、非有限费率不再伪装成 0；Gate 历史严格验证 cutoff 覆盖；Lighter 使用正确的秒级查询与费率单位；Gate/OKX 预测费率正确传递至套利策略
- 修正“区间累计资金费率”面板的 0 值、无样本和精确选区覆盖提示显示
- 新增资金费率统计、历史分页、覆盖边界、无效值与预测费率回归测试；`/funding` 页面保持原有行为不变
- 验证通过：766 项 Bun 测试、TypeScript 类型检查、ESLint、Next.js 生产构建

### v2026.09.06
- 全交易所统一浏览器 direct-first + 同源代理回退：补齐 Hyperlink（新增严格 `POST /api/hyperliquid`）、Gate（直连优先 + enrichment 对齐 + 批量 50 分片）、Bitget（`rpi-orderbook` 代理与完整包络契约）三条缺失链路；Binance/OKX/Lighter/Bybit/Spot 收敛到同一失败分类（仅网络-CORS-超时/403/451/最终 5xx 回退；429 同侧退避；4xx-业务错误-取消不回退）
- 服务端路由全部收紧为固定端点/参数白名单并统一经 `proxyFetch`（配置代理后失败不再静默直连）；`undici` 移入运行时依赖
- 非 Gate 代理错误统一为调用方取消 `499`、上游/代理超时 `504`、传输或成功响应解析失败 `502`；新增并发请求合并与严格缓存边界：成功解析 JSON 才可缓存，元数据 TTL 5 分钟，热门批量实时列表 TTL `0` 仅合并 in-flight 请求，订单簿/RPI/K 线与历史/按交易对实时数据/当前 ticker 与 funding 及业务错误包络均不缓存
- 彻底移除 CCXT 运行时路径：删除 Binance/Gate/OKX 三条 `/ccxt` 路由、`exchange-flags.ts` 及开关、`ccxt` 依赖与 `next.config.ts` external 配置；`TransportMode` 收窄为 `"native"`；删除零引用的整个 `src/lib/normalizers/` 目录
- 验证通过：Bun 测试套件、TypeScript 类型检查、ESLint、Next.js 生产构建

### v2026.09.01
- 组合图加权联动统计面板：波动率平价或自定义配比生效时，统计面板的比值/价差当前值、均值、±1σ/±2σ 区间及较均值百分比均按同一配比重算，公式为 Ratio `(wA×A)/(wB×B)`、Spread `wA×A−wB×B`，基于对齐后的原始双腿收盘价重建加权序列后再做去尾与总体标准差
- 年化资金费率差均值按 `wA×腿1费率 − wB×腿2费率` 加权重算（Spot 腿按 0，混合对按 `perpLeg` 符号区分），保留原有真实样本与区间口径；平均成交额计算与样本数保持不变
- 切换交易对/区间时自动重置为 `1:1` 并拒绝旧图表的延迟回调，缩放时保持视口
- 验证通过：471 项测试、TypeScript 类型检查、ESLint、Next.js 生产构建

### v2026.08.31
- Spread/Ratio 组合图新增波动率平价与自定义配比：所有 Perp/Perp、Spot/Spot、混合组合图在图表上方提供「波动率平价」「自定义配比」控制，基于当前可见区间（含预设区间与 ECharts 缩放）对两腿原始收盘价按对数收益样本方差与 `sqrt(365d/平均间隔)` 年化分别计算波动率，取反比并归一化为最小权重为 1 的配比，图表按 `(wA×A)/(wB×B)` 与 `wA×A−wB×B` 加权并显示两腿年化波动率与当前 `A:B`，再次点击恢复 `1:1`
- 自定义配比支持分别输入 `A`/`B` 正数权重（默认 `1:1`），校验后「应用」生效，未确认前保持 `1:1` 并提示待应用状态，两种模式互斥且切换数据源时自动重置；加权仅作用于 OHLC 显示，成交额/资金费等元数据不变，缩放时保持视口并在无效窗口时回退 `1:1`
- 验证通过：462 项测试、TypeScript 类型检查、ESLint、Next.js 生产构建

### v2026.08.30
- 搜索页交易所筛选改为包含式多选：选中一个或多个交易所时仅显示其并集，未选中任何交易所则显示全部；再次点击已选项可取消选中，全部取消后恢复全量
- 更新筛选文案与按钮状态：新增「交易所（可多选；未选择表示全部）」标签，选中状态使用高亮勾选与中英文提示，空结果文案同步提示交易所选择
- 验证通过：454 项测试、TypeScript 类型检查、ESLint

### v2026.08.29
- Bitget Reality rToken 周末定价修正：UTC 周六/周日的 Top 与 Impact 改用 Bitget 公共 V3 SPOT orderbook（`GET /api/v3/market/orderbook?category=SPOT`，解析 `data.b`/`data.a`，安全上限 150 档），通过严格的 Bitget 专用 `realityBook` 上游动作实现，保留 direct-first + 代理回退
- 失败、空或缺少可用买卖两侧时严格不回退 ticker BBO、RPI 或旧 V2 订单簿；该公共 V3 盘口不是经认证的 Reality canonical depth
- 工作日保留 ticker BBO 假想盘口（`$10000` 名义深度）及既有 fallback，非 Reality 市场与其他交易所行为不变；周末路径绕过 RPI 重试与回退提示
- 验证通过：454 项测试、TypeScript 类型检查、ESLint、Next.js 生产构建及 RAAPLUSDT V3 实时盘口冒烟

### v2026.08.26
- Impact 策略推荐新增组合资金费率列：支持 2 天均值（默认）、最新结算、预测、7 天与 30 天均值五种费率来源，并按各腿结算周期年化（现货腿按 0 处理）
- 策略推荐表新增成本列：双腿 Impact 价差与最优买卖价差
- 策略推荐展示数量可配置，不再固定前五名；默认最小套利空间下限调整为 `0.2%`
- 新增 RPI 盘口模式：Binance USDⓈ-M 合约、Gate.io、Bitget、Bybit、OKX 支持读取含 RPI 订单的盘口计算 Impact，端点失败自动回退普通盘口并提示；新增 `src/lib/rpi-book.ts` 与机制研究文档
- Bitget Reality rToken 现货识别与定价修正：通过 instruments `isReality` 标记识别 rToken，中间价/价差与 Impact 优先使用 ticker BBO 假想盘口（bid/ask 各 `$10000` 名义深度），orderbook 仅作 fallback
- 新增 `scripts/` 探测脚本（rToken 价差与 Reality instruments 核验）
- 验证通过：Bun 测试套件、TypeScript 类型检查

### v2026.08.22
- 新增 Impact 策略推荐（`寻找策略`）：基于 Impact 买入/卖出执行价枚举所有启用市场的跨市场组合，默认展示套利空间区间内的前五名
- 策略设置支持套利空间、总手续费率、Spot 只能买与收敛天数即时重算；Impact value 默认 `$3000`，修改后需手动刷新生效
- 推荐表新增扣费后收益、美元收益（Impact value × 扣费后收益率）与按收敛天数年化的收益率列
- 策略模式下结果表新增逐市场参与勾选与全选/全不选，取消勾选即时重排推荐且不重新请求盘口
- 点击推荐行在结果表上方打开 A 买入/B 卖出组合图，默认 `A / B Ratio`，可一键切换为 `A − B Spread`；再次点击同一行关闭图表
- 所有单市场/价差/比率图表及统计面板移至搜索区之后、结果表之前
- Impact 模式结果行显示买入/卖出冲击执行价，并支持最优买价/最优卖价临时排序
- 修复手动刷新后 Binance 持仓价值占位不再重新水合的问题
- 验证通过：413 项测试、TypeScript 类型检查、ESLint 与 diff 检查

### v2026.08.02
- 新增 `/spot_perp_arbitrage` 六交易所 Spot+Perp 统一搜索与分析页，支持来源单市场图表及 Perp/Perp、Spot/Spot、混合价差/比率组合
- 现货默认使用 USDT 报价筛选，并支持 USDC、U、USD1、USD、全部；紧凑 `-`/`/` 查询按点击顺序确定双腿，`BTC/USDT` 明确解析为比率查询
- 双腿数据按精确时间戳和较短历史对齐；混合面板基于可见范围提供逐侧去尾、均值、总体标准差、资金费率与分腿成交额统计
- 最终 Oracle 审查通过；已知父级证据为 30 项聚焦测试和此前生产构建通过

### v2026.08.01
- 新增 `/spotsearch` 六交易所现货搜索，统一交易对身份并展示中间价、24 小时涨跌/成交额、历史波动率及 Top/Impact 盘口价差
- 新增严格 `/api/spot/[exchange]` 门面、按交易所限制的 REST 深度，以及 Hyperliquid PURR 特殊传输标识
- 详情与 Impact 请求仅在搜索命中后渐进加载；点击单个市场时按需加载 K 线与报价币成交额/基础币成交量双面板图表
- Spot、通用 Perp 与 Bitget Perp 统一使用同一套排序 VWAP Impact 算法，计算前强制按最优价格排序且不修改原始盘口
- Gate Perp Impact 不再在缺少 `quanto_multiplier` 时回退为 1；无法取得有效乘数时明确显示“缺少合约乘数”并停止计算
- Spot 与 Perp Impact 默认使用 Hyperliquid 20 档、其他交易所 100 档；Spot Search、Perp Search 和 Funding 均可切换到各市场的最大 REST 深度
- 验证通过：121 项测试、TypeScript 类型检查、ESLint、生产构建，以及六交易所列表/K 线/订单簿/深度实时冒烟测试

### v2026.07.18
- 新增 Bitget 资金费率页与跨交易所搜索支持，应用现覆盖六家交易所
- 新增 `src/lib/adapters/bitget.ts` 标准适配器及 `/api/bitget` V3 UTA 公开市场服务端代理
- 支持 Bitget 在线 USDT 永续合约、动态 1/2/4/8 小时资金结算周期、历史资金费率、K 线和订单簿价差
- 新增 Bitget 共享单并发调度、请求间隔、超时、有限重试、分页上限和取消处理
- 搜索详情改为命中后渐进加载，图表在选择结果时按需加载；文档刷新周期修正为 5 分钟
- 验证通过：62 项测试、TypeScript 类型检查、ESLint 与生产构建

### v2026.05.31
- 新增 KM Hip3 资产（Kinetiq Markets）：24 个资产，包括股票（AAPL、TSLA、TENCENT）、商品（GOLD、SILVER、USOIL）、指数（US500、USTECH、SMALL2000）、债券（USBOND）、FX（EUR）（历史记录；该分组后续随 dex 调整移除，当前启用 dex 为 xyz/para/io/mkts）
- 新增 Km-Hip3 筛选标签页（emerald 主题色）（历史记录）
- 新增 `src/lib/symbol-mapping.ts` 共享 API 名称映射模块
- XYZ Hip3 资产从 45 个扩展至 82 个（与 API 完全同步）
- 资产分类新增 ETF、FX、债券类别
- 修复 Km-Hip3 标签页显示全部资产的 bug（历史记录）
- 修复搜索页面历史资金费率对重命名资产无法显示的问题
- README 更新为中文版

### v2026.05.04
- 新增 Para-Hip3 资产类别（独立筛选标签页）
- 新增 Para-Hip3 资产：para:BTC.D、para:TOTAL2、para:OTHERS
- 修复 API 名称映射：内部名称 `para:BTCD` 映射为显示名称 `para:BTC.D`

### v2026.04.24
- 搜索图表新增 1 分钟（1m）周期支持
- 新增组合图表功能（Spread/Ratio 模式）
- 支持多交易所对比（Hyperliquid、Gate.io、Binance、OKX、Lighter）

### v2026.04.23
- 默认时间范围调整为 "1年"
- 修复 Hyperliquid/Gate.io/Lighter 历史资金费率分页问题

### v2026.04.22
- 搜索图表新增第三个子图：历史平均结算资金费率
- 新增时间范围筛选按钮
- 修复 OKX 数据问题
