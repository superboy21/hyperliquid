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
      expect(html).toContain(entry.title);
    }
  }
});

test("every entry keeps the definition visible and its everyday explanation, example and takeaway collapsed", () => {
  const html = renderToStaticMarkup(createElement(PairGuidePage));
  const articles = [...html.matchAll(/<article id="([^"]+)"[^>]*>(.*?)<\/article>/gs)];
  const entries = guideSections.flatMap((section) => section.entries);
  expect(articles.length).toBe(entries.length);
  expect(articles.some(([, id]) => id === "dispersion")).toBe(true);
  for (const [index, [, id, body]] of articles.entries()) {
    const entry = entries[index];
    expect(id).toBe(entry.id);
    const [definition, explanation] = body.split("<details");
    expect(definition).toContain(entry.text);
    if (entry.formula) expect(definition).toContain(entry.formula);
    expect(explanation.split(">")[0]).not.toMatch(/\bopen\b/);
    expect(explanation).toContain("通俗讲解与例子");
    for (const copy of [entry.plain, entry.example, entry.takeaway]) {
      expect(copy.trim().length).toBeGreaterThan(0);
      expect(explanation.split("</details>")[0]).toContain(copy);
    }
  }
});
