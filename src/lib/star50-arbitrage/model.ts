import type {
  BookQuote,
  Comparison,
  EstimateIssue,
  LastPriceComparison,
  MarketInputs,
  Quote,
  QuoteCurrency,
  QuoteStatus,
  Star50Snapshot,
  VenueBook,
} from "./types";

const MINUTE = 60_000;
const DAY = 86_400_000;
const SHANGHAI = 8 * 60 * MINUTE;
const MINUTE_QUOTE_AGE = 3 * MINUTE;
/** Order-book snapshots are server-stamped at request time; older means a stuck feed. */
const BOOK_AGE = 90_000;
const CLOCK_TOLERANCE = 15_000;

function dateOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

export function getAnchorTarget(now: number): number {
  const midnight = Math.floor(now / DAY) * DAY;
  const cutoff = midnight + 16 * 60 * MINUTE;
  return now < cutoff ? cutoff - DAY : cutoff;
}

function positive(x: number): boolean {
  return Number.isFinite(x) && x > 0;
}

function goodQuote(value: Quote | null, now: number): value is Quote {
  return value !== null && positive(value.price) && positive(value.at) && value.at <= now + CLOCK_TOLERANCE;
}

function fresh(value: Quote, now: number, age: number): boolean {
  return now - value.at <= age;
}

function percent(value: number, baseline: number): number | null {
  const result = (value / baseline - 1) * 100;
  return Number.isFinite(result) ? result : null;
}

function stablePrice(value: number): number | null {
  return positive(value) ? value : null;
}

function chinaSessionStatus(quote: Quote, now: number): QuoteStatus {
  const chinaNow = now + SHANGHAI;
  const chinaQuoteAt = quote.at + SHANGHAI;
  const today = dateOf(chinaNow);
  const quoteDate = dateOf(chinaQuoteAt);
  const weekday = new Date(chinaNow).getUTCDay();
  const minuteOfDay = (time: number) => Math.floor((time % DAY) / MINUTE);
  const minute = minuteOfDay(chinaNow);
  const quoteMinute = minuteOfDay(chinaQuoteAt);
  const morning = minute >= 570 && minute < 690; // 09:30–11:30
  const afternoon = minute >= 780 && minute < 900; // 13:00–15:00
  const weekdaySession = weekday >= 1 && weekday <= 5;

  if (weekdaySession && (morning || afternoon)) {
    if (quoteDate !== today || !fresh(quote, now, MINUTE_QUOTE_AGE)) return "stale";
    return "current";
  }
  // Only trust a held quote if it reached the end of the corresponding session.
  const atLunch = weekdaySession && minute >= 690 && minute < 780;
  const threshold = atLunch && quoteDate === today ? 687 : 897;
  if (quoteMinute < threshold) return "stale";
  if (weekdaySession && minute >= 690 && quoteDate !== today) return "stale";
  return fresh(quote, now, 4 * DAY) ? "closed" : "stale";
}

function goodBook(book: BookQuote | null, now: number): book is BookQuote {
  return book !== null && goodQuote(book, now) && positive(book.bid) && positive(book.ask) &&
    book.bid <= book.ask && Math.abs(book.price - (book.bid + book.ask) / 2) <= 1e-9 * book.price;
}

export function compareLastPrice(
  last: Quote | null,
  currency: QuoteCurrency,
  usdPerUsdt: number | null,
  nav: number | null,
  now: number,
): LastPriceComparison {
  const quote = goodQuote(last, now) ? last : null;
  const status: QuoteStatus = !quote ? "unavailable" : fresh(quote, now, BOOK_AGE) ? "current" : "stale";
  const rate = currency === "USDC" ? 1 : usdPerUsdt;
  const usdPrice = quote && rate !== null ? stablePrice(quote.price * rate) : null;
  return {
    quote,
    usdPrice,
    premiumPct: nav !== null && positive(nav) && usdPrice !== null && status === "current" ? percent(usdPrice, nav) : null,
    status,
  };
}

function comparison(source: VenueBook, usdPerUsdt: number | null, nav: number | null, now: number): Comparison {
  const quote = goodBook(source.book, now) ? source.book : null;
  const status: QuoteStatus = !quote ? "unavailable" : fresh(quote, now, BOOK_AGE) ? "current" : "stale";
  const rate = source.quoteCurrency === "USDC" ? 1 : usdPerUsdt;
  const usdPrice = quote && rate !== null ? stablePrice(quote.price * rate) : null;
  return {
    venue: source.venue,
    symbol: source.symbol,
    quoteCurrency: source.quoteCurrency,
    quote,
    spreadPct: quote ? ((quote.ask - quote.bid) / quote.price) * 100 : null,
    usdPrice,
    premiumPct: nav !== null && usdPrice !== null && status === "current" ? percent(usdPrice, nav) : null,
    status,
  };
}

