import { describe, expect, test } from "bun:test";
import { loadMarketInputs, parseBitgetLast, parseBook, parseMoneyDj, parseTencent, parseYahoo } from "./providers";

describe("market source parsers", () => {
  test("Tencent validates identity, GBK-decoded fields and Shanghai timestamp", () => {
    const fields = Array(31).fill("");
    fields[2] = "000688"; fields[3] = "1383.20"; fields[4] = "1397.74"; fields[30] = "20261203161409";
    const body = `v_sh000688="${fields.join("~")}";`;
    expect(parseTencent(body)).toEqual({ price: 1383.2, previousClose: 1397.74, at: Date.parse("2026-12-03T08:14:09Z") });
    expect(parseTencent(body.replace("000688~1383", "000689~1383"))).toBeNull();
    expect(parseTencent(body.replace("20261203", "20260230"))).toBeNull();
  });

  test("MoneyDJ uses historical tables and values from the same row only", () => {
    const row = (date: string, nav: string, price: string, pct: string) =>
      `<tr><td>${date}</td><td>${nav}</td><td>${price}</td><td><span>${pct}</span></td></tr>`;
    const header = "<tr><th>日期</th><th>淨值</th><th>市價</th><th>折溢價(%)</th></tr>";
    const html = `<table id="summary">${row("2026/12/03", "999", "999", "999")}</table>
      <table class="x" id="Repeater1">${header}${row("2026/12/02", "19.92", "19.97", "0.25")}</table>
      <table id='Repeater2'>${header}${row("2026/12/01", "19.53", "--", "-0.49")}${row("2026/02/30", "5", "5", "5")}</table>`;
    expect(parseMoneyDj(html)).toEqual([
      { date: "2026-12-02", nav: 19.92, marketPrice: 19.97, premiumPct: 0.25 },
      { date: "2026-12-01", nav: 19.53, marketPrice: null, premiumPct: -0.49 },
    ]);
    expect(parseMoneyDj(`<table id="summary">${row("2026/12/03", "999", "999", "999")}</table>`)).toBeNull();
    expect(parseMoneyDj(`<table id="Repeater1"><tr><th>日期</th><th>市價</th><th>淨值</th><th>折溢價(%)</th></tr>${row("2026/12/02", "19.97", "19.92", "0.25")}</table>`)).toBeNull();
    expect(parseMoneyDj(`<table id="Repeater1">${row("2026/12/02", "19.92", "19.97", "0.25")}</table>`)).toBeNull();
    expect(parseMoneyDj(`<table id="Repeater1">${header}${row("2026/12/02", "19.92", "19.97", "0.25")}</table><table id="Repeater2">${header}${row("2026/12/02", "19.93", "19.97", "0.25")}</table>`)).toBeNull();
    expect(parseMoneyDj(`<table id="Repeater1">${header}${row("2026/12/02", "19.92", "19.97", "0.25")}${row("2026/12/02", "19.92", "19.97", "0.25")}</table>`)).toHaveLength(1);
  });

  test("Yahoo requires matching identity and the exact preceding minute close", () => {
    const target = Date.parse("2026-12-02T16:00:00Z");
    const result = { meta: { symbol: "USDCNH=X", currency: "CNH", regularMarketPrice: 6.7, regularMarketTime: target / 1000 },
      timestamp: [target / 1000 - 120, target / 1000 - 60], indicators: { quote: [{ close: [6.6, 6.65] }] } };
    const body = JSON.stringify({ chart: { result: [result], error: null } });
    expect(parseYahoo(body, target)).toEqual({ quote: { price: 6.7, at: target }, anchor: { price: 6.65, at: target - 60000, targetAt: target } });
    expect(parseYahoo(body, target + 60000).anchor).toBeNull();
    result.meta.symbol = "KSTR";
    expect(parseYahoo(JSON.stringify({ chart: { result: [result] } }), target).quote).toBeNull();
    result.meta.symbol = "CNH=X";
    expect(parseYahoo(JSON.stringify({ chart: { result: [result] } }), target).anchor?.price).toBe(6.65);
  });

  test("all venue book formats use midpoint and venue timestamps", () => {
    const at = 1796245200123;
    const cases = [
      ["binance-spot", { bids: [["19", "1"]], asks: [["21", "1"]] }],
      ["binance", { symbol: "KSTRUSDT", bidPrice: "19", askPrice: "21", time: at }],
      ["bitget-spot", { code: "00000", data: { b: [["19", "1"]], a: [["21", "1"]], ts: String(at) } }],
      ["bitget", { code: "00000", data: [{ symbol: "KSTRUSDT", bidPr: "19", askPr: "21", ts: String(at) }] }],
      ["okx", { code: "0", data: [{ bids: [["19", "1"]], asks: [["21", "1"]], ts: String(at) }] }],
      ["gate", { bids: [{ p: "19" }], asks: [{ p: "21" }], current: at / 1000 }],
      ["hyperliquid", { coin: "xyz:KSTR", levels: [[{ px: "19" }], [{ px: "21" }]], time: at }],
    ] as const;
    for (const [source, payload] of cases) {
      expect(parseBook(JSON.stringify(payload), source, at)).toEqual({ bid: 19, ask: 21, price: 20, at });
    }
    for (const [bidPrice, askPrice] of [["21", "19"], ["0", "21"], ["", "21"]]) {
      expect(parseBook(JSON.stringify({ symbol: "KSTRUSDT", bidPrice, askPrice, time: at }), "binance")).toBeNull();
    }
    expect(parseBook(JSON.stringify({ bids: [], asks: [] }), "binance-spot", at)).toBeNull();
    expect(parseBook(JSON.stringify({ coin: "KSTR", levels: [[{ px: "19" }], [{ px: "21" }]], time: at }), "hyperliquid")).toBeNull();
    expect(parseBook(JSON.stringify({ code: "40502", data: {} }), "bitget-spot")).toBeNull();
  });

  test("Bitget rKSTR last price requires the exact spot symbol and a millisecond ticker time", () => {    const ticker = (over: object = {}) => JSON.stringify({ code: "00000", data: [{ category: "SPOT", symbol: "RKSTRUSDT", lastPrice: "19.62", ts: "1796297356584", ...over }] });
    expect(parseBitgetLast(ticker())).toEqual({ price: 19.62, at: 1796297356584 });
    expect(parseBitgetLast(ticker({ symbol: "KSTRUSDT" }))).toBeNull();
    expect(parseBitgetLast(ticker({ category: "USDT-FUTURES" }))).toBeNull();
    expect(parseBitgetLast(ticker({ lastPrice: "0" }))).toBeNull();
    expect(parseBitgetLast(ticker({ ts: "1796297356" }))).toBeNull();
    expect(parseBitgetLast(JSON.stringify({ code: "40001", data: [] }))).toBeNull();
  });

  test("USDC/USDT bridge falls back to OKX then Bitget when Binance geo-blocks", async () => {
    const original = globalThis.fetch;
    const at = 1796245200123;
    const binanceDepth = JSON.stringify({ bids: [["1.0013", "1"]], asks: [["1.0014", "1"]] });
    const okxBook = JSON.stringify({ code: "0", data: [{ bids: [["1.00130", "1", "0", "3"]], asks: [["1.00140", "1", "0", "3"]], ts: String(at) }] });
    const bitgetBook = JSON.stringify({ code: "00000", data: { b: [[1.0012, 1]], a: [[1.0015, 1]], ts: String(at) } });
    const respond = (status: number, body: string) => new Response(body, { status, headers: { date: new Date(at).toUTCString() } });
    try {
      globalThis.fetch = ((input: string | URL | Request) => {
        const url = String(typeof input === "object" && "url" in input ? input.url : input);
        if (url.includes("api.binance.com")) return Promise.resolve(respond(451, "restricted"));
        if (url.includes("USDC-USDT")) return Promise.resolve(respond(200, okxBook));
        if (url.includes("symbol=USDCUSDT")) return Promise.resolve(respond(200, bitgetBook));
        return Promise.reject(new Error("offline"));
      }) as typeof fetch;
      const okx = await loadMarketInputs(at);
      expect(okx.usdcUsdtVenue).toBe("okx");
      expect(okx.usdcUsdt?.price).toBeCloseTo(1.00135, 12);

      globalThis.fetch = ((input: string | URL | Request) => {
        const url = String(typeof input === "object" && "url" in input ? input.url : input);
        if (url.includes("api.binance.com")) return Promise.resolve(respond(451, "restricted"));
        if (url.includes("USDC-USDT")) return Promise.resolve(respond(503, "down"));
        if (url.includes("symbol=USDCUSDT")) return Promise.resolve(respond(200, bitgetBook));
        return Promise.reject(new Error("offline"));
      }) as typeof fetch;
      const bitget = await loadMarketInputs(at);
      expect(bitget.usdcUsdtVenue).toBe("bitget");
      expect(bitget.usdcUsdt?.price).toBeCloseTo(1.00135, 12);

      globalThis.fetch = ((input: string | URL | Request) => {
        const url = String(typeof input === "object" && "url" in input ? input.url : input);
        if (url.includes("api.binance.com")) return Promise.resolve(respond(451, "restricted"));
        return Promise.reject(new Error("offline"));
      }) as typeof fetch;
      const none = await loadMarketInputs(at);
      expect(none.usdcUsdt).toBeNull();
      expect(none.usdcUsdtVenue).toBeNull();
    } finally {
      globalThis.fetch = original;
    }
  });

  test("failed sources preserve venue placeholders", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (() => Promise.reject(new Error("offline"))) as typeof fetch;
    try {
      const inputs = await loadMarketInputs(Date.parse("2026-12-02T16:00:00Z"));
      expect(inputs.rtoken).toEqual({ venue: "bitget", symbol: "RKSTRUSDT", quoteCurrency: "USDT", book: null });
      expect(inputs.perps.map(item => [item.venue, item.book])).toEqual([
        ["binance", null], ["bitget", null], ["okx", null], ["gate", null], ["hyperliquid", null],
      ]);
      expect(inputs.usdcUsdt).toBeNull();
      expect(inputs.usdcUsdtVenue).toBeNull();
      expect(inputs.rtokenLast).toBeNull();
    } finally {
      globalThis.fetch = original;
    }
  });
});
