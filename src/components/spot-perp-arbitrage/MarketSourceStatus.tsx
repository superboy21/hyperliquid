"use client";

import type { MarketSourceState } from "@/lib/spot-perp-arbitrage/market-sources";

type Props = {
  sources: readonly MarketSourceState[];
  onRetry: (source: MarketSourceState) => void;
};

const statusLabels: Record<MarketSourceState["status"], string> = {
  loading: "加载中",
  ready: "就绪",
  partial: "部分可用",
  error: "失败",
};

const kindLabel = (kind: MarketSourceState["kind"]) => kind === "perp" ? "永续" : "现货";
const sourceKindLabel = (source: MarketSourceState) => source.exchange === "Variational Omni" ? "Perp / Swap" : kindLabel(source.kind);

export default function MarketSourceStatus({ sources, onRetry }: Props) {
  const issues = sources.filter((source) => source.status === "error" || source.status === "partial");
  const otherSources = sources.filter((source) => source.status === "ready" || source.status === "loading");
  const allReady = sources.length > 0 && sources.every((source) => source.status === "ready");

  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {(["perp", "spot"] as const).map((kind) => {
        const group = sources.filter((source) => source.kind === kind);
        const ready = group.filter((source) => source.status === "ready").length;
        const counts = (["loading", "partial", "error"] as const)
          .map((status) => ({ status, count: group.filter((source) => source.status === status).length }))
          .filter(({ count }) => count > 0);
        return (
          <span key={kind} className="text-gray-400">
            {kind === "perp" && group.some((source) => source.exchange === "Variational Omni") ? "衍生品（含 Perp / Swap）" : kindLabel(kind)} {ready}/{group.length} 就绪
            {counts.map(({ status, count }) => (
              <span key={status} className={status === "loading" ? "text-gray-400" : "text-amber-300"}>
                {" · "}{statusLabels[status]} {count}
              </span>
            ))}
          </span>
        );
      })}
      {allReady && <span className="text-emerald-400">全部已就绪</span>}
      {sources.length === 0 && <span className="text-gray-400">暂无数据源</span>}
      {issues.map((source) => (
        <span key={`${source.exchange}-${source.kind}`} className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 rounded-md border border-amber-800/60 bg-amber-950/30 px-2 text-amber-200">
          <span>{source.exchange} {sourceKindLabel(source)} · {statusLabels[source.status]}</span>
          <button
            type="button"
            onClick={() => onRetry(source)}
            aria-label={`重试 ${source.exchange} ${sourceKindLabel(source)}`}
            className="min-h-8 rounded px-1 font-medium text-amber-200 underline decoration-amber-500/60 underline-offset-2 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            重试
          </button>
        </span>
      ))}
      {otherSources.length > 0 && (
        <details className="relative max-w-full text-gray-400">
          <summary className="cursor-pointer rounded py-1 text-gray-300 underline decoration-gray-600 underline-offset-2 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400">
            查看{issues.length > 0 ? "其他" : "各交易所"}状态
          </summary>
          <ul className="mt-1 flex max-w-full flex-wrap gap-1.5 rounded-lg border border-gray-700 bg-gray-900 p-2">
            {otherSources.map((source) => (
              <li key={`${source.exchange}-${source.kind}`} className="rounded bg-gray-800 px-2 py-1 text-gray-300">
                {source.exchange} {sourceKindLabel(source)} · {statusLabels[source.status]}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
