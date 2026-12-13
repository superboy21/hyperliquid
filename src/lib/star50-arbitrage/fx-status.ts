import type { Quote, QuoteStatus } from "./types";

const MINUTE = 60_000;
const DAY = 86_400_000;
const newYork = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function localTime(time: number) {
  const parts = Object.fromEntries(newYork.formatToParts(time).map(part => [part.type, part.value]));
  const date = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day));
  const millis = ((Number(parts.hour) * 60 + Number(parts.minute)) * 60 + Number(parts.second)) * 1000 +
    ((time % 1000) + 1000) % 1000;
  return { date, weekday: new Date(date).getUTCDay(), millis };
}

/** Friday date for the New York 17:00 weekend, not a holiday calendar. */
export function getWeekendFriday(now: number): string | null {
  if (!Number.isFinite(now)) return null;
  const current = localTime(now);
  const closeTime = 17 * 60 * MINUTE;
  if (!((current.weekday === 5 && current.millis >= closeTime) ||
    current.weekday === 6 || (current.weekday === 0 && current.millis < closeTime))) return null;
  return new Date(current.date - ((current.weekday + 2) % 7) * DAY).toISOString().slice(0, 10);
}

/** New York 17:00 weekend convention, not a complete CNH holiday calendar. */
export function classifyFxQuote(quote: Quote | null, now: number, anchorTargetAt: number): QuoteStatus {
  if (!quote || !Number.isFinite(now) || !Number.isFinite(quote.price) || quote.price <= 0 ||
      !Number.isFinite(quote.at) || quote.at <= 0 || quote.at > now + 15_000) return "unavailable";
  if (!Number.isFinite(anchorTargetAt) || quote.at < anchorTargetAt) return "stale";
  const closeTime = 17 * 60 * MINUTE;
  const friday = getWeekendFriday(now);
  if (friday && quote.at <= now) {
    const observed = localTime(quote.at);
    if (new Date(observed.date).toISOString().slice(0, 10) === friday && observed.millis >= closeTime - 3 * MINUTE &&
        observed.millis <= closeTime) return "closed";
  }
  return now - quote.at <= 3 * MINUTE ? "current" : "stale";
}
