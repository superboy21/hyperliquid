import type { BookSocket, BookSocketFactory } from "../order-book/types";

const URL = "wss://uws.kraken.com/v2/public";
const TIMEOUT_MS = 3000;
const CHUNK_SIZE = 100;

type Options = { socketFactory?: BookSocketFactory; timeoutMs?: number };

/** Fetch public derivative ticker premiums, converting percentage points to decimal rates. */
export function fetchKrakenPremiumSnapshot(
  symbols: readonly string[],
  signal?: AbortSignal,
  options: Options = {},
): Promise<Map<string, number>> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const requested = new Set(symbols.filter((symbol) => typeof symbol === "string" && /^PF_[A-Z0-9]+USD$/.test(symbol)));
  if (!requested.size || (!options.socketFactory && typeof WebSocket === "undefined")) return Promise.resolve(new Map());

  return new Promise((resolve, reject) => {
    const values = new Map<string, number>();
    let socket: BookSocket;
    try {
      socket = (options.socketFactory ?? ((url) => new WebSocket(url)))(URL);
    } catch {
      resolve(values);
      return;
    }
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    const finish = (aborted = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      socket.removeEventListener("open", onOpen);
      socket.removeEventListener("message", onMessage);
      socket.removeEventListener("close", onEnd);
      socket.removeEventListener("error", onEnd);
      try { socket.close(); } catch { /* already closed */ }
      if (aborted) reject(signal?.reason);
      else resolve(values);
    };
    const onAbort = () => finish(true);
    const onEnd = () => finish();
    const onOpen = () => {
      try {
        const list = [...requested];
        for (let i = 0; i < list.length; i += CHUNK_SIZE) {
          socket.send(JSON.stringify({ method: "subscribe", params: {
            channel: "ticker", asset_class: "derivatives", symbol: list.slice(i, i + CHUNK_SIZE), snapshot: true,
          } }));
        }
      } catch { finish(); }
    };
    const onMessage = (event: MessageEvent) => {
      if (typeof event.data !== "string") return;
      let frame: unknown;
      try { frame = JSON.parse(event.data); } catch { return; }
      if (!frame || typeof frame !== "object" || Array.isArray(frame)) return;
      const message = frame as Record<string, unknown>;
      if (message.channel !== "ticker" || (message.type !== "snapshot" && message.type !== "update")) return;
      const rows = Array.isArray(message.data) ? message.data : [message.data];
      for (const item of rows) {
        if (!item || typeof item !== "object" || Array.isArray(item)) continue;
        const row = item as Record<string, unknown>;
        if (typeof row.symbol !== "string" || !requested.has(row.symbol) ||
            ("suspended" in row && row.suspended !== false) ||
            typeof row.premium !== "number" || !Number.isFinite(row.premium)) continue;
        values.set(row.symbol, row.premium / 100);
      }
      if (values.size === requested.size) finish();
    };
    socket.addEventListener("open", onOpen);
    socket.addEventListener("message", onMessage);
    socket.addEventListener("close", onEnd);
    socket.addEventListener("error", onEnd);
    signal?.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(onEnd, options.timeoutMs ?? TIMEOUT_MS);
    if (signal?.aborted) onAbort();
  });
}
