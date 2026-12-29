import { describe, expect, test } from "bun:test";
import { dividends } from "./dividends";
import { interestRules, interestTiers } from "./interest";
import { getAssetRequirements } from "./asset-requirements";
import { buildFeeComparison } from "./comparison";
import { groupFeeProducts } from "./fee-groups";
import type { Product } from "./types";
import { cexA } from "./fees-cex-a";
import { cexB } from "./fees-cex-b";
import { dex } from "./fees-dex";

const venues = [...cexA, ...cexB, ...dex];

describe("exchange rules catalog", () => {
  test("contains the project venues without duplicates and links each product to a source", () => {
    const names = venues.map(({ name }) => name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    expect(names.some((name) => /htx|mexc/.test(name))).toBe(false);
    for (const name of ["binance", "okx", "gate", "bybit", "bitget", "kraken", "hyperliquid", "aster", "lighter", "variational omni"]) {
      expect(names.some((value) => value.includes(name))).toBe(true);
    }
    for (const venue of venues) {
      expect(venue.products.length).toBeGreaterThan(0);
      for (const product of venue.products) {
        expect(new URL(product.source).protocol).toBe("https:");
        expect(new Set(product.tiers.map(({ tier, threshold }) => JSON.stringify([tier, threshold]))).size).toBe(product.tiers.length);
        for (const tier of product.tiers) {
          for (const value of [tier.tier, tier.threshold, tier.maker, tier.taker]) expect(value.trim()).not.toBe("");
        }
      }
    }
  });

  test("keeps one asset-only requirement per listed tier at each venue", () => {
    for (const venue of venues) {
      const requirements = getAssetRequirements(venue);
      expect(requirements.length).toBeGreaterThan(0);
      expect(new Set(requirements.map(({ tier }) => tier)).size).toBe(requirements.length);
      for (const { assetThreshold } of requirements) {
        expect(assetThreshold).toMatch(/(?:USD|USDT|BNB|GT|BGB|HYPE|LIT|ASTER)/);
        expect(assetThreshold).not.toMatch(/(?:成交量|成交额|交易量)\s*[≥><≤=]\s*\d/);
      }
    }
    const binance = venues.find(({ name }) => name === "Binance")!;
    expect(getAssetRequirements(binance)).toHaveLength(9);
    expect(getAssetRequirements(binance)[0]?.assetThreshold).toMatch(/5\s*BNB.*且.*100,?000\s*USD/);
    const aster = venues.find(({ name }) => name === "Aster")!;
    expect(getAssetRequirements(aster).some(({ assetThreshold }) => /500\s*ASTER/.test(assetThreshold))).toBe(true);
  });

  test("compares base rates with the correct $100k tiers by product", () => {
    const rows = buildFeeComparison(venues);
    expect(new Set(rows.map(({ venue }) => venue)).size).toBe(venues.length);
    expect(rows.every(({ base, asset }) => base !== null && asset !== null)).toBe(true);
    const spot = (venue: string) => rows.find((row) => row.venue === venue && row.product.startsWith("现货"));
    expect(spot("Gate")?.base?.tier).toBe("VIP 0");
    expect(spot("Gate")?.asset).toMatchObject({ tier: "VIP 6", maker: "0.0850%", taker: "0.0900%" });
    expect(getAssetRequirements(venues.find(({ name }) => name === "Gate")!).find(({ tier }) => tier === "VIP 6")?.assetThreshold).toContain("100,000 USD");
    expect(rows.find(({ product }) => product === "USDT 本位加密永续 / 期货")?.asset).toMatchObject({ tier: "VIP 6", maker: "0.0180%", taker: "0.0420%" });
    expect(spot("OKX")?.asset?.tier).toBe("VIP 1");
    expect(spot("Bybit")?.asset?.tier).toBe("VIP 1");
    expect(spot("Bitget")?.asset?.tier).toBe("VIP 2");
    expect(spot("Kraken Pro")?.asset?.tier).toBe("Tier 5");
    expect(spot("Binance")?.note).toContain("5 BNB");
    for (const row of rows.filter(({ venue }) => dex.some(({ name }) => name === venue))) {
      expect(row.asset).toBe(row.base);
    }
  });

  test("merges only identical fee schedules and retains product-specific notes", () => {
    const product = (name: string, maker: string, vipRate: string, note: string): Product => ({
      name, source: "https://example.com/fees", tiers: [
        { tier: "基础", threshold: "无", maker, taker: "0.1%", notes: note },
        { tier: "VIP 1", threshold: "≥100,000 USD", maker: vipRate, taker: "0.05%" },
      ],
    });
    const a = product("Spot", "0.020%", "0.01%", "折扣 A");
    const b = product("Margin", "0.0200%", "0.010%", "折扣 B");
    const c = product("Perp", "0.020%", "0.00%", "折扣 C");
    const d = { ...b, name: "Options", tiers: b.tiers.map((tier) => ({ ...tier, threshold: "其他条件" })) };
    const groups = groupFeeProducts([a, b, c, d]);
    expect(groups.map((group) => group.products.map(({ name }) => name))).toEqual([["Spot", "Margin"], ["Perp"], ["Options"]]);
    expect(groups[0].tiers[0].notes).toEqual(["Spot：折扣 A", "Margin：折扣 B"]);
    const missing = { ...a, tiers: [] };
    expect(groupFeeProducts([missing, { ...missing, name: "Unknown" }])).toHaveLength(2);
    const flatSchedule = { ...a, tiers: a.tiers.map((entry) => ({ ...entry, maker: "0%", taker: "0.01%", notes: "固定优惠" })) };
    expect(groupFeeProducts([flatSchedule])[0].tiers).toEqual([{ tier: "基础、VIP 1", maker: "0%", taker: "0.01%", notes: ["固定优惠"] }]);

    const binance = venues.find(({ name }) => name === "Binance")!;
    expect(groupFeeProducts(binance.products).some(({ products }) => products.length === 2)).toBe(true);
    expect(buildFeeComparison(venues).some(({ venue, product: label }) => venue === "Binance" && label.includes("USDT 本位永续") && label.includes("币本位期货"))).toBe(true);
  });

  test("links multi-currency collateral rules for every venue", () => {
    expect(venues).toHaveLength(10);
    for (const venue of venues) {
      expect(venue.collateral).toBeTruthy();
      expect(new URL(venue.collateralSource ?? "").protocol).toBe("https:");
    }
  });

  test("Omni shares RFQ trading fees, not funding or margin rules, across Perp and Swap", () => {
    const name = "Variational Omni";
    const omni = dex.find((venue) => venue.name === name)!;
    expect(omni.kind).toContain("RFQ");
    expect(omni.collateral).toMatch(/USDC.*Perp.*全仓或逐仓.*Swap.*仅支持逐仓/);
    const groups = groupFeeProducts(omni.products);
    expect(groups).toHaveLength(1);
    expect(groups[0].products.map((product) => product.name)).toEqual(["永续合约（Perp）", "掉期（Swap）"]);
    expect(groups[0].products[0].notes).toContain("合约周期");
    expect(groups[0].products[1].notes).toContain("多空费率分别公布");
    const rows = buildFeeComparison(venues).filter((row) => row.venue === name);
    expect(rows).toHaveLength(1);
    expect(rows[0].product).toMatch(/Perp.*Swap/);
    expect(rows[0].base).toMatchObject({ maker: "0%", taker: "0%" });
    expect(rows[0].asset).toBe(rows[0].base);
    expect(rows[0].note).toMatch(/OLP.*点差.*资金费/);
    const dividend = dividends.find((row) => row.name === name)!;
    expect(dividend.us).toContain("特别资金费");
    expect(dividend.api).toContain("不能据此核实历史分红");
    expect(interestRules.find((row) => row.venue === name)).toMatchObject({ usdt: "不适用（USDC 结算）", usdc: "未核实" });
  });

  test("distinguishes USDT and USDC loss allowances from wallet deficits and unknown limits", () => {
    expect(new Set(interestRules.map(({ venue }) => venue))).toEqual(
      new Set(["OKX", "Binance", "Bitget", "Hyperliquid", "Kraken", "Lighter", "Variational Omni"]),
    );
    for (const row of interestRules) {
      expect(new URL(row.source).protocol).toBe("https:");
      expect(row.usdt.trim()).not.toBe("");
      expect(row.usdc.trim()).not.toBe("");
    }
    const rule = (name: string) => interestRules.find(({ venue }) => venue === name)!;
    expect(rule("OKX")).toMatchObject({ usdt: "20,000 + USDC 全仓正权益", usdc: "5,000" });
    expect(rule("Binance")).toMatchObject({ usdt: "1,000（负余额）", usdc: "1,000（负余额）" });
    expect(interestRules.find(({ mode }) => mode.includes("UTA"))).toMatchObject({
      venue: "Bitget", usdt: "10,000 + USDC 正权益折算值", usdc: "10,000 + USDT 正权益折算值",
    });
    expect(interestRules.find(({ mode }) => mode.includes("经典账户"))).toMatchObject({
      venue: "Bitget", usdt: "20,000", usdc: "不适用",
    });
    expect(interestTiers.find(({ tier }) => tier === "VIP 2")).toMatchObject({ binance: "3,000", bitget: "30,000" });
    expect(interestTiers.find(({ tier }) => tier === "VIP 6")?.bitget).toContain("70,000");
    expect(interestTiers.at(-1)?.binance).toBe("10,000");
    expect(rule("Hyperliquid").note).toContain("实际借款");
    expect(rule("Kraken").note).toMatch(/0 USD.*0\.0025%/);
    expect(rule("Lighter")).toMatchObject({ mode: "统一账户 UTA · 多资产保证金", usdt: "不适用（USDC 结算）", usdc: "未公布" });
    expect(rule("Lighter").note).toContain("尚未确认");
    expect(rule("Lighter").note).toContain("TAV/TALT");
    expect(rule("Lighter").note).toContain("Allocated Margin");
    expect(rule("Lighter").note).toContain("不是借贷利息");
  });

  test("keeps tradeXYZ, Lighter and Binance dividend treatment distinct", () => {
    expect(dividends).toHaveLength(venues.length);
    expect(dividends.some(({ name }) => /HTX|MEXC/i.test(name))).toBe(false);
    const lighter = dividends.find(({ name }) => name === "Lighter")!;
    expect([lighter.us, lighter.kr, lighter.strc, lighter.hk]).toEqual(Array(4).fill("不单独结算"));
    expect(dividends.find(({ name }) => name === "Binance")?.api).toContain("rateType=Special");
    expect(dividends.find(({ name }) => name.includes("tradeXYZ"))?.api).toContain("仅适用于 tradeXYZ");
  });

  test("records updated Bitget and OKX dividend scope without conflating funding history", () => {
    const bitget = dividends.find(({ name }) => name === "Bitget")!;
    expect(bitget.source).toContain("12560603902980");
    expect(bitget.kr).toContain("合资格");
    expect(bitget.hk).toContain("合资格");
    expect(bitget.strc).toContain("有");
    expect(bitget.api).toContain("独立于普通资金费率");
    const okx = dividends.find(({ name }) => name === "OKX")!;
    expect(okx.us).toContain("杠杆 ETF");
    expect(okx.strc).toContain("尚未确认");
    expect(okx.api).toContain("账户账单");
  });
});
