import assert from "node:assert/strict";
import {
  computeCellDistance,
  distanceToCompositeColorScore,
  groupSamplesByCell,
  type ProbeSample,
  type ThresholdsData,
} from "../../../src/core/index.js";
import { reasoning } from "./integrity.js";

export const aggregators = ["mean", "trim", "median", "huber"] as const;
export type Aggregator = (typeof aggregators)[number];
export const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
function medianSorted(xs: number[]) {
  const i = Math.floor(xs.length / 2);
  return xs.length % 2 ? xs[i] : (xs[i - 1] + xs[i]) / 2;
}
export function aggregate(xs: number[]) {
  assert(xs.length);
  const sorted = [...xs].sort((a, b) => a - b);
  const median = medianSorted(sorted),
    drop = Math.floor(xs.length / 10);
  // A floor is needed when the U statistic clips half the cells to zero.
  const delta =
    1.345 *
    Math.max(
      0.02,
      1.4826 * medianSorted(xs.map((x) => Math.abs(x - median)).sort((a, b) => a - b)),
    );
  let lo = sorted[0],
    hi = sorted.at(-1)!;
  for (let i = 0; i < 24 && hi - lo > 1e-9; i++) {
    const mid = (lo + hi) / 2;
    const gradient = xs.reduce((s, v) => s + Math.max(-delta, Math.min(delta, v - mid)), 0);
    if (Math.abs(gradient) < 1e-12) {
      lo = hi = mid;
      break;
    }
    if (gradient > 0) lo = mid;
    else hi = mid;
  }
  return {
    mean: mean(xs),
    trim: mean(sorted.slice(drop, xs.length - drop)),
    median,
    huber: (lo + hi) / 2,
  };
}

type Cells = ReturnType<typeof groupSamplesByCell>;
export function robustScores(
  ref: Cells,
  q: Cells,
  withReason: boolean,
  thresholds: ThresholdsData,
) {
  const keys = Object.keys(q)
    .filter((k) => ref[k])
    .sort();
  const metrics = keys.map((k) =>
    computeCellDistance(ref[k], q[k], { includeReasoningSideChannel: withReason }),
  );
  const usable = metrics.flatMap((m) => (m.u_reg_clipped == null ? [] : [m.u_reg_clipped]));
  assert(keys.length >= 4 && usable.length >= 0.6 * keys.length);
  const u = aggregate(usable),
    h = aggregate(metrics.map((m) => m.hybrid));
  const cut = thresholds.cutoffs.B3v3;
  const result = {} as Record<Aggregator, number>;
  for (const name of aggregators) {
    const a = distanceToCompositeColorScore(u[name], cut.u_reg_clipped.tau_mid);
    const b = distanceToCompositeColorScore(h[name], cut.hybrid.tau_mid);
    result[name] = Math.round(0.7 * a + 0.3 * b);
  }
  return result;
}

export const query = (rows: ProbeSample[]) => ({
  cells: groupSamplesByCell(rows),
  withReason: rows.some(reasoning),
});
