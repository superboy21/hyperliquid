import type { TapePoint, TapeSummary } from "./omni-tape-types";

const categories: Record<string, string> = {
  crypto: "加密货币", stock: "股票", commodity: "商品", index: "指数",
  forex: "外汇", fx: "外汇", etf: "ETF", preipo: "Pre-IPO", "pre-ipo": "Pre-IPO",
};

export function validateTapeSymbol(symbol: string): boolean {
  return typeof symbol === "string" && /^[A-Z0-9][A-Z0-9._-]{0,79}-(?:PERP|SWAP)(?![\s\S])/.test(symbol);
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseTapeSummary(payload: unknown): Record<string, TapeSummary> {
  const root = object(payload);
  const t = finite(root?.t);
  if (t === null || t <= 0 || t * 1000 > Date.now() || !Array.isArray(root?.markets)) return {};
  const result: Record<string, TapeSummary> = {};
  for (const raw of root.markets) {
    const market = object(raw);
    if (!market || typeof market.tk !== "string" || !validateTapeSymbol(market.tk) ||
      (market.type !== "perp" && market.type !== "swap") ||
      !market.tk.endsWith(`-${market.type.toUpperCase()}`)) continue;
    const change = finite(object(market.d24)?.mark);
    const percentage = change === null ? null : finite(change * 100);
    const cls = typeof market.cls === "string" ? market.cls.toLowerCase() : null;
    const summary: TapeSummary = {
      sampledAt: t * 1000,
      change24h: percentage,
      category: cls === null ? null : Object.hasOwn(categories, cls) ? categories[cls] : "其他",
    };
    const p = object(market.p24);
    if (market.type === "perp" && p) {
      const { n, above, below, avg } = p;
      if (typeof n === "number" && Number.isSafeInteger(n) && n > 0 &&
        typeof above === "number" && Number.isSafeInteger(above) && above >= 0 &&
        typeof below === "number" && Number.isSafeInteger(below) && below >= 0 &&
        above + below <= n && typeof avg === "number" && Number.isFinite(avg)) {
        summary.gap24h = { n, above, below, avg };
      }
    }
    result[market.tk] = summary;
  }
  return result;
}

function csvNumber(value: string | undefined): number | null {
  const text = value?.trim();
  if (!text || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

// CSV fields in this feed are numeric; quoted fields and escaped quotes are accepted.
function csvRow(line: string): string[] | null {
  const fields: string[] = [];
  let field = "", quoted = false, closed = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else field += c;
    } else if (c === ",") {
      fields.push(field); field = ""; closed = false;
    } else if (c === '"' && !field.trim() && !closed) {
      field = ""; quoted = true;
    } else if (closed && !/\s/.test(c)) return null;
    else field += c;
  }
  if (quoted) return null;
  fields.push(field);
  return fields;
}

export function parseTapeCsv(text: string, symbol: string): TapePoint[] {
  if (typeof text !== "string" || !validateTapeSymbol(symbol)) return [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const headerLine = lines.findIndex((line) => line.trim() !== "");
  if (headerLine < 0) return [];
  const headers = csvRow(lines[headerLine])?.map((h) => h.trim());
  if (!headers || !headers.includes("t") || new Set(headers).size !== headers.length) return [];
  const index = new Map(headers.map((name, i) => [name, i]));
  const points = new Map<number, TapePoint>();
  const now = Date.now();
  for (const line of lines.slice(headerLine + 1)) {
    if (!line.trim()) continue;
    const row = csvRow(line);
    if (!row || row.length > headers.length) continue;
    const get = (name: string) => csvNumber(row[index.get(name) ?? -1]);
    const positive = (name: string) => {
      const value = get(name);
      return value !== null && value > 0 ? value : null;
    };
    const nonnegative = (name: string) => {
      const value = get(name);
      return value !== null && value >= 0 ? value : null;
    };
    const seconds = get("t");
    if (seconds === null || seconds <= 0 || seconds * 1000 > now) continue;
    const payment = get("fat");
    const buy = get("imp100k"), average = get("o100k");
    const sell = buy === null || average === null ? null : finite(2 * average - buy);
    const time = seconds * 1000;
    points.set(time, {
      time, mark: positive("mark"), volume24h: nonnegative("vol"), oiLong: nonnegative("oiL"), oiShort: nonnegative("oiS"),
      funding: get("fo"), fundingShort: symbol.endsWith("-SWAP") ? get("fs") : null,
      paymentTime: payment !== null && payment > 0 ? finite(payment * 1000) : null,
      spreadBps: get("spread"), cost1kBps: get("o1k"), buy100kBps: buy, sell100kBps: sell,
    });
  }
  return [...points.values()].sort((a, b) => a.time - b.time);
}
