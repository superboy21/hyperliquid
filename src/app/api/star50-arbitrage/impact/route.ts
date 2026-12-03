import { DEFAULT_NOTIONAL, MAX_NOTIONAL, loadStar50Impact } from "@/lib/star50-arbitrage/impact";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const values = params.getAll("notional");
  const raw = values[0];
  const notional = raw === undefined ? DEFAULT_NOTIONAL : Number(raw);
  if (values.length > 1 || (raw !== undefined && !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) || !Number.isFinite(notional) || notional <= 0 || notional > MAX_NOTIONAL) {
    return Response.json({ error: `notional must be positive and at most ${MAX_NOTIONAL}` }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }
  return Response.json(await loadStar50Impact(notional), { headers: { "Cache-Control": "no-store" } });
}
