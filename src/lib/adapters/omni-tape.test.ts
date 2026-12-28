import { describe, expect, test } from "bun:test";
import { loadTapeHistories, loadTapeIndex } from "./omni-tape";
import type { TapeHistory } from "./omni-tape-types";

function read(symbols: string[]) {
  return new Promise<Map<string, TapeHistory | null>>((resolve) => {
    const results = new Map<string, TapeHistory | null>();
    loadTapeHistories(symbols.map(symbol => [symbol, 28_800]), new AbortController().signal, (symbol, history) => {
      results.set(symbol, history);
      if (results.size === new Set(symbols).size) resolve(results);
    });
  });
}

describe("Omni Tape isolated client loading", () => {
  test("overlapping requests share a CSV even when one consumer cancels", async () => {
    const original = globalThis.fetch;
    const first = new AbortController();
    let calls = 0;
    const abandoned: string[] = [];
    try {
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        calls++;
        await Promise.resolve();
        first.abort();
        init?.signal?.throwIfAborted();
        return new Response("t,mark\n1000,7");
      }) as typeof fetch;
      loadTapeHistories([["JOIN-PERP", 3600]], first.signal, symbol => abandoned.push(symbol));
      const data = await read(["JOIN-PERP"]);
      expect(data.get("JOIN-PERP")?.points[0].mark).toBe(7);
      expect(calls).toBe(1);
      expect(abandoned).toEqual([]);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("deduplicates a batch, reuses successful snapshots across searches and retries only failed files", async () => {
    const original = globalThis.fetch;
    const calls: string[] = [];
    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url === "/api/omni-tape") return Response.json({ "A-PERP": { sampledAt: 1, change24h: 0, category: null } });
        if (url.includes("B-SWAP") && calls.length < 4) return new Response(null, { status: 503 });
        return new Response("t,mark,fo,fs\n1000,10,0.2,0.3");
      }) as typeof fetch;
      const signal = new AbortController().signal;
      expect(await loadTapeIndex(signal)).toEqual(await loadTapeIndex(signal));
      const batch = await read(["A-PERP", "B-SWAP", "A-PERP"]);
      expect(batch.get("A-PERP")?.points[0]).toMatchObject({ mark: 10, fundingShort: null });
      expect(batch.get("B-SWAP")).toBeNull();
      expect((await read(["A-PERP", "B-SWAP"])).get("B-SWAP")?.points[0].fundingShort).toBe(0.3);
      expect(calls).toEqual(["/api/omni-tape", "/api/omni-tape?symbol=A-PERP", "/api/omni-tape?symbol=B-SWAP", "/api/omni-tape?symbol=B-SWAP"]);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("a search aborted during the first batch cannot publish or start queued work", async () => {
    const original = globalThis.fetch;
    const controller = new AbortController();
    const results: string[] = [];
    let calls = 0;
    try {
      globalThis.fetch = (async () => {
        calls++;
        if (calls === 3) controller.abort();
        return new Response("t,mark\n1000,2");
      }) as typeof fetch;
      loadTapeHistories(["C", "D", "E", "F"].map(s => [`${s}-PERP`, 3600]), controller.signal,
        symbol => results.push(symbol));
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(calls).toBe(3);
      expect(results).toEqual([]);
    } finally {
      globalThis.fetch = original;
    }
  });
});
