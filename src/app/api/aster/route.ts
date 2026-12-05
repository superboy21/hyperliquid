import { NextRequest, NextResponse } from "next/server";
import { proxyFetch } from "@/lib/utils/proxy";
import { proxyFailureResponse, retryAfterHeaders } from "@/lib/utils/proxy-error";

const perp: Record<string, readonly string[]> = {
  exchangeInfo: [], premiumIndex: ["symbol"], fundingInfo: [], "ticker/24hr": ["symbol"], "ticker/bookTicker": ["symbol"],
  fundingRate: ["symbol", "startTime", "endTime", "limit"], openInterest: ["symbol"],
  klines: ["symbol", "interval", "limit"], premiumIndexKlines: ["symbol", "interval", "limit"],
  depth: ["symbol", "limit"],
};
const spot: Record<string, readonly string[]> = {
  exchangeInfo: [], "ticker/24hr": ["symbol"], "ticker/bookTicker": ["symbol"],
  "ticker/price": ["symbol"], klines: ["symbol", "interval", "limit"], depth: ["symbol", "limit"],
};

export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const market = p.get("market"), action = p.get("action") ?? "";
  const specs = market === "perp" ? perp : market === "spot" ? spot : null;
  if (!specs || !Object.hasOwn(specs, action)) return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  const allowed = specs[action];
  for (const key of p.keys()) {
    if (!["action", "market", ...allowed].includes(key) || p.getAll(key).length !== 1)
      return NextResponse.json({ error: "Invalid parameter" }, { status: 400 });
  }
  const symbol = p.get("symbol");
  if ((symbol !== null && !/^[A-Z0-9]{1,40}$/.test(symbol)) ||
      (["fundingRate", "openInterest", "klines", "premiumIndexKlines", "depth"].includes(action) && !symbol))
    return NextResponse.json({ error: "Invalid symbol" }, { status: 400 });
  const interval = p.get("interval");
  if (["klines", "premiumIndexKlines"].includes(action) && (!interval || !["1m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1d", "3d", "1w", "1M"].includes(interval)))
    return NextResponse.json({ error: "Invalid interval" }, { status: 400 });
  for (const key of ["startTime", "endTime", "limit"]) {
    const value = p.get(key);
    if (value !== null && (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || (key === "limit" && Number(value) > 1000)))
      return NextResponse.json({ error: "Invalid range" }, { status: 400 });
  }
  if (p.has("startTime") && p.has("endTime") && Number(p.get("startTime")) > Number(p.get("endTime")))
    return NextResponse.json({ error: "Invalid range" }, { status: 400 });
  const url = new URL(`${market === "perp" ? "https://fapi.asterdex.com/fapi/v1" : "https://sapi.asterdex.com/api/v1"}/${action}`);
  for (const key of allowed) if (p.has(key)) url.searchParams.set(key, p.get(key)!);
  try {
    const response = await proxyFetch(url, { timeout: 10_000, signal: request.signal });
    if (!response.ok) return NextResponse.json({ error: "Aster upstream unavailable" }, {
      status: response.status >= 400 && response.status < 500 ? response.status : 502,
      headers: retryAfterHeaders(response),
    });
    return NextResponse.json(await response.json());
  } catch (error) {
    return proxyFailureResponse(request.signal, error);
  }
}
