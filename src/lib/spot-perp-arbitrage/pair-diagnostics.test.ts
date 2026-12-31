import { describe, expect, test } from "bun:test";
import { estimatePairDiagnostics } from "./pair-diagnostics";
import { estimateSimpleReturnRegression } from "./pair-risk";
import type { AlignedPairClose, TimedClose } from "./pair-statistics";

const DAY = 86_400_000;
function series(count: number): { points: AlignedPairClose[]; btc: TimedClose[] } {
  let first = 100;
  let second = 100;
  let bitcoin = 100;
  const points: AlignedPairClose[] = [];
  const btc: TimedClose[] = [];
  for (let i = 0; i < count; i += 1) {
    const r = (i % 7 - 3) * 0.002;
    first *= 1 + 2 * r + 0.001;
    second *= 1 + r;
    bitcoin *= 1 + (i % 11 - 5) * 0.003;
    points.push({ closeTime: i * DAY, firstClose: first, secondClose: second });
    btc.push({ closeTime: i * DAY, close: bitcoin });
  }
  return { points, btc };
}

describe("pair diagnostics", () => {
  test("computes fixed hedge, drift, ES and matched BTC tails", () => {
    const { points, btc } = series(121);
    const result = estimatePairDiagnostics(points, DAY, 2, "custom", btc);
    expect(result.returnCount).toBe(120);
    expect(result.hePercent).toBeCloseTo(100, 9);
    expect(result.driftPercent).toBeCloseTo(0.1, 9);
    expect(result.annualDriftPercent).toBeCloseTo(36.5, 8);
    expect(result.es95Percent).toBe(0);
    expect(result.tailCount).toBe(6);
    expect(result.btcCount).toBe(120);
    expect(result.btcTailCount).toBe(12);
    expect(result.tailHePercent).toBeCloseTo(100, 9);
    expect(result.rollingR2).toBeCloseTo(1, 9);
    expect(result.rollingBeta).not.toBeNull();
    expect(result.oosBeta).toBe(2);
    expect(result.validationCount).toBe(37);
  });

  test("ES averages worst losses and HE can be negative", () => {
    const points: AlignedPairClose[] = [{ closeTime: 0, firstClose: 100, secondClose: 100 }];
    for (let i = 1; i <= 100; i += 1) {
      const previous = points[i - 1];
      points.push({ closeTime: i * DAY, firstClose: previous.firstClose * (i <= 5 ? 0.98 : 1.01),
        secondClose: previous.secondClose * (i % 2 ? 1.1 : 0.9) });
    }
    const result = estimatePairDiagnostics(points, DAY, 1, "one");
    const losses = points.slice(1).map((p, i) => p.firstClose / points[i].firstClose - p.secondClose / points[i].secondClose).sort((a, b) => a - b);
    expect(result.es95Percent).toBeCloseTo(-100 * losses.slice(0, 5).reduce((a, b) => a + b, 0) / 5, 9);
    expect(result.hePercent!).toBeLessThan(0);
    expect(estimatePairDiagnostics(points, DAY / 2, 1, "one").es95Percent).toBeNull();
  });

  test("normalizes, skips gaps and resets rolling windows at end", () => {
    const { points, btc } = series(121);
    const incomplete = points.filter((_, i) => i !== 100);
    const result = estimatePairDiagnostics([...incomplete, incomplete[0]], DAY, 2, "custom", btc);
    expect(result.returnCount).toBe(118);
    expect(result.btcCount).toBe(118);
    expect(result.rollingBeta).toBeNull();
    expect(result.rollingR2).toBeNull();
    expect(estimatePairDiagnostics(points, 0, 2, "custom").returnCount).toBe(0);
  });

  test("handles degenerate prices and insufficient samples without fabricated metrics", () => {
    const constant = Array.from({ length: 121 }, (_, i) => ({ closeTime: i * DAY, firstClose: 10, secondClose: 20 }));
    const result = estimatePairDiagnostics(constant, DAY, null, "auto");
    expect(result.hePercent).toBeNull();
    expect(result.driftPercent).toBeNull();
    expect(result.oosBeta).toBeNull();
    expect(result.rollingR2).toBeNull();
    expect(result.rollingBeta).toBeNull();
    expect(result.btcTailCount).toBe(0);
    expect(estimatePairDiagnostics(series(30).points, DAY, 1, "one").hePercent).toBeNull();
  });

  test("training beta is unaffected by holdout prices for fitted modes", () => {
    const { points } = series(121);
    const altered = points.map((point, i) => i >= 84 ? { ...point, firstClose: point.firstClose * (1 + (i - 83) * 0.05) } : point);
    for (const mode of ["auto", "min-variance"] as const) {
      const before = estimatePairDiagnostics(points, DAY, 1, mode);
      const after = estimatePairDiagnostics(altered, DAY, 1, mode);
      expect(before.oosBeta).not.toBeNull();
      expect(after.oosBeta).toBeCloseTo(before.oosBeta!, 12);
      expect(after.oosHePercent).not.toBeCloseTo(before.oosHePercent!, 3);
    }
  });

  test("minimum variance hedge efficiency equals simple return regression R squared", () => {
    const { points } = series(121);
    const varied = points.map((point, i) => ({ ...point, firstClose: point.firstClose * (1 + 0.002 * Math.sin(i)) }));
    const fit = estimateSimpleReturnRegression(varied, DAY).value!;
    const result = estimatePairDiagnostics(varied, DAY, fit.beta, "min-variance");
    expect(fit.beta).toBeGreaterThan(0);
    expect(fit.rSquared).not.toBeNull();
    expect(result.hePercent).toBeCloseTo(100 * fit.rSquared!, 9);
  });

  test("BTC stress hedge efficiency can be negative while overall efficiency is positive", () => {
    const points: AlignedPairClose[] = [{ closeTime: 0, firstClose: 100, secondClose: 100 }];
    const btc: TimedClose[] = [{ closeTime: 0, close: 100 }];
    for (let i = 1; i <= 100; i += 1) {
      const sign = i % 2 ? 1 : -1;
      const stress = i <= 10;
      points.push({
        closeTime: i * DAY,
        firstClose: points[i - 1].firstClose * (1 + sign * 0.01),
        secondClose: points[i - 1].secondClose * (1 + sign * (stress ? -0.02 : 0.01)),
      });
      btc.push({ closeTime: i * DAY, close: btc[i - 1].close * (stress ? 0.97 : 1.001) });
    }
    const result = estimatePairDiagnostics(points, DAY, 1, "one", btc);
    expect(result.hePercent).toBeCloseTo(10, 8);
    expect(result.tailHePercent).toBeCloseTo(-800, 8);
    expect(result.btcTailCount).toBe(10);
  });

  test("beta shift compares latest 60 prices with the full log OLS fit", () => {
    const points = Array.from({ length: 120 }, (_, i) => {
      const x = i * 0.001;
      const y = i < 60 ? x : 0.06 + 3 * (x - 0.06);
      return { closeTime: i * DAY, firstClose: Math.exp(y), secondClose: Math.exp(x) };
    });
    const meanX = points.reduce((sum, p) => sum + Math.log(p.secondClose), 0) / points.length;
    const meanY = points.reduce((sum, p) => sum + Math.log(p.firstClose), 0) / points.length;
    const fullBeta = points.reduce((sum, p) => sum + (Math.log(p.secondClose) - meanX) * (Math.log(p.firstClose) - meanY), 0)
      / points.reduce((sum, p) => sum + (Math.log(p.secondClose) - meanX) ** 2, 0);
    const result = estimatePairDiagnostics(points, DAY, 1, "one");
    expect(result.rollingBeta).toBeCloseTo(3, 10);
    expect(result.betaShiftPercent).toBeCloseTo(100 * (3 - fullBeta) / Math.abs(fullBeta), 9);
  });

  test("non-daily intervals retain HE and per-candle drift with simple annualization", () => {
    const hour = DAY / 24;
    const points = series(121).points.map((point, i) => ({ ...point, closeTime: i * hour }));
    const result = estimatePairDiagnostics(points, hour, 2, "custom");
    expect(result.hePercent).toBeCloseTo(100, 9);
    expect(result.driftPercent).toBeCloseTo(0.1, 9);
    expect(result.annualDriftPercent).toBeCloseTo(876, 8);
    expect(result.es95Percent).toBeNull();
  });
});