export function buildStar50Snapshot(inputs: MarketInputs, now: number): Star50Snapshot {
  const anchorTargetAt = getAnchorTarget(now);
  // At 16:00 UTC the date is the same in UTC and New York year-round.
  const expectedNavDate = dateOf(anchorTargetAt);
  const nav = (inputs.nav ?? []).reduce<Star50Snapshot["nav"]>((latest, row) => {
    if (!positive(row.nav) || row.date > expectedNavDate) return latest;
    return !latest || row.date > latest.date ? row : latest;
  }, null);
  const issues: EstimateIssue[] = [];
  if (!nav) issues.push("nav-unavailable");
  else if (nav.date !== expectedNavDate) issues.push("nav-date-mismatch");

  const fx = goodQuote(inputs.fx, now) ? inputs.fx : null;
  const fxAnchor = goodQuote(inputs.fxAnchor, now) &&
    inputs.fxAnchor.targetAt === anchorTargetAt && inputs.fxAnchor.at === anchorTargetAt - MINUTE
    ? inputs.fxAnchor : null;
  if (!fx) issues.push("fx-unavailable");
  else if (!fresh(fx, now, MINUTE_QUOTE_AGE) || fx.at < anchorTargetAt) issues.push("fx-stale");
  if (!fxAnchor) issues.push("fx-anchor-missing");
  const fxChangePct = fx && fxAnchor ? percent(fx.price, fxAnchor.price) : null;
  const fxFactor = fx && fxAnchor ? stablePrice(fxAnchor.price / fx.price) : null;

  const indexQuote = inputs.index;
  let index: Star50Snapshot["index"] = null;
  let appliedIndexPct: number | null = null;
  if (goodQuote(indexQuote, now) && positive(indexQuote.previousClose)) {
    const dailyChangePct = percent(indexQuote.price, indexQuote.previousClose);
    if (dailyChangePct !== null) {
      const sessionDate = dateOf(indexQuote.at + SHANGHAI);
      index = { ...indexQuote, sessionDate, dailyChangePct, status: chinaSessionStatus(indexQuote, now) };
      const nextDate = dateOf(anchorTargetAt + DAY);
      // Do not reapply the A-share session already reflected in this day's U.S. NAV.
      // With only one daily return from Tencent, longer gaps are not comparable.
      if (sessionDate === expectedNavDate && index.status === "closed") appliedIndexPct = 0;
      if (sessionDate === nextDate && index.status !== "stale") appliedIndexPct = dailyChangePct;
    }
  }
  if (!index) issues.push("index-unavailable");
  else if (index.status === "stale") issues.push("index-stale");
  else if (appliedIndexPct === null) issues.push("index-date-mismatch");

  const indexFactor = index && appliedIndexPct !== null
    ? (appliedIndexPct === 0 ? 1 : index.price / index.previousClose)
    : null;
  const estimatedNav = issues.length === 0 && nav && fxFactor !== null && indexFactor !== null
    ? stablePrice(nav.nav * fxFactor * indexFactor)
    : null;

  const usdcUsdt = goodBook(inputs.usdcUsdt, now) ? inputs.usdcUsdt : null;
  // USDCUSDT is USDT per USDC; with USDC = USD, one USDT is worth 1 / mid USD.
  const usdPerUsdt = usdcUsdt && fresh(usdcUsdt, now, BOOK_AGE) ? stablePrice(1 / usdcUsdt.price) : null;
  const spotSource: VenueBook = inputs.rtoken ?? { venue: "bitget", symbol: "RKSTRUSDT", quoteCurrency: "USDT", book: null };

  return {
    asOf: now,
    nav,
    expectedNavDate,
    anchorTargetAt,
    fx,
    fxAnchor,
    usdcUsdt,
    usdcUsdtVenue: usdcUsdt ? inputs.usdcUsdtVenue ?? null : null,
    usdPerUsdt,
    fxChangePct,
    fxFactor,
    index,
    appliedIndexPct,
    estimatedNav,
    issues,
    spot: comparison(spotSource, usdPerUsdt, estimatedNav, now),
    spotLast: compareLastPrice(inputs.rtokenLast, spotSource.quoteCurrency, usdPerUsdt, estimatedNav, now),
    perps: inputs.perps.map(source => comparison(source, usdPerUsdt, estimatedNav, now)),
  };
}
