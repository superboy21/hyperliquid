import type { SearchExchangeRate } from "../search";
import { getVariationalReferenceQuote } from "../adapters/variational-quotes";
import type { SpotMarketRow, SpotTopSpreadSource } from "../spot-search";

declare const marketIdBrand: unique symbol;

/** Stable, kind-qualified identity. Callers must treat the encoded value as opaque. */
export type ArbitrageMarketId = string & { readonly [marketIdBrand]: true };

export interface PerpMarket {
  kind: "perp";
  source: SearchExchangeRate;
}

export interface SpotMarket {
  kind: "spot";
  source: SpotMarketRow;
}

export type ArbitrageMarket = PerpMarket | SpotMarket;

export function isSwapMarket(market: ArbitrageMarket): boolean {
  return market.kind === "perp" && market.source.variational?.contractType === "swap";
}

export function supportsMarketCharts(market: ArbitrageMarket): boolean {
  return market.source.exchange !== "Variational Omni";
}

export function supportsMarketDepth(market: ArbitrageMarket): boolean {
  return market.source.exchange !== "Variational Omni";
}

export interface MarketTableDetail {
  historicalVolatility?: number | null;
  topSpread?: number | null;
  topSpreadSource?: SpotTopSpreadSource | null;
  impactSpread?: number | null;
  bestBid?: number | null;
  bestAsk?: number | null;
  lastSettlementRate?: number | null;
  avgFundingRate2d?: number | null;
  avgFundingRate7d?: number | null;
  avgFundingRate30d?: number | null;
}

/** The 15 data cells used by the Perp-shaped unified table. */
export interface ArbitrageTableRow {
  id: ArbitrageMarketId;
  market: ArbitrageMarket;
  exchange: string;
  pair: string;
  midpoint: number | null;
  indexPrice: number | null;
  change24h: number | null;
  premium: number | null;
  premiumIndex: number | null;
  predictedFundingRate: number | null;
  quoteTurnover24h: number | null;
  openInterestNotional: number | null;
  historicalVolatility: number | null;
  topSpread: number | null;
  topSpreadSource: SpotTopSpreadSource | null;
  impactSpread: number | null;
  latestSettlementRate: number | null;
  averageFundingRate2d: number | null;
  averageFundingRate7d: number | null;
  averageFundingRate30d: number | null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positive(value: unknown): number | null {
  const valueOrNull = finite(value);
  return valueOrNull !== null && valueOrNull > 0 ? valueOrNull : null;
}

function bboMidpoint(
  detail: Pick<MarketTableDetail, "bestBid" | "bestAsk">,
  source: { bestBid?: number; bestAsk?: number },
): number | null {
  const detailBid = positive(detail.bestBid);
  const detailAsk = positive(detail.bestAsk);
  if (detailBid !== null && detailAsk !== null) return (detailBid + detailAsk) / 2;
  const sourceBid = positive(source.bestBid);
  const sourceAsk = positive(source.bestAsk);
  return sourceBid !== null && sourceAsk !== null ? (sourceBid + sourceAsk) / 2 : null;
}

function encode(value: string | number): string {
  return encodeURIComponent(String(value));
}

/** Internal derivatives container: includes Omni perpetuals and swaps. */
export function asPerpMarket(source: SearchExchangeRate): PerpMarket {
  return { kind: "perp", source };
}

export function asSpotMarket(source: SpotMarketRow): SpotMarket {
  return { kind: "spot", source };
}

export function marketId(market: ArbitrageMarket): ArbitrageMarketId {
  if (market.kind === "spot") {
    return `spot:${encode(market.source.exchange)}:${encode(market.source.marketKey)}` as ArbitrageMarketId;
  }
  const source = market.source;
  const transportIdentity = source.rawSymbol ?? source.marketId ?? source.symbol;
  return `perp:${encode(source.exchange)}:${encode(transportIdentity)}` as ArbitrageMarketId;
}

export function marketDisplaySymbol(market: ArbitrageMarket): string {
  return market.kind === "spot" ? market.source.pair : (market.source.displaySymbol ?? market.source.symbol);
}

export function toTableRow(
  market: ArbitrageMarket,
  detail: MarketTableDetail = {},
  now = Date.now(),
): ArbitrageTableRow {
  if (market.kind === "spot") {
    const source = market.source;
    const detailMidpoint = bboMidpoint(detail, {});
    return {
      id: marketId(market),
      market,
      exchange: source.exchange,
      pair: source.pair,
      midpoint: detailMidpoint ?? finite(source.midPrice),
      indexPrice: null,
      change24h: finite(source.change24h),
      premium: null,
      premiumIndex: null,
      predictedFundingRate: null,
      quoteTurnover24h: finite(source.quoteVolume),
      openInterestNotional: null,
      historicalVolatility: finite(detail.historicalVolatility),
      topSpread: finite(detail.topSpread),
      topSpreadSource: detail.topSpreadSource ?? null,
      impactSpread: finite(detail.impactSpread),
      latestSettlementRate: null,
      averageFundingRate2d: null,
      averageFundingRate7d: null,
      averageFundingRate30d: null,
    };
  }

  const source = market.source;
  const omni = source.exchange === "Variational Omni";
  const reference = omni ? getVariationalReferenceQuote(source.variational, "base", now) : null;
  const midpoint = omni ? reference?.mid ?? null : bboMidpoint(detail, source);
  const indexPrice = omni ? null : positive(source.indexPrice);
  const premium = indexPrice !== null && midpoint !== null
    ? midpoint / indexPrice - 1
    : null;

  return {
    id: marketId(market),
    market,
    exchange: source.exchange,
    pair: marketDisplaySymbol(market),
    midpoint,
    indexPrice,
    change24h: finite(source.change24h),
    premium,
    premiumIndex: null,
    predictedFundingRate: isSwapMarket(market) ? null : finite(source.predictedFundingRate),
    quoteTurnover24h: finite(source.quoteVolume),
    openInterestNotional: finite(source.notionalValue),
    historicalVolatility: omni ? null : finite(detail.historicalVolatility) ?? finite(source.historicalVolatility),
    topSpread: omni ? reference?.spread ?? null : finite(detail.topSpread) ?? finite(source.bidAskSpread),
    topSpreadSource: null,
    impactSpread: omni ? null : finite(detail.impactSpread),
    latestSettlementRate: omni ? null : finite(detail.lastSettlementRate) ?? finite(source.lastSettlementRate),
    averageFundingRate2d: omni ? null : finite(detail.avgFundingRate2d) ?? finite(source.avgFundingRate2d),
    averageFundingRate7d: omni ? null : finite(detail.avgFundingRate7d) ?? finite(source.avgFundingRate7d),
    averageFundingRate30d: omni ? null : finite(detail.avgFundingRate30d) ?? finite(source.avgFundingRate30d),
  };
}
