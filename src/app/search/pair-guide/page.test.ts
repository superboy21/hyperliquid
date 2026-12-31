import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { guideSections } from "./guide-content";
import PairGuidePage from "./page";

test("the guide renders the complete manual and every jump target without a market request", () => {
  const html = renderToStaticMarkup(createElement(PairGuidePage));
  expect(html).toContain("配对套利说明书</h1>");
  expect(html).toContain('href="/search"');
  expect(html).toContain('type="search"');
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
  const targets = new Set(ids);
  expect(targets.size).toBe(ids.length);
  for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) {
    expect(targets.has(id)).toBe(true);
  }
  for (const section of guideSections) {
    expect(html).toContain(`href="#${section.id}"`);
    for (const entry of section.entries) {
      expect(targets.has(entry.id)).toBe(true);
      expect(entry.example).toBeTruthy();
      expect(html).toContain(entry.title);
    }
  }
});
