import { calculateSearchHistoricalVolatility } from "../search";
import type { TapeAverage, TapeHistory, TapePoint } from "./omni-tape-types";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const LEAD = 15 * 60_000;
const finite = (n: number | null): n is number => n !== null && Number.isFinite(n);

/**
 * Forecasts are estimates, not settlements. Perp cadence is inferred only when
 * the next payment was published no later than 15 minutes after the previous
 * payment and the gap is a standard 1/2/4/8 hours; otherwise the official
 * interval is used (including at the window edges and gaps).
 * Swap expected counts use published events only, with a span gate to avoid
 * treating a short capture as a complete window.
 */
export function analyzeTapeHistory(
  points: TapePoint[], symbol: string, intervalSeconds: number, now = Date.now(),
): TapeHistory {
  if (!Array.isArray(points) || !symbol?.trim() || !Number.isFinite(now)) {
    throw new Error("Invalid tape history input");
  }
  const usable = points.filter((p) => p && Number.isFinite(p.time) && p.time <= now);
  if (!usable.length) throw new Error("Empty tape history");
  const swap = /-SWAP$/i.test(symbol);
  const official = Number.isFinite(intervalSeconds) && intervalSeconds > 0
    && Number.isFinite(intervalSeconds * 1000) ? intervalSeconds * 1000 : null;
  const midnight = Math.floor(now / DAY) * DAY;
  const closes: Array<number | null> = [];
  for (let i = 29; i >= 0; i--) {
    const target = midnight - i * DAY;
    let best: TapePoint | undefined;
    for (const p of usable) {
      if (finite(p.mark) && p.mark > 0 && Math.abs(p.time - target) <= HOUR
        && (!best || Math.abs(p.time - target) < Math.abs(best.time - target))) best = p;
    }
    closes.push(best?.mark ?? null);
  }
  let dailyReturns = 0;
  for (let i = 1; i < closes.length; i++) {
    const a = closes[i - 1], b = closes[i];
    if (a !== null && b !== null && Number.isFinite(b / a - 1)) dailyReturns++;
  }
  const volatility = dailyReturns >= 24
    ? calculateSearchHistoricalVolatility(closes.map((close) => ({ close: close === null ? "NaN" : String(close) })))
    : null;

  // Retain the earliest publication for cadence and latest valid near-payment
  // forecast independently. Invalid newer forecasts do not erase valid ones.
  // The 7D window is (cutoff, now]. Only older Perp payments, which enter
  // the 30D average alone, can use Tape's hourly archive.
  const cutoff = now - 7 * DAY;
  const events = new Map<number, { first: number; forecast?: TapePoint }>();
  for (const p of usable) {
    if (!finite(p.paymentTime) || p.paymentTime <= p.time || p.paymentTime > now) continue;
    const event = events.get(p.paymentTime) ?? { first: p.time };
    event.first = Math.min(event.first, p.time);
    const maxLead = !swap && p.paymentTime <= cutoff ? HOUR : LEAD;
    if (p.paymentTime - p.time <= maxLead && finite(p.funding)
      && (!swap || finite(p.fundingShort))
      && (!event.forecast || p.time >= event.forecast.time)) event.forecast = p;
    events.set(p.paymentTime, event);
  }
  const times = [...events.keys()].sort((a, b) => a - b);
  const cadence = (i: number): number => {
    if (i <= 0) return official!;
    const gap = times[i] - times[i - 1];
    const standard = [1, 2, 4, 8].some((hours) => gap === hours * HOUR);
    return standard && events.get(times[i])!.first <= times[i - 1] + LEAD
      ? gap : Math.min(gap, official!);
  };
  const average = (days: number): TapeAverage => {
    if (!swap && official === null) {
      return { rate: null, shortRate: null, count: 0, expected: 0 };
    }
    const start = now - days * DAY;
    const selected = times.filter((t) => t > start && t <= now);
    let expected: number;
    if (swap) expected = selected.length;
    else {
      // Integrate event density over each observed interval; extrapolate only
      // using the official interval outside observed payment times.
      let density = 0;
      let cursor = start;
      for (let i = 1; i < times.length; i++) {
        const left = Math.max(start, times[i - 1]);
        const right = Math.min(now, times[i]);
        if (right <= left) continue;
        if (left > cursor) density += (left - cursor) / official!;
        density += (right - left) / cadence(i);
        cursor = right;
      }
      if (cursor < now) density += (now - cursor) / official!;
      expected = Math.max(selected.length, Math.ceil(density - 1e-9));
    }
    let count = 0, wideCount = 0, weight = 0, long = 0, short = 0;
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      if (t <= start || t > now) continue;
      const p = events.get(t)!.forecast;
      if (!p) continue;
      const w = swap ? 1 : cadence(i);
      count++;
      if (t - p.time > LEAD) wideCount++;
      weight += w;
      long += p.funding! * w;
      if (swap) short += p.fundingShort! * w;
    }
    const inWindow = usable.filter((p) => p.time >= start && p.time <= now);
    const spanOk = !swap || (selected.length >= 2 && inWindow.length > 0
      && inWindow[0].time <= start + days * DAY * 0.2
      && inWindow[inWindow.length - 1].time >= now - days * DAY * 0.2);
    const enough = expected > 0 && count / expected >= 0.8 && spanOk && weight > 0;
    const rate = long / weight, shortRate = short / weight;
    return {
      count, expected,
      ...(!swap && days === 30 ? { wideCount } : {}),
      rate: enough && Number.isFinite(rate) ? rate : null,
      shortRate: swap && enough && Number.isFinite(shortRate) ? shortRate : null,
    };
  };
  return { points: usable, analyzedAt: now, sampledAt: usable[usable.length - 1].time, volatility, dailyReturns,
    averages: { 2: average(2), 7: average(7), 30: average(30) } };
}
