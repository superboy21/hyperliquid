import type { Metadata } from "next";
import Link from "next/link";
import GuideNavigation from "./GuideNavigation";
import { guideSections } from "./guide-content";

export const metadata: Metadata = {
  title: "配对套利说明书",
  description: "了解配对套利页面的使用方法、指标含义与计算口径。",
};

export default function PairGuidePage() {
  const navigation = guideSections.map(({ id, title, entries }) => ({
    id,
    title,
    entries: entries.map(({ id: entryId, title: entryTitle, keywords }) => ({
      id: entryId, title: entryTitle, keywords,
    })),
  }));

  return (
    <main id="top" className="min-h-[100dvh] bg-neutral-900 text-gray-200">
      <div className="mx-auto max-w-7xl px-4 pb-16 pt-6 sm:px-6 lg:px-8 lg:pt-9">
        <header className="border-b border-gray-700/80 pb-7">
          <Link href="/search" className="inline-flex items-center gap-2 rounded-md text-sm font-medium text-gray-400 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
            <span aria-hidden="true">←</span> 返回组合分析
          </Link>
          <div className="mt-8 flex flex-wrap items-end justify-between gap-5">
            <div>
              <p className="text-xs font-semibold tracking-[0.16em] text-violet-300">使用指南</p>
              <h1 className="mt-2 text-3xl font-bold tracking-tight text-white sm:text-4xl">配对套利说明书</h1>
              <p className="mt-3 max-w-2xl text-sm leading-7 text-gray-400 sm:text-base">按章节阅读或搜索指标；每个条目都可展开通俗讲解与例子。</p>
            </div>
            <span className="rounded-full border border-violet-400/25 bg-violet-400/10 px-3 py-1.5 text-xs text-violet-200">配对交易 · 参考手册</span>
          </div>
        </header>

        <div className="mt-7 grid items-start gap-8 lg:grid-cols-[250px_minmax(0,1fr)] lg:gap-12">
          <aside id="guide-navigation" className="scroll-mt-4 lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto" aria-label="说明书导航">
            <GuideNavigation sections={navigation} />
          </aside>

          <div className="min-w-0">
            {guideSections.map((section, index) => (
              <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className="scroll-mt-6 border-b border-gray-700/70 pb-9 pt-2 last:border-b-0 sm:pb-12 [&+section]:pt-10">
                <div className="flex items-start gap-4">
                  <span aria-hidden="true" className="mt-1 font-mono text-sm text-violet-400">{String(index + 1).padStart(2, "0")}</span>
                  <div>
                    <h2 id={`${section.id}-title`} className="text-xl font-semibold tracking-tight text-white sm:text-2xl">{section.title}</h2>
                    <p className="mt-2 max-w-3xl text-sm leading-7 text-gray-400">{section.intro}</p>
                    <a href="#guide-navigation" className="mt-2 inline-flex rounded text-xs text-violet-300 hover:text-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 lg:hidden">↑ 返回搜索与目录</a>
                  </div>
                </div>
                <div className="mt-6 space-y-3 sm:ml-9">
                  {section.entries.map((entry) => (
                    <article key={entry.id} id={entry.id} aria-labelledby={`${entry.id}-title`} className="scroll-mt-6 rounded-xl border border-gray-700/80 bg-gray-800/45 p-4 sm:p-6">
                      <h3 id={`${entry.id}-title`} className="text-base font-semibold text-gray-100">{entry.title}</h3>
                      <p className="mt-3 whitespace-pre-line text-sm leading-7 text-gray-300">{entry.text}</p>
                      {entry.formula && <div className="mt-4 rounded-lg border border-gray-700 bg-gray-950/70 px-4 py-3">
                        <p className="text-[11px] font-semibold tracking-wide text-gray-400">计算方式</p>
                        <p className="mt-1.5 whitespace-pre-line break-words font-mono text-sm leading-6 text-cyan-200">{entry.formula}</p>
                      </div>}
                      {entry.note && <p className="mt-4 whitespace-pre-line text-xs leading-6 text-amber-200/80"><span className="font-semibold">注意：</span>{entry.note}</p>}
                      <details className="group mt-4 rounded-lg border border-violet-400/20 bg-violet-400/[0.06]">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 text-sm font-medium text-violet-200 transition-colors hover:bg-violet-400/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
                          <span>通俗讲解与例子<span className="sr-only">：{entry.title}</span></span>
                          <span aria-hidden="true" className="text-violet-300 transition-transform group-open:rotate-180">⌄</span>
                        </summary>
                        <div className="space-y-4 border-t border-violet-400/15 px-4 py-4">
                          <p className="whitespace-pre-line text-sm leading-7 text-gray-200">{entry.plain}</p>
                          <div className="border-l-2 border-violet-400/60 pl-3">
                            <p className="text-xs font-semibold text-violet-300">举个例子</p>
                            <p className="mt-1 whitespace-pre-line text-sm leading-7 text-gray-300">{entry.example}</p>
                          </div>
                          <p className="whitespace-pre-line text-sm leading-7 text-gray-300"><span className="font-semibold text-violet-200">怎么看：</span>{entry.takeaway}</p>
                        </div>
                      </details>
                    </article>
                  ))}
                </div>
              </section>
            ))}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-gray-700 pt-6 text-sm">
              <Link href="/search" className="font-medium text-violet-300 hover:text-violet-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">← 返回组合分析</Link>
              <a href="#top" className="text-gray-400 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">回到顶部 ↑</a>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
