/** Display-only Omni Tape snapshots. Times are milliseconds; rates are annual fractions. */
export interface TapePoint {
  time: number;
  mark: number | null;
  volume24h: number | null;
  oiLong: number | null;
  oiShort: number | null;
  funding: number | null; // Perp forecast or Swap long forecast
  fundingShort: number | null; // Swap only
  paymentTime: number | null;
  spreadBps: number | null;
  cost1kBps: number | null;
  buy100kBps: number | null;
  sell100kBps: number | null;
}

export interface TapeSummary {
  sampledAt: number;
  change24h: number | null; // percentage points
  category: string | null;
  /** Perp forecast minus the median available venue forecast, annual fraction. */
  gap24h?: { n: number; above: number; below: number; avg: number };
}

export interface TapeAverage {
  rate: number | null;
  shortRate: number | null;
  /** Swap: covered / requested calendar days. Perp: sampled / expected payments. */
  count: number;
  expected: number;
  calendarUncertain?: boolean;
  /** Perp 30D only: selected forecasts more than 15 and at most 60 minutes early. */
  wideCount?: number;
}

export interface TapeHistory {
  points: TapePoint[];
  /** Most recent elapsed scheduled Swap payment observed on Tape, not an official settlement timestamp. */
  lastSwapPaymentTime?: number;
  analyzedAt: number;
  sampledAt: number;
  volatility: number | null; // annualized percent
  dailyReturns: number;
  averages: Record<2 | 7 | 30, TapeAverage>;
}

export interface TapeEntry {
  summary?: TapeSummary;
  history?: TapeHistory;
  loading?: boolean;
  error?: boolean;
}
