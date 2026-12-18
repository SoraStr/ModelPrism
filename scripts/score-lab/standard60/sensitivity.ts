import assert from "node:assert/strict";
import type { Result, Window } from "../round12/collect.js";

type Score = (s: Result) => number;
const metrics = ["same90", "open90", "open95", "fullAbove90"] as const;
type Metric = (typeof metrics)[number];

function outcomes(rows: Window[], score: Score): Record<Metric, number> {
  let same90 = 0,
    open90 = 0,
    open95 = 0,
    fullAbove90 = 0;
  for (const w of rows) {
    const same = score(w.same!);
    same90 += Number(same >= 90);
    for (const c of w.candidates) {
      const open = score(c.open),
        full = score(c.full!);
      open90 += Number(open >= 90);
      open95 += Number(open >= 95);
      fullAbove90 += Number(full >= 90 && full > same);
    }
  }
  return { same90, open90, open95, fullAbove90 };
}

// Both complementary halves travel together. This reports sensitivity to
// split choice on the recorded answers, never population confidence bounds.
export function pairedSensitivity(
  rows: Window[],
  study: string,
  method: string,
  prev: Score,
  next: Score,
) {
  const grouped = new Map<string, Window[]>();
  for (const w of rows) {
    const seed = w.fold.split("-")[0];
    if (!grouped.has(seed)) grouped.set(seed, []);
    grouped.get(seed)!.push(w);
  }
  const targets = [...grouped.values()].map((batch) => {
    assert.equal(new Set(batch.map((w) => w.fold)).size, 2);
    return [outcomes(batch, prev), outcomes(batch, next)];
  });
  return metrics.map((metric) => {
    const diffs = targets.map(([a, b]) => b[metric] - a[metric]);
    let state = 0x6d2b79f5;
    const draws = Array.from({ length: 5000 }, () => {
      let sum = 0;
      for (let j = 0; j < diffs.length; j++) {
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        sum += diffs[Math.floor(((state >>> 0) / 4294967296) * diffs.length)];
      }
      return sum;
    }).sort((a, b) => a - b);
    const total = diffs.reduce((x, y) => x + y, 0);
    return {
      study,
      method,
      metric,
      seedPairs: diffs.length,
      total,
      seedLower: diffs.filter((d) => d < 0).length,
      seedEqual: diffs.filter((d) => d === 0).length,
      seedHigher: diffs.filter((d) => d > 0).length,
      omitOneMin: total - Math.max(...diffs),
      omitOneMax: total - Math.min(...diffs),
      splitP05: draws[249],
      splitP95: draws[4749],
    };
  });
}
