import { NextRequest, NextResponse } from "next/server";
import { proxyFetch } from "@/lib/utils/proxy";
import { proxyFailureResponse, retryAfterHeaders } from "@/lib/utils/proxy-error";

type Spec = { allowed: string[]; required: string[]; limit?: number };
const endpoints: Record<string, Spec> = {
  exchangeInfo: { allowed: [], required: [] },
  premiumIndex: { allowed: ["symbol"], required: [] },
  "ticker/24hr": { allowed: ["symbol"], required: [] },
  "ticker/bookTicker": { allowed: ["symbol"], required: [] },
  fundingInfo: { allowed: [], required: [] },
  fundingRate: { allowed: ["symbol", "startTime", "endTime", "limit"], required: ["symbol"], limit: 1000 },
  openInterest: { allowed: ["symbol"], required: ["symbol"] },
  depth: { allowed: ["symbol", "limit"], required: ["symbol"], limit: 1000 },
  klines: { allowed: ["symbol", "interval", "startTime", "endTime", "limit"], required: ["symbol", "interval"], limit: 1500 },
  premiumIndexKlines: { allowed: ["symbol", "interval", "startTime", "endTime", "limit"], required: ["symbol", "interval"], limit: 1500 },
};
const intervals = new Set(["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1d", "3d", "1w", "1M"]);
function bad() { return NextResponse.json({ error: "Invalid request" }, { status: 400, headers: { "Cache-Control": "no-store" } }); }
function positive(value: string) { return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0; }

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const endpoint = params.get("endpoint");
  const spec = endpoint && Object.hasOwn(endpoints, endpoint) ? endpoints[endpoint] : undefined;
  if (!endpoint || !spec) return bad();
  const allowed = new Set(["endpoint", ...spec.allowed]);
  for (const key of params.keys()) if (!allowed.has(key) || params.getAll(key).length !== 1) return bad();
  for (const key of spec.required) if (!params.get(key)) return bad();
  const symbol = params.get("symbol");
  if (symbol !== null && !/^[A-Z0-9]{1,30}USD_PERP$/.test(symbol)) return bad();
  const interval = params.get("interval");
  if (interval !== null && !intervals.has(interval)) return bad();
  const limit = params.get("limit");
  if (limit !== null && (!positive(limit) || !spec.limit || Number(limit) > spec.limit || (endpoint === "depth" && !["5", "10", "20", "50", "100", "500", "1000"].includes(limit)))) return bad();
  const start = params.get("startTime"), end = params.get("endTime");
  if ((start !== null && !positive(start)) || (end !== null && !positive(end)) || (start && end && Number(start) > Number(end))) return bad();
  const upstream = new URL(`/dapi/v1/${endpoint}`, "https://dapi.binance.com");
  for (const key of spec.allowed) {
    const value = params.get(key);
    if (value !== null) upstream.searchParams.set(key, value);
  }
  try {
    const response = await proxyFetch(upstream, { timeout: 10_000, signal: request.signal });
    if (!response.ok) {
      const headers = retryAfterHeaders(response);
      headers.set("Cache-Control", "no-store");
      return NextResponse.json({ error: "Binance COIN-M upstream error" }, { status: response.status, headers });
    }
    const payload = await response.json();
    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = proxyFailureResponse(request.signal, error);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
}
