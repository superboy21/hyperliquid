export interface Quote {
  price: number;
  /** Upstream quote or trade time, Unix milliseconds. */
  at: number;
}

/** Top of book. `price` is the bid/ask midpoint; `at` is the venue's book/snapshot time. */
export interface BookQuote extends Quote {
  bid: number;
  ask: number;
}

export interface NavRow {
  /** U.S. valuation date, YYYY-MM-DD. */
  date: string;
  nav: number;
  marketPrice: number | null;
  /** MoneyDJ's daily premium/discount, in percentage points (0.25 is 0.25%). */
  premiumPct: number | null;
}

export interface TencentIndexQuote extends Quote {
  previousClose: number;
}

export interface FxAnchor extends Quote {
  /** UTC 16:00 target; at is the preceding minute bar's start. */
  targetAt: number;
}

export type VenueId = "binance" | "bitget" | "okx" | "gate" | "hyperliquid";
export type QuoteCurrency = "USDT" | "USDC";

/** Venue stats in native quote currency; percentages are in percentage points. */
export interface Star50MarketMetrics {
  last: Quote | null;
  indexPrice: number | null;
  change24hPct: number | null;
  premiumIndexPct: number | null;
  turnover24h: number | null;
  openInterestValue: number | null;
  fundingIntervalHours: number | null;
  /** Raw rates per settlement as fractions (0.0001 = 0.01%). */
  predictedRate: number | null;
  latestSettlementRate: number | null;
  /** Historical averages as annualized fractions, following /search. */
  average2d: number | null;
  average7d: number | null;
  average30d: number | null;
}

/** Keys are `${venue}:${symbol}` (the spot symbol is distinct from the Bitget perp). */
export type Star50Metrics = Record<string, Star50MarketMetrics | undefined>;

export type Star50ImpactResult = {
  spreadPct: number;
  bidPrice: number;
  askPrice: number;
} | "insufficient" | null;
export type Star50Impact = Record<string, Star50ImpactResult | undefined>;

export interface VenueBook {
  venue: VenueId;
  /** Exact venue instrument identifier, e.g. KSTRUSDT, KSTR-USDT-SWAP, KSTR_USDT, xyz:KSTR. */
  symbol: string;
  quoteCurrency: QuoteCurrency;
  book: BookQuote | null;
}

export interface MarketInputs {
  nav: NavRow[] | null;
  /** KraneShares NAV candidate; the model independently validates its date and value. */
  officialNav: NavRow | null;
  index: TencentIndexQuote | null;
  fx: Quote | null;
  fxAnchor: FxAnchor | null;
  /** FX 15:59 UTC closes for the anchor lookback, so a NAV fallback keeps its own day's basis. */
  fxAnchors: FxAnchor[];
  /** Spot USDC/USDT book (USDT per USDC); USDC is treated as USD. */
  usdcUsdt: BookQuote | null;
  /** Bitget Reality token spot RKSTRUSDT (rKSTR/USDT). */
  rtoken: VenueBook | null;
  /** Bitget RKSTRUSDT ticker last price; `at` is the ticker snapshot time (trade time is not published). */
  rtokenLast: Quote | null;
  perps: VenueBook[];
}

/** Alternate spot comparison priced at the latest trade instead of the book midpoint. */
export interface LastPriceComparison {
  quote: Quote | null;
  usdPrice: number | null;
  premiumPct: number | null;
  status: QuoteStatus;
}

export type EstimateIssue = "nav-unavailable" | "nav-date-mismatch" | "fx-anchor-missing" |
  "fx-unavailable" | "fx-stale" | "index-unavailable" | "index-date-mismatch" | "index-stale";

export type QuoteStatus = "current" | "closed" | "stale" | "unavailable";

export interface Comparison {
  venue: VenueId;
  symbol: string;
  quoteCurrency: QuoteCurrency;
  quote: BookQuote | null;
  /** Bid/ask spread relative to the midpoint, in percentage points. */
  spreadPct: number | null;
  /** Midpoint converted to USD (USDC = USD; USDT via Binance USDCUSDT midpoint). */
  usdPrice: number | null;
  premiumPct: number | null;
  status: QuoteStatus;
}

export interface Star50Snapshot {
  asOf: number;
  /** Whether the reference NAV came directly from KraneShares or the estimate. */
  valuationSource: "kraneshares" | "estimate";
  nav: NavRow | null;
  /** Valuation date the estimate targets (16:00 UTC anchor date). */
  expectedNavDate: string;
  /** MoneyDJ estimate FX anchor; follows the fallback MoneyDJ NAV date. */
  anchorTargetAt: number;
  /** True when the newest published NAV is older than `expectedNavDate` and is used as a fallback. */
  navFallback: boolean;
  fx: Quote | null;
  fxStatus: QuoteStatus;
  fxAnchor: FxAnchor | null;
  usdcUsdt: BookQuote | null;
  /** USD per 1 USDT = 1 ÷ USDCUSDT midpoint; null when the USDCUSDT book is unusable. */
  usdPerUsdt: number | null;
  /** USD/CNH change, in percentage points. Not the applied USD conversion. */
  fxChangePct: number | null;
  fxFactor: number | null;
  index: (TencentIndexQuote & {
    sessionDate: string;
    dailyChangePct: number;
    status: QuoteStatus;
  }) | null;
  /** Applied factor; 0% when the NAV already includes the displayed A-share close. */
  appliedIndexPct: number | null;
  /** Compatibility reference value: official NAV unchanged in KraneShares mode, otherwise the estimate. */
  estimatedNav: number | null;
  /** Independent MoneyDJ-based estimate and its own basis and diagnostics. */
  moneyDjEstimate: {
    value: number | null;
    nav: NavRow | null;
    anchorTargetAt: number;
    navFallback: boolean;
    issues: EstimateIssue[];
  };
  issues: EstimateIssue[];
  /** Bitget rKSTR/USDT Reality token spot. */
  spot: Comparison;
  /** The same Bitget rKSTR/USDT spot priced at its ticker last price. */
  spotLast: LastPriceComparison;
  /** Perpetuals in display order: Binance, Bitget, OKX, Gate, Hyperliquid. */
  perps: Comparison[];
  /** Independent of NAV validity. Missing/unsupported statistics remain null. */
  metrics?: Star50Metrics;
}
