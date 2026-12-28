import { NextRequest, NextResponse } from "next/server";
import { parseTapeSummary, validateTapeSymbol } from "@/lib/adapters/omni-tape-parse";
import { proxyFetch } from "@/lib/utils/proxy";
import { proxyFailureResponse, retryAfterHeaders } from "@/lib/utils/proxy-error";

const BASE = "https://raw.githubusercontent.com/bars26/omni-tape/data";
const CACHE = "public, s-maxage=60, stale-while-revalidate=120";

// proxyFetch releases its abort listener after headers. Keep cancellation and
// the same deadline active while reading the small JSON/CSV payload as well.
async function readBody(response: Response, signal: AbortSignal) {
  if (!response.body) throw new Error("Empty Tape response");
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  const decoder = new TextDecoder();
  let bytes = 0, text = "";
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      if (bytes > 2 * 1024 * 1024) {
        cancel();
        throw new Error("Oversize Tape response");
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const symbols = params.getAll("symbol");
  if ([...params.keys()].some((key) => key !== "symbol") || symbols.length > 1 ||
    (symbols.length === 1 && !validateTapeSymbol(symbols[0]))) {
    return NextResponse.json({ error: "Invalid parameter" }, { status: 400 });
  }
  const path = symbols.length ? `/m/${symbols[0].replace(/[^A-Za-z0-9_-]/g, "_")}.csv` : "/latest.json";
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
  try {
    const response = await proxyFetch(new URL(BASE + path), {
      timeout: 10_000, signal, redirect: "error",
      headers: { accept: symbols.length ? "text/csv" : "application/json" },
    });
    if (!response.ok) {
      return NextResponse.json({ error: "Omni Tape upstream unavailable" }, {
        status: response.status >= 400 && response.status < 500 ? response.status : 502,
        headers: retryAfterHeaders(response),
      });
    }
    const text = await readBody(response, signal);
    if (symbols.length) {
      if (/text\/html|application\/xhtml\+xml/i.test(response.headers.get("content-type") ?? "") ||
        !/^t,mark(?:,[^\r\n]*)?\r?\n\d+,/.test(text)) {
        return NextResponse.json({ error: "Invalid Omni Tape upstream data" }, { status: 502 });
      }
      return new NextResponse(text, { headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": CACHE } });
    }
    const summary = parseTapeSummary(JSON.parse(text));
    if (Object.keys(summary).length === 0) {
      return NextResponse.json({ error: "Invalid Omni Tape upstream data" }, { status: 502 });
    }
    return NextResponse.json(summary, { headers: { "Cache-Control": CACHE } });
  } catch (error) {
    return proxyFailureResponse(request.signal, signal.aborted && !request.signal.aborted ? signal.reason : error);
  }
}
