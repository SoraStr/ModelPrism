import { dir, read, round, schedule } from "../standard60/data.js";
import type { Scores } from "../standard60/compare.js";
import { identity } from "../round9/panel.js";
import { csv } from "../round12/report.js";
import assert from "node:assert/strict";

assert.equal(round, 21);
const effects = [],
  peaks = [];
for (const study of ["s6a", "rebuilt"]) {
  const rows = schedule.filter((p) => p.study === study).flatMap((p) => read(p.id));
  const candidates = rows.flatMap((w) =>
    w.candidates.map((c) => ({
      pair: [identity(w.route), identity(c.claim)].sort().join(" | "),
      same: w.same as Scores,
      open: c.open as Scores,
      full: c.full as Scores,
      route: w.route,
      claim: c.claim,
      fold: w.fold,
    })),
  );
  // Remove only from the summary. Keep the original gallery and the same scores.
  const high = candidates.filter((c) => c.full.before >= 90 || c.open.before >= 90);
  const pairs = [...new Set(high.map((r) => r.pair))].sort();
  for (const pair of pairs) {
    const others = high.filter((r) => r.pair !== pair);
    for (const metric of ["open", "fullAbove"] as const) {
      const calc = (k: "before" | "after" | "v5" | "v9" | "v10") =>
        others.filter((r) =>
          metric === "open" ? r.open[k] >= 90 : r.full[k] >= 90 && r.full[k] > r.same[k],
        ).length;
      effects.push({
        study,
        excluded: pair,
        metric,
        legacy: calc("before"),
        v3: calc("after"),
        v5: calc("v5"),
        v9: calc("v9"),
        v10: calc("v10"),
      });
    }
  }
  for (const mode of ["open", "full"] as const) {
    const top = high.filter((o) => o[mode].v10 >= 90);
    assert(top.length > 0);
    const atLeast95 = top.filter((o) => o[mode].v10 >= 95);
    const values = [...top].sort(
      (a, b) =>
        b[mode].v10 - a[mode].v10 ||
        a.same.v10 - b.same.v10 ||
        a.route.localeCompare(b.route) ||
        a.fold.localeCompare(b.fold),
    );
    const over = [...top].sort(
      (a, b) => b[mode].v10 - b.same.v10 - (a[mode].v10 - a.same.v10) || a.fold.localeCompare(b.fold),
    );
    const worst = over[0],
      max = values[0];
    peaks.push({
      study,
      mode,
      underlyingWindows: rows.length,
      above90: top.length,
      above95: atLeast95.length,
      withAny90: new Set(top.map((w) => w.route + "|" + w.fold)).size,
      aboveSame: top.filter((x) => x[mode].v10 > x.same.v10).length,
      equalSame: top.filter((x) => x[mode].v10 === x.same.v10).length,
      peak: max[mode].v10,
      peakSource: max.route,
      peakClaim: max.claim,
      peakExample: max.fold,
      maxGap: worst[mode].v10 - worst.same.v10,
      maxGapSame: worst.same.v10,
      maxGapWrong: worst[mode].v10,
      maxGapSource: worst.route,
      maxGapClaim: worst.claim,
      maxGapExample: worst.fold,
    });
  }
}
csv(dir, "leave-pair", effects);
csv(dir, "peaks", peaks);
