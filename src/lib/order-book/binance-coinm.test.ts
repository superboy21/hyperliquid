import { afterEach, beforeEach, expect, test } from "bun:test";
import { clearBinanceCoinmInstrumentCache } from "../adapters/binance-coinm";
import { fetchBookModeTopBbo, fetchImpactSpreadDetail } from "../impact-price";
import { getBookCapabilities } from "./capabilities";
import { clearBookQuantityMultiplierCache, getBookQuantityUnit, isBinanceCoinmPerp } from "./metadata";
import { fetchOrderBookRest } from "./rest";
import { openCexBookWs } from "./ws/cex";
import type { BookFrame, BookSocket, BookTarget } from "./types";

const originalFetch = globalThis.fetch;
beforeEach(() => { clearBinanceCoinmInstrumentCache(); clearBookQuantityMultiplierCache(); });
afterEach(() => { globalThis.fetch = originalFetch; clearBinanceCoinmInstrumentCache(); clearBookQuantityMultiplierCache(); });
const cm: BookTarget = { id: "cm", exchange: "Binance", kind: "perp", rawSymbol: "BTCUSD_PERP", baseAsset: "BTC", quoteAsset: "USD" };
const book = { bids: [["100", "2"], ["50", "1"]], asks: [["125", "2"], ["200", "1"]] };

