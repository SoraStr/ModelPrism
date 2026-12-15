import assert from "node:assert/strict";
import type { Pair } from "./features.js";
import { score, type Policy } from "./scoring.js";

export function evaluate(rows: Pair[], policy: Policy) {
  const results = [];
  for (const split of ["quick", "standard"] as const) {
    const pairs = rows.filter((r) => r.split === split);
    const scored = pairs.map((r) => ({
      same: r.source === r.claim,
      hard: r.hard,
      full: { current: r.old, ...score(r.raw, r.rival, policy) },
      open: { current: r.absent, ...score(r.raw, r.absentRival, policy) },
    }));
    const same = scored.filter((r) => r.same);
    const wrong = scored.filter((r) => !r.same);
    const nearest = wrong.filter((r) => r.hard);
    assert(same.length > 0 && nearest.length === same.length);
    assert(wrong.every((r) => r.open.current != null));
    for (const method of ["current", "raw", "fitted", "anchored", "guarded", "limited"] as const) {
      const high = (group: typeof same, threshold: number, open = false) =>
        group.filter((r) => (open ? r.open[method]! : r.full[method]) >= threshold).length;
      const meanError = (group: typeof same) =>
        group.reduce((s, r) => s + (r.full[method] / 100 - Number(r.same)) ** 2, 0) / group.length;
      // Descriptive comparison only. Match at least the current number of
      // same-label scores >=80 and keep ties together, even if that overshoots.
      const target = same.filter((r) => r.full.current >= 80).length;
      const matchedCut = same.map((r) => r.full[method]).sort((a, b) => b - a)[target - 1] ?? 101;
      results.push({
        split,
        method,
        same: same.length,
        wrong: wrong.length,
        nearest: nearest.length,
        sameUnder60: same.length - high(same, 60),
        same80: high(same, 80),
        same90: high(same, 90),
        wrong80: high(wrong, 80),
        wrong90: high(wrong, 90),
        nearest90: high(nearest, 90),
        open80: high(wrong, 80, true),
        open90: high(wrong, 90, true),
        openNearest90: high(nearest, 90, true),
        maxIncrease: Math.max(...wrong.map((r) => r.open[method]! - r.full[method])),
        matchedCut,
        matchedSame: high(same, matchedCut),
        matchedWrong: high(wrong, matchedCut),
        matchedOpen: high(wrong, matchedCut, true),
        balancedMSE: +((meanError(same) + meanError(nearest)) / 2).toFixed(5),
      });
    }
  }
  return results;
}
