import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { pairAxisPointerLabel } from "./pair-axis-pointer";

describe("pair-trade axis pointer dates", () => {
  test("maps numeric ECharts category values to the existing date labels", () => {
    for (const labels of [
      ["2024-01-01 00:00", "2024-01-01 01:00"],
      ["2024-01-01 08:00", "2024-01-01 09:00"],
      ["2024-11-03 01:00", "2024-11-03 01:00"],
    ]) {
      const format = pairAxisPointerLabel(labels);
      expect(format({ value: 0 })).toBe(labels[0]);
      expect(format({ value: "1" })).toBe(labels[1]);
      expect(format({ value: 2 })).toBe("");
      expect(format({ value: "" })).toBe("");
      expect(format({ value: "invalid" })).toBe("");
    }
  });

  test("both pair-trade charts apply the formatter to every linked x axis", () => {
    for (const [file, axes, labels] of [
      ["src/components/search/ComboSearchCandlesChart.tsx", "axes", "labels"],
      ["src/components/spot-perp-arbitrage/SpotContainingCombinationChart.tsx", "indexes", "categories"],
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source).toContain(`xAxis: ${axes}.map((gridIndex) => ({ type: "category", gridIndex, data: points.map((_point, index) => index), boundaryGap: true, axisPointer: { label: { formatter: pairAxisPointerLabel(${labels}) } }`);
    }
  });
});
