import { afterEach, expect, test } from "bun:test";
import { fetchImpactSpreadDetail } from "../impact-price";
import { clearBookQuantityMultiplierCache, getBookQuantityUnit, getOkxImpactQuantityUnit, okxInstrumentCategory } from "./metadata";
import { fetchOrderBookRest } from "./rest";
import { getBookCapabilities } from "./capabilities";
import { openCexBookWs } from "./ws/cex";
import type { BookFrame, BookSocket, BookTarget } from "./types";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; clearBookQuantityMultiplierCache(); });
const target = (rawSymbol: string): BookTarget => ({ id: rawSymbol, exchange: "OKX", kind: "perp", rawSymbol, baseAsset: "BTC", quoteAsset: "USD" });
const cm = target("BTC-USD-SWAP");
const x = target("BTC-USD_UM_XPERP-310404");
const book = { bids: [["100", "2"], ["50", "1"]], asks: [["125", "2"], ["200", "1"]] };

function mockOkx(t: BookTarget, meta: Record<string, string>) {
  const urls: string[] = [];
  globalThis.fetch = async input => {
    const url = String(input); urls.push(url);
    return Response.json({ code: "0", data: url.includes("public/instruments") ? [{ instId: t.rawSymbol, ...meta }] : [book] });
  };
  return urls;
}

test("CM and X REST and impact use identical price-aware units and exact identifiers", async () => {
  for (const [t, meta, expected] of [
    [cm, { ctType: "inverse", ctValCcy: "USD", ctVal: "100", ctMult: "1" }, [2, 2]],
    [x, { ctType: "linear", ctValCcy: "BTC", ctVal: "0.0001", ctMult: "2" }, [0.0004, 0.0002]],
  ] as const) {
    clearBookQuantityMultiplierCache();
    const urls = mockOkx(t, meta);
    const frame = await fetchOrderBookRest(t, { bookMode: "normal" });
    expect(frame.book.bids.map(l => l.quantity)).toEqual(expected);
    const impact = await fetchImpactSpreadDetail("OKX", t.rawSymbol, undefined, t === cm ? 250 : 0.045);
    expect(typeof impact).toBe("object");
    expect(impact).not.toBeNull();
    if (impact && typeof impact === "object") {
      expect(impact.bidPrice).toBeCloseTo(t === cm ? 250 / 3 : 90);
      expect(impact.askPrice).toBeCloseTo(t === cm ? 250 / 1.85 : 125);
    }
    expect(urls.some(url => url.includes(`instType=${t === cm ? "SWAP" : "FUTURES"}`) && url.includes(encodeURIComponent(t.rawSymbol)))).toBe(true);
    expect(getBookCapabilities(t).rest.rpi).toBe(true);
    expect(getBookCapabilities(t).ws.rpi).toBe(true);
    const rpi = await fetchOrderBookRest(t, { bookMode: "rpi" });
    expect(rpi.source.route).toBe("/api/v5/market/books-rpi");
    expect(rpi.book.bids.map(l => l.quantity)).toEqual(expected);
    const rpiImpact = await fetchImpactSpreadDetail("OKX", t.rawSymbol, undefined, t === cm ? 250 : 0.045, "standard", undefined, "rpi");
    expect(typeof rpiImpact).toBe("object");
    expect(urls.some(url => url.includes("market/books-rpi"))).toBe(true);
  }
  expect(okxInstrumentCategory("BTC-USD-251226")).toBeNull();
});

