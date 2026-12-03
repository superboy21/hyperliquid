import { buildStar50Snapshot, getAnchorTarget } from "@/lib/star50-arbitrage/model";
import { loadMarketInputs } from "@/lib/star50-arbitrage/providers";
import { loadStar50Metrics } from "@/lib/star50-arbitrage/metrics";
import type { Star50Snapshot } from "@/lib/star50-arbitrage/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

let cached: { snapshot: Star50Snapshot; expires: number; anchor: number } | null = null;
let pending: { anchor: number; promise: Promise<Star50Snapshot> } | null = null;

export async function GET(): Promise<Response> {
  const now = Date.now();
  const anchor = getAnchorTarget(now);
  if (cached && cached.expires > now && cached.anchor === anchor) {
    return Response.json(cached.snapshot, { headers: { "Cache-Control": "no-store" } });
  }
  if (!pending || pending.anchor !== anchor) {
    const promise = Promise.all([loadMarketInputs(anchor), loadStar50Metrics(now).catch(() => ({}))]).then(([inputs, metrics]) => {
      const snapshot = buildStar50Snapshot(inputs, now);
      snapshot.metrics = metrics;
      cached = { snapshot, expires: Date.now() + 20_000, anchor };
      return snapshot;
    });
    pending = { anchor, promise };
    void promise.finally(() => { if (pending?.promise === promise) pending = null; }).catch(() => {});
  }
  try {
    return Response.json(await pending.promise, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Market snapshot unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
