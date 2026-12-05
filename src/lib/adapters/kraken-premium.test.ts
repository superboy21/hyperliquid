import { describe, expect, test } from "bun:test";
import type { BookSocket } from "../order-book/types";
import { fetchKrakenPremiumSnapshot } from "./kraken-premium";

class FakeSocket {
  readyState = 0;
  sent: string[] = [];
  closed = 0;
  listeners = new Map<string, Set<(event: never) => void>>();
  send(data: string) { this.sent.push(data); }
  close() { this.closed++; }
  addEventListener(type: string, listener: (event: never) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: never) => void) { this.listeners.get(type)?.delete(listener); }
  emit(type: string, event: unknown = {}) { for (const listener of this.listeners.get(type) ?? []) listener(event as never); }
  message(frame: unknown) { this.emit("message", { data: JSON.stringify(frame) }); }
  get listenerCount() { return [...this.listeners.values()].reduce((n, listeners) => n + listeners.size, 0); }
}
function fixture(timeoutMs = 100) {
  const socket = new FakeSocket();
  const urls: string[] = [];
  return { socket, urls, options: { timeoutMs, socketFactory: (url: string) => {
    urls.push(url);
    return socket as unknown as BookSocket;
  } } };
}
const ticker = (data: unknown, type = "snapshot") => ({ channel: "ticker", type, data });

describe("Kraken premium snapshot", () => {
  test("preabort, empty, invalid and unavailable websocket do not open sockets", async () => {
    const f = fixture();
    const controller = new AbortController();
    const reason = new Error("cancel");
    controller.abort(reason);
    await expect(fetchKrakenPremiumSnapshot(["PF_XBTUSD"], controller.signal, f.options)).rejects.toBe(reason);
    expect(await fetchKrakenPremiumSnapshot(["", "pf_xbtusd", "PI_XBTUSD"], undefined, f.options)).toEqual(new Map());
    expect(f.urls).toEqual([]);
    const original = globalThis.WebSocket;
    try {
      // Exercise environments without a browser socket.
      (globalThis as { WebSocket?: typeof WebSocket }).WebSocket = undefined;
      expect(await fetchKrakenPremiumSnapshot(["PF_XBTUSD"])).toEqual(new Map());
    } finally { globalThis.WebSocket = original; }
  });

  test("routes one deduplicated subscription and collects independent frames, units and signs", async () => {
    const f = fixture();
    const promise = fetchKrakenPremiumSnapshot(["PF_XBTUSD", "PF_ETHUSD", "PF_ZEROUSD", "PF_XBTUSD"], undefined, f.options);
    expect(f.urls).toEqual(["wss://uws.kraken.com/v2/public"]);
    f.socket.emit("open");
    expect(JSON.parse(f.socket.sent[0])).toEqual({ method: "subscribe", params: { channel: "ticker", asset_class: "derivatives", symbol: ["PF_XBTUSD", "PF_ETHUSD", "PF_ZEROUSD"], snapshot: true } });
    f.socket.message(ticker([{ symbol: "PF_XBTUSD", premium: 0.241767 }, { symbol: "PF_OTHERUSD", premium: 3 }]));
    f.socket.message(ticker([{ symbol: "PF_ETHUSD", premium: -0.5 }, { symbol: "PF_ZEROUSD", premium: 0 }], "update"));
    const result = await promise;
    expect(result.size).toBe(3);
    expect(result.get("PF_XBTUSD")).toBeCloseTo(0.00241767, 12);
    expect(result.get("PF_ETHUSD")).toBe(-0.005);
    expect(result.get("PF_ZEROUSD")).toBe(0);
    expect(f.socket.closed).toBe(1);
    expect(f.socket.listenerCount).toBe(0);
  });

  test("ignores malformed, unrelated, missing, null, suspended and nonfinite values; returns partial on timeout", async () => {
    const f = fixture(10);
    const promise = fetchKrakenPremiumSnapshot(["PF_XBTUSD", "PF_ETHUSD"], undefined, f.options);
    f.socket.emit("message", { data: "invalid json" });
    f.socket.message({ channel: "book", type: "snapshot", data: [{ symbol: "PF_ETHUSD", premium: 1 }] });
    f.socket.message(ticker([{ symbol: "PF_ETHUSD", premium: 1 }], "other"));
    for (const premium of [null, "1", false, {}, undefined]) f.socket.message(ticker([{ symbol: "PF_ETHUSD", premium }]));
    f.socket.message(ticker([{ symbol: "PF_ETHUSD", premium: 1, suspended: true }]));
    f.socket.emit("message", { data: '{"channel":"ticker","type":"update","data":[{"symbol":"PF_ETHUSD","premium":1e999}]}' });
    f.socket.message(ticker({ symbol: "PF_XBTUSD", premium: 0, suspended: false }));
    expect(await promise).toEqual(new Map([["PF_XBTUSD", 0]]));
    expect(f.socket.closed).toBe(1);
    expect(f.socket.listenerCount).toBe(0);
  });

  test("mid-flight abort rejects with reason and cleans up", async () => {
    const f = fixture();
    const controller = new AbortController();
    const promise = fetchKrakenPremiumSnapshot(["PF_XBTUSD"], controller.signal, f.options);
    const reason = new Error("stop");
    controller.abort(reason);
    await expect(promise).rejects.toBe(reason);
    expect(f.socket.closed).toBe(1);
    expect(f.socket.listenerCount).toBe(0);
  });

  test("close and error return partial data and clean up", async () => {
    for (const event of ["close", "error"]) {
      const f = fixture();
      const promise = fetchKrakenPremiumSnapshot(["PF_XBTUSD", "PF_ETHUSD"], undefined, f.options);
      f.socket.message(ticker([{ symbol: "PF_XBTUSD", premium: 1 }]));
      f.socket.emit(event);
      expect(await promise).toEqual(new Map([["PF_XBTUSD", 0.01]]));
      expect(f.socket.closed).toBe(1);
      expect(f.socket.listenerCount).toBe(0);
    }
  });
});
