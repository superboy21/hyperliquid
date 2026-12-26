import type { SearchExchangeRate } from "../search";
import { runDirectFirst } from "../utils/direct-first";
import type { VariationalMarketData, VariationalPerpetualFunding, VariationalQuote, VariationalSwapFunding } from "./variational-types";

export type VariationalRate = SearchExchangeRate & {
  variational: VariationalMarketData;
};

const STATS_URL = "https://omni-client-api.prod.ap-northeast-1.variational.io/metadata/v2/stats";
type Row = Record<string, unknown>;
const object = (v: unknown): Row | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Row : null;
const number = (v: unknown): number | null => {
  if ((typeof v !== "string" && typeof v !== "number") || (typeof v === "string" && !v.trim())) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const nonnegative = (v: unknown): number | null => {
  const n = number(v);
  return n !== null && n >= 0 ? n : null;
};
const positive = (v: unknown): number | null => {
  const n = number(v);
  return n !== null && n > 0 ? n : null;
};
const perpetualFunding = (v: unknown): VariationalPerpetualFunding | null => {
  const r = object(v);
  return r ? { annualizedRate: number(r.annualized_rate), intervalRate: number(r.interval_rate) } : null;
};
const swapFunding = (v: unknown): VariationalSwapFunding | null => {
  const r = object(v);
  return r ? {
    annualizedLongRate: number(r.annualized_long_rate), annualizedShortRate: number(r.annualized_short_rate),
    intervalLongRate: number(r.interval_long_rate), intervalShortRate: number(r.interval_short_rate),
  } : null;
};

/** funding.last is the current perpetual rate, not a confirmed settlement. */
export function mapVariationalRates(payload: unknown): VariationalRate[] {
  const listings = object(payload)?.listings;
  if (!Array.isArray(listings) || listings.length === 0) throw new Error("Invalid Variational market data");
  const seen = new Set<string>();
  const rates: VariationalRate[] = [];
  for (const value of listings) {
    const row = object(value);
    if (!row || typeof row.ticker !== "string" || (row.contract_type !== "perpetual" && row.contract_type !== "swap")) continue;
    const suffix = row.contract_type === "perpetual" ? "-PERP" : "-SWAP";
    if (!row.ticker.endsWith(suffix) || !/^[A-Z0-9][A-Z0-9._-]*$/.test(row.ticker.slice(0, -suffix.length)) || seen.has(row.ticker)) continue;
    seen.add(row.ticker);
    const funding = object(row.funding), oi = object(row.open_interest), q = object(row.quotes);
    const longOpenInterest = nonnegative(oi?.long_open_interest), shortOpenInterest = nonnegative(oi?.short_open_interest);
    const sum = longOpenInterest !== null && shortOpenInterest !== null ? longOpenInterest + shortOpenInterest : NaN;
    const timestamp = nonnegative(funding?.next_timestamp);
    const nextFundingTime = timestamp !== null && timestamp > 0 && Number.isSafeInteger(timestamp * 1000) && timestamp * 1000 <= 8640000000000000 ? timestamp * 1000 : null;
    const updated = typeof q?.updated_at === "string" ? Date.parse(q.updated_at) : NaN;
    const sizes: VariationalQuote["size"][] = ["base", "size_1k", "size_100k", "size_1m"];
    const quotes = sizes.flatMap((size): VariationalQuote[] => {
      const quote = object(q?.[size]);
      return quote ? [{ size, bid: positive(quote.bid), ask: positive(quote.ask) }] : [];
    });
    const common = { nextFundingTime, quotesUpdatedAt: Number.isFinite(updated) ? updated : null, quotes, longOpenInterest, shortOpenInterest };
    const variational: VariationalMarketData = row.contract_type === "perpetual"
      ? { ...common, contractType: "perpetual", currentFunding: perpetualFunding(funding?.last), nextFunding: perpetualFunding(funding?.next) }
      : { ...common, contractType: "swap", lastFunding: swapFunding(funding?.last), nextFunding: swapFunding(funding?.next) };
    const interval = number(funding?.interval_seconds);
    rates.push({
      exchange: "Variational Omni", exchangeColor: "lime",
      symbol: row.ticker.slice(0, -suffix.length), rawSymbol: row.ticker, displaySymbol: row.ticker,
      fundingRate: variational.contractType === "perpetual" ? variational.currentFunding?.intervalRate ?? NaN : NaN,
      predictedFundingRate: variational.contractType === "perpetual" ? variational.nextFunding?.intervalRate ?? null : null,
      markPrice: number(row.mark_price) ?? NaN, quoteVolume: number(row.volume_24h) ?? NaN,
      indexPrice: null, lastPrice: NaN, change24h: NaN, openInterest: NaN,
      notionalValue: Number.isFinite(sum) ? sum : NaN, oiLoaded: true,
      fundingInterval: interval !== null && interval > 0 ? interval : NaN,
      lastSettlementRate: null, assetCategory: "其他", variational,
    });
  }
  return rates;
}

export async function fetchVariationalRates(signal?: AbortSignal): Promise<VariationalRate[]> {
  const response = await runDirectFirst({
    signal, directTimeoutMs: 10_000,
    direct: (directSignal) => fetch(STATS_URL, { signal: directSignal }),
    proxy: () => fetch("/api/variational?action=stats", { signal, cache: "no-store" }),
  });
  if (!response.ok) {
    let retry = response.headers.get("Retry-After");
    if (response.status === 429 && !retry) {
      const body = object(await response.json().catch(() => null));
      const seconds = nonnegative(body?.retry_after_seconds);
      if (seconds !== null) retry = String(Math.min(60, Math.ceil(seconds)));
    }
    throw new Error(`Variational stats failed (${response.status})${retry ? `; retry after ${retry} seconds` : ""}`);
  }
  return mapVariationalRates(await response.json());
}
