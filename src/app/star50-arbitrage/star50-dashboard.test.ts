import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Detail } from "./star50-dashboard";

describe("input quote changes", () => {
  for (const [value, text, color] of [
    [1.25, "+1.25%", "text-green-400"],
    [-1.25, "-1.25%", "text-red-400"],
    [0, "0.00%", "text-gray-400"],
    [null, "—", "text-gray-400"],
    [NaN, "—", "text-gray-400"],
  ] as const) {
    test(`formats ${String(value)} with the appropriate color`, () => {
      const html = renderToStaticMarkup(createElement(Detail, {
        label: "USD / CNH",
        source: "Yahoo Finance",
        value: "7.1234",
        change: { label: "汇率涨跌", value },
      }, "汇率参考"));
      expect(html).toContain(`whitespace-nowrap ${color}`);
      expect(html).toContain(`汇率涨跌 </span>${text}`);
      expect(html).toContain("flex flex-wrap items-baseline");
    });
  }
});
