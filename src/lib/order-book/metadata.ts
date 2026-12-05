import { getGateQuantoMultiplier } from "../gateio";
import { okxFetch } from "../adapters/okx";
import { getBinanceCoinmContractSize } from "../adapters/binance-coinm";
import { isBinanceCoinmPerpSymbol } from "../binance-coinm-symbol";
import { throwIfAborted } from "../utils/abort";
import { BookError, type BookTarget } from "./types";

export type QuantityUnit = { factor: number; inverse: boolean };
export const isBinanceCoinmPerp = isBinanceCoinmPerpSymbol;
const successful = new Map<string, QuantityUnit>();
const bulkFlights = new Map<"SWAP" | "FUTURES", Promise<void>>();
export function clearBookQuantityMultiplierCache(): void { successful.clear(); }

/** Only perpetual SWAP and the explicitly named X perpetual futures are supported. */
export function okxInstrumentCategory(symbol: string): "SWAP" | "FUTURES" | null {
  if (/^[A-Z0-9]+-[A-Z0-9]+-SWAP$/.test(symbol)) return "SWAP";
  if (/^[A-Z0-9]+-USD_UM_XPERP-\d{6}$/.test(symbol)) return "FUTURES";
  return null;
}
export function isOkxSpecialPerp(symbol: string): boolean {
  return /^[A-Z0-9]+-USD-SWAP$/.test(symbol) || okxInstrumentCategory(symbol) === "FUTURES";
}
export function baseQuantity(quantity: number, price: number, unit: QuantityUnit): number {
  return quantity * unit.factor / (unit.inverse ? price : 1);
}

function cacheKey(target: BookTarget): string {
  return `${target.exchange}:${target.rawSymbol}:${target.baseAsset.toUpperCase()}:${target.quoteAsset.toUpperCase()}`;
}

function parseOkxUnit(target: BookTarget, item: Record<string, unknown> | null, category: "SWAP" | "FUTURES"): QuantityUnit | null {
  if (!item || item.instId !== target.rawSymbol) return null;
  if (item.instType != null && item.instType !== "" && item.instType !== category) return null;
  if (category === "FUTURES" && item.ruleType != null && item.ruleType !== "" && item.ruleType !== "xperp") return null;
  const ctVal = Number(item.ctVal);
  const ctMult = item.ctMult == null || item.ctMult === "" ? (isOkxSpecialPerp(target.rawSymbol) ? NaN : 1) : Number(item.ctMult);
  const inverse = item.ctType === "inverse";
  const expectedCurrency = inverse ? target.quoteAsset : target.baseAsset;
  if ((category === "FUTURES" && item.ctType !== "linear") || (/^[A-Z0-9]+-USD-SWAP$/.test(target.rawSymbol) && !inverse))
    throw new BookError("unsupported-quantity-unit", "OKX 合约类型与预期不符");
  if ((item.ctType === "linear" || inverse) && String(item.ctValCcy).toUpperCase() !== expectedCurrency.toUpperCase())
    throw new BookError("unsupported-quantity-unit", `OKX 合约数量单位不是 ${expectedCurrency}，无法安全换算`);
  const factor = ctVal * ctMult;
  return (item.ctType === "linear" || inverse) && Number.isFinite(ctVal) && ctVal > 0
    && Number.isFinite(ctMult) && ctMult > 0 && Number.isFinite(factor) && factor > 0 ? { factor, inverse } : null;
}