test("rejects missing, wrong and mismatched metadata", async () => {
  for (const meta of [
    { ctType: "linear", ctValCcy: "USD", ctVal: "100", ctMult: "1" },
    { ctType: "inverse", ctValCcy: "BTC", ctVal: "100", ctMult: "1" },
    { ctType: "inverse", ctValCcy: "USD", ctVal: "100" },
    { ctType: "inverse", ctValCcy: "USD", ctVal: "100", ctMult: "0" },
  ] as Record<string, string>[]) {
    clearBookQuantityMultiplierCache(); mockOkx(cm, meta);
    await expect(getBookQuantityUnit(cm)).rejects.toBeDefined();
  }
  await expect(getBookQuantityUnit(target("BTC-USD-251226"))).rejects.toBeDefined();
  for (const extra of [{ ruleType: "normal", instType: "FUTURES" }, { ruleType: "xperp", instType: "SWAP" }]) {
    clearBookQuantityMultiplierCache();
    mockOkx(x, { ctType: "linear", ctValCcy: "BTC", ctVal: "0.0001", ctMult: "1", ...extra });
    await expect(getBookQuantityUnit(x)).rejects.toBeDefined();
  }
});

test("Impact deduplicates grouped metadata by category and caches all valid rows", async () => {
  const eth = { ...target("ETH-USD_UM_XPERP-310404"), baseAsset: "ETH" };
  let requests = 0;
  globalThis.fetch = async input => {
    requests++;
    expect(String(input)).toContain("instType=FUTURES");
    expect(String(input)).not.toContain("instId=");
    return Response.json({ code: "0", data: [x, eth].map(t => ({
      instId: t.rawSymbol, instType: "FUTURES", ruleType: "xperp", ctType: "linear",
      ctValCcy: t.baseAsset, ctVal: "0.0001", ctMult: "1",
    })) });
  };
  const [one, two] = await Promise.all([getOkxImpactQuantityUnit(x), getOkxImpactQuantityUnit(eth)]);
  expect(one.factor).toBe(0.0001); expect(two.factor).toBe(0.0001);
  expect((await getOkxImpactQuantityUnit(eth)).factor).toBe(0.0001);
  expect(requests).toBe(1);
});

test("Impact uses individual metadata when the category response lacks the instrument", async () => {
  let requests = 0;
  globalThis.fetch = async input => {
    requests++;
    if (!String(input).includes("instId=")) return Response.json({ code: "0", data: [] });
    return Response.json({ code: "0", data: [{ instId: cm.rawSymbol, instType: "SWAP", ctType: "inverse", ctValCcy: "USD", ctVal: "100", ctMult: "1" }] });
  };
  expect(await getOkxImpactQuantityUnit(cm)).toEqual({ factor: 100, inverse: true });
  expect(requests).toBe(2);
  await getOkxImpactQuantityUnit(cm);
  expect(requests).toBe(2);
});

test("CM WS snapshot and update normalize each level at its own price", async () => {
  mockOkx(cm, { ctType: "inverse", ctValCcy: "USD", ctVal: "100", ctMult: "1" });
  const handlers = new Map<string, (event: any) => void>();
  const socket = {
    readyState: 1, send() {}, close() {},
    addEventListener(type: string, fn: (event: any) => void) { handlers.set(type, fn); },
    removeEventListener() {},
  } as unknown as BookSocket;
  const frames: BookFrame[] = [];
  let ready!: () => void;
  const connected = new Promise<void>(resolve => { ready = resolve; });
  const stop = openCexBookWs(cm, { bookMode: "normal", signal: new AbortController().signal,
    onFrame: f => frames.push(f), onError: e => { throw e; },
    socketFactory: () => { ready(); return socket; } });
  await connected;
  const message = (payload: unknown) => handlers.get("message")!({ data: JSON.stringify(payload) });
  message({ arg: { channel: "books5", instId: cm.rawSymbol }, action: "snapshot", data: [{ seqId: 1, ...book }] });
  message({ arg: { channel: "books5", instId: cm.rawSymbol }, action: "update", data: [{ seqId: 2, prevSeqId: 1, bids: [["100", "0"], ["50", "2"]], asks: [] }] });
  expect(frames[0].book.bids.map(l => l.quantity)).toEqual([2, 2]);
  expect(frames[1].book.bids).toEqual([{ price: 50, quantity: 4 }]);
  stop();
});