test("COIN-M REST, impact and WS use contract face value per price and preserve identity", async () => {
  const urls: string[] = [];
  globalThis.fetch = async input => {
    const url = String(input); urls.push(url);
    if (url.includes("exchangeInfo")) return Response.json({ symbols: [
      { symbol: "BTCUSD_PERP", baseAsset: "BTC", quoteAsset: "USD", marginAsset: "BTC", contractType: "PERPETUAL", contractStatus: "TRADING", contractSize: 100 },
      { symbol: "ETHUSD_251226", baseAsset: "ETH", quoteAsset: "USD", marginAsset: "ETH", contractType: "CURRENT_QUARTER", contractStatus: "TRADING", contractSize: 10 },
    ] });
    return Response.json({ ...book, lastUpdateId: 1 });
  };
  const frame = await fetchOrderBookRest(cm, { bookMode: "normal" });
  expect(frame.targetId).toBe("cm");
  expect(frame.source.route).toBe("/dapi/v1/depth");
  expect(frame.book.bids.map(x => x.quantity)).toEqual([2, 2]);
  expect(frame.book.asks.map(x => x.quantity)).toEqual([1.6, 0.5]);
  const impact = await fetchImpactSpreadDetail("Binance", cm.rawSymbol, undefined, 250);
  expect(impact && typeof impact === "object" ? impact.bidPrice : null).toBeCloseTo(250 / 3);
  expect(impact && typeof impact === "object" ? impact.askPrice : null).toBeCloseTo(250 / 1.85);
  expect(urls.filter(x => x.includes("exchangeInfo"))).toHaveLength(1);
  expect(urls.filter(x => x.includes("/depth")).every(x => x.includes("dapi") && x.includes("BTCUSD_PERP"))).toBe(true);
  const um = { ...cm, id: "um", rawSymbol: "BTCUSDT", quoteAsset: "USDT" };
  const umFrame = await fetchOrderBookRest(um, { bookMode: "normal" });
  expect(umFrame.source.route).toBe("/fapi/v1/depth");
  expect(umFrame.book.bids.map(x => x.quantity)).toEqual([2, 1]);
  const umImpact = await fetchImpactSpreadDetail("Binance", um.rawSymbol, undefined, 225);
  expect(umImpact && typeof umImpact === "object" ? umImpact.bidPrice : null).toBeCloseTo(90);
  expect(getBookCapabilities(cm).ws.rpi).toBe(true);
  expect(await fetchBookModeTopBbo("Binance", cm.rawSymbol, undefined, "rpi")).toEqual({ bestBid: 100, bestAsk: 125 });
  const rpi = await fetchOrderBookRest(cm, { bookMode: "rpi" });
  expect(rpi.source.route).toBe("/fapi/v1/rpiDepth");
  expect(rpi.book.bids.map(x => x.quantity)).toEqual([2, 2]);
  const rpiImpact = await fetchImpactSpreadDetail("Binance", cm.rawSymbol, undefined, 250, "standard", undefined, "rpi");
  expect(rpiImpact && typeof rpiImpact === "object" ? rpiImpact.bidPrice : null).toBeCloseTo(250 / 3);
  expect(urls.filter(x => x.includes("rpiDepth")).every(x => x.includes("fapi") && x.includes("BTCUSD_PERP"))).toBe(true);

  const handlers = new Map<string, (event: any) => void>();
  const socket = { readyState: 1, send() {}, close() {}, addEventListener(type: string, fn: (event: any) => void) { handlers.set(type, fn); }, removeEventListener() {} } as unknown as BookSocket;
  const frames: BookFrame[] = [];
  let connected!: () => void;
  const ready = new Promise<void>(resolve => { connected = resolve; });
  let wsUrl = "";
  const stop = openCexBookWs(cm, { bookMode: "normal", signal: new AbortController().signal, onFrame: f => frames.push(f), onError: e => { throw e; }, socketFactory: url => { wsUrl = url; connected(); return socket; } });
  await ready;
  handlers.get("message")!({ data: JSON.stringify({ s: cm.rawSymbol, b: book.bids, a: book.asks }) });
  handlers.get("message")!({ data: JSON.stringify({ s: "ETHUSD_PERP", b: book.bids, a: book.asks }) });
  expect(wsUrl).toBe("wss://dstream.binance.com/ws/btcusd_perp@depth5@100ms");
  expect(frames).toHaveLength(1);
  expect(frames[0].book.bids.map(x => x.quantity)).toEqual([2, 2]);
  expect(urls.filter(x => x.includes("exchangeInfo"))).toHaveLength(1);
  stop();

  frames.length = 0;
  let connectedRpi!: () => void;
  const readyRpi = new Promise<void>(resolve => { connectedRpi = resolve; });
  let stopRpi!: () => void;
  let rpiError = "";
  const seeded = new Promise<void>(resolve => {
    stopRpi = openCexBookWs(cm, { bookMode: "rpi", signal: new AbortController().signal,
      onFrame: f => { frames.push(f); resolve(); }, onError: e => { rpiError = e.code; },
      socketFactory: url => { wsUrl = url; connectedRpi(); return socket; } });
    void readyRpi.then(() => {
      handlers.get("open")!({});
      handlers.get("message")!({ data: JSON.stringify({ e: "depthUpdate", s: cm.rawSymbol, U: 2, u: 2, pu: 1, b: [["50", "2"]], a: [] }) });
    });
  });
  await seeded;
  expect(wsUrl).toBe("wss://fstream.binance.com/public/ws/btcusd_perp@rpiDepth@500ms");
  expect(frames[0].book.bids).toEqual([{ price: 100, quantity: 2 }, { price: 50, quantity: 4 }]);
  expect(frames[0].source.bookMode).toBe("rpi");
  handlers.get("message")!({ data: JSON.stringify({ e: "depthUpdate", s: cm.rawSymbol, U: 3, u: 3, pu: 0, b: [], a: [] }) });
  expect(rpiError).toBe("sequence-gap");
  stopRpi();
});

test("missing CM metadata fails closed and ordinary USD-M remains base-denominated", async () => {
  globalThis.fetch = async () => Response.json({ symbols: [] });
  expect(isBinanceCoinmPerp("BTCUSD_251226")).toBe(false);
  expect(isBinanceCoinmPerp("BTCUSDT")).toBe(false);
  const absent = { ...cm, id: "missing", rawSymbol: "MISSINGUSD_PERP", baseAsset: "MISSING" };
  await expect(getBookQuantityUnit(absent)).rejects.toMatchObject({ code: "metadata-unavailable" });
  expect(await getBookQuantityUnit({ ...cm, rawSymbol: "BTCUSDT", quoteAsset: "USDT" })).toEqual({ factor: 1, inverse: false });
});
