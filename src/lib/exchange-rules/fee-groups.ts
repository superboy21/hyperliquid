import type { Product } from "./types";

export type FeeProductGroup = {
  products: Product[];
  tiers: { tier: string; maker: string; taker: string; notes: string[] }[];
};

export function feeRateKey(value: string): string {
  return value.trim().replace(/^(-?\d+)\.(\d+)%$/, (_, whole: string, fraction: string) => {
    const decimals = fraction.replace(/0+$/, "");
    return `${whole}${decimals ? `.${decimals}` : ""}%`;
  });
}

export function groupFeeProducts(products: readonly Product[]): FeeProductGroup[] {
  const groups = new Map<string, Product[]>();
  for (const [index, product] of products.entries()) {
    // Unknown rates do not establish equivalence. Otherwise the entire tier
    // schedule (including eligibility) must match, not only the base rate.
    const key = product.tiers.length === 0 || product.tiers.some(({ maker, taker }) => /未核实|未提供/.test(`${maker}${taker}`))
      ? `unknown:${index}`
      : JSON.stringify(product.tiers.map(({ tier, threshold, maker, taker }) => [tier, threshold, feeRateKey(maker), feeRateKey(taker)]));
    const matches = groups.get(key);
    if (matches) matches.push(product);
    else groups.set(key, [product]);
  }
  return [...groups.values()].map((matches) => {
    const rateRows: (FeeProductGroup["tiers"][number] & { labels: string[]; key: string })[] = [];
    for (const [index, { tier, maker, taker }] of matches[0].tiers.entries()) {
      const notes = new Map<string, string[]>();
      for (const product of matches) {
        const note = product.tiers[index].notes?.trim();
        if (note) notes.set(note, [...(notes.get(note) ?? []), product.name]);
      }
      const formattedNotes = [...notes].map(([note, names]) => names.length === matches.length ? note : `${names.join("、")}：${note}`);
      const key = JSON.stringify([feeRateKey(maker), feeRateKey(taker), formattedNotes]);
      const previous = rateRows.at(-1);
      if (previous?.key === key && !/未核实|未提供/.test(`${maker}${taker}`)) previous.labels.push(tier);
      else rateRows.push({ tier, maker, taker, notes: formattedNotes, labels: [tier], key });
    }
    return {
      products: matches,
      tiers: rateRows.map(({ labels, maker, taker, notes }) => ({ tier: labels.join("、"), maker, taker, notes })),
    };
  });
}
