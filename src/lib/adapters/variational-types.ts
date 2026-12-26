export interface VariationalPerpetualFunding {
  annualizedRate: number | null;
  intervalRate: number | null;
}

export interface VariationalSwapFunding {
  annualizedLongRate: number | null;
  annualizedShortRate: number | null;
  intervalLongRate: number | null;
  intervalShortRate: number | null;
}

export interface VariationalQuote {
  size: "base" | "size_1k" | "size_100k" | "size_1m";
  bid: number | null;
  ask: number | null;
}

interface VariationalCommon {
  nextFundingTime: number | null;
  quotesUpdatedAt: number | null;
  quotes: VariationalQuote[];
  longOpenInterest: number | null;
  shortOpenInterest: number | null;
}

export type VariationalMarketData = VariationalCommon & (
  | { contractType: "perpetual"; currentFunding: VariationalPerpetualFunding | null; nextFunding: VariationalPerpetualFunding | null }
  | { contractType: "swap"; lastFunding: VariationalSwapFunding | null; nextFunding: VariationalSwapFunding | null }
);
