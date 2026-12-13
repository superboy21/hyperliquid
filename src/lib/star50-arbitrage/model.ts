import { classifyFxQuote, getWeekendFriday } from "./fx-status";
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

/**
 * How far behind the target valuation date the newest published NAV may be and
 * still be used for the estimate. US-listed NAVs are published after the US
 * close, so the target date's own NAV is unavailable from 16:00 UTC until
 * roughly 22:00 UTC, and throughout weekends and US holidays.
 */
export const NAV_FALLBACK_MAX_DAYS = 4;

export interface NavSelection {
  nav: Star50Snapshot["nav"];
  /** Target valuation date (the 16:00 UTC anchor date), regardless of fallback. */
  expectedNavDate: string;
  /** Anchor whose preceding-minute FX close must be used for the estimate. */
  anchorTargetAt: number;
  /** True when the estimate uses an older NAV because the target date has none yet. */
  fallback: boolean;
}

/**
 * Pick the NAV used for the estimate.
 *
 * Normally the newest NAV dated on the 16:00 UTC anchor date. When that NAV is
 * not published yet (daily 16:00–22:00 UTC gap, weekends, holidays), the newest
 * NAV within `NAV_FALLBACK_MAX_DAYS` is used, and the FX basis moves with it to
 * that NAV date's 16:00 UTC so NAV and F₀ stay on the same day.
 */
export function selectNav(rows: MarketInputs["nav"], now: number): NavSelection {
  const nominalAnchor = getAnchorTarget(now);
  const expectedNavDate = dateOf(nominalAnchor);
  const nav = (rows ?? []).reduce<Star50Snapshot["nav"]>((latest, row) => {
    if (!positive(row.nav) || row.date > expectedNavDate) return latest;
    return !latest || row.date > latest.date ? row : latest;
  }, null);
  if (!nav || nav.date === expectedNavDate) {
    return { nav, expectedNavDate, anchorTargetAt: nominalAnchor, fallback: false };
  }
  const lagDays = (Date.parse(`${expectedNavDate}T00:00:00Z`) - Date.parse(`${nav.date}T00:00:00Z`)) / DAY;
  if (!Number.isFinite(lagDays) || lagDays < 0 || lagDays > NAV_FALLBACK_MAX_DAYS) {
    // A genuinely stale feed still reports the date mismatch instead of
    // silently estimating from an old NAV.
    return { nav, expectedNavDate, anchorTargetAt: nominalAnchor, fallback: false };
  }
  return { nav, expectedNavDate, anchorTargetAt: Date.parse(`${nav.date}T16:00:00Z`), fallback: true };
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
  const selection = selectNav(inputs.nav, now);
  const official = inputs.officialNav && inputs.officialNav.date === getWeekendFriday(now) &&
    positive(inputs.officialNav.nav) ? inputs.officialNav : null;
  const nav = selection.nav;
  const { expectedNavDate } = selection;
  const anchorTargetAt = selection.anchorTargetAt;
  const fallback = selection.fallback;
  const issues: EstimateIssue[] = [];
  if (!nav) issues.push("nav-unavailable");
  else if (!fallback && nav.date !== expectedNavDate) issues.push("nav-date-mismatch");

  const fx = goodQuote(inputs.fx, now) ? inputs.fx : null;
  const estimateFxStatus = classifyFxQuote(fx, now, anchorTargetAt);
  // With no MoneyDJ NAV, preserve the official-day closed-market diagnostic only.
  const fxStatus = official && !nav
    ? classifyFxQuote(fx, now, Date.parse(`${official.date}T16:00:00Z`))
    : estimateFxStatus;
  // Prefer the anchor list so a NAV fallback can use its own day's 15:59 UTC close.
  const anchorCandidates = inputs.fxAnchors?.length ? inputs.fxAnchors : inputs.fxAnchor ? [inputs.fxAnchor] : [];
  const anchorAt = (target: number) => anchorCandidates.find(item =>
    goodQuote(item, now) && item.targetAt === target && item.at === target - MINUTE) ?? null;
  const fxAnchor = anchorAt(anchorTargetAt);
  if (estimateFxStatus === "unavailable") issues.push("fx-unavailable");
  else if (estimateFxStatus === "stale") issues.push("fx-stale");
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
      const fridayToMonday = nav?.date === dateOf(anchorTargetAt) &&
        new Date(anchorTargetAt).getUTCDay() === 5 &&
        sessionDate === dateOf(anchorTargetAt + 3 * DAY);
      // Do not reapply the A-share session already reflected in the NAV's own day.
      // With only one daily return, longer gaps are not comparable except
      // Friday to Monday, where the intervening dates are both weekend days.
      // The actual NAV date governs this, so a fallback NAV keeps working: its
      // session is "already included" and the following session is applied.
      if (sessionDate === (nav?.date ?? expectedNavDate) && index.status === "closed") appliedIndexPct = 0;
      if ((sessionDate === nextDate || fridayToMonday) && index.status !== "stale") appliedIndexPct = dailyChangePct;
    }
  }
  if (!index) issues.push("index-unavailable");
  else if (index.status === "stale") issues.push("index-stale");
  else if (appliedIndexPct === null) issues.push("index-date-mismatch");

  const indexFactor = index && appliedIndexPct !== null
    ? (appliedIndexPct === 0 ? 1 : index.price / index.previousClose)
    : null;
  const estimateValue = issues.length === 0 && nav && fxFactor !== null && indexFactor !== null
    ? stablePrice(nav.nav * fxFactor * indexFactor)
    : null;
  const moneyDjEstimate = { value: estimateValue, nav, anchorTargetAt, navFallback: fallback, issues };
  const estimatedNav = official ? official.nav : estimateValue;

  const usdcUsdt = goodBook(inputs.usdcUsdt, now) ? inputs.usdcUsdt : null;
  // USDCUSDT is USDT per USDC; with USDC = USD, one USDT is worth 1 / mid USD.
  const usdPerUsdt = usdcUsdt && fresh(usdcUsdt, now, BOOK_AGE) ? stablePrice(1 / usdcUsdt.price) : null;
  const spotSource: VenueBook = inputs.rtoken ?? { venue: "bitget", symbol: "RKSTRUSDT", quoteCurrency: "USDT", book: null };

  return {
    asOf: now,
    valuationSource: official ? "kraneshares" : "estimate",
    nav: official ?? nav,
    expectedNavDate,
    anchorTargetAt,
    navFallback: official ? false : fallback,
    fx,
    fxStatus,
    fxAnchor,
    usdcUsdt,
    usdPerUsdt,
    fxChangePct,
    fxFactor,
    index,
    appliedIndexPct,
    estimatedNav,
    moneyDjEstimate,
    issues: official ? [] : issues,
    spot: comparison(spotSource, usdPerUsdt, estimatedNav, now),
    spotLast: compareLastPrice(inputs.rtokenLast, spotSource.quoteCurrency, usdPerUsdt, estimatedNav, now),
    perps: inputs.perps.map(source => comparison(source, usdPerUsdt, estimatedNav, now)),
  };
}
