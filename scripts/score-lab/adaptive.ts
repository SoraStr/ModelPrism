import assert from "node:assert/strict";
import { ENERGY_DELTA0, type CellSummary } from "../../src/core/index.js";
import type { Pair } from "./features.js";
import { score, type Policy } from "./scoring.js";

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

// Each cell gets one vote regardless of the number of observed pairs.
// The statistic is bounded and depends only on the reference, never on the query.
export function spread(cells: Record<string, CellSummary>) {
  const values: number[] = [];
  for (const { rgb_arr: points } of Object.values(cells)) {
    if (points.length < 2) continue;
    let sum = 0;
    for (const [i, a] of points.entries()) {
      for (let j = 0; j < i; j++) {
        const b = points[j];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        sum += d / (d + ENERGY_DELTA0);
      }
    }
    values.push((sum * 2) / (points.length * (points.length - 1)));
  }
  return values.length ? mean(values) : null;
}

export interface Trend {
  center: number;
  baseline: number;
  slope: number;
}

export function expected(fit: Trend, x: number) {
  return fit.baseline + fit.slope * (x - fit.center);
}

export function learnSpread(pairs: Pair[], refs: Map<string, number>) {
  const positives = (split: "fit" | "cal") =>
    pairs
      .filter((p) => p.split === split && p.source === p.claim)
      .map((p) => {
        const x = refs.get(p.claim);
        assert(x != null && Number.isFinite(x));
        return { x, y: p.raw };
      });
  const fit = positives("fit"),
    cal = positives("cal");
  assert(fit.length > 0 && cal.length > 0);
  const center = mean(fit.map((r) => r.x)),
    baseline = mean(fit.map((r) => r.y));
  const variance = mean(fit.map((r) => (r.x - center) ** 2));
  const slope =
    variance < 1e-12
      ? 0
      : Math.min(0, mean(fit.map((r) => (r.x - center) * (r.y - baseline))) / variance);
  const search = [0, 0.25, 0.5, 0.75, 1].map((scale) => {
    const trend = { center, baseline, slope: slope * scale };
    const mse = mean(cal.map((r) => (expected(trend, r.x) - r.y) ** 2));
    return { scale, mse };
  });
  const best = search.reduce((a, b) => (a.mse <= b.mse ? a : b));
  return { center, baseline, slope: slope * best.scale, search, scale: best.scale };
}

export function normalize(raw: number, x: number | null, fit: Trend) {
  if (x == null) return raw;
  const delta = Math.min(5, Math.max(-5, fit.baseline - expected(fit, x)));
  return Math.round(raw + delta * Math.min(1, raw / 10, (100 - raw) / 10));
}

export interface Candidate {
  id: string;
  raw: number;
  spread: number;
  background: number;
}

export function compareScores(
  batch: Candidate[],
  source: string,
  fit: Trend,
  policy: Policy,
  panelMean: number,
) {
  const variants = batch.map((r) => {
    const adjusted = normalize(r.raw, r.spread, fit);
    const discount = Math.max(-5, Math.min(5, (r.background - panelMean) / 2));
    const apply = (v: number) => Math.round(v - discount * Math.min(1, v / 10, (100 - v) / 10));
    return [r.raw, adjusted, apply(r.raw), apply(adjusted)];
  });
  return batch.map(({ id, raw }, i) => {
    const full = [0, 0, 0, 0],
      open = [0, 0, 0, 0];
    for (const [j, other] of batch.entries()) {
      if (j === i) continue;
      variants[j].forEach((v, k) => {
        full[k] = Math.max(full[k], v);
        if (other.id !== source) open[k] = Math.max(open[k], v);
      });
    }
    const calculate = (rivals: number[]) => {
      const [limited, adaptive, panel, combined] = variants[i].map(
        (v, k) => score(v, rivals[k], policy).limited,
      );
      return {
        raw,
        normalized: variants[i][1],
        limited,
        adaptive,
        panel,
        combined,
        conservative: Math.min(limited, combined),
      };
    };
    return { id, full: calculate(full), open: calculate(open) };
  });
}
