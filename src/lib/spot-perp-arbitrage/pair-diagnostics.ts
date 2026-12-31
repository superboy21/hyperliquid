import { adjacentPairReturns, estimateSimpleReturnRegression, type PairReturnRow } from "./pair-risk";
import { estimatePairModel, normalizeAlignedPairCloses, normalizeTimedCloses, type AlignedPairClose, type TimedClose } from "./pair-statistics";
import type { PairBetaSourceMode } from "./pair-beta-selection";

export interface PairDiagnosticsMetrics {
  hePercent: number | null;
  driftPercent: number | null;
  annualDriftPercent: number | null;
  es95Percent: number | null;
  tailCount: number;
  oosHePercent: number | null;
  oosBeta: number | null;
  trainCount: number;
  validationCount: number;
  rollingR2: number | null;
  rollingBeta: number | null;
  betaShiftPercent: number | null;
  tailHePercent: number | null;
  btcCount: number;
  btcTailCount: number;
  returnCount: number;
}

const DAY = 86_400_000;
const finite = (value: number): number | null => Number.isFinite(value) ? value : null;
const positive = (value: number | null): number | null => value !== null && Number.isFinite(value) && value > 0 ? value : null;

function hedgeEfficiency(rows: readonly PairReturnRow[], beta: number | null): number | null {
  if (beta === null || rows.length < 2) return null;
  if (rows.every((row) => row.first === rows[0].first)) return null;
  const firstMean = rows.reduce((sum, row) => sum + row.first, 0) / rows.length;
  const netMean = rows.reduce((sum, row) => sum + row.first - beta * row.second, 0) / rows.length;
  const firstVariance = rows.reduce((sum, row) => sum + (row.first - firstMean) ** 2, 0);
  const netVariance = rows.reduce((sum, row) => sum + (row.first - beta * row.second - netMean) ** 2, 0);
  if (!(firstVariance > 0) || !Number.isFinite(firstVariance)) return null;
  return finite(100 * (1 - netVariance / firstVariance));
}

function logBeta(points: readonly AlignedPairClose[]): number | null {
  if (points.length === 0 || points.every((point) => point.secondClose === points[0].secondClose)) return null;
  const fit = estimatePairModel(points, { mode: "ols" }).value;
  return fit ? finite(fit.beta) : null;
}

/** Diagnostics from an already completed fit window; returns never bridge gaps. */
export function estimatePairDiagnostics(
  points: readonly AlignedPairClose[],
  intervalMs: number,
  beta: number | null,
  mode: PairBetaSourceMode,
  btcCloses?: readonly TimedClose[],
): PairDiagnosticsMetrics {
  const cleaned = normalizeAlignedPairCloses(points);
  const validInterval = Number.isFinite(intervalMs) && intervalMs > 0;
  const appliedBeta = positive(beta);
  const rows = adjacentPairReturns(cleaned, intervalMs)
    .filter((row) => Number.isFinite(row.first) && Number.isFinite(row.second));
  const net = appliedBeta === null ? [] : rows.map((row) => row.first - appliedBeta * row.second);
  const validNet = net.every(Number.isFinite);
  const driftPercent = net.length >= 30 && validNet
    ? finite(100 * (net.reduce((sum, value) => sum + value, 0) / net.length)) : null;
  const annualDriftPercent = driftPercent === null ? null : finite(driftPercent * (365 * DAY / intervalMs));
  const tailCount = intervalMs === DAY && net.length >= 100 && validNet ? Math.ceil(net.length * 0.05) : 0;
  const es95Percent = tailCount ? finite(Math.max(0, -net.slice().sort((a, b) => a - b).slice(0, tailCount).reduce((sum, value) => sum + value, 0) / tailCount) * 100) : null;

  const trainCount = Math.floor(cleaned.length * 0.7);
  const train = cleaned.slice(0, trainCount);
  const trainReturns = rows.filter((row) => row.index < trainCount);
  const validation = rows.filter((row) => row.index >= trainCount);
  let oosBeta: number | null = null;
  if (trainReturns.length >= 30 && validation.length >= 20) {
    if (mode === "one") oosBeta = 1;
    else if (mode === "custom") oosBeta = appliedBeta;
    else if (mode === "auto") oosBeta = positive(logBeta(train));
    else {
      oosBeta = positive(estimateSimpleReturnRegression(train, intervalMs).value?.beta ?? null);
    }
  }

  let runStart = cleaned.length - 1;
  while (validInterval && runStart > 0 && cleaned[runStart].closeTime - cleaned[runStart - 1].closeTime === intervalMs) runStart -= 1;
  const run = cleaned.slice(Math.max(runStart, 0));
  const rollingBeta = run.length >= 60 ? logBeta(run.slice(-60)) : null;
  const fullBeta = logBeta(cleaned);
  const betaShiftPercent = rollingBeta !== null && fullBeta !== null && fullBeta !== 0
    ? finite(100 * (rollingBeta - fullBeta) / Math.abs(fullBeta)) : null;
  const rollingRegression = run.length >= 61 ? estimateSimpleReturnRegression(run.slice(-61), intervalMs).value : null;
  const rollingR2 = rollingRegression?.returnCount === 60 && rollingRegression.rSquared !== null
    ? finite(rollingRegression.rSquared) : null;

  const btc = new Map(normalizeTimedCloses(btcCloses ?? []).map((point) => [point.closeTime, point.close]));
  const matched = rows.flatMap((row) => {
    const start = btc.get(row.start);
    const end = btc.get(row.end);
    if (start === undefined || end === undefined) return [];
    const btcReturn = end / start - 1;
    return Number.isFinite(btcReturn) ? [{ row, btcReturn }] : [];
  });
  const btcTailCount = Math.ceil(matched.length * 0.1);
  const btcTail = matched.slice().sort((a, b) => a.btcReturn - b.btcReturn).slice(0, btcTailCount).map(({ row }) => row);
  return {
    hePercent: rows.length >= 30 ? hedgeEfficiency(rows, appliedBeta) : null,
    driftPercent, annualDriftPercent, es95Percent, tailCount,
    oosHePercent: hedgeEfficiency(validation, oosBeta), oosBeta, trainCount, validationCount: validation.length,
    rollingR2, rollingBeta, betaShiftPercent,
    tailHePercent: btcTailCount >= 10 ? hedgeEfficiency(btcTail, appliedBeta) : null,
    btcCount: matched.length, btcTailCount, returnCount: rows.length,
  };
}
