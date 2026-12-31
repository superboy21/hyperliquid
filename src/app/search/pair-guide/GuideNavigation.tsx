"use client";

import { useMemo, useState } from "react";

export interface GuideNavigationSection {
  id: string;
  title: string;
  entries: { id: string; title: string; keywords?: string }[];
}

function normalizeSearch(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/gu, "").replace(/beta/g, "β");
}

export default function GuideNavigation({ sections }: { sections: GuideNavigationSection[] }) {
  const [query, setQuery] = useState("");
  const term = normalizeSearch(query);
  const matches = useMemo(() => {
    if (!term) return [];
    const direct = sections.flatMap((section) => section.entries
      .filter((entry) => normalizeSearch(`${entry.title} ${entry.keywords ?? ""}`).includes(term))
      .map((entry) => ({ ...entry, section: section.title })));
    if (direct.length) return direct;
    return sections.filter((section) => normalizeSearch(section.title).includes(term))
      .flatMap((section) => section.entries.map((entry) => ({ ...entry, section: section.title })));
  }, [sections, term]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-gray-700 bg-gray-900/80 p-4">
        <label htmlFor="guide-search" className="text-sm font-semibold text-gray-100">查找指标或关键词</label>
        <div className="relative mt-2">
          <input
            id="guide-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="例如：β、资金费率"
            autoComplete="off"
            className="w-full rounded-lg border border-gray-600 bg-gray-950 px-3 py-2.5 text-sm text-white placeholder:text-gray-500 focus:border-violet-400 focus:outline-none focus:ring-2 focus:ring-violet-400/30"
          />
        </div>
        <p className="mt-2 text-xs leading-5 text-gray-400">点击搜索结果跳到条目，展开「通俗讲解与例子」看演示。</p>
        {term && (
          <div className="mt-3 border-t border-gray-700 pt-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-gray-400" role="status" aria-live="polite">{matches.length ? `找到 ${matches.length} 个条目` : "没有找到匹配条目"}</p>
              <button type="button" onClick={() => setQuery("")} className="rounded text-xs font-medium text-violet-300 hover:text-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">清除搜索</button>
            </div>
            {matches.length ? (
              <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                {matches.map((entry) => (
                  <li key={entry.id}>
                    <a href={`#${entry.id}`} className="block rounded-md px-2 py-2 text-sm text-gray-200 hover:bg-violet-400/10 hover:text-violet-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
                      <span className="block">{entry.title}</span>
                      <span className="mt-0.5 block text-xs text-gray-500">{entry.section}</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-xs leading-5 text-gray-400">试试其他指标名称或清除搜索，按章节浏览。</p>}
          </div>
        )}
      </div>

      <nav aria-label="说明书章节" className="rounded-xl border border-gray-700 bg-gray-900/60 p-4">
        <details className="group lg:hidden">
          <summary className="cursor-pointer list-none text-sm font-semibold text-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
            <span className="flex items-center justify-between">浏览章节 <span aria-hidden="true" className="text-violet-300 group-open:rotate-180">⌄</span></span>
          </summary>
          <ChapterLinks sections={sections} />
        </details>
        <div className="hidden lg:block">
          <p className="text-xs font-semibold tracking-wide text-gray-400">章节目录</p>
          <ChapterLinks sections={sections} />
        </div>
      </nav>
    </div>
  );
}

function ChapterLinks({ sections }: { sections: GuideNavigationSection[] }) {
  return <ol className="mt-3 space-y-1">
    {sections.map((section, index) => (
      <li key={section.id}>
        <a href={`#${section.id}`} className="group flex gap-3 rounded-md px-2 py-2 text-sm text-gray-300 transition-colors hover:bg-violet-400/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
          <span className="font-mono text-xs leading-5 text-violet-400">{String(index + 1).padStart(2, "0")}</span>
          <span>{section.title}</span>
        </a>
      </li>
    ))}
  </ol>;
}