/** Impact requests grouped metadata once per category, sharing validated units with live books. */
export async function getOkxImpactQuantityUnit(target: BookTarget, signal?: AbortSignal): Promise<QuantityUnit> {
  throwIfAborted(signal);
  const category = okxInstrumentCategory(target.rawSymbol);
  if (!category) throw new BookError("unsupported-quantity-unit", "不支持非永续 OKX 合约");
  const cached = successful.get(cacheKey(target));
  if (cached) return cached;
  let flight = bulkFlights.get(category);
  if (!flight) {
    flight = (async () => {
      try {
        const response = await okxFetch(`/api/okx?endpoint=public/instruments&instType=${category}`, { signal, cache: "no-store" });
        if (!response.ok) return;
        const body = object(await response.json());
        if (body?.code !== "0" || !Array.isArray(body.data)) return;
        for (const raw of body.data) {
          const item = object(raw);
          const id = typeof item?.instId === "string" ? item.instId : "";
          if (okxInstrumentCategory(id) !== category) continue;
          const [base, quote] = id.split("-");
          const rowTarget: BookTarget = { id, exchange: "OKX", kind: "perp", rawSymbol: id, baseAsset: base, quoteAsset: quote.split("_")[0] };
          try {
            const unit = parseOkxUnit(rowTarget, item, category);
            if (unit) successful.set(cacheKey(rowTarget), unit);
          } catch { /* Invalid rows never enter the shared cache. */ }
        }
      } catch { /* Individual lookup below preserves live-book fallback. */ }
    })().finally(() => { bulkFlights.delete(category); });
    bulkFlights.set(category, flight);
  }
  await flight;
  throwIfAborted(signal);
  return successful.get(cacheKey(target)) ?? getBookQuantityUnit(target, signal);
}

export async function getBookQuantityUnit(target: BookTarget, signal?: AbortSignal): Promise<QuantityUnit> {
  throwIfAborted(signal);
  if (target.kind === "spot" || (target.exchange !== "Gate.io" && target.exchange !== "OKX" && !(target.exchange === "Binance" && isBinanceCoinmPerp(target.rawSymbol)))) return { factor: 1, inverse: false };
  const key = cacheKey(target);
  const cached = successful.get(key);
  if (cached) return cached;
  try {
    let unit: QuantityUnit | null = null;
    if (target.exchange === "Binance") {
      if (target.quoteAsset.toUpperCase() !== "USD" || target.rawSymbol !== `${target.baseAsset.toUpperCase()}USD_PERP`)
        throw new BookError("unsupported-quantity-unit", "币本位合约资产不匹配");
      const factor = await getBinanceCoinmContractSize(target.rawSymbol, signal);
      if (factor != null) unit = { factor, inverse: true };
    } else if (target.exchange === "Gate.io") {
      const factor = await getGateQuantoMultiplier(target.rawSymbol, signal);
      if (factor != null) unit = { factor, inverse: false };
    } else {
      const category = okxInstrumentCategory(target.rawSymbol);
      if (!category) throw new BookError("unsupported-quantity-unit", "不支持非永续 OKX 合约");
      const query = new URLSearchParams({ instType: category, instId: target.rawSymbol });
      const response = await okxFetch(`/api/okx?endpoint=public/instruments&${query}`, { signal });
      throwIfAborted(signal);
      if (response.ok) {
        const body = object(await response.json());
        const item = body?.code === "0" && Array.isArray(body.data) ? body.data.map(object).find(row => row?.instId === target.rawSymbol) : null;
        unit = parseOkxUnit(target, item ?? null, category);
      }
    }
    throwIfAborted(signal);
    if (!unit || !Number.isFinite(unit.factor) || unit.factor <= 0) throw new BookError("metadata-unavailable", `无法获取 ${target.rawSymbol} 的合约数量换算信息`);
    successful.set(key, unit);
    return unit;
  } catch (error) {
    if (signal?.aborted) throwIfAborted(signal);
    if (error instanceof BookError) throw error;
    throw new BookError("metadata-unavailable", `无法获取 ${target.rawSymbol} 的合约数量换算信息`);
  }
}

/** Legacy callers may only use a price-independent multiplier. */
export async function getBookQuantityMultiplier(target: BookTarget, signal?: AbortSignal): Promise<number> {
  const unit = await getBookQuantityUnit(target, signal);
  if (unit.inverse) throw new BookError("unsupported-quantity-unit", "反向合约需要逐档价格换算");
  return unit.factor;
}
function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
