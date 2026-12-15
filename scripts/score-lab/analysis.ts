import assert from "node:assert/strict";
import { compareScores, expected, type Trend } from "./adaptive.js";
import type { Policy } from "./scoring.js";
import type { Trial } from "./partition.js";

export function atCoverage(positive: number[], target: number) {
  assert(target > 0 && Number.isInteger(target) && target <= positive.length);
  const cut = [...positive].sort((a, b) => b - a)[target - 1];
  const above = positive.filter((x) => x > cut).length;
  const fraction = (target - above) / positive.filter((x) => x === cut).length;
  const count = (scores: number[]) =>
    scores.filter((s) => s > cut).length + fraction * scores.filter((s) => s === cut).length;
  return { cut, fraction, count };
}

export function analyze(
  trials: Trial[],
  target: number,
  trend: Trend,
  policy: Policy,
  panelMean: number,
) {
  const scored = trials.flatMap(({ source, candidates }) =>
    compareScores(candidates, source, trend, policy, panelMean).map((r) => ({ ...r, source })),
  );
  const same = scored.filter((r) => r.id === r.source);
  const wrong = scored.filter((r) => r.id !== r.source);
  assert.equal(same.length, trials.length);
  const high = (a: number[], k: number) => a.filter((x) => x >= k).length;
  const metrics = (
    ["raw", "normalized", "limited", "adaptive", "panel", "combined", "conservative"] as const
  ).map((method) => {
    const pos = same.map((r) => r.full[method]);
    const neg = wrong.map((r) => r.full[method]);
    const open = wrong.map((r) => r.open[method]);
    const { cut, fraction, count } = atCoverage(pos, target);
    const sourcesOver90 = new Set(wrong.filter((r) => r.open[method] >= 90).map((r) => r.source))
      .size;
    return {
      method,
      positive: pos.length,
      negative: neg.length,
      under60: pos.length - high(pos, 60),
      same80: high(pos, 80),
      same90: high(pos, 90),
      wrong80: high(neg, 80),
      wrong90: high(neg, 90),
      open80: high(open, 80),
      open90: high(open, 90),
      sourcesOver90,
      target,
      cut,
      fraction,
      matchedWrong: count(neg),
      matchedOpen: count(open),
    };
  });
  const diagnostics = trials.map(({ source, candidates }) => {
    const self = candidates.find((c) => c.id === source)!;
    const pred = expected(trend, self.spread);
    return {
      source,
      spread: self.spread,
      actual: self.raw,
      pred,
      pooledError: (self.raw - trend.baseline) ** 2,
      adaptiveError: (self.raw - pred) ** 2,
    };
  });
  return { metrics, diagnostics, scored };
}

export interface Fold {
  study: string;
  budget: number;
  fold: string;
  trials: Trial[];
}

const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const round = (v: number) => Number(v.toFixed(4));

export function summarize(folds: Fold[], trend: Trend, policy: Policy, panelMean: number) {
  const results = folds.map(({ study, budget, fold, trials }) => {
    const target = study === "S1" ? 11 : budget === 30 ? 55 : 58;
    const { metrics, diagnostics, scored } = analyze(trials, target, trend, policy, panelMean);
    // Every false alternative at or above 90 in any method is auditable.
    const high = scored.filter(
      (r) => r.id !== r.source && Math.max(...Object.values(r.open)) >= 90,
    );
    return { study, budget, fold, metrics, diagnostics, high };
  });
  const averages = [];
  for (const study of ["S6a", "S1"])
    for (const budget of [30, 60]) {
      const group = results.filter((r) => r.study === study && r.budget === budget);
      const errors = group.flatMap((r) => r.diagnostics);
      const pooledRMSE = round(Math.sqrt(avg(errors.map((r) => r.pooledError))));
      const adaptiveRMSE = round(Math.sqrt(avg(errors.map((r) => r.adaptiveError))));
      for (const { method, positive, negative, target } of group[0].metrics) {
        const rows = group.map((r) => r.metrics.find((m) => m.method === method)!);
        const mean = (key: Exclude<keyof (typeof rows)[number], "method">) =>
          round(avg(rows.map((r) => r[key])));
        const delta = rows.map(
          (r, i) =>
            r.matchedOpen - group[i].metrics.find((m) => m.method === "limited")!.matchedOpen,
        );
        averages.push({
          study,
          budget,
          method,
          folds: group.length,
          positive,
          negative,
          pooledRMSE,
          adaptiveRMSE,
          under60: mean("under60"),
          same80: mean("same80"),
          same90: mean("same90"),
          wrong80: mean("wrong80"),
          wrong90: mean("wrong90"),
          open80: mean("open80"),
          open90: mean("open90"),
          sourcesOver90: mean("sourcesOver90"),
          target,
          matchedWrong: mean("matchedWrong"),
          matchedOpen: mean("matchedOpen"),
          better: delta.filter((x) => x < -1e-9).length,
          worse: delta.filter((x) => x > 1e-9).length,
        });
      }
    }
  return { averages, results };
}
