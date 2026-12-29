import type { TapeAverage, TapePoint } from "./omni-tape-types";

// https://docs.variational.io/omni/trading/swaps#instrument-reference
// DXI is a futures index, not a spot FX pair. Don't guess for new listings.
const wednesday = new Set(["XAU", "XAG", "XPT", "XPD", "EURUSD", "GBPUSD"]);
const friday = new Set([
  "USOIL", "UKOIL", "COPP", "COCOA", "GASOL", "HOIL", "NTGAS",
  "US100", "US500", "US400", "US2K", "US30", "USFNG", "TWI", "CNA50", "VXI", "DXI",
]);

export function getSwapSchedule(symbol: string): "周三" | "周五" | null {
  const ticker = symbol.toUpperCase().replace(/-SWAP$/, "");
  return wednesday.has(ticker) ? "周三" : friday.has(ticker) ? "周五" : null;
}

const ny = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", year: "numeric", month: "numeric", day: "numeric",
  hourCycle: "h23", hour: "numeric",
});
const DAY = 86_400_000;
// 30 value dates, plus a weekend, two prior business days and the NY cutoff.
const LOOKBACK = 37;

// Integer local calendar dates, not elapsed 24h periods across DST changes.
function localDate(ms: number) {
  const parts = Object.fromEntries(ny.formatToParts(ms).map(p => [p.type, Number(p.value)]));
  return { day: Date.UTC(parts.year, parts.month - 1, parts.day) / DAY, hour: parts.hour };
}

const weekday = (day: number) => new Date(day * DAY).getUTCDay();
function weekdayOnOrBefore(day: number) {
  const dow = weekday(day);
  return day - (dow === 0 ? 2 : dow === 6 ? 1 : 0);
}
const previousWeekday = (day: number) => weekdayOnOrBefore(day - 1);

export function swapPaymentLabel(symbol: string, paymentTime: number | null | undefined): string | null {
  const schedule = getSwapSchedule(symbol);
  if (!schedule || !paymentTime || paymentTime < 0 || !Number.isFinite(new Date(paymentTime).getTime())) return null;
  return weekday(localDate(paymentTime).day) === (schedule === "周三" ? 3 : 5) ? "预计 3 天" : null;
}

/** Attribute the published annual forecast once across its estimated value dates.
 * For T+2, Wednesday funds Fri–Sun, Thursday funds Monday, Friday funds Tuesday.
 * A missing publication isn't proof of a holiday or of a longer payment.
 */
export function swapCalendarAverages(
  symbol: string, now: number, events: ReadonlyMap<number, { forecast?: TapePoint }>,
) {
  const schedule = getSwapSchedule(symbol);
  const today = localDate(now);
  const end = today.day - (today.hour < 17 ? 1 : 0);
  const payments = new Map<number, { time: number; forecast?: TapePoint }>();
  const uncertain = new Set<number>();
  for (const [time, event] of events) {
    if (time < now - LOOKBACK * DAY || time > now) continue;
    const { day } = localDate(time);
    if (payments.has(day) || weekdayOnOrBefore(day) !== day) uncertain.add(day);
    payments.set(day, { time, forecast: event.forecast });
  }

  // An unexplained weekday gap may also affect the preceding payment. Exclude
  // both instead of automatically assigning a missing day's cost to its neighbor.
  const lastDay = weekdayOnOrBefore(end);
  for (let day = lastDay; day > end - LOOKBACK; day = previousWeekday(day)) {
    if (!payments.has(day)) {
      uncertain.add(day);
      uncertain.add(previousWeekday(day));
    }
  }

  function average(expected: number): TapeAverage {
    let count = 0, long = 0, short = 0;
    let calendarUncertain = !schedule;
    for (let day = end; schedule && day > end - expected; day--) {
      const valueDate = weekdayOnOrBefore(day);
      const tPlusTwo = schedule === "周三";
      const payment = tPlusTwo ? previousWeekday(previousWeekday(valueDate)) : valueDate;
      if (uncertain.has(payment) || (tPlusTwo && (!payments.has(valueDate) || !payments.has(previousWeekday(valueDate))))) {
        calendarUncertain = true;
        continue;
      }
      const p = payments.get(payment)?.forecast;
      if (p?.funding == null || p.fundingShort == null) continue;
      const days = weekday(valueDate) === 5 ? 3 : 1;
      long += p.funding / days;
      short += p.fundingShort / days;
      count++;
    }
    const enough = count >= expected * 0.8 && Number.isFinite(long) && Number.isFinite(short);
    return { count, expected, rate: enough ? long / count : null, shortRate: enough ? short / count : null,
      ...(calendarUncertain ? { calendarUncertain: true } : {}) };
  }

  return {
    lastSwapPaymentTime: uncertain.has(lastDay) ? undefined : payments.get(lastDay)?.time,
    averages: { 2: average(2), 7: average(7), 30: average(30) },
  };
}
