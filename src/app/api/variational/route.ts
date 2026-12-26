import { NextRequest, NextResponse } from "next/server";
import { proxyFetch } from "@/lib/utils/proxy";
import { proxyFailureResponse, retryAfterHeaders } from "@/lib/utils/proxy-error";

const STATS_URL = "https://omni-client-api.prod.ap-northeast-1.variational.io/metadata/v2/stats";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  if (params.getAll("action").length !== 1 || params.get("action") !== "stats" || [...params.keys()].some((key) => key !== "action")) {
    return NextResponse.json({ error: "Invalid parameter" }, { status: 400 });
  }
  try {
    const response = await proxyFetch(new URL(STATS_URL), { timeout: 10_000, signal: request.signal });
    if (!response.ok) {
      const headers = retryAfterHeaders(response);
      if (response.status === 429) {
        const body = await response.json().catch(() => null);
        const value = body && typeof body === "object" ? body.retry_after_seconds : null;
        if ((typeof value === "number" || (typeof value === "string" && value.trim() !== "")) && Number.isFinite(Number(value)) && Number(value) >= 0) {
          headers.set("Retry-After", String(Math.min(60, Math.ceil(Number(value)))));
        }
      }
      return NextResponse.json({ error: "Variational upstream unavailable" }, {
        status: response.status >= 400 && response.status < 500 ? response.status : 502, headers,
      });
    }
    return NextResponse.json(await response.json());
  } catch (error) {
    return proxyFailureResponse(request.signal, error);
  }
}
