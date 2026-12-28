import type { TapePoint } from "@/lib/adapters/omni-tape-types";

export type HistoryValue = [number, number | null];
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Older endpoint governs boundary intervals, where the coarser cadence is expected. */
export function gapThreshold(olderTime: number, clock: number): number {
  const age = clock - olderTime;
  return 1.8 * (age <= 7 * DAY ? 15 * MINUTE : age <= 30 * DAY ? 60 * MINUTE : 4 * 60 * MINUTE);
}

/** Use Tape's age-dependent retention cadence and preserve missing observations. */
export function historyValues(points: TapePoint[], getValue: (point: TapePoint) => number | null, clock?: number): HistoryValue[] {
  const result: HistoryValue[] = [];
  let previous: number | undefined;
  const sorted = [...points].filter((p) => Number.isFinite(p.time)).sort((a, b) => a.time - b.time);
  const reference = clock ?? sorted[sorted.length - 1]?.time ?? 0;
  for (const point of sorted) {
    if (previous !== undefined && point.time - previous > gapThreshold(previous, reference)) result.push([previous + 1, null]);
    const value = getValue(point);
    result.push([point.time, value !== null && Number.isFinite(value) ? value : null]);
    previous = point.time;
  }
  return result;
}

/** Comparison is sampled only where both contracts have the exact same timestamp. */
export function compareMarks(points: TapePoint[], comparison: TapePoint[], clock?: number): { difference: HistoryValue[]; ratio: HistoryValue[] } {
  const other = new Map(comparison.map((p) => [p.time, p.mark]));
  return {
    difference: historyValues(points, (p) => {
      const value = other.get(p.time);
      return p.mark != null && value != null ? p.mark - value : null;
    }, clock),
    ratio: historyValues(points, (p) => {
      const value = other.get(p.time);
      return p.mark != null && value != null && value !== 0 ? p.mark / value : null;
    }, clock),
  };
}
