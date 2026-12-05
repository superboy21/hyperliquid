declare const coinmPerpBrand: unique symbol;
type BinanceCoinmPerpSymbol = string & { readonly [coinmPerpBrand]: true };

/** Binance COIN-M perpetual IDs, excluding dated delivery contracts. */
export function isBinanceCoinmPerpSymbol(symbol: string | undefined): symbol is BinanceCoinmPerpSymbol {
  return typeof symbol === "string" && /^[A-Z0-9]+USD_PERP$/i.test(symbol);
}
