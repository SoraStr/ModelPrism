import assert from "node:assert/strict";
import { identity } from "../round9/panel.js";
import type { Comparison, ReplayWindow } from "./collect.js";

export const sides = ["full", "open"] as const;
export const high = 90;
const rivalCuts = [80, 85, 88, 90];
type Claim = { id: string; value: Comparison };

// Use the same 60 answers and the same gallery for both final Legacy scores.
// A below-floor claim can never be a competitor at these cuts, but it can
// itself have a competitor. Include it in the all-claims denominators.
export function competition(study: string, rows: ReplayWindow[]) {
  const cases = [];
  const counters = rivalCuts.flatMap((cut) => ["same", "full", "open"].map((side) => ({
    study, side, cut, total: 0, withRival: 0, high: 0, flagged: 0, tiedOrBeaten: 0,
    severe: 0, severeFlagged: 0,
  })));
  for (const row of rows) {
    const source = identity(row.route);
    for (const side of sides) {
      const claims: Claim[] = row.candidates.map((c) => ({ id: c.claim, value: c[side] }));
      if (side === "full") claims.push({ id: source, value: row.same });
      const support = claims.filter((c) => c.value.scores.legacy >= 60)
        .sort((a, b) => b.value.scores.legacy - a.value.scores.legacy || a.id.localeCompare(b.id));
      const negatives = row.gallery.length - 1;
      for (const counter of counters) {
        if (counter.side !== side && !(side === "full" && counter.side === "same")) continue;
        const above = support.filter((c) => c.value.scores.legacy >= counter.cut);
        const same = counter.side === "same";
        counter.total += same ? 1 : negatives;
        if (same) counter.withRival += Number(above.some((c) => c.id !== source));
        else if (above.length) {
          // Only a unique above-cut wrong claim has no other above-cut rival.
          counter.withRival += negatives - Number(above.length === 1 && above[0].id !== source);
        }
      }
      for (const { id, value } of support) {
        const score = value.scores.legacy;
        if (score < high) break;
        const kind = id === source ? "same" : side;
        const rivals = support.filter((c) => c.id !== id);
        const best = rivals[0]?.value.scores.legacy;
        const severe = kind === "full" && score - row.same.scores.legacy > 6;
        cases.push({
          study, fold: row.fold, route: row.route, source, side: kind, claim: id, score,
          sameScore: kind === "open" ? "" : row.same.scores.legacy,
          rivals: rivals.filter((c) => c.value.scores.legacy === best).map((c) => c.id).join(";"),
          rivalScore: best ?? "", gap: best == null ? "" : score - best,
          rivalWithinTau: +value.rivalWithinTau,
        });
        for (const counter of counters) {
          if (counter.side !== kind) continue;
          const flagged = best != null && best >= counter.cut;
          counter.high++;
          counter.flagged += +flagged;
          counter.tiedOrBeaten += Number(best != null && best >= score);
          counter.severe += +severe;
          counter.severeFlagged += Number(severe && flagged);
        }
      }
    }
  }
  const summary = counters.map((c) => {
    assert(c.high <= c.total && c.flagged <= c.withRival && c.withRival <= c.total);
    return {
      ...c, unflagged: c.high - c.flagged,
      flaggedPct: c.high ? 100 * c.flagged / c.high : "",
      severePct: c.severe ? 100 * c.severeFlagged / c.severe : "",
    };
  });
  return { summary, cases };
}
