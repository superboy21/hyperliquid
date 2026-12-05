import { BookError, type BookWsOpener, type BookSocket } from "../types";

const DEPTH = 100;
type JsonObject = Record<string, unknown>;
type Level = { price: number; quantity: number; digits: string };
type Side = Map<number, Level>;

const object = (value: unknown): JsonObject | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;

/** CRC32 of ASCII decimal digits from the best ten asks, then the best ten bids. */
function checksum(asks: Level[], bids: Level[]): number {
  let crc = -1;
  for (const levels of [asks, bids]) {
    for (const { digits } of levels.slice(0, 10)) {
      for (let i = 0; i < digits.length; i++) {
        crc ^= digits.charCodeAt(i);
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (-(crc & 1) & 0xedb88320);
      }
    }
  }
  return (crc ^ -1) >>> 0;
}

function updateSide(side: Side, raw: unknown, snapshot: boolean, descending: boolean): Level[] {
  if (snapshot) side.clear();
  if (!Array.isArray(raw)) throw new Error("Kraken 盘口档位格式无效。");
  for (const value of raw) {
    const row = object(value);
    const priceText = row?.price;
    const qtyText = row?.qty;
    if (typeof priceText !== "string" || typeof qtyText !== "string"
      || !/^\d+(?:\.\d+)?$/.test(priceText) || !/^\d+(?:\.\d+)?$/.test(qtyText)) {
      throw new Error("Kraken 盘口价格或数量格式无效。");
    }
    const price = Number(priceText), quantity = Number(qtyText);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity)) throw new Error("Kraken 盘口价格或数量无效。");
    if (quantity === 0) side.delete(price);
    else {
      const digits = (text: string) => text.replace(".", "").replace(/^0+/, "");
      side.set(price, { price, quantity, digits: digits(priceText) + digits(qtyText) });
    }
  }
  const sorted = [...side.values()].sort((a, b) => descending ? b.price - a.price : a.price - b.price);
  for (const { price } of sorted.splice(DEPTH)) side.delete(price);
  return sorted;
}

export const openKrakenBookWs: BookWsOpener = (target, options) => {
  if (options.signal.aborted) return () => {};
  if (options.bookMode !== "normal") {
    options.onError(new BookError("unsupported", "Kraken 不支持 RPI 盘口。"));
    return () => {};
  }
  const perp = target.kind === "perp";
  const symbol = perp ? target.rawSymbol : `${target.baseAsset}/${target.quoteAsset}`;
  const url = perp ? "wss://uws.kraken.com/v2/public" : "wss://ws.kraken.com/v2";
  let socket: BookSocket | undefined;
  let closed = false, ready = false;
  let pingTimer: ReturnType<typeof setInterval> | undefined;
  let watchdogTimer: ReturnType<typeof setTimeout> | undefined;
  const bids: Side = new Map(), asks: Side = new Map();
  const listeners: Array<() => void> = [];
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(pingTimer);
    clearTimeout(watchdogTimer);
    options.signal.removeEventListener("abort", cleanup);
    for (const unbind of listeners) unbind();
    if (socket && socket.readyState < 2) { try { socket.close(); } catch { /* already closed */ } }
  };
  const fail = (error: BookError) => {
    if (closed) return;
    cleanup();
    options.onError(error);
  };
  const watch = () => {
    clearTimeout(watchdogTimer);
    watchdogTimer = setTimeout(() => fail(new BookError("timeout", "Kraken 盘口长时间没有更新。")), 45_000);
  };
  const send = (message: unknown) => {
    if (closed) return;
    try { socket?.send(JSON.stringify(message)); }
    catch { fail(new BookError("network", "无法向 Kraken 盘口连接发送消息。")); }
  };
  const onMessage = (event: MessageEvent) => {
    if (closed) return;
    try {
      // Kraken checks the exact digits, including trailing zeros. Current browsers
      // provide the original numeric token via the reviver's source context;
      // a browser without it still verifies CRC, and falls back to REST on mismatch.
      if (typeof event.data !== "string") throw new Error("Kraken 盘口消息格式无效。");
      const message = object(JSON.parse(event.data, (key, value: unknown, context?: { source?: string }) =>
        (key === "price" || key === "qty") && typeof value === "number" ? context?.source ?? String(value) : value));
      if (!message) throw new Error("Kraken 盘口消息格式无效。");
      if (message.method === "subscribe" && message.success === false) {
        fail(new BookError("unsupported", "Kraken 拒绝了该市场的盘口订阅。"));
        return;
      }
      if (message.channel !== "book" || (message.type !== "snapshot" && message.type !== "update")) return;
      const snapshot = message.type === "snapshot";
      if (!snapshot && !ready) return;
      if (!Array.isArray(message.data)) throw new Error("Kraken 未返回盘口档位。");
      for (const value of message.data) {
        const data = object(value);
        if (data?.symbol !== symbol) continue;
        const nextBids = updateSide(bids, snapshot ? data.bids : data.bids ?? [], snapshot, true);
        const nextAsks = updateSide(asks, snapshot ? data.asks : data.asks ?? [], snapshot, false);
        if ((!nextBids.length && !nextAsks.length) || checksum(nextAsks, nextBids) !== data.checksum) {
          fail(new BookError("sequence-gap", "Kraken 盘口校验失败。"));
          return;
        }
        ready = true;
        watch();
        const time = typeof data.timestamp === "string" ? Date.parse(data.timestamp) : NaN;
        const toBookLevels = (levels: Level[]) => levels.map(({ price, quantity }) => ({ price, quantity }));
        options.onFrame({
          targetId: target.id, quantityUnit: "base", baseAsset: target.baseAsset,
          book: { bids: toBookLevels(nextBids), asks: toBookLevels(nextAsks) },
          source: { transport: "ws", bookMode: "normal", route: url },
          exchangeTimeMs: Number.isFinite(time) ? time : null, receivedAtMs: Date.now(), sequence: null,
        });
        if (closed) return;
      }
    } catch (error) {
      fail(new BookError("invalid-payload", error instanceof Error ? error.message : "Kraken 盘口消息无效。"));
    }
  };
  try {
    const ws = (options.socketFactory ?? ((address: string) => new WebSocket(address) as unknown as BookSocket))(url);
    socket = ws;
    const bind = <K extends keyof WebSocketEventMap>(type: K, listener: (event: WebSocketEventMap[K]) => void) => {
      ws.addEventListener(type, listener);
      listeners.push(() => ws.removeEventListener(type, listener));
    };
    options.signal.addEventListener("abort", cleanup, { once: true });
    bind("open", () => {
      send({ method: "subscribe", params: { channel: "book", symbol: [symbol], depth: DEPTH, ...(perp ? { asset_class: "derivatives" } : {}) } });
      if (!closed) { watch(); pingTimer = setInterval(() => send({ method: "ping" }), 25_000); }
    });
    bind("message", onMessage);
    bind("error", () => fail(new BookError("network", "Kraken 盘口连接出错。")));
    bind("close", () => fail(new BookError("network", "Kraken 盘口连接已关闭。")));
  } catch { fail(new BookError("network", "无法打开 Kraken 盘口连接。")); }
  return cleanup;
};
