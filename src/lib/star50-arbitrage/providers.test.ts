import { describe, expect, test } from "bun:test";
import { loadMarketInputs, parseBitgetLast, parseBook, parseKranesharesNav, parseMoneyDj, parseTencent, parseYahoo } from "./providers";
import { readFileSync } from "node:fs";

const banner = readFileSync(new URL("./kstr-banner.fixture.html", import.meta.url), "utf8");

describe("market source parsers", () => {
  test("KSTR banner NAV is unique, dated and distinct from other values", () => {
    expect(parseKranesharesNav(banner)).toEqual({ date: "2026-12-11", nav: 19.29, marketPrice: null, premiumPct: null });
    expect(parseKranesharesNav(banner.replace("KSTR\n", "OTHER\n"))).toBeNull();
    expect(parseKranesharesNav(banner.replace("<span>NAV</span>", "<span>Market Price</span>"))).toBeNull();
    expect(parseKranesharesNav(banner.replace("12/11/2026", "02/30/2026"))).toBeNull();
    expect(parseKranesharesNav(banner.replace("$19.29", "$0"))).toBeNull();
    expect(parseKranesharesNav(banner.replace("</ul>", "<li><span>NAV</span><small>as of 12/11/2026</small><span>$19.47</span></li></ul>"))).toBeNull();
    expect(parseKranesharesNav(banner + banner)).toBeNull();
  });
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
    const parsed = parseYahoo(body, target);
    expect(parsed.quote).toEqual({ price: 6.7, at: target });
    expect(parsed.anchor).toEqual({ price: 6.65, at: target - 60000, targetAt: target });
    expect(parsed.anchors).toEqual([{ price: 6.65, at: target - 60000, targetAt: target }]);
    expect(parseYahoo(body, target + 2 * 86_400_000).anchors.length).toBeGreaterThan(0);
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

  test("Bitget rKSTR last price requires the exact spot symbol and a millisecond ticker time", () => {
    const ticker = (over: object = {}) => JSON.stringify({ code: "00000", data: [{ category: "SPOT", symbol: "RKSTRUSDT", lastPrice: "19.62", ts: "1796297356584", ...over }] });
    expect(parseBitgetLast(ticker())).toEqual({ price: 19.62, at: 1796297356584 });
    expect(parseBitgetLast(ticker({ symbol: "KSTRUSDT" }))).toBeNull();
    expect(parseBitgetLast(ticker({ category: "USDT-FUTURES" }))).toBeNull();
    expect(parseBitgetLast(ticker({ lastPrice: "0" }))).toBeNull();
    expect(parseBitgetLast(ticker({ ts: "1796297356" }))).toBeNull();
    expect(parseBitgetLast(JSON.stringify({ code: "40001", data: [] }))).toBeNull();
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
      expect(inputs.rtokenLast).toBeNull();
    } finally {
      globalThis.fetch = original;
    }
  });

  test("official fetch is weekend-only, coalesced, expires and does not return stale on failure", async () => {
    const originalFetch = globalThis.fetch, originalNow = Date.now;
    let clock = Date.parse("2026-12-12T12:00:00Z"), calls = 0, fail = false;
    Date.now = () => clock;
    globalThis.fetch = (async (input) => {
      if (String(input) === "https://kraneshares.com/etf/kstr/") {
        calls++;
        if (fail) throw new Error("timeout");
        return new Response(banner);
      }
      throw new Error("offline");
    }) as typeof fetch;
    try {
      const anchor = Date.parse("2026-12-11T16:00:00Z");
      const weekday = await loadMarketInputs(anchor, Date.parse("2026-12-11T12:00:00Z"));
      expect(weekday.officialNav).toBeNull();
      expect(calls).toBe(0);
      const [a, b] = await Promise.all([loadMarketInputs(anchor, clock), loadMarketInputs(anchor, clock)]);
      expect(a.officialNav?.nav).toBe(19.29);
      expect(b.officialNav?.nav).toBe(19.29);
      expect(calls).toBe(1);
      clock += 119_999;
      expect((await loadMarketInputs(anchor, clock)).officialNav?.nav).toBe(19.29);
      expect(calls).toBe(1);
      clock += 1;
      fail = true;
      expect((await loadMarketInputs(anchor, clock)).officialNav).toBeNull();
      expect(calls).toBe(2);
      expect((await loadMarketInputs(anchor, clock)).officialNav).toBeNull();
      expect(calls).toBe(3);
    } finally {
      globalThis.fetch = originalFetch;
      Date.now = originalNow;
    }
  });
});
